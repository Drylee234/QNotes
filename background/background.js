// Q-notes — Background Service Worker (thin entry point)

import './bg_diag.js';
import { togglePanelFor } from './bg_sidepanel.js';
import './bg_storage.js';
import './bg_validators.js';
import './bg_highlights.js';
import './bg_courses.js';
import './bg_context_menus.js';
import './bg_messaging.js';
import './bg_sidepanel.js';
import './bg_pptx.js';
import './bg_sync.js';
import './bg_arrange.js';
import './bg_update.js';
import './bg_tidy.js';
import './bg_ai.js';
import './bg_drive.js';

import { refreshCourseContextMenuItems } from './bg_context_menus.js';
import { ensureContentScripts } from './bg_messaging.js';
import { restoreBadge } from './bg_highlights.js';

// Our readers (PDF / slides / Word) have the Notes panel built in, so Chrome's
// own side panel is switched off there (lnReaderNativePanel = true keeps it)
// and the toolbar button toggles the built-in one. Everywhere else the button
// opens Chrome's side panel as before.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });

const READER_RE = new RegExp("^" + chrome.runtime.getURL("").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(pdf|pptx|docx|epub)reader\\.html");
const isReader = (url) => READER_RE.test(url || "");

// New tab pages: Chrome's own side panel (the full panel with Home, to pick
// a document) — the owner's choice; every other page uses ours.
// Edge: edge://newtab, which shows Microsoft's ntp.msn.com page (no extension
// scripts run there either).
const isNewTab = (url) => /^(chrome|edge):\/\/(newtab|new-tab-page)\b/i.test(url || "") ||
  /^chrome-search:\/\/local-ntp/i.test(url || "") || /^https:\/\/ntp\.msn\.com\/edge\/ntp/i.test(url || "");
function enableOnNewTab(tabId, url) {
  if (isNewTab(url)) { chrome.sidePanel.setOptions({ tabId, path: "sidepanel.html", enabled: true }).catch(() => {}); return; }
  // Left the new tab page for a normal page: Chrome's panel goes (ours takes over).
  if (url && !isReader(url)) chrome.storage.local.get("lnPagePanelOwn", (r) => {
    if (r?.lnPagePanelOwn !== false) chrome.sidePanel.setOptions({ tabId, enabled: false }).catch(() => {});
  });
}
chrome.tabs.onUpdated.addListener((tabId, _i, tab) => enableOnNewTab(tabId, tab.url || tab.pendingUrl));
chrome.tabs.onCreated.addListener((tab) => enableOnNewTab(tab.id, tab.pendingUrl || tab.url));

// "Start Q-notes on" (Settings, lnStartPage): "now" (default) = as below;
// "main" = the main page (courses.html) in a tab; "home" = the panel on Home
// (shared/start-page.js picks the view); "last" = the main page if you were
// there last (lnLastPlace), else the panel. Kept in memory: chrome.sidePanel.open
// only works straight inside the click. Alt+Shift+L always opens the panel.
const start = { page: "now", last: "" };
chrome.storage.local.get(["lnStartPage", "lnLastPlace"], (r) => { start.page = r?.lnStartPage || "now"; start.last = r?.lnLastPlace || ""; });
chrome.storage.onChanged.addListener((c, a) => {
  if (a !== "local") return;
  if (c.lnStartPage) start.page = c.lnStartPage.newValue || "now";
  if (c.lnLastPlace) start.last = c.lnLastPlace.newValue || "";
});
const MAIN_URL = chrome.runtime.getURL("courses.html");
const ALL_NOTES_RE = new RegExp("^" + chrome.runtime.getURL("").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(courses|topics|display)\\.html");
// The main page: the tab it's already in (this window first), or a new one
// (a blank new tab becomes it).
function openMainPage(tab) {
  chrome.tabs.query({ url: MAIN_URL + "*" }, (found) => {
    const t = (found || []).find((x) => x.windowId === tab?.windowId) || (found || [])[0];
    if (t) { chrome.tabs.update(t.id, { active: true }); chrome.windows.update(t.windowId, { focused: true }).catch?.(() => {}); return; }
    if (tab && isNewTab(tab.url || tab.pendingUrl)) chrome.tabs.update(tab.id, { url: MAIN_URL });
    else chrome.tabs.create({ url: MAIN_URL, windowId: tab?.windowId, index: tab?.index != null ? tab.index + 1 : undefined });
  });
}

function onToolbarClick(tab) {
  const wantsMain = start.page === "main" || (start.page === "last" && start.last === "main");
  if (wantsMain && !isReader(tab.url) && !ALL_NOTES_RE.test(tab.url || "")) { openMainPage(tab); return; }
  if (isNewTab(tab.url || tab.pendingUrl)) {
    enableOnNewTab(tab.id, tab.url || tab.pendingUrl);
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});   // inside the click: allowed
    return;
  }
  if (isReader(tab.url)) {
    chrome.tabs.sendMessage(tab.id, { type: "LN_TOGGLE_PANEL" }, () => void chrome.runtime.lastError);
  } else {
    togglePanelFor(tab);   // ours on the page (or in a small window on pages that can't hold it)
  }
}
chrome.action.onClicked.addListener(onToolbarClick);
globalThis.lnToolbarClick = onToolbarClick;   // for tests (the button can't be clicked from a script)

