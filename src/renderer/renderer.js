"use strict";

const rootsEl = document.querySelector("#roots");
const excludesEl = document.querySelector("#excludes");
const statusEl = document.querySelector("#indexStatus");
const queryEl = document.querySelector("#query");
const resultsEl = document.querySelector("#results");
const countEl = document.querySelector("#resultCount");
const hintEl = document.querySelector("#hint");
const template = document.querySelector("#resultTemplate");
const filterPanelEl = document.querySelector("#filterPanel");
const filterToggleEl = document.querySelector("#toggleFilters");
const filterBarEl = document.querySelector(".filterBar");
const filterChipsEl = document.querySelector("#filterChips");
const clearFiltersEl = document.querySelector("#clearFilters");
const scopeOptionsEl = document.querySelector("#scopeOptions");
const extensionSelectEl = document.querySelector("#extensionSelect");
const extensionInputEl = document.querySelector("#extensionInput");
const extensionTagsEl = document.querySelector("#extensionTags");
let roots = [];
let excludedPaths = [];
let timer;
let searchSequence = 0;
// 검색 중인지. 색인 진행에 따른 자동 새로 고침은 앞 검색이 끝난 뒤에만 한다 (느린 검색을 계속 덮어쓰면 결과가 끝내 안 나온다)
let searchInFlight = false;
let filters = { scopes: [], kind: "all", extensions: [] };

const menuItems = {
  file: [{ label: "색인 시작", action: "reindex" }, { label: "종료", action: "quit" }],
  edit: [{ label: "검색어 전체 선택", action: "selectQuery" }, { label: "검색어 지우기", action: "clearQuery" }],
  view: [{ label: "새로 고침", action: "reload" }, { label: "확대", action: "zoomIn" }, { label: "축소", action: "zoomOut" }, { label: "기본 크기", action: "resetZoom" }],
  help: [
    { label: "라이선스", action: "license" },
    { label: "이용약관", action: "legal:terms" },
    { label: "개인정보처리방침", action: "legal:privacy" },
    { label: "오픈소스 라이선스", action: "legal:notices" },
    { label: "FindInside 정보", action: "about" }
  ]
};

function closeMenu() {
  document.querySelector("#menuPopup").hidden = true;
  document.querySelectorAll("[data-menu]").forEach((button) => button.setAttribute("aria-expanded", "false"));
}

async function runMenuAction(action) {
  closeMenu();
  if (action === "reindex") document.querySelector("#reindex").click();
  else if (action === "selectQuery") { queryEl.focus(); queryEl.select(); }
  else if (action === "clearQuery") { queryEl.value = ""; queryEl.dispatchEvent(new Event("input")); queryEl.focus(); }
  else if (action === "license") openLicenseDialog();
  else if (action.startsWith("legal:")) await window.findInside.openLegal(action.slice(6));
  else await window.findInside.runMenuAction(action);
}

document.querySelectorAll("[data-menu]").forEach((button) => {
  button.addEventListener("click", () => {
    const popup = document.querySelector("#menuPopup");
    const isOpen = button.getAttribute("aria-expanded") === "true";
    closeMenu();
    if (isOpen) return;
    popup.replaceChildren();
    for (const item of menuItems[button.dataset.menu]) {
      const menuButton = document.createElement("button");
      menuButton.textContent = item.label;
      menuButton.addEventListener("click", () => runMenuAction(item.action));
      popup.append(menuButton);
    }
    popup.style.left = `${button.offsetLeft}px`;
    popup.hidden = false;
    button.setAttribute("aria-expanded", "true");
  });
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".appMenu")) closeMenu();
});

function renderFolderList(container, folders, onRemove) {
  container.replaceChildren();
  for (const folder of folders) {
    const item = document.createElement("div");
    item.className = "root";
    item.title = folder;
    const label = document.createElement("span");
    label.textContent = folder;
    const remove = document.createElement("button");
    remove.className = "remove";
    remove.title = "목록에서 빼기";
    remove.textContent = "×";
    remove.addEventListener("click", () => onRemove(folder));
    item.append(label, remove);
    container.append(item);
  }
}

function renderRoots() {
  renderFilters();
  renderFolderList(rootsEl, roots, async (folder) => {
    roots = await window.findInside.setRoots(roots.filter((item) => item !== folder));
    renderRoots();
    statusEl.textContent = "검색 위치가 변경되었습니다. 색인을 다시 시작하세요.";
  });
}

function renderExcludes() {
  renderFolderList(excludesEl, excludedPaths, async (folder) => {
    excludedPaths = await window.findInside.setExcludedPaths(excludedPaths.filter((item) => item !== folder));
    renderExcludes();
    statusEl.textContent = "제외 폴더가 변경되었습니다. 색인을 다시 시작하세요.";
  });
}

// 일치한 곳의 앞뒤 단어까지 붙여 문서에서 찾기 쉬운 문구를 만든다. 예: "…매핑 기술 " + "사양" + "서 · 질의…" → "기술 사양서"
function findPhrase(snippet) {
  const before = snippet.before.replace(/…/g, "").match(/(\S+\s?)$/u)?.[1] || "";
  const after = snippet.after.replace(/…/g, "").match(/^(\S*)/u)?.[1] || "";
  return `${before}${snippet.match}${after}`.trim();
}

// 한글 문서가 결과에 처음 보이면 숨긴 한글을 미리 띄워 둔다 (누르면 바로 열리게)
let hwpWarmed = false;

function renderHits(list, hits, item) {
  list.hidden = !hits.length;
  for (const hit of hits) {
    const line = document.createElement("li");
    const phrase = findPhrase(hit.snippet);
    line.title = hit.location ? `눌러서 ${hit.location}(으)로 열기` : "눌러서 문서 열기";
    line.addEventListener("click", () => openHit(item, hit, phrase));
    if (hit.location) {
      const where = document.createElement("span");
      where.className = "where";
      where.textContent = hit.location;
      line.append(where);
    }
    const text = document.createElement("span");
    const mark = document.createElement("mark");
    mark.textContent = hit.snippet.match;
    text.append(hit.snippet.before, mark, hit.snippet.after);
    line.append(text);
    list.append(line);
  }
}

// 제목·경로도 본문과 같은 규칙(highlight.js)으로 검색어를 강조한다. textContent 기반이라 파일명에 HTML이 있어도 안전하다.
function renderHighlighted(element, value, terms) {
  const text = FindHighlight.displayText(value);
  const nodes = [];
  let cursor = 0;
  for (const [start, end] of FindHighlight.findRanges(text, terms)) {
    if (start > cursor) nodes.push(document.createTextNode(text.slice(cursor, start)));
    const mark = document.createElement("mark");
    mark.textContent = text.slice(start, end);
    nodes.push(mark);
    cursor = end;
  }
  if (cursor < text.length) nodes.push(document.createTextNode(text.slice(cursor)));
  element.replaceChildren(...nodes);
}

// 결과 줄 앞의 형식 표시: 글자(확장자)와 색깔 종류
const BADGE_KINDS = {
  hwp: ["hwp", "hwpx"],
  word: ["doc", "docx", "rtf", "odt"],
  sheet: ["xls", "xlsx", "csv", "ods"],
  slide: ["ppt", "pptx", "odp"],
  pdf: ["pdf"],
  image: ["png", "jpg", "jpeg", "gif", "bmp", "webp", "tif", "tiff"],
  mailfile: ["eml", "msg"],
  text: ["txt", "md", "log"]
};
function fileBadge(item) {
  if (item.kind === "mail") return { text: "메일", kind: "mail", title: "메일" };
  if (item.kind === "folder") return { text: "폴더", kind: "folder", title: "폴더" };
  const extension = String(item.extension || "").toLowerCase();
  const kind = Object.keys(BADGE_KINDS).find((key) => BADGE_KINDS[key].includes(extension)) || "other";
  const text = extension ? extension.toUpperCase().slice(0, 4) : "파일";
  return { text, kind, title: extension ? `${extension.toUpperCase()} 파일` : "파일" };
}

function renderResults(items, total = items.length) {
  resultsEl.replaceChildren();
  countEl.textContent = total.toLocaleString();
  if (total > items.length) {
    const more = document.createElement("div");
    more.className = "moreNotice";
    more.textContent = `${sortEl.value === "newest" ? "최근" : "관련도 높은"} ${items.length.toLocaleString()}개만 표시합니다. 검색어를 더 넣거나 상세 조건으로 범위를 좁혀 보세요.`;
    resultsEl.append(more);
  }
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = queryEl.value ? emptyMessage() : "검색어를 입력하세요.";
    resultsEl.append(empty);
    return;
  }

  const terms = FindHighlight.queryTerms(queryEl.value);
  for (const item of items) {
    const row = template.content.firstElementChild.cloneNode(true);
    const isMail = item.kind === "mail";
    // 파일 형식을 색깔 있는 표시로 (한글은 파랑, 엑셀은 초록처럼 한눈에 구분)
    const badge = fileBadge(item);
    const icon = row.querySelector(".icon");
    icon.textContent = badge.text;
    icon.dataset.kind = badge.kind;
    icon.title = badge.title;
    renderHighlighted(row.querySelector(".name"), item.name, terms);
    renderHighlighted(row.querySelector(".path"), isMail ? mailSummary(item) : item.path, terms);
    row.querySelector(".type").textContent = [
      item.fuzzy ? "비슷한 말" : "",
      item.matchedIn?.includes("content") ? "내용 일치" : "",
      isMail ? "메일" : item.kind === "folder" ? "폴더" : item.extension || "파일",
      item.time ? formatDate(item.time) : ""
    ].filter(Boolean).join(" · ");
    renderHits(row.querySelector(".hits"), item.hits || [], item);
    if (!hwpWarmed && /\.hwpx?$/i.test(item.path || "")) {
      hwpWarmed = true;
      window.findInside.warmHwp();
    }
    if (isMail) {
      row.querySelector(".open").addEventListener("click", () => openMailItem(item));
      row.querySelector(".show").hidden = true;
    } else {
      row.querySelector(".open").addEventListener("click", () => window.findInside.openItem(item.path));
      row.querySelector(".show").addEventListener("click", () => window.findInside.showInFolder(item.path));
    }
    resultsEl.append(row);
  }
}

