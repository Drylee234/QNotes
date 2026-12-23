// Q-notes — ebook (.epub) reader
// Shows a book as one long sheet you scroll straight through, with its
// contents on the left and the chapter you're in at the bottom, like the PDF
// reader (epub-parse.js reads the file and leaves out anything unsafe).
// content.js, loaded by the page, does the highlighting exactly as on
// websites; epubreader-host.js counts the pages and tells it which one a note
// came from. The rest works like the Word reader (docxreader.js).
//
// Opened as:
//   epubreader.html?url=<epub url>   a book on the web
//   epubreader.html?local=<id>       a file from this computer, kept in IndexedDB
// with an optional #page=N. Without either it goes to the document reader's
// start page (pdfreader.html), the one start page for every kind of file.

import { readEpub, cssKey } from "./epub-parse.js";

const $ = (id) => document.getElementById(id);

const viewerEl     = $("viewer");
const messageEl    = $("message");
const docTitleEl   = $("doc-title");
const pageControls = $("page-controls");
const pageInput    = $("page-input");
const pageCountEl  = $("page-count");
const hlToggle     = $("hl-toggle");
const HL_EYE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const HL_EYE_OFF = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/><path d="M2 2l12 12"/></svg>';
const hlStatus     = $("hl-status");

const outlineEl    = $("outline");
const outlineList  = $("outline-list");
const outlineBtn   = $("outline-btn");
const statusEl     = $("read-status");
const backBtn      = $("book-back");

const B = globalThis.LazyBook;

let book        = null;   // from readEpub
let sectionEls  = [];     // <section class="book-section"> per file of the book
let chapters    = [];     // the contents, flat, in reading order: [{ title, depth, at, page, target, el }]
let currentPage = 1;
let imageUrls   = [];

// ---------------------------------------------------------------------------
// Local files — kept in IndexedDB so a reload or a note's link
// (epubreader.html?local=<id>) can reopen them. Same scheme as the other
// readers, in a database of its own.
// ---------------------------------------------------------------------------

const DB_NAME   = "lazynotes-books";
const STORE     = "files";
const MAX_FILES = 20;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function dbRun(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);   // nothing found: undefined, never the request itself
    tx.onerror    = () => reject(tx.error);
  });
}

const getLocalFile   = (id) => dbRun("readonly", (s) => s.get(id));
const listLocalFiles = async () =>
  ((await dbRun("readonly", (s) => s.getAll())) || []).sort((a, b) => b.openedAt - a.openedAt);

async function saveLocalFile(file, forId = null) {   // forId: the id its notes use (find-file.js)
  const existing = forId ? null : (await listLocalFiles()).find((f) => (f.origName || f.name) === file.name && f.size === file.size);
  const record = { ...(existing?.origName ? { origName: existing.origName } : {}), id: forId ?? existing?.id ?? await LnFindFile.idFor("epub", file), name: existing?.origName ? existing.name : file.name, size: file.size, data: file, openedAt: Date.now() };
  await dbRun("readwrite", (s) => s.put(record));
  const all = await listLocalFiles();
  if (all.length > MAX_FILES) await dbRun("readwrite", (s) => all.slice(MAX_FILES).forEach((f) => s.delete(f.id)));
  return record;
}

const touchLocalFile = (record) => dbRun("readwrite", (s) => s.put({ ...record, openedAt: Date.now() }));

// ---------------------------------------------------------------------------
// Opening books
// ---------------------------------------------------------------------------

function fileNameFromUrl(url) {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    return decodeURIComponent(last || url);
  } catch (_) {
    return url;
  }
}

function pageFromHash() {
  const m = location.hash.match(/page=(\d+)/);
  return m ? Number(m[1]) : 1;
}

async function openFromUrl(url) {
  showMessage("Loading…");
  let data;
  try {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error(`the server answered ${res.status}`);
    data = await res.arrayBuffer();
  } catch (err) {
    showMessage(url.startsWith("file:")
      ? `${window.LN_BROWSER || "Chrome"} blocked this local file. Either choose it with Open, or turn on ` +
        `“Allow access to file URLs” for Q-notes in ${window.LN_EXT_PAGE || "chrome://extensions"}.`
      : `Couldn't download the book (${err.message}).`, true);
    return showStartScreen();
  }
  const clean = url.split("#")[0];
  B.source = { kind: "url", url: clean, name: fileNameFromUrl(clean) };
  await loadBook(data, B.source.name);
}

