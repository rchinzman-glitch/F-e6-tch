# Style and typing review basis

What the style reviewer checks against. These are prompts for judgment, not a pass/fail gate. There's no official style guide for Electron app code, so this repo's own conventions are the guide.

## Automated gate

- `npm run check`: ESLint (recommended rules plus `prefer-const`, `eqeqeq`, `no-unused-vars`, and Microsoft's SDL rules) and strict JSDoc type checking (`checkJs`, `strict`, `noUnusedLocals`, `noImplicitReturns`) for main, the window and the tests.
- `npm test` (end-to-end) and the Pester tests.
- CI runs all of these on every push and pull request. A round starts by confirming they pass.

## Conventions

**Types**
- Every exported function has JSDoc types. Shared shapes live in `types/model.d.ts`, and the window API is `E6Bridge` in `types/bridge.d.ts`, which preload is checked against.
- No `any`. Use `unknown` or `Record<string, unknown>` and narrow it.

**Shared helpers (use them, don't rewrite them)**
- Retries: `util.withRetry`. Waits: `util.sleep()`.
- JSON on disk: `writeJsonAtomic`, `readJsonFile` and `jsonStore()`. Anything written on a timer also has `flushSync()` for quit.
- Folder writes happen inside `withLock(folderLockKey(folder))`.
- Paths from settings or backups go through `isLocalPath`.
- User-facing errors use `errText(e)`. The wording follows the UX copy rules.
- Code used by both main and the window lives in one file (`blacklist.js`, `shortcuts.js`), never in two copies.

**Async and state**
- "Latest call wins" uses a generation counter, as `loadMore` and the Reader's `openGen` do.
- In-flight maps delete only their own promise.
- Progress is reported after the work is done, not before.
- Module state sits at the top of the file.

**Readability**
- Limits, timeouts and intervals are named constants.
- Add brackets when mixing `||`/`&&` with `?:`.
- Comments say why, and sit on the line they describe.
- The window builds elements with `h()` and `textContent`. `innerHTML` needs an SDL lint exception with a reason.

## Severity

- **Should fix:** a bug, race or data-loss risk, or a convention break that will cause one.
- **Small:** readability or consistency only.
- **Decision:** anything that changes behaviour people see goes to the maintainer.
