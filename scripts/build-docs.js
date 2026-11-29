"use strict";

// 이용약관·개인정보처리방침·오픈소스 고지·판매 페이지를 product.json 값으로 채워 만든다.
//   legal/*.html, web/*  →  src/legal/ (앱에 들어감), site/ (판매 페이지로 올릴 파일)
// 비어 있는 값(가격·문의 이메일·구매 링크 등)은 경고로 알린다. 판매 전에 product.json을 채울 것.
// 실행: node scripts/build-docs.js
const fs = require("node:fs");
const path = require("node:path");
const { execSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const product = JSON.parse(fs.readFileSync(path.join(root, "src", "product.json"), "utf8"));
const escape = (value) => String(value).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

const missing = [];
const need = (value, label) => {
  if (!value) missing.push(label);
  return value;
};

const email = need(product.supportEmail, "supportEmail (문의 이메일)");
// 판매 페이지의 구매 단추는 모두 우리 구매 페이지(buy.html)로 간다. 그 페이지가 Paddle 결제 창을 띄우고,
// Paddle 실제 환경 값(product.paddle.live)이 비어 있는 동안에는 Lemon Squeezy 결제로 넘긴다.
const lemonCheckout = need(product.lemonSqueezy.checkoutUrl, "lemonSqueezy.checkoutUrl (Paddle 실제 판매 전까지 쓰는 구매 링크)");
// Paddle 실제 값이 비어 있는 동안은 구매 단추가 Lemon Squeezy로 바로 간다 (buy.html을 한 번 거치는 시간을 줄이려고).
// 실제 값을 채우고 npm run docs를 돌리면 저절로 buy.html로 바뀐다. 앱과 안내 페이지는 늘 buy.html로 가고, buy.html이 바로 넘긴다.
const paddleLive = Boolean(product.paddle?.live?.clientToken && product.paddle?.live?.priceId);
const checkout = paddleLive ? "buy.html" : lemonCheckout;
need(product.paddle?.sandbox?.priceId, "paddle.sandbox (Paddle 시험 결제 값)");
// 스크립트 안에 넣는 JSON: </script>로 끝나지 않게 < 를 바꿔 둔다
const scriptJson = (value) => JSON.stringify(value ?? null).replace(/</g, "\\u003c");
// 설치 파일 이름에는 버전이 붙는다 (Find_Setup_v1.0.3.exe). 버전은 package.json에서 가져와
// ${version} 자리에 끼우므로, 새 버전을 낼 때 판매 페이지를 손으로 고칠 일이 없다.
const { version } = require("../package.json");
const setupFile = `Find_Setup_v${version}.exe`;
const download = need(product.downloadUrl, "downloadUrl (체험판 내려받기 링크)").replace(/\$\{version\}/g, version);
need(product.price, "price (가격)");
need(product.website, "website (판매 페이지 주소)");
need(product.licenseServer, "licenseServer (라이선스 서버 주소)");

// 구매·스토어 링크는 새 탭에서 연다 (판매 페이지를 닫지 않고 결제하도록, 족보 사이트와 같게)
const newTab = ` target="_blank" rel="noopener"`;
const values = {
  OWNER: escape(product.owner),
  EFFECTIVE_DATE: escape(product.effectiveDate),
  REVISED_DATE: escape(product.revisedDate || product.effectiveDate),
  TRIAL_DAYS: product.trialDays,
  REFUND_DAYS: product.refundDays,
  ACTIVATION_LIMIT: product.activationLimit,
  PRICE: escape(product.price || "가격 준비 중"),
  SUPPORT_LINK: email ? `<a href="mailto:${escape(email)}">${escape(email)}</a>` : "문의처",
  CONTACT: email ?`문의: <a href="mailto:${escape(email)}">${escape(email)}</a>` : "문의: 준비 중",
  BUY_BUTTON: checkout ? `<a class="button primary" href="${escape(checkout)}"${newTab}>구매하기</a>` : "",
  BUY_BUTTON_GHOST: checkout ? `<a class="button ghost" href="${escape(checkout)}"${newTab}>구매하기 ₩${escape(String(product.price || "").replace(/^₩/, ""))}</a>` : "",
  // 체험판은 Microsoft Store가 기본 (스토어가 서명해 Windows·백신 경고가 없다). 설치 파일 직접 받기는 보조 링크
  DOWNLOAD_BUTTON: product.storeUrl ? `<a class="button primary" href="${escape(product.storeUrl)}"${newTab}>Microsoft Store에서 무료 체험</a>` : download ? `<a class="button primary" href="${escape(download)}">무료 체험판 내려받기</a>` : "",
  STORE_LINK: product.storeUrl ? escape(product.storeUrl) : (download ? escape(download) : "#"),
  STORE_TARGET: product.storeUrl ? newTab : "",
  DOWNLOAD_LINK: download ? escape(download) : "#",
  SETUP_FILE: escape(setupFile),
  CHECKOUT_LINK: checkout ? escape(checkout) : "#pricing",
  CHECKOUT_TARGET: checkout ? newTab : "",
  PADDLE_JSON: scriptJson(product.paddle),
  LS_CHECKOUT_JSON: scriptJson(lemonCheckout)
};
const fill = (text) => text.replace(/\{\{([A-Z_]+)\}\}/g, (all, key) => {
  if (!(key in values)) throw new Error(`알 수 없는 값: ${all}`);
  return values[key];
});

// 오픈소스 고지: 앱에 들어가는 라이브러리(개발 도구 제외)의 이름·버전·라이선스 전문
function notices() {
  const listed = execSync("npm ls --omit=dev --all --parseable", { cwd: root, encoding: "utf8" })
    .split(/\r?\n/).filter(Boolean).filter((dir) => path.resolve(dir) !== root);
  const seen = new Map();
  for (const dir of listed) {
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    } catch {
      continue;
    }
    const id = `${pkg.name}@${pkg.version}`;
    if (seen.has(id)) continue;
    const licenseFile = fs.readdirSync(dir).find((name) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(name));
    const text = licenseFile ? fs.readFileSync(path.join(dir, licenseFile), "utf8").trim() : `License: ${pkg.license || "(표기 없음)"}`;
    seen.set(id, { id, license: typeof pkg.license === "string" ? pkg.license : pkg.license?.type || "", text, homepage: pkg.homepage || pkg.repository?.url || "" });
  }
  const sections = [...seen.values()].sort((a, b) => a.id.localeCompare(b.id)).map((item) =>
    `${"-".repeat(72)}\n${item.id}${item.license ? ` (${item.license})` : ""}\n${item.homepage}\n\n${item.text}\n`);
  return [
    "FindInside 오픈소스 라이선스 고지 (Third-party notices)",
    "",
    "FindInside는 아래 오픈소스 소프트웨어를 사용합니다. 각 소프트웨어의 저작권과 라이선스는 해당 저작자에게 있습니다.",
    "Electron과 Chromium의 라이선스는 설치 폴더의 LICENSE.electron.txt, LICENSES.chromium.html에 있습니다.",
    "",
    "-".repeat(72),
    "Unicode Character Database — Unihan (kHangul) 한자 한글 음 데이터 (src/data/hanja-hangul.json)",
    "https://www.unicode.org/license.txt",
    "",
    "UNICODE LICENSE V3. Copyright © 1991-2025 Unicode, Inc. Permission is hereby granted, free of charge, to any person obtaining a copy of data files and any associated documentation (the \"Data Files\") or software and any associated documentation (the \"Software\") to deal in the Data Files or Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, and/or sell copies of the Data Files or Software, and to permit persons to whom the Data Files or Software are furnished to do so, provided that either (a) this copyright and permission notice appear with all copies of the Data Files or Software, or (b) this copyright and permission notice appear in associated Documentation. THE DATA FILES AND SOFTWARE ARE PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND.",
    "",
    ...sections
  ].join("\n");
}

