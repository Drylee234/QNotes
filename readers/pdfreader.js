// Q-notes — PDF Reader
// Renders a PDF with PDF.js: a canvas per page plus PDF.js's transparent text
// layer on top, so text can be selected. content.js (loaded by the page) does
// the highlighting exactly as on websites; pdfreader-host.js tells it which
// PDF and page a note came from.
//
// Opened as:
//   pdfreader.html                  start screen (pick / drop / paste a link)
//   pdfreader.html?url=<pdf url>    a PDF on the web (or file:// if allowed)
//   pdfreader.html?local=<id>       a file from this computer, kept in IndexedDB
// with an optional #page=N.

import * as pdfjsLib from "../lib/pdfjs/pdf.min.mjs";
import { rawPage } from "../shared/pdf-raw.js";
import { pdfChapters, chapterAt, chapterStarts } from "../shared/pdf-chapters.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = "lib/pdfjs/pdf.worker.min.mjs";

const PDF_OPTIONS = {
  cMapUrl:             "lib/pdfjs/cmaps/",
  cMapPacked:          true,
  standardFontDataUrl: "lib/pdfjs/standard_fonts/",
  isEvalSupported:     false   // extension pages don't allow eval anyway
};

// Zoom as Chrome's PDF viewer shows it: 100% = the page's real size
// (96 CSS px per inch; a PDF point is 1/72 inch). `scale` = CSS px per point.
const CSS_UNITS = 96 / 72;
const MIN_SCALE = 0.25 * CSS_UNITS;
const MAX_SCALE = 5 * CSS_UNITS;
// Chrome's zoom steps (+ / − buttons, Ctrl +/−, one mouse-wheel notch with Ctrl).
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5].map((z) => z * CSS_UNITS);
const pct = (s) => Math.round((s / CSS_UNITS) * 100);
// Next step up/down from where you are (a fit-width 137% goes to 150% / 125%).
const zoomStep = (dir) => stepFrom(scale, dir);
const PAGE_GAP  = 16;
// Two page view (like Chrome's PDF viewer: pages side by side, 1–2, 3–4 …).
// Off by default; remembered (ln-pdf-two). Toolbar button or D.
let twoPage = (() => { try { return localStorage.getItem("ln-pdf-two") === "1"; } catch (_) { return false; } })();
const COL_GAP = 2;   // the pair meets in the middle, like an open book (pdfreader.css)

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);

const viewerEl     = $("viewer");
const startScreen  = $("start-screen");
const messageEl    = $("message");
const docTitleEl   = $("doc-title");
const pageControls = $("page-controls");
const pageInput    = $("page-input");
const pageCountEl  = $("page-count");
const zoomLabel    = $("zoom-label");
const fileInput    = $("file-input");
const dropZone     = $("drop-zone");
const urlForm      = $("url-form");
const urlInput     = $("url-input");
const hlStatus     = $("hl-status");

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let pdfDoc     = null;
let pages      = [];        // [{ num, el, page, baseViewport, rendered, renderTask }], by page number - 1
// The book's chapters (from its outline) for the status bar: [{ title, page, parts }].
let chapters   = [];
const live = () => pages.filter(Boolean);
let scale      = 1;
let gesture    = null;   // a Ctrl+wheel / pinch zoom in progress (see zoomGesture)
let rotation   = 0;   // 0 / 90 / 180 / 270, turned with ↻ or R
// "width" / "page": follow the window (and the outline panel) when it
// resizes; null after a manual zoom. Remembered between documents.
let fitMode    = "width";
try { const m = localStorage.getItem("ln-pdf-fit"); if (m === "width" || m === "page") fitMode = m; } catch (_) {}
let observer   = null;
let currentPage = 1;

// ---------------------------------------------------------------------------
// Local files — kept in IndexedDB so a reload or a note's source link
// (pdfreader.html?local=<id>) can reopen them.
// ---------------------------------------------------------------------------

const DB_NAME   = "lazynotes-pdfs";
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

const getLocalFile  = (id) => dbRun("readonly", (s) => s.get(id));
const listLocalFiles = async () =>
  ((await dbRun("readonly", (s) => s.getAll())) || [])
    .sort((a, b) => b.openedAt - a.openedAt);

async function saveLocalFile(file, forId = null) {   // forId: the id its notes use (find-file.js)
  // Same name + size = same file: reuse its id so old notes keep working.
  // A renamed file keeps its first name in origName, so picking it again
  // from disk still finds it (and keeps the name you gave it).
  const existing = forId ? null : (await listLocalFiles()).find(
    (f) => (f.origName || f.name) === file.name && f.size === file.size
  );
  const record = {
    ...(existing?.origName ? { origName: existing.origName } : {}),
    id:       forId ?? existing?.id ?? await LnFindFile.idFor("pdf", file),
    name:     existing?.origName ? existing.name : file.name,
    size:     file.size,
    data:     file,
    openedAt: Date.now()
  };
  await dbRun("readwrite", (s) => s.put(record));

  const all = await listLocalFiles();
  if (all.length > MAX_FILES) {
    await dbRun("readwrite", (s) => all.slice(MAX_FILES).forEach((f) => s.delete(f.id)));
  }
  return record;
}

async function touchLocalFile(record) {
  await dbRun("readwrite", (s) => s.put({ ...record, openedAt: Date.now() }));
}

async function deleteLocalFile(id) {
  await dbRun("readwrite", (s) => s.delete(id));
}

// ---------------------------------------------------------------------------
// Opening documents
// ---------------------------------------------------------------------------

function fileNameFromUrl(url) {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    return decodeURIComponent(last || url);
  } catch (_) {
    return url;
  }
}

function initialPageFromHash() {
  const m = location.hash.match(/page=(\d+)/);
  return m ? Number(m[1]) : 1;
}

async function openFromUrl(url) {
  showLoading(fileNameFromUrl(url), "Downloading…");
  let data;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`the server answered ${res.status}`);
    // Show how far the download has got (a big textbook on a slow line takes a while).
    const total = Number(res.headers.get("content-length")) || 0;
    if (total && res.body) {
      const parts = []; let got = 0;
      const rd = res.body.getReader();
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        parts.push(value); got += value.length;
        loadingProgress(got / total, `Downloading… ${Math.round(got / 1048576 * 10) / 10} of ${Math.round(total / 1048576 * 10) / 10} MB`);
      }
      data = await new Blob(parts).arrayBuffer();
    } else data = await res.arrayBuffer();
  } catch (err) {
    hideLoading();
    if (url.startsWith("file:")) {
      showMessage(
        `${window.LN_BROWSER || "Chrome"} blocked this local file. Either choose it with Open, or turn on ` +
        `“Allow access to file URLs” for Q-notes in ${window.LN_EXT_PAGE || "chrome://extensions"}.`,
        true
      );
    } else {
      showMessage(`Couldn't download the PDF (${err.message}).`, true);
    }
    showStartScreen();
    return;
  }

  globalThis.LazyNotesReader.source = { kind: "url", url, name: fileNameFromUrl(url) };
  await loadDocument(data, fileNameFromUrl(url));
}

async function openLocalRecord(record) {
  globalThis.LazyNotesReader.source = { kind: "local", id: record.id, name: record.name, renamed: !!record.origName };
  await touchLocalFile(record);
  await loadDocument(await record.data.arrayBuffer(), record.name);
}

// Slides, Word documents and ebooks go to their own readers: the file is handed
// over through that reader's IndexedDB store (same extension origin), then
// opened there by id.
const OTHER_READERS = {
  pptx: { db: "lazynotes-slides", page: "pptxreader.html", tag: "PPT" },
  docx: { db: "lazynotes-docs",   page: "docxreader.html", tag: "DOC" },
  epub: { db: "lazynotes-books",  page: "epubreader.html", tag: "EPUB" }
};