async function openLocalRecord(record) {
  B.source = { kind: "local", id: record.id, name: record.name, renamed: !!record.origName };
  await touchLocalFile(record);
  await loadBook(await record.data.arrayBuffer(), record.name);
}

async function openPickedFile(file) {
  if (!file) return;
  if (!/\.epub$/i.test(file.name)) {
    // Not an ebook: the document reader's start page knows the rest.
    location.href = "pdfreader.html";
    return;
  }
  const record = await saveLocalFile(file);
  history.replaceState(null, "", `?local=${encodeURIComponent(record.id)}`);
  await openLocalRecord(record);
}

async function loadBook(data, name) {
  showMessage("Opening…");
  try {
    book = await readEpub(data);
  } catch (err) {
    book = null;
    // An unreadable file from this computer isn't kept in Recent.
    if (B.source?.kind === "local") await dbRun("readwrite", (st) => st.delete(B.source.id)).catch(() => {});
    showMessage(`Couldn't open this ebook: ${err.message}.`, true);
    return showStartScreen();
  }

  // The book's own title, unless you gave the file a name yourself.
  if (book.title && !B.source.renamed) name = B.source.name = book.title;
  document.title = `${name} — Q-notes`;
  docTitleEl.textContent = name;
  docTitleEl.title = book.author ? `${name}, ${book.author}` : name;
  hideMessage();

  renderBook();
  buildContents();
  pageControls.hidden = B.pages.length < 2;
  pageCountEl.textContent = `of ${B.pages.length}`;
  statusEl.hidden = false;
  const texts = pageTexts();
  globalThis.LazyDocText?.publish(texts, name);
  globalThis.LazyDocWords?.publish(texts.join("\n"), name);
  await loadDocNotes();
  goToPage(pageFromHash(), false);
  LazyDocs.opened({ kind: "epub", name, pages: B.pages.length, page: currentPage });
}

// ---------------------------------------------------------------------------
// The book
// ---------------------------------------------------------------------------

function renderBook() {
  imageUrls.forEach((u) => URL.revokeObjectURL(u));
  imageUrls = [];
  const sheet = document.createElement("article");
  sheet.id = "book";
  const style = document.createElement("style");
  style.textContent = book.css;

  sectionEls = book.sections.map((s) => {
    const el = document.createElement("section");
    el.className = "book-section";
    s.body.dataset.css = s.styles.map(cssKey).join(" ");
    el.appendChild(s.body);
    // A guess at its height until it's first shown, for a steady scroll bar.
    const guess = 80 + (s.body.textContent.length / 78) * 28 + s.body.querySelectorAll("img").length * 260;
    el.style.containIntrinsicSize = `auto 760px auto ${Math.round(guess)}px`;
    return el;
  });
  sheet.append(...sectionEls);

  B.build(sectionEls);
  B.pages.forEach((p, i) => { if (!p.el.matches(".book-section")) p.el.dataset.page = String(i + 1); });
  viewerEl.replaceChildren(style, sheet);
  loadPicturesNear(sheet);
}

// Pictures are unpacked when they come near the screen.
function loadPicturesNear(root) {
  const near = new IntersectionObserver((entries) => {
    entries.forEach(async ({ isIntersecting, target: img }) => {
      if (!isIntersecting) return;
      near.unobserve(img);
      const blob = img.dataset.svg ? new Blob([img.dataset.svg], { type: "image/svg+xml" }) : await book.image(img.dataset.src).catch(() => null);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      imageUrls.push(url);
      img.src = url;
    });
  }, { rootMargin: "1500px 0px" });
  root.querySelectorAll("img").forEach((img) => near.observe(img));
}

