// Q-notes — reads an ebook (.epub) for the ebook reader.
//
// An EPUB is a ZIP of small web pages plus a reading order and a table of
// contents. The pages come from strangers, so nothing of theirs goes into the
// reader as it is: each one is copied element by element from a list of safe
// ones (no scripts, forms, frames or event handlers), and of the book's
// styling only what carries meaning is kept (bold, italics, alignment, sizes
// relative to the text…): fonts and colours are the reader's own.
//
// readEpub(arrayBuffer) → {
//   title, author,
//   sections: [{ path, body: <div>, styles: [css path] }]   in reading order
//   toc:      [{ title, target, items }]          target = "path" or "path#id"
//   css:      text for one <style>, scoped to [data-css~="path"]
//   anchors:  Map("path#id" → element)            for links and the contents
//   image(path) → Promise<Blob | null>
// }
// In a body, pictures are <img data-src="path"> (epubreader.js loads them when
// they come near the screen) and links inside the book <a data-target="path#id">.

import { openZip } from "./docx-parse.js";

const XHTML = "http://www.w3.org/1999/xhtml";
const MATHML = "http://www.w3.org/1998/Math/MathML";
const OPS = "http://www.idpf.org/2007/ops";

const KEEP = new Set(("p div span h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code em i b strong u s sub sup small br hr " +
  "table thead tbody tfoot tr td th caption colgroup col figure figcaption img a section article aside header footer nav main " +
  "abbr cite q mark kbd samp var time ruby rt rp address del ins big center tt dfn wbr bdi bdo").split(" "));
const DROP = new Set(("script style head title iframe frame object embed form input button select textarea audio video source track " +
  "link meta template noscript canvas base annotation annotation-xml").split(" "));
const ATTRS = new Set(["colspan", "rowspan", "dir", "lang", "start", "reversed", "value", "alt", "title", "scope"]);

const kids = (el, name) => (el ? [...el.children].filter((c) => c.localName === name) : []);
const kid = (el, name) => kids(el, name)[0] ?? null;
const all = (el, name) => (el ? [...el.getElementsByTagNameNS("*", name)] : []);
const words = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();

const decode = (s) => { try { return decodeURIComponent(s); } catch (_) { return s; } };

// "../img/a%20b.png#x" seen from "OPS/text/ch1.xhtml" → { path: "OPS/img/a b.png", id: "x" };
// null for a link that leaves the book.
function resolve(from, href) {
  if (!href || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) return null;
  const [file, id = ""] = href.split("#");
  if (!file) return { path: from, id: decode(id) };
  const parts = file.startsWith("/") ? [] : from.split("/").slice(0, -1);
  decode(file.split("?")[0]).split("/").forEach((p) => {
    if (p === "..") parts.pop();
    else if (p && p !== ".") parts.push(p);
  });
  return { path: parts.join("/"), id: decode(id) };
}
const keyOf = (r) => (r ? r.path + (r.id ? `#${r.id}` : "") : null);

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  return doc.getElementsByTagName("parsererror").length ? null : doc;
}

// Pages should be strict XHTML; many aren't. The forgiving HTML parser reads
// the rest, once <a id="x"/> is written out (HTML would leave it open and
// swallow the page).
function parsePage(text) {
  const doc = new DOMParser().parseFromString(text, "application/xhtml+xml");
  if (!doc.getElementsByTagName("parsererror").length && all(doc, "body").length) return doc;
  const closed = text.replace(/<\?xml[^>]*\?>/, "").replace(/<(a|abbr|b|div|em|i|p|script|span|strong|sub|sup|td|th|title)\b([^<>]*)\/>/gi, "<$1$2></$1>");
  return new DOMParser().parseFromString(closed, "text/html");
}

// ---------------------------------------------------------------------------
// The book's styling: a short list of properties
// ---------------------------------------------------------------------------

