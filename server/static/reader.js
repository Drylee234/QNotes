// Q-notes phone — a PDF reader with the AI at the bottom.
//
// Phones have little room, so the AI is one line at the bottom ("Ask about
// page 3", + and send) while you read. Asking something (or tapping the handle)
// raises it to half the screen: the page stays readable above it. Drag the
// handle up for a full-screen chat, or down to make it one line again.
// Select words on the page → "✨ Explain" / "Ask" ask about just those words.
//
// The chat is the extension's own (shared/ai-chat.js) with a host that reads
// this PDF: This page (default: what you're looking at), Document, Several
// pages, Page as picture, the page's raw data; Summarise / Quiz me /
// Mnemonics / Find topics. Same wording as the extension (shared/ai-jobs.js,
// shared/ai-chat-prompt.js) and the same way of cutting the text into pages
// (readers/doc-words.js, background/bg_ai.js documentText).
//
// Pinch to zoom: the pages stretch under your fingers and are drawn sharp
// again when you let go (nothing is laid out again mid-pinch, so it doesn't
// shake). The page you were on is remembered per document (ln-read-pos).
//
// You read the whole PDF as one, page after page. Every page gets an empty box
// at once (sized like the first, corrected in the background), and pages are
// drawn when near the screen, the one you're on first, so a 900-page textbook
// opens as fast as a handout. Under the title, the chapter you're in (from the
// PDF's own outline, shared/pdf-chapters.js), and each chapter's name sits in
// the gap above its first page, like ReadEra.

import * as pdfjsLib from "/lib/pdfjs/pdf.min.mjs";
import { rawPage } from "/shared/pdf-raw.js";
import { pdfChapters, chapterAt, chapterStarts } from "/shared/pdf-chapters.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = "/lib/pdfjs/pdf.worker.min.mjs";
const PDF_OPTIONS = { cMapUrl: "/lib/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/lib/pdfjs/standard_fonts/", isEvalSupported: false };
const GAP = 8, MAX_ZOOM = 4, MAX_PAGES_TEXT = 400, CAP = 1500000, DOC_LIMIT = 240000;
const POS_KEY = "ln-read-pos";

