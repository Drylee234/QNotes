// Q-notes — talking to an AI service.
//
// All of it happens here, in the service worker, for three reasons: the key
// never touches a web page, the extension's host permissions let it reach any
// service, and every page can ask for the same job with one message.
//
// Settings (chrome.storage.local):
//   lnAiOn        false = the AI is off everywhere (default off until a key works)
//   lnAiProvider  "groq" (default) | "gemini" | "anthropic" | "openrouter"
//                 | "server" (your Render server keeps the key) | "custom"
//   lnAiModel     model name, per provider: { providerId: name }
//   lnAiBase      own address, for "custom"
//   lnAiKeys      { providerId: key }   ← never synced, never exported, never reported
//   lnAiState     { lastOkAt, lastError, provider, model }  (for the status line)
//
// Messages:
//   AI_TEST  {provider?, key?, model?, base?}  → { ok, ms, model, reply?, reason? }
//   AI_RUN   {task, text, extra?}              → { ok, text?, reason?, note? }
//            a "…Doc" task may leave text out and send {scope, page} instead:
//            the open document's own words are read from storage.session
//   AI_READY  (no arguments)                   → { ok, on, provider, model, hasKey, offline }
//            offline: true = no AI set up, the offline helpers answer
//            (bg_ai_offline.js; lnAiOffline, default on)
//   AI_SAVE_NOTE {courseName, topicName, text, category} → { ok, id?, reason? }

import '../shared/ai-providers.js';
import { insertHighlight } from './bg_storage.js';
import { validateHighlight } from './bg_validators.js';
import { notifySidePanel } from './bg_sidepanel.js';
import { offlineJob } from './bg_ai_offline.js';
import { getLazyNotes } from './bg_storage.js';

const AI = globalThis.LazyAIProviders;
const TIMEOUT_MS = 60 * 1000;   // free services are slow when they're busy

// ─── the jobs ────────────────────────────────────────────────────────────────
// Each job is a short, strict instruction. They all say "return only the
// result", because a note is pasted straight into the user's notes — a
// "Sure, here you go!" line would end up in their notes too.

const SYSTEM = "You help a student keep study notes. Answer with the result only — no greeting, no explanation of what you did, no markdown code fences. Keep the student's own wording wherever it is already fine. Never invent facts that are not in what you were given.";

