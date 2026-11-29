// Cloudflare Pages 미들웨어: pages.dev로 들어온 페이지 요청을 대표 주소 netlify.app의 같은 주소로 301로 넘긴다.
// 같은 내용이 두 주소로 색인돼 구글이 한쪽을 숨기고 점수가 나뉘던 것을 한 곳에 모은다 (2026-10-13 결정).
// /download/ 는 넘기지 않는다 — 설치 파일은 functions/download가 계속 내주고, Netlify도 netlify.toml 프록시로 여기서 받아 간다.
// Netlify는 functions/ 폴더를 쓰지 않으므로 이 파일은 netlify.app에 영향이 없다.
//
// 단, Netlify가 최신판을 아직 못 올렸으면 넘기지 않고 pages.dev의 새 페이지를 그대로 보여 준다 (2026-11-29, 사장님 결정).
// Netlify 월 한도로 배포가 멈췄을 때 옛 페이지로 보내지 않으려는 것이다. 두 곳의 latest.json 판 번호가 같아지면
// 저절로 다시 넘긴다 — 사람이 되돌릴 일이 없다. 페이지 <head>의 canonical은 계속 netlify.app이라 검색 점수는 그대로 모인다.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.pathname.startsWith("/download/")) return context.next();
  if (!(await netlifyUpToDate(context, url))) return context.next();
  return Response.redirect("https://findinside.netlify.app" + url.pathname + url.search, 301);
}

// pages.dev와 netlify.app의 latest.json 판 번호가 같으면 Netlify도 최신판이다.
// Netlify 쪽은 Cloudflare가 5분 동안 기억해 두므로 요청마다 Netlify에 묻지는 않는다.
// 어느 한쪽이라도 읽지 못하면(404, 오류) 최신판이 아니라고 보고 pages.dev 페이지를 보여 준다.
async function netlifyUpToDate(context, url) {
  try {
    const [mine, theirs] = await Promise.all([
      context.env.ASSETS.fetch(new URL("/latest.json", url.origin)),
      fetch("https://findinside.netlify.app/latest.json", { cf: { cacheTtl: 300, cacheEverything: true } }),
    ]);
    const [a, b] = await Promise.all([versionOf(mine), versionOf(theirs)]);
    return a !== null && a === b;
  } catch {
    return false;
  }
}

async function versionOf(response) {
  if (!response.ok) return null;
  try {
    return (await response.json()).version ?? null;
  } catch {
    return null;
  }
}
