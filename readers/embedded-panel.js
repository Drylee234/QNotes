// Q-notes — the Notes panel built into our readers (PDF, slides, Word).
// The same sidepanel.html, in an iframe (?embedded=1), so the keyboard stays
// in one page: no clicking between the document and Chrome's own side panel.
//
// Three ways to show it (Settings › More options › Notes panel, lnPanelMode):
//   "float"  (default) — a box over the page you drag by its title bar,
//            resize from its corner, fold to just the title bar (− / +);
//            it remembers where it was. Ctrl+. jumps into its note box, so
//            what you type is right where you're reading.
//   "tab"    — hidden behind a slim "Notes" tab on the right edge;
//            clicking the tab (or Ctrl+/) slides it out over the page, and
//            clicking back in the document slides it away. The page keeps
//            its full width. Ctrl+. opens the pop-up note box (quick-note.js).
//   "docked" — always beside the document, which makes room for it.
//            Ctrl+. jumps into its note box and back.
//   "auto"   — Edge tab or Docked, by how you open it (owner, 2026-12-13:
//            "let it depend on whether i click or hover"): resting the mouse
//            on the right edge slides it out over the page (moving away puts
//            it back); a click on the Notes pill, Ctrl+/ or the toolbar
//            button docks it beside the document until you close it. A click
//            while it's slid out pins it docked.
//   "bottom" — like the edge tab, but along the bottom: a wide "Notes" tab
//            at the foot of the page; hovering/clicking it slides a wide
//            panel up over the page (drag its top edge to make it taller).
//
// Both: "Notes" button in the toolbar opens/closes it; drag its left edge to
// resize (double-click resets); ⧉ pops it out into a window of its own
// (lnPanelWindow in storage.session remembers it, so every reader reuses the
// same window). A floating ✎ above the tab opens the pop-up note box
// (lnQuickFloat). If Chrome's own side panel is open, the docked one steps
// aside (it would be a second copy); the button can still force it open.