async function openInSlidesReader(file, kind = "pptx") {
  const { db: dbName, page } = OTHER_READERS[kind];
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
  const store = db.transaction("files").objectStore("files");
  const all = await new Promise((r) => { const q = store.getAll(); q.onsuccess = () => r(q.result || []); });
  const old = all.find((f) => (f.origName || f.name) === file.name && f.size === file.size);
  const id = old?.id ?? await LnFindFile.idFor(kind, file);
  await new Promise((resolve, reject) => {
    const tx = db.transaction("files", "readwrite");
    tx.objectStore("files").put({ ...(old?.origName ? { origName: old.origName } : {}), id, name: old?.origName ? old.name : file.name, size: file.size, data: file, openedAt: Date.now() });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  location.href = `${page}?local=${encodeURIComponent(id)}`;
}

async function openPickedFile(file) {
  if (!file) return;
  if (/\.pptx$/i.test(file.name)) return openInSlidesReader(file, "pptx");
  if (/\.docx$/i.test(file.name)) return openInSlidesReader(file, "docx");
  if (/\.epub$/i.test(file.name)) return openInSlidesReader(file, "epub");
  if (/\.doc$/i.test(file.name)) {
    showMessage("Old .doc files can't be read: open it in Word or Google Docs and save as .docx or PDF.", true);
    return;
  }
  if (/\.ppt$/i.test(file.name)) {
    showMessage("Older .ppt files can't be read. Save it as .pptx (or PDF) in PowerPoint first.", true);
    return;
  }
  if (file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    showMessage("That isn't a PDF.", true);
    return;
  }
  const record = await saveLocalFile(file);
  history.replaceState(null, "", `?local=${encodeURIComponent(record.id)}`);
  await openLocalRecord(record);
}

async function loadDocument(data, name) {
  showLoading(name, "Opening…");
  try {
    pdfDoc?.destroy();
    pdfDoc = await pdfjsLib.getDocument({ data, ...PDF_OPTIONS }).promise;
  } catch (err) {
    hideLoading();
    showMessage(`Couldn't open this PDF (${err.message}).`, true);
    showStartScreen();
    return;
  }

  let title = name;
  try {
    const meta = await pdfDoc.getMetadata();
    const t = meta?.info?.Title?.trim();
    // Many PDFs carry junk titles like "Microsoft Word - lec3.docx"; only
    // prefer the metadata title when it looks like a real one.
    // A name you gave the file yourself always wins.
    if (!R.source?.renamed && t && !/\.(docx?|pptx?|tex|dvi)$/i.test(t) && !/^untitled/i.test(t)) title = t;
  } catch (_) { /* no metadata */ }

  document.title = `${title} — Q-notes`;
  docTitleEl.textContent = title;
  docTitleEl.title = name;

  startScreen.hidden = true;
  pageControls.hidden = false;
  loadingEl.querySelector(".ld-what").textContent = `${pdfDoc.numPages} pages…`;

  await loadDocNotes();
  const startAt = Math.min(pdfDoc.numPages, Math.max(1, initialPageFromHash()));
  await buildPages(startAt);
  goToPage(startAt, false);
  barOpened();
  loadChapters();
  LazyDocs.opened({ kind: "pdf", name: title, pages: pdfDoc.numPages, page: currentPage, pageEl: (n) => pages[n - 1]?.el });
  buildOutline();
  collectDocWords(pdfDoc, title);
}

// The PDF's words go to spell check and typing hints (readers/doc-words.js).
// Read quietly after opening, up to 400 pages.
async function collectDocWords(doc, title) {
  if (!globalThis.LazyDocWords && !globalThis.LazyDocText) return;
  pageLetters = [];
  const parts = [];   // one entry per page, kept so the text can be published too
  const share = () => {
    globalThis.LazyDocWords?.publish(parts.join("\n"), title);
    globalThis.LazyDocText?.publish(parts, title);
  };
  for (let i = 1; i <= Math.min(doc.numPages, 400); i++) {
    if (doc !== pdfDoc) return;   // another PDF was opened meanwhile
    try {
      const tc = await (await doc.getPage(i)).getTextContent();
      // Line ends kept (hasEOL), so broken words like "mitochon-\ndrion" can
      // be joined back together when the text is published.
      parts.push(tc.items.map((it) => (it.hasEOL ? it.str + "\n" : it.str + " ")).join("").replace(/[ \t]+\n/g, "\n").trim());
    } catch (_) { parts.push(""); }
    pageLetters[i - 1] = parts[i - 1].replace(/\s+/g, "").length;
    if (i === 20) share();   // big PDFs: a first batch early
  }
  if (doc === pdfDoc) { share(); markOutline(currentPage); }
}

// ---------------------------------------------------------------------------
// Outline — the PDF's bookmarks in a left panel (a page list if it has none).
// Open/closed is remembered. The section you're in is marked as you scroll.
// ---------------------------------------------------------------------------

const outlineEl   = $("outline");
const outlineList = $("outline-list");
const outlineBtn  = $("outline-btn");
let outlineItems  = [];   // [{ page, el }] in document order

async function destPage(dest) {
  try {
    const d = typeof dest === "string" ? await pdfDoc.getDestination(dest) : dest;
    if (!Array.isArray(d) || !d[0]) return null;
    const ref = d[0];
    return (typeof ref === "number" ? ref : await pdfDoc.getPageIndex(ref)) + 1;
  } catch (_) { return null; }
}

async function buildOutline() {
  outlineItems = [];
  outlineList.replaceChildren();
  let outline = null;
  try { outline = await pdfDoc.getOutline(); } catch (_) {}

  const makeItem = (title, page, depth, kids) => {
    const row = document.createElement("div");
    row.className = "ol-item";
    row.style.setProperty("--depth", String(depth));
    const line = document.createElement("div");
    line.className = "ol-line";
    const twisty = document.createElement("button");
    twisty.type = "button";
    twisty.className = "ol-twisty";
    twisty.tabIndex = -1;
    if (kids) {
      twisty.textContent = "▸";
      twisty.setAttribute("aria-label", "Show sub-sections");
      twisty.addEventListener("click", (e) => {
        e.stopPropagation();
        row.classList.toggle("open");
        markOutline(currentPage);
      });
    } else twisty.classList.add("none");
    const link = document.createElement("button");
    link.type = "button";
    link.className = "ol-link";
    const name = document.createElement("span");
    name.className = "ol-title";
    name.textContent = title || "(untitled)";
    link.appendChild(name);
    link.title = title || "";
    const num = document.createElement("span");
    num.className = "ol-page";
    num.textContent = page ? String(page) : "";
    link.appendChild(num);
    link.addEventListener("click", () => { if (page) goToPage(page); });
    line.append(twisty, link);
    row.appendChild(line);
    if (page) outlineItems.push({ page, el: row, title, depth });
    return row;
  };

  async function addLevel(items, parent, depth) {
    for (const it of items) {
      const page = await destPage(it.dest);
      const row = makeItem(it.title, page, depth, it.items?.length);
      parent.appendChild(row);
      if (it.items?.length) {
        const kids = document.createElement("div");
        kids.className = "ol-kids";
        row.appendChild(kids);
        await addLevel(it.items, kids, depth + 1);
      }
    }
  }

  if (outline?.length) {
    await addLevel(outline, outlineList, 0);
    // Chapters show with their sub-sections folded (owner, 2026-12-23); only a
    // "Part I" that groups chapters starts open.
    outlineList.querySelectorAll(".ol-item:has(> .ol-kids)").forEach((r) => r.classList.toggle("open", LnReadTime.isPart(r.querySelector(".ol-title").textContent)));
  }
  outlineItems.sort((a, b) => a.page - b.page);
  buildThumbs(!!outline?.length);
  // The section a page is in, for the save pop-up's "Add heading" (only
  // when the PDF has a real outline, not the Pages fallback):
  // { title, depth } of the last outline entry starting on or before it.
  const real = !!outline?.length;
  globalThis.LazyNotesReader.sectionAt = (pageNum) => {
    if (!real) return null;
    let hit = null;
    for (const it of outlineItems) { if (it.page <= pageNum) hit = it; else break; }
    return hit && hit.title ? { title: hit.title.trim(), depth: hit.depth } : null;
  };
  outlineBtn.hidden = false;
  let open = false;
  try { open = localStorage.getItem("ln-pdf-outline") === "1"; } catch (_) {}
  setOutlineOpen(open, { refit: open });
  markOutline(currentPage);
}

function setOutlineOpen(open, { refit: doRefit = true } = {}) {
  document.documentElement.style.setProperty("--toolbar-h", `${toolbarHeight()}px`);
  outlineEl.hidden = !open;
  document.body.classList.toggle("outline-open", open);
  outlineBtn.setAttribute("aria-pressed", String(open));
  outlineBtn.classList.toggle("on", open);
  try { localStorage.setItem("ln-pdf-outline", open ? "1" : "0"); } catch (_) {}
  if (doRefit) refit();
}

outlineBtn.addEventListener("click", () => setOutlineOpen(outlineEl.hidden));

// The side bar's width: drag its right edge (160–480px), remembered.
(() => {
  const grip = document.createElement("div");
  grip.className = "outline-grip";
  grip.title = "Drag to resize · double-click to reset";
  document.body.appendChild(grip);
  const setW = (w) => document.documentElement.style.setProperty("--outline-w", `${w}px`);
  let w = 200;
  try { w = Math.min(480, Math.max(160, Number(localStorage.getItem("ln-pdf-outline-w")) || 200)); } catch (_) {}
  setW(w);
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add("outline-resizing");
    const move = (ev) => { w = Math.round(Math.min(480, Math.max(160, ev.clientX))); setW(w); };
    const up = () => {
      grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up);
      document.body.classList.remove("outline-resizing");
      try { localStorage.setItem("ln-pdf-outline-w", String(w)); } catch (_) {}
      refit();
    };
    grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up);
  });
  grip.addEventListener("dblclick", () => { w = 200; setW(w); try { localStorage.removeItem("ln-pdf-outline-w"); } catch (_) {} refit(); });
})();

// Page pictures, like Chrome's own viewer: each page drawn small, only when
// it scrolls into view in the panel. With a real outline, "Pages | Outline"
// tabs switch between the two (the choice is remembered).
let thumbsEl = null, thumbsHasOutline = false;
function buildThumbs(hasOutline = thumbsHasOutline) {
  thumbsHasOutline = hasOutline;
  const head = outlineEl.querySelector(".outline-head");
  thumbsEl?.remove();
  thumbsEl = document.createElement("div");
  thumbsEl.id = "thumbs";
  outlineList.before(thumbsEl);
  const TW = 132;   // CSS px wide
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(async (en) => {
      if (!en.isIntersecting || en.target.dataset.drawn) return;
      en.target.dataset.drawn = "1";
      observer.unobserve(en.target);
      try {
        const page = await pdfDoc.getPage(Number(en.target.dataset.page));
        const base = page.getViewport({ scale: 1, rotation });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const vp = page.getViewport({ scale: (TW / base.width) * dpr, rotation });   // turned the same way as the pages
        const c = en.target.querySelector("canvas");
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        c.style.aspectRatio = `${vp.width} / ${vp.height}`;
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
      } catch (_) { delete en.target.dataset.drawn; }
    });
  }, { root: outlineEl, rootMargin: "300px 0px" });
  const first = live()[0]?.baseViewport;   // placeholder shape until drawn
  const ratio = first ? first.height / first.width : 1.414;
  for (let n = 1; n <= Math.min(pdfDoc.numPages, 1000); n++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "thumb";
    b.dataset.page = String(n);
    b.setAttribute("aria-label", `Page ${n}`);
    b.innerHTML = `<canvas style="aspect-ratio:1 / ${ratio}"></canvas><span>${n}</span>`;
    b.addEventListener("click", () => goToPage(n));
    thumbsEl.appendChild(b);
    observer.observe(b);
  }
  // Chapter names first when the PDF has them (owner, 2026-12-23), unless you
  // clicked Pages. (The old "ln-pdf-sidetab" was also written without a click.)
  let tab = "outline";
  try { tab = localStorage.getItem("ln-pdf-sidetab-pick") || "outline"; } catch (_) {}
  if (!hasOutline) tab = "pages";
  head.replaceChildren();
  const show = (t) => {
    tab = t;
    thumbsEl.hidden = t !== "pages";
    outlineList.hidden = t !== "outline";
    head.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.tab === t));
    markOutline(currentPage);
  };
  if (hasOutline) {
    head.innerHTML = `<button type="button" data-tab="pages">Pages</button><button type="button" data-tab="outline">Outline</button>`;
    head.querySelectorAll("button").forEach((x) => x.addEventListener("click", () => {
      try { localStorage.setItem("ln-pdf-sidetab-pick", x.dataset.tab); } catch (_) {}
      show(x.dataset.tab);
    }));
  } else head.textContent = "Pages";
  show(tab);
}

// How soon you'll finish the chapter (read-time.js). A page's letters come from
// its text once that's been read (collectDocWords); until then, and for scans, a guess.
let pageLetters = [];
const lettersOn = (n) => pageLetters[n - 1] || 1500;
function chapterLeft(item, num) {
  const last = LnReadTime.chapter(outlineItems, item, (e) => e.page, pdfDoc.numPages + 1).end - 1;
  let count = lettersOn(num) / 2;                  // somewhere on this page
  for (let n = num + 1; n <= last; n++) count += lettersOn(n);
  return LnReadTime.left(last - num, count);
}

// The last entry starting at or before this page lights up; when it's folded
// away, the chapter it's in does.
function markOutline(num) {
  if (thumbsEl) {
    thumbsEl.querySelectorAll(".thumb.current").forEach((el) => el.classList.remove("current"));
    const t = thumbsEl.querySelector(`.thumb[data-page="${num}"]`);
    if (t) {
      t.classList.add("current");
      if (!outlineEl.hidden && !thumbsEl.hidden) {
        const r = t.getBoundingClientRect(), box = outlineEl.getBoundingClientRect();
        if (r.top < box.top + 30 || r.bottom > box.bottom - 10) t.scrollIntoView({ block: "nearest" });
      }
    }
  }
  const say = statusEl.querySelector(".rs-left");
  if (!outlineItems.length) { say.textContent = ""; return; }
  let hit = null;
  for (const it of outlineItems) { if (it.page <= num) hit = it; else break; }
  const row = LnReadTime.mark(outlineList, hit?.el);
  const left = hit ? chapterLeft(hit, num) : "";
  LnReadTime.sayLeft(outlineList, hit && LnReadTime.chapter(outlineItems, hit, (e) => e.page, 0).row, left);
  say.textContent = left && `Chapter: ${left}`;
  if (!hit) return;
  if (!outlineEl.hidden) {
    const line = row.querySelector(".ol-line");
    const r = line.getBoundingClientRect(), box = outlineEl.getBoundingClientRect();
    if (r.top < box.top + 30 || r.bottom > box.bottom - 10) line.scrollIntoView({ block: "nearest" });
  }
}

// ---------------------------------------------------------------------------
// Pages — empty placeholders sized up front, rendered when scrolled near
// ---------------------------------------------------------------------------

// Every page gets an empty box straight away, sized like the page you open at
// (most books have one page size), so even a 900-page book opens at once.
// Each page's real size is read in the background and its box corrected.
// Pages are drawn when near the screen, the one you're looking at first.
async function buildPages(startAt = 1) {
  observer?.disconnect();
  pages.forEach((p) => p.renderTask?.cancel());
  wanted.clear();
  viewerEl.innerHTML = "";
  const n = pdfDoc.numPages;
  const first = await pdfDoc.getPage(startAt);
  const est = first.getViewport({ scale: 1, rotation: 0 });
  pages = new Array(n);
  const frag = document.createDocumentFragment();
  for (let num = 1; num <= n; num++) {
    const el = document.createElement("div");
    el.className = "page";
    el.dataset.page = String(num);
    frag.appendChild(el);
    pages[num - 1] = { num, page: null, el, w0: est.width, h0: est.height, baseViewport: null, rendered: false, renderTask: null };
  }
  viewerEl.appendChild(frag);
  takePage(pages[startAt - 1], first);
  pages.forEach((p) => { if (!p.baseViewport) p.baseViewport = turned(p); });

  pageCountEl.textContent = `of ${n}`;
  if (fitMode) scale = fitScale(fitMode);
  layoutPages();

  observer = new IntersectionObserver(onIntersect, {
    root: null,
    rootMargin: "800px 0px"   // start rendering a little before it scrolls in
  });
  pages.forEach((p) => observer.observe(p.el));
  readSizes();
}

