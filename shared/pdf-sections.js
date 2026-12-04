// Q-notes — cutting a long PDF (a textbook) into sections, so the reader only
// lays out the part you're reading and a 900-page book opens as fast as a
// 20-page handout. Short PDFs are left whole.
//
// The sections come from the PDF's own outline (the chapters its bookmarks
// list, the same ones the reader's side bar shows). A chapter that is still
// long is cut at its sub-sections; with no usable outline, the book is cut
// into even runs of pages ("Pages 1–40").
//
//   import { pdfSections } from "../shared/pdf-sections.js";
//   const sections = await pdfSections(pdfDoc);   // null when short
//   // → [{ title, start, end }]  (page numbers, 1-based, inclusive)
//
// Used by the extension's PDF reader (readers/pdfreader.js) and the phone's
// (server/static/reader.js, served at /shared/pdf-sections.js).

export const LONG_PDF = 120;    // pages: shorter PDFs open whole
const MAX_SECTION = 80;         // a section longer than this is cut again
const CHUNK = 40;               // pages per run when there's no outline to go by
const TINY = 8;                 // sections shorter than this join the next one

async function pageOf(doc, dest) {
  try {
    const d = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(d) || !d[0]) return null;
    const ref = d[0];
    return (typeof ref === "number" ? ref : await doc.getPageIndex(ref)) + 1;
  } catch (_) { return null; }
}

// Outline entries → [{ title, page, items }] in page order, one per page.
async function starts(doc, items) {
  const out = [];
  for (const it of items || []) {
    const page = await pageOf(doc, it.dest);
    if (page) out.push({ title: String(it.title || "").replace(/\s+/g, " ").trim() || "(untitled)", page, items: it.items || [] });
  }
  out.sort((a, b) => a.page - b.page);
  return out.filter((s, i) => i === 0 || s.page !== out[i - 1].page);
}

export function evenRuns(start, end, title = "") {
  const out = [];
  for (let a = start; a <= end; a += CHUNK) {
    const b = Math.min(end, a + CHUNK - 1);
    out.push({ title: title ? `${title} (pages ${a}–${b})` : `Pages ${a}–${b}`, start: a, end: b });
  }
  if (out.length === 1 && title) out[0].title = title;
  return out;
}

export async function pdfSections(doc, { force = false } = {}) {
  const n = doc.numPages;
  if (!force && n < LONG_PDF) return null;
  let outline = null;
  try { outline = await doc.getOutline(); } catch (_) {}
  const out = [];

  async function split(title, start, end, items) {
    if (end < start) return;
    if (end - start + 1 <= MAX_SECTION) { out.push({ title, start, end }); return; }
    const kids = (await starts(doc, items)).filter((k) => k.page >= start && k.page <= end);
    if (kids.length < 2) { out.push(...evenRuns(start, end, title)); return; }
    if (kids[0].page > start) await split(title, start, kids[0].page - 1, []);
    for (let i = 0; i < kids.length; i++) {
      const to = i + 1 < kids.length ? kids[i + 1].page - 1 : end;
      // A chapter cut into parts: each part keeps the chapter's name in front.
      await split(`${title} › ${kids[i].title}`, kids[i].page, to, kids[i].items);
    }
  }

  let top = await starts(doc, outline);
  // A book whose outline is one entry ("Physics") holding the chapters: go a level down.
  while (top.length === 1 && top[0].items.length) top = await starts(doc, top[0].items);
  if (top.length >= 2) {
    if (top[0].page > 1) await split("Start", 1, top[0].page - 1, []);
    for (let i = 0; i < top.length; i++) {
      const to = i + 1 < top.length ? top[i + 1].page - 1 : n;
      await split(top[i].title, top[i].page, to, top[i].items);
    }
  } else out.push(...evenRuns(1, n));

  // Tiny sections (a 2-page preface, a short "Exercises") join the next one.
  const merged = [];
  for (const s of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.end - prev.start + 1 < TINY && s.end - prev.start + 1 <= MAX_SECTION) {
      prev.title = prev.joined ? prev.title : `${prev.title} · ${s.title}`;
      prev.joined = true;
      prev.end = s.end;
    } else merged.push({ ...s });
  }
  const last = merged[merged.length - 1], before = merged[merged.length - 2];
  if (before && last.end - last.start + 1 < TINY && last.end - before.start + 1 <= MAX_SECTION) { before.end = last.end; merged.pop(); }
  return merged.map(({ title, start, end }) => ({ title, start, end }));
}

// The section holding a page (index into sections).
export function sectionIndexOf(sections, page) {
  let i = 0;
  for (let k = 0; k < sections.length; k++) if (sections[k].start <= page) i = k;
  return i;
}