(() => {
  const KEY = `ln-embed-${location.pathname.replace(/\W+/g, "")}`;
  const DEFAULT_W = 360, MIN_W = 280, MAX_SHARE = 0.7;   // docked: up to 70% of the window
  let state = { open: true, width: DEFAULT_W };
  try { Object.assign(state, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (_) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {} };

  let mode = "float";          // lnPanelMode: "float" | "tab" | "docked" | "bottom" | "auto"
  const modeOf = (v) => (v === "docked" || v === "tab" || v === "bottom" ? v : "float");
  let auto = false;            // lnPanelMode "auto": mode is "tab" (hover) or "docked" (click), by how it was opened
  let dockNext = false;        // the bar's Auto button: open docked once it applies
  function setMode(v) {
    auto = v === "auto";
    if (!auto) { mode = modeOf(v); return; }
    mode = dockNext || state.autoDocked ? "docked" : "tab";
    if (dockNext) { state.open = true; dockNext = false; }
  }
  globalThis.LazyNotesPanelSlides = () => slides();   // quick-note.js: Ctrl+. opens the pop-up box only while the panel slides
  const slides = () => mode === "tab" || mode === "bottom";   // hidden behind a tab, slides out over the page
  let slidOut = false;         // tab mode: panel showing over the page
  let edgeTabOn = false;
  let hotUi = () => {};       // the invisible hover strip (made further down)      // lnEdgeTab: the slim "Notes" tab (off: the toolbar's pill opens the notes, owner 2026-12-09)
  let floatBtnOn = false;      // lnQuickFloat (off unless switched on: owner removed it, 2026-12-09)
  let chromePanelOpen = false;
  let forced = false;          // docked: opened by hand while Chrome's panel is open

  // ── Build ──
  const aside = document.createElement("aside");
  aside.id = "ln-embed";
  aside.setAttribute("aria-label", chrome.runtime.getManifest().name);
  const divider = document.createElement("div");
  divider.className = "ln-embed-divider";
  divider.title = "Drag to resize · double-click to reset";
  const bar = document.createElement("div");
  bar.className = "ln-embed-bar";
  bar.innerHTML = `
    <span class="ln-bar-views" role="toolbar" aria-label="Views">
      <button type="button" class="ln-bar-btn ln-bar-view" data-view="home" title="Home (Alt+1)" aria-label="Home"><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7.5 8 3l5.5 4.5V13a.5.5 0 0 1-.5.5H9.5V10h-3v3.5H3a.5.5 0 0 1-.5-.5Z"/></svg></button>
      <button type="button" class="ln-bar-btn ln-bar-view" data-view="study" title="Study (Alt+2)" aria-label="Study"><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h10M3 8h10M3 12h6"/></svg></button>
      <button type="button" class="ln-bar-btn ln-bar-view" data-view="ai" title="AI (Alt+3)" aria-label="AI"><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5l1.3 3.2 3.2 1.3-3.2 1.3L8 11.5 6.7 8.3 3.5 7l3.2-1.3Z"/></svg></button>
    </span>
    <span class="ln-bar-title" title="Drag to move"></span>
    <button type="button" class="ln-bar-btn ln-bar-help" title="How to use (shortcuts)" aria-label="How to use">?</button>
    <button type="button" class="ln-bar-btn ln-bar-fold" title="Fold to this bar" aria-label="Fold">−</button>
    <button type="button" class="ln-bar-btn ln-bar-mode" data-to=""></button>
    <button type="button" class="ln-bar-btn ln-bar-mode2" data-to=""></button>
    <button type="button" class="ln-bar-btn ln-bar-mode3" data-to=""></button>
    <button type="button" class="ln-bar-btn ln-bar-pop" title="Pop out into its own window" hidden>⧉</button>
    <button type="button" class="ln-bar-btn ln-bar-close" title="Hide (Ctrl+/)" aria-label="Hide">✕</button>`;
  const frame = document.createElement("iframe");
  frame.src = chrome.runtime.getURL("sidepanel.html?embedded=1");
  frame.title = chrome.runtime.getManifest().name;
  frame.setAttribute("allow", "clipboard-read; clipboard-write");
  aside.append(divider, bar, frame);
  document.body.appendChild(aside);

  // The slim tab on the right edge, and the floating ✎ above it.
  const edge = document.createElement("div");
  edge.className = "ln-edge";
  edge.innerHTML = `
    <button type="button" class="ln-edge-pen" title="Quick note (Ctrl+.)" aria-label="Quick note">✎</button>
    <button type="button" class="ln-edge-tab" title="Notes (Ctrl+/)"><span>Notes</span></button>
    <span class="ln-edge-icons" role="toolbar" aria-label="Notes panel">
      <button type="button" class="ln-edge-icon" data-view="home" title="Home: your documents and topics" aria-label="Home"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7.5 8 3l5.5 4.5V13a.5.5 0 0 1-.5.5H9.5V10h-3v3.5H3a.5.5 0 0 1-.5-.5Z"/></svg></button>
      <button type="button" class="ln-edge-icon" data-view="study" title="Study: this topic's notes (Ctrl+/)" aria-label="Study"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 4h10M3 8h10M3 12h6"/></svg></button>
      <button type="button" class="ln-edge-icon" data-view="ai" title="AI" aria-label="AI"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5l1.3 3.2 3.2 1.3-3.2 1.3L8 11.5 6.7 8.3 3.5 7l3.2-1.3Z"/><path d="M12.5 11v3M11 12.5h3"/></svg></button>
      <span class="ln-edge-sep" aria-hidden="true"></span>
      <button type="button" class="ln-edge-icon ln-edge-icon-pen" title="Quick note (Ctrl+.)" aria-label="Quick note">✎</button>
    </span>`;
  document.body.appendChild(edge);
  const penBtn = edge.querySelector(".ln-edge-pen"), tabBtn = edge.querySelector(".ln-edge-tab");
  // Edge tab mode, new look (lnEdgeStyle "icons", default): a row of icons up
  // top, right where the panel opens (like Claude's own side-panel buttons):
  // Home / Study / AI open the panel on that view, the lit one closes it.
  // "tab" = the old slim "Notes" tab half-way down the right edge.
  let edgeStyle = "tab", currentView = "study";   // Home/Study/AI now live in the panel's own bar
  const iconsOn = () => mode === "tab" && !auto && edgeStyle !== "tab";
  chrome.storage.local.get("lnEdgeStyle", (r) => { edgeStyle = r?.lnEdgeStyle || "tab"; apply({ refit: false }); });
  chrome.storage.onChanged.addListener((c, a) => { if (a === "local" && c.lnEdgeStyle) { edgeStyle = c.lnEdgeStyle.newValue || "tab"; apply({ refit: false }); } });

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tb-btn ln-embed-btn";
  btn.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.5" y="2" width="13" height="12" rx="2"/><path d="M10 2v12"/></svg><span>Notes</span>`;
  document.querySelector("#toolbar .tb-right")?.prepend(btn);
  // One button, not two (owner, 2026-11-28): "Saving to …" opens and closes
  // the notes, so the Notes button only shows where there's no such pill.
  if (document.getElementById("hl-status")) btn.hidden = true;
  // All notes, one click from the reader (no panel needed).
  const allBtn = document.createElement("a");
  allBtn.className = "tb-btn ln-allnotes-btn";
  allBtn.href = chrome.runtime.getURL("courses.html");
  allBtn.target = "_blank";
  allBtn.rel = "noopener";
  allBtn.title = "Browse, search and edit all your notes (opens in a new tab)";
  allBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 3.5h10M3 8h10M3 12.5h6"/></svg><span>All notes</span>`;
  allBtn.style.cssText = "text-decoration:none;display:inline-flex;align-items:center;gap:6px;";
  btn.before(allBtn);
  // The status pill ("Saving to …") used to open Chrome's side panel; it now
  // shows ours (unless Chrome's panel is kept in readers on purpose).
  // "Highlighter off" with a topic picked: the click switches it on (that's
  // what you meant); with no topic, it shows the panel to pick one.
  // Option A (owner, 2026-12-09): the pill replaces the Notes tab. A click
  // on it opens / closes the notes, always; its little switch on the left
  // (drawn in pdfreader.css) turns the highlighter on / off. With no topic
  // picked, the switch opens the notes to pick one.
  chrome.storage.local.get("lnReaderNativePanel", (r) => {
    const native = r?.lnReaderNativePanel === true;
    const pill = document.getElementById("hl-status");
    pill?.addEventListener("click", async (e) => {
      const onSwitch = e.clientX - pill.getBoundingClientRect().left < 38;
      if (onSwitch) {
        e.stopImmediatePropagation();
        const { activeCourse, activeTopic } = await chrome.storage.local.get(["activeCourse", "activeTopic"]);
        if (activeCourse && activeTopic) chrome.runtime.sendMessage({ type: "TOGGLE_HIGHLIGHTER_REQUEST" }).catch(() => {});
        else if (!shown()) togglePanel();
        return;
      }
      if (native) return;            // the reader opens Chrome's own side panel
      e.stopImmediatePropagation();
      togglePanel();
    }, true);
  });

  const isMac = /Mac/.test(navigator.platform);
  const key = isMac ? "⌘." : "Ctrl+.";

  // ── Show / hide ──
  function shown() {
    if (mode === "float") return state.floatOpen !== false;
    return slides() ? slidOut : state.open && (!chromePanelOpen || forced);
  }
  // Floating box: where it is, how big, folded or not (kept in state).
  function placeFloat() {
    const W = innerWidth, H = innerHeight;
    const w = Math.min(Math.max(state.fw || 340, MIN_W), W - 16);
    const h = Math.min(Math.max(state.fh || Math.round(H * 0.62), 160), H - 16);
    const x = Math.min(Math.max(state.fx ?? W - w - 24, 8), W - 80);
    const y = Math.min(Math.max(state.fy ?? 64, 8), H - 40);
    Object.assign(aside.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: state.folded ? "" : `${h}px` });
  }
  function apply({ refit = true } = {}) {
    const on = shown();
    const maxW = Math.max(MIN_W, Math.floor(window.innerWidth * MAX_SHARE));
    state.width = Math.min(Math.max(state.width || DEFAULT_W, MIN_W), maxW);
    document.documentElement.style.setProperty("--ln-embed-w", `${state.width}px`);
    // Room for the page's own scrollbar, so the tab never covers it.
    document.documentElement.style.setProperty("--ln-sb-w", `${Math.max(0, window.innerWidth - document.documentElement.clientWidth)}px`);
    const wasDocked = document.body.classList.contains("ln-embed-open");
    document.body.classList.toggle("ln-embed-open", mode === "docked" && on);
    document.body.classList.toggle("ln-embed-float", mode === "tab");
    document.body.classList.toggle("ln-embed-shown", mode === "tab" && on);   // the toolbar's pill stays clear of it
    document.body.classList.toggle("ln-embed-bottom", mode === "bottom");
    aside.classList.toggle("ln-bottom", mode === "bottom");
    edge.classList.toggle("ln-edge-bottom", mode === "bottom");
    document.documentElement.style.setProperty("--ln-embed-h", `${Math.round(Math.min(Math.max(state.bh || window.innerHeight * 0.42, 160), window.innerHeight - 80))}px`);
    document.body.classList.toggle("ln-embed-floating", mode === "float");
    aside.classList.toggle("ln-floating", mode === "float");
    aside.classList.toggle("ln-folded", mode === "float" && !!state.folded);
    if (mode === "float") placeFloat();
    else Object.assign(aside.style, { left: "", top: "", width: "", height: "" });
    const fold = bar.querySelector(".ln-bar-fold");
    fold.hidden = mode !== "float";
    fold.textContent = state.folded ? "+" : "−";
    fold.title = state.folded ? "Open it again" : "Fold to this bar";
    aside.hidden = !on;
    edge.hidden = mode === "docked" || (on && !iconsOn()) || (!edgeTabOn && !iconsOn() && !floatBtnOn);
    tabBtn.hidden = !edgeTabOn;
    hotUi();
    edge.classList.toggle("ln-edge-iconbar", iconsOn());
    aside.classList.toggle("ln-under-icons", iconsOn());
    edge.querySelectorAll(".ln-edge-icon[data-view]").forEach((b) => {
      const lit = on && b.dataset.view === currentView;
      b.classList.toggle("on", lit);
      b.setAttribute("aria-pressed", String(lit));
    });
    penBtn.hidden = !floatBtnOn;
    btn.setAttribute("aria-pressed", String(on));
    btn.classList.toggle("on", on);
    // The status pill now opens and closes the notes: it shows whether they're open.
    document.getElementById("hl-status")?.classList.toggle("panel-open", on);
    btn.title = (mode === "docked" && chromePanelOpen && !forced
      ? (window.LN_BROWSER || "Chrome") + "'s side panel is open, so the built-in one is hidden. Click to show it here too."
      : on ? "Hide notes" : "Show notes") + " (Ctrl+/)" + (!slides() ? ` · ${key}: jump to the note box and back` : ` · ${key}: quick note`);
    // The two other ways to show it.
    // Icons only; the name is in the tooltip.
    const LABEL = { float: ['<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/><path d="M2.5 6h11"/></svg>', "Float: a box you can drag anywhere"], tab: ['<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M10 6.5 8.5 8l1.5 1.5"/><path d="M12 2.5v11"/></svg>', "Edge tab: hide it behind a tab on the edge"],
                    docked: ['<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M10 2.5v11"/></svg>', "Dock: keep it beside the document"], bottom: ['<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M2.5 10h11"/></svg>', "Bottom: a wide panel that slides up from the bottom"] };
    // No Bottom button (owner: no bottom bar; it stays in Settings only).
    LABEL.auto = ['<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M10 2.5v11" stroke-dasharray="2 1.6"/></svg>', "Edge or docked, by how you open it: rest on the right edge to peek, click Notes to dock"];
    // Edge tab and Dock are one button now: Auto picks by hover or click (owner, 2026-12-13).
    // A plain Edge tab / Docked is still in Settings › Notes panel in the readers.
    const others = ["float", "auto"].filter((m) => m !== (auto ? "auto" : mode));
    [bar.querySelector(".ln-bar-mode"), bar.querySelector(".ln-bar-mode2"), bar.querySelector(".ln-bar-mode3")].forEach((b, i) => {
      b.hidden = !others[i];
      if (!others[i]) return;
      b.dataset.to = others[i];
      b.innerHTML = LABEL[others[i]][0];
      b.setAttribute("aria-label", LABEL[others[i]][1]);
      b.title = LABEL[others[i]][1];
    });
    // The PDF reader refits on resize; the others reflow by themselves.
    if (refit && wasDocked !== document.body.classList.contains("ln-embed-open")) window.dispatchEvent(new Event("resize"));
  }

  function togglePanel() {
    if (auto && !hoverAuto) {   // a click or a key, not the hover: dock it, or close it
      if (shown() && mode === "docked") { state.open = false; forced = false; mode = "tab"; }
      else { mode = "docked"; state.open = true; if (chromePanelOpen) forced = true; }
      slidOut = false;
      state.autoDocked = mode === "docked";
      save();
      apply();
      if (!shown()) { frame.blur(); window.focus(); }
      return;
    }
    if (mode === "float") state.floatOpen = !shown();
    else if (slides()) slidOut = !slidOut;
    else if (chromePanelOpen && !forced) { forced = true; state.open = true; }
    else { state.open = !shown(); if (!state.open) forced = false; }
    save();
    apply();
    if (!shown()) { frame.blur(); window.focus(); }
  }
  btn.addEventListener("click", togglePanel);
  tabBtn.addEventListener("click", togglePanel);
  edge.querySelectorAll(".ln-edge-icon[data-view]").forEach((b) => b.addEventListener("click", () => {
    const view = b.dataset.view;
    if (shown() && currentView === view) { togglePanel(); return; }
    if (!shown()) togglePanel();
    currentView = view;
    frame.contentWindow?.postMessage({ type: "ln-set-view", view }, location.origin);
    apply({ refit: false });
  }));
  edge.querySelector(".ln-edge-icon-pen").addEventListener("click", () => globalThis.LazyNotesQuick?.open({ mode: "note" }));
  penBtn.addEventListener("click", () => globalThis.LazyNotesQuick?.open({ mode: "note" }));
  bar.querySelector(".ln-bar-close").addEventListener("click", () => { if (shown()) togglePanel(); });
  // Home · Study · AI right in the panel's own bar.
  bar.querySelectorAll(".ln-bar-view").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    currentView = b.dataset.view;
    frame.contentWindow?.postMessage({ type: "ln-set-view", view: currentView }, location.origin);
    litViews();
  }));
  function litViews() {
    bar.querySelectorAll(".ln-bar-view").forEach((b) => { const on = b.dataset.view === currentView; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  }
  bar.querySelectorAll(".ln-bar-mode, .ln-bar-mode2, .ln-bar-mode3").forEach((b) => b.addEventListener("click", () => {
    state.open = true;
    state.floatOpen = true;
    slidOut = b.dataset.to === "tab" || b.dataset.to === "bottom";
    dockNext = b.dataset.to === "auto";   // you clicked: it opens docked
    save();
    chrome.storage.local.set({ lnPanelMode: b.dataset.to });   // the listener below applies it
  }));
  bar.querySelector(".ln-bar-fold").addEventListener("click", () => { state.folded = !state.folded; save(); apply({ refit: false }); });

  // Floating: drag by the title bar (not its buttons); kept on screen.
  bar.addEventListener("pointerdown", (e) => {
    if (mode !== "float" || e.button !== 0 || e.target.closest("button")) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    const r = aside.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    document.body.classList.add("ln-embed-resizing", "ln-embed-moving");
    const move = (ev) => {
      state.fx = Math.min(Math.max(ev.clientX - dx, 8 - r.width + 80), innerWidth - 80);
      state.fy = Math.min(Math.max(ev.clientY - dy, 0), innerHeight - 32);
      aside.style.left = `${state.fx}px`;
      aside.style.top = `${state.fy}px`;
    };
    const up = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      document.body.classList.remove("ln-embed-resizing", "ln-embed-moving");
      save();
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
  });
  // Resize from any edge or corner (thin handles around the box; they sit
  // above the page inside it, so nothing is covered by the iframe).
  ["n", "s", "e", "w", "ne", "nw", "se", "sw"].forEach((d) => {
    const h = document.createElement("div");
    h.className = `ln-rz ln-rz-${d}`;
    aside.appendChild(h);
    h.addEventListener("pointerdown", (e) => {
      if (mode !== "float" || e.button !== 0 || state.folded) return;
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      const r = aside.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY;
      document.body.classList.add("ln-embed-resizing", "ln-embed-moving");
      document.body.style.cursor = getComputedStyle(h).cursor;
      const move = (ev) => {
        let l = r.left, t = r.top, w = r.width, ht = r.height;
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (d.includes("e")) w = Math.min(Math.max(r.width + dx, MIN_W), innerWidth - r.left - 4);
        if (d.includes("s")) ht = Math.min(Math.max(r.height + dy, 160), innerHeight - r.top - 4);
        if (d.includes("w")) { w = Math.min(Math.max(r.width - dx, MIN_W), r.right - 4); l = r.right - w; }
        if (d.includes("n")) { ht = Math.min(Math.max(r.height - dy, 160), r.bottom - 4); t = r.bottom - ht; }
        Object.assign(aside.style, { left: `${l}px`, top: `${t}px`, width: `${w}px`, height: `${ht}px` });
        state.fx = Math.round(l); state.fy = Math.round(t); state.fw = Math.round(w); state.fh = Math.round(ht);
      };
      const up = () => {
        h.removeEventListener("pointermove", move);
        h.removeEventListener("pointerup", up);
        h.removeEventListener("pointercancel", up);
        document.body.classList.remove("ln-embed-resizing", "ln-embed-moving");
        document.body.style.cursor = "";
        save();
      };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up);
      h.addEventListener("pointercancel", up);
    });
  });
  bar.addEventListener("dblclick", (e) => { if (mode === "float" && !e.target.closest("button")) bar.querySelector(".ln-bar-fold").click(); });
  // Resized from its corner (CSS resize): remember the size.
  if (window.ResizeObserver) {
    let rt = 0;
    new ResizeObserver(() => {
      if (mode !== "float" || state.folded || aside.hidden) return;
      cancelAnimationFrame(rt);
      rt = requestAnimationFrame(() => {
        const r = aside.getBoundingClientRect();
        if (r.width && r.height) { state.fw = Math.round(r.width); state.fh = Math.round(r.height); save(); }
      });
    }).observe(aside);
  }
  // "?" — every shortcut, over the page (Esc or a click outside closes it).
  function showHowto() {
    if (document.getElementById("ln-howto")) return;
    const w = document.createElement("div");
    w.id = "ln-howto";
    w.innerHTML = `<div class="ln-howto-card" role="dialog" aria-label="How to use"><button type="button" class="ln-howto-x" aria-label="Close">✕</button><h2>How to use ${chrome.runtime.getManifest().name}</h2>${window.lnHowtoHtml?.() || ""}<p><a href="${chrome.runtime.getURL("howto.html")}" target="_blank" rel="noopener">Open as a page</a></p></div>`;
    const close = () => { w.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    addEventListener("keydown", onKey, true);
    w.addEventListener("mousedown", (e) => { if (e.target === w) close(); });
    w.querySelector(".ln-howto-x").addEventListener("click", close);
    document.body.appendChild(w);
  }
  bar.querySelector(".ln-bar-help").addEventListener("click", showHowto);
  addEventListener("keydown", (e) => {
    if (e.key === "?" && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !e.target.isContentEditable && !e.ctrlKey && !e.metaKey) showHowto();
  });
  const viewSwitch = lnViewSwitch(bar.querySelector(".ln-bar-title"),
    (view) => frame.contentWindow?.postMessage({ type: "ln-set-view", view }, location.origin));
  bar.querySelector(".ln-bar-pop").addEventListener("click", popOut);

  // Ctrl/⌘+/ shows or hides the panel (also from inside it).
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === "/") { e.preventDefault(); togglePanel(); }
  }, true);
  addEventListener("message", (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    if (e.data?.type === "ln-toggle-panel") togglePanel();
    if (e.data?.type === "ln-ai-snip-ok" && pendingSnip?.id === e.data.id) { clearInterval(pendingSnip.timer); pendingSnip = null; }
    if (e.data?.type === "ln-view") {   // the title names the view (Study / AI / Home)
      viewSwitch.update(e.data);
      if (e.data.active && e.data.active !== currentView) { currentView = e.data.active; apply({ refit: false }); }
      litViews();
    }
  });

  // A snip for the AI (pdfreader.js Shift+S, the snip pop-up's ✨ Ask AI):
  // open the panel on AI and hand the picture to the chat, which asks for a
  // first hint. Sent again until the chat says it has it (the panel may still
  // be loading). Returns false when there's no panel to show it in.
  let pendingSnip = null;
  globalThis.LazyNotesPanelAi = (snip) => {
    if (!snip?.dataUrl) return false;
    if (mode === "float" && state.folded) { state.folded = false; save(); }
    if (!shown()) togglePanel();
    currentView = "ai";
    frame.contentWindow?.postMessage({ type: "ln-set-view", view: "ai" }, location.origin);
    apply({ refit: false });
    litViews();
    if (pendingSnip) clearInterval(pendingSnip.timer);
    const id = `s${Date.now().toString(36)}`, msg = { type: "ln-ai-snip", id, dataUrl: snip.dataUrl, page: snip.page || null, title: snip.title || "" };
    let tries = 0;
    const post = () => {
      if (++tries > 40) { clearInterval(pendingSnip?.timer); pendingSnip = null; return; }
      frame.contentWindow?.postMessage(msg, location.origin);
    };
    pendingSnip = { id, timer: setInterval(post, 250) };
    post();
    return true;
  };

  // Alt+1 / 2 / 3 in the document: open the panel on Home / Study / AI.
  document.addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const view = { 1: "home", 2: "study", 3: "ai" }[e.key];
    if (!view) return;
    e.preventDefault();
    if (!shown()) togglePanel();
    currentView = view;
    frame.contentWindow?.postMessage({ type: "ln-set-view", view }, location.origin);
    apply({ refit: false });
  }, true);

  // Tab mode: clicking back in the document slides the panel away.
  document.addEventListener("mousedown", (e) => {
    if (!slides() || !slidOut) return;
    if (aside.contains(e.target) || edge.contains(e.target) || btn.contains(e.target)) return;
    if (e.target.closest?.(".lnq-box, .lazy-notes-popup, #hl-status")) return;   // the pill opens / closes it itself
    slidOut = false;
    apply();
  }, true);

  // ── Pop out into a window of its own ──
  async function popOut() {
    const W = Math.round(Math.max(MIN_W, state.width || DEFAULT_W));   // Chrome wants whole numbers
    try {
      const { lnPanelWindow } = await chrome.storage.session.get("lnPanelWindow");
      if (lnPanelWindow) {
        const win = await chrome.windows.get(lnPanelWindow).catch(() => null);
        if (win) { await chrome.windows.update(lnPanelWindow, { focused: true }); hideAfterPop(); return; }
      }
      // On the right of this Chrome window, as tall as it; if Chrome won't
      // put it there (off screen), wherever Chrome likes.
      const url = chrome.runtime.getURL("sidepanel.html?window=1");
      const cur = await chrome.windows.getCurrent().catch(() => null);
      let win = null;
      if (cur?.width) {
        win = await chrome.windows.create({
          url, type: "popup", width: W, height: Math.round(cur.height),
          left: Math.round(cur.left + Math.max(0, cur.width - W)), top: Math.round(cur.top)
        }).catch(() => null);
      }
      if (!win) win = await chrome.windows.create({ url, type: "popup", width: W, height: Math.round(Math.min(screen.availHeight, 900)) });
      await chrome.storage.session.set({ lnPanelWindow: win.id });
      hideAfterPop();
    } catch (err) {
      console.warn("Q-notes: couldn't open the notes window", err);
    }
  }
  function hideAfterPop() {
    if (slides()) slidOut = false; else state.open = false;
    save();
    apply();
  }

  // ── Resize ──
  divider.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    divider.setPointerCapture(e.pointerId);
    document.body.classList.add("ln-embed-resizing");
    const move = (ev) => {
      if (mode === "bottom") {   // the top edge: taller / shorter
        state.bh = Math.round(Math.min(Math.max(window.innerHeight - ev.clientY, 160), window.innerHeight - 80));
        document.documentElement.style.setProperty("--ln-embed-h", `${state.bh}px`);
        return;
      }
      state.width = Math.min(Math.max(window.innerWidth - ev.clientX, MIN_W), Math.floor(window.innerWidth * MAX_SHARE));
      document.documentElement.style.setProperty("--ln-embed-w", `${state.width}px`);
    };
    const up = () => {
      divider.removeEventListener("pointermove", move);
      divider.removeEventListener("pointerup", up);
      document.body.classList.remove("ln-embed-resizing");
      save();
      apply();
      if (mode === "docked") window.dispatchEvent(new Event("resize"));
    };
    divider.addEventListener("pointermove", move);
    divider.addEventListener("pointerup", up);
  });
  divider.addEventListener("dblclick", () => {
    if (mode === "bottom") state.bh = 0; else state.width = DEFAULT_W;
    save(); apply();
    if (mode === "docked") window.dispatchEvent(new Event("resize"));
  });

  // ── Keyboard across the boundary (docked mode: Ctrl+.) ──
  function focusPanel() {
    if (mode === "float") { state.floatOpen = true; state.folded = false; save(); apply({ refit: false }); }
    else if (!shown()) { state.open = true; if (chromePanelOpen) forced = true; save(); apply(); }
    frame.focus();
    frame.contentWindow?.postMessage({ type: "ln-focus-composer" }, location.origin);
  }
  function focusDocument() {
    frame.blur();
    window.focus();
    if (slides() && slidOut) { slidOut = false; apply(); }
    const sel = getSelection();
    // Keep the PDF caret/selection; otherwise just give the page focus.
    if (!sel || !sel.rangeCount) document.querySelector("#viewer")?.focus?.();
  }
  // lnQuickWhenFolded (off unless switched on): while the floating panel is
  // folded or hidden, Ctrl+. opens the pop-up note box instead.
  let quickWhenFolded = false;
  chrome.storage.local.get("lnQuickWhenFolded", (r) => { quickWhenFolded = r?.lnQuickWhenFolded === true; });
  chrome.storage.onChanged.addListener((c, a) => { if (a === "local" && "lnQuickWhenFolded" in c) quickWhenFolded = c.lnQuickWhenFolded.newValue === true; });
  globalThis.LazyNotesPanelIdle = () => quickWhenFolded && mode === "float" && (state.folded || state.floatOpen === false);
  addEventListener("keydown", (e) => {
    if (slides()) return;   // tab / bottom: quick-note.js opens the pop-up note box
    if (globalThis.LazyNotesPanelIdle()) return;   // folded/hidden + setting: quick-note.js does it
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === ".") {
      e.preventDefault();
      focusPanel();
    }
  }, true);
  addEventListener("message", (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    if (e.data?.type === "ln-panel-done") focusDocument();
  });

  // ── Chrome's own side panel open? The docked one steps aside. ──
  async function checkChromePanel() {
    if (!chrome.runtime.getContexts) return;
    try {
      const ctx = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] });
      const open = ctx.length > 0;
      if (open) chrome.storage.local.get("lnReaderNativePanel", (r) => { if (r?.lnReaderNativePanel !== true) ready(); });   // shut it for this tab
      if (open !== chromePanelOpen) {
        chromePanelOpen = open;
        if (!open) forced = false;
        apply();
      }
    } catch (_) {}
  }
  checkChromePanel();
  setInterval(checkChromePanel, 4000);
  addEventListener("focus", checkChromePanel);

  let resizeT = null;
  addEventListener("resize", () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => {
      const maxW = Math.floor(window.innerWidth * MAX_SHARE);
      if (state.width > maxW && maxW >= MIN_W) state.width = maxW;
      apply({ refit: false });   // (also keeps the floating box on screen)
    }, 200);
  });

  // A toolbar too narrow for one row puts its middle controls on a second
  // row (see embedded-panel.css), so nothing overlaps.
  const toolbar = document.getElementById("toolbar");
  if (toolbar && window.ResizeObserver) {
    // The file name can shorten with "…" (up to ~90px left), so it doesn't
    // count in full: a long lecture name alone shouldn't push the page
    // controls onto a second row (owner, 2026-11-28).
    // Measured from the buttons inside, not the group: on two rows the
    // middle group spans the whole row and would never fit back on one.
    const widthOf = (c) => [...c.children].reduce((w, x) => {
      if (x.hidden || getComputedStyle(x).display === "none") return w;
      return w + 6 + (x.classList.contains("doc-title") ? Math.min(x.scrollWidth, 90) : x.offsetWidth);
    }, 0);
    const need = () => [...toolbar.children].reduce((w, c) => w + widthOf(c), 0) + 48;
    // Changed on the next frame, not inside the callback: changing the
    // toolbar's layout while it's being observed makes Chrome log
    // "ResizeObserver loop completed with undelivered notifications".
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const narrow = toolbar.clientWidth < need();
        if (narrow !== document.body.classList.contains("ln-tb-narrow")) {
          document.body.classList.toggle("ln-tb-narrow", narrow);
          document.documentElement.style.setProperty("--toolbar-h", `${toolbar.offsetHeight}px`);
        }
      });
    });
    ro.observe(toolbar);
    // Also when what's in it changes size (the file name arrives, the status
    // pill's text changes), not only when the window does.
    [...toolbar.children].forEach((c) => ro.observe(c));
  }

  // Hover to open (lnPanelHover): resting on the edge tab shows the panel,
  // resting on a folded floating bar unfolds it; moving away puts it back
  // (unless you've clicked into it to type).
  let hoverOn = true, hoverAuto = null, hoverT = 0, openMs = 300, closeMs = 700;   // lnPanelHoverMs / lnPanelHoverCloseMs
  const rest = (fn, ms) => { clearTimeout(hoverT); hoverT = setTimeout(fn, ms); };
  // With the Notes tab gone (lnEdgeTab off), the same hover lives on an
  // invisible strip where the tab was: the middle of the right edge (owner,
  // 2026-12-09: "why cant u keep the hover"). Passing by does nothing; resting
  // there opens the notes, like the tab did.
  const hot = document.createElement("div");
  hot.className = "ln-edge-hot";
  document.body.appendChild(hot);
  hotUi = () => { hot.hidden = edgeTabOn || !hoverOn || shown() || mode === "docked" || mode === "bottom" || iconsOn(); };
  const hoverOpen = () => {
    if (!hoverOn || shown()) return;
    rest(() => { if (shown()) return; hoverAuto = "show"; togglePanel(); }, openMs);
  };
  tabBtn.addEventListener("pointerenter", hoverOpen);
  hot.addEventListener("pointerenter", hoverOpen);
  hot.addEventListener("pointerleave", () => { if (hoverAuto) awayCheck(); else clearTimeout(hoverT); });
  const awayCheck = () => rest(() => {
    if (!hoverAuto || aside.matches(":hover") || tabBtn.matches(":hover") || hot.matches(":hover") || document.activeElement === frame || document.body.classList.contains("ln-embed-moving")) return;
    if (hoverAuto === "fold") { state.folded = true; apply({ refit: false }); }
    else if (shown()) togglePanel();
    hoverAuto = null;
  }, closeMs);
  tabBtn.addEventListener("pointerleave", () => { if (hoverAuto) awayCheck(); else clearTimeout(hoverT); });
  aside.addEventListener("pointerenter", () => {
    clearTimeout(hoverT);
    if (hoverOn && mode === "float" && state.folded) rest(() => { hoverAuto = "fold"; state.folded = false; apply({ refit: false }); }, openMs);
  });
  aside.addEventListener("pointerleave", () => { if (hoverAuto) awayCheck(); else clearTimeout(hoverT); });
  // Any deliberate use (a click into it, the buttons) keeps it open.
  aside.addEventListener("pointerdown", () => { hoverAuto = null; }, true);
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== null ? Number(v) : d);
  chrome.storage.local.get(["lnPanelHover", "lnPanelHoverMs", "lnPanelHoverCloseMs"], (r) => {
    hoverOn = r?.lnPanelHover !== false; openMs = num(r?.lnPanelHoverMs, 300); closeMs = num(r?.lnPanelHoverCloseMs, 700);
    hotUi();
  });
  chrome.storage.onChanged.addListener((c, a) => {
    if (a !== "local") return;
    if ("lnPanelHover" in c) { hoverOn = c.lnPanelHover.newValue !== false; hotUi(); }
    if ("lnPanelHoverMs" in c) openMs = num(c.lnPanelHoverMs.newValue, 300);
    if ("lnPanelHoverCloseMs" in c) closeMs = num(c.lnPanelHoverCloseMs.newValue, 700);
  });

  // Tell the background a reader is open: it switches Chrome's own side panel off here.
  const ready = () => chrome.runtime.sendMessage({ type: "READER_READY" }, () => void chrome.runtime.lastError);
  ready();
  addEventListener("focus", ready);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) ready(); });

  // The toolbar button (background) toggles this panel in readers.
  chrome.runtime.onMessage.addListener((m) => { if (m?.type === "LN_TOGGLE_PANEL") togglePanel(); });

  // Readers open full screen (once per tab; F11 leaves it). lnReaderFullscreen = false: off.
  chrome.storage.local.get("lnReaderFullscreen", (r) => {
    if (r?.lnReaderFullscreen === false) return;
    try { if (sessionStorage.getItem("ln-fs-done")) return; sessionStorage.setItem("ln-fs-done", "1"); } catch (_) {}
    chrome.runtime.sendMessage({ type: "READER_FULLSCREEN" }, () => void chrome.runtime.lastError);
  });

  // ── Settings ──
  chrome.storage.local.get(["lnPanelMode", "lnQuickFloat", "lnPanelFade", "lnEdgeTab"], (r) => {
    aside.classList.toggle("ln-fade", r.lnPanelFade !== false);
    setMode(r.lnPanelMode);
    floatBtnOn = r.lnQuickFloat === true;
    edgeTabOn = r.lnEdgeTab === true;
    apply();
  });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local") return;
    if ("lnPanelMode" in c) { setMode(c.lnPanelMode.newValue); if (mode !== "tab") slidOut = false; apply(); }
    if ("lnPanelFade" in c) aside.classList.toggle("ln-fade", c.lnPanelFade.newValue !== false);
    if ("lnEdgeTab" in c) { edgeTabOn = c.lnEdgeTab.newValue === true; apply({ refit: false }); }
    if ("lnQuickFloat" in c) { floatBtnOn = c.lnQuickFloat.newValue === true; apply({ refit: false }); }
  });

  apply({ refit: false });
})();
