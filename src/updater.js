"use strict";

// 설치 파일판 자동 업데이트 (2026-11-27)
// - 앱을 켜면 하루에 한 번 홈페이지의 최신 판 정보(latest.json)를 묻는다.
// - 더 새 판이 있으면 손님에게 묻고, [지금 업데이트]면 설치 파일을 받아 확인값(SHA-256)을 맞춰 본 뒤
//   앱을 닫고 설치 창 없이 같은 폴더에 덮어 깔고 다시 켠다.
// - 인터넷이 안 되거나, 사이트가 답하지 않거나, 받기에 실패하면 아무 말 없이 지금 판을 그대로 쓴다.
// - Store판은 Store가 업데이트하므로 하지 않는다. 개인용 설치판은 이 PC의 소스 폴더에서 다시 만들어 깐다.
// 이 파일에는 Electron을 쓰지 않는 부분만 둔다 (시험하기 쉽게). 화면·종료는 main.js가 한다.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");

const INFO_URL = "https://findinside.netlify.app/latest.json";
// 설치 파일은 이 주소에서만 받는다 (pages.dev 함수가 GitHub 릴리스에서 받아 넘겨주고, netlify.app은 그것을 프록시한다)
const ALLOWED_DOWNLOADS = ["https://findinside.pages.dev/download/", "https://findinside.netlify.app/download/"];
// 개인용 설치 폴더에 install-mine.js가 남기는 표시 파일
const PERSONAL_MARK = "personal-install.json";

// 시험할 때만: FINDINSIDE_UPDATE_INFO에 정보 파일 주소를 넣으면 그 주소에 묻고, 같은 곳(origin)에서 받는 것도 허락한다.
function sources(env = process.env) {
  const override = env.FINDINSIDE_UPDATE_INFO;
  if (!override) return { infoUrl: INFO_URL, allowed: ALLOWED_DOWNLOADS };
  return { infoUrl: override, allowed: [...ALLOWED_DOWNLOADS, `${new URL(override).origin}/`] };
}

// "1.0.10" > "1.0.9"처럼 숫자로 비교한다. a가 크면 양수.
function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function isAllowedUrl(url, allowed = ALLOWED_DOWNLOADS) {
  if (typeof url !== "string") return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // "../" 같은 것으로 다른 경로로 빠지지 않게, 정리된 주소로 비교한다
  return allowed.some((prefix) => parsed.href.startsWith(prefix));
}

// 정보 파일 내용을 검사한다. 이상하면 null (= 업데이트하지 않음)
function parseInfo(data, allowed = ALLOWED_DOWNLOADS) {
  if (!data || typeof data !== "object") return null;
  const { version, url, sha256 } = data;
  if (typeof version !== "string" || !/^\d+(\.\d+){1,3}$/.test(version)) return null;
  if (!isAllowedUrl(url, allowed)) return null;
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(sha256)) return null;
  const notes = typeof data.notes === "string" ? data.notes.slice(0, 500) : "";
  return { version, url, sha256: sha256.toLowerCase(), notes };
}

