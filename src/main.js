"use strict";

const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, safeStorage, shell } = require("electron");
const os = require("node:os");
const crypto = require("node:crypto");

// 일부 Windows 환경에서 GPU 프로세스가 시작되지 않아 앱 전체가 종료되는 것을 막는다.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("disable-gpu-compositing");
const fs = require("node:fs/promises");
const path = require("node:path");
const fsSync = require("node:fs");
const { indexRoots, isExcluded, isChurn } = require("./indexer");
const { tokenize } = require("./search");
const { Worker } = require("node:worker_threads");
const { openContentIndex, contentStats } = require("./contentIndex");
const { SUPPORTED_EXTENSIONS, IMAGE_EXTENSIONS, MAIL_EXTENSIONS, decodeText } = require("./extract");
const { openAt, warmHwp, stopHwp } = require("./openAt");
const { pathToFileURL } = require("node:url");
// 설정·색인·라이선스·메일 비밀번호는 강제 종료에도 깨지지 않게 임시 파일에 쓴 뒤 바꿔 끼운다
const { writeFileSafe, removeLeftovers } = require("./safeWrite");

let window;
let contentDb;
// 설정(검색 위치·제외 폴더)은 작은 설정 파일에, 파일 목록(수백 MB)은 색인 파일에 둔다.
// 메인 프로세스는 파일 목록을 들고 있지 않는다. 목록은 검색 worker가 읽어 검색한다.
let settings = { roots: [], excludedPaths: [], mailAccounts: [] };
let meta = { entryCount: 0, errorCount: 0, indexedAt: null };

