const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { packageFamily, decide, fixStoreShortcut } = require("../src/storeShortcut");

const STORE_EXE = "C:\\Program Files\\WindowsApps\\kimheunghan.FindInside_1.0.8.0_x64__e0edtm1ypyj4j\\app\\FindInside.exe";
const AUMID = "kimheunghan.FindInside_e0edtm1ypyj4j!FindInside";
const ICON = "C:\\Users\\a\\AppData\\Local\\Packages\\kimheunghan.FindInside_e0edtm1ypyj4j\\LocalState\\FindInside.ico";

test("Store 바로 가기: 실행 파일 경로에서 패키지 패밀리 이름", () => {
  assert.strictEqual(packageFamily(STORE_EXE), "kimheunghan.FindInside_e0edtm1ypyj4j");
  assert.strictEqual(packageFamily("C:\\Users\\a\\AppData\\Local\\Programs\\FindInside\\FindInside.exe"), null);
  assert.strictEqual(packageFamily(""), null);
});

test("Store 바로 가기: 언제 고쳐 쓰는지", () => {
  // Windows가 만든 것(잠긴 설치 폴더를 가리킴) → 고침
  assert.strictEqual(decide({ existing: { target: STORE_EXE, args: "" }, aumid: AUMID, made: false, icon: ICON }), "write");
  assert.strictEqual(decide({ existing: { target: STORE_EXE, args: "" }, aumid: AUMID, made: true, icon: ICON }), "write");
  // 이미 맞음 → 그대로
  const good = { target: "C:\\Windows\\explorer.exe", args: `shell:AppsFolder\\${AUMID}`, icon: ICON };
  assert.strictEqual(decide({ existing: good, aumid: AUMID, made: true, icon: ICON }), "skip");
  // 맞게 여는데 그림만 다름 → 고침
  assert.strictEqual(decide({ existing: { ...good, icon: "C:\\old.ico" }, aumid: AUMID, made: true, icon: ICON }), "write");
  // 설치 파일판 바로 가기 → 건드리지 않음
  const exe = { target: "C:\\Users\\a\\AppData\\Local\\Programs\\FindInside\\FindInside.exe", args: "" };
  assert.strictEqual(decide({ existing: exe, aumid: AUMID, made: false, icon: ICON }), "skip");
  // 없음: 처음이면 만들고, 같은 판에서 손님이 지운 뒤면 다시 만들지 않음
  assert.strictEqual(decide({ existing: null, aumid: AUMID, made: false, icon: ICON }), "write");
  assert.strictEqual(decide({ existing: null, aumid: AUMID, made: true, madeVersion: "1.0.9.0", version: "1.0.9.0", icon: ICON }), "skip");
  // 업데이트로 판이 바뀐 뒤 없으면(Windows가 지우고 안 만듦) 다시 만듦. 1.0.9 이전 판이 남긴 빈 표시도 판이 다른 것으로 봄
  assert.strictEqual(decide({ existing: null, aumid: AUMID, made: true, madeVersion: "1.0.9.0", version: "1.0.10.0", icon: ICON }), "write");
  assert.strictEqual(decide({ existing: null, aumid: AUMID, made: true, madeVersion: "", version: "1.0.10.0", icon: ICON }), "write");
});

test("Store 바로 가기: 판 번호를 표시 파일에 적고, 업데이트 뒤 없어진 바로 가기는 다시 만든다", () => {
  const { packageVersion } = require("../src/storeShortcut");
  assert.strictEqual(packageVersion(STORE_EXE), "1.0.8.0");
  assert.strictEqual(packageVersion("C:\\Programs\\FindInside\\FindInside.exe"), null);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "findinside-shortcut-ver-"));
  const make = (version) => {
    const pkg = path.join(root, "WindowsApps", `kimheunghan.FindInside_${version}_x64__e0edtm1ypyj4j`);
    fs.mkdirSync(path.join(pkg, "app"), { recursive: true });
    fs.mkdirSync(path.join(pkg, "assets"), { recursive: true });
    fs.writeFileSync(path.join(pkg, "assets", "FindInside.ico"), "그림");
    return path.join(pkg, "app", "FindInside.exe");
  };
  const desktop = path.join(root, "desktop");
  const data = path.join(root, "data");
  fs.mkdirSync(desktop);
  fs.mkdirSync(data);
  const shell = { readShortcutLink: () => ({}), writeShortcutLink: () => true };
  const run = (exePath) => fixStoreShortcut({ shell, exePath, desktopDir: desktop, dataDir: data, localAppData: path.join(root, "Local"), windir: "C:\\Windows" });
  const v9 = make("1.0.9.0");
  assert.strictEqual(run(v9), "write"); // 처음
  assert.strictEqual(fs.readFileSync(path.join(data, "desktop-icon-made"), "utf8"), "1.0.9.0");
  assert.strictEqual(run(v9), "skip"); // 같은 판에서 없음 = 손님이 지움
  assert.strictEqual(run(make("1.0.10.0")), "write"); // 업데이트 뒤 없음 = 다시 만듦
});

test("Store 바로 가기: 고쳐 쓸 때 시작 메뉴와 같은 방식으로 쓰고 그림은 LocalState로", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "findinside-shortcut-"));
  const pkg = path.join(root, "WindowsApps", "kimheunghan.FindInside_1.0.8.0_x64__e0edtm1ypyj4j");
  fs.mkdirSync(path.join(pkg, "app"), { recursive: true });
  fs.mkdirSync(path.join(pkg, "assets"));
  fs.writeFileSync(path.join(pkg, "assets", "FindInside.ico"), "그림");
  const desktop = path.join(root, "desktop");
  const data = path.join(root, "data");
  fs.mkdirSync(desktop);
  fs.mkdirSync(data);
  const exePath = path.join(pkg, "app", "FindInside.exe");
  fs.writeFileSync(path.join(desktop, "FindInside.lnk"), "");
  const written = [];
  const shell = {
    readShortcutLink: () => ({ target: exePath, args: "", icon: "" }),
    writeShortcutLink: (file, operation, options) => { written.push({ file, operation, options }); return true; }
  };
  const localAppData = path.join(root, "Local");
  const result = fixStoreShortcut({ shell, exePath, desktopDir: desktop, dataDir: data, localAppData, windir: "C:\\Windows" });
  assert.strictEqual(result, "write");
  assert.strictEqual(written.length, 1);
  assert.strictEqual(written[0].options.target, path.join("C:\\Windows", "explorer.exe"));
  assert.strictEqual(written[0].options.args, `shell:AppsFolder\\${AUMID}`);
  const icon = path.join(localAppData, "Packages", "kimheunghan.FindInside_e0edtm1ypyj4j", "LocalState", "FindInside.ico");
  assert.strictEqual(written[0].options.icon, icon);
  assert.strictEqual(fs.readFileSync(icon, "utf8"), "그림");
  assert.ok(fs.existsSync(path.join(data, "desktop-icon-made")));
  // Store판이 아니면 아무것도 안 함
  assert.strictEqual(fixStoreShortcut({ shell, exePath: "C:\\Programs\\FindInside\\FindInside.exe", desktopDir: desktop, dataDir: data, localAppData }), "not-store");
});