// 오늘 날짜(이 PC 시각 기준) "2026-11-27" — 하루에 한 번만 묻는 데 쓴다
function localDay(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

// 최신 판 정보를 묻는다. 실패하면 null
async function fetchInfo({ fetch, infoUrl, allowed, timeoutMs = 15_000 }) {
  try {
    const response = await fetch(infoUrl, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return parseInfo(await response.json(), allowed);
  } catch {
    return null;
  }
}

async function sha256File(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

// 받기에 실패하면(확인값이 다르거나 끊김) 잠시 뒤 다시 받는다(모두 세 번).
// 새 판을 막 올린 직후에는 내려받기 경로의 저장본(캐시)이 몇 분 동안 옛 파일을 줄 수 있어서다
// (2026-12-11 같은 번호로 다시 올렸을 때 실제로 옛 파일이 나왔다). 우리의 족보와 같은 방식.
async function downloadWithRetry({ tries = 3, waitMs = 5_000, onRetry = () => {}, ...options }) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    const file = await download(options);
    if (file) return file;
    if (attempt < tries) {
      onRetry(attempt);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  return null;
}

// 설치 파일을 dir에 받고 확인값을 맞춰 본다. 맞으면 파일 경로, 아니면(받기 실패 포함) 파일을 지우고 null
async function download({ fetch, info, dir, allowed = ALLOWED_DOWNLOADS, onProgress = () => {}, onCheck = () => {}, timeoutMs = 30 * 60_000 }) {
  if (!isAllowedUrl(info.url, allowed)) return null;
  const file = path.join(dir, `Find_Setup_v${info.version}.exe`);
  try {
    await fsp.mkdir(dir, { recursive: true });
    const response = await fetch(info.url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const total = Number(response.headers.get("content-length")) || 0;
    let received = 0;
    const out = fs.createWriteStream(file);
    try {
      for await (const chunk of response.body) {
        received += chunk.length;
        if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve));
        if (total) onProgress(Math.min(received / total, 1));
      }
    } finally {
      await new Promise((resolve) => out.end(resolve));
    }
    onCheck();
    if ((await sha256File(file)) !== info.sha256) throw new Error("확인값이 다릅니다");
    return file;
  } catch {
    await fsp.rm(file, { force: true }).catch(() => {});
    return null;
  }
}

// 작은따옴표 PowerShell 글자 (안의 '는 ''로)
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// PowerShell 진행 창 틀: 제목·큰 글·진행 막대·작은 글, 닫기 단추 없음, 늘 위.
// $script:closable이 $true가 되기 전에는 Alt+F4로도 닫히지 않는다.
// 창을 띄우지 못하면(.NET 창 부품이 없는 PC 등) 창 없이 같은 순서로 돈다.
// Step 함수가 0.5초마다 불리고, $true를 돌려주면 창이 닫히고 끝난다.
// 창이 화면에 뜨면 $ready 파일을 만든다(앱은 이것을 보고 닫힌다 — 빈 화면이 없게).
function windowRunner() {
  return [
    "$script:closable = $false",
    "$ui = $null",
    "try {",
    "  Add-Type -AssemblyName System.Windows.Forms, System.Drawing -ErrorAction Stop",
    "  [System.Windows.Forms.Application]::EnableVisualStyles()",
    "  $form = New-Object System.Windows.Forms.Form",
    "  $form.Text = 'FindInside 업데이트'",
    "  $form.ClientSize = New-Object System.Drawing.Size(460, 150)",
    "  $form.FormBorderStyle = 'FixedDialog'",
    "  $form.ControlBox = $false",
    "  $form.StartPosition = 'CenterScreen'",
    "  $form.TopMost = $true",
    "  $form.Font = New-Object System.Drawing.Font('Malgun Gothic', 10)",
    "  $big = New-Object System.Windows.Forms.Label; $big.SetBounds(20, 18, 420, 26); $big.Font = New-Object System.Drawing.Font('Malgun Gothic', 11, [System.Drawing.FontStyle]::Bold); $form.Controls.Add($big)",
    "  $bar = New-Object System.Windows.Forms.ProgressBar; $bar.SetBounds(20, 56, 420, 18); $bar.Maximum = 100; $form.Controls.Add($bar)",
    "  $small = New-Object System.Windows.Forms.Label; $small.SetBounds(20, 84, 420, 56); $small.ForeColor = [System.Drawing.Color]::DimGray; $form.Controls.Add($small)",
    "  $form.Add_FormClosing({ if (-not $script:closable) { $_.Cancel = $true } })",
    "  $ui = $form",
    "} catch { Write-Step ('창을 띄우지 못함: ' + $_) }",
    // 진행 창 글 바꾸기. percent가 음수면 막대가 왔다 갔다 한다(얼마나 남았는지 모를 때)
    "function Show-Status($title, $percent, $detail) {",
    "  if (-not $ui) { return }",
    "  $big.Text = $title; $small.Text = $detail",
    "  if ($percent -lt 0) { $bar.Style = 'Marquee' } else { $bar.Style = 'Continuous'; $bar.Value = [Math]::Max(0, [Math]::Min(100, [int]$percent)) }",
    "}",
    "Start-Up",
    "if ($ui) {",
    "  $timer = New-Object System.Windows.Forms.Timer",
    "  $timer.Interval = 500",
    "  $timer.Add_Tick({ if (Step) { $timer.Stop(); $script:closable = $true; $ui.Close() } })",
    "  $ui.Add_Shown({ Set-Content -LiteralPath $ready -Value 'ok'; $ui.Activate(); $timer.Start() })",
    "  [System.Windows.Forms.Application]::Run($ui)",
    "} else {",
    "  Set-Content -LiteralPath $ready -Value 'ok'",
    "  while (-not (Step)) { Start-Sleep -Milliseconds 500 }",
    "}",
    "Write-Step '끝'"
  ];
}

// 설치를 맡을 PowerShell 글. 앱 대신 작은 진행 창("FindInside를 새 버전으로 바꾸고 있습니다", 진행 막대)을 띄우고,
// 그 창이 뜬 뒤에 앱이 닫힌다. 앱이 닫히면 설치 파일을 창 없이(/S) 돌리며 진행률을 보여 주고,
// 끝나면 "다시 여는 중입니다..."를 띄운 채 앱을 다시 켜고, 앱 창이 뜨면(최대 30초) 닫힌다. 단계마다 update.log에 적는다.
// - 처음(1.0.7)에는 앱이 닫힌 뒤 1~2분 동안 아무 창도 보이지 않아 고장으로 보였다 (우리의 족보에서도 같은 문제를 고침).
// - 설치 진행률은 설치 폴더의 파일 수로 셈한다. electron-builder 설치 파일은 준비(약 17초, 파일 수 그대로) →
//   옛 파일 지우기(약 17초, 0까지 줄어듦) → 새 파일 넣기(약 18초, 다시 늚)로 간다(2026-12-13 이 PC에서 잼).
//   그래서 준비 0~30%(시간으로), 지우기 30~45%, 넣기 45~99%로 보인다.
// - 설치 파일 실행이 실패하면(백신이 막 받은 파일을 검사하는 중 등, 2026-12-11) 3초 뒤 다시 해 본다(모두 다섯 번).
// - 5분이 지나도 끝나지 않으면 안내하고 창을 닫을 수 있게 한다.
// (electron-builder 설치 파일: /S 조용히, --updated 업데이트로 알아봄 — 바탕화면 바로 가기를 다시 만들지 않아 자리가 그대로다)
function installerScript({ file, exe, pid, tempDir, ready }) {
  return [
    `$log = ${psQuote(path.join(tempDir, "update.log"))}`,
    `$ready = ${psQuote(ready || path.join(tempDir, "window-ready"))}`,
    "function Write-Step($text) { Add-Content -LiteralPath $log -Value ((Get-Date -Format 's') + ' ' + $text) -Encoding UTF8 }",
    `$appPid = ${Number(pid)}`,
    `$setup = ${psQuote(file)}`,
    `$exe = ${psQuote(exe)}`,
    "$dir = Split-Path -Parent $exe",
    "function Count-Files { try { return @([System.IO.Directory]::EnumerateFiles($dir, '*', 'AllDirectories')).Count } catch { return -1 } }",
    "function Start-Up {",
    "  Write-Step '시작'",
    "  $script:total = [Math]::Max(1, (Count-Files))",
    "  $script:state = 'wait'; $script:began = Get-Date; $script:since = Get-Date",
    "  $script:tries = 0; $script:pct = 0; $script:phase = 'prep'; $script:least = $script:total; $script:late = $false",
    "  Show-Status 'FindInside를 새 버전으로 바꾸고 있습니다.' 0 'FindInside가 닫히면 설치를 시작합니다. 끝나면 새 버전으로 저절로 다시 열립니다. 설정, 색인, 라이선스 정보는 그대로 유지됩니다.'",
    "}",
    "function Step {",
    "  if (-not $script:late -and ((Get-Date) - $script:began).TotalMinutes -ge 5) {",
    "    $script:late = $true; $script:closable = $true; Write-Step '5분이 지남'",
    "    Show-Status '업데이트가 끝나지 않았습니다.' -1 '홈페이지(findinside.netlify.app)에서 설치 파일을 내려받아 설치해 주십시오. 이 창은 닫으셔도 됩니다.'",
    "  }",
    "  switch ($script:state) {",
    "    'wait' {",
    // 앱이 닫히기를 1분까지 기다린다. 그래도 남아 있으면 끝낸다 (설정·색인은 강제 종료에도 안전하게 저장됨, safeWrite.js)
    "      if (-not (Get-Process -Id $appPid -ErrorAction SilentlyContinue)) { $script:state = 'start' }",
    "      elseif (((Get-Date) - $script:since).TotalSeconds -ge 60) { Write-Step '앱이 닫히지 않아 끝냄'; Stop-Process -Id $appPid -Force -ErrorAction SilentlyContinue }",
    "      return $false",
    "    }",
    "    'start' {",
    "      try {",
    "        $script:proc = Start-Process -FilePath $setup -ArgumentList '--updated','/S' -PassThru -ErrorAction Stop",
    "        $null = $script:proc.Handle",
    "        $script:since = Get-Date; $script:state = 'install'; Write-Step '설치 시작'",
    "      } catch {",
    "        $script:tries++; Write-Step ('설치 파일 실행 실패 ' + $script:tries + ': ' + $_)",
    "        if ($script:tries -ge 5) { $script:state = 'relaunch' } else { $script:retryAt = (Get-Date).AddSeconds(3); $script:state = 'retry' }",
    "      }",
    "      return $false",
    "    }",
    "    'retry' { if ((Get-Date) -ge $script:retryAt) { $script:state = 'start' }; return $false }",
    "    'install' {",
    "      if ($script:proc.HasExited) { Write-Step ('설치 끝 ' + $script:proc.ExitCode); $script:state = 'relaunch'; return $false }",
    "      $count = Count-Files",
    "      $seconds = ((Get-Date) - $script:since).TotalSeconds",
    "      $p = $script:pct",
    "      if ($count -ge 0) {",
    "        if ($script:phase -eq 'prep' -and $count -lt $script:total) { $script:phase = 'remove' }",
    "        if ($script:phase -eq 'remove' -and $count -gt $script:least + 2) { $script:phase = 'put' }",
    "        $script:least = [Math]::Min($script:least, $count)",
    "        if ($script:phase -eq 'prep') { $p = [Math]::Min(29, $seconds / 18 * 30) }",
    "        elseif ($script:phase -eq 'remove') { $p = 30 + (1 - $count / $script:total) * 15 }",
    "        else { $p = 45 + [Math]::Min(1, $count / $script:total) * 54 }",
    "      }",
    "      $script:pct = [Math]::Max($script:pct, [int]$p)",
    "      if (-not $script:late) { Show-Status 'FindInside를 새 버전으로 바꾸고 있습니다.' $script:pct ('설치 ' + $script:pct + '% — 끝나면 새 버전으로 저절로 다시 열립니다. 이 창을 닫지 마십시오.') }",
    "      return $false",
    "    }",
    "    'relaunch' {",
    "      if (-not $script:late) { Show-Status 'FindInside를 다시 여는 중입니다...' 100 '잠시만 기다려 주십시오.' }",
    "      try { Start-Process -FilePath $exe -ErrorAction Stop; Write-Step '앱 다시 켬' } catch { Write-Step ('앱을 다시 켜지 못함: ' + $_) }",
    "      $script:since = Get-Date; $script:state = 'opening'",
    "      return $false",
    "    }",
    "    'opening' {",
    // 새 앱 창이 뜰 때까지(최대 30초) 이 창을 남겨 둔다
    // 이 설치 폴더의 앱 창만 본다 (Store판이 함께 켜져 있으면 그 창을 새 창으로 잘못 보지 않게)
    "      $shown = Get-Process -Name FindInside -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -eq $exe }",
    "      if ($shown) { Write-Step '새 앱 창이 뜸'; return $true }",
    "      if (((Get-Date) - $script:since).TotalSeconds -ge 30) { Write-Step '30초 안에 앱 창이 뜨지 않음'; return $true }",
    "      return $false",
    "    }",
    "  }",
    "  return $false",
    "}",
    ...windowRunner()
  ].join("\r\n");
}

// 위 글을 따로 돌린다. 앱은 진행 창이 뜬 것(돌려준 ready 파일)을 확인한 뒤 스스로 닫는다. 실패하면 예외를 던진다(앱은 닫지 않는다).
// 앱이 직접 띄운 프로그램은 앱이 닫힐 때 함께 끝나 버릴 수 있다(2026-12-11 이 PC: 앱이 작업 개체(job)에 묶여 있으면
// 띄운 PowerShell이 시작하자마자 끝남). 그래서 Windows의 WMI(Win32_Process.Create)에 맡겨 앱과 상관없는
// 프로그램으로 띄운다. WMI를 못 쓰면(회사 PC 등) 예전처럼 직접 띄운다.
function runInstaller({ file, exe, pid, tempDir }) {
  fs.mkdirSync(tempDir, { recursive: true });
  const ready = path.join(tempDir, "window-ready");
  fs.rmSync(ready, { force: true });
  const script = path.join(tempDir, "install-update.ps1");
  // Windows PowerShell 5.1이 한글 경로를 읽게 BOM을 붙인다
  fs.writeFileSync(script, `﻿${installerScript({ file, exe, pid, tempDir, ready })}`, "utf8");
  // 진행 창이 보여야 하므로 "숨겨서 실행"은 쓰지 않는다(그러면 진행 창까지 숨는다, 2026-12-13 시험).
  // 대신 conhost --headless로 명령 창 자체를 만들지 않는다.
  const headless = path.join(process.env.WINDIR || "C:\\Windows", "System32", "conhost.exe");
  const note = (text) => fs.appendFileSync(path.join(tempDir, "update.log"), `${new Date().toISOString()} 앱: ${text}\r\n`, "utf8");
  const outside = launchOutside(`"${headless}" --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${script}"`, { hidden: false });
  if (outside.ok) {
    note("설치 글을 앱 밖에서(WMI) 띄움");
  } else {
    note(`WMI로 못 띄움(${outside.detail}) — 직접 띄움`);
    // windowsHide를 켜면 진행 창까지 숨는다. 명령 창은 conhost --headless로 만들지 않는다.
    const child = spawn(headless, ["--headless", "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], { detached: true, stdio: "ignore", windowsHide: false });
    child.on("error", () => {}); // 늦게 오는 실행 오류로 앱 전체가 오류 창을 띄우지 않게
    child.unref();
  }
  return ready;
}

// 파일이 생길 때까지 기다린다(최대 timeoutMs). 생기면 true
async function waitForFile(file, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fs.existsSync(file)) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

// ---- Store판 (2026-12-13, 우리의 족보와 같은 방식) ----
// 앱을 열 때마다 Microsoft Store에 이 앱의 새 버전을 직접 묻고(StoreContext), [지금 업데이트]면 Store를 열지 않고
// 창 없이 받아 설치한다. Store는 새 버전이 "있다"는 것만 알려 준다 — 판 번호는 읽지 않는다
// (우리의 족보가 판 번호를 읽으려다 오류가 나 창이 아예 안 뜬 적이 있다). Store 부품은 PowerShell로 부른다.
// 이 PowerShell은 앱이 띄우므로 앱과 같은 패키지 신원으로 돌아 Store가 이 앱으로 알아본다.
const STORE_PRODUCT_ID = "9MSTC81374SK";
const STORE_PAGE = `ms-windows-store://pdp/?ProductId=${STORE_PRODUCT_ID}`;
const RELAUNCH_TASK = "FindInsideRelaunchAfterUpdate";

// action: "check"(묻기만) 또는 "install"(창 없이 받아 설치). 결과를 "UPDATES n", "SILENT True", "STATE n" 줄로 찍는다.
function storeScript(action) {
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    "try {",
    "  Add-Type -AssemblyName System.Runtime.WindowsRuntime",
    "  $null = [Windows.Services.Store.StoreContext, Windows.Services.Store, ContentType = WindowsRuntime]",
    "  $methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }",
    "  function Wait-Op($op, $kind, [Type[]]$types) {",
    "    $m = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq $kind } | Select-Object -First 1",
    "    $task = $m.MakeGenericMethod($types).Invoke($null, @($op))",
    "    $null = $task.Wait(-1)",
    "    return $task.Result",
    "  }",
    "  $context = [Windows.Services.Store.StoreContext]::GetDefault()",
    "  $updates = Wait-Op ($context.GetAppAndOptionalStorePackageUpdatesAsync()) 'IAsyncOperation`1' @([System.Collections.Generic.IReadOnlyList[Windows.Services.Store.StorePackageUpdate]])",
    "  'UPDATES ' + @($updates).Count",
    "  'SILENT ' + $context.CanSilentlyDownloadStorePackageUpdates"
  ];
  if (action === "install") {
    lines.push(
      "  if (@($updates).Count -gt 0 -and $context.CanSilentlyDownloadStorePackageUpdates) {",
      "    $result = Wait-Op ($context.TrySilentDownloadAndInstallStorePackageUpdatesAsync($updates)) 'IAsyncOperationWithProgress`2' @([Windows.Services.Store.StorePackageUpdateResult], [Windows.Services.Store.StorePackageUpdateStatus])",
      "    'STATE ' + [int]$result.OverallState",
      "  }"
    );
  }
  lines.push("} catch { 'ERROR ' + ($_.Exception.Message -replace '\\s+', ' ') }");
  return lines.join("\r\n");
}

// 찍힌 줄을 읽는다 → { updates, silent, state, error }
function parseStoreOutput(text) {
  const out = { updates: 0, silent: false, state: null, error: null };
  for (const line of String(text).split(/\r?\n/)) {
    let m;
    if ((m = /^UPDATES (\d+)/.exec(line))) out.updates = Number(m[1]);
    else if ((m = /^SILENT (\w+)/.exec(line))) out.silent = m[1] === "True";
    else if ((m = /^STATE (\d+)/.exec(line))) out.state = Number(m[1]);
    else if ((m = /^ERROR (.*)/.exec(line))) out.error = m[1].trim();
  }
  return out;
}

// Store에 묻거나 설치를 맡긴다. 결과를 돌려준다(시간이 지나면 error).
function runStore(action, { timeoutMs = action === "install" ? 30 * 60_000 : 60_000 } = {}) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(storeScript(action), "utf16le").toString("base64");
    let text = "";
    let child;
    try {
      child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true });
    } catch (error) {
      resolve({ updates: 0, silent: false, state: null, error: String(error) });
      return;
    }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (chunk) => (text += chunk));
    child.on("error", (error) => (text += `\nERROR ${error.message}`));
    child.on("close", () => {
      clearTimeout(timer);
      const out = parseStoreOutput(text);
      if (!/^(UPDATES|ERROR)/m.test(text) && !out.error) out.error = "Store에서 답이 없습니다";
      resolve(out);
    });
  });
}