// Chrome's own side panel: off everywhere while our own panel is in use
// (lnPagePanelOwn, default on). Readers can keep it with lnReaderNativePanel.
function applyGlobalPanel() {
  chrome.storage.local.get("lnPagePanelOwn", (r) => {
    chrome.sidePanel.setOptions({ enabled: r?.lnPagePanelOwn === false }).catch(() => {});
  });
}
applyGlobalPanel();
chrome.runtime.onInstalled.addListener(applyGlobalPanel);
chrome.runtime.onStartup.addListener(applyGlobalPanel);
chrome.storage.onChanged.addListener((c, a) => { if (a === "local" && "lnPagePanelOwn" in c) applyGlobalPanel(); });

function syncReaderPanel(tabId, url) {
  if (!isReader(url)) return;   // other tabs follow the global setting above
  chrome.storage.local.get(["lnReaderNativePanel", "lnPagePanelOwn"], (r) => {
    const keep = r?.lnReaderNativePanel === true || r?.lnPagePanelOwn === false;
    chrome.sidePanel.setOptions({ tabId, enabled: keep }).catch(() => {});
    if (!keep) chrome.sidePanel.close?.({ tabId })?.catch?.(() => {});   // already open: shut it
  });
}
chrome.tabs.onUpdated.addListener((tabId, _info, tab) => syncReaderPanel(tabId, tab.url || tab.pendingUrl));
chrome.tabs.onActivated.addListener(({ tabId }) => chrome.tabs.get(tabId, (t) => { if (t) syncReaderPanel(tabId, t.url); }));

// A reader says it's open (on load and whenever it gets focus): make sure
// Chrome's panel is off for it, whatever the tab events did.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === "READER_READY" && sender.tab?.id != null) syncReaderPanel(sender.tab.id, sender.tab.url);
});

// A reader asks for its window to go full screen (the API needs no click).
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "READER_FULLSCREEN" || sender.tab?.windowId == null) return;
  chrome.windows.get(sender.tab.windowId, (w) => {
    if (chrome.runtime.lastError || !w || w.type !== "normal" || w.state === "fullscreen") return;
    chrome.windows.update(w.id, { state: "fullscreen" }, () => void chrome.runtime.lastError);
  });
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  // The How-to-use tour, each time the extension is installed, reloaded or
  // updated (Settings: "Show the How-to-use tour…", lnTourOnReload).
  if (reason === "install" || reason === "update") {
    chrome.storage.local.get(["lnTourOnReload", "lnQuietReload"], (r) => {
      // Started by itself after the updater brought new files: no tour.
      if (r?.lnQuietReload) { chrome.storage.local.remove("lnQuietReload"); return; }
      if (r?.lnTourOnReload === false) return;
      chrome.tabs.create({ url: chrome.runtime.getURL("tour.html") }).catch?.(() => {});
    });
  }
  refreshCourseContextMenuItems();
  ensureContentScripts();  // tabs opened before install/reload
  restoreBadge();
});

