// Q-notes — changes made in the web app (the PC app, or the phone with
// editing on), applied here.
//
// The web app saves to the server, which applies each change to your notes
// there at once and keeps a copy for this extension (server/app.py
// /api/changes). After a sync they're applied here in the order they were
// made, then deleted there; until then the server re-applies them to every
// snapshot this extension sends, so a push never wipes them. Same steps as
// the server's, in shared/note-changes.js. Renames and deletes of courses and
// topics go through the extension's own handlers (they also follow the name
// in documents and the course/topic you're on).

import '../shared/note-changes.js';   // globalThis.LnChanges
import { handleAddTopics, handleRenameCourse, handleRenameTopic, handleDeleteTopic, handleDeleteCourse } from './bg_courses.js';
import { getLazyNotes, setLazyNotes, oneAtATime } from './bg_storage.js';
import { notifySidePanel } from './bg_sidepanel.js';

let lastCheck = 0;
const same = (a, b) => LnChanges.same(a, b);

export async function applyPhoneChanges(base, key, { soon = false } = {}) {
  if (soon && Date.now() - lastCheck < 2 * 60 * 1000) return;
  lastCheck = Date.now();
  const auth = { Authorization: `Bearer ${key}` };
  const list = await fetch(`${base}/api/changes`, { headers: auth }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  let changed = false;
  for (const ch of list?.items || []) {
    // ch.id is the queue's; the note's own id comes as noteId.
    const r = await oneAtATime(() => applyOne({ ...ch, id: ch.noteId })).catch(() => null);
    if (r === null) break;   // something went wrong: try the rest next time, in order
    changed = changed || r;
    await fetch(`${base}/api/changes/${encodeURIComponent(ch.id)}?v=2`, { method: "DELETE", headers: auth }).catch(() => {});
  }
  if (changed) notifySidePanel();
}

// → true if your notes changed, false if there was nothing to do.
async function applyOne(ch) {
  const data = await getLazyNotes();
  const courseKey = Object.keys(data.courses).find((c) => same(c, ch.course));
  const topicKey = courseKey && Object.keys(data.courses[courseKey].topics || {}).find((t) => same(t, ch.topic));
  switch (ch.kind) {
    case "add_topic":
      if (!courseKey) { if (!LnChanges.apply(data, ch)) return false; await setLazyNotes(data); return true; }
      return !!(await handleAddTopics({ courseName: courseKey, names: [ch.topic] }))?.added?.length;
    case "rename_course":
      return courseKey ? !!(await handleRenameCourse({ courseName: courseKey, newName: ch.to }))?.ok : false;
    case "rename_topic":
      return topicKey ? !!(await handleRenameTopic({ courseName: courseKey, topicName: topicKey, newName: ch.to }))?.ok : false;
    case "del_topic":
      return topicKey ? !!(await handleDeleteTopic({ courseName: courseKey, topicName: topicKey }))?.ok : false;
    case "del_course":
      return courseKey ? !!(await handleDeleteCourse({ courseName: courseKey }))?.ok : false;
    default:   // add_course, put_note, del_note
      if (!LnChanges.apply(data, ch)) return false;
      await setLazyNotes(data);
      return true;
  }
}