const TASKS = {
  // A raw highlight off a PDF → a clean, readable note.
  tidy: {
    maxTokens: 1200,
    prompt: (text) =>
      `Rewrite this highlighted text as one clean study note. Fix broken lines, hyphens split across lines and obvious scanning errors. Do not shorten the meaning, do not add anything, do not explain. Return the note only.\n\n---\n${text}`
  },

  // Notes of a topic → a summary note.
  summarise: {
    maxTokens: 1500,
    prompt: (text) =>
      `Here are a student's notes on one topic. Write a short summary of them: 3 to 6 lines, each a single point, no numbering, no heading. Only use what is in the notes.\n\n---\n${text}`
  },

  // A term → a definition note.
  define: {
    maxTokens: 400,
    prompt: (text, extra) =>
      `Define this term as it is used in ${extra || "a university course"}, in one or two plain sentences a student can revise from. Return the definition only, without repeating the term.\n\n---\n${text}`
  },

  // A highlight the user didn't follow → plain words.
  explain: {
    maxTokens: 800,
    prompt: (text) =>
      `Explain this in plain words a first-year student would follow, in at most 4 short lines. Do not add facts beyond what is here.\n\n---\n${text}`
  },

  // Notes → questions to test yourself with.
  quiz: {
    maxTokens: 1500,
    prompt: (text, extra) =>
      `Write ${extra || 5} short test-yourself questions from these notes, one per line, numbered. Each must be answerable from the notes. No answers.\n\n---\n${text}`
  },

  // Ask your own question about a part of the document. `extra` is the
  // question. The words are the only source it is allowed to use.
  ask: {
    maxTokens: 1200,
    prompt: (text, extra) =>
      `Answer this question about the passage below, for a student revising. Use the passage where it helps and add what you know freely, like a helpful classmate. Keep it under 6 lines.\n\nQuestion: ${extra || "What does this mean?"}\n\n--- passage ---\n${text}`
  },

  // Your own question about the open document (or the page you're on).
  // Same rules as "ask"; the Doc ending makes handleAiRun read the document.
  askDoc: {
    maxTokens: 1500,
    prompt: (text, extra) =>
      `Answer this question about the lecture document below, for a student revising. Use the document where it helps (say which page when the pages are marked) and add what you know freely, like a helpful classmate. Keep it under 10 lines.\n\nQuestion: ${extra || "What is this document about?"}\n\n--- document ---\n${text}`
  },

  // The document itself, not the notes taken from it: the notes are an
  // abridged version, so summarising them would summarise a summary.
  summariseDoc: {
    maxTokens: 2000,
    prompt: (text, extra) =>
      `Summarise this part of a lecture document for a student${extra ? ` (${extra})` : ""}. Give the main points as single lines, no numbering, no heading, at most 10 lines. Use only what is here.\n\n---\n${text}`
  },

  // Memory aids for what's there: lists get an acronym or a sentence from
  // their first letters; facts get a short image or story.
  mnemonic: {
    maxTokens: 1200,
    prompt: (text) =>
      `Make memory aids (mnemonics) a student can use to remember these notes for an exam. For each list or group of related points: give an acronym or a short, catchy sentence built from the first letters, then show which letter stands for what. For single facts or definitions: give a vivid one-line image, rhyme or link. Keep it fun and short, at most 5 mnemonics, plain text, no headings.\n\n---\n${text}`
  },
  mnemonicDoc: {
    maxTokens: 1400,
    prompt: (text) =>
      `Make memory aids (mnemonics) a student can use to remember this lecture material for an exam. Pick the lists and facts most worth memorising. For lists: an acronym or a catchy sentence from the first letters, then which letter stands for what. For facts: a vivid one-line image, rhyme or link. At most 6, plain text, no headings.\n\n---\n${text}`
  },

  // The topics a document covers (lecture PDFs often hold several without
  // saying so). Strict format so the panel can offer to make them topics.
  topicsDoc: {
    maxTokens: 900,
    prompt: (text) =>
      `This lecture document may cover several topics without listing them. Identify the separate topics in it, in order. Answer ONLY with lines in this exact form, one per topic, nothing else:\nTopic name | pages\nUse short topic names (2 to 6 words, like a chapter title) and page ranges like 3-7 (use the [Page n] markers). At most 12 topics.\n\n---\n${text}`
  },

  quizDoc: {
    maxTokens: 2000,
    prompt: (text, extra) =>
      `Write ${extra || 5} test-yourself questions a lecturer might ask from this document, one per line, numbered. Each must be answerable from the document. No answers.\n\n---\n${text}`
  },

  // Which course (and topic) does a newly opened document belong to?
  // `extra` is JSON: [{course, topics:[…], documents:[…]}].
  suggestPlace: {
    maxTokens: 40,
    prompt: (text, extra) =>
      `A student just opened a document. Which of their courses does it belong to, and which topic in that course? Use the document's title and the documents already filed in each course. Answer exactly as: Course | Topic — using the names below exactly. If no topic fits, answer: Course | none. If no course fits, answer: none.\n\nCourses:\n${extra}\n\nDocument:\n${text}`
  },

  // Which of our note types does this highlight look like?
  suggestType: {
    maxTokens: 20,
    prompt: (text) =>
      `Which single label fits this text best? Answer with one word from this list and nothing else: header, subtopic, definition, formula, listpoint, important, summary, listhead, plain.\n\n---\n${text}`
  }
};

// ─── settings ────────────────────────────────────────────────────────────────

