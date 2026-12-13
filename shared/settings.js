// Q-notes — the settings, built into any container (side panel ⚙ menu,
// All notes Settings dialog). Reads and writes chrome.storage.local and
// follows changes made elsewhere, so both places always agree:
//   lnTheme            "auto" | "light" | "dark"        (applied by theme.js)
//   lnPopupSide        "above" | "below" | "left" | "right" | "split"
//   Autocorrect: one switch per fix (lnAcTypos, lnAcGuess, … lnPunctFix); the old
//   lnAutocorrectLevel slider is turned into them once (background.js)
//   lnDocAutoSelect    false = opening a document doesn't switch course/topic
//   pptxAutoOpen       false = .pptx downloads aren't opened in Q-notes
//   More options: lnPanelMode "tab" | "docked"; lnQuickDblClick, lnQuickSelButtons,
//   lnQuickMenu, lnQuickFloat (ways to open the readers' pop-up note box);
//   lnDocCaret (keyboard cursor in PDFs). false = off.
//   lnDocSnap (a press just beside a word still starts the highlight). false = off.
//   Layout: everyday choices first; "Fine-tuning" = helpers that are on;
//   "Old ways" = switches that bring back something changed or removed (all
//   off by default). Changed lines get a dot + ↺; "Find a setting" filters.
//   lnNoteGap "tight"|"roomy", lnToolsSize "big"|"small", lnTourOnReload.
//   lnStartPage "now"|"main"|"home"|"last": what the toolbar button opens
//   (background.js; lnLastPlace is written by shared/start-page.js).
// Needs shared/settings.css.