// Store판 업데이트 뒤 앱을 다시 여는 PowerShell 글 (작업 스케줄러가 앱 밖에서 돌린다).
// Store가 새 버전을 설치하면 Windows가 앱과 앱이 띄운 프로그램을 모두 닫으므로 앱 스스로는 다시 켤 수 없다.
// 1. 앱(pid)이 꺼질 때까지 기다린다(10분이 지나도 안 꺼지면 설치를 못 한 것 — 아무것도 안 하고 끝냄).
// 2. 손님이 그냥 닫은 것이면(앱이 닫히며 closed 파일을 남김) 아무것도 안 하고 끝낸다.
// 3. 꺼졌으면 작은 창("새 버전으로 바꾸고 있습니다")을 띄우고, 설치된 버전이 바뀌면 시작 메뉴와 같은 방식으로 앱을 연다.
//    5분이 지나도 안 바뀌면 지금 깔린 버전이라도 연다. 새 앱 창이 뜨면(최대 30초) 창을 닫는다.
// 4. 끝나면 작업을 지운다.
function relaunchScript({ family, oldVersion, pid, appId = "FindInside", folder }) {
  return [
    `$log = ${psQuote(path.join(folder, "relaunch.log"))}`,
    `$ready = ${psQuote(path.join(folder, "relaunch-ready"))}`,
    `$closedMark = ${psQuote(path.join(folder, "closed-by-user"))}`,
    "function Write-Step($text) { Add-Content -LiteralPath $log -Value ((Get-Date -Format 's') + ' ' + $text) -Encoding UTF8 }",
    `$pfn = ${psQuote(family)}; $old = ${psQuote(oldVersion)}; $appPid = ${Number(pid)}`,
    "Write-Step '다시 열기 작업 시작'",
    "$deadline = (Get-Date).AddMinutes(10)",
    "while ((Get-Date) -lt $deadline -and (Get-Process -Id $appPid -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 1 }",
    "$quit = $false",
    "if (Get-Process -Id $appPid -ErrorAction SilentlyContinue) { Write-Step '10분 안에 앱이 닫히지 않음'; $quit = $true }",
    "elseif (Test-Path -LiteralPath $closedMark) { Write-Step '손님이 앱을 닫음'; $quit = $true }",
    "Remove-Item -LiteralPath $closedMark -Force -ErrorAction SilentlyContinue",
    "if ($quit) {",
    `  schtasks.exe /Delete /TN ${RELAUNCH_TASK} /F | Out-Null`,
    "  exit",
    "}",
    "function Start-Up {",
    "  Write-Step '앱이 닫힘'",
    "  $script:state = 'install'; $script:since = Get-Date; $script:began = Get-Date",
    "  Show-Status 'FindInside를 새 버전으로 바꾸고 있습니다.' -1 'Microsoft Store가 새 버전을 설치하고 있습니다. 끝나면 FindInside가 저절로 다시 열립니다.'",
    "}",
    "function Step {",
    "  switch ($script:state) {",
    "    'install' {",
    "      $p = Get-AppxPackage | Where-Object PackageFamilyName -eq $pfn | Select-Object -First 1",
    "      $changed = $p -and $p.Version.ToString() -ne $old -and $p.Status -eq 'Ok'",
    "      $tooLong = ((Get-Date) - $script:since).TotalMinutes -ge 5",
    "      if (-not $changed -and -not $tooLong) { return $false }",
    "      if ($changed) { Write-Step ('새 버전 ' + $p.Version); Show-Status 'FindInside를 다시 여는 중입니다...' 100 '잠시만 기다려 주십시오.'; Start-Sleep -Seconds 2 }",
    "      else { Write-Step '5분이 지나도 버전이 그대로'; Show-Status '업데이트가 끝나지 않았습니다.' -1 '지금 버전으로 다시 엽니다. Microsoft Store 앱의 [라이브러리]에서 업데이트해 주십시오.' }",
    "      Start-Process explorer.exe (\"shell:AppsFolder\\\" + $pfn + '!' + " + psQuote(appId) + ")",
    "      Write-Step '앱 다시 켬'",
    "      $script:state = 'opening'; $script:since = Get-Date",
    "      return $false",
    "    }",
    "    'opening' {",
    // Store판(WindowsApps) 앱 창만 본다 (설치 파일판이 함께 켜져 있으면 그 창을 잘못 보지 않게, 2026-12-13 시험)
    "      $shown = Get-Process -Name FindInside -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -like '*\\WindowsApps\\*' }",
    "      if ($shown) { Write-Step '새 앱 창이 뜸'; return $true }",
    "      if (((Get-Date) - $script:since).TotalSeconds -ge 30) { Write-Step '30초 안에 앱 창이 뜨지 않음'; return $true }",
    "      return $false",
    "    }",
    "  }",
    "  return $true",
    "}",
    ...windowRunner(),
    `schtasks.exe /Delete /TN ${RELAUNCH_TASK} /F | Out-Null`
  ].join("\r\n");
}