async function config(override = {}) {
  const s = await chrome.storage.local.get([
    "lnAiProvider", "lnAiModel", "lnAiBase", "lnAiKeys", "lnAiOn", "lnSyncUrl", "lnSyncKey"
  ]);
  const provider = String(override.provider || s.lnAiProvider || AI.DEFAULT);
  const p = AI.get(provider);
  const models = s.lnAiModel || {};

  // "My Q-notes server": the AI key lives on Render, not in Chrome. The
  // extension just talks to its own server with the sync key it already has.
  if (p.needsServer) {
    return {
      on: s.lnAiOn === true,
      provider,
      key: String(s.lnSyncKey || "").trim(),
      model: "on your server",
      base: String(s.lnSyncUrl || "").trim().replace(/\/+$/, "")
    };
  }

  return {
    on: s.lnAiOn === true,
    provider,
    key: String(override.key ?? (s.lnAiKeys || {})[provider] ?? "").trim(),
    model: String(override.model || models[provider] || p.defaultModel || "").trim(),
    base: String(override.base || s.lnAiBase || p.base || "").trim()
  };
}

async function setState(patch) {
  const { lnAiState } = await chrome.storage.local.get("lnAiState");
  const state = { ...(lnAiState || {}), ...patch };
  await chrome.storage.local.set({ lnAiState: state });
  return state;
}

// ─── the one call ────────────────────────────────────────────────────────────

async function ask(cfg, { system, prompt, maxTokens, images = [] }) {
  const viaServer = AI.get(cfg.provider).needsServer;
  if (!cfg.base) return { ok: false, reason: viaServer
    ? "Log in first (Settings › Account & sync): the AI comes with your account."
    : "No service address — type one in Settings › AI." };
  if (!cfg.key) return { ok: false, reason: viaServer
    ? "Log in first (Settings › Account & sync): the AI comes with your account."
    : "No key yet — paste one in Settings › AI." };
  if (!cfg.model) return { ok: false, reason: "No model chosen yet — pick one in Settings › AI." };

  // A picture needs a model that can read pictures. Through our server the
  // router picks one; with your own key we swap to one of that service's.
  if (images.length && !viaServer) {
    const seeing = AI.visionModel(cfg.provider, cfg.model);
    if (!seeing) return { ok: false, reason: "This AI set-up can't read pictures. Use \"My Q-notes server\", Gemini or Claude in Settings › AI, or type the figure's values instead. [NO_VISION]" };
    cfg = { ...cfg, model: seeing };
  }
  const req = AI.buildRequest(cfg.provider, { ...cfg, system, prompt, maxTokens, images });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  const started = Date.now();

  try {
    const res = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: ctl.signal
    });
    const rawText = await res.text().catch(() => "");
    let data = {};
    try { data = JSON.parse(rawText || "{}"); } catch (_) { data = { message: rawText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) }; }

    if (!res.ok) {
      const reason = AI.readError(cfg.provider, res.status, data);
      await setState({ lastError: reason, provider: cfg.provider, model: cfg.model });
      return { ok: false, reason, status: res.status };
    }

    const text = AI.readReply(cfg.provider, data);
    if (!text) {
      const reason = "The service answered with nothing. Try again, or a different model.";
      await setState({ lastError: reason });
      return { ok: false, reason };
    }

    // Through the server the router picks the model: it says which one answered.
    const usedModel = String(data?.model || (viaServer ? "" : cfg.model) || "");
    const usedService = String(data?.provider || (viaServer ? "" : cfg.provider) || "");
    await setState({ lastOkAt: Date.now(), lastError: "", provider: cfg.provider, model: cfg.model });
    return { ok: true, text, ms: Date.now() - started, model: cfg.model, usedModel, usedService,
      ...(data?.wanted_why ? { wanted: String(data.wanted || ""), wantedWhy: String(data.wanted_why) } : {}) };
  } catch (err) {
    // Say which address couldn't be reached and why, as far as the browser tells us.
    let host = "";
    try { host = new URL(req.url).host; } catch (_) {}
    const reason = err?.name === "AbortError"
      ? `${host || "The service"} took too long (over a minute) and was given up on.${viaServer ? " The server may have been asleep (it wakes in about a minute): try again." : ""} [TIMEOUT]`
      : !navigator.onLine
        ? "This computer is offline. [OFFLINE]"
        : `Couldn't reach ${host || "the service"}: ${viaServer ? "check your internet; if it keeps happening, the server may be down" : "check your connection, or a firewall / VPN / ad blocker"}. (${err?.message || err}) [UNREACHABLE]`;
    await setState({ lastError: reason });
    return { ok: false, reason };
  } finally {
    clearTimeout(timer);
  }
}

