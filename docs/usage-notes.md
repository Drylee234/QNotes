# Usage notes — how the extension is really used

Observations from the owner's real notes (exports, screen recordings), what
went wrong, whose slip it was (the extension's or the person's), and what was
changed because of it. Read this before "fixing" a behaviour that looks odd:
it may exist because of something below.

**Add an entry** whenever the owner shares real notes, screenshots or
recordings, or reports a slip. Newest first. Keep each one short: what was
seen → cause → what changed (commit) or what's still open.

---

## 2026-12-23 · Moved the folder, logged in, notes didn't come back
- Owner moved the extension's folder on the PC: Chrome gives an unpacked extension its ID from the folder's path, so the moved copy started empty. Logging in didn't help → **the extension's slip**: sync only ever sent notes, never brought them down, and the first course made in the empty copy would have replaced the account's newest copy.
- Changed (v4.11, `background/bg_pull.js`): the first sync after logging in adds the account's notes that aren't here (never changes one that is), and nothing is sent until that worked. Don't add a `key` to `manifest.json` to fix the ID: it would change everyone's ID once and empty every installed copy.
- Then PDFs opened "from their former location" and the reader threw `DataError … key path did not yield a value`. **The extension's slips**: a note's link to a file holds the old copy's extension ID; the files live in that old copy's storage; and `getLocalFile` returned the request itself when a file wasn't there, so the "not on this computer" message never showed. Changed: links open in the copy you're using (`shared/own-link.js`, saved notes untouched), a missing file comes from the account's copy or is asked for once by name, and keeps the id its notes use (`readers/find-file.js`).

---