function createApplicationMenu() {
  const template = [
    {
      label: "파일",
      submenu: [
        { label: "창 닫기", role: "close" },
        { type: "separator" },
        { label: "종료", role: "quit" }
      ]
    },
    {
      label: "편집",
      submenu: [
        { label: "실행 취소", role: "undo" },
        { label: "다시 실행", role: "redo" },
        { type: "separator" },
        { label: "잘라내기", role: "cut" },
        { label: "복사", role: "copy" },
        { label: "붙여넣기", role: "paste" },
        { label: "전체 선택", role: "selectAll" }
      ]
    },
    {
      label: "보기",
      submenu: [
        { label: "새로 고침", role: "reload" },
        { type: "separator" },
        { label: "확대", role: "zoomIn" },
        { label: "축소", role: "zoomOut" },
        { label: "기본 크기", role: "resetZoom" },
        { type: "separator" },
        { label: "전체 화면", role: "togglefullscreen" }
      ]
    },
    {
      label: "창",
      submenu: [
        { label: "최소화", role: "minimize" },
        { label: "확대/복원", role: "zoom" }
      ]
    },
    {
      label: "도움말",
      submenu: [
        {
          label: "FindInside 정보",
          click: () => dialog.showMessageBox(window, {
            type: "info",
            title: "FindInside 정보",
            message: "FindInside",
            detail: aboutText()
          })
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function indexFile() {
  return path.join(app.getPath("userData"), "findinside-index.json");
}

function deltaFile() {
  return path.join(app.getPath("userData"), "findinside-delta.json");
}

function settingsFile() {
  return path.join(app.getPath("userData"), "findinside-settings.json");
}

// 설정 파일이 없으면(예전 버전) null. 그때는 색인 파일 안의 설정을 옮겨 쓴다.
async function loadSettings() {
  try {
    return JSON.parse(await fs.readFile(settingsFile(), "utf8"));
  } catch {
    return null;
  }
}

async function saveSettings() {
  await fs.mkdir(app.getPath("userData"), { recursive: true });
  await writeFileSafe(settingsFile(), JSON.stringify(settings), "utf8");
}

function aboutText() {
  return [
    `버전 ${app.getVersion()}`,
    "PC의 파일 이름·문서 내용·이미지 속 글자와 연결한 메일을 한 번에 검색합니다.",
    "색인과 검색은 모두 이 PC 안에서 합니다.",
    product.supportEmail ? `문의: ${product.supportEmail}` : "",
    product.website || "",
    "Copyright © 2026 kimheunghan"
  ].filter(Boolean).join("\n");
}

// ---- 라이선스 (체험 기간 · 우리 라이선스 서버에 등록한 키) ----
// 상태는 Windows DPAPI(safeStorage)로 암호화해 두 곳(Roaming·Local)에 저장한다.
// 한쪽을 지워도 다른 쪽의 첫 실행일을 쓰므로 파일 하나를 지워 체험 기간을 다시 받을 수 없다.
const license = require("./license");
const product = require("./product.json");
let licenseState = null;

function licenseFiles() {
  return [
    path.join(app.getPath("userData"), "findinside-license.dat"),
    path.join(process.env.LOCALAPPDATA || app.getPath("userData"), "FindInside", "state.dat")
  ];
}

async function readLicenseFile(file) {
  try {
    const raw = await fs.readFile(file);
    const text = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString("utf8");
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function saveLicense() {
  const text = JSON.stringify(licenseState);
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text, "utf8");
  for (const file of licenseFiles()) {
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await writeFileSafe(file, data);
    } catch {
      // 한 곳에 못 써도 다른 곳에 남는다
    }
  }
}

async function loadLicense() {
  const saved = (await Promise.all(licenseFiles().map(readLicenseFile))).filter(Boolean);
  // 정품 정보가 있는 쪽을 쓰고, 첫 실행일은 가장 이른 것·마지막 시각은 가장 늦은 것
  const base = saved.find((item) => item.license) || saved[0] || license.newState();
  licenseState = license.touch({
    ...base,
    firstRun: Math.min(...saved.map((item) => item.firstRun || Infinity), base.firstRun || Date.now()),
    lastSeen: Math.max(...saved.map((item) => item.lastSeen || 0), base.lastSeen || 0)
  });
  await saveLicense();
  if (license.status(licenseState).needsCheck || license.status(licenseState).kind === "offline") checkLicenseOnline();
}

async function checkLicenseOnline() {
  try {
    const result = await license.validate(licenseState);
    if (!result.changed) return;
    licenseState = result.state;
    await saveLicense();
    sendToWindow("license:changed", licenseInfo());
  } catch {
    // 다음 실행 때 다시 확인한다
  }
}

function licenseInfo() {
  licenseState = license.touch(licenseState);
  return {
    ...license.status(licenseState),
    revoked: licenseState.revoked?.reason || "",
    trialDays: product.trialDays,
    canBuy: Boolean(product.checkoutUrl),
    supportEmail: product.supportEmail,
    website: product.website
  };
}

// 체험 기간이 끝났거나 오래 확인하지 못했으면 검색·색인·메일 가져오기를 막는다
function requireLicense() {
  if (!licenseState || license.status(license.touch(licenseState)).allowed) return;
  const error = new Error("LICENSE_REQUIRED");
  error.license = true;
  throw error;
}

ipcMain.handle("license:status", () => licenseInfo());
ipcMain.handle("license:activate", async (_, key) => {
  licenseState = await license.activate(licenseState, key);
  delete licenseState.revoked;
  await saveLicense();
  return licenseInfo();
});
ipcMain.handle("license:deactivate", async () => {
  licenseState = await license.deactivate(licenseState);
  await saveLicense();
  return licenseInfo();
});
ipcMain.handle("license:check", async () => {
  await checkLicenseOnline();
  return licenseInfo();
});
// 앱의 [구매하기]는 우리 서버의 결제 안내 페이지로 간다 (판매 페이지의 구매 링크는 product.lemonSqueezy.checkoutUrl)
ipcMain.handle("license:buy", () => product.checkoutUrl && shell.openExternal(product.checkoutUrl));

// 이용약관·개인정보처리방침·오픈소스 라이선스 (앱에 함께 들어 있는 문서)
const LEGAL_DOCS = { terms: "terms.html", privacy: "privacy.html", notices: "THIRD-PARTY-NOTICES.txt" };
ipcMain.handle("legal:open", (_, name) => {
  const file = LEGAL_DOCS[name];
  if (!file) return;
  const viewer = new BrowserWindow({ width: 820, height: 760, parent: window || undefined, title: "FindInside", icon: path.join(__dirname, "renderer", "icon.png"), autoHideMenuBar: true, webPreferences: { sandbox: true } });
  viewer.setMenuBarVisibility(false);
  viewer.loadFile(path.join(__dirname, "legal", file));
});

// ---- 검색 worker ----
let searchWorker;
let searchReady;
let nextRequest = 1;
const pendingRequests = new Map();

// 검색 worker가 예상 못한 오류로 멈추면 기다리던 검색을 실패로 알리고 다시 띄운다 (1분에 3번까지)
let appQuitting = false;
app.on("before-quit", () => { appQuitting = true; });
const searchRestarts = [];

function restartSearchWorker(reason) {
  for (const request of pendingRequests.values()) request.reject(new Error(`검색 엔진이 중단되어 다시 시작합니다. 잠시 뒤 다시 검색하세요. (${reason})`));
  pendingRequests.clear();
  if (appQuitting) return;
  const now = Date.now();
  while (searchRestarts.length && now - searchRestarts[0] > 60_000) searchRestarts.shift();
  if (searchRestarts.length >= 3) return;
  searchRestarts.push(now);
  startSearchWorker();
  searchReady = reloadIndex().catch(() => meta);
}

function startSearchWorker() {
  searchWorker = new Worker(path.join(__dirname, "searchWorker.js"), { workerData: { dbPath: contentDbPath(), indexPath: indexFile(), deltaPath: deltaFile() } });
  const worker = searchWorker;
  worker.on("error", (error) => console.error("search worker", error));
  worker.on("exit", (code) => {
    if (worker === searchWorker) restartSearchWorker(`종료 코드 ${code}`);
  });
  searchWorker.on("message", ({ id, result, error, progress }) => {
    const request = pendingRequests.get(id);
    if (!request) return;
    if (progress) {
      request.onProgress?.(progress);
      return;
    }
    pendingRequests.delete(id);
    if (error) request.reject(new Error(error));
    else request.resolve(result);
  });
}

function askSearchWorker(type, payload = {}, onProgress = null) {
  return new Promise((resolve, reject) => {
    const id = nextRequest++;
    pendingRequests.set(id, { resolve, reject, onProgress });
    searchWorker.postMessage({ id, type, ...payload });
  });
}

// ---- 내용 검색 worker ----
// 내용 DB(수 GB)를 읽는 검색은 몇 초씩 걸릴 때가 있어 이름 검색과 다른 worker에서 한다.
// 그동안 새 검색어가 들어오면 아직 시작하지 않은 이전 요청은 버린다 (줄을 서서 차례로 다 돌면 마지막 검색이 한참 늦어진다).
const STALE = Symbol("stale");
let contentSearchWorker = null;
let contentSearchBusy = false;
const contentQueue = []; // 차례를 기다리는 요청 { message, droppable, resolve, reject }
const contentRequests = new Map();

function startContentSearchWorker() {
  const worker = new Worker(path.join(__dirname, "contentSearchWorker.js"), { workerData: { dbPath: contentDbPath() } });
  contentSearchWorker = worker;
  worker.on("error", (error) => console.error("content search worker", error));
  worker.on("exit", () => {
    if (worker !== contentSearchWorker) return;
    for (const request of contentRequests.values()) request.reject(new Error("내용 검색이 중단되었습니다. 잠시 뒤 다시 검색하세요."));
    contentRequests.clear();
    contentSearchWorker = null; // 다음 검색 때 다시 띄운다
  });
  worker.on("message", ({ id, result, error }) => {
    const request = contentRequests.get(id);
    if (!request) return;
    contentRequests.delete(id);
    if (error) request.reject(new Error(error));
    else request.resolve(result);
  });
}

// 내용 검색 worker에 요청한다. droppable: 더 새 검색어가 오면 아직 시작 안 한 이 요청은 버리고 STALE을 돌려준다.
function askContent(message, { droppable = false } = {}) {
  return new Promise((resolve, reject) => {
    if (droppable) {
      for (const waiting of contentQueue.filter((item) => item.droppable)) {
        contentQueue.splice(contentQueue.indexOf(waiting), 1);
        waiting.resolve(STALE);
      }
    }
    contentQueue.push({ message, droppable, resolve, reject });
    pumpContentSearch();
  });
}

// 검색어로 내용이 일치한 파일을 찾는다 (미리보기 없이). 더 새 요청에 밀려 버려지면 STALE.
function findContent(query, { fuzzy = false } = {}) {
  const terms = tokenize(query);
  if (!terms.length) return Promise.resolve(new Map());
  return askContent({ type: "match", terms, fuzzy }, { droppable: true });
}

function pumpContentSearch() {
  if (contentSearchBusy || !contentQueue.length) return;
  const { message, resolve, reject } = contentQueue.shift();
  contentSearchBusy = true;
  if (!contentSearchWorker) startContentSearchWorker();
  const id = nextRequest++;
  new Promise((done, fail) => {
    contentRequests.set(id, { resolve: done, reject: fail });
    contentSearchWorker.postMessage({ id, ...message });
  }).then(resolve, reject).finally(() => {
    contentSearchBusy = false;
    pumpContentSearch();
  });
}

// 화면에 보일 결과 가운데 내용이 일치했는데 미리보기가 아직 없는 것만 미리보기를 만들어 붙인다
async function attachHits(result, query) {
  const items = (result.items || []).filter((item) => item.matchedIn?.includes("content") && !item.hits?.length);
  if (!items.length) return result;
  const hits = await askContent({ type: "hits", terms: tokenize(query), paths: items.map((item) => item.path) }).catch(() => new Map());
  for (const item of items) item.hits = hits.get(item.path) || [];
  return result;
}

// 파일 내용 일치 두 묶음(정확히·오탈자)을 합친다. 같은 파일이면 정확히 일치한 것을 앞에 둔다.
function mergeContentMatches(exact, fuzzy) {
  const merged = new Map(exact);
  for (const [filePath, match] of fuzzy) {
    const known = merged.get(filePath);
    if (!known) {
      merged.set(filePath, match);
      continue;
    }
    const fuzzyTerms = new Set([...match.fuzzyTerms || []].filter((term) => !known.terms.has(term)));
    merged.set(filePath, {
      ...known,
      terms: new Set([...known.terms, ...match.terms]),
      hits: [...known.hits, ...match.hits].slice(0, 3),
      ...(fuzzyTerms.size ? { fuzzyTerms } : {})
    });
  }
  return merged;
}

// 정확히 일치한 결과가 이보다 적으면 오탈자 검색을 한 번 더 한다
const FUZZY_BELOW = 30;

// 색인 파일을 검색 worker가 (다시) 읽게 하고, 개수·내용 색인 대상을 받아 둔다.
async function reloadIndex() {
  const loaded = await askSearchWorker("load");
  meta = { entryCount: loaded.entryCount, errorCount: loaded.errorCount, indexedAt: loaded.indexedAt };
  return loaded;
}

// 창을 닫은 뒤에도 worker의 진행 알림이 늦게 올 수 있다. 없어진 창에 보내면 "Object has been destroyed"로 앱이 멈춘다.
function sendToWindow(channel, data) {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, data);
}

function createWindow() {
  window = new BrowserWindow({
    icon: path.join(__dirname, "renderer", "icon.png"),
    width: 1180,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    title: "FindInside",
    // autoHideMenuBar를 켜면 Alt 키를 메뉴 막대가 가져간다. 한국어 키보드의 한/영 키는 오른쪽 Alt로 들어오는 경우가 많아
    // 한/영 전환이 막힌다. 메뉴는 Menu.setApplicationMenu(null)로 없애므로 켜지 않는다.
    autoHideMenuBar: false,
    backgroundColor: "#0b1020",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  window.on("closed", () => { window = null; });
  window.setMenuBarVisibility(false);
  window.loadFile(path.join(__dirname, "renderer", "index.html"));
  window.webContents.once("did-finish-load", () => {
    searchReady.then((loaded) => {
      // 옛 형식 목록(1.0.4까지)에는 폴더 시각이 없어 첫 따라잡기 때 폴더를 모두 다시 읽고(실측 2초), 그때 시각을 적어 둔다.
      if (loaded.entryCount && license.status(licenseState).allowed) runIndexing(() => catchUpThenContent(loaded.targets)).catch(() => {});
    });
  });
}

app.whenReady().then(async () => {
  await fs.mkdir(app.getPath("userData"), { recursive: true });
  // 지난번에 저장하다 강제로 닫혀 남은 임시 파일 지우기
  for (const dir of new Set([app.getPath("userData"), ...licenseFiles().map((file) => path.dirname(file))])) await removeLeftovers(dir);
  contentDb = openContentIndex(contentDbPath(), { migrate: false });
  await loadLicense();
  const savedSettings = await loadSettings();
  if (savedSettings) settings = { roots: savedSettings.roots || [], excludedPaths: savedSettings.excludedPaths || [], mailAccounts: savedSettings.mailAccounts || [] };
  startSearchWorker();
  searchReady = reloadIndex().then(async (loaded) => {
    if (!savedSettings) {
      settings = { roots: loaded.roots, excludedPaths: loaded.excludedPaths, mailAccounts: [] };
      await saveSettings();
    }
    loadDelta();
    watchRoots();
    // 내용 검색 준비(조각 → 파일 표, 3~5초)를 미리 해 두어 첫 검색이 기다리지 않게 한다
    askContent({ type: "warm" }).catch(() => {});
    // 메일 계정: 시작하고 조금 뒤, 그 뒤로 15분마다 새 메일을 가져온다
    setTimeout(() => syncMail().catch(() => {}), 20_000);
    setInterval(() => syncMail().catch(() => {}), 15 * 60_000);
    return loaded;
  });
  Menu.setApplicationMenu(null);
  createWindow();
  // 새 판 확인: 켜는 속도에 영향이 없게 조금 뒤에 한다
  setTimeout(() => checkForUpdate().catch(() => {}), 10_000);
  // Store판: 바탕화면 바로 가기를 늘 지금 깔린 판이 열리는 모양으로 맞춘다 (src/storeShortcut.js)
  if (process.windowsStore) {
    setTimeout(() => {
      try {
        require("./storeShortcut").fixStoreShortcut({
          shell,
          exePath: process.execPath,
          desktopDir: app.getPath("desktop"),
          dataDir: app.getPath("userData"),
          localAppData: process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
          windir: process.env.WINDIR
        });
      } catch {
        // 바로 가기를 못 맞춰도 앱은 그대로 쓴다
      }
    }, 3_000);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// ---- 자동 업데이트 (설치 파일판·개인용만. Store판은 Store가 한다) ----
// 하루에 한 번 홈페이지에 최신 판을 묻고, 더 새 판이면 [지금 업데이트] [나중에]를 묻는다.
// 인터넷이 안 되거나 받기에 실패하면 아무 말 없이 지금 판을 쓴다. 설정·색인·라이선스는 설치 폴더 밖(%APPDATA%)이라 그대로 남는다.
const updater = require("./updater");

// 지금 알린 업데이트 ({ kind: "installer"|"personal"|"store", info, mark, tempDir, allowed }), 진행 중인지
let updateOffer = null;
let updateRunning = false;
// Store판 [지금 업데이트] 뒤 "다시 열기" 작업을 맡겼는지 (손님이 그냥 닫으면 표시를 남긴다)
let storeRelaunchFamily = null;

// 화면에 업데이트 창을 띄운다 (src/renderer: 업데이트 창)
function offerUpdate(offer) {
  if (!window || window.isDestroyed()) return;
  updateOffer = offer;
  const send = () => {
    if (!window || window.isDestroyed()) return;
    window.webContents.send("update:offer", {
      store: offer.kind === "store",
      version: offer.info?.version || "",
      notes: offer.info?.notes || "",
      current: app.getVersion()
    });
  };
  if (window.webContents.isLoading()) window.webContents.once("did-finish-load", send);
  else send();
}

function sendUpdateProgress(progress) {
  if (window && !window.isDestroyed()) window.webContents.send("update:progress", progress);
}

const RETRY_MESSAGE = "잠시 뒤 다시 [지금 업데이트]를 눌러 주십시오. 지금 쓰시는 버전은 그대로 쓰실 수 있습니다.";

ipcMain.handle("update:start", async () => {
  if (!updateOffer || updateRunning) return;
  updateRunning = true;
  try {
    if (updateOffer.kind === "store") await runStoreUpdate();
    else if (updateOffer.kind === "personal") await runPersonalUpdateNow();
    else await runInstallerUpdate();
  } finally {
    updateRunning = false;
  }
});

// [나중에]: 설치 파일판은 오늘은 다시 묻지 않는다(이미 오늘 물은 것으로 적어 둠). Store판은 다음에 앱을 열 때 다시 묻는다.
ipcMain.handle("update:later", () => {
  updateOffer = null;
});

async function runPersonalUpdateNow() {
  const { mark, tempDir } = updateOffer;
  sendUpdateProgress({ step: "install", percent: null, message: "개인용 FindInside를 새 버전으로 다시 만듭니다. 1~2분 걸립니다." });
  updater.runPersonalUpdate({ mark, exe: process.execPath, pid: process.pid, tempDir });
  setTimeout(() => app.quit(), 1_500);
}

// 설치 파일판: ① 받기(끊기거나 확인값이 다르면 5초 뒤 다시, 모두 세 번) → ② 진행 창을 띄운 뒤 앱을 닫고 설치
async function runInstallerUpdate() {
  const { info, tempDir, allowed } = updateOffer;
  const showBar = (ratio) => window && !window.isDestroyed() && window.setProgressBar(ratio);
  sendUpdateProgress({ step: "download", percent: 0 });
  showBar(0);
  const file = await updater.downloadWithRetry({
    fetch: net.fetch,
    info,
    dir: tempDir,
    allowed,
    onProgress: (ratio) => {
      showBar(ratio);
      sendUpdateProgress({ step: "download", percent: Math.round(ratio * 100) });
    },
    onCheck: () => sendUpdateProgress({ step: "check" }),
    onRetry: () => sendUpdateProgress({ step: "download", percent: 0, message: "다시 받는 중입니다." })
  });
  showBar(-1);
  if (!file) {
    sendUpdateProgress({ step: "failed", title: "지금은 업데이트할 수 없습니다", message: RETRY_MESSAGE });
    return;
  }
  sendUpdateProgress({ step: "install", percent: 0, message: "설치 창을 띄우는 중입니다. 설치 창이 뜨면 이 창은 닫힙니다." });
  let ready;
  try {
    ready = updater.runInstaller({ file, exe: process.execPath, pid: process.pid, tempDir });
  } catch {
    sendUpdateProgress({ step: "failed", title: "설치를 시작하지 못했습니다", message: `홈페이지(${product.website || "findinside.netlify.app"})에서 설치 파일을 내려받아 설치해 주십시오. 지금 쓰시는 버전은 그대로 쓰실 수 있습니다.` });
    return;
  }
  // 진행 창이 화면에 뜬 뒤에 닫는다(빈 화면이 없게). 20초 안에 안 뜨면 그래도 닫는다 — 설치는 창 없이도 이어진다.
  const shown = await updater.waitForFile(ready, 20_000);
  await fs.appendFile(path.join(tempDir, "update.log"), `${new Date().toISOString()} 앱: 진행 창 ${shown ? "뜸 확인" : "20초 안에 안 뜸"}, 앱을 닫음\r\n`, "utf8").catch(() => {});
  app.quit();
}

// Store판: Store에 창 없이 받아 설치하게 맡긴다. 설치되면 Windows가 앱을 닫고, 작업 스케줄러의 "다시 열기"가 새 버전을 연다.
async function runStoreUpdate() {
  sendUpdateProgress({ step: "store" });
  const family = require("./storeShortcut").packageFamily(process.execPath);
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  if (updater.scheduleStoreRelaunch({ family, version: app.getVersion(), pid: process.pid, localAppData })) storeRelaunchFamily = family;
  const result = await updater.runStore("install");
  // StorePackageUpdateState: 0 대기, 1 받는 중, 2 설치 중, 3 끝남 — 곧 Windows가 앱을 닫는다
  if ([0, 1, 2, 3].includes(result.state)) {
    sendUpdateProgress({ step: "store-done" });
    return;
  }
  // 바로 설치하지 못했으면(Store가 아직 새 버전을 내려 주지 않음 등) 오류 대신 Store의 FindInside 화면을 연다
  updater.cancelStoreRelaunch();
  storeRelaunchFamily = null;
  shell.openExternal(updater.STORE_PAGE).catch(() => {});
  sendUpdateProgress({ step: "failed", title: "Microsoft Store에서 업데이트해 주십시오", message: "Microsoft Store의 FindInside 화면을 열었습니다. [업데이트]를 눌러 주십시오. 지금 쓰시는 버전은 그대로 쓰실 수 있습니다." });
}

// Store판: 앱을 열 때마다 Store에 새 버전을 묻는다(판 번호는 읽지 않는다)
async function checkStoreUpdate() {
  const result = await updater.runStore("check");
  if (result.updates > 0) offerUpdate({ kind: "store" });
}

async function checkForUpdate() {
  if (process.windowsStore && app.isPackaged) return checkStoreUpdate();
  const kind = updater.installKind({ isPackaged: app.isPackaged, windowsStore: process.windowsStore, exePath: process.execPath, productName: app.getName() });
  if (!kind) return;
  const tempDir = path.join(app.getPath("temp"), "FindInside-update");
  // 지난번 업데이트 때 받아 둔 설치 파일은 지운다 (update.log는 남긴다 — 업데이트가 잘못됐을 때 원인을 보려고)
  for (const name of await fs.readdir(tempDir).catch(() => [])) {
    if (name.endsWith(".exe") || name === "window-ready") await fs.rm(path.join(tempDir, name), { force: true }).catch(() => {});
  }

  const stateFile = path.join(app.getPath("userData"), "update-check.json");
  const today = updater.localDay();
  const state = (await updater.readJson(stateFile)) || {};
  if (state.lastChecked === today) return;
  const { infoUrl, allowed } = updater.sources();
  const info = await updater.fetchInfo({ fetch: net.fetch, infoUrl, allowed });
  if (!info) return; // 못 물었으면 다음에 켤 때 다시 묻는다
  await fs.writeFile(stateFile, JSON.stringify({ lastChecked: today }), "utf8").catch(() => {});
  if (updater.compareVersions(info.version, app.getVersion()) <= 0) return;
  // 개인용은 이 PC의 소스 폴더에서 다시 만든다. 소스가 아직 새 판이 아니면 다시 만들어도 같은 판이라 묻지 않는다.
  let mark = null;
  if (kind === "personal") {
    mark = await updater.readJson(path.join(path.dirname(process.execPath), updater.PERSONAL_MARK));
    const source = mark?.source && (await updater.readJson(path.join(mark.source, "package.json")));
    if (!mark?.node || !source?.version || updater.compareVersions(source.version, app.getVersion()) <= 0) return;
  }
  // [지금 업데이트] [나중에]를 묻는 창은 화면이 띄운다. [나중에]면 다음 날 다시 묻는다.
  offerUpdate({ kind, info, mark, tempDir, allowed });
}

// 앱이 끝나면 한글 도우미가 숨겨 둔 한글을 닫게 한다
app.on("before-quit", stopHwp);
// Store판 업데이트 중에 손님이 앱을 그냥 닫으면 "다시 열기" 작업이 앱을 다시 열지 않게 표시를 남긴다.
// (Store가 설치하며 앱을 닫을 때는 앱이 강제로 끝나 여기까지 오지 않는다)
app.on("before-quit", () => {
  if (storeRelaunchFamily) updater.markClosedByUser({ family: storeRelaunchFamily, localAppData: process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local") });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("folder:choose", async () => {
  const result = await dialog.showOpenDialog(window, { properties: ["openDirectory"] });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("state:get", async () => {
  await searchReady;
  return {
    roots: settings.roots,
    excludedPaths: settings.excludedPaths,
    ...meta,
    indexing: Boolean(indexing),
    content: contentDb ? contentStats(contentDb) : {}
  };
});

ipcMain.handle("roots:set", async (_, roots) => {
  settings.roots = [...new Set(roots.map((item) => path.resolve(item)))];
  await saveSettings();
  watchRoots();
  return settings.roots;
});

// 확인 창: 메인 프로세스의 대화 상자로 묻고, 닫히면 창과 입력 칸에 포커스를 돌려준다.
ipcMain.handle("ui:confirm", async (_, message) => {
  const { response } = await dialog.showMessageBox(window, {
    type: "question",
    buttons: ["확인", "취소"],
    defaultId: 0,
    cancelId: 1,
    title: "FindInside",
    message: String(message)
  });
  window?.focus();
  window?.webContents.focus();
  return response === 0;
});

// ---- 메일 계정 (IMAP) ----
// 비밀번호는 Windows DPAPI(safeStorage)로 암호화해 따로 저장한다. 설정 파일·로그에는 남기지 않는다 (ADR-0004 결정 7).
function secretsFile() {
  return path.join(app.getPath("userData"), "findinside-secrets.json");
}

async function readSecrets() {
  try {
    return JSON.parse(await fs.readFile(secretsFile(), "utf8"));
  } catch {
    return {};
  }
}

async function savePassword(accountId, password) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("이 PC에서는 비밀번호를 암호화해 저장할 수 없습니다");
  const secrets = await readSecrets();
  secrets[accountId] = safeStorage.encryptString(password).toString("base64");
  await writeFileSafe(secretsFile(), JSON.stringify(secrets), "utf8");
}

async function loadPassword(accountId) {
  const secrets = await readSecrets();
  if (!secrets[accountId]) throw new Error("저장된 비밀번호가 없습니다. 계정을 다시 저장하세요");
  return safeStorage.decryptString(Buffer.from(secrets[accountId], "base64"));
}

let mailWorker = null;
let lastMailReload = 0;
let nextMailRequest = 1;
const mailRequests = new Map();

function askMailWorker(type, payload) {
  if (!mailWorker) {
    mailWorker = new Worker(path.join(__dirname, "mailWorker.js"), { workerData: { dbPath: contentDbPath() } });
    mailWorker.on("message", (message) => {
      if (message.type === "progress") {
        sendToWindow("mail:progress", message.progress);
        // 가져온 메일부터 검색되게 10초에 한 번 검색 목록에 반영한다
        if (Date.now() - lastMailReload > 10_000) {
          lastMailReload = Date.now();
          askSearchWorker("reloadMail").catch(() => {});
        }
        return;
      }
      const request = mailRequests.get(message.id);
      if (!request) return;
      mailRequests.delete(message.id);
      if (message.error) request.reject(new Error(message.error));
      else request.resolve(message.result);
    });
    mailWorker.on("error", (error) => console.error("mail worker", error));
    mailWorker.on("exit", () => {
      mailWorker = null;
      for (const request of mailRequests.values()) request.reject(new Error("메일 작업이 중단되었습니다"));
      mailRequests.clear();
    });
  }
  return new Promise((resolve, reject) => {
    const id = nextMailRequest++;
    mailRequests.set(id, { resolve, reject });
    mailWorker.postMessage({ id, type, ...payload });
  });
}

const publicAccount = ({ id, protocol, preset, name, email, host, port, security, user, allowSelfSigned, lastSync, lastError }) =>
  ({ id, protocol: protocol || "imap", preset: preset || "", name, email, host, port, security, user, allowSelfSigned, lastSync, lastError });

let mailSyncing = null;

// 모든 메일 계정에서 새 메일을 가져온다 (한 번에 하나씩)
function syncMail() {
  if (!license.status(license.touch(licenseState)).allowed) return Promise.resolve();
  mailSyncing ||= (async () => {
    for (const account of settings.mailAccounts) {
      try {
        sendToWindow("mail:progress", { account: account.id, started: true });
        const result = await askMailWorker("sync", { account, password: await loadPassword(account.id) });
        account.lastSync = new Date().toISOString();
        account.lastError = null;
        sendToWindow("mail:progress", { account: account.id, finished: true, fetched: result.fetched });
      } catch (error) {
        account.lastError = error.message;
        sendToWindow("mail:progress", { account: account.id, finished: true, error: error.message });
      }
    }
    await saveSettings();
    await searchReady;
    await askSearchWorker("reloadMail").catch(() => {});
    sendToWindow("index:changed", { mail: true });
  })().finally(() => { mailSyncing = null; });
  return mailSyncing;
}

ipcMain.handle("mail:accounts", () => settings.mailAccounts.map(publicAccount));

ipcMain.handle("mail:test", async (_, account, password) => {
  const stored = !password && account.id ? await loadPassword(account.id) : password;
  return askMailWorker("test", { account, password: stored });
});

ipcMain.handle("mail:save", async (_, account, password) => {
  const saved = { ...account, id: account.id || crypto.randomUUID(), port: Number(account.port) };
  if (password) await savePassword(saved.id, password);
  const index = settings.mailAccounts.findIndex((item) => item.id === saved.id);
  if (index >= 0) settings.mailAccounts[index] = { ...settings.mailAccounts[index], ...saved };
  else settings.mailAccounts.push(saved);
  await saveSettings();
  syncMail().catch(() => {});
  return publicAccount(saved);
});

ipcMain.handle("mail:remove", async (_, accountId) => {
  const account = settings.mailAccounts.find((item) => item.id === accountId);
  settings.mailAccounts = settings.mailAccounts.filter((item) => item.id !== accountId);
  await saveSettings();
  const secrets = await readSecrets();
  delete secrets[accountId];
  await writeFileSafe(secretsFile(), JSON.stringify(secrets), "utf8");
  if (account) await askMailWorker("remove", { account }).catch(() => {});
  await askSearchWorker("reloadMail").catch(() => {});
  return true;
});

ipcMain.handle("mail:sync", () => syncMail());
ipcMain.handle("mail:folders", async () => {
  await searchReady;
  return askSearchWorker("mailFolders");
});

// 메일 원문을 서버에서 받아 임시 .eml로 저장한다 (원문은 PC에 쌓아 두지 않음)
async function fetchMailFile(mailUri) {
  const { parseMailPath } = require("./imap");
  const { parsePopPath } = require("./pop3");
  const target = mailUri.startsWith("pop3://") ? parsePopPath(mailUri) : parseMailPath(mailUri);
  const account = target && settings.mailAccounts.find((item) => item.id === target.account);
  if (!account) throw new Error("메일 계정을 찾을 수 없습니다");
  const { source } = await askMailWorker("fetch", { account, password: await loadPassword(account.id), folder: target.folder, uid: target.uid });
  const dir = path.join(os.tmpdir(), "FindInside-mail");
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${String(target.uid).replace(/[^\w.-]/g, "_")}.eml`);
  const buffer = Buffer.from(source, "base64");
  await fs.writeFile(file, buffer);
  return { file, buffer, account };
}

// 연결 프로그램이 열지 못하면(연결된 프로그램 없음 등) Windows의 "연결 프로그램 선택" 창을 띄운다
function chooseProgram(file) {
  require("node:child_process").spawn("rundll32.exe", ["shell32.dll,OpenAs_RunDLL", file], { detached: true, stdio: "ignore" }).unref();
}

async function openWithDefault(file) {
  const error = await shell.openPath(file);
  if (error) chooseProgram(file);
  return error;
}

// 웹메일 주소: Gmail은 그 메일로 바로, 나머지는 받은편지함으로 연다
function webmailUrl(account, messageId) {
  const preset = account?.preset || "";
  const host = String(account?.host || "").toLowerCase();
  if (preset === "gmail" || host.endsWith("gmail.com")) {
    return messageId ? `https://mail.google.com/mail/u/0/#search/rfc822msgid%3A${encodeURIComponent(messageId.replace(/^<|>$/g, ""))}` : "https://mail.google.com/";
  }
  if (preset === "naver" || host.endsWith("naver.com")) return "https://mail.naver.com/";
  if (preset === "daum" || host.endsWith("daum.net") || host.endsWith("kakao.com")) return "https://mail.daum.net/";
  if (preset === "outlook" || host.includes("outlook") || host.includes("office365")) return host.includes("office365") ? "https://outlook.office.com/mail/" : "https://outlook.live.com/mail/";
  return "";
}

// 메일 열기 (이전 방식): 기본 메일 프로그램으로 바로 연다
ipcMain.handle("mail:open", async (_, mailUri) => openWithDefault((await fetchMailFile(mailUri)).file));

// 메일 보기: FindInside 안에서 바로 보여 준다. 연결 프로그램(예: 새 Outlook)이 열지 못해도 내용을 볼 수 있다.
// ref: { uri } (메일 계정의 메일) | { path } (PC의 .eml·.msg 파일)
ipcMain.handle("mail:view", async (_, ref) => {
  const { parseMail } = require("./mail");
  let file;
  let buffer;
  let account = null;
  if (ref?.uri) ({ file, buffer, account } = await fetchMailFile(ref.uri));
  else {
    file = String(ref?.path || "");
    buffer = await fs.readFile(file);
  }
  const extension = path.extname(file).slice(1).toLowerCase() === "msg" ? "msg" : "eml";
  const mail = await parseMail(buffer, extension);
  const messageId = extension === "eml" ? /^message-id:\s*(<[^>\r\n]+>)/im.exec(buffer.subarray(0, 65536).toString("latin1"))?.[1] || "" : "";
  return {
    subject: mail.subject, from: mail.from, to: mail.to, cc: mail.cc, date: mail.date,
    body: String(mail.body || "").slice(0, 300_000),
    html: inlineImages(mail.html || "", mail.attachments || []),
    // 본문 HTML에 이미 그려지는 이미지(cid)는 Outlook처럼 첨부 목록에서 뺀다
    attachments: await saveAttachments(file, (mail.attachments || []).filter((item) => !(item.inline && mail.html))),
    file,
    webmail: webmailUrl(account, messageId)
  };
});

// 본문 HTML의 <img src="cid:..."> 를 메일에 함께 든 이미지(data: 주소)로 바꾼다. 메일 보기는 바깥 주소를 불러오지 않는다.
// 너무 큰 HTML·이미지는 빼서 보기 창이 느려지지 않게 한다.
function inlineImages(html, attachments) {
  if (!html || html.length > 3 * 1024 * 1024) return "";
  const images = new Map();
  for (const item of attachments) {
    if (item.cid && item.content && item.content.length <= 2 * 1024 * 1024 && /^image\//i.test(item.contentType)) {
      images.set(item.cid.replace(/^<|>$/g, "").toLowerCase(), `data:${item.contentType};base64,${item.content.toString("base64")}`);
    }
  }
  if (!images.size) return html;
  return html.replace(/cid:([^"'\s)>]+)/gi, (match, cid) => images.get(decodeURIComponent(cid).toLowerCase()) || match);
}

// 첨부파일을 임시 폴더(메일마다 따로)에 풀어 두고 { name, size, path }로 돌려준다. 열기·저장은 이 파일로 한다.
// 내용이 없는 첨부(MSG 안에 든 메일 등)는 path 없이 이름만 돌려준다.
async function saveAttachments(mailFile, attachments) {
  const dir = path.join(os.tmpdir(), "FindInside-mail", "files", crypto.createHash("sha1").update(mailFile).digest("hex").slice(0, 16));
  await fs.mkdir(dir, { recursive: true });
  const used = new Set();
  const result = [];
  for (const attachment of attachments) {
    const name = String(attachment.name || "첨부 파일");
    if (!attachment.content) {
      result.push({ name, size: 0, path: "" });
      continue;
    }
    // Windows 파일 이름에 쓸 수 없는 글자를 바꾸고, 같은 이름은 (2), (3)을 붙인다
    const safe = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").slice(0, 150) || "첨부 파일";
    const { name: base, ext } = path.parse(safe);
    let candidate = safe;
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${base} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    const target = path.join(dir, candidate);
    await fs.writeFile(target, attachment.content);
    result.push({ name, size: attachment.content.length, path: target });
  }
  return result;
}

// 첨부 저장: 저장 위치를 물어 복사한다 (기본은 다운로드 폴더)
ipcMain.handle("mail:saveAttachment", async (_, source, name) => {
  const { canceled, filePath } = await dialog.showSaveDialog(window, { defaultPath: path.join(app.getPath("downloads"), String(name || path.basename(source))) });
  if (canceled || !filePath) return "";
  await fs.copyFile(String(source), filePath);
  return filePath;
});

ipcMain.handle("mail:openFile", (_, file, how) => {
  if (how === "choose") return chooseProgram(String(file));
  return openWithDefault(String(file));
});

// 메일 본문 링크도 열 수 있게 http와 메일 주소를 함께 받는다. 그 밖의 주소(file: 등)는 막는다.
ipcMain.handle("ui:openExternal", (_, url) => {
  const target = String(url);
  if (/^(https?:\/\/|mailto:)/i.test(target)) return shell.openExternal(target);
});

ipcMain.handle("excludes:set", async (_, excludedPaths) => {
  settings.excludedPaths = [...new Set(excludedPaths.map((item) => path.resolve(item)))];
  await saveSettings();
  return settings.excludedPaths;
});

let indexing = null;

// 색인 작업은 한 번에 하나만 돈다. 이미 돌고 있으면 그 작업이 끝나기를 기다린다.
function runIndexing(job) {
  indexing ||= job()
    .then((summary) => {
      sendToWindow("index:done", summary);
      return summary;
    })
    .finally(() => { indexing = null; });
  return indexing;
}

function indexSummary(content) {
  return { ...meta, content };
}

function contentDbPath() {
  return path.join(app.getPath("userData"), "findinside-content.db");
}

// 내용 추출은 worker 스레드에서 돌려 창 입력이 멈추지 않게 한다.
// 전체 목록(수백만 개)을 넘기면 복사 비용이 커서, 내용 색인 대상 파일만 골라 넘긴다.
// 이미지 OCR은 한 장에 수 초가 걸려 문서 뒤로 미루면 몇 시간씩 시작하지 못하므로, 별도 worker로 동시에 돌린다.
function contentTargets(entries, group) {
  return entries
    .filter((entry) => entry.kind === "file" && SUPPORTED_EXTENSIONS.has(entry.extension)
      && (group === "images") === IMAGE_EXTENSIONS.has(entry.extension))
    .map(({ name, path: filePath, kind, extension }) => ({ name, path: filePath, kind, extension }));
}

let ocrWorker = null;

// 정밀 판독 대상: 사용자 폴더(그림·바탕 화면·문서·다운로드)의 이미지. 한 장에 10~40초라 전체가 아니라 여기만 한다.
function preciseTargets(images) {
  const folders = ["pictures", "desktop", "documents", "downloads"].map((name) => {
    try {
      return path.resolve(app.getPath(name)).toLocaleLowerCase();
    } catch {
      return null;
    }
  }).filter(Boolean);
  return images.filter((entry) => {
    const lower = entry.path.toLocaleLowerCase();
    return folders.some((folder) => lower.startsWith(`${folder}\\`));
  });
}

let preciseWorker = null;

function startPreciseOcr(images) {
  preciseWorker?.terminate();
  // 정밀 판독(PaddleOCR)은 한 장에 수십 초, 메모리 1GB 안팎을 써서 PC 전체가 느려진다.
  // 기본으로 끄고, FINDINSIDE_PRECISE_OCR=1일 때만 돌린다.
  if (process.env.FINDINSIDE_PRECISE_OCR !== "1") return;
  const targets = preciseTargets(images);
  if (!targets.length) return;
  const worker = new Worker(path.join(__dirname, "contentWorker.js"), { workerData: { dbPath: contentDbPath(), group: "ocr-precise" } });
  preciseWorker = worker;
  worker.on("message", (message) => {
    if (message.type === "progress") sendToWindow("index:progress", { phase: "ocr-precise", ...message.progress });
    else if (message.type === "done" || message.type === "error") {
      sendToWindow("index:progress", { phase: "ocr-precise", done: targets.length, total: targets.length, finished: true, error: message.message });
      worker.terminate();
    }
  });
  worker.on("exit", () => { if (preciseWorker === worker) preciseWorker = null; });
  worker.postMessage({ type: "index", entries: targets });
}

function startOcr(targets) {
  ocrWorker?.terminate();
  // 정밀 판독은 빠른 판독이 끝나기를 기다리지 않고 함께 돌린다 (둘 다 최신 이미지부터, 빠른 판독이 앞서 간다).
  startPreciseOcr(targets);
  const worker = new Worker(path.join(__dirname, "contentWorker.js"), { workerData: { dbPath: contentDbPath(), group: "images" } });
  ocrWorker = worker;
  worker.on("message", (message) => {
    if (message.type === "progress") sendToWindow("index:progress", { phase: "ocr", ...message.progress });
    else if (message.type === "done" || message.type === "error") {
      sendToWindow("index:progress", { phase: "ocr", done: targets.length, total: targets.length, finished: true, error: message.message });
      worker.terminate();
    }
  });
  worker.on("exit", () => { if (ocrWorker === worker) ocrWorker = null; });
  worker.postMessage({ type: "index", entries: targets });
}

// targets: { documents, images } (내용 색인 대상 문서·이미지)
function indexContentInWorker({ documents: targets, images }) {
  startOcr(images);
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "contentWorker.js"), { workerData: { dbPath: contentDbPath(), group: "documents" } });
    worker.on("message", (message) => {
      if (message.type === "progress") {
        sendToWindow("index:progress", { phase: "content", ...message.progress });
      } else if (message.type === "done") {
        resolve(message.summary);
        worker.terminate();
      } else if (message.type === "error") {
        reject(new Error(message.message));
        worker.terminate();
      }
    });
    worker.on("error", reject);
    worker.postMessage({ type: "index", entries: targets });
  });
}

ipcMain.handle("index:rebuild", () => {
  requireLicense();
  return runIndexing(rebuildIndex);
});

// 앱을 켤 때: 파일 목록은 저장된 것을 쓰고, 내용 색인만 이어서 만든다. 바뀌지 않은 파일은 건너뛴다.
// ---- 폴더 감시: 새로 생기거나 바뀌거나 지워진 파일을 몇 초 안에 목록·내용 색인에 반영한다 (전체 재색인 없이) ----
let watchers = [];
const changedPaths = new Set();
let flushTimer = null;
let delta = { added: new Map(), removed: new Set() }; // 마지막 전체 색인 뒤의 변경분 (앱을 다시 켜도 유지)
let deltaQueue = [];
let deltaWorker = null;

function loadDelta() {
  try {
    const saved = JSON.parse(fsSync.readFileSync(deltaFile(), "utf8"));
    delta = { added: new Map((saved.added || []).map((entry) => [entry.path, entry])), removed: new Set(saved.removed || []) };
  } catch {
    delta = { added: new Map(), removed: new Set() };
  }
}

// 감시하지 않는 곳: 캐시·임시 파일이 쉴 새 없이 바뀌는 시스템·앱 폴더(indexer.js의 isChurn — 직접 고른 검색 위치 안은 감시)와 이 앱의 데이터 폴더.
const MAX_CHANGES_PER_FLUSH = 500;
let deltaSaveTimer = null;

function shouldWatch(target) {
  const lower = target.toLocaleLowerCase();
  if (lower.startsWith(path.resolve(app.getPath("userData")).toLocaleLowerCase())) return false;
  return !isChurn(target, settings.roots.map((root) => path.resolve(root)));
}

// 변경분 파일은 30초에 한 번만 쓴다 (변경 때마다 쓰면 메인 프로세스가 붙잡힌다).
function saveDeltaLater() {
  deltaSaveTimer ||= setTimeout(() => {
    deltaSaveTimer = null;
    writeFileSafe(deltaFile(), JSON.stringify({ added: [...delta.added.values()], removed: [...delta.removed] }), "utf8").catch(() => {});
  }, 30_000);
}

function watchRoots() {
  for (const watcher of watchers) watcher.close();
  watchers = [];
  for (const rootPath of settings.roots) {
    try {
      const watcher = fsSync.watch(rootPath, { recursive: true }, (_, filename) => {
        if (!filename) return;
        const target = path.join(rootPath, filename.toString());
        if (!shouldWatch(target)) return;
        changedPaths.add(target);
        flushTimer ||= setTimeout(flushChanges, 3000);
      });
      watcher.on("error", () => {});
      watchers.push(watcher);
    } catch {
      // 감시할 수 없는 위치는 건너뛴다 (전체 색인으로 반영)
    }
  }
}

async function flushChanges() {
  flushTimer = null;
  // 한 번에 너무 많이 처리하지 않는다. 남은 것은 다음 차례에.
  const paths = [...changedPaths].slice(0, MAX_CHANGES_PER_FLUSH);
  for (const target of paths) changedPaths.delete(target);
  if (changedPaths.size) flushTimer ||= setTimeout(flushChanges, 3000);
  const added = [];
  const removed = [];
  for (const target of paths) {
    if (isExcluded(target, settings.excludedPaths)) continue;
    try {
      const stat = await fs.stat(target);
      const extension = stat.isFile() ? path.extname(target).slice(1).toLocaleLowerCase() : "";
      if (stat.isFile() || stat.isDirectory()) {
        added.push({ name: path.basename(target), path: target, kind: stat.isDirectory() ? "folder" : "file", extension });
      }
    } catch {
      removed.push(target);
    }
  }
  if (!added.length && !removed.length) return;
  await searchReady;
  const updated = await askSearchWorker("update", { query: { added, removed } }).catch(() => null);
  if (updated) meta.entryCount = updated.entryCount;
  recordChanges(added, removed);
}

// 목록에 반영한 변경을 변경분 파일에 적고, 새 문서·이미지는 내용 색인에 넣는다.
function recordChanges(added, removed) {
  for (const entry of added) {
    delta.added.set(entry.path, entry);
    delta.removed.delete(entry.path);
  }
  for (const target of removed) {
    delta.added.delete(target);
    delta.removed.add(target);
  }
  saveDeltaLater();
  // 내용 색인 대상(문서·이미지)은 작은 worker로 바로 처리한다. 지워진 파일은 전체 색인 때 정리된다.
  deltaQueue.push(...added.filter((entry) => entry.kind === "file" && SUPPORTED_EXTENSIONS.has(entry.extension)));
  runDeltaContent();
}

function runDeltaContent() {
  if (deltaWorker || !deltaQueue.length) return;
  const batch = [...new Map(deltaQueue.map((entry) => [entry.path, entry])).values()];
  deltaQueue = [];
  deltaWorker = new Worker(path.join(__dirname, "contentWorker.js"), { workerData: { dbPath: contentDbPath(), group: "delta" } });
  const finish = () => {
    deltaWorker?.terminate();
    deltaWorker = null;
    sendToWindow("index:changed", { count: batch.length });
    runDeltaContent();
  };
  deltaWorker.on("message", (message) => { if (message.type === "done" || message.type === "error") finish(); });
  deltaWorker.on("error", finish);
  deltaWorker.postMessage({ type: "index", entries: batch });
}

async function refreshContent(targets) {
  return indexSummary(await indexContentInWorker(targets));
}

// 켤 때: 꺼져 있던 동안 바뀐 폴더만 다시 읽어 목록을 따라잡은 뒤, 내용 색인을 이어서 한다 (바뀌지 않은 파일은 건너뜀).
async function catchUpThenContent(targets) {
  await searchReady;
  try {
    const result = await askSearchWorker("catchUp", { query: { roots: settings.roots, excludedPaths: settings.excludedPaths } },
      (progress) => sendToWindow("index:progress", { ...progress, phase: "catchUp" }));
    meta.entryCount = result.entryCount;
    if (result.added.length || result.removed.length) {
      recordChanges(result.added, result.removed);
      sendToWindow("index:changed", { count: result.added.length + result.removed.length });
    }
  } catch (error) {
    console.error("catch up", error);
  }
  return refreshContent(targets);
}

async function rebuildIndex() {
  await searchReady;
  const result = await indexRoots(settings.roots, {
    excludedPaths: settings.excludedPaths,
    onProgress: (progress) => sendToWindow("index:progress", progress)
  });
  // 색인 파일에는 예전 버전과 호환되도록 설정도 함께 적는다. 전체 색인이 변경분을 모두 담으므로 변경분은 비운다.
  await writeFileSafe(indexFile(), JSON.stringify({ ...settings, ...result }), "utf8");
  delta = { added: new Map(), removed: new Set() };
  await fs.rm(deltaFile(), { force: true });
  const targets = { documents: contentTargets(result.entries, "documents"), images: contentTargets(result.entries, "images") };
  searchReady = reloadIndex();
  await searchReady;
  return indexSummary(await indexContentInWorker(targets));
}

// 검색은 검색 worker가 한다 (메인 프로세스가 붙잡히면 한/영 전환 등 키 입력이 막힌다).
ipcMain.handle("search:run", async (_, query, filters) => {
  requireLicense();
  await searchReady;
  filters = filters || {};
  // namesOnly: 이름만 먼저 (내용 검색을 기다리지 않아 바로 나온다). 화면이 이것을 먼저 그리고 전체 결과로 바꾼다.
  if (filters.namesOnly) return askSearchWorker("search", { query, filters });
  const exact = await findContent(query);
  if (exact === STALE) return { stale: true };
  const result = await attachHits(await askSearchWorker("search", { query, filters, contentMatches: exact }), query);
  if (result.total >= FUZZY_BELOW) return result;
  // 정확히 일치한 것이 적으면 오탈자까지 맞춰 한 번 더 찾는다 (정확히 일치한 것 뒤에 붙는다)
  const fuzzy = await findContent(query, { fuzzy: true });
  if (fuzzy === STALE) return { ...result, stale: true };
  const widened = await attachHits(await askSearchWorker("search", { query, filters: { ...filters, fuzzy: true }, contentMatches: mergeContentMatches(exact, fuzzy) }), query);
  return { ...widened, fuzzyTried: true };
});
ipcMain.handle("item:open", (_, targetPath) => shell.openPath(targetPath));
ipcMain.handle("item:show", (_, targetPath) => shell.showItemInFolder(targetPath));
// 문서 안 위치로 바로 갈 수 없으므로, 일치한 문구를 복사해 두고 문서를 연다 (문서에서 Ctrl+F → Ctrl+V).
// 일치한 곳을 누르면 그 위치로 연다. 반환값 mode:
// moved(프로그램에서 그 쪽·슬라이드·칸으로 이동) | viewer(앱 안 PDF 보기) | preview(앱 안 텍스트 미리보기) | mail(앱 안 메일 보기) | copied(파일만 열고 문구 복사)
const TEXT_PREVIEW_EXTENSIONS = new Set(["txt", "csv", "md", "log"]);
ipcMain.handle("item:openAt", async (_, targetPath, phrase, target = {}, term = "") => {
  if (phrase) clipboard.writeText(String(phrase));
  const extension = path.extname(targetPath).slice(1).toLowerCase();
  if (TEXT_PREVIEW_EXTENSIONS.has(extension)) return { mode: "preview" };
  if (MAIL_EXTENSIONS.has(extension)) return { mode: "mail" };
  if (target && !target.attachment && await openAt(targetPath, target, phrase, term)) return { mode: "moved" };
  if (extension === "pdf" && target?.page) {
    openPdfViewer(targetPath, target.page);
    return { mode: "viewer" };
  }
  await openWithDefault(targetPath);
  return { mode: "copied" };
});

// 검색 결과에 한글 문서가 보이면 숨긴 한글을 미리 띄워, 누르면 바로 열리게 한다
ipcMain.handle("goto:warm", () => warmHwp());

// 기본 PDF 프로그램이 쪽을 받지 못하면 Electron(Chromium) PDF 보기로 그 쪽을 연다
function openPdfViewer(file, page) {
  const viewer = new BrowserWindow({
    width: 1000, height: 820, title: path.basename(file), icon: path.join(__dirname, "renderer", "icon.png"), autoHideMenuBar: true,
    webPreferences: { plugins: true, sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  viewer.setMenuBarVisibility(false);
  viewer.loadURL(`${pathToFileURL(file).href}#page=${Number(page) || 1}`);
}

// 텍스트 미리보기용 본문 (메모장은 특정 줄로 열 수 없어 앱 안에서 그 줄을 보여 준다)
ipcMain.handle("item:readText", async (_, targetPath) => {
  const stat = await fs.stat(targetPath);
  if (stat.size > 20 * 1024 * 1024) throw new Error("파일이 너무 커서 미리 볼 수 없습니다");
  return decodeText(await fs.readFile(targetPath));
});
ipcMain.handle("menu:action", (_, action) => {
  const webContents = window?.webContents;
  if (!webContents) return;
  if (action === "quit") app.quit();
  else if (action === "reload") webContents.reload();
  else if (action === "zoomIn") webContents.setZoomLevel(webContents.getZoomLevel() + 0.5);
  else if (action === "zoomOut") webContents.setZoomLevel(webContents.getZoomLevel() - 0.5);
  else if (action === "resetZoom") webContents.setZoomLevel(0);
  else if (action === "about") {
    dialog.showMessageBox(window, {
      type: "info",
      title: "FindInside 정보",
      message: "FindInside",
      detail: aboutText()
    });
  }
});
