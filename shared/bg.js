/* Q-notes: custom background (built-in presets, your own gradient, or your own picture).
   Used by the web app (server/static/bg.js, a copy) and the extension's Study page
   (shared/bg.js). Keep the two copies the same.
   Saved per device in localStorage; the page's own CSS keeps notes on a readable card.
   Text follows the background: a light background gets dark text and a light card,
   a dark one light text and a dark card (<html data-bg-tone="light|dark">), whatever
   the phone's or computer's dark mode says. The card can be switched off (qn-bg-card).
   Where the button goes: <script src="bg.js" data-mount="#some-el"> puts a button in
   that element; with no data-mount it adds "Background…" to the web app's ⋯ menu. */
(() => {
  const MOUNT = document.currentScript && document.currentScript.dataset.mount;
  const KEY = "qn-bg";
  const CARD_KEY = "qn-bg-card";   // "off" = no card behind the notes
  const PRESETS = [
    { id: "none", name: "None", css: "" },
    { id: "dawn", name: "Dawn", css: "linear-gradient(135deg,#ffecd2,#fcb69f)" },
    { id: "ocean", name: "Ocean", css: "linear-gradient(135deg,#2193b0,#6dd5ed)" },
    { id: "lavender", name: "Lavender", css: "linear-gradient(135deg,#e0c3fc,#8ec5fc)" },
    { id: "mint", name: "Mint", css: "linear-gradient(135deg,#d4fc79,#96e6a1)" },
    { id: "sunset", name: "Sunset", css: "linear-gradient(135deg,#ff7e5f,#feb47b)" },
    { id: "night", name: "Night", css: "linear-gradient(160deg,#0f2027,#203a43,#2c5364)" },
    { id: "indigo", name: "Indigo", css: "linear-gradient(135deg,#4f46e5,#9333ea)" },
    { id: "aurora", name: "Aurora", css: "radial-gradient(at 20% 20%,#a7f3d0 0,transparent 50%),radial-gradient(at 80% 30%,#c4b5fd 0,transparent 50%),radial-gradient(at 50% 90%,#fbcfe8 0,transparent 55%),#f8fafc" },
    { id: "paper", name: "Paper dots", css: "radial-gradient(#c9c9d1 1px,transparent 1.2px) 0 0/18px 18px,#faf8f3" },
    { id: "grid", name: "Grid", css: "linear-gradient(#dbe4f0 1px,transparent 1px) 0 0/22px 22px,linear-gradient(90deg,#dbe4f0 1px,transparent 1px) 0 0/22px 22px,#f7f9fc" },
    { id: "slate", name: "Slate", css: "linear-gradient(180deg,#1e293b,#0f172a)" },
  ];
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { kind: "none" }; } catch { return { kind: "none" }; } };
  const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); return true; } catch { return false; } };
  const gradCss = (g) => `linear-gradient(${g.angle}deg,${g.from},${g.to})`;
  function cssFor(v) {
    if (v.kind === "preset") return (PRESETS.find((p) => p.id === v.id) || {}).css || "";
    if (v.kind === "gradient") return gradCss(v);
    if (v.kind === "image" && v.data) return `center/cover no-repeat url("${v.data}")`;
    return "";
  }
  // ── Is the background light or dark? (so the text can be the opposite) ──
  // Relative luminance (WCAG); above ~0.18 black text has more contrast than white.
  function lum(hex) {
    let h = hex.replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const ch = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }
  const toneOfLum = (l) => (l > 0.18 ? "light" : "dark");
  function toneOfCss(css) {
    const hexes = css.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi);
    if (!hexes) return null;
    return toneOfLum(hexes.reduce((a, h) => a + lum(h), 0) / hexes.length);
  }
  // A picture: average luminance of a small copy of it.
  function toneOfImage(src) {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas"); c.width = 32; c.height = 32;
          const g = c.getContext("2d"); g.drawImage(img, 0, 0, 32, 32);
          const d = g.getImageData(0, 0, 32, 32).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) sum += lum("#" + [d[i], d[i + 1], d[i + 2]].map((n) => n.toString(16).padStart(2, "0")).join(""));
          res(toneOfLum(sum / (d.length / 4)));
        } catch { res(null); }
      };
      img.onerror = () => res(null);
      img.src = src;
    });
  }
  function toneOf(v) {
    if (v.kind === "image") return v.tone || null;
    return toneOfCss(cssFor(v));
  }

  const layer = document.createElement("div");
  layer.className = "bg-layer";
  document.body.prepend(layer);
  function apply(v = read()) {
    const css = cssFor(v);
    layer.style.background = css;
    layer.style.filter = v.kind === "image" && v.blur ? `blur(${v.blur}px)` : "";
    layer.style.inset = v.kind === "image" && v.blur ? `-${v.blur * 2}px` : "0";
    const root = document.documentElement;
    root.classList.toggle("has-bg", !!css);
    const tone = css ? toneOf(v) : null;
    if (tone) root.dataset.bgTone = tone; else delete root.dataset.bgTone;
    root.classList.toggle("bg-nocard", !!css && cardOff());
    // An older saved picture without its tone: work it out once and keep it.
    if (v.kind === "image" && v.data && !v.tone) {
      toneOfImage(v.data).then((t) => {
        const now = read();
        if (t && now.kind === "image" && now.data === v.data) { now.tone = t; save(now); apply(now); }
      });
    }
  }
  const cardOff = () => { try { return localStorage.getItem(CARD_KEY) === "off"; } catch { return false; } };
  apply();

  // Shrink a picture so it fits in storage (~ a few hundred KB).
  function shrink(file) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1920, s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res(c.toDataURL("image/jpeg", 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Couldn't read that picture.")); };
      img.src = url;
    });
  }

  const sheet = document.createElement("div");
  sheet.className = "bg-sheet"; sheet.hidden = true;
  sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-label", "Background");
  sheet.innerHTML = `
    <div class="bg-head"><strong>Background</strong><button type="button" class="bg-close" aria-label="Close">✕</button></div>
    <div class="bg-title">Built-in</div>
    <div class="bg-grid"></div>
    <div class="bg-title">Your gradient</div>
    <div class="bg-grad">
      <label>From <input type="color" class="g-from" value="#4f46e5"></label>
      <label>To <input type="color" class="g-to" value="#ec4899"></label>
      <label class="g-ang-l">Angle <input type="range" class="g-ang" min="0" max="360" step="5" value="135"><span class="g-ang-v">135°</span></label>
      <div class="bg-prev"></div>
      <button type="button" class="bg-btn g-use">Use gradient</button>
    </div>
    <div class="bg-title">Your picture</div>
    <div class="bg-img">
      <label class="bg-pick">Choose a picture…<input type="file" accept="image/*" hidden></label>
      <label class="g-ang-l">Blur <input type="range" class="i-blur" min="0" max="20" value="0"><span class="i-blur-v">0px</span></label>
      <div class="bg-msg"></div>
    </div>
    <div class="bg-title">Look</div>
    <label class="bg-card-l"><input type="checkbox" class="bg-card"> Card behind the notes</label>
    <div class="bg-hint">Text colour follows the background by itself. Without the card, text sits right on the background: fine on plain colours, harder to read on busy pictures.</div>`;
  document.body.append(sheet);
  const $s = (q) => sheet.querySelector(q);
  const grid = $s(".bg-grid");
  PRESETS.forEach((p) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "bg-sw"; b.dataset.id = p.id;
    b.innerHTML = `<span class="bg-sw-c"></span><span class="bg-sw-n">${p.name}</span>`;
    b.querySelector(".bg-sw-c").style.background = p.css || "var(--bg)";
    b.addEventListener("click", () => set(p.id === "none" ? { kind: "none" } : { kind: "preset", id: p.id }));
    grid.append(b);
  });
  const from = $s(".g-from"), to = $s(".g-to"), ang = $s(".g-ang"), blur = $s(".i-blur"), msg = $s(".bg-msg");
  const curGrad = () => ({ kind: "gradient", from: from.value, to: to.value, angle: +ang.value });
  function preview() { $s(".g-ang-v").textContent = ang.value + "°"; $s(".bg-prev").style.background = gradCss(curGrad()); }
  [from, to, ang].forEach((el) => el.addEventListener("input", () => { preview(); if (read().kind === "gradient") set(curGrad()); }));
  $s(".g-use").addEventListener("click", () => set(curGrad()));
  blur.addEventListener("input", () => {
    $s(".i-blur-v").textContent = blur.value + "px";
    const v = read(); if (v.kind === "image") { v.blur = +blur.value; set(v); }
  });
  $s("input[type=file]").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    msg.textContent = "Loading…";
    try {
      const data = await shrink(f);
      const tone = await toneOfImage(data);
      msg.textContent = set({ kind: "image", data, blur: +blur.value, tone }) ? "" : "That picture is too big to save on this device. Try a smaller one.";
    } catch (err) { msg.textContent = err.message; }
  });
  const cardBox = $s(".bg-card");
  cardBox.addEventListener("change", () => {
    try { if (cardBox.checked) localStorage.removeItem(CARD_KEY); else localStorage.setItem(CARD_KEY, "off"); } catch {}
    apply();
  });
  function set(v) {
    const ok = save(v);
    if (ok) { apply(v); mark(); }
    return ok;
  }
  function mark() {
    const v = read();
    grid.querySelectorAll(".bg-sw").forEach((b) => b.classList.toggle("on",
      (v.kind === "none" && b.dataset.id === "none") || (v.kind === "preset" && v.id === b.dataset.id)));
  }
  function open() {
    const v = read();
    if (v.kind === "gradient") { from.value = v.from; to.value = v.to; ang.value = v.angle; }
    if (v.kind === "image") { blur.value = v.blur || 0; $s(".i-blur-v").textContent = blur.value + "px"; }
    cardBox.checked = !cardOff();
    preview(); mark(); msg.textContent = ""; sheet.hidden = false;
  }
  $s(".bg-close").addEventListener("click", () => { sheet.hidden = true; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") sheet.hidden = true; });

  // Where the button lives
  const mountEl = MOUNT && document.querySelector(MOUNT);
  if (mountEl) {
    const b = document.createElement("button");
    b.type = "button"; b.id = "bg-open"; b.className = "bg-open-btn";
    b.title = "Background"; b.setAttribute("aria-label", "Background");
    b.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M2.5 11l3.5-3.5 3 3 2-2 2.5 2.5"/><circle cx="10.5" cy="5.5" r="1"/></svg>';
    mountEl.append(b);
    b.addEventListener("click", (e) => { e.stopPropagation(); open(); });
  }
  const menu = !MOUNT && document.getElementById("menu");
  if (menu) {
    const b = document.createElement("button");
    b.type = "button"; b.id = "bg-open"; b.textContent = "Background…";
    menu.insertBefore(b, document.getElementById("forget"));
    b.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = true; open(); });
  }
  window.qnBackground = { open };
})();
