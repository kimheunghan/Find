// Store판 바탕화면 바로 가기 맞추기 (우리의 족보 Store판과 같은 방식)
//
// Store판은 설치할 때 Windows가 바탕화면에 "FindInside" 바로 가기를 만든다
// (build/appx-extensions.xml의 desktop7:Shortcut). 그런데 이 바로 가기는 판마다 이름이 바뀌는
// 잠긴 설치 폴더(C:\Program Files\WindowsApps\kimheunghan.FindInside_1.0.8.0_x64__…\app\FindInside.exe)를
// 직접 가리켜, 족보에서는 다른 PC에서 "액세스할 수 없습니다" 오류가 났다.
// 그래서 앱이 켜질 때마다 그 바로 가기를 시작 메뉴와 같은 방식
// (explorer.exe shell:AppsFolder\<패키지>!FindInside)으로 고쳐 쓴다. 그러면 늘 지금 깔린 판이 열린다.
// - 바로 가기가 없으면 처음 한 번만 만든다. 그 뒤 손님이 지우면 다시 만들지 않는다.
//   단, 업데이트로 판이 바뀐 뒤에 없으면 다시 만든다 — Store 업데이트 때 Windows가 바로 가기를 지우기만 하고
//   다시 만들지 않은 PC가 있었다(2026-12-14 회사 PC, 1.0.8 → 1.0.9). 그래서 표시 파일에 그때 판 번호를 적어 둔다.
// - 설치 파일판(exe)처럼 다른 곳을 여는 바로 가기는 건드리지 않는다.
// - 아이콘 그림은 판마다 바뀌지 않는 앱 전용 폴더(Packages\<패키지>\LocalState)에 둔다.
// - 실패해도 앱은 그대로 켜진다.
const fs = require("node:fs");
const path = require("node:path");

const SHORTCUT = "FindInside.lnk";
const APP_ID = "FindInside"; // package.json build.appx.applicationId와 같아야 한다
const ICON = "FindInside.ico"; // build/appx/FindInside.ico → 패키지의 assets\FindInside.ico
const MADE_MARK = "desktop-icon-made";

// 실행 파일 경로에서 패키지 패밀리 이름을 얻는다.
// …\WindowsApps\<이름>_<판>_<CPU>_<리소스>_<게시자 ID>\app\FindInside.exe → <이름>_<게시자 ID>
function packageFamily(exePath) {
  const parts = String(exePath || "").split(/[\\/]/);
  const at = parts.findIndex((part) => part.toLowerCase() === "windowsapps");
  if (at < 0 || !parts[at + 1]) return null;
  const pieces = parts[at + 1].split("_");
  if (pieces.length !== 5 || !pieces[0] || !pieces[4]) return null;
  return `${pieces[0]}_${pieces[4]}`;
}

// 실행 파일 경로에서 패키지 판 번호("1.0.9.0")를 얻는다. Store판이 아니면 null
function packageVersion(exePath) {
  const parts = String(exePath || "").split(/[\\/]/);
  const at = parts.findIndex((part) => part.toLowerCase() === "windowsapps");
  const pieces = at < 0 || !parts[at + 1] ? [] : parts[at + 1].split("_");
  return pieces.length === 5 && pieces[1] ? pieces[1] : null;
}

// 지금 바로 가기를 보고 무엇을 할지 정한다. existing: 읽은 바로 가기({target, args}) 또는 null(없음).
// made: 전에 바로 가기를 맞춘 적이 있는지, madeVersion: 그때 판 번호(1.0.9 이전 판이 남긴 표시는 ""), version: 지금 판 번호.
// 돌려주는 값: "write"(만들거나 고쳐 씀), "skip"(그대로 둠)
function decide({ existing, aumid, made, madeVersion = "", version = "", icon }) {
  if (!existing) {
    if (!made) return "write"; // 처음
    // 같은 판에서 없어졌으면 손님이 지운 것 — 다시 만들지 않는다. 판이 바뀌었으면 업데이트가 지운 것 — 다시 만든다.
    return madeVersion !== version ? "write" : "skip";
  }
  const target = String(existing.target || "").toLowerCase();
  const args = String(existing.args || "").trim().toLowerCase();
  const opensByName = target.endsWith("\\explorer.exe") && args === `shell:appsfolder\\${aumid}`.toLowerCase();
  if (opensByName) {
    return String(existing.icon || "").toLowerCase() === String(icon).toLowerCase() ? "skip" : "write";
  }
  // Windows가 만든 것(잠긴 설치 폴더를 가리킴)만 고친다. 설치 파일판 등 다른 곳을 여는 것은 그대로.
  return target.includes("\\windowsapps\\") ? "write" : "skip";
}

// 아이콘 그림을 판마다 바뀌지 않는 폴더로 복사하고 그 경로를 돌려준다. 못 하면 패키지 안 그림.
function stableIcon({ exePath, family, localAppData }) {
  const source = path.join(path.dirname(exePath), "..", "assets", ICON);
  const folder = path.join(localAppData, "Packages", family, "LocalState");
  const target = path.join(folder, ICON);
  try {
    if (!fs.existsSync(target) || fs.statSync(target).size !== fs.statSync(source).size) {
      fs.mkdirSync(folder, { recursive: true });
      fs.copyFileSync(source, target);
    }
    return target;
  } catch {
    return source;
  }
}

// Store판일 때 앱이 켜지면 부른다. shell: Electron의 shell(readShortcutLink·writeShortcutLink).
function fixStoreShortcut({ shell, exePath, desktopDir, dataDir, localAppData, windir }) {
  const family = packageFamily(exePath);
  if (!family) return "not-store";
  const aumid = `${family}!${APP_ID}`;
  const file = path.join(desktopDir, SHORTCUT);
  const mark = path.join(dataDir, MADE_MARK);
  const made = fs.existsSync(mark);
  const version = packageVersion(exePath) || "";
  let madeVersion = "";
  try {
    madeVersion = made ? fs.readFileSync(mark, "utf8").trim() : "";
  } catch {}
  let existing = null;
  if (fs.existsSync(file)) {
    try {
      const link = shell.readShortcutLink(file);
      existing = { target: link.target, args: link.args, icon: link.icon };
    } catch {
      existing = { target: "", args: "", icon: "" };
    }
  }
  const icon = stableIcon({ exePath, family, localAppData });
  const action = decide({ existing, aumid, made, madeVersion, version, icon });
  if (action === "write") {
    shell.writeShortcutLink(file, "create", {
      target: path.join(windir || "C:\\Windows", "explorer.exe"),
      args: `shell:AppsFolder\\${aumid}`,
      cwd: "",
      icon,
      iconIndex: 0,
      appUserModelId: aumid
    });
  }
  try {
    fs.writeFileSync(mark, version);
  } catch {}
  return action;
}

module.exports = { SHORTCUT, APP_ID, packageFamily, packageVersion, decide, stableIcon, fixStoreShortcut };