document.querySelector("#addRoot").addEventListener("click", async () => {
  const selected = await window.findInside.chooseFolder();
  if (!selected || roots.includes(selected)) return;
  roots.push(selected);
  roots = await window.findInside.setRoots(roots);
  renderRoots();
  statusEl.textContent = "검색 위치가 추가되었습니다. 색인을 시작하세요.";
});

document.querySelector("#addExclude").addEventListener("click", async () => {
  const selected = await window.findInside.chooseFolder();
  if (!selected || excludedPaths.includes(selected)) return;
  excludedPaths = await window.findInside.setExcludedPaths([...excludedPaths, selected]);
  renderExcludes();
  statusEl.textContent = "제외 폴더가 추가되었습니다. 색인을 다시 시작하세요.";
});

document.querySelector("#reindex").addEventListener("click", async () => {
  if (!roots.length) return;
  statusEl.textContent = "파일과 폴더를 색인하고 있습니다…";
  showIndexDone(await window.findInside.rebuildIndex());
  queryEl.focus();
});

function samePath(a, b) {
  return pathKey(a) === pathKey(b);
}

function pathKey(value) {
  return String(value).replace(/\//g, "\\").replace(/\\+$/, "").toLocaleLowerCase();
}

function isUnder(target, parent) {
  const t = pathKey(target);
  const p = pathKey(parent);
  return t === p || t.startsWith(`${p}\\`);
}

function driveOf(folder) {
  const match = /^([a-z]):/i.exec(folder);
  return match ? `${match[1].toUpperCase()}:\\` : null;
}

function scopeCandidates() {
  const candidates = [];
  const add = (value) => {
    if (value && !candidates.some((item) => samePath(item, value))) candidates.push(value);
  };
  roots.map(driveOf).sort().forEach(add);
  roots.forEach(add);
  filters.scopes.forEach(add);
  return candidates;
}

function isIndexedScope(scope) {
  return roots.some((root) => isUnder(scope, root) || isUnder(root, scope));
}

function hasFilters() {
  return filters.scopes.length > 0 || filters.extensions.length > 0;
}

function toggleScope(scope) {
  filters.scopes = filters.scopes.some((item) => samePath(item, scope))
    ? filters.scopes.filter((item) => !samePath(item, scope))
    : [...filters.scopes, scope];
  onFiltersChanged();
}

function setExtensions(extensions) {
  filters.extensions = [...new Set(extensions
    .map((item) => item.trim().toLocaleLowerCase().replace(/^\*?\./, ""))
    .filter(Boolean))];
}

function toggleExtension(extension) {
  setExtensions(filters.extensions.includes(extension)
    ? filters.extensions.filter((item) => item !== extension)
    : [...filters.extensions, extension]);
  onFiltersChanged();
}

function optionButton(label, pressed, onClick, title) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "optionButton";
  button.textContent = label;
  button.title = title || label;
  button.setAttribute("aria-pressed", String(pressed));
  button.addEventListener("click", onClick);
  return button;
}

function chip(label, onRemove) {
  const item = document.createElement("span");
  item.className = "chip";
  item.title = label;
  const text = document.createElement("span");
  text.textContent = label;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.title = "조건 빼기";
  remove.textContent = "×";
  remove.addEventListener("click", onRemove);
  item.append(text, remove);
  return item;
}

function scopeControl(scope) {
  const selected = filters.scopes.some((item) => samePath(item, scope));
  if (!selected) return optionButton(scope, false, () => toggleScope(scope));

  const item = document.createElement("span");
  item.className = "scopeOption selected";
  item.title = scope;
  const label = document.createElement("span");
  label.textContent = scope;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.title = `${scope} 검색 범위에서 제거`;
  remove.setAttribute("aria-label", remove.title);
  remove.textContent = "×";
  remove.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleScope(scope);
  });
  item.append(label, remove);
  return item;
}

function renderFilters() {
  scopeOptionsEl.replaceChildren(...scopeCandidates().map(scopeControl));

  // 확장자는 여러 개를 태그로 보여 주고, 태그마다 ×로 뺄 수 있다.
  extensionSelectEl.value = "";
  const tags = filters.extensions.map((extension) => {
    const tag = document.createElement("span");
    tag.className = "tag";
    const label = document.createElement("span");
    label.textContent = extension.toUpperCase();
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.title = `${extension.toUpperCase()} 빼기`;
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleExtension(extension);
    });
    tag.append(label, remove);
    return tag;
  });
  extensionTagsEl.replaceChildren(...tags, extensionInputEl);

  const chips = filters.scopes.map((scope) => chip(`범위: ${scope}`, () => toggleScope(scope)));
  for (const extension of filters.extensions) {
    chips.push(chip(`형식: ${extension.toUpperCase()}`, () => toggleExtension(extension)));
  }
  filterChipsEl.replaceChildren(...chips);
  clearFiltersEl.hidden = !hasFilters();
  filterToggleEl.classList.toggle("active", hasFilters());
}

function describeSearch(query) {
  if (source === "mail") {
    const folders = selectedMailFolders.map((key) => folderLabel(key.split("	")[1]));
    return `“${query}” · ${folders.length ? folders.join(", ") : "모든 편지함"} (제목·보낸 사람·받는 사람·본문·첨부)`;
  }
  const parts = [];
  parts.push(filters.scopes.length ? filters.scopes.join(", ") : "전체 검색 위치");
  if (filters.extensions.length) parts.push(filters.extensions.map((item) => item.toUpperCase()).join("·"));
  return `“${query}” · ${parts.join(" · ")}`;
}

// quiet: 색인 진행·폴더 감시에 따른 자동 새로 고침. "검색 중"을 띄우지 않고, 결과가 실제로 달라졌을 때만 다시 그린다.
// (매번 표시를 띄우고 목록을 새로 그리면 색인 중에 화면이 몇 초마다 깜빡인다)
let lastResultKey = "";
// 자동 새로 고침 결과를 마우스가 결과 위에 있거나 메일 보기가 열려 있을 때 바로 그리면, 누르려던 칸이 바뀌어 다른 항목이 열린다.
// 그럴 때는 결과를 들고 있다가 마우스가 결과 목록을 벗어나거나 메일 보기를 닫으면 그린다.
let deferredResult = null;
const userIsLooking = () => resultsEl.matches(":hover") || document.querySelector("#viewerDialog")?.open;

function drawResult(query, items, total, result, key, { keepScroll = false } = {}) {
  lastResultKey = key;
  // 목록을 비웠다 채우면 페이지 높이가 잠깐 줄어 스크롤이 맨 위로 튄다. 자동 새로 고침은 보던 위치를 그대로 둔다.
  const scrollers = keepScroll ? [document.scrollingElement, ...ancestors(resultsEl)].filter((el) => el && el.scrollTop > 0).map((el) => [el, el.scrollTop]) : [];
  renderResults(items, total);
  renderSourceCounts(query ? result : null);
  resultsEl.dataset.query = query;
  for (const [el, top] of scrollers) el.scrollTop = top;
}

function ancestors(element) {
  const list = [];
  for (let node = element.parentElement; node; node = node.parentElement) list.push(node);
  return list;
}

function flushDeferredResult() {
  if (!deferredResult || userIsLooking()) return;
  const { query, items, total, result, key, sequence } = deferredResult;
  deferredResult = null;
  // 그사이 새 검색을 했거나 검색어가 바뀌었으면 버린다
  if (sequence !== searchSequence || query !== queryEl.value.trim()) return;
  drawResult(query, items, total, result, key, { keepScroll: true });
}
const resultKey = (query, items, total) => `${query}\n${total}\n${items.map((item) => `${item.path}\t${item.time || ""}\t${item.hits?.length || 0}`).join("\n")}`;

