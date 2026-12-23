// Q-notes — Google Drive folders (server/drive.py does the Google side).
//
// Add a Drive folder (Home › Google Drive › + Add a folder) and its files
// are LISTED in Q-notes, each marked as coming from Drive. Nothing is
// downloaded until you press Open on one: then it comes down once, is kept
// in the reader's own store (like a file opened from this computer) and
// opens in the Q-notes reader, filed under the folder's course.
//
// Checked every 15 min (chrome.alarms) and when the panel opens. Files that
// turn up after a folder was added are "new" until opened; a Chrome
// notification says so (lnDriveNotify, default on).
//
// Storage:
//   lnDrive        { setup, connected, email, folders: [{ id, name, course, sub, files: [...], error }], at, code, error }
//   lnDriveSeen    { fileId: 1 }       every file seen, so only later ones count as new
//   lnDriveNew     { fileId: folderId } new and not opened yet
//   lnDriveKnown   { folderId: 1 }     folders checked at least once
//   lnDriveNotify  false = no Chrome notification
// Messages: LN_DRIVE_CHECK, LN_DRIVE_OPEN {id}, LN_DRIVE_CONNECT, LN_DRIVE_DISCONNECT,
//           LN_DRIVE_ADD {link|id, course, sub}, LN_DRIVE_REMOVE {id}, LN_DRIVE_BROWSE {parent}

const HOME_SERVER = "https://lazy-notes-c07b.onrender.com";
const ALARM = "ln-drive-check";
const EVERY_MIN = 15;
const NOTE_ID = "ln-drive-new";
const READERS = {
  pdf:  { db: "lazynotes-pdfs",   page: "pdfreader.html" },
  pptx: { db: "lazynotes-slides", page: "pptxreader.html" },
  docx: { db: "lazynotes-docs",   page: "docxreader.html" },
  epub: { db: "lazynotes-books",  page: "epubreader.html" },
};

async function server() {
  const { lnSyncUrl, lnSyncKey } = await chrome.storage.local.get(["lnSyncUrl", "lnSyncKey"]);
  const base = String(lnSyncUrl || HOME_SERVER).trim().replace(/\/+$/, "");
  const key = String(lnSyncKey || "").trim();
  return key ? { base, auth: { Authorization: `Bearer ${key}` } } : null;
}

