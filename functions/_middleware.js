// Cloudflare Pages 미들웨어: pages.dev로 들어온 페이지 요청을 대표 주소 netlify.app의 같은 주소로 301로 넘긴다.
// 같은 내용이 두 주소로 색인돼 구글이 한쪽을 숨기고 점수가 나뉘던 것을 한 곳에 모은다 (2026-10-13 결정).
// /download/ 는 넘기지 않는다 — 설치 파일은 functions/download가 계속 내주고, Netlify도 netlify.toml 프록시로 여기서 받아 간다.
// Netlify는 functions/ 폴더를 쓰지 않으므로 이 파일은 netlify.app에 영향이 없다.
//
// 단, Netlify가 최신판을 아직 못 올렸으면 그동안은 pages.dev가 대표 주소다 (2026-11-29, 사장님 결정 — Netlify 월 한도로 배포 정지).
//   - 넘기지 않고 pages.dev의 새 페이지를 보여 주며, 페이지 안의 대표 주소(canonical·og·사이트맵·robots·본문 링크)를
//     findinside.netlify.app → findinside.pages.dev로 바꿔 내보낸다.
//   - 두 곳의 latest.json 판 번호가 같아지면(Netlify가 다시 올라가면) 저절로 예전처럼 netlify.app으로 301 — 되돌릴 일이 없다.
//   - 구매(/buy)·키 다시 받기(/license)는 늘 netlify.app으로 보낸다. 라이선스 서버가 netlify.app에서 온 요청만 받기 때문이다.
const NETLIFY = "findinside.netlify.app";
const PAGES = "findinside.pages.dev";
const KEEP_ON_NETLIFY = /^\/(buy|license)(\.html)?\/?$/;

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.pathname.startsWith("/download/")) return context.next();
  // 앱 화면 사진(shot-*.jpg)은 티스토리 글이 이 주소로 불러 쓴다 — 늘 여기서 내준다 (Netlify로 넘기면 그쪽 크레딧이 든다)
  if (/^\/shot-[\w-]+\.jpg$/.test(url.pathname)) return context.next();
  if (KEEP_ON_NETLIFY.test(url.pathname) || (await netlifyUpToDate(context, url))) {
    return Response.redirect(`https://${NETLIFY}${url.pathname}${url.search}`, 301);
  }
  return withPagesAddress(await context.next());
}

// 페이지·사이트맵·robots.txt 안의 netlify.app 주소를 pages.dev로 바꾼다 (latest.json 같은 다른 파일은 그대로)
async function withPagesAddress(response) {
  const type = response.headers.get("content-type") || "";
  if (!/text\/html|xml|text\/plain/.test(type)) return response;
  const text = (await response.text()).split(NETLIFY).join(PAGES);
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("etag");
  return new Response(text, { status: response.status, statusText: response.statusText, headers });
}

// pages.dev와 netlify.app의 latest.json 판 번호가 같으면 Netlify도 최신판이다.
// Netlify 쪽은 Cloudflare가 5분 동안 기억해 두므로 요청마다 Netlify에 묻지는 않는다.
// 어느 한쪽이라도 읽지 못하면(404, 오류) 최신판이 아니라고 보고 pages.dev 페이지를 보여 준다.
async function netlifyUpToDate(context, url) {
  try {
    const [mine, theirs] = await Promise.all([
      context.env.ASSETS.fetch(new URL("/latest.json", url.origin)),
      fetch(`https://${NETLIFY}/latest.json`, { cf: { cacheTtl: 300, cacheEverything: true } }),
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
