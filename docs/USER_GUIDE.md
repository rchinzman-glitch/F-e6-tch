# F-e6-tch: user guide

F-e6-tch is an app for Windows and Linux (including Chromebooks) for browsing e621, saving posts to your own folders, and keeping those saves compact. This guide walks through each part of the window. All screenshots were taken with only the Safe rating switched on.

This guide also comes with the app: click **Help** at the top right, or press <kbd>F1</kbd>. It opens without the internet. Pressed in a window such as Settings, <kbd>F1</kbd> opens the guide at that window's section, and the window comes back, as you left it, when you close the guide. **Find a section** lists the sections that mention every word you type.

After an update, a **What's new** window shows once with what changed; its **Show me** buttons open this guide at the right section. Tick **Don't show this after updates** to stop it. **What's new** at the bottom of Help shows it again.

- [Your first five minutes](#your-first-five-minutes)
- [Installing](#installing)
- [Connecting your e621 account](#connecting-your-e621-account)
- [The main window](#the-main-window)
- [Tags: on, exclude, any of, off](#tags-on-exclude-any-of-off)
  - [Typing tags](#typing-tags)
- [Viewing a post](#viewing-a-post)
  - [Hover zoom](#hover-zoom)
  - [Favorite and vote](#favorite-and-vote)
  - [Slideshow](#slideshow)
  - [Viewed posts](#viewed-posts)
  - [Translation notes](#translation-notes)
- [Grouping](#grouping)
- [Saved searches and history](#saved-searches-and-history)
- [Artist, Tags, Pool, Set, Favorites, Post](#artist-tags-pool-set-favorites-post)
  - [Artist info](#artist-info)
- [Saving posts offline](#saving-posts-offline)
  - [Jobs](#jobs)
- [Library](#library)
  - [Library stats](#library-stats)
  - [Removing posts](#removing-posts)
  - [Tidy up](#tidy-up)
    - [Check and repair](#check-and-repair)
- [Following](#following)
- [Reading a pool](#reading-a-pool)
  - [Export as CBZ](#export-as-cbz)
- [Browse mode](#browse-mode)
- [Reverse search](#reverse-search)
  - [Fluffle (optional)](#fluffle-optional)
- [Compact](#compact)
  - [Getting files back](#getting-files-back)
- [Keyboard](#keyboard)
- [Settings and blacklist](#settings-and-blacklist)
  - [Backup and restore](#backup-and-restore)
  - [PIN lock](#pin-lock)
- [How the app treats e621's servers](#how-the-app-treats-e621s-servers)
- [Where things are stored](#where-things-are-stored)
- [Questions](#questions)
- [Troubleshooting](#troubleshooting)

## Your first five minutes

1. Type a tag in the box at the top of the left sidebar, such as `wolf`, and press <kbd>Enter</kbd>.
2. Click a thumbnail to view the post. <kbd>←</kbd> and <kbd>→</kbd> move between posts; <kbd>Esc</kbd> goes back to the grid.
3. <kbd>Ctrl</kbd>+click a few thumbnails to select them, then click **Save selected** to keep them in a folder on your computer.
4. Click **Library** to see what you've saved. It works without the internet.
5. Press <kbd>F1</kbd> any time, in any window, to open this guide at the part you need.

## Installing

Download `F-e6-tch-setup-<version>.exe` from the [Releases page](https://github.com/rchinzman-glitch/F-e6-tch/releases) and run it. The installer:

- installs for your Windows account only, under `%LOCALAPPDATA%\Programs\F-e6-tch`, and never asks for administrator rights;
- adds a desktop shortcut and a Start menu entry;
- brings everything it needs with it: the app itself, 7-Zip, and the JPEG XL tools used by Compact. You don't need to install Node.js, 7-Zip or anything else;
- includes a page that walks you through getting an e621 API key (see below).

To remove it, use **Settings → Apps → Installed apps → F-e6-tch → Uninstall**. Your settings and your saved posts are left alone.

On Linux or a Chromebook, install the `.deb` package instead. The steps are in the [README](../README.md#install-on-linux-debian-ubuntu-and-similar). Everything below works the same there.

The installer isn't code-signed, so Windows SmartScreen may say it "protected your PC". Choose **More info → Run anyway**.

## Connecting your e621 account

You don't need an account to use the app. Without one, e621 hides some posts from guests, and you can't see private favorites. To connect:

1. Sign in on e621 and open your account page (the installer and the app both have an **Open e621** button for this).
2. Choose **Manage API Access**, in the sidebar or under Settings.
3. Click **Create** if you don't have a key yet, then copy it.
4. Enter your username and paste the key, either in the installer's **Connect your e621 account** page or in the app.

If you skipped the installer page, the app asks once on first start:

![First-start walkthrough for the API key](images/11-welcome.png)

You can change or remove the key at any time in **Settings**. It's stored encrypted for your Windows account only.

## The main window

![Main window](images/01-main.png)

- **Top bar**: the current view (here "Latest posts"), the lookup buttons, **Reverse search**, **Browse mode**, **Library**, **Compact**, **Settings** and **Help**. Click the **F-e6-tch** logo to go back to the newest posts. In a narrow window the top bar shows only icons; rest the mouse on one to see what it does.
- **Left sidebar**: add tags, choose ratings, and see every tag in the posts on screen, grouped by type (artist, copyright, character, species, general, meta) with how many posts on screen carry it.
- **Toolbar**: the exact search sent to e621, the **Group** buttons, **Show blacklisted**, a thumbnail size slider, and selection buttons.
- **Grid**: with nothing selected it shows the most recent posts. Scroll down to load more. Badges show the rating (S/Q/E), score, video length, GIF, and **saved** for posts you already have offline.
- **Status bar**: whether the app is talking to e621 right now, how many posts are loaded or hidden by the blacklist, how many posts your library holds, and whether you're signed in.

## Tags: on, exclude, any of, off

![Tags switched on and excluded](images/02-tag-states.png)

Click a tag to move it along:

- **on** (green **+**): posts must have this tag;
- **exclude** (red **−**, struck through): posts must not have it;
- **off**: removed from the search.

There's a fourth state, **any of** (blue **~**): posts need at least one of your ~ tags. Shift+click a tag for it, use the **~** button next to a tag in the viewer, or type `~wolf`. `~wolf ~fox` finds posts with wolf, fox or both; a single ~ tag on its own works like a normal tag. With other tags, posts need every + tag, none of the − tags, and at least one ~ tag: `canine` on plus `~forest ~snow` finds canines in the forest or the snow. In Library and pools the app applies it itself; Browse mode sets ~ tags aside, since it mixes tags its own way.

Right-click a tag to exclude it straight away. Tags you've switched on, excluded or put in "any of" are listed under **Active tags**, with **Clear** to reset. Type in **Add a tag…** to add one: suggestions appear after three letters, starting with `-` adds it as excluded and `~` as "any of". The **Tags** lookup takes the same `-` and `~`, and shows your current tags that way.

e621 takes at most 40 tags in a search (`rating:s` doesn't count; other ratings, `order:` and ~ tags do). The sidebar counts once you're close, and past 40 the app says how many to remove instead of sending a search e621 would refuse. **Filter tags in view…** narrows the sidebar list.

### Typing tags

The app checks the tags you type (in **Add a tag…** or the **Tags** lookup):

- **Aliases** switch to the tag they stand for: type `wolfy` and you get `wolf`, with a note saying so for a few seconds. To keep what you typed, tick **Keep the name I type when it's an alias** in Settings → Typing tags (e621 searches it as the same tag either way).
- **Tags with no posts** get a red wavy underline and "No posts with this tag", usually a typo. Up to five **Did you mean** suggestions appear under it; click one to swap it in.
- **Invalid tags**, ones e621 marks to be fixed, get an orange underline.
- **Hovering** an active tag shows how many posts it has on e621 and its type.
- Saving a search or following one with red tags asks first: "N tags have no posts. Save anyway?"

Metatags such as `order:score` or `score:>100` and wildcards such as `wolf*` aren't checked. The lookups are cached for a day, and offline the tags simply go in as typed.

## Viewing a post

![Post viewer](images/03-viewer.png)

Click a thumbnail to open it. Images show at a reduced size first; click the picture for the original. Videos play with controls (autoplay and mute are in Settings).

The side panel shows the post's details, pools, parent and child posts, sources and description, then its tags by type. Click a tag name to search for just that tag, or hover and use **+** / **−** to add it to the current search.

Buttons: **‹ ›** step through posts (or use the arrow keys), **Select** (Space), **Save** (S), **Browse from here**, **Open on e621**, **✕** (Esc). The tag list's **~** adds a tag as "any of".

### Hover zoom

Rest the mouse on a thumbnail for a moment and a larger picture appears beside it, up to about 60% of the window. Videos show their still with ▶. It goes when you move away, scroll or press Esc. With the keyboard, press **Z** on the post in focus (again to close). Posts your blacklist hides are never zoomed. Change the delay, or turn it off, in **Settings → Thumbnails**.

### Favorite and vote

When you're signed in (username and API key in Settings), thumbnails show **♥ ▲ ▼** when you point at them (only **♥** on the smallest thumbnails, so a vote isn't cast by a slip), and the viewer has **♡ Favorite**, **▲**, the score and **▼**. Keys in the viewer: **F** favorite, **+** vote up, **−** vote down.

These change your e621 account straight away, as they would on the site: the favorite is added to (or removed from) your favorites, and the vote counts on the post. Voting the same way again takes your vote back. The button changes at once and goes back if e621 says no; "Check your API key in Settings" means e621 didn't accept your key. A change still on its way has to finish before you can change that post again. Favorites lists you opened earlier are fetched again after a change, so they're up to date.

### Slideshow

**▶ Slideshow** above the grid (or **P**) shows the selected posts full-window when two or more are selected. Otherwise it plays every post shown, starting from the selected one if there is one, and loads the next page of results when it gets to the end. **▶** in the viewer starts from that post. Blacklisted posts and Flash are skipped. **⛶** in the bar makes it full screen.

Pictures stay 6 seconds by default (2 to 60; choose in the slideshow's bar). GIFs stay at least their length when e621 gives it. Videos play to the end, at most a minute. **Shuffle** and **Loop** are in the bar too, and the app remembers all three. Move the mouse to show the bar.

Keys: **Space** pause or play, **← →** previous and next (going round the ends only with Loop on), **S** save this post, **F** favorite it (signed in), **Esc** close. Each post shown counts as viewed. The next picture loads while this one shows, so saved and already-seen posts play offline.

### Viewed posts

A post you look at for a second or more, in the viewer or the Reader, counts as viewed. The **Viewed** menu above the grid chooses what happens to viewed posts everywhere, Library included:

- **Dim** (the default): their thumbnails are faded, and full again when you point at them;
- **Hide**: they're left out of the grid, and the status bar says how many (`· 12 viewed, hidden`; click it to dim them instead). Posts you view while in Hide stay, faded, until you leave that view, so the grid doesn't jump. When a page is all viewed the next one loads, as it would when you scroll; after three such pages in a row the app stops and asks (**Load more**), so a search you've mostly seen isn't fetched end to end;
- **Show**: as before.

The Reader always shows every page of a pool, viewed or not, and a pool's grid dims viewed pages instead of hiding them, so the pages stay in order.

The app remembers viewed posts for 30 days. Change that, forget them all (with Undo), or stop keeping the list at all, in **Settings → Viewed posts** (0 days means never forget). It keeps at most the latest 100,000. The first time a post is faded, a note says why, with **Turn off**.

### Translation notes

Posts with translation notes show boxes over the picture, in the viewer and in the Reader. Hover a box (or Tab to it) to read its text. **Notes (n)** in the viewer's details, and in the Reader's bar, shows how many there are; click it or press **N** to hide or show them (the app remembers which). Thumbnails and the slideshow never show notes. A spoiler in a note shows when you hover or Tab to it.

Notes are only asked for posts e621 marks as having them, at a low priority, and kept a day; the Reader asks for the pages around the one you're on ahead of time. When you save a post its notes go into the folder's `_posts.json`, so they show offline too, and **Compact** copies them into `_archive.json`. Bold, italics, underline, strike-through and spoilers in a note show as such; anything else is shown as plain text.

## Grouping

![Posts grouped by artist](images/04-grouped.png)

The **Group** buttons sort what's on screen into sections by **Pool**, **Artist**, **Character**, **Copyright**, **Species** or **Rating**. Click the button again to turn grouping off. Each section has **Select** to pick all of its posts and **Search** (or **Open pool**) to jump to it.

e621 doesn't say which tags are artists, characters and so on when it sends posts, so the first time you group by those, the app looks the tags up. For a few seconds some posts sit under "(looking up tags…)". The answers are remembered for a day.

## Saved searches and history

**Save search** (next to Active tags, or "This search" for a pool, set, favorites or library folder) keeps the whole search under a name: where it starts, the tags on, excluded and "any of", the ratings and the grouping. Saved searches are listed at the top of the sidebar; click one to run it again. Hover one for ☆ (open it and follow it; ★ means you already follow it), ↑ ↓ (move it), ✎ (rename) and × (delete, with Undo). You can also drag them into the order you like, or press Alt+↑ / Alt+↓ on one. Names are 1 to 60 characters and can't repeat; you can keep up to 200.

**History ▾** in the toolbar lists your last 50 searches, newest first. Tag clicks in a row count as one search.

**Ctrl+Z** steps the search back (a tag, a rating, the grouping) and **Ctrl+Y** or **Ctrl+Shift+Z** steps forward again, up to 100 steps. In a text box they undo your typing instead. The undo steps last until you close the app; History keeps your last 50 between runs, and Clear history can be undone from its message.

**Settings → Saved searches** exports them to a JSON file and imports one (from this app on another computer, say). Imported searches are checked like everything else in Settings; one with a name you already use gets a number, and anything that isn't valid is skipped and counted. None of this uses the network.

## Artist, Tags, Pool, Set, Favorites, Post

![Pool lookup](images/05a-pool-dialog.png)

Each lookup button opens a small window:

- **Artist**: an artist's posts. Tick **Keep the current tags as well** to combine it with your current search.
- **Tags**: type a whole e621 search, including things like `order:score`, `score:>100` or `~a ~b` (either tag). Each word becomes a tag in the sidebar.
- **Pool**: a pool ID, its URL, or part of its name. Pools open in reading order, and the sidebar tags then filter within the pool.
- **Set**: a set's ID, URL or short name.
- **Favorites**: anyone's favorites (yours by default when you're signed in).
- **Post**: a post URL or ID. The post opens, and the grid lists posts from that one back in time.

### Artist info

When the grid shows one artist (a search for just an artist tag, or an artist folder in **Library**), a panel above it shows the artist's e621 page: other names, group, how many posts e621 has, and their links (sites they post on, active ones first, named by site; links no longer active are crossed out; two links on one site show the account too). Links open in your browser. **Follow**, **Search** (from Library) and **Open on e621** are there too, and ✕ hides the panel for that artist (**Show it** brings it back). In the viewer, the **ⓘ** next to an artist tag shows the same in a small window (Esc closes it).

If the artist asked not to have their work posted on e621 (their posts carry `avoid_posting` or `conditional_dnp`), a notice says so and links e621's Avoid Posting list. An artist with no page on e621 says *No artist page on e621*.

Artist pages are asked for at the lowest priority. The app uses a saved copy for a day before asking again, and keeps the last 2000 in `artists.json`, so Library's artist folders show them offline.

## Saving posts offline

![Four pool pages selected](images/05b-pool-selected.png)

![The save window](images/06a-save-dialog.png)

![Saved](images/06b-save-done.png)

Select posts with **Ctrl+click**, **Shift+click** for a range, or the circle in a thumbnail's corner. **Select all** takes everything on screen, and each group has its own **Select** button. Then click **Save selected**.


Choose where the posts go:

- **Into one folder**: pick the category (Artist, Tag, Pool, Favorites, Set) and a folder name. The app suggests one from what you're looking at, such as the pool's name or the artist.
- **Sort into artist folders**: each post goes to `Artist\<its artist>`.

Files are named the same way as the PowerShell downloader: `<post id>.<ext>`, and pool pages as `001_<post id>.<ext>` in reading order. Each file is checked against e621's MD5 before it's kept. The tags and post details are merged into the folder's `_posts.json`. Posts already in the folder are skipped. **Run in background** closes the window while saving carries on, with progress in the status bar.


### Jobs

Saves, auto-saves from Following and Compact run as jobs. **Jobs (n)** at the right of the status bar opens the list, with a progress bar, a count, the speed and the time left for each.

- Jobs that download wait their turn and run one at a time, so several saves never compete for e621. Compact works on your disk, so it can run alongside one save.
- **Run in background** in the Save and Compact dialogs just closes the dialog; the job carries on in the list.
- **Cancel** stops a running job after the file it's on, and keeps the folder tidy: `_posts.json` lists only what was actually saved. A waiting job is dropped without starting.
- **Move up** puts a waiting job ahead of the one before it.
- Failed posts are listed with the reason; click a post number to open it. **Retry failed** tries only those again, as a new job.
- **Clear finished** tidies the list. Jobs aren't kept after the app closes, and closing the app while one runs asks first.

## Library

![Choosing a Library folder](images/08a-library-dialog.png)

![A saved pool in Library](images/08b-library.png)

**Library** shows what you've saved, without needing the internet, either everything or one folder at a time. Two things in it do go online when they can: an artist folder's **Artist info** panel, and translation notes on posts saved before 0.3.0 (newer saves keep their notes). Both are asked for at a low priority, and offline the Library works the same, without them. The sidebar tags and ratings filter it. Posts packed by Compact show up here too, and open straight from their archive.

### Library stats

**Library → Stats** shows what you've saved, worked out offline from your folders. It's kept until the library changes (a save, a scan, Compact or a repair).

- **Totals**: saved posts (a post saved in two folders counts once), files, folders and space on disk, overall and per category.
- **Compact**: what Compact has saved so far, and about what it might still save: 15% of the JPEGs not yet compacted. That's an estimate; real savings vary by picture.
- **Biggest folders**: the 20 largest, with compacted ones marked. Click one to show it.
- **Charts**: the 20 most saved artists, species, characters, copyrights and general tags, the rating mix, file types, and files saved per month (by file date; compacted files by when they were compacted). Click a bar to show those posts in Library; clicking a rating shows only that rating (tick the others in the sidebar to undo).

Counts include posts your blacklist hides; the note at the top says how many. Tag kinds come from each folder's post details; for older saves without them, the app uses what it has already looked up, and the note at the bottom says how many tags were left out.

### Removing posts

To get rid of saved posts, select them and click **Remove** (next to Save selected), or use **Remove from library** in the viewer. After you confirm, every saved copy goes to the system trash (Recycle Bin), the post comes out of its folder's `_posts.json` (the last three versions are kept as `_posts.json.bak`, `.bak2` and `.bak3`), and the app remembers that you removed it:

- Following's auto-save never saves it again, and neither does Get-E6.
- Saving it by hand asks first: the Save dialog shows "N of these were removed before. Save them anyway", unticked.
- In the grid it carries a faint **removed** badge.

Copies inside compacted archives are never changed. A post that is also in an archive stays saved there; one that's only in an archive is just marked removed. A drive with no Recycle Bin (such as a network drive) is left alone, and the app says so: nothing is ever deleted for good.

**Settings → Saving** decides what happens when you save a post that's already in another folder: **copy it here too** (the default; copied from your disk, no download) or **skip it**.

### Tidy up

**Library → Tidy up…** has four tabs.

- **Duplicates** (offline) lists posts saved more than once: the same post in several folders, or the same file under different post ids. Each group shows its folders, sizes and the space you'd free. **Keep this one** moves the other loose copies to the trash. **Keep the first in each** does every group at once, keeping the copy in the first of Pool, Artist, Set, Favorites, Tag. You always confirm first, with the file count and size. Copies inside archives get a note and are never touched.
- **Better versions** asks e621 about everything you've saved when you click **Check**: about one request per 100 posts at the lowest priority, plus one pass for parents and children. Answers are kept for a day, and **Stop** stops after the current batch. It flags posts deleted on e621 ("you may hold the only copy"), and posts whose parent or child has at least 20% more pixels, shown side by side. **Replace** saves the better one into the folder shown (checked against its MD5, even if Settings say to skip posts saved elsewhere), then moves that copy of the old one to the trash; copies in other folders stay, and the message says where everything is. **Keep both** opens the other post so you can save it too, and **Ignore** stops suggesting it. Replace is off for posts inside archives.
- **Removed** lists the posts you removed, newest first. **Allow saving again** clears the record for one, so it can be saved again (its old file stays in the system trash; restore it from there if you want it back). The list shows the newest 1000. Better versions keeps its last result while the app is open.
- **Check and repair**: see below.

#### Check and repair

Pick **All folders** or one folder and click **Check**. The check works offline and changes nothing. It reads each folder's `_posts.json`, checks every saved file against the MD5 e621 gave for its post, and looks inside the folder's archives. Big libraries take a while (progress is under **Jobs**); **Stop** stops after the current file. While a folder is being checked, saves and Compact into that folder wait for it. Tick **Also test every archive** to unpack each archive and test it too, which is slower. Results are grouped:

- **Missing files**: posts in the folder's post list (`_posts.json`) with no file in the folder or its archives. **Download again** saves them into their folder. Posts you removed aren't counted as missing; a line under the summary says how many are still listed.
- **Damaged files**: files that aren't the file e621 has for the post (cut short, damaged, or another file under that name). **Download again** downloads each one under the same name, checks it, and only then moves the damaged one to the system trash.
- **Files with no post details**: media files the folder's post list doesn't have, so the app shows no tags or details for them. **Add their details** asks e621 for each post and adds it. A file that isn't its post's file is left out, and if e621 knows the file, the message says which post it really is.
- **Post list missing or unreadable**: a folder with no `_posts.json`, or one that can't be read. **Rebuild post list** asks e621 for every post in the folder (files and archives) and writes a new list. Posts e621 no longer has keep their old entry when the old list can still be read.
- **Files in use**: a `_posts.json` or `_archive.json` another program has open. Close it and check again.
- **Archive problems**: a listed archive that's gone, one that can't be read or lacks files, or an `archive-NNN` file that `_archive.json` doesn't list. These are only reported; the app never changes archives. To fix one, restore it from your own copy, or move it out of the folder, check again, and use **Download again** on the posts it held. If 7-Zip isn't found, set it in **Settings → Compact**.

Repairs use the network at the lowest priority and show under **Jobs**. Posts you removed are skipped, and posts deleted on e621 are reported (you may hold the only copy). Before `_posts.json` is rewritten, the old one is kept as `_posts.json.bak` (the last three are kept: `.bak`, `.bak2`, `.bak3`). If the old list can't be backed up, it's left as it is and the repair says so. One repair runs at a time, and the check runs again by itself afterwards. A report kept from earlier shows its time; check again before its repair buttons work. **Copy report** and **Save report…** give the results as text (they list your folder and file names).

## Following

Follow an artist, a search, a pool, a set or someone's favorites to hear about new posts without looking.

- Open what you want to follow, then click **☆ Follow** above the grid. Click **★ Following** to stop (the message that follows has **Undo**).
- A search is followed without its `order:` terms (such as `order:score`), because new posts are always checked newest first. An artist with a rating unticked is followed as a search.
- The **Following** button in the top bar lists everything you follow, with a count of new posts, when each was last checked, and an **×** to unfollow. You can follow up to 200 things.
- Click one to open it. Its new posts carry an orange **new** badge, and count as seen once you move on to something else.
- The status bar shows "N new in Following" while there are some; click it to open the list.
- The app checks 30 seconds after it starts and then every 4 hours while it's open (change it under **Settings → Following**). **Check now** checks straight away, leaving out anything checked in the last 10 minutes.
- Each follow costs one request, sent in the same queue as everything else, so 60 follows take about a minute. When more than 75 posts are new, it fetches up to 300 a round, oldest first. If e621 asks the app to slow down or is down, checking stops, everything pauses briefly, and the rest are checked next time (Check now waits 5 minutes).
- **Auto-save** (off unless you tick it, per follow) saves new posts as they're found into the matching save folder: Artist\<name>, Pool\<id> - <name> (numbered in reading order), Set\<name>, Favorites\<user> or Tag\<search>. Your blacklist still applies, and so do the ratings ticked under **Settings → Default ratings**. Up to 100 posts per follow are saved each round; the rest stay marked new. Saves show under **Jobs**. Nothing downloads for follows without auto-save.
- Sets and favorites are compared with the newest 75 posts in them, so a post added far down the list (an old post favorited, say) isn't spotted.

## Reading a pool

Pools (comics and series) have a **Read** button: in the Pool lookup, next to a pool's section when you group by Pool, on the toolbar while a pool is open, and next to saved pool folders in Library. In the viewer, **Read pool from here** starts at the post you're looking at.

The Reader fills the window with one page at a time. Turn pages with **←** and **→**, **Space** and **Page Down** (Shift+Space and Page Up go back), the mouse wheel, or a click on the right or left half of the page. The bar at the top shows the pool's name, the page number and a slider to jump anywhere; it hides after 2 seconds; move the mouse to show the bar again. **Esc** goes back to the grid. On a video page, Space plays and pauses it. Reading back up in Fit width lands at the bottom of the page before, and going past the last page says so.

- **Fit page** shows the whole page; **Fit width** fills the width and scrolls down a tall page; **Scroll** puts every page in one long strip. **M** switches between them.
- **Right to left** (or **R**) is for manga-style pools: ← and the left half then go forward. Each pool remembers its direction and fit.
- Videos play on their page. Pages your blacklist hides show blurred, with **Show anyway**.
- The app remembers where you stopped in each pool (the last 500). Opening it again offers **Continue from page X** or **Start over**. If you follow the pool, it opens at the first new page instead, and the pages you read stop counting as new.
- Online, the current page loads first, then the next two and the one before, never more than 3 at once. A saved pool folder reads from your disk with no internet, compacted ones included. If e621 can't be reached, a pool you've saved opens from the saved copy.

### Export as CBZ

A CBZ is a comic archive that comic readers (on a computer, phone or e-reader) open as a book. You can export:

- a saved pool: **CBZ** next to it in **Library**;
- the pool open in the Reader: **Export CBZ** in the Reader's bar;
- the selected posts: **Export CBZ** above the grid, in grid order (named after their pool when they all share one, otherwise after what is shown);
- any folder of pictures: **Folder to CBZ…** in **Library** (pages go in by file name, 2 before 10).

The dialog says how many pages there are, how many are saved and how many will be downloaded first (with about how much), and the file name it will suggest. To export everything shown, press **Select all**, then **Export CBZ**. Choose whether to include videos (most comic readers can't play them; Flash is always left out), then where to save it. A message says when it starts; it won't start without enough free space for the temp files and the CBZ. It suggests the pool's name in your Documents folder. Pages go in unchanged and in reading order, named 0001.jpg, 0002.png and so on, with a `ComicInfo.xml` that comic readers show: the title, the artists (as writer and penciller), characters, up to 100 tags, the pool's description and link, and an age rating from the strictest post (safe: Everyone, questionable: Mature 17+, explicit: Adults Only 18+). The first page is the cover.

Saved posts come from your folders. Pages in a compacted folder are unpacked into the temp folder, rebuilt from JPEG XL where needed, and checked against their MD5, so each page is exactly the original file; the temp files are removed after. Posts you haven't saved are downloaded. Progress shows under **Jobs**, and **Cancel** there stops the export and removes the unfinished file. The message at the end says what was left out and has **Show in folder**.

## Browse mode

Browse mode starts from a post or a few tags, then wanders outward. It shows posts that match any tag in its **tag mix** (not all of them), and every so often adds one related tag. Tags you switched on in the sidebar are set aside while it runs.

![Starting browse mode from a post](images/07a-browse-start.png)

Start it with **Browse mode** in the top bar (type starter tags) or **Browse from here** in the viewer (tick tags from that post; the specific ones are ticked for you). The settings are:

- **Add a tag every N posts**: how often the mix grows.
- **Drift** (0–100%): how far the new tag is from the current ones. Low drift picks tags that very often appear alongside your mix. High drift reaches for looser connections, and above 65% it hops through a second tag, so the mix wanders further.
- **Order**: random (the default), newest, or top score.
- **Keep at most N tags**: once the mix is full, the oldest added tag drops out. Above 50% drift, your starter tags can drop out too.

![Browse mode drifting](images/07b-browse-drifting.png)

While it runs, the sidebar shows the tag mix (starter tags in green), a countdown to the next tag, a live **Drift** slider, **Drift now**, **Stop**, and a log of what was added and dropped. Remove a tag from the mix with its **×**. Excluded sidebar tags, ratings and your blacklist still apply.

## Reverse search

![Reverse search found the post](images/10-reverse-search.png)

Open Reverse search, then drop a picture or video into the box, choose a file, or paste a link and press **Search**. Pictures dragged straight from a web browser work too, as do dragged links.

1. The app first looks for an exact copy of the file on e621 (by its MD5). This also tells you if it's already in your library.
2. If there's no exact copy, it sends the picture, or one frame of a video, to e621's similar-image search (IQDB) and lists matches with a similarity score.

Links:

- An e621 post link (`e621.net/posts/<number>`) opens that post.
- An e621 picture link (`static1.e621.net/...`), whether the full file, the sample or the thumbnail, is looked up by the MD5 in its name first. If no post has that file (it may have been deleted or replaced), the picture is downloaded and searched like any other link.
- Any other link to a picture or video is downloaded (up to 200 MB) and searched the same way as a file. A link to a web page is refused: open the page and copy the picture's own address instead. Links to this computer or your local network are refused too. These downloads go straight to the site, not through a proxy set in Windows. The downloaded copy is a temporary file, removed when the app closes (or at a later start, after a crash).

A link dragged into the box is filled in for you. e621 links are looked up at once; for any other site, press **Search** to download it.

Click a result to open it in the viewer, with the grid starting from that post. **Open on e621** takes you to the post in your browser.

### Fluffle (optional)

[Fluffle](https://fluffle.xyz) is a separate reverse image search that also covers Fur Affinity, Twitter, Bluesky, DeviantArt, Inkbunny, Weasyl and more. It's **off by default**. Turn it on in **Settings → Reverse search** (*Also search Fluffle*).

When it's on and e621 has no exact copy, the app sends Fluffle a small copy of the picture (256 px on its shortest side, PNG) at the same time as the IQDB search. Nothing else goes to Fluffle: no e621 account details, no file name. The request names the app and links its GitHub page. It only happens when you search, at most once every 5 seconds.

The results come in two groups:

- **On e621**: posts either search found, labelled with what found them (for example *IQDB 91% · Fluffle exact*). Click one to open it.
- **On other sites, from Fluffle**: Fluffle's thumbnail, the site, how close the match is (*exact*, *probable* or *unlikely*) and who posted it. **Open** shows it in your browser (the button names the site), and **Search e621 for this artist** tries that name as an e621 artist tag, replacing your current search. Names on other sites don't always match e621's; if the tag isn't found, suggestions appear under it.

The best matches come first. Matches Fluffle calls *unlikely* are tucked behind **Show N unlikely matches**: worth a look when your picture is cropped or edited.

**Include results not marked safe for work** (on by default) shows everything; untick it to hide results Fluffle doesn't mark safe. Fluffle marks every Twitter and Bluesky result as not safe, since those sites don't say. A pasted link is searched the same way, once it's downloaded.

## Compact

![Compact, before](images/09a-compact-dialog.png)

![Compact, done](images/09b-compact-done.png)

Compact packs the media in your save folders into archives, to save space and tidy up. For each folder you tick:

1. **JPEGs become lossless JPEG XL** (if ticked), about 15% smaller. Each converted file is turned back into a JPEG and compared byte for byte with the original before it's used. If it doesn't match exactly, the plain JPEG is kept instead.
2. Everything is packed into `archive-001.7z` with 7-Zip at maximum compression (or `.zip` if you choose it). PNGs shrink about 2%. Videos don't shrink, because they're already compressed.
3. Every file in the archive is tested against the original.
4. `_archive.json` is written next to the archive. It lists each file in the archive with its original name, MD5, how it was stored, its tags by type, and the post's details.
5. Only then are the loose files deleted. `_posts.json` stays.

Run Compact again after saving more and it adds `archive-002.7z`, and so on. Archives also split at about 2 GB.


Compacted posts still open in **Library**: JPEGs are rebuilt on the fly. Other programs (Explorer, Photos, image viewers) can't open them until you extract them, as below. The Compact window warns about this in yellow.

### Getting files back

A one-click "Decompress" is planned. Until then: open the archive with 7-Zip and extract it. For any `.jpg.jxl` file, rebuild the exact original JPEG with the bundled tool:

```powershell
& "$env:LOCALAPPDATA\Programs\F-e6-tch\resources\tools\jxl\djxl.exe" 6930231.jpg.jxl 6930231.jpg
```

If you upgraded from 0.1.0, the app folder is still `e6 desktop` in place of `F-e6-tch`.

## Keyboard

Press **?** for the list of shortcuts. In the grid, the arrow keys move a yellow focus ring, **Enter** opens the post, **Space** selects it, **Shift** with the arrows selects a range, and **S** saves. Shortcuts don't work while you're typing in a box.

To change one, open **Settings → Shortcuts**, click **Change** and press the new key or combination. It replaces the action's keys; Esc, Tab or a click elsewhere cancels. Letters from other keyboard layouts (Ä, Ф) can't be used; letters A to Z, digits, symbols, F-keys and arrows can. A key can only do one thing in each place: if it's taken, the message offers **Use it here instead**, which moves it over. **Remove** leaves an action with no key, **Reset** puts its default back, and **Reset all shortcuts** puts them all back. Shortcut changes save as you make them, so Settings' Cancel doesn't undo them.

<!-- shortcuts -->

**Everywhere**

| Keys | Does |
|---|---|
| <kbd>?</kbd> | Show keyboard shortcuts |
| <kbd>F1</kbd> | Open the user guide (Help), at the open window's section |
| <kbd>Ctrl+Shift+L</kbd> | Lock the app now (PIN lock) |

**Post grid**

| Keys | Does |
|---|---|
| <kbd>P</kbd> | Slideshow of the selected posts (2 or more), or of every post shown from the one in focus |
| <kbd>S</kbd> | Save (the selection, or the post in focus) |
| <kbd>←</kbd> | Move left |
| <kbd>→</kbd> | Move right |
| <kbd>↑</kbd> | Move up |
| <kbd>↓</kbd> | Move down |
| <kbd>Shift+←</kbd> | Extend the selection left |
| <kbd>Shift+→</kbd> | Extend the selection right |
| <kbd>Shift+↑</kbd> | Extend the selection up |
| <kbd>Shift+↓</kbd> | Extend the selection down |
| <kbd>Home</kbd> | First post |
| <kbd>End</kbd> | Last post loaded |
| <kbd>Page Up</kbd> | Up a screen |
| <kbd>Page Down</kbd> | Down a screen |
| <kbd>Enter</kbd> | Open the post in focus |
| <kbd>Space</kbd> | Select or unselect the post in focus |
| <kbd>Esc</kbd> | Clear the selection |
| <kbd>Ctrl+Z</kbd> | Undo the last change to the search |
| <kbd>Ctrl+Y</kbd> or <kbd>Ctrl+Shift+Z</kbd> | Redo |
| <kbd>/</kbd> | Go to "Add a tag" |
| <kbd>Z</kbd> | Zoom the post in focus (again to close) |

**Viewer**

| Keys | Does |
|---|---|
| <kbd>P</kbd> | Slideshow of the selected posts (2 or more), or of every post shown from the one in focus |
| <kbd>S</kbd> | Save (the selection, or the post in focus) |
| <kbd>→</kbd> or <kbd>D</kbd> | Next post |
| <kbd>←</kbd> or <kbd>A</kbd> | Previous post |
| <kbd>Space</kbd> | Select or unselect this post |
| <kbd>Esc</kbd> | Close the viewer |
| <kbd>F</kbd> | Favorite or unfavorite on e621 (signed in) |
| <kbd>+</kbd> or <kbd>=</kbd> | Vote up on e621 (again to take it back) |
| <kbd>−</kbd> | Vote down on e621 (again to take it back) |
| <kbd>N</kbd> | Show or hide translation notes |

**Reader**

| Keys | Does |
|---|---|
| <kbd>→</kbd> | Page to the right (the next page; right to left, the one before) |
| <kbd>←</kbd> | Page to the left (the page before; right to left, the next one) |
| <kbd>Space</kbd> or <kbd>Page Down</kbd> | Down a screen, then the next page |
| <kbd>Shift+Space</kbd> or <kbd>Page Up</kbd> | Up a screen, then the page before |
| <kbd>Home</kbd> | First page |
| <kbd>End</kbd> | Last page |
| <kbd>M</kbd> | Fit page, fit width, or scroll |
| <kbd>N</kbd> | Show or hide translation notes |
| <kbd>R</kbd> | Reading direction |
| <kbd>Esc</kbd> | Close the Reader (move the mouse to show its bar) |

**Slideshow**

| Keys | Does |
|---|---|
| <kbd>Space</kbd> | Pause or play |
| <kbd>→</kbd> | Next |
| <kbd>←</kbd> | Previous |
| <kbd>S</kbd> | Save this post |
| <kbd>F</kbd> | Favorite on e621 (signed in) |
| <kbd>Esc</kbd> | Close the slideshow |

<!-- /shortcuts -->

## Settings and blacklist

![Settings](images/12-settings.png)

The list on the left of Settings jumps to each section.


- **Appearance**: **Theme** (dark, the default; light; or the same as your system), **Font** (Cascadia Code; Atkinson Hyperlegible, which makes similar letters easier to tell apart; or OpenDyslexic, which is designed for readers with dyslexia and gets a little more space between letters and lines), and **Size** (90% to 150%, which scales the whole window). Theme and font show straight away while you choose; Cancel puts them back. Size changes when you save. Bigger sizes may show some top-bar buttons as icons only. The fonts cover Latin text; other scripts, such as Japanese tags, use your system's font.
- **e621 account**: username and API key.
- **Offline save folders**: one folder per category, with **Browse…** and **Open**. New installs default to `Documents\F-e6-tch\<Category>`.
- **Blacklist**: empty until you fill it in. One rule per line, in e621's style. A post is hidden when it matches every word on any one line. You can use `-tag` (must not have), `~tag` (any of these), `rating:s|q|e`, `score:<0`, `type:webm`. Lines starting with `#` are notes. Hidden posts are counted in the status bar. **Show blacklisted** in the toolbar shows them blurred.
- **Default ratings**: which ratings are ticked when the app starts.
- **Network and cache**: the wait between requests to e621 (0.5 s at least, 1 s by default), the pause between files when saving, how many images load at once, how long cached pages are kept (up to 24 hours), the cache size limit, posts per page, and **Clear cache**.
- **Following**: how often follows are checked (every 1 to 168 hours, 4 by default).
- **Compact**: where 7-Zip is, if you want a different copy from the bundled one.
- **Video**: autoplay and start muted.
- **Backup**: see below.
- **PIN lock**: see below.

### Backup and restore

**Settings → Backup → Back up…** saves one file (`F-e6-tch-backup-<date>.json`, in Documents unless you choose elsewhere) with your settings, follows, saved searches, search history, where you are in each pool, and the list of posts you removed. Tick **Include the posts I've viewed** to add that list. Your saved posts aren't in it; they're in your folders.

The API key is left out unless you tick **Include my API key**. It's then stored in the file as plain text, and anyone with the file can use your e621 account, so keep such a file private.

**Restore…** reads a backup and shows what's in it first. Then choose:

- **Merge** (the default): the backup's follows, saved searches, history, reading places, viewed and removed posts are added to yours. Settings you've changed stay as they are; the backup fills in the ones you haven't;
- **Replace everything**: everything becomes as it is in the backup, and anything not in it is removed.

A backup without the API key keeps your username and key as they are. One with a key for a different account says so, and you can keep the account you're signed in with. Save folders stay as they are on this computer unless you pick the backup's (only offered when that folder exists here) or **Choose…** another; network folders in a backup are never opened or used. The 7-Zip and JPEG XL program locations are never in a backup. Before restoring, the app backs up what's here now (in the backups folder), and **Undo last restore** puts it back until you close the app.

Tick **Back up automatically every week** for automatic backups in the backups folder (**Open backups folder**). The last 5 are kept, and they never include the API key.

### PIN lock

**Settings → PIN lock → Set a PIN…** (4 to 8 digits). From then on the app asks for it when it starts, after you've been away (no mouse or keyboard on the computer) for the time you choose (15 minutes by default; 5, 30, 60, or never), and when your computer locks or sleeps. **Ctrl+Shift+L** locks it at once; with no PIN set, it just covers the window until you click **Unlock**.

While locked, pictures and videos are unloaded, the window title is just "F-e6-tch", and on Windows and macOS the window is left out of screenshots and screen sharing (Linux has no way to ask for that). After 5 wrong PINs you wait 5 seconds, then 30 seconds, then 2 minutes before each try, also after a restart. Changing or removing the PIN needs the current one and counts the same way. **Forgot PIN?** asks for the e621 API key saved in the app; the right key removes the PIN (nothing else) and restarts the app, and wrong keys count like wrong PINs. A key you've made on e621 since won't match. Without the key, **Sign out and remove the PIN** (then **Yes, sign out**) removes the PIN together with your saved username and API key, your search history, your list of viewed posts and the cache, then restarts; saved posts, saved searches, follows and other settings stay. The PIN hides the app from people at your computer; it doesn't encrypt your saved files.

The lock hides the app from someone at your computer. It doesn't encrypt anything: your saved posts are ordinary files in your folders, and anyone who can open those folders can see them. The PIN is kept only as a salted hash in `settings.json`, and it's never in a backup.

## How the app treats e621's servers

- All lookups go through one queue, at least one second apart by default. Similar-image searches are kept at least four seconds apart.
- If e621 says to slow down, or has a hiccup, the app waits and retries with growing pauses.
- Every request carries a User-Agent naming the app (and your username when you're signed in), as e621 asks.
- Search results, tag details and images are cached on your computer and reused, and nothing is kept longer than 24 hours.
- Follow checks are one request per follow at the lowest priority, so they wait behind anything you're doing.
- Saving pauses briefly between files, and copies from the cache instead of downloading again when it can.

## Where things are stored

| What | Where |
|---|---|
| The app | `%LOCALAPPDATA%\Programs\F-e6-tch` (or `e6 desktop` if you upgraded from 0.1.0) |
| Settings (API key encrypted) | `%APPDATA%\F-e6-tch\settings.json` |
| Cache (24 h max) | `%APPDATA%\F-e6-tch\cache` |
| Saved and removed record | `%APPDATA%\F-e6-tch\record.json` (Get-E6 reads it to skip removed posts; one that can't be read is kept as `record.json.bad-<time>`) |
| Viewed posts | `%APPDATA%\F-e6-tch\viewed.json` (post id and when) |
| Artist pages | `%APPDATA%\F-e6-tch\artists.json` (the last 2000 looked at, for offline use) |
| Backups made by the app | `%APPDATA%\F-e6-tch\backups` (weekly ones, and the one made before each restore) |
| Saved posts | the folders in Settings |

## Questions

- **I used "e6 desktop" before. Where did my settings go?** The app was renamed F-e6-tch in 0.2.0. On its first start it moves your settings, saved API key and cache from the old `e6-desktop` folder to `F-e6-tch`, and saves keep going to the folders set in Settings. On Linux the key may need typing in once more, because the keyring entry is new. If an `e6-desktop` folder is still there afterwards (`%APPDATA%\e6-desktop`, or `~/.config/e6-desktop` on Linux), something in it couldn't be moved; once F-e6-tch has started and your settings are there, you can delete it.

- **Why does a thumbnail say "Hidden from guests"?** e621 hides some posts from people who aren't signed in. Add your username and API key in Settings.
- **Exclude or blacklist?** Excluding a tag (red −) changes the search sent to e621 and only lasts for that search. The blacklist hides posts on your side, all the time, everywhere in the app, including Library and Browse mode.
- **Why don't the sidebar numbers match e621?** They count the posts loaded in the app right now. Scroll further and they grow.
- **Why does Browse mode show posts without all my tags?** It shows posts with any tag in its mix, so it can wander. Use a normal search when you want all of them.
- **What does drift do?** It decides how far each new tag strays: low keeps close to what you started with, high wanders off quickly.
- **Why did Compact barely shrink my videos?** Videos, GIFs and PNGs are already compressed. The real saving is on JPEGs, about 15%, when JPEG XL is ticked.
- **Can other apps open compacted files?** Not directly. Open the archive with 7-Zip to extract them, and turn `.jpg.jxl` files back into JPEGs with djxl (see [Compact](#compact)). A one-click Decompress is planned.
- **Is my API key safe?** It's stored encrypted for your account (or, on Linux without a keyring, in a settings file only you can read), and it's only sent to e621.
- **Why does it say e621 asked us to slow down?** e621 limits how fast apps can ask. The app waits and carries on by itself.
- **How do I leave the Library?** Click the F-e6-tch logo, or any lookup button.
- **Does grouping cover all of e621?** No, only the posts loaded so far. Scroll to load more and they're grouped too.

## Troubleshooting

- **Thumbnails are blank and saving says "fetch failed"**: the app can't reach e621's file server (`static1.e621.net`). Searches can still work, since they use a different server. Wait a while and try again, or check whether something on your network is blocking it.
- **"Hidden from guests" in place of a thumbnail**: e621 hides that post from guests. Add your API key in Settings.
- **"e621 asked us to slow down, waiting…"**: e621 asked the app to slow down; it resumes by itself.
- **Grouping shows "(looking up tags…)"**: tag types are still being looked up; give it a few seconds.
- **"Your list of viewed posts couldn't be read" (or removed posts)**: the file was damaged or another program had it open. A damaged file is kept beside the new one, and **Restore** in Settings can bring the list back from a backup. If the file was only busy, it's left alone: restart the app to try again. **Open folder** shows where it is.
- **Starting the app again just brings the window forward**: F-e6-tch runs once per user, so two copies never change the same settings and library at the same time.
- **Compact on Linux says 7-Zip wasn't found, though p7zip is installed**: the app doesn't use p7zip, whose last release (16.02) has known security holes. Install the `7zip` package (`sudo apt install 7zip`).