async function runSearch({ quiet = false } = {}) {
  const query = queryEl.value.trim();
  const unindexed = filters.scopes.filter((scope) => !isIndexedScope(scope));
  hintEl.classList.toggle("warn", unindexed.length > 0);
  if (unindexed.length) {
    hintEl.textContent = `색인되지 않은 범위: ${unindexed.join(", ")} — 왼쪽 검색 위치에 추가하고 색인하세요.`;
  } else {
    hintEl.textContent = query
      ? `${describeSearch(query)}${workText() ? ` · 진행 중: ${workText()}` : ""}`
      : "검색어를 입력하세요.";
  }
  // 검색이 겹치면 늦게 도착한 이전 검색 결과가 새 결과를 덮어쓰지 않게 마지막 요청만 그린다.
  const sequence = ++searchSequence;
  let result = { items: [], total: 0 };
  let failed = null;
  if (query) {
    const stopLoading = quiet ? () => {} : showLoading(sequence);
    searchInFlight = true;
    const options = { ...filters, source, sort: sortEl.value, mailFolders: source === "mail" ? selectedMailFolders : [] };
    try {
      // 이름으로 찾은 결과를 먼저 보여 준다 (바로 나온다). 파일 내용 검색은 몇 초 걸릴 수 있어, 끝나면 전체 결과로 바꾼다.
      if (!quiet) {
        const quick = await window.findInside.search(query, { ...options, namesOnly: true });
        if (sequence === searchSequence && quick.items?.length) {
          drawResult(query, quick.items, quick.total, quick, resultKey(query, quick.items, quick.total));
          partialSequence = sequence;
        }
      }
      result = await window.findInside.search(query, options);
    } catch (error) {
      failed = error;
    } finally {
      if (sequence === searchSequence) searchInFlight = false;
      stopLoading();
    }
  }
  // 더 새 검색어에 밀려 버려진 요청
  if (sequence !== searchSequence || result.stale) return;
  const { items, total } = result;
  // 검색이 실패하면 이전 화면을 그대로 두지 않고 이유와 다시 검색 버튼을 보여 준다.
  // 체험 기간이 끝나 검색이 막히면 위의 라이선스 안내를 보여 준다
  if (failed && /LICENSE_REQUIRED/.test(String(failed.message || failed))) {
    renderResults([]);
    resultsEl.querySelector(".empty").textContent = "라이선스가 필요합니다. 위 안내에서 라이선스 키를 입력하세요.";
    resultsEl.dataset.query = query;
    refreshLicense();
    return;
  }
  // 자동 새로 고침이 실패하면 보던 결과를 그대로 둔다
  if (failed && quiet) return;
  if (failed) {
    lastResultKey = "";
    showSearchFailure(String(failed.message || failed).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    resultsEl.dataset.query = query;
    return;
  }
  const key = resultKey(query, items, total);
  if (!quiet) deferredResult = null;
  if (quiet && key === lastResultKey) return;
  if (quiet && userIsLooking()) {
    deferredResult = { query, items, total, result, key, sequence };
    return;
  }
  drawResult(query, items, total, result, key, { keepScroll: quiet || partialSequence === sequence });
  if (items.some((item) => item.fuzzy)) hintEl.textContent += " · 정확히 맞는 결과가 적어 비슷한 말(오탈자)도 함께 찾았습니다";
}

resultsEl.addEventListener("mouseleave", flushDeferredResult);

// ---- 검색 중 표시 ----
// 0.2초 안에 끝나면 아무것도 보이지 않게 두고, 늦어지면 "검색 중"과 걸린 시간을 보여 준다.
// 오래 걸리면 이유를 짐작할 수 있게 알리고, 60초가 지나면 응답이 없다고 알린다 (늦게라도 오면 그때 그린다).
const SEARCH_SLOW_MS = 10_000;
const SEARCH_GIVE_UP_MS = 60_000;

// 이름 결과를 먼저 그린 검색 (그 뒤로는 "파일 내용에서도 찾는 중"으로 알린다)
let partialSequence = 0;

function showLoading(sequence) {
  const started = Date.now();
  let timer = null;
  const tick = () => {
    if (sequence !== searchSequence) return;
    const elapsed = Date.now() - started;
    resultsEl.classList.add("busy");
    let box = resultsEl.querySelector(".loading");
    if (!box) {
      box = document.createElement("div");
      box.className = "loading";
      box.innerHTML = '<span class="spinner" aria-hidden="true"></span><span class="loadingText"></span>';
      box.setAttribute("role", "status");
      resultsEl.prepend(box);
    }
    const seconds = Math.floor(elapsed / 1000);
    // 이름 결과를 이미 보여 줬으면 "목록을 불러오는 중" 같은 경고 대신 내용을 찾고 있다고만 알린다
    const text = partialSequence === sequence
      ? `아래는 이름으로 찾은 결과입니다. 파일 내용에서도 찾는 중…${seconds ? ` ${seconds}초` : ""}${elapsed >= SEARCH_SLOW_MS && workText() ? ` (진행 중: ${workText()})` : ""}`
      : elapsed >= SEARCH_GIVE_UP_MS
      ? `${seconds}초째 응답이 없습니다. 색인 작업이 무거워 늦어질 수 있습니다. 결과가 오면 바로 보여 드립니다. 계속 안 되면 앱을 다시 켜 주세요.`
      : elapsed >= SEARCH_SLOW_MS
        ? `검색 중… ${seconds}초 — 파일 목록을 불러오는 중이거나 조건에 맞는 항목이 많으면 오래 걸릴 수 있습니다.${workText() ? ` (진행 중: ${workText()})` : ""}`
        : `검색 중…${seconds ? ` ${seconds}초` : ""}`;
    box.querySelector(".loadingText").textContent = text;
    timer = setTimeout(tick, 1000);
  };
  timer = setTimeout(tick, 200);
  return () => {
    clearTimeout(timer);
    if (sequence !== searchSequence) return;
    resultsEl.classList.remove("busy");
    resultsEl.querySelector(".loading")?.remove();
  };
}

function showSearchFailure(reason) {
  renderResults([]);
  countEl.textContent = "–";
  const empty = resultsEl.querySelector(".empty");
  empty.classList.add("failed");
  empty.textContent = `검색 결과를 가져오지 못했습니다. 이유: ${reason}`;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "secondary retry";
  retry.textContent = "다시 검색";
  retry.addEventListener("click", runSearch);
  empty.append(document.createElement("br"), retry);
}

// ---- 라이선스 ----
// 체험 중이면 남은 날짜를 위에 작게, 끝났으면 검색 대신 안내와 키 입력을 보여 준다. 정품이면 아무것도 보이지 않는다.
let licenseInfo = null;
const licenseDialog = document.querySelector("#licenseDialog");
const licenseForm = document.querySelector("#licenseForm");
const licenseMessage = document.querySelector("#licenseMessage");
const ipcMessage = (error) => String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

function licenseButton(text, className, onClick) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.textContent = text;
  element.addEventListener("click", onClick);
  return element;
}

function renderLicense() {
  const info = licenseInfo;
  const bar = document.querySelector("#licenseBar");
  const gate = document.querySelector("#licenseGate");
  bar.hidden = true;
  gate.hidden = true;
  if (!info) return;
  const buy = () => window.findInside.buyLicense();
  if (info.kind === "trial") {
    const text = document.createElement("span");
    text.textContent = `체험판 · ${info.daysLeft}일 남음 (체험 기간 ${info.trialDays}일 동안 모든 기능을 쓸 수 있습니다)`;
    bar.className = `licenseBar${info.daysLeft <= 3 ? " warn" : ""}`;
    bar.replaceChildren(text, ...(info.canBuy ? [licenseButton("구매하기", "primary", buy)] : []), licenseButton("라이선스 키 입력", "secondary", openLicenseDialog));
    bar.hidden = false;
  } else if (info.kind === "expired" || info.kind === "offline") {
    const title = document.createElement("h3");
    const text = document.createElement("p");
    if (info.kind === "expired") {
      title.textContent = "체험 기간이 끝났습니다";
      text.textContent = `${info.revoked ? `${info.revoked} ` : ""}계속 쓰려면 라이선스를 구매한 뒤 받은 키를 입력하세요. 색인해 둔 파일과 메일은 그대로 남아 있어 키를 넣으면 바로 검색할 수 있습니다.`;
    } else {
      title.textContent = "라이선스를 확인해야 합니다";
      text.textContent = `${info.offlineDays}일 동안 라이선스를 확인하지 못했습니다. 인터넷에 연결한 뒤 '다시 확인'을 누르세요.`;
    }
    const actions = document.createElement("div");
    if (info.kind === "offline") actions.append(licenseButton("다시 확인", "primary", async () => { licenseInfo = await window.findInside.checkLicense(); renderLicense(); }));
    else if (info.canBuy) actions.append(licenseButton("구매하기", "primary", buy));
    actions.append(licenseButton("라이선스 키 입력", "secondary", openLicenseDialog));
    gate.replaceChildren(title, text, actions);
    gate.hidden = false;
  }
}

async function refreshLicense() {
  try {
    licenseInfo = await window.findInside.licenseStatus();
  } catch {
    licenseInfo = null;
  }
  renderLicense();
}

function licenseSummaryText(info) {
  if (!info) return "";
  if (info.kind === "licensed") return `정품 사용 중${info.customer ? ` · ${info.customer}` : ""}${info.variant && info.variant !== "Default" ? ` · ${info.variant}` : ""} · 키 ${info.keyHint}`;
  if (info.kind === "trial") return `체험판 · ${info.daysLeft}일 남음`;
  if (info.kind === "offline") return `정품 · ${info.offlineDays}일 동안 확인하지 못함 (인터넷 연결 필요)`;
  return "체험 기간이 끝났습니다. 라이선스 키를 입력하세요.";
}

async function openLicenseDialog() {
  await refreshLicense();
  licenseForm.reset();
  licenseMessage.textContent = "";
  document.querySelector("#licenseSummary").textContent = licenseSummaryText(licenseInfo);
  const licensed = licenseInfo?.kind === "licensed" || licenseInfo?.kind === "offline";
  document.querySelector("#licenseDeactivate").hidden = !licensed;
  document.querySelector("#licenseBuy").hidden = licensed || !licenseInfo?.canBuy;
  licenseForm.elements.key.closest("label").hidden = licensed;
  document.querySelector("#licenseActivate").hidden = licensed;
  licenseDialog.showModal();
  if (!licensed) licenseForm.elements.key.focus();
}

licenseForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.querySelector("#licenseActivate");
  button.disabled = true;
  licenseMessage.textContent = "확인하는 중…";
  try {
    licenseInfo = await window.findInside.activateLicense(licenseForm.elements.key.value);
    licenseDialog.close();
    renderLicense();
    statusEl.textContent = "라이선스가 활성화되었습니다. 감사합니다!";
    if (queryEl.value.trim()) runSearch();
  } catch (error) {
    licenseMessage.textContent = ipcMessage(error);
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#licenseClose").addEventListener("click", () => licenseDialog.close());
document.querySelector("#licenseBuy").addEventListener("click", () => window.findInside.buyLicense());
document.querySelector("#licenseDeactivate").addEventListener("click", async () => {
  if (!await window.findInside.confirm("이 PC에서 라이선스를 해제할까요? 해제하면 다른 PC에서 같은 키를 쓸 수 있고, 이 PC에서는 다시 키를 넣어야 검색할 수 있습니다.")) return;
  try {
    licenseInfo = await window.findInside.deactivateLicense();
    licenseDialog.close();
    renderLicense();
  } catch (error) {
    licenseMessage.textContent = ipcMessage(error);
  }
});
window.findInside.onLicenseChanged((info) => {
  licenseInfo = info;
  renderLicense();
});
refreshLicense();

// ---- 정렬 (관련도순 · 최신순). 고른 값은 다음 실행에도 쓴다 ----
const sortEl = document.querySelector("#sortOrder");
try {
  sortEl.value = localStorage.getItem("findinside.sort") === "newest" ? "newest" : "relevance";
} catch {
  // 저장소를 못 쓰면 관련도순
}
sortEl.addEventListener("change", () => {
  try {
    localStorage.setItem("findinside.sort", sortEl.value);
  } catch {
    // 기억하지 못해도 이번 검색에는 적용된다
  }
  runSearch();
});

function formatDate(time) {
  const date = new Date(time);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// ---- 검색 분류 탭 (전체 · PC 파일 · 메일) ----
let source = "all";

function renderSourceCounts(result) {
  const counts = { all: result?.total, pc: result?.pcTotal, mail: result?.mailTotal };
  document.querySelectorAll(".sourceTabs [data-count]").forEach((span) => {
    const value = counts[span.dataset.count];
    // 다른 탭을 고른 동안은 그 분류 개수를 모르므로 비워 둔다
    span.textContent = value === undefined || (source !== "all" && span.dataset.count !== source && span.dataset.count !== "all") ? "" : `(${value.toLocaleString()})`;
  });
}

document.querySelectorAll(".sourceTabs [data-source]").forEach((tab) => {
  tab.addEventListener("click", () => {
    source = tab.dataset.source;
    document.querySelectorAll(".sourceTabs [data-source]").forEach((item) => item.setAttribute("aria-selected", String(item === tab)));
    applySourceView();
    runSearch();
  });
});

// 메일 탭: PC용 상세 조건(범위·확장자) 대신 메일 계정 연결·상태를 보여 준다
function applySourceView() {
  const isMail = source === "mail";
  document.querySelector(".filterBar").hidden = isMail;
  if (isMail) filterPanelEl.hidden = true;
  else setFilterPanelOpen(loadFilterPanelOpen());
  document.querySelector("#mailPanel").hidden = !isMail;
  if (isMail) {
    renderMailPanel();
    loadMailFolders();
  }
}

function renderMailPanel() {
  const panel = document.querySelector("#mailPanel");
  const button = (text, className, onClick) => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    element.textContent = text;
    element.addEventListener("click", onClick);
    return element;
  };
  if (!mailAccounts.length) {
    const title = document.createElement("h3");
    title.textContent = "메일 계정을 연결하세요";
    const help = document.createElement("p");
    help.textContent = "연결한 계정의 메일 제목·보낸 사람·본문·첨부파일 내용까지 검색합니다. 메일은 이 PC에서만 색인하고 외부로 보내지 않습니다.";
    const actions = document.createElement("div");
    actions.className = "mailConnect";
    actions.append(
      button("IMAP으로 연결 (권장)", "primary", () => openMailDialog(null, "imap")),
      button("POP3로 연결", "secondary", () => openMailDialog(null, "pop3"))
    );
    panel.replaceChildren(title, help, actions);
    return;
  }
  const title = document.createElement("h3");
  title.textContent = `연결된 메일 계정 ${mailAccounts.length}개`;
  const cards = mailAccounts.map((account) => {
    const card = document.createElement("div");
    card.className = "mailAccountCard";
    const info = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = account.name || account.email || account.user;
    const detail = document.createElement("small");
    detail.textContent = `  ${(account.protocol || "imap").toUpperCase()} · ${account.host} · ${account.lastSync ? `마지막 가져오기 ${account.lastSync.slice(0, 16).replace("T", " ")}` : "아직 가져오지 않음"}`;
    info.append(name, detail);
    if (account.lastError) {
      const warn = document.createElement("p");
      warn.className = "mailWarn";
      warn.textContent = `⚠ ${account.lastError}`;
      info.append(warn);
    }
    const actions = document.createElement("div");
    actions.className = "mailCardActions";
    actions.append(
      button("설정", "secondary", () => openMailDialog(account)),
      button("삭제", "secondary", async () => {
        if (!await window.findInside.confirm(`"${account.name || account.email || account.user}" 계정을 삭제할까요? 이 계정에서 가져온 메일 색인도 지웁니다.`)) return;
        await window.findInside.removeMail(account.id);
        await loadMailAccounts();
        if (queryEl.value.trim()) runSearch();
      })
    );
    card.append(info, actions);
    return card;
  });
  const actions = document.createElement("div");
  actions.className = "mailConnect";
  actions.append(
    button("지금 새 메일 가져오기", "primary", () => document.querySelector("#syncMail").click()),
    button("+ 계정 추가", "secondary", () => openMailDialog(null, "imap"))
  );
  const status = document.createElement("p");
  status.textContent = mailStatusEl.textContent;
  panel.replaceChildren(title, ...cards, actions, status, renderMailFolders());
}

// ---- 메일 폴더 조건 (메일 탭의 검색 범위: 받은편지함·보낸 편지함 등) ----
let mailFolders = [];
let selectedMailFolders = [];
const folderLabel = (folder) => (/^inbox$/i.test(folder) ? "받은편지함" : folder);

function renderMailFolders() {
  const row = document.createElement("div");
  row.className = "mailFolders";
  if (!mailFolders.length) return row;
  const label = document.createElement("span");
  label.textContent = "편지함 선택";
  const chip = (text, pressed, onClick) => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = text;
    element.setAttribute("aria-pressed", String(pressed));
    element.addEventListener("click", onClick);
    return element;
  };
  const many = new Set(mailFolders.map((item) => item.account)).size > 1;
  const inboxFirst = [...mailFolders].sort((a, b) => Number(/^inbox$/i.test(b.folder)) - Number(/^inbox$/i.test(a.folder)) || b.count - a.count);
  row.append(label, chip("전체", !selectedMailFolders.length, () => setMailFolders([])));
  for (const item of inboxFirst) {
    const account = mailAccounts.find((entry) => entry.id === item.account);
    const name = `${many ? `${account?.name || account?.email || ""} ` : ""}${folderLabel(item.folder)} ${item.count.toLocaleString()}`;
    row.append(chip(name, selectedMailFolders.includes(item.key), () => {
      setMailFolders(selectedMailFolders.includes(item.key) ? selectedMailFolders.filter((key) => key !== item.key) : [...selectedMailFolders, item.key]);
    }));
  }
  return row;
}

function setMailFolders(keys) {
  selectedMailFolders = keys;
  renderMailPanel();
  runSearch();
}

async function loadMailFolders() {
  try {
    mailFolders = await window.findInside.mailFolders();
  } catch {
    mailFolders = [];
  }
  selectedMailFolders = selectedMailFolders.filter((key) => mailFolders.some((item) => item.key === key));
  if (source === "mail") renderMailPanel();
}

// ---- 메일 ----
function mailSummary(item) {
  const date = item.date ? item.date.slice(0, 10) : "";
  const account = mailAccounts.find((account) => account.id === item.account);
  return [item.sender, date, [account?.name || account?.email, folderLabel(item.folder || "")].filter(Boolean).join(" · ")].filter(Boolean).join("  |  ");
}

function showHint(text, warn = false) {
  hintEl.classList.toggle("warn", warn);
  hintEl.textContent = text;
}

// 일치한 곳을 누르면: 한글·Word·PowerPoint·Excel은 그 쪽·슬라이드·칸으로, PDF는 그 쪽으로,
// 텍스트는 앱 안 미리보기의 그 줄로, 메일은 앱 안 메일 보기로 연다. 이동할 수 없으면 파일을 열고 문구를 복사해 둔다.
async function openHit(item, hit, phrase) {
  const terms = FindHighlight.queryTerms(queryEl.value);
  if (item.kind === "mail") return openMailHit(item, hit, phrase, terms);
  showHint(`${item.name} 여는 중… (${hit.location || "문서"})`);
  try {
    const { mode } = await window.findInside.openAt(item.path, phrase, hit.target || {}, hit.snippet.match);
    if (mode === "preview") return openTextPreview(item, hit.target?.line, terms);
    if (mode === "mail") return openMailHit(item, hit, phrase, terms);
    if (mode === "moved") showHint(`${item.name}을(를) ${hit.location || "일치한 곳"}(으)로 열었습니다`);
    else if (mode === "viewer") showHint(`${item.name} ${hit.location}을(를) 열었습니다. "${phrase}" 복사됨 — Ctrl+F 후 Ctrl+V로 찾으세요`);
    else showHint(`"${phrase}" 복사됨 — 문서에서 Ctrl+F 후 Ctrl+V로 찾으세요 (${hit.location})`);
  } catch (error) {
    showHint(`열지 못했습니다: ${ipcMessage(error)}`, true);
  }
}

// 메일 결과를 누르면 메일 보기를 띄우고, 일치한 곳이 첨부 안이면 그 첨부도 바로 그 쪽으로 연다
async function openMailHit(item, hit, phrase, terms) {
  const attachmentName = hit.target?.attachment;
  const mail = await openMailItem(item, terms, attachmentName);
  if (!mail || !attachmentName) return;
  const attachment = mail.attachments.find((entry) => entry.path && entry.name === attachmentName)
    || mail.attachments.find((entry) => entry.path && attachmentName.startsWith(entry.name));
  if (!attachment) return;
  const { attachment: _, ...inner } = hit.target;
  showHint(`첨부 ${attachment.name} 여는 중… (${hit.location})`);
  try {
    const { mode } = await window.findInside.openAt(attachment.path, phrase, inner, hit.snippet.match);
    // 텍스트·메일 첨부는 앱 안 미리보기 대신(메일 보기를 덮지 않게) 기본 프로그램으로 연다
    if (mode === "preview" || mode === "mail") await window.findInside.openMailFile(attachment.path, "default");
    if (mode === "moved" || mode === "viewer") showHint(`첨부를 일치한 곳으로 열었습니다 (${hit.location})`);
    else showHint(`첨부 ${attachment.name}을(를) 열었습니다. "${phrase}" 복사됨 — Ctrl+F 후 Ctrl+V로 찾으세요`);
  } catch (error) {
    showHint(`첨부를 열지 못했습니다: ${ipcMessage(error)}`, true);
  }
}