// ─── what the pages ask for ──────────────────────────────────────────────────

// "Is this key any good?" — the smallest possible real request.
export async function handleAiTest(message) {
  const cfg = await config(message || {});
  // Through our server: first ask it how its AI is set up (no AI call), so a
  // missing / mistyped AI_KEY is named exactly. Old servers (404) skip this.
  if (AI.get(cfg.provider).needsServer && cfg.base && cfg.key) {
    const root = cfg.base.replace(/\/+$/, "").replace(/\/api\/ai$/, "");
    try {
      const res = await fetch(`${root}/api/ai/status`, { headers: { Authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(90000) });
      const st = await res.json().catch(() => null);
      if (st && st.ok === false) {
        const extra = st.code === "NO_AI_KEY" ? "" : st.has_key ? ` (key: ${st.key_length} characters, looks like ${st.key_looks_like}${st.key_had_spaces ? ", had spaces around it — trimmed" : ""}; service ${st.provider}, model ${st.model || "?"})` : "";
        const reason = st.provider ? `${st.reason}${extra} [${st.code}]` : st.reason;   // details only for the server key
        await setState({ lastError: reason, provider: cfg.provider });
        return { ok: false, reason, code: st.code };
      }
    } catch (_) { /* unreachable: the real ask below says why */ }
  }
  const out = await ask(cfg, {
    system: "",
    prompt: "Reply with exactly: ready",
    maxTokens: 64
  });
  return out.ok
    ? { ok: true, ms: out.ms, model: cfg.model, provider: cfg.provider, reply: out.text.slice(0, 40) }
    : out;
}

// The document the readers published (readers/doc-words.js publishes
// chrome.storage.session.lnDocPages). A "…Doc" job can leave `text` out and
// name a scope instead, and we fetch it here — one place, so every caller
// gets the same honest message when a document is too big to hold whole.
async function documentText({ scope = "all", page = 1, list = [] } = {}) {
  let store = null;
  try {
    ({ lnDocPages: store } = await chrome.storage.session.get("lnDocPages"));
  } catch (_) { /* no session storage on this browser */ }

  const pages = store?.pages || [];
  if (!pages.length) return { ok: false, reason: "No document is open, so there's nothing to read." };

  // Belt and braces: the store outlives the tab, so check a reader really is
  // open before handing its words over. Reading a document you closed an hour
  // ago and calling it "this document" would be worse than refusing.
  try {
    const open = await chrome.tabs.query({
      url: [
        chrome.runtime.getURL("pdfreader.html") + "*",
        chrome.runtime.getURL("pptxreader.html") + "*",
        chrome.runtime.getURL("docxreader.html") + "*"
      ]
    });
    if (!open.length) {
      await chrome.storage.session.remove("lnDocPages").catch?.(() => {});
      return { ok: false, reason: "No document is open. Open one in the reader first." };
    }
  } catch (_) { /* can't check: carry on rather than block the job */ }

  const total = store.totalPages || pages.length;
  let from = 1, to = pages.length, note = "";

  if (scope === "page") {
    const want = Math.max(1, Number(page) || 1);
    if (want > pages.length) {
      note = `Page ${want} isn't in what we could read, so this is pages 1–${pages.length} instead.`;
    } else {
      from = to = want;
    }
  }
  if (store.trimmed && scope !== "page") {
    note = `This document is too big to send all of it, so this is pages ${from}–${to} of ${total}.`;
  }

  // Several pages the student named (3-5, 8): just those, in order.
  if (scope === "range") {
    const want = [...new Set((Array.isArray(list) ? list : []).map((n) => Math.floor(Number(n))).filter((n) => n >= 1))].sort((a, b) => a - b).slice(0, 60);
    const have = want.filter((n) => n <= pages.length);
    if (!have.length) return { ok: false, reason: `Those pages aren't in what we could read (${pages.length} of ${total} pages are available).` };
    const miss = want.filter((n) => n > pages.length);
    return { ok: true, text: have.map((n) => `[Page ${n}]\n${pages[n - 1]}`).join("\n\n"), title: store.title || "", from: have[0], to: have[have.length - 1], total,
      note: miss.length ? `Page${miss.length === 1 ? "" : "s"} ${miss.join(", ")} ${miss.length === 1 ? "isn't" : "aren't"} in what we could read, so ${miss.length === 1 ? "it was" : "they were"} left out.` : "" };
  }

  const picked = pages.slice(from - 1, to);
  const text = pages.length > 1
    ? picked.map((t, i) => `[Page ${from + i}]\n${t}`).join("\n\n")
    : picked.join("\n\n");

  return { ok: true, text, title: store.title || "", from, to, total, note };
}

export async function handleAiRun(message) {
  const job = TASKS[message?.task];
  if (!job) return { ok: false, reason: `There's no AI job called "${message?.task}".` };

  // A document job with no text of its own reads what the reader published.
  let note = "";
  let text = String(message.text || "").trim();
  if (!text && /Doc$/.test(message.task)) {
    const doc = await documentText({ scope: message.scope, page: message.page, list: message.pages });
    if (!doc.ok) return doc;
    text = doc.text;
    note = doc.note;
  }
  if (!text) return { ok: false, reason: "Nothing was sent to work on." };
  const LIMIT = /Doc$/.test(message.task) ? 240000 : 60000;   // ~40k words for a document
  if (text.length > LIMIT) return { ok: false, reason: /Doc$/.test(message.task)
    ? "That document is too long to send in one go. Use This page, or pick a section."
    : "That's too much text at once. Pick fewer notes." };

  const cfg = await config();
  const offlineOn = await offlineHelpers();
  const aiReady = cfg.on && !!cfg.key;
  // No AI set up, or no internet: the offline helpers answer from your own text.
  if (offlineOn && (!aiReady || !navigator.onLine)) {
    return offline(message.task, text, message.extra, note,
      aiReady ? "You're offline, so this is the offline helper (no AI)." : "Offline helper (no AI set up): picked from your own text.");
  }
  if (!cfg.on) return { ok: false, reason: "The AI is switched off. Turn it on in Settings › AI." };

  const out = await ask(cfg, {
    system: SYSTEM,
    prompt: job.prompt(text, message.extra),
    maxTokens: job.maxTokens
  });
  // The AI couldn't be reached (asleep server, no network): fall back.
  if (!out.ok && offlineOn && /\[(UNREACHABLE|OFFLINE|TIMEOUT|SERVER_WAKING)/.test(out.reason || "")) {
    return offline(message.task, text, message.extra, note, "Couldn't reach the AI, so this is the offline helper (no AI).");
  }
  // Say so when we couldn't send the whole document: a summary of half a
  // lecture that claims to be the whole one would be worse than useless.
  return note && out.ok ? { ...out, note } : plainWords(out);
}

// ── Chat (the AI view's threads, shared/ai-chat.js) ──────────────────────────
// AI_CHAT { question, scope: "doc"|"page"|"range"|"notes"|"none", page?, pages? (range), text? (notes), raw? (the pages' own data), images? (data URLs),
//           history: [{ role: "user"|"ai", text }], title? }
//   → { ok, text, offline?, note? } | { ok: false, reason }
const CHAT_SYSTEM = "You are a friendly, natural study buddy inside a student's note-taking app. Talk like a helpful classmate who knows the subject well: reply to greetings and small talk normally, keep answers short and clear, and use plain text (short dashed or numbered lists are fine; no markdown headings or tables). Write maths so it reads well as plain text, never LaTeX or $ signs: v1/R, i = 3·i1, x², R_eq, ⇒, Ω. When a picture helps (a circuit, a graph, a cycle, a structure), draw it as a small clean SVG in a ```svg code block (viewBox about 320 wide, black lines stroke-width 2, labels with <text> font-size 14, standard symbols: zigzag resistors, circled sources with arrows, ground symbol), then explain it in words. Never draw with text characters. Use the student's material when it's relevant, and freely add what you know to explain, give examples or fill gaps. Only point out a difference when your knowledge disagrees with their notes. FIGURES: you can only see a figure, circuit, graph or table if a picture of it is attached or its values are written in the text. If the question points at one you can't see (\"Fig. 4.40\", \"the circuit shown\", \"this graph\") say so in your FIRST sentence, say what you'd need (add a picture with + › Picture or Page as picture, or type the components, values and connections), and do NOT invent its components, values, node names or layout, and do not give a generic template as if it were the answer. If a picture IS attached: first write one short line, \"I read:\", listing what you can see (every component and value, the direction of each source arrow, the node or reference marks); say plainly which part is blurry or unreadable instead of guessing; then solve using only what you read, and check the result (units, KCL at a node) before answering. Several figures on one page: answer only the one the student names. Do NOT redraw a figure the student sent (they already have it): give the numbers first, and draw an SVG only for something new, such as a redrawn circuit they asked for or a node-voltage setup, after the answer.";

export async function handleAiChat(m) {
  const question = String(m?.question || "").trim();
  if (!question) return { ok: false, reason: "Type a question first." };
  let ctx = String(m.text || "").trim(), note = "";
  if (m.scope === "doc" || m.scope === "page" || m.scope === "range") {
    const doc = await documentText({ scope: m.scope === "doc" ? "all" : m.scope, page: m.page, list: m.pages });
    if (!doc.ok) return doc;
    ctx = doc.text;
    note = doc.note;
  }
  // scope "none": a plain question, nothing attached (the + in the box adds things).
  const plain = m.scope === "none";
  const images = (Array.isArray(m.images) ? m.images : []).filter((u) => /^data:image\/(png|jpeg|webp|gif);base64,/.test(String(u))).slice(0, 8);
  // What the PDF itself says is on the page(s): writing with places, lines, shapes (readers/pdfreader.js, shared/pdf-raw.js).
  const raw = String(m.raw || "").slice(0, 90000);
  if (!ctx && !plain) return { ok: false, reason: m.scope === "notes" ? "That topic has no notes yet." : "Nothing to read." };
  if (ctx.length > 240000) return { ok: false, reason: "That document is too long to send in one go. Use Page instead." };

  const cfg = await config();
  if (AI.get(cfg.provider).needsServer && m.prefer) cfg.prefer = String(m.prefer);   // a model picked in the chat
  const offlineOn = await offlineHelpers();
  const aiReady = cfg.on && !!cfg.key;
  const task = m.scope === "notes" ? "ask" : "askDoc";
  // The offline helper only searches words: it can't read a picture, and saying
  // it did would be the very mistake pictures are here to fix.
  if (images.length && (!aiReady || !navigator.onLine)) {
    return { ok: false, reason: aiReady ? "You're offline, and only the AI can read a picture. Remove the picture to use the offline helper." : "Reading a picture needs the AI (Settings › AI help). Remove the picture to use the offline helper." };
  }
  if (offlineOn && (!aiReady || !navigator.onLine)) {
    return offline(task, ctx, question, note, aiReady ? "You're offline, so this is the offline helper (no AI)." : "Offline helper (no AI set up): the sentences that match your words.");
  }
  if (!cfg.on) return { ok: false, reason: "The AI is switched off. Turn it on in Settings › AI." };

  const history = (Array.isArray(m.history) ? m.history : []).slice(-8)
    .map((x) => `${x.role === "user" ? "Student" : "You"}: ${String(x.text || "").slice(0, 2000)}`).join("\n\n");
  const prompt = (plain ? (m.title ? `(The student is studying ${m.title}.)\n\n` : "")
    : `For reference, what the student is studying${m.title ? ` (${m.title})` : ""}:\n--- material ---\n${ctx}\n--- end of material ---\n\n`) +
    (history ? `The conversation so far:\n${history}\n\n` : "") +
    (images.length ? `${images.length === 1 ? "A picture is" : `${images.length} pictures are`} attached to this message (a figure from the student's book or notes). Read ${images.length === 1 ? "it" : "them"} carefully.\n\n` : "") +
    (raw ? `The student also sent the raw data of the page${/\nPAGE \d+[^\n]*\n[\s\S]*\nPAGE \d+/.test(`\n${raw}`) ? "s" : ""}: the PDF's own instructions turned into text: every piece of writing with its position, and every line and shape drawn (coordinates in points from the top-left corner). ` +
      `For a circuit drawn as vectors this IS the figure: labels sit next to the part they name (nearest line or zigzag), wires are the lines, a round curve box with a + and − beside it is a source. ` +
      `Work out the connections from the coordinates, say what you made of them ("I read:"), and trust its numbers and labels over a blurry picture. If it says the figure is a pasted picture, it holds nothing of it.\n--- raw page data ---\n${raw}\n--- end of raw page data ---\n\n` : "") +
    `Student: ${question}\n\nReply to the student's last message naturally. Their material is there to help when it's relevant; you don't have to stick to it.`;
  const out = await ask(cfg, { system: CHAT_SYSTEM, prompt, maxTokens: images.length || raw ? 2500 : 1500, images });
  if (!out.ok && !images.length && offlineOn && /\[(UNREACHABLE|OFFLINE|TIMEOUT|SERVER_WAKING)/.test(out.reason || "")) {
    return offline(task, ctx, question, note, "Couldn't reach the AI, so this is the offline helper (no AI).");
  }
  return note && out.ok ? { ...out, note } : plainWords(out);
}

// AI_PAGE_RAW { pages: [3, 4, 5] } → { ok, text, pages, missing } | { ok: false, reason }
// The same pages as the PDF itself encodes them, turned into text (shared/pdf-raw.js).
export async function handleAiPageRaw(m) {
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getURL("pdfreader.html") + "*" });
  if (!tabs.length) return { ok: false, reason: "A page's raw data comes from the PDF reader. Open the PDF there first." };
  const tab = tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "LN_PAGE_RAW", pages: m?.pages });
    return res?.ok ? res : { ok: false, reason: res?.reason || "Couldn't read the page from the reader." };
  } catch (err) {
    return { ok: false, reason: "Couldn't reach the reader. Reload the PDF tab and try again." };
  }
}

