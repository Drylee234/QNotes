// Q-notes — Course + Topic Workflow Handlers

import '../shared/read-log.js';   // globalThis.LnReadLog
import {
  storageGet, storageSet, createCourse, createTopic,
  deleteCourse, deleteTopic, deleteHighlight
} from './bg_storage.js';
import { validateCourse, validateTopic } from './bg_validators.js';
import { refreshCourseContextMenuItems } from './bg_context_menus.js';
import { broadcastToAllTabs } from './bg_messaging.js';
import { setHighlighterActive } from './bg_highlights.js';
import { requestSidePanel } from './bg_sidepanel.js';

// "BME213 (Physiology)" and "bme213 (physiology) " are the same course: a
// new course or topic whose name differs only in capitals or spaces from one
// you already have uses that one (so notes don't split across two).
const sameName = (a, b) => String(a || "").replace(/\s+/g, " ").trim().toLowerCase() ===
  String(b || "").replace(/\s+/g, " ").trim().toLowerCase();

export async function handleCreateCourse(message) {
  const { level, semester, details } = message;
  const { lazynotes } = await storageGet("lazynotes");
  const existing = Object.keys(lazynotes?.courses || {}).find((k) => sameName(k, message.name));
  const name = existing ?? String(message.name || "").trim();
  if (existing) {
    // Already there: open it instead of starting a second, empty copy.
    await handleCourseSelection(existing);
    await requestSidePanel({ type: "SHOW_CREATE_TOPIC", courseName: existing }, null);
    return;
  }

  const result = validateCourse(name, level, semester);
  if (!result.valid) {
    console.warn("LazyNotes [Background]: rejected course ->", result.reason);
    return;
  }

  await createCourse(name, level, semester, details);

  await storageSet({
    activeCourse:       name,
    activeTopic:        null,
    lastCourseDefaults: { level, semester }
  });

  await refreshCourseContextMenuItems();

  broadcastToAllTabs({
    type:         "ACTIVE_COURSE_CHANGED",
    activeCourse: name,
    activeTopic:  null
  });

  // Immediately prompt the user to create a topic for the new course. The
  // panel is open (the course form lives there), so no need to open it.
  await requestSidePanel({ type: "SHOW_CREATE_TOPIC", courseName: name }, null);
}

export async function handleCreateTopic(message) {
  const { courseName } = message;
  const { lazynotes } = await storageGet("lazynotes");
  const existing = Object.keys(lazynotes?.courses?.[courseName]?.topics || {}).find((k) => sameName(k, message.name));
  if (existing) { await handleTopicSelection(courseName, existing); return; }
  const name = String(message.name || "").trim();

  const result = await validateTopic(courseName, name);
  if (!result.valid) {
    console.warn("LazyNotes [Background]: rejected topic ->", result.reason);
    return;
  }

  await createTopic(courseName, name);

  chrome.runtime.sendMessage(
    { type: "TOPIC_CREATED", courseName, topicName: name },
    () => { if (chrome.runtime.lastError) { /* side panel not open */ } }
  );

  // A new topic is where you're about to take notes: select it and switch
  // the highlighter on, same as clicking it. (Also rebuilds the menu.)
  await handleTopicSelection(courseName, name);
}

export async function handleCourseSelection(courseName) {
  await storageSet({
    activeCourse: courseName,
    activeTopic:  null
  });

  await refreshCourseContextMenuItems();

  broadcastToAllTabs({
    type:         "ACTIVE_COURSE_CHANGED",
    activeCourse: courseName,
    activeTopic:  null
  });
}

export async function handleTopicSelection(courseName, topicName) {
  await storageSet({
    activeCourse: courseName,
    activeTopic:  topicName
  });

  await setHighlighterActive(true);
}

// ---------------------------------------------------------------------------
// Deletes
// ---------------------------------------------------------------------------

// If the course/topic being deleted is the active one, clear it and turn the
// highlighter off so content scripts stop offering a target that's gone.
async function clearActiveIfDeleted(courseName, topicName) {
  const { activeCourse = null, activeTopic = null, highlighterActive = false } =
    await storageGet(["activeCourse", "activeTopic", "highlighterActive"]);

  if (activeCourse !== courseName) return;

  const courseGone = topicName === null;
  const topicGone  = !courseGone && activeTopic === topicName;
  if (!courseGone && !topicGone) return;

  if (highlighterActive) await setHighlighterActive(false);

  await storageSet(courseGone
    ? { activeCourse: null, activeTopic: null }
    : { activeTopic: null });

  broadcastToAllTabs({
    type:         "ACTIVE_COURSE_CHANGED",
    activeCourse: courseGone ? null : courseName,
    activeTopic:  null
  });
}

export async function handleDeleteCourse({ courseName }) {
  if (!courseName) return { ok: false, reason: "Missing course." };

  await deleteCourse(courseName);
  await clearActiveIfDeleted(courseName, null);
  await refreshCourseContextMenuItems();
  return { ok: true };
}

export async function handleDeleteTopic({ courseName, topicName }) {
  if (!courseName || !topicName) return { ok: false, reason: "Missing course or topic." };

  const result = await deleteTopic(courseName, topicName);
  if (result === null) return { ok: false, reason: "Course not found." };

  await clearActiveIfDeleted(courseName, topicName);
  await refreshCourseContextMenuItems();
  return { ok: true };
}

export async function handleDeleteHighlight({ id, courseName, topicName }) {
  if (!id || !courseName || !topicName) return { ok: false, reason: "Missing note." };

  const result = await deleteHighlight(id, courseName, topicName);
  return result === null ? { ok: false, reason: "Topic not found." } : { ok: true };
}