## 2026-11-27 (day) · AI connection
- Both routes failed with no clear reason → server and extension now name every failure with a code (`server/README.md`). Then **[AI_EMPTY]**: Groq's default model gpt-oss-120b "thinks" first and the test allowed only 16 tokens → room given (≥ 400 + reasoning_effort low). Owner confirmed **AI works** through the Render server.
- Chrome error "windows.create … width: expected integer" on the panel pop-out → sizes rounded.
- Many usage reports this day are in `docs/roadmap.md` (not built, by the owner's rule).

---

## 2026-11-27 (morning) · Ideas to save (owner: "not yet, just mentioning")

- **Spacing, what was really meant:** notes at the *same* indent should sit closer together than the gap where the indent changes (entering / leaving a nest). The night's change made every gap 2px; next step = small gap within a level, bigger gap at an indent change. Not built.
- **Edge tab panel feels off** → maybe a horizontal panel (slides from top/bottom) so click-and-disappear feels smoother. Not built; doesn't affect owner yet. Note: a bottom drawer was rejected earlier (handoff §7): ask before building.
- **Login layer:** no login = no backup; logged in = sync is automatic between desktop and phone (no "Sync now"). Then **share notes from one account to another**. Not built. Server today: Render + Postgres with one shared key (handoff §8).
- Owner may switch accounts: keep handoff + usage notes complete so a new session needs no back-and-forth.

---

## 2026-11-27 (night) · Owner's list before logging off + Claude's own test run on a PDF

**Asked for (owner)**
- Settings were cluttered: couldn't tell "switches kept in case I want to revert" from useful ones → regrouped: everyday choices first, **Fine-tuning** (helpers that are on), **Old ways, kept in case you want them back** (all off; tick to bring an old way back). Changed lines get a mark + ↺ (back to default); "Find a setting" box. `lnPagePanelOwn` shows inverted there ("Chrome's own side panel… instead").
- "Forgetting how to use my own creation" → **How-to-use tour** (`tour.html`): slides with real screenshots and numbered markers; opens by itself each time the extension is reloaded/updated (`lnTourOnReload`, switch on the tour's last line and in Settings). Pictures are made by `tools/make-tour-shots.js` — rerun it after UI changes.
- **The real reason for the indent/ownership complaints**: the gap between two separately saved notes (8px) was bigger than between lines typed in one note (0px) → notes now sit 2px apart (headings keep their room). `lnNoteGap` "roomy" = old gap (in Old ways).
- ⋮⋮ ⇤ ⇥ edge buttons hard to find → bigger, stacked down the left margin (still off the words), wider hover zone; the hovered note's card wins over a focused one. `lnToolsSize` "small" = old row. (Existing shortcut: Alt + ← → on a focused note.)
- "Why can't I edit typed notes in All notes" → typed notes edit in place there (same formatted box; Enter saves, Shift+Enter new line, Esc cancels, click away saves); every note gets ↑ ↓ ⇤ ⇥ on its left edge and Alt + arrows; nesting + guide lines show; a highlight turned into "My note" keeps its place. Only while showing everything "As taken".

**Slips found by Claude using the highlighter on a lecture PDF**

| Seen | Whose | Change |
|---|---|---|
| "Where do these notes go?": after picking the course with the keyboard, Enter did nothing (topic not picked, Save disabled) | Extension | A course with one topic picks it; Enter saves. "+ New topic…" in the topic list (a new lecture usually needs one) |
| After "Save notes here" the highlighter stayed off, so selecting did nothing | Extension | Choosing a place switches the highlighter on |
| Reader pill "Highlighter off": clicking it tried to open Chrome's side panel (disabled now) | Extension | Click switches the highlighter on when a topic is picked |
| Big all-caps PDF title guessed as **Definition** (the " - " in "PIO 201 - TRANSPORT…") | Extension | Big / all-caps short lines guessed Header / Sub topic first; in PDFs size is compared with the page's usual text size |
| Save pop-up offered "Join to …Introduction" (a sentence glued onto a heading) | Extension | No Join after a Header / Sub topic / figure / table |
| A Definition from a PDF showed the list items, heading and next paragraph around it | Extension | PDF context stays inside the paragraph; a highlight that's already a whole sentence shows alone |
| Floating panel covers the right part of the page at "Fit to width" | Design | **Open idea**: fit to the space left of the panel (switchable) |
| Quick note box: "Pick a course and topic…" while the panel shows one (after "Not now") | Design | **Open idea**: offer the panel's topic right in the box |

---

## 2026-11-26 · Which course a new document saves to

**Reported by the owner (screenshot of the side panel Home + message)**
- Some documents show under more than one course, and there was no way to take one out of a course.
- A newly opened PDF opened "to the last course and topic used", so its notes landed in the wrong course.
- The Course / Topics picker on Home is redundant while a document is open (the document card has "Saving to").
- "Open a document…" only showed when no document was open.

**Cause → change**
- New documents inherited `activeCourse/activeTopic` (the previous document's). Now a new document starts with none and asks (box in the reader; suggests a course from the course code in the file name, else the AI if on). Skip = unfiled. Switch: `lnAskPlace`.
- Documents list per course comes from notes' links, so a doc whose notes were saved under two courses shows in both. Each card now has ✕ "Remove from this course" (notes untouched; `lnCourseDocHide`).
- Home's Course / Topics block is gone altogether. A slim top bar replaces it: "Saving to Course › Topic" (always shown, "+ New course" / "+ New topic" at the end of its dropdowns) and "+ Open a document…", which opens the computer's file picker directly (not the reader's start page). Topics are browsed/made in the Study tab.
- Also fixed: overlapping `lnDocs` writes in `docs-recent.js` could drop the new document's record (now queued).

---

## 2026-11-26 (evening) · first real use of the AI, reported live

**Slips seen → cause → change**

| Seen | Cause | Change |
|---|---|---|
| "Uncaught TypeError: Cannot read properties of undefined (reading 'local')" on an open page | Extension: a page open when the extension reloads keeps a dead `content.js` — `chrome` is there but `chrome.storage` is gone, and five places touched it at start-up | All storage access goes through guarded helpers; an orphaned script goes quiet · `(orphan fix)` |
| "no doc was open yet it reads last input" | Extension: the document text store lives in session storage, which outlives the reader tab, so the AI would read a document closed an hour ago and call it "this document" | Reader clears it on close; a document job also checks a reader is really open · `(stale doc fix)` |
| Sync needed pressing "Sync now" by hand | Extension: one 60s wake attempt against a free host that sleeps — the first request is what starts it waking and nearly always times out | Two 90s wake attempts, faster retry ladder, opening the side panel pushes what's waiting, "Waking your server…" status · `ceccdc1` |
| "the indenting isnt working both tab and sift tab change type" | Extension: Shift+Tab only indented inside a bullet; on an ordinary line the browser moved focus instead and it looked like the type changed | Shift+Tab indents any line and never reaches the type picker |
| Model box still shown while meaning to use the server | Person: Service was still Groq (the model shown was Groq's default) | Nothing to change — the box does hide on "My Lazy Notes server" |

**Asked for, last word of the session (2026-11-26, before logging off)**
- **Ask for a Groq API key, not a generic one.** The wording everywhere that
  asks for a key should name Groq: it is the default service and the one that
  stays free (~30 requests a minute, ~1,000 a day). Gemini, Claude, OpenRouter
  and the server route all stay — they are still offered, and more will be
  added — but Groq is what a new user should be pointed at by name. Places to
  change: Settings › AI (the key field's placeholder and the line under it),
  README's AI section, and `server/README.md` where it describes `AI_KEY`.

**Still open (asked for, not built yet)**
- Ask about the open PDF straight from the AI tab, with a choice of asking about the document vs the selection.
- A quick way back to edit the last note you typed (check the existing Tab path first; else Ctrl+↑).
- "+ Open a document" wanted at the top left; a parallel session moved it, owner says the position still hasn't changed.
- AI connection reported as still not working; owner is tracking it themselves.

---

## 2026-11-26 · BME213 (Physiology): "Introduction" + "Cell and its functions"

**How the owner works**
- Reads notes mostly in the extension's own views (Study tab / All notes),
  **not** the Markdown/HTML export (yet). Export fixes matter less than what
  the app shows and what gets saved.
- Source: lecture PDF "PIO 201- Introduction to PHG and Blood (Lecture1).pdf",
  read in our PDF reader.
- Mixes highlights with lots of **typed** notes (fast, few full stops, typos).
- Tables from slides are saved as **snips (Figure type)**, not the Table
  type. A table that runs over a page break becomes two snips ("Table of
  organelles…" + "Table contd"); the second starts with an orphan row.
- Saves "Heading : definition" in one go as a heading (e.g. "Membrane
  Proteins :are the proteins inside the membrane itself").

**Slips seen → cause → change**

| Seen | Cause | Change |
|---|---|---|
| "the **8** extracellular fluid", "…cell membrane **10**" | PDF page/slide numbers picked up with the selection | Lone 1–3 digit lines dropped on save and on paste into the note box; skipped for tables (`lnDropPageNums`) · `e3e1256` |
| Same line saved twice ("Inside it are various organelles…") | Person (double save) | Save pop-up warns "Already saved in this topic" (`lnDupWarn`) · `e3e1256` |
| Heading with its definition in one note | Person (saved the whole line as Sub topic) | "Heading: words…" saved as a heading → heading + Definition (`lnHeadSplit`) · `e3e1256` |
| Course export showed only "hiii" | Unclear; maybe a 2nd course differing by caps/spaces | Creating a course/topic that differs only by caps/spaces opens the existing one · `e3e1256` |
| Export: Plain line over points not a heading; typed "- point" broke the list; indents lost; Summary unlabelled | Extension (export didn't match the app) | Exporter matches the app · `e3e1256` |
| "membrane ,plasma", "Pergamum : discovered", "(1791)discovered", "( not yet named )", "produc[tion", "selectively  permeable" | Person (typing fast) | Fixed while typing (`lnPunctFix`); also autocorrect no longer turns "https:" into "http:" |
| Typos left in saved notes (Industralization, imagingj, doublehelix) | Person; spell check only works while typing | **Open idea:** underline mistakes in the Study view (switchable) |
| Factual slip: "Luigi Giovanni" (Galvani) | Person or slide | Nothing to automate |
| White table snips glare in dark mode | Extension look | **Open idea:** dim pictures slightly in dark mode (switchable) |
| Table split across two snips | PDF page break | **Open idea:** "Join to last figure" stacks a snip under the previous one |

## 2026-11-26 · Bug report: PDF highlight + Home key

- Pressing the mouse just beside text didn't start a highlight until the pointer reached a word → presses within 28px of a word now snap to it (`lnDocSnap`, Settings › More options).
- Home/End in the PDF keyboard cursor went to the start of one text piece, not the line → now go to the visual line start/end (Shift extends). Cursor can already be switched off (`lnDocCaret`).

## 2026-11-26 · Bug report: notes nested under a typed list item

- A highlight indented under a typed note's list item ("Simple Diffusion:") left a big gap and wasn't "owned" by it → the fold ▾ button now sits at the end of the last line (it was on its own line in typed notes), and indented notes belong to the nearest less-indented note above (fold hides them; any types).

## 2026-11-26 · Bug report: floating panel + list items + drops

- Resizing the floating panel from its corner didn't work (the iframe covered the CSS grip) → thin handles on all edges/corners.
- A list point saved after an indented note now takes the same indent (the next item of the list being built).
- The Study list scrolls to the newest note when a highlight is sent to it.
- Dragging text into a note box always made a quote → Settings › More options "Text dragged into a note box goes in as normal text" (`lnDropPlain`, off by default).
- Open: "basic hover gestures" on the floating panel and "Ctrl+Up" — asked the owner what they mean.
- Answered: Ctrl+↑ in the Study note box jumps to the last note (Enter edits it; Ctrl+↓ on a note returns to the box). "Hover gesture" = the floating box fades while the mouse is away, solid on hover/focus (`lnPanelFade`, Settings › More options).

## 2026-11-26 · Readers: full screen + no Chrome side panel

- Readers (PDF/slides/Word) open full screen once per tab via `chrome.windows.update` (no click needed; F11 leaves) — `lnReaderFullscreen`.
- Chrome's side panel is switched off on reader tabs; the toolbar button toggles the built-in Notes panel there (`LN_TOGGLE_PANEL`). Web pages still use Chrome's panel (an in-page panel there would mean injecting an iframe into every site) — `lnReaderNativePanel` brings Chrome's panel back in readers.

## 2026-11-26 · Readers: hover-open, layout, All notes

- Fade stays; hovering the Notes edge tab (or a folded floating bar) now opens the panel after ~0.3s and moving away closes it (not if you clicked into it) — `lnPanelHover`.
- Home layout in the panel: NOW READING card first, then SAVING TO pickers, then a bigger "+ Open a document…" link (owner's screenshot).
- Chrome's side panel is also actively closed when a reader tab loads (`sidePanel.close`); the "Saving to…" pill shows our panel instead of Chrome's.
- "All notes" button in every reader toolbar (opens courses.html in a new tab).

## 2026-11-26 · "How to use"

- Owner forgot the floating note typer shortcut (Ctrl+.). Added a shortcuts list (`shared/howto.js`, single source): `?` button in the reader panel's title bar (also the `?` key) opens it over the page; `howto.html` page; "How to use" link in the side panel footer. Keep the list updated when shortcuts change.

## 2026-11-27 · Chrome panel still showing in a reader; "Saving to" with no document

- Chrome's side panel still appeared beside a reader → the reader now tells the background it's open (on load, focus, and whenever it notices Chrome's panel is open) and the background disables + closes Chrome's panel for that tab (`READER_READY`).
- Home showed "Saving to course › topic" even with no document open → the Saving-to row only shows while a document is open in the tab; otherwise just "+ Open a document…" and "Continue reading".
- "+ Open a document…" moved to the top right of the documents list (same row as "Continue reading" / "Other documents"); the Saving-to bar is hidden entirely when no document is open.

## 2026-11-27 · Phone site: file name under notes + PWA

- The phone site showed "PIO 201….pdf, p. 2" under the first note (source line shows where the source changes, including the first note). Now only shown in a topic that mixes sources.
- Phone site is an installable PWA (manifest, 192/512/maskable icons, service worker at /sw.js, app shell cached; notes always from the network). Chrome's "This app cannot be installed" came from the missing manifest/service worker.

## 2026-11-27 · Own panel on web pages, rename, name soft-coded

- Owner prefers a self-built panel everywhere (like Web Highlights) instead of Chrome's: web pages now get our docked panel (`content/page-panel.js`, iframe of sidepanel.html?embedded=1&page=1, resizable, Alt+Shift+L / toolbar button / Ctrl+.). Switch: `lnPagePanelOwn` (off = Chrome's panel). Falls back to Chrome's panel if the page can't hold ours.
- Rename courses/topics (`RENAME_COURSE` / `RENAME_TOPIC`): ✎ on All notes rows; ✎ course / ✎ topic in the Study picker. Order kept; active course/topic and saved documents follow.
- The outer "Lazy Notes" title above the panel's own header was redundant → removed (floating reader bar and page panel).
- App name: one source, `name` in manifest.json (`shared/brand.js` swaps it into every extension page). Phone site: `APP_NAME` env var on Render.
- Hover timing is adjustable: Settings › More options › "rest this long before it opens" (Instant / 0.15 / 0.3 / 0.6 / 1s, `lnPanelHoverMs`) and "wait before it closes" (0.2 / 0.7 / 1.5 / 3s, `lnPanelHoverCloseMs`).
- Owner saw Chrome's own side panel on chrome://extensions (our panel can't be injected into chrome:// pages). Now: Chrome's panel is disabled globally while `lnPagePanelOwn` is on (default), so it can't be opened/listed; on pages that can't hold ours (chrome://, Web Store, new tab) the toolbar button / Alt+Shift+L open our panel in a small window beside the browser (reused if open). Turn `lnPagePanelOwn` off to get Chrome's panel back everywhere.
- In-page / reader panel: Study and AI tabs only (Home hidden; "Show the Home tab" in More options, `lnEmbedHome`), and no "Lazy Notes" text beside the logo (the title bar / toolbar already say it).

## 2026-11-27 · No new window; title bar names the view; floating panel on web pages

- Owner didn't want the small window on chrome:// pages (and its repeated name) → removed. Pages Chrome won't let us touch now just flash a "✕" on the toolbar icon. In any `?window=1` window the name beside the logo is hidden.
- Reader/page panel title bar shows the current view (Study / AI / Home) and clicking it switches; the tab row inside is hidden in embedded panels (`ln-view` / `ln-next-view` messages).
- Web pages can use a floating panel like the readers (drag, 8-edge resize, fold, fades): Settings › More options › "Panel on web pages" Docked | Floating (`lnPagePanelMode`, default docked).
- Study tab: nested notes now show thread-style guide lines (one per level, under the owner's bullet), and hovering an owner lights up everything it owns. Ownership by indent was already in `noteParents` (fold hides the nested notes).

## 2026-11-27 · Spacing, Ctrl+. with the floating panel, Home back, Chrome panel on new tab

- Extra space between notes: blank lines at the start/end of a note (a trailing Enter, a PDF line break) were shown → trimmed when displayed (`trimBlankLines`).
- Floating panel showing (even folded) = Ctrl+. goes into its note box. Now: Ctrl+Shift+. always opens the pop-up note box; optional "Ctrl+. while the floating panel is folded or hidden" (`lnQuickWhenFolded`, off). Already-existing ways: double-click blank space, right-click › Quick note here, ✎ Note in the save pop-up.
- Hiding Home cost the owner the document list/Open → Home is back in the built-in panel via the title-bar view switcher (rest ~0.5s or click → Home / Study / AI; hover-opened list closes 0.4s after leaving, like the dropdowns). `lnEmbedHome` now means "also show the tab row".
- New tab pages use Chrome's own side panel (full Home); every other page uses ours.
- Owner's standing preference saved in CLAUDE.md: "perhaps" = tell me if something existing already does it; warn me if it reverts an earlier benefit.

## 2026-11-27 (evening) · Reports after the AI / login / sharing round

- **Repeating "Uncaught TypeError: crypto.randomUUID is not a function"** (owner screenshot, extensions page). Whose: ours. On plain **http://** sites Chrome doesn't give content scripts `crypto.randomUUID`, so `content.js` threw on load and the highlighter was dead on those sites. Fixed with a fallback (`newId()`), tested on an http page.
- **Topic dropdown opening and closing in a loop** when hovering a long topic name. Whose: ours. Opening the list scrolled the Course › Topic line sideways (the list stuck out past the panel and `scrollIntoView` pulled it into view), sliding the topic out from under the mouse, which closed it, which slid it back. Fixed: the list opens leftwards when there's no room, only the list scrolls, the topic's width no longer depends on its name, and a long name scrolls across while you rest on it (owner's idea). Reproduced and checked in Chromium.
- **Account creation from a phone**: owner wants accounts made only in the extension (it's PC-only). Server now refuses sign-ups not coming from the extension.
- **Documents "reading to different courses"**: owner suspects documents used by two courses. Logged as a design question (roadmap), not built.
- **Same-indent spacing**: owner re-checked: false alarm.
- Owner asked "when did I say that?" about *underline spelling in Study*, *Fit to width leaves room for the panel* and *Join to last figure*: these were Claude's own ideas from earlier sessions, not the owner's. Marked as such in the roadmap.

## 2026-11-27 (late) · Stiff AI, misleading indents, Study on a search page, cramped settings

- **AI chat too stiff** (owner screenshot: "hiii" → "The material doesn't include a response to a greeting"). Whose: ours: the chat was told to stick to the notes and tag anything else "(general)". Now a natural study buddy that uses the notes when relevant and its own knowledge freely.
- **Indented list that looked like part of the wrong group** ("FACTORS AFFECTING NET RATE DIFFUSION" and its points sat inside the Simple Diffusion nest). Whose: ours: the new "keep the indent of the note above" rule also applied to list heads. Now list heads (and split lists' heads) start at the left. The owner's existing notes were not moved; Shift+↓ to pick them, Alt+← to fix.
- **Study showed a topic on Google's search page.** Owner: Study should be empty when not on a document. Now empty with "Show it anyway" unless in a reader, on a page the notes came from, or with the highlighter on (`lnStudyAnywhere` brings back the old way).
- **Settings felt cramped in the panel**; only All notes' settings felt like real settings → the panel's settings now fill the panel the same way.
- Owner liked idea E (easier switching) → built (Alt+1/2/3, pinned Course › Topic); asked to see A as an image and B explained with an image before building.

## 2026-11-27 (night) · Plain for "Term:" + meaning; one bar up top

- Owner: "the main type of times I use Plain is: heading : then definition" (screenshot: "Passive Transport:" then, indented, "means the transport without usage of ATP"). Not a slip, a habit: that's a definition split in two notes. Told them the existing ways (highlight both + 2 → "Split into heading + Definition", or 3 for the meaning line); logged an idea to guess Definition there.
- Owner asked to move the panel's own bar (AI ▾ ? Float Dock Bottom ⧉ ✕) up into the icon row → done (one bar).

## 2026-11-28 · The red "Sync isn't working" box was too much

- Owner screenshot (phone, side panel): a big red box "Sync isn't working: the server had a problem (is its database connected? check DATABASE_URL on Render). Next try 08:23 AM. [Retry] [Fix]". Owner: if sync fails it's most likely just being offline; users don't need all that.
- Whose: ours. The box spoke server-owner language to everyone and showed for problems that fix themselves.
- Now: no box for offline / asleep / server errors (it retries by itself; the online pill shows "Waiting"). The box only shows, as one line, when the user must act: "Sync paused: you're logged out. [Log in]" or "Sync paused: notes are over 30 MB. [Fix]".

## 2026-11-28 · Expected a big green dot on the toolbar icon

- Owner: the green dot in the panel's Highlighter switch is what they expected on the toolbar icon (beside the puzzle piece) when the highlighter is on. Whose: ours: Chrome's badge only draws a small square in the corner. Now the icon itself gets a big round green dot with a white ring; off = the plain icon.

## 2026-11-28 · "This server has no AI key" on the phone; boxed fold arrows; "less vibecoded"

- Owner screenshot (phone): the AI box said "This server has no AI key: add AI_KEY in Render › lazy-notes › Environment", and two testers already have the link. Whose: ours: the server sent its set-up problems to everyone. Now testers only ever see plain words ("The AI isn't available right now. Try again later."); the full reason goes to the server log and to the owner's server key. Error codes in brackets are hidden from account users in the extension too. The "Use the server key instead" login option is hidden unless the address has `?key`.
- Fold arrows had a box around them → just a chevron (folded: › and the count), on the phone and in the extension.
- Owner asked to apply online tips on avoiding the "vibe-coded" look to the new site: no pill labels, gradients, glows, emoji icon cards or fake window frames; a book serif for headings; concrete copy.
- Owner asked if the extension can reload itself: Chrome doesn't let an unpacked extension replace its own files, but it can reload itself. The update notice now has "Reload Q-notes", and says "the new version is in your folder" once the files are replaced.

## 2026-11-28 (later) · Reader toolbar, page pictures, Notes vs Saving, "less vibecoded" in the extension

- **Page list had no pictures** (owner screenshot "PAGES / Page 1 / Page 2"): expected page previews like Chrome's viewer. Now page thumbnails (drawn as they scroll into view); with a real outline, Pages | Outline tabs.
- **Page controls on a second row** with empty space above them. Whose: ours: the "does it fit?" check counted the whole file name and the whole "Saving to Course › Topic" text, so a long lecture name forced two rows. Now the name and the pill shorten with "…"; two rows only when the toolbar truly can't fit (e.g. ~600px beside the docked panel). Also fixed: ☰/logo/Open could be cut off when the panel was docked.
- **Notes button and "Saving to …" did the same thing**, and Saving didn't close the panel → one button: the pill opens and closes the notes.
- **"I said I don't want a bottom bar or a separate window"**: the Bottom and ⧉ buttons are gone from the panel bar (Bottom stays in Settings only).
- Extension "less vibecoded" pass, part 1 (no colour change yet): no green halo or purple outline on the Highlighter switch and pill, plain green dot on the toolbar icon (no ring), no ✨/🆕/✎/❝ in labels, AI quick buttons as plain words in one row, no "AI" badge on every answer, quiet failed answers, plain footer buttons.
- Colour + new logo: the main colour #4f46e5 is Tailwind's indigo-600, the default the articles name as the AI tell. Three directions shown (Ink / Library green / Red pen) for the owner to pick.

## 2026-11-28 · "What happened to notes feel like one?" Indents that don't match the picture; "Extension context invalidated"

- Owner screenshot (Study, BME213 › Transport of substances): just outdented "Saturation…" (toast "Outdented · Undo"), but it still looked like it sat inside the "Characteristics of facilitated diffusion" list; only the guide lines showed the real nesting. Whose: ours. Each type adds its own left margin on top of the indent level, so the picture and the level disagree. Reproduced in Chromium with the same shape of notes; Image 1 (now) / Image 2 (drawn by owner, words line up per level) shown. Not built: waiting for the owner's pick. Their notes' saved levels are right; only the drawing is off.
- "Notes feel like one note": what's done so far is tight spacing, nesting + guide lines + folding, one bullet style, in-place editing, blank lines, edit-last-in-box. Design A (Reading look, sources at the end) was never built: it was waiting to be shown as images.
- "Uncaught (in promise) Error: Extension context invalidated" on the extensions page: Chrome says this when a tab still runs the old copy of Q-notes after the extension was reloaded/updated. Harmless; refreshing those tabs clears it. Could be silenced in our code (idea, roadmap).
- Owner: "build the main design" → design A built (roadmap section 0 A). Display only: saved order and levels untouched (checked in Chromium: Alt+←/→ still change the stored indent; the drawing follows). Guide lines stay visible on purpose. Old look under Settings › Old ways.

- 2026-11-29 "more cleaning can happen": shown Image 1/2; owner picked no highlight colour, lighter guide lines, no count line under the title, and said "the space between the first note and the line is too much" (read as: guide line too far from the words under it → line now under the owner's first letter). Fold-arrow fix not picked (unclear to them).

## 2026-11-29 · List points sharing indent; can't see where a new note lands; Vercel vs Render
- Owner ("perhaps"): list points could always share one indent. Alerted: automatic would cost nesting a point under a point; logged with options (roadmap 1).
- Owner: no way to see what indent a new note will get until it's saved; then Alt+← (or →) to fix. Not a slip: the new-note indent copies the last note (since 2026-11-27). Image of a "lands here" line + "Goes under …" over the note box shown; not built.
- Owner asked the trade-offs of moving the server from Render to Vercel: answered in chat (main blockers: 4.5 MB request limit vs 30 MB sync snapshots, in-memory AI caps/rate limits and the e-mail thread don't suit serverless, needs an outside Postgres). Nothing changed.
- Owner (follow-up): never nests a list point under another list point; what goes under a point is typed. Both ideas parked. Wanted the next-note indent mainly to outdent before saving.


## 2026-12-02 · AI couldn't see a circuit figure; wanted to see which AI answered
- Owner pasted an AI answer to "problem 13 … Fig. 4.39, find v₅ across the 5 Ω resistor and the power in the 7 Ω resistor". It said it couldn't see the figure and gave a generic nodal-analysis recipe. Whose: ours/the model's limit: the AI only receives the document's text, not pictures, and nothing told it to say "I can't see the figure" up front. Logged in roadmap (AI can't see figures: say so + route images to a vision model); not built beyond that.
- Owner asked to show which AI answered: built (Settings › AI help › "Show which AI answered", on by default). The model picker is still an idea.
- Owner asked for the model picker too, with Auto kept (server picks) and a visible message when a chosen model can't be used (e.g. 429). Built; tested in Chromium against a local server with a fake AI that returns 429 for one model.

## 2026-12-03 · AI invented Fig. 4.40; "resize the window" bug hunt
- Owner (page from *Engineering Circuit Analysis*, Hayt, with Fig. 4.37–4.40, and a chat where the AI answered "nodal equation for Q14" and "the 4 nodal equations" with made-up nodes, 5 Ω/10 V/6 V sources that aren't in the figure): "the image is different from what the AI saw". Whose: ours. The AI never sees pictures, and its prompt did not tell it to say so. This was already logged on 2026-12-02; now built (pictures in the chat, vision-only routing, "I can't see that figure" rule, page-as-picture, hint). Habit note for the owner: for figure questions use **+ › This page as picture** (PDF reader) or paste a screenshot (Ctrl+V); text alone can never carry a circuit.
- Owner asked to test the AI with questions from online sources and the textbook. Not done as asked: the textbook only exists online as unauthorised uploads (Scribd/SlideShare), so it wasn't downloaded; the open-course sites (LibreTexts, Utah, MIT) are blocked by this session's network. Tests used the owner's own page image and textbook-style questions written by Claude, against a **fake AI** (a local stand-in that records exactly what each model would receive and refuses pictures on text-only models). So routing, request shapes, UI and rendering are tested; **how well the real models read a circuit is not**: the owner should try Fig. 4.40 with a real key and report the answer (and which model answered).
- Found while testing (all fixed, see roadmap section 2b/6): AI quick jobs threw "plain is not defined"; matrices / aligned equations / tables in answers rendered as garbage; four window-resize bugs (page panel, How-to table, narrow side panel, top bar) plus the Open-a-document link overlapping its heading.

## 2026-12-03 (later) · "test image reading with free textbook images"
- Owner asked to test picture reading with free-to-view textbook images. Done as far as possible: 7 real figures from OpenStax *University Physics Vol. 2* ch. 10 (CC BY-NC-SA, fetched from GitHub; most other sites are blocked in this session) with answers printed in the book (I also solved them by nodal analysis: they agree). Real extension → fake AI: the picture arrives intact (43–49 dB PSNR; big photos shrunk to 1600px).
- Found and fixed: "This page as picture" sent only the on-screen canvas (328px wide in a narrow window); now drawn at 1600px.
- **Not measured: real model accuracy.** A Gemini key was saved to this session's environment through the credential form, but Google rejected it from here ("API key not valid" / "Missing or invalid Authorization header"): the network proxy only injects `Authorization: Bearer`, and Gemini's native API wants `x-goog-api-key`; the OpenAI-compatible endpoint rejected the injected value too, so the key may also be wrong. No model results are claimed. To measure: `python3 tools/test-ai-figures.py --server https://lazy-notes-c07b.onrender.com --key <sync key>` (or `GEMINI_KEY=… … --gemini`), and send the output.

## 2026-12-03 (latest) · "run the test with my Gemini key"; "send a bunch of pages"; "send the raw encoding"
- Owner asked to run the figure test with their Gemini key. Done once the key was re-entered (the first saved key was rejected by Google). Results are in the roadmap (AI can't see figures, "First real-model run"). Side finding: Google retired `gemini-2.5-flash` for new keys, our default: switched (roadmap). Whose: nobody's slip: a provider change we hadn't noticed.
- Owner asked for (1) sending several pages at once and (2) sending "the raw encoding that we turn into displayable text" in case the AI understands that better. Built both (**+ › Several pages…**: as text / pictures / raw data). The second was read as "the PDF page's own data (text with positions + lines and shapes)", not the AI's answers' LaTeX; if the owner meant something else, ask. Tried on a synthetic vector circuit: raw data was as good as the picture (5/6 vs 3/6, small sample). A scanned page has no raw data.
- Found: with a picture attached the AI often re-drew the circuit as an SVG and ran out of room before answering. Prompt fixed.


## 2026-12-04 · background colours, yellow marker, Claude
- Owner picked a white background on the phone (phone in dark mode): the card stayed black and "Last synced" stayed white on white. Whose: ours (the colours followed dark mode, not the background). Fixed: text and card follow the background (roadmap §3), card switchable.
- Owner still saw the yellow highlight marker on the phone after the extension's 2026-11-29 cleanup. Whose: ours (the phone's stylesheet wasn't updated). Fixed.
- Owner wants the strongest AI first ("let me enjoy while I can"): Claude added, Gemini + Claude first. Claude costs credits, so it's capped per day (`ANTHROPIC_DAILY`).
- Owner: the AI shortcut should be at the bottom on the phone ("we use the bottom edge more"); moved. Asked "do we still need to card everything": mockups sent, waiting. Asked for logo tips: mockups sent, nothing changed.

## 2026-12-04 (later) · sections for textbooks, PDFs in courses, cards, logo
- Owner: phone PDFs "don't belong to a course". Whose: ours (the phone had no way to file them). Built: file under a course/topic (roadmap §4).
- Owner asked for long PDFs (textbooks) to be split into sections on phone and PC, "only for long PDFs". Built from the outline the side bar already reads (roadmap §4). Threshold 120 pages.
- Owner asked for the right side bar on PC to be resizable. It already was when docked (drag its left edge), but the edge was invisible: owner didn't know. Habit/discoverability, ours. Grip made visible and the limit raised to 70%; the left outline bar is resizable too.
- Owner picked "between Images 2, 3 and 4" for cards, adapting when the background is busy: built as Auto (roadmap §3).
- Owner: "leave all your logo ideas". Dropped, marked ❌ in the roadmap.

## 2026-12-04 (latest) · "not a literal split"; speed; zoom; topics on the phone; versions
- Owner: sections meant ReadEra's way (read normally, the status bar says which chapter), not a split. Whose: Claude's misreading. Split removed; chapter status bar built.
- Owner: big PDFs slow on PC, zoom shakes on both, wants the current page drawn first and a loading page. Whose: ours. Fixed (roadmap §4).
- Owner: phone topics needed now that PDFs are filed there. Built through a change queue the extension applies.
- Owner suggested the thumb button instead of the reader's one-line AI bar: made the default, one line kept as an option.
- Owner named the versions: v1 basic, v2 usable, v3 AI, v4 mobile (now). In the handoff; manifest version 4.0.

## 2026-12-04 (latest+1) · "Zoom on PC can get better, compare it to Chrome"
- Owner compared our PC reader's zoom with Chrome's. Whose: ours. Measured: page jumped ~600 px after letting go of a pinch, left side unreachable when zoomed in, Ctrl+wheel far too sensitive, toolbar slid sideways. Rebuilt to behave like Chrome (roadmap §4). Note for the owner: the % shown changed meaning (100% = Chrome's 100% = real size).
- Owner asked "does the lag also disappear". Honest answer after measuring: not with the first version (it was laggier while pinching on a big book). Whose: ours (Claude reported "no snap" without measuring smoothness). Fixed the gesture path and a hidden cost from the loading shimmer; lesson: measure frame times old vs new for any zoom/scroll change, not only positions.

## 2026-12-08 · Tables; a note that wouldn't delete ("p1"); indentation history
- Owner: table noting "is ass", "but neither is the main" (unclear what "the main" is: asked). Logged in roadmap §2, not built.
- Owner: sometimes can't delete a note because of the "p1" at its end. Whose: probably ours (hover page tag). Not reproduced; screenshot asked. Logged, not built.
- Owner asked for the history of everything on indentation → `docs/indentation-history.md`.
- Owner: tried to outdent a list point out of its list; ⇤ did nothing, ⇥ moved it once, then "3 levels deep at most"; the first point seemed to belong to nothing. Whose: ours. Points are stored at the head's level but drawn one step in, so ⇤ silently can't move a point that looks indented. Habit tip given: changing a point to Plain is a type change (⋯ / Alt+M), not an outdent. Logged with ideas (roadmap §2), not built.
- Owner's screen recording of the same: on "Osmotic Pressure", ⇥ moved it left and ⇤ moved it right (toasts said the opposite of what was seen), ⇤ at the far left was silent, and the list jumped to the top after ⇥. Whose: ours (list points stay in their head's list whatever their level). Reproduced with the real code; logged, not built.
- Owner: Osmotic Pressure is meant to be a point beside Simple Diffusion / Facilitated diffusion (kinds of passive transport); ⇤ should have known to take it out of FACTORS' list into that one. Claude's earlier "make it Plain" tip didn't fit (ours).
- Owner screenshot: Simple Diffusion and Facilitated diffusion belong to no head. Whose: ours. A Plain "Passive Transport:" only heads points that come straight after it, and its "means…" line comes in between. Logged, not built.
- Owner: "build it" (both indent fixes) + write a note between two notes + empty lines at a note's edge still stripped + "try to implement" choosing the next note's level before saving. All built, tested in Chromium on the Transport notes' shape (both ways it might be stored). Alert to the owner: keeping edge empty lines undoes the 2026-11-27 trim for typed notes (that trim was for highlights' stray line breaks, still trimmed); switch `lnKeepEdgeLines`.
- Owner's recording of saving a table (PDF p.10–11, Table type): came out as one bold run-on paragraph. Whose: ours. Logged (roadmap §2), not built.
- Owner: with a background on, Settings don't show. Whose: ours (header blur trapped the full-panel Settings). Fixed with one CSS line, tested.
- Owner, on the edge-lines alert: "that's for highlights, when I type the notes it's different": the trim was for highlights; typed notes keep their empty lines. Nothing changed.
- Owner asked how to insert under Passive Transport above Simple Diffusion ("right now I type it then move it all the way up"). The ＋ / Ctrl+Enter built the same day already does it; it now lands inside Passive Transport (one level in) instead of cutting its list off. Habit tip: ＋ on the note you want to write after.
- Owner: "do the table fix" → built (roadmap §2).
- Owner: still can't delete a note, "the p8 is blocking". Whose: ours (page tag drawn over the ×; All notes had no × on highlights). Fixed and tested.

## 2026-12-08 (evening) · next-note line, edge trips, one big note, selecting, edge tab
- Owner screenshot of the next-note bar ("Level 0 (picked) · at the left edge"): the dashed line didn't follow ⇥, and the bar only goes one level in. Whose: ours (saved level vs drawn level). Logged (roadmap §2), not built.
- Owner: ⇤ ⇥ at the far left are a stress for one-liners, and Alt+←/→ need a click (edit) then Esc first. Whose: ours. Logged.
- Owner can't select text on the Study page. Whose: ours (whole note draggable). Logged with the cause.
- Owner's idea: the topic as one big Notepad-style note; types only while noting; change a line's type later by selecting it. Claude test-ran it on a standalone page (Transport notes): feels smooth; outdenting a middle point makes the line after it its child (Docs-like). Logged (roadmap §1). Owner also: remove the 3-level limit.
- Owner didn't follow Claude's "store each note's parent" explanation (too technical). Lesson: explain with images, not words.
- Owner: remove the reader's tiny edge tab; one button like Claude's side bar (click docks, hover peeks). Logged (roadmap §4).
- Owner: "build the one big note first, but we still use the note typer so I can see/select type while typing; also make the highlighter blend in". Built (roadmap §1): Enter on a line hands over to the note box (with its type picker) right after that line. "Highlighter blend in" read as: highlights look like typed lines (no marker, definition term-only bold). Asked the owner to confirm that reading.
- Owner: "remove the 3 level limit next and ofc make the saved level match what's seen". Built and checked that nothing moved (roadmap §1, indentation-history #24–25).

## 2026-12-09: "AI background" misread (Claude's slip)
Owner's roadmap pick "AI background info for a new course / document" was built as a chat item giving *background* (what it builds on / what the lecture leaves out). Owner: "i meant to download basic info related to that slide at first trial, not to get the background". Removed the same day. Meaning: on first open, the AI fetches a short info note **per slide/page** (explain + a related fact the slide doesn't say), saved, by itself. Lesson: for an AI feature named in a few words, show a mockup of what appears and where before building.

## 2026-12-09: three kinds of reading
- Owner reads three kinds of things with Q-notes: **novels**, **calc subjects** and **reading subjects**. For calc subjects they need to snip a problem and send it to the AI (today Snip only saves a Figure). Planned (roadmap §6, "AI that fits what you're reading"), not built.
- Owner had forgotten the slim "Notes" tab + ✎ pen: it isn't removed; it's the default Edge tab look again since 28 Nov (Home/Study/AI moved into the panel's own bar). The icon row is under Settings › Old ways. The 2026-12-08 idea (one button instead of the tiny tab) is still waiting for images.
- Owner wish ("greedy"): background on the whole extension + lit themes (PaperBunkr, WhatsApp wallpapers). Planned (roadmap §3), not built.
- Owner's answers to the plan: Summarise and Mnemonics are used little (shrink, don't remove); novels need no AI, the page/status bar is enough, bookmarks like ReadEra next; backgrounds = nature photos (Pinterest, other apps), not doodles, and Night is fine for now; Hint only "sounds smart"; the ⌂ ≡ ✦ icons are small and far up, make them bigger. **"Plan only"**: owner hasn't used the last two builds yet (PC web app, two page view), so no new builds until asked.
- Owner picked from the snip → AI mockups: straight into Hint only, Shift+S, Keep as note = the answer only, Copy / Keep as note as icons with a hover name (like Claude's). "It's not like I'll test everything": build without waiting for them to try the last builds. Built and tested the same day (roadmap §6).

## 2026-12-23: logging out is hard to find
- Owner: "make the login card somewhere better, you dont want users to go digging through settings cause they want to log out". Whose: ours (Log out was the last item of a long Settings list; after "Not now" there was no login button on the main page). Built as the user menu, v4.12 (roadmap §6).
- Owner asked for numbers ("total number of pdfs read… that type of thing"): the examples weren't the full list. "Read" = 90% of the pages, 5 seconds each, not just opened.