// Each page's words, with line breaks between paragraphs, for the AI and spell check.
function pageTexts() {
  const BLOCK = "p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre,td,th,dt,dd,figcaption,section";
  const out = B.pages.map(() => "");
  let page = 0, last = null;
  B.nodes.forEach((node, i) => {
    while (page + 1 < B.pages.length && B.pages[page + 1].at <= B.starts[i]) page++;
    const block = node.parentElement.closest(BLOCK);
    out[page] += (out[page] && block !== last ? "\n" : "") + node.nodeValue.replace(/\s+/g, " ");
    last = block;
  });
  return out;
}

// ---------------------------------------------------------------------------
// Contents — the book's own, in the left panel; made from its headings when
// it has none. Open/closed and width are shared with the PDF reader's outline.
// ---------------------------------------------------------------------------

function headingsToc() {
  return [...viewerEl.querySelectorAll(".book-body :is(h1, h2)")]
    .map((h) => ({ title: h.textContent.replace(/\s+/g, " ").trim(), el: h, items: [] })).filter((it) => it.title);
}

function buildContents() {
  chapters = [];
  outlineList.replaceChildren();
  const add = (items, parent, depth) => items.forEach((it) => {
    const target = it.el || book.anchors.get(it.target) || book.anchors.get(String(it.target).split("#")[0]);
    if (!target) return;
    const entry = { title: it.title, depth, target, at: B.placeOf(target), page: B.pageOf(target) };

    const row = document.createElement("div");
    row.className = "ol-item";
    row.style.setProperty("--depth", String(depth));
    row.innerHTML = '<div class="ol-line"><button type="button" class="ol-twisty" tabindex="-1" aria-label="Show sub-sections">▸</button>' +
      '<button type="button" class="ol-link"><span class="ol-title"></span><span class="ol-page"></span></button></div><div class="ol-kids"></div>';
    const twisty = row.querySelector(".ol-twisty"), link = row.querySelector(".ol-link");
    twisty.classList.toggle("none", !it.items.length);
    row.classList.toggle("open", !!it.items.length && LnReadTime.isPart(it.title));   // sub-sections start folded
    twisty.addEventListener("click", () => { row.classList.toggle("open"); markChapter(); });
    link.title = it.title;
    link.querySelector(".ol-title").textContent = it.title;
    link.querySelector(".ol-page").textContent = String(entry.page);
    link.addEventListener("click", () => goToElement(target));
    entry.el = row;
    parent.appendChild(row);
    chapters.push(entry);
    add(it.items, row.querySelector(".ol-kids"), depth + 1);
  });
  add(book.toc.length ? book.toc : headingsToc(), outlineList, 0);
  chapters.sort((a, b) => a.at - b.at);
  B.sectionAt = (place) => {
    const c = chapterAt(place);
    return c ? { title: c.title, depth: c.depth } : null;
  };

  outlineBtn.hidden = !chapters.length;
  let open = false;
  try { open = localStorage.getItem("ln-pdf-outline") === "1"; } catch (_) {}
  setOutlineOpen(open && chapters.length > 0, false);
}

const chapterAt = (place) => chapters[B.lastAtOrBefore(chapters, place, (c) => c.at)] || null;

function setOutlineOpen(open, remember = true) {
  outlineEl.hidden = !open;
  document.body.classList.toggle("outline-open", open);
  outlineBtn.setAttribute("aria-pressed", String(open));
  outlineBtn.classList.toggle("on", open);
  if (!remember) return;
  try { localStorage.setItem("ln-pdf-outline", open ? "1" : "0"); } catch (_) {}
  markChapter();
}
outlineBtn.addEventListener("click", () => keepPlace(() => setOutlineOpen(outlineEl.hidden)));

// The contents' width: drag its right edge (160–480px), remembered.
(() => {
  const grip = document.createElement("div");
  grip.className = "outline-grip";
  grip.title = "Drag to resize · double-click to reset";
  document.body.appendChild(grip);
  const setW = (w) => document.documentElement.style.setProperty("--outline-w", `${w}px`);
  let w = 240;
  try { w = Math.min(480, Math.max(160, Number(localStorage.getItem("ln-pdf-outline-w")) || 240)); } catch (_) {}
  setW(w);
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add("outline-resizing");
    const move = (ev) => { w = Math.round(Math.min(480, Math.max(160, ev.clientX))); setW(w); };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", () => {
      grip.removeEventListener("pointermove", move);
      document.body.classList.remove("outline-resizing");
      try { localStorage.setItem("ln-pdf-outline-w", String(w)); } catch (_) {}
    }, { once: true });
  });
  grip.addEventListener("dblclick", () => { w = 240; setW(w); try { localStorage.removeItem("ln-pdf-outline-w"); } catch (_) {} });
})();