// A page's size at scale 1 in the current rotation (its own once loaded, else the guess).
function turned(p) {
  const side = rotation % 180 !== 0;
  return { width: side ? p.h0 : p.w0, height: side ? p.w0 : p.h0 };
}
function takePage(p, page) {
  p.page = page;
  const v = page.getViewport({ scale: 1, rotation: 0 });
  const changed = Math.abs(v.width - p.w0) > 0.5 || Math.abs(v.height - p.h0) > 0.5;
  p.w0 = v.width; p.h0 = v.height;
  p.baseViewport = page.getViewport({ scale: 1, rotation });
  return changed;
}
async function loadPage(p) {
  if (!p.page) {
    const doc = pdfDoc;
    const page = await doc.getPage(p.num);
    if (doc !== pdfDoc) throw new Error("closed");
    if (!p.page && takePage(p, page)) sizePage(p);
  }
  return p.page;
}
// Read every page's real size quietly, a few at a time, so the scroll bar and
// page jumps are right; a page that differs from the guess gets its box fixed.
async function readSizes() {
  const doc = pdfDoc;
  for (let i = 0; i < pages.length; i += 20) {
    if (doc !== pdfDoc) return;
    await Promise.all(pages.slice(i, i + 20).map((p) => loadPage(p).catch(() => {})));
    // The first pages are known: fit again to the widest of them, not only
    // page 1 (a narrow cover made the rest of the book spill off the window).
    if (i === 0 && doc === pdfDoc) refit();
    await new Promise((r) => setTimeout(r, 0));
  }
  if (doc === pdfDoc) refit();
}

// ── The chapter you're in: a status bar at the bottom (like ReadEra) and a
// small mark where each chapter starts. You read the whole book as one. ──
const statusEl = document.createElement("div");
statusEl.id = "read-status";
statusEl.hidden = true;
statusEl.innerHTML = '<span class="rs-chap"></span><span class="rs-left"></span><span class="rs-zoom" title="Zoom"></span><span class="rs-page"></span>';
document.body.appendChild(statusEl);
async function loadChapters() {
  const doc = pdfDoc;
  const list = await pdfChapters(doc).catch(() => []);
  if (doc !== pdfDoc) return;
  chapters = list;
  const starts = chapterStarts(chapters);
  for (const [num, c] of starts) {
    const p = pages[num - 1];
    if (!p) continue;
    p.el.dataset.chapter = c.title;
    p.el.classList.add(c.level ? "part-start" : "chapter-start");
  }
  updateStatus();
}
let statusChap = null;
function updateStatus() {
  if (!pdfDoc) return;
  statusEl.hidden = false;
  const at = chapterAt(chapters, currentPage);
  const name = at ? (at.part ? `${at.chapter.title} › ${at.part.title}` : at.chapter.title) : "";
  const chapEl = statusEl.querySelector(".rs-chap");
  if (chapEl.textContent !== name) {
    chapEl.textContent = name;
    chapEl.title = name;
    // A new chapter: the bar says so for a moment.
    if (statusChap !== null && at && at.chapter !== statusChap) {
      statusEl.classList.remove("new-chap"); void statusEl.offsetWidth; statusEl.classList.add("new-chap");
    }
    statusChap = at?.chapter || null;
  }
  LnReadTime.at(currentPage, lettersOn(currentPage));
  const n = pdfDoc.numPages;
  statusEl.querySelector(".rs-page").textContent = `${currentPage} of ${n} · ${Math.round((currentPage / n) * 100)}%`;
  statusZoom();
}
// The zoom, in the status bar while the toolbar is hidden (it's in the toolbar otherwise).
function statusZoom(s = scale) {
  statusEl.querySelector(".rs-zoom").textContent = `${pct(s)}%`;
}

function fitScale(mode = "width") {
  // Two page view: each page gets half the width (the widest page decides).
  const availW = twoPage ? (viewerEl.clientWidth - 32 - COL_GAP) / 2 : viewerEl.clientWidth - 32;
  if (mode === "page") {
    const tallest = typical("height");
    const widest  = typical("width");
    const availH  = window.innerHeight - toolbarHeight() - 2 * PAGE_GAP;
    return clampScale(Math.min(availH / tallest, availW / widest));
  }
  return clampScale(availW / typical("width"));
}
// The size most pages have (a narrow cover or one landscape figure page
// doesn't decide the zoom for the whole book).
function typical(side) {
  const count = new Map();
  for (const p of live()) { const v = Math.round(p.baseViewport[side]); count.set(v, (count.get(v) || 0) + 1); }
  let best = 0, n = 0;
  for (const [v, c] of count) if (c > n || (c === n && v > best)) { best = v; n = c; }
  return best || 1;
}

function clampScale(s) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}

// Page boxes are sized by CSS from two numbers each (--pw/--ph: the page at
// 100% in points) and one for all (--s on #viewer: the zoom), so a zoom step is
// one style change, and the text layer (sized by --scale-factor) follows live.
function layoutPages() {
  pages.forEach(sizePage);
  applyZoom();
}
// A zoom only changes the one number on #viewer (the page sizes stay).
function applyZoom() {
  viewerEl.style.setProperty("--s", String(scale));
  viewerEl.style.setProperty("--scale-factor", String(scale));
  updateZoomUi();
}
function sizePage(p) {
  const vp = p.baseViewport;
  p.el.style.setProperty("--pw", vp.width.toFixed(3));
  p.el.style.setProperty("--ph", vp.height.toFixed(3));
}

function updateZoomUi() {
  if (document.activeElement !== zoomLabel) zoomLabel.value = `${pct(scale)}%`;
  statusZoom();
  const sel = $("zoom-mode");
  sel.value = fitMode || "custom";
  sel.querySelector('[value="custom"]').textContent = `${pct(scale)}%`;
}

// ── Drawing: pages near the screen wait in `wanted`; the one nearest the
// middle of the screen is drawn first, two at a time. Pages far away give
// their pictures back (a long book would otherwise fill the memory). ──
const wanted = new Set();
const drawn = new Set();
// How many drawn pages to keep: fewer when zoomed in (big pictures).
const keepDrawn = () => Math.max(4, Math.min(14, Math.floor(160e6 / Math.max(1, canvasPixels(pages[currentPage - 1] || pages[0])))));
let drawing = 0;
function onIntersect(entries) {
  entries.forEach((entry) => {
    const p = pages[Number(entry.target.dataset.page) - 1];
    if (!p) return;
    p.near = entry.isIntersecting;
    p.el.classList.toggle("near", p.near);   // only these shimmer while waiting (hundreds of animations = lag)
    if (p.near) want(p); else wanted.delete(p);
  });
}
function want(p) {
  if (p.rendered) return;
  wanted.add(p);
  pumpDraw();
}
function pumpDraw() {
  if (gesture) return;   // mid-zoom: nothing is drawn until you stop
  while (drawing < 2 && wanted.size) {
    const mid = scrollY + window.innerHeight / 2;
    let best = null, bestD = Infinity;
    for (const p of wanted) {
      const d = Math.abs(p.el.offsetTop + p.el.offsetHeight / 2 - mid);
      if (d < bestD) { best = p; bestD = d; }
    }
    wanted.delete(best);
    drawing++;
    renderPage(best).finally(() => { drawing--; pumpDraw(); });
  }
}
function freeFar() {
  const KEEP_DRAWN = keepDrawn();
  if (drawn.size <= KEEP_DRAWN) return;
  const far = [...drawn].filter((p) => !p.near).sort((a, b) => Math.abs(b.num - currentPage) - Math.abs(a.num - currentPage));
  for (const p of far.slice(0, drawn.size - KEEP_DRAWN)) {
    p.renderTask?.cancel();
    p.el.querySelectorAll(".textLayer").forEach((l) => textLayers.delete(l));
    p.el.replaceChildren();
    p.el.classList.remove("drawn");
    p.rendered = false;
    p.textReady = false;
    p.textRot = null;
    drawn.delete(p);
  }
}

// Pixels a page's picture takes at this zoom (capped: a huge zoom draws a
// little softer rather than run out of memory).
const MAX_CANVAS_PX = 24e6;
function canvasPixels(p) {
  const v = p.baseViewport, dpr = window.devicePixelRatio || 1;
  return Math.min(MAX_CANVAS_PX, v.width * scale * v.height * scale * dpr * dpr);
}

// Draws a page's picture. After a zoom the old picture stays, stretched to the
// new size, until the sharp one is ready, so the page never flashes blank. The
// text layer and saved highlights are kept (they follow the zoom by themselves);
// they're only built the first time, or after the page is turned.
async function renderPage(p) {
  if (p.rendered) return;
  p.rendered = true;
  const at = scale;
  let page;
  try { page = await loadPage(p); } catch (_) { p.rendered = false; return; }
  if (at !== scale || !p.rendered) return;

  const viewport = page.getViewport({ scale, rotation });
  const dpr = window.devicePixelRatio || 1;
  const k = Math.min(dpr, Math.sqrt(MAX_CANVAS_PX / (viewport.width * viewport.height)));

  const canvas = document.createElement("canvas");
  canvas.width  = Math.floor(viewport.width * k);
  canvas.height = Math.floor(viewport.height * k);

  p.renderTask?.cancel();
  p.renderTask = page.render({
    canvasContext: canvas.getContext("2d"),
    viewport,
    transform: k !== 1 ? [k, 0, 0, k, 0, 0] : null
  });

  try {
    await p.renderTask.promise;
    if (at !== scale) return;
    const old = p.el.querySelector(":scope > canvas");
    if (old) old.replaceWith(canvas); else p.el.prepend(canvas);
    p.el.classList.add("drawn");
    drawn.add(p);
    loaded();
    if (p.textRot !== rotation) {
      p.el.querySelectorAll(":scope > :not(canvas)").forEach((c) => { if (c.classList.contains("textLayer")) textLayers.delete(c); c.remove(); });
      p.textReady = false;
      p.textRot = rotation;
      const textLayerEl = document.createElement("div");
      textLayerEl.className = "textLayer";
      p.el.appendChild(textLayerEl);
      const textLayer = new pdfjsLib.TextLayer({
        textContentSource: page.streamTextContent(),
        container: textLayerEl,
        viewport
      });
      await textLayer.render();
      // PDF.js lays rotated text out unrotated; CSS turns the layer to match.
      textLayerEl.dataset.mainRotation = String(rotation);
      registerTextLayer(textLayerEl);
      p.textReady = true;
      drawHighlights(p);
    }
    freeFar();
  } catch (err) {
    if (err?.name !== "RenderingCancelledException") {
      console.warn("LazyNotes: page render failed", p.num, err);
    }
    if (at === scale) p.rendered = false;
  }
}

// Turn every page a quarter turn (Shift: the other way), keeping the fit
// mode or zoom, and the current page in view.
function rotatePages(step = 90) {
  if (!pdfDoc) return;
  rotation = (rotation + step + 360) % 360;
  pages.forEach((p) => { p.baseViewport = p.page ? p.page.getViewport({ scale: 1, rotation }) : turned(p); });
  // Everything is drawn again (the text layer too: it's laid out per rotation).
  drawn.forEach((p) => { p.renderTask?.cancel(); p.el.querySelectorAll(".textLayer").forEach((l) => textLayers.delete(l)); p.el.replaceChildren(); p.el.classList.remove("drawn"); p.rendered = false; p.textReady = false; p.textRot = null; });
  drawn.clear();
  pages.forEach(sizePage);
  const keep = fitMode ? null : scale;
  const old = scale;
  scale = 0;   // force a full re-render even if the zoom stays the same
  setScale(fitMode ? fitScale(fitMode) : keep ?? old, { fit: fitMode });
  buildThumbs();
}

// A spot in the document = a page and where in it (0–1 across and down), so
// whatever is under the pointer (or the middle of the window) stays exactly
// there through a zoom, gaps between pages and centring included.
function spotAt(x, y) {
  let p = pages[pageIndexAt(scrollY + y)] || pages[0];
  // Two page view: the page of that row under the pointer.
  const right = pages[p.num];
  if (twoPage && right && right.el.offsetTop === p.el.offsetTop && x >= right.el.getBoundingClientRect().left) p = right;
  const r = p.el.getBoundingClientRect();
  return { p, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height, x, y };
}
function keepSpot(spot) {
  const r = spot.p.el.getBoundingClientRect();
  window.scrollTo({ left: scrollX + r.left + spot.fx * r.width - spot.x, top: scrollY + r.top + spot.fy * r.height - spot.y, behavior: "instant" });
}

