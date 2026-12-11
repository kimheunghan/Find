// Cloudflare Pages 미들웨어: pages.dev로 들어온 페이지 요청을 대표 주소 netlify.app의 같은 주소로 늘 301로 넘긴다.
// 같은 내용이 두 주소로 색인돼 구글이 한쪽을 숨기고 점수가 나뉘던 것을 한 곳에 모은다 (2026-10-13 결정).
// /download/ 는 넘기지 않는다 — 설치 파일은 functions/download가 계속 내주고, Netlify도 netlify.toml 프록시로 여기서 받아 간다.
// Netlify는 functions/ 폴더를 쓰지 않으므로 이 파일은 netlify.app에 영향이 없다.
//
// 2026-11-29~12-11에는 Netlify 배포가 멈춘 동안 pages.dev를 열어 두었다(두 곳 latest.json 판이 다르면 넘기지 않음).
// 그런데 새 판을 올릴 때마다·Netlify 확인이 한 번 실패할 때마다 pages.dev가 잠깐씩 열려, 구글 서치 콘솔에
// "리디렉션이 포함된 페이지", "중복 페이지, Google에서 사용자와 다른 표준을 선택함"이 생겼다.
// 그래서 2026-12-11(사장님 결정) 조건 없이 늘 넘기도록 되돌렸다.
const NETLIFY = "findinside.netlify.app";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.pathname.startsWith("/download/")) return context.next();
  // 앱 화면 사진(shot-*.jpg)은 티스토리 글이 이 주소로 불러 쓴다 — 늘 여기서 내준다 (Netlify로 넘기면 그쪽 크레딧이 든다)
  if (/^\/shot-[\w-]+\.jpg$/.test(url.pathname)) return context.next();
  return Response.redirect(`https://${NETLIFY}${url.pathname}${url.search}`, 301);
}