// Mark the chapter you're in, in the contents and the status bar, and say how
// soon you'll finish it (read-time.js).
let shownChapter = null, shownRow = null;
function markChapter() {
  // At the very end a short last chapter never reaches the top: the page says it.
  const place = Math.max(placeOnScreen(), B.pages[currentPage - 1].at);
  const c = chapterAt(place);
  const chap = c && LnReadTime.chapter(chapters, c, (e) => e.at, B.text.length);
  const say = (cls, text) => { const el = statusEl.querySelector(cls); if (el.textContent !== text) el.textContent = el.title = text; };
  say(".rs-page", `${currentPage} of ${B.pages.length} · ${Math.round((currentPage / B.pages.length) * 100)}%`);
  say(".rs-chap", c ? (chap.title !== c.title ? `${chap.title} › ${c.title}` : c.title) : "");
  const left = chap ? LnReadTime.left(B.pageAt(Math.max(place, chap.end - 1)) - currentPage, Math.max(0, chap.end - place)) : "";
  say(".rs-left", left && `Chapter: ${left}`);
  if (shownChapter && chap && chap.row !== shownChapter) {   // a new chapter: the bar says so for a moment
    statusEl.classList.remove("new-chap"); void statusEl.offsetWidth; statusEl.classList.add("new-chap");
  }
  shownChapter = chap?.row || null;
  const row = LnReadTime.mark(outlineList, c?.el);
  LnReadTime.sayLeft(outlineList, chap?.row, left);
  if (row && row !== shownRow && !outlineEl.hidden) {
    const line = row.firstElementChild, r = line.getBoundingClientRect(), box = outlineEl.getBoundingClientRect();
    if (r.top < box.top + 30 || r.bottom > box.bottom - 10) line.scrollIntoView({ block: "nearest" });
  }
  shownRow = row;
}

// ---------------------------------------------------------------------------
// Saved highlights — notes taken from this book, marked in it
// ---------------------------------------------------------------------------
// A note belongs here if its link is this reader's link for the same file
// (same ?url= or ?local=). LazyBook.find gets its spot from its page and
// words. Drawn with the CSS Custom Highlight API, so the book's DOM (and
// selecting text) is untouched.

const HIGHLIGHT_NAME = "lazy-notes-saved";
const MARK_NAME = "lazy-notes-page";   // page-only marks (shared/page-marks.js), blue
let pageMarks = {}, lastCourses = {};
let docNotes = [];                  // [{ id, text, page, occurrence }]
let showHighlights = true;
try { showHighlights = localStorage.getItem("ln-show-highlights") !== "0"; } catch (_) {}

function noteBelongsHere(note) {
  const src = B.source;
  if (!note.sourceUrl || !src) return false;
  try {
    const u = new URL(note.sourceUrl);
    if (!u.pathname.endsWith("/epubreader.html")) return false;
    return src.kind === "url" ? u.searchParams.get("url") === src.url : u.searchParams.get("local") === src.id;
  } catch (_) {
    return false;
  }
}