// A new zoom, at once: the boxes grow or shrink (pictures stretched, text and
// highlights following), the spot under the pointer / the middle of the window
// stays put, and a moment after the zooming stops the pages on screen are drawn
// sharp. `at`: { x, y } on screen to zoom around (default: the middle).
let sharpTimer = null;
function setScale(newScale, { fit = null, at = null, spot = null } = {}) {
  newScale = clampScale(newScale);
  fitMode = fit;
  if (fit) { try { localStorage.setItem("ln-pdf-fit", fit); } catch (_) {} }
  if (!pdfDoc || Math.abs(newScale - scale) < 0.0005) {
    updateZoomUi();
    return;
  }
  const top = toolbarHeight();
  spot ||= spotAt(at?.x ?? window.innerWidth / 2, at?.y ?? top + (window.innerHeight - top) / 2);

  scale = newScale;
  wanted.clear();
  drawn.forEach((p) => { p.renderTask?.cancel(); p.renderTask = null; p.rendered = false; });
  applyZoom();
  keepSpot(spot);

  // Drawn sharp almost at once (Chrome-like); a burst of + presses still
  // only draws the last zoom (each new one cancels the drawing before it).
  clearTimeout(sharpTimer);
  sharpTimer = setTimeout(kickVisible, 30);
}
function kickVisible() {
  const lo = scrollY - 800, hi = scrollY + window.innerHeight + 800;
  for (let i = pageIndexAt(lo); i < pages.length; i++) {
    const p = pages[i];
    if (p.el.offsetTop > hi) break;
    p.near = true;
    want(p);
  }
}
// The index of the page at a document y (pages are in order: binary search).
function pageIndexAt(y) {
  let lo = 0, hi = pages.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (pages[m].el.offsetTop <= y) lo = m; else hi = m - 1;
  }
  // Two page view: the pages of a row share a top; the left one is "the" page.
  while (twoPage && lo > 0 && pages[lo - 1].el.offsetTop === pages[lo].el.offsetTop) lo--;
  return lo;
}

function toolbarHeight() {
  // Hiding toolbar: it floats over the pages when shown, so it takes no room.
  return document.body.classList.contains("tb-auto") ? 0 : $("toolbar").offsetHeight;
}

// ---------------------------------------------------------------------------
// Text selection — keep a drag from running on down the page
// ---------------------------------------------------------------------------
// From pdfjs-dist web/text_layer_builder.js (Apache-2.0): PDF.js's own viewer
// wraps TextLayer in this; we call TextLayer directly.
//
// A text layer is absolutely positioned spans with empty space between them.
// With the pointer over that space Chrome has no text under it and moves the
// end of the selection further down the layer, often to its end: a drag that
// strays past the end of a line, or into the gap under a paragraph, suddenly
// takes in the paragraphs below. So each layer gets an empty, unselectable
// .endOfContent div. While selecting, it covers the layer under the spans
// (see pdfreader.css), so the empty space is over it and the selection can
// only stop next to it. Moving it right after the span where the selection
// is changing (before it, when dragging backwards) keeps the selection there.
// PDF.js doesn't move it in Firefox, which doesn't need it; we're Chrome-only.

const textLayers = new Map();   // .textLayer → its .endOfContent

// Called once a page's text layer has rendered.
function registerTextLayer(layer) {
  const end = document.createElement("div");
  end.className = "endOfContent";
  layer.append(end);
  layer.addEventListener("mousedown", () => layer.classList.add("selecting"));

  textLayers.set(layer, end);
  // Zooming and opening another PDF replace the text layers; forget old ones
  // (this one too, if a zoom replaced it while it was rendering).
  textLayers.forEach((_, l) => { if (!l.isConnected) textLayers.delete(l); });
}

// Back to the end of its layer, no longer covering it.
function resetTextLayer(end, layer) {
  layer.append(end);
  end.style.width = "";
  end.style.height = "";
  layer.classList.remove("selecting");
}

const resetTextLayers = () => textLayers.forEach(resetTextLayer);

// A selection is done when the pointer comes up, the window loses focus, or
// a key (Shift+arrow) is released while no drag is going on.
let pointerIsDown = false;
document.addEventListener("pointerdown", () => { pointerIsDown = true; });
document.addEventListener("pointerup", () => { pointerIsDown = false; resetTextLayers(); });
window.addEventListener("blur", () => { pointerIsDown = false; resetTextLayers(); });
document.addEventListener("keyup", () => { if (!pointerIsDown) resetTextLayers(); });

let prevRange = null;
document.addEventListener("selectionchange", () => {
  if (textLayers.size === 0) return;
  const selection = document.getSelection();
  if (selection.rangeCount === 0) {
    resetTextLayers();
    return;
  }

  // Only the layers the selection is in get covered.
  const range = selection.getRangeAt(0);
  textLayers.forEach((end, layer) => {
    if (range.intersectsNode(layer)) layer.classList.add("selecting");
    else resetTextLayer(end, layer);
  });

  // The start is what's moving if the end stayed put, or if the drag went
  // back past where it began.
  const modifyStart = prevRange &&
    (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
     range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
  let anchor = modifyStart ? range.startContainer : range.endContainer;
  if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;

  const layer = anchor.parentElement?.closest(".textLayer");
  const end = textLayers.get(layer);
  if (end) {
    // Its new parent can be a markedContent span, which has no size.
    end.style.width  = layer.style.width;
    end.style.height = layer.style.height;
    anchor.parentElement.insertBefore(end, modifyStart ? anchor : anchor.nextSibling);
  }
  prevRange = range.cloneRange();
});

// ---------------------------------------------------------------------------
// Saved highlights — notes taken from this PDF, painted back onto the pages
// ---------------------------------------------------------------------------
// A note belongs to this document if its sourceUrl points at the same PDF
// (or, for a local file, the same ?local= id). Its page comes from
// note.anchor.page or the #page=N in the link; its spot on the page is found
// by searching that page's text, using anchor.occurrence when a phrase
// appears more than once.

const R = globalThis.LazyNotesReader;
let docNotes = [];                 // [{ id, text, page, occurrence, category }]
// Page-only marks (shared/page-marks.js): painted like notes, but blue, and never notes.
let pageMarks = {}, lastCourses = {};
let showHighlights = true;
try { showHighlights = localStorage.getItem("ln-show-highlights") !== "0"; } catch (_) {}

const hlToggle = $("hl-toggle");
const HL_EYE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const HL_EYE_OFF = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/><path d="M2 2l12 12"/></svg>';

function noteBelongsHere(note, src) {
  if (!note.sourceUrl || !src) return false;
  if (src.kind === "url") return note.sourceUrl.split("#")[0] === src.url.split("#")[0];
  try {
    const u = new URL(note.sourceUrl);
    return u.pathname.endsWith("/pdfreader.html") && u.searchParams.get("local") === src.id;
  } catch (_) {
    return false;
  }
}

function pageFromNote(note) {
  if (note.anchor?.page) return note.anchor.page;
  const m = String(note.sourceUrl).match(/#page=(\d+)/);
  return m ? Number(m[1]) : null;
}

async function loadDocNotes() {
  const r = await chrome.storage.local.get(["lazynotes", "lnPageMarks"]);
  pageMarks = r.lnPageMarks || {};
  setDocNotes(r.lazynotes?.courses ?? {});
}

function setDocNotes(courses) {
  lastCourses = courses;
  const src = R.source;
  const found = [];
  const marks = globalThis.LnPageMarks ? LnPageMarks.asHighlights(pageMarks) : [];
  [...Object.values(courses).flatMap((course) =>
    Object.values(course.topics || {}).flatMap((topic) => Object.entries(topic.highlights || {}))), ...marks]
      .forEach(([id, n]) => {
        if (!noteBelongsHere(n, src)) return;
        const page = pageFromNote(n);
        if (!page) return;
        found.push({
          id,
          text: n.text,
          page,
          occurrence: n.anchor?.occurrence ?? 0,
          category: n.category
        });
      });
  docNotes = found;
  updateHighlightToggle();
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
  pages.forEach(drawHighlights);
});

// Find the n-th match of `needle` in `hay`; fall back to the first match if
// there are fewer (e.g. the text layer split differently this time).
function nthIndexOf(hay, needle, n) {
  let i = hay.indexOf(needle);
  const first = i;
  for (let k = 0; k < n && i !== -1; k++) i = hay.indexOf(needle, i + 1);
  return i !== -1 ? i : first;
}

// Merge a range's client rects into one box per line, relative to the page.
function lineBoxes(range, pageRect) {
  const rects = [...range.getClientRects()]
    .filter((r) => r.width > 0.5 && r.height > 0.5)
    .sort((a, b) => a.top - b.top || a.left - b.left);

  const lines = [];
  rects.forEach((r) => {
    const line = lines.find((l) => Math.abs(l.top - r.top) < Math.min(l.height, r.height) * 0.5);
    if (line) {
      const right = Math.max(line.left + line.width, r.right);
      line.left = Math.min(line.left, r.left);
      line.width = right - line.left;
      line.top = Math.min(line.top, r.top);
      line.height = Math.max(line.height, r.height);
    } else {
      lines.push({ left: r.left, top: r.top, width: r.width, height: r.height });
    }
  });

  return lines.map((l) => ({
    left: l.left - pageRect.left,
    top: l.top - pageRect.top,
    width: l.width,
    height: l.height
  }));
}

function drawHighlights(p) {
  p.el.querySelector(".hl-layer")?.remove();
  if (!p.textReady || !showHighlights) return;

  const notes = docNotes.filter((n) => n.page === p.num);
  if (notes.length === 0) return;

  const textLayerEl = p.el.querySelector(".textLayer");
  const { text, chars } = R.indexTextLayer(textLayerEl);
  const pageRect = p.el.getBoundingClientRect();

  const layer = document.createElement("div");
  layer.className = "hl-layer";

  notes.forEach((n) => {
    const needle = R.squash(n.text);
    if (!needle) return;
    const at = nthIndexOf(text, needle, n.occurrence);
    if (at === -1) return;  // text changed since (edited note) — nothing to draw

    const start = chars[at];
    const end   = chars[at + needle.length - 1];
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset + 1);

    lineBoxes(range, pageRect).forEach((b) => {
      const mark = document.createElement("div");
      mark.className = `hl-mark hl-mark--${(n.category || "").replace(/\s+/g, "-")}`;
      mark.dataset.noteId = n.id;
      // In % of the page, so the marks follow a zoom without being redrawn.
      const W = pageRect.width / 100, H = pageRect.height / 100;
      mark.style.left   = `${(b.left - 1) / W}%`;
      mark.style.top    = `${b.top / H}%`;
      mark.style.width  = `${(b.width + 2) / W}%`;
      mark.style.height = `${b.height / H}%`;
      layer.appendChild(mark);
    });
  });

  // Under the text layer so selecting text still works.
  p.el.insertBefore(layer, textLayerEl);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(changes.lazynotes || changes.lnPageMarks) || !pdfDoc) return;
  if (changes.lnPageMarks) pageMarks = changes.lnPageMarks.newValue || {};
  setDocNotes(changes.lazynotes ? changes.lazynotes.newValue?.courses ?? {} : lastCourses);
  pages.forEach(drawHighlights);
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

function goToPage(num, smooth = true) {
  if (!pdfDoc) return;
  num = Math.min(pdfDoc.numPages, Math.max(1, num));
  const el = pages[num - 1].el;
  const top = el.offsetTop - toolbarHeight() - 8;
  // A long jump goes straight there (gliding past 200 pages would draw them all).
  window.scrollTo({ top, behavior: smooth && Math.abs(top - scrollY) < 3 * window.innerHeight ? "smooth" : "auto" });
  setCurrentPage(num);
}

function setCurrentPage(num) {
  currentPage = num;
  LazyDocs.page(num);
  markOutline(num);
  if (document.activeElement !== pageInput) pageInput.value = String(num);
  updateStatus();
}

// Zoomed wider than the window the pages scroll sideways under the toolbar,
// which is fixed (pdfreader.css), so nothing has to hold it in place. Its
// height goes in --toolbar-h (the pages start below it; two rows when narrow).
if (window.ResizeObserver) new ResizeObserver(() => {
  document.documentElement.style.setProperty("--toolbar-h", `${$("toolbar").offsetHeight}px`);
}).observe($("toolbar"));

