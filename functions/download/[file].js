// Cloudflare Pages 함수: findinside.pages.dev/download/<파일 이름> → GitHub 릴리스 첨부를 받아 그대로 넘겨준다.
// 설치 파일이 108MB라 Pages(파일당 25MB)에 직접 둘 수 없어 GitHub 릴리스에 두는데, 링크를 github.com으로 걸면
// 휴대폰 "다운로드" 목록에 출처가 github.com으로 찍히고, GitHub 앱이 깔린 휴대폰은 앱이 열린다.
// 이 함수를 거치면 주소가 끝까지 pages.dev라 출처도 findinside.pages.dev가 된다 (족보 jocbo.pages.dev와 같은 방식).
// 저장소 루트의 functions/는 Cloudflare만 쓴다. Netlify는 netlify.toml의 리디렉션으로 GitHub에 넘긴다.
const RELEASES = "https://github.com/kimheunghan/findinside-download/releases";

// Cloudflare는 GitHub에서 받은 파일을 하루 동안 저장해 두고(cacheTtl) 같은 주소 요청에 그대로 내준다.
// 같은 버전 번호로 설치 파일을 다시 올리면(2026-12-11 1.0.8) 하루 동안 예전 파일이 나가, 앱이 받은 파일의
// SHA-256이 latest.json과 달라 업데이트가 실패한다. 그래서 latest.json과 같은 버전을 받을 때는 저장 이름에
// latest.json의 SHA-256 앞부분을 붙인다 — 다시 올리고 latest.json을 바꾸면 저장 이름이 바뀌어 새 파일을 받아 온다.
async function cacheTag(env, origin, version) {
  try {
    const response = await env.ASSETS.fetch(new URL("/latest.json", origin));
    if (!response.ok) return "";
    const info = await response.json();
    return info.version === version && /^[0-9a-f]{64}$/.test(info.sha256) ? `?sha=${info.sha256.slice(0, 16)}` : "";
  } catch {
    return "";
  }
}

export async function onRequest({ request, params, env }) {
  const file = String(params.file || "");
  // Find_Setup_v1.0.4.exe → 그 버전 릴리스(v1.0.4)에서.
  // 예전 이름 Find_Setup.exe → 가장 새 릴리스의 태그를 알아내 버전 붙은 파일로 내려준다 (받은 파일 이름에 버전이 보이게)
  const match = /^Find_Setup(?:_v(\d+\.\d+\.\d+))?\.exe$/.exec(file);
  if (!match) return new Response("Not found", { status: 404 });

  // netlify.app/download/…는 Netlify가 이 함수를 불러 파일을 넘겨주는데(프록시), 그러면 113MB가 Netlify를 지나가며
  // 한 번에 약 2크레딧이 든다. 무료 크레딧이 떨어지면 홈페이지를 못 고치므로(2026-12), 처음 온 요청에는 파일 대신
  // pages.dev 주소(?direct=1)를 알려 준다. 손님 브라우저와 앱은 그 주소로 바로 와서 받는다 (2026-12-19 사장님 결정).
  const url = new URL(request.url);
  if (!url.searchParams.has("direct")) {
    return new Response(null, {
      status: 302,
      headers: { Location: `https://findinside.pages.dev/download/${file}?direct=1`, "Cache-Control": "no-store" }
    });
  }
  let version = match[1];
  if (!version) {
    const latest = await fetch(`${RELEASES}/latest`, { redirect: "manual" });
    version = /\/tag\/v(\d+\.\d+\.\d+)$/.exec(latest.headers.get("Location") || "")?.[1];
    if (!version) return new Response("Not found", { status: 404 });
  }
  const name = `Find_Setup_v${version}.exe`;
  const source = `${RELEASES}/download/v${version}/${name}${await cacheTag(env, new URL(request.url).origin, version)}`;

  const upstream = await fetch(source, { method: request.method === "HEAD" ? "HEAD" : "GET", redirect: "follow", cf: { cacheEverything: true, cacheTtl: 86400 } });
  if (!upstream.ok) return new Response("Not found", { status: 404 });

  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename="${name}"`,
    // 브라우저·Netlify 프록시는 오래 저장하지 않게 (다시 올린 파일이 바로 나가도록)
    "Cache-Control": "public, max-age=300"
  });
  const length = upstream.headers.get("Content-Length");
  if (length) headers.set("Content-Length", length);
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: 200, headers });
}