function pageOfNote(note) {
  if (note.anchor?.page) return note.anchor.page;
  const m = String(note.sourceUrl).match(/#page=(\d+)/);
  return m ? Number(m[1]) : 1;
}

async function loadDocNotes() {
  const r = await chrome.storage.local.get(["lazynotes", "lnPageMarks"]);
  pageMarks = r.lnPageMarks || {};
  setDocNotes(r.lazynotes?.courses ?? {});
}

function setDocNotes(courses) {
  lastCourses = courses;
  const found = [];
  const marks = globalThis.LnPageMarks ? LnPageMarks.asHighlights(pageMarks) : [];
  [...Object.values(courses).flatMap((course) =>
    Object.values(course.topics || {}).flatMap((topic) => Object.entries(topic.highlights || {}))), ...marks]
      .forEach(([id, n]) => {
        if (!noteBelongsHere(n)) return;
        found.push({ id, text: n.text, page: pageOfNote(n), occurrence: n.anchor?.occurrence ?? 0, pageOnly: !!n.pageOnly });
      });
  docNotes = found;
  updateHighlightToggle();
  paintHighlights();
}

function paintHighlights() {
  if (!globalThis.Highlight || !CSS.highlights) return;
  CSS.highlights.delete(HIGHLIGHT_NAME);
  CSS.highlights.delete(MARK_NAME);
  if (!showHighlights || !book || !docNotes.length) return;

  const ranges = [], markRanges = [];
  docNotes.forEach((n) => {
    const range = B.find(n.text, n.page, n.occurrence);
    if (range) (n.pageOnly ? markRanges : ranges).push(range);
  });
  if (ranges.length) CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...ranges));
  if (markRanges.length) CSS.highlights.set(MARK_NAME, new Highlight(...markRanges));
}

function updateHighlightToggle() {
  hlToggle.hidden = docNotes.length === 0;
  // An eye (it shows / hides them) and the count; the words say what a click does.
  const n = docNotes.length, many = `${n} saved highlight${n === 1 ? "" : "s"}`;
  hlToggle.innerHTML = (showHighlights ? HL_EYE : HL_EYE_OFF) + `<span class="hl-count">${n}</span>`;
  hlToggle.setAttribute("aria-label", (showHighlights ? "Hide " : "Show ") + many);
  hlToggle.setAttribute("aria-pressed", String(showHighlights));
  hlToggle.classList.toggle("off", !showHighlights);
  hlToggle.title = (showHighlights ? "Hide your " : "Show your ") + many + "";
}

hlToggle.addEventListener("click", () => {
  showHighlights = !showHighlights;
  try { localStorage.setItem("ln-show-highlights", showHighlights ? "1" : "0"); } catch (_) {}
  updateHighlightToggle();
  paintHighlights();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(changes.lazynotes || changes.lnPageMarks) || !book) return;
  if (changes.lnPageMarks) pageMarks = changes.lnPageMarks.newValue || {};
  setDocNotes(changes.lazynotes ? changes.lazynotes.newValue?.courses ?? {} : lastCourses);
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

const READ_LINE = 90;   // px from the top: what's there is where you are

function goToPage(n, smooth = true) {
  if (!book) return;
  n = Math.min(B.pages.length, Math.max(1, n));
  scrollToEl(n === 1 ? document.body : B.pages[n - 1].el, smooth && Math.abs(n - currentPage) <= 1);
  setCurrentPage(n);
}

function goToElement(el, smooth = false) {
  scrollToEl(el, smooth);
  setCurrentPage(B.pageOf(el));
}

// Sections that were never shown only have a guessed height, and pictures
// arrive late, so the spot can shift under a jump: aim again for a moment,
// unless you scroll yourself.
let aim = 0;
function scrollToEl(el, smooth) {
  const id = ++aim;
  el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  let tries = 12;
  const again = () => {
    if (id !== aim || !tries--) return;
    el.scrollIntoView({ behavior: "auto", block: "start" });
    setTimeout(again, 50);
  };
  if (smooth) setTimeout(again, 700);   // once the glide is over
  else requestAnimationFrame(again);
}
["wheel", "touchstart", "pointerdown", "keydown"].forEach((t) => addEventListener(t, () => { aim++; }, { passive: true, capture: true }));

// Do something that changes the text's width and stay at the same words.
function keepPlace(change) {
  if (!book) return change();
  const place = placeOnScreen();
  change();
  const { node } = B.pointAt(place);
  aim++;
  scrollToEl(node.parentElement, false);
}
LnBookLook.init({ keepPlace });

// The page at the reading line. Only the section on screen is measured.
function pageOnScreen() {
  let s = sectionEls.findIndex((el) => el.getBoundingClientRect().bottom > READ_LINE);
  if (s < 0) s = sectionEls.length - 1;
  const first = B.pages.findIndex((p) => p.el === sectionEls[s]);
  let n = first;
  while (n + 1 < B.pages.length && B.pages[n + 1].el !== sectionEls[s + 1] && B.pages[n + 1].el.getBoundingClientRect().top <= READ_LINE) n++;
  return n + 1;
}

// Place in the text of the first words at the reading line.
function placeOnScreen() {
  const page = pageOnScreen();
  const end = B.pages[page]?.at ?? B.text.length;
  const range = document.createRange();
  for (let i = Math.max(0, B.lastAtOrBefore(B.starts, B.pages[page - 1].at)); i < B.nodes.length && B.starts[i] < end; i++) {
    range.selectNodeContents(B.nodes[i]);
    if (range.getBoundingClientRect().bottom > READ_LINE) return B.starts[i];
  }
  return Math.max(B.pages[page - 1].at, end - 1);
}

let hashT = null;
function setCurrentPage(n) {
  currentPage = n;
  LazyDocs.page(n);
  LnReadTime.at(n, (B.pages[n]?.at ?? B.text.length) - B.pages[n - 1].at);
  if (document.activeElement !== pageInput) pageInput.value = String(n);
  markChapter();
  // Chrome limits how often the address may change: once the scrolling settles.
  clearTimeout(hashT);
  hashT = setTimeout(() => history.replaceState(history.state, "", `${location.search}#page=${n}`), 200);
}

let scrollRaf = null;
addEventListener("scroll", () => {
  if (scrollRaf || !book) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = null;
    const atEnd = scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const n = atEnd ? B.pages.length : pageOnScreen();
    if (n !== currentPage) setCurrentPage(n);
    else markChapter();
  });
});

