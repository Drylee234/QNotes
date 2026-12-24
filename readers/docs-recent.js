// Q-notes — recent documents and where each one saves its notes.
// Loaded by every reader (pdfreader.html, pptxreader.html, docxreader.html, epubreader.html).
//
// chrome.storage.local.lnDocs = { [key]: { key, name, kind, page, pages,
//   openedAt, course, topic } }, key = reader page + ?url=/?local= (no #),
// e.g. "/pdfreader.html?url=…". The side panel reads it for "Continue
// reading" and for "Saving to …" while a document is open.
//
// Each document remembers the course › topic that was active while it was
// open. Reopening it switches back to them, unless the user turned off
// "Switch to a document's course & topic" (lnDocAutoSelect === false).
//
// A NEW document no longer inherits the last course › topic: it starts with
// none and asks (a small box with a suggestion: the course code in the title,
// else the AI if it is on). Skip leaves it unfiled. Switch: lnAskPlace.

globalThis.LazyDocs = (() => {
  const MAX = 30;
  let key = null;
  let pageTimer = null;

  const keyNow = () => location.pathname + location.search;

  // One read-modify-write at a time: two overlapping updates (e.g. the
  // course changing while a document is being recorded) would drop one.
  let queue = Promise.resolve();
  const update = (fn) => (queue = queue.then(() => update1(fn), () => update1(fn)));
  async function update1(fn) {
    const { lnDocs = {} } = await chrome.storage.local.get("lnDocs");
    fn(lnDocs);
    const keys = Object.keys(lnDocs).sort((a, b) => (lnDocs[b].openedAt || 0) - (lnDocs[a].openedAt || 0));
    keys.slice(MAX).forEach((k) => delete lnDocs[k]);
    await chrome.storage.local.set({ lnDocs });
  }

  // A document finished loading: { kind: "pdf" | "pptx" | "docx" | "epub", name, pages, page }
  async function opened({ kind, name, pages, page, pageEl }) {
    key = keyNow();
    follow(key, { kind, name, pages }, page ?? 1, pageEl);
    const { lnDocs = {}, lnDocAutoSelect, activeCourse, activeTopic, lazynotes } =
      await chrome.storage.local.get(["lnDocs", "lnDocAutoSelect", "activeCourse", "activeTopic", "lazynotes"]);
    const prev = lnDocs[key];
    const exists = (c, t) => !!lazynotes?.courses?.[c]?.topics?.[t];

    const { lnAskPlace } = await chrome.storage.local.get("lnAskPlace");
    const known = prev?.course && exists(prev.course, prev.topic);
    const ask = lnAskPlace !== false && !known && !prev?.asked;

    let course = activeCourse ?? null, topic = activeTopic ?? null;
    if (ask) {
      course = null; topic = null;
      await chrome.storage.local.remove(["activeCourse", "activeTopic"]);
    } else if (prev?.course && exists(prev.course, prev.topic) && lnDocAutoSelect !== false) {
      course = prev.course; topic = prev.topic;
      if (course !== activeCourse || topic !== activeTopic) {
        await chrome.storage.local.set({ activeCourse: course, activeTopic: topic });
      }
    } else if (prev?.course && lnDocAutoSelect === false) {
      course = prev.course; topic = prev.topic;   // keep what it had; just not switched
    }

    await update((docs) => {
      docs[key] = { ...prev, key, kind, name, pages, page: page ?? prev?.page ?? 1,
                    openedAt: Date.now(), course, topic };
    });
    // Opened from a course's page (All notes): that course is picked, so
    // only the topic is asked.
    const fromCourse = new URLSearchParams(location.search).get("course");
    if (ask) askWhere(name, lazynotes, lazynotes?.courses?.[fromCourse] ? fromCourse : null);
    backupDoc(kind, name).catch(() => {});
  }

  // ── A copy for your phone ──────────────────────────────────────────────────
  // Logged in (Settings › Account & sync) and lnDocBackup isn't off: the file
  // you opened is copied to your account once (by its sha-256), so the phone
  // site can open it under its course. lnDocs[key].sha links the two.
  const READER_DB = { pdf: "lazynotes-pdfs", pptx: "lazynotes-slides", docx: "lazynotes-docs", epub: "lazynotes-books" };
  async function fileBytes(kind) {
    const q = new URLSearchParams(location.search);
    if (q.get("local")) {
      const db = await new Promise((res, rej) => { const r = indexedDB.open(READER_DB[kind], 1); r.onupgradeneeded = () => r.result.createObjectStore("files", { keyPath: "id" }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const rec = await new Promise((res) => { const g = db.transaction("files").objectStore("files").get(q.get("local")); g.onsuccess = () => res(g.result); g.onerror = () => res(null); });
      db.close();
      return rec?.data ? await rec.data.arrayBuffer() : null;
    }
    if (q.get("url")) {
      const r = await fetch(q.get("url"));
      return r.ok ? await r.arrayBuffer() : null;
    }
    return null;
  }
  async function backupDoc(kind, name) {
    const { lnSyncUrl, lnSyncKey, lnDocBackup } = await chrome.storage.local.get(["lnSyncUrl", "lnSyncKey", "lnDocBackup"]);
    if (lnDocBackup === false || !lnSyncUrl || !lnSyncKey || !READER_DB[kind]) return;
    const bytes = await fileBytes(kind);
    if (!bytes || bytes.byteLength > 25 * 1024 * 1024) return;
    const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const here = key;
    await update((docs) => { if (docs[here]) docs[here].sha = sha; });
    const base = lnSyncUrl.replace(/\/+$/, ""), auth = { Authorization: `Bearer ${lnSyncKey}` };
    // Already there (this browser session, or on the server): nothing to send.
    let sent = {};
    try { ({ lnDocsSent: sent = {} } = await chrome.storage.session.get("lnDocsSent")); } catch (_) {}
    if (sent[sha]) return;
    const list = await fetch(`${base}/api/docs`, { headers: auth }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    // Sent before: kept on the server, or already delivered to a phone (the
    // server then deleted its copy). Sent again only if a phone wants it.
    const there = list?.items?.find((d) => d.sha === sha);
    if (!there || there.state === "wanted") {
      const r = await fetch(`${base}/api/docs/${sha}?name=${encodeURIComponent(name)}&kind=${kind}`, { method: "PUT", headers: auth, body: bytes }).catch(() => null);
      if (!r?.ok) return;
    }
    sent[sha] = true;
    try { await chrome.storage.session.set({ lnDocsSent: sent }); } catch (_) {}
  }

  // ── "Where do these notes go?" ─────────────────────────────────────────────
  const norm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

  // Course code (GET 205, BME213) in the document's name → that course.
  function guessByName(name, courses) {
    const n = norm(name);
    let best = null;
    for (const c of Object.keys(courses)) {
      const codes = (c.match(/[A-Za-z]{2,4}\s?\d{3}/g) || []).map(norm);
      const hit = codes.some((k) => n.includes(k)) || (norm(c).length >= 4 && n.includes(norm(c)));
      if (!hit) continue;
      const topics = Object.keys(courses[c].topics || {});
      const t = topics.find((x) => norm(x).length >= 4 && n.includes(norm(x))) || null;
      best = { course: c, topic: t };
      break;
    }
    return best;
  }

  async function guessByAi(name, courses, lnDocs) {
    const extra = JSON.stringify(Object.entries(courses).map(([c, v]) => ({
      course: c,
      topics: Object.keys(v.topics || {}),
      documents: Object.values(lnDocs).filter((d) => d.course === c).slice(0, 5).map((d) => d.name)
    })));
    const ready = await chrome.runtime.sendMessage({ type: "AI_READY" }).catch(() => null);
    if (!ready?.on || !ready.hasKey && ready.provider !== "server") return null;
    const r = await chrome.runtime.sendMessage({ type: "AI_RUN", task: "suggestPlace", text: name, extra }).catch(() => null);
    if (!r?.ok) return null;
    const [c, t] = String(r.text || "").split("|").map((x) => x.replace(/^[\s"'`*]+|[\s"'`*.]+$/g, ""));
    const course = Object.keys(courses).find((x) => norm(x) === norm(c));
    if (!course) return null;
    const topic = Object.keys(courses[course].topics || {}).find((x) => norm(x) === norm(t)) || null;
    return { course, topic, ai: true };
  }

  function askWhere(name, lazynotes, presetCourse = null) {
    const courses = lazynotes?.courses || {};
    const NEW = "\u0000new";
    const names = Object.keys(courses);
    const wrap = document.createElement("div");
    wrap.id = "ln-place";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-label", "Where do these notes go?");
    wrap.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.35);font:14px/1.4 var(--font,system-ui,sans-serif)";
    const box = document.createElement("div");
    box.style.cssText = "width:min(420px,92vw);background:var(--bg,#fff);color:var(--pri,#111);border:1px solid var(--border,#ddd);border-radius:12px;box-shadow:var(--shadow,0 8px 30px rgba(0,0,0,.3));padding:16px 18px";
    const mk = (tag, css, text) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; };
    const sel = "width:100%;margin-top:4px;padding:7px 8px;background:var(--surface,#f7f7f8);color:inherit;border:1px solid var(--border-strong,#ccc);border-radius:6px;font:inherit";
    const title = mk("div", "font-weight:700;font-size:15px", "Where do these notes go?");
    const doc = mk("div", "color:var(--sec,#666);margin:2px 0 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap", name);
    const hint = mk("div", "margin:0 0 10px;padding:6px 8px;border-radius:6px;background:var(--accent-soft,#eef);display:none");
    const lc = mk("label", "display:block;color:var(--sec,#666)", "Course");
    const cs = mk("select", sel);
    const lt = mk("label", "display:block;margin-top:10px;color:var(--sec,#666)", "Topic");
    const ts = mk("select", sel);
    lc.append(cs); lt.append(ts);
    const row = mk("div", "display:flex;gap:8px;justify-content:flex-end;margin-top:14px");
    const skip = mk("button", "padding:7px 12px;border:1px solid var(--border-strong,#ccc);background:transparent;color:inherit;border-radius:6px;cursor:pointer;font:inherit", "Not now");
    const ok = mk("button", "padding:7px 14px;border:0;background:var(--accent,#4f46e5);color:var(--on-accent,#fff);border-radius:6px;cursor:pointer;font:inherit;font-weight:600", "Save notes here");
    skip.type = ok.type = "button";
    row.append(skip, ok);
    box.append(title, doc, hint, lc, lt, row);
    wrap.append(box);

    // "+ New course…": someone just starting has none, and shouldn't have
    // to leave the document to make one.
    const fillC = (v) => {
      cs.replaceChildren(new Option(names.length ? "Pick a course…" : "No courses yet: make one ↓", ""), ...names.map((n) => new Option(n, n)),
        new Option("+ New course…", NEW));
      cs.value = names.includes(v) ? v : "";
    };
    const fillT = (v) => {
      const topics = Object.keys(courses[cs.value]?.topics || {});
      ts.replaceChildren(new Option(cs.value ? (topics.length ? "Pick a topic…" : "No topics yet") : "", ""), ...topics.map((n) => new Option(n, n)),
        ...(cs.value ? [new Option("+ New topic…", NEW)] : []));
      // A course with one topic: that's the one (Enter saves straight away).
      ts.value = topics.includes(v) ? v : (v === null && topics.length === 1 ? topics[0] : "");
      ts.disabled = !cs.value;
      ok.disabled = !(cs.value && ts.value);
      ok.style.opacity = ok.disabled ? ".5" : "1";
    };
    const suggest = (g) => {
      if (!g || cs.value) return;
      const only = Object.keys(courses[g.course]?.topics || {});
      fillC(g.course); fillT(g.topic || (only.length === 1 ? only[0] : null));
      g = { ...g, topic: cs.value && ts.value || null };
      hint.style.display = "block";
      hint.textContent = `${g.ai ? "AI suggests" : "Looks like"}: ${g.course}${g.topic ? " › " + g.topic : ""}`;
      (g.topic ? ok : ts).focus();
    };
    fillC(""); fillT("");
    cs.addEventListener("change", async () => {
      hint.style.display = "none";
      if (cs.value === NEW) {
        const name = (prompt("Name of the new course (e.g. BME213 Physiology):") || "").replace(/\s+/g, " ").trim();
        cs.value = "";
        if (name) {
          await chrome.runtime.sendMessage({ type: "CREATE_COURSE", name }).catch(() => {});
          for (let i = 0; i < 20; i++) {
            const { lazynotes: fresh } = await chrome.storage.local.get("lazynotes");
            const made = Object.keys(fresh?.courses || {}).find((c) => c.toLowerCase() === name.toLowerCase());
            if (made) { courses[made] = fresh.courses[made]; if (!names.includes(made)) names.push(made); fillC(made); break; }
            await new Promise((r) => setTimeout(r, 100));
          }
        }
      }
      fillT(null);
      (ts.value ? ok : cs.value ? ts : cs).focus();
    });
    ts.addEventListener("change", async () => {
      if (ts.value === NEW) {
        // A new lecture usually wants a new topic: make it right here.
        const name = (prompt(`New topic in ${cs.value}:`) || "").trim();
        if (name) {
          await chrome.runtime.sendMessage({ type: "CREATE_TOPIC", courseName: cs.value, name }).catch(() => {});
          for (let i = 0; i < 20; i++) {
            const { lazynotes: fresh } = await chrome.storage.local.get("lazynotes");
            const made = Object.keys(fresh?.courses?.[cs.value]?.topics || {}).find((t) => t.toLowerCase().replace(/\s+/g, " ") === name.toLowerCase().replace(/\s+/g, " "));
            if (made) { courses[cs.value] = fresh.courses[cs.value]; fillT(made); break; }
            await new Promise((r) => setTimeout(r, 100));
          }
        }
        if (ts.value === NEW) fillT("");
      }
      ok.disabled = !ts.value; ok.style.opacity = ok.disabled ? ".5" : "1"; if (ts.value) ok.focus();
    });

    const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey, true); };
    async function finish(save) {
      close();
      const course = save ? cs.value : null, topic = save ? ts.value : null;
      if (save) {
        await chrome.storage.local.set({ activeCourse: course, activeTopic: topic });
        // You just said where notes go: selecting text should now save.
        const { highlighterActive } = await chrome.storage.local.get("highlighterActive");
        if (!highlighterActive) chrome.runtime.sendMessage({ type: "TOGGLE_HIGHLIGHTER_REQUEST" }).catch(() => {});
      }
      await update((docs) => { if (docs[key]) Object.assign(docs[key], { course, topic, asked: true }); });
    }
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
      else if (e.key === "Enter" && !ok.disabled && document.activeElement?.tagName !== "BUTTON") { e.preventDefault(); e.stopPropagation(); finish(true); }
    }
    ok.addEventListener("click", () => finish(true));
    skip.addEventListener("click", () => finish(false));
    document.addEventListener("keydown", onKey, true);
    document.body.append(wrap);
    if (presetCourse) {
      fillC(presetCourse); fillT(null);
      (ts.value ? ok : ts).focus();
    } else (cs).focus();

    // Suggestion: the course code in the name is instant; the AI (if on)
    // fills in when it answers and nothing is picked yet.
    chrome.storage.local.get("lnDocs").then(async ({ lnDocs = {} }) => {
      const byName = guessByName(name, courses);
      if (byName) { suggest(byName); return; }
      if (names.length) suggest(await guessByAi(name, courses, lnDocs));
    });
  }

  // ── What you've read (shared/read-log.js, for "Your stats") ──
  // A page counts once it's been on screen for 5 seconds (added up; not while
  // the tab is hidden): the page you're on, and any other that's half in view.
  const COUNTS_AFTER = 5;
  let reading = null;
  function follow(doc, about, at, pageEl) {
    keep();
    reading = { doc, about, at, pageEl, secs: new Map(), fresh: [] };
  }
  function halfInView(el) {
    const r = el?.getBoundingClientRect();
    if (!r?.height) return false;
    return Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) >= Math.min(r.height, innerHeight) / 2;
  }
  setInterval(() => {
    if (!reading || document.visibilityState !== "visible") return;
    const { at, about, pageEl, secs, fresh } = reading;
    const shown = [at];
    if (pageEl) for (let n = Math.max(1, at - 1); n <= Math.min(about.pages, at + 8); n++) if (n !== at && halfInView(pageEl(n))) shown.push(n);
    shown.forEach((n) => {
      const s = (secs.get(n) || 0) + 1;
      secs.set(n, s);
      if (s === COUNTS_AFTER) fresh.push(n);
    });
    if (fresh.length) keep();
  }, 1000);
  function keep() {
    if (!reading?.fresh.length) return;
    const { doc, about } = reading, pages = reading.fresh.splice(0);
    chrome.storage.local.get("lnDocs").then(({ lnDocs = {} }) =>
      LnReadLog.addPages(doc, { ...about, course: lnDocs[doc]?.course ?? null, topic: lnDocs[doc]?.topic ?? null }, pages)).catch(() => {});
  }

  function page(n) {
    if (!key) return;
    if (reading) reading.at = n;
    clearTimeout(pageTimer);
    pageTimer = setTimeout(() => update((docs) => { if (docs[key]) docs[key].page = n; }), 800);
  }

  // The course/topic changed while this document is the one being read:
  // that's now where it saves.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !key || document.visibilityState !== "visible") return;
    if (!changes.activeCourse && !changes.activeTopic) return;
    chrome.storage.local.get(["activeCourse", "activeTopic"], ({ activeCourse, activeTopic }) => {
      update((docs) => {
        if (docs[key]) Object.assign(docs[key], { course: activeCourse ?? null, topic: activeTopic ?? null });
      });
    });
  });

  return { opened, page };
})();