const viewerDialog = document.querySelector("#viewerDialog");
// 메일 보기를 닫으면 그동안 미뤄 둔 자동 새로 고침 결과를 그린다 (마우스가 결과 위에 있으면 벗어날 때)
viewerDialog.addEventListener("close", () => flushDeferredResult());
const viewerTitle = document.querySelector("#viewerTitle");
const viewerMeta = document.querySelector("#viewerMeta");
const viewerBody = document.querySelector("#viewerBody");
const viewerWeb = document.querySelector("#viewerWeb");
const viewerChoose = document.querySelector("#viewerChoose");
const viewerOpen = document.querySelector("#viewerOpen");
let viewerFile = "";
let viewerWebUrl = "";

function showViewer(title, meta, file, webUrl = "") {
  viewerTitle.textContent = title;
  viewerMeta.replaceChildren(...meta.filter(([, value]) => value).flatMap(([label, value]) => {
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    return [dt, dd];
  }));
  viewerFile = file;
  viewerWebUrl = webUrl;
  viewerWeb.hidden = !webUrl;
  if (!viewerDialog.open) viewerDialog.showModal();
}

viewerOpen.addEventListener("click", () => window.findInside.openMailFile(viewerFile, "default"));
viewerChoose.addEventListener("click", () => window.findInside.openMailFile(viewerFile, "choose"));
viewerWeb.addEventListener("click", () => viewerWebUrl && window.findInside.openExternal(viewerWebUrl));

// 텍스트 미리보기: 메모장은 특정 줄로 열 수 없으므로 앱 안에서 일치한 줄을 가운데에 보여 준다
async function openTextPreview(item, lineNumber, terms) {
  let text;
  try {
    text = await window.findInside.readText(item.path);
  } catch (error) {
    showHint(`미리 보지 못했습니다: ${ipcMessage(error)}`, true);
    return;
  }
  const lines = text.split(/\r?\n/);
  const shown = lines.slice(0, 50_000);
  const lowered = terms.map((term) => term.toLowerCase());
  let current = null;
  viewerBody.replaceChildren(...shown.map((value, index) => {
    const line = document.createElement("span");
    line.className = "line";
    line.dataset.n = String(index + 1);
    if (lowered.some((term) => value.toLowerCase().includes(term))) renderHighlighted(line, value, terms);
    else line.textContent = value;
    if (index + 1 === lineNumber) {
      line.classList.add("current");
      current = line;
    }
    return line;
  }));
  showViewer(item.name, [["위치", item.path], ["줄", lineNumber ? `${lineNumber}번째 줄` : ""], ["안내", lines.length > shown.length ? "앞 50,000줄만 보여 줍니다" : ""]], item.path);
  showHint(`${item.name} ${lineNumber ? `${lineNumber}번째 줄` : ""}을(를) 미리 보기로 열었습니다`);
  requestAnimationFrame(() => (current || viewerBody).scrollIntoView({ block: "center" }));
}