// AI_PAGE_PICTURE { page } → { ok, dataUrl, page } | { ok: false, reason }
// A picture of one page of the open PDF, cut from the reader's own canvas, so
// a figure the text layer can't carry (a circuit, a graph) can go to the AI.
export async function handleAiPagePicture(m) {
  const want = Math.max(1, Number(m?.page) || 1);
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getURL("pdfreader.html") + "*" });
  if (!tabs.length) return { ok: false, reason: "A picture of the page works in the PDF reader. Open the PDF there first (or add a picture with + › Picture)." };
  const tab = tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
  try {
    // The reader answers itself (an extension page can't be scripted from outside).
    const res = await chrome.tabs.sendMessage(tab.id, { type: "LN_PAGE_PICTURE", page: want });
    return res?.ok ? res : { ok: false, reason: res?.reason || "Couldn't read the page from the reader." };
  } catch (err) {
    return { ok: false, reason: "Couldn't reach the reader. Reload the PDF tab and try again." };
  }
}

// Someone using an account (a tester) sees plain words only: the codes in
// brackets ("[SERVER_WAKING · 502]") are for whoever runs the server.
async function plainWords(out) {
  if (out?.ok || !out?.reason) return out;
  const { lnSyncUser } = await chrome.storage.local.get("lnSyncUser");
  return lnSyncUser ? { ...out, reason: String(out.reason).replace(/\s*\[[A-Z_]+[^\]]*\]/g, "").trim() } : out;
}