// Same join as readers/doc-words.js: "mitochon-\ndrion" → "mitochondrion".
function joinBroken(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, ""));
  if (lines.length < 2) return lines.join("");
  const out = [];
  lines.forEach((raw) => {
    if (!raw.trim()) { out.push(""); return; }
    const l = raw.trim();
    const prev = out[out.length - 1];
    const startsPoint = /^\s*(?:[-*•▪◦·‣]|\(?\d{1,2}[.)]|[a-z][.)]|[ivxIVX]{1,4}[.)])\s+/.test(raw);
    if (prev && !startsPoint && !/[.!?:;]["')\]]?$/.test(prev) && prev.length > 25) {
      out[out.length - 1] = /[A-Za-z]-$/.test(prev) && /^[a-z]/.test(l) ? prev.slice(0, -1) + l : `${prev} ${l}`;
    } else out.push(l);
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

/**
 * openReader({ root, data, title, id, course, topic, api, onBack, onOther, onFile, placeOf, onSave })
 *   onSave  (writing on: the PC app) ({ text, page, type, course, topic }) → message: selected words
 *           → "＋ Note"; Enter saves them as a Plain note, a type's letter (H Header, S Sub topic, D Definition, F Formula, L List point, I Important, U Summary, E List head, N Plain) or its old number (1-8) as that type
 *   onFile  (a PDF from this phone) ⋯ menu › File under a course…; placeOf() names where it is
 *   data   ArrayBuffer of the PDF
 *   api    { aiPost(body), offlineAnswer(task, text, extra, why), models(), store: {get,set}, notesText(topic), topicObj }
 * → { close() }
 */
export async function openReader({ root, data, title, id, course = "", topic = "", api, onBack, onOther, onFile, placeOf, onSave }) {
  root.replaceChildren();
  const wrap = el("div", "rd");
  wrap.innerHTML = `
    <div class="rd-bar">
      <button type="button" class="rd-btn rd-back" aria-label="Back">‹</button>
      <div class="rd-tt"><div class="rd-title"></div><div class="rd-chap" hidden></div></div>
      <span class="rd-pg" aria-live="polite"></span>
      <button type="button" class="rd-btn rd-more" aria-label="More" aria-expanded="false">⋯</button>
      <div class="rd-menu" hidden><button type="button" class="rd-file" hidden></button><button type="button" class="rd-two" hidden></button><button type="button" class="rd-ailook"></button><button type="button" class="rd-other">Open in another app</button></div>
    </div>
    <div class="rd-scroll"><div class="rd-pages"></div></div>
    <div class="rd-msg"><span class="rd-spin" aria-hidden="true"></span><span class="rd-msg-t">Opening…</span></div>
    <div class="rd-sel" hidden><button type="button" data-sel="save" class="rd-save" hidden title="Save as a note (Enter · a number or letter picks the type: 1 H Header, 2 S Sub topic, 3 D Definition, 4 F Formula, 5 L List point, 6 I Important, 7 U Summary, 8 E List head)">＋ Note <kbd>Enter</kbd></button><button type="button" data-sel="explain">✨ Explain</button><button type="button" data-sel="ask">Ask…</button></div>
    <button type="button" class="ai-fab rd-ai-fab" hidden><span aria-hidden="true">✨</span> Ask AI</button>
    <section class="rd-sheet min" aria-label="Ask AI">
      <div class="rd-handle" role="button" tabindex="0" aria-label="Show more of the AI chat"><span></span></div>
      <div class="rd-chat"></div>
    </section>`;
  root.append(wrap);
  const $ = (c) => wrap.querySelector(c);
  const scroller = $(".rd-scroll"), pagesEl = $(".rd-pages"), msg = $(".rd-msg"), sheet = $(".rd-sheet"), pgEl = $(".rd-pg"), selBar = $(".rd-sel");
  $(".rd-title").textContent = title;
  $(".rd-back").addEventListener("click", () => onBack?.());
  const menu = $(".rd-menu"), more = $(".rd-more");
  more.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; more.setAttribute("aria-expanded", String(!menu.hidden)); });
  $(".rd-other").addEventListener("click", () => { menu.hidden = true; onOther?.(); });
  const fileBtn = $(".rd-file");
  const fileLabel = () => { const at = placeOf?.(); fileBtn.textContent = at ? `Filed under ${at} · change…` : "File under a course…"; };
  if (onFile) { fileBtn.hidden = false; fileLabel(); fileBtn.addEventListener("click", () => { menu.hidden = true; onFile(); }); }
  const closeMenu = (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== more) menu.hidden = true; };
  document.addEventListener("pointerdown", closeMenu, true);

  let doc = null, pages = [], zoom = 1, fitW = 0, current = 1, chat = null, pinch = null;
  const cleanups = [() => document.removeEventListener("pointerdown", closeMenu, true)];

  try {
    doc = await pdfjsLib.getDocument({ data, ...PDF_OPTIONS }).promise;
  } catch (err) {
    msg.classList.add("rd-msg-err");
    msg.textContent = "Couldn't open this PDF. It may be damaged or password-protected. Try ⋯ › Open in another app.";
    return { close() { cleanups.forEach((f) => f()); } };
  }
  msg.querySelector(".rd-msg-t").textContent = `${doc.numPages} page${doc.numPages === 1 ? "" : "s"}…`;

  // ── pages: an empty box each straight away, drawn when near the screen ──
  const total = doc.numPages;
  const pageObj = (n) => (pages[n - 1]?.page ? Promise.resolve(pages[n - 1].page) : doc.getPage(n));
  let startAt = 1;
  try { startAt = Math.min(total, Math.max(1, Number(JSON.parse(api.store.get(POS_KEY) || "{}")[id]) || 1)); } catch (_) {}
  const first = await doc.getPage(startAt);
  const est = first.getViewport({ scale: 1 });
  const frag = document.createDocumentFragment();
  pages = Array.from({ length: total }, (_, i) => {
    const div = el("div", "rd-page");
    div.dataset.n = String(i + 1);
    frag.append(div);
    return { n: i + 1, page: null, w: est.width, h: est.height, div, canvas: null, tl: null, drawnAt: 0, task: null, near: false };
  });
  pagesEl.append(frag);
  pages[startAt - 1].page = first;
  async function loadPage(p) {
    if (!p.page) {
      const pg = await doc.getPage(p.n);
      if (!p.page) {
        p.page = pg;
        const v = pg.getViewport({ scale: 1 });
        if (Math.abs(v.width - p.w) > 0.5 || Math.abs(v.height - p.h) > 0.5) { p.w = v.width; p.h = v.height; sizePage(p); }
      }
    }
    return p.page;
  }
  // Every page's real size, quietly, a few at a time (a page unlike the first gets its box fixed).
  let closed = false;
  cleanups.push(() => { closed = true; });
  (async () => {
    for (let i = 0; i < total && !closed; i += 16) {
      await Promise.all(pages.slice(i, i + 16).map((p) => loadPage(p).catch(() => {})));
      await new Promise((r) => setTimeout(r, 0));
    }
  })();

  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      const p = pages[Number(e.target.dataset.n) - 1];
      if (!p) return;
      p.near = e.isIntersecting;
      if (p.near) want(p); else { queue.delete(p); undraw(p); }
    });
  }, { root: scroller, rootMargin: "120% 0px" });
  cleanups.push(() => io.disconnect());

  function sizePage(p) {
    const w = fitW * zoom;
    p.div.style.width = `${Math.round(w)}px`;
    p.div.style.height = `${Math.round(w * p.h / p.w)}px`;
  }
  // Two page view (like Chrome's PDF viewer): pages side by side, 1–2, 3–4 …
  // Wide windows only (the PC app); ⋯ › Two page view or D; remembered.
  const wideEnough = () => wrap.clientWidth >= 900;
  let two = false;
  try { two = api.store.get("ln-read-two") === "1"; } catch (_) {}
  const twoOn = () => two && wideEnough();
  function layout() {
    const cols = twoOn() ? 2 : 1;
    fitW = Math.max(200, (scroller.clientWidth - (cols + 1) * GAP) / cols);
    pages.forEach(sizePage);
    pagesEl.classList.toggle("rd-two-up", cols === 2);
    pagesEl.style.width = `${Math.round(cols * fitW * zoom + (cols + 1) * GAP)}px`;
  }
  // The page at a y in the scroll area (pages are in order: binary search).
  function indexAt(y) {
    let lo = 0, hi = pages.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pages[m].div.offsetTop <= y) lo = m; else hi = m - 1; }
    while (lo > 0 && pages[lo - 1].div.offsetTop === pages[lo].div.offsetTop) lo--;   // two page view: the left page of the row
    return lo;
  }
  function goTo(n) {
    const p = pages[n - 1] || pages[0];
    scroller.scrollTop = p.div.offsetTop - GAP - (p.div.classList.contains("chapter-start") ? 22 : 0);
    track();
  }

  // ── drawing: nearest the middle of the screen first, one at a time. The old
  // picture (after a zoom) stays, stretched, until the sharp one is ready. ──
  const queue = new Set();
  let busy = false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  function want(p) {
    if (p.drawnAt === (fitW * zoom) / p.w) return;
    queue.add(p);
    pump();
  }
  async function pump() {
    if (busy || pinch) return;
    busy = true;
    while (queue.size && !pinch && !closed) {
      const mid = scroller.scrollTop + visibleH() / 2;
      let best = null, bestD = Infinity;
      for (const p of queue) { const d = Math.abs(p.div.offsetTop + p.div.offsetHeight / 2 - mid); if (d < bestD) { best = p; bestD = d; } }
      queue.delete(best);
      await draw(best);
    }
    busy = false;
  }
  let firstDrawn = false;
  async function draw(p) {
    const page = await loadPage(p).catch(() => null);
    if (!page || !p.near) return;
    const scale = (fitW * zoom) / p.w;
    if (p.drawnAt === scale) return;
    const viewport = page.getViewport({ scale });
    // Very zoomed in: cap the pixels (phones run out of memory past ~16M).
    const k = Math.min(dpr, Math.sqrt(16e6 / (viewport.width * viewport.height)));
    const canvas = el("canvas");
    canvas.width = Math.floor(viewport.width * k);
    canvas.height = Math.floor(viewport.height * k);
    p.task = page.render({ canvasContext: canvas.getContext("2d"), viewport, transform: k !== 1 ? [k, 0, 0, k, 0, 0] : null });
    try {
      await p.task.promise;
      if ((fitW * zoom) / p.w !== scale || !p.near) return;   // zoomed again, or scrolled away
      const tl = el("div", "textLayer");
      p.div.replaceChildren(canvas, tl);
      p.div.classList.add("drawn");
      p.canvas = canvas; p.tl = tl; p.drawnAt = scale;
      if (!firstDrawn) { firstDrawn = true; msg.remove(); }
      p.div.style.setProperty("--scale-factor", String(scale));
      await new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport }).render();
    } catch (err) { /* cancelled */ }
  }
  function undraw(p) {
    p.task?.cancel?.();
    if (!p.canvas) return;
    p.div.replaceChildren();
    p.div.classList.remove("drawn");
    p.canvas = p.tl = null;
    p.drawnAt = 0;
  }
  // After a zoom: keep the pictures (stretched by CSS), hide the text, draw again.
  function redrawNear() {
    pages.forEach((p) => { if (p.drawnAt) { p.drawnAt = -1; p.tl?.replaceChildren(); } });
    const lo = scroller.scrollTop - scroller.clientHeight * 1.2, hi = scroller.scrollTop + scroller.clientHeight * 2.2;
    for (let i = indexAt(Math.max(0, lo)); i < pages.length && pages[i].div.offsetTop < hi; i++) { pages[i].near = true; want(pages[i]); }
  }

  // ── the chapter you're in (under the title) and where each one starts ──
  let chapters = [];
  const chapEl = $(".rd-chap");
  pdfChapters(doc).then((list) => {
    if (closed) return;
    chapters = list;
    for (const [num, c] of chapterStarts(list)) {
      const p = pages[num - 1];
      if (!p) continue;
      p.div.dataset.chapter = c.title;
      p.div.classList.add(c.level ? "part-start" : "chapter-start");
    }
    if (pages[current - 1]?.div.classList.contains("chapter-start")) goTo(current);
    showChapter();
  }).catch(() => {});
  let chapNow = null;
  function showChapter() {
    const at = chapterAt(chapters, current);
    chapEl.hidden = !at;
    if (!at) return;
    const name = at.part ? `${at.chapter.title} › ${at.part.title}` : at.chapter.title;
    if (chapEl.textContent !== name) chapEl.textContent = name;
    if (chapNow && at.chapter !== chapNow) { chapEl.classList.remove("new"); void chapEl.offsetWidth; chapEl.classList.add("new"); }
    chapNow = at.chapter;
  }

  // ── which page you're on (the one at a third of the visible area) ──
  let posT = null;
  const visibleH = () => scroller.clientHeight - (sheet.classList.contains("min") ? 0 : sheet.offsetHeight);
  function track() {
    const n = pages[indexAt(scroller.scrollTop + visibleH() * 0.35)]?.n || 1;
    if (n !== current) { current = n; clearTimeout(posT); posT = setTimeout(() => { savePos(); chat?.refresh(); }, 300); showChapter(); }
    pgEl.textContent = `${current} / ${total}`;
  }
  const savePos = () => { try { const all = JSON.parse(api.store.get(POS_KEY) || "{}"); all[id] = current; const ks = Object.keys(all); if (ks.length > 80) delete all[ks[0]]; api.store.set(POS_KEY, JSON.stringify(all)); } catch (_) {} };
  let raf = 0;
  scroller.addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; track(); }); }, { passive: true });
  layout();
  pages.forEach((p) => io.observe(p.div));
  if (startAt > 1) goTo(startAt);
  track();

  // ── zoom. A spot in the document = a page and where in it (0–1 across, 0–1
  // down), so it stays under your fingers whatever the gaps between pages. ──
  function spotAt(mx, my) {
    const x = scroller.scrollLeft + mx, y = scroller.scrollTop + my;
    let p = pages[indexAt(y)];
    const right = pages[p.n];   // two page view: the page of the row under the pointer
    if (right && right.div.offsetTop === p.div.offsetTop && x >= right.div.offsetLeft) p = right;
    return { p, fx: (x - p.div.offsetLeft) / p.div.offsetWidth, fy: (y - p.div.offsetTop) / p.div.offsetHeight };
  }
  function setZoom(z, spot, mx, my) {
    z = Math.min(MAX_ZOOM, Math.max(1, z));
    if (Math.abs(z - zoom) < 0.001) return;
    zoom = z;
    layout();
    scroller.scrollLeft = spot.p.div.offsetLeft + spot.fx * spot.p.div.offsetWidth - mx;
    scroller.scrollTop = spot.p.div.offsetTop + spot.fy * spot.p.div.offsetHeight - my;
    redrawNear();
  }
  // Pinch: only a CSS stretch while the fingers move; laid out and drawn once, at the end.
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const midOf = (t, r) => ({ x: (t[0].clientX + t[1].clientX) / 2 - r.left, y: (t[0].clientY + t[1].clientY) / 2 - r.top });
  scroller.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 2) return;
    const r = scroller.getBoundingClientRect(), m = midOf(e.touches, r);
    pinch = { d0: dist(e.touches), m0: m, m, k: 1, ox: scroller.scrollLeft + m.x, oy: scroller.scrollTop + m.y, spot: spotAt(m.x, m.y) };
    pagesEl.style.transformOrigin = `${pinch.ox - pagesEl.offsetLeft}px ${pinch.oy - pagesEl.offsetTop}px`;
    pagesEl.style.willChange = "transform";
    wrap.classList.add("rd-pinching");
  }, { passive: true });
  scroller.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const m = midOf(e.touches, scroller.getBoundingClientRect());
    pinch.k = Math.min(MAX_ZOOM, Math.max(1, zoom * dist(e.touches) / pinch.d0)) / zoom;
    pinch.m = m;
    pagesEl.style.transform = `translate(${m.x - pinch.m0.x}px, ${m.y - pinch.m0.y}px) scale(${pinch.k})`;
  }, { passive: false });
  const endPinch = (e) => {
    if (!pinch || e.touches.length >= 2) return;
    const { k, spot, m } = pinch;
    pinch = null;
    pagesEl.style.transform = pagesEl.style.transformOrigin = pagesEl.style.willChange = "";
    wrap.classList.remove("rd-pinching");
    if (Math.abs(k - 1) > 0.01) setZoom(zoom * k, spot, m.x, m.y); else pump();
  };
  scroller.addEventListener("touchend", endPinch);
  scroller.addEventListener("touchcancel", endPinch);
  // Double-tap: back to fit-to-width (or 2× where you tapped).
  let lastTap = 0;
  scroller.addEventListener("click", (e) => {
    if (getSelection()?.toString()) return;
    const now = Date.now();
    if (now - lastTap < 300) {
      const r = scroller.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      setZoom(zoom > 1.05 ? 1 : 2, spotAt(mx, my), mx, my);
      lastTap = 0;
    } else lastTap = now;
  });
  const onResize = () => {   // phone turned: same zoom, same place in the document
    const spot = spotAt(0, 0);
    layout();
    scroller.scrollTop = spot.p.div.offsetTop + spot.fy * spot.p.div.offsetHeight;
    redrawNear();
  };
  let rT = null;
  let laidW = scroller.clientWidth;
  const resized = () => { clearTimeout(rT); rT = setTimeout(() => { if (Math.abs(scroller.clientWidth - laidW) > 2) { laidW = scroller.clientWidth; onResize(); } }, 150); };
  const twoBtn = $(".rd-two");
  const twoLabel = () => { twoBtn.hidden = !wideEnough(); twoBtn.textContent = `Two page view: ${two ? "on" : "off"} (D)`; };
  const setTwo = (on) => {
    two = on;
    try { api.store.set("ln-read-two", two ? "1" : "0"); } catch (_) {}
    const at = current;
    layout();
    goTo(at);
    redrawNear();
    twoLabel();
  };
  twoLabel();
  more.addEventListener("click", twoLabel);
  twoBtn.addEventListener("click", () => { menu.hidden = true; setTwo(!two); });
  const twoKey = (e) => {
    if (onSave && !selBar.hidden) return;   // words picked: D saves them as a Definition
    if (!wideEnough() || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.target.matches?.("input, textarea, [contenteditable]")) return;
    if (e.key === "d" || e.key === "D") { e.preventDefault(); setTwo(!two); }
  };
  document.addEventListener("keydown", twoKey);
  cleanups.push(() => document.removeEventListener("keydown", twoKey));
  window.addEventListener("resize", resized);
  cleanups.push(() => window.removeEventListener("resize", resized));

  // ── the document's text, the way the extension cuts it ──
  const textCache = new Map();
  async function pageText(n) {
    if (!textCache.has(n)) {
      textCache.set(n, (async () => {
        try {
          const tc = await (await pageObj(n)).getTextContent();
          return joinBroken(tc.items.map((it) => (it.hasEOL ? it.str + "\n" : it.str + " ")).join("").replace(/[ \t]+\n/g, "\n").trim());
        } catch (_) { return ""; }
      })());
    }
    return textCache.get(n);
  }
  async function allText() {
    const n = Math.min(total, MAX_PAGES_TEXT);
    const all = await Promise.all(Array.from({ length: n }, (_, i) => pageText(i + 1)));
    const kept = [];
    let used = 0, trimmed = n < total;
    for (const t of all) {
      if (used + t.length <= CAP) { kept.push(t); used += t.length; continue; }
      if (!kept.length) kept.push(t.slice(0, CAP));
      trimmed = true; break;
    }
    return { kept, trimmed };
  }
  const noText = (what) => ({ ok: false, reason: `${what} has no text the AI can read (a scanned page or a picture). Use + › Page as picture instead.` });
  async function documentText({ scope = "all", page = 1, list = [] } = {}) {
    if (scope === "range") {
      const want = [...new Set((Array.isArray(list) ? list : []).map((n) => Math.floor(Number(n))).filter((n) => n >= 1))].sort((a, b) => a - b).slice(0, 60);
      const have = want.filter((n) => n <= total);
      if (!have.length) return { ok: false, reason: `Those pages aren't in this document (it has ${total}).` };
      const texts = await Promise.all(have.map(pageText));
      if (!texts.some((t) => t.trim())) return noText("Those pages");
      return { ok: true, text: have.map((n, i) => `[Page ${n}]\n${texts[i]}`).join("\n\n"), note: "" };
    }
    if (scope === "page") {
      const n = Math.min(total, Math.max(1, Number(page) || 1));
      const t = await pageText(n);
      if (!t.trim()) return noText(`Page ${n}`);
      return { ok: true, text: total > 1 ? `[Page ${n}]\n${t}` : t, note: "" };
    }
    const { kept, trimmed } = await allText();
    if (!kept.some((t) => t.trim())) return noText("This document");
    const note = trimmed ? `This document is too big to send all of it, so this is pages 1–${kept.length} of ${total}.` : "";
    return { ok: true, text: kept.length > 1 ? kept.map((t, i) => `[Page ${i + 1}]\n${t}`).join("\n\n") : kept.join("\n\n"), note };
  }
  async function pagePicture(n) {
    if (n > total) return { ok: false, reason: `Page ${n} isn't in this document.` };
    const p = { page: await pageObj(n) };
    const base = p.page.getViewport({ scale: 1 });
    const viewport = p.page.getViewport({ scale: Math.min(4, Math.max(1, 1600 / base.width)) });
    const c = document.createElement("canvas");
    c.width = Math.floor(viewport.width); c.height = Math.floor(viewport.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    try { await p.page.render({ canvasContext: ctx, viewport }).promise; return { ok: true, dataUrl: c.toDataURL("image/jpeg", 0.88), page: n }; }
    catch (_) { return { ok: false, reason: "Couldn't draw that page as a picture." }; }
  }
  const OFFLINE_WHY = "You're offline, so this is the offline helper (no AI).";
  const PIC = /^data:image\/(png|jpeg|webp|gif);base64,/;

  // ── the AI chat at the bottom ──
  const host = {
    ...api.baseHost,
    docs: true, camera: true, addTopics: false, threadByDoc: true, startScope: "page",
    hello: "Ask about the page you're on. + adds the whole document, several pages, a picture of the page, or a photo.",
    sources: async () => ({ course, topicName: topic, topic: api.topicObj || null, doc: { title, totalPages: total }, page: current }),
    onAsk: () => { if (state === "min") setState("half"); },
    async send(m) {
      if (m.type === "AI_MODELS") return api.models();
      if (m.type === "AI_PAGE_PICTURE") return pagePicture(Math.max(1, Number(m.page) || current));
      if (m.type === "AI_PAGE_RAW") {
        const want = [...new Set((Array.isArray(m.pages) ? m.pages : [m.page]).map((n) => Math.floor(Number(n))).filter((n) => n >= 1 && n <= total))].slice(0, 12);
        if (!want.length) return { ok: false, reason: "Those pages aren't in this document." };
        try {
          const texts = await Promise.all(want.map(async (n) => rawPage(await pageObj(n), pdfjsLib.OPS, { rotation: 0, number: n })));
          return { ok: true, pages: want, text: texts.join("\n\n"), missing: [] };
        } catch (_) { return { ok: false, reason: "Couldn't read the page's own data." }; }
      }
      if (m.type === "AI_CHAT") {
        const question = String(m.question || "").trim();
        if (!question) return { ok: false, reason: "Type a question first." };
        let ctx = String(m.text || "").trim(), note = "";
        if (m.scope === "doc" || m.scope === "page" || m.scope === "range") {
          const d = await documentText({ scope: m.scope === "doc" ? "all" : m.scope, page: m.page, list: m.pages });
          if (!d.ok) return d;
          ctx = d.text; note = d.note;
        }
        const plain = m.scope === "none";
        const images = (Array.isArray(m.images) ? m.images : []).filter((u) => PIC.test(String(u))).slice(0, 8);
        const raw = String(m.raw || "").slice(0, 90000);
        if (!ctx && !plain) return { ok: false, reason: m.scope === "notes" ? "That topic has no notes yet." : "Nothing to read." };
        if (ctx.length > DOC_LIMIT) return { ok: false, reason: "That document is too long to send in one go. Use Page instead." };
        const asked = LnChatPrompt.build({ question, ctx, plain, title: m.title || "", history: m.history, images: images.length, raw });
        const r = await api.aiPost({ system: asked.system, prompt: asked.prompt, max_tokens: asked.maxTokens, prefer: m.prefer || undefined, images: images.length ? images : undefined });
        if (r.offline) {
          if (images.length) return { ok: false, reason: "You're offline, and only the AI can read a picture. Try again when you're online." };
          if (plain) return { ok: false, reason: "You're offline: the AI needs the internet. Attach This page (+) to search it offline instead." };
          return api.offlineAnswer(m.scope === "notes" ? "ask" : "askDoc", ctx, question, [note, OFFLINE_WHY].filter(Boolean).join(" "));
        }
        return note && r.ok ? { ...r, note } : r;
      }
      if (m.type === "AI_RUN") {
        const job = LnAiJobs.TASKS[m.task];
        if (!job) return { ok: false, reason: "That job isn't on the phone yet." };
        let text = String(m.text || "").trim(), note = "";
        const isDoc = /Doc$/.test(m.task);
        if (!text && isDoc) {
          const d = await documentText({ scope: m.scope, page: m.page, list: m.pages });
          if (!d.ok) return d;
          text = d.text; note = d.note;
        }
        if (!text) return { ok: false, reason: "Nothing was sent to work on." };
        if (text.length > (isDoc ? DOC_LIMIT : 60000)) return { ok: false, reason: isDoc ? "That document is too long to send in one go. Use This page, or pick a section." : "That's too much text at once." };
        const r = await api.aiPost({ system: LnAiJobs.SYSTEM, prompt: job.prompt(text, m.extra), max_tokens: job.maxTokens });
        if (r.offline) return api.offlineAnswer(m.task, text, m.extra, [note, OFFLINE_WHY].filter(Boolean).join(" "));
        return note && r.ok ? { ...r, note } : r;
      }
      return { ok: false, reason: "That only works in the extension." };
    }
  };
  chat = LazyAIChat.mount($(".rd-chat"), { host });

  // Sheet: one line ("min") → half the screen → full. Tap the handle or drag it.
  // Or, instead of the one line, an "✨ Ask AI" button in the thumb's reach, as on
  // the home page (⋯ menu switches; ln-read-ai = "button" (default) | "line").
  let state = "min";
  const AI_LOOK = "ln-read-ai";
  let fabMode = true;
  try { fabMode = api.store.get(AI_LOOK) !== "line"; } catch (_) {}
  const fab = $(".rd-ai-fab"), lookBtn = $(".rd-ailook");
  const showLook = () => {
    wrap.classList.toggle("rd-fab", fabMode);
    fab.hidden = !(fabMode && state === "min");
    lookBtn.textContent = fabMode ? "AI as one line at the bottom" : "AI as a button (✨ Ask AI)";
  };
  fab.addEventListener("click", () => { setState("half"); setTimeout(() => wrap.querySelector(".aic-input")?.focus(), 200); });
  lookBtn.addEventListener("click", () => {
    menu.hidden = true;
    fabMode = !fabMode;
    try { api.store.set(AI_LOOK, fabMode ? "button" : "line"); } catch (_) {}
    setState("min");
  });
  const heights = () => ({ half: Math.round(wrap.clientHeight * 0.5), full: wrap.clientHeight - $(".rd-bar").offsetHeight });
  // Room under the last page, so it can be scrolled clear of the chat.
  function roomBelow() {
    const min = fabMode ? fab.offsetHeight + 24 : sheet.offsetHeight;
    pagesEl.style.marginBottom = `${(state === "min" ? min : heights().half) + GAP}px`;
  }
  function setState(s) {
    state = s;
    sheet.classList.toggle("min", s === "min");
    showLook();
    sheet.classList.toggle("full", s === "full");
    sheet.style.height = s === "min" ? "" : `${heights()[s]}px`;
    $(".rd-handle").setAttribute("aria-label", s === "min" ? "Show the AI chat" : "Make the AI chat smaller");
    // Room under the last page, so every page can be scrolled clear of the chat.
    roomBelow();
    requestAnimationFrame(() => { const m = wrap.querySelector(".aic-msgs"); if (m) m.scrollTop = m.scrollHeight; track(); });
  }
  const handle = $(".rd-handle");
  let drag = null;
  handle.addEventListener("pointerdown", (e) => { drag = { y: e.clientY, h: sheet.offsetHeight, moved: false }; handle.setPointerCapture(e.pointerId); });
  handle.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dy = drag.y - e.clientY;
    if (Math.abs(dy) > 6) drag.moved = true;
    if (!drag.moved) return;
    sheet.classList.remove("min"); sheet.classList.add("dragging");
    sheet.style.height = `${Math.max(60, Math.min(heights().full, drag.h + dy))}px`;
  });
  const dropSheet = () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    sheet.classList.remove("dragging");
    if (!moved) { setState(state === "min" ? "half" : "min"); return; }
    const h = sheet.offsetHeight, { half, full } = heights();
    setState(h < half * 0.55 ? "min" : h > (half + full) / 2 ? "full" : "half");
  };
  handle.addEventListener("pointerup", dropSheet);
  handle.addEventListener("pointercancel", dropSheet);
  handle.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setState(state === "min" ? "half" : "min"); } });
  // Typing in the one-line box keeps it one line; the answer raises it (onAsk).
  setTimeout(() => setState("min"), 0);

  // ── select words on the page → Explain / Ask (and ＋ Note when writing) ──
  let picked = "", pickedPage = 0;
  if (onSave) $(".rd-save").hidden = false;
  const onSel = () => {
    clearTimeout(onSel.t);
    onSel.t = setTimeout(() => {
      const sel = getSelection();
      const node = sel?.anchorNode?.nodeType === 1 ? sel.anchorNode : sel?.anchorNode?.parentElement;
      const t = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, " ").trim() : "";
      if (t.length < 2 || !node?.closest?.(".rd-pages")) { selBar.hidden = true; return; }
      picked = t;
      pickedPage = Number(node.closest(".rd-page")?.dataset.n) || current;
      const r = sel.getRangeAt(0).getBoundingClientRect(), w = wrap.getBoundingClientRect();
      selBar.hidden = false;
      // Under the selection, clear of the phone's own copy menu above it.
      const top = Math.min(w.height - sheet.offsetHeight - 52, r.bottom - w.top + 12);
      selBar.style.top = `${Math.max(48, top)}px`;
      selBar.style.left = `${Math.min(w.width - selBar.offsetWidth - 8, Math.max(8, r.left - w.left + r.width / 2 - selBar.offsetWidth / 2))}px`;
    }, 250);
  };
  document.addEventListener("selectionchange", onSel);
  cleanups.push(() => document.removeEventListener("selectionchange", onSel));
  const quote = () => `“${picked.length > 400 ? picked.slice(0, 397) + "…" : picked}”`;
  const TYPES = { "1": "header", "2": "sub topic", "3": "definition", "4": "formula", "5": "list point", "6": "note", "7": "summary", "8": "list head", "0": "generic",
    "h": "header", "s": "sub topic", "d": "definition", "f": "formula", "l": "list point", "i": "note", "u": "summary", "e": "list head", "n": "generic" };
  const saveSel = (type) => {
    const said = onSave({ text: picked, page: pickedPage, type, course, topic });
    getSelection()?.removeAllRanges();
    selBar.hidden = true;
    msgFlash(said);
  };
  const flash = el("div", "rd-flash");
  flash.hidden = true;
  wrap.append(flash);
  function msgFlash(text) {
    if (!text) return;
    flash.textContent = text;
    flash.hidden = false;
    clearTimeout(flash.t);
    flash.t = setTimeout(() => { flash.hidden = true; }, 2600);
  }
  const onKey = (e) => {
    if (!onSave || selBar.hidden || e.ctrlKey || e.metaKey || e.altKey || e.target.matches?.("input, textarea, [contenteditable]")) return;
    if (e.key === "Enter") { e.preventDefault(); saveSel("generic"); }
    else if (e.key.toLowerCase() in TYPES) { e.preventDefault(); saveSel(TYPES[e.key.toLowerCase()]); }
  };
  document.addEventListener("keydown", onKey);
  cleanups.push(() => document.removeEventListener("keydown", onKey));
  selBar.addEventListener("mousedown", (e) => e.preventDefault());   // keep the selection while clicking
  selBar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-sel]");
    if (!b) return;
    if (b.dataset.sel === "save") { saveSel("generic"); return; }
    selBar.hidden = true;
    getSelection()?.removeAllRanges();
    if (b.dataset.sel === "explain") { setState("half"); chat.ask(`Explain this in simple words: ${quote()}`); }
    else { setState("half"); chat.prefill(`About ${quote()}: `); }
  });

  return {
    // Filed under a course while open: the AI now reads that topic's notes too.
    setPlace(c, t, obj) { course = c || ""; topic = t || ""; api.topicObj = obj; if (onFile) fileLabel(); },
    close() {
      savePos();
      cleanups.forEach((f) => f());
      try { doc.destroy(); } catch (_) {}
    }
  };
}
