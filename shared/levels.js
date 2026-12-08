// Q-notes — note levels: what each note sits under, and how far in it's drawn.
// One copy for the extension's pages (a <script>), the background (imports
// it) and the phone app (/shared/levels.js), so all three agree.
//
// A topic's levels are saved one of two ways:
//  · v1 (until 2026-12-08): guessed. A list point was saved at its head's
//    level but drawn one step in, and who owns what was guessed from the
//    types (guessParents); the drawn depth was worked out from that
//    (guessDepths). 3 levels at most.
//  · v2 (note.lv === 2), "what you see is what's saved" (owner, 2026-12-08):
//    a note's saved level IS the level it's drawn at, and it sits under the
//    nearest note above it that's further out (outlineParents). No 3-level
//    limit (MAX is only a safety cap).
// The background converts every topic once (convert): saved level := drawn
// level, so the topic looks exactly as before; the old level is kept on the
// note as lv1Indent. Headers and sub topics are sections in both: a header
// holds everything down to the next header, a sub topic down to the next
// sub topic or header, and both are drawn at the left edge.
//
//   LnLevels.MAX · isV2(notes) · parents(notes) → Map(id → parent id | null)
//   depths(notes, parent?) → Map(id → steps in) · convert(notes) → changes
//   nextLevel(notes, afterIndex, category, { followLists }) → level (v2)
// notes: [{ id, kind ("typed" | other), category, indent, text, lv }] in the
// order they're shown.
globalThis.LnLevels = (() => {
  "use strict";
  const MAX = 20;
  const SECTION = new Set(["header", "sub topic"]);
  const isSection = (n) => !!n && n.kind !== "typed" && SECTION.has(n.category);
  const isPoint = (n) => !!n && n.kind !== "typed" && n.category === "list point";
  const isV2 = (notes) => (notes || []).some((n) => n && n.lv === 2);
  const L1 = (n) => Math.max(0, Math.min(3, n?.indent || 0));
  const L2 = (n) => Math.max(0, Math.min(MAX, Math.round(n?.indent || 0)));

  // ── v1: guessed (kept as it was, to read old topics and to convert them) ──
  // A Header holds everything down to the next Header; a Sub topic down to
  // the next Sub topic or Header; a List head (or a Plain line right above
  // list points, which shows as one) holds the list points after it.
  // Indented notes belong to the nearest less indented note above them.
  function guessParents(notes) {
    const parent = new Map();
    let header = null, sub = null;
    // Open lists, outermost first: { id, lvl }. A list stays open through
    // notes nested deeper than its head and ends at a note level with it or
    // further out.
    let lists = [];
    let lastAt = [];
    const nested = (n) => {
      const id = String(n.id), lvl = L1(n);
      if (lvl > 0) for (let k = lvl - 1; k >= 0; k--) if (lastAt[k] != null) { parent.set(id, lastAt[k]); break; }
    };
    notes.forEach((n, i) => {
      const id = String(n.id);
      const c = n.kind === "typed" ? "typed" : n.category;
      const lvl = L1(n);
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
        if (!h || lvl > h.lvl) nested(n);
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

    // A List head, or a Plain line (or a typed "Term:" line) with list
    // points after it at its level or deeper: straight after it, or after
    // notes nested under it.
    function leadsList(list, i) {
      const n = list[i];
      if (n.kind !== "typed" && n.category === "list head") return true;
      const typedTerm = n.kind === "typed" && /[:：]\s*$/.test(String(n.text || "").trim().split("\n")[0]);
      if (!(n.kind !== "typed" && n.category === "generic") && !typedTerm) return false;
      const lvl = L1(n);
      if (isPoint(list[i + 1]) && L1(list[i + 1]) >= lvl) return true;
      let j = i + 1;
      while (j < list.length && L1(list[j]) > lvl && !isPoint(list[j]) && !isSection(list[j])) j++;
      return j > i + 1 && isPoint(list[j]) && L1(list[j]) === lvl;
    }
  }

  // How many steps in each note is drawn (v1): one more than the note it
  // sits under, plus any extra levels it's indented past it; sections at 0.
  function guessDepths(notes, parent) {
    const byId = new Map(notes.map((n) => [String(n.id), n]));
    const vd = new Map();
    notes.forEach((n) => {
      const id = String(n.id);
      if (isSection(n)) { vd.set(id, 0); return; }
      const oid = parent.get(id), owner = byId.get(oid);
      vd.set(id, owner && !isSection(owner) && vd.has(oid) ? vd.get(oid) + 1 + Math.max(0, L1(n) - L1(owner) - 1) : L1(n));
    });
    return vd;
  }

  // ── v2: what you see is what's saved ──
  function outlineParents(notes) {
    const parent = new Map();
    let header = null, sub = null, stack = [];   // stack: { id, lvl }, outermost first
    notes.forEach((n) => {
      const id = String(n.id);
      if (isSection(n)) {
        if (n.category === "header") { parent.set(id, null); header = id; sub = null; }
        else { parent.set(id, header); sub = id; }
        stack = [];
        return;
      }
      const lvl = L2(n);
      while (stack.length && stack[stack.length - 1].lvl >= lvl) stack.pop();
      parent.set(id, stack.length ? stack[stack.length - 1].id : (sub || header));
      stack.push({ id, lvl });
    });
    return parent;
  }

  function parents(notes) {
    return isV2(notes) ? outlineParents(notes) : guessParents(notes);
  }
  function depths(notes, parent) {
    if (!isV2(notes)) return guessDepths(notes, parent || guessParents(notes));
    const vd = new Map();
    notes.forEach((n) => vd.set(String(n.id), isSection(n) ? 0 : L2(n)));
    return vd;
  }

  // v1 → v2 for one topic's notes (in order): each note's new level is the
  // depth it's drawn at now. Returns [{ id, kind, indent, lv1Indent }] for
  // the notes whose saved level changes (sections never do).
  function convert(notes) {
    if (isV2(notes)) return [];
    const d = guessDepths(notes, guessParents(notes));
    const out = [];
    notes.forEach((n) => {
      if (isSection(n)) return;
      const now = n.indent || 0, want = d.get(String(n.id)) || 0;
      if (want !== now) out.push({ id: n.id, kind: n.kind === "typed" ? "typed" : "highlight", indent: want, lv1Indent: now });
    });
    return out;
  }

  // The level a new note gets (v2), written after notes[after] (-1: at the
  // start). Keeps you where you're writing, the way it always looked:
  //  · Header, Sub topic, List head: at the left edge.
  //  · Right after a note that has notes under it: one level in (inside it,
  //    above them).
  //  · A list point: beside the point above; one in under a list head (or a
  //    "Term:" line); after an explanation under a point, back with the points.
  //  · Anything else after a list point: the list's own level (the list ends).
  //  · Anything else: the level of the note above.
  // followLists (Settings › Old ways): only list points follow, the rest
  // start at the left.
  function nextLevel(notes, after, category, { followLists = false } = {}) {
    if (category === "header" || category === "sub topic" || category === "list head") return 0;
    const a = notes[after];
    if (!a || isSection(a)) return 0;
    const parent = outlineParents(notes);
    const next = notes[after + 1];
    if (next && parent.get(String(next.id)) === String(a.id)) return Math.min(MAX, L2(a) + 1);
    if (followLists && category !== "list point") return 0;
    const heads = (n) => (n.kind !== "typed" && n.category === "list head") ||
      ((n.kind === "typed" || n.category === "generic") && /[:：]\s*$/.test(String(n.text || "").trim().split("\n")[0]));
    if (category === "list point") {
      if (isPoint(a)) return L2(a);
      if (heads(a)) return Math.min(MAX, L2(a) + 1);
      for (let p = parent.get(String(a.id)); p; p = parent.get(p)) {
        const o = notes.find((n) => String(n.id) === p);
        if (!o || isSection(o)) break;
        if (isPoint(o)) return L2(o);
      }
      return L2(a);
    }
    if (isPoint(a)) return Math.max(0, L2(a) - 1);
    return L2(a);
  }

  return { MAX, SECTION, isSection, isV2, parents, depths, convert, nextLevel, guessParents, guessDepths, outlineParents };
})();
