// Q-notes — "a newer version is out" and the updater's new files.
//
// The notice compares version numbers (manifest.json: running / in the folder /
// on GitHub main), see checkUpdate. build.json = { sha, time } (written by the
// updater and put in the download zip) says which exact commit the folder holds;
// it drives the quiet reload, which also starts small fixes without a notice.
// Result in lnUpdate = { available, ready, version, running, latest, updater,
// stuck, checkedAt }. Off: Settings (lnUpdateAlert = false).

export const DOWNLOAD_PAGE = "https://drylee234.github.io/Lazy-Notes/";
const ALARM = "ln-update-check";

async function own() {
  try {
    const r = await fetch(chrome.runtime.getURL("build.json"), { cache: "no-store" });
    if (r.ok) return await r.json();
  } catch (_) {}
  return null;
}

// The version running now, kept for this run only (session storage empties
// when the extension reloads). Chrome reads an unpacked extension's files
// from disk as they are, so build.json on disk changing while this is unchanged
// means: the new files are in the folder, a reload will start them.
async function loadedBuild() {
  const { lnLoadedBuild } = await chrome.storage.session.get("lnLoadedBuild");
  if (lnLoadedBuild !== undefined) return lnLoadedBuild;
  const b = await own();
  await chrome.storage.session.set({ lnLoadedBuild: b?.sha || "" });
  return b?.sha || "";
}
loadedBuild();

// New files already in the folder, not running yet? (A git copy starts with
// no build.json: then the updater's first one counts if its version is newer
// than when this copy was loaded.)
export async function filesReady() {
  const diskMan = await fileJson("manifest.json");
  if (newer(diskMan?.version, chrome.runtime.getManifest().version)) return true;
  const [running, disk] = await Promise.all([loadedBuild(), own()]);
  if (!disk?.sha) return false;
  if (running) return disk.sha !== running;
  const { lnLoadedAt = 0 } = await chrome.storage.local.get("lnLoadedAt");
  return (Date.parse(disk.time) || 0) > lnLoadedAt;
}

// The updater (updater/update.ps1, run by Windows every 3 hours) puts new
// files in the folder. Notice them soon (a cheap look at our own build.json)
// and start them by ourselves when it can't disturb anything: you've been away
// 10 min (or the screen is locked) and no Q-notes page is open (reader, panel,
// All notes, a page's panel). Otherwise the panel's notice offers Reload, and
// Chrome starts them anyway the next time it opens. Off: lnUpdateAutoReload.
const FILES_ALARM = "ln-update-files";
const AWAY_SECONDS = 10 * 60;
async function filesCheck() {
  await checkUpdate({ online: false });   // a new version in the folder → "ready" notice
  if (!(await filesReady())) return;
  if (await quietMoment()) {
    await chrome.storage.local.set({ lnQuietReload: true });   // no tour tab for this one
    chrome.runtime.reload();
  }
}
export async function quietMoment() {
  const { lnUpdateAutoReload } = await chrome.storage.local.get("lnUpdateAutoReload");
  if (lnUpdateAutoReload === false || !chrome.idle || !chrome.runtime.getContexts) return false;
  if ((await chrome.idle.queryState(AWAY_SECONDS)) === "active") return false;
  const open = await chrome.runtime.getContexts({});
  return !open.some((c) => c.contextType !== "BACKGROUND");
}
function startFilesWatch() {
  chrome.alarms.create(FILES_ALARM, { delayInMinutes: 1, periodInMinutes: 15 });
}
startFilesWatch();
if (chrome.idle) {
  chrome.idle.setDetectionInterval(AWAY_SECONDS);
  chrome.idle.onStateChanged.addListener((s) => { if (s !== "active") filesCheck(); });
}

// ---- the notice: keyed on the version number -----------------------------
// Each new feature bumps "version" in manifest.json (docs/handoff rule), so
// the notice comes once per feature, not on every small push. Three versions:
//   running  what Chrome started (chrome.runtime.getManifest()),
//   disk     manifest.json in the folder now (the updater may have replaced it),
//   latest   manifest.json on GitHub main.
// disk > running → "ready, reload"; latest > running → "out". Off: lnUpdateAlert.
const LATEST_MANIFEST = "https://raw.githubusercontent.com/Drylee234/QNotes/main/manifest.json";
export const GET_PAGE = DOWNLOAD_PAGE + "get.html";

