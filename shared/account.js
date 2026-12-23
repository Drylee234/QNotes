// Q-notes — your account on the sync server: log in, create, log out, and
// share topics. One place for it, used by the user menu (shared/user-menu.js),
// Settings › Account & sync (shared/settings.js) and the panel's Share button.
//
// A login gives a token that's used exactly like the server key (lnSyncKey),
// so sync and the AI work the same either way. lnSyncUser = who's logged in.

globalThis.LnAccount = (() => {
  const HOME_SERVER = "https://lazy-notes-c07b.onrender.com";
  const store = chrome.storage.local;
  const tidy = (url) => String(url || "").trim().replace(/\/+$/, "");
  const server = async () => tidy((await store.get("lnSyncUrl")).lnSyncUrl) || HOME_SERVER;

  // Calls the server; throws with its own words when it says no.
  async function api(path, { url, body, key, method } = {}) {
    const headers = {};
    if (key) headers.Authorization = `Bearer ${key}`;
    if (body) headers["Content-Type"] = "application/json";
    let r;
    try {
      r = await fetch((tidy(url) || await server()) + path, { method: method || (body ? "POST" : "GET"), headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch (_) { throw new Error("Can't reach the server. Check your internet and try again."); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(`${j.reason || `The server answered ${r.status}.`}${j.code ? ` [${j.code}]` : ""}`);
    return j;
  }
  const myKey = async () => (await store.get("lnSyncKey")).lnSyncKey || "";

  // What's missing or wrong in the boxes, in words ("" = fine).
  function problem({ signup, username, email, password }) {
    if (!signup) return username && password ? "" : "Type your email or username and your password.";
    if (!/^[a-z0-9_.-]{3,32}$/i.test(username)) return "Pick a username of 3–32 letters, numbers, dots, dashes or underscores (no @).";
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) return "Type your email address (for password resets).";
    if (password.length < 8) return "Use a password of at least 8 characters.";
    return "";
  }

  async function enter({ url, signup, username, email, password, invite }) {
    url = tidy(url) || await server();
    const j = await api(signup ? "/api/signup" : "/api/login", { url, body: signup ? { username, email, password, invite: invite || "" } : { username, password } });
    await store.set({ lnSyncUrl: url, lnSyncKey: j.token, lnSyncUser: j.username, lnSyncState: {} });
    // The AI comes with the account: if the server has it and you haven't
    // set up your own key, it's switched on through the server.
    try {
      const st = await api("/api/ai/status", { url, key: j.token });
      const { lnAiOn, lnAiProvider, lnAiKeys = {} } = await store.get(["lnAiOn", "lnAiProvider", "lnAiKeys"]);
      const ownKey = lnAiOn && lnAiProvider && lnAiProvider !== "server" && lnAiKeys[lnAiProvider];
      if (st.ok && !ownKey) await store.set({ lnAiProvider: "server", lnAiOn: true });
    } catch (_) { /* no AI on that server: the offline helpers stay */ }
    chrome.runtime.sendMessage({ type: "SYNC_NOW" }, () => { void chrome.runtime.lastError; });
    return j;
  }

  // Your notes stay on this computer; only the link to the account goes.
  async function logout() {
    const key = await myKey();
    if (key) api("/api/logout", { key, method: "POST" }).catch(() => {});
    await store.set({ lnSyncKey: "", lnSyncUser: "", lnSyncState: {} });
  }

  // Google: the sign-in runs in a tab; background.js picks the result up.
  const google = async (url) => chrome.tabs.create({ url: `${tidy(url) || await server()}/auth/google?from=ext` });
  const forgot = async (url) => chrome.tabs.create({ url: `${tidy(url) || await server()}/reset` });
  const signupInfo = (url) => api("/api/signup-info", { url });

  // ── Sharing ──
  const inbox = async () => (await api("/api/inbox", { key: await myKey() })).items || [];

  // A copy of the topic as it is now → a link anyone can read, and (to) a copy
  // in someone's inbox.
  async function shareTopic({ course, topicName, topic, to }) {
    return api("/api/share", { key: await myKey(), body: { course, topic: topicName, to: to || "", notes: { highlights: topic?.highlights || {}, notes: topic?.notes || {} } } });
  }

  // Takes a shared topic into your notes. → { course, topic }
  async function addShared(id, url) {
    const j = await api(`/api/share/${encodeURIComponent(id)}`, { url });
    const r = await new Promise((done) => chrome.runtime.sendMessage({ type: "IMPORT_TOPIC", course: j.course, topic: j.topic, from: j.from, notes: j.notes },
      (x) => { void chrome.runtime.lastError; done(x); }));
    if (!r?.ok) throw new Error(r?.reason || "Couldn't add them.");
    return r;
  }
  const shareIdIn = (text) => (text.match(/\/s\/([\w-]+)/) || text.match(/^([\w-]{6,})$/) || [])[1] || null;

  return { api, server, problem, enter, logout, google, forgot, signupInfo, inbox, shareTopic, addShared, shareIdIn };
})();