const RELATIVE = /^-?[\d.]+(em|rem|%)$/;
const PROPS = {
  "font-style": () => true,
  "font-weight": () => true,
  "font-variant-caps": () => true,
  "text-align": () => true,
  "text-transform": () => true,
  "text-decoration-line": () => true,
  "vertical-align": (v) => /^[a-z-]+$/.test(v),
  "white-space": () => true,
  "white-space-collapse": () => true,
  "list-style-type": (v) => /^[a-z-]+$/.test(v),
  "display": (v) => v === "none",
  "font-size": (v) => RELATIVE.test(v) || /^(smaller|larger|(xx?-)?(small|large)|medium)$/.test(v),
  "text-indent": (v) => RELATIVE.test(v) || /^0(px)?$/.test(v),
  "margin-left": (v) => RELATIVE.test(v) && !v.startsWith("-"),
};
function safeStyle(style, skip = []) {
  return Object.entries(PROPS).map(([name, ok]) => {
    const v = style.getPropertyValue(name);
    return v && !skip.includes(name) && ok(v) ? `${name}: ${v};` : "";
  }).filter(Boolean).join(" ");
}

// The book's class names get a "b-" in front (here and on its elements), so
// they can't pick up the reader's own styles.
function safeCss(text, path) {
  const sheet = new CSSStyleSheet();
  try { sheet.replaceSync(text); } catch (_) { return ""; }
  const rules = [];
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule)) continue;
    for (const one of rule.selectorText.split(",")) {
      const sel = one.trim();
      if (/[#:[\]()]/.test(sel)) continue;                      // ids, states, attributes: rarely matter
      const whole = /^(html\s*>?\s*)?(html|body)\b\S*$/.test(sel);
      const css = safeStyle(rule.style, whole ? ["font-size", "margin-left", "display", "text-indent"] : []);
      if (!css) continue;
      const scoped = whole ? "&" : sel.replace(/^(html|body)\S*\s*>?\s*/, "").replace(/\.(-?[_a-zA-Z])/g, ".b-$1");
      rules.push(`${scoped} { ${css} }`);
    }
  }
  return rules.length ? `[data-css~="${cssKey(path)}"] {\n${rules.join("\n")}\n}\n` : "";
}
export const cssKey = (path) => encodeURIComponent(path);

// ---------------------------------------------------------------------------
// A page of the book → a clean copy
// ---------------------------------------------------------------------------

