# FindInside PC 앱 진행 기록

이 문서는 구현 진행 기록이며 제품 범위의 최종 기준은 `docs/FindInside-기획문서.md`다.

## 현재: 1.0.5 — 검색 속도·켤 때 따라잡기·띄어쓰기·오탈자 (2026-10-26)

### 완료

**1단계 — 파일 이름 검색**
- 검색 위치·제외 폴더 선택, 파일명·폴더명·경로 색인과 검색, 파일 열기·폴더에서 보기
- 폴더 감시(`fs.watch`)로 신규·수정·삭제 자동 반영, 변경분은 `findinside-delta.json`

**2단계 — 문서 내용 검색** (ADR-0001, ADR-0002)
- SQLite FTS5 + 한국어 2글자 단위 토큰, 한 글자 색인, OCR 모음 혼동 색인
- TXT·CSV·PDF·DOCX·XLSX·PPTX·HWP·HWPX 추출, 쪽·표·셀·슬라이드 위치
- 검색·추출을 worker로 분리해 입력 멈춤과 한/영 전환 막힘 해결

**3단계 — 이미지 속 글자**
- Windows.Media.Ocr 상주 프로세스, 2배 확대, 세로쓰기 다시 읽기, 낮은 우선순위
- 한자 한글음(Unihan kHangul) 검색

**4단계 — 메일** (ADR-0004)
- MSG·EML 파일과 첨부(3단계 깊이까지)
- IMAP(imapflow)·POP3(직접 구현) 계정, 비밀번호는 DPAPI 암호화
- 메일 탭, 편지함 선택, 묶음을 먼저 받고 해석(연결 끊김 방지), 끊기면 다시 접속

**5단계 — 검색 화면 다듬기**
- 분류 탭, 정렬(관련도·최신순), 날짜 표시, 검색 중·실패·색인 진행 안내
- 메일 탭에서는 PC용 조건(검색 범위·확장자)을 숨김

