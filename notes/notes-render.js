// Q-notes — shared note rendering for the side panel and the viewer.
// Plain script (no modules on these pages). Styles live in notes.css.
//
// Each category renders as what it is in a set of notes — a heading, a
// bullet, a formula — instead of a generic card with a label.

const CATEGORY_LABELS = {
  "header":     "Header",
  "sub topic":  "Sub topic",
  "definition": "Definition",
  "formula":    "Formula",
  "list head":  "List head",
  "list point": "List point",
  "summary":    "Summary",
  "generic":    "Plain",       // was "Generic"
  "note":       "Important",   // was "Note"
  "figure":     "Figure",      // a snipped picture (readers' Snip / Save image)
  "table":      "Table"        // rows and cells (tabs, | or 2+ spaces between cells)
};

// The types offered when saving or changing one, in pick order (number keys
// 1-8, Plain = 0). A Plain line right above list points also acts as their
// list head.
const PICK_TYPES = ["header", "sub topic", "definition", "formula", "list point", "note", "summary", "list head", "table", "generic"];

// A table's text → rows of cells. Rows are lines; cells are split by tabs
// (a table copied from a web page), else by "|", else by 2+ spaces.
// A title line over a table (rows with tabs or pipes, the title without):
// "Table 1: Roles of Cellular Organelles". "" when there's none.
function tableCaption(text) {
  const lines = String(text ?? "").split(/\n/).filter((l) => l.trim());
  if (lines.length < 2) return "";
  const sep = lines.some((l) => l.includes("\t")) ? "\t" : lines.filter((l) => l.includes("|")).length >= 2 ? "|" : null;
  return sep && !lines[0].includes(sep) && lines.slice(1).some((l) => l.includes(sep)) ? lines[0].trim() : "";
}

// Rows of cells. A line break inside a cell is kept as U+2028 (a table
// rebuilt from a PDF, pdfreader-host.js).
function parseTable(text) {
  let lines = String(text ?? "").split(/\n/).map((l) => l.replace(/[ \t\r\f\v]+$/, "")).filter((l) => l.trim());
  if (tableCaption(text)) lines = lines.slice(1);
  const by = lines.some((l) => l.includes("\t")) ? /\t/
    : lines.filter((l) => l.includes("|")).length >= Math.ceil(lines.length / 2) ? /\|/ : /\s{2,}/;
  let rows = lines.map((l) => {
    let cells = l.split(by).map((c) => c.trim());
    if (by.source === "\\|") { if (cells[0] === "") cells.shift(); if (cells[cells.length - 1] === "") cells.pop(); }
    return cells;
  }).filter((r) => !(r.length && r.every((c) => /^:?-{2,}:?$/.test(c))));   // markdown |---| line
  const width = Math.max(1, ...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array(width - r.length).fill("")]);
}

function renderTable(text) {
  const table = document.createElement("table");
  table.className = "note-table";
  const cap = tableCaption(text);
  if (cap) table.createCaption().textContent = cap;
  parseTable(text).forEach((cells, i) => {
    const tr = table.insertRow();
    cells.forEach((c) => {
      const cell = document.createElement(i === 0 ? "th" : "td");
      String(c).split("\u2028").forEach((part, k) => {
        if (k) cell.appendChild(document.createElement("br"));
        cell.appendChild(document.createTextNode(part));
      });
      tr.appendChild(cell);
    });
  });
  const wrap = document.createElement("div");
  wrap.className = "note-table-wrap";
  wrap.appendChild(table);
  return wrap;
}

// A short readable name for where a note came from.
function sourceLabel(note) {
  if (note.sourceTitle) return note.sourceTitle;
  if (!note.sourceUrl) return null;
  try {
    const u = new URL(note.sourceUrl);
    return u.protocol.startsWith("http") ? u.hostname.replace(/^www\./, "") : note.sourceUrl;
  } catch (_) {
    return note.sourceUrl;
  }
}

function formatWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, {
    month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" })
  });
}