// [지금 업데이트]를 누를 때 작업 스케줄러에 "다시 열기"를 맡긴다. 실패해도 업데이트는 계속한다(다시 켜지지만 않음).
// 글은 이 앱 전용 폴더(Packages\<패밀리>\LocalState)에 둔다 — 판이 바뀌어도 남고 앱 밖에서도 읽힌다.
// conhost --headless: 명령 창을 띄우지 않는다(-WindowStyle Hidden만으로는 Windows 11 터미널 창이 잠깐 보였다, 우리의 족보 2026-12-09).
function scheduleStoreRelaunch({ family, version, pid, localAppData }) {
  try {
    if (!family || !/^\d+(\.\d+){1,3}$/.test(version)) return false;
    const parts = version.split(".");
    while (parts.length < 4) parts.push("0");
    const folder = path.join(localAppData, "Packages", family, "LocalState");
    fs.mkdirSync(folder, { recursive: true });
    fs.rmSync(path.join(folder, "closed-by-user"), { force: true });
    const script = path.join(folder, "relaunch-after-update.ps1");
    fs.writeFileSync(script, `﻿${relaunchScript({ family, oldVersion: parts.join("."), pid, folder })}`, "utf8");
    const command = `conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${script}"`;
    const quiet = { windowsHide: true, timeout: 30_000 };
    const made = spawnSync("schtasks.exe", ["/Create", "/TN", RELAUNCH_TASK, "/TR", command, "/SC", "ONCE", "/ST", "23:59", "/F"], quiet);
    const ran = spawnSync("schtasks.exe", ["/Run", "/TN", RELAUNCH_TASK], quiet);
    return made.status === 0 && ran.status === 0;
  } catch {
    return false;
  }
}