// ── The toolbar steps back while you read (owner, 2026-12-09): the status bar
// at the bottom (chapter, page, %, and the zoom) is enough for a textbook.
// It shows when the document opens, then slides away. It comes back with a
// click on the page (lnPdfBarClick; not a click that selects or clears words),
// the mouse at the top edge (lnPdfBarEdge), T, or Tab into it; it goes again on
// the next click, when you scroll on, or when the mouse leaves it. Like Chrome's
// old PDF viewer, Edge's unpinned bar, and tap-to-show in phone readers.
// lnPdfBarHide = false: it stays put as before; T still hides it for now. ──
const toolbarEl = $("toolbar");
const bar = { want: true, click: true, edge: true, now: false, hideT: 0, shownY: 0, how: "" };
const barHidden = () => document.body.classList.contains("tb-hidden");
function barAuto(on) {
  const was = document.body.classList.contains("tb-auto");
  const h = $("toolbar").offsetHeight;
  document.body.classList.toggle("tb-auto", on);
  if (!on) document.body.classList.remove("tb-hidden");
  pinUi();
  if (was === on || !pdfDoc || !pages.length) return;
  // The pages lose (or get back) the room under the toolbar: keep the same
  // words in the same place, and "Fit to page" refits to the new height.
  window.scrollBy({ top: on ? -h : h, behavior: "instant" });
  if (fitMode === "page") refit();
}
// The pin (right end of the toolbar, like Edge's): pinned = the toolbar stays;
// unpinned = it hides while you read. One click, remembered for every PDF.
const pinBtn = $("pin-btn");
function pinUi() {
  const pinned = !document.body.classList.contains("tb-auto");
  pinBtn?.setAttribute("aria-pressed", String(pinned));
  pinBtn?.classList.toggle("on", pinned);
  if (pinBtn) pinBtn.title = pinned ? "Unpin the toolbar: let it hide while you read (T shows it)" : "Pin the toolbar: keep it shown";
}
pinUi();
pinBtn?.addEventListener("click", () => {
  const pin = document.body.classList.contains("tb-auto");
  chrome.storage.local.set({ lnPdfBarHide: !pin });
  if (pin) { bar.want = false; bar.now = false; barAuto(false); }
});
function showBar(how) {
  clearTimeout(bar.hideT);
  bar.how = how;
  bar.shownY = scrollY;
  document.body.classList.remove("tb-hidden");
}
function hideBar(force = false) {
  clearTimeout(bar.hideT);
  if (!pdfDoc || !document.body.classList.contains("tb-auto")) return;
  // Not while you're using it (a list open, typing a page or zoom).
  if (!force && (toolbarEl.matches(":hover") || toolbarEl.contains(document.activeElement))) return;
  if (toolbarEl.contains(document.activeElement)) document.activeElement.blur();
  document.body.classList.add("tb-hidden");
}
const hideBarSoon = (ms = 700) => { clearTimeout(bar.hideT); bar.hideT = setTimeout(hideBar, ms); };
function toggleBar() {
  if (!pdfDoc) return;
  if (barHidden()) { showBar("key"); if (!bar.want) { bar.now = false; barAuto(false); } return; }
  bar.now = true;
  barAuto(true);
  hideBar(true);
}
function barOpened() {
  if (!bar.want && !bar.now) return;
  barAuto(true);
  showBar("open");
  hideBarSoon(2500);   // long enough to see it's there
}
chrome.storage?.local.get(["lnPdfBarHide", "lnPdfBarClick", "lnPdfBarEdge"], (r) => {
  bar.want = r?.lnPdfBarHide !== false;
  bar.click = r?.lnPdfBarClick !== false;
  bar.edge = r?.lnPdfBarEdge !== false;
  if (pdfDoc) { if (bar.want) barOpened(); else barAuto(false); }
});
chrome.storage?.onChanged.addListener((c, area) => {
  if (area !== "local") return;
  if (c.lnPdfBarClick) bar.click = c.lnPdfBarClick.newValue !== false;
  if (c.lnPdfBarEdge) bar.edge = c.lnPdfBarEdge.newValue !== false;
  if (c.lnPdfBarHide) {
    bar.want = c.lnPdfBarHide.newValue !== false;
    bar.now = false;
    if (bar.want && pdfDoc) barOpened(); else barAuto(false);
  }
});
toolbarEl.addEventListener("mouseleave", () => { if (!barHidden() && bar.how !== "click") hideBarSoon(); });
toolbarEl.addEventListener("mouseenter", () => clearTimeout(bar.hideT));
toolbarEl.addEventListener("focusin", () => { if (barHidden()) showBar("key"); clearTimeout(bar.hideT); });
toolbarEl.addEventListener("focusout", () => setTimeout(() => { if (!toolbarEl.contains(document.activeElement) && !toolbarEl.matches(":hover")) hideBarSoon(); }, 0));
// The top edge: the mouse up there brings it down.
addEventListener("mousemove", (e) => {
  if (bar.edge && barHidden() && e.clientY <= 6 && !e.buttons) showBar("edge");
}, { passive: true });
// A plain click on the page: not a drag, not a double click (that picks a
// word / opens a note box), not one that clears a selection or the save pop-up.
let barDown = null;
addEventListener("mousedown", (e) => {
  barDown = e.button === 0 ? { x: e.clientX, y: e.clientY, t: Date.now(), sel: !getSelection().isCollapsed, pop: document.querySelector(".lazy-notes-popup")?.style.display === "block" } : null;
}, true);
let barClickT = 0;
addEventListener("click", (e) => {
  clearTimeout(barClickT);
  if (!bar.click || !pdfDoc || !barDown || e.detail > 1 || !document.body.classList.contains("tb-auto")) return;
  const d = barDown;
  if (d.sel || d.pop || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || Date.now() - d.t > 600) return;
  if (!e.target.closest?.("#viewer") && e.target !== document.body && e.target !== document.documentElement) return;
  if (e.target.closest("a, button, input, select, textarea")) return;
  if (document.body.classList.contains("snipping") || !getSelection().isCollapsed) return;
  barClickT = setTimeout(() => {
    if (globalThis.LazyNotesQuick?.isOpen?.()) return;
    if (barHidden()) showBar("click"); else hideBar(true);
  }, 260);
});
addEventListener("dblclick", () => clearTimeout(barClickT));

// Current page = the one covering the middle of the screen.
let scrollRaf = null;
window.addEventListener("scroll", () => {

  // Scrolled on: back to reading, the toolbar steps back.
  if (!barHidden() && document.body.classList.contains("tb-auto") && Math.abs(scrollY - bar.shownY) > 120) hideBar();
  if (scrollRaf || !pdfDoc) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = null;
    const hit = pages[pageIndexAt(scrollY + window.innerHeight / 2)];
    if (hit && hit.num !== currentPage) {
      setCurrentPage(hit.num);
      history.replaceState(null, "", `${location.search}#page=${hit.num}`);
    }
  });
});

let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(refit, 150);
});

pageInput.addEventListener("change", () => {
  const n = parseInt(pageInput.value, 10);
  if (Number.isFinite(n)) goToPage(n);
  else pageInput.value = String(currentPage);
});
pageInput.addEventListener("focus", () => pageInput.select());

$("prev-page").addEventListener("click", () => goToPage(currentPage - 1));
$("next-page").addEventListener("click", () => goToPage(currentPage + 1));
// Type a zoom: "125", "125%" or "1.25"; Enter applies, Esc puts it back.
zoomLabel.addEventListener("focus", () => zoomLabel.select());
zoomLabel.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { zoomLabel.value = `${pct(scale)}%`; zoomLabel.blur(); return; }
  if (e.key !== "Enter") return;
  e.preventDefault();
  const n = parseFloat(zoomLabel.value.replace(",", "."));
  // Whole numbers are percent (125 → 125%); a small decimal is a factor (1.5 → 150%).
  if (n > 0) setScale((/[.,]/.test(zoomLabel.value) && !/%/.test(zoomLabel.value) && n < 10 ? n : n / 100) * CSS_UNITS);
  zoomLabel.blur();
  updateZoomUi();
});
zoomLabel.addEventListener("blur", () => { zoomLabel.value = `${pct(scale)}%`; });
$("zoom-in").addEventListener("click",  () => setScale(zoomStep(1)));
$("rotate-btn")?.addEventListener("click", (e) => rotatePages(e.shiftKey ? -90 : 90));
// Two page view on/off, keeping the page you're on in view (and the fit:
// "Fit to width" fits two pages across).
function setTwoPage(on) {
  twoPage = !!on;
  try { localStorage.setItem("ln-pdf-two", twoPage ? "1" : "0"); } catch (_) {}
  viewerEl.classList.toggle("two-page", twoPage);
  const btn = $("two-page-btn");
  btn?.setAttribute("aria-pressed", String(twoPage));
  btn?.classList.toggle("on", twoPage);
  if (!pdfDoc) return;
  const at = currentPage;
  if (fitMode) { scale = 0; setScale(fitScale(fitMode), { fit: fitMode }); }
  goToPage(at, false);
  kickVisible();
}
$("two-page-btn")?.addEventListener("click", () => setTwoPage(!twoPage));
setTwoPage(twoPage);
$("zoom-out").addEventListener("click", () => setScale(zoomStep(-1)));
function refit() {
  if (fitMode && pdfDoc) setScale(fitScale(fitMode), { fit: fitMode });
}
$("zoom-mode").addEventListener("change", (e) => {
  const m = e.target.value;
  if (m === "width" || m === "page") setScale(fitScale(m), { fit: m });
  e.target.blur();
});

// ---------------------------------------------------------------------------
// Keyboard caret: click in the text to drop a caret, then arrows move it
// (Ctrl = by word, Up/Down = by line, Home/End = line ends), Shift+arrows
// select, Enter opens the save pop-up, Esc clears. The text layer is
// transparent, so the caret is drawn here. With no caret in the text, the
// arrow keys turn pages as before.
// ---------------------------------------------------------------------------

const caretEl = document.createElement("div");
caretEl.id = "pdf-caret";
caretEl.hidden = true;
document.body.appendChild(caretEl);

function selectionInText() {
  const sel = getSelection();
  if (!sel.rangeCount || !sel.focusNode) return null;
  const el = sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement;
  return el?.closest?.(".textLayer") ? sel : null;
}

// Shown only after a plain click or while selecting with Shift+arrows:
// never while the mouse button is down, so a drag looks like a highlight
// growing, not a cursor being moved. Off entirely with lnDocCaret = false.
let caretOn = true;
let keySelecting = false;      // the selection was made/changed with the keyboard
chrome.storage?.local.get("lnDocCaret", (r) => { caretOn = r?.lnDocCaret !== false; drawCaret(); });
chrome.storage?.onChanged.addListener((c, area) => {
  if (area === "local" && "lnDocCaret" in c) { caretOn = c.lnDocCaret.newValue !== false; drawCaret(); }
});
document.addEventListener("pointerdown", () => { keySelecting = false; caretEl.hidden = true; }, true);
document.addEventListener("pointerup", () => setTimeout(drawCaret, 0));

function drawCaret() {
  const sel = selectionInText();
  if (!sel || snipping || !caretOn || pointerIsDown || (!sel.isCollapsed && !keySelecting)) { caretEl.hidden = true; return; }
  const rect = caretRect(sel);
  if (!rect) { caretEl.hidden = true; return; }
  caretEl.style.left = `${rect.left + scrollX}px`;
  caretEl.style.top = `${rect.top + scrollY}px`;
  caretEl.style.height = `${rect.height}px`;
  caretEl.hidden = false;
  caretEl.classList.remove("blink");
  void caretEl.offsetWidth;          // restart the blink after each move
  caretEl.classList.add("blink");
}

// Where the caret (the selection's focus) is on screen: { left, top,
// height } in the viewport, or null.
function caretRect(sel) {
  // The caret's spot as a point inside text: when the focus sits between
  // elements (end of a line, a <br>), use the end of the text just before it
  // or the start of the text just after it.
  let node = sel.focusNode, off = sel.focusOffset;
  if (node.nodeType === 1) {
    const textIn = (n, last) => {
      if (!n) return null;
      if (n.nodeType === 3 && n.nodeValue.length) return n;
      const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
      let t = null, x;
      while ((x = w.nextNode())) { if (x.nodeValue.length) { t = x; if (!last) break; } }
      return t;
    };
    let prev = node.childNodes[off - 1], next = node.childNodes[off];
    while (prev && prev.nodeName === "BR") prev = prev.previousSibling;
    const before = textIn(prev, true), after = textIn(next, false);
    if (after) { node = after; off = 0; }
    else if (before) { node = before; off = before.nodeValue.length; }
    else return null;
  }
  // Measure a real character (an empty point at a line's end can be
  // reported on the next line): the one before the caret, else the one after.
  const r = document.createRange();
  let atEnd = false;
  try {
    if (off > 0) { r.setStart(node, off - 1); r.setEnd(node, off); atEnd = true; }
    else if (node.nodeValue?.length) { r.setStart(node, 0); r.setEnd(node, 1); }
    else { r.setStart(node, off); r.collapse(true); }
  } catch (_) { return null; }
  const cr = r.getClientRects();
  let rect = cr[cr.length - 1] || r.getBoundingClientRect();
  if (rect && (rect.width || rect.height)) rect = { left: atEnd ? rect.right : rect.left, top: rect.top, height: rect.height };
  if (!rect || (!rect.height && !rect.width)) {
    const b = node.parentElement?.getBoundingClientRect();
    if (!b?.height) return null;
    rect = { left: off > 0 ? b.right : b.left, top: b.top, height: b.height };
  }
  if (rect.height > 80) return null;   // never a page-tall bar
  return rect;
}