**6단계 — 판매 준비**
- 14일 체험, Lemon Squeezy 라이선스 키(활성화·확인·해제), 앱 아이콘
- 이용약관·개인정보처리방침·오픈소스 고지(`legal/` → `src/legal/`, `site/`)
- 판매 페이지(`web/` → `site/`, https://findinside.pages.dev — Cloudflare Pages. 옛 주소 findinside.netlify.app은 넘겨줄 예정)
- 테스트 모드에서 시험 구매 → 받은 키로 설치된 앱 활성화까지 확인 (PC 1/2 등록)
- 체험판 설치 파일 배포: 공개 저장소 kimheunghan/findinside-download 릴리스 (`releases/latest/download/Find_Setup.exe`)

**7단계 — Microsoft Store (1.0.0 공개, 1.0.1 업데이트 준비)**
- 개인 개발자 계정(무료), 앱 FindInside, Store ID `9MSTC81374SK`, https://apps.microsoft.com/detail/9MSTC81374SK
- 스토어용 MSIX 패키지 `npm run dist:store` (스토어가 서명 → 인증서 불필요, Windows·V3 경고 없음)
- 무료 앱 + 외부 결제(Lemon Squeezy) 선언, 연령 등급 3+, 한국어 목록
- 판매 페이지 기본 버튼을 "Microsoft Store에서 무료 체험"으로, 설치 파일 직접 받기는 보조 링크

**1.0.1**
- 검색 결과 파일 이름 앞에 형식을 색깔로 표시 (HWP 파랑, 엑셀 초록, PDF 빨강, 이미지 주황, 메일 보라) — 판매 페이지 예시 화면과 일치
- 검색 위치 경로가 길면 옆 화면을 덮던 문제 수정
- 스토어 스크린샷용 예시 문서 스크립트 (`scripts/store-demo.js`, `scripts/store-demo-media.js`)

**1.0.2**
- 한글 쪽 번호 정확도, 검색 결과를 누르면 그 위치로 열기, 앱 안 메일 보기·첨부 열기, 창 닫을 때 오류
- HTML 메일을 메일 보기에서 원래 모양(문단·줄바꿈·표·본문 이미지)으로 표시

**1.0.3**
- 메일 본문의 주소를 누르면 기본 웹브라우저로 열린다. HTML 메일은 sandbox 때문에 눌러도 아무 일이 없었고, 글자 메일은 주소가 링크도 아니었다 (`openMailLink`·`linkifyElement`)
- 글자 메일은 주소를 먼저 링크로 바꾼 뒤 검색어를 강조한다 (순서가 반대면 강조가 주소를 끊는다)
- 열 수 있는 주소는 `http`·`https`·`mailto`만 (`file:` 등은 그대로 막는다)

**1.0.4**
- Lemon Squeezy 실제 판매(Live) 전환: 결제 링크를 Live 상품으로, `productId`를 `[1397740, 1420193]`(테스트·Live)로 — 어느 쪽 키든 활성화된다 (`checkProduct`)
- 색인·메일 가져오기 중 자동 새로 고침이 "검색 중"을 띄우고 목록을 매번 다시 그려 몇 초마다 깜빡이던 것: 자동 새로 고침은 조용히 하고, 결과가 달라졌을 때만 다시 그린다 (`runSearch({ quiet: true })`)
- 자동 새로 고침이 결과를 다시 그리면 목록이 맨 위로 튀고, 누르려던 칸이 바뀌어 다른 항목(메일)이 열렸다: 마우스가 결과 위에 있거나 메일 보기가 열려 있으면 미뤘다가 벗어날 때 그리고(`deferredResult`), 다시 그릴 때는 스크롤 위치를 지킨다

**1.0.5 (2026-10-26 배포 — GitHub 릴리스 v1.0.5, 스토어는 제출 대기)** — "켤 때마다 색인하나?", "에브리띵처럼 빨라야", "띄어쓰기·오탈자도 찾아야"
- **켤 때 따라잡기** (`indexer.js` `catchUp`): 전에는 켤 때 저장된 이름 목록을 그대로 써서, 앱이 꺼져 있던 동안 생긴 파일은 "다시 색인"을 누를 때까지 안 나왔다. 이제 폴더마다 수정 시각만 확인하고(NTFS는 폴더 안에서 파일이 생기거나 지워지거나 이름이 바뀌면 폴더 시각이 바뀐다), 바뀐 폴더만 다시 읽는다. 실측(C:\·D:\ 66만 개): 0.4~2초. 폴더 시각은 색인 파일의 폴더 항목 `mtime`에 적는다(형식 2). 1.0.4까지의 옛 목록은 첫 따라잡기 때 감시 대상 폴더를 모두 다시 읽어(2초) 시각을 적고, 그 뒤로는 시각만 본다 — 전체를 다시 만들지 않는다. 에브리띵은 NTFS 변경 기록(USN 저널)을 읽지만 관리자 권한이 필요해 이 방식을 택했다. 폴더 감시가 폴더만 지우고 남긴 안쪽 항목도 이때 정리한다
- Temp·AppData·Windows 같은 늘 바뀌는 폴더(`CHURN_PATH`)는 감시·따라잡기에서 뺀다(전과 같음). 단 사용자가 그런 곳(예: `D:\tmp\자료`)을 검색 위치로 직접 골랐으면 그 안은 뺀다고 보지 않는다 (`isChurn`)
- **전체 색인 4~6배 빠르게**: 폴더를 하나씩 읽던 것을 16개씩 동시에 읽는다. C:\ 74만 개 101초 → 16~23초
- **이름 결과 먼저**: 전에는 파일 내용 검색(내용 DB 8.7GB, 디스크에서 처음 읽을 때 2~5초)이 끝나야 결과가 한꺼번에 떴다. 이제 화면이 이름만 먼저 찾아(0.1~0.3초) 그리고, 내용 결과가 오면 바꾼다("파일 내용에서도 찾는 중…"). 내용 검색은 따로 띄운 `contentSearchWorker.js`가 하고, 그동안 새 검색어가 오면 아직 시작 안 한 이전 요청은 버린다 (줄 서서 다 돌면 마지막 검색이 한참 늦었다)
- **내용 검색 자체를 빠르게** (사용자 화면에서 "ai 질의 유형" 14초 넘게 "검색 중"): 맞는 조각 번호는 FTS 색인에서 0.1초 안에 나오는데, 조각마다 본문 행(8.7GB)을 읽어 파일을 알아내고 맞는 파일 수천 개 전부의 미리보기를 만들고 있었다 — 내용 색인이 도는 중이면 "ai" 하나에 20초. 이제 (1) 조각 번호 → 파일을 메모리 표로 바꾼다(한 파일의 조각 번호는 이어져 있어 파일마다 [처음, 끝] 구간만, 켤 때 3~5초 미리 만듦 — `contentLookup`), (2) 미리보기는 화면에 보일 200개만 따로 만든다(`contentHits`, main의 `attachHits`). 같은 검색 30초 남짓 → 0.4~0.9초, 앱 화면에서 첫 결과 0.5초·끝까지 1.9초. 결과·미리보기가 예전 방식과 같은지 테스트로 견준다
- 두 글자 영문("ai")은 그 낱말만 찾는다 (전에는 ai로 시작하는 낱말 aim·air…까지)
- 이름 결과를 먼저 보여 준 뒤에는 "파일 목록을 불러오는 중…" 경고 대신 "아래는 이름으로 찾은 결과입니다. 파일 내용에서도 찾는 중…"
- 영문·숫자 한 글자("a")는 내용에서 찾지 않는다 — 거의 모든 문서에 있어 29초 걸렸다. 이름 정렬도 빨리(65만 개 결과 1.3초 → 0.5초)
- **띄어쓰기**: "설치정보"로 검색하면 본문의 "설치 정보"·"보고 서"(한 군데 띄어 쓴 것)와 이름 "설치 정보.xlsx"·"설치_정보.docx"도 찾는다 (`toMatchPhrase`가 나눈 형태를 OR로 더함, 이름은 띄어쓰기·밑줄을 뺀 이름 `compact`). 반대 방향("설치 정보" → "설치정보")은 전부터 됐다. 미리보기 강조도 같은 규칙
- **오탈자** (`fuzzy.js`): 정확히 맞는 결과가 30개 미만이면 한 글자만 다른 말로 한 번 더 찾아 뒤에 "비슷한 말"로 붙인다. 한글은 자모 하나(견젹서 → 견적서, 회의룩 → 회의록, 3음절 이상만 — 2음절은 "보고" → "보모"처럼 엉뚱한 게 너무 많다), 영문은 한 글자 바뀜·빠짐·더함·이웃 자리 바뀜(reprot → report, 4글자 이상). 내용은 색인에 실제 있는 낱말(`fts5vocab`)로만 고쳐 찾고, 고친 말 하나당 파일 200개까지

### 다음

1. 스토어에 1.0.5 패키지 제출 + "이 버전의 새로운 기능" 글 (`docs/다음-할-일.md` 2번) — 제출마다 첫 줄에 버전 적기
2. Lemon Squeezy 테스트 상품 내리기, 상품 Files에 설치 파일, 2단계 인증
3. 휴대폰에서 설치 파일 링크가 GitHub 앱으로 열리는 것 (`docs/다음-할-일.md` 2-1번, 미정)
4. 코드 서명은 보류 (스토어 배포로 대체, 설치 파일 직접 받기에는 경고가 남음)
5. DOC·XLS·PPT, `AND`/`OR`/`NOT`, 날짜 조건
6. 자동 업데이트, Microsoft 365 연결, 의미 검색, 육안 검수·수집함

### 알려진 주의점

- **Store판 바탕화면 바로 가기 (2026-12-11, 다음 판부터, 우리의 족보 Store판과 같은 방식)**: 전에는 Store판에 바로 가기가 없었다(electron-builder 기본값이라 아무도 넣지 않았음). 이제 `build/appxmanifest.xml`(electron-builder 기본 틀 + `desktop7` 이름공간, `package.json` `appx.customManifestPath`)과 `build/appx-extensions.xml`(`desktop7:Shortcut File="[{Desktop}]\FindInside.lnk"`, `customExtensionsPath`)로 Windows가 설치 때 바로 가기를 만든다. 그림은 `build/appx/FindInside.ico`(= `build/icon.ico`) → 패키지 `assets\FindInside.ico`. `maxVersionTested`는 족보처럼 10.0.26100.0. Windows가 만든 바로 가기는 판마다 바뀌는 잠긴 설치 폴더를 직접 가리켜 족보에서 "액세스할 수 없습니다" 오류가 났으므로, 앱이 켜질 때(3초 뒤) `src/storeShortcut.js`가 시작 메뉴와 같은 방식(`explorer.exe shell:AppsFolder\kimheunghan.FindInside_e0edtm1ypyj4j!FindInside`)으로 고쳐 쓰고, 그림은 `%LOCALAPPDATA%\Packages\<패키지>\LocalState\FindInside.ico`에 둔다. 바로 가기가 없으면 처음 한 번만 만들고(`%APPDATA%\FindInside\desktop-icon-made` 표시), 손님이 지우면 다시 만들지 않는다. 설치 파일판 바로 가기(설치 폴더가 WindowsApps가 아님)는 건드리지 않는다. 주의: 설치 파일판과 Store판을 둘 다 깐 PC(이 PC)는 바로 가기 이름이 같아 Store 설치 때 Windows가 덮어쓸 수 있다. 확인: 시험 패키지(1.0.8, `release/shortcut-test`, 지움)를 만들어 설명서에 바로 가기 항목·그림이 들어가고 makeappx 검사를 통과함.

**실제 설치 시험 (2026-12-11, 이 PC)**: 이름을 달리한 시험판(`kimheunghan.FindInsideTest`, 게시자 `CN=FindInsideTest`) 1.0.8·1.0.9를 시험 인증서로 서명해 깔아 봄. 결과:
1. 1.0.8 설치 → Windows가 바탕화면 `FindInside.lnk`를 만듦. 대상은 잠긴 설치 폴더(`…\WindowsApps\…_1.0.8.0_…\app\FindInside.exe`). **같은 이름의 설치 파일판 바로 가기를 덮어씀**(예상대로).
2. 앱을 한 번 켜자 3초 뒤 대상이 `explorer.exe shell:AppsFolder\…!FindInside`, 그림이 `Packages\…\LocalState\FindInside.ico`로 바뀜.
3. 1.0.8을 켜 둔 채 1.0.9 설치(`Add-AppxPackage -ForceApplicationShutdown`, Store 업데이트와 같은 상황) → 앱이 강제로 닫힘(다시 켜지지 않음), 설정 파일 정상. **Windows가 바로 가기를 다시 잠긴 폴더(1.0.9) 쪽으로 써 놓음**(족보에서 본 것과 같음).
4. 그 바로 가기로 열면 1.0.9가 열리고, 다시 shell:AppsFolder 방식으로 고쳐짐.
5. 바로 가기를 지우고 다시 켜면 다시 만들지 않음.
시험 뒤 시험판·인증서를 지우고 원래 바로 가기를 되돌림. 이 방법으로 다시 시험하려면: `New-SelfSignedCertificate`(CurrentUser\My, 코드 서명) → `.pfx`·`.cer` 내보내기 → electron-builder로 `--config.appx.identityName=kimheunghan.FindInsideTest --config.appx.publisher=CN=FindInsideTest --config.extraMetadata.version=<판>`을 다른 출력 폴더에 빌드 → 서명은 electron-builder에 든 옛 signtool이 이 Windows에서 안 되므로 NuGet `Microsoft.Windows.SDK.BuildTools`의 `bin\10.0.26100.0\x64\signtool.exe sign /fd SHA256 /f test.pfx /p <암호>` → `.cer`를 `Cert:\LocalMachine\TrustedPeople`에 넣기(관리자 확인 창, 사장님이 [예]) → `Add-AppxPackage`. 끝나면 `Remove-AppxPackage`·인증서 지우기(다시 관리자 확인).
2026-12-11 사장님 지시로 이 PC의 개발자 모드를 켰다(`HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock` `AllowDevelopmentWithoutDevLicense=1`). 이제 서명·인증서 없이 빌드 폴더를 바로 등록해 시험할 수 있다: 시험판을 빌드한 뒤 `win-unpacked` 대신 appx를 풀어 `Add-AppxPackage -Register <푼 폴더>\AppxManifest.xml`.

- **강제 종료에도 파일이 깨지지 않게 저장한다 (2026-12-11, 다음 판부터)**: Store판은 앱이 켜져 있을 때 Store가 새 판을 설치하면 Windows가 앱을 강제로 닫고 다시 켜 주지 않는다(우리의 족보 Store판에서 겪은 일). 전에는 설정·색인·변경분·라이선스·메일 비밀번호 파일을 `fs.writeFile`로 바로 덮어써서, 저장하는 순간에 닫히면 파일이 반쯤 써진 채 남았다 — 설정은 기본값으로 돌아가고 색인은 처음부터 다시 만들어야 한다. 이제 `src/safeWrite.js`의 `writeFileSafe`가 같은 폴더 임시 파일(`<이름>.<pid>-<번호>.tmp`)에 다 쓴 뒤 이름을 바꿔 끼운다(백신이 잡고 있으면 다시 해 보고, 끝내 안 되면 예전처럼 덮어씀). 강제로 닫혀 남은 임시 파일은 앱이 켜질 때 `removeLeftovers`가 지운다. 내용 색인(SQLite)은 스스로 복구되므로 그대로. 비교 시험(300MB 쓰기 도중 강제 종료 10번): 예전 방식은 10번 모두 깨짐, 새 방식은 0번. 실제 Store 업데이트로 닫히는 것은 다음 판을 Store에 낼 때 이 PC(Store판 설치됨)에서 확인한다.

- 실행 중인 FindInside가 C:\ 전체를 감시하면 빌드 폴더를 읽어 빌드가 EPERM으로 실패한다 → `npm run dist`가 먼저 앱을 닫는다.
- 빌드 후에는 설치된 파일(`%LOCALAPPDATA%\Programs\findinside\resources\app`)에 변경이 들어갔는지 확인한다.
- 스토어에 새 패키지를 올리려면 `package.json` 버전을 올려야 한다 (예: 1.0.0 → 1.0.1).
- 새 버전 배포 순서: 버전 올리기 → `npm test` → `npm run dist` + `npm run dist:store` → GitHub 릴리스(findinside-download)에 Find_Setup.exe → Partner Center 새 제출에 appx → 판매 페이지는 푸시하면 Cloudflare(`site/`)와 Netlify(`netlify.toml` → `scripts/site-netlify.js`가 주소를 netlify.app으로 바꾼 복사본)에 각각 저절로 올라간다 (두 사이트는 서로 넘기지 않는다. 검색 엔진용 대표 주소는 netlify.app)
- 판매 페이지의 내려받기 단추는 `findinside.pages.dev/download/Find_Setup_v<버전>.exe`를 가리킨다 (옛 링크용 `Find_Setup.exe`도 릴리스마다 같이 올린다). 설치 파일이 108MB라 GitHub 릴리스 첨부에만 둘 수 있어서, Cloudflare Pages 함수(`functions/download/[file].js`)가 릴리스 `v<버전>`에서 받아 그대로 넘겨준다. 그래서 내려받은 파일의 출처가 github.com이 아니라 각 사이트 주소(pages.dev / netlify.app — Netlify는 `netlify.toml` 프록시로 pages.dev 함수를 거친다)로 찍히고 GitHub 앱도 열리지 않는다. 구매 링크는 새 탭에서 열린다.
- **자동 업데이트 (2026-11-27, 1.0.7부터)**: 설치 파일판은 켤 때 하루 한 번 `findinside.netlify.app/latest.json`을 묻고, 더 새 판이면 "새 판(x)이 나왔습니다. [지금 업데이트] [나중에]"를 띄운다. [지금 업데이트] → 설치 파일을 받아 SHA-256을 맞춰 본 뒤 앱을 닫고 `/S --updated`로 같은 폴더에 조용히 덮어 깔고 다시 켠다(바로 가기 그대로). **2026-12-11 고침**: 설치는 `updater.installerScript`가 만든 PowerShell 글이 맡고, 이 글은 WMI(`Win32_Process.Create`)로 앱 밖에서 띄운다 — 앱이 직접 띄우면 앱이 닫힐 때 함께 끝나 설치가 멈췄다. 글은 앱이 닫히길 1분까지 기다리고, 설치 파일 실행이 안 되면 3초 간격으로 다섯 번까지 다시, 설치 뒤 앱을 직접 다시 켠다(설치 파일의 `--force-run`은 다시 켜지 않았음). 단계는 `%TEMP%\FindInside-update\update.log`. 내려받는 동안 창 제목에 진행률. [나중에] → 다음 날 다시. 묻기 전 단계(인터넷 끊김·사이트 무응답)는 아무 말 없이 지나가고, [지금 업데이트]를 누른 뒤 받기 실패·확인값 다름·설치 시작 실패는 알림 창을 띄운다. 설치 파일은 `findinside.pages.dev/download/`, `findinside.netlify.app/download/`에서만 받는다. 설정·색인·라이선스(`%APPDATA%\FindInside`)는 손대지 않는다. Store판은 하지 않는다(Store가 한다). 개인용 설치판(`personal-install.json`이 있는 폴더)은 설치 파일을 받지 않고, 이 PC의 소스 폴더에서 `install-mine.js`를 다시 돌려 깐다(소스 판이 지금 판보다 새로울 때만 묻는다). 어떤 판인지는 설치 폴더의 `Uninstall FindInside.exe`/`personal-install.json`으로 알아본다. 물은 날짜는 `%APPDATA%\FindInside\update-check.json`. 시험할 때만 환경 변수 `FINDINSIDE_UPDATE_INFO`로 정보 파일 주소를 바꾼다. 정보 파일은 릴리스 뒤 `npm run release:latest`로 만든다(CLAUDE.md 배포 4번). 1.0.6 이하를 쓰는 손님은 업데이트 기능이 든 첫 판을 직접 받아 깔아야 한다.
- **업데이트 창·Store판 업데이트 (2026-12-13, 1.0.9에 들어감 — 우리의 족보 2026.11.12~12.4 방식을 옮김)**:
  - **업데이트 창**: 알림은 Windows 기본 창이 아니라 앱 화면의 창(`src/renderer` 업데이트 창, `update:offer`/`update:progress`/`update:start`/`update:later`)이다. [지금 업데이트]를 누르면 화면을 덮은 채 "① 다운로드(비율 → 확인 중 → 완료) ② 설치"를 보여 주고 다른 단추·Esc·×를 막는다. ×는 닫을 수 있을 때(묻는 중, 실패 안내)만 보인다.
  - **다시 받기**: 받기가 끊기거나 확인값이 다르면 5초 뒤 다시(모두 세 번, `downloadWithRetry`). 새 판을 막 올린 직후 저장본(캐시)이 옛 파일을 주는 경우를 넘기려는 것. 세 번 다 안 되면 막대를 숨기고 "지금은 업데이트할 수 없습니다 / 잠시 뒤 다시 [지금 업데이트]를 눌러 주십시오…".
  - **빈 화면 없애기**: 설치를 맡은 PowerShell 글(`installerScript`)이 먼저 작은 진행 창("FindInside를 새 버전으로 바꾸고 있습니다", 진행 막대, 닫기 단추 없음, 늘 위)을 띄우고, 그 창이 뜬 것(`window-ready` 파일)을 앱이 확인한 뒤 닫힌다. 설치 진행률은 설치 폴더 파일 수로 셈한다 — electron-builder 설치 파일은 준비(약 17초, 파일 수 그대로) → 옛 파일 지우기(0까지) → 새 파일 넣기(약 18초)로 가므로 준비 0~30%, 지우기 30~45%, 넣기 45~99%. 끝나면 "FindInside를 다시 여는 중입니다..."를 띄운 채 같은 폴더의 앱 창이 뜰 때까지(최대 30초) 기다린다. 5분이 지나도 안 끝나면 "업데이트가 끝나지 않았습니다"와 홈페이지 안내, 그때부터 창을 닫을 수 있다.
  - 진행 창을 띄우는 법: WMI로 앱 밖에서 띄우되 **"숨겨서 실행"(ShowWindow 0)은 쓰지 않는다** — 그러면 진행 창까지 숨었다(2026-12-13 시험). 명령 창은 `conhost.exe --headless`로 아예 만들지 않는다. WMI를 못 쓰면 직접 띄우는데 이때도 `windowsHide`를 켜지 않는다. 어느 쪽으로 띄웠는지 update.log에 남는다.
  - update.log는 이제 남긴다(전에는 다음에 켤 때 임시 폴더째 지워 원인을 볼 수 없었다). 받은 설치 파일과 `window-ready`만 지운다.
  - 바탕화면 바로 가기는 업데이트 때 다시 만들지 않는다 — electron-builder가 `--updated`이고 설치 기록에 KeepShortcuts가 있으면 그대로 둔다(템플릿 `installUtil.nsh` `setIsTryToKeepShortcuts`). 그래서 자리도 안 바뀐다. 따로 고칠 것 없음.
  - **Store판**: 앱을 열 때마다(10초 뒤) Store에 새 버전을 직접 묻는다(`StoreContext.GetAppAndOptionalStorePackageUpdatesAsync`, PowerShell로 부름 — 앱이 띄운 PowerShell은 앱과 같은 패키지 신원이라 Store가 알아본다). 판 번호는 읽지 않는다(족보가 그러다 오류로 창이 안 떴음). 있으면 같은 업데이트 창("새 버전이 출시되었습니다."). [지금 업데이트] → `TrySilentDownloadAndInstallStorePackageUpdatesAsync`로 Store를 열지 않고 받아 설치. 바로 못 하면 Store의 FindInside 화면(`ms-windows-store://pdp/?ProductId=9MSTC81374SK`)을 연다. 진행률은 PowerShell에서 받을 수 없어 막대가 왔다 갔다 한다.
  - **Store판 다시 켜기**: Store가 설치하면 Windows가 앱과 앱이 띄운 프로그램을 모두 닫으므로, [지금 업데이트] 때 작업 스케줄러에 `FindInsideRelaunchAfterUpdate`를 맡긴다(`conhost --headless`로 창 없이, 글은 `%LOCALAPPDATA%\Packages\kimheunghan.FindInside_e0edtm1ypyj4j\LocalState\relaunch-after-update.ps1`, 기록은 같은 폴더 `relaunch.log`). 앱이 꺼지면 "새 버전으로 바꾸고 있습니다" 창을 띄우고, 설치된 버전이 바뀌면 `shell:AppsFolder\…!FindInside`로 연 뒤 Store판(WindowsApps) 앱 창이 뜨면 닫고 작업을 지운다. 5분이 지나도 안 바뀌면 지금 버전이라도 연다. 10분 안에 앱이 안 꺼지면 아무것도 안 하고 지운다. 손님이 앱을 그냥 닫으면 앱이 `closed-by-user` 표시를 남겨 작업이 창 없이 끝난다. 설치를 못 했으면 작업을 바로 지운다.
  - 시험(2026-12-13 이 PC): 새 코드 설치 파일판 → 시험 서버(1.0.9 알림, 첫 요청은 옛 파일) → 업데이트 창 → 다시 받기 → 진행 창(사장님이 화면으로 봄) → 설치 43초 → 3초 뒤 새 앱 창. 실제 Store판 1.0.8 신원(`Invoke-CommandInDesktopPackage`)으로 Store에 물으니 "UPDATES 0, SILENT True". 다시 열기 작업: 가짜 앱을 끄자 안내 창 → Store판 다시 열림(5초) → 작업 지워짐, 손님이 닫은 표시가 있으면 창 없이 끝남. **아직 못 본 것**: 실제 Store 설치로 앱이 닫힐 때 강제로 끝나는지(그래야 `closed-by-user`가 안 남음)와 Store 받기·설치 전체 — 1.0.9가 Store에 나온 뒤, 1.0.9 → 다음 판 때 확인할 수 있다. **1.0.8 이하 Store판에는 이 기능이 없어** 손님이 Store 앱 [라이브러리]에서 받거나 Store가 저절로 올릴 때까지 기다려야 한다.
- GitHub 릴리스는 이 PC의 `gh`(GitHub CLI, `kimheunghan` 로그인 완료)로 올린다. 100MB가 넘는 설치 파일은 저장소에 push할 수 없으므로 릴리스 첨부로만 올라간다.
- 1.0.3 배포 결과: GitHub 릴리스 v1.0.3 공개(2026-10-07), 스토어 제출은 취소하고 1.0.4로 바꿈.
- 1.0.4 배포 결과: GitHub 릴리스 v1.0.4 공개(2026-10-08, 깜빡임·목록 튐 수정본으로 같은 날 파일 교체), 판매 페이지 결제 링크 Live로(pages.dev·netlify 둘 다), 스토어 1.0.4 제출(2026-10-08) → 같은 날 인증 통과·배포 중 (스토어 페이지의 "새로운 기능" 글은 아직 1.0.2 것). 2026-10-09 Netlify를 저장소에 연결해 두 판매 페이지가 각자 주소로 저절로 올라감.