// HTML 메일은 원래 모양(문단·줄바꿈·표·본문 이미지)으로 보여 준다.
// 스크립트는 막고(sandbox에 allow-scripts 없음), 바깥 주소(추적 이미지 등)는 불러오지 않는다(CSP). 본문 이미지는 main이 data: 주소로 바꿔 준다.
// allow-same-origin은 검색어 강조와 높이 맞춤을 위해 이 창에서 문서에 접근하려고 둔다 (스크립트가 없으므로 메일 쪽에서는 아무것도 실행되지 않는다).
function renderMailHtml(html, terms) {
  const frame = document.createElement("iframe");
  frame.className = "mailFrame";
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<style>html,body{margin:0;padding:10px 12px;background:#fff;color:#1b1f2a;font:14px/1.6 "Malgun Gothic",sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}mark{background:#ffd666;color:inherit}a{color:#1a56db;cursor:pointer}</style>
</head><body>${html}</body></html>`;
  frame.addEventListener("load", () => {
    const doc = frame.contentDocument;
    if (!doc?.body) return;
    highlightInDocument(doc, terms);
    // 바깥 주소 이미지는 불러오지 않으므로(추적 방지) 깨진 그림 대신 감춘다
    for (const image of doc.images) if (!image.src.startsWith("data:")) image.style.display = "none";
    frame.style.height = `${Math.max(doc.documentElement.scrollHeight, 80) + 4}px`;
    // 메일 안 링크는 sandbox 때문에 그냥 누르면 아무 일도 일어나지 않는다. 눌린 주소를 받아 기본 웹브라우저로 연다.
    doc.addEventListener("click", (event) => {
      const anchor = event.target?.closest?.("a[href]");
      if (!anchor) return;
      event.preventDefault();
      openMailLink(anchor.getAttribute("href"));
    });
    const first = doc.querySelector("mark");
    if (first) viewerBody.scrollTop = Math.max(frame.offsetTop + first.getBoundingClientRect().top - viewerBody.clientHeight / 2, 0);
  });
  return frame;
}

// 메일 본문에서 누른 주소를 기본 웹브라우저로 연다 (웹 주소와 메일 주소만 받는다)
function openMailLink(href) {
  const url = String(href || "").trim();
  if (/^(https?:\/\/|mailto:)/i.test(url)) window.findInside.openExternal(url);
  else if (/^www\./i.test(url)) window.findInside.openExternal(`https://${url}`);
  else if (url && !url.startsWith("#")) showHint(`열 수 없는 주소입니다: ${url}`, true);
}

// 글자 메일에는 링크가 없으므로, 본문 글자 속 주소를 눌러서 열 수 있는 링크로 바꾼다
const MAIL_URL = /(?:https?:\/\/|www\.)[^\s<>"'()[\]{}]+/gi;

function linkifyElement(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentNode?.nodeName === "A" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    MAIL_URL.lastIndex = 0;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (let match; (match = MAIL_URL.exec(text));) {
      // 주소 뒤에 붙은 마침표·따옴표 같은 글자는 주소에서 뺀다
      const url = match[0].replace(/[.,;:!?'"]+$/, "");
      if (!url) continue;
      MAIL_URL.lastIndex = match.index + url.length;
      if (match.index > cursor) fragment.append(text.slice(cursor, match.index));
      const anchor = document.createElement("a");
      anchor.className = "mailLink";
      anchor.textContent = url;
      anchor.addEventListener("click", (event) => {
        event.preventDefault();
        openMailLink(url);
      });
      fragment.append(anchor);
      cursor = MAIL_URL.lastIndex;
    }
    if (!cursor) continue;
    if (cursor < text.length) fragment.append(text.slice(cursor));
    node.replaceWith(fragment);
  }
}

// 문서 안 글자 마디마다 검색어를 찾아 <mark>로 감싼다 (스크립트·스타일 안은 건너뛴다)
function highlightInDocument(doc, terms, root = doc.body) {
  if (!terms.length) return;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (/^(SCRIPT|STYLE|TITLE)$/.test(node.parentNode?.nodeName) || !node.nodeValue.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const ranges = FindHighlight.findRanges(text, terms);
    if (!ranges.length) continue;
    const fragment = doc.createDocumentFragment();
    let cursor = 0;
    for (const [start, end] of ranges) {
      if (start > cursor) fragment.append(text.slice(cursor, start));
      const mark = doc.createElement("mark");
      mark.textContent = text.slice(start, end);
      fragment.append(mark);
      cursor = end;
    }
    if (cursor < text.length) fragment.append(text.slice(cursor));
    node.replaceWith(fragment);
  }
}

const fileSize = (bytes) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;

function renderAttachments(attachments, terms, focusName = "") {
  const box = document.createElement("div");
  box.className = "attachments";
  const title = document.createElement("strong");
  title.textContent = `첨부 ${attachments.length}개`;
  const list = document.createElement("ul");
  for (const attachment of attachments) {
    const row = document.createElement("li");
    if (focusName && (attachment.name === focusName || focusName.startsWith(attachment.name))) row.className = "focus";
    const name = document.createElement("span");
    name.className = "attachmentName";
    renderHighlighted(name, attachment.name, terms);
    const size = document.createElement("small");
    size.textContent = attachment.path ? fileSize(attachment.size) : "열 수 없는 첨부";
    row.append(name, size);
    if (attachment.path) {
      const open = document.createElement("button");
      open.type = "button";
      open.textContent = "열기";
      open.addEventListener("click", () => window.findInside.openMailFile(attachment.path, "default"));
      const save = document.createElement("button");
      save.type = "button";
      save.textContent = "저장";
      save.addEventListener("click", async () => {
        try {
          const saved = await window.findInside.saveAttachment(attachment.path, attachment.name);
          if (saved) showHint(`첨부를 저장했습니다: ${saved}`);
        } catch (error) {
          showHint(`첨부를 저장하지 못했습니다: ${ipcMessage(error)}`, true);
        }
      });
      row.append(open, save);
    }
    list.append(row);
  }
  box.append(title, list);
  return box;
}

// 메일 보기: 연결 프로그램(새 Outlook 등)이 메일을 열지 못해도 앱 안에서 바로 보이게 한다.
// 기본 프로그램·다른 프로그램·웹메일로 여는 버튼을 함께 둔다.
// focusAttachment: 일치한 곳이 든 첨부 이름 (목록에서 강조한다). 반환값: 메일 (실패하면 null)
async function openMailItem(item, terms = FindHighlight.queryTerms(queryEl.value), focusAttachment = "") {
  showHint(item.kind === "mail" ? "메일 서버에서 메일을 받는 중…" : "메일 파일을 읽는 중…");
  try {
    const mail = await window.findInside.viewMail(item.kind === "mail" ? { uri: item.path } : { path: item.path });
    const body = mail.html ? renderMailHtml(mail.html, terms) : document.createElement("div");
    if (!mail.html) {
      // 주소를 먼저 링크로 바꾼 뒤 검색어를 강조해야 강조 때문에 주소가 끊기지 않는다
      body.textContent = FindHighlight.displayText(mail.body || "(본문 없음)");
      linkifyElement(body);
      highlightInDocument(document, terms, body);
    }
    // 첨부는 본문 위에 두어 본문이 길어도 바로 보이게 하고, 하나씩 열기·저장할 수 있게 한다
    const nodes = mail.attachments.length ? [renderAttachments(mail.attachments, terms, focusAttachment), body] : [body];
    viewerBody.replaceChildren(...nodes);
    const date = mail.date ? new Date(mail.date).toLocaleString("ko-KR") : "";
    showViewer(mail.subject || item.name || "(제목 없음)", [["보낸 사람", mail.from], ["받는 사람", mail.to], ["참조", mail.cc], ["날짜", date]], mail.file, mail.webmail);
    renderHighlighted(viewerTitle, mail.subject || item.name || "(제목 없음)", terms);
    viewerBody.scrollTop = 0;
    requestAnimationFrame(() => viewerBody.querySelector("mark")?.scrollIntoView({ block: "center" }));
    showHint(`메일을 열었습니다: ${mail.subject || item.name}`);
    return mail;
  } catch (error) {
    showHint(`메일을 열지 못했습니다: ${ipcMessage(error)}`, true);
    return null;
  }
}

let mailAccounts = [];
const mailAccountsEl = document.querySelector("#mailAccounts");
const mailStatusEl = document.querySelector("#mailStatus");
const mailDialog = document.querySelector("#mailDialog");
const mailForm = document.querySelector("#mailForm");
const mailTestResult = document.querySelector("#mailTestResult");
let editingAccount = null;

function renderMailAccounts() {
  mailAccountsEl.replaceChildren(...mailAccounts.map((account) => {
    const item = document.createElement("div");
    item.className = "root";
    const label = document.createElement("span");
    label.textContent = account.name || account.email || account.user;
    label.title = [`${account.user} @ ${account.host}:${account.port}`, account.lastSync ? `마지막 가져오기: ${account.lastSync.slice(0, 16).replace("T", " ")}` : "", account.lastError ? `오류: ${account.lastError}` : ""].filter(Boolean).join("\n");
    if (account.lastError) label.textContent += " ⚠";
    label.style.cursor = "pointer";
    label.addEventListener("click", () => openMailDialog(account));
    const remove = document.createElement("button");
    remove.className = "remove";
    remove.title = "계정 삭제 (이 계정에서 가져온 메일 색인도 지웁니다)";
    remove.textContent = "×";
    remove.addEventListener("click", async () => {
      if (!await window.findInside.confirm(`"${label.textContent}" 계정을 삭제할까요? 이 계정에서 가져온 메일 색인도 지웁니다.`)) return;
      await window.findInside.removeMail(account.id);
      await loadMailAccounts();
      if (queryEl.value.trim()) runSearch();
    });
    item.append(label, remove);
    return item;
  }));
  document.querySelector("#syncMail").hidden = !mailAccounts.length;
  if (source === "mail") renderMailPanel();
}

async function loadMailAccounts() {
  mailAccounts = await window.findInside.mailAccounts();
  renderMailAccounts();
  loadMailFolders();
}

function formAccount() {
  const data = new FormData(mailForm);
  return {
    id: editingAccount?.id,
    protocol: data.get("protocol"),
    preset: data.get("preset") || "",
    name: data.get("name").trim() || data.get("email").trim(),
    email: data.get("email").trim(),
    host: data.get("host").trim(),
    port: Number(data.get("port")),
    security: data.get("security"),
    user: data.get("user").trim() || data.get("email").trim(),
    allowSelfSigned: data.get("allowSelfSigned") === "on"
  };
}

// 메일 서비스별 서버 정보. 고르면 서버·포트·보안 방식을 채운다 (사용자가 바꿀 수 있음).
// 서비스마다 IMAP/POP3 사용 설정을 켜고 "앱 비밀번호"를 따로 만들어야 하는 경우가 많다.
const MAIL_PRESETS = {
// password: 비밀번호 칸 이름. 앱 비밀번호가 꼭 필요한 서비스만 "앱 비밀번호"라고 부른다.
  mailplug: { imap: ["imap.mailplug.co.kr", 993, "ssl"], pop3: ["pop3.mailplug.co.kr", 995, "ssl"], password: "앱 비밀번호", note: "로그인 비밀번호가 아니라 메일플러그 환경설정에서 발급받은 앱 비밀번호를 넣으세요." },
  naver: { imap: ["imap.naver.com", 993, "ssl"], pop3: ["pop.naver.com", 995, "ssl"], password: "비밀번호", note: "네이버 메일 환경설정에서 IMAP/SMTP 사용을 켜 주세요. 2단계 인증을 쓰면 로그인 비밀번호 대신 애플리케이션 비밀번호를 넣으세요." },
  daum: { imap: ["imap.daum.net", 993, "ssl"], pop3: ["pop.daum.net", 995, "ssl"], password: "비밀번호", note: "다음 메일 환경설정에서 IMAP 사용을 켜 주세요. 2단계 인증을 쓰면 앱 비밀번호가 필요할 수 있습니다." },
  gmail: { imap: ["imap.gmail.com", 993, "ssl"], pop3: ["pop.gmail.com", 995, "ssl"], password: "앱 비밀번호", note: "Gmail은 로그인 비밀번호로는 연결되지 않습니다. Google 계정 → 보안 → 앱 비밀번호에서 만든 16자리를 넣으세요." },
  outlook: { imap: ["outlook.office365.com", 993, "ssl"], pop3: ["outlook.office365.com", 995, "ssl"], password: "비밀번호", note: "Outlook.com은 최근 비밀번호 방식 연결을 막고 있어 연결되지 않을 수 있습니다." }
};

// 고른 서비스에 맞게 비밀번호 칸 이름·안내를 바꾼다 (계정 수정 중이면 "비워 두면 그대로"를 먼저 알린다)
function applyPasswordLabel() {
  const preset = MAIL_PRESETS[mailForm.elements.preset.value];
  const label = preset?.password || "비밀번호";
  document.querySelector("#mailPasswordLabel").textContent = preset ? label : "비밀번호 (앱 비밀번호가 필요한 서비스도 있음)";
  mailForm.elements.password.placeholder = editingAccount
    ? "바꾸지 않으려면 비워 두세요"
    : label === "앱 비밀번호" ? "메일 서비스에서 발급받은 앱 비밀번호" : "메일 비밀번호";
}

function applyPreset() {
  applyPasswordLabel();
  const preset = MAIL_PRESETS[mailForm.elements.preset.value];
  const note = document.querySelector("#mailPresetNote");
  note.textContent = preset?.note || "서버 정보는 메일 서비스의 IMAP/POP3 설정 안내를 보고 고급 설정에 넣으세요.";
  // 직접 입력이거나 서비스에 그 연결 방식 정보가 없으면 고급 설정을 펼친다
  document.querySelector("#mailAdvanced").open = !preset || !preset[mailForm.elements.protocol.value];
  if (!preset) return;
  const settings = preset[mailForm.elements.protocol.value];
  if (!settings) {
    mailForm.elements.host.value = "";
    return;
  }
  const [host, port, security] = settings;
  mailForm.elements.host.value = host;
  mailForm.elements.security.value = security;
  mailForm.elements.port.value = String(port);
  document.querySelector("#mailNoTls").hidden = true;
}

function renderConnectionSummary() {
  let summary = document.querySelector("#mailConnectionSummary");
  if (!summary) {
    summary = document.createElement("p");
    summary.id = "mailConnectionSummary";
    summary.className = "filterHelp";
    document.querySelector("#mailPresetNote").after(summary);
  }
  const { protocol, host, port, security } = mailForm.elements;
  const securityText = { ssl: "SSL", starttls: "STARTTLS", none: "암호화 안 함" }[security.value];
  summary.textContent = host.value ? `연결: ${protocol.value.toUpperCase()} ${host.value} · 포트 ${port.value} · ${securityText} (고급 설정에서 바꿀 수 있음)` : "";
}

mailForm.elements.preset.addEventListener("change", applyPreset);
mailForm.addEventListener("input", renderConnectionSummary);
mailForm.addEventListener("change", renderConnectionSummary);

// 아이디는 보통 메일 주소 전체라서, 이메일을 넣으면 아이디 칸을 채운다
let lastEmail = "";
mailForm.elements.email.addEventListener("input", () => {
  const user = mailForm.elements.user;
  if (!user.value || user.value === lastEmail) user.value = mailForm.elements.email.value.trim();
  lastEmail = mailForm.elements.email.value.trim();
});

function applyProtocol() {
  const pop = mailForm.elements.protocol.value === "pop3";
  document.querySelector("#mailHostLabel").textContent = pop ? "POP3 서버" : "IMAP 서버";
  mailForm.elements.host.placeholder = pop ? "예: pop.company.com" : "예: imap.company.com";
}

function defaultPort() {
  const pop = mailForm.elements.protocol.value === "pop3";
  const security = mailForm.elements.security.value;
  if (pop) return security === "ssl" ? "995" : "110";
  return security === "ssl" ? "993" : "143";
}

function openMailDialog(account = null, protocol = "imap") {
  editingAccount = account;
  mailForm.reset();
  mailForm.elements.protocol.value = account?.protocol || protocol;
  for (const [key, value] of Object.entries(account || {})) {
    const field = mailForm.elements[key];
    if (!field) continue;
    if (field.type === "checkbox") field.checked = Boolean(value);
    else field.value = value ?? "";
  }
  applyPasswordLabel();
  if (!account) mailForm.elements.port.value = defaultPort();
  lastEmail = account?.email || "";
  applyProtocol();
  if (account) {
    document.querySelector("#mailPresetNote").textContent = "";
    document.querySelector("#mailAdvanced").open = !account.preset;
  } else {
    applyPreset(); // 새 계정은 첫 번째 서비스(메일플러그) 값으로 채워 둔다
  }
  renderConnectionSummary();
  mailTestResult.textContent = "";
  document.querySelector("#mailNoTls").hidden = mailForm.elements.security.value !== "none";
  mailDialog.showModal();
}

// 보안 방식을 바꾸면 흔히 쓰는 포트를 채워 준다 (직접 바꿀 수 있음)
mailForm.elements.security.addEventListener("change", () => {
  const port = mailForm.elements.port;
  if (["993", "143", "995", "110", ""].includes(port.value)) port.value = defaultPort();
  document.querySelector("#mailNoTls").hidden = mailForm.elements.security.value !== "none";
});
mailForm.elements.protocol.addEventListener("change", () => {
  const port = mailForm.elements.port;
  if (["993", "143", "995", "110", ""].includes(port.value)) port.value = defaultPort();
  applyProtocol();
  applyPreset();
});

document.querySelector("#addMailAccount").addEventListener("click", () => openMailDialog());
document.querySelector("#mailCancel").addEventListener("click", () => mailDialog.close());

document.querySelector("#mailTest").addEventListener("click", async () => {
  mailTestResult.textContent = "연결하는 중…";
  try {
    const result = await window.findInside.testMail(formAccount(), mailForm.elements.password.value);
    mailTestResult.textContent = `✔ 연결 성공 — 폴더 ${result.folders}개, 받은편지함 메일 ${result.inboxMessages.toLocaleString()}통`;
  } catch (error) {
    mailTestResult.textContent = `✖ 연결 실패: ${String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}`;
  }
});

mailForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const account = formAccount();
  const password = mailForm.elements.password.value;
  if (!account.id && !password) {
    mailTestResult.textContent = `${document.querySelector("#mailPasswordLabel").textContent.replace(/s*(.*)$/, "")}를 입력하세요.`;
    return;
  }
  if (account.security === "none" && !await window.findInside.confirm("암호화하지 않고 연결합니다. 비밀번호와 메일이 그대로 전송됩니다. 계속할까요?")) return;
  await window.findInside.saveMail(account, password);
  mailDialog.close();
  await loadMailAccounts();
  mailStatusEl.textContent = "메일을 가져오는 중…";
});

document.querySelector("#syncMail").addEventListener("click", () => {
  mailStatusEl.textContent = "새 메일을 가져오는 중…";
  window.findInside.syncMail();
});

window.findInside.onMailProgress(async (progress) => {
  const account = mailAccounts.find((item) => item.id === progress.account);
  const label = account?.name || account?.email || "메일";
  work.mail = progress.finished ? null : { done: progress.done || 0, total: progress.total || 0 };
  refreshWorkHint();
  if (progress.finished && queryEl.value.trim()) runSearch({ quiet: true });
  else if (progress.total && queryEl.value.trim() && source !== "pc" && !searchInFlight && Date.now() - lastProgressSearch > 5000) {
    // 가져온 메일부터 검색되므로 진행 중에도 몇 초마다 결과를 새로 고친다
    lastProgressSearch = Date.now();
    runSearch({ quiet: true });
  }
  if (progress.finished) {
    mailStatusEl.textContent = progress.error ? `${label}: 가져오기 실패 — ${progress.error}` : `${label}: 새 메일 ${progress.fetched.toLocaleString()}통 가져옴`;
    await loadMailAccounts();
  } else if (progress.total) {
    mailStatusEl.textContent = `${label} ${progress.folder}: ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}`;
  } else if (progress.started) {
    mailStatusEl.textContent = `${label}: 메일 서버에 연결하는 중…`;
  }
  if (source === "mail") renderMailPanel();
});

loadMailAccounts();

function onFiltersChanged() {
  renderFilters();
  runSearch();
}

function loadFilterPanelOpen() {
  try {
    return localStorage.getItem("filterPanelOpen") === "1";
  } catch {
    return false;
  }
}

function setFilterPanelOpen(open) {
  // 메일 탭에는 PC용 조건(검색 범위·확장자)이 필요 없다. 시작 처리가 늦게 끝나 다시 여는 경우도 막는다.
  filterPanelEl.hidden = !open || source === "mail";
  filterToggleEl.setAttribute("aria-expanded", String(open));
  filterToggleEl.textContent = open ? "상세 조건 접기 ▴" : "상세 조건 펼치기 ▾";
  try {
    localStorage.setItem("filterPanelOpen", open ? "1" : "0");
  } catch {
    // 저장하지 못해도 접기·펼치기는 동작한다.
  }
}

filterToggleEl.addEventListener("click", () => setFilterPanelOpen(filterPanelEl.hidden));

document.addEventListener("click", (event) => {
  const path = event.composedPath();
  if (
    !filterPanelEl.hidden
    && !path.includes(filterPanelEl)
    && !path.includes(filterBarEl)
  ) setFilterPanelOpen(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !filterPanelEl.hidden) {
    setFilterPanelOpen(false);
    filterToggleEl.focus();
  }
});

clearFiltersEl.addEventListener("click", () => {
  filters = { scopes: [], kind: "all", extensions: [] };
  onFiltersChanged();
});

document.querySelector("#addScope").addEventListener("click", async () => {
  const selected = await window.findInside.chooseFolder();
  if (!selected || filters.scopes.some((item) => samePath(item, selected))) return;
  filters.scopes = [...filters.scopes, selected];
  onFiltersChanged();
});

// 목록에서 고르면 기존 확장자에 더한다 (바꾸지 않는다).
extensionSelectEl.addEventListener("change", () => {
  if (!extensionSelectEl.value) return;
  setExtensions([...filters.extensions, extensionSelectEl.value]);
  onFiltersChanged();
});

// 직접 입력: Enter·쉼표·띄어쓰기로 추가, 빈 칸에서 Backspace를 누르면 마지막 확장자를 뺀다.
function addTypedExtensions() {
  const typed = extensionInputEl.value.split(/[\s,;]+/).filter(Boolean);
  extensionInputEl.value = "";
  if (!typed.length) return;
  setExtensions([...filters.extensions, ...typed]);
  onFiltersChanged();
  extensionInputEl.focus();
}

extensionInputEl.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Enter" || event.key === "," || event.key === " ") {
    event.preventDefault();
    addTypedExtensions();
  } else if (event.key === "Backspace" && !extensionInputEl.value && filters.extensions.length) {
    toggleExtension(filters.extensions[filters.extensions.length - 1]);
    extensionInputEl.focus();
  }
});
extensionInputEl.addEventListener("blur", () => { if (extensionInputEl.value.trim()) addTypedExtensions(); });
extensionTagsEl.addEventListener("click", () => extensionInputEl.focus());

