// Q-notes — "Start Q-notes on" (Settings › lnStartPage; background.js acts on
// the toolbar button). This file, loaded by the main page (courses.html and
// the other All notes pages) and by the notes panel (sidepanel.html):
//   • remembers where you were last (lnLastPlace "main" | "home" | "study" | "ai")
//     for "Where I left off";
//   • on the main page: the "☆ Start here" button in the top bar, which makes
//     the main page your start page (★ once it is; click again to go back to
//     "As now");
//   • in the panel on a web page: which view it opens on (Home for "Panel
//     Home", the last view for "Where I left off"; Study otherwise, as before).
// The readers' built-in panel is left as it was.
(() => {
  if (!globalThis.chrome?.storage?.local) return;
  const store = chrome.storage.local;
  const q = new URLSearchParams(location.search);
  const isPanel = /\/sidepanel\.html$/.test(location.pathname);
  const inReader = isPanel && q.has("embedded") && !q.has("page");
  if (inReader) return;

  const remember = (place) => store.set({ lnLastPlace: place });

  // ── The main page (and the other All notes pages) ──
  if (!isPanel) {
    const seen = () => { if (document.visibilityState === "visible") remember("main"); };
    seen();
    document.addEventListener("visibilitychange", seen);
    addEventListener("focus", seen);
    if (document.body?.dataset.page !== "courses") return;
    const bar = document.querySelector(".topbar");
    const before = bar?.querySelector('a[href="pdfreader.html"]');
    if (!bar) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "start-here";
    btn.className = "topbar-link topbar-btn start-here";
    bar.insertBefore(btn, before || null);
    const show = (start) => {
      const on = start === "main";
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
      btn.innerHTML = on ? '<span aria-hidden="true">★</span> Your start page' : '<span aria-hidden="true">☆</span> Start here';
      btn.title = on
        ? "The Q-notes toolbar button opens this page. Click to go back to how it was (Settings › Start Q-notes on)."
        : "Make the Q-notes toolbar button open this page (Settings › Start Q-notes on). Alt+Shift+L still opens the notes panel.";
    };
    let current = "now";
    store.get("lnStartPage", (r) => { current = r?.lnStartPage || "now"; show(current); });
    chrome.storage.onChanged.addListener((c, a) => { if (a === "local" && c.lnStartPage) { current = c.lnStartPage.newValue || "now"; show(current); } });
    btn.addEventListener("click", () => store.set({ lnStartPage: current === "main" ? "now" : "main" }));
    return;
  }

  // ── The notes panel (Chrome's side panel, or ours on a web page) ──
  const loadedAt = Date.now();
  const tabs = () => [...document.querySelectorAll(".view-tab")];
  // Record the view you move to (not the ones the panel picks while it starts).
  new MutationObserver(() => {
    if (Date.now() - loadedAt < 1500 || document.visibilityState !== "visible") return;
    const v = document.querySelector(".view-tab.active")?.dataset.view;
    if (v) remember(v);
  }).observe(document.getElementById("view-tabs") || document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
  // …and the view you're using (a click or a key in the panel), so
  // "Where I left off" also means the panel after you'd been on the main page.
  const using = () => { const v = document.querySelector(".view-tab.active")?.dataset.view; if (v) remember(v); };
  addEventListener("pointerdown", using, true);
  addEventListener("keydown", using, true);

  // Our panel on a web page: open on the chosen view. (sidepanel.js puts it on
  // Study first; this runs after that.)
  if (!q.has("embedded")) return;
  store.get(["lnStartPage", "lnLastPlace"], (r) => {
    const start = r?.lnStartPage || "now";
    let view = start === "home" ? "home"
      : start === "last" && ["home", "study", "ai"].includes(r?.lnLastPlace) ? r.lnLastPlace : "";
    if (!view || view === "study") return;
    if (view === "home") document.body.classList.add("ln-show-home");   // Home is hidden in this panel otherwise
    const go = () => tabs().find((t) => t.dataset.view === view && !t.hidden)?.click();
    setTimeout(go, 30);
    setTimeout(go, 600);   // after sidepanel.js's own "Study" at 500 ms
  });
})();
