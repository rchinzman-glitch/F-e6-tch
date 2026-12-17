# UX review basis

What the UX reviewer checks against. These are prompts for judgment, not a pass/fail gate.

## Usability: Nielsen's 10 heuristics

[Nielsen's 10 usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) are the main lens. Tag each finding with the heuristic it breaks, for example "P2 (H1 visibility)".

| # | Heuristic | What it means in F-e6-tch |
|---|---|---|
| H1 | Visibility of system status | status bar, Jobs, queue and rate-limit state, loading and empty states, "N hidden" |
| H2 | Match with the real world | e621's own words (pool, set, favorite), "link" not "URL", no jargon like "distance" |
| H3 | User control and freedom | Undo, Cancel, Esc, "Allow saving again", a way back from every mode |
| H4 | Consistency and standards | the same word for the same thing across the UI, guide and README; OS-normal keys and dialogs |
| H5 | Error prevention | confirms before deleting or replacing, warnings before Compact and Replace everything, checks before votes |
| H6 | Recognition rather than recall | tooltips show the current keys, `?` cheat sheet, visible selection |
| H7 | Flexibility and efficiency | shortcuts, saved searches, History, multi-select |
| H8 | Minimal design | short notes, Settings sections, hints that don't pile up |
| H9 | Help users recover from errors | "Couldn't …: reason" plus what to do next, Try again buttons |
| H10 | Help and documentation | built-in Help, F1 to the right section, What's new |

## Accessibility: WCAG 2.2 AA

[WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA, in both themes and all three fonts. The areas that matter most for a desktop app:

- **Keyboard:** everything can be reached and used without a mouse, focus is always visible, there are no keyboard traps, and single-key shortcuts can be turned off or changed (2.1.4).
- **Contrast:** text 4.5:1, large text and icons 3:1, including dimmed (viewed) thumbnails and disabled-looking controls that still work.
- **Names and roles:** icon-only buttons have an accessible name, dialogs are labelled and trap focus while open, and toasts are announced (`role="status"`).
- **Resize and zoom:** text scale up to 150% doesn't clip or overlap.
- **Motion and time:** Slideshow and auto-hiding bars can be paused, and nothing depends on hover alone.

**Automated check:** [axe-core](https://github.com/dequelabs/axe-core) runs in the Playwright tests on the main screens and dialogs (grid, viewer, Reader, Settings, Library, Help, lock screen), in dark and light. The window's CSP blocks injected script tags, so load axe's source with `page.evaluate`. Fail on serious and critical violations, and list the rest. Automated tools catch only part of WCAG problems, so the keyboard and screen-reader checks above still need a person (or the reviewer) to look.

## Copy rules (already agreed)

- Errors start "Couldn't <verb>: …", not "X failed" or "Error:".
- Use contractions, present tense, and real plurals ("1 folder", "3 folders").
- Use "sign in", "link" (not "URL") and "hidden from guests".
- Each note says what happens, and what to do next if something went wrong.

## Severity

- **P1:** users get hurt or stuck: data loss, a dead end, or a WCAG A failure that blocks a task.
- **P2:** confusing or misleading, or a WCAG AA failure.
- **P3:** polish.
- **Decision:** defaults, naming and anything that changes behaviour go to the maintainer with a recommendation.

## How a round works

- **Diff round:** walk each changed screen as a first-time user, note which heuristics apply, check keyboard and contrast for anything new, and re-check open items.
- **Full review (each release or on request):** go through every heuristic across the whole app, run the axe check on every screen, and do one keyboard-only pass.
