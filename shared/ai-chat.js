// Q-notes — the AI view as a chat with threads.
//
// Like any AI chat: each conversation is a thread; every message goes to the
// open thread; you can keep many threads and come back to them. A thread
// remembers what it was about (course › topic, and the document if one was
// open) so the list can be grouped by course or by document (owner to pick:
// the switch in the thread list, lnAiGroup = "course" | "doc" | "none").
//
// A question goes plain (nothing attached) unless you press + and add the
// open Document, the Page you're on, or My notes on this topic (shared/ai-ask.js
// sources()); what's added shows as a tag in the box (× = plain again) and goes
// with each message of that chat. The last messages of the thread go too.
// + also adds a Picture (a figure from a book: file, paste with Ctrl+V, or drop
// it on the box) or the open PDF page as a picture. Only AI models that can read
// pictures get those (the server picks them); a picture stays attached like the
// document does until × or New chat. + also has the quick jobs (Summarise / Quiz
// me / Mnemonics / Find topics).
// Looks like ChatGPT / Claude: answers are plain text (no box), your messages
// are soft bubbles, the chat list slides in from the left.
// Answers only reach your notes through "Keep as note".
//
// Threads: chrome.storage.local "lnAiThreads" = { [id]: { id, title, course,
// topic, doc, createdAt, updatedAt, messages: [{ role, text, at, offline? }] } }
// (kept: 60 threads, 80 messages each). Settings › Old ways › lnAiView =
// "answers" brings back the old answers list.
//
// Where it runs: mount(container, { host }). Without a host it's the
// extension (chrome.storage + the service worker). The phone app passes its
// own host (server/static/app.js: localStorage + the server's /api/ai), so the
// same chat runs on the phone. A host is
//   { get(keys) → Promise<{…}>, set({…}), send(msg) → Promise<reply>,
//     sources() → Promise<{ course, topicName, topic, doc, page }>,
//     notesText(topic) → string, onChanged?(fn(changes, area)),
//     docs: bool (Document / Page / pictures of pages / Find topics),
//     camera: bool (+ › Take a photo), hello?: string (the empty chat's hint),
//     startScope?: "page"|"doc"|… (what a new chat starts with attached; default nothing),
//     addTopics?: false (no "Add as topics" button), onAsk?() (a question was just sent),
//     threadByDoc?: true (open the newest chat about the open document) }
// mount() returns { focus(), refresh(), ask(question), prefill(text), snip({ dataUrl, page }) }.
//
// A snip (the PDF reader's Shift+S or the snip pop-up's ✨ Ask AI) starts a
// new chat in tutor mode: the AI gives "Hint 1 of N" only, and under its
// answer Next hint · Check my working · Full answer carry on. The snip is kept
// with the chat (thread.snip) and goes with each of its messages.

