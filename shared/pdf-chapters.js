// Q-notes — which chapter a PDF page is in, from the PDF's own outline (the
// chapters its bookmarks list, the same ones the reader's side bar shows).
// The reader shows it in its status bar and marks where each chapter starts,
// like ReadEra: you read the book normally, page after page; the bar tells you
// where you are.
//
//   import { pdfChapters, chapterAt } from "../shared/pdf-chapters.js";
//   const chapters = await pdfChapters(pdfDoc);   // [] when the PDF has no outline
//   chapterAt(chapters, 112)  // → { chapter: {title,page}, part: {title,page} | null, index }
//
// Used by the extension's PDF reader (readers/pdfreader.js) and the phone's
// (server/static/reader.js, served at /shared/pdf-chapters.js).

async function pageOf(doc, dest) {
  try {
    const d = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(d) || !d[0]) return null;
    const ref = d[0];
    return (typeof ref === "number" ? ref : await doc.getPageIndex(ref)) + 1;
  } catch (_) { return null; }
}

const clean = (t) => String(t || "").replace(/\s+/g, " ").trim() || "(untitled)";

// Outline entries → [{ title, page, items }] in page order.
async function starts(doc, items) {
  const out = [];
  for (const it of items || []) {
    const page = await pageOf(doc, it.dest);
    if (page) out.push({ title: clean(it.title), page, items: it.items || [] });
  }
  return out.sort((a, b) => a.page - b.page);
}

// [{ title, page, parts: [{ title, page }] }]: the chapters, each with its
// sections one level down. A book whose outline is a single entry holding the
// chapters ("Physics" › chapters) is read a level down.
export async function pdfChapters(doc) {
  let outline = null;
  try { outline = await doc.getOutline(); } catch (_) {}
  let top = await starts(doc, outline);
  while (top.length === 1 && top[0].items.length) top = await starts(doc, top[0].items);
  const out = [];
  for (const c of top) {
    const parts = (await starts(doc, c.items)).filter((p) => p.page >= c.page).map(({ title, page }) => ({ title, page }));
    out.push({ title: c.title, page: c.page, parts });
  }
  return out;
}

// The chapter (and section inside it) a page is in; null before the first chapter.
export function chapterAt(chapters, page) {
  let index = -1;
  for (let i = 0; i < chapters.length; i++) if (chapters[i].page <= page) index = i;
  if (index < 0) return null;
  const chapter = chapters[index];
  let part = null;
  for (const p of chapter.parts) if (p.page <= page) part = p;
  return { chapter, part, index };
}

// Pages where a chapter (or a section) starts → its title, for the marks
// between pages. Only the first entry on a page.
export function chapterStarts(chapters) {
  const at = new Map();
  for (const c of chapters) {
    if (!at.has(c.page)) at.set(c.page, { title: c.title, level: 0 });
    for (const p of c.parts) if (!at.has(p.page)) at.set(p.page, { title: p.title, level: 1 });
  }
  return at;
}
