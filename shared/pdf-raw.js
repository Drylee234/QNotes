// The PDF's own encoding of a page, as words for the AI.
//
// A PDF page is not a picture: it is a list of instructions ("write R1 = 3 Ω here",
// "draw a line from here to there"). The reader shows them as pixels; this turns
// the same instructions into text instead: every piece of writing with its place on
// the page, and every line and shape drawn. For a circuit that was drawn as vectors
// (most LaTeX / CAD figures) that is the circuit itself: the labels, the wires, the
// zigzags. A figure that is a scanned or pasted photo has none of it, and we say so.
//
//   import { rawPage } from "../shared/pdf-raw.js";
//   const text = await rawPage(pdfPage, pdfjsLib.OPS, { rotation });
//
// Coordinates: PDF points (1/72 in), origin at the page's top-left, x right, y down.

const MAX_TEXT = 7000;     // characters of "what is written" per page
const MAX_SHAPES = 9000;   // characters of "what is drawn" per page

const mul = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const n1 = (v) => String(Math.round(v * 10) / 10).replace(/\.0$/, "");
const pt = ([x, y]) => `${n1(x)},${n1(y)}`;

export function writing(items, vp) {
  // Pieces of text with their positions; neighbours on the same line are joined.
  const out = [];
  for (const it of items) {
    if (!it.str) continue;
    const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
    const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.y - y) < 1 && x - prev.end < size * 0.5 && x >= prev.x) {
      prev.s += (x - prev.end > size * 0.15 ? " " : "") + it.str;
      prev.end = x + (it.width || 0);
    } else out.push({ x, y, s: it.str, end: x + (it.width || 0), size });
  }
  return out.filter((o) => o.s.trim());
}

// The drawing instructions → short lines of text, e.g. "line 100,200 → 160,200".
export function drawing(list, OPS, vp) {
  const lines = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let width = 1;
  let subs = [];     // finished sub-paths of the path being built: { pts, closed, curves }
  let images = 0;
  const base = vp.transform;
  const dev = () => mul(base, ctm);
  // A wire drawn in pieces (190,190→190,220 then 190,220→190,228 …) is one wire: join pieces that meet end to end in a straight line.
  const joins = (p, q) => {
    if (!p || p.fill !== q.fill || Math.hypot(p.b[0] - q.a[0], p.b[1] - q.a[1]) > 0.6) return false;
    const d1 = [p.b[0] - p.a[0], p.b[1] - p.a[1]], d2 = [q.b[0] - q.a[0], q.b[1] - q.a[1]];
    const l1 = Math.hypot(...d1), l2 = Math.hypot(...d2);
    return l1 > 0 && l2 > 0 && Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) < 0.02 * l1 * l2 && d1[0] * d2[0] + d1[1] * d2[1] > 0;
  };
  const flush = (how) => {
    if (!subs.length) return;
    for (const s of subs) {
      if (how === "none") continue;
      const label = how === "stroke" ? "" : "filled ";
      if (s.curves) {
        const xs0 = s.pts.map((p) => p[0]), ys0 = s.pts.map((p) => p[1]);
        const w0 = Math.max(...xs0) - Math.min(...xs0), h0 = Math.max(...ys0) - Math.min(...ys0);
        if (how === "fill" && w0 < 9 && h0 < 9) { lines.push(`dot (a junction or terminal) at ${pt([(Math.min(...xs0) + Math.max(...xs0)) / 2, (Math.min(...ys0) + Math.max(...ys0)) / 2])}`); continue; }
        // a circle / arc: describe it by the box around it
        const xs = s.pts.map((p) => p[0]), ys = s.pts.map((p) => p[1]);
        const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
        lines.push(`${label}curve box ${pt([Math.min(...xs), Math.min(...ys)])} to ${pt([Math.max(...xs), Math.max(...ys)])}${Math.abs(w - h) < Math.max(w, h) * 0.12 ? ` (round, centre ${pt([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2])}, diameter ${n1(Math.max(w, h))})` : ""}`);
      } else if (s.pts.length === 2) {
        const seg = { a: s.pts[0], b: s.pts[1], fill: how !== "stroke", thick: how === "stroke" && width > 1.6 ? width : 0 };
        const prev = lines[lines.length - 1];
        if (prev && typeof prev === "object" && joins(prev, seg)) prev.b = seg.b; else lines.push(seg);
      } else if (s.rect) {
        lines.push(`${label}rectangle ${pt(s.pts[0])} to ${pt(s.pts[2])}`);
      } else if (s.pts.length === 3 && how !== "stroke") {
        lines.push(`filled triangle (an arrowhead?) ${s.pts.map(pt).join(" → ")}`);
      } else if (s.pts.length > 2) {
        lines.push(`${label}${s.closed ? "shape" : "path"} ${s.pts.map(pt).join(" → ")}`);
      }
    }
    subs = [];
  };
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i], a = list.argsArray[i];
    switch (fn) {
      case OPS.save: stack.push([ctm.slice(), width]); break;
      case OPS.restore: { const s = stack.pop(); if (s) [ctm, width] = s; break; }
      case OPS.transform: ctm = mul(ctm, a); break;
      case OPS.setLineWidth: width = a[0] * Math.hypot(ctm[0], ctm[1]); break;
      case OPS.constructPath: {
        // pdf.js 4.x: a = [op codes, coordinates, box]
        const [ops, xy] = a;
        if (!Array.isArray(ops) && !ArrayBuffer.isView(ops)) break;
        const m = dev();
        let k = 0, cur = null;
        for (const op of ops) {
          if (op === OPS.moveTo) { cur = { pts: [at(m, xy[k], xy[k + 1])], closed: false, curves: false }; k += 2; subs.push(cur); }
          else if (op === OPS.lineTo) { if (!cur) { cur = { pts: [], closed: false, curves: false }; subs.push(cur); } cur.pts.push(at(m, xy[k], xy[k + 1])); k += 2; }
          else if (op === OPS.curveTo) { if (cur) { cur.curves = true; cur.pts.push(at(m, xy[k], xy[k + 1]), at(m, xy[k + 2], xy[k + 3]), at(m, xy[k + 4], xy[k + 5])); } k += 6; }
          else if (op === OPS.curveTo2 || op === OPS.curveTo3) { if (cur) { cur.curves = true; cur.pts.push(at(m, xy[k], xy[k + 1]), at(m, xy[k + 2], xy[k + 3])); } k += 4; }
          else if (op === OPS.closePath) { if (cur) cur.closed = true; }
          else if (op === OPS.rectangle) {
            const [x, y, w, h] = [xy[k], xy[k + 1], xy[k + 2], xy[k + 3]]; k += 4;
            cur = { pts: [at(m, x, y), at(m, x + w, y), at(m, x + w, y + h), at(m, x, y + h)], closed: true, curves: false, rect: true };
            subs.push(cur);
          }
        }
        break;
      }
      case OPS.stroke: case OPS.closeStroke: flush("stroke"); break;
      case OPS.fill: case OPS.eoFill: case OPS.fillStroke: case OPS.eoFillStroke:
      case OPS.closeFillStroke: case OPS.closeEOFillStroke: flush("fill"); break;
      case OPS.endPath: flush("none"); break;
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject: case OPS.paintJpegXObject: {
        const m = dev();   // the image is the unit square under the current matrix
        const p0 = at(m, 0, 1), p1 = at(m, 1, 0);
        lines.push(`PICTURE (pixels, not readable here) ${pt(p0)} to ${pt(p1)}`);
        images++;
        break;
      }
      default: break;
    }
  }
  const text = lines.map((l) => typeof l === "string" ? l : `${l.fill ? "filled " : ""}line ${pt(l.a)} → ${pt(l.b)}${l.thick ? ` (thick ${n1(l.thick)})` : ""}`);
  return { lines: text, images };
}