// 설치를 못 했으면 "다시 열기" 작업을 지운다 (남겨 두면 손님이 나중에 앱을 닫을 때 창이 뜬다)
function cancelStoreRelaunch() {
  try {
    spawnSync("schtasks.exe", ["/Delete", "/TN", RELAUNCH_TASK, "/F"], { windowsHide: true, timeout: 30_000 });
  } catch {
    // 지우지 못해도 작업은 10분 뒤 스스로 끝난다
  }
}

// 손님이 앱을 그냥 닫았다는 표시. 다시 열기 작업이 이것을 보면 아무것도 하지 않는다.
// (Store가 설치하며 앱을 닫을 때는 앱이 강제로 끝나 이 표시를 남기지 못한다)
function markClosedByUser({ family, localAppData }) {
  try {
    fs.writeFileSync(path.join(localAppData, "Packages", family, "LocalState", "closed-by-user"), "1");
  } catch {
    // 표시를 못 남기면 작업이 5분 뒤 지금 버전을 다시 연다
  }
}

// WMI로 명령을 앱 밖에서(창 없이) 실행한다. 됐으면 true
function launchOutside(commandLine, { hidden = true } = {}) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const ps = [
    `$startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]${hidden ? 0 : 1} }`,
    `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${q(commandLine)}; ProcessStartupInformation = $startup }`,
    "exit [int]$r.ReturnValue"
  ].join("; ");
  try {
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps], { windowsHide: true, timeout: 30_000 });
    const detail = `결과 ${result.status}${result.error ? ` ${result.error.message}` : ""} ${String(result.stderr || "").trim().slice(0, 200)}`.trim();
    return { ok: result.status === 0, detail };
  } catch (error) {
    return { ok: false, detail: String(error) };
  }
}