// 한글 조합 중(ㅅ→서→설)에는 자모마다 검색하지 않고, 입력이 잠시 멈췄을 때 한 번만 검색한다.
function scheduleSearch() {
  clearTimeout(timer);
  timer = setTimeout(runSearch, 250);
}

queryEl.addEventListener("input", (event) => {
  if (event.isComposing) return;
  scheduleSearch();
});
queryEl.addEventListener("compositionend", scheduleSearch);

// ---- 진행 중인 작업: 검색 결과가 없을 때 "정말 없음"인지 "아직 읽는 중"인지 알려 주려고 모은다 ----
const work = { names: null, content: null, ocr: null, mail: null };
const count = (value) => Number(value || 0).toLocaleString();

// 지금 분류(전체·PC·메일)의 결과에 영향을 주는 작업만 사람이 읽는 말로
function workText(forSource = source) {
  const parts = [];
  if (forSource !== "mail") {
    if (work.names) parts.push(`파일 목록 만드는 중(${count(work.names.scanned)}개 확인)`);
    if (work.content) parts.push(work.content.total ? `문서 내용 읽는 중 ${count(work.content.done)}/${count(work.content.total)}` : "문서 내용 읽기 준비 중");
    if (work.ocr) parts.push(`이미지 글자 읽는 중 ${count(work.ocr.done)}/${count(work.ocr.total)}`);
  }
  if (forSource !== "pc" && work.mail) parts.push(work.mail.total ? `메일 가져오는 중 ${count(work.mail.done)}/${count(work.mail.total)}` : "메일 서버에 연결하는 중");
  return parts.join(" · ");
}

function emptyMessage() {
  const what = source === "mail" ? "일치하는 메일이 없습니다." : source === "pc" ? "일치하는 파일, 폴더 또는 내용이 없습니다." : "일치하는 파일, 폴더, 내용 또는 메일이 없습니다.";
  const pending = workText();
  return pending
    ? `아직 찾지 못했습니다. 지금 ${pending}이라 끝나면 결과가 더 나올 수 있습니다. 진행되는 대로 결과를 새로 고칩니다.`
    : `${what} (색인 완료 상태에서 찾은 결과입니다)`;
}

