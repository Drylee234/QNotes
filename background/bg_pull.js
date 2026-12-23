// Q-notes — bring your notes down from your account.
//
// Sync used to only send. A copy of Q-notes that starts empty (a new computer,
// or the extension's folder moved: Chrome then treats it as a new extension
// with empty storage) logged in and stayed empty, and the first course made
// there replaced the account's newest copy with an almost empty one.
//
// So the first sync after logging in reads the account's notes and adds what
// isn't here, and nothing is sent until that has worked. Only adds: a note
// that's already here (same id, in any topic) is left exactly as it is.
//
// lnSyncLinked = "<server>|<user>": the account this copy already did that for.

import '../shared/note-changes.js';   // globalThis.LnChanges
import { oneAtATime, getLazyNotes, setLazyNotes } from './bg_storage.js';
import { notifySidePanel } from './bg_sidepanel.js';

const has = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
const findKey = (o, name) => (has(o, name) ? name : Object.keys(o || {}).find((k) => LnChanges.same(k, name)));
const BOXES = ["highlights", "notes"];

const linkId = async (cfg) => {
  const { lnSyncUser } = await chrome.storage.local.get("lnSyncUser");
  return `${cfg.url}|${lnSyncUser || "key"}`;
};

export async function needsPull(cfg) {
  const { lazynotes, lnSyncLinked, lnSyncState } = await chrome.storage.local.get(["lazynotes", "lnSyncLinked", "lnSyncState"]);
  if (!lazynotes) return true;   // never had a note here
  if (lnSyncLinked) return lnSyncLinked !== (await linkId(cfg));
  // Synced fine before this existed: it's this account's own copy already.
  if (lnSyncState?.lastOkAt) { await markLinked(cfg); return false; }
  return true;
}
async function markLinked(cfg) {
  await chrome.storage.local.set({ lnSyncLinked: await linkId(cfg) });
}

// Adds to `mine` what only `theirs` has. → how many notes, topics and courses.
export function addMissing(mine, theirs) {
  mine.courses = mine.courses || {};
  const ids = new Set();
  for (const c of Object.values(mine.courses)) for (const t of Object.values(c?.topics || {})) for (const b of BOXES) Object.keys(t?.[b] || {}).forEach((id) => ids.add(id));
  const added = { notes: 0, topics: 0, courses: 0 };
  for (const [cName, c] of Object.entries(theirs?.courses || {})) {
    let ck = findKey(mine.courses, cName);
    if (!ck) { ck = cName; mine.courses[ck] = { ...c, topics: {} }; added.courses++; }
    const topics = mine.courses[ck].topics = mine.courses[ck].topics || {};
    for (const [tName, t] of Object.entries(c?.topics || {})) {
      const all = BOXES.flatMap((b) => Object.keys(t?.[b] || {}));
      const fresh = all.filter((id) => !ids.has(id));
      let tk = findKey(topics, tName);
      if (!tk) {
        if (all.length && !fresh.length) continue;   // renamed here: its notes are in another topic
        tk = tName;
        topics[tk] = { ...t, highlights: {}, notes: {} };
        added.topics++;
      }
      for (const b of BOXES) {
        topics[tk][b] = topics[tk][b] || {};
        for (const [id, n] of Object.entries(t?.[b] || {})) if (!ids.has(id)) { topics[tk][b][id] = n; added.notes++; }
      }
      fresh.forEach((id) => ids.add(id));
    }
  }
  return added;
}

// → { ok, status?, added? }. Never writes unless the server really answered.
export async function pullNotes(cfg, fetchWithTimeout) {
  let res, snap = null;
  try {
    res = await fetchWithTimeout(`${cfg.url}/api/snapshot`, { headers: { Authorization: `Bearer ${cfg.key}` }, cache: "no-store" }, 60000);
    if (res.ok) snap = await res.json();
  } catch (_) { return { ok: false, status: 0 }; }
  if (!res.ok && res.status !== 404) return { ok: false, status: res.status };   // 404: nothing saved yet

  // Logged out or into another account meanwhile: these notes aren't for here.
  const { lnSyncKey } = await chrome.storage.local.get("lnSyncKey");
  if (String(lnSyncKey || "").trim() !== cfg.key) return { ok: false, status: 0 };

  let added = { notes: 0, topics: 0, courses: 0 };
  if (snap?.data?.lazynotes) {
    await oneAtATime(async () => {
      const mine = await getLazyNotes();
      added = addMissing(mine, snap.data.lazynotes);
      if (added.notes || added.topics || added.courses) await setLazyNotes(mine);
      const { lnDocs = {} } = await chrome.storage.local.get("lnDocs");
      const theirDocs = snap.data.lnDocs || {};
      if (Object.keys(theirDocs).some((k) => !has(lnDocs, k))) await chrome.storage.local.set({ lnDocs: { ...theirDocs, ...lnDocs } });
    });
  }
  await markLinked(cfg);
  if (added.notes || added.topics || added.courses) notifySidePanel();
  return { ok: true, added };
}