// note: { text, category, annotation, sourceUrl, sourceTitle, timestamp, edited }
// Returns a <div class="note note--<category>"> with text, annotation and a
// meta line (category · source · date) that shows on hover/focus.
//
// page: draw it as part of a written page (the side panel's Study tab): the
// highlighted words get a marker, so they stand apart from typed notes; a
// definition shows its meaning (the sentence it came from) and a formula its
// context as a caption.
function renderNote(note, { compact = false, page = false } = {}) {
  const el = document.createElement("div");
  el.className = `note note--${(note.category || "summary").replace(/\s+/g, "-")}`;
  if (compact) el.classList.add("note--compact");
  if (page) el.classList.add("note--page");
  el.dataset.id = note.id ?? "";
  el.dataset.colon = /[:：]\s*$/.test(note.text || "") ? "1" : "";
  el.tabIndex = 0;

  // A figure: the picture, with its caption (the note's text) under it.
  if (note.category === "figure" && note.image) {
    const img = document.createElement("img");
    img.className = "note-figure";
    img.src = note.image;
    img.alt = note.text || "Figure";
    img.loading = "lazy";
    img.draggable = false;
    el.appendChild(img);
  }

  const text = document.createElement("div");
  text.className = "note-text";
  if (note.category === "figure") text.textContent = note.text || "";
  else if (note.category === "table") text.appendChild(renderTable(note.text));
  else if (page) fillPageText(text, note);
  else if (note.category === "definition" && splitTerm(note.text)) fillTermDefinition(text, splitTerm(note.text), false);
  else text.textContent = trimBlankLines(note.text);
  // A list head introduces its points: show it with a colon (display only).
  if (note.category === "list head" && !/[:：]\s*$/.test(note.text || "")) {
    const colon = document.createElement("span");
    colon.className = "note-colon";
    colon.textContent = ":";
    text.appendChild(colon);
  }
  el.appendChild(text);

  const caption = page && note.category === "formula" ? squashSpaces(note.context) : "";
  if (caption && caption !== squashSpaces(note.text)) {
    const cap = document.createElement("div");
    cap.className = "note-caption";
    cap.textContent = caption;
    el.appendChild(cap);
  }

  if (note.annotation) {
    const ann = document.createElement("div");
    ann.className = "note-annotation";
    ann.textContent = note.annotation;
    el.appendChild(ann);
  }

  const meta = document.createElement("div");
  meta.className = "note-meta";

  const cat = document.createElement("span");
  cat.className = "note-cat";
  cat.textContent = CATEGORY_LABELS[note.category] || note.category;
  meta.appendChild(cat);

  const label = sourceLabel(note);
  if (label) {
    const a = document.createElement(note.sourceUrl ? "a" : "span");
    a.className = "note-source";
    a.textContent = label;
    if (note.sourceUrl) {
      a.href = note.sourceUrl;
      a.target = "_blank";
      a.rel = "noopener";
      a.title = note.sourceUrl;
      a.addEventListener("click", (e) => e.stopPropagation());  // don't open the editor
    }
    meta.appendChild(a);
  }

  const when = document.createElement("span");
  when.textContent = formatWhen(note.timestamp) + (note.edited ? " · edited" : "");
  meta.appendChild(when);

  el.appendChild(meta);
  return el;
}

// ---------------------------------------------------------------------------
// Written-page mode (renderNote with page: true)
// ---------------------------------------------------------------------------

