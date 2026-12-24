// Q-notes — what you've read, for "Your stats" (shared/user-menu.js).
//
// chrome.storage.local.lnReadLog = { [document]: { name, kind, pages, seen,
//   days, course, topic, last, done? } }, document = the same key as lnDocs.
//     seen  "1-5,8"               pages that were on screen for 5 seconds or more
//     days  { "2026-12-23": 4 }   pages seen for the first time, per day
//     done  true | false          you said so yourself (else 90% of the pages)
// lnDocs keeps only the last 30 documents and the page you're on, so it can't
// answer "how much have I read". The readers write this (readers/docs-recent.js).
// It stays on this computer (and in Download backup); it isn't synced.

globalThis.LnReadLog = (() => {
  const KEY = "lnReadLog";
  const READ_SHARE = 0.9;

  const parse = (text) => {
    const set = new Set();
    String(text || "").split(",").forEach((p) => {
      const [a, b = a] = p.split("-").map(Number);
      if (a > 0) for (let n = a; n <= b; n++) set.add(n);
    });
    return set;
  };
  const pack = (set) => {
    const out = [];
    [...set].sort((a, b) => a - b).forEach((n) => {
      const last = out[out.length - 1];
      if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]);
    });
    return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(",");
  };
  const day = (when = Date.now()) => { const d = new Date(when); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

  // Two readers open at once must not undo each other: one change at a time,
  // across every Q-notes page.
  const change = (fn) => navigator.locks.request(KEY, async () => {
    const { [KEY]: log = {} } = await chrome.storage.local.get(KEY);
    fn(log);
    await chrome.storage.local.set({ [KEY]: log });
  });

  const addPages = (key, about, pages) => change((log) => {
    const d = { seen: "", days: {}, ...log[key], ...about, last: Date.now() };
    const seen = parse(d.seen), before = seen.size;
    pages.forEach((n) => seen.add(n));
    if (seen.size > before) d.days = { ...d.days, [day()]: (d.days[day()] || 0) + seen.size - before };
    d.seen = pack(seen);
    log[key] = d;
  });
  const setDone = (key, done) => change((log) => { if (log[key]) log[key].done = done; });

  const seenCount = (d) => [...parse(d.seen)].filter((n) => !d.pages || n <= d.pages).length;
  const isRead = (d) => (typeof d.done === "boolean" ? d.done : d.pages > 0 && seenCount(d) >= Math.ceil(d.pages * READ_SHARE));

  // Everything "Your stats" shows, from the notes and the log.
  async function stats() {
    const { lazynotes, lnDocs = {}, [KEY]: log = {} } = await chrome.storage.local.get(["lazynotes", "lnDocs", KEY]);
    const week = new Set(Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - i); return day(d); }));
    const days = new Set(), studied = new Set(), courses = new Map();
    let notes = 0, notesWeek = 0;
    Object.entries(lazynotes?.courses || {}).forEach(([name, c]) => Object.values(c?.topics || {}).forEach((t) => {
      [...Object.values(t?.highlights || {}), ...Object.values(t?.notes || {})].forEach((n) => {
        notes++;
        studied.add(name);
        const at = Date.parse(n?.timestamp);
        if (at && week.has(day(at))) { notesWeek++; days.add(day(at)); }
      });
    }));
    let pages = 0, pagesWeek = 0;
    const docs = Object.entries(log).map(([key, d]) => {
      // lnDocs has the newest name and place (renamed, filed elsewhere).
      const now = lnDocs[key];
      const doc = { key, name: now?.name || d.name || "Document", kind: d.kind, pages: d.pages || 0, seen: seenCount(d), read: isRead(d), last: d.last || 0,
        course: (now ? now.course : d.course) || null };
      pages += doc.seen;
      Object.entries(d.days || {}).forEach(([on, n]) => { if (week.has(on)) { pagesWeek += n; days.add(on); } });
      if (doc.course) {
        studied.add(doc.course);
        const c = courses.get(doc.course) || { name: doc.course, read: 0, started: 0 };
        c.started++; if (doc.read) c.read++;
        courses.set(doc.course, c);
      }
      return doc;
    }).sort((a, b) => b.last - a.last);
    return { read: docs.filter((d) => d.read), reading: docs.filter((d) => !d.read), pages, pagesWeek, notes, notesWeek,
      courses: studied.size, daysWeek: days.size, byCourse: [...courses.values()].sort((a, b) => b.started - a.started) };
  }

  return { change, addPages, setDone, stats, parse, pack };
})();