// ---------------------------------------------------------------------------
// Renames
// ---------------------------------------------------------------------------
// Same notes, new name: keeps the order of the list, and follows the name
// everywhere it's remembered (the active course/topic, saved documents).

const tidyName = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

function renameKey(obj, from, to) {
  const out = {};
  Object.keys(obj).forEach((k) => { out[k === from ? to : k] = obj[k]; });
  return out;
}

export async function handleRenameCourse({ courseName, newName }) {
  const name = tidyName(newName);
  const { lazynotes } = await storageGet("lazynotes");
  const courses = lazynotes?.courses || {};
  if (!courseName || !courses[courseName]) return { ok: false, reason: "Course not found." };
  if (!name) return { ok: false, reason: "The name can't be empty." };
  if (name.length > 80) return { ok: false, reason: "That name is too long." };
  if (name === courseName) return { ok: true };
  if (Object.keys(courses).some((k) => k !== courseName && sameName(k, name))) {
    return { ok: false, reason: `You already have a course called "${name}".` };
  }

  lazynotes.courses = renameKey(courses, courseName, name);
  const { activeCourse = null, lnDocs = {} } = await storageGet(["activeCourse", "lnDocs"]);
  Object.values(lnDocs).forEach((d) => { if (d?.course === courseName) d.course = name; });
  await LnReadLog.change((log) => Object.values(log).forEach((d) => { if (d?.course === courseName) d.course = name; }));
  await storageSet({
    lazynotes,
    lnDocs,
    ...(activeCourse === courseName ? { activeCourse: name } : {})
  });
  await refreshCourseContextMenuItems();
  if (activeCourse === courseName) {
    broadcastToAllTabs({ type: "ACTIVE_COURSE_CHANGED", activeCourse: name, activeTopic: (await storageGet("activeTopic")).activeTopic ?? null });
  }
  return { ok: true };
}

export async function handleRenameTopic({ courseName, topicName, newName }) {
  const name = tidyName(newName);
  const { lazynotes } = await storageGet("lazynotes");
  const topics = lazynotes?.courses?.[courseName]?.topics || {};
  if (!topics[topicName]) return { ok: false, reason: "Topic not found." };
  if (!name) return { ok: false, reason: "The name can't be empty." };
  if (name.length > 80) return { ok: false, reason: "That name is too long." };
  if (name === topicName) return { ok: true };
  if (Object.keys(topics).some((k) => k !== topicName && sameName(k, name))) {
    return { ok: false, reason: `This course already has a topic called "${name}".` };
  }

  lazynotes.courses[courseName].topics = renameKey(topics, topicName, name);
  const { activeCourse = null, activeTopic = null, lnDocs = {} } = await storageGet(["activeCourse", "activeTopic", "lnDocs"]);
  Object.values(lnDocs).forEach((d) => { if (d?.course === courseName && d?.topic === topicName) d.topic = name; });
  await LnReadLog.change((log) => Object.values(log).forEach((d) => { if (d?.course === courseName && d?.topic === topicName) d.topic = name; }));
  const wasActive = activeCourse === courseName && activeTopic === topicName;
  await storageSet({ lazynotes, lnDocs, ...(wasActive ? { activeTopic: name } : {}) });
  await refreshCourseContextMenuItems();
  return { ok: true };
}


// ---------------------------------------------------------------------------
// Shared notes → a NEW topic (never mixed into one you have). The course is
// made if you don't have it; the topic gets "(from …)" if the name is taken.
// ---------------------------------------------------------------------------
export async function handleImportTopic({ course, topic, from, notes }) {
  const c = tidyName(course) || "Shared with me";
  let t = tidyName(topic) || "Shared notes";
  if (!notes || typeof notes !== "object") return { ok: false, reason: "Those shared notes are empty." };
  const { lazynotes } = await chrome.storage.local.get("lazynotes");
  const data = lazynotes && lazynotes.courses ? lazynotes : { courses: {} };
  data.courses[c] = data.courses[c] || { topics: {} };
  data.courses[c].topics = data.courses[c].topics || {};
  const taken = (name) => !!data.courses[c].topics[name];
  if (taken(t)) {
    const base = `${t} (from ${tidyName(from) || "someone"})`;
    t = base;
    for (let i = 2; taken(t); i++) t = `${base} ${i}`;
  }
  const fresh = (dict) => Object.fromEntries(Object.values(dict || {}).map((n) => [crypto.randomUUID(), { ...n }]));
  data.courses[c].topics[t] = { highlights: fresh(notes.highlights), notes: fresh(notes.notes) };
  await chrome.storage.local.set({ lazynotes: data });
  return { ok: true, course: c, topic: t };
}


// "Add as topics" (the AI's Find topics): make the missing ones in a course,
// without switching the topic you're on (handleCreateTopic would) and
// without touching any topic that already exists.
export async function handleAddTopics({ courseName, names }) {
  const { lazynotes } = await chrome.storage.local.get("lazynotes");
  const course = lazynotes?.courses?.[courseName];
  if (!course) return { ok: false, reason: "That course isn't there any more." };
  const added = [];
  for (const raw of Array.isArray(names) ? names : []) {
    const name = tidyName(raw).slice(0, 80);
    if (!name || Object.keys(course.topics || {}).some((k) => k.toLowerCase() === name.toLowerCase())) continue;
    course.topics = course.topics || {};
    course.topics[name] = { created: new Date().toISOString(), highlights: {}, notes: {} };
    added.push(name);
  }
  if (added.length) await chrome.storage.local.set({ lazynotes });
  return { ok: true, added };
}