function squashSpaces(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function markedText(text) {
  const mark = document.createElement("mark");
  mark.className = "hl-mark";
  mark.textContent = text;
  return mark;
}

function fillPageText(el, note) {
  const parts = note.category === "definition" ? splitTerm(note.text) : null;
  if (parts) fillTermDefinition(el, parts, true);
  else if (note.category === "definition") fillDefinition(el, note);
  else el.appendChild(markedText(note.text));
}

// "Viscosity: resistance to flow" / "Viscosity - resistance to flow" ->
// { term, rest }, or null when the text isn't written as term + meaning.
function splitTerm(text) {
  // "Man :" (or just "Man") on its own line, the meaning on the next lines.
  const lines = String(text ?? "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2) {
    // Only when it's clearly a term: it ends with ":" (or a dash), or it's
    // at most 3 words (a wrapped PDF line is usually longer).
    const marked = /[:：\-–—]\s*$/.test(lines[0]);
    const head = lines[0].replace(/\s*[:：\-–—]\s*$/, "");
    if (head && head.length <= 60 && (marked || head.split(/\s+/).length <= 3) && !/[.!?]$/.test(head)) {
      return { term: head, rest: squashSpaces(lines.slice(1).join(" ")) };
    }
  }
  const m = squashSpaces(text).match(/^([^:\-–—]{1,60}?)\s*(?::|\s[-–—]\s)\s*(.+)$/);
  return m && m[2].length > 1 ? { term: m[1], rest: m[2] } : null;
}

// The term in bold, then its meaning: "**Viscosity**: resistance to flow".
function fillTermDefinition(el, { term, rest }, marked) {
  const b = document.createElement("strong");
  b.className = "note-term";
  b.appendChild(marked ? markedText(term) : document.createTextNode(term));
  el.append(b, ": ", marked ? markedText(rest) : rest);
}

// "Mitochondria" + context "… Mitochondria are the organelles that make
// ATP. …" -> "**Mitochondria** are the organelles that make ATP." with the
// term marked. Without the term in the context: "**Term** — context".
function fillDefinition(el, note) {
  const term    = squashSpaces(note.text);
  const context = squashSpaces(note.context);
  const bold = (text) => {
    const b = document.createElement("strong");
    b.appendChild(markedText(text));
    return b;
  };

  // Already a whole sentence (or a long passage): the words around it add
  // nothing but noise, so it shows on its own.
  const wholeSentence = /[.!?]["')\]]?$/.test(term) && /^["'(\[]?[A-Z0-9]/.test(term) && term.split(/\s+/).length >= 5;
  if (!context || context.toLowerCase() === term.toLowerCase() || wholeSentence || term.split(/\s+/).length > 25) {
    // The words before "is / are / means…" are the term: they're marked, so
    // where the whole sentence isn't drawn bold (the Study tab's one big
    // note), the term still stands out ("**Osmosis** is the diffusion…").
    const b = bold(term);
    b.classList.add("def-whole");
    const subj = term.match(/^(.{2,60}?)\s+(?:is|are|was|were|means|refers to|is called|are called|is defined as|describes)\s/i);
    if (subj && subj[1].split(/\s+/).length <= 6) {
      const mark = b.firstChild;
      const t = document.createElement("span");
      t.className = "def-term";
      t.textContent = subj[1];
      mark.replaceChildren(t, term.slice(subj[1].length));
    }
    el.appendChild(b);
    return;
  }

  const at = context.toLowerCase().indexOf(term.toLowerCase());
  if (at === -1) {
    el.append(bold(term), " — ", context);
    return;
  }

  let { start, end } = sentenceAround(context, at, term.length);

  // A "sentence" without full stops can be a whole paragraph: keep it short.
  const MAX_BEFORE = 120;
  const MAX_AFTER  = 200;
  const pre  = at - start > MAX_BEFORE ? "…" : "";
  const post = end - (at + term.length) > MAX_AFTER ? "…" : "";
  if (pre) start = context.lastIndexOf(" ", at - MAX_BEFORE) + 1;
  if (post) {
    const cut = context.indexOf(" ", at + term.length + MAX_AFTER);
    end = cut === -1 ? context.length : cut;
  }

  el.append(
    pre + context.slice(start, at),
    bold(context.slice(at, at + term.length)),
    context.slice(at + term.length, end) + post
  );
}

// Start and end of the sentence of `text` that holds text[at .. at+len).
function sentenceAround(text, at, len) {
  const before  = text.slice(0, at);
  const lastEnd = before.match(/^.*[.!?]\s+/s);
  const start   = lastEnd ? lastEnd[0].length : 0;

  const after   = text.slice(at + len);
  const nextEnd = after.match(/[.!?](\s|$)/);
  const end     = nextEnd ? at + len + nextEnd.index + 1 : text.length;
  return { start, end };
}

// ---------------------------------------------------------------------------
// Typed notes — written in the side panel, not highlighted
// ---------------------------------------------------------------------------

// note: { id, text, timestamp, edited }. Quotes (lines starting ">", often a
// highlight dragged in) show as block quotes. Returns a <div class="note
// note--typed"> with a meta line ("Your note · date") like a highlight's.
// Blank lines at the start/end of a note (a trailing Enter, a PDF selection
// that took the line break with it) only add space: not shown.
let keepEdgeLines = true;
if (globalThis.chrome?.storage?.local) {
  chrome.storage.local.get("lnKeepEdgeLines", (r) => { keepEdgeLines = r?.lnKeepEdgeLines !== false; });
  chrome.storage.onChanged.addListener((c, a) => { if (a === "local" && "lnKeepEdgeLines" in c) keepEdgeLines = c.lnKeepEdgeLines.newValue !== false; });
}
function trimBlankLines(t) {
  return String(t ?? "").replace(/^(?:[ \t]*\r?\n)+/, "").replace(/(?:\r?\n[ \t]*)+$/, "");
}

function renderTypedNote(note) {
  const el = document.createElement("div");
  el.className = "note note--typed";
  el.dataset.id = note.id ?? "";
  el.tabIndex = 0;

  const body = document.createElement("div");
  body.className = "note-text";
  // Empty lines you typed at the edges stay unless Settings says to trim
  // them (lnKeepEdgeLines, on by default since 2026-12-08: the owner uses an
  // empty last line to space blocks apart).
  body.innerHTML = keepEdgeLines
    ? typedNoteHtml(String(note.text ?? ""), { keepEdges: true })
    : typedNoteHtml(trimBlankLines(note.text));   // escaped first: see utils.js
  el.appendChild(body);

  const meta = document.createElement("div");
  meta.className = "note-meta";
  const kind = document.createElement("span");
  kind.className = "note-cat";
  kind.textContent = "Your note";
  const when = document.createElement("span");
  when.textContent = formatWhen(note.timestamp) + (note.edited ? " · edited" : "");
  meta.append(kind, when);
  el.appendChild(meta);

  return el;
}

// ---------------------------------------------------------------------------
// What belongs under what (in page order), and folding
// ---------------------------------------------------------------------------
// A Header holds everything down to the next Header; a Sub topic down to the
// next Sub topic or Header; a List head (or a Plain line right above list
// points, which shows as one) holds the list points straight after it.
// notes: [{ id, category, kind }] in the order they're shown. Typed notes
// (kind "typed") sit under the header/sub topic they follow.
// Returns Map(id → parent id or null).
function noteParents(notes) {
  const parent = new Map();
  let header = null, sub = null;
  // Open lists, outermost first: { id, lvl }. A list stays open through
  // notes nested deeper than its head (the explanation of a point, the
  // meaning under a "Term:" line) and ends at a note level with it or
  // further out (2026-12-08: points after "Passive Transport:" + its
  // meaning had no head).
  let lists = [];
  // Indented notes belong to the nearest note above them that is less
  // indented ("Simple diffusion" owns what you indent under it), whatever
  // type either is. lastAt[level] = the latest note at that indent level.
  let lastAt = [];
  const L = (n) => Math.max(0, Math.min(3, n?.indent || 0));
  const isPoint = (n) => n && n.kind !== "typed" && n.category === "list point";
  const nested = (n) => {
    const id = String(n.id), lvl = L(n);
    if (lvl > 0) for (let k = lvl - 1; k >= 0; k--) if (lastAt[k] != null) { parent.set(id, lastAt[k]); break; }
  };
  notes.forEach((n, i) => {
    const id = String(n.id);
    const c = n.kind === "typed" ? "typed" : n.category;
    const lvl = L(n);
    if (c === "header" || c === "sub topic") {
      if (c === "header") { parent.set(id, null); header = id; sub = null; }
      else { parent.set(id, header); sub = id; }
      lists = []; lastAt = [];
      return;
    }
    const base = sub || header;
    if (c === "list point") {
      // A point outdented past its list head leaves that list and joins
      // the list at its own level (or none).
      while (lists.length && lists[lists.length - 1].lvl > lvl) lists.pop();
      const h = lists[lists.length - 1];
      parent.set(id, h ? h.id : base);
      if (!h || lvl > h.lvl) nested(n);   // deeper than its head: under the point above it
    } else if (leadsList(notes, i)) {
      parent.set(id, base);
      nested(n);
      while (lists.length && lists[lists.length - 1].lvl >= lvl) lists.pop();
      lists.push({ id, lvl });
    } else {
      parent.set(id, base);
      nested(n);
      while (lists.length && lists[lists.length - 1].lvl >= lvl) lists.pop();
    }
    lastAt[lvl] = id;
    lastAt.length = lvl + 1;
  });
  return parent;

  // A List head, or a Plain line (or a typed "Term:" line) with list points
  // after it at its level or deeper: straight after it, or after notes
  // nested under it (its meaning, its explanation).
  function leadsList(list, i) {
    const n = list[i];
    if (n.kind !== "typed" && n.category === "list head") return true;
    const typedTerm = n.kind === "typed" && /[:：]\s*$/.test(String(n.text || "").trim().split("\n")[0]);
    if (!(n.kind !== "typed" && n.category === "generic") && !typedTerm) return false;
    const lvl = L(n);
    if (isPoint(list[i + 1]) && L(list[i + 1]) >= lvl) return true;
    let j = i + 1;
    while (j < list.length && L(list[j]) > lvl && !isPoint(list[j]) && !(list[j].kind !== "typed" && /^(header|sub topic)$/.test(list[j].category))) j++;
    return j > i + 1 && isPoint(list[j]) && L(list[j]) === lvl;
  }
}

// Indenting: what moves along with a note. Its own notes come with it (the
// ones indented under it, or a list head's points), so a list or a nest
// moves as one. A Header / Sub topic owns a whole section, so it only takes
// the notes indented deeper right after it.
// list: the topic's notes in order ({ id, kind, category, indent }).
function noteSubtree(list, note) {
  const i = list.indexOf(note);
  if (i < 0) return [];
  const lvl = note.indent || 0;
  if (note.kind !== "typed" && (note.category === "header" || note.category === "sub topic")) {
    const out = [];
    for (let k = i + 1; k < list.length && (list[k].indent || 0) > lvl; k++) out.push(list[k]);
    return out;
  }
  const parent = noteParents(list), me = String(note.id);
  return list.slice(i + 1).filter((n) => {
    for (let a = parent.get(String(n.id)); a; a = parent.get(a)) if (a === me) return true;
    return false;
  });
}

// What indenting `picked` notes by delta (±1) changes: [{ kind, id, indent }]
// plus the old values for Undo. alone = only the picked notes (Alt+Shift+→,
// or the "old way" setting). A group that would go past 3 levels (or left
// of the edge) stays put, and `stuck` says so.
function indentPlan(list, picked, delta, alone = false) {
  // Notes are drawn by what they sit under, so one step of the saved level
  // can leave a note where it was on screen (a list point one level past
  // its head looks the same as one level with it). Take as many steps as it
  // needs to visibly move, up to the edge or 3 levels (old look: one step).
  const oldLook = globalThis.document?.documentElement?.classList.contains("ln-old-look");
  const first = indentStep(list, picked, delta, alone);
  if (oldLook || !first.items.length || typeof LnReading === "undefined") return first;
  const seen = (plan) => {
    const moved = new Map(plan.items.map((it) => [String(it.id), it.indent]));
    const after = list.map((n) => (moved.has(String(n.id)) ? { ...n, indent: moved.get(String(n.id)) } : n));
    const d = LnReading.drawDepths(after, noteParents(after));
    return picked.map((n) => d.get(String(n.id)));
  };
  const before = (() => { const d = LnReading.drawDepths(list, noteParents(list)); return picked.map((n) => d.get(String(n.id))); })();
  for (let k = 1; k <= 3; k++) {
    const plan = k === 1 ? first : indentStep(list, picked, delta * k, alone);
    if (!plan.items.length || plan.stuck) break;
    if (seen(plan).some((d, i) => d !== before[i])) return plan;
  }
  return first;
}

function indentStep(list, picked, delta, alone = false) {
  const kind = (n) => (n.kind === "typed" ? "typed" : "highlight");
  const taken = new Set(), items = [], undo = [];
  let stuck = 0, blocker = null;
  list.filter((n) => picked.includes(n)).forEach((lead) => {
    if (taken.has(lead)) return;
    const group = [lead, ...(alone ? [] : noteSubtree(list, lead))].filter((n) => !taken.has(n));
    const lv = group.map((n) => n.indent || 0);
    if ((delta > 0 && Math.max(...lv) + delta > 3) || (delta < 0 && (lead.indent || 0) + delta < 0)) {
      stuck++;
      if (delta > 0 && !blocker) blocker = group.find((n) => n !== lead && (n.indent || 0) + delta > 3);
      if (delta < 0 && lead.kind !== "typed" && lead.category === "list point") blocker = lead;
      return;
    }
    group.forEach((n) => {
      taken.add(n);
      const from = n.indent || 0, to = Math.max(0, Math.min(3, from + delta));
      if (to === from) return;
      items.push({ kind: kind(n), id: n.id, indent: to });
      undo.push({ kind: kind(n), id: n.id, indent: from });
    });
  });
  return { items, undo, stuck, blocker };
}

// Why an indent / outdent couldn't happen, in plain words (null: it moved).
function indentStuckText(plan, delta) {
  if (plan.items.length || !plan.stuck) return null;
  if (delta < 0) return plan.blocker ? "Already at the left edge: it's a point of the list above, drawn one step in. To take it out of the list, change its type (⋯ or Alt+M)." : "Already at the left edge.";
  const b = plan.blocker, words = b ? String(b.text || "").replace(/\s+/g, " ").trim() : "";
  return words ? `Can't indent further: “${words.length > 40 ? words.slice(0, 38) + "…" : words}” under it is already 3 levels deep.`
               : "Can't indent further: notes go 3 levels deep at most.";
}

// The heads among them, with how many notes each holds (all levels).
function noteChildren(parent) {
  const kids = new Map();
  parent.forEach((p, id) => {
    for (let a = p; a; a = parent.get(a)) kids.set(a, (kids.get(a) || 0) + 1);
    void id;
  });
  return kids;
}

// Folding: heads get a ▾ / ▸ button; a folded head hides what's under it.
// Folded heads are remembered in this browser (localStorage "ln-folded").
const LnFold = (() => {
  const KEY = "ln-folded";
  let folded;
  try { folded = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch (_) { folded = new Set(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...folded].slice(-3000))); } catch (_) {} };

  // container: the element holding the .note[data-id] elements, in order.
  function apply(container, notes) {
    const parent = noteParents(notes);
    const kids = noteChildren(parent);
    const els = new Map([...container.querySelectorAll(".note[data-id]")].map((el) => [el.dataset.id, el]));
    const hiddenBy = (id) => { for (let a = parent.get(id); a; a = parent.get(a)) if (folded.has(a)) return a; return null; };
    // One step in for each sub topic it's under (and a sub topic's own
    // points under a list head keep their bullet indent on top).
    const cat = new Map(notes.map((n) => [String(n.id), n.kind === "typed" ? "typed" : n.category]));
    els.forEach((el, id) => {
      let subs = 0;
      for (let a = parent.get(id); a; a = parent.get(a)) if (cat.get(a) === "sub topic") subs++;
      if (subs) el.style.setProperty("--group-px", `${subs * 18}px`);
      else el.style.removeProperty("--group-px");
    });
    els.forEach((el, id) => {
      // Who owns it (for the nesting guides and their hover highlight).
      const owner = parent.get(id);
      if (owner) el.dataset.parent = owner; else delete el.dataset.parent;
    });
    LnReading.layout(container, notes, parent, els);
    els.forEach((el, id) => {
      el.querySelectorAll(".fold-btn, .fold-count").forEach((x) => x.remove());
      el.classList.toggle("note--folded-away", !!hiddenBy(id));
      const n = kids.get(id) || 0;
      el.classList.toggle("note--head", n > 0);
      el.classList.toggle("note--folded", n > 0 && folded.has(id));
      if (!n) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "fold-btn";
      b.tabIndex = -1;
      b.textContent = folded.has(id) ? "▸" : "▾";
      b.title = folded.has(id) ? `Show the ${n} note${n === 1 ? "" : "s"} under it (→)` : "Fold what's under it (←)";
      b.setAttribute("aria-label", b.title);
      b.setAttribute("aria-expanded", String(!folded.has(id)));
      b.addEventListener("mousedown", (e) => e.stopPropagation());
      b.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); set(container, notes, id, !folded.has(id)); });
      // Right after the heading's words (the left margin has the drag
      // handle and indent buttons).
      let at = el.querySelector(".note-text") || el;
      // A typed note is made of blocks: end of the last line, not a new line.
      while (at.lastElementChild && /^(P|UL|OL|LI|DIV|BLOCKQUOTE|SPAN)$/.test(at.lastElementChild.tagName) && !at.lastElementChild.matches(".fold-btn,.fold-count")) at = at.lastElementChild;
      at.appendChild(b);
      if (folded.has(id)) {
        const c = document.createElement("span");
        c.className = "fold-count";
        c.textContent = `${n} more`;
        c.addEventListener("click", (e) => { e.stopPropagation(); set(container, notes, id, false); });
        at.appendChild(c);
      }
    });
    LnReading.layout(container, notes, parent, els, true);
  }
  function set(container, notes, id, fold) {
    id = String(id);
    if (fold) folded.add(id); else folded.delete(id);
    save();
    apply(container, notes);
  }
  const isFolded = (id) => folded.has(String(id));
  // A note moved or indented into a folded note stays in sight: open the
  // folds above it (2026-12-08: an indented point vanished into a folded
  // "Simple Diffusion" and the list jumped there).
  function reveal(container, notes, id) {
    const parent = noteParents(notes);
    let changed = false;
    for (let a = parent.get(String(id)); a; a = parent.get(a)) if (folded.delete(a)) changed = true;
    if (changed) { save(); apply(container, notes); }
    return changed;
  }
  return { apply, set, isFolded, reveal };
})();

