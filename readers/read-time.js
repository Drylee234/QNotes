// Q-notes — how soon you'll finish the chapter, and folded contents.
// Shared by the PDF and ebook readers.
//
// The time comes from how fast you read THIS document: each time you go on to
// the next page, how long the last one took. Skims, jumps and breaks (faster
// than 600 or slower than 40 words a minute) don't count, nor does time with
// the tab hidden. It starts from an ordinary 220 words a minute, so there's an
// answer at once, and leans on your own pace after a few pages. Kept on this
// computer (localStorage "ln-read-speed", the last 40 documents).

globalThis.LnReadTime = (() => {
  const KEY = "ln-read-speed";
  const LETTERS = 5;                                   // per word, spaces not counted
  const START = { letters: 4500, ms: (4500 / LETTERS / 220) * 60000 };
  const doc = () => location.pathname + location.search;   // read each time: opening a file changes it
  let page = 0, since = 0, letters = 0, away = 0;

  const all = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) { return {}; } };

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) away = Date.now();
    else if (away) { since += Date.now() - away; away = 0; }
  });

  // You're now on page n, which has this many letters.
  function at(n, count) {
    if (n === page) { letters = count; return; }
    const ms = Date.now() - since, words = letters / LETTERS, pace = words / (ms / 60000);
    if (n === page + 1 && words > 30 && pace >= 40 && pace <= 600) {
      const book = all(), old = book[doc()] || { letters: 0, ms: 0 };
      delete book[doc()];                                // newest last
      // Older pages slowly count for less, so it follows you as you warm up.
      book[doc()] = { letters: Math.round(old.letters * 0.95 + letters), ms: Math.round(old.ms * 0.95 + ms) };
      const keys = Object.keys(book);
      keys.slice(0, Math.max(0, keys.length - 40)).forEach((k) => delete book[k]);
      try { localStorage.setItem(KEY, JSON.stringify(book)); } catch (_) {}
    }
    page = n; letters = count; since = Date.now();
  }

  function minutes(count) {
    const mine = all()[doc()] || { letters: 0, ms: 0 };
    return (count * (START.ms + mine.ms)) / (START.letters + mine.letters) / 60000;
  }

  // "6 pages, about 9 min left"
  function left(pages, count) {
    const m = Math.max(1, Math.round(minutes(count)));
    const time = m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
    return `${pages > 0 ? `${pages} page${pages === 1 ? "" : "s"}` : "last page"}, about ${time} left`;
  }

  // ── Contents ──
  // Chapters show with their sub-sections folded. A "Part I" only groups
  // chapters, so it starts open and is never "the chapter" you're in.
  const isPart = (title) => /^(part|book|volume)\b/i.test(title || "");
  const up = (row) => row.parentElement?.closest(".ol-item");
  const titleOf = (row) => row.querySelector(".ol-title").textContent;

  // The chapter an entry belongs to, and where it ends.
  // entries: [{ el, … }] in order; pos(entry) = its place; end = the document's.
  function chapter(entries, cur, pos, end) {
    let row = cur.el;
    for (let p = up(row); p && !isPart(titleOf(p)); p = up(p)) row = p;
    const group = isPart(titleOf(row));
    const next = entries.find((e) => pos(e) > pos(cur) && (group || !row.contains(e.el)));
    return { row, title: titleOf(row), end: next ? pos(next) : end };
  }

  // Light up where you are: the entry itself, or the folded one it's inside.
  function mark(list, el) {
    let show = el;
    for (let p = el && up(el); p; p = up(p)) if (!p.classList.contains("open")) show = p;
    list.querySelectorAll(".ol-item.current").forEach((x) => { if (x !== show) x.classList.remove("current"); });
    show?.classList.add("current");
    return show;
  }

  // The "… left" line under the chapter you're in.
  function sayLeft(list, row, text) {
    let el = list.querySelector(".ol-left");
    if (!row || !text) { el?.remove(); return; }
    if (!el) { el = document.createElement("div"); el.className = "ol-left"; }
    if (el.textContent !== text) el.textContent = text;
    const line = row.querySelector(".ol-line");
    if (line.nextElementSibling !== el) line.after(el);
  }

  return { at, left, isPart, chapter, mark, sayLeft };
})();