// → the text for one page (never throws: a page that can't be read says so).
export async function rawPage(page, OPS, { rotation = 0, number = 0 } = {}) {
  const vp = page.getViewport({ scale: 1, rotation });
  const head = `PAGE ${number || page.pageNumber || "?"} — ${Math.round(vp.width)}×${Math.round(vp.height)} points; x grows to the right, y grows downward from the top-left corner.`;
  let words = [], shapes = { lines: [], images: 0 };
  try { words = writing((await page.getTextContent()).items, vp); } catch (_) { /* no text */ }
  try { shapes = drawing(await page.getOperatorList(), OPS, vp); } catch (_) { /* no drawing */ }

  // Reading order first (top to bottom, then left to right) so the writing still reads.
  words.sort((p, q) => (Math.abs(p.y - q.y) < 3 ? p.x - q.x : p.y - q.y));
  let text = "", cut = false;
  for (const w of words) {
    const line = `  (${n1(w.x)},${n1(w.y)}) "${w.s}"\n`;
    if (text.length + line.length > MAX_TEXT) { cut = true; break; }
    text += line;
  }
  let draw = "", cutDraw = false;
  // Long runs of tiny strokes are usually page furniture (rules, table borders): keep the order, drop the rest.
  for (const l of shapes.lines) {
    if (draw.length + l.length + 3 > MAX_SHAPES) { cutDraw = true; break; }
    draw += `  ${l}\n`;
  }
  const out = [head];
  out.push(words.length ? `WRITTEN (the left end of each piece of text, then what it says)${cut ? " — SHORTENED, the rest of the page's writing is not shown" : ""}:\n${text}` : "WRITTEN: nothing. The page has no text of its own (a scan or a picture of a page).");
  out.push(shapes.lines.length ? `DRAWN (wires, symbols and boxes as lines and shapes)${cutDraw ? " — SHORTENED, more is drawn than is shown" : ""}:\n${draw}` : "DRAWN: no lines or shapes of its own (a figure here, if any, is a pasted picture).");
  if (shapes.images) out.push(`${shapes.images} picture${shapes.images === 1 ? "" : "s"} placed on this page: whatever is inside ${shapes.images === 1 ? "it is" : "them is"} pixels, so it can only be read from a picture of the page.`);
  return out.join("\n");
}
