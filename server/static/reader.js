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
// Pinch to zoom (pages drawn again sharp when you let go). The page you were
// on is remembered per document (ln-read-pos).
//
// A long PDF (a textbook, 120+ pages) opens one section (chapter) at a time,
// from its own outline (shared/pdf-sections.js), so it opens fast: a bar on
// top switches section, "Next section" waits after its last page. ⋯ › Show all
// pages turns it off for every book (ln-read-sections).

import * as pdfjsLib from "/lib/pdfjs/pdf.min.mjs";
import { rawPage } from "/shared/pdf-raw.js";
import { pdfSections, sectionIndexOf, LONG_PDF } from "/shared/pdf-sections.js";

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
 * openReader({ root, data, title, id, course, topic, api, onBack, onOther, onFile, placeOf })
 *   onFile  (a PDF from this phone) ⋯ menu › File under a course…; placeOf() names where it is
 *   data   ArrayBuffer of the PDF
 *   api    { aiPost(body), offlineAnswer(task, text, extra, why), models(), store: {get,set}, notesText(topic), topicObj }
 * → { close() }
 */
export async function openReader({ root, data, title, id, course = "", topic = "", api, onBack, onOther, onFile, placeOf }) {
  root.replaceChildren();
  const wrap = el("div", "rd");
  wrap.innerHTML = `
    <div class="rd-bar">
      <button type="button" class="rd-btn rd-back" aria-label="Back">‹</button>
      <div class="rd-title"></div>
      <span class="rd-pg" aria-live="polite"></span>
      <button type="button" class="rd-btn rd-more" aria-label="More" aria-expanded="false">⋯</button>
      <div class="rd-menu" hidden><button type="button" class="rd-secs" hidden></button><button type="button" class="rd-file" hidden></button><button type="button" class="rd-other">Open in another app</button></div>
    </div>
    <div class="rd-scroll"><div class="rd-sec" hidden></div><div class="rd-pages"></div><div class="rd-sec-end" hidden></div><div class="rd-msg">Opening…</div></div>
    <div class="rd-sel" hidden><button type="button" data-sel="explain">✨ Explain</button><button type="button" data-sel="ask">Ask…</button></div>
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

  let doc = null, pages = [], zoom = 1, fitW = 0, current = 1, chat = null, sheetReady = false;
  const cleanups = [() => document.removeEventListener("pointerdown", closeMenu, true)];

  try {
    doc = await pdfjsLib.getDocument({ data, ...PDF_OPTIONS }).promise;
  } catch (err) {
    msg.textContent = "Couldn't open this PDF. It may be damaged or password-protected. Try ⋯ › Open in another app.";
    return { close() { cleanups.forEach((f) => f()); } };
  }
  msg.remove();

  // ── pages: sized up front, drawn when near the screen ──
  // A long book: only the current section's pages are made (pages = that section).
  const SEC_KEY = "ln-read-sections";
  let sectionsOn = true;
  try { sectionsOn = api.store.get(SEC_KEY) !== "off"; } catch (_) {}
  let sections = sectionsOn ? await pdfSections(doc).catch(() => null) : null, secIdx = 0;
  const total = doc.numPages;
  let byN = new Map();
  const pageObj = (n) => byN.get(n)?.page ? Promise.resolve(byN.get(n).page) : doc.getPage(n);
  const near = new Set();
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      const p = byN.get(Number(e.target.dataset.n));
      if (!p) return;
      if (e.isIntersecting) { near.add(p); draw(p); } else { near.delete(p); undraw(p); }
    });
  }, { root: scroller, rootMargin: "120% 0px" });
  cleanups.push(() => io.disconnect());
  const secBar = $(".rd-sec"), secEnd = $(".rd-sec-end"), secsBtn = $(".rd-secs");

  async function build() {
    io.disconnect();
    near.clear();
    pages.forEach((p) => p.task?.cancel?.());
    pagesEl.replaceChildren();
    const sec = sections?.[secIdx];
    const from = sec ? sec.start : 1, to = sec ? sec.end : total;
    const sizes = await Promise.all(Array.from({ length: to - from + 1 }, (_, i) => doc.getPage(from + i).then((p) => {
      const v = p.getViewport({ scale: 1 }); return { page: p, w: v.width, h: v.height };
    })));
    pages = sizes.map((sz, i) => {
      const div = el("div", "rd-page");
      div.dataset.n = String(from + i);
      const canvas = el("canvas"), tl = el("div", "textLayer");
      div.append(canvas, tl);
      pagesEl.append(div);
      return { n: from + i, ...sz, div, canvas, tl, drawnAt: 0, task: null };
    });
    byN = new Map(pages.map((p) => [p.n, p]));
    layout();
    pages.forEach((p) => io.observe(p.div));
    drawSectionBars();
  }
  function drawSectionBars() {
    secsBtn.hidden = total < LONG_PDF;
    secsBtn.textContent = sections ? "Show all pages" : "Read in sections (opens faster)";
    secBar.hidden = secEnd.hidden = !sections;
    if (!sections) return;
    const s = sections[secIdx], prev = sections[secIdx - 1], next = sections[secIdx + 1];
    secBar.innerHTML = `<button type="button" class="rd-sec-step" data-go="-1" aria-label="Previous section">‹</button>
      <select class="rd-sec-pick" aria-label="Section"></select>
      <button type="button" class="rd-sec-step" data-go="1" aria-label="Next section">›</button>`;
    const pick = secBar.querySelector("select");
    sections.forEach((x, i) => pick.add(new Option(/^Pages \d/.test(x.title) ? x.title : `${x.title} · p. ${x.start}–${x.end}`, String(i), false, i === secIdx)));
    pick.addEventListener("change", () => openSection(Number(pick.value)));
    secBar.querySelector('[data-go="-1"]').disabled = !prev;
    secBar.querySelector('[data-go="1"]').disabled = !next;
    secBar.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => openSection(secIdx + Number(b.dataset.go), b.dataset.go === "-1" ? "end" : "start")));
    secEnd.replaceChildren();
    if (next) {
      const b = el("button", "rd-sec-next");
      b.type = "button";
      b.innerHTML = "<span>Next section</span><strong></strong>";
      b.querySelector("strong").textContent = `${next.title} ›`;
      b.addEventListener("click", () => openSection(secIdx + 1));
      secEnd.append(b);
    } else secEnd.textContent = `End of ${title}.`;
    void s;
    if (sheetReady) roomBelow();
  }
  async function openSection(i, where = "start", page = null) {
    if (!sections) return;
    secIdx = Math.max(0, Math.min(sections.length - 1, i));
    await build();
    const s = sections[secIdx];
    goTo(page ?? (where === "end" ? s.end : s.start));
  }
  function goTo(n) {
    const p = byN.get(n) || pages[0];
    // The section's first page: show the section bar above it too.
    scroller.scrollTop = p === pages[0] ? 0 : p.div.offsetTop - GAP;
    track();
  }
  secsBtn.addEventListener("click", async () => {
    menu.hidden = true;
    const at = current;
    sections = sections ? null : await pdfSections(doc).catch(() => null);
    try { api.store.set(SEC_KEY, sections ? "on" : "off"); } catch (_) {}
    secIdx = sections ? sectionIndexOf(sections, at) : 0;
    await build();
    goTo(at);
  });

  function layout() {
    fitW = Math.max(200, scroller.clientWidth - 2 * GAP);
    pages.forEach((p) => {
      const w = fitW * zoom;
      p.div.style.width = `${Math.round(w)}px`;
      p.div.style.height = `${Math.round(w * p.h / p.w)}px`;
    });
    pagesEl.style.width = `${Math.round(fitW * zoom + 2 * GAP)}px`;
  }

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  async function draw(p) {
    const scale = (fitW * zoom) / p.w;
    if (p.drawnAt === scale) return;
    p.task?.cancel?.();
    const viewport = p.page.getViewport({ scale });
    // Very zoomed in: cap the pixels (phones run out of memory past ~16M).
    const k = Math.min(dpr, Math.sqrt(16e6 / (viewport.width * viewport.height)));
    p.canvas.width = Math.floor(viewport.width * k);
    p.canvas.height = Math.floor(viewport.height * k);
    p.drawnAt = scale;
    p.task = p.page.render({ canvasContext: p.canvas.getContext("2d"), viewport, transform: k !== 1 ? [k, 0, 0, k, 0, 0] : null });
    try {
      await p.task.promise;
      p.tl.replaceChildren();
      p.div.style.setProperty("--scale-factor", String(scale));
      await new pdfjsLib.TextLayer({ textContentSource: p.page.streamTextContent(), container: p.tl, viewport }).render();
    } catch (err) { if (err?.name === "RenderingCancelledException") p.drawnAt = 0; }
  }
  function undraw(p) {
    if (!p.drawnAt) return;
    p.task?.cancel?.();
    p.canvas.width = p.canvas.height = 0;
    p.tl.replaceChildren();
    p.drawnAt = 0;
  }

  // ── which page you're on (the one at a third of the visible area) ──
  let posT = null;
  const visibleH = () => scroller.clientHeight - (sheet.classList.contains("min") ? 0 : sheet.offsetHeight);
  function track() {
    const y = scroller.scrollTop + visibleH() * 0.35;
    let n = pages[0]?.n || 1;
    for (const p of pages) { if (p.div.offsetTop <= y) n = p.n; else break; }
    if (n !== current) { current = n; clearTimeout(posT); posT = setTimeout(() => { savePos(); chat?.refresh(); }, 300); }
    pgEl.textContent = `${current} / ${total}`;
  }
  const savePos = () => { try { const all = JSON.parse(api.store.get(POS_KEY) || "{}"); all[id] = current; const ks = Object.keys(all); if (ks.length > 80) delete all[ks[0]]; api.store.set(POS_KEY, JSON.stringify(all)); } catch (_) {} };
  let raf = 0;
  scroller.addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; track(); }); }, { passive: true });
  let startAt = 1;
  try { startAt = Math.min(total, Math.max(1, Number(JSON.parse(api.store.get(POS_KEY) || "{}")[id]) || 1)); } catch (_) {}
  secIdx = sections ? sectionIndexOf(sections, startAt) : 0;
  await build();
  if (startAt > 1 || sections) goTo(startAt);
  track();

  // ── pinch to zoom (pages stretch while you pinch, then are drawn sharp) ──
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  scroller.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 2) return;
    const r = scroller.getBoundingClientRect();
    const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
    pinch = { d0: dist(e.touches), z0: zoom, mx, my, cx: scroller.scrollLeft + mx, cy: scroller.scrollTop + my };
    wrap.classList.add("rd-pinching");
  }, { passive: true });
  scroller.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    setZoom(Math.min(MAX_ZOOM, Math.max(1, pinch.z0 * dist(e.touches) / pinch.d0)), pinch, false);
  }, { passive: false });
  const endPinch = (e) => {
    if (!pinch || e.touches.length >= 2) return;
    pinch = null;
    wrap.classList.remove("rd-pinching");
    near.forEach(draw);
  };
  scroller.addEventListener("touchend", endPinch);
  scroller.addEventListener("touchcancel", endPinch);
  function setZoom(z, anchor, redraw = true) {
    const k = z / zoom;
    if (Math.abs(k - 1) < 0.001) return;
    const a = anchor || { mx: scroller.clientWidth / 2, my: scroller.clientHeight / 3, cx: scroller.scrollLeft + scroller.clientWidth / 2, cy: scroller.scrollTop + scroller.clientHeight / 3 };
    const kk = z / (anchor ? anchor.z0 : zoom);
    zoom = z;
    layout();
    scroller.scrollLeft = a.cx * kk - a.mx;
    scroller.scrollTop = a.cy * kk - a.my;
    if (redraw) near.forEach(draw);
  }
  // Double-tap: back to fit-to-width (or 2× where you tapped).
  let lastTap = 0;
  scroller.addEventListener("click", (e) => {
    if (getSelection()?.toString()) return;
    const now = Date.now();
    if (now - lastTap < 300) {
      const r = scroller.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const z0 = zoom;
      setZoom(zoom > 1.05 ? 1 : 2, { z0, mx, my, cx: scroller.scrollLeft + mx, cy: scroller.scrollTop + my });
      lastTap = 0;
    } else lastTap = now;
  });
  const onResize = () => {   // phone turned: same zoom, same place in the document
    const ratio = scroller.scrollTop / Math.max(1, scroller.scrollHeight);
    layout();
    scroller.scrollTop = ratio * scroller.scrollHeight;
    near.forEach(draw);
  };
  let rT = null;
  const resized = () => { clearTimeout(rT); rT = setTimeout(() => { if (Math.abs(scroller.clientWidth - 2 * GAP - fitW) > 2) onResize(); }, 150); };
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
  let state = "min";
  sheetReady = true;
  const heights = () => ({ half: Math.round(wrap.clientHeight * 0.5), full: wrap.clientHeight - $(".rd-bar").offsetHeight });
  // Room under the last thing (page or "Next section"), so it can be scrolled clear of the chat.
  function roomBelow() {
    const room = `${(state === "min" ? sheet.offsetHeight : heights().half) + GAP}px`;
    pagesEl.style.marginBottom = secEnd.hidden ? room : "";
    secEnd.style.marginBottom = secEnd.hidden ? "" : room;
  }
  function setState(s) {
    state = s;
    sheet.classList.toggle("min", s === "min");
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

  // ── select words on the page → Explain / Ask ──
  let picked = "";
  const onSel = () => {
    clearTimeout(onSel.t);
    onSel.t = setTimeout(() => {
      const sel = getSelection();
      const node = sel?.anchorNode?.nodeType === 1 ? sel.anchorNode : sel?.anchorNode?.parentElement;
      const t = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, " ").trim() : "";
      if (t.length < 2 || !node?.closest?.(".rd-pages")) { selBar.hidden = true; return; }
      picked = t;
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
  selBar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-sel]");
    if (!b) return;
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
