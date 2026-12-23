// Q-notes — the web app. On a phone: reads the notes the extension synced
// (Courses → Topics → a topic's notes, plus search). On a computer (a wide
// window, 2026-12-09): works on its own too: write, edit and file notes
// ("Writing in the web app" below).
// The key lives in localStorage; the last snapshot is cached there too, so
// the page shows something at once (and offline), then refreshes.

(() => {
  const $ = (id) => document.getElementById(id);
  const view = $("view"), title = $("title"), crumb = $("crumb"), status = $("status");
  const backBtn = $("back"), menuBtn = $("menu-btn"), menu = $("menu"), aiBtn = $("ai-btn");
  const searchWrap = $("search-wrap"), search = $("search");

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} }
  };

  let key = store.get("ln-key") || "";
  let snap = null;   // { savedAt, data }
  try { snap = JSON.parse(store.get("ln-snapshot") || "null"); } catch (_) {}

  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const enc = encodeURIComponent, dec = decodeURIComponent;

  // ── Loading ──
  async function load() {
    if (!key) return;
    status.textContent = snap ? `Last synced ${ago(snap.savedAt)} · checking…` : "Loading…";
    try {
      const r = await fetch("/api/snapshot", { headers: { Authorization: `Bearer ${key}` }, cache: "no-store" });
      if (r.status === 401) { key = ""; store.del("ln-key"); route(); keyError("That key didn't work."); return; }
      if (r.status === 404) {
        if (canWrite()) { snap = null; ensureSnap(); outbox.forEach((ch) => LnChanges.apply(snap.data.lazynotes, ch)); if (!editor) route(); flushSoon(0); saveState(); return; }
        snap = null; status.textContent = "Nothing synced yet: turn on sync in the extension, or write notes on a computer."; route(); return;
      }
      if (!r.ok) throw new Error(`server answered ${r.status}`);
      snap = await r.json();
      // What this device changed that the server hasn't got yet, on top.
      if (outbox.length) { ensureSnap(); outbox.forEach((ch) => LnChanges.apply(snap.data.lazynotes, ch)); flushSoon(0); }
      store.set("ln-snapshot", JSON.stringify(snap));
      if (!editor && !(document.activeElement?.matches?.(".cmp-input, .side-form input, .nt-name"))) route();
      else drawSide();
      saveState();
      sendNewTopics();   // topics made here while offline
    } catch (err) {
      status.textContent = snap ? `Offline · showing what was synced ${ago(snap.savedAt)}` : `Couldn't reach the server (${err.message}).`;
    }
  }

  function ago(iso) {
    const t = Date.parse(iso);
    if (!t) return "";
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }

  const courses = () => snap?.data?.lazynotes?.courses || {};

  // ── Topics made on this phone (to file a PDF under). The phone only reads your
  // notes, so a new topic goes to the server (/api/changes) and the extension
  // adds it on its next sync; until it comes back in a sync it's kept here
  // (ln-new-topics [{ course, topic, at, sent }]) and shown with a "New" mark. ──
  const NEW_TOPICS = "ln-new-topics";
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  function newTopics() {
    let list = [];
    try { list = JSON.parse(store.get(NEW_TOPICS) || "[]"); } catch (_) {}
    // Arrived in a sync: no longer only on this phone.
    const left = list.filter((t) => !Object.keys(courses()[t.course]?.topics || {}).some((k) => same(k, t.topic)));
    if (left.length !== list.length) store.set(NEW_TOPICS, JSON.stringify(left));
    return left;
  }
  const newTopicsIn = (course) => newTopics().filter((t) => t.course === course);
  async function sendNewTopics() {
    const list = newTopics();
    let changed = false;
    for (const t of list.filter((x) => !x.sent)) {
      try {
        const r = await fetch("/api/changes", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "add_topic", course: t.course, topic: t.topic }) });
        if (r.ok) { t.sent = true; changed = true; }
      } catch (_) { break; }   // offline: try again next time the app opens
    }
    if (changed) store.set(NEW_TOPICS, JSON.stringify(list));
  }
  // → the topic's name (an existing one with the same name, if any), or "" if no name.
  function addTopic(course, raw) {
    const name = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!name) return "";
    const have = Object.keys(courses()[course]?.topics || {}).find((k) => same(k, name)) || newTopicsIn(course).find((t) => same(t.topic, name))?.topic;
    if (have) return have;
    if (canWrite()) { change({ kind: "add_topic", course, topic: name }); return name; }
    const list = newTopics();
    list.push({ course, topic: name, at: Date.now(), sent: false });
    store.set(NEW_TOPICS, JSON.stringify(list));
    sendNewTopics();
    return name;
  }
  // A small "+ New topic" row that turns into a name box.
  function newTopicRow(course, onAdded) {
    const li = document.createElement("li");
    li.className = "new-topic";
    li.innerHTML = `<button type="button" class="row nt-open"><span class="doc-kind">+</span><span class="row-main"><div class="row-name">New topic</div></span></button>
      <form class="nt-form" hidden autocomplete="off"><input class="nt-name" type="text" maxlength="80" enterkeyhint="done" placeholder="Topic name" aria-label="Topic name"><button type="submit" class="nt-add">Add</button></form>`;
    const form = li.querySelector("form"), input = li.querySelector("input");
    li.querySelector(".nt-open").addEventListener("click", () => { li.querySelector(".nt-open").hidden = true; form.hidden = false; input.focus(); });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = addTopic(course, input.value);
      if (name) onAdded(name);
    });
    return li;
  }
  const timeOf = (n) => Date.parse(n.timestamp) || 0;
  const orderOf = (n) => (typeof n.order === "number" ? n.order : timeOf(n));

  function topicNotes(topic) {
    const hs = Object.entries(topic.highlights || {}).map(([id, h]) => ({ id, kind: "highlight", ...h }));
    const ts = Object.entries(topic.notes || {}).map(([id, n]) => ({ id, kind: "typed", ...n }));
    return [...hs, ...ts].sort((a, b) => orderOf(a) - orderOf(b) || timeOf(a) - timeOf(b));
  }
  const lastTime = (topic) => Math.max(0, ...topicNotes(topic).map(timeOf));

  // ══ Writing in the web app (2026-12-09) ══
  // The PC app (a wide window) works on its own: courses, topics, notes typed
  // in a note box, highlights saved from the PDF reader, edits. Every change
  // is applied here at once (shared/note-changes.js), kept in an outbox
  // (ln-outbox) until the server has it, and sent to /api/changes; the server
  // applies the same step to your notes and queues it for the extension.
  // The phone stays read-only unless ⋯ › "Write notes on this phone" is on.
  //
  // Notes that came from sync (made in the extension or another device) are
  // locked: changing, moving or deleting them needs Edit mode (✎ Edit, or E),
  // per topic, off again when you leave it. Notes written here in this visit
  // (ln-fresh, this tab only) can be fixed straight away. Adding notes never
  // needs Edit mode: it can't disturb what's there.
  const wideQ = matchMedia("(min-width: 900px)");
  let pc = wideQ.matches;
  const side = $("side");
  const WRITE = "ln-write";   // "on" | "off" | missing: on for PC, off for the phone
  const canWrite = () => { const v = store.get(WRITE); return !!key && (v === "on" || (v !== "off" && pc)); };
  function applyDevice() {
    pc = wideQ.matches;
    document.body.classList.toggle("pc", pc);
    side.hidden = !pc;
    // On PC, search sits at the top of the sidebar.
    if (pc && searchWrap.parentElement !== side) side.prepend(searchWrap);
    else if (!pc && searchWrap.parentElement === side) document.body.insertBefore(searchWrap, view);
  }
  const dev = () => (pc ? "computer" : "phone");   // what to call this device in messages
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);

  let fresh = new Set();
  try { fresh = new Set(JSON.parse(sessionStorage.getItem("ln-fresh") || "[]")); } catch (_) {}
  const markFresh = (id) => { fresh.add(String(id)); try { sessionStorage.setItem("ln-fresh", JSON.stringify([...fresh].slice(-2000))); } catch (_) {} };
  let editMode = "";   // "course\u0001topic" while Edit mode is on there
  const topicKey = (c, t) => `${c}\u0001${t}`;

  // ── outbox ──
  const OUTBOX = "ln-outbox";
  let outbox = [];
  try { outbox = JSON.parse(store.get(OUTBOX) || "[]"); } catch (_) {}
  const saveOutbox = () => store.set(OUTBOX, JSON.stringify(outbox));
  function ensureSnap() {
    if (!snap) snap = { savedAt: null, data: {} };
    snap.data = snap.data || {};
    if (!snap.data.lazynotes || typeof snap.data.lazynotes !== "object") snap.data.lazynotes = { courses: {} };
    snap.data.lazynotes.courses = snap.data.lazynotes.courses || {};
  }
  let onNotesChanged = null;   // the screen on show redraws itself (keeps scroll and the note box)
  // ch: one step (see shared/note-changes.js). touch: also stamp note.edited.
  function change(ch, { touch = false, redraw = true } = {}) {
    ensureSnap();
    const at = new Date().toISOString();
    ch = { ...ch, cid: newId(), at };
    if (touch && ch.set) ch.set = { ...ch.set, edited: at };
    LnChanges.apply(snap.data.lazynotes, ch);
    store.set("ln-snapshot", JSON.stringify(snap));
    outbox.push(ch);
    saveOutbox();
    flushSoon();
    if (redraw) { if (onNotesChanged) onNotesChanged(); else route(); drawSide(); }
    return ch;
  }
  let flushing = false, flushT = 0, flushFails = 0;
  const flushSoon = (ms = 300) => { clearTimeout(flushT); flushT = setTimeout(flush, ms); };
  async function flush() {
    if (flushing || !key) return;
    if (!outbox.length) { saveState(); return; }
    flushing = true;
    saveState();
    const batch = outbox.slice(0, 200);
    let ok = false;
    try {
      const r = await fetch("/api/changes", { method: "POST", cache: "no-store",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ items: batch }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) {
        ok = true;
        const gone = new Set([...(j.done || []), ...(j.failed || []).map((f) => f.cid)]);
        batch.forEach((c) => gone.add(c.cid));   // the server has seen them all
        outbox = outbox.filter((c) => !gone.has(c.cid));
        saveOutbox();
        if (snap && j.savedAt) { snap.savedAt = j.savedAt; store.set("ln-snapshot", JSON.stringify(snap)); }
        if (j.failed?.length) toast(j.failed[0].reason || "One change wasn't saved.");
        flushFails = 0;
      }
    } catch (_) {}
    flushing = false;
    if (!ok) flushFails++;
    saveState();
    if (outbox.length) flushSoon(ok ? 50 : Math.min(60000, 4000 * 2 ** Math.min(4, flushFails)));
  }
  function saveState() {
    if (!canWrite() && !outbox.length) return;
    if (document.body.classList.contains("read-mode")) return;
    if (!outbox.length) { if (snap?.savedAt) status.textContent = `All saved · ${ago(snap.savedAt)}`; return; }
    const n = outbox.length;
    status.textContent = flushing ? "Saving…" : navigator.onLine === false || flushFails
      ? `Offline · ${n} change${n === 1 ? "" : "s"} kept on this device, sent when you're back online`
      : "Saving…";
  }
  addEventListener("online", () => flushSoon(0));

  // ── small message at the bottom (with an optional action) ──
  const toastEl = document.createElement("div");
  toastEl.className = "toast"; toastEl.hidden = true; toastEl.setAttribute("role", "status");
  document.body.appendChild(toastEl);
  function toast(text, action = null, ms = 4000) {
    toastEl.replaceChildren(Object.assign(document.createElement("span"), { textContent: text }));
    if (action) {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: action.label });
      b.addEventListener("click", () => { toastEl.hidden = true; action.run(); });
      toastEl.appendChild(b);
    }
    toastEl.hidden = false;
    clearTimeout(toastEl.t);
    toastEl.t = setTimeout(() => { toastEl.hidden = true; }, ms);
  }

  // ── courses and topics ──
  function addCourse(raw) {
    const name = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!name) return "";
    const have = Object.keys(courses()).find((k) => same(k, name));
    if (have) return have;
    change({ kind: "add_course", course: name });
    return name;
  }
  function renameCourse(c) {
    const to = prompt(`New name for the course “${c}”:`, c);
    const name = String(to || "").replace(/\s+/g, " ").trim();
    if (!name || name === c) return;
    if (Object.keys(courses()).some((k) => k !== c && same(k, name))) { toast(`You already have a course called “${name}”.`); return; }
    change({ kind: "rename_course", course: c, to: name }, { redraw: false });
    location.hash = `#/course/${enc(name)}`;
    drawSide();
  }
  function renameTopic(c, t) {
    const to = prompt(`New name for the topic “${t}”:`, t);
    const name = String(to || "").replace(/\s+/g, " ").trim();
    if (!name || name === t) return;
    if (Object.keys(courses()[c]?.topics || {}).some((k) => k !== t && same(k, name))) { toast(`This course already has a topic called “${name}”.`); return; }
    change({ kind: "rename_topic", course: c, topic: t, to: name }, { redraw: false });
    location.hash = `#/course/${enc(c)}/topic/${enc(name)}`;
    drawSide();
  }
  function deleteTopic(c, t) {
    const n = topicNotes(courses()[c]?.topics?.[t] || {}).length;
    if (!confirm(`Delete the topic “${t}”${n ? ` and its ${n} note${n === 1 ? "" : "s"}` : ""}? This deletes it on your other devices too.`)) return;
    change({ kind: "del_topic", course: c, topic: t }, { redraw: false });
    location.hash = `#/course/${enc(c)}`;
    drawSide();
  }
  function deleteCourse(c) {
    const ts = Object.values(courses()[c]?.topics || {});
    const n = ts.reduce((a, t) => a + topicNotes(t).length, 0);
    if (!confirm(`Delete the course “${c}”, its ${ts.length} topic${ts.length === 1 ? "" : "s"} and ${n} note${n === 1 ? "" : "s"}? This deletes it on your other devices too.`)) return;
    change({ kind: "del_course", course: c }, { redraw: false });
    location.hash = "#/";
    drawSide();
  }
  // A "+ New course" row that turns into a name box.
  function newCourseRow(onAdded) {
    const li = document.createElement("li");
    li.className = "new-topic";
    li.innerHTML = `<button type="button" class="row nt-open"><span class="doc-kind">+</span><span class="row-main"><div class="row-name">New course</div></span></button>
      <form class="nt-form" hidden autocomplete="off"><input class="nt-name" type="text" maxlength="120" enterkeyhint="done" placeholder="Course name (e.g. BME213 Physiology)" aria-label="Course name"><button type="submit" class="nt-add">Add</button></form>`;
    const form = li.querySelector("form"), input = li.querySelector("input");
    li.querySelector(".nt-open").addEventListener("click", () => { li.querySelector(".nt-open").hidden = true; form.hidden = false; input.focus(); });
    input.addEventListener("keydown", (e) => { if (e.key === "Escape") { form.hidden = true; li.querySelector(".nt-open").hidden = false; } });
    form.addEventListener("submit", (e) => { e.preventDefault(); const name = addCourse(input.value); if (name) onAdded(name); });
    return li;
  }

  // ── the sidebar (PC) ──
  function here() {
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(dec);
    return { course: parts[0] === "course" ? parts[1] : "", topic: parts[0] === "course" && parts[2] === "topic" ? parts[3] : "" };
  }
  function drawSide() {
    if (!pc || !key) return;
    const at = here();
    let box = side.querySelector(".side-list");
    if (!box) { box = document.createElement("nav"); box.className = "side-list"; side.appendChild(box); }
    const cs = Object.keys(courses()).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    box.innerHTML = `<a class="side-home${!at.course && location.hash.replace(/^#\/?/, "") === "" ? " on" : ""}" href="#/">Home</a>
      <div class="side-h">Courses</div>
      ${cs.map((c) => {
        const open = c === at.course;
        const ts = Object.keys(courses()[c].topics || {});
        return `<a class="side-c${open && !at.topic ? " on" : ""}${open ? " open" : ""}" href="#/course/${enc(c)}"><span class="side-tw">${open ? "▾" : "▸"}</span>${esc(c)}</a>
          ${open ? `<div class="side-ts">${ts.map((t) => `<a class="side-t${t === at.topic ? " on" : ""}" href="#/course/${enc(c)}/topic/${enc(t)}">${esc(t)}</a>`).join("")}
            ${canWrite() ? `<button type="button" class="side-add" data-add="topic">+ New topic</button>` : ""}</div>` : ""}`;
      }).join("")}
      ${canWrite() ? `<button type="button" class="side-add" data-add="course">+ New course</button>` : ""}
      ${cs.length ? "" : `<div class="side-empty">No courses yet.</div>`}`;
    box.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => {
      const isTopic = b.dataset.add === "topic";
      const f = document.createElement("form");
      f.className = "side-form";
      f.innerHTML = `<input type="text" maxlength="${isTopic ? 80 : 120}" placeholder="${isTopic ? "Topic name" : "Course name"}" aria-label="${isTopic ? "Topic name" : "Course name"}">`;
      b.replaceWith(f);
      const input = f.querySelector("input");
      input.focus();
      input.addEventListener("keydown", (e) => { if (e.key === "Escape") drawSide(); });
      input.addEventListener("blur", () => setTimeout(() => { if (f.isConnected && !input.value.trim()) drawSide(); }, 150));
      f.addEventListener("submit", (e) => {
        e.preventDefault();
        if (isTopic) { const name = addTopic(at.course, input.value); if (name) location.hash = `#/course/${enc(at.course)}/topic/${enc(name)}`; }
        else { const name = addCourse(input.value); if (name) location.hash = `#/course/${enc(name)}`; }
      });
    }));
  }

  // ── ⋯ menu: what can be done here ──
  function drawMenu() {
    const extra = $("menu-extra"), at = here(), w = canWrite();
    extra.replaceChildren();
    const item = (label, run, danger) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
      if (danger) b.className = "danger";
      b.addEventListener("click", () => { menu.hidden = true; run(); });
      extra.appendChild(b);
    };
    if (w && at.topic && courses()[at.course]?.topics?.[at.topic]) {
      item("Rename topic…", () => renameTopic(at.course, at.topic));
      item("Delete topic…", () => deleteTopic(at.course, at.topic), true);
    } else if (w && at.course && courses()[at.course]) {
      item("Rename course…", () => renameCourse(at.course));
      item("Delete course…", () => deleteCourse(at.course), true);
    }
    const t = $("write-toggle");
    t.hidden = !key;
    t.textContent = `${pc ? "Write notes on this computer" : "Write notes on this phone"}: ${w ? "on" : "off"}`;
  }
  $("write-toggle").addEventListener("click", () => {
    menu.hidden = true;
    store.set(WRITE, canWrite() ? "off" : "on");
    toast(canWrite() ? "You can write notes here now." : "Read-only here now.");
    route();
  });

  // ── writing in a topic ──
  // Keys: the number (shown on the chip) or the letter from the name (H Header, D Definition…).
  const TYPE_KEYS = { "1": "header", "2": "sub topic", "3": "definition", "4": "formula", "5": "list point", "6": "note", "7": "summary", "8": "list head", "9": "", "0": "generic",
    "h": "header", "s": "sub topic", "d": "definition", "f": "formula", "l": "list point", "i": "note", "u": "summary", "e": "list head", "o": "", "n": "generic" };
  const TYPE_LOOK = { "": ["✎", "9", "Note"], "header": ["H", "1", "Header"], "sub topic": ["H2", "2", "Sub topic"], "definition": ["Def", "3", "Definition"],
    "formula": ["ƒx", "4", "Formula"], "list point": ["•", "5", "List point"], "note": ["!", "6", "Important"], "summary": ["Σ", "7", "Summary"],
    "list head": ["≡", "8", "List head"], "generic": ["¶", "0", "Plain"] };
  const TYPE_ORDER = ["", "header", "sub topic", "definition", "formula", "list point", "note", "summary", "list head", "generic"];
  const drafts = {};   // what's typed in each topic's note box, kept across redraws
  let boxType = "";    // the type Enter saves as (sticky, like the extension's)
  let boxLevel = null; // a level picked with Alt+←/→ (null = where it would go anyway)
  let editor = null;   // the note being edited in place: { id, close(save) }

  const boxOf = (n) => (n.kind === "typed" ? "notes" : "highlights");
  const editable = (c, t, n) => canWrite() && (fresh.has(String(n.id)) || editMode === topicKey(c, t));
  // A note and everything under it (they move together, so nothing changes owner).
  function withKids(notes, id) {
    const parent = noteParents(notes), out = [];
    const under = (x) => { for (let a = parent.get(String(x)); a; a = parent.get(a)) if (a === String(id)) return true; return false; };
    notes.forEach((n) => { if (String(n.id) === String(id) || under(n.id)) out.push(n); });
    return out;
  }
  function autoLevel(notes, cat) {
    if (!notes.length) return 0;
    if (globalThis.LnLevels && LnLevels.isV2(notes)) return LnLevels.nextLevel(notes, notes.length - 1, cat || "");
    if (cat === "header" || cat === "sub topic" || cat === "list head") return 0;
    return Math.min(3, notes[notes.length - 1].indent || 0);
  }
  // Saves what's in the note box as `type`. → the new note's id, or "".
  function saveNew(c, t, notes, text, type, extra = {}, picked = null) {
    const words = type ? String(text).replace(/\n{3,}/g, "\n\n").trim() : String(text).replace(/[ \t ]+$/gm, "").replace(/^\n+|\n+$/g, "");
    if (!words.trim()) return "";
    const id = newId();
    const indent = picked != null ? picked : autoLevel(notes, type || "typed");
    const set = type
      ? { text: words, category: type, annotation: "", context: null, sourceUrl: null, sourceTitle: null, anchor: null, indent, ...extra }
      : { text: words, indent, ...extra };
    markFresh(id);
    change({ kind: "put_note", course: c, topic: t, id, box: type ? "highlights" : "notes", set, new: true });
    return id;
  }

  // Wires the notes on screen for writing: tools, in-place editing, Edit mode, the note box.
  function wireWriting(c, t, notes, list) {
    const els = [...list.querySelectorAll(":scope > .note")];
    const on = editMode === topicKey(c, t);
    list.classList.toggle("writing", true);
    list.classList.toggle("edit-on", on);

    // Edit mode bar (top of the notes).
    const bar = document.createElement("div");
    bar.className = `edit-bar${on ? " on" : ""}`;
    bar.innerHTML = on
      ? `<span>Editing synced notes · changes reach your other devices</span><button type="button" class="eb-btn">Done (Esc)</button>`
      : `<span class="eb-dim">${notes.length ? "Notes from sync are locked." : ""}</span><button type="button" class="eb-btn" title="Change, move or delete notes that came from sync (E)">✎ Edit notes</button>`;
    bar.querySelector(".eb-btn").addEventListener("click", () => toggleEdit(c, t));
    list.before(bar);

    notes.forEach((n, i) => {
      const el = els[i];
      if (!el) return;
      el.dataset.id = n.id;
      if (!editable(c, t, n)) { el.classList.add("locked"); return; }
      const tools = document.createElement("span");
      tools.className = "nt-tools";
      tools.innerHTML = `<button type="button" data-a="out" title="One level out (with what's under it)">⇤</button><button type="button" data-a="in" title="One level in (with what's under it)">⇥</button>${n.category === "figure" ? "" : `<button type="button" data-a="edit" title="Edit (double-click)">✎</button>`}<button type="button" data-a="del" title="Delete">✕</button>`;
      tools.addEventListener("mousedown", (e) => e.preventDefault());
      tools.addEventListener("click", (e) => {
        const a = e.target.closest("[data-a]")?.dataset.a;
        if (a === "in" || a === "out") moveLevel(c, t, notes, n, a === "in" ? 1 : -1);
        else if (a === "edit") openEditor(c, t, notes, n, el);
        else if (a === "del") deleteNote(c, t, n);
      });
      el.prepend(tools);
    });
    list.addEventListener("dblclick", (e) => {
      if (e.target.closest(".fold, .nt-tools, textarea")) return;
      const el = e.target.closest(".note");
      const n = el && notes.find((x) => String(x.id) === el.dataset.id);
      if (!n) return;
      if (!editable(c, t, n)) { lockedHint(); return; }
      if (n.category !== "figure") { getSelection()?.removeAllRanges(); openEditor(c, t, notes, n, el); }
    });
    list.after(noteBox(c, t, notes));
  }
  function lockedHint() { toast("This note came from sync, so it's locked. Press E or ✎ Edit notes to change it.", null, 3500); }
  function toggleEdit(c, t) {
    editMode = editMode === topicKey(c, t) ? "" : topicKey(c, t);
    onNotesChanged ? onNotesChanged() : route();
  }
  function moveLevel(c, t, notes, n, d) {
    const group = withKids(notes, n.id);
    if (d < 0 && (n.indent || 0) <= 0) { toast("Already at the left edge."); return; }
    if (d > 0 && group.some((x) => (x.indent || 0) >= 20)) return;
    group.forEach((x, i) => change({ kind: "put_note", course: c, topic: t, id: x.id, box: boxOf(x), set: { indent: Math.max(0, (x.indent || 0) + d) } },
      { redraw: i === group.length - 1 }));
  }
  function deleteNote(c, t, n) {
    const { id, kind, ...rest } = n;
    change({ kind: "del_note", course: c, topic: t, id });
    const words = String(n.text || "").replace(/\s+/g, " ").trim();
    toast(`Deleted “${words.length > 40 ? words.slice(0, 38) + "…" : words || "the note"}”`, { label: "Undo", run: () => {
      markFresh(id);
      change({ kind: "put_note", course: c, topic: t, id, box: kind === "typed" ? "notes" : "highlights", set: { ...rest }, new: true });
    } }, 7000);
  }
  function openEditor(c, t, notes, n, el) {
    if (editor) editor.close(true);
    const ta = document.createElement("textarea");
    ta.className = "note-edit";
    ta.value = n.text || "";
    ta.rows = 1;
    let level = n.indent || 0;
    const shown = [...el.childNodes];
    el.classList.add("editing");
    el.replaceChildren(ta);
    const grow = () => { ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight + 2}px`; };
    grow();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    let done = false;
    const close = (save) => {
      if (done) return;
      done = true;
      editor = null;
      const text = n.kind === "typed" ? ta.value.replace(/[ \t ]+$/gm, "") : ta.value.trim();
      const set = {};
      if (save && text.trim() && text !== (n.text || "")) set.text = text;
      if (save && level !== (n.indent || 0)) set.indent = level;
      if (Object.keys(set).length) change({ kind: "put_note", course: c, topic: t, id: n.id, box: boxOf(n), set }, { touch: "text" in set });
      else { el.classList.remove("editing"); el.replaceChildren(...shown); el.style.setProperty("--indent", `${(n.indent || 0) * 18}px`); }
    };
    editor = { id: n.id, close };
    ta.addEventListener("input", grow);
    ta.addEventListener("blur", () => setTimeout(() => close(true), 0));
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); close(true); }
      else if (e.key === "Escape") { e.preventDefault(); close(false); }
      else if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // The level shows at once and is saved with the words.
        e.preventDefault();
        level = Math.max(0, Math.min(20, level + (e.shiftKey ? -1 : 1)));
        el.style.setProperty("--indent", `${level * 18}px`);
      }
    });
  }

  // The note box under the notes: Enter saves, Shift+Enter a new line, Tab
  // the types (a number or the type's first letter saves as it), Alt+←/→ the level, Ctrl+↑ edits the last note.
  function noteBox(c, t, notes) {
    const k = topicKey(c, t);
    const box = document.createElement("section");
    box.className = "composer";
    box.innerHTML = `<div class="cmp-chips" role="radiogroup" aria-label="Save as" hidden>${TYPE_ORDER.map((ty) =>
        `<button type="button" class="cmp-chip" data-t="${ty}" title="${TYPE_LOOK[ty][2]} (${TYPE_LOOK[ty][1]})"><b>${TYPE_LOOK[ty][0]}</b><span>${TYPE_LOOK[ty][1]}</span></button>`).join("")}
        <span class="cmp-cap">a number or first letter saves as it · Enter saves · Esc back</span></div>
      <div class="cmp-row"><button type="button" class="cmp-type" title="Save as… (Tab)"></button>
        <textarea class="cmp-input" rows="1" placeholder="Write a note… Enter saves · Shift+Enter new line · Tab: type" aria-label="Write a note"></textarea></div>
      <div class="cmp-place"><span class="cmp-lv"></span><button type="button" class="cmp-out" title="One level out (Alt+←)">⇤</button><button type="button" class="cmp-in" title="One level in (Alt+→)">⇥</button></div>`;
    const ta = box.querySelector(".cmp-input"), chips = box.querySelector(".cmp-chips"), typeBtn = box.querySelector(".cmp-type"), lv = box.querySelector(".cmp-lv");
    ta.value = drafts[k] || "";
    const grow = () => { ta.style.height = "auto"; ta.style.height = `${Math.min(260, ta.scrollHeight + 2)}px`; };
    const level = () => (boxLevel != null ? boxLevel : autoLevel(notes, boxType || "typed"));
    const showType = () => {
      typeBtn.textContent = `${TYPE_LOOK[boxType][0]} ${TYPE_LOOK[boxType][2]}`;
      chips.querySelectorAll(".cmp-chip").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.t === boxType)));
      lv.textContent = `Next note at level ${level()}${boxLevel != null ? " (picked)" : ""}`;
    };
    showType();
    requestAnimationFrame(grow);
    const save = (type = boxType) => {
      boxType = type;
      const text = ta.value, lvl = boxLevel;
      drafts[k] = ""; boxLevel = null;   // cleared first: saving redraws the box
      if (!saveNew(c, t, notes, text, type, {}, lvl)) { drafts[k] = text; boxLevel = lvl; ta.value = text; }
    };
    const openChips = () => { chips.hidden = false; chips.querySelector(`[data-t="${CSS.escape(boxType)}"]`)?.focus(); };
    const closeChips = () => { chips.hidden = true; ta.focus(); };
    ta.addEventListener("input", () => { drafts[k] = ta.value; grow(); });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); save(); }
      else if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); openChips(); }
      else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        boxLevel = Math.max(0, Math.min(20, level() + (e.key === "ArrowRight" ? 1 : -1)));
        showType();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "ArrowUp") {
        const last = notes[notes.length - 1];
        const el = last && box.parentElement?.querySelector(`.notes > .note[data-id="${CSS.escape(String(last.id))}"]`);
        if (!last || !el) return;
        e.preventDefault();
        if (!editable(c, t, last)) lockedHint(); else if (last.category !== "figure") openEditor(c, t, notes, last, el);
      }
    });
    chips.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const order = TYPE_ORDER, focused = document.activeElement?.dataset?.t;
      if (e.key.toLowerCase() in TYPE_KEYS) { e.preventDefault(); chips.hidden = true; save(TYPE_KEYS[e.key.toLowerCase()]); return; }
      if (e.key === "Escape" || (e.key === "Tab" && e.shiftKey)) { e.preventDefault(); closeChips(); return; }
      if (e.key === "Enter") { e.preventDefault(); chips.hidden = true; save(focused ?? boxType); return; }
      if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
        e.preventDefault();
        const i = order.indexOf(focused ?? boxType), step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
        chips.querySelector(`[data-t="${CSS.escape(order[(i + step + order.length) % order.length])}"]`)?.focus();
      }
    });
    chips.addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (b) { chips.hidden = true; save(b.dataset.t); } });
    typeBtn.addEventListener("click", () => (chips.hidden ? openChips() : closeChips()));
    box.querySelector(".cmp-out").addEventListener("click", () => { boxLevel = Math.max(0, level() - 1); showType(); ta.focus(); });
    box.querySelector(".cmp-in").addEventListener("click", () => { boxLevel = Math.min(20, level() + 1); showType(); ta.focus(); });
    return box;
  }
  // E: Edit mode on/off · Esc: off · N or /: the note box (when not typing).
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !canWrite()) return;
    if (e.target.matches?.("input, textarea, select, [contenteditable]") || document.body.classList.contains("read-mode")) return;
    const at = here();
    if (!at.topic || !courses()[at.course]?.topics?.[at.topic]) return;
    if (e.key === "e" || e.key === "E") { e.preventDefault(); toggleEdit(at.course, at.topic); }
    else if (e.key === "Escape" && editMode) { e.preventDefault(); editMode = ""; onNotesChanged ? onNotesChanged() : route(); }
    else if (e.key === "n" || e.key === "N") { const ta = view.querySelector(".cmp-input"); if (ta) { e.preventDefault(); ta.focus(); } }
  });

  // ── Rendering notes ──
  const inline = (s) => esc(s)
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>")
    .replace(/==(?=\S)(.+?)(?<=\S)==/g, "<mark>$1</mark>")
    .replace(/(^|[^*\w])\*(?=\S)([^*]+?)(?<=\S)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|[^_\w])_(?=\S)([^_]+?)(?<=\S)_(?!\w)/g, "$1<em>$2</em>");

  // Typed notes: # headings, - / 1. lists (2 spaces per level), > quotes.
  function typedHtml(text) {
    const out = [];
    const stack = [];
    let para = [];
    const flushPara = () => { if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; };
    const closeAll = () => { while (stack.length) out.push(`</li></${stack.pop()}>`); };
    String(text || "").split("\n").forEach((raw) => {
      const line = raw.replace(/\s+$/, "");
      let m;
      if ((m = line.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)$/))) {
        flushPara();
        const level = Math.floor(m[1].length / 2), tag = /\d/.test(m[2]) ? "ol" : "ul";
        while (stack.length > level + 1) out.push(`</li></${stack.pop()}>`);
        if (stack.length === level + 1) {
          if (stack[stack.length - 1] === tag) out.push("</li>");
          else { out.push(`</li></${stack.pop()}><${tag}>`); stack.push(tag); }
        } else { out.push(`<${tag}>`); stack.push(tag); }
        out.push(`<li>${inline(m[3])}`);
        return;
      }
      closeAll();
      if (!line.trim()) { flushPara(); return; }
      if ((m = line.match(/^(#{1,3})\s+(.+)$/))) { flushPara(); out.push(`<div class="th th${m[1].length}">${inline(m[2])}</div>`); return; }
      if ((m = line.match(/^>\s?(.*)$/))) { flushPara(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); return; }
      para.push(line);
    });
    flushPara();
    closeAll();
    return out.join("");
  }

  const BULLETS = ["•", "◦", "▪", "▫"];

  let mixedSources = false;
  function noteHtml(n, next, prev) {
    // The source shows only where it changes, not under every note.
    // And only in a topic that mixes sources: one document = no repeated file name.
    const showSrc = mixedSources && (!prev || (prev.sourceTitle || prev.sourceUrl) !== (n.sourceTitle || n.sourceUrl));
    // Levels saved as seen (lv 2, shared/levels.js): a list point is saved
    // one step in from its head, and the point's own bullet gap is that step.
    const lvl = Math.max(0, Math.min(20, n.indent || 0));
    const indent = n.lv === 2 && n.kind !== "typed" && n.category === "list point" ? Math.max(0, lvl - 1) : lvl;
    const style = `style="--indent:${indent * 18}px;--bullet:'${BULLETS[indent % BULLETS.length]}'"`;
    if (n.kind === "typed") return `<div class="note typed" ${style}>${typedHtml(n.text)}</div>`;

    const cat = n.category || "generic";
    const cls = `note note--${cat.replace(/\s+/g, "-")}`;
    let body;
    if (cat === "figure") {
      body = `<figure style="margin:0">${n.image ? `<img src="${esc(n.image)}" alt="${esc(n.text || "Figure")}" loading="lazy">` : ""}` +
             `${n.text ? `<figcaption>${esc(n.text)}</figcaption>` : ""}</figure>`;
    } else {
      let text = esc(n.text);
      if (cat === "definition") {
        const m = String(n.text).match(/^([^:–—]{1,60}?)(\s*(?::|\s[-–—]\s))([\s\S]*)$/);
        if (m) text = `<span class="term">${esc(m[1])}</span>${esc(m[2])}${esc(m[3])}`;
      }
      const ended = /[:：]\s*$/.test(n.text || "");
      const listHead = cat === "list head" || (cat === "generic" && next?.category === "list point" && next.kind !== "typed" && (n.indent || 0) <= (next.indent || 0));
      if (listHead && !ended) text += ":";
      if (cat === "note") text = `<span class="callout">Important:</span> ${text}`;
      body = `<span class="note-text"><span class="hl">${text}</span></span>`;
      if (cat === "formula" && n.context) body += `<div class="context">${esc(n.context)}</div>`;
      if (listHead && cat === "generic") return `<div class="${cls} list-head-auto" ${style}>${body}${showSrc ? meta(n) : ""}</div>`;
    }
    return `<div class="${cls}" ${style}>${body}${n.annotation ? `<div class="annot">${esc(n.annotation)}</div>` : ""}${showSrc ? meta(n) : ""}</div>`;
  }

  function meta(n) {
    if (!n.sourceTitle && !n.sourceUrl) return "";
    const label = n.sourceTitle || (() => { try { return new URL(n.sourceUrl).hostname; } catch (_) { return "source"; } })();
    // Links into the extension's own reader only work on the computer.
    const url = /^https?:/i.test(n.sourceUrl || "") ? n.sourceUrl : "";
    return `<div class="meta">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>` : esc(label)}</div>`;
  }

  // ── Screens ──
  function setBar(t, c = "", back = null) {
    title.textContent = t;
    crumb.textContent = c;
    backBtn.hidden = !back;
    backBtn.onclick = back ? () => { location.hash = back; } : null;
    menuBtn.hidden = !key;
  }

  function keyScreen(error = "") {
    setBar("Log in");
    searchWrap.hidden = true;
    status.textContent = "";
    view.innerHTML = `<form class="key-card" id="login-form">
      <img class="key-logo" src="/static/icon-192.png" alt="">
      <h2 class="key-h">Your notes</h2>
      <p>Log in with your Q-notes account (the same one as in the extension).</p>
      <a class="btn btn-google" id="google-go" href="/auth/google?from=phone" hidden>Continue with Google</a>
      <input id="login-user" type="text" autocomplete="username" autocapitalize="none" placeholder="Email or username" required>
      <input id="login-pass" type="password" autocomplete="current-password" placeholder="Password" required>
      <button class="btn" type="submit">Log in</button>
      <div class="err" id="key-err">${esc(error)}</div>
      <p class="key-forgot"><a href="/reset">Forgot password?</a></p>
      <p class="key-new" id="key-new">New to Q-notes? <a href="/get">Get the extension</a> and make your account there. <a href="/">What's Q-notes?</a></p>
      <p class="key-new" id="key-signup" hidden>New to Q-notes? <a href="#" id="signup-open">Create an account</a> · <a href="/">What's Q-notes?</a></p>
      <details class="key-alt" ${/[?&]key\b/.test(location.search) ? "" : "hidden"}><summary>Use the server key instead</summary>
        <input id="key-input" type="password" autocomplete="off" placeholder="Server key (LAZYNOTES_KEY)">
        <button class="btn" type="button" id="key-go">Open my notes</button></details></form>
      <form class="key-card" id="signup-form" hidden autocomplete="on">
      <h2 class="key-h">Create your account</h2>
      <p>Write notes here on your computer, and read them on your phone. Add the <a href="/get">extension</a> later to save highlights from web pages.</p>
      <input id="su-user" type="text" autocomplete="username" autocapitalize="none" placeholder="Username (3–32 letters or numbers)" required>
      <input id="su-email" type="email" autocomplete="email" placeholder="Email (for password resets)" required>
      <input id="su-pass" type="password" autocomplete="new-password" placeholder="Password (8 characters or more)" required minlength="8">
      <input id="su-invite" type="text" autocomplete="off" placeholder="Invite code" hidden>
      <button class="btn" type="submit">Create account</button>
      <div class="err" id="su-err"></div>
      <p class="key-new"><a href="#" id="signup-back">I have an account: log in</a></p></form>`;
    const useKey = (k) => { key = k; store.set("ln-key", key); route(); load(); };
    fetch("/api/signup-info").then((r) => r.json()).then((i) => {
      if (i.google) $("google-go").hidden = false;
      if (i.web && i.signups !== "closed") { $("key-signup").hidden = false; $("key-new").hidden = true; $("su-invite").hidden = i.signups !== "invite"; $("su-invite").required = i.signups === "invite"; }
    }).catch(() => {});
    const showSignup = (on) => { $("login-form").hidden = on; $("signup-form").hidden = !on; setBar(on ? "Create account" : "Log in"); (on ? $("su-user") : $("login-user")).focus(); };
    $("signup-open").onclick = (e) => { e.preventDefault(); showSignup(true); };
    $("signup-back").onclick = (e) => { e.preventDefault(); showSignup(false); };
    $("signup-form").onsubmit = async (e) => {
      e.preventDefault();
      const err = $("su-err");
      err.textContent = "Creating your account…";
      try {
        const r = await fetch("/api/signup", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: $("su-user").value.trim(), email: $("su-email").value.trim(), password: $("su-pass").value, invite: $("su-invite").value.trim() }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) { err.textContent = j.reason || `The server answered ${r.status}.`; return; }
        store.set("ln-user", j.username);
        useKey(j.token);
      } catch (_) { err.textContent = "Couldn't reach the server. Check your internet."; }
    };
    $("login-form").onsubmit = async (e) => {
      e.preventDefault();
      keyError("Logging in…");
      try {
        const r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: $("login-user").value.trim(), password: $("login-pass").value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) { keyError(j.reason || `The server answered ${r.status}.`); return; }
        store.set("ln-user", j.username);
        useKey(j.token);
      } catch (_) { keyError("Couldn't reach the server. Check your internet."); }
    };
    $("key-go").onclick = () => { const k = $("key-input").value.trim(); if (k) useKey(k); };
  }

  // A shared topic (/s/<id>): anyone with the link can read it; no login.
  async function sharedScreen(id) {
    setBar("Shared notes");
    menuBtn.hidden = true;
    searchWrap.hidden = true;
    view.innerHTML = `<div class="empty">Loading…</div>`;
    try {
      const r = await fetch(`/api/share/${encodeURIComponent(id)}`, { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) { view.innerHTML = `<div class="empty">${esc(j.reason || "That shared link doesn't work.")}</div>`; return; }
      setBar(j.topic || "Shared notes", `${j.course || ""} · shared by ${j.from || "someone"}`);
      menuBtn.hidden = true;
      const notes = topicNotes(j.notes || {});
      mixedSources = false;
      view.innerHTML = `<div class="notes">${notes.map((n, i) => noteHtml(n, notes[i + 1], notes[i - 1])).join("")}</div>
        <p class="shared-foot">A copy, as it was when it was shared. To keep it, paste this link in the Q-notes extension: Settings › Sync › Add shared notes.</p>`;
      status.textContent = `Shared ${ago(j.createdAt)}`;
    } catch (_) { view.innerHTML = `<div class="empty">Couldn't reach the server.</div>`; }
  }
  const keyError = (msg) => { const el = $("key-err"); if (el) el.textContent = msg; };

  function coursesScreen() {
    setBar("Your notes");
    searchWrap.hidden = false;
    const cs = Object.entries(courses()).map(([name, c]) => {
      const topics = Object.values(c.topics || {});
      return { name, count: topics.length, last: Math.max(0, ...topics.map(lastTime)) };
    }).sort((a, b) => b.last - a.last);
    if (!cs.length) {
      view.innerHTML = canWrite()
        ? `<div class="empty">No courses yet. Make one for each subject you study, then a topic in it for each lecture.</div><ul class="list"></ul>`
        : `<div class="empty">${snap ? "No courses yet." : "Loading…"}</div>`;
      if (canWrite()) view.querySelector(".list").appendChild(newCourseRow((name) => { location.hash = `#/course/${enc(name)}`; }));
      view.appendChild(localDocsBlock());
      return;
    }
    view.innerHTML = `<div class="section-title">Courses</div><ul class="list">${cs.map((c) => `
      <li><a class="row" href="#/course/${enc(c.name)}"><span class="row-main">
        <div class="row-name">${esc(c.name)}</div>
        <div class="row-meta">${c.count} topic${c.count === 1 ? "" : "s"}${c.last ? ` · updated ${ago(new Date(c.last).toISOString())}` : ""}</div>
      </span><span class="chev">›</span></a></li>`).join("")}</ul>`;
    if (canWrite()) view.querySelector(".list").appendChild(newCourseRow((name) => { location.hash = `#/course/${enc(name)}`; }));
    view.appendChild(localDocsBlock());
  }

  function topicsScreen(courseName) {
    const c = courses()[courseName];
    setBar(courseName, "Courses", "#/");
    searchWrap.hidden = true;
    if (!c) { view.innerHTML = `<div class="empty">This course isn't in the last sync.</div>`; return; }
    const ts = Object.entries(c.topics || {}).map(([name, t]) => ({ name, count: topicNotes(t).length, last: lastTime(t) }))
      .sort((a, b) => b.last - a.last);
    const fresh = canWrite() ? [] : newTopicsIn(courseName);
    view.innerHTML = `<ul class="list">${fresh.map((t) => `
      <li><a class="row" href="#/course/${enc(courseName)}/topic/${enc(t.topic)}"><span class="row-main">
        <div class="row-name">${esc(t.topic)} <span class="new-tag">New</span></div>
        <div class="row-meta">Made on this phone · reaches your computer at its next sync</div>
      </span><span class="chev">›</span></a></li>`).join("")}${ts.map((t) => `
      <li><a class="row" href="#/course/${enc(courseName)}/topic/${enc(t.name)}"><span class="row-main">
        <div class="row-name">${esc(t.name)}</div>
        <div class="row-meta">${t.count} note${t.count === 1 ? "" : "s"}${t.last ? ` · ${ago(new Date(t.last).toISOString())}` : ""}</div>
      </span><span class="chev">›</span></a></li>`).join("")}</ul>${ts.length || fresh.length ? "" : `<div class="empty">No topics yet.</div>`}`;
    view.querySelector(".list").appendChild(newTopicRow(courseName, (name) => { location.hash = `#/course/${enc(courseName)}/topic/${enc(name)}`; }));
    const docBox = docsBlock(courseName);
    if (docBox) view.appendChild(docBox);
  }

  // ── Ask the AI about a topic (the server holds the AI key) ──
  // Same wording as the extension's jobs (background/bg_ai.js), so answers
  // match. Answers are for reading only: the phone never changes your notes.
  const AI_SYSTEM = "You help a student keep study notes. Answer with the result only — no greeting, no explanation of what you did, no markdown code fences. Keep the student's own wording wherever it is already fine. Never invent facts that are not in what you were given.";
  const AI_JOBS = {
    summarise: { label: "Summary", maxTokens: 1500, prompt: (t) =>
      `Here are a student's notes on one topic. Write a short summary of them: 3 to 6 lines, each a single point, no numbering, no heading. Only use what is in the notes.\n\n---\n${t}` },
    quiz: { label: "Test questions", maxTokens: 1500, prompt: (t) =>
      `Write 5 short test-yourself questions from these notes, one per line, numbered. Each must be answerable from the notes. No answers.\n\n---\n${t}` },
    explain: { label: "Explain", maxTokens: 800, prompt: (t) =>
      `Explain this in plain words a first-year student would follow, in at most 4 short lines. Do not add facts beyond what is here.\n\n---\n${t}` },
    define: { label: "Define", maxTokens: 400, prompt: (t, course) =>
      `Define this term as it is used in ${course || "a university course"}, in one or two plain sentences a student can revise from. Return the definition only, without repeating the term.\n\n---\n${t}` },
    mnemonic: { label: "Mnemonics", maxTokens: 1200, prompt: (t) =>
      `Make memory aids (mnemonics) a student can use to remember these notes for an exam. For each list or group of related points: give an acronym or a short, catchy sentence built from the first letters, then show which letter stands for what. For single facts or definitions: give a vivid one-line image, rhyme or link. Keep it fun and short, at most 5 mnemonics, plain text, no headings.\n\n---\n${t}` },
    ask: { label: "", maxTokens: 1200, prompt: (t, q) =>
      `Answer this question about the passage below, for a student revising. Use the passage where it helps and add what you know freely, like a helpful classmate. Keep it under 6 lines.\n\nQuestion: ${q}\n\n--- passage ---\n${t}` }
  };
  let aiState = null;   // null = not checked yet, true = ready, string = why not
  async function aiCheck() {
    if (aiState !== null) return aiState;
    try {
      const r = await fetch("/api/ai/status", { headers: { Authorization: `Bearer ${key}` }, cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      aiState = r.ok && j.ok ? true : (j.reason || "The AI isn't available right now. Try again later.");
    } catch (_) { return "Needs the internet."; }
    return aiState;
  }
  async function aiCall(job, text, extra) {
    try {
      const r = await fetch("/api/ai", {
        method: "POST", cache: "no-store",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ system: AI_SYSTEM, prompt: AI_JOBS[job].prompt(text, extra), max_tokens: AI_JOBS[job].maxTokens })
      });
      const j = await r.json().catch(() => ({}));
      return r.ok && j.ok ? { ok: true, text: j.text } : { ok: false, text: j.reason || "The AI isn't available right now. Try again later." };
    } catch (_) { return { ok: false, text: "Couldn't reach your server. The AI needs the internet." }; }
  }

  // ── Highlight to ask (like Google's highlight to search): select words in
  // your notes and a small ✨ Ask AI button appears; it explains, defines or
  // answers a question about just those words (with the topic as context). ──
  let selCtx = null;   // { notes, course } of the topic on screen
  const askBtn = document.createElement("button");
  askBtn.type = "button"; askBtn.className = "sel-ask"; askBtn.textContent = "✨ Ask AI"; askBtn.hidden = true;
  document.body.appendChild(askBtn);
  const sheet = document.createElement("section");
  sheet.className = "sel-sheet"; sheet.hidden = true;
  sheet.innerHTML = `<div class="sel-head"><span class="sel-quote"></span><button type="button" class="sel-x" aria-label="Close">✕</button></div>
    <div class="ai-row"><button type="button" data-job="explain">Explain</button><button type="button" data-job="define">Define</button></div>
    <form class="ai-row" autocomplete="off"><input class="ai-q" type="text" enterkeyhint="send" placeholder="Ask about these words…"><button class="ai-go" type="submit">Ask</button></form>
    <div class="ai-text sel-out"></div>`;
  document.body.appendChild(sheet);
  let picked = "";
  function selectedInNotes() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const t = sel.toString().replace(/\s+/g, " ").trim();
    const node = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
    return t.length > 1 && node?.closest?.(".notes") ? { t, rect: sel.getRangeAt(0).getBoundingClientRect() } : null;
  }
  document.addEventListener("selectionchange", () => {
    clearTimeout(askBtn.t);
    askBtn.t = setTimeout(() => {
      const s = selCtx && key ? selectedInNotes() : null;
      if (!s) { askBtn.hidden = true; return; }
      picked = s.t;
      askBtn.hidden = false;
      // Under the selection, clear of the phone's own copy/share menu above it.
      const top = Math.min(innerHeight - 56, s.rect.bottom + 12);
      askBtn.style.top = `${Math.max(8, top)}px`;
      askBtn.style.left = `${Math.min(innerWidth - 120, Math.max(8, s.rect.left + s.rect.width / 2 - 50))}px`;
    }, 250);
  });
  askBtn.addEventListener("click", () => {
    askBtn.hidden = true;
    sheet.querySelector(".sel-quote").textContent = `“${picked.length > 140 ? picked.slice(0, 137) + "…" : picked}”`;
    sheet.querySelector(".sel-out").textContent = "";
    sheet.hidden = false;
  });
  sheet.querySelector(".sel-x").addEventListener("click", () => { sheet.hidden = true; });
  const sheetRun = async (job, q = "") => {
    const out = sheet.querySelector(".sel-out");
    out.textContent = "Thinking…";
    const st = await aiCheck();
    if (st !== true) { out.textContent = st; return; }
    const r = job === "ask"
      ? await aiCall("ask", `${plainNotes(selCtx.notes)}`, `About “${picked}”: ${q}`)
      : await aiCall(job, picked, selCtx.course);
    out.textContent = r.text;
    out.classList.toggle("failed", !r.ok);
  };
  sheet.querySelectorAll("[data-job]").forEach((b) => b.addEventListener("click", () => sheetRun(b.dataset.job)));
  sheet.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); const v = sheet.querySelector(".ai-q").value.trim(); if (v) sheetRun("ask", v); });

  // ── Documents: the files the extension copied to your account, by course.
  // Downloaded once, then kept on the phone (Cache Storage) for next time. ──
  const DOC_CACHE = "ln-docs-v1";
  const docsFor = (course, topic) => Object.values(snap?.data?.lnDocs || {})
    .filter((d) => d.sha && d.course === course && (!topic || d.topic === topic))
    .sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0))
    .filter((d, i, a) => a.findIndex((x) => x.sha === d.sha) === i);
  async function docCached(sha) {
    try { return !!(await (await caches.open(DOC_CACHE)).match(`/doc-cache/${sha}`)); } catch (_) { return false; }
  }
  function docsBlock(course, topic) {
    const docs = docsFor(course, topic);
    const mine = localDocs().filter((d) => d.course === course && (!topic || d.topic === topic));
    if (!docs.length && !mine.length && !topic) return null;
    const box = document.createElement("section");
    box.className = "docs";
    box.innerHTML = `<div class="section-title">Documents</div><ul class="list"></ul>`;
    const ul = box.querySelector("ul");
    mine.forEach((d) => ul.appendChild(localDocRow(d, topic ? "" : d.topic)));
    docs.forEach((d) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button"; b.className = "row doc-row";
      b.innerHTML = `<span class="doc-kind"></span><span class="row-main"><div class="row-name"></div><div class="row-meta"></div></span>`;
      b.querySelector(".doc-kind").textContent = { pdf: "PDF", pptx: "PPT", docx: "DOC", epub: "EPUB" }[d.kind] || "DOC";
      b.querySelector(".row-name").textContent = d.name;
      const meta = b.querySelector(".row-meta");
      meta.textContent = d.topic || "";
      docCached(d.sha).then((yes) => { if (yes) meta.textContent = `${d.topic ? d.topic + " · " : ""}On this ${dev()} ✓`; });
      b.addEventListener("click", () => openDoc(d, meta));
      li.appendChild(b);
      ul.appendChild(li);
    });
    if (topic) {
      // A PDF from this phone, filed straight under this topic.
      const add = document.createElement("li");
      add.innerHTML = `<button type="button" class="row doc-row open-pdf doc-add"><span class="doc-kind">+</span><span class="row-main"><div class="row-name">Add a PDF from this ${dev()}…</div></span></button>`;
      add.querySelector("button").addEventListener("click", () => { pickInto = { course, topic }; pdfPicker.click(); });
      ul.appendChild(add);
    }
    return box;
  }
  async function openDoc(d, meta) {
    if (d.kind === "pdf" || /\.pdf$/i.test(d.name || "")) {
      const blob = await docBlob(d, meta);
      if (blob) location.hash = `#/read/${d.sha}`;
      return;
    }
    const blob = await docBlob(d, meta);
    if (blob) openElsewhere(blob, d.name);
  }
  // Downloaded once, then kept on the phone. null (with the reason in meta) if not.
  async function docBlob(d, meta) {
    let res = null, cache = null;
    try { cache = await caches.open(DOC_CACHE); res = await cache.match(`/doc-cache/${d.sha}`); } catch (_) {}
    if (!res) {
      meta.textContent = "Downloading…";
      try {
        const r = await fetch(`/api/docs/${d.sha}`, { headers: { Authorization: `Bearer ${key}` } });
        if (r.status === 404) {
          // Delivered to a phone before (the server keeps no copy) and not on
          // this one: ask the computer to send it again.
          fetch(`/api/docs/${d.sha}/want`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ name: d.name, kind: d.kind }) }).catch(() => {});
          meta.textContent = "Not on this phone: asked your computer to send it again. It arrives after Q-notes next syncs there (open Chrome on your computer).";
          return null;
        }
        if (!r.ok) { const j = await r.json().catch(() => ({})); meta.textContent = j.reason || `Couldn't download it (${r.status}).`; return null; }
        res = r;
        if (cache) {
          await cache.put(`/doc-cache/${d.sha}`, r.clone());
          // Kept on the phone now: the server deletes its copy (it only passes
          // documents on; the original stays on your computer).
          fetch(`/api/docs/${d.sha}`, { method: "DELETE", headers: { Authorization: `Bearer ${key}` } }).catch(() => {});
        }
      } catch (_) { meta.textContent = "Couldn't download it: check your internet."; return null; }
    }
    const blob = await res.blob();
    meta.textContent = `${d.topic ? d.topic + " · " : ""}On this ${dev()} ✓`;
    return blob;
  }
  // The phone's own viewer (or another app), as before the reader existed.
  function openElsewhere(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
  }

  // ── PDFs from this phone (WhatsApp, Downloads…): opened in the reader,
  // kept on this phone only (Cache Storage, like synced documents; never
  // uploaded). List in localStorage ln-local-docs [{ id, name, size, at }]. ──
  // A PDF can be filed under a course (and topic): { course, topic } on its entry. It then
  // shows in that topic's Documents and opens with the topic's notes as the AI's context.
  // Filing is kept on this phone, like the PDF itself.
  const LOCAL_KEY = "ln-local-docs";
  const localDocs = () => { try { return JSON.parse(store.get(LOCAL_KEY) || "[]"); } catch (_) { return []; } };
  const saveLocal = (list) => store.set(LOCAL_KEY, JSON.stringify(list.slice(0, 30)));
  let pickInto = null;   // { course, topic } when "Add a PDF" was tapped on a topic page
  const pdfPicker = document.createElement("input");
  pdfPicker.type = "file"; pdfPicker.accept = "application/pdf,.pdf"; pdfPicker.hidden = true;
  document.body.appendChild(pdfPicker);
  pdfPicker.addEventListener("change", async () => {
    const f = pdfPicker.files?.[0];
    pdfPicker.value = "";
    const into = pickInto; pickInto = null;
    if (!f) return;
    const id = `p${(f.name + f.size + f.lastModified).split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;
    try { await (await caches.open(DOC_CACHE)).put(`/doc-local/${id}`, new Response(f, { headers: { "Content-Type": "application/pdf" } })); }
    catch (_) { alert(`Couldn't keep that PDF on this ${dev()} (storage full?).`); return; }
    const old = localDocs().find((d) => d.id === id);
    const list = localDocs().filter((d) => d.id !== id);
    const place = into || (old?.course ? { course: old.course, topic: old.topic || "" } : {});
    list.unshift({ id, name: f.name, size: f.size, at: Date.now(), ...place });
    saveLocal(list);
    location.hash = `#/read/${id}`;
  });
  // Pick a course, then a topic (or the whole course), for one of this phone's PDFs.
  const fileSheet = document.createElement("section");
  fileSheet.className = "file-sheet"; fileSheet.hidden = true;
  document.body.appendChild(fileSheet);
  function fileDoc(id, done) {
    const d = localDocs().find((x) => x.id === id);
    if (!d) return;
    const put = (course, topic) => {
      saveLocal(localDocs().map((x) => (x.id === id ? { ...x, course: course || undefined, topic: course ? topic || "" : undefined } : x)));
      fileSheet.hidden = true;
      done?.(course, topic);
    };
    const showCourses = () => {
      const cs = Object.keys(courses()).sort((a, b) => a.localeCompare(b));
      fileSheet.innerHTML = `<div class="fs-head"><strong>File “<span class="fs-name"></span>” under…</strong><button type="button" class="fs-x" aria-label="Close">✕</button></div>
        <ul class="list fs-list">${cs.map((c) => `<li><button type="button" class="row" data-c="${esc(c)}"><span class="row-main"><div class="row-name">${esc(c)}</div></span><span class="chev">›</span></button></li>`).join("")
        || `<li class="fs-empty">${canWrite() ? "No courses yet: make one first (+ New course)." : "No courses yet: make one in the extension on your computer."}</li>`}</ul>
        ${d.course ? `<button type="button" class="fs-none">Not filed (keep it under “PDFs on this ${dev()}”)</button>` : ""}`;
      fileSheet.querySelector(".fs-name").textContent = d.name;
      fileSheet.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => showTopics(b.dataset.c)));
      fileSheet.querySelector(".fs-none")?.addEventListener("click", () => put("", ""));
      fileSheet.querySelector(".fs-x").addEventListener("click", () => { fileSheet.hidden = true; });
    };
    const showTopics = (c) => {
      const ts = [...newTopicsIn(c).map((x) => x.topic), ...Object.keys(courses()[c]?.topics || {})];
      fileSheet.innerHTML = `<div class="fs-head"><button type="button" class="fs-back" aria-label="Courses">‹</button><strong class="fs-c"></strong><button type="button" class="fs-x" aria-label="Close">✕</button></div>
        <ul class="list fs-list">${ts.map((t) => `<li><button type="button" class="row" data-t="${esc(t)}"><span class="row-main"><div class="row-name">${esc(t)}</div></span>${d.course === c && d.topic === t ? '<span class="fs-on">✓</span>' : ""}</button></li>`).join("")}
        <li><button type="button" class="row" data-t=""><span class="row-main"><div class="row-name fs-whole">The whole course (no one topic)</div></span>${d.course === c && !d.topic ? '<span class="fs-on">✓</span>' : ""}</button></li></ul>`;
      fileSheet.querySelector(".fs-c").textContent = c;
      fileSheet.querySelector(".fs-list").appendChild(newTopicRow(c, (name) => put(c, name)));
      fileSheet.querySelectorAll("[data-t]").forEach((b) => b.addEventListener("click", () => put(c, b.dataset.t)));
      fileSheet.querySelector(".fs-back").addEventListener("click", showCourses);
      fileSheet.querySelector(".fs-x").addEventListener("click", () => { fileSheet.hidden = true; });
    };
    if (d.course && courses()[d.course]) showTopics(d.course); else showCourses();
    fileSheet.scrollTop = 0;
    fileSheet.hidden = false;
  }
  const placeOf = (d) => (d.course ? `${d.course}${d.topic ? ` › ${d.topic}` : ""}` : "");
  // One of this phone's PDFs as a row: open, file under a course, remove.
  function localDocRow(d, where = placeOf(d)) {
    const li = document.createElement("li");
    li.className = "local-doc";
    li.innerHTML = `<a class="row doc-row"><span class="doc-kind">PDF</span><span class="row-main"><div class="row-name"></div><div class="row-meta"></div></span></a><button type="button" class="doc-file" title="File under a course">File</button><button type="button" class="doc-x" title="Remove from this ${dev()}">×</button>`;
    li.querySelector("a").href = `#/read/${d.id}`;
    li.querySelector(".row-name").textContent = d.name;
    li.querySelector(".row-meta").textContent = [where, ago(new Date(d.at).toISOString()), `${(d.size / 1048576).toFixed(1)} MB`].filter(Boolean).join(" · ");
    li.querySelector(".doc-file").addEventListener("click", () => fileDoc(d.id, () => route()));
    const x = li.querySelector(".doc-x");
    x.addEventListener("click", async () => {
      if (x.dataset.armed !== "1") { x.dataset.armed = "1"; x.textContent = "Remove?"; setTimeout(() => { x.dataset.armed = ""; x.textContent = "×"; }, 3000); return; }
      try { await (await caches.open(DOC_CACHE)).delete(`/doc-local/${d.id}`); } catch (_) {}
      saveLocal(localDocs().filter((o) => o.id !== d.id));
      li.remove();
    });
    return li;
  }
  function localDocsBlock() {
    const box = document.createElement("section");
    box.className = "docs";
    box.innerHTML = `<div class="section-title">PDFs on this ${dev()}</div><ul class="list"></ul>`;
    const ul = box.querySelector("ul");
    const add = document.createElement("li");
    add.innerHTML = `<button type="button" class="row doc-row open-pdf"><span class="doc-kind">+</span><span class="row-main"><div class="row-name">Open a PDF from this ${dev()}…</div><div class="row-meta">Read it here with the AI. It stays on this ${dev()}.</div></span></button>`;
    add.querySelector("button").addEventListener("click", () => pdfPicker.click());
    ul.appendChild(add);
    localDocs().slice(0, 10).forEach((d) => ul.appendChild(localDocRow(d)));
    return box;
  }

  // ── The reader (static/reader.js, loaded the first time a PDF is opened) ──
  let reader = null, readerId = "";
  function closeReader() { reader?.close(); reader = null; readerId = ""; document.body.classList.remove("read-mode"); }
  async function readerScreen(id) {
    document.body.classList.add("read-mode");
    searchWrap.hidden = true;
    if (readerId === id) return;   // already open: keep your place and the chat
    closeReader();
    document.body.classList.add("read-mode");
    readerId = id;
    view.innerHTML = `<div class="empty">Opening…</div>`;
    const synced = Object.values(snap?.data?.lnDocs || {}).find((d) => d.sha === id);
    const local = localDocs().find((d) => d.id === id);
    const name = synced?.name || local?.name || "Document";
    const backOf = (o) => (o?.course ? `#/course/${enc(o.course)}${o.topic ? `/topic/${enc(o.topic)}` : ""}` : "#/");
    let blob = null;
    try { blob = await (await (await caches.open(DOC_CACHE)).match(local ? `/doc-local/${id}` : `/doc-cache/${id}`))?.blob(); } catch (_) {}
    if (!blob && synced) { const meta = document.createElement("div"); blob = await docBlob(synced, meta); if (!blob) { view.innerHTML = `<div class="empty"></div>`; view.firstChild.textContent = meta.textContent; } }
    if (readerId !== id) return;
    if (!blob) { if (!synced) view.innerHTML = `<div class="empty">That PDF isn't on this ${dev()} any more. Open it again from your files.</div>`; return; }
    let R;
    try { R = await import("/static/reader.js"); }
    catch (_) { view.innerHTML = `<div class="empty">The reader didn't load. Check your internet and try again.</div>`; return; }
    if (readerId !== id) return;
    const course = synced?.course || local?.course || "", topic = synced?.topic || local?.topic || "";
    const api = {
      aiPost, offlineAnswer, models: aiModels, store,
      baseHost: { get: phoneAiHost.get, set: phoneAiHost.set, notesText: notesForAi },
      topicObj: courses()[course]?.topics?.[topic] || null
    };
    reader = await R.openReader({ root: view, data: await blob.arrayBuffer(), title: name, id, course, topic, api,
      onBack: () => { location.hash = backOf(synced || localDocs().find((d) => d.id === id)); }, onOther: () => openElsewhere(blob, name),
      onFile: local ? () => fileDoc(id, (c, t) => reader?.setPlace?.(c, t, courses()[c]?.topics?.[t] || null)) : null,
      // Writing on (the PC app): selected words → a note in the PDF's topic.
      onSave: canWrite() ? ({ text, page, type, course: c, topic: tp }) => {
        if (!c || !tp || !courses()[c]?.topics?.[tp]) {
          if (local) fileDoc(id, (fc, ft) => reader?.setPlace?.(fc, ft, courses()[fc]?.topics?.[ft] || null));
          return local ? "Pick the topic this PDF belongs to first, then save again." : "This document isn't filed under a topic.";
        }
        const notes = topicNotes(courses()[c].topics[tp]);
        const nid = saveNew(c, tp, notes, text, type, { sourceTitle: `${name}, p. ${page}`, anchor: { page } });
        return nid ? `Saved to ${tp} as ${TYPE_LOOK[type]?.[2] || "a note"} ✓` : "";
      } : null,
      placeOf: () => placeOf(localDocs().find((d) => d.id === id) || {}) });
    if (readerId !== id) { reader?.close(); reader = null; }
  }

  // ── Folding: headers, sub topics and list heads fold what's under them
  // (same rules as the extension's noteParents). Remembered on this phone. ──
  const FOLD_KEY = "ln-folded";
  let folded = new Set();
  try { folded = new Set(JSON.parse(store.get(FOLD_KEY) || "[]")); } catch (_) {}
  function noteParents(notes) {
    if (globalThis.LnLevels) return LnLevels.parents(notes);   // /shared/levels.js, the extension's own rules
    const parent = new Map();
    let header = null, sub = null, head = null, lastAt = [];
    notes.forEach((n, i) => {
      const id = String(n.id), c = n.kind === "typed" ? "typed" : n.category;
      const lvl = Math.max(0, Math.min(3, n.indent || 0));
      const isHead = c === "header" || c === "sub topic";
      if (c === "header") { parent.set(id, null); header = id; sub = null; head = null; }
      else if (c === "sub topic") { parent.set(id, header); sub = id; head = null; }
      else if (c === "list head" || (c === "generic" && notes[i + 1]?.category === "list point" && notes[i + 1]?.kind !== "typed" && lvl <= (notes[i + 1].indent || 0))) { parent.set(id, sub || header); head = id; }
      else if (c === "list point") parent.set(id, head || sub || header);
      else { parent.set(id, sub || header); head = null; }
      if (isHead) { lastAt = []; return; }
      if (lvl > 0) for (let k = lvl - 1; k >= 0; k--) if (lastAt[k] != null) { parent.set(id, lastAt[k]); break; }
      lastAt[lvl] = id;
      lastAt.length = lvl + 1;
    });
    return parent;
  }
  function wireFolding(container, notes) {
    const parent = noteParents(notes);
    const els = [...container.querySelectorAll(":scope > .note")];
    const kids = new Map();
    notes.forEach((n) => { const p = parent.get(String(n.id)); if (p) kids.set(p, (kids.get(p) || 0) + 1); });
    const hidden = (id) => { for (let a = parent.get(id); a; a = parent.get(a)) if (folded.has(a)) return true; return false; };
    const draw = () => notes.forEach((n, i) => { if (els[i]) els[i].hidden = hidden(String(n.id)); });
    notes.forEach((n, i) => {
      const id = String(n.id), el = els[i];
      if (!el || !kids.has(id)) return;
      const b = document.createElement("button");
      b.type = "button"; b.className = "fold";
      const label = () => { const f = folded.has(id); b.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>${f ? `<span>${kids.get(id)}</span>` : ""}`; b.classList.toggle("shut", f); b.setAttribute("aria-expanded", String(!f)); b.title = f ? "Show what's under it" : "Fold what's under it"; };
      label();
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        folded.has(id) ? folded.delete(id) : folded.add(id);
        store.set(FOLD_KEY, JSON.stringify([...folded].slice(-500)));
        label(); draw();
      });
      (el.querySelector(".note-text, .th, p") || el).appendChild(b);
    });
    draw();
  }

  function plainNotes(notes) {
    return notes.filter((n) => n.category !== "figure").map((n) => {
      const pad = "  ".repeat(Math.max(0, Math.min(20, n.indent || 0)));
      const extra = n.annotation ? ` (my note: ${n.annotation})` : "";
      return n.text ? pad + String(n.text).split("\n").join(`\n${pad}`) + extra : "";
    }).filter(Boolean).join("\n");
  }
  function aiBar(notes) {
    const box = document.createElement("section");
    box.className = "ai";
    box.innerHTML = `<form class="ai-row" autocomplete="off">
        <input class="ai-q" type="text" enterkeyhint="send" placeholder="Ask about this topic…" aria-label="Ask the AI about this topic">
        <button class="ai-go" type="submit">Ask</button></form>
      <div class="ai-row"><button type="button" class="ai-job" data-job="summarise">Summarise</button>
        <button type="button" class="ai-job" data-job="quiz">Quiz me</button><a class="ai-chat-link" href="#/ai">Chat ›</a><span class="ai-why"></span></div>
      <div class="ai-answers"></div>`;
    const q = box.querySelector(".ai-q"), answers = box.querySelector(".ai-answers"), why = box.querySelector(".ai-why");
    const controls = box.querySelectorAll("button, input");
    aiCheck().then((st) => {
      if (st === true) return;
      controls.forEach((c) => { c.disabled = true; });
      why.textContent = st;
    });
    async function run(job, question = "") {
      const text = plainNotes(notes);
      if (!text) return;
      const card = document.createElement("article");
      card.className = "ai-card";
      card.innerHTML = `<div class="ai-card-head"><span class="ai-badge">AI</span><b></b></div><div class="ai-text">Thinking…</div>`;
      card.querySelector("b").textContent = question || AI_JOBS[job].label;
      answers.prepend(card);
      const out = card.querySelector(".ai-text");
      try {
        const r = await fetch("/api/ai", {
          method: "POST", cache: "no-store",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ system: AI_SYSTEM, prompt: AI_JOBS[job].prompt(text, question), max_tokens: AI_JOBS[job].maxTokens })
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok) {
          out.textContent = j.text;
          // Which AI answered, same as the chat (Settings › lnAiShowModel, on by default).
          const who = [String(j.model || "").replace(/^.*\//, ""), String(j.provider || "").replace(/^./, (c) => c.toUpperCase())].filter(Boolean).join(" · ");
          if (who && store.get("ln-ai:lnAiShowModel") !== "false") {
            const w = document.createElement("span");
            w.className = "ai-who";
            w.textContent = who;
            w.title = `Answered by ${j.model || j.provider}. If an answer looks wrong, ask again: another model may take it.`;
            card.querySelector(".ai-card-head").append(w);
          }
        }
        else { card.classList.add("failed"); out.textContent = j.reason || "The AI isn't available right now. Try again later."; }
      } catch (_) {
        card.classList.add("failed");
        out.textContent = "Couldn't reach your server. The AI needs the internet.";
      }
    }
    box.querySelector("form").onsubmit = (e) => { e.preventDefault(); const v = q.value.trim(); if (v) { q.value = ""; run("ask", v); } };
    box.querySelectorAll(".ai-job").forEach((b) => { b.onclick = () => run(b.dataset.job); });
    return box;
  }

  // ── The AI chat (the extension's own chat, shared/ai-chat.js) ──
  // Same chat as the extension's AI view: threads, + › My notes / Picture /
  // Take a photo, quick jobs, which AI answers. Here it lives on the phone:
  // chats in localStorage, questions through the server's /api/ai. The topic
  // it can read is the last one you opened (ln-ai-ctx).
  const AI_CTX = "ln-ai-ctx";
  const aiCtx = () => { try { return JSON.parse(store.get(AI_CTX) || "null"); } catch (_) { return null; } };
  // Your notes as the AI reads them: same as the extension (shared/ai-ask.js notesText).
  function notesForAi(topic) {
    return topicNotes(topic || {}).filter((n) => n.category !== "figure").map((n) => {
      const pad = "  ".repeat(Math.max(0, Math.min(20, n.indent || 0)));
      const text = String(n.text || "").replace(/<[^>]+>/g, "").trim();
      const extra = n.annotation ? ` (my note: ${String(n.annotation).trim()})` : "";
      return text ? pad + text.split("\n").join(`\n${pad}`) + extra : "";
    }).filter(Boolean).join("\n");
  }
  async function aiPost(body) {
    if (navigator.onLine === false) return { offline: true };
    try {
      const r = await fetch("/api/ai", { method: "POST", cache: "no-store",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) return { ok: true, text: j.text, usedModel: j.model || "", usedService: j.provider || "", wanted: j.wanted || "", wantedWhy: j.wanted_why || "" };
      if (r.status >= 502 && r.status <= 504 && !j.reason) return { offline: true };   // server waking up / unreachable
      return { ok: false, reason: j.reason || "The AI isn't available right now. Try again later." };
    } catch (_) { return { offline: true }; }
  }
  // No internet: the offline helpers (the extension's, background/bg_ai_offline.js) search your own notes.
  async function offlineAnswer(task, text, extra, why) {
    try {
      const { offlineJob } = await import("/shared/ai-offline.js");
      const o = offlineJob(task, text, extra, "");
      return o.ok ? { ...o, offline: true, note: why } : { ...o, offline: true };
    } catch (_) { return { ok: false, reason: "You're offline. The AI needs the internet." }; }
  }
  const PIC = /^data:image\/(png|jpeg|webp|gif);base64,/;
  async function aiModels() {
    try {
      const r = await fetch("/api/ai/models", { headers: { Authorization: `Bearer ${key}` }, cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      return { ok: true, models: r.ok && Array.isArray(j.models) ? j.models : [] };
    } catch (_) { return { ok: true, models: [] }; }
  }
  const phoneAiHost = {
    docs: false, camera: true,
    hello: "Ask anything. Press + to add your notes on a topic, a picture, or a photo of a figure.",
    get: async (keys) => {
      const out = {};
      [].concat(keys).forEach((k) => { const v = store.get(`ln-ai:${k}`); if (v != null) { try { out[k] = JSON.parse(v); } catch (_) {} } });
      return out;
    },
    set: (obj) => { Object.entries(obj).forEach(([k, v]) => store.set(`ln-ai:${k}`, JSON.stringify(v))); },
    sources: async () => {
      const c = aiCtx();
      const topic = c ? courses()[c.course]?.topics?.[c.topic] : null;
      return topic ? { course: c.course, topicName: c.topic, topic, doc: null, page: 1 } : { course: "", topicName: "", topic: null, doc: null, page: 1 };
    },
    notesText: notesForAi,
    async send(m) {
      if (m.type === "AI_MODELS") return aiModels();
      if (m.type === "AI_CHAT") {
        const question = String(m.question || "").trim();
        if (!question) return { ok: false, reason: "Type a question first." };
        const plain = m.scope !== "notes", ctx = plain ? "" : String(m.text || "").trim();
        if (!plain && !ctx) return { ok: false, reason: "That topic has no notes yet." };
        const images = (Array.isArray(m.images) ? m.images : []).filter((u) => PIC.test(String(u))).slice(0, 8);
        const asked = LnChatPrompt.build({ question, ctx, plain, title: m.title || "", history: m.history, images: images.length });
        const r = await aiPost({ system: asked.system, prompt: asked.prompt, max_tokens: asked.maxTokens, prefer: m.prefer || undefined, images: images.length ? images : undefined });
        if (!r.offline) return r;
        if (images.length) return { ok: false, reason: "You're offline, and only the AI can read a picture. Try again when you're online." };
        if (plain) return { ok: false, reason: "You're offline: the AI needs the internet. Press + › My notes to search your notes offline instead." };
        return offlineAnswer("ask", ctx, question, "You're offline, so this is the offline helper (no AI).");
      }
      if (m.type === "AI_RUN") {
        const job = LnAiJobs.TASKS[m.task], text = String(m.text || "").trim();
        if (!job || /Doc$/.test(m.task)) return { ok: false, reason: "That one works in the PDF reader: open a document." };
        if (!text) return { ok: false, reason: "That topic has no notes yet." };
        const r = await aiPost({ system: LnAiJobs.SYSTEM, prompt: job.prompt(text, m.extra), max_tokens: job.maxTokens });
        return r.offline ? offlineAnswer(m.task, text, m.extra, "You're offline, so this is the offline helper (no AI).") : r;
      }
      return { ok: false, reason: "That only works in the extension's reader on your computer." };
    }
  };
  function aiScreen() {
    const c = aiCtx();
    const has = c && courses()[c.course]?.topics?.[c.topic];
    setBar("Ask AI", has ? `${c.course} › ${c.topic}` : "", has ? `#/course/${enc(c.course)}/topic/${enc(c.topic)}` : "#/");
    searchWrap.hidden = true;
    document.body.classList.add("ai-mode");
    if (view.querySelector(".ln-ai-chat")) return;   // already open: keep what's typed and any answer on its way
    view.replaceChildren();
    const box = document.createElement("div");
    view.append(box);
    if (!globalThis.LazyAIChat || !globalThis.LnChatPrompt) { view.innerHTML = `<div class="empty">The AI chat didn't load. Check your internet and reload.</div>`; return; }
    LazyAIChat.mount(box, { host: phoneAiHost });
  }

  function topicScreen(courseName, topicName, { keep = false } = {}) {
    const t = courses()[courseName]?.topics?.[topicName];
    setBar(topicName, courseName, `#/course/${enc(courseName)}`);
    searchWrap.hidden = true;
    if (editMode && editMode !== topicKey(courseName, topicName)) editMode = "";   // Edit mode stays with its topic
    if (!t) {
      const mine = newTopicsIn(courseName).some((x) => same(x.topic, topicName));
      view.innerHTML = mine
        ? `<div class="empty">No notes yet: this topic was made on this phone. It reaches your computer at its next sync, ready for notes there.</div>`
        : `<div class="empty">This topic isn't in the last sync.</div>`;
      const box = mine && docsBlock(courseName, topicName);
      if (box) view.appendChild(box);
      return;
    }
    const writing = canWrite();
    const y = window.scrollY, oldAi = keep ? view.querySelector(":scope > section.ai") : null;
    const hadBox = keep && document.activeElement?.classList.contains("cmp-input");
    const notes = topicNotes(t);
    store.set(AI_CTX, JSON.stringify({ course: courseName, topic: topicName }));
    mixedSources = new Set(notes.filter((n) => n.kind !== "typed").map((n) => n.sourceTitle || n.sourceUrl || "")).size > 1;
    view.innerHTML = notes.length || writing
      ? `<div class="notes">${notes.map((n, i) => noteHtml(n, notes[i + 1], notes[i - 1])).join("")}</div>${notes.length ? "" : `<div class="empty notes-empty">No notes yet. Write the first one below.</div>`}`
      : `<div class="empty">No notes in this topic yet.</div>`;
    const list = view.querySelector(".notes");
    if (list) {
      wireFolding(list, notes);
      if (writing) wireWriting(courseName, topicName, notes, list);
      if (notes.length) view.prepend(oldAi || aiBar(notes));
    }
    const docBox = docsBlock(courseName, topicName);
    if (docBox) view.appendChild(docBox);
    selCtx = { notes, course: courseName };
    onNotesChanged = () => topicScreen(courseName, topicName, { keep: true });
    if (keep) {
      window.scrollTo(0, y);
      if (hadBox) { const ta = view.querySelector(".cmp-input"); ta?.focus(); ta?.scrollIntoView({ block: "nearest" }); }
    } else window.scrollTo(0, 0);
  }

  function searchScreen(q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = [];
    Object.entries(courses()).forEach(([cn, c]) => Object.entries(c.topics || {}).forEach(([tn, t]) =>
      topicNotes(t).forEach((n) => {
        const hay = `${n.text || ""} ${n.annotation || ""}`.toLowerCase();
        if (words.every((w) => hay.includes(w))) hits.push({ cn, tn, n });
      })));
    // Typed notes' formatting marks aren't shown in a snippet.
    const plain = (t) => String(t).replace(/^\s*(#{1,3}|[-*•>]|\d+[.)])\s+/gm, "").replace(/\*\*|==/g, "")
      .replace(/(^|\s)[*_](?=\S)|(?<=\S)[*_](?=\s|$)/g, "$1").replace(/\s+/g, " ").trim();
    const mark = (s) => {
      let h = esc(s.length > 160 ? s.slice(0, 157) + "…" : s);
      words.forEach((w) => { h = h.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"), "<mark>$1</mark>"); });
      return h;
    };
    view.innerHTML = hits.length ? `<div class="section-title">${hits.length} match${hits.length === 1 ? "" : "es"}</div><ul class="list">${hits.slice(0, 100).map((h) => `
      <li><a class="row" href="#/course/${enc(h.cn)}/topic/${enc(h.tn)}"><span class="row-main">
        <div class="row-meta">${esc(h.cn)} › ${esc(h.tn)}</div>
        <div class="row-snip">${mark(plain(h.n.text || h.n.annotation || ""))}</div>
      </span></a></li>`).join("")}</ul>` : `<div class="empty">No notes match “${esc(q)}”.</div>`;
  }

  function route() {
    menu.hidden = true;
    onNotesChanged = null;
    if (editor) editor.close(true);
    selCtx = null; askBtn.hidden = true; sheet.hidden = true;
    const hashParts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    if (hashParts[0] !== "ai") document.body.classList.remove("ai-mode");
    if (hashParts[0] !== "read" && readerId) closeReader();
    aiBtn.hidden = !key || hashParts[0] === "ai" || hashParts[0] === "read" || /^\/s\//.test(location.pathname);
    document.body.classList.toggle("has-fab", !aiBtn.hidden);
    const shared = location.pathname.match(/^\/s\/([\w-]+)/);
    if (shared) { sharedScreen(shared[1]); return; }
    // /login when logged out, /app when logged in (the address follows, so
    // Back and bookmarks make sense). "/" is the site's front page.
    const want = key ? "/app" : "/login";
    if (location.pathname !== want) history.replaceState(null, "", want + (key ? location.hash : ""));
    side.hidden = !pc || !key;
    if (!key) { keyScreen(); return; }
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(dec);
    if (parts[0] === "ai") { aiScreen(); return; }
    if (parts[0] === "read" && parts[1]) { readerScreen(parts[1]); return; }
    if (parts[0] === "course" && parts[2] === "topic") topicScreen(parts[1], parts[3]);
    else if (parts[0] === "course") topicsScreen(parts[1]);
    else if (search.value.trim()) { coursesScreenBar(); searchScreen(search.value.trim()); }
    else coursesScreen();
    if (snap) status.textContent = snap.savedAt ? `Last synced ${ago(snap.savedAt)}` : "";
    saveState();
    drawSide();
    drawMenu();
  }
  const coursesScreenBar = () => { setBar("Your notes"); searchWrap.hidden = false; };

  search.addEventListener("input", () => { if (!location.hash || location.hash === "#/") route(); else location.hash = "#/"; });
  window.addEventListener("hashchange", route);
  menuBtn.addEventListener("click", (e) => { e.stopPropagation(); drawMenu(); menu.hidden = !menu.hidden; });
  aiBtn.addEventListener("click", () => { location.hash = "#/ai"; });
  // While typing, the keyboard pushes the page up: keep the button out of the way.
  const typingIn = (t) => t && t.matches && t.matches("input:not([type=checkbox]):not([type=range]):not([type=color]):not([type=file]), textarea, [contenteditable]");
  document.addEventListener("focusin", (e) => { if (typingIn(e.target)) document.body.classList.add("typing"); });
  document.addEventListener("focusout", () => document.body.classList.remove("typing"));
  document.addEventListener("click", (e) => { if (!menu.contains(e.target)) menu.hidden = true; });
  $("refresh").addEventListener("click", () => { menu.hidden = true; load(); });
  $("forget").addEventListener("click", () => {
    if (outbox.length && !confirm(`${outbox.length} change${outbox.length === 1 ? " hasn't" : "s haven't"} reached the server yet (offline?). Log out and lose ${outbox.length === 1 ? "it" : "them"}?`)) return;
    outbox = []; saveOutbox(); editMode = "";
    if (key && store.get("ln-user")) fetch("/api/logout", { method: "POST", headers: { Authorization: `Bearer ${key}` } }).catch(() => {});
    key = ""; snap = null;
    store.del("ln-key"); store.del("ln-snapshot"); store.del("ln-user");
    location.hash = "#/";
    route();
  });
  // Coming back to the page (phone unlocked, tab switched): refresh.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && key) load(); });

  wideQ.addEventListener("change", () => { applyDevice(); route(); });
  applyDevice();
  route();
  if (!/^\/s\//.test(location.pathname)) { load(); flushSoon(0); }
})();