async function call(path, { method = "GET", body, timeout = 90000 } = {}) {
  const s = await server();
  if (!s) return { ok: false, code: "NOT_LOGGED_IN", reason: "Log in (Settings › Account & sync) to use Google Drive." };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(s.base + path, {
      method, signal: ctl.signal,
      headers: { ...s.auth, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) return { ok: false, code: "NOT_LOGGED_IN", reason: "You've been logged out. Log in again." };
    if (r.status === 404 && !j.code) return { ok: false, code: "SERVER_OLD", reason: "The server doesn't know Google Drive yet (it may still be updating)." };
    return { status: r.status, ...j };
  } catch (_) {
    return { ok: false, code: "UNREACHABLE", reason: "Couldn't reach the Q-notes server. Will try again." };
  } finally { clearTimeout(t); }
}

let checking = null;
let lastCheck = 0;

// Ask the server for every watched folder's files; work out what's new.
export function checkDrive({ force = false } = {}) {
  if (checking) return checking;
  if (!force && Date.now() - lastCheck < 60 * 1000) return chrome.storage.local.get("lnDrive").then((r) => r.lnDrive || null);
  checking = (async () => {
    lastCheck = Date.now();
    const info = await call("/api/drive");
    const st = await chrome.storage.local.get(["lnDrive", "lnDriveSeen", "lnDriveNew", "lnDriveKnown", "lnDriveNotify"]);
    const prev = st.lnDrive || {};
    if (!info.ok) {
      const next = { ...prev, code: info.code, error: info.reason, at: Date.now() };
      if (info.code === "NOT_LOGGED_IN") Object.assign(next, { connected: false, folders: [] });
      await chrome.storage.local.set({ lnDrive: next });
      return next;
    }
    const base = { setup: info.setup, connected: info.connected, email: info.email, at: Date.now(), code: null, error: null };
    if (!info.connected || !(info.folders || []).length) {
      const next = { ...base, folders: (info.folders || []).map((f) => ({ ...f, files: prevFiles(prev, f.id) })),
                     code: info.connected ? null : (info.folders || []).length ? "DRIVE_RECONNECT" : null };
      await chrome.storage.local.set({ lnDrive: next });
      return next;
    }
    const got = await call("/api/drive/files", { timeout: 120000 });
    if (!got.ok) {
      const next = { ...prev, ...base, connected: got.code !== "DRIVE_RECONNECT" && got.code !== "DRIVE_NOT_CONNECTED",
                     folders: (prev.folders?.length ? prev.folders : info.folders), code: got.code, error: got.reason };
      await chrome.storage.local.set({ lnDrive: next });
      return next;
    }
    const seen = { ...(st.lnDriveSeen || {}) };
    const fresh = { ...(st.lnDriveNew || {}) };
    const known = { ...(st.lnDriveKnown || {}) };
    const arrived = [];
    for (const folder of got.folders) {
      const firstLook = !known[folder.id];
      for (const f of folder.files || []) {
        if (seen[f.id]) continue;
        seen[f.id] = 1;
        if (!firstLook) { fresh[f.id] = folder.id; arrived.push({ ...f, folder }); }
      }
      if (!folder.error) known[folder.id] = 1;
    }
    // A file gone from Drive is no longer new.
    const live = new Set(got.folders.flatMap((f) => (f.files || []).map((x) => x.id)));
    Object.keys(fresh).forEach((id) => { if (!live.has(id)) delete fresh[id]; });
    const next = { ...base, folders: got.folders };
    await chrome.storage.local.set({ lnDrive: next, lnDriveSeen: seen, lnDriveNew: fresh, lnDriveKnown: known });
    if (arrived.length && st.lnDriveNotify !== false) notify(arrived);
    return next;
  })().finally(() => { checking = null; });
  return checking;
}

const prevFiles = (prev, id) => (prev.folders || []).find((f) => f.id === id)?.files || [];

function notify(arrived) {
  if (!chrome.notifications) return;
  const byFolder = new Map();
  arrived.forEach((f) => byFolder.set(f.folder.name, (byFolder.get(f.folder.name) || 0) + 1));
  const where = [...byFolder.entries()].map(([n, c]) => `${n}: ${c}`).join(", ");
  chrome.notifications.create(NOTE_ID, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
    title: arrived.length === 1 ? "New file in Google Drive" : `${arrived.length} new files in Google Drive`,
    message: arrived.length === 1 ? `${arrived[0].name} (${arrived[0].folder.name}). Click to open it.` : `${where}. They're listed on Q-notes' Home.`,
    priority: 0,
  }, () => void chrome.runtime.lastError);
  chrome.storage.local.set({ lnDriveNoteFile: arrived.length === 1 ? arrived[0].id : null });
}

chrome.notifications?.onClicked.addListener(async (id) => {
  if (id !== NOTE_ID) return;
  chrome.notifications.clear(id);
  const { lnDriveNoteFile } = await chrome.storage.local.get("lnDriveNoteFile");
  if (lnDriveNoteFile) openDriveFile(lnDriveNoteFile).catch(() => {});
});

// ── Opening a file: download once, keep it in the reader's store, open. ──
function readerDb(kind) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(READERS[kind].db, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function findFile(lnDrive, id) {
  for (const folder of lnDrive?.folders || []) {
    const f = (folder.files || []).find((x) => x.id === id);
    if (f) return { file: f, folder };
  }
  return null;
}

export async function openDriveFile(id) {
  const { lnDrive, lnDriveNew = {} } = await chrome.storage.local.get(["lnDrive", "lnDriveNew"]);
  const hit = findFile(lnDrive, id);
  if (!hit) return { ok: false, reason: "That file isn't in your Drive folders any more." };
  const { file, folder } = hit;
  const kind = READERS[file.kind] ? file.kind : "pdf";
  const localId = `drive-${file.id}`;
  const db = await readerDb(kind);
  const have = await new Promise((r) => { const g = db.transaction("files").objectStore("files").get(localId); g.onsuccess = () => r(g.result); g.onerror = () => r(null); });
  if (!have || have.driveModified !== file.modified) {
    const s = await server();
    if (!s) { db.close(); return { ok: false, reason: "Log in (Settings › Account & sync) to open Drive files." }; }
    let r;
    try { r = await fetch(`${s.base}/api/drive/file/${encodeURIComponent(file.id)}`, { headers: s.auth }); }
    catch (_) { db.close(); return { ok: false, reason: "Couldn't reach the Q-notes server. Try again." }; }
    if (!r.ok) { db.close(); const j = await r.json().catch(() => ({})); return { ok: false, code: j.code, reason: j.reason || "Couldn't get that file from Drive." }; }
    const blob = await r.blob();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").put({ id: localId, name: file.name, size: blob.size, data: blob, openedAt: Date.now(),
                                    drive: { id: file.id, folder: folder.id }, driveModified: file.modified });
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
  }
  db.close();
  if (lnDriveNew[file.id]) { delete lnDriveNew[file.id]; await chrome.storage.local.set({ lnDriveNew }); }
  const q = `local=${encodeURIComponent(localId)}${folder.course ? `&course=${encodeURIComponent(folder.course)}` : ""}`;
  await chrome.tabs.create({ url: chrome.runtime.getURL(`${READERS[kind].page}?${q}`) });
  return { ok: true, cached: !!have && have.driveModified === file.modified };
}

