// Q-notes — "a newer version is out".
//
// The download page (GitHub Pages) publishes version.json = { sha, time } on
// every push to main; each downloaded zip carries build.json with its own.
// A few times a day (and when the panel opens: CHECK_UPDATE) we compare them.
// No build.json (a copy taken straight from git): compare with when this copy
// was loaded instead. Result in lnUpdate = { available, time, sha, checkedAt }.
// Off: Settings (lnUpdateAlert = false).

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
  if (!(await filesReady())) return;
  const { lnUpdate } = await chrome.storage.local.get("lnUpdate");
  if (!lnUpdate?.ready) await chrome.storage.local.set({ lnUpdate: { ...(lnUpdate || {}), available: true, ready: true, checkedAt: Date.now() } });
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

export async function checkUpdate() {
  if (await filesReady()) {
    const { lnUpdate } = await chrome.storage.local.get("lnUpdate");
    const state = { ...(lnUpdate || {}), available: true, ready: true, checkedAt: Date.now() };
    await chrome.storage.local.set({ lnUpdate: state });
    return state;
  }
  const { lnUpdateAlert, lnLoadedAt = 0 } = await chrome.storage.local.get(["lnUpdateAlert", "lnLoadedAt"]);
  if (lnUpdateAlert === false) return null;
  let latest = null;
  try {
    const r = await fetch(`${DOWNLOAD_PAGE}version.json?t=${Date.now()}`, { cache: "no-store" });
    if (r.ok) latest = await r.json();
  } catch (_) { return null; }   // offline: try later
  if (!latest?.sha || !latest.time) return null;
  const mine = await own();
  const latestAt = Date.parse(latest.time) || 0;
  const available = mine?.sha
    ? mine.sha !== latest.sha && latestAt > (Date.parse(mine.time) || 0)
    : latestAt > lnLoadedAt + 60 * 1000;
  const state = { available, ready: false, sha: latest.sha, time: latest.time, checkedAt: Date.now() };
  await chrome.storage.local.set({ lnUpdate: state });
  return state;
}

// When this copy was loaded (install, or a reload after updating the folder).
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ lnLoadedAt: Date.now(), lnUpdate: { available: false } });
  chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 6 * 60 });
});
chrome.runtime.onStartup.addListener(() => chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 6 * 60 }));
chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) checkUpdate(); if (a.name === FILES_ALARM) filesCheck(); });
chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  // Start the files in the folder (Chrome's ↻ on chrome://extensions, from
  // the panel). Notes are kept; open reader tabs close.
  if (msg?.type === "RELOAD_EXTENSION") { reply({ ok: true }); setTimeout(() => chrome.runtime.reload(), 150); return; }
  if (msg?.type !== "CHECK_UPDATE") return;
  checkUpdate().then(reply, () => reply(null));
  return true;
});
