// Q-notes — page-only marks (the owner's "material-only highlights").
//
// Why: notes are rewritten in your own words, so not every line worth
// marking in a PDF / slides / Word file belongs in the notes. A page mark
// is painted on the material (blue, so it's told apart from the yellow
// of saved notes) and is NOT a note: it never shows in Study, All notes,
// exports or the phone.
//
// Kept apart from the notes on purpose, under their own storage key, so
// nothing that reads notes can ever pick them up:
//   lnPageMarks = { [id]: { text, sourceUrl, sourceTitle, anchor, at } }
// It goes into the Settings backup file (that saves all of storage), but
// not into sync.
//
// Made in the readers' save pop-up: "Page only" (key P). Selecting the same
// words again offers "Unmark".

globalThis.LnPageMarks = (() => {
  "use strict";
  const KEY = "lnPageMarks";
  const squash = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  const base = (u) => String((globalThis.lnOwnLink ? lnOwnLink(u) : u) || "").split("#")[0];
  const pageOf = (m) => m?.anchor?.page ?? null;

  async function all() {
    try { return (await chrome.storage.local.get(KEY))[KEY] || {}; } catch (_) { return {}; }
  }

  // The mark already made on these words, on this document and page.
  function find(marks, { text, sourceUrl, anchor }) {
    const t = squash(text), b = base(sourceUrl), p = pageOf({ anchor });
    if (!t) return null;
    return Object.keys(marks || {}).find((id) => {
      const m = marks[id];
      return squash(m.text) === t && base(m.sourceUrl) === b && (p == null || pageOf(m) == null || pageOf(m) === p);
    }) || null;
  }

  // Mark, or unmark when these words are already marked. Says which it did.
  async function toggle(entry) {
    const marks = await all();
    const hit = find(marks, entry);
    if (hit) delete marks[hit];
    else {
      const id = `pm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      marks[id] = {
        text: String(entry.text || "").trim(),
        sourceUrl: entry.sourceUrl || null,
        sourceTitle: entry.sourceTitle || null,
        anchor: entry.anchor || null,
        at: Date.now()
      };
    }
    await chrome.storage.local.set({ [KEY]: marks });
    return hit ? "removed" : "added";
  }

  // Shaped like saved highlights ([id, note] pairs), so each reader finds
  // and paints them with the same matching it uses for notes.
  const asHighlights = (marks) =>
    Object.entries(marks || {}).map(([id, m]) => [id, { ...m, category: "page only", pageOnly: true }]);

  return { KEY, all, find, toggle, asHighlights };
})();
