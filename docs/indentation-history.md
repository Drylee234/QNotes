# Indentation: everything done so far (history)

Gathered 2026-12-08 from `docs/roadmap.md`, `docs/usage-notes.md`, `docs/handoff-lazy-notes.md` and git. Oldest first.

## 2026-11-26 — the basics
1. **Tab / Shift+Tab in the note box.** Owner: "the indenting isn't working, both Tab and Shift+Tab change type". Cause (ours): Shift+Tab only worked inside a bullet; elsewhere the browser moved focus. Now: **Tab = "Save as" picker, Shift+Tab indents any line, Alt+Shift+Tab or Backspace at a point's start outdents** (`b18c66f`).
2. **Ownership by indent.** A highlight indented under a typed list item ("Simple Diffusion:") left a gap and wasn't "owned". Now an indented note belongs to the **nearest less-indented note above (any type)**; folding the owner hides it (`noteParents`). Fold ▾ moved to the end of the last line.
3. **List point follows the nested item above.** A List point saved right after an indented note takes that note's indent.

## 2026-11-27 — guide lines, buttons, spacing
4. **Guide lines** in Study: one per level under the owner's bullet; hovering an owner lights up all it owns (`acf0d77`).
5. **Edge buttons ⋮⋮ ⇤ ⇥** made big and stacked in the left margin (owner couldn't find them). Owner mostly uses **Alt+← / Alt+→** instead (📘).
6. **Tight spacing (2px).** The real reason behind early indent/ownership complaints: separately saved notes sat 8px apart vs 0px for typed lines. Old gap: `lnNoteGap` "roomy". Owner later: same-indent spacing complaint = false alarm.
7. **All notes page** got ↑ ↓ ⇤ ⇥ + Alt+arrows, nesting and guide lines ("total control"), only with no filter and "As taken".
8. **Indenting takes children along**: a list head → its points; a note → what's nested under it; Header/Sub topic → deeper notes right after. **Alt+Shift+←/→ = just that one note.** Old way: `lnIndentAlone`.
9. **Indent a whole list at once** (asked twice): indent the head, or pick several with **Shift+↑/↓ or Shift+click**, then Alt+←/→.
10. **New notes keep the last note's indent** (highlight or typed); Header / Sub topic start at the left. Was: new highlights landed at indent 0 after indented typed lines. Old way: `lnIndentFollowLists`.
11. **Fix to #10 (same day):** list heads were also keeping the indent, so "FACTORS AFFECTING NET RATE DIFFUSION" sank into the Simple Diffusion nest. Now **list heads start at the left**. Owner's existing notes were *not* moved.
12. **"Explains: [point ▾]"** (design B2): when the last block is a list, the save pop-up offers which point a Plain/Definition/etc. explains; Enter saves it one level in under that point. Also fixed a Plain note under a point being taken for the next list's head.
13. **Habit reports** count `key-alt-indent` and the struggle sign `indent-new` (re-indenting within a minute of saving).

## 2026-11-28 — indent you see vs indent it has
14. Owner screenshot: outdented "Saturation" still *looked* inside the "Characteristics of facilitated diffusion" list. Cause: each type had its own left margin (header 0, sub topic 8, plain 18, list point 36px) **plus** 18px per level, so the drawing lied; only guide lines told the truth.
15. **Design A built** ("build the main design", `3d981c8`): notes drawn by who owns them: words of one level line up, **20px per level whatever the type**, bullets hang left, bullets restart • ◦ ▪ at each list head, guide lines kept always visible (owner relies on them), small gap where a nest ends. Display only: saved levels/order untouched. Old look: `lnOldNoteLook`.

## 2026-11-29 — two ideas, both parked
16. `9c545ef`: lighter guide lines placed under the owner's first letter.
17. 💡 **List points always share one indent** ("perhaps"). Alert given: automatic would cost nesting a point under a point. ⏸ Parked: owner never nests a point under a point.
18. 💡 **See where the next note lands before saving** (a dashed "lands here" line + "Goes under X · level N · Alt+← out" over the note box; Alt+←/→ before saving). ⏸ Parked. Owner's real need: outdent before saving, since the guess is usually too deep.

## 2026-12-08 — arrows that matched the screen
19. Owner's recording: on "Osmotic Pressure" ⇥ moved it left, ⇤ right; ⇤ at the edge silent. Cause: a list point stayed in its head's list whatever its level. **Built:** a point outdented past its head joins the list at its level; ⇤/⇥ take as many saved steps as needed to visibly move; "can't" messages say why; moving into a folded note opens it; the list keeps its scroll.
20. "Passive Transport:" + its meaning, then Simple Diffusion / Facilitated diffusion: the points had no head. **Built:** a Plain or typed "Term:" line heads the points after its own nested notes.
21. #18 built: line over the note box with the next note's level and owner, dashed line in the list, Alt+←/→ before saving (`lnNextNoteBar`).
22. Write a note between two notes: ＋ / Ctrl+Enter on a note (`lnWriteAfter`).

## 2026-12-08 (later) — one big note, then "what you see is what's saved"
23. **One big note** (Study): click a line and type; Tab / Shift+Tab indent while typing; ⇤ ⇥ right after the line's last word (`lnNoteCards` = old cards).
24. **Saved level = drawn level** (`shared/levels.js`, one copy for Study, All notes, background, phone). Each topic converted once (`lv: 2`, old level in `lv1Indent`); 0 differences found (Transport shape + 1000 random topics, Study pixel-identical). No more guessing who owns what: a note sits under the nearest note above that's further out. Fixes #19-style "arrow didn't visibly move" and the dashed line not following ⇥.
25. **No 3-level limit** (20 is just a safety cap).

## Still open (not built)
- C: numbered lists that follow indents (1. → a. → i.).
- Drag-to-indent / horizontal edge bar instead of ⇤ ⇥.
- Different gap inside a level vs at an indent change.
- #17 above (parked).
- Bullets on the phone for deep points can differ in shape from the PC (▪ vs ◦).

## Settings that bring old indent behaviour back
`lnIndentAlone`, `lnIndentFollowLists`, `lnOldNoteLook`, `lnNoteGap`, `lnToolsSize` (all under Settings › Old ways).