function cleanPage(doc, path, anchors) {
  const root = document.createElement("div");
  root.className = "book-body";
  let waiting = [];   // ids of dropped elements: they belong to what comes next

  function mark(id, el) { if (id && !anchors.has(`${path}#${id}`)) anchors.set(`${path}#${id}`, el); }

  function picture(href, alt, from) {
    const at = resolve(path, href);
    if (!at) return null;                 // a picture on the web: not fetched
    const img = document.createElement("img");
    img.dataset.src = at.path;
    img.alt = alt || "";
    for (const side of ["width", "height"]) {
      const v = from?.getAttribute(side);
      if (/^\d+(px)?$/.test(v || "")) img.setAttribute(side, parseInt(v, 10));
    }
    return img;
  }

  // <mfenced> (brackets around something) is old MathML that Chrome no longer
  // draws: matrices lost their brackets. Written out as ordinary signs.
  function fenced(node) {
    const row = document.createElementNS(MATHML, "mrow");
    const sign = (s, fence) => {
      if (!s) return;
      const mo = document.createElementNS(MATHML, "mo");
      mo.textContent = s;
      if (fence) mo.setAttribute("fence", "true");
      row.appendChild(mo);
    };
    const seps = [...(node.getAttribute("separators") ?? ",").replace(/\s/g, "")];
    sign((node.getAttribute("open") ?? "(").trim(), true);
    [...node.children].forEach((c, i) => {
      if (i) sign(seps[Math.min(i, seps.length) - 1]);
      const k = math(c);
      if (k) row.appendChild(k);
    });
    sign((node.getAttribute("close") ?? ")").trim(), true);
    return row;
  }

  function math(node) {
    if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.nodeValue);
    if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== MATHML || DROP.has(node.localName)) return null;
    if (node.localName === "mfenced") return fenced(node);
    const el = document.createElementNS(MATHML, node.localName);
    for (const a of node.attributes) {
      if (/^[a-z-]+$/.test(a.name) && !/^(on|href$|src$|style$|id$|class$|xmlns)/.test(a.name)) el.setAttribute(a.name, a.value);
    }
    node.childNodes.forEach((c) => { const k = math(c); if (k) el.appendChild(k); });
    return el;
  }

  function copy(node, into) {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      const text = node.nodeValue.replace(/\u00ad/g, "");      // hidden hyphens would end up in notes
      if (text) into.appendChild(document.createTextNode(text));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const name = node.localName.toLowerCase();
    const id = node.getAttribute("id") || node.getAttribute("name");
    let el = null;

    if (node.namespaceURI === MATHML && name === "math") el = math(node);
    else if (name === "svg") {
      const images = all(node, "image");
      if (images.length === 1 && !words(node)) {                // how most covers are done
        el = picture(images[0].getAttribute("href") || images[0].getAttributeNS("http://www.w3.org/1999/xlink", "href"), "", null);
      } else {                                                  // a drawing: shown as a picture, where nothing in it can run
        el = document.createElement("img");
        el.dataset.svg = new XMLSerializer().serializeToString(node);
        el.alt = words(kid(node, "title"));
      }
    } else if (DROP.has(name)) {
      if (id) waiting.push(id);
      return;
    } else if (name === "img" || name === "image") {
      el = picture(node.getAttribute("src"), node.getAttribute("alt"), node);
    } else if (!KEEP.has(name)) {                               // unknown wrapper: its contents stay
      if (id) waiting.push(id);
      node.childNodes.forEach((c) => copy(c, into));
      return;
    } else {
      el = document.createElement(name);
      for (const a of node.attributes) if (ATTRS.has(a.name)) el.setAttribute(a.name, a.value);
      if (name === "ol" && /^[aAiI1]$/.test(node.getAttribute("type") || "")) el.setAttribute("type", node.getAttribute("type"));
      if (name === "a") {
        const href = node.getAttribute("href") || "";
        const at = resolve(path, href);
        if (at && href) { el.dataset.target = keyOf(at); el.href = "#"; }
        else if (/^(https?|mailto):/i.test(href)) { el.href = href; el.target = "_blank"; el.rel = "noopener noreferrer"; }
      }
      const inline = node.getAttribute("style");
      if (inline) {
        const probe = document.createElement("i");
        probe.style.cssText = inline;
        const css = safeStyle(probe.style);
        if (css) el.style.cssText = css;
      }
    }
    if (!el) { if (id) waiting.push(id); return; }

    const cls = (node.getAttribute("class") || "").split(/\s+/).filter(Boolean).map((c) => `b-${c}`).join(" ");
    if (cls && el.namespaceURI === XHTML) el.setAttribute("class", cls);
    waiting.forEach((w) => mark(w, el));
    waiting = [];
    mark(id, el);
    into.appendChild(el);
    if (KEEP.has(name) && name !== "img") node.childNodes.forEach((c) => copy(c, el));
  }

  const body = all(doc, "body")[0];
  if (body) {
    mark(body.getAttribute("id"), root);
    const cls = (body.getAttribute("class") || "").split(/\s+/).filter(Boolean).map((c) => `b-${c}`);
    if (cls.length) root.classList.add(...cls);
    const dir = body.getAttribute("dir") || doc.documentElement.getAttribute("dir");
    if (dir) root.setAttribute("dir", dir);
    const lang = doc.documentElement.getAttribute("lang") || doc.documentElement.getAttribute("xml:lang");
    root.setAttribute("lang", lang || "en");                    // hyphenation needs one
    body.childNodes.forEach((c) => copy(c, root));
  }
  waiting.forEach((w) => mark(w, root));
  return root;
}

// ---------------------------------------------------------------------------
// Table of contents: EPUB 3 (a nav list) or EPUB 2 (toc.ncx)
// ---------------------------------------------------------------------------

function navToc(doc, path) {
  const navs = all(doc, "nav");
  const nav = navs.find((n) => (n.getAttributeNS(OPS, "type") || n.getAttribute("epub:type") || "").split(/\s+/).includes("toc")) || navs[0];
  const level = (ol) => kids(ol, "li").map((li) => {
    const link = all(li, "a").find((a) => a.closest("li") === li);
    const items = kid(li, "ol") ? level(kid(li, "ol")) : [];
    return { title: words(link || kid(li, "span")), target: link ? keyOf(resolve(path, link.getAttribute("href"))) : items[0]?.target ?? null, items };
  }).filter((it) => it.title && it.target);
  return nav ? level(all(nav, "ol")[0]) : [];
}