globalThis.LazySettings = (() => {
  // "More options": on unless switched off (lnPanelMode: "tab" | "docked").
  const MORE_KEYS = ["lnPanelMode", "lnQuickDblClick", "lnQuickWhenFolded", "lnQuickSelButtons", "lnQuickMenu", "lnQuickFloat", "lnEdgeTab", "lnDocCaret", "lnDocSnap", "lnDocWordsOn", "lnTypingHints", "lnPunctFix", "lnListHeadType", "lnDropPageNums", "lnDupWarn", "lnHeadSplit", "lnGroupIndent", "lnSendReports", "lnBoldItalic", "lnPlainInBoxes", "lnTypeKeys", "lnDropPlain", "lnPanelFade", "lnEmbedHome", "lnPanelHover", "lnPanelHoverMs", "lnPanelHoverCloseMs", "lnReaderFullscreen", "lnPdfBarHide", "lnPdfBarClick", "lnPdfBarEdge", "lnPagePanelOwn", "lnPagePanelMode", "lnReaderNativePanel", "lnAiOn", "lnAskPlace", "lnNoteGap", "lnToolsSize", "lnTourOnReload", "lnIndentAlone", "lnIndentFollowLists", "lnAiOffline", "lnAiShowModel", "lnAiPicker", "lnAiFigHint", "lnAiSnipHints", "lnOnlineStatus", "lnHabits", "lnEditLastInList", "lnEditCard", "lnSaveToast", "lnEdgeStyle", "lnAiView", "lnDocBackup", "lnStudyAnywhere", "lnSettingsSmall", "lnAcTypos", "lnAcGuess", "lnAcBolder", "lnAcSentence", "lnAcCaps", "lnAcAllCaps", "lnAcApos", "lnAcRepeats", "lnAcSplit", "lnAcLearned", "lnUpdateAlert", "lnUpdateAutoReload", "lnOldNoteLook", "lnNextNoteBar", "lnWriteAfter", "lnKeepEdgeLines", "lnNoteCards", "lnPageOnly", "lnNestLines", "lnStartPage"];

  const MARKUP = `
    <input type="search" class="set-find" placeholder="Find a setting…" aria-label="Find a setting" spellcheck="false" />
    <div class="set-none" hidden>No setting matches.</div>
    <div class="set-group set-everyday">
    <div class="set-item"><div class="set-label">Look</div>
    <div class="seg" data-key="lnTheme" data-default="auto" role="radiogroup" aria-label="Look">
      <button type="button" data-value="auto" role="radio">Auto</button>
      <button type="button" data-value="light" role="radio">Light</button>
      <button type="button" data-value="dark" role="radio">Dark</button>
    </div></div>
    <div class="set-item"><div class="set-label">Save pop-up appears</div>
    <div class="seg seg--wrap" data-key="lnPopupSide" data-default="above" role="radiogroup" aria-label="Save pop-up position">
      <button type="button" data-value="above" role="radio">Above</button>
      <button type="button" data-value="below" role="radio">Below</button>
      <button type="button" data-value="left" role="radio">Left</button>
      <button type="button" data-value="right" role="radio">Right</button>
      <button type="button" data-value="split" role="radio" title="Text on one side of the mouse, type and Save on the other">Split</button>
    </div></div>
    <div class="set-item"><div class="set-label">After saving</div>
    <div class="seg" data-key="lnSaveToast" data-default="small" role="radiogroup" aria-label="Message after saving">
      <button type="button" data-value="small" role="radio" title="A small “Saved · Undo” in the corner">Small</button>
      <button type="button" data-value="off" role="radio" title="Nothing shows; Ctrl+Z still undoes for a few seconds">Off</button>
      <button type="button" data-value="full" role="radio" title="The old bar: “Saved to Course › Topic · Undo”">Full</button>
    </div></div>
    <details class="set-sync set-item set-ac">
      <summary class="set-label set-sync-head">Autocorrect <span class="set-ac-count"></span></summary>
      <div class="set-group-note">Tick the fixes you want while you type. Each one is undone with Backspace or Ctrl+Z right after it happens.</div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcTypos" /> Typos: fix a clear one-letter slip (teh → the, recieve → receive)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcGuess" data-off /> Bolder typo fixes: pick the likeliest word even when it's less clear</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcBolder" data-off /> Boldest: also 2-letter words and rarer words (the old “Toxic”)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcSentence" data-off /> A capital letter at the start of each sentence</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcCaps" /> Stuck capitals: THe → The, caps-lock words, i → I</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcAllCaps" /> ALL-CAPS everyday words → lower case (acronyms like ATP stay)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcApos" /> Missing apostrophes: didnt → didn't, im → I'm</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcRepeats" /> Held-down letters: helllo → hello</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcSplit" /> Joined words: thecell → the cell</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAcLearned" /> Fixes I've picked before (from the suggestions) are used again</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPunctFix" /> Stray punctuation: “word ,next” → “word, next”, “(1791)discovered”, “produc[tion”</label></div>
    </details>
    <div class="set-item"><div class="set-label">Notes panel in the readers</div>
    <div class="seg" data-key="lnPanelMode" data-default="float" role="radiogroup" aria-label="Notes panel in the readers">
      <button type="button" data-value="float" role="radio" title="A box over the page: drag it anywhere, fold it to its title bar">Floating</button>
      <button type="button" data-value="auto" role="radio" title="Edge tab or Docked by how you open it: rest the mouse on the right edge to peek over the page; click Notes (or Ctrl+/) to dock it beside the document">Hover or click</button>
      <button type="button" data-value="tab" role="radio" title="Hidden behind a tab on the right edge; slides out over the page">Edge tab</button>
      <button type="button" data-value="docked" role="radio" title="Always beside the document">Docked</button>
      <button type="button" data-value="bottom" role="radio" title="A wide tab at the foot of the page; the panel slides up from the bottom">Bottom</button>
    </div></div>
    <div class="set-item"><div class="set-label">Panel on web pages</div>
    <div class="seg" data-key="lnPagePanelMode" data-default="dock" role="radiogroup" aria-label="Panel on web pages">
      <button type="button" data-value="dock" role="radio" title="On the right edge; the page makes room">Docked</button>
      <button type="button" data-value="float" role="radio" title="A box over the page: drag, resize, fold; fades when the mouse is away">Floating</button>
    </div></div>
    <div class="set-item"><div class="set-label">Start Q-notes on</div>
    <div class="seg seg--wrap" data-key="lnStartPage" data-default="now" role="radiogroup" aria-label="Start Q-notes on">
      <button type="button" data-value="now" role="radio" title="As before: the notes panel on Study on a web page, Home on a new tab">As now</button>
      <button type="button" data-value="main" role="radio" title="Your notes (courses, Drive, sign-in) in a tab">Main page</button>
      <button type="button" data-value="home" role="radio" title="The notes panel, opening on Home instead of Study">Panel Home</button>
      <button type="button" data-value="last" role="radio" title="The main page or the panel view you used last">Where I left off</button>
    </div>
    <div class="set-group-note set-start-note">What the Q-notes toolbar button opens. Alt+Shift+L always opens the notes panel; in the readers the button opens their panel as before.</div></div>
    <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAskPlace" /> Ask which course &amp; topic a new document's notes go to (suggests one)</label></div>
    <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnDocAutoSelect" /> Opening a document switches to the course &amp; topic it saved to last</label></div>
    <div class="set-item"><label class="set-check"><input type="checkbox" data-key="pptxAutoOpen" /> Open PowerPoint (.pptx) downloads in Q-notes</label></div>
    <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnTourOnReload" /> Show the How-to-use tour each time the extension is reloaded or updated</label>
      <button type="button" class="set-link set-tour-open">Open the tour now</button></div>
    </div>
    <details class="set-sync set-more set-group">
      <summary class="set-label set-sync-head">Fine-tuning <span class="set-count"></span></summary>
      <div class="set-group-note">Helpers that are on. Switch one off if it gets in your way.</div>
      <div class="set-label set-sub">Floating panel</div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPanelFade" /> Floating Notes box fades while the mouse is away from it</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPanelHover" /> Hovering the Notes tab (or the folded bar) opens the panel; moving away closes it</label></div>
      <div class="set-item"><div class="set-label set-sub">Hover: rest this long before it opens</div>
      <div class="seg" data-key="lnPanelHoverMs" data-default="300" role="radiogroup" aria-label="Hover time before the panel opens">
        <button type="button" data-value="0" role="radio">Instant</button>
        <button type="button" data-value="150" role="radio">0.15s</button>
        <button type="button" data-value="300" role="radio">0.3s</button>
        <button type="button" data-value="600" role="radio">0.6s</button>
        <button type="button" data-value="1000" role="radio">1s</button>
      </div></div>
      <div class="set-item"><div class="set-label set-sub">…and after you move away, wait this long before it closes</div>
      <div class="seg" data-key="lnPanelHoverCloseMs" data-default="700" role="radiogroup" aria-label="Wait before the panel closes">
        <button type="button" data-value="200" role="radio">0.2s</button>
        <button type="button" data-value="700" role="radio">0.7s</button>
        <button type="button" data-value="1500" role="radio">1.5s</button>
        <button type="button" data-value="3000" role="radio">3s</button>
      </div></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnReaderFullscreen" /> Readers open full screen (F11 leaves it)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPdfBarHide" /> PDF reader: the toolbar hides while you read (the bar at the bottom shows the page and zoom; T shows it)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPdfBarClick" /> …a click on the page shows / hides it</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPdfBarEdge" /> …moving the mouse to the top edge shows it</label></div>
      <div class="set-label set-sub">Pop-up note box opens with</div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnQuickDblClick" /> Double-click blank space</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnQuickSelButtons" /> ✎ Note / ❝ Quote buttons in the save pop-up</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnQuickMenu" /> Right-click → Quick note here</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnEdgeTab" data-off /> Readers: the slim “Notes” tab on the right edge (off: the Notes pill in the toolbar opens them)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnQuickFloat" data-off /> Floating ✎ button above the Notes tab (Edge tab panel)</label></div>
      <div class="set-label set-sub">Saving</div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnListHeadType" /> List head type (8) when saving</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnDropPageNums" /> Leave out lone page numbers picked up from PDFs</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnDupWarn" /> Warn when the words are already saved in the topic</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnHeadSplit" /> Offer to split “Heading: words…” into a heading + Definition</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPageOnly" /> “Page only” in the readers’ save pop-up (P): mark words blue on the PDF / slides / Word page without adding them to your notes</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnUpdateAlert" /> Tell me when a new Q-notes version is out (checks GitHub every few hours; a panel notice and a Chrome notification)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnUpdateAutoReload" /> Auto-update (updater folder): when the new files are in, reload Q-notes by itself while you're away and no Q-notes page is open</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnOnlineStatus" /> Online status in the panel's header (Online · Syncing · Offline · Not syncing)</label></div>
      <div class="set-label set-sub">Typing</div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnDocWordsOn" /> Words from the document you're reading count as spelled right</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnTypingHints" /> Typing hints: finish a word from the document or your notes (→ accepts)</label></div>
      <div class="set-label set-sub">Notes &amp; PDFs</div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnGroupIndent" /> Indent notes under sub topics</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnNextNoteBar" /> Show where the next note lands (line over the note box; Alt+← / Alt+→ there change its level before saving)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnWriteAfter" /> ＋ on notes: write a note right after it (also Ctrl+Enter on a note)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnKeepEdgeLines" /> Keep empty lines at the start / end of your typed notes (off: they're trimmed)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnDocCaret" /> Keyboard cursor in PDFs (click text, then arrows move it, Shift+arrows select)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnDocSnap" /> Start highlighting even if you press a little beside the words (PDFs)</label></div>
      <div class="set-item"><div class="set-label set-sub">Old notes</div>
      <div class="set-tidy">
        <span class="set-tidy-status">Old PDF highlights get their broken lines joined, like new ones.</span>
        <span class="set-backup">
          <button type="button" class="set-btn set-tidy-run" title="Join broken lines in old highlights (lists stay lists)">Tidy now</button>
          <button type="button" class="set-btn set-tidy-undo" title="Put every tidied highlight back as it was">Undo tidy</button>
        </span>
      </div></div>
    </details>
    <details class="set-sync set-more set-old set-group">
      <summary class="set-label set-sync-head">Old ways, kept in case you want them back <span class="set-count"></span></summary>
      <div class="set-group-note">Things you changed or removed. All off: tick one to bring the old way back.</div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnNoteCards" data-off /> Notes as separate cards: a click opens an edit card, highlights drag into the note box, double-click quotes (new: the topic is one big note: click a line and type, ↑ ↓ move between lines, Tab indents, select lines to change their type)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnNestLines" data-off /> Nesting lines: thin lines down the left of indented notes in Study (hovering a note lights up what it holds)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnOldNoteLook" data-off /> Old note look: each type keeps its own margin, strong highlight marker, source line under every note (new: notes line up by what they sit under, Sources at the end)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnNoteGap" data-on="roomy" data-off-value="tight" /> Roomy gap between notes (old: 8px). Off = notes sit as close as typed lines</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnToolsSize" data-on="small" data-off-value="big" /> Small ⋮⋮ ⇤ ⇥ buttons in a row (old size)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnSettingsSmall" data-off /> Settings as a small drop-down in the panel (new: they fill the panel, like in All notes)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnStudyAnywhere" data-off /> Study shows the last topic on any page (new: only on a document, a page your notes came from, or with the highlighter on)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnAiView" data-on="answers" data-off-value="chat" /> AI view as a list of answers with an Ask bar (new: a chat with threads)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnEdgeStyle" data-on="icons" data-off-value="tab" /> Edge tab: a floating Home · Study · AI row at the top instead of the slim “Notes” tab</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnEditCard" data-on="full" data-off-value="compact" /> Big edit card with every option showing (new: you edit the words in place, the rest is under ⋯)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnEditLastInList" data-off /> Ctrl+↑ from an empty note box goes to the last note in the list (new: your last typed note opens in the box to edit)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnIndentAlone" data-off /> Indenting moves only that note, not the notes under it (Alt+Shift+→ / ← always does)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnIndentFollowLists" data-off /> Only new list points keep the indent of the note above (old: other new notes started at the left edge)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnQuickWhenFolded" data-off /> Ctrl+. opens the pop-up note box while the floating panel is folded or hidden (Ctrl+Shift+. always does)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnBoldItalic" data-off /> B / I buttons in the note box (Ctrl+B / Ctrl+I always work)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnTypeKeys" data-on="letters" data-off-value="numbers" /> Letters on the type chips (H Header, D Definition, L List point…) instead of numbers. Both kinds of key always work</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPlainInBoxes" data-off /> Plain as a choice in note boxes (else typing is saved as Note)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnDropPlain" data-off /> Text dragged into a note box goes in as normal text (not a quote)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnEmbedHome" data-off /> Home / Study / AI tab row inside the in-page / reader panel (the title bar switches views anyway)</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnPagePanelOwn" data-invert /> ${window.LN_BROWSER || "Chrome"}'s own side panel on web pages, instead of Q-notes' panel</label></div>
      <div class="set-item"><label class="set-check"><input type="checkbox" data-key="lnReaderNativePanel" data-off /> ${window.LN_BROWSER || "Chrome"}'s side panel inside readers too</label></div>
    </details>
    <details class="set-sync set-ai set-item">
      <summary class="set-label set-sync-head">AI help <span class="set-ai-dot"></span></summary>
      <div class="set-ai-intro">The AI works through your Q-notes account: once you're logged in (Account &amp; sync), it's on, with nothing to set up. Without an account, or offline, simple offline helpers answer from your own notes and document.</div>
      <label class="set-check"><input type="checkbox" data-key="lnAiOn" data-off /> <b>Use AI help</b></label>
      <label class="set-check"><input type="checkbox" data-key="lnAiOffline" /> Offline helpers when the AI can't be reached or isn't set up (marked “Offline”)</label>
      <label class="set-check"><input type="checkbox" data-key="lnAiShowModel" /> Show which AI answered under each answer (e.g. “gpt-oss-120b · Groq”)</label>
      <label class="set-check"><input type="checkbox" data-key="lnAiPicker" /> Let me pick which AI answers (a small menu by the + in the chat; “Auto” picks for you)</label>
      <label class="set-check"><input type="checkbox" data-key="lnAiSnipHints" data-off /> When I snip part of a page for the AI, go straight to tutor hints (Hint 1 of N) instead of waiting for me to pick what to send and ask</label>
      <label class="set-check"><input type="checkbox" data-key="lnAiFigHint" /> When my question mentions a figure (“Fig. 4.40”, “the circuit shown”) and I haven't added a picture, offer to add the page as one (the AI can't see figures in the text)</label>
      <details class="set-adv">
      <summary>Advanced: use your own AI key or another AI service</summary>
      <label class="set-field"><span>Service</span>
        <select class="set-ai-provider"></select></label>
      <div class="set-ai-about"></div>
      <div class="set-ai-server" hidden></div>
      <label class="set-field set-ai-base-row" hidden><span>Address</span>
        <input type="url" class="set-ai-base" placeholder="http://localhost:11434/v1" spellcheck="false" /></label>
      <label class="set-field"><span>Key</span>
        <span class="set-key-row">
          <input type="password" class="set-ai-key" placeholder="paste your Groq API key" spellcheck="false" autocomplete="off" />
          <button type="button" class="set-btn set-ai-key-show" title="Show / hide">&#128065;</button>
        </span></label>
      <div class="set-ai-getkey"></div>
      <label class="set-field"><span>Model</span>
        <input type="text" class="set-ai-model" list="set-ai-models" spellcheck="false" />
        <datalist id="set-ai-models"></datalist></label>
      <div class="set-backup">
        <button type="button" class="set-btn set-ai-test">Test connection</button>
      </div>
      <div class="set-ai-note">Your key is kept in this ${window.LN_BROWSER || "Chrome"} only: it is never synced to your server, never put in a backup file, and never in a problem report.</div>
      </details>
      <div class="set-ai-status"></div>
    </details>
    <div class="set-item set-item--block"><div class="set-label set-backup-label">Problems</div>
    <label class="set-check"><input type="checkbox" data-key="lnSendReports" /> Send usage &amp; error reports with sync (never your notes or key)</label>
    <label class="set-check"><input type="checkbox" data-key="lnHabits" /> Also record habits: which features and shortcuts get used, and signs of struggle (deleting or re-indenting a note right after saving it, Undo, closing the save pop-up). Counts only</label>
    <div class="set-backup set-report-row">
      <button type="button" class="set-btn set-habits-see" title="Show what's recorded, in plain words">See what's recorded</button>
      <button type="button" class="set-btn set-report-copy" title="Copy a report of recent errors and what was used, to paste to whoever helps you">Copy problem report</button>
      <span class="set-report-status"></span>
    </div></div>
    <div class="set-item set-item--block"><div class="set-label set-backup-label">Backup</div>
    <div class="set-backup">
      <button type="button" class="set-btn set-export">Download backup</button>
      <button type="button" class="set-btn set-import">Restore…</button>
      <input type="file" class="set-file" accept=".json,application/json" hidden />
    </div>
    <div class="set-restore" hidden>
      <div class="set-restore-what"></div>
      <div class="set-backup">
        <button type="button" class="set-btn set-merge" title="Keep everything you have and add what's in the backup">Add to my notes</button>
        <button type="button" class="set-btn set-replace danger" title="Delete what's here and use the backup instead">Replace all</button>
        <button type="button" class="set-btn set-cancel">Cancel</button>
      </div>
    </div>
    <div class="set-backup-status"></div></div>
    <details class="set-sync set-item">
      <summary class="set-label set-sync-head">Account &amp; sync <span class="set-sync-dot"></span></summary>
      <div class="set-acc-why">Log in to back up your notes, read them on your phone, and use the AI. No account? Create one here; it takes a few seconds.</div>
      <div class="set-account">
        <div class="set-acc-in" hidden>Logged in as <b class="set-acc-name"></b> · your notes sync to your account by themselves.
          <button type="button" class="set-btn set-acc-out">Log out</button></div>
        <div class="set-acc-fix set-acc-need-email" hidden>
          <div class="set-acc-fix-why">Add your email so you can reset your password.</div>
          <span class="set-key-row"><input type="email" class="set-acc-new-email" placeholder="you@gmail.com" spellcheck="false" autocomplete="email" />
          <input type="password" class="set-acc-email-pass" placeholder="your password" autocomplete="current-password" />
          <button type="button" class="set-btn set-acc-email-save">Save</button></span></div>
        <div class="set-acc-fix set-acc-need-user" hidden>
          <div class="set-acc-fix-why">Pick a username (for sharing).</div>
          <span class="set-key-row"><input type="text" class="set-acc-new-user" placeholder="e.g. sam_k" spellcheck="false" autocomplete="off" />
          <button type="button" class="set-btn set-acc-user-save">Save</button></span></div>
        <div class="set-acc-fix-status"></div>
        <details class="set-acc-del" hidden><summary class="set-link">Delete my account…</summary>
          <div class="set-acc-fix-why">Deletes your account and everything the server keeps for it: synced notes, shared topics, documents. The notes on this computer stay. This can't be undone.</div>
          <span class="set-key-row"><input type="password" class="set-acc-del-pass" placeholder="your password" autocomplete="current-password" spellcheck="false" />
          <button type="button" class="set-btn set-acc-del-go">Delete my account</button></span>
          <div class="set-acc-del-status"></div></details>
        <div class="set-acc-form">
          <button type="button" class="set-btn set-acc-google" hidden><span aria-hidden="true">G</span> Continue with Google</button>
          <label class="set-field"><span class="set-acc-user-label">Email or username</span><input type="text" class="set-acc-user" autocomplete="username" spellcheck="false" placeholder="you@gmail.com or your username" /></label>
          <label class="set-field set-acc-email-row" hidden><span>Email</span><input type="email" class="set-acc-email" autocomplete="email" spellcheck="false" placeholder="you@gmail.com (for password resets)" /></label>
          <label class="set-field"><span>Password</span><input type="password" class="set-acc-pass" autocomplete="current-password" /></label>
          <label class="set-field set-acc-invite-row" hidden><span>Invite code</span><input type="text" class="set-acc-invite" spellcheck="false" placeholder="from the person who gave you Q-notes" /></label>
          <div class="set-backup">
            <button type="button" class="set-btn set-acc-login">Log in</button>
            <button type="button" class="set-btn set-acc-signup">Create account</button>
          </div>
          <button type="button" class="set-link set-acc-forgot">Forgot password?</button>
          <div class="set-acc-status"></div>
        </div>
      </div>
      <div class="set-shared" hidden>
        <div class="set-label set-sub">Shared with you</div>
        <div class="set-shared-list"></div>
      </div>
      <label class="set-field set-shared-link-row"><span>Add shared notes</span>
        <span class="set-key-row"><input type="url" class="set-shared-link" placeholder="paste a shared link (…/s/…)" spellcheck="false" />
        <button type="button" class="set-btn set-shared-add">Add</button></span></label>
      <div class="set-shared-status"></div>
      <label class="set-check"><input type="checkbox" data-key="lnDocBackup" /> Copy the documents I open to my account, so my phone can open them too (up to 25 MB each)</label>
      <div class="set-sync-status"></div>
      <div class="set-sync-phone" hidden>On your phone, open <span class="set-sync-link"></span> and log in.</div>
      <details class="set-adv">
      <summary>Advanced: a different server, or the server's own key</summary>
      <label class="set-field"><span>Server address</span>
        <input type="url" class="set-sync-url" placeholder="https://your-server.onrender.com" spellcheck="false" /></label>
      <label class="set-field set-key-field"><span>Server key (owner)</span>
        <span class="set-key-row">
          <input type="password" class="set-sync-key" placeholder="same as LAZYNOTES_KEY" spellcheck="false" autocomplete="off" />
          <button type="button" class="set-btn set-key-show" title="Show / hide">👁</button>
        </span></label>
      <div class="set-backup">
        <button type="button" class="set-btn set-key-gen" title="Make a new random key">Generate key</button>
        <button type="button" class="set-btn set-sync-now">Sync now</button>
      </div>
      <div class="set-sync-hint" hidden>Put this same key on your server as <b>LAZYNOTES_KEY</b>.</div>
      </details>
    </details>`;

  function build(container) {
    const root = document.createElement("div");
    root.className = "ln-settings";
    root.innerHTML = MARKUP;
    container.appendChild(root);

    const segs   = [...root.querySelectorAll(".seg")];
    const checks = [...root.querySelectorAll("input[type=checkbox][data-key]")];
    // "Autocorrect (7 of 11 on)" on its folded line.
    const acCount = () => {
      const box = root.querySelector(".set-ac");
      if (!box) return;
      const cs = [...box.querySelectorAll("input[type=checkbox]")];
      box.querySelector(".set-ac-count").textContent = `${cs.filter((c) => c.checked).length} of ${cs.length} on`;
    };

    const markSeg = (seg, v) => seg.querySelectorAll("button").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.value === (v || seg.dataset.default))));

    // A checkbox's stored value. data-off: off unless switched on; data-on:
    // a text setting ("roomy" when ticked, data-off-value when not);
    // data-invert: ticked = the setting is false; the rest: on unless off.
    const checkedFrom = (c, v) => c.dataset.on ? v === c.dataset.on
      : "invert" in c.dataset ? v === false
      : "off" in c.dataset ? v === true : v !== false;
    const valueOf = (c) => c.dataset.on ? (c.checked ? c.dataset.on : c.dataset.offValue)
      : "invert" in c.dataset ? !c.checked : c.checked;
    const checkedByDefault = (c) => !c.dataset.on && !("invert" in c.dataset) && !("off" in c.dataset);

    // Which settings differ from how they came: a dot + ↺ (back to the
    // default) on the line, and "n changed" on a folded group's heading.
    function markChanged() {
      root.querySelectorAll(".set-item").forEach((item) => {
        let changed = false;
        item.querySelectorAll("input[type=checkbox][data-key]").forEach((c) => { if (c.checked !== checkedByDefault(c)) changed = true; });
        item.querySelectorAll(".seg").forEach((seg) => {
          const on = seg.querySelector('[aria-checked="true"]');
          if (on && on.dataset.value !== seg.dataset.default) changed = true;
        });
        if (item.matches(".set-ai, .set-sync, .set-item--block")) changed = false;   // not simple switches
        item.classList.toggle("is-changed", changed);
        let reset = item.querySelector(":scope > .set-reset");
        if (changed && !reset) {
          reset = document.createElement("button");
          reset.type = "button";
          reset.className = "set-reset";
          reset.textContent = "↺";
          reset.title = "Changed from how it came. Click to put it back";
          reset.addEventListener("click", (e) => { e.preventDefault(); resetItem(item); });
          item.prepend(reset);
        } else if (!changed && reset) reset.remove();
      });
      root.querySelectorAll("details.set-group").forEach((d) => {
        const n = d.querySelectorAll(".set-item.is-changed").length;
        d.querySelector(".set-count").textContent = n ? `${n} changed` : "";
      });
    }
    function resetItem(item) {
      const keys = new Set();
      item.querySelectorAll("[data-key]").forEach((x) => keys.add(x.dataset.key));
      chrome.storage.local.remove([...keys]);
    }

    function load() {
      chrome.storage.local.get(
        ["lnTheme", "lnPopupSide", "lnAutocorrect", "lnAutocorrectLevel", "lnDocAutoSelect", "pptxAutoOpen", ...MORE_KEYS],
        (r) => {
          segs.forEach((seg) => markSeg(seg, r[seg.dataset.key]));
          checks.forEach((c) => { c.checked = checkedFrom(c, r[c.dataset.key]); });
          acCount();
          markChanged();
        });
    }

    // Find a setting: shows only the lines whose words match (folds open).
    const find = root.querySelector(".set-find");
    const noneMsg = root.querySelector(".set-none");
    find.addEventListener("input", () => {
      const q = find.value.trim().toLowerCase();
      root.classList.toggle("searching", !!q);
      let any = false;
      root.querySelectorAll(".set-item").forEach((item) => {
        const hit = !q || item.textContent.toLowerCase().includes(q) ||
          [...item.querySelectorAll("[title]")].some((x) => x.title.toLowerCase().includes(q));
        item.classList.toggle("set-hit", !!q && hit);
        if (q && hit) any = true;
      });
      root.querySelectorAll("details.set-group").forEach((d) => {
        if (q) { if (!("wasOpen" in d.dataset)) d.dataset.wasOpen = d.open ? "1" : ""; d.open = true; }
        else if ("wasOpen" in d.dataset) { d.open = !!d.dataset.wasOpen; delete d.dataset.wasOpen; }
      });
      noneMsg.hidden = !q || any;
    });
    find.addEventListener("keydown", (e) => { if (e.key === "Escape" && find.value) { e.stopPropagation(); find.value = ""; find.dispatchEvent(new Event("input")); } });

    root.querySelector(".set-tour-open")?.addEventListener("click", () => {
      chrome.tabs?.create ? chrome.tabs.create({ url: chrome.runtime.getURL("tour.html") }) : window.open(chrome.runtime.getURL("tour.html"));
    });

    segs.forEach((seg) => seg.addEventListener("click", (e) => {
      const v = e.target.closest("button")?.dataset.value;
      if (!v) return;
      markSeg(seg, v);
      chrome.storage.local.set({ [seg.dataset.key]: v });
    }));
    checks.forEach((c) => c.addEventListener("change", () => chrome.storage.local.set({ [c.dataset.key]: valueOf(c) })));
    root.querySelector(".set-ac")?.addEventListener("change", acCount);

    // ── Backup: everything (notes, courses, recent documents, settings) in
    //    one .json file; restoring either adds to what's here or replaces it.
    //    PDF/slides/Word files opened from this computer aren't included
    //    (they can be large); notes taken from them are.
    const status = root.querySelector(".set-backup-status");
    const restoreBox = root.querySelector(".set-restore");
    const fileInput = root.querySelector(".set-file");
    let pending = null;
    const say = (t, bad = false) => { status.textContent = t; status.classList.toggle("bad", bad); };
    const showLast = () => chrome.storage.local.get("lnLastBackup", ({ lnLastBackup }) => {
      if (!status.classList.contains("bad")) status.textContent = lnLastBackup
        ? `Last backup: ${new Date(lnLastBackup).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
        : "No backup yet: your notes only live in this " + (window.LN_BROWSER || "Chrome") + ".";
    });
    const count = (data) => {
      let topics = 0, notes = 0;
      Object.values(data?.lazynotes?.courses || {}).forEach((c) => Object.values(c.topics || {}).forEach((t) => {
        topics++; notes += Object.keys(t.highlights || {}).length + Object.keys(t.notes || {}).length;
      }));
      return { courses: Object.keys(data?.lazynotes?.courses || {}).length, topics, notes };
    };

    root.querySelector(".set-export").addEventListener("click", async () => {
      const all = await chrome.storage.local.get(null);
      delete all.lastDrag;
      delete all.lnAiKeys;   // keys belong to you and this Chrome only
      const file = { app: "lazy-notes", version: 1, exportedAt: new Date().toISOString(), data: all };
      const blob = new Blob([JSON.stringify(file, null, 1)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `qnotes-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      await chrome.storage.local.set({ lnLastBackup: Date.now() });
      const n = count(all);
      say(`Saved: ${n.courses} courses, ${n.topics} topics, ${n.notes} notes.`);
    });

    root.querySelector(".set-import").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const f = fileInput.files[0];
      fileInput.value = "";
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        if (parsed?.app !== "lazy-notes" || !parsed.data?.lazynotes) throw new Error("not a Q-notes backup");
        pending = parsed.data;
        const n = count(pending);
        root.querySelector(".set-restore-what").textContent =
          `${f.name}: ${n.courses} courses, ${n.topics} topics, ${n.notes} notes (from ${new Date(parsed.exportedAt).toLocaleDateString()}).`;
        restoreBox.hidden = false;
        say("");
      } catch (err) {
        say(`Couldn't read that file (${err.message}).`, true);
      }
    });
    root.querySelector(".set-cancel").addEventListener("click", () => { pending = null; restoreBox.hidden = true; showLast(); });

    // Add: courses, topics and notes from the backup join yours; a note
    // that's in both (same id) keeps your current version.
    root.querySelector(".set-merge").addEventListener("click", async () => {
      if (!pending) return;
      const { lazynotes = { courses: {} }, lnDocs = {} } = await chrome.storage.local.get(["lazynotes", "lnDocs"]);
      const mine = lazynotes.courses || (lazynotes.courses = {});
      let added = 0;
      Object.entries(pending.lazynotes.courses || {}).forEach(([cName, c]) => {
        const mc = mine[cName] || (mine[cName] = { ...c, topics: {} });
        mc.topics = mc.topics || {};
        Object.entries(c.topics || {}).forEach(([tName, t]) => {
          const mt = mc.topics[tName] || (mc.topics[tName] = { ...t, highlights: {}, notes: {} });
          for (const kind of ["highlights", "notes"]) {
            mt[kind] = mt[kind] || {};
            Object.entries(t[kind] || {}).forEach(([id, n]) => { if (!mt[kind][id]) { mt[kind][id] = n; added++; } });
          }
        });
      });
      await chrome.storage.local.set({ lazynotes, lnDocs: { ...(pending.lnDocs || {}), ...lnDocs } });
      pending = null;
      restoreBox.hidden = true;
      say(`Restored: ${added} notes added.`);
    });

    // Replace: exactly the backup (settings included). Asks twice.
    root.querySelector(".set-replace").addEventListener("click", async (e) => {
      if (!pending) return;
      const btn = e.currentTarget;
      if (!btn.classList.contains("armed")) {
        btn.classList.add("armed");
        btn.textContent = "Replace everything?";
        setTimeout(() => { btn.classList.remove("armed"); btn.textContent = "Replace all"; }, 4000);
        return;
      }
      await chrome.storage.local.clear();
      await chrome.storage.local.set(pending);
      pending = null;
      restoreBox.hidden = true;
      say("Replaced with the backup.");
    });
    showLast();

    // ── Sync to your server (background/bg_sync.js does the work) ──
    const syncUrl = root.querySelector(".set-sync-url");
    const syncKey = root.querySelector(".set-sync-key");
    const syncStatus = root.querySelector(".set-sync-status");
    const syncDot = root.querySelector(".set-sync-dot");
    const phone = root.querySelector(".set-sync-phone");
    const ago = (ms) => {
      const s = Math.round((Date.now() - ms) / 1000);
      return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(ms).toLocaleDateString();
    };
    function showSync() {
      chrome.storage.local.get(["lnSyncUrl", "lnSyncKey", "lnSyncState"], ({ lnSyncUrl = "", lnSyncKey = "", lnSyncState: st = {} }) => {
        if (document.activeElement !== syncUrl) syncUrl.value = lnSyncUrl;
        if (document.activeElement !== syncKey) syncKey.value = lnSyncKey;
        const url = lnSyncUrl.trim().replace(/\/+$/, "");
        phone.hidden = !url;
        root.querySelector(".set-sync-link").textContent = url;
        let text = "", tone = "";
        if (!url || !lnSyncKey) { text = "Not logged in yet: your notes are only on this computer."; tone = ""; }
        else if (st.waking) { text = "Waking your server… free ones take about a minute."; tone = "wait"; }
        else if (st.lastError && /key|too big/i.test(st.lastError)) { text = st.lastError; tone = "bad"; }
        else if (st.lastError && st.pending) { text = `Waiting for the server… ${st.lastError.replace(/^.*— /, "")}`; tone = "wait"; }
        else if (st.pending) { text = "Changes waiting to sync…"; tone = "wait"; }
        else if (st.lastOkAt) { text = `Synced ${ago(st.lastOkAt)}`; tone = "ok"; }
        else { text = "Not synced yet."; tone = "wait"; }
        syncStatus.textContent = text;
        syncStatus.dataset.tone = tone;
        syncDot.dataset.tone = tone;
      });
    }
    const saveField = (input, key, clean) => input.addEventListener("change", () =>
      chrome.storage.local.set({ [key]: clean(input.value) }));
    saveField(syncUrl, "lnSyncUrl", (v) => v.trim().replace(/\/+$/, ""));
    saveField(syncKey, "lnSyncKey", (v) => v.trim());
    root.querySelector(".set-key-show").addEventListener("click", () => {
      syncKey.type = syncKey.type === "password" ? "text" : "password";
    });
    root.querySelector(".set-key-gen").addEventListener("click", () => {
      const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      syncKey.value = [...bytes].map((b) => abc[b % abc.length]).join("");
      syncKey.type = "text";
      chrome.storage.local.set({ lnSyncKey: syncKey.value });
      root.querySelector(".set-sync-hint").hidden = false;
    });
    // ── Account (server/app.py /api/login, /api/signup) ──
    // A login gives a token that's used exactly like the server key, so sync
    // and the AI work the same either way. lnSyncUser = who's logged in.
    const acc = (c) => root.querySelector(c);
    const accStatus = acc(".set-acc-status");
    const serverUrl = () => (syncUrl.value.trim() || syncUrl.dataset.saved || "").replace(/\/+$/, "");
    function showAccount() {
      chrome.storage.local.get(["lnSyncUser"], ({ lnSyncUser }) => {
        acc(".set-acc-in").hidden = !lnSyncUser;
        acc(".set-acc-form").hidden = !!lnSyncUser;
        acc(".set-key-field").hidden = !!lnSyncUser;
        acc(".set-key-gen").hidden = !!lnSyncUser;
        acc(".set-acc-name").textContent = lnSyncUser || "";
        acc(".set-acc-del").hidden = !lnSyncUser;
        if (!lnSyncUser) { acc(".set-acc-del").open = false; acc(".set-acc-del-status").textContent = ""; }
        if (lnSyncUser) { loadInbox(); checkAccount(); }
        else { acc(".set-acc-need-email").hidden = acc(".set-acc-need-user").hidden = true; fixStatus.textContent = ""; }
      });
    }
    // Old accounts have only a username, or only an email (as the username):
    // a small line asks for the missing half (server: /api/me needsEmail, needsUsername).
    const fixStatus = acc(".set-acc-fix-status");
    function showFix(me) {
      acc(".set-acc-need-email").hidden = !me?.needsEmail;
      acc(".set-acc-need-user").hidden = !me?.needsUsername;
      acc(".set-acc-email-pass").hidden = !!me?.googleOnly;
      // Google-only accounts have no password: they type DELETE instead.
      const del = acc(".set-acc-del-pass");
      del.type = me?.googleOnly ? "text" : "password";
      del.placeholder = me?.googleOnly ? "type DELETE" : "your password";
      del.dataset.google = me?.googleOnly ? "1" : "";
    }
    async function checkAccount() {
      try { showFix(await api("/api/me", { headers: await authed() })); } catch (_) { showFix(null); }
    }
    async function fixSave(path, body, done) {
      fixStatus.textContent = "Saving…";
      try {
        const j = await api(path, { method: "POST", headers: { ...(await authed()), "Content-Type": "application/json" }, body: JSON.stringify(body) });
        showFix(j);
        if (j.username) await chrome.storage.local.set({ lnSyncUser: j.username });
        fixStatus.textContent = done(j);
      } catch (err) { fixStatus.textContent = err.message; }
    }
    acc(".set-acc-email-save").addEventListener("click", () => {
      const email = acc(".set-acc-new-email").value.trim(), password = acc(".set-acc-email-pass").value;
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) { fixStatus.textContent = "Type your email address."; return; }
      fixSave("/api/account/email", { email, password }, (j) => { acc(".set-acc-email-pass").value = ""; return `Saved: password resets go to ${j.email}.`; });
    });
    acc(".set-acc-user-save").addEventListener("click", () => {
      const username = acc(".set-acc-new-user").value.trim().toLowerCase();
      if (!/^[a-z0-9_.-]{3,32}$/.test(username)) { fixStatus.textContent = "Use 3–32 letters, numbers, dots, dashes or underscores (no @)."; return; }
      fixSave("/api/account/username", { username }, (j) => `Your username is now ${j.username}. Your notes stay as they are.`);
    });
    // Create account asks for a username AND an email; Log in takes either.
    let signupMode = false;
    function setSignupMode(on) {
      signupMode = on;
      acc(".set-acc-email-row").hidden = !on;
      acc(".set-acc-user-label").textContent = on ? "Username" : "Email or username";
      acc(".set-acc-user").placeholder = on ? "3–32 letters, numbers, . _ -" : "you@gmail.com or your username";
      acc(".set-acc-pass").autocomplete = on ? "new-password" : "current-password";
      if (on) {
        // Typed an email in the first box? It belongs in the Email box now.
        const u = acc(".set-acc-user");
        if (u.value.includes("@") && !acc(".set-acc-email").value) { acc(".set-acc-email").value = u.value.trim(); u.value = ""; }
      }
    }
    async function api(path, opts = {}) {
      const url = serverUrl();
      if (!url) throw new Error("Type your server's address first.");
      const r = await fetch(url + path, opts);
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) throw new Error(`${j.reason || `The server answered ${r.status}.`}${j.code ? ` [${j.code}]` : ""}`);
      return j;
    }
    const authed = async () => ({ Authorization: `Bearer ${(await chrome.storage.local.get("lnSyncKey")).lnSyncKey || ""}` });
    async function enter(path) {
      const signup = path === "/api/signup";
      let username = acc(".set-acc-user").value.trim();
      const email = acc(".set-acc-email").value.trim(), password = acc(".set-acc-pass").value;
      if (!signup && !username) username = email;
      if (signup) {
        if (!/^[a-z0-9_.-]{3,32}$/i.test(username)) { accStatus.textContent = "Pick a username of 3–32 letters, numbers, dots, dashes or underscores (no @)."; return; }
        if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) { accStatus.textContent = "Type your email address (for password resets)."; return; }
        if (password.length < 8) { accStatus.textContent = "Use a password of at least 8 characters."; return; }
      } else if (!username || !password) { accStatus.textContent = "Type your email or username and your password."; return; }
      accStatus.textContent = signup ? "Creating your account… (a sleeping server can take a minute)" : "Logging in… (a sleeping server can take a minute)";
      try {
        const body = signup ? { username, email, password, invite: acc(".set-acc-invite").value.trim() } : { username, password };
        const j = await api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        acc(".set-acc-pass").value = "";
        setSignupMode(false);
        acc(".set-acc-user").value = ""; acc(".set-acc-email").value = "";
        await chrome.storage.local.set({ lnSyncUrl: serverUrl(), lnSyncKey: j.token, lnSyncUser: j.username, lnSyncState: {} });
        accStatus.textContent = "";
        // The AI comes with the account: if the server has it and you haven't
        // set up your own key, it's switched on through the server.
        try {
          const st = await api("/api/ai/status", { headers: { Authorization: `Bearer ${j.token}` } });
          const { lnAiOn, lnAiProvider, lnAiKeys = {} } = await chrome.storage.local.get(["lnAiOn", "lnAiProvider", "lnAiKeys"]);
          const ownKey = lnAiOn && lnAiProvider && lnAiProvider !== "server" && lnAiKeys[lnAiProvider];
          if (st.ok && !ownKey) await chrome.storage.local.set({ lnAiProvider: "server", lnAiOn: true });
        } catch (_) { /* no AI on that server: the offline helpers stay */ }
        chrome.runtime.sendMessage({ type: "SYNC_NOW" }, () => { void chrome.runtime.lastError; });
      } catch (err) {
        accStatus.textContent = err.message;
        if (/INVITE_WRONG/.test(err.message)) acc(".set-acc-invite-row").hidden = false;
      }
    }
    acc(".set-acc-login").addEventListener("click", () => { setSignupMode(false); enter("/api/login"); });
    acc(".set-acc-signup").addEventListener("click", async () => {
      // First press: show the Username + Email boxes (and the invite box if
      // this server wants one); the next press creates the account.
      if (!signupMode) {
        setSignupMode(true);
        accStatus.textContent = "Choose a username, add your email and a password, then press Create account again.";
        (acc(".set-acc-user").value ? acc(".set-acc-email") : acc(".set-acc-user")).focus();
        const info = await api("/api/signup-info").catch(() => null);
        if (info?.signups === "invite") acc(".set-acc-invite-row").hidden = false;
        if (info?.signups === "closed") accStatus.textContent = "This server isn't taking new accounts.";
        return;
      }
      if (acc(".set-acc-invite-row").hidden) {
        const info = await api("/api/signup-info").catch(() => null);
        if (info?.signups === "invite") { acc(".set-acc-invite-row").hidden = false; if (!acc(".set-acc-invite").value) { accStatus.textContent = "This server needs an invite code."; return; } }
        if (info?.signups === "closed") { accStatus.textContent = "This server isn't taking new accounts."; return; }
      }
      enter("/api/signup");
    });
    acc(".set-acc-pass").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); enter(signupMode ? "/api/signup" : "/api/login"); } });
    // Google: only when the server has it set up. The sign-in runs in a tab;
    // the background picks the result up from its address (bg: auth watcher).
    chrome.storage.local.get("lnSyncUrl", ({ lnSyncUrl }) => {
      if (!lnSyncUrl) return;
      fetch(`${String(lnSyncUrl).replace(/\/+$/, "")}/api/signup-info`).then((r) => r.json())
        .then((info) => { acc(".set-acc-google").hidden = !info?.google; }).catch(() => {});
    });
    acc(".set-acc-google").addEventListener("click", () => {
      accStatus.textContent = "Finish signing in with Google in the new tab…";
      chrome.tabs.create({ url: `${serverUrl()}/auth/google?from=ext` });
    });
    // Forgot password: the server's /reset page (emails a link, or says to ask
    // whoever gave you Q-notes when the server has no email set up).
    acc(".set-acc-forgot").addEventListener("click", () => {
      if (!serverUrl()) { accStatus.textContent = "Type your server's address first."; return; }
      chrome.tabs.create({ url: `${serverUrl()}/reset` });
    });
    acc(".set-acc-out").addEventListener("click", async () => {
      api("/api/logout", { method: "POST", headers: await authed() }).catch(() => {});
      // Your notes stay on this computer; only the link to the account goes.
      await chrome.storage.local.set({ lnSyncKey: "", lnSyncUser: "", lnSyncState: {} });
    });

    // Delete my account (server: /api/account/delete). Only the server copy
    // goes; this computer's notes stay, and the extension logs out.
    acc(".set-acc-del-go").addEventListener("click", async () => {
      const box = acc(".set-acc-del-pass"), st = acc(".set-acc-del-status");
      const v = box.value;
      if (!v) { st.textContent = box.dataset.google ? "Type DELETE to confirm." : "Type your password to confirm."; return; }
      st.textContent = "Deleting… (a sleeping server can take a minute)";
      try {
        await api("/api/account/delete", { method: "POST", headers: { ...(await authed()), "Content-Type": "application/json" },
          body: JSON.stringify(box.dataset.google ? { confirm: v } : { password: v }) });
        box.value = "";
        await chrome.storage.local.set({ lnSyncKey: "", lnSyncUser: "", lnSyncState: {} });
        accStatus.textContent = "Your account is deleted. Your notes are still on this computer.";
      } catch (err) { st.textContent = err.message; }
    });

    // ── Shared with you ──
    const sharedStatus = acc(".set-shared-status");
    async function loadInbox() {
      const list = acc(".set-shared-list");
      try {
        const j = await api("/api/inbox", { headers: await authed() });
        acc(".set-shared").hidden = !j.items.length;
        list.replaceChildren(...j.items.map((it) => {
          const row = document.createElement("div");
          row.className = "set-shared-item";
          row.textContent = `${it.title || "Notes"} · from ${it.from} `;
          const b = document.createElement("button");
          b.type = "button"; b.className = "set-btn"; b.textContent = "Add to my notes";
          b.addEventListener("click", () => addShared(it.id, b));
          row.appendChild(b);
          return row;
        }));
      } catch (_) { acc(".set-shared").hidden = true; }
    }
    async function addShared(id, btn) {
      sharedStatus.textContent = "Adding…";
      try {
        const j = await api(`/api/share/${encodeURIComponent(id)}`);
        const r = await new Promise((done) => chrome.runtime.sendMessage({ type: "IMPORT_TOPIC", course: j.course, topic: j.topic, from: j.from, notes: j.notes },
          (x) => { void chrome.runtime.lastError; done(x); }));
        if (!r?.ok) throw new Error(r?.reason || "Couldn't add them.");
        sharedStatus.textContent = `Added as ${r.course} › ${r.topic}.`;
        if (btn) { btn.disabled = true; btn.textContent = "Added"; }
      } catch (err) { sharedStatus.textContent = err.message; }
    }
    acc(".set-shared-add").addEventListener("click", () => {
      const v = acc(".set-shared-link").value.trim();
      const m = v.match(/\/s\/([\w-]+)/) || v.match(/^([\w-]{6,})$/);
      if (!m) { sharedStatus.textContent = "That doesn't look like a shared link (it has /s/ in it)."; return; }
      try { const u = new URL(v); if (!serverUrl()) syncUrl.value = u.origin; } catch (_) {}
      addShared(m[1]);
    });
    chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && (c.lnSyncUser || c.lnSyncKey)) showAccount(); });
    showAccount();

    root.querySelector(".set-sync-now").addEventListener("click", async () => {
      await chrome.storage.local.set({ lnSyncUrl: syncUrl.value.trim().replace(/\/+$/, ""), lnSyncKey: syncKey.value.trim() });
      syncStatus.textContent = "Syncing… (a sleeping server can take a minute)";
      syncStatus.dataset.tone = "wait";
      chrome.runtime.sendMessage({ type: "SYNC_NOW" }, () => { void chrome.runtime.lastError; showSync(); });
    });
    chrome.storage.onChanged.addListener((c, area) => {
      if (area === "local" && (c.lnSyncState || c.lnSyncUrl || c.lnSyncKey)) showSync();
    });
    showSync();

    // ── Problem report (background/bg_diag.js) ──
    const reportStatus = root.querySelector(".set-report-status");
    root.querySelector(".set-habits-see").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "DIAG_REPORT" }, (report) => {
        void chrome.runtime.lastError;
        if (!report || report.error) { reportStatus.textContent = "Couldn't read the report."; return; }
        const sum = (byDay) => {
          const t = {};
          Object.values(byDay || {}).forEach((c) => Object.entries(c).forEach(([k, n]) => { t[k] = (t[k] || 0) + n; }));
          return Object.entries(t).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ×${n}`).join(", ") || "nothing yet";
        };
        reportStatus.textContent = `Last 30 days. Used: ${sum(report.usage)}.` +
          (report.habits ? ` Habits: ${sum(report.habits)}. Never used: ${(report.neverUsed || []).join(", ") || "—"}.` : " Habits: off.") +
          ` Errors: ${report.errors.length}. No note text or keys are in it.`;
      });
    });
    root.querySelector(".set-report-copy").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "DIAG_REPORT" }, async (report) => {
        void chrome.runtime.lastError;
        if (!report || report.error) { reportStatus.textContent = "Couldn't make the report."; return; }
        try {
          await navigator.clipboard.writeText(JSON.stringify(report, null, 1));
          reportStatus.textContent = `Copied (${report.errors.length} error${report.errors.length === 1 ? "" : "s"}). Paste it in the chat.`;
        } catch (_) { reportStatus.textContent = "Couldn't copy: click inside the panel first, then try again."; }
      });
    });

    // ── Old notes: joined lines (background/bg_tidy.js) ──
    const tidyStatus = root.querySelector(".set-tidy-status");
    const showTidy = () => chrome.storage.local.get("lnTidyLog", ({ lnTidyLog: t }) => {
      if (!t) return;
      tidyStatus.textContent = t.undone != null
        ? `Put back ${t.undone} highlight${t.undone === 1 ? "" : "s"} as they were.`
        : `Joined broken lines in ${t.count} old highlight${t.count === 1 ? "" : "s"} (${new Date(t.at).toLocaleDateString()}).`;
    });
    const tidy = (undo) => chrome.runtime.sendMessage({ type: "TIDY_NOTES", undo }, (r) => {
      void chrome.runtime.lastError;
      if (r?.ok && !undo && !r.count) tidyStatus.textContent = "Nothing to tidy: old highlights are already joined.";
      else showTidy();
    });
    root.querySelector(".set-tidy-run").addEventListener("click", () => tidy(false));
    root.querySelector(".set-tidy-undo").addEventListener("click", () => tidy(true));
    chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.lnTidyLog) showTidy(); });
    showTidy();

    // ── AI help (background/bg_ai.js does the talking) ──
    const AIP = globalThis.LazyAIProviders;
    if (AIP) {
      const pick    = root.querySelector(".set-ai-provider");
      const about   = root.querySelector(".set-ai-about");
      const getKey  = root.querySelector(".set-ai-getkey");
      const keyBox  = root.querySelector(".set-ai-key");
      const serverNote = root.querySelector(".set-ai-server");
      const keyRow  = keyBox.closest(".set-field");
      const modelRow = () => modelBox.closest(".set-field");
      const baseRow = root.querySelector(".set-ai-base-row");
      const baseBox = root.querySelector(".set-ai-base");
      const modelBox = root.querySelector(".set-ai-model");
      const models  = root.querySelector("#set-ai-models");
      const aiStatus = root.querySelector(".set-ai-status");
      const aiDot   = root.querySelector(".set-ai-dot");
      const onBox   = root.querySelector('input[data-key="lnAiOn"]');

      AIP.ORDER.forEach((id) => {
        const o = document.createElement("option");
        o.value = id;
        o.textContent = AIP.PROVIDERS[id].label;
        pick.appendChild(o);
      });

      let aiToldAt = 0;   // a Test result stays put for a few seconds
      const aiSay = (text, tone = "", sticky = false) => {
        aiStatus.textContent = text;
        aiStatus.dataset.tone = tone;
        aiDot.dataset.tone = tone;
        if (sticky) aiToldAt = Date.now();
      };

      function showAi() {
        chrome.storage.local.get(["lnAiProvider", "lnAiModel", "lnAiBase", "lnAiKeys", "lnAiState", "lnAiOn", "lnSyncUrl", "lnSyncKey"], (r) => {
          const id = r.lnAiProvider || AIP.DEFAULT;
          const p = AIP.get(id);
          pick.value = id;
          about.textContent = p.free;
          baseRow.hidden = !p.needsBase;
          // The server route needs nothing typed here: it borrows the sync
          // address and key, and the AI key stays on Render.
          keyRow.hidden = !!p.needsServer;
          modelRow().hidden = !!p.needsServer;
          serverNote.hidden = !p.needsServer;
          if (p.needsServer) {
            const url = (r.lnSyncUrl || "").trim();
            serverNote.textContent = url
              ? `Will ask ${url} — set AI_KEY, AI_PROVIDER and AI_MODEL on Render first.`
              : "Set your server up under Sync below first, then come back.";
          }
          if (document.activeElement !== baseBox) baseBox.value = r.lnAiBase || p.base || "";
          if (document.activeElement !== keyBox) keyBox.value = (r.lnAiKeys || {})[id] || "";
          if (document.activeElement !== modelBox) modelBox.value = (r.lnAiModel || {})[id] || p.defaultModel || "";
          models.innerHTML = "";
          p.models.forEach(([value, label]) => {
            const o = document.createElement("option");
            o.value = value;
            o.label = label;
            models.appendChild(o);
          });
          keyBox.placeholder = `paste your ${p.label} API key`;
          getKey.textContent = "";
          getKey.append(document.createTextNode(p.keyHint + " "));
          if (p.keyUrl) {
            const a = document.createElement("a");
            a.href = p.keyUrl;
            a.target = "_blank";
            a.rel = "noreferrer";
            a.textContent = "Get a key";
            getKey.appendChild(a);
          }
          const st = r.lnAiState || {};
          if (Date.now() - aiToldAt < 6000) return;   // don't talk over the Test result
          // Plain words for someone who never set anything up.
          if (p.needsServer && !r.lnSyncKey) aiSay("Log in (Account & sync) to use the AI. Until then the offline helpers answer.", "");
          else if (!p.needsServer && !keyBox.value) aiSay("No key yet: the offline helpers answer meanwhile.", "");
          else if (st.lastError) aiSay(st.lastError, "bad");
          else if (st.lastOkAt) aiSay(`Working — last answered ${ago(st.lastOkAt)}${r.lnAiOn ? "" : " (still switched off)"}.`, r.lnAiOn ? "ok" : "wait");
          else if (p.needsServer && r.lnAiOn) aiSay("Ready: the AI comes with your account.", "ok");
          else aiSay("Not tested yet — press Test connection.", "wait");
        });
      }

      const saveAi = async (patch) => chrome.storage.local.set(patch);
      pick.addEventListener("change", async () => {
        await saveAi({ lnAiProvider: pick.value, lnAiBase: AIP.get(pick.value).base || "" });
        showAi();
      });
      keyBox.addEventListener("change", async () => {
        const { lnAiKeys = {} } = await chrome.storage.local.get("lnAiKeys");
        lnAiKeys[pick.value] = keyBox.value.trim();
        await saveAi({ lnAiKeys });
        showAi();
      });
      modelBox.addEventListener("change", async () => {
        const { lnAiModel = {} } = await chrome.storage.local.get("lnAiModel");
        lnAiModel[pick.value] = modelBox.value.trim();
        await saveAi({ lnAiModel });
      });
      baseBox.addEventListener("change", () => saveAi({ lnAiBase: baseBox.value.trim() }));
      root.querySelector(".set-ai-key-show").addEventListener("click", () => {
        keyBox.type = keyBox.type === "password" ? "text" : "password";
      });

      root.querySelector(".set-ai-test").addEventListener("click", () => {
        aiSay("Asking the service…", "wait", true);
        const viaServer = !!AIP.get(pick.value).needsServer;
        chrome.runtime.sendMessage(viaServer ? { type: "AI_TEST", provider: pick.value } : {
          type: "AI_TEST",
          provider: pick.value,
          key: keyBox.value.trim(),
          model: modelBox.value.trim(),
          base: baseBox.value.trim()
        }, (r) => {
          void chrome.runtime.lastError;
          if (r?.ok) {
            aiSay(`Connected: ${AIP.get(r.provider).label}, ${r.model}, answered in ${(r.ms / 1000).toFixed(1)}s.`, "ok", true);
            if (!onBox.checked) { onBox.checked = true; chrome.storage.local.set({ lnAiOn: true }); }
          } else {
            aiSay(r?.reason || "Couldn't reach the service.", "bad", true);
          }
        });
      });

      chrome.storage.onChanged.addListener((c, area) => {
        if (area === "local" && (c.lnAiState || c.lnAiProvider || c.lnAiKeys || c.lnAiOn || c.lnSyncUrl)) showAi();
      });
      showAi();
    }

    const KEYS = ["lnTheme", "lnPopupSide", "lnAutocorrectLevel", "lnDocAutoSelect", "pptxAutoOpen", ...MORE_KEYS];
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && KEYS.some((k) => k in changes)) load();
    });
    load();
    return root;
  }

  return { build };
})();
