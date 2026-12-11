# Q-notes (formerly Lazy Notes) — instructions for Claude

The app's visible name is **Q-notes**; internal names (storage keys, sync format, repo, Render service) still say lazy-notes on purpose: don't rename them.

## Git: push to main
The owner's standing instruction: **after testing a change (in Chromium/Playwright), push it to `main`**, and also to the session's working branch. This is explicit, durable permission. No need to ask first, and no pull request unless asked.
- Untested or unfinished work (WIP) goes to the working branch only, never to `main`.
- If `main` has moved on, merge it in (no force-push), re-test, then push.

## Version number: bump it with every feature
The update notice (panel + Chrome notification) fires when `version` in `manifest.json` goes up, so **every new feature pushed to `main` bumps it** (4.1 → 4.2 → … → 4.10). Small fixes and roadmap/doc changes keep the number: the updater still brings them and Q-notes reloads quietly, with no notice. Say the new number in the commit message.

## Context
Full project context, style rules and history are in `docs/handoff-lazy-notes.md`. Read it before starting work.

## Roadmap
`docs/roadmap.md`: every change and idea by group (Notes-as-one-note, UX, UI, Reader, All notes, V3 online, Onboarding). Add new ideas there, each with its **Why** (the problem behind it), so another solution can be picked later. Not every report needs code: some just need a different habit or an explanation (mark 📘).

## Testers' usage reports
To analyse beta testers' usage reports, follow `docs/analyzing-reports.md` (Render database query or the owner-only `/api/reports` routes).

## Usage notes
`docs/usage-notes.md` records how the owner really uses the extension (from their notes, screenshots, recordings), the slips seen, whose they were, and what changed because of them. Read it before changing behaviour that looks odd, and **add an entry** whenever the owner shares real notes or reports a slip.

## How the owner phrases decisions ("perhaps …")
The owner starts almost every request with "perhaps". Treat it as "this is my idea, but":
- **If a better way already exists** (an existing feature, shortcut or setting that does it), say so first, briefly, before or alongside building it.
- **If the request would undo something they asked for earlier** (a benefit they gave themselves: a shortcut, a default, a removed annoyance), **alert them** and name what would be lost; prefer a setting/switch over silently reverting (see the "make it togglable" rule in the handoff).

## Show, don't just tell (UX)
For anything UX: when the owner's request is unclear, clarify with images (mockups/screenshots, labelled "Image 1 / Image 2"). Even when it's clear, prefer showing before/after screenshots so they can see what changed.

## Reports = notes, not builds
When the owner sends screenshots/observations, **only note them** (roadmap: usage observation 📘 or future idea 💡, with Why). Don't build anything unless they explicitly ask.

## Never misplace the owner's notes
"please i dont want any thing of mine gettin misplaced": any change to layout, nesting, order or rendering must never move, reorder, merge, drop or re-indent saved notes without the owner doing it. Test with real-shaped data before pushing.

## Code word
Active code word: **Scholar**. Start every reply with "Scholar".