globalThis.LazyAIChat = (() => {
  "use strict";
  const KEY = "lnAiThreads", MAX_THREADS = 60, MAX_MSGS = 80;
  const SERVICE_NAMES = { groq: "Groq", gemini: "Gemini", cerebras: "Cerebras", openrouter: "OpenRouter", mistral: "Mistral",
    github: "GitHub Models", cloudflare: "Cloudflare", sambanova: "SambaNova", anthropic: "Claude" };
  const send = (msg) => new Promise((resolve) => {
    try { chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r || { ok: false, reason: "Q-notes didn't answer. Reload the panel." }); }); }
    catch (_) { resolve({ ok: false, reason: "Q-notes didn't answer. Reload the panel." }); }
  });
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const ago = (ms) => {
    const s = Math.round((Date.now() - ms) / 1000);
    return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(ms).toLocaleDateString();
  };

  // The chat list's time, short (owner 2026-12-13: less under each chat): 5m · 3h · 2d · Dec 3
  const when = (ms) => {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : s < 7 * 86400 ? `${Math.round(s / 86400)}d`
      : new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  };

  const MAX_PICS = 8, MAX_RAW_PAGES = 6;
  // Tutor mode for a snipped problem (owner: hints first, "sounds smart"). What
  // the AI is told; the chat shows the short words (Hint only, Next hint…).
  const TUTOR = {
    hint: (page) => `The picture is a problem I snipped from my textbook${page ? ` (page ${page})` : ""}. Be my tutor: help me solve it myself, one hint at a time. First plan the whole solution as 2 to 5 hints (don't show the plan). Now give ONLY hint 1: one small step (what to look at first, which law or method to use, what to write down), with no final numbers or answers. Start your reply with "Hint 1 of N" on its own line, N being how many hints you planned. End by asking me to try that step.`,
    next: "Give ONLY the next hint, following the same plan. Start your reply with \"Hint K of N\" on its own line. Don't give the final answer unless this is the last hint.",
    check: (work) => `Here is my working for the problem in the picture:\n\n${work}\n\nCheck it like a tutor: say what's right, point to the first mistake (if any) and why it's wrong, but don't solve the rest for me. If it's all right, say so and tell me what to do next.`,
    full: "Now show the full worked solution, step by step, with the final answer(s)."
  };
  // The quick asks under a waiting snip: [label, what the AI is told, tutor mode?]
  const SNIP_ASKS = [
    ["Explain it", "Explain what's in the picture: what it means and where it comes from."],
    ["Solve it", "Solve the problem in the picture step by step, with the final answer."],
    ["Hints, one at a time", (page) => TUTOR.hint(page), "hint"]
  ];
  // "Hint 2 of 4" (bold or not) on the answer's first line → { k, n, rest }
  const hintOf = (text) => {
    const m = /^\s*(?:\*\*|__)?\s*Hint\s+(\d+)\s*(?:of|\/)\s*(\d+)\s*(?:\*\*|__)?\s*[:.]?\s*(?:\*\*|__)?[ \t]*\n?/i.exec(String(text || ""));
    return m ? { k: Number(m[1]), n: Number(m[2]), rest: String(text).slice(m[0].length) } : null;
  };
  const ICON = {
    copy: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/></svg>',
    keep: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h8a.5.5 0 0 1 .5.5v10.6a.3.3 0 0 1-.5.2L8 11l-4 2.8a.3.3 0 0 1-.5-.2V3a.5.5 0 0 1 .5-.5Z"/><path d="M8 5v4M6 7h4"/></svg>',
    retry: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M13 2.8v2.7h-2.7"/></svg>',
    stop: '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.8" fill="currentColor"/></svg>',
    send: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 16V4M5 9l5-5 5 5"/></svg>',
    done: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>'
  };
  // A small icon button whose name shows on hover (like Claude's: Copy, Keep as note).
  const iconBtn = (svg, tip) => {
    const b = el("button", "aic-iconact"); b.type = "button"; b.innerHTML = svg;
    b.dataset.tip = tip; b.setAttribute("aria-label", tip);
    return b;
  };
  // 3,4,5,8 → "3–5, 8"
  const rangeText = (list) => {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      let j = i;
      while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
      out.push(j - i >= 2 ? `${list[i]}–${list[j]}` : list.slice(i, j + 1).join(", "));
      i = j;
    }
    return out.join(", ");
  };
  // "3-5, 8" → { list: [3,4,5,8], bad: [] } (only pages 1..max)
  const parseRange = (str, max) => {
    const set = new Set(), bad = [];
    for (const tok of String(str).split(/[,;\s]+/).filter(Boolean)) {
      const m = /^(\d{1,5})\s*[-–—]\s*(\d{1,5})$/.exec(tok) || /^(\d{1,5})$/.exec(tok);
      if (!m) { bad.push(tok); continue; }
      let a = Number(m[1]), b = Number(m[2] ?? m[1]);
      if (a > b) [a, b] = [b, a];
      if (a < 1 || a > max) { bad.push(tok); continue; }
      for (let n = a; n <= Math.min(b, max); n++) set.add(n);
      if (b > max) bad.push(`${max + 1}–${b}`);
    }
    return { list: [...set].sort((x, y) => x - y), bad };
  };

  // The extension as host: chrome.storage.local and the service worker.
  const extHost = () => ({
    get: (keys) => new Promise((resolve) => { try { chrome.storage.local.get(keys, (r) => resolve(r || {})); } catch (_) { resolve({}); } }),
    set: (obj) => { try { chrome.storage.local.set(obj); } catch (_) {} },
    send,
    sources: () => LazyAIAsk.sources(),
    notesText: (topic) => LazyAIAsk.notesText(topic),
    onChanged: (fn) => chrome.storage.onChanged.addListener(fn),
    docs: true, camera: false
  });

  function mount(container, { onKeep, host } = {}) {
    const H = host || extHost();
    let figHint = true, figAsk = false;   // lnAiFigHint; figAsk = the box's words point at a figure nobody has attached
    let pics = [], picNote = "";   // pictures attached: [{ url (sent), thumb (kept in the chat) }]
    let rangeList = [], raw = null;   // "Several pages": the pages sent as text (scope "range"); the pages' own data { label, text }
    let threads = {}, openId = null, scope = "none", group = "course", now = null, busy = false, showModel = true, picker = true, prefer = "", models = [];
    let tutorNext = null;   // "check": the next thing typed is your working for the snipped problem
    let running = null;     // the question waiting for its answer: { t, reply, stopped } (Stop gives up on it)
    let snipWait = null;    // a snip waiting in the box for your question: { dataUrl, page, thumb } (nothing sent yet)
    let snipHints = false; // lnAiSnipHints (Settings › AI help): a snip goes straight into Hint 1 (the v4.x tutor way) instead of waiting for your question
    container.classList.add("ln-ai-chat");
    container.innerHTML = `
      <div class="aic-head">
        <button type="button" class="aic-icon aic-list-btn" aria-expanded="false" title="Chats" aria-label="Chats"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2.5"/><path d="M7.5 3.5v13"/></svg></button>
        <span class="aic-title">New chat</span>
        <button type="button" class="aic-icon aic-new" title="New chat" aria-label="New chat"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3.5H5.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V11"/><path d="M14.3 2.9a1.6 1.6 0 0 1 2.3 2.3L10 11.8l-3 .7.7-3z"/></svg></button>
      </div>
      <div class="aic-scrim" hidden></div>
      <nav class="aic-drawer" hidden aria-label="Chats">
        <div class="aic-drawer-head">
          <button type="button" class="aic-icon aic-drawer-close" title="Close" aria-label="Close chats"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2.5"/><path d="M7.5 3.5v13"/></svg></button>
        </div>
        <button type="button" class="aic-new-row"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3.5H5.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V11"/><path d="M14.3 2.9a1.6 1.6 0 0 1 2.3 2.3L10 11.8l-3 .7.7-3z"/></svg><span>New chat</span></button>
        <div class="aic-group" role="radiogroup" aria-label="Group chats by">
          <span>Group by</span>
          <button type="button" data-g="course" role="radio">Course</button>
          <button type="button" data-g="doc" role="radio">Document</button>
          <button type="button" data-g="none" role="radio">None</button>
        </div>
        <div class="aic-threads"></div>
      </nav>
      <div class="aic-msgs" aria-live="polite"></div>
      <form class="aic-form" autocomplete="off">
        <div class="aic-menu" role="menu" hidden>
          <div class="aic-menu-label">Add to your message</div>
          <button type="button" role="menuitem" data-scope="doc"><span class="aic-mi">📄</span><span class="aic-mt">Document</span></button>
          <button type="button" role="menuitem" data-scope="page"><span class="aic-mi">🗐</span><span class="aic-mt">This page</span></button>
          <button type="button" role="menuitem" data-scope="notes"><span class="aic-mi">✎</span><span class="aic-mt">My notes</span></button>
          <button type="button" role="menuitem" data-pic="file" title="A figure or circuit from your book: a screenshot or photo. You can also paste (Ctrl+V) or drop one on the box."><span class="aic-mi">🖼</span><span class="aic-mt">Picture…</span></button>
          <button type="button" role="menuitem" data-pic="camera" hidden title="Take a photo of a figure, a page or the board"><span class="aic-mi">📸</span><span class="aic-mt">Take a photo</span></button>
          <button type="button" role="menuitem" data-pic="page" title="The page you're on in the PDF reader, as a picture, so the AI can see its figures"><span class="aic-mi">📷</span><span class="aic-mt">This page as picture</span></button>
          <button type="button" role="menuitem" data-multi title="Send a bunch of pages at once (3-5, 8): as text, as pictures, or as the PDF's own raw data"><span class="aic-mi">⧉</span><span class="aic-mt">Several pages…</span></button>
          <div class="aic-menu-label">Quick</div>
          <button type="button" role="menuitem" data-job="summarise"><span class="aic-mi">Σ</span><span class="aic-mt">Summarise</span></button>
          <button type="button" role="menuitem" data-job="quiz"><span class="aic-mi">?</span><span class="aic-mt">Quiz me</span></button>
          <button type="button" role="menuitem" data-job="mnemonic" title="Memory aids: acronyms, catchy sentences, little images"><span class="aic-mi">✦</span><span class="aic-mt">Mnemonics</span></button>
          <button type="button" role="menuitem" data-job="topics" class="aic-doc-only" title="The separate topics in this document, with their pages"><span class="aic-mi">≡</span><span class="aic-mt">Find topics</span></button>
        </div>
        <div class="aic-menu aic-model-menu" role="menu" hidden></div>
        <input type="file" class="aic-file" accept="image/*" multiple hidden>
        <input type="file" class="aic-cam" accept="image/*" capture="environment" hidden>
        <div class="aic-multi" hidden>
          <label class="aic-multi-l">Pages <input type="text" class="aic-range" inputmode="numeric" autocomplete="off" aria-label="Which pages, for example 3-5, 8"></label>
          <div class="aic-multi-b">
            <button type="button" data-how="text" title="The words of those pages">As text</button>
            <button type="button" data-how="pics" title="Each page as a picture, figures included (up to 8 pictures)">As pictures</button>
            <button type="button" data-how="raw" title="What the PDF itself says is on the page: each piece of writing with its place, and every line and shape drawn. For a circuit drawn as vectors this is the circuit itself (up to 6 pages).">As raw data</button>
            <button type="button" data-how="close" class="aic-multi-x" title="Close" aria-label="Close">×</button>
          </div>
          <div class="aic-multi-note" role="status"></div>
        </div>
        <div class="aic-box">
          <div class="aic-chips"></div>
          <textarea class="aic-input" rows="1" placeholder="Ask anything" aria-label="Message"></textarea>
          <div class="aic-tools">
            <button type="button" class="aic-plus" aria-haspopup="menu" aria-expanded="false" title="Add the document, a page or your notes · quick jobs" aria-label="Add">+</button>
            <button type="button" class="aic-model" aria-haspopup="menu" aria-expanded="false" hidden title="Which AI answers the next question"><span class="aic-model-t">Auto</span> ▾</button>
            <button type="submit" class="aic-send" title="Send (Enter)" aria-label="Send"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 16V4M5 9l5-5 5 5"/></svg></button>
          </div>
        </div>
      </form>`;
    const $ = (c) => container.querySelector(c);
    const msgsEl = $(".aic-msgs"), input = $(".aic-input"), drawer = $(".aic-drawer"), menu = $(".aic-menu"), plus = $(".aic-plus"), chips = $(".aic-chips"), scrim = $(".aic-scrim");
    const scopeBtns = [...container.querySelectorAll("[data-scope]")];

    const save = () => {
      const ids = Object.values(threads).sort((a, b) => b.updatedAt - a.updatedAt).map((t) => t.id);
      ids.slice(MAX_THREADS).forEach((id) => delete threads[id]);
      H.set({ [KEY]: threads });
    };
    const grow = () => { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight, 140)}px`; };

    // ── what can be read now (same as the Ask bar) ──
    async function refresh() {
      now = await H.sources();
      const can = { doc: !!now.doc, page: !!now.doc, notes: !!now.topic, range: !!now.doc && rangeList.length > 0 };
      menu.querySelector("[data-multi]").disabled = !now.doc;
      scopeBtns.forEach((b) => {
        const s = b.dataset.scope;
        b.disabled = !can[s];
        b.title = can[s] ? (s === "doc" ? `Reads all of “${now.doc.title}”` : s === "page" ? `Reads page ${now.page}` : `Reads your notes on ${now.course} › ${now.topicName}`)
          : (s === "notes" ? "Pick a topic first" : "Open a document in the reader first");
        b.querySelector(".aic-mt").textContent = s === "doc" ? (can.doc ? now.doc.title : "Document") : s === "page" ? (can.page ? `Page ${now.page}` : "This page") : (can.notes ? `My notes · ${now.topicName}` : "My notes");
        b.classList.toggle("on", s === scope);
      });
      const pg = menu.querySelector('[data-pic="page"]');
      pg.disabled = !can.page;
      pg.querySelector(".aic-mt").textContent = can.page ? `Page ${now.page} as picture` : "This page as picture";
      // What's attached went away (document closed, topic changed): send plain.
      if (scope !== "none" && !can[scope]) scope = "none";
      container.querySelectorAll(".aic-doc-only").forEach((b) => { b.hidden = !can.doc; });
      if (!H.docs) container.querySelectorAll('[data-scope="doc"], [data-scope="page"], [data-pic="page"], [data-multi]').forEach((b) => { b.hidden = true; });
      menu.querySelector('[data-pic="camera"]').hidden = !H.camera;
      chips.replaceChildren();
      if (scope !== "none" && !snipWait) {   // (with a waiting snip, the ✓ under it shows this)
        const chip = el("span", "aic-chip");
        const what = scope === "doc" ? now.doc.title : scope === "page" ? `Page ${now.page} · ${now.doc.title}` : scope === "range" ? `Pages ${rangeText(rangeList)} · ${now.doc.title}` : `My notes · ${now.course} › ${now.topicName}`;
        chip.append(el("span", "aic-chip-i", { doc: "📄", page: "🗐", range: "⧉", notes: "✎" }[scope]), el("span", "aic-chip-t", what));
        chip.title = "Sent with each message in this chat. × to send plain again.";
        const x = el("button", "aic-chip-x", "×"); x.type = "button"; x.title = "Remove (send plain)"; x.setAttribute("aria-label", "Remove attachment");
        x.addEventListener("click", () => { scope = "none"; refresh(); input.focus(); });
        chip.append(x);
        chips.append(chip);
      }
      if (raw) {
        const chip = el("span", "aic-chip");
        chip.append(el("span", "aic-chip-i", "⌗"), el("span", "aic-chip-t", raw.label));
        chip.title = "The PDF's own data for those pages (writing with places, lines, shapes). Sent with each message in this chat. × to remove.";
        const x = el("button", "aic-chip-x", "×"); x.type = "button"; x.title = "Remove the raw data"; x.setAttribute("aria-label", "Remove the raw data");
        x.addEventListener("click", () => { raw = null; refresh(); input.focus(); });
        chip.append(x);
        chips.append(chip);
      }
      // A snip waiting for your question: you pick what goes with it and what to ask. Nothing is sent yet.
      if (snipWait) {
        const chip = el("span", "aic-chip aic-pic aic-snipchip");
        const im = el("img"); im.src = snipWait.thumb; im.alt = "Your snip";
        chip.append(im, el("span", "aic-chip-t", `Snip${snipWait.page ? ` · p. ${snipWait.page}` : ""}`));
        chip.title = "The part of the page you snipped. Nothing is sent until you ask. × to drop it.";
        const x = el("button", "aic-chip-x", "×"); x.type = "button"; x.title = "Drop the snip"; x.setAttribute("aria-label", "Drop the snip");
        x.addEventListener("click", () => { snipWait = null; refresh(); input.focus(); });
        chip.append(x);
        chips.append(chip);
        if (H.docs || now.topic) {
          const row = el("div", "aic-snip-row");
          row.append(el("span", "aic-snip-l", "Also send"));
          const opt = (s, icon, label, ok) => {
            if (!ok) return;
            const b = el("button", `aic-snip-opt${scope === s ? " on" : ""}`); b.type = "button"; b.dataset.snipscope = s;
            b.setAttribute("aria-pressed", String(scope === s));
            b.append(el("span", "aic-mi", icon), el("span", null, label));
            b.addEventListener("click", () => { scope = scope === s ? "none" : s; refresh(); input.focus(); });
            row.append(b);
          };
          opt("page", "🗐", `Page ${now.page} text`, H.docs && !!now.doc);
          opt("doc", "📄", "Whole document", H.docs && !!now.doc);
          opt("notes", "✎", "My notes", !!now.topic);
          if (row.childElementCount > 1) chips.append(row);
        }
        const row = el("div", "aic-snip-row");
        row.append(el("span", "aic-snip-l", "Ask"));
        SNIP_ASKS.forEach(([label, prompt, tutor]) => {
          const b = el("button", "aic-snip-ask", label); b.type = "button";
          b.title = tutor ? "Tutor mode: one hint at a time, then Next hint · Check my working · Full answer" : `Sends “${prompt}” with the snip`;
          b.addEventListener("click", () => sendSnip(label, { prompt: typeof prompt === "function" ? prompt(snipWait?.page) : prompt, tutor }));
          row.append(b);
        });
        chips.append(row);
      }
      pics.forEach((p, i) => {
        const chip = el("span", "aic-chip aic-pic");
        const im = el("img"); im.src = p.thumb; im.alt = `Picture ${i + 1}`;
        chip.append(im, el("span", "aic-chip-t", `Picture ${i + 1}`));
        chip.title = "Sent with each message in this chat. × to remove.";
        const x = el("button", "aic-chip-x", "×"); x.type = "button"; x.title = "Remove this picture"; x.setAttribute("aria-label", `Remove picture ${i + 1}`);
        x.addEventListener("click", () => { pics.splice(i, 1); picNote = ""; refresh(); input.focus(); });
        chip.append(x);
        chips.append(chip);
      });
      // "Fig. 4.40 …" with no picture: the AI only has the text, so offer the page as a picture.
      if (figHint && figAsk && !pics.length && now?.doc && !picNote) {
        const h = el("span", "aic-chip-hint", "The AI can't see figures in the text. ");
        const add = el("button", null, `Add page ${now.page} as a picture`); add.type = "button";
        add.addEventListener("click", () => menu.querySelector('[data-pic="page"]').click());
        h.append(add); chips.append(h);
      }
      if (picNote) { const n = el("span", "aic-chip-warn", picNote); n.setAttribute("role", "alert"); chips.append(n); }
      if (tutorNext === "check") return;   // keeps "Type your working…"
      if (snipWait) { input.placeholder = "Or type your own question about the snip"; return; }
      input.placeholder = threads[openId]?.snip && !pics.length ? "Ask about this problem" : pics.length ? (pics.length === 1 ? "Ask about the picture" : "Ask about the pictures") : scope === "none" ? "Ask anything" : scope === "notes" ? `Ask about your notes on ${now.topicName}` : scope === "page" ? `Ask about page ${now.page}` : scope === "range" ? `Ask about pages ${rangeText(rangeList)}` : raw ? "Ask about the raw data" : "Ask about this document";
    }

    function showMenu(on) {
      menu.hidden = !on;
      plus.setAttribute("aria-expanded", String(on));
      if (on) menu.querySelector("button:not(:disabled):not([hidden])")?.focus();
    }

    // ── which AI answers (Settings › AI help › lnAiPicker; only through the Q-notes server) ──
    const modelBtn = $(".aic-model"), modelMenu = $(".aic-model-menu");
    const short = (m) => m.model.replace(/^.*\//, "").replace(/^@cf\//, "");
    function drawPicker() {
      const known = prefer && models.some((m) => m.id === prefer);
      if (prefer && models.length && !known) prefer = "";   // that model is gone from the server
      modelBtn.hidden = !picker || !models.length;
      const cur = models.find((m) => m.id === prefer);
      modelBtn.querySelector(".aic-model-t").textContent = cur ? short(cur) : "Auto";
      modelBtn.classList.toggle("on", !!cur);
      modelMenu.replaceChildren();
      const item = (id, label, sub) => {
        const b = el("button", prefer === id ? "on" : null); b.type = "button"; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(prefer === id));
        b.append(el("span", "aic-mi", prefer === id ? "✓" : ""), el("span", "aic-mt", label));
        if (sub) b.append(el("span", "aic-ms", sub));
        b.addEventListener("click", () => { prefer = id; H.set({ lnAiPrefer: id }); showModelMenu(false); drawPicker(); input.focus(); });
        modelMenu.append(b);
      };
      modelMenu.append(el("div", "aic-menu-label", "Which AI answers"));
      item("", "Auto", "best one with room left");
      const byService = new Map();
      models.forEach((m) => { if (!byService.has(m.service)) byService.set(m.service, []); byService.get(m.service).push(m); });
      byService.forEach((ms, svc) => {
        modelMenu.append(el("div", "aic-menu-label", SERVICE_NAMES[svc] || svc));
        ms.forEach((m) => item(m.id, short(m), m.tier === 1 ? "strongest" : m.tier === 3 ? "quick, light" : ""));
      });
    }
    function showModelMenu(on) {
      modelMenu.hidden = !on;
      modelBtn.setAttribute("aria-expanded", String(on));
      if (on) (modelMenu.querySelector("button.on") || modelMenu.querySelector("button"))?.focus();
    }
    modelBtn.addEventListener("click", () => showModelMenu(modelMenu.hidden));
    modelMenu.addEventListener("keydown", (e) => {
      const items = [...modelMenu.querySelectorAll("button")];
      const i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
      else if (e.key === "Escape") { e.preventDefault(); showModelMenu(false); input.focus(); }
    });
    document.addEventListener("pointerdown", (e) => { if (!modelMenu.hidden && !modelMenu.contains(e.target) && !modelBtn.contains(e.target)) showModelMenu(false); }, true);
    const loadModels = async () => { const r = await H.send({ type: "AI_MODELS" }); models = r?.ok ? r.models || [] : []; drawPicker(); };

    // ── drawing ──
    function drawThread() {
      const t = threads[openId];
      $(".aic-title").textContent = t ? t.title : "New chat";
      $(".aic-title").title = t ? [t.course && `${t.course} › ${t.topic || ""}`, t.doc].filter(Boolean).join(" · ") : "";
      msgsEl.replaceChildren();
      if (!t && snipWait) {
        // The snip, big, before anything is sent: you see exactly what would go.
        const e = el("div", "aic-snipwait");
        const im = el("img"); im.src = snipWait.thumb; im.alt = "Your snip";
        e.append(im, el("div", "aic-hello-sub", "Not sent yet. Pick what goes with it below, then ask."));
        msgsEl.append(e);
        return;
      }
      if (!t) {
        const e = el("div", "aic-empty");
        e.append(el("div", "aic-hello", "What are we studying?"), el("div", "aic-hello-sub", H.hello || "Ask anything. Press + to add the document, the page you're on, a picture of a figure, or your notes."));
        msgsEl.append(e);
        return;
      }
      t.messages.forEach((m, i) => msgsEl.append(bubble(t, m, i)));
      msgsEl.scrollTop = msgsEl.scrollHeight;
    }
    function bubble(t, m, i) {
      const b = el("div", `aic-msg aic-${m.role}${m.failed ? " aic-failed" : ""}${m.stopped ? " aic-stopped" : ""}`);
      // Only the offline helper gets a label: answers on the left are the AI's.
      if (m.role === "ai" && m.offline) {
        const tag = el("span", "aic-badge", "Offline");
        tag.title = m.offline ? "Picked from your own text by the offline helper (no AI)" : "Written by AI, not by you";
        b.append(tag);
      }
      // The AI's answers: maths and headings made readable (shared/ai-format.js).
      const F = globalThis.LnAiFormat;
      const hint = m.role === "ai" && m.tutor && !m.pending && !m.failed ? hintOf(m.text) : null;
      if (hint) b.append(el("div", "aic-hintno", `Hint ${hint.k} of ${hint.n}`));
      if (m.role === "ai" && !m.pending && !m.failed && F) { const tx = el("div", "aic-text aic-rich"); tx.append(F.render(hint ? hint.rest : m.text)); b.append(tx); }
      else {
        if (m.role === "user" && m.pics?.length) {
          const row = el("div", "aic-pics");
          m.pics.forEach((u, i) => { const im = el("img"); im.src = u; im.alt = `Picture ${i + 1} you sent`; row.append(im); });
          b.append(row);
        }
        b.append(el("div", "aic-text", m.pending ? "Thinking…" : m.text));
      }
      const readable = () => (m.role === "ai" && F ? F.plain(m.text) : m.text);
      // Retry (owner, 2026-12-09: "a quicker way to retry"): one click asks the
      // same question again: on a failed answer, and on the latest answer (a
      // different try). Enter in the empty box retries a failed one too.
      const canRetry = m.role === "ai" && !m.pending && t.messages[i - 1]?.role === "user" && (m.failed || i === t.messages.length - 1);
      const retryBtn = () => {
        const b2 = el("button", "aic-retry", m.stopped ? "↻ Ask again" : m.failed ? "↻ Try again" : "↻ Retry"); b2.type = "button";
        b2.title = m.failed ? "Ask the same question again (Enter in the empty box)" : "Ask the same question again for a different answer";
        b2.addEventListener("click", () => retry(t, i));
        return b2;
      };
      if (m.failed && canRetry) { const acts = el("div", "aic-acts aic-acts-failed"); acts.append(retryBtn()); b.append(acts); }
      if (m.role === "ai" && !m.pending && !m.failed) {
        const acts = el("div", "aic-acts");
        // Under the last tutor answer: carry on with the snipped problem.
        if (m.tutor && i === t.messages.length - 1 && t.snip) {
          const row = el("div", "aic-tutor");
          const go = (label, prompt, tutor) => { const x = el("button", null, label); x.type = "button"; x.addEventListener("click", () => ask(label, "ask", { prompt, tutor })); return x; };
          if (m.tutor !== "full" && !(hint && hint.k >= hint.n)) row.append(go("Next hint", TUTOR.next, "next"));
          const chk = el("button", "aic-q", "Check my working"); chk.type = "button";
          chk.title = "Type what you've got so far; the AI checks it without solving the rest";
          chk.addEventListener("click", () => { tutorNext = "check"; input.placeholder = "Type your working, e.g. 3 = v1/5 + (v1 - v2)/4"; input.focus(); });
          if (m.tutor !== "full") row.append(chk, go("Full answer", TUTOR.full, "full"));
          if (row.childElementCount) { row.firstElementChild.classList.add("aic-main"); b.append(row); }
        }
        if (canRetry) { const rb = iconBtn(ICON.retry, "Retry"); rb.title = ""; rb.addEventListener("click", () => retry(t, i)); acts.append(rb); }
        const copy = iconBtn(ICON.copy, "Copy");
        copy.addEventListener("click", async () => {
          try { await navigator.clipboard.writeText(readable()); copy.innerHTML = ICON.done; copy.dataset.tip = "Copied"; }
          catch (_) { copy.dataset.tip = "Couldn't copy"; }
          setTimeout(() => { copy.innerHTML = ICON.copy; copy.dataset.tip = "Copy"; }, 1600);
        });
        acts.append(copy);
        // A "Find topics" answer: make them topics in the course, one click.
        const found = m.job === "topics" ? String(m.text).split("\n").map((l) => l.match(/^\s*(?:\d+[.)]\s*)?(.{2,60}?)\s*\|\s*([\d\s,–-]+)\s*$/)).filter(Boolean) : [];
        if (found.length && t.course && H.addTopics !== false) {
          const add = el("button", null, m.added ? "Added ✓" : `Add as topics in ${t.course}`); add.type = "button"; add.disabled = !!m.added;
          add.title = found.map((f) => `${f[1]} (pp. ${f[2].trim()})`).join("\n");
          add.addEventListener("click", async () => {
            add.disabled = true;
            const r = await H.send({ type: "ADD_TOPICS", courseName: t.course, names: found.map((f) => f[1].trim()) });
            if (!r?.ok) { add.disabled = false; add.textContent = r?.reason || "Couldn't add them"; return; }
            m.added = true; save();
            add.textContent = r.added.length ? `Added ${r.added.length} topic${r.added.length === 1 ? "" : "s"} ✓` : "They're all there already ✓";
          });
          acts.append(add);
        }
        if (typeof onKeep === "function") {
          const keep = iconBtn(m.kept ? ICON.done : ICON.keep, m.kept ? "Kept as a note" : "Keep as note"); keep.disabled = !!m.kept;
          const why = el("span", "aic-why");
          keep.addEventListener("click", async () => {
            keep.disabled = true;
            // A hint keeps its words only (owner: the answer, not the snip).
            const text = hint ? `Hint ${hint.k} of ${hint.n}: ${F ? F.plain(hint.rest) : hint.rest}` : readable();
            const ok = (await onKeep({ text, task: m.job || "ask" })) === true;
            if (ok) { m.kept = true; save(); keep.innerHTML = ICON.done; keep.dataset.tip = "Kept as a note"; keep.setAttribute("aria-label", "Kept as a note"); why.textContent = ""; }
            else { keep.disabled = false; why.textContent = "Not saved: pick a topic"; }
          });
          acts.append(keep, why);
        }
        // The model you picked couldn't answer (limit, gone…): say so, whatever the label setting.
        if (m.wantedWhy) {
          const pick = (m.wanted || "").replace(/^[^:]*:/, "").replace(/^.*\//, "");
          const n = el("div", "aic-warn", `${pick || "The AI you picked"} couldn't answer (${m.wantedWhy}), so ${(m.model || "").replace(/^.*\//, "") || "another AI"} did.`);
          b.append(n);
        }
        // Which AI answered (Settings › AI help › lnAiShowModel, on by default).
        if (showModel && m.model && !m.offline) {
          const who = el("span", "aic-who", [m.model.replace(/^.*\//, ""), SERVICE_NAMES[m.service] || m.service].filter(Boolean).join(" · "));
          who.title = `Answered by ${m.model}${m.service ? ` (${SERVICE_NAMES[m.service] || m.service})` : ""}. If an answer looks wrong, ask again: another model may take it.`;
          acts.append(who);
        }
        b.append(acts);
      }
      return b;
    }
    function drawList() {
      $(".aic-group").querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.g === group); b.setAttribute("aria-checked", String(b.dataset.g === group)); });
      const list = $(".aic-threads");
      const all = Object.values(threads).sort((a, b) => b.updatedAt - a.updatedAt);
      list.replaceChildren();
      if (!all.length) { list.append(el("div", "aic-none", "No chats yet.")); return; }
      const keyOf = (t) => (group === "course" ? (t.course || "No course") : group === "doc" ? (t.doc || "No document") : "");
      const groups = new Map();
      all.forEach((t) => { const k = keyOf(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
      groups.forEach((ts, k) => {
        if (group !== "none") list.append(el("div", "aic-group-name", k));
        ts.forEach((t) => {
          const row = el("div", `aic-thread${t.id === openId ? " on" : ""}`);
          const open = el("button", "aic-thread-open"); open.type = "button";
          // Title and a short time only; where it was from shows on hover (and in Group by).
          open.append(el("span", "aic-thread-title", t.title), el("span", "aic-thread-when", when(t.updatedAt)));
          open.title = [t.course && `${t.course}${t.topic ? ` › ${t.topic}` : ""}`, t.doc, ago(t.updatedAt)].filter(Boolean).join("\n");
          open.addEventListener("click", () => { openId = t.id; snipWait = null; showList(false); drawThread(); input.focus(); });
          const del = el("button", "aic-thread-del", "×"); del.type = "button"; del.title = "Delete this chat (your notes aren't touched)";
          del.addEventListener("click", () => {
            if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "Delete?"; setTimeout(() => { del.dataset.armed = ""; del.textContent = "×"; }, 3000); return; }
            delete threads[t.id]; if (openId === t.id) openId = null; save(); drawList(); drawThread();
          });
          row.append(open, del);
          list.append(row);
        });
      });
    }
    function showList(on) {
      drawer.hidden = !on;
      scrim.hidden = !on;
      $(".aic-list-btn").setAttribute("aria-expanded", String(on));
      if (on) drawList();
    }

    // ── pictures ──
    // Shrunk before sending: a phone-camera photo is 4 MB; the AI needs ~1600px.
    const fitImage = async (blob, max, quality) => {
      const bmp = await createImageBitmap(blob);
      const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);   // transparent parts read as paper
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close?.();
      return c.toDataURL("image/jpeg", quality);
    };
    async function addPictures(files) {
      const list = [...files].filter((f) => /^image\//.test(f.type));
      if (!list.length) { picNote = "That isn't a picture (PNG, JPEG, WebP or GIF)."; refresh(); return; }
      picNote = "";
      for (const f of list) {
        if (pics.length >= MAX_PICS) { picNote = `Up to ${MAX_PICS} pictures per message.`; break; }
        try { pics.push({ url: await fitImage(f, 1600, 0.88), thumb: await fitImage(f, 160, 0.6) }); }
        catch (_) { picNote = "Couldn't open that picture."; }
      }
      await refresh();
      input.focus();
    }
    const fileEl = $(".aic-file");
    fileEl.addEventListener("change", () => { addPictures(fileEl.files); fileEl.value = ""; });
    const camEl = $(".aic-cam");
    camEl.addEventListener("change", () => { addPictures(camEl.files); camEl.value = ""; });
    input.addEventListener("paste", (e) => {
      const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
      if (files.length) { e.preventDefault(); addPictures(files); }
    });
    const formEl = $(".aic-form");
    ["dragenter", "dragover"].forEach((ev) => formEl.addEventListener(ev, (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { e.preventDefault(); formEl.classList.add("aic-drop"); } }));
    ["dragleave", "drop"].forEach((ev) => formEl.addEventListener(ev, (e) => { if (ev === "dragleave" && formEl.contains(e.relatedTarget)) return; formEl.classList.remove("aic-drop"); }));
    formEl.addEventListener("drop", (e) => { const fs = e.dataTransfer?.files; if (fs?.length) { e.preventDefault(); addPictures(fs); } });
    menu.querySelectorAll("[data-pic]").forEach((b) => b.addEventListener("click", async () => {
      showMenu(false);
      if (b.dataset.pic === "file") { fileEl.click(); return; }
      if (b.dataset.pic === "camera") { camEl.click(); return; }
      await refresh();
      if (pics.length >= MAX_PICS) { picNote = `Up to ${MAX_PICS} pictures per message.`; refresh(); return; }
      const r = await H.send({ type: "AI_PAGE_PICTURE", page: now.page });
      if (!r?.ok) { picNote = r?.reason || "Couldn't take a picture of the page."; await refresh(); return; }
      const blob = await (await fetch(r.dataUrl)).blob();
      picNote = "";
      pics.push({ url: r.dataUrl, thumb: await fitImage(blob, 160, 0.6) });
      await refresh();
      input.focus();
    }));

    // ── several pages at once ──
    const multi = $(".aic-multi"), rangeIn = $(".aic-range"), multiNote = $(".aic-multi-note");
    const showMulti = async (on) => {
      multi.hidden = !on;
      if (!on) return;
      await refresh();
      const total = now.doc?.totalPages || now.doc?.pages?.length || 1;
      rangeIn.placeholder = `e.g. ${now.page}-${Math.min(total, now.page + 2)}`;
      if (!rangeIn.value) rangeIn.value = rangeList.length ? rangeText(rangeList) : "";
      multiNote.textContent = `${total} page${total === 1 ? "" : "s"} in this document.`;
      rangeIn.focus();
    };
    menu.querySelector("[data-multi]").addEventListener("click", () => { showMenu(false); showMulti(true); });
    multi.querySelectorAll("[data-how]").forEach((b) => b.addEventListener("click", async () => {
      const how = b.dataset.how;
      if (how === "close") { showMulti(false); input.focus(); return; }
      await refresh();
      if (!now.doc) { multiNote.textContent = "Open a document in the reader first."; return; }
      const total = now.doc.totalPages || now.doc.pages?.length || 1;
      const { list, bad } = parseRange(rangeIn.value || String(now.page), total);
      if (!list.length) { multiNote.textContent = `Type pages from 1 to ${total}, like 3-5, 8.`; rangeIn.focus(); return; }
      const left = bad.length ? `Left out (not in this document): ${bad.join(", ")}.` : "";
      if (how === "text") {
        rangeList = list; scope = "range"; picNote = left;
        showMulti(false); await refresh(); input.focus();
        return;
      }
      const btns = [...multi.querySelectorAll("button")];
      btns.forEach((x) => { x.disabled = true; });
      try {
        if (how === "raw") {
          const use = list.slice(0, MAX_RAW_PAGES);
          multiNote.textContent = "Reading the pages' own data…";
          const r = await H.send({ type: "AI_PAGE_RAW", pages: use });
          if (!r?.ok) { multiNote.textContent = r?.reason || "Couldn't read the pages' own data."; return; }
          raw = { label: `Raw data · pages ${rangeText(r.pages || use)}`, text: r.text };
          picNote = [list.length > use.length ? `Raw data is for the first ${MAX_RAW_PAGES} pages only.` : "", left].filter(Boolean).join(" ");
        } else {
          const room = MAX_PICS - pics.length;
          if (room <= 0) { multiNote.textContent = `Up to ${MAX_PICS} pictures per message. Remove one first.`; return; }
          const use = list.slice(0, room);
          let done = 0;
          for (const n of use) {
            multiNote.textContent = `Taking page ${n} (${done + 1} of ${use.length})…`;
            const r = await H.send({ type: "AI_PAGE_PICTURE", page: n });
            if (!r?.ok) { multiNote.textContent = r?.reason || `Couldn't take a picture of page ${n}.`; break; }
            const blob = await (await fetch(r.dataUrl)).blob();
            pics.push({ url: r.dataUrl, thumb: await fitImage(blob, 160, 0.6) });
            done++;
            await refresh();
          }
          if (!done) return;
          picNote = [list.length > use.length ? `Only the first ${use.length} of those pages fit (${MAX_PICS} pictures per message).` : "", left].filter(Boolean).join(" ");
        }
        multiNote.textContent = "";
        showMulti(false);
        await refresh();
        input.focus();
      } finally {
        btns.forEach((x) => { x.disabled = false; });
      }
    }));
    rangeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); multi.querySelector('[data-how="text"]').click(); } if (e.key === "Escape") { showMulti(false); input.focus(); } });

    // ── sending ──
    // Ask again: the question and its answer come out of the thread and the
    // question goes again (pictures it carried go as the kept copies).
    function retry(t, i) {
      if (busy) return;
      const u = t.messages[i - 1], m = t.messages[i];
      if (!u || u.role !== "user" || !m) return;
      const job = m.job || "ask";
      // (a snipped problem's picture goes with the chat anyway: not again as a picture of its own)
      const own = (u.pics || []).filter((x) => !(t.snip && (x === t.snipThumb || x === t.snip)));
      if (job === "ask" && own.length) pics = own.map((x) => ({ url: x, thumb: x }));
      t.messages.splice(i - 1, 2);
      openId = t.id;
      ask(u.text, job, { prompt: u.sent || "", tutor: m.tutor || "" });
    }
    function lastFailed() {
      const t = threads[openId], m = t?.messages[t.messages.length - 1];
      return m?.failed && !busy ? t : null;
    }
    // Stop (owner 2026-12-13: "a way to stop what is being sent"): while an answer is
    // on its way, the send button is a ■. It (or Esc) gives up on the question; the
    // service worker stops waiting too (AI_STOP), and ↻ asks it again.
    const sendBtn = $(".aic-send");
    function sendMode(waiting) {
      sendBtn.classList.toggle("aic-stop", waiting);
      sendBtn.innerHTML = waiting ? ICON.stop : ICON.send;
      sendBtn.title = waiting ? "Stop (Esc)" : "Send (Enter)";
      sendBtn.setAttribute("aria-label", waiting ? "Stop" : "Send");
    }
    function stopAsk() {
      const run = running;
      if (!run) return;
      run.stopped = true; running = null; busy = false;
      delete run.reply.pending;
      run.reply.failed = true; run.reply.stopped = true; run.reply.text = "Stopped. No answer for this one.";
      run.t.updatedAt = Date.now();
      save(); sendMode(false);
      if (openId === run.t.id) drawThread();
      H.send({ type: "AI_STOP" });
      input.focus();
    }
    // A waiting snip goes with your question (or a quick ask): a new chat about it.
    function sendSnip(question, { prompt = "", tutor = "" } = {}) {
      const s = snipWait;
      if (!s || busy) return;
      snipWait = null; openId = null;
      // (a quick ask's chat is named after the snip: "Snip p. 32: Solve it")
      ask(question, "ask", { prompt, tutor, title: prompt ? `Snip${s.page ? ` p. ${s.page}` : ""}: ${question}` : question, snip: s.dataUrl, page: s.page, thumb: s.thumb });
    }
    async function ask(question, job = "ask", { prompt = "", tutor = "", title = "", snip = "", page = null, thumb = "" } = {}) {
      if (busy || !question) return;
      H.onAsk?.();
      await refresh();
      if (scope !== "none" && scopeBtns.find((b) => b.dataset.scope === scope)?.disabled) scope = "none";
      if (job === "topics") {
        if (!now.doc) return;
        if (scope !== "doc" && scope !== "page") scope = "doc";
        refresh();
      } else if (job !== "ask" && scope === "none") {
        // A quick job needs something to work on: the document, else your notes.
        scope = now.doc ? "doc" : now.topic ? "notes" : "none";
        if (scope === "none") { input.placeholder = "Open a document or pick a topic first"; return; }
        refresh();
      }
      let t = threads[openId];
      if (!t) {
        const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        const name = title || question;
        t = threads[id] = { id, title: name.length > 48 ? name.slice(0, 47) + "…" : name,
          course: now.course || "", topic: now.topicName || "", doc: now.doc?.title || "", createdAt: Date.now(), updatedAt: Date.now(), messages: [],
          ...(snip ? { snip, snipPage: page, snipThumb: thumb || snip } : {}) };
        openId = id;
      }
      // (m.sent: what the AI was really told, when the chat shows shorter words)
      const history = t.messages.filter((m) => !m.pending && !m.failed).map((m) => ({ role: m.role, text: m.sent || m.text }));
      const sending = job === "ask" ? pics.slice() : [];
      // A snipped problem goes with every message of its chat (its picture shows once, on the first).
      const images = sending.map((p) => p.url);
      if (job === "ask" && t.snip) images.unshift(t.snip);
      const first = t.snip && !t.messages.length;
      const thumbs = [...(first ? [t.snipThumb || t.snip] : []), ...sending.map((p) => p.thumb)];
      t.messages.push({ role: "user", text: question, at: Date.now(), ...(prompt ? { sent: prompt } : {}), ...(thumbs.length ? { pics: thumbs } : {}) });
      const reply = { role: "ai", text: "", at: Date.now(), pending: true, job, ...(tutor ? { tutor } : {}) };
      t.messages.push(reply);
      t.messages = t.messages.slice(-MAX_MSGS);
      t.updatedAt = Date.now();
      busy = true;
      const run = running = { t, reply, stopped: false };
      sendMode(true);
      drawThread();
      const notes = scope === "notes" ? H.notesText(now.topic) : "";
      let r;
      if (job === "ask") {
        r = await H.send({ type: "AI_CHAT", prefer, question: prompt || question, scope, page: now.page, text: notes, history, images: images.slice(0, MAX_PICS), pages: scope === "range" ? rangeList : undefined, raw: raw?.text, title: [t.course, t.topic].filter(Boolean).join(" › ") });
      } else {
        const task = job === "topics" ? "topicsDoc" : scope === "notes" ? job : `${job}Doc`;
        r = await H.send({ type: "AI_RUN", task, text: notes || undefined, scope: scope === "page" ? "page" : scope === "range" ? "range" : "all", pages: scope === "range" ? rangeList : undefined, page: now.page });
      }
      if (run.stopped) return;   // you pressed Stop: this answer is dropped
      running = null; sendMode(false);
      delete reply.pending;
      if (r?.ok) { reply.text = r.note ? `${r.text}\n\n(${r.note})` : r.text; reply.offline = !!r.offline; reply.model = r.usedModel || ""; reply.service = r.usedService || ""; reply.wanted = r.wanted || ""; reply.wantedWhy = r.wantedWhy || ""; }
      else { reply.failed = true; reply.text = r?.reason || "That didn't work. Try again."; }
      t.updatedAt = Date.now();
      busy = false;
      save();
      if (openId === t.id) drawThread();
      if (reply.failed && openId === t.id && !input.value) input.placeholder = "Enter: try again · or ask something else";
    }

    $(".aic-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (busy) { if (e.submitter === sendBtn) stopAsk(); return; }   // Enter waits (your words stay); the ■ stops
      const q = input.value.trim();
      if (snipWait) { if (!q) { input.focus(); return; } input.value = ""; grow(); figAsk = false; tutorNext = null; sendSnip(q); return; }
      if (!q) { const t = lastFailed(); if (t) retry(t, t.messages.length - 1); return; }
      input.value = ""; grow(); figAsk = false;
      // After "Check my working": what you typed is your working.
      if (tutorNext === "check" && threads[openId]?.snip) { tutorNext = null; ask(q, "ask", { prompt: TUTOR.check(q), tutor: "check" }); return; }
      tutorNext = null;
      ask(q);
    });
    input.addEventListener("keydown", (e) => { if (e.key === "Escape" && running) { e.preventDefault(); stopAsk(); } });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $(".aic-form").requestSubmit(); } });
    const FIG = /\b(fig(ure|\.)?\s*\d|circuit (shown|below|above|given)|(shown|given|drawn) (in|below|above)|the (diagram|graph|network|figure)\b)/i;
    input.addEventListener("input", () => {
      grow();
      const want = FIG.test(input.value);
      if (want !== figAsk) { figAsk = want; refresh(); }
    });
    const QUICK = { summarise: "Summarise", quiz: "Quiz me", mnemonic: "Mnemonics", topics: "Find the topics in this document" };
    menu.querySelectorAll("[data-job]").forEach((b) => b.addEventListener("click", () => { showMenu(false); ask(QUICK[b.dataset.job], b.dataset.job); }));
    scopeBtns.forEach((b) => b.addEventListener("click", () => { scope = b.dataset.scope; showMenu(false); refresh(); input.focus(); }));
    plus.addEventListener("click", async () => { if (menu.hidden) await refresh(); showMenu(menu.hidden); });
    menu.addEventListener("keydown", (e) => {
      const items = [...menu.querySelectorAll("button:not(:disabled):not([hidden])")];
      const i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
      else if (e.key === "Escape") { e.preventDefault(); showMenu(false); input.focus(); }
    });
    document.addEventListener("pointerdown", (e) => { if (!menu.hidden && !menu.contains(e.target) && !plus.contains(e.target)) showMenu(false); }, true);
    const newChat = () => { openId = null; scope = H.startScope || "none"; pics = []; picNote = ""; tutorNext = null; snipWait = null; showList(false); drawThread(); refresh(); input.focus(); };
    // A snipped problem: a new chat about it, straight into a first hint.
    async function snipToChat({ dataUrl, page }) {
      if (!dataUrl) return;
      if (busy) { await new Promise((res) => { const w = setInterval(() => { if (!busy) { clearInterval(w); res(); } }, 200); }); }
      openId = null; scope = "none"; pics = []; raw = null; rangeList = []; picNote = ""; tutorNext = null; snipWait = null;
      showList(false);
      await refresh();
      let thumb = dataUrl;
      try { thumb = await fitImage(await (await fetch(dataUrl)).blob(), 480, 0.75); } catch (_) {}
      // Owner 2026-12-13 ("who said i want hint for an eqn"): the snip waits in the box;
      // you pick what goes with it and what to ask. Settings › AI help brings back
      // straight-to-hints (lnAiSnipHints, the v4.x way).
      if (!snipHints) { snipWait = { dataUrl, page, thumb }; drawThread(); await refresh(); input.focus(); return; }
      const name = `Snip${page ? ` · p. ${page}` : ""}${now?.doc?.title ? ` · ${now.doc.title}` : ""}`;
      await ask("Hint only", "ask", { prompt: TUTOR.hint(page), tutor: "hint", title: name, snip: dataUrl, page, thumb });
      refresh();
    }
    $(".aic-new").addEventListener("click", newChat);
    $(".aic-new-row").addEventListener("click", newChat);
    $(".aic-list-btn").addEventListener("click", () => showList(drawer.hidden));
    $(".aic-drawer-close").addEventListener("click", () => showList(false));
    scrim.addEventListener("click", () => showList(false));
    drawer.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); showList(false); input.focus(); } });
    $(".aic-group").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { group = b.dataset.g; H.set({ lnAiGroup: group }); drawList(); }));

    H.get([KEY, "lnAiGroup", "lnAiAskScope", "lnAiShowModel", "lnAiPicker", "lnAiPrefer", "lnAiFigHint", "lnAiSnipHints"]).then((r) => {
      figHint = r?.lnAiFigHint !== false;
      snipHints = r?.lnAiSnipHints === true;
      threads = r?.[KEY] || {};
      showModel = r?.lnAiShowModel !== false;
      picker = r?.lnAiPicker !== false;
      prefer = String(r?.lnAiPrefer || "");
      loadModels();
      group = r?.lnAiGroup || "course";
      // Every visit starts plain: nothing attached until you press +.
      // Open the newest thread about what you're studying now, if any.
      H.sources().then((s) => {
        now = s;
        // (host.threadByDoc: the newest chat about the open document instead, as on the phone's reader)
        const match = H.threadByDoc && s.doc ? (t) => t.doc === s.doc.title : (t) => t.course === s.course && t.topic === s.topicName;
        const mine = Object.values(threads).filter(match).sort((a, b) => b.updatedAt - a.updatedAt)[0];
        openId = mine?.id || null;
        if (H.startScope) scope = H.startScope;
        drawThread();
        refresh();
      });
    });
    H.onChanged?.((c, area) => {
      if (area === "session" && c.lnDocPages) refresh();
      if (area === "local" && (c.lnAiPicker || c.lnSyncKey || c.lnAiProvider)) { if (c.lnAiPicker) picker = c.lnAiPicker.newValue !== false; loadModels(); }
      if (area === "local" && c.lnAiSnipHints) snipHints = c.lnAiSnipHints.newValue === true;
      if (area === "local" && c.lnAiFigHint) { figHint = c.lnAiFigHint.newValue !== false; refresh(); }
      if (area === "local" && c.lnAiShowModel) { showModel = c.lnAiShowModel.newValue !== false; drawThread(); }
      if (area === "local" && (c.activeCourse || c.activeTopic || c.lnDocs)) refresh();
      if (area === "local" && c[KEY] && !busy) { threads = c[KEY].newValue || {}; if (!threads[openId]) openId = null; drawThread(); if (!drawer.hidden) drawList(); }
    });
    return {
      focus: () => input.focus(),
      refresh: () => refresh(),   // what's open changed (the reader's page): new labels
      ask: (question) => ask(String(question || "").trim()),
      prefill: (text) => { input.value = text; grow(); input.focus(); input.setSelectionRange(input.value.length, input.value.length); },
      snip: (x) => snipToChat(x || {})
    };
  }

  return { mount };
})();