// 개인용 설치판: 앱이 닫히기를 기다렸다가 소스 폴더에서 install-mine.js를 다시 돌리고 앱을 켠다.
// 진행 상황이 보이게 PowerShell 창을 띄운다 (빌드에 1~2분 걸린다).
function runPersonalUpdate({ mark, exe, pid, tempDir }) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const script = [
    "$Host.UI.RawUI.WindowTitle = 'FindInside (개인용) 업데이트'",
    "Write-Host 'FindInside(개인용)를 새 판으로 다시 만드는 중입니다. 1~2분 걸립니다. 이 창을 닫지 마십시오.'",
    `Wait-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue`,
    "Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue",
    `Set-Location -LiteralPath ${q(mark.source)}`,
    `& ${q(mark.node)} ${q(path.join(mark.source, "scripts", "install-mine.js"))}`,
    "if ($LASTEXITCODE -ne 0) { Write-Host ''; Write-Host '업데이트하지 못했습니다. 위 내용을 확인해 주십시오.'; Read-Host '엔터를 누르면 닫습니다'; exit 1 }",
    `Start-Process -FilePath ${q(exe)}`
  ].join("\r\n");
  fs.mkdirSync(tempDir, { recursive: true });
  const file = path.join(tempDir, "personal-update.ps1");
  // Windows PowerShell 5.1이 한글 경로를 읽게 BOM을 붙인다
  fs.writeFileSync(file, `﻿${script}`, "utf8");
  spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file], { detached: true, stdio: "ignore", windowsHide: false }).unref();
}

// 어떤 판인지: "installer"(설치 파일판), "personal"(개인용), null(업데이트 안 함: Store판·개발 중 실행)
function installKind({ isPackaged, windowsStore, exePath, productName = "FindInside" }) {
  if (!isPackaged || windowsStore) return null;
  const dir = path.dirname(exePath);
  if (fs.existsSync(path.join(dir, PERSONAL_MARK))) return "personal";
  // electron-builder 설치 파일로 깐 폴더에만 제거 프로그램이 있다
  if (fs.existsSync(path.join(dir, `Uninstall ${productName}.exe`))) return "installer";
  return null;
}

module.exports = {
  INFO_URL, ALLOWED_DOWNLOADS, PERSONAL_MARK, STORE_PAGE, RELAUNCH_TASK,
  sources, compareVersions, isAllowedUrl, parseInfo, localDay, readJson, fetchInfo, sha256File, download, downloadWithRetry,
  installerScript, runInstaller, waitForFile, runPersonalUpdate, installKind,
  storeScript, parseStoreOutput, runStore, relaunchScript, scheduleStoreRelaunch, cancelStoreRelaunch, markClosedByUser
};
