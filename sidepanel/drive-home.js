// Q-notes — Home › Google Drive: the files in your watched Drive folders,
// listed (marked "Drive"), opened only when you press Open
// (background/bg_drive.js does the work; server/drive.py talks to Google).

(() => {
  const root = document.getElementById("drive");
  if (!root) return;
  const $ = (s) => root.querySelector(s);
  const list = $("#drive-list");
  const msg = $("#drive-msg");
  const form = $("#drive-add");
  const addBtn = $("#drive-add-btn");
  const SHOW = 6;   // files per folder before "Show all"
  let showAll = {};
  let state = {};

  const send = (m) => chrome.runtime.sendMessage(m).catch((e) => ({ ok: false, reason: String(e?.message || e) }));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const KIND = { pptx: "PPT", docx: "DOC", epub: "EPUB", pdf: "PDF" };

  function when(iso) {
    if (!iso) return "";
    const d = new Date(iso), days = Math.floor((Date.now() - d) / 864e5);
    if (days < 1) return "today";
    if (days < 2) return "yesterday";
    if (days < 7) return `${days} days ago`;
    return d.toLocaleDateString([], { day: "numeric", month: "short" });
  }

  function say(text, action) {
    msg.replaceChildren();
    msg.hidden = !text;
    if (!text) return;
    msg.append(el("span", null, text + " "));
    if (action) {
      const b = el("button", "drive-link", action.label);
      b.type = "button";
      b.addEventListener("click", action.run);
      msg.append(b);
    }
  }

  const connect = async () => {
    say("Finish connecting in the new tab…");
    const j = await send({ type: "LN_DRIVE_CONNECT" });
    if (!j?.ok) say(j?.reason || "Couldn't start connecting Drive.");
  };

  async function render() {
    const st = await chrome.storage.local.get(["lnDrive", "lnDriveNew", "lnSyncKey", "lnDriveFold", "lnDriveNotify"]);
    state = st;
    const d = st.lnDrive || {};
    const fresh = st.lnDriveNew || {};
    const fold = st.lnDriveFold || {};
    // Only for a logged-in account on a server that has Google set up.
    root.hidden = !st.lnSyncKey || d.setup === false || (d.code === "NOT_LOGGED_IN");
    if (root.hidden) return;
    const folders = d.folders || [];
    addBtn.textContent = d.connected ? "+ Add a folder" : "Connect Drive";
    addBtn.hidden = !form.hidden;

    if (!d.connected && folders.length) say("Google ended the Drive connection (it does that every 7 days while the Google app is in Testing).", { label: "Reconnect", run: connect });
    else if (!d.connected) say("Connect Google Drive to list a folder's files here. Nothing downloads until you open one.");
    else if (d.code === "DRIVE_API_OFF") say("The Google Drive API is switched off for the server's Google project (Google Cloud › APIs › enable Google Drive API).");
    else if (d.error && d.code !== "NOT_LOGGED_IN") say(d.error);
    else if (!folders.length) say(`Connected${d.email ? ` as ${d.email}` : ""}. Add a folder: its files will be listed here.`);
    else say("");

    list.replaceChildren(...folders.map((folder) => {
      const files = folder.files || [];
      const nNew = files.filter((f) => fresh[f.id]).length;
      const box = el("div", "drive-folder");
      const head = el("div", "drive-fhead");
      const tog = el("button", "drive-fold", fold[folder.id] ? "▸" : "▾");
      tog.type = "button";
      tog.title = fold[folder.id] ? "Show files" : "Hide files";
      const name = el("span", "drive-fname", folder.name);
      const meta = el("span", "drive-fmeta",
        [folder.course ? `→ ${folder.course}` : null, nNew ? `${nNew} new` : `${files.length} file${files.length === 1 ? "" : "s"}`].filter(Boolean).join(" · "));
      const rm = el("button", "drive-rm", "×");
      rm.type = "button";
      rm.title = "Stop listing this folder (nothing in Drive or in your notes changes)";
      rm.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!rm.classList.contains("sure")) { rm.classList.add("sure"); rm.textContent = "Remove?"; setTimeout(() => { rm.classList.remove("sure"); rm.textContent = "×"; }, 3000); return; }
        rm.textContent = "…";
        await send({ type: "LN_DRIVE_REMOVE", id: folder.id });
      });
      head.append(tog, el("span", "drive-ficon", "📁"), name, meta, rm);
      const flip = async () => {
        const { lnDriveFold = {} } = await chrome.storage.local.get("lnDriveFold");
        if (lnDriveFold[folder.id]) delete lnDriveFold[folder.id]; else lnDriveFold[folder.id] = 1;
        chrome.storage.local.set({ lnDriveFold });
      };
      head.addEventListener("click", flip);
      box.append(head);
      if (folder.error) box.append(el("div", "drive-ferr", folder.error));
      if (!fold[folder.id]) {
        const sorted = [...files].sort((a, b) => (fresh[b.id] ? 1 : 0) - (fresh[a.id] ? 1 : 0));
        const shown = showAll[folder.id] ? sorted : sorted.slice(0, SHOW);
        if (!files.length && !folder.error) box.append(el("div", "cr-empty", "No PDFs, slides, Word files or ebooks in this folder yet."));
        shown.forEach((f) => box.append(fileRow(f, !!fresh[f.id])));
        if (files.length > shown.length) {
          const more = el("button", "drive-link drive-more", `Show all ${files.length}`);
          more.type = "button";
          more.addEventListener("click", () => { showAll[folder.id] = true; render(); });
          box.append(more);
        }
      }
      return box;
    }));
  }

  function fileRow(f, isNew) {
    const row = el("div", "drive-file");
    const icon = el("span", `doc-icon ${f.kind}`, KIND[f.kind] || "PDF");
    const text = el("span", "cr-text");
    text.append(el("div", "cr-name", f.name));
    const meta = el("div", "cr-meta");
    meta.append(el("span", "drive-tag", "Drive"), document.createTextNode([f.path, when(f.created)].filter(Boolean).map((s) => ` · ${s}`).join("")));
    text.append(meta);
    row.append(icon, text);
    if (isNew) row.append(el("span", "drive-new", "NEW"));
    const open = el("button", "drive-open", "Open");
    open.type = "button";
    open.title = "Download it from Drive (once) and open it in the Q-notes reader";
    open.addEventListener("click", async () => {
      open.disabled = true;
      open.textContent = "Getting…";
      const j = await send({ type: "LN_DRIVE_OPEN", id: f.id });
      open.disabled = false;
      open.textContent = "Open";
      if (!j?.ok) say(j?.reason || "Couldn't open that file.");
      else document.querySelector('.view-tab[data-view="study"]')?.click();
    });
    row.append(open);
    return row;
  }

  // ── + Add a folder ──
  const link = $("#drive-link");
  const course = $("#drive-course");
  const sub = $("#drive-sub");
  const notifyBox = $("#drive-notify");
  const formMsg = $("#drive-form-msg");
  const browser = $("#drive-browser");
  let picked = null;   // { id, name } from the browser

  async function openForm() {
    const { lazynotes, activeCourse } = await chrome.storage.local.get(["lazynotes", "activeCourse"]);
    const names = Object.keys(lazynotes?.courses || {});
    course.replaceChildren(el("option", null, "No course (ask when I open it)"), ...names.map((n) => { const o = el("option", null, n); o.value = n; return o; }));
    course.options[0].value = "";
    course.value = names.includes(activeCourse) ? activeCourse : "";
    notifyBox.checked = state.lnDriveNotify !== false;
    link.value = ""; picked = null; formMsg.textContent = ""; browser.hidden = true;
    form.hidden = false; addBtn.hidden = true;
    link.focus();
  }
  function closeForm() { form.hidden = true; addBtn.hidden = false; }

  addBtn.addEventListener("click", () => ((state.lnDrive || {}).connected ? openForm() : connect()));
  $("#drive-cancel").addEventListener("click", closeForm);
  notifyBox.addEventListener("change", () => chrome.storage.local.set({ lnDriveNotify: notifyBox.checked }));
  link.addEventListener("input", () => { picked = null; });
  async function submit() {
    const v = link.value.trim();
    if (!v && !picked) { formMsg.textContent = "Paste a folder link, or browse your Drive."; return; }
    formMsg.textContent = "Adding…";
    const j = await send({ type: "LN_DRIVE_ADD", ...(picked && picked.name === v ? { id: picked.id } : { link: v }), course: course.value || null, sub: sub.checked });
    if (!j?.ok) { formMsg.textContent = j?.reason || "Couldn't add that folder."; return; }
    closeForm();
  }
  $("#drive-save").addEventListener("click", submit);
  form.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); submit(); }
    if (e.key === "Escape") { e.preventDefault(); closeForm(); }
  });

  // Browse my Drive: one level at a time.
  async function browse(parent, trail) {
    browser.hidden = false;
    browser.replaceChildren(el("div", "cr-empty", "Loading…"));
    const j = await send({ type: "LN_DRIVE_BROWSE", parent });
    if (!j?.ok) { browser.replaceChildren(el("div", "drive-ferr", j?.reason || "Couldn't list your folders.")); return; }
    const crumbs = el("div", "drive-crumbs");
    const here = [...trail, { id: parent, name: j.name }];
    here.forEach((c, i) => {
      const b = el("button", "drive-link", c.name);
      b.type = "button";
      b.addEventListener("click", () => browse(c.id, here.slice(0, i)));
      crumbs.append(b, i < here.length - 1 ? document.createTextNode(" › ") : "");
    });
    if (parent === "root") {
      const s = el("button", "drive-link", "Shared with me");
      s.type = "button";
      s.addEventListener("click", () => browse("shared", []));
      crumbs.append(document.createTextNode("  ·  "), s);
    }
    const rows = j.folders.map((f) => {
      const r = el("div", "drive-brow");
      const go = el("button", "drive-bname", `📁 ${f.name}`);
      go.type = "button";
      go.title = "Look inside";
      go.addEventListener("click", () => browse(f.id, here));
      const use = el("button", "drive-link", "Use this");
      use.type = "button";
      use.addEventListener("click", () => { picked = f; link.value = f.name; browser.hidden = true; $("#drive-save").focus(); });
      r.append(go, use);
      return r;
    });
    browser.replaceChildren(crumbs, ...(rows.length ? rows : [el("div", "cr-empty", "No folders here.")]));
  }
  $("#drive-browse").addEventListener("click", () => browse("root", []));

  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && (c.lnDrive || c.lnDriveNew || c.lnSyncKey || c.lnDriveFold)) render();
  });
  render();
  send({ type: "LN_DRIVE_CHECK" });   // fresh list when the panel opens (at most once a minute)
})();
