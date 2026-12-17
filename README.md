# F-e6-tch

Tools for browsing and keeping posts from e621:

- **F-e6-tch** (`app\`): an app for Windows and Linux (including Chromebooks) to browse e621, filter with on/exclude tags, save posts to your own folders, find a picture's source, wander through related tags, and pack your saves into compact archives.
- **Get-E6** (`E621.psm1`): a PowerShell module that downloads every post by an artist, tag search, pool, set or someone's favorites.

Both use the same folder layout, so posts saved from either one sit side by side.

![F-e6-tch](docs/images/01-main.png)

## F-e6-tch app

### Install on Windows

Download `F-e6-tch-setup-<version>.exe` from the [Releases page](https://github.com/rchinzman-glitch/F-e6-tch/releases) and run it (or build it yourself, see below). It installs for your Windows account only, with no administrator prompt, adds a desktop shortcut, and brings everything it needs with it, including 7-Zip and the JPEG XL tools. A page in the installer walks you through getting an e621 API key. That's optional, but without one some posts are hidden.

### Check your download

Each release has a `SHA256SUMS.txt` listing the SHA-256 of every installer. To check one, compare it with the output of `Get-FileHash <file> -Algorithm SHA256` in PowerShell, or run `sha256sum -c SHA256SUMS.txt --ignore-missing` on Linux.

### Install on Linux (Debian, Ubuntu and similar)

There are two packages on the [Releases page](https://github.com/rchinzman-glitch/F-e6-tch/releases): `f-e6-tch_<version>_amd64.deb` for most PCs and `f-e6-tch_<version>_arm64.deb` for ARM machines. Download and install the one that matches yours with apt, which also pulls in 7-Zip and the JPEG XL tools:

```bash
sudo apt install ./f-e6-tch_0.7.0_amd64.deb
```

Then start **F-e6-tch** from your app menu, or run `f-e6-tch`. The app asks for your API key on first start. If your desktop has a keyring (GNOME Keyring or KWallet), the key is stored encrypted there. Otherwise it's kept in `~/.config/F-e6-tch/settings.json`, which only your user can read. Settings tells you which. Saves default to `~/Documents/F-e6-tch/<Category>`.

If you had the older `e6-desktop` package, this one replaces it, and your settings move across on first start.

The package needs `7zip` (Debian 12, Ubuntu 22.04 and later). The older `p7zip-full` isn't used, because its last release (16.02) has known security holes. If `libjxl-tools` isn't available, Compact still works but leaves JPEGs as they are.

### Install on a Chromebook

1. Turn on Linux: **Settings → About ChromeOS → Developers → Linux development environment → Set up**.
2. Check which package you need. In the Terminal app, run `dpkg --print-architecture`: `amd64` means Intel or AMD, `arm64` means ARM.
3. Download that `.deb` from the [Releases page](https://github.com/rchinzman-glitch/F-e6-tch/releases) and copy it into **Linux files** in the Files app.
4. In the Terminal app, run:

   ```bash
   sudo apt update
   sudo apt install ./f-e6-tch_0.7.0_arm64.deb
   ```

5. Start **F-e6-tch** from the launcher, under **Linux apps**.

To save posts somewhere outside Linux, such as your Downloads folder, right-click it in the Files app and choose **Share with Linux**. Then pick it in Settings; shared folders appear under `/mnt/chromeos/MyFiles/`.

The full walkthrough, with screenshots, is in the **[user guide](docs/USER_GUIDE.md)**.

### What it does

| Feature | In short |
|---|---|
| Post grid | Newest posts when nothing is selected; scroll for more; badges for rating, score, video, saved |
| Tag sidebar | Every tag on screen by type; click to cycle **on → exclude → off**; autocomplete |
| Lookups | Artist, full tag search, Pool (reading order), Set, Favorites, start from a post |
| Grouping | Group what's on screen by pool, artist, character, copyright, species or rating |
| Save offline | Save one post or a selection into Artist / Tag / Pool / Favorites / Set folders, MD5-checked, tags in `_posts.json` |
| Blacklist | Empty until you fill it in; e621 syntax |
| Jobs | Saves, auto-saves and Compact in one list: progress, speed, time left, Cancel, Move up, Retry failed; downloads run one at a time |
| Library | Browse what you've saved, offline, including archived posts |
| Library stats | Totals, biggest folders, Compact savings, and charts of your most saved artists, species, characters and tags; click a bar to filter |
| Tidy up | Find duplicates and free the space; check e621 for deleted posts and larger versions and replace them; Remove posts so nothing fetches them again |
| Check and repair | Find missing, damaged and unlisted files and archive problems offline; download them again, fix `_posts.json`, save a report |
| Reader | Read a pool full-window: fit page, fit width or one long scroll, right to left, remembers your page; saved pools read offline |
| Translation notes | Note boxes over the picture in the viewer and the Reader (N toggles); saved with the post for offline reading |
| Export as CBZ | A saved pool, the Reader's pool, a selection or any folder as a comic archive, pages unchanged, with ComicInfo.xml |
| Saved searches | Name and keep a search (tags, ratings, grouping, pool or set), history of the last 50, Ctrl+Z / Ctrl+Y for the search, export and import |
| "Any of" tags | Shift+click (or `~tag`) for posts with at least one of several tags; the app counts tags against e621's limit of 40 |
| Smarter tag entry | Aliases switch to their tag, typos get a red underline and "Did you mean" suggestions, hover shows each tag's post count and type |
| Viewed posts | Posts you've looked at are dimmed (or hidden, or shown as usual) in the grid; forgotten after 30 days by default |
| Hover zoom | A larger picture when the mouse rests on a thumbnail (or Z) |
| Favorite and vote | ♥ ▲ ▼ on thumbnails and in the viewer, on your e621 account (signed in) |
| Backup and restore | One file with your settings, follows, saved searches and lists; Merge or Replace, with Undo; optional weekly backups |
| Slideshow | The selection or the grid, full-window; interval, shuffle, loop; videos play through |
| PIN lock | Asks for a PIN at start and after you're away; Ctrl+Shift+L locks at once (hides the app, doesn't encrypt files) |
| Following | Follow an artist, search, pool, set or favorites; checked every few hours (one request each); new posts badged; optional auto-save per follow |
| Artist info | Other names, group, links and post count from the artist's e621 page, above artist searches and artist folders and from the viewer; Do Not Post notice |
| Browse mode | Start from a post or tags; shows posts with any tag in the mix; every N posts add a related tag; **drift** sets how far afield it goes |
| Reverse search | Drop a picture or video (from your files or straight from a browser), or paste a link: exact match by MD5, else e621's IQDB similar-image search, plus Fluffle (other art sites; off until you turn it on). e621 links are looked up without downloading |
| Compact | JPEG → lossless JPEG XL (~15% smaller, rebuilt and checked byte for byte), 7-Zip max compression (videos don't shrink), `_archive.json` listing contents with tags and post info |
| Keyboard | Arrow keys move through the grid, Enter opens, Space selects, S saves; ? lists every shortcut; change any of them in Settings |
| Appearance | Dark by default, or light, or the same as your system; Cascadia Code, Atkinson Hyperlegible or the dyslexia-friendly OpenDyslexic; text size 90% to 150% |
| Help | The user guide is built in (Help button or F1), with its screenshots, and reads offline |
| Gentle on e621 | One request a second, retries with backoff, descriptive User-Agent, 24-hour local cache |

### Run from source

Needs Node.js 20 or later.

```powershell
cd app
npm install
npm start
```

Or double-click `app\Start F-e6-tch.cmd`, which installs dependencies on first run. Started from this folder, the app saves into the `Artist`, `Tag`, `Pool`, `Favorites` and `Set` folders next to it by default.

### Checks and tests

`npm run check` runs the linter (with Microsoft's SDL security rules) and the type checks. `npm test` runs the unit tests (plain Node, in `app/test/unit`), then the end-to-end tests: each starts the app against a mocked e621 (nothing goes to the real site) and works in a folder under the system's temp folder, removed when it passes. `npm test -- unit` runs only the unit tests, and `npm test -- lock tidy` only the end-to-end tests whose names start that way.

The `a11y` test runs [axe-core](https://github.com/dequelabs/axe-core) on the main screens and dialogs in both themes and fails on serious or critical accessibility problems. What reviewers check against is in [docs/review](docs/review/).

The PowerShell module has its own tests, with e621 mocked too. They need Pester 5 or later (`Install-Module Pester -Scope CurrentUser`); from the repository folder:

```powershell
Invoke-Pester -Path tests
```

### Build the installer

```powershell
cd app
npm run dist
```

Linux packages are built on Linux (WSL works) with `npm run dist:linux`, which makes `app/dist/f-e6-tch_<version>_amd64.deb` and `_arm64.deb`. They don't bundle 7-Zip or libjxl; the packages depend on the distribution's own.

`npm run dist` runs `scripts\stage-tools.ps1` first. That copies 7-Zip and libjxl (`cjxl`/`djxl`) into `app\tools` (installing them with winget if they're missing), then builds `app\dist\F-e6-tch-setup-<version>.exe` with electron-builder.

### Planned

- **Decompress + deconvert**: one click per folder to extract the archives, turn `.jxl` files back into the original JPEGs (checked against their MD5), and restore the loose files.

## Get-E6 (PowerShell)

Needs PowerShell 7.

```powershell
Import-Module .\E621.psm1
Get-E6 -Artist srvn
Get-E6 -Tag 'otter rating:s -comic' -Name 'otters safe'
Get-E6 -Pool 12345
Get-E6 -Favorites your_username
Get-E6 -Set https://e621.net/post_sets/12345
```

`-Tag` downloads stop at 5000 posts by default, so a broad search can't run away; raise it with `-MaxPosts 20000`, or `-MaxPosts 0` for no limit. Artists, pools, sets and favorites have no limit.

Posts you removed in the app are skipped: Get-E6 reads the app's `record.json` (`%APPDATA%\F-e6-tch\record.json`, or `~/.config/F-e6-tch/record.json` on Linux) and logs "skipped (removed in F-e6-tch)". Point it elsewhere with `-RecordPath`, or pass `-RecordPath ''` to skip nothing.

Or use the wrapper in each folder, for example `.\Artist\Get-E621Artist.ps1 srvn`. Credentials come from the `E621_USERNAME` / `E621_API_KEY` environment variables (best, since the key stays out of your command history), or from `-Username` with `-ApiKey (Read-Host 'API key' -AsSecureString)`. A plain-text `-ApiKey` still works, with a warning. Downloads give up on a request after `-TimeoutSec` seconds (60; ten times that for a file). Don't run the module and the app on the same folder at the same time, since both rewrite its `_posts.json`. Run `Get-Help Get-E6 -Full` for every option.

## Folder layout

```
F-e6-tch\
  Artist\<artist>\<postid>.<ext>
  Tag\<search>\<postid>.<ext>
  Pool\<id> - <name>\001_<postid>.<ext>
  Favorites\<user>\<postid>.<ext>
  Set\<set>\<postid>.<ext>
```

Each folder has a `_posts.json` with the posts' tags and details. After Compact, a folder holds `archive-NNN.7z` and `_archive.json` instead of the loose files. Downloaded media and these folders are kept out of git by `.gitignore`.

## Repository layout

```
E621.psm1                 PowerShell downloader module
Artist\ Tag\ Pool\ ...    Download folders, each with its Get-E621*.ps1 wrapper
app\                      F-e6-tch app (Electron)
  main\                   API client, cache, saving, compact, 7-Zip and JPEG XL
  renderer\               the window: grid, sidebar, viewer, dialogs, browse mode
  build\                  installer icon and NSIS page
  scripts\                tool staging for the installer
docs\                     user guide and screenshots
```

## License

Copyright (C) 2026 the F-e6-tch contributors.

F-e6-tch and Get-E6 are free software under the **GNU General Public License v3.0 or later** (`LICENSE`): you may use, change and share them, and anything you distribute that's built from them must carry this license and its attribution forward.

The installer bundles Electron (MIT), small zip libraries (MIT), 7-Zip (LGPL with the unRAR restriction) and the libjxl tools (BSD-3-Clause), each under its own license. All of them are listed, with full license texts, in `THIRD_PARTY_NOTICES.md`, which is installed alongside the app.

Art and other content from e621 isn't covered by this license; it stays under its artists' rights.