// 작업 상태가 바뀌면 다시 검색하지 않고 안내 문구만 고친다
function refreshWorkHint() {
  const query = queryEl.value.trim();
  if (query && !hintEl.classList.contains("warn")) hintEl.textContent = `${describeSearch(query)}${workText() ? ` · 진행 중: ${workText()}` : ""}`;
  const empty = resultsEl.querySelector(".empty");
  if (empty && query && resultsEl.dataset.query === query && !empty.classList.contains("failed")) empty.textContent = emptyMessage();
}

let lastProgressSearch = 0;

function showIndexDone(result) {
  work.names = null;
  work.content = null;
  refreshWorkHint();
  statusEl.textContent = `${result.entryCount.toLocaleString()}개 항목 색인 완료 · 내용 추출 ${result.content.extracted.toLocaleString()}개(변경 없음 ${result.content.skipped.toLocaleString()}개) · 오류 ${(result.errorCount + result.content.errors).toLocaleString()}개`;
  if (queryEl.value.trim()) runSearch({ quiet: true });
}

let ocrStatus = "";

window.findInside.onIndexProgress((progress) => {
  if (progress.phase === "ocr" || progress.phase === "ocr-precise") {
    const label = progress.phase === "ocr" ? "이미지 OCR" : "이미지 OCR 정밀 판독";
    ocrStatus = progress.finished
      ? (progress.error ? `${label} 중단: ${progress.error}` : `${label} 완료`)
      : `${label} 중… ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}`;
    work.ocr = progress.finished ? null : { done: progress.done, total: progress.total };
    refreshWorkHint();
    if (progress.finished && queryEl.value.trim()) runSearch({ quiet: true });
    const lines = statusEl.textContent.split("\n").filter((line) => !line.startsWith("이미지 OCR"));
    statusEl.textContent = [...lines, ocrStatus].join("\n");
    return;
  }
  if (progress.phase === "catchUp") {
    statusEl.textContent = `꺼져 있던 동안 바뀐 폴더 확인 중… ${progress.scanned.toLocaleString()}개`;
    work.names = { scanned: progress.scanned };
    refreshWorkHint();
    return;
  }
  if (progress.phase !== "content") {
    statusEl.textContent = `${progress.scanned.toLocaleString()}개 항목 확인 중…`;
    work.names = { scanned: progress.scanned };
    refreshWorkHint();
    return;
  }
  work.names = null;
  work.content = { done: progress.done, total: progress.total };
  refreshWorkHint();
  statusEl.textContent = `${ocrStatus ? `${ocrStatus}\n` : ""}파일 내용 확인 중… ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}
바뀌지 않은 파일은 건너뛰고, 새 파일·바뀐 파일만 읽습니다. 끝난 파일부터 검색 결과에 반영됩니다.`;
  // 색인 중에도 검색어가 있으면 몇 초마다 결과를 새로 고쳐 새로 색인된 내용을 보여 준다.
  if (queryEl.value.trim() && !searchInFlight && Date.now() - lastProgressSearch > 5000) {
    lastProgressSearch = Date.now();
    runSearch({ quiet: true });
  }
});

window.findInside.onIndexDone(showIndexDone);
// 폴더 감시로 새 파일·바뀐 파일의 내용 색인이 끝나면 지금 검색어로 결과를 새로 고친다.
let lastChangedSearch = 0;
window.findInside.onIndexChanged((change) => {
  if (change?.mail) loadMailFolders();
  // 새 파일이 자주 반영되면 결과가 계속 다시 그려져 클릭이 막힌다. 10초에 한 번 이하, 입력 중이 아닐 때만.
  if (!queryEl.value.trim() || searchInFlight || document.activeElement === queryEl || Date.now() - lastChangedSearch < 10_000) return;
  lastChangedSearch = Date.now();
  runSearch({ quiet: true });
});

(async () => {
  const state = await window.findInside.getState();
  roots = state.roots;
  excludedPaths = state.excludedPaths || [];
  renderRoots();
  renderExcludes();
  if (state.entryCount) {
    const contentCount = Number(state.content?.done || 0);
    if (state.indexing) work.content = {};
    statusEl.textContent = state.indexing
      ? "파일 내용 색인을 준비하고 있습니다…"
      : contentCount
        ? `${state.entryCount.toLocaleString()}개 항목 · 본문 ${contentCount.toLocaleString()}개 색인됨`
        : `${state.entryCount.toLocaleString()}개 항목 색인됨 · 본문 색인을 시작합니다…`;
  } else {
    statusEl.textContent = "색인할 폴더를 선택하세요.";
  }
  setFilterPanelOpen(loadFilterPanelOpen());
  renderResults([]);
})();

// ---- 업데이트 창 (2026-12-13, 우리의 족보와 같은 방식) ----
// 새 버전을 알리고, [지금 업데이트] 뒤에는 화면을 덮은 채 ① 다운로드 ② 설치 진행을 보여 준다.
// 진행 중에는 다른 단추와 Esc, ×를 막는다. 닫을 수 있을 때(묻는 중, 실패 안내)만 ×가 보인다.
(() => {
  const dialog = document.querySelector("#updateDialog");
  const $ = (id) => document.querySelector(id);
  let mode = "ask"; // ask(묻는 중) | run(진행 중) | failed(안내)
  let store = false;

  const setStep = (id, { text = "", percent = null, busy = false, done = false } = {}) => {
    $(`${id}Text`).textContent = text;
    const bar = $(`${id}`).querySelector(".updateBar");
    bar.classList.toggle("busy", busy);
    bar.classList.toggle("done", done);
    bar.querySelector("i").style.width = busy ? "" : done ? "100%" : `${Math.max(0, Math.min(100, percent || 0))}%`;
  };
  const setMode = (next) => {
    mode = next;
    $("#updateAsk").hidden = next !== "ask";
    $("#updateRun").hidden = next === "ask";
    $("#updateX").hidden = next === "run";
    $("#updateLater").hidden = next !== "ask";
    $("#updateNow").hidden = next !== "ask";
    $("#updateClose").hidden = next !== "failed";
  };

  window.findInside.onUpdateOffer((offer) => {
    store = Boolean(offer.store);
    $("#updateHeadline").textContent = offer.version ? `새 버전(${offer.version})이 출시되었습니다.` : "새 버전이 출시되었습니다.";
    $("#updateNotes").textContent = offer.notes ? `변경 사항: ${offer.notes}` : "";
    $("#updateNotes").hidden = !offer.notes;
    $("#updateCurrent").textContent = `현재 버전: ${offer.current}`;
    $("#updateHow").textContent = store
      ? "[지금 업데이트]를 선택하면 Microsoft Store에서 새 버전을 받아 설치합니다. 설치가 끝나면 FindInside가 잠시 닫혔다가 새 버전으로 다시 열립니다. 설정, 색인, 라이선스 정보는 그대로 유지됩니다."
      : "[지금 업데이트]를 선택하면 새 버전을 내려받아 설치한 후 FindInside를 다시 실행합니다. 설정, 색인, 라이선스 정보는 그대로 유지됩니다.";
    setMode("ask");
    if (!dialog.open) dialog.showModal();
  });

  const later = () => {
    window.findInside.laterUpdate();
    dialog.close();
  };
  $("#updateLater").addEventListener("click", later);
  $("#updateClose").addEventListener("click", () => dialog.close());
  $("#updateX").addEventListener("click", () => (mode === "ask" ? later() : mode === "failed" && dialog.close()));
  // Esc: 진행 중에는 막고, 묻는 중이면 [나중에]와 같다
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (mode === "ask") later();
    else if (mode === "failed") dialog.close();
  });

  $("#updateNow").addEventListener("click", () => {
    setMode("run");
    $("#updateSteps").hidden = false;
    $("#updateStepDownloadName").textContent = store ? "① 다운로드 (Microsoft Store)" : "① 다운로드";
    $("#updateRunTitle").textContent = "새 버전을 설치하고 있습니다.";
    $("#updateRunMessage").textContent = store
      ? "받기와 설치가 끝나면 FindInside가 잠시 닫혔다가 새 버전으로 다시 열립니다. 이 창을 닫지 마십시오."
      : "받기가 끝나면 설치 창이 뜨고 이 창은 닫힙니다. 설치가 끝나면(약 1분) 새 버전으로 다시 열립니다.";
    setStep("#updateStepDownload", { text: "0%", percent: 0 });
    setStep("#updateStepInstall", { text: "대기" });
    window.findInside.startUpdate();
  });

  window.findInside.onUpdateProgress((p) => {
    if (!dialog.open) return;
    if (p.step === "failed") {
      setMode("failed");
      $("#updateSteps").hidden = true; // 막대가 남아 있으면 아직 받는 중으로 보인다
      $("#updateRunTitle").textContent = p.title || "지금은 업데이트할 수 없습니다";
      $("#updateRunMessage").textContent = p.message || "";
      return;
    }
    if (p.step === "download") setStep("#updateStepDownload", { text: `${p.percent || 0}%`, percent: p.percent });
    else if (p.step === "check") setStep("#updateStepDownload", { text: "확인 중", percent: 100 });
    else if (p.step === "install") {
      setStep("#updateStepDownload", { text: "완료", done: true });
      setStep("#updateStepInstall", { text: p.percent == null ? "진행 중" : "시작", busy: true });
    } else if (p.step === "store") {
      setStep("#updateStepDownload", { text: "받는 중", busy: true });
      setStep("#updateStepInstall", { text: "대기" });
    } else if (p.step === "store-done") {
      setStep("#updateStepDownload", { text: "완료", done: true });
      setStep("#updateStepInstall", { text: "완료", done: true });
      $("#updateRunTitle").textContent = "새 버전을 설치했습니다.";
      $("#updateRunMessage").textContent = "잠시 뒤 FindInside가 닫히고 새 버전으로 다시 열립니다.";
      return;
    }
    if (p.message) $("#updateRunMessage").textContent = p.message;
  });
})();
