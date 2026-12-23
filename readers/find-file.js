// Q-notes — a file a note points at, when this copy of Q-notes doesn't have it.
//
// Files opened from the computer live in this extension's own storage
// (IndexedDB), by id. After moving the extension's folder or on a new computer
// the notes come back with login, but the files don't. So, in order:
//   recover(kind, id)  the same file already opened here again, or the copy in
//                      your account (kept when it was opened while logged in)
//   ask({…})           a box: "Choose "lecture 3.pdf"…"; the file you pick is
//                      kept under the id the notes use, so they all work again
//   idFor(kind, file)  opening the file the usual way does the same by itself

globalThis.LnFindFile = (() => {
  "use strict";
  const DBS = { pdf: "lazynotes-pdfs", pptx: "lazynotes-slides", docx: "lazynotes-docs", epub: "lazynotes-books" };
  const TYPES = { pdf: ".pdf,application/pdf", pptx: ".pptx", docx: ".docx", epub: ".epub" };

  async function stored(kind) {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(DBS[kind], 1);
      r.onupgradeneeded = () => r.result.createObjectStore("files", { keyPath: "id" });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    try {
      return await new Promise((res, rej) => { const q = db.transaction("files").objectStore("files").getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => rej(q.error); });
    } finally { db.close(); }
  }
  async function shaOf(blob) {
    return [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // What the notes and the recent documents know about files of this kind:
  // Map id → { names: Set of file names, title, sha }.
  async function known(kind) {
    const { lazynotes, lnDocs = {} } = await chrome.storage.local.get(["lazynotes", "lnDocs"]);
    const out = new Map();
    const at = (id) => out.get(id) || out.set(id, { names: new Set(), title: "", sha: "" }).get(id);
    const idIn = (link) => {
      const [path, q = ""] = String(link || "").split("#")[0].split("?");
      return path.endsWith(`/${kind}reader.html`) ? new URLSearchParams(q).get("local") : null;
    };
    for (const d of Object.values(lnDocs)) {
      const id = idIn(d?.key);
      if (id) { const k = at(id); k.title = d.name || ""; k.sha = d.sha || ""; }
    }
    for (const c of Object.values(lazynotes?.courses || {})) for (const t of Object.values(c?.topics || {})) for (const h of Object.values(t?.highlights || {})) {
      const id = idIn(h?.sourceUrl);
      if (!id) continue;
      const name = String(h.sourceTitle || "").replace(/,\s*(page|slide|p\.)\s*\d+\s*$/i, "").trim();
      const k = at(id);
      if (name) k.names.add(name);
    }
    return out;
  }
  const nameOf = (k) => (k && ([...k.names][0] || k.title)) || "";

  // Is this file the one behind `k`? By its contents when they're known, else by name.
  const matches = (k, name, sha) => (k.sha ? k.sha === sha : k.names.has(name));

  // → a File, or null.
  async function recover(kind, id) {
    const k = (await known(kind)).get(id);
    if (!k) return null;
    const name = nameOf(k) || `document.${kind}`;
    const asFile = (blob) => new File([blob], new RegExp(`\\.${kind}$`, "i").test(name) ? name : `${name}.${kind}`, { type: blob.type });
    for (const f of await stored(kind).catch(() => [])) {
      if (!f.data) continue;
      if (matches(k, f.origName || f.name, k.sha ? await shaOf(f.data) : "")) return asFile(f.data);
    }
    if (!k.sha) return null;
    const { lnSyncUrl, lnSyncKey } = await chrome.storage.local.get(["lnSyncUrl", "lnSyncKey"]);
    if (!lnSyncUrl || !lnSyncKey) return null;
    try {
      const r = await fetch(`${lnSyncUrl.replace(/\/+$/, "")}/api/docs/${k.sha}`, { headers: { Authorization: `Bearer ${lnSyncKey}` }, signal: AbortSignal.timeout(90000) });
      if (!r.ok) return null;
      const blob = await r.blob();
      return (await shaOf(blob)) === k.sha ? asFile(blob) : null;
    } catch (_) { return null; }
  }

  // The id to keep a newly opened file under: the one its notes already use,
  // if they point at a file this copy doesn't have; else a new one.
  async function idFor(kind, file) {
    try {
      const all = await known(kind);
      const here = new Set((await stored(kind)).map((f) => f.id));
      const lost = [...all].filter(([id]) => !here.has(id));
      if (lost.length) {
        const sha = lost.some(([, k]) => k.sha) ? await shaOf(file) : "";
        const hit = lost.filter(([, k]) => matches(k, file.name, sha));
        // Two lost files with one name and nothing to tell them apart: don't guess.
        if (hit.length === 1 || (hit.length && hit[0][1].sha)) return hit[0][0];
      }
    } catch (_) { /* a new id, as before */ }
    return crypto.randomUUID();
  }

  // The box. onFile(file) runs with the file you picked.
  async function ask({ kind, id, onFile }) {
    document.getElementById("ln-find-file")?.remove();
    const k = (await known(kind).catch(() => new Map())).get(id);
    const name = nameOf(k);
    const mk = (tag, css, text) => { const e = document.createElement(tag); e.style.cssText = css; if (text != null) e.textContent = text; return e; };
    const box = mk("div", "position:fixed;left:50%;top:76px;transform:translateX(-50%);z-index:2147483000;width:min(440px,92vw);box-sizing:border-box;padding:16px 18px;" +
      "background:var(--bg,#fff);color:var(--pri,#111);border:1px solid var(--border,#ddd);border-radius:12px;box-shadow:var(--shadow,0 8px 30px rgba(0,0,0,.3));font:14px/1.45 var(--font,system-ui,sans-serif)");
    box.id = "ln-find-file";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Find this file");
    const say = mk("div", "margin-top:8px;color:var(--sec,#666);overflow-wrap:anywhere", `Your notes are safe, but this copy of Q-notes doesn't have the file${name ? "" : " they came from"}. Choose it once and your notes open it again.`);
    const row = mk("div", "display:flex;gap:8px;justify-content:flex-end;margin-top:14px");
    const later = mk("button", "padding:7px 12px;border:1px solid var(--border-strong,#ccc);background:transparent;color:inherit;border-radius:6px;cursor:pointer;font:inherit", "Not now");
    const pick = mk("button", "padding:7px 14px;border:0;background:var(--accent,#4f46e5);color:var(--on-accent,#fff);border-radius:6px;cursor:pointer;font:inherit;font-weight:600", "Choose the file…");
    later.type = pick.type = "button";
    const input = document.createElement("input");
    input.type = "file"; input.accept = TYPES[kind]; input.hidden = true;
    row.append(later, pick);
    box.append(mk("div", "font-weight:700;font-size:15px;overflow-wrap:anywhere", name ? `Where is “${name}”?` : "Where is this file?"), say, row, input);
    let sure = null;
    const use = async (file) => {
      const other = k && !matches(k, file.name, k.sha ? await shaOf(file) : "") && (k.sha || k.names.size);
      if (other && sure !== file) {
        sure = file;
        say.textContent = `“${file.name}” looks like a different file. Highlights may land in the wrong place.`;
        pick.textContent = "Use it anyway";
        later.textContent = "Choose another…";
        return;
      }
      box.remove();
      onFile(file);
    };
    input.addEventListener("change", () => { const f = input.files[0]; input.value = ""; if (f) { sure = null; use(f); } });
    pick.addEventListener("click", () => (sure ? use(sure) : input.click()));
    later.addEventListener("click", () => (sure ? input.click() : box.remove()));
    document.body.append(box);
    pick.focus();
  }

  return { recover, idFor, ask };
})();
