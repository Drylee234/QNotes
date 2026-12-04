// Q-notes — changes made on the phone, applied here.
//
// The phone only reads your notes (the extension's sync snapshot). What it can
// add goes to the server as a small "change" (server/app.py /api/changes) and
// is applied here after a sync, then deleted there; the next snapshot carries
// it back to the phone. For now: a new topic (made on the phone to file a PDF
// under it). Applying only ever adds an empty topic; it never moves, renames
// or deletes anything, and never switches the topic you're on.

import { handleAddTopics } from './bg_courses.js';

let lastCheck = 0;

export async function applyPhoneChanges(base, key, { soon = false } = {}) {
  if (soon && Date.now() - lastCheck < 2 * 60 * 1000) return;
  lastCheck = Date.now();
  const auth = { Authorization: `Bearer ${key}` };
  const list = await fetch(`${base}/api/changes`, { headers: auth }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  for (const ch of list?.items || []) {
    let done = true;
    if (ch.kind === "add_topic") {
      const { lazynotes } = await chrome.storage.local.get("lazynotes");
      const courses = lazynotes?.courses || {};
      // The course by name, ignoring case (the phone picked it from your list).
      const course = Object.keys(courses).find((c) => c.toLowerCase() === String(ch.course || "").toLowerCase());
      if (course) {
        const r = await handleAddTopics({ courseName: course, names: [ch.topic] }).catch(() => null);
        done = !!r?.ok;
      }
      // A course that's gone: nothing to add it to; drop the change.
    }
    if (done) await fetch(`${base}/api/changes/${encodeURIComponent(ch.id)}`, { method: "DELETE", headers: auth }).catch(() => {});
  }
}