// ---------------------------------------------------------------------------
// Reading look: the topic reads as one written note (roadmap design A).
// Display only: nothing saved changes, no note moves in order or level.
// - Each note is drawn by who it sits under (noteParents), so the words of
//   notes on one level line up whatever their type, one step (20px) in per
//   level; bullets hang just left of the words; a guide line runs under each
//   owner. (Before, a type's own margin was added to the indent level, so a
//   list point one level out could still look one level in.)
// - The source line under each note goes; a small page tag shows on hover,
//   and a Sources list closes the topic (each document once, its pages).
// - Highlight marker faint; a small gap where a nest ends.
// Settings › Old ways › lnOldNoteLook brings the old look back.
// ---------------------------------------------------------------------------
const LnReading = (() => {
  const STEP = 20;
  const SECTION = new Set(["header", "sub topic"]);

  // The page a note came from: anchor.page, #page=N in its link, or "p. N"
  // in its title.
  function pageOf(n) {
    if (n.anchor?.page) return Number(n.anchor.page);
    const m = String(n.sourceUrl || "").match(/#page=(\d+)/) || String(n.sourceTitle || "").match(/,\s*p\.\s*(\d+)\s*$/);
    return m ? Number(m[1]) : null;
  }
  function docKey(n) {
    const u = String(n.sourceUrl || "").replace(/#.*$/, "");
    return u || String(n.sourceTitle || "").replace(/,\s*p\.\s*\d+\s*$/, "");
  }
  function docName(n) {
    const t = sourceLabel(n) || "";
    return String(t).replace(/,\s*p\.\s*\d+\s*$/, "");
  }
  // [3,4,5,7] → "pp. 3–5, 7"
  function pagesText(pages) {
    const p = [...new Set(pages)].sort((a, b) => a - b);
    if (!p.length) return "";
    const parts = [];
    for (let i = 0; i < p.length; i++) {
      let j = i;
      while (j + 1 < p.length && p[j + 1] === p[j] + 1) j++;
      parts.push(i === j ? `${p[i]}` : `${p[i]}–${p[j]}`);
      i = j;
    }
    return (p.length === 1 ? "p. " : "pp. ") + parts.join(", ");
  }

  // How many steps in each note is drawn: one more than the note it sits
  // under (plus any extra levels it's indented past it); sections at 0.
  function drawDepths(notes, parent) {
    const byId = new Map(notes.map((n) => [String(n.id), n]));
    const isSection = (n) => n && n.kind !== "typed" && SECTION.has(n.category);
    const lvl = (n) => Math.max(0, Math.min(3, n?.indent || 0));
    const vd = new Map();
    notes.forEach((n) => {
      const id = String(n.id);
      if (isSection(n)) { vd.set(id, 0); return; }
      const oid = parent.get(id), owner = byId.get(oid);
      vd.set(id, owner && !isSection(owner) && vd.has(oid) ? vd.get(oid) + 1 + Math.max(0, lvl(n) - lvl(owner) - 1) : lvl(n));
    });
    return vd;
  }

  // Before the fold buttons go on (final = false): depth and guides. After
  // (final = true): page tags, gaps and the Sources list.
  function layout(container, notes, parent, els, final = false) {
    const byId = new Map(notes.map((n) => [String(n.id), n]));
    const isSection = (n) => n && n.kind !== "typed" && SECTION.has(n.category);
    const lvl = (n) => Math.max(0, Math.min(3, n?.indent || 0));
    if (!final) {
      const vd = new Map(), depths = drawDepths(notes, parent);
      notes.forEach((n) => {
        const id = String(n.id), el = els.get(id);
        if (isSection(n)) { vd.set(id, 0); if (el) { delete el.dataset.vd; el.style.removeProperty("--vd-px"); el.style.removeProperty("--vguides"); } return; }
        const oid = parent.get(id);
        const d = depths.get(id) ?? 0;
        let bul = 0;
        vd.set(id, d);
        if (!el) return;
        // Owners above it (not sections), nearest first: guide lines under
        // each, and the bullet shape (• ◦ ▪) counts points since the list head.
        const xs = [];
        let stop = false;
        for (let a = oid; a; a = parent.get(a)) {
          const o = byId.get(a);
          if (!o || isSection(o)) break;
          xs.push(vd.get(a) * STEP + 2);   // under the owner's first letter, close to the words under it
          if (o.kind !== "typed" && o.category === "list head") stop = true;
          if (!stop && o.kind !== "typed" && o.category === "list point") bul++;
        }
        el.dataset.vd = String(d);
        el.dataset.vb = String(Math.min(2, bul));
        el.style.setProperty("--vd-px", `${d * STEP}px`);
        const base = "calc(var(--rb) + 18px + var(--group-px, 0px) + ";
        el.style.setProperty("--vguides", xs.length ? xs.map(() => "linear-gradient(var(--guide), var(--guide))").join(", ") : "none");
        el.style.setProperty("--vgpos", xs.map((x) => `${base}${x}px) 0`).join(", ") || "0 0");
        el.style.setProperty("--vgsize", xs.map(() => "1.5px 100%").join(", ") || "auto");
      });
      return;
    }

    // A small gap where a nest ends (the next note back at the left).
    let prev = null;
    els.forEach((el) => {
      if (el.classList.contains("note--folded-away")) return;
      el.classList.toggle("ln-after-nest", !!(prev && el.dataset.vd === "0" && Number(prev.dataset.vd) > 0));
      prev = el;
    });

    // Page tag on each highlight (shown on hover): where it came from.
    const docs = new Map();
    notes.forEach((n) => {
      const el = els.get(String(n.id));
      if (n.kind === "typed" || !(n.sourceUrl || n.sourceTitle)) return;
      const page = pageOf(n), key = docKey(n);
      if (!docs.has(key)) docs.set(key, { name: docName(n), url: String(n.sourceUrl || "").replace(/#.*$/, ""), firstUrl: n.sourceUrl, pages: [] });
      if (page) docs.get(key).pages.push(page);
      if (!el || el.querySelector(":scope > .note-page-tag")) return;
      const tag = document.createElement(n.sourceUrl ? "a" : "span");
      tag.className = "note-page-tag";
      tag.textContent = page ? `p. ${page}` : (docName(n).length > 22 ? docName(n).slice(0, 20) + "…" : docName(n));
      tag.title = [CATEGORY_LABELS[n.category] || n.category, docName(n) + (page ? `, p. ${page}` : ""), formatWhen(n.timestamp) + (n.edited ? " · edited" : "")].filter(Boolean).join(" · ");
      if (n.sourceUrl) {
        tag.href = n.sourceUrl; tag.target = "_blank"; tag.rel = "noopener";
        tag.addEventListener("click", (e) => e.stopPropagation());
      }
      tag.addEventListener("mousedown", (e) => e.stopPropagation());
      el.appendChild(tag);
    });

    // Sources, once, at the end of the topic.
    let box = container.nextElementSibling?.classList.contains("ln-sources") ? container.nextElementSibling : null;
    if (!docs.size) { box?.remove(); return; }
    if (!box) { box = document.createElement("div"); box.className = "ln-sources"; container.after(box); }
    box.innerHTML = "";
    const h = document.createElement("div");
    h.className = "ln-sources-h";
    h.textContent = "Sources";
    box.appendChild(h);
    docs.forEach((d) => {
      const row = document.createElement("div");
      row.className = "ln-source";
      const a = document.createElement(d.url ? "a" : "span");
      a.textContent = d.name || "Untitled";
      if (d.url) { a.href = d.url; a.target = "_blank"; a.rel = "noopener"; }
      row.appendChild(a);
      const pp = pagesText(d.pages);
      if (pp) { const s = document.createElement("span"); s.className = "ln-source-pages"; s.textContent = ` · ${pp}`; row.appendChild(s); }
      box.appendChild(row);
    });
  }
  return { layout, pageOf, pagesText, drawDepths };
})();

// Settings › Old ways › "Old note look" (lnOldNoteLook).
if (globalThis.chrome?.storage?.local) {
  const setOld = (on) => document.documentElement.classList.toggle("ln-old-look", on === true);
  chrome.storage.local.get("lnOldNoteLook", (r) => setOld(r?.lnOldNoteLook));
  chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.lnOldNoteLook) setOld(c.lnOldNoteLook.newValue); });
}

// Settings › More options › "Indent notes under sub topics" (lnGroupIndent).
if (globalThis.chrome?.storage?.local) {
  const setGroupIndent = (on) => document.documentElement.classList.toggle("ln-no-group-indent", on === false);
  chrome.storage.local.get("lnGroupIndent", (r) => setGroupIndent(r?.lnGroupIndent));
  chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.lnGroupIndent) setGroupIndent(c.lnGroupIndent.newValue); });
  // Settings › "Space between notes": Tight (default) or Roomy (lnNoteGap).
  const setGap = (v) => document.documentElement.classList.toggle("ln-roomy", v === "roomy");
  chrome.storage.local.get("lnNoteGap", (r) => setGap(r?.lnNoteGap));
  chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.lnNoteGap) setGap(c.lnNoteGap.newValue); });
}
