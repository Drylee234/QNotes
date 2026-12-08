// Q-notes — PDF reader ↔ highlighter bridge.
// Loaded before content.js on pdfreader.html. content.js checks
// globalThis.LazyNotesHost when saving a note, so notes taken in the reader
// point at the PDF and page instead of the reader's own extension URL.
//
// pdfreader.js fills in LazyNotesReader.source once a document is open:
//   { kind: "url",   url, name }   — a PDF opened from a link
//   { kind: "local", id,  name }   — a file from this computer (IndexedDB)

globalThis.LazyNotesReader = {
  source: null,

  // Index of a page's text layer for finding a note's text again later.
  // Whitespace is dropped: PDF text comes in line fragments and the spaces
  // and line breaks between them differ between the saved selection and the
  // rendered layer. Returns { text, chars } where chars[i] = { node, offset }
  // is where text[i] lives in the DOM.
  indexTextLayer(layer) {
    const chars = [];
    let text = "";
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.nodeValue;
      for (let i = 0; i < value.length; i++) {
        if (/\s/.test(value[i])) continue;
        text += value[i];
        chars.push({ node, offset: i });
      }
    }
    return { text, chars };
  },

  squash(str) {
    return String(str ?? "").replace(/\s+/g, "");
  }
};

// ── A table selected in the PDF → rows and cells (2026-12-08) ──
// A PDF has no table, only words placed on the page, so selecting one gave
// all the cells run together. This rebuilds it from where the words sit:
// lines by height, columns where several lines start at the same x, a line
// with nothing in the first column continuing the row above (a cell with
// several lines). Returns tab-separated rows ("\t" between cells, "\n"
// between rows, U+2028 for a line break inside a cell), with a title line
// first when one sits over the table; null when it doesn't look like a table.
// boxes: [{ text, x, y, w, h }] in page pixels.
function lnTableFromBoxes(boxes) {
  const B = boxes.filter((b) => b && String(b.text).trim() && b.h > 0);
  if (B.length < 4) return null;
  const hs = B.map((b) => b.h).sort((a, b) => a - b);
  const h = hs[Math.floor(hs.length / 2)];
  // Lines: boxes whose middles are within half a line of each other.
  const lines = [];
  [...B].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2)).forEach((b) => {
    const cy = b.y + b.h / 2, last = lines[lines.length - 1];
    if (last && Math.abs(cy - last.cy) <= h * 0.5) { last.boxes.push(b); last.cy = (last.cy * (last.boxes.length - 1) + cy) / last.boxes.length; }
    else lines.push({ cy, boxes: [b] });
  });
  lines.forEach((l) => l.boxes.sort((a, b) => a.x - b.x));
  const kept = lines.filter((l) => !/^\s*\d{1,4}\s*$/.test(l.boxes.map((b) => b.text).join("")));   // page numbers
  // Column starts: where a line starts, or a word after a wide gap.
  const starts = [];
  kept.forEach((l) => l.boxes.forEach((b, i) => {
    if (i === 0 || b.x - (l.boxes[i - 1].x + l.boxes[i - 1].w) > h * 1.8) starts.push(b.x);
  }));
  starts.sort((a, b) => a - b);
  const groups = [];
  starts.forEach((x) => {
    const g = groups[groups.length - 1];
    if (g && x - g.xs[g.xs.length - 1] <= h * 0.8) g.xs.push(x); else groups.push({ xs: [x] });
  });
  const anchors = [];
  groups.filter((g) => g.xs.length >= 2).map((g) => Math.min(...g.xs)).forEach((x) => {
    if (!anchors.length || x - anchors[anchors.length - 1] > h * 2) anchors.push(x);
  });
  if (anchors.length < 2) return null;
  const colOf = (x) => { let c = 0; anchors.forEach((a, i) => { if (x + h * 0.6 >= a) c = i; }); return c; };
  // Each line as cells.
  const cellsOf = (l) => {
    const cells = anchors.map(() => "");
    const lastIn = anchors.map(() => null);
    l.boxes.forEach((b) => {
      const c = colOf(b.x), p = lastIn[c];
      const glue = p && b.x - (p.x + p.w) > h * 0.15 ? " " : "";
      cells[c] += glue + String(b.text);
      lastIn[c] = b;
    });
    return cells.map((t) => t.replace(/\s+/g, " ").trim());
  };
  const rowsIn = kept.map(cellsOf);
  const multi = (r) => r.filter(Boolean).length >= 2;
  const first = rowsIn.findIndex(multi);
  if (first < 0 || rowsIn.filter(multi).length < 2) return null;
  const caption = rowsIn.slice(0, first).map((r) => r.filter(Boolean).join(" ")).join(" ").trim();
  const rows = [];
  rowsIn.slice(first).forEach((r) => {
    const cur = rows[rows.length - 1];
    // Continues the row above: nothing in the first column (or only a
    // lowercase word: a wrapped first cell).
    const cont = cur && (!r[0] || (/^[a-z(]/.test(r[0]) && r.slice(1).every((c) => !c)));
    if (!cont) { rows.push([...r]); return; }
    r.forEach((t, i) => {
      if (!t) return;
      if (!cur[i]) { cur[i] = t; return; }
      // A wrapped line (ends mid-sentence, next starts lowercase) joins with
      // a space; a new item in the cell starts on its own line.
      cur[i] += /[a-z,;(-]$/.test(cur[i]) && /^[a-z(]/.test(t) ? " " + t : "\u2028" + t;
    });
  });
  const out = rows.map((r) => r.map((c) => c.replace(/\t/g, " ")).join("\t"));
  return (caption ? caption + "\n" : "") + out.join("\n");
}
globalThis.lnTableFromBoxes = lnTableFromBoxes;

globalThis.LazyNotesHost = {
  // The selection as a table (Table type), or null. See lnTableFromBoxes.
  tableText(range) {
    if (!range) return null;
    const layers = [...document.querySelectorAll(".textLayer")].filter((l) => range.intersectsNode(l));
    if (!layers.length) return null;
    const boxes = [];
    layers.forEach((layer) => layer.querySelectorAll("span").forEach((sp) => {
      if (sp.querySelector("span") || !range.intersectsNode(sp)) return;
      let text = sp.textContent;
      // The first and last pieces: only the selected part.
      const tn = sp.firstChild;
      if (tn && tn.nodeType === Node.TEXT_NODE) {
        let a = 0, b = text.length;
        if (range.startContainer === tn) a = range.startOffset;
        if (range.endContainer === tn) b = range.endOffset;
        text = text.slice(a, b);
      }
      const r = sp.getBoundingClientRect();
      if (r.width && r.height && text.trim()) boxes.push({ text, x: r.left, y: r.top, w: r.width, h: r.height });
    }));
    return lnTableFromBoxes(boxes);
  },

  // The PDF outline section the selection is in: { title, depth } or null.
  sectionFor(el) {
    const page = this.pageOf(el);
    return page && globalThis.LazyNotesReader.sectionAt ? globalThis.LazyNotesReader.sectionAt(page) : null;
  },

  // Page number of the element the selection started in.
  pageOf(el) {
    const page = el?.closest?.(".page");
    return page ? Number(page.dataset.page) : null;
  },

  sourceUrl(el) {
    const src  = globalThis.LazyNotesReader.source;
    const page = this.pageOf(el);
    const hash = page ? `#page=${page}` : "";

    if (src?.kind === "url") return src.url.split("#")[0] + hash;
    if (src?.kind === "local") {
      return chrome.runtime.getURL(`pdfreader.html?local=${encodeURIComponent(src.id)}`) + hash;
    }
    return location.href;
  },

  // Where a selection sits on its page, so the note can be highlighted again
  // when the PDF is reopened: { page, occurrence } where occurrence says
  // which match of the same text on that page it was (a phrase can repeat).
  anchorFor(range) {
    if (!range) return null;
    const startEl = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer
      : range.startContainer.parentElement;
    const layer = startEl?.closest?.(".textLayer");
    const page  = this.pageOf(startEl);
    if (!layer || !page) return null;

    const reader = globalThis.LazyNotesReader;
    const { text, chars } = reader.indexTextLayer(layer);
    const needle = reader.squash(range.toString());
    if (!needle) return { page, occurrence: 0 };

    // Position (in squashed text) of the first character inside the selection.
    const startAt = chars.findIndex((c) => range.comparePoint(c.node, c.offset) >= 0);
    if (startAt < 0) return { page, occurrence: 0 };

    // The selected match starts at startAt, so its number is how many
    // matches start before it.
    let occurrence = 0;
    for (let i = text.indexOf(needle); i !== -1 && i < startAt; i = text.indexOf(needle, i + 1)) {
      occurrence++;
    }
    return { page, occurrence };
  },

  sourceTitle(el) {
    const src  = globalThis.LazyNotesReader.source;
    const page = this.pageOf(el);
    if (!src) return null;
    return page ? `${src.name}, p. ${page}` : src.name;
  },

  // PDF text comes as one span per line fragment, so "the paragraph" the
  // highlighter would normally use is a single line. Use the few lines around
  // the selection instead.
  contextFor(el) {
    const layer = el?.closest?.(".textLayer");
    if (!layer) return el?.textContent ?? null;

    const spans = [...layer.querySelectorAll("span:not(.markedContent)")]
      .filter((s) => s.textContent.trim());
    const i = spans.indexOf(el.closest("span"));
    if (i < 0) return null;

    // Up to 3 pieces either side, but only within the same paragraph: stop
    // at a heading or list line (another text size, or a line starting with a
    // bullet) or a gap bigger than a line.
    const size = (s) => parseFloat(getComputedStyle(s).fontSize) || 0;
    const box = (s) => s.getBoundingClientRect();
    const mine = size(spans[i]);
    const sameBlock = (a, b) => {
      if (Math.abs(size(b) - mine) > mine * 0.08) return false;
      if (/^\s*([-•*▪◦]|\d+[.)])\s/.test(b.textContent)) return false;
      const ra = box(a), rb = box(b);
      return Math.abs(rb.top - ra.top) <= Math.max(ra.height, rb.height) * 2.1;
    };
    let lo = i, hi = i;
    while (lo > 0 && i - lo < 3 && sameBlock(spans[lo], spans[lo - 1])) lo--;
    while (hi < spans.length - 1 && hi - i < 3 && sameBlock(spans[hi], spans[hi + 1])) hi++;
    return spans
      .slice(lo, hi + 1)
      .map((s) => s.textContent)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }
};
