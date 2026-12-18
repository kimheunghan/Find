// Cloudflare Pages 미들웨어 (findinside.pages.dev). 대표 주소는 findinside.netlify.app이다.
//
// 지금(2026-12-19, 사장님 결정): Netlify 무료 크레딧이 떨어져 2027-01-07까지 netlify.app에 새 내용을 못 올린다.
// 그동안 새 내용(1.0.10, 새 FAQ, 결제 안내)은 pages.dev에서 보여 준다. netlify.app은 옛 내용 그대로 열려 있다.
// - 검색에는 netlify.app만 나오게 pages.dev 페이지에 noindex를 붙인다 (11~12월에 "중복 페이지"가 생겼던 것을 막으려고).
// - 구매·키 다시 받기: Paddle 도메인 승인과 키 서버 허용이 끝나(2026-12-19) 여기서 바로 된다.
// Netlify가 풀려 netlify.app이 새 내용으로 바뀌면 OPEN을 false로 — 예전처럼 모든 페이지를 netlify.app으로 301로 넘긴다.
// Netlify는 functions/ 폴더를 쓰지 않으므로 이 파일은 netlify.app에 영향이 없다.
const OPEN = true;
const NETLIFY = "findinside.netlify.app";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  // 설치 파일은 늘 functions/download가 내준다
  if (url.pathname.startsWith("/download/")) return context.next();
  // 앱 화면 사진(shot-*.jpg)은 티스토리 글이 이 주소로 불러 쓴다 — 늘 여기서 내준다
  if (/^\/shot-[\w-]+\.jpg$/.test(url.pathname)) return context.next();
  if (!OPEN) return Response.redirect(`https://${NETLIFY}${url.pathname}${url.search}`, 301);

  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
