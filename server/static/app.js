// Q-notes — mobile reader (read-only). Shows the last snapshot the
// extension synced: Courses → Topics → a topic's notes, plus search.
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
      if (r.status === 404) { snap = null; status.textContent = "Nothing synced yet: turn on sync in the extension."; route(); return; }
      if (!r.ok) throw new Error(`server answered ${r.status}`);
      snap = await r.json();
      store.set("ln-snapshot", JSON.stringify(snap));
      route();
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
      <h2 class="key-h">Read your notes</h2>
      <p>Log in with the account you made in the extension (Settings › Account &amp; sync).</p>
      <a class="btn btn-google" id="google-go" href="/auth/google?from=phone" hidden>Continue with Google</a>
      <input id="login-user" type="text" autocomplete="username" autocapitalize="none" placeholder="Email or username" required>
      <input id="login-pass" type="password" autocomplete="current-password" placeholder="Password" required>
      <button class="btn" type="submit">Log in</button>
      <div class="err" id="key-err">${esc(error)}</div>
      <p class="key-forgot"><a href="/reset">Forgot password?</a></p>
      <p class="key-new">New to Q-notes? <a href="/get">Get the extension</a> and make your account there. <a href="/">What's Q-notes?</a></p>
      <details class="key-alt" ${/[?&]key\b/.test(location.search) ? "" : "hidden"}><summary>Use the server key instead</summary>
        <input id="key-input" type="password" autocomplete="off" placeholder="Server key (LAZYNOTES_KEY)">
        <button class="btn" type="button" id="key-go">Open my notes</button></details></form>`;
    const useKey = (k) => { key = k; store.set("ln-key", key); route(); load(); };
    fetch("/api/signup-info").then((r) => r.json()).then((i) => { if (i.google) $("google-go").hidden = false; }).catch(() => {});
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
    if (!cs.length) { view.innerHTML = `<div class="empty">${snap ? "No courses yet." : "Loading…"}</div>`; view.appendChild(localDocsBlock()); return; }
    view.innerHTML = `<div class="section-title">Courses</div><ul class="list">${cs.map((c) => `
      <li><a class="row" href="#/course/${enc(c.name)}"><span class="row-main">
        <div class="row-name">${esc(c.name)}</div>
        <div class="row-meta">${c.count} topic${c.count === 1 ? "" : "s"}${c.last ? ` · updated ${ago(new Date(c.last).toISOString())}` : ""}</div>
      </span><span class="chev">›</span></a></li>`).join("")}</ul>`;
    view.appendChild(localDocsBlock());
  }

  function topicsScreen(courseName) {
    const c = courses()[courseName];
    setBar(courseName, "Courses", "#/");
    searchWrap.hidden = true;
    if (!c) { view.innerHTML = `<div class="empty">This course isn't in the last sync.</div>`; return; }
    const ts = Object.entries(c.topics || {}).map(([name, t]) => ({ name, count: topicNotes(t).length, last: lastTime(t) }))
      .sort((a, b) => b.last - a.last);
    const fresh = newTopicsIn(courseName);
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
      b.querySelector(".doc-kind").textContent = { pdf: "PDF", pptx: "PPT", docx: "DOC" }[d.kind] || "DOC";
      b.querySelector(".row-name").textContent = d.name;
      const meta = b.querySelector(".row-meta");
      meta.textContent = d.topic || "";
      docCached(d.sha).then((yes) => { if (yes) meta.textContent = `${d.topic ? d.topic + " · " : ""}On this phone ✓`; });
      b.addEventListener("click", () => openDoc(d, meta));
      li.appendChild(b);
      ul.appendChild(li);
    });
    if (topic) {
      // A PDF from this phone, filed straight under this topic.
      const add = document.createElement("li");
      add.innerHTML = `<button type="button" class="row doc-row open-pdf doc-add"><span class="doc-kind">+</span><span class="row-main"><div class="row-name">Add a PDF from this phone…</div></span></button>`;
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
    meta.textContent = `${d.topic ? d.topic + " · " : ""}On this phone ✓`;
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
    catch (_) { alert("Couldn't keep that PDF on this phone (storage full?)."); return; }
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
        || `<li class="fs-empty">No courses yet: make one in the extension on your computer.</li>`}</ul>
        ${d.course ? `<button type="button" class="fs-none">Not filed (keep it under “PDFs on this phone”)</button>` : ""}`;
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
    li.innerHTML = `<a class="row doc-row"><span class="doc-kind">PDF</span><span class="row-main"><div class="row-name"></div><div class="row-meta"></div></span></a><button type="button" class="doc-file" title="File under a course">File</button><button type="button" class="doc-x" title="Remove from this phone">×</button>`;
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
    box.innerHTML = `<div class="section-title">PDFs on this phone</div><ul class="list"></ul>`;
    const ul = box.querySelector("ul");
    const add = document.createElement("li");
    add.innerHTML = `<button type="button" class="row doc-row open-pdf"><span class="doc-kind">+</span><span class="row-main"><div class="row-name">Open a PDF from this phone…</div><div class="row-meta">Read it here with the AI. It stays on this phone.</div></span></button>`;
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
    if (!blob) { if (!synced) view.innerHTML = `<div class="empty">That PDF isn't on this phone any more. Open it again from your files.</div>`; return; }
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

  function topicScreen(courseName, topicName) {
    const t = courses()[courseName]?.topics?.[topicName];
    setBar(topicName, courseName, `#/course/${enc(courseName)}`);
    searchWrap.hidden = true;
    if (!t) {
      const mine = newTopicsIn(courseName).some((x) => same(x.topic, topicName));
      view.innerHTML = mine
        ? `<div class="empty">No notes yet: this topic was made on this phone. It reaches your computer at its next sync, ready for notes there.</div>`
        : `<div class="empty">This topic isn't in the last sync.</div>`;
      const box = mine && docsBlock(courseName, topicName);
      if (box) view.appendChild(box);
      return;
    }
    const notes = topicNotes(t);
    store.set(AI_CTX, JSON.stringify({ course: courseName, topic: topicName }));
    view.innerHTML = notes.length
      ? `<div class="notes">${(mixedSources = new Set(notes.filter((n) => n.kind !== "typed").map((n) => n.sourceTitle || n.sourceUrl || "")).size > 1, "")}${notes.map((n, i) => noteHtml(n, notes[i + 1], notes[i - 1])).join("")}</div>`
      : `<div class="empty">No notes in this topic yet.</div>`;
    if (notes.length) {
      wireFolding(view.querySelector(".notes"), notes);
      view.prepend(aiBar(notes));
    }
    const docBox = docsBlock(courseName, topicName);
    if (docBox) view.appendChild(docBox);
    selCtx = { notes, course: courseName };
    window.scrollTo(0, 0);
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
    if (!key) { keyScreen(); return; }
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(dec);
    if (parts[0] === "ai") { aiScreen(); return; }
    if (parts[0] === "read" && parts[1]) { readerScreen(parts[1]); return; }
    if (parts[0] === "course" && parts[2] === "topic") topicScreen(parts[1], parts[3]);
    else if (parts[0] === "course") topicsScreen(parts[1]);
    else if (search.value.trim()) { coursesScreenBar(); searchScreen(search.value.trim()); }
    else coursesScreen();
    if (snap) status.textContent = `Last synced ${ago(snap.savedAt)}`;
  }
  const coursesScreenBar = () => { setBar("Your notes"); searchWrap.hidden = false; };

  search.addEventListener("input", () => { if (!location.hash || location.hash === "#/") route(); else location.hash = "#/"; });
  window.addEventListener("hashchange", route);
  menuBtn.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  aiBtn.addEventListener("click", () => { location.hash = "#/ai"; });
  // While typing, the keyboard pushes the page up: keep the button out of the way.
  const typingIn = (t) => t && t.matches && t.matches("input:not([type=checkbox]):not([type=range]):not([type=color]):not([type=file]), textarea, [contenteditable]");
  document.addEventListener("focusin", (e) => { if (typingIn(e.target)) document.body.classList.add("typing"); });
  document.addEventListener("focusout", () => document.body.classList.remove("typing"));
  document.addEventListener("click", (e) => { if (!menu.contains(e.target)) menu.hidden = true; });
  $("refresh").addEventListener("click", () => { menu.hidden = true; load(); });
  $("forget").addEventListener("click", () => {
    if (key && store.get("ln-user")) fetch("/api/logout", { method: "POST", headers: { Authorization: `Bearer ${key}` } }).catch(() => {});
    key = ""; snap = null;
    store.del("ln-key"); store.del("ln-snapshot"); store.del("ln-user");
    location.hash = "#/";
    route();
  });
  // Coming back to the page (phone unlocked, tab switched): refresh.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && key) load(); });

  route();
  if (!/^\/s\//.test(location.pathname)) load();
})();