// ↑ / ↓: each PDF text piece is its own box, so the browser's "next line"
// is just the end of the next piece on the same row. Go to the row really
// above/below instead, keeping the caret's column (like a text editor).
let goalX = null, goalAt = null;   // the column ↑/↓ keep, while nothing else moved the caret
function verticalSpot(sel, down) {
  const here = caretRect(sel);
  if (!here) return null;
  const same = goalAt && goalAt.node === sel.focusNode && goalAt.offset === sel.focusOffset;
  const x = same && goalX != null ? goalX : here.left;
  const cy = here.top + here.height / 2;
  const pieces = [];
  for (const sp of document.querySelectorAll(".textLayer span:not(.markedContent)")) {
    if (!sp.firstChild || sp.firstChild.nodeType !== 3 || !sp.textContent.trim()) continue;
    const b = sp.getBoundingClientRect();
    if (!b.width || !b.height || b.height > 80) continue;
    const c = b.top + b.height / 2;
    if (down ? c > cy + here.height * 0.5 : c < cy - here.height * 0.5) pieces.push({ sp, b, c });
  }
  if (!pieces.length) return null;
  // The nearest row, then the piece on it closest to the column.
  const rowC = pieces.reduce((m, p) => (down ? Math.min(m, p.c) : Math.max(m, p.c)), down ? Infinity : -Infinity);
  const row = pieces.filter((p) => Math.abs(p.c - rowC) <= p.b.height * 0.5);
  const dist = (p) => (x < p.b.left ? p.b.left - x : x > p.b.right ? x - p.b.right : 0);
  const best = row.reduce((a, p) => (dist(p) < dist(a) ? p : a));
  // The character gap in that piece nearest the column.
  const tn = best.sp.firstChild, len = tn.nodeValue.length, r = document.createRange();
  let off = 0, bd = Infinity;
  for (let i = 0; i <= len; i++) {
    try {
      if (i < len) { r.setStart(tn, i); r.setEnd(tn, i + 1); } else { r.setStart(tn, len - 1); r.setEnd(tn, len); }
    } catch (_) { break; }
    const cb = r.getBoundingClientRect();
    const gx = i < len ? cb.left : cb.right;
    if (Math.abs(gx - x) < bd) { bd = Math.abs(gx - x); off = i; }
  }
  return { node: tn, offset: off, x };
}
document.addEventListener("selectionchange", drawCaret);
addEventListener("resize", drawCaret);
addEventListener("scroll", drawCaret, { passive: true });

// Start (or end) of the visual line the caret is on: the leftmost (or
// rightmost) text piece sitting on the same row of the same page.
function visualLineEnd(sel, toStart) {
  let n = sel.focusNode;
  const layer = (n.nodeType === 1 ? n : n.parentElement)?.closest(".textLayer");
  if (!layer) return null;
  let rect = null;
  if (n.nodeType === 3 && n.nodeValue.length) {
    const r = document.createRange();
    const o = sel.focusOffset;
    try { r.setStart(n, Math.max(0, o - (o > 0 ? 1 : 0))); r.setEnd(n, Math.min(n.nodeValue.length, o > 0 ? o : 1)); } catch (_) {}
    rect = r.getBoundingClientRect();
  }
  if (!rect || !rect.height) rect = (n.nodeType === 1 ? n : n.parentElement).getBoundingClientRect();
  if (!rect.height) return null;
  const cy = rect.top + rect.height / 2, tol = rect.height * 0.5;
  let best = null, bestX = toStart ? Infinity : -Infinity;
  for (const sp of layer.querySelectorAll("span:not(.markedContent)")) {
    if (!sp.firstChild || sp.firstChild.nodeType !== 3 || !sp.textContent.trim()) continue;
    const b = sp.getBoundingClientRect();
    if (!b.height || Math.abs(b.top + b.height / 2 - cy) > tol) continue;
    const x = toStart ? b.left : b.right;
    if (toStart ? x < bestX : x > bestX) { bestX = x; best = sp; }
  }
  if (!best) return null;
  const tn = best.firstChild;
  if (toStart) {
    const lead = tn.nodeValue.length - tn.nodeValue.trimStart().length;
    return { node: tn, offset: lead };
  }
  return { node: tn, offset: tn.nodeValue.trimEnd().length };
}

// Pressing in the small gap beside/between words used to start nothing, so
// a drag only began once the mouse reached a word. Snap such a press (and the
// drag after it) to the nearest word within a few pixels.
const SNAP_PX = 28;
function nearestTextPos(x, y, layer, maxDist) {
  let best = null, bd = maxDist;
  for (const sp of layer.querySelectorAll("span:not(.markedContent)")) {
    if (!sp.firstChild || sp.firstChild.nodeType !== 3) continue;
    const b = sp.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
    const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
    const d = Math.hypot(dx, dy);
    if (d < bd) { bd = d; best = { sp, b }; }
  }
  if (!best) return null;
  const { sp, b } = best, tn = sp.firstChild;
  if (x <= b.left) return { node: tn, offset: 0 };
  if (x >= b.right) return { node: tn, offset: tn.nodeValue.length };
  const r = document.caretRangeFromPoint?.(x, Math.min(Math.max(y, b.top + 1), b.bottom - 1));
  return r && sp.contains(r.startContainer) ? { node: r.startContainer, offset: r.startOffset } : { node: tn, offset: 0 };
}
let snapDrag = null, snapOn = true;     // lnDocSnap = false turns it off
chrome.storage?.local.get("lnDocSnap", (r) => { snapOn = r?.lnDocSnap !== false; });
chrome.storage?.onChanged.addListener((c, area) => { if (area === "local" && "lnDocSnap" in c) snapOn = c.lnDocSnap.newValue !== false; });
document.addEventListener("mousedown", (e) => {
  if (!snapOn || e.button !== 0 || snipping || e.shiftKey || !pdfDoc) return;
  const layer = e.target.classList?.contains("textLayer") ? e.target : null;
  if (!layer) return;
  const pos = nearestTextPos(e.clientX, e.clientY, layer, SNAP_PX);
  if (!pos) return;
  e.preventDefault();                       // we run this drag ourselves
  getSelection().collapse(pos.node, pos.offset);
  snapDrag = layer;
  layer.classList.add("selecting");
}, true);
// The page under the pointer, or (in the gap between pages) the nearest one,
// so a drag can carry on onto the next page.
function layerNear(x, y) {
  let best = null, bd = Infinity;
  for (const l of document.querySelectorAll(".textLayer")) {
    const r = l.getBoundingClientRect();
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (d < bd) { bd = d; best = l; }
    if (!d) break;
  }
  return best;
}
let snapPoint = null, snapScroll = 0;
function snapExtend(x, y) {
  const el = document.elementFromPoint(x, y);
  const layer = el?.closest?.(".textLayer") || layerNear(x, y) || snapDrag;
  let pos = null;
  if (el && el.closest?.(".textLayer") && el !== layer && el.firstChild?.nodeType === 3) {
    const r = document.caretRangeFromPoint?.(x, y);
    if (r && el.contains(r.startContainer)) pos = { node: r.startContainer, offset: r.startOffset };
  }
  if (!pos) pos = nearestTextPos(x, y, layer, 400);
  if (pos) getSelection().extend(pos.node, pos.offset);
}
// Near the top / bottom of the window, the page scrolls on by itself (a
// snapped drag runs without the browser's own drag, so it does this itself).
function snapAutoScroll() {
  cancelAnimationFrame(snapScroll);
  if (!snapDrag || !snapPoint) return;
  const edge = 40, y = snapPoint.y;
  const dy = y > innerHeight - edge ? Math.min(24, (y - (innerHeight - edge)) / 2 + 4) : y < toolbarHeight() + edge ? -Math.min(24, (toolbarHeight() + edge - y) / 2 + 4) : 0;
  if (dy) { scrollBy(0, dy); snapExtend(snapPoint.x, snapPoint.y); }
  snapScroll = requestAnimationFrame(snapAutoScroll);
}
document.addEventListener("mousemove", (e) => {
  if (!snapDrag) return;
  if (!(e.buttons & 1)) { snapDrag = null; return; }
  snapPoint = { x: e.clientX, y: e.clientY };
  snapExtend(e.clientX, e.clientY);
  if (!snapScroll) snapScroll = requestAnimationFrame(snapAutoScroll);
}, true);
document.addEventListener("mouseup", () => { snapDrag = null; snapPoint = null; cancelAnimationFrame(snapScroll); snapScroll = 0; }, true);

const CARET_MOVES = {
  ArrowLeft:  ["backward", "character"], ArrowRight: ["forward", "character"],
  ArrowUp:    ["backward", "line"],      ArrowDown:  ["forward", "line"],
  Home:       ["backward", "lineboundary"], End:     ["forward", "lineboundary"]
};

document.addEventListener("keydown", (e) => {
  if (!pdfDoc || snipping || e.altKey || e.metaKey && !/^Arrow/.test(e.key)) return;
  const t = e.target;
  if (t.closest?.(".lazy-notes-popup, .lnf-pop") || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;
  if (document.querySelector(".lazy-notes-popup")?.style.display === "block") return;
  if (!caretOn) return;
  const sel = selectionInText();
  if (!sel) return;

  const move = CARET_MOVES[e.key];
  if (move) {
    e.preventDefault();
    e.stopImmediatePropagation();    // not also a page turn
    const [dir, unit] = move;
    // Home/End: each PDF text piece is its own box, so the browser's idea of
    // a "line" is one piece. Go to the real start/end of the visual line.
    if (unit === "lineboundary" && !e.ctrlKey && !e.metaKey) {
      const spot = visualLineEnd(sel, dir === "backward");
      if (spot) {
        keySelecting = true;
        if (e.shiftKey) sel.extend(spot.node, spot.offset); else sel.collapse(spot.node, spot.offset);
        drawCaret();
        return;
      }
    }
    keySelecting = true;
    const how = e.shiftKey ? "extend" : "move";
    // No row further (end of the text drawn so far): the line's end/start,
    // like a text editor, instead of jumping out of the text.
    const vertical = unit === "line" && !e.ctrlKey && !e.metaKey
      && (verticalSpot(sel, dir === "forward") || visualLineEnd(sel, dir === "backward"));
    if (vertical) {
      if (e.shiftKey) sel.extend(vertical.node, vertical.offset); else sel.collapse(vertical.node, vertical.offset);
      if (vertical.x != null) goalX = vertical.x;
      goalAt = { node: sel.focusNode, offset: sel.focusOffset };
    } else {
      const by = (e.ctrlKey || e.metaKey) && unit === "character" ? "word" : unit;
      const before = caretRect(sel);
      sel.modify(how, dir, by);
      // Where two text pieces meet, the end of one and the start of the next
      // are the same spot on screen: keep going until the caret really moves.
      for (let i = 0; i < 3 && before && unit === "character"; i++) {
        const now = caretRect(sel);
        if (!now || Math.abs(now.left - before.left) > 1 || Math.abs(now.top - before.top) > 1) break;
        sel.modify(how, dir, by);
      }
    }
    drawCaret();
    // Keep the caret on screen.
    const c = caretEl.getBoundingClientRect();
    if (c.top < 60 || c.bottom > innerHeight - 20) scrollBy({ top: c.top < 60 ? c.top - 120 : c.bottom - innerHeight + 120 });
    return;
  }
  if (e.key === "Enter" && !sel.isCollapsed && sel.toString().trim()) {
    e.preventDefault();
    e.stopImmediatePropagation();
    document.dispatchEvent(new CustomEvent("lazy-notes-keyboard-select"));
    return;
  }
  if (e.key === "Escape") {
    sel.removeAllRanges();
    caretEl.hidden = true;
  }
}, true);

// Keyboard: ←/→ pages, Ctrl/Cmd +/−/0 zoom. Leave keys alone while typing or
// while the save popup is open.
document.addEventListener("keydown", (e) => {
  if (!pdfDoc) return;
  const t = e.target;
  if (t.closest?.(".lazy-notes-popup") || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
  if (document.querySelector(".lazy-notes-popup")?.style.display === "block") return;

  if (e.ctrlKey || e.metaKey) {
    if (e.key === "=" || e.key === "+") { e.preventDefault(); setScale(zoomStep(1)); }
    if (e.key === "-")                  { e.preventDefault(); setScale(zoomStep(-1)); }
    if (e.key === "0")                  { e.preventDefault(); setScale(fitScale("width"), { fit: "width" }); }
    return;
  }
  if ((e.key === "s" || e.key === "S") && !e.altKey) {   // S: snip a figure · Shift+S: snip straight to the AI
    e.preventDefault();
    const ai = e.shiftKey && !!globalThis.LazyNotesPanelAi;
    setSnipping(!snipping || ai !== snipToAi, { ai });
    return;
  }
  if ((e.key === "r" || e.key === "R") && !e.altKey) { e.preventDefault(); rotatePages(e.shiftKey ? -90 : 90); return; }
  if ((e.key === "d" || e.key === "D") && !e.altKey && !e.shiftKey) { e.preventDefault(); setTwoPage(!twoPage); return; }
  if ((e.key === "t" || e.key === "T") && !e.altKey && !e.shiftKey) { e.preventDefault(); toggleBar(); return; }
  const step = twoPage ? 2 : 1;   // two page view: a row at a time
  if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); goToPage(currentPage + step); }
  if (e.key === "ArrowLeft"  || e.key === "PageUp")   { e.preventDefault(); goToPage(currentPage - step); }
});