chrome.runtime.onStartup.addListener(() => {
  refreshCourseContextMenuItems();
  restoreBadge();
});


// Someone given Q-notes shouldn't have to find a server: the owner's one
// is filled in (once; changing it in Settings › Account & sync › Advanced
// sticks). They only log in or create an account.
const HOME_SERVER = "https://lazy-notes-c07b.onrender.com";
chrome.storage.local.get(["lnSyncUrl", "lnServerDefaulted"], (r) => {
  if (r?.lnServerDefaulted) return;
  chrome.storage.local.set({ lnServerDefaulted: true, ...(r?.lnSyncUrl ? {} : { lnSyncUrl: HOME_SERVER }) });
});


// "Continue with Google" (Settings › Account & sync): the server finishes at
// <server>/auth/done#token=…&user=…; take the token from the address, keep it
// like a password login, close the tab, and switch the AI on through the
// account (unless you use your own AI key).
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  const url = info.url || "";
  if (!url.includes("/auth/done#")) return;
  const { lnSyncUrl = HOME_SERVER } = await chrome.storage.local.get("lnSyncUrl");
  const base = String(lnSyncUrl).replace(/\/+$/, "");
  if (!url.startsWith(base + "/auth/done#")) return;
  const q = new URLSearchParams(url.split("#")[1] || "");
  if (q.get("from") !== "ext" || !q.get("token")) return;   // errors stay on screen; phone sign-ins aren't ours
  await chrome.storage.local.set({ lnSyncUrl: base, lnSyncKey: q.get("token"), lnSyncUser: q.get("user"), lnSyncState: {} });
  setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 1500);
  try {
    const r = await fetch(`${base}/api/ai/status`, { headers: { Authorization: `Bearer ${q.get("token")}` } });
    const st = await r.json().catch(() => ({}));
    const { lnAiOn, lnAiProvider, lnAiKeys = {} } = await chrome.storage.local.get(["lnAiOn", "lnAiProvider", "lnAiKeys"]);
    const ownKey = lnAiOn && lnAiProvider && lnAiProvider !== "server" && lnAiKeys[lnAiProvider];
    if (r.ok && st.ok && !ownKey) await chrome.storage.local.set({ lnAiProvider: "server", lnAiOn: true });
  } catch (_) { /* the offline helpers stay */ }
  chrome.runtime.sendMessage({ type: "SYNC_NOW" }).catch(() => {});
});


// Autocorrect used to be one Off / Mild / Strong / Toxic slider; now each fix
// is its own switch. Turn the old level into those switches, once.
chrome.storage.local.get(["lnAcMigrated", "lnAutocorrectLevel", "lnAutocorrect"], (r) => {
  if (r?.lnAcMigrated) return;
  const lvl = typeof r?.lnAutocorrectLevel === "number" ? r.lnAutocorrectLevel : r?.lnAutocorrect === false ? 0 : 1;
  const set = { lnAcMigrated: true };
  if (lvl === 0) ["lnAcTypos", "lnAcCaps", "lnAcAllCaps", "lnAcApos", "lnAcRepeats", "lnAcSplit", "lnAcLearned", "lnPunctFix"].forEach((k) => { set[k] = false; });
  if (lvl >= 2) Object.assign(set, { lnAcGuess: true, lnAcSentence: true });
  if (lvl >= 3) set.lnAcBolder = true;
  chrome.storage.local.set(set);
});
