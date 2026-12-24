// Q-notes — the user menu: one button in the top right corner of the main
// page, the course pages and the notes panel (owner, 2026-12-23: "you dont
// want users to go digging through settings cause they want to log out").
//   • logged out: "Log in" → a small card (Google, email + password, create)
//   • logged in: your initial, with a dot for sync → your numbers, Sharing,
//     Account settings, Log out
// Needs shared/account.js and shared/read-log.js. On a page with neither bar
// it only offers LnUserMenu.openSharing() etc. to other files.

globalThis.LnUserMenu = (() => {
  const store = chrome.storage.local;
  const G_LOGO = `<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (tag === "button") e.type = "button"; return e; };
  const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const ago = (ms) => {
    const s = Math.round((Date.now() - ms) / 1000);
    return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(ms).toLocaleDateString();
  };

  // ── The button ──
  const host = document.getElementById("brand-row") || document.querySelector(".topbar");
  const btn = el("button", "um-btn");
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  let now = { key: "", user: "", tone: "", say: "", again: false };

  // Is this computer online, and are your notes reaching your account?
  async function look() {
    const { lnSyncKey, lnSyncUser, lnSyncState: st = {}, lnOnlineStatus } = await store.get(["lnSyncKey", "lnSyncUser", "lnSyncState", "lnOnlineStatus"]);
    const err = st.lastError || "";
    let tone, say;
    if (!navigator.onLine) { tone = "off"; say = "Offline. Your notes are saved here and sync later."; }
    else if (/wrong sync key/i.test(err)) { tone = "bad"; say = "Sync paused: you've been logged out."; }
    else if (st.stopped || /too big/i.test(err)) { tone = "bad"; say = err || "Sync stopped."; }
    else if (st.waking) { tone = "wait"; say = "Waking the server (about a minute)"; }
    else if (st.pending) { tone = "wait"; say = err ? "Waiting for the server" : "Syncing"; }
    else if (st.lastOkAt) { tone = "ok"; say = `Synced ${ago(st.lastOkAt)}`; }
    else { tone = "wait"; say = "Not synced yet"; }
    now = { key: lnSyncKey || "", user: lnSyncUser || "", tone, say, dot: lnOnlineStatus !== false, again: /wrong sync key/i.test(err) };
  }
  const face = (cls) => el("span", cls, (now.user.trim().charAt(0) || "Q").toUpperCase());
  async function draw() {
    await look();
    btn.classList.toggle("um-in", !!now.key);
    if (now.key) {
      btn.replaceChildren(face("um-av"));
      if (now.dot) { const d = el("i", "um-dot"); d.dataset.tone = now.tone; btn.append(d); }
      btn.title = `${now.user || "Your account"} · ${now.say}`;
      btn.setAttribute("aria-label", `Your account: ${now.user || "server key"}. ${now.say}`);
    } else {
      btn.textContent = "Log in";
      btn.title = "Your notes are only on this computer. Log in to back them up, read them on your phone, and use the AI.";
      btn.removeAttribute("aria-label");
    }
    const line = pop?.querySelector(".um-say");
    if (line) line.textContent = now.say;
  }

  // ── The little window under the button ──
  let pop = null;
  function close(focus) {
    if (!pop) return;
    pop.remove(); pop = null;
    btn.setAttribute("aria-expanded", "false");
    if (focus) btn.focus();
  }
  function place() {
    if (!pop) return;
    const r = btn.getBoundingClientRect();
    pop.style.top = `${r.bottom + 8}px`;
    const wide = document.documentElement.clientWidth;
    pop.style.left = `${Math.max(8, Math.min(r.right, wide - 8) - pop.offsetWidth)}px`;
    pop.style.maxHeight = `${innerHeight - r.bottom - 16}px`;
  }
  function open(cls, label) {
    close();
    pop = el("div", `um-pop ${cls}`);
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", label);
    document.body.append(pop);
    btn.setAttribute("aria-expanded", "true");
    place();
    return pop;
  }
  addEventListener("resize", place);
  document.addEventListener("pointerdown", (e) => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close(); }, true);
  document.addEventListener("keydown", (e) => { if (pop && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); } }, true);

  // ── Logged in: numbers, sharing, account, log out ──
  function openMenu() {
    const p = open("um-menu", "Your account");
    const who = el("div", "um-who"), words = el("span");
    words.append(el("b", "", now.user || "Server key"), el("small", "um-say", now.say));
    who.append(face("um-av"), words);
    p.append(who);
    const item = (text, act, cls = "") => { const b = el("button", `um-item ${cls}`, text); b.addEventListener("click", act); return b; };
    if (now.again) p.append(item("Log in again", () => openLogin(), "um-link"));

    const nums = el("div", "um-nums");
    p.append(nums, item("See all stats", openStats, "um-link"), el("hr"));
    LnReadLog.stats().then((s) => nums.append(...[[s.read.length, "document", "read"], [s.courses, "course", "studied"], [s.notes, "note", "saved"]].map(([n, one, did]) => {
      const d = el("div");
      d.append(el("b", "", n), `${n === 1 ? one : `${one}s`} ${did}`);
      return d;
    })));

    const share = item("Sharing", openSharing);
    const badge = el("span", "um-new");
    badge.hidden = true;
    share.append(badge);
    p.append(share, item("Account settings", openSettings), el("hr"));
    if (now.key && !now.again) Promise.all([LnAccount.inbox(), store.get("lnInboxSeen")]).then(([items, { lnInboxSeen = [] }]) => {
      const n = items.filter((i) => !lnInboxSeen.includes(i.id)).length;
      badge.textContent = `${n} new`;
      badge.hidden = !n;
    }).catch(() => {});
    // The server's own key (no account) isn't something to log out of by
    // accident: it would have to be typed again. Account settings has it.
    if (now.user) {
      const out = item("Log out", async () => { close(true); await LnAccount.logout(); }, "um-out");
      out.append(el("small", "", "Your notes stay on this computer"));
      p.append(out);
    } else p.append(item("Log in to an account", () => openLogin()));
    p.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = [...p.querySelectorAll("button")], i = all.indexOf(document.activeElement);
      all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length].focus();
    });
    p.querySelector("button").focus({ preventScroll: true });
  }

  // ── Logged out: the login card ──
  function openLogin(signup = false) {
    if (!host) { openSettings(); return; }
    const p = open("um-login", "Log in to Q-notes");
    p.innerHTML = `<form>
      <h3></h3><p>Backs up your notes and brings them to your phone.</p>
      <button type="button" class="um-google" hidden>${G_LOGO}<span>Continue with Google</span></button>
      <div class="um-or" hidden>or</div>
      <input class="um-user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false">
      <input class="um-email" type="email" autocomplete="email" spellcheck="false" placeholder="Email (for password resets)" aria-label="Email">
      <input class="um-pass" type="password" placeholder="Password" aria-label="Password">
      <input class="um-invite" type="text" spellcheck="false" placeholder="Invite code" aria-label="Invite code" hidden>
      <button type="submit" class="um-go"></button>
      <div class="um-status" role="status"></div>
      <div class="um-foot"><button type="button" class="um-swap"></button><button type="button" class="um-forgot">Forgot password?</button></div>
      <hr><button type="button" class="um-stats">See your stats</button></form>`;
    const $ = (c) => p.querySelector(c);
    const status = $(".um-status");
    let info = null;
    function mode(on) {
      signup = on;
      $("h3").textContent = on ? "Create your account" : "Log in to Q-notes";
      $(".um-user").placeholder = on ? "Username" : "Email or username";
      $(".um-user").setAttribute("aria-label", $(".um-user").placeholder);
      $(".um-email").hidden = !on;
      $(".um-pass").autocomplete = on ? "new-password" : "current-password";
      $(".um-pass").placeholder = on ? "Password (8 characters or more)" : "Password";
      $(".um-go").textContent = on ? "Create account" : "Log in";
      $(".um-swap").textContent = on ? "I have an account" : "Create account";
      $(".um-forgot").hidden = on;
      $(".um-invite").hidden = !(on && info?.signups === "invite");
      status.textContent = on && info?.signups === "closed" ? "This server isn't taking new accounts." : "";
      // Typed an email in the first box? It belongs in the Email box now.
      const u = $(".um-user"), m = $(".um-email");
      if (on && u.value.includes("@") && !m.value) { m.value = u.value.trim(); u.value = ""; }
    }
    mode(signup);
    LnAccount.signupInfo().then((j) => {
      info = j;
      $(".um-google").hidden = $(".um-or").hidden = !j.google;
      if (signup) mode(true);
    }).catch(() => {});
    $(".um-swap").addEventListener("click", () => { mode(!signup); $(".um-user").focus(); });
    $(".um-forgot").addEventListener("click", () => LnAccount.forgot());
    $(".um-stats").addEventListener("click", openStats);
    $(".um-google").addEventListener("click", () => { status.textContent = "Finish signing in with Google in the new tab…"; LnAccount.google(); });
    $("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const me = { signup, username: $(".um-user").value.trim(), email: $(".um-email").value.trim(), password: $(".um-pass").value, invite: $(".um-invite").value.trim() };
      const wrong = LnAccount.problem(me);
      if (wrong) { status.textContent = wrong; return; }
      const go = $(".um-go");
      go.disabled = true;
      status.textContent = signup ? "Creating your account… (a sleeping server can take a minute)" : "Logging in… (a sleeping server can take a minute)";
      try {
        await LnAccount.enter(me);
        if (pop === p) close(true);
      } catch (err) {
        status.textContent = err.message.replace(/ \[[A-Z_]+\]$/, "");
        if (/INVITE_WRONG/.test(err.message)) $(".um-invite").hidden = false;
        go.disabled = false;
      }
    });
    $(".um-user").focus({ preventScroll: true });
  }

  // Settings › Account & sync, opened and in view.
  function openSettings() {
    close();
    setTimeout(() => {   // after the panel's "click outside closes settings"
      const panel = document.getElementById("settings");
      if (panel) panel.open = true;
      else if (!document.querySelector(".settings-dialog")?.open) document.getElementById("open-settings")?.click();
      const acc = document.querySelector(".set-account")?.closest("details");
      if (acc) { acc.open = true; setTimeout(() => acc.scrollIntoView({ block: "start" }), 50); }
    }, 0);
  }

  // ── The two bigger windows ──
  function dialog(title, sub) {
    close();
    const d = el("dialog", "um-dialog");
    d.setAttribute("aria-label", title);
    const head = el("div", "um-head"), x = el("button", "um-x", "×");
    x.setAttribute("aria-label", "Close");
    x.addEventListener("click", () => d.close());
    head.append(el("h2", "", title), x);
    const body = el("div");
    d.append(head, el("p", "um-sub", sub), body);
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    d.addEventListener("close", () => { d.remove(); if (btn.isConnected) btn.focus(); });
    document.body.append(d);
    d.showModal();
    return body;
  }

  const KINDS = [["pdf", "PDF"], ["pptx", "slides", "slides"], ["docx", "Word file"], ["epub", "ebook"]];
  const UNIT = { pptx: "slide" };
  function openStats() {
    const body = dialog("Your stats", "Only you see these.");
    const fill = async () => {
      const s = await LnReadLog.stats();
      const card = (n, what, more) => { const d = el("div"); d.append(el("b", "", n), what, el("small", "", more)); return d; };
      const kinds = KINDS.map(([k, one, more]) => [s.read.filter((d) => d.kind === k).length, one, more]).filter(([n]) => n).map((x) => many(...x)).join(", ");
      const big = el("div", "um-big");
      big.append(
        card(s.read.length, s.read.length === 1 ? "document read" : "documents read", kinds || "90% of the pages, 5 seconds each"),
        card(s.reading.length, "still reading", "started, not finished"),
        card(s.pages, s.pages === 1 ? "page read" : "pages read", `${s.pagesWeek} in the last 7 days`),
        card(s.courses, s.courses === 1 ? "course studied" : "courses studied", "with notes or reading"),
        card(s.notes, s.notes === 1 ? "note saved" : "notes saved", `${s.notesWeek} in the last 7 days`),
        card(s.daysWeek, s.daysWeek === 1 ? "day studied" : "days studied", "of the last 7"));
      const out = [big];
      if (s.byCourse.length) out.push(el("h3", "", "By course"), ...s.byCourse.map((c) => {
        const row = el("div", "um-course"), bar = el("i"), in_ = el("u");
        in_.style.width = `${(c.read / c.started) * 100}%`;
        bar.append(in_);
        const name = el("span", "", c.name);
        name.title = c.name;
        row.append(name, bar, el("small", "", `${c.read} of ${c.started} read`));
        return row;
      }));
      // Finished by your own count (skipped the references), or not really.
      const list = (docs, act, done) => docs.map((d) => {
        const row = el("div", "um-doc"), words = el("span"), b = el("button", "um-link", act);
        words.append(el("b", "", d.name), el("small", "", `${d.seen} of ${many(d.pages, UNIT[d.kind] || "page")}`));
        words.firstChild.title = d.name;
        b.addEventListener("click", async () => { await LnReadLog.setDone(d.key, done); fill(); });
        row.append(words, b);
        return row;
      });
      const fold = (title, rows) => {
        const f = el("details", "um-fold"), was = [...body.querySelectorAll(".um-fold")].find((x) => x.dataset.t === title);
        f.dataset.t = title; f.open = !!was?.open;
        f.append(el("summary", "", `${title} (${rows.length})`), ...rows);
        return f;
      };
      if (s.reading.length) out.push(fold("Still reading", list(s.reading, "Mark as finished", true)));
      if (s.read.length) out.push(fold("Read", list(s.read, "Not finished", false)));
      if (!s.read.length && !s.reading.length) out.push(el("p", "um-note", "Reading counts from the first document you open in Q-notes from now on. A page counts after 5 seconds on screen."));
      body.replaceChildren(...out);
    };
    fill();
  }

  function openSharing() {
    const body = dialog("Sharing", "Send a topic to someone, or add what they sent you.");
    body.innerHTML = `<div class="um-need" hidden>Log in to send a topic or see what people sent you.<button type="button" class="um-link">Log in</button></div>
      <div class="um-mine">
        <h3>Shared with you</h3><div class="um-inbox"><p class="um-note">Looking…</p></div>
        <h3>Share a topic</h3>
        <form class="um-send"><select aria-label="Topic to share"></select>
          <input type="text" class="um-to" placeholder="Username or email (optional)" aria-label="Send to" autocomplete="off" spellcheck="false">
          <button type="submit" class="um-go">Make link</button><div class="um-status" role="status"></div></form>
      </div>
      <h3>Got a link?</h3>
      <form class="um-got"><input type="text" placeholder="Paste a shared link" aria-label="Shared link" autocomplete="off" spellcheck="false"><button type="submit" class="um-go">Add</button><div class="um-status" role="status"></div></form>`;
    const $ = (c) => body.querySelector(c);
    $(".um-need").hidden = !!now.key;
    $(".um-mine").hidden = !now.key;
    $(".um-need button").addEventListener("click", () => { body.closest("dialog").close(); openLogin(); });

    async function drawInbox() {
      const box = $(".um-inbox");
      try {
        const items = await LnAccount.inbox();
        const { lnInboxAdded = [] } = await store.get("lnInboxAdded");
        await store.set({ lnInboxSeen: items.map((i) => i.id) });
        if (!items.length) { box.replaceChildren(el("p", "um-note", "Nothing yet. Topics people send to your username or email show here.")); return; }
        box.replaceChildren(...items.map((it) => {
          const row = el("div", "um-doc"), words = el("span"), b = el("button", "um-link");
          const added = lnInboxAdded.includes(it.id);
          words.append(el("b", "", it.title || "Notes"), el("small", "", `from ${it.from}${added ? " · added" : ""}`));
          b.textContent = added ? "Add again" : "Add to my notes";
          b.addEventListener("click", async () => {
            b.disabled = true; b.textContent = "Adding…";
            const line = words.lastChild;
            try {
              const r = await LnAccount.addShared(it.id);
              const { lnInboxAdded: was = [] } = await store.get("lnInboxAdded");
              await store.set({ lnInboxAdded: [...new Set([...was, it.id])] });
              line.textContent = `Added as ${r.course} › ${r.topic}`;
              b.textContent = "Added";
            } catch (err) { line.textContent = err.message; b.textContent = "Try again"; b.disabled = false; }
          });
          row.append(words, b);
          return row;
        }));
      } catch (err) { box.replaceChildren(el("p", "um-note", err.message)); }
    }

    async function drawTopics() {
      const { lazynotes, activeCourse, activeTopic } = await store.get(["lazynotes", "activeCourse", "activeTopic"]);
      const pick = $("select");
      pick.append(new Option("Pick a topic…", ""));
      Object.entries(lazynotes?.courses || {}).forEach(([course, c]) => {
        const g = el("optgroup");
        g.label = course;
        Object.entries(c?.topics || {}).forEach(([topic, t]) => {
          if (!Object.keys(t?.highlights || {}).length && !Object.keys(t?.notes || {}).length) return;
          g.append(new Option(topic, JSON.stringify([course, topic]), false, course === activeCourse && topic === activeTopic));
        });
        if (g.children.length) pick.append(g);
      });
    }
    if (now.key) { drawInbox(); drawTopics(); }

    $(".um-send").addEventListener("submit", async (e) => {
      e.preventDefault();
      const status = $(".um-send .um-status"), go = $(".um-send .um-go"), to = $(".um-to").value.trim();
      if (!$("select").value) { status.textContent = "Pick a topic first."; return; }
      const [course, topicName] = JSON.parse($("select").value);
      go.disabled = true;
      status.textContent = "Sharing… (a sleeping server can take a minute)";
      try {
        const { lazynotes } = await store.get("lazynotes");
        const j = await LnAccount.shareTopic({ course, topicName, topic: lazynotes?.courses?.[course]?.topics?.[topicName], to });
        try { chrome.runtime.sendMessage({ type: "HABIT", name: "share" }); } catch (_) {}
        let copied = false;
        try { await navigator.clipboard.writeText(j.url); copied = true; } catch (_) {}
        const link = el("input", "um-made");
        link.readOnly = true; link.value = j.url;
        link.setAttribute("aria-label", "The link");
        link.addEventListener("focus", () => link.select());
        status.replaceChildren(`${to ? `Sent to ${to}. ` : ""}${copied ? "Link copied (a copy of the topic as it is now):" : "Link (a copy of the topic as it is now):"}`, link);
      } catch (err) { status.textContent = err.message; }
      go.disabled = false;
    });
    $(".um-got").addEventListener("submit", async (e) => {
      e.preventDefault();
      const status = $(".um-got .um-status"), v = $(".um-got input").value.trim(), id = LnAccount.shareIdIn(v);
      if (!id) { status.textContent = "That doesn't look like a shared link (it has /s/ in it)."; return; }
      status.textContent = "Adding…";
      try {
        const r = await LnAccount.addShared(id);
        status.textContent = `Added as ${r.course} › ${r.topic}.`;
      } catch (err) { status.textContent = err.message; }
    });
  }

  if (host) {
    host.append(btn);
    btn.addEventListener("click", () => (pop ? close() : now.key ? openMenu() : openLogin()));
    chrome.storage.onChanged.addListener((c, a) => {
      if (a !== "local") return;
      if (c.lnSyncKey) close();   // logged in or out (here, or with Google in a tab): that window is over
      if (c.lnSyncKey || c.lnSyncUser || c.lnSyncState || c.lnOnlineStatus) draw();
    });
    addEventListener("online", draw);
    addEventListener("offline", draw);
    setInterval(draw, 60000);   // "Synced 3 min ago" stays true
    draw();
  } else look();

  return { openLogin, openSharing, openStats, G_LOGO };
})();