// Ctrl+wheel zooms the pages only, not the toolbar (Chrome's own page zoom would).
// A trackpad pinch (Chrome sends small Ctrl+wheel steps) zooms smoothly; a
// mouse-wheel notch goes to the next zoom step, like Chrome's PDF viewer.
// While the events keep coming, the pages are only stretched as one picture
// around the pointer (cheap: no layout, nothing drawn, so no lag even on a
// 400-page book); ~0.15 s after the last one the real zoom is set, anchored on
// the same spot of the same page, so nothing jumps, and the pages sharpen.
function zoomGesture(target, x, y) {
  if (!gesture) {
    const r = viewerEl.getBoundingClientRect();
    gesture = { from: scale, to: scale, spot: spotAt(x, y), timer: 0 };
    wanted.clear();
    drawn.forEach((p) => { p.renderTask?.cancel(); p.renderTask = null; p.rendered = false; });
    viewerEl.style.transformOrigin = `${x - r.left}px ${y - r.top}px`;
    viewerEl.style.willChange = "transform";
    // The stretched picture mustn't flash a sideways scroll bar (owner,
    // 2026-12-09): if the pages fit across now, nothing scrolls sideways
    // until the zoom is set; then the bar shows only if they really overflow.
    if (document.documentElement.scrollWidth <= document.documentElement.clientWidth) document.documentElement.classList.add("zoom-clip");
  }
  gesture.to = clampScale(target);
  viewerEl.style.transform = `scale(${gesture.to / gesture.from})`;
  zoomLabel.value = `${pct(gesture.to)}%`;
  statusZoom(gesture.to);
  clearTimeout(gesture.timer);
  gesture.timer = setTimeout(endGesture, 90);   // a trackpad sends a step every ~16 ms
}
function endGesture() {
  const g = gesture;
  gesture = null;
  viewerEl.style.transform = "";
  viewerEl.style.transformOrigin = "";
  viewerEl.style.willChange = "";
  document.documentElement.classList.remove("zoom-clip");
  if (Math.abs(g.to - scale) < 0.0005) { kickVisible(); updateZoomUi(); return; }
  setScale(g.to, { spot: g.spot });
}
addEventListener("wheel", (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();               // no Chrome page zoom
  if (!pdfDoc) return;
  // A mouse notch: lines/pages, or a whole number of 20+ px. A pinch: small or fractional.
  const notch = e.deltaMode !== 0 || (Math.abs(e.deltaY) >= 20 && Number.isInteger(e.deltaY));
  const from = gesture?.to ?? scale;
  const to = notch ? stepFrom(from, e.deltaY < 0 ? 1 : -1) : from * Math.exp(-e.deltaY * 0.01);
  zoomGesture(to, e.clientX, e.clientY);
}, { passive: false });
// Touch-screen pinch (two fingers): Chrome's own pinch is switched off by
// touch-action in pdfreader.css, so the pages zoom here, the same way a
// trackpad pinch does, around the point between the fingers.
let touchPinch = null;
const fingerGap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
const fingerMid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
addEventListener("touchstart", (e) => {
  if (e.touches.length === 2 && pdfDoc) touchPinch = { d: fingerGap(e.touches) || 1, from: gesture?.to ?? scale };
}, { passive: true });
addEventListener("touchmove", (e) => {
  if (!touchPinch || e.touches.length !== 2) return;
  const m = fingerMid(e.touches);
  zoomGesture(touchPinch.from * fingerGap(e.touches) / touchPinch.d, m.x, m.y);
}, { passive: true });
addEventListener("touchend", (e) => { if (e.touches.length < 2) touchPinch = null; }, { passive: true });
addEventListener("touchcancel", () => { touchPinch = null; }, { passive: true });
function stepFrom(s, dir) {
  if (dir > 0) return ZOOM_STEPS.find((z) => z > s * 1.01) ?? MAX_SCALE;
  return [...ZOOM_STEPS].reverse().find((z) => z < s / 1.01) ?? MIN_SCALE;
}

// ---------------------------------------------------------------------------
// Start screen
// ---------------------------------------------------------------------------

async function showStartScreen() {
  startScreen.hidden = false;
  pageControls.hidden = true;
  await renderRecent();
}

// Slides opened before live in the slides reader's own store; list them
// here too (only if that database exists: opening a missing one would
// create it without its store).
async function slidesStore(fn, dbName = "lazynotes-slides") {
  const names = (await indexedDB.databases().catch(() => [])).map((d) => d.name);
  if (!names.includes(dbName)) return null;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("files")) { db.close(); resolve(null); return; }
      const r = fn(db.transaction("files", "readwrite").objectStore("files"));
      r.onsuccess = () => { db.close(); resolve(r.result); };
      r.onerror = () => { db.close(); reject(r.error); };
    };
  });
}

async function renderRecent() {
  const list = $("recent-list");
  const pdfs   = (await listLocalFiles().catch(() => [])).map((f) => ({ ...f, kind: "pdf" }));
  const slides = ((await slidesStore((s) => s.getAll()).catch(() => null)) || []).map((f) => ({ ...f, kind: "pptx" }));
  const words  = ((await slidesStore((s) => s.getAll(), "lazynotes-docs").catch(() => null)) || []).map((f) => ({ ...f, kind: "docx" }));
  const books  = ((await slidesStore((s) => s.getAll(), "lazynotes-books").catch(() => null)) || []).map((f) => ({ ...f, kind: "epub" }));
  const files  = [...pdfs, ...slides, ...words, ...books].sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0));
  $("recent").hidden = files.length === 0;
  list.innerHTML = "";

  files.forEach((f) => {
    const row = document.createElement("div");
    row.className = "recent-row";

    const tag = document.createElement("span");
    tag.className = `recent-kind ${f.kind}`;
    tag.textContent = OTHER_READERS[f.kind]?.tag ?? "PDF";

    const name = document.createElement("span");
    name.className = "recent-name";
    name.textContent = f.name;

    const meta = document.createElement("span");
    meta.className = "recent-meta";
    meta.textContent = new Date(f.openedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });

    const remove = async () => {
      if (OTHER_READERS[f.kind]) await slidesStore((s) => s.delete(f.id), OTHER_READERS[f.kind].db).catch(() => {});
      else await deleteLocalFile(f.id);
      renderRecent();
    };

    // One quiet "⋯" per row (shown on hover, like Drive / Notion / Dropbox)
    // holds Rename and Remove. Right-click the row opens the same menu; F2
    // renames the row under the pointer or with focus.
    const more = document.createElement("button");
    more.className = "recent-more";
    more.textContent = "⋯";
    more.title = "More: rename, remove";
    more.setAttribute("aria-haspopup", "menu");
    more.addEventListener("click", (e) => { e.stopPropagation(); openRowMenu(row, more, { rename: () => startRename(f, name), remove }); });
    row.addEventListener("contextmenu", (e) => { e.preventDefault(); openRowMenu(row, more, { rename: () => startRename(f, name), remove }); });
    row.tabIndex = 0;
    row.addEventListener("keydown", (e) => {
      if (e.target !== row) return;
      if (e.key === "F2") { e.preventDefault(); startRename(f, name); }
      else if (e.key === "Enter") { e.preventDefault(); row.click(); }
    });
    row._rename = () => startRename(f, name);

    row.append(tag, name, meta, more);
    row.addEventListener("click", () => {
      if (OTHER_READERS[f.kind]) { location.href = `${OTHER_READERS[f.kind].page}?local=${encodeURIComponent(f.id)}`; return; }
      history.replaceState(null, "", `?local=${encodeURIComponent(f.id)}`);
      openLocalRecord(f);
    });
    list.appendChild(row);
  });
}

// Small menu under a row's "⋯": Rename, Remove from recent files.
function openRowMenu(row, anchor, { rename, remove }) {
  document.querySelector(".recent-menu")?.remove();
  const menu = document.createElement("div");
  menu.className = "recent-menu";
  menu.setAttribute("role", "menu");
  const item = (label, hint, fn, cls = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `recent-menu-item ${cls}`;
    b.setAttribute("role", "menuitem");
    b.innerHTML = `<span></span><kbd></kbd>`;
    b.firstChild.textContent = label;
    b.lastChild.textContent = hint;
    b.addEventListener("click", (e) => { e.stopPropagation(); close(); fn(); });
    return b;
  };
  menu.append(item("Rename", "F2", rename), item("Remove from recent", "", remove, "danger"));
  const close = () => { menu.remove(); row.classList.remove("menu-open"); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc, true); };
  const away = (e) => { if (!menu.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); anchor.focus(); } };
  row.classList.add("menu-open");
  row.appendChild(menu);
  menu.addEventListener("click", (e) => e.stopPropagation());
  setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc, true); });
  menu.querySelector("button").focus();
}

// F2 over a row (the one under the pointer) renames it, as in Explorer / VS Code.
document.addEventListener("keydown", (e) => {
  if (e.key !== "F2" || /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
  const row = document.querySelector(".recent-row:hover");
  if (row?._rename) { e.preventDefault(); row._rename(); }
});

// ── Rename a stored file ──────────────────────────────────────────────────────
// Only the name Q-notes shows changes: the file keeps its id, so its notes,
// page and course stay with it. Saved notes keep the title they were saved
// with. The extension stays as it was.
function startRename(f, nameEl) {
  const ext = (f.name.match(/\.(pdf|pptx|docx|epub)$/i) || [""])[0];
  const input = document.createElement("input");
  input.className = "recent-name-edit";
  input.value = ext ? f.name.slice(0, -ext.length) : f.name;
  input.setAttribute("aria-label", "New name");
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const typed = input.value.replace(/\s+/g, " ").trim();
    const next = typed ? typed + (ext && !typed.toLowerCase().endsWith(ext.toLowerCase()) ? ext : "") : "";
    if (save && next && next !== f.name) await renameStoredFile(f, next).catch(() => {});
    renderRecent();
  };
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
}

async function renameStoredFile(f, newName) {
  const kind = OTHER_READERS[f.kind] ? f.kind : "pdf";
  const put = (s) => s.get(f.id).onsuccess = (ev) => {
    const rec = ev.target.result;
    if (rec) s.put({ ...rec, origName: rec.origName || rec.name, name: newName });
  };
  if (kind === "pdf") await dbRun("readwrite", put);
  else await slidesStore((s) => { put(s); return s.count(); }, OTHER_READERS[kind].db);
  // Continue reading / course documents show the name kept in lnDocs.
  const page = kind === "pdf" ? "/pdfreader.html" : `/${OTHER_READERS[kind].page}`;
  const { lnDocs = {} } = await chrome.storage.local.get("lnDocs");
  let changed = false;
  for (const [k, d] of Object.entries(lnDocs)) {
    const [path, q = ""] = k.split("?");
    if (path === page && new URLSearchParams(q).get("local") === f.id) { d.name = newName; changed = true; }
  }
  if (changed) await chrome.storage.local.set({ lnDocs });
}