// ── Messages from Home ──
chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  const t = msg?.type;
  if (!t || !t.startsWith("LN_DRIVE_")) return;
  const done = (p) => p.then(reply, (e) => reply({ ok: false, reason: String(e?.message || e) }));
  if (t === "LN_DRIVE_CHECK") done(checkDrive({ force: !!msg.force }));
  else if (t === "LN_DRIVE_OPEN") done(openDriveFile(msg.id));
  else if (t === "LN_DRIVE_CONNECT") done((async () => {
    const j = await call("/api/drive/connect", { method: "POST" });
    if (j.ok && j.url) await chrome.tabs.create({ url: j.url });
    return j;
  })());
  else if (t === "LN_DRIVE_DISCONNECT") done(call("/api/drive/disconnect", { method: "POST" }).then(() => checkDrive({ force: true })));
  else if (t === "LN_DRIVE_ADD") done((async () => {
    const j = await call("/api/drive/folders", { method: "POST", body: { link: msg.link, id: msg.id, course: msg.course, sub: msg.sub } });
    if (j.ok) await checkDrive({ force: true });
    return j;
  })());
  else if (t === "LN_DRIVE_REMOVE") done((async () => {
    const j = await call(`/api/drive/folders/${encodeURIComponent(msg.id)}`, { method: "DELETE" });
    const { lnDriveKnown = {} } = await chrome.storage.local.get("lnDriveKnown");
    delete lnDriveKnown[msg.id];
    await chrome.storage.local.set({ lnDriveKnown });
    await checkDrive({ force: true });
    return j;
  })());
  else if (t === "LN_DRIVE_BROWSE") done(call(`/api/drive/browse?parent=${encodeURIComponent(msg.parent || "root")}`));
  else return;
  return true;
});

// ── Every 15 min ──
const arm = () => chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: EVERY_MIN });
chrome.runtime.onInstalled.addListener(arm);
chrome.runtime.onStartup.addListener(arm);
chrome.alarms.get(ALARM, (a) => { if (!a) arm(); });
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== ALARM) return;
  const { lnDrive, lnSyncKey } = await chrome.storage.local.get(["lnDrive", "lnSyncKey"]);
  if (lnSyncKey && lnDrive?.connected && lnDrive.folders?.length) checkDrive({ force: true });
});

// The "Google Drive connected" tab (/auth/done#drive=1): close it, look again.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  const url = info.url || "";
  if (!url.includes("/auth/done#") || !/[#&]drive=1/.test(url)) return;
  const { lnSyncUrl = HOME_SERVER } = await chrome.storage.local.get("lnSyncUrl");
  if (!url.startsWith(String(lnSyncUrl).replace(/\/+$/, "") + "/auth/done#")) return;
  const q = new URLSearchParams(url.split("#")[1] || "");
  await checkDrive({ force: true });
  if (!q.get("error")) setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 1500);
});

// Signed in or out (or as someone else): forget the old list, look again.
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== "local" || !c.lnSyncKey || c.lnSyncKey.newValue === c.lnSyncKey.oldValue) return;
  chrome.storage.local.set({ lnDrive: {} }).then(() => { if (c.lnSyncKey.newValue) checkDrive({ force: true }); });
});