export function newer(a, b) {   // "4.10" > "4.9" > "4.1.2" > "4.1"
  const x = String(a || "0").split(".").map(Number), y = String(b || "0").split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return false;
}
async function fileJson(path) {
  try {
    const r = await fetch(chrome.runtime.getURL(path), { cache: "no-store" });
    if (r.ok) return await r.json();
  } catch (_) {}
  return null;
}
async function latestVersion() {
  try {
    const r = await fetch(`${LATEST_MANIFEST}?t=${Date.now()}`, { cache: "no-store" });
    if (r.ok) return (await r.json()).version || null;
  } catch (_) {}
  return null;   // offline: keep what we knew
}

export async function checkUpdate({ online = true } = {}) {
  const { lnUpdateAlert, lnUpdate: old } = await chrome.storage.local.get(["lnUpdateAlert", "lnUpdate"]);
  const running = chrome.runtime.getManifest().version;
  const [diskMan, build, status] = await Promise.all([fileJson("manifest.json"), own(), fileJson("update-status.json")]);
  const disk = diskMan?.version || running;
  let latest = old?.latest && newer(old.latest, running) ? old.latest : null;
  if (online && lnUpdateAlert !== false) latest = (await latestVersion()) || latest;
  const ready = newer(disk, running);
  const out = !!latest && newer(latest, running) && newer(latest, disk);
  const state = {
    available: ready || out,
    ready,
    version: ready ? disk : out ? latest : null,
    running, latest,
    updater: !!build,                              // the updater has run in this folder
    stuck: status && status.ok === false ? status : null,
    checkedAt: Date.now(),
  };
  await chrome.storage.local.set({ lnUpdate: state });
  if (lnUpdateAlert !== false) notify(state);
  return state;
}

// A Chrome notification, once per version, so it's seen without the panel.
// When the updater is on, only for "ready" (the files come by themselves).
const NOTE_ID = "ln-update";
async function notify(u) {
  if (!chrome.notifications || !u.available) return;
  if (!u.ready && u.updater && !u.stuck) return;
  const key = `${u.version}:${u.ready ? "ready" : "out"}`;
  const { lnUpdateNotified } = await chrome.storage.local.get("lnUpdateNotified");
  if (lnUpdateNotified === key) return;
  await chrome.storage.local.set({ lnUpdateNotified: key });
  chrome.notifications.create(NOTE_ID, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
    title: u.ready ? `Q-notes ${u.version} is ready` : `Q-notes ${u.version} is out`,
    message: u.ready ? "Click to start it (your notes stay; open documents close)." : "Click to get it.",
    priority: 1,
  }, () => void chrome.runtime.lastError);
}
chrome.notifications?.onClicked.addListener(async (id) => {
  if (id !== NOTE_ID) return;
  chrome.notifications.clear(id);
  const { lnUpdate } = await chrome.storage.local.get("lnUpdate");
  if (lnUpdate?.ready) chrome.runtime.reload();
  else chrome.tabs.create({ url: GET_PAGE });
});

// When this copy was loaded (install, or a reload after updating the folder).
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ lnLoadedAt: Date.now(), lnUpdate: { available: false } });
  chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 3 * 60 });
});
chrome.runtime.onStartup.addListener(() => chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 3 * 60 }));
chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) checkUpdate(); if (a.name === FILES_ALARM) filesCheck(); });
chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  // Start the files in the folder (Chrome's ↻ on chrome://extensions, from
  // the panel). Notes are kept; open reader tabs close.
  if (msg?.type === "RELOAD_EXTENSION") { reply({ ok: true }); setTimeout(() => chrome.runtime.reload(), 150); return; }
  if (msg?.type !== "CHECK_UPDATE") return;
  checkUpdate().then(reply, () => reply(null));
  return true;
});