$("open-btn").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  openPickedFile(fileInput.files[0]);
  fileInput.value = "";
});

urlForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const url = urlInput.value.trim();
  if (!url) return;
  const path = url.split(/[?#]/)[0];
  if (/\.pptx$/i.test(path)) { location.href = `pptxreader.html?url=${encodeURIComponent(url)}`; return; }
  if (/\.docx$/i.test(path)) { location.href = `docxreader.html?url=${encodeURIComponent(url)}`; return; }
  if (/\.epub$/i.test(path)) { location.href = `epubreader.html?url=${encodeURIComponent(url)}`; return; }
  if (/\.doc$/i.test(path)) {
    showMessage("Old .doc files can't be read: open it in Word or Google Docs and save as .docx or PDF.", true);
    return;
  }
  history.replaceState(null, "", `?url=${encodeURIComponent(url)}`);
  openFromUrl(url);
});

// Drop a PDF anywhere on the page.
["dragenter", "dragover"].forEach((type) =>
  document.addEventListener(type, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
    e.preventDefault();
    dropZone.classList.add("dragging");
  })
);
["dragleave", "drop"].forEach((type) =>
  document.addEventListener(type, () => dropZone.classList.remove("dragging"))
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

// ── Loading screen: shown while a PDF downloads / opens, until its first page
// is on screen. Only appears if that takes more than a moment. ──
const loadingEl = document.createElement("div");
loadingEl.id = "loading";
loadingEl.hidden = true;
loadingEl.innerHTML = '<div class="ld-card"><div class="ld-spin" aria-hidden="true"></div><div class="ld-name"></div><div class="ld-what"></div><div class="ld-bar"><i></i></div></div>';
document.body.appendChild(loadingEl);
let loadingTimer = null;
function showLoading(name, what) {
  hideMessage();
  loadingEl.querySelector(".ld-name").textContent = name || "";
  loadingEl.querySelector(".ld-what").textContent = what || "";
  loadingEl.querySelector(".ld-bar").hidden = true;
  clearTimeout(loadingTimer);
  if (loadingEl.hidden) loadingTimer = setTimeout(() => { loadingEl.hidden = false; }, 250);
}
function loadingProgress(frac, what) {
  const bar = loadingEl.querySelector(".ld-bar");
  bar.hidden = false;
  bar.firstChild.style.width = `${Math.round(Math.min(1, frac) * 100)}%`;
  if (what) loadingEl.querySelector(".ld-what").textContent = what;
}
function hideLoading() { clearTimeout(loadingTimer); loadingEl.hidden = true; }
const loaded = hideLoading;   // the first page is on screen

function showMessage(text, isError = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle("error", isError);
  messageEl.hidden = false;
}

function hideMessage() {
  messageEl.hidden = true;
}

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
  if (area !== "local") return;
  if (changes.highlighterActive || changes.activeCourse || changes.activeTopic) {
    updateHighlighterStatus();
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

// The AI chat asks for a picture of a page (background/bg_ai.js AI_PAGE_PICTURE),
// so a figure the text layer can't carry (a circuit, a graph) can be shown to it.
// Cut from the page's own canvas, shrunk to 1600px wide. Non-async on purpose.
chrome.runtime.onMessage.addListener((m, _sender, sendResponse) => {
  // The page as the PDF itself encodes it (writing with places, lines, shapes), as text for the AI.
  if (m?.type === "LN_PAGE_RAW") {
    const want = [...new Set((Array.isArray(m.pages) ? m.pages : [m.page]).map((n) => Math.floor(Number(n))).filter((n) => n >= 1))].slice(0, 12);
    const have = want.filter((n) => pdfDoc && n <= pdfDoc.numPages);
    if (!have.length) { sendResponse({ ok: false, reason: `Page ${want[0] || "?"} isn't in the reader.` }); return false; }
    Promise.all(have.map(async (n) => rawPage(pages[n - 1]?.page || await pdfDoc.getPage(n), pdfjsLib.OPS, { rotation, number: n })))
      .then((texts) => sendResponse({ ok: true, pages: have, text: texts.join("\n\n"), missing: want.filter((n) => !have.includes(n)) }))
      .catch(() => sendResponse({ ok: false, reason: "Couldn't read the page's own data." }));
    return true;
  }
  if (m?.type !== "LN_PAGE_PICTURE") return false;
  const n = Math.max(1, Number(m.page) || 1);
  if (!pdfDoc || n > pdfDoc.numPages) { sendResponse({ ok: false, reason: `Page ${n} isn't in the reader.` }); return false; }
  const pagePromise = pages[n - 1]?.page ? Promise.resolve(pages[n - 1].page) : pdfDoc.getPage(n);   // another section's page: loaded for this
  pagePromise.then((page) => {
  const pg = { page };
  // Drawn again, offscreen, about 1600px wide whatever the zoom: copying the on-screen
  // canvas gave a 330px picture in a narrow window, too small to read a resistor's value.
  const base = pg.page.getViewport({ scale: 1, rotation });
  const viewport = pg.page.getViewport({ scale: Math.min(4, Math.max(1, 1600 / base.width)), rotation });
  const out = document.createElement("canvas");
  out.width = Math.floor(viewport.width); out.height = Math.floor(viewport.height);
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, out.width, out.height);
  pg.page.render({ canvasContext: ctx, viewport }).promise
    .then(() => sendResponse({ ok: true, dataUrl: out.toDataURL("image/jpeg", 0.88), page: n }))
    .catch(() => sendResponse({ ok: false, reason: "Couldn't draw that page as a picture." }));
  }).catch(() => sendResponse({ ok: false, reason: "Couldn't draw that page as a picture." }));
  return true;   // answered later, but this listener itself is not async
});

async function boot() {
  updateHighlighterStatus();

  const params = new URLSearchParams(location.search);
  const url    = params.get("url");
  const local  = params.get("local");
  const msg    = params.get("msg");   // handed over by the slides reader
  if (msg) {
    history.replaceState(null, "", location.pathname);
    showMessage(msg, true);
  }

  if (url) {
    await openFromUrl(url);
  } else if (local) {
    let record = await getLocalFile(local).catch(() => null);
    if (!record) {   // not in this copy (its folder moved, a new computer): readers/find-file.js
      showMessage("Looking for this file…");
      const found = await LnFindFile.recover("pdf", local).catch(() => null);
      hideMessage();
      if (found) record = await saveLocalFile(found, local);
    }
    if (record) {
      await openLocalRecord(record);
    } else {
      await showStartScreen();
      LnFindFile.ask({ kind: "pdf", id: local, onFile: async (file) => openLocalRecord(await saveLocalFile(file, local)) });
    }
  } else {
    await showStartScreen();
  }
}

boot();

// A note's link to this same PDF (side panel reuses the open tab): only the
// #page changes, so jump there.
window.addEventListener("hashchange", () => { if (pdfDoc) goToPage(initialPageFromHash()); });


// ---------------------------------------------------------------------------
// Snip: save a figure (diagram, equation, table picture) as a note. Snip
// (or S) → drag a box over a page → caption pop-up (figure-save.js). The
// picture is cut from the page's own canvas at full resolution. Esc or Snip
// again leaves; so does saving.
// ---------------------------------------------------------------------------

const snipBtn = document.getElementById("snip-btn");
let snipping = false;
let snipStart = null;   // { x, y, pageEl }
let snipBox = null;
let snipToAi = false;   // Shift+S: the box goes straight to the AI (no caption pop-up)

function setSnipping(on, { ai = false } = {}) {
  snipping = on && !!pdfDoc;
  snipToAi = snipping && ai;
  document.body.classList.toggle("snipping", snipping);
  document.body.classList.toggle("snipping-ai", snipToAi);
  snipBtn.setAttribute("aria-pressed", String(snipping));
  if (snipping) getSelection()?.removeAllRanges();
  if (!snipping) { snipBox?.remove(); snipBox = null; snipStart = null; }
}
snipBtn.addEventListener("click", () => setSnipping(!snipping));
new MutationObserver(() => { snipBtn.hidden = !pdfDoc; }).observe(document.getElementById("page-controls"), { attributes: true });

viewerEl.addEventListener("mousedown", (e) => {
  if (!snipping || e.button !== 0) return;
  const pageEl = e.target.closest(".page");
  if (!pageEl?.querySelector("canvas")) return;
  e.preventDefault();
  e.stopPropagation();
  snipStart = { x: e.clientX, y: e.clientY, pageEl };
  snipBox = document.createElement("div");
  snipBox.className = "snip-box";
  document.body.appendChild(snipBox);
  drawSnip(e);
}, true);

function snipRect(e) {
  // Kept inside the page the drag started on.
  const pr = snipStart.pageEl.querySelector("canvas").getBoundingClientRect();
  const cx = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const x1 = cx(Math.min(snipStart.x, e.clientX), pr.left, pr.right), x2 = cx(Math.max(snipStart.x, e.clientX), pr.left, pr.right);
  const y1 = cx(Math.min(snipStart.y, e.clientY), pr.top, pr.bottom), y2 = cx(Math.max(snipStart.y, e.clientY), pr.top, pr.bottom);
  return { left: x1, top: y1, right: x2, bottom: y2, width: x2 - x1, height: y2 - y1, page: pr };
}

function drawSnip(e) {
  const r = snipRect(e);
  Object.assign(snipBox.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
}

addEventListener("mousemove", (e) => { if (snipStart) drawSnip(e); });
addEventListener("mouseup", (e) => {
  if (!snipStart) return;
  e.preventDefault();
  e.stopPropagation();
  const r = snipRect(e);
  const pageEl = snipStart.pageEl;
  snipStart = null;
  if (r.width < 12 || r.height < 12) { snipBox?.remove(); snipBox = null; return; }   // a click, not a box
  const canvas = pageEl.querySelector("canvas");
  const k = canvas.width / r.page.width;   // canvas pixels per screen pixel (zoom × screen density)
  const dataUrl = LazyFigure.fromCanvas(canvas,
    Math.round((r.left - r.page.left) * k), Math.round((r.top - r.page.top) * k),
    Math.round(r.width * k), Math.round(r.height * k));
  const page = Number(pageEl.dataset.page);
  const toAi = async () => {
    const sharp = await sharpSnip(pageEl, r).catch(() => null);
    return globalThis.LazyNotesPanelAi?.({ dataUrl: sharp || dataUrl, page });
  };
  if (snipToAi && globalThis.LazyNotesPanelAi) { setSnipping(false); toAi(); return; }
  LazyFigure.ask({
    dataUrl, rect: r, el: pageEl, page,
    onAsk: globalThis.LazyNotesPanelAi ? toAi : null,
    onDone: () => setSnipping(false)
  });
}, true);

// The snip as the AI gets it: cut from the page drawn ~1600px wide (like
// "This page as picture"), so a snip taken at low zoom is still sharp enough
// to read a resistor's value; the on-screen canvas when it's already sharper.
// At most 1600px on its long side: a picture costs the AI by its size.
async function sharpSnip(pageEl, r) {
  const canvas = pageEl.querySelector("canvas");
  const fx = (r.left - r.page.left) / r.page.width, fy = (r.top - r.page.top) / r.page.height;
  const fw = r.width / r.page.width, fh = r.height / r.page.height;
  let src = canvas;
  if (canvas.width < 1600) {
    const n = Number(pageEl.dataset.page);
    const page = pages[n - 1]?.page || await pdfDoc.getPage(n);
    const base = page.getViewport({ scale: 1, rotation });
    const viewport = page.getViewport({ scale: Math.min(4, Math.max(1, 1600 / base.width)), rotation });
    const out = document.createElement("canvas");
    out.width = Math.floor(viewport.width); out.height = Math.floor(viewport.height);
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, out.width, out.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    if (out.width > canvas.width) src = out;
  }
  const sx = Math.round(fx * src.width), sy = Math.round(fy * src.height);
  const sw = Math.max(1, Math.round(fw * src.width)), sh = Math.max(1, Math.round(fh * src.height));
  const k = Math.min(1, 1600 / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.9);
}

addEventListener("keydown", (e) => {
  if (e.key === "Escape" && snipping && !document.querySelector(".lnf-pop")) setSnipping(false);
});