function ncxToc(doc, path) {
  const level = (el) => kids(el, "navPoint").map((p) => ({
    title: words(kid(p, "navLabel")),
    target: keyOf(resolve(path, kid(p, "content")?.getAttribute("src"))),
    items: level(p)
  })).filter((it) => it.title && it.target);
  return level(all(doc, "navMap")[0]);
}

// ---------------------------------------------------------------------------

// Books bought in a store are usually locked. Scrambled fonts alone (allowed
// by the EPUB rules, and we don't use the book's fonts) are not a lock.
async function isLocked(zip) {
  const text = await zip.readText("META-INF/encryption.xml");
  if (!text) return false;
  return all(parseXml(text), "EncryptedData").some((d) =>
    !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/.test(all(d, "EncryptionMethod")[0]?.getAttribute("Algorithm") || ""));
}

export async function readEpub(buffer) {
  const zip = openZip(buffer, ".epub");
  const container = await zip.readText("META-INF/container.xml");
  const opfPath = container && all(parseXml(container), "rootfile")[0]?.getAttribute("full-path");
  const opf = opfPath && parseXml(await zip.readText(opfPath) || "");
  if (!opf) throw new Error("this isn't an ebook (.epub) file");
  if (await isLocked(zip)) {
    throw new Error("it's locked with copy protection (DRM), so only the store's own app can open it");
  }

  const files = new Map();   // manifest id → { path, type, props }
  const types = new Map();   // path → media type
  all(opf, "item").forEach((it) => {
    const at = resolve(opfPath, it.getAttribute("href"));
    if (!at) return;
    const type = it.getAttribute("media-type") || "";
    files.set(it.getAttribute("id"), { path: at.path, type, props: (it.getAttribute("properties") || "").split(/\s+/) });
    types.set(at.path, type);
  });

  const anchors = new Map();
  const sections = [];
  const cssPaths = new Set();
  const spine = all(opf, "spine")[0];
  for (const ref of kids(spine, "itemref")) {
    const file = files.get(ref.getAttribute("idref"));
    if (!file || !/html|xml/.test(file.type) || /svg/.test(file.type) || sections.some((s) => s.path === file.path)) continue;
    const text = await zip.readText(file.path);
    if (!text) continue;
    const doc = parsePage(text);
    const styles = all(doc, "link")
      .filter((l) => /stylesheet/i.test(l.getAttribute("rel") || ""))
      .map((l) => resolve(file.path, l.getAttribute("href"))?.path).filter(Boolean);
    styles.forEach((p) => cssPaths.add(p));
    const body = cleanPage(doc, file.path, anchors);
    anchors.set(file.path, body);
    sections.push({ path: file.path, body, styles });
  }
  if (!sections.length) throw new Error("there are no pages in it");

  let css = "";
  for (const p of cssPaths) css += safeCss(await zip.readText(p) || "", p);

  let toc = [];
  const nav = [...files.values()].find((f) => f.props.includes("nav"));
  if (nav) toc = navToc(parsePage(await zip.readText(nav.path) || ""), nav.path);
  if (!toc.length) {
    const ncx = files.get(spine?.getAttribute("toc")) || [...files.values()].find((f) => /dtbncx/.test(f.type));
    const doc = ncx && parseXml(await zip.readText(ncx.path) || "");
    if (doc) toc = ncxToc(doc, ncx.path);
  }
  while (toc.length === 1 && toc[0].items.length) toc = toc[0].items;   // one entry (the book's name) holding the chapters

  const meta = all(opf, "metadata")[0];
  return {
    title: words(all(meta, "title")[0]),
    author: all(meta, "creator").map(words).filter(Boolean).join(", "),
    sections, toc, css, anchors,
    async image(path) {
      const data = await zip.read(path);
      return data ? new Blob([data], { type: types.get(path) || (/\.svg$/i.test(path) ? "image/svg+xml" : "") }) : null;
    }
  };
}
