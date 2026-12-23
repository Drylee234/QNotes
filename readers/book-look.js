// Q-notes — "Aa" in the ebook reader: the reading settings ReadEra has for
// ebooks (page colour, font, size, boldness, spacing, indent, margins,
// alignment, hyphenation, turning pages). They change only how the book
// looks: page numbers are counted from the text, so notes stay where they are.
// One look for all books, kept in localStorage "ln-book-look".
//
//   LnBookLook.init({ keepPlace })   keepPlace(fn): run fn, stay at the same words
//   LnBookLook.byPage()              true = turn a screenful at a time

globalThis.LnBookLook = (() => {
  const KEY = "ln-book-look";
  const DEFAULTS = { paper: "day", font: "georgia", size: 17, bold: 0, line: 1.65, para: 0.75, indent: 0, width: 632, align: "book", hyphens: false, turn: "scroll" };
  const PAPERS = [["day", "Day"], ["sepia", "Sepia"], ["twilight", "Twilight"], ["night", "Night"], ["console", "Console"]];
  const FONTS = {
    georgia: ["Georgia", 'Georgia, "Times New Roman", serif'],
    times: ["Times New Roman", '"Times New Roman", Times, serif'],
    palatino: ["Palatino", '"Palatino Linotype", Palatino, "Book Antiqua", serif'],
    inter: ["Q-notes (Inter)", "var(--font)"],
    arial: ["Arial", "Arial, Helvetica, sans-serif"],
    verdana: ["Verdana", "Verdana, Geneva, sans-serif"],
    mono: ["Typewriter", '"Courier New", Courier, monospace'],
  };
  // [setting, label, least, most, step, how it's shown]
  const STEPS = [
    ["size", "Text size", 12, 34, 1, (v) => `${v}`],
    ["bold", "Boldness", 0, 5, 1, (v) => (v ? `+${v}` : "Normal")],
    ["line", "Line spacing", 1.2, 2.4, 0.15, (v) => v.toFixed(2)],
    ["para", "Paragraph gap", 0, 2, 0.25, (v) => (v ? v.toFixed(2) : "None")],
    ["indent", "First-line indent", 0, 4, 0.5, (v) => (v ? v.toFixed(1) : "None")],
    // Shown as margins (as in ReadEra); kept as the width of the text.
    ["width", "Margins", 432, 1032, -100, (v) => `${Math.round((1032 - v) / 100)}`],
  ];

  let look = { ...DEFAULTS };
  try { look = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) }; } catch (_) {}
  let keep = (fn) => fn();
  let panel = null;

  function paint() {
    const s = document.documentElement.style;
    document.body.dataset.paper = look.paper;
    document.body.dataset.align = look.align;
    document.body.classList.toggle("book-hyphens", !!look.hyphens);
    s.setProperty("--bk-font", (FONTS[look.font] || FONTS.georgia)[1]);
    s.setProperty("--bk-size", `${look.size}px`);
    s.setProperty("--bk-bold", `${look.bold * 0.012}em`);
    s.setProperty("--bk-line", String(look.line));
    s.setProperty("--bk-para", `${look.para}em`);
    s.setProperty("--bk-indent", `${look.indent}em`);
    s.setProperty("--bk-width", `${look.width}px`);
  }

  function set(change) {
    keep(() => { Object.assign(look, change); paint(); });
    try { localStorage.setItem(KEY, JSON.stringify(look)); } catch (_) {}
    show();
  }

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function choice(label, key, options) {
    const row = el("div", "bl-row"), seg = el("div", "bl-seg");
    seg.setAttribute("role", "radiogroup");
    seg.setAttribute("aria-label", label);
    options.forEach(([value, text]) => {
      const b = el("button", "", text);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.key = key;
      b.dataset.value = String(value);
      b.addEventListener("click", () => set({ [key]: value }));
      seg.append(b);
    });
    row.append(el("span", "bl-label", label), seg);
    return row;
  }

  function build() {
    panel = el("div", "book-look");
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Reading settings");
    const papers = el("div", "bl-papers");
    PAPERS.forEach(([id, name]) => {
      const b = el("button", "bl-paper");
      b.type = "button";
      b.dataset.paper = id;
      b.append(el("span", "bl-swatch", "Aa"), el("span", "", name));
      b.addEventListener("click", () => set({ paper: id }));
      papers.append(b);
    });
    const fontRow = el("label", "bl-row"), font = el("select", "bl-font");
    Object.entries(FONTS).forEach(([id, [name]]) => font.append(new Option(name, id)));
    font.addEventListener("change", () => set({ font: font.value }));
    fontRow.append(el("span", "bl-label", "Font"), font);
    panel.append(papers, fontRow);

    STEPS.forEach(([key, label, min, max, step]) => {
      const row = el("div", "bl-row"), box = el("div", "bl-step");
      const go = (dir) => () => set({ [key]: Math.round(Math.min(max, Math.max(min, look[key] + dir * step)) * 100) / 100 });
      const less = el("button", "", "−"), more = el("button", "", "+"), value = el("output");
      less.type = more.type = "button";
      less.setAttribute("aria-label", `Less: ${label}`);
      more.setAttribute("aria-label", `More: ${label}`);
      less.addEventListener("click", go(-1));
      more.addEventListener("click", go(1));
      value.dataset.key = key;
      box.append(less, value, more);
      row.append(el("span", "bl-label", label), box);
      panel.append(row);
    });
    panel.append(
      choice("Alignment", "align", [["book", "Book's"], ["left", "Left"], ["justify", "Justified"]]),
      choice("Hyphenation", "hyphens", [[false, "Off"], [true, "On"]]),
      choice("Turning pages", "turn", [["scroll", "Scroll"], ["page", "Page by page"]]));
    const reset = el("button", "bl-reset", "Back to normal");
    reset.type = "button";
    reset.addEventListener("click", () => set({ ...DEFAULTS }));
    panel.append(reset);
    document.body.append(panel);
  }

  function show() {
    if (!panel) return;
    panel.querySelectorAll(".bl-paper").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.paper === look.paper)));
    panel.querySelector(".bl-font").value = look.font;
    STEPS.forEach(([key, , min, max, step, say]) => {
      const out = panel.querySelector(`output[data-key="${key}"]`), v = look[key];
      out.textContent = say(v);
      out.previousSibling.disabled = step > 0 ? v <= min : v >= max;
      out.nextSibling.disabled = step > 0 ? v >= max : v <= min;
    });
    panel.querySelectorAll(".bl-seg button").forEach((b) => b.setAttribute("aria-checked", String(String(look[b.dataset.key]) === b.dataset.value)));
  }

  function init({ keepPlace }) {
    keep = keepPlace;
    build();
    show();
    const btn = document.getElementById("look-btn");
    const open = (yes) => { panel.hidden = !yes; btn.setAttribute("aria-expanded", String(yes)); btn.classList.toggle("on", yes); };
    btn.addEventListener("click", () => {
      const r = btn.getBoundingClientRect();
      panel.style.top = `${r.bottom + 8}px`;
      panel.style.right = `${Math.max(8, Math.min(innerWidth - r.right, innerWidth - 328))}px`;
      open(panel.hidden);
    });
    document.addEventListener("pointerdown", (e) => { if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) open(false); }, true);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) { e.stopPropagation(); open(false); btn.focus(); } }, true);
  }

  paint();
  return { init, byPage: () => look.turn === "page" };
})();
