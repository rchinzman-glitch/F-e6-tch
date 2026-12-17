# Security review basis

What the security reviewer checks against. These are prompts for judgment, not a pass/fail gate.

## Standard: DASVS 1.0.0

The [Desktop Application Security Verification Standard](https://github.com/afine-com/dasvs) (AFINE, November 2025, CC BY-SA 4.0) is the reference. Cite requirement IDs in findings, for example "B1 (DASVS 4.2.1)". Don't copy its text into this repo.

**Target level:** Level 1 throughout. Go to Level 2 for the chapters where this app holds something worth protecting:

| Chapter | Level | Where it applies in F-e6-tch |
|---|---|---|
| V1 Architecture and Design | 1 | window/main split, `trustedSender`, sandbox and fuses |
| V2 Authentication | 1 | PIN lock, Forgot PIN, e621 API key sign-in |
| V3 Access Control | 1 | which IPC calls work while locked |
| V4 Data Protection | **2** | API key (safeStorage or keyring), settings.json, backups, `pending-credentials.json` |
| V5 Communication | **2** for V5.2 (IPC), 1 otherwise | IPC from the window, e621 API, Fluffle, IQDB and web lookups (public addresses only) |
| V6 Input Validation | 1 | settings `clean()`/`normalize()`, tag and search parsing, IPC arguments |
| V7 File Operations | **2** | shared library folders, `_posts.json`, `_archive.json`, 7-Zip and djxl, CBZ, backups |
| V8 Hardware | n/a | none used |
| V9 Logging | 1 | what gets logged, and that keys never are |
| V10 Installation and Update | **2** | NSIS installer, .deb, `stage-tools.ps1`, SHA256SUMS, signing |
| V11 Self-Protection | 1 | Electron fuses, asar integrity, devtools in packaged builds |
| V12 UI Security and Privacy | 1 | lock screen, content protection, Fluffle consent |

The PowerShell module (`E621.psm1` and the wrapper scripts) is reviewed under V4, V5, V6, V7 and V10.

## Automated checks

- `npm run lint` includes Microsoft's [`@microsoft/eslint-plugin-sdl`](https://www.npmjs.com/package/@microsoft/eslint-plugin-sdl) with its `common`, `node` and `electron` configs: no `eval`, no `innerHTML`/`document.write`, no insecure URLs, no `postMessage('*')`, no unsafe `Buffer` allocation, no deprecated Node APIs, no `nodeIntegration`.
- `npm audit --omit=dev` for shipped dependencies, plus a note on dev-only advisories.
- `npm test`: the security tests (path traversal, `isPublic`, verify-before-delete) must cover the hard case, not only the easy one.

## How a round works

- **Diff round:** list which chapters above the change touches, then check those requirements. Re-check every open finding ID.
- **Full review (each release or on request):** walk every chapter at its target level and keep a status table: met, partly met (with finding ID), or n/a.
- **Severity:**
  - **High:** a remote party, a shared file, backup or link can run code, read the key or lose user data, without unusual action by the user.
  - **Medium:** needs local access or an unlikely condition, or removes one layer of a defense.
  - **Low:** hardening and defense in depth.
- **Decisions:** anything that trades security against convenience (like Forgot PIN) goes to the maintainer with options and a recommendation.