pageInput.addEventListener("change", () => {
  const n = parseInt(pageInput.value, 10);
  if (Number.isFinite(n)) goToPage(n);
  else pageInput.value = String(currentPage);
});
pageInput.addEventListener("focus", () => pageInput.select());
pageInput.addEventListener("blur", () => { pageInput.value = String(currentPage); });
$("prev-page").addEventListener("click", () => goToPage(currentPage - 1));
$("next-page").addEventListener("click", () => goToPage(currentPage + 1));

// ← / → turn pages, as in the PDF reader; not while typing or selecting.
addEventListener("keydown", (e) => {
  if (!book || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.("input, textarea, select, button, [contenteditable], .book-look") || !getSelection().isCollapsed) return;
  if (LnBookLook.byPage()) {
    const dir = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, " ": e.shiftKey ? -1 : 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 }[e.key];
    if (dir) { e.preventDefault(); turnScreen(dir); }
    return;
  }
  if (e.shiftKey || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
  e.preventDefault();
  goToPage(currentPage + (e.key === "ArrowRight" ? 1 : -1));
});

// Aa › Page by page: a screenful at a time, never cutting a line in two. The
// line at the edge of this screen is the first (or last) of the next.
function turnScreen(dir) {
  aim++;
  const top = $("toolbar").getBoundingClientRect().bottom + 6, bottom = statusEl.getBoundingClientRect().top - 4;
  const lineAt = (y) => {
    const r = $("book").getBoundingClientRect();
    const caret = document.caretRangeFromPoint(r.left + r.width / 2, y);
    const el = caret && $("book").contains(caret.startContainer) ? caret.getBoundingClientRect() : null;
    return el && el.height && el.top <= y && el.bottom >= y ? el : null;
  };
  let by = dir * (bottom - top);
  if (dir > 0) { const line = lineAt(bottom); if (line && line.top - top > 100) by = line.top - top; }
  else { const line = lineAt(top); if (line && bottom - line.bottom > 100) by = line.bottom - bottom; }
  scrollBy({ top: by, behavior: "instant" });
}
let wheelSum = 0, wheelAt = 0, turnedAt = 0;
viewerEl.addEventListener("wheel", (e) => {
  if (!book || !LnBookLook.byPage() || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const now = Date.now();
  if (now - wheelAt > 200) wheelSum = 0;           // a new push of the wheel or trackpad
  wheelAt = now;
  wheelSum += e.deltaY;
  if (Math.abs(wheelSum) < 40 || now - turnedAt < 350) return;   // one push, one page
  turnedAt = now;
  turnScreen(Math.sign(wheelSum));
  wheelSum = 0;
}, { passive: false });

// Links inside the book (footnotes, "see chapter 4"): jump, with a way back.
let backTo = [];
viewerEl.addEventListener("click", (e) => {
  const link = e.target.closest?.("a[data-target]");
  if (!link) return;
  e.preventDefault();
  const target = book.anchors.get(link.dataset.target) || book.anchors.get(link.dataset.target.split("#")[0]);
  if (!target) return;
  backTo.push(link);
  backBtn.hidden = false;
  goToElement(target);
});
backBtn.addEventListener("click", () => {
  const link = backTo.pop();
  backBtn.hidden = !backTo.length;
  if (!link) return;
  aim++;
  link.scrollIntoView({ block: "center" });
  setCurrentPage(B.pageOf(link));
});

// ---------------------------------------------------------------------------
// Start page, opening, dropping
// ---------------------------------------------------------------------------

// One start page for every kind of file: the document reader's. Any message
// (e.g. "Couldn't open this ebook") goes along to show there.
function showStartScreen() {
  const msg = messageEl.hidden ? "" : messageEl.textContent;
  location.replace("pdfreader.html" + (msg ? `?msg=${encodeURIComponent(msg)}` : ""));
}

$("open-btn").addEventListener("click", () => { location.href = "pdfreader.html"; });

["dragenter", "dragover"].forEach((type) =>
  document.addEventListener(type, (e) => {
    if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault();
  })
);
document.addEventListener("drop", (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  e.preventDefault();
  openPickedFile(file);
});

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

function showMessage(text, isError = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle("error", isError);
  messageEl.hidden = false;
}

function hideMessage() { messageEl.hidden = true; }

// ---------------------------------------------------------------------------
// Highlighter status chip — says where a selection will be saved
// ---------------------------------------------------------------------------

async function updateHighlighterStatus() {
  const { highlighterActive = false, activeCourse = null, activeTopic = null } =
    await chrome.storage.local.get(["highlighterActive", "activeCourse", "activeTopic"]);
  const on = highlighterActive && activeCourse && activeTopic;
  hlStatus.classList.toggle("on", !!on);
  // The pill (Option A, owner 2026-12-09): click = open / close your notes;
  // its little switch on the left = highlighter on / off (embedded-panel.js).
  hlStatus.textContent = activeCourse && activeTopic ? `Notes · ${activeCourse} › ${activeTopic}` : "Notes · pick a topic";
  hlStatus.title = `Click: open / close your notes${activeTopic ? "" : " (pick a topic there)"}\nSwitch on the left: highlighter ${on ? "on" : "off"} (Alt+Shift+H)`;
}

hlStatus.addEventListener("click", async () => {
  try {
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: win.id });
  } catch (_) { /* older Chrome: use the toolbar icon */ }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.highlighterActive || changes.activeCourse || changes.activeTopic)) {
    updateHighlighterStatus();
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot() {
  updateHighlighterStatus();
  const params = new URLSearchParams(location.search);
  const url    = params.get("url");
  const local  = params.get("local");

  if (url) {
    await openFromUrl(url);
  } else if (local) {
    let record = await getLocalFile(local).catch(() => null);
    if (!record) {   // not in this copy (its folder moved, a new computer): readers/find-file.js
      showMessage("Looking for this file…");
      const found = await LnFindFile.recover("epub", local).catch(() => null);
      hideMessage();
      if (found) record = await saveLocalFile(found, local);
    }
    if (record) await openLocalRecord(record);
    else {
      showStartScreen();
      LnFindFile.ask({ kind: "epub", id: local, onFile: async (file) => openLocalRecord(await saveLocalFile(file, local)) });
    }
  } else {
    showStartScreen();
  }
}

boot();

// A note's link to this same book (side panel reuses the open tab).
window.addEventListener("hashchange", () => { try { goToPage(pageFromHash()); } catch (_) {} });


// "Save image" on a picture: saved as a Figure note.
LazyFigure.imageButtons(viewerEl, "img", (img) => B.pageOf(img));