async function offlineHelpers() {
  const { lnAiOffline } = await chrome.storage.local.get("lnAiOffline");
  return lnAiOffline !== false;
}

// Define searches the open document and the notes of the course you're in.
async function offline(task, text, extra, note, why) {
  let corpus = "";
  if (task === "define") {
    const doc = await documentText({ scope: "all" }).catch(() => null);
    const { activeCourse } = await chrome.storage.local.get("activeCourse");
    const data = await getLazyNotes();
    const course = data.courses?.[activeCourse] || {};
    const notes = Object.values(course.topics || {}).flatMap((t) => [...Object.values(t.highlights || {}), ...Object.values(t.notes || {})])
      .map((n) => n.text || "").join("\n");
    corpus = `${doc?.ok ? doc.text : ""}\n${notes}`;
  }
  const out = offlineJob(task, text, extra, corpus);
  return out.ok ? { ...out, offline: true, note: [note, why].filter(Boolean).join(" ") } : { ...out, offline: true };
}

// AI_MODELS → { ok, models: [{ id, model, service, tier }] } for the chat's picker.
// Only the Q-notes server routes between models; with your own key there's one.
export async function handleAiModels() {
  const cfg = await config();
  if (!AI.get(cfg.provider).needsServer || !cfg.base || !cfg.key) return { ok: true, models: [] };
  try {
    const res = await fetch(`${cfg.base}/api/ai/models`, { headers: { Authorization: `Bearer ${cfg.key}` } });
    const data = await res.json().catch(() => ({}));
    return res.ok && Array.isArray(data.models) ? { ok: true, models: data.models } : { ok: true, models: [] };
  } catch (_) { return { ok: true, models: [] }; }
}

// So a page can grey out its AI buttons without doing a request. With the
// offline helpers on, there's always something (on: true, offline: true).
export async function handleAiReady() {
  const cfg = await config();
  const aiReady = cfg.on && !!cfg.key;
  const off = !aiReady && await offlineHelpers();
  return { ok: true, on: cfg.on || off, provider: cfg.provider, model: cfg.model, hasKey: !!cfg.key || off, offline: off };
}

// Keep an AI-written answer as a note of its own (📖 Define). It is marked
// fromAi so you can always tell which notes you didn't write, and it replies
// properly so a button never claims it saved something it didn't.
export async function handleAiSaveNote(message) {
  const payload = {
    id: crypto.randomUUID(),
    text: String(message?.text || "").trim(),
    category: String(message?.category || "definition"),
    course: message?.courseName,
    topic: message?.topicName,
    createdAt: Date.now(),
    fromAi: true
  };
  const check = await validateHighlight(payload);
  if (!check.valid) return { ok: false, reason: check.reason };
  await insertHighlight(payload.id, payload, payload.course, payload.topic);
  notifySidePanel();
  return { ok: true, id: payload.id };
}

export const AI_TASK_NAMES = Object.keys(TASKS);
