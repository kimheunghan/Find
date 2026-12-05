# 티스토리 글

**지금 쓰는 블로그는 findinside.tistory.com 하나다.** 옛 블로그 hung6789.tistory.com은 쓰지 않는다(사장님이 삭제, 2026-12-05). 아래 "옛 블로그" 기록은 참고용.

## findinside.tistory.com 글 6개 (2026-11-29 발행)

| 글 | 주소 | 본문 파일 (사진 넣은 판) |
|---|---|---|
| 파일 이름이 기억 안 날 때, '내용'으로 파일 찾는 법 | /entry/find-file-by-content | `findinside/find-file-by-content.html` (사진 5) |
| 메일 첨부파일 '내용'까지 검색하는 법 | /entry/search-mail-attachment-content | `findinside/search-mail-attachment-content.html` (사진 4) |
| 한글 파일, 안에 적힌 문장으로 찾기 | /entry/hwp-content-search | `findinside/hwp-content-search.html` (사진 4) |
| PDF 수백 개, 열어 보지 않고 내용으로 찾기 | /entry/pdf-content-search | `findinside/pdf-content-search.html` (사진 4) |
| 그 값, 어느 엑셀 어느 셀에 있었지? | /entry/excel-content-search | `findinside/excel-content-search.html` (사진 4) |
| 캡처해 둔 그 화면, 이미지 속 글자로 찾기 | /entry/image-text-ocr-search | `findinside/image-text-ocr-search.html` (사진 3) |

**사진을 많이 넣은 판 (2026-12-05, 사장님 요청 — 족보 사이트처럼 설명 사이사이 사진)**: 발행된 글 본문을 그대로 가져와, 단락 끝마다 홈페이지의 앱 화면 사진(`https://findinside.pages.dev/shot-*.jpg`, 6장)을 넣었다. 원래 글의 티스토리 사진은 같은 사진이라 pages.dev 주소로 바꿨다(티스토리 사진 주소는 기한이 붙어 있어 그대로 붙여 넣으면 나중에 끊긴다). 사진은 pages.dev가 늘 직접 내준다(`functions/_middleware.js` — Netlify로 넘기지 않음, 그쪽 크레딧이 들지 않게).

**올리는 법 (사장님)**: 티스토리 글 수정 → 오른쪽 위 기본모드를 **HTML**로 → 본문 전체 지우고 파일 내용을 통째로 붙여 넣기 → 저장(제목·태그·주소는 그대로). 사진은 따로 올리지 않는다.

**`shot-*.jpg`를 지우거나 이름을 바꾸면 티스토리 글 사진이 끊긴다.** 사진을 바꿀 때는 같은 이름으로 덮어쓴다.

# 옛 블로그 (hung6789.tistory.com) — 쓰지 않음

HTML 파일은 **그대로 전부** 티스토리 HTML 모드에 붙여 넣는 본문이다 (안내 메모를 파일 안에 넣지 않는다 — 붙여 넣으면 글 원본에 남는다).

티스토리 스킨이 본문 `<p>` 글자색을 덮어쓰므로, 어두운 배경 위 글자에는 `color:#ffffff !important`처럼 **글자 요소마다 색을 직접** 준다.

## 글 1 — 발행: https://hung6789.tistory.com/2 (2026-10-10)

- 파일: `01-파일-내용-검색.html`
- 제목: `파일 이름이 기억 안 날 때, '내용'으로 파일 찾는 법 — 파일 검색 프로그램 FindInside`
- 태그: `파일검색, 파일찾기, 파일내용검색, 파일검색프로그램, 폴더내파일내용검색, 한글파일내용검색, 에브리띵, 문서검색, PC검색, FindInside`
- 이미지 (`images/`)
  - 첫 번째 자리: `01-검색-결과-화면.png` — 캡션 `FindInside에서 '견적 단가'로 파일 내용 검색한 결과`
  - 두 번째 자리: `02-위치-표시-결과.png` — 캡션 `한글·파워포인트·PDF·캡처 이미지 속 글자까지 위치와 함께 찾은 화면`

## 글 2 — 메일 첨부파일 검색 (발행 전)

- 파일: `02-메일-첨부파일-검색.html` (파일 전체를 그대로 붙여 넣는다)
- 제목: `메일 첨부파일 '내용'까지 검색하는 법 — 메일 본문·첨부파일 검색 FindInside`
- 태그: `메일검색, 메일본문검색, 첨부파일검색, 메일첨부파일, 메일파일검색, 이메일검색, 네이버메일, 메일플러그, 파일내용검색, FindInside`
- 이미지
  - 첫 번째 자리: `03-메일-첨부파일-검색-결과.png` — 캡션 `메일 첨부파일(한글·PDF·이미지) 안의 글자까지 찾은 결과`
  - 두 번째 자리: `04-앱-안에서-메일-보기.png` — 캡션 `찾은 메일을 FindInside 안에서 바로 열어 본 화면`
- 가짜 메일 5통(`.eml`, 한빛상사·가나시스템)을 만들어 찍었다 — 만드는 스크립트는 세션 임시 폴더에 있었고, 같은 방식은 `test/mail.test.js`의 `makeEml` 참고

## 캡처 만드는 법

가짜 샘플 자료로 실제 앱 화면을 찍는다 (방법은 `docs/변경-기록.md` 2026-10-10). **파일 경로에 PC 사용자 이름이 보이는 화면은 쓰지 않는다** — 샘플 폴더를 `C:\공유자료\전산팀` 같은 곳에 두고 찍는다.
