// Q-notes — changes to your notes made in the web app (the PC app or the
// phone with editing on), as small steps. One copy for the web app (applies
// them to its own copy at once) and the extension (applies the ones the
// server queued for it: background/bg_phone.js). The server applies the same
// steps to your notes in Python (server/app.py apply_change): keep the two in
// step.
//
//   LnChanges.apply(lazynotes, change) → true if anything changed
//
// change: { kind, course, topic?, at (ISO), … }
//   add_course    { course }
//   add_topic     { course, topic }
//   put_note      { course, topic, id, box: "notes" | "highlights", set: {fields}, new? }
//                 changes those fields; with new: true, makes the note if it isn't there
//                 (an edit of a note deleted elsewhere is dropped, never half-made)
//   del_note      { course, topic, id }
//   rename_course { course, to } · rename_topic { course, topic, to }
//   del_topic     { course, topic } · del_course { course }
//
// Names match ignoring capitals and spaces ("BME213" = "bme213 "). A note
// is looked for by its id in the named topic first, then everywhere (a topic
// renamed on the other device). An edit made here never undoes a later edit
// made in the extension (note.edited newer than change.at).
globalThis.LnChanges = (() => {
  "use strict";
  const tidy = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const same = (a, b) => tidy(a).toLowerCase() === tidy(b).toLowerCase();
  const KINDS = ["add_course", "add_topic", "put_note", "del_note", "rename_course", "rename_topic", "del_topic", "del_course"];
  const FIELDS = ["text", "category", "indent", "order", "annotation", "context", "sourceUrl", "sourceTitle", "anchor",
    "timestamp", "edited", "image", "fromAi", "lv", "lv1Indent"];

  const findKey = (obj, name) => Object.keys(obj || {}).find((k) => same(k, name));
  function courseOf(ln, name, make) {
    ln.courses = ln.courses || {};
    let k = findKey(ln.courses, name);
    if (!k && make && tidy(name)) { k = tidy(name).slice(0, 120); ln.courses[k] = { level: "", semester: "", details: "", topics: {} }; }
    return k ? ln.courses[k] : null;
  }
  function topicOf(course, name, make) {
    if (!course) return null;
    course.topics = course.topics || {};
    let k = findKey(course.topics, name);
    if (!k && make && tidy(name)) { k = tidy(name).slice(0, 80); course.topics[k] = { created: new Date().toISOString(), lv: 2, highlights: {}, notes: {} }; }
    return k ? course.topics[k] : null;
  }
  // → { topic, box, note } where the note with this id lives, or null.
  function findNote(ln, ch) {
    const look = (t) => {
      if (!t) return null;
      for (const box of ["notes", "highlights"]) if (t[box] && Object.prototype.hasOwnProperty.call(t[box], ch.id)) return { topic: t, box, note: t[box][ch.id] };
      return null;
    };
    const here = look(topicOf(courseOf(ln, ch.course, false), ch.topic, false));
    if (here) return here;
    for (const c of Object.values(ln.courses || {})) for (const t of Object.values(c?.topics || {})) { const f = look(t); if (f) return f; }
    return null;
  }
  function clean(set) {
    const out = {};
    FIELDS.forEach((f) => { if (set && Object.prototype.hasOwnProperty.call(set, f)) out[f] = set[f]; });
    if (typeof out.text === "string") out.text = out.text.slice(0, 20000);
    if ("indent" in out) out.indent = Math.max(0, Math.min(20, Math.round(Number(out.indent) || 0)));
    return out;
  }

  function apply(ln, ch) {
    if (!ln || !ch || !KINDS.includes(ch.kind)) return false;
    ln.courses = ln.courses || {};
    switch (ch.kind) {
      case "add_course": {
        if (findKey(ln.courses, ch.course) || !tidy(ch.course)) return false;
        courseOf(ln, ch.course, true);
        return true;
      }
      case "add_topic": {
        const c = courseOf(ln, ch.course, true);
        if (!c || findKey(c.topics, ch.topic) || !tidy(ch.topic)) return false;
        topicOf(c, ch.topic, true);
        return true;
      }
      case "put_note": {
        if (!ch.id) return false;
        const set = clean(ch.set);
        const found = findNote(ln, ch);
        if (found) {
          if (found.note?.edited && ch.at && String(found.note.edited) > String(ch.at)) return false;   // changed later elsewhere
          Object.assign(found.note, set);
          if (set.indent === 0) delete found.note.indent;
          if (found.topic.lv === 2) found.note.lv = 2;
          return true;
        }
        if (!ch.new || typeof set.text !== "string") return false;   // an edit of a note that's gone
        const t = topicOf(courseOf(ln, ch.course, true), ch.topic, true);
        if (!t) return false;
        const box = ch.box === "highlights" ? "highlights" : "notes";
        t[box] = t[box] || {};
        const note = { ...set };
        if (!note.indent) delete note.indent;
        if (!note.timestamp) note.timestamp = ch.at || new Date().toISOString();
        if (!("edited" in note)) note.edited = null;
        if (t.lv === 2) note.lv = 2;
        t[box][ch.id] = note;
        return true;
      }
      case "del_note": {
        const found = ch.id && findNote(ln, ch);
        if (!found) return false;
        delete found.topic[found.box][ch.id];
        return true;
      }
      case "rename_course": {
        const k = findKey(ln.courses, ch.course), to = tidy(ch.to).slice(0, 120);
        if (!k || !to || k === to || Object.keys(ln.courses).some((x) => x !== k && same(x, to))) return false;
        ln.courses = Object.fromEntries(Object.entries(ln.courses).map(([n, v]) => [n === k ? to : n, v]));
        return true;
      }
      case "rename_topic": {
        const c = courseOf(ln, ch.course, false);
        const k = c && findKey(c.topics, ch.topic), to = tidy(ch.to).slice(0, 80);
        if (!k || !to || k === to || Object.keys(c.topics).some((x) => x !== k && same(x, to))) return false;
        c.topics = Object.fromEntries(Object.entries(c.topics).map(([n, v]) => [n === k ? to : n, v]));
        return true;
      }
      case "del_topic": {
        const c = courseOf(ln, ch.course, false);
        const k = c && findKey(c.topics, ch.topic);
        if (!k) return false;
        delete c.topics[k];
        return true;
      }
      case "del_course": {
        const k = findKey(ln.courses, ch.course);
        if (!k) return false;
        delete ln.courses[k];
        return true;
      }
    }
    return false;
  }
  return { KINDS, FIELDS, apply, same, tidy };
})();
