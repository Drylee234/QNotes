// Q-notes — ebook reader ↔ highlighter bridge.
// Loaded before content.js on epubreader.html, as docxreader-host.js is for
// Word: notes taken here say which book and page they came from, and their
// link opens this reader at that page.
//
// An ebook has no pages of its own: its text reflows. So the reader counts
// them from the text itself (about 300 words each, always starting at a
// paragraph, and a new one for each of the book's files). They never depend on
// the zoom, the window or the panel, so "page 45" in a note stays page 45.
// ⚠️ Saved notes point at these pages: changing PAGE_CHARS or the rules in
// build() would move them.
//
// epubreader.js calls LazyBook.build(sections) once the book is drawn and
// fills in LazyBook.source: { kind: "url", url, name } | { kind: "local", id, name }

globalThis.LazyBook = {
  PAGE_CHARS: 1500,      // letters, not counting spaces
  source: null,

  // The whole book's text without spaces, and where it lives: nodes[i]'s text
  // starts at starts[i]. (One entry per character, as in the other readers,
  // would be millions for a textbook.)
  text: "", nodes: [], starts: [],
  pages: [],             // [{ el, at }]: the element each page starts with, and its place in text
  sectionAt: null,       // set by epubreader.js: place in text → { title, depth } | null

  squash(str) {
    return String(str ?? "").replace(/[\s\u00ad]+/g, "");
  },

  build(sections) {
    const BLOCK = "p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre,td,th,dt,dd,figcaption,caption,section,article,aside,header,footer,nav,main,address,center";
    const parts = [];
    let at = 0;
    this.nodes = []; this.starts = []; this.pages = [];
    sections.forEach((section) => {
      this.pages.push({ el: section, at });
      let pageAt = at, lastBlock = null;
      const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = this.squash(node.nodeValue);
        if (!text) continue;
        const block = node.parentElement.closest(BLOCK);
        if (block !== lastBlock) {
          // Only where a block begins (not where its text goes on after a nested one).
          if (at - pageAt >= this.PAGE_CHARS && !(lastBlock && block.contains(lastBlock))) {
            this.pages.push({ el: block, at });
            pageAt = at;
          }
          lastBlock = block;
        }
        this.nodes.push(node);
        this.starts.push(at);
        parts.push(text);
        at += text.length;
      }
    });
    this.text = parts.join("");
  },

  // Last index whose value is ≤ v in a sorted list (by get).
  lastAtOrBefore(list, v, get = (x) => x) {
    let lo = 0, hi = list.length - 1, hit = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (get(list[mid]) <= v) { hit = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return hit;
  },

  // Place in text of a point in the page (a node, and an offset in it).
  placeOf(node, offset = 0) {
    const range = document.createRange();
    range.setStart(node, offset);
    let lo = 0, hi = this.nodes.length;      // first text node ending at or after the point
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (range.comparePoint(this.nodes[mid], this.nodes[mid].length) >= 0) hi = mid; else lo = mid + 1;
    }
    if (lo === this.nodes.length) return this.text.length;
    const inside = this.nodes[lo] === node ? this.squash(node.nodeValue.slice(0, offset)).length : 0;
    return this.starts[lo] + inside;
  },

  // The other way: { node, offset } of the character at a place.
  pointAt(place) {
    const i = this.lastAtOrBefore(this.starts, place);
    const value = this.nodes[i].nodeValue;
    let left = place - this.starts[i];
    for (let k = 0; k < value.length; k++) {
      if (/[\s\u00ad]/.test(value[k])) continue;
      if (left-- === 0) return { node: this.nodes[i], offset: k };
    }
    return { node: this.nodes[i], offset: value.length };
  },

  // Several pages can start at one place (pictures only): the last of them.
  pageAt(place) {
    return this.lastAtOrBefore(this.pages, place, (p) => p.at) + 1;
  },
  pageOf(el) {
    if (!el || !this.pages.length) return null;
    // By position in the page, so a picture between two texts counts too.
    let lo = 0, hi = this.pages.length - 1, hit = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, start = this.pages[mid].el;
      const before = start === el || start.compareDocumentPosition(el) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY);
      if (before) { hit = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return hit + 1;
  },

  // Upper/lower case ignored: a heading the book shows in capitals is
  // selected (and saved) in capitals.
  get lower() {
    if (this._of !== this.text) {
      const low = this.text.toLowerCase();
      this._of = this.text;
      this._low = low.length === this.text.length ? low : this.text;   // a few letters change length
    }
    return this._low;
  },
  needle(str) {
    const s = this.squash(str), low = s.toLowerCase();
    return this.lower !== this.text && low.length === s.length ? low : s;
  },

  // Where a note's words are, as a Range; null when they aren't in the book
  // (the note was edited since).
  find(words, page, occurrence = 0) {
    const needle = this.needle(words), start = this.pages[page - 1];
    if (!needle) return null;
    let at = -1;
    if (start) {
      const end = this.pages[page]?.at ?? this.text.length;
      let hit = this.lower.indexOf(needle, start.at);
      if (hit !== -1 && hit < end) at = hit;
      for (let k = 0; k < occurrence && hit !== -1; k++) {
        hit = this.lower.indexOf(needle, hit + 1);
        if (hit !== -1 && hit < end) at = hit; else break;
      }
    }
    // Not on its page: long enough words can't be anything else in the book.
    if (at === -1 && needle.length >= 25) at = this.lower.indexOf(needle);
    if (at === -1) return null;
    const from = this.pointAt(at), to = this.pointAt(at + needle.length - 1);
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset + 1);
    return range;
  },

  // This reader's link for the open book, without #page.
  docLink() {
    const src = this.source;
    if (src?.kind === "url")   return chrome.runtime.getURL(`epubreader.html?url=${encodeURIComponent(src.url)}`);
    if (src?.kind === "local") return chrome.runtime.getURL(`epubreader.html?local=${encodeURIComponent(src.id)}`);
    return location.href.split("#")[0];
  }
};

globalThis.LazyNotesHost = {
  inBook(el) { return !!el?.closest?.("#book"); },

  pageOf(el) {
    return this.inBook(el) ? globalThis.LazyBook.pageOf(el) : null;
  },

  sourceUrl(el) {
    const n = this.pageOf(el);
    return globalThis.LazyBook.docLink() + (n ? `#page=${n}` : "");
  },

  sourceTitle(el) {
    const B = globalThis.LazyBook;
    const n = this.pageOf(el);
    if (!B.source) return null;
    return n ? `${B.source.name}, page ${n}` : B.source.name;
  },

  // The chapter the selection is in, for the pop-up's "Add heading … first".
  sectionFor(el) {
    const B = globalThis.LazyBook;
    return this.inBook(el) && B.sectionAt ? B.sectionAt(B.placeOf(el)) : null;
  },

  // { page, occurrence }: which match of the selected text on that page was
  // picked, so a phrase that appears twice is highlighted where it was taken.
  anchorFor(range) {
    const B = globalThis.LazyBook;
    const node = range?.startContainer;
    if (!node || !this.inBook(node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)) return null;
    const place = B.placeOf(node, range.startOffset);
    const page = B.pageAt(place);
    const needle = B.needle(range.toString());
    let occurrence = 0;
    if (needle) {
      for (let i = B.lower.indexOf(needle, B.pages[page - 1].at); i !== -1 && i < place; i = B.lower.indexOf(needle, i + 1)) occurrence++;
    }
    return { page, occurrence };
  }
};
