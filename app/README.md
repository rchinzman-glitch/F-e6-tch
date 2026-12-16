# e6 desktop

A desktop client for e621, built with Electron (Node.js back end, Chromium UI).

Start it with `Start e6 desktop.cmd` (the first run installs dependencies), or `npm install` then `npm start` in this folder.

- **Grid**: newest posts when nothing is selected; infinite scroll; click to open, Ctrl/Shift-click or the corner circle to select.
- **Sidebar tags**: click cycles on → exclude → off (right-click excludes). Ratings filter. Type to add tags with autocomplete.
- **Lookups**: Artist, Tags, Pool (reading order), Set, Favorites, Post (start from a URL or ID).
- **Group** by pool, artist, character, copyright, species or rating.
- **Save selected** copies posts into the offline folders (default: this repo's Artist / Tag / Pool / Favorites / Set), named like Get-E6 does (`<id>.<ext>`, pools `001_<id>.<ext>`), MD5-checked, with `_posts.json` merged.
- **Blacklist** (Settings) starts empty; e621 syntax, one rule per line.
- **Reverse search**: exact MD5 match first, then e621's IQDB (videos use a frame).
- **Browse mode**: from a post or starter tags, shows posts matching any pool tag and adds one related tag every N posts. Drift picks tags further from the current set.
- **Compact**: packs each saved folder into `archive-NNN.7z` with 7-Zip (LZMA2, maximum; falls back to `.zip` if 7-Zip isn't installed), verifies every file, writes `_archive.json` (archive contents, tags by category, post info), then removes the loose files. Compacted posts stay viewable in Library. Media is already compressed, so expect about 3% off JPEGs, 2% off PNGs, nothing off video.
- **API use**: one queue, at least 1 s between calls (configurable, minimum 0.5 s), IQDB 4 s apart, retries with backoff on 429/5xx, a descriptive User-Agent, and a local cache that never keeps anything longer than 24 h.

Credentials: Settings, or the `E621_USERNAME` / `E621_API_KEY` environment variables the PowerShell module uses. The key is stored encrypted (Windows DPAPI) in `%APPDATA%\e6-desktop\settings.json`.
