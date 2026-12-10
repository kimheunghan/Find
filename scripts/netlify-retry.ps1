# Netlify 홈페이지 다시 올리기 (작업 스케줄러 "FindInside-Netlify-Retry"가 매일 부른다)
#
# 2026-11-25 뒤로 Netlify 배포가 멈췄다 (월 한도 초과로 추정). 한도가 다시 채워지면
# 저장소에 이미 올라가 있는 홈페이지 수정분을 한꺼번에 반영하려고 만든 것이다.
#
# 하는 일:
#   1. findinside.netlify.app/latest.json의 판 번호가 저장소 site/latest.json과 같으면
#      반영된 것이므로 기록을 남기고 이 예약 작업을 지운다.
#   2. 다르면 "아직"이라고 기록만 남긴다.
#   (처음에는 빈 커밋을 푸시해 빌드를 일으키게 했으나, 12-05에 실제 푸시가 있었는데도 Netlify가 빌드하지 않아
#    소용이 없었다. 게다가 빈 커밋이 푸시되지 못하고 PC에만 쌓였다. 2026-12-11에 확인만 하도록 바꿈)
# 기록: %LOCALAPPDATA%\FindInside-netlify-retry.log
#
# 시험: powershell -File scripts\netlify-retry.ps1 -DryRun  (확인만 하고 작업 삭제는 하지 않는다)
param([switch]$DryRun)

$TaskName = "FindInside-Netlify-Retry"
$repo = Split-Path $PSScriptRoot -Parent
$log = Join-Path $env:LOCALAPPDATA "FindInside-netlify-retry.log"

function Write-Log($text) {
  $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm"), $text
  Add-Content -Path $log -Value $line -Encoding UTF8
  Write-Output $line
}

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$want = (Get-Content (Join-Path $repo "site\latest.json") -Raw -Encoding UTF8 | ConvertFrom-Json).version
$live = $null
try {
  $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $live = (Invoke-RestMethod "https://findinside.netlify.app/latest.json?t=$stamp" -TimeoutSec 30).version
} catch {
  $live = $null
}

if ($live -eq $want) {
  Write-Log "반영됨: netlify.app/latest.json = $live. 예약 작업을 지운다."
  if (-not $DryRun) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  exit 0
}

Write-Log "아직 반영 안 됨: 홈페이지 $(if ($live) { $live } else { '없음' }), 저장소 $want"