function write(target, text) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
}

const legalOut = path.join(root, "src", "legal");
const siteOut = path.join(root, "site");
// 환불 정책(refund.html)은 Paddle 심사에 필요해 따로 둔다 (2026-11-23)
for (const name of ["terms.html", "privacy.html", "refund.html"]) {
  const html = fill(fs.readFileSync(path.join(root, "legal", name), "utf8"));
  write(path.join(legalOut, name), html);
  write(path.join(siteOut, name), html);
}
for (const out of [legalOut, siteOut]) fs.copyFileSync(path.join(root, "legal", "legal.css"), path.join(out, "legal.css"));
write(path.join(siteOut, "index.html"), fill(fs.readFileSync(path.join(root, "web", "index.html"), "utf8")));
write(path.join(siteOut, "buy.html"), fill(fs.readFileSync(path.join(root, "web", "buy.html"), "utf8")));
// 키 다시 받기 (라이선스 키 안내 메일의 링크가 가리키는 곳)
write(path.join(siteOut, "license.html"), fill(fs.readFileSync(path.join(root, "web", "license.html"), "utf8")));
fs.copyFileSync(path.join(root, "web", "site.css"), path.join(siteOut, "site.css"));
// favicon.ico: 없으면 Netlify가 자기 기본 아이콘을 내줘서 구글 검색 결과에 Netlify 로고가 나온다
for (const icon of ["icon.png", "icon-48.png", "icon-96.png", "icon-192.png", "favicon.ico"]) fs.copyFileSync(path.join(root, "web", icon), path.join(siteOut, icon));
// 첫 페이지 "무엇을 검색하나요"의 앱 화면 사진. 하위 폴더에 두면 site-netlify.js가 못 옮기므로 맨 위에 shot-*.jpg로 둔다
for (const shot of fs.readdirSync(path.join(root, "web")).filter((name) => /^shot-.*\.jpg$/.test(name))) fs.copyFileSync(path.join(root, "web", shot), path.join(siteOut, shot));
const noticeText = notices();
write(path.join(legalOut, "THIRD-PARTY-NOTICES.txt"), noticeText);
write(path.join(siteOut, "third-party-notices.txt"), noticeText);

console.log(`문서: src/legal (앱), site (판매 페이지) · 오픈소스 ${noticeText.split("-".repeat(72)).length - 2}개`);
if (missing.length) console.warn(`\n⚠ 판매 전에 src/product.json에 채울 값:\n  - ${missing.join("\n  - ")}\n`);
module.exports = { missing };
