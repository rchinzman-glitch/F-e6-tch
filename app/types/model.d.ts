// Shared data shapes for the main process, the preload bridge and the window.
// Ambient (no imports or exports), so JSDoc anywhere in the app can name them directly.

type Rating = 's' | 'q' | 'e';

type TagCategory =
  | 'general' | 'artist' | 'contributor' | 'copyright' | 'character'
  | 'species' | 'invalid' | 'meta' | 'lore';

/** A post as e621 returns it. Both the current and the older post format are accepted. */
interface RawPost {
  id: number;
  has_notes?: boolean;
  /** Translation notes, added by this app when saving (not from e621's post JSON). */
  _notes?: Note[];
  rating?: Rating;
  created_at?: string;
  description?: string;
  uploader_name?: string;
  is_favorited?: boolean;
  sources?: string[];
  pools?: number[];
  tags?: string[] | Record<string, string[]>;
  score?: { total?: number } | number;
  fav_count?: number;
  comment_count?: number;
  duration?: number | null;
  flags?: { pending?: boolean; deleted?: boolean };
  relationships?: { parent_id?: number | null; children?: number[] };
  stats?: { score?: { total?: number } | number; fav_count?: number; comment_count?: number };
  file?: { md5?: string; ext?: string; size?: number; width?: number; height?: number; url?: string | null };
  preview?: { url?: string | null };
  sample?: { url?: string | null };
  files?: {
    meta?: { md5?: string; ext?: string; size?: number; duration?: number | null };
    original?: { width?: number; height?: number; url?: string | null };
    preview?: { webp?: string; jpg?: string; url?: string | null };
    sample?: { webp?: string; jpg?: string; url?: string | null; width?: number; height?: number };
  };
}

/** A post in the one shape the app works with (see api.normalizePost). */
interface Post {
  id: number;
  md5?: string;
  ext?: string;
  size?: number;
  width?: number;
  height?: number;
  duration?: number | null;
  fileUrl?: string | null;
  previewUrl?: string | null;
  sampleUrl?: string | null;
  sampleW?: number;
  sampleH?: number;
  rating: Rating;
  score: number;
  favs: number;
  comments: number;
  tags: string[];
  /** Only posts in the older format carry their tags grouped by category. */
  tagsByCat: Record<string, string[]> | null;
  pools: number[];
  parentId: number | null;
  children: number[];
  created?: string;
  sources: string[];
  description: string;
  uploader: string | null;
  pending: boolean;
  deleted: boolean;
  /** Set on posts read from the offline library. */
  local?: boolean;
  savedIn?: string;
  compacted?: boolean;
  /** Whether you've favorited it; only when signed in. */
  isFavorited?: boolean;
  /** e621 says it has translation notes. */
  hasNotes?: boolean;
  /** Notes kept with a saved post. */
  notes?: Note[];
}

/** A translation note: a box on the picture (in the original file's pixels) and its text. */
interface Note { id: number; x: number; y: number; width: number; height: number; body: string }

interface BrowseConfig {
  every: number;
  drift: number;
  order: 'random' | 'new' | 'score';
  maxTags: number;
}

interface Settings {
  username: string;
  apiKey: string;
  saveRoots: Record<string, string>;
  blacklist: string;
  requestIntervalMs: number;
  downloadDelayMs: number;
  mediaConcurrency: number;
  cacheHours: number;
  cacheMaxMB: number;
  postsPerPage: number;
  defaultRatings: Record<Rating, boolean>;
  autoplayVideo: boolean;
  muteVideo: boolean;
  /** Keep a typed alias instead of switching to the tag it stands for. */
  keepTypedTags: boolean;
  /** Also search Fluffle (another service) in Reverse search. */
  fluffleEnabled: boolean;
  /** Show Fluffle results that aren't marked safe for work. */
  fluffleNsfw: boolean;
  /** Posts viewed for a second or more: shown as usual, dimmed or hidden. */
  viewedMode: 'show' | 'dim' | 'hide';
  /** Forget a viewed post after this many days; 0 = never. */
  /** Keep a list of viewed posts at all. */
  viewedKeep: boolean;
  viewedHintShown: boolean;
  viewedForgetDays: number;
  /** Hover zoom delay in ms: 0 (off), 400 or 800. */
  zoomDelay: number;
  /** A weekly backup in userData/backups (keeps 5; never the API key). */
  autoBackup: boolean;
  /** Backups include the viewed list. */
  backupViewed: boolean;
  /** Lock after this many idle minutes when a PIN is set: 0 (off), 5, 15, 30 or 60. */
  lockIdleMin: number;
  pinHash: string;
  pinSalt: string;
  pinFails: number;
  pinWaitUntil: number;
  /** Slideshow: seconds per picture, 2 to 60. */
  slideInterval: number;
  slideShuffle: boolean;
  slideLoop: boolean;
  /** Colour theme: dark (the default), light, or whatever the OS uses. */
  theme: 'dark' | 'light' | 'system';
  /** Interface font: Cascadia Code (default), Atkinson Hyperlegible Mono or OpenDyslexic. */
  font: 'cascadia' | 'atkinson' | 'dyslexic';
  /** The whole window's zoom, in percent: 90, 100, 110, 125 or 150. */
  textScale: number;
  browse: BrowseConfig;
  sevenZipPath: string;
  jxlDir: string;
  /** True only until the first settings change after a fresh install. */
  firstRun?: boolean;
  /** The saved key couldn't be decrypted (after the rename, on Linux): ask for it again. */
  keyReentry?: boolean;
  /** The user chose Skip on "Sign in again": don't ask on every start. */
  keyReentrySkipped: boolean;
  /** The version What's new was last shown for, or the one first installed. */
  lastVersion: string;
  /** Don't show What's new after updates. */
  whatsNewOff: boolean;
  /** Followed artists, searches, pools, sets and favorites (at most 200). */
  follows: Follow[];
  /** How often follows are checked, in hours (1 to 168). */
  followCheckHours: number;
  /** Saving a post that's already in another folder: copy it here too, or skip it. */
  savedElsewhere: 'copy' | 'skip';
  /** Keyboard shortcuts the user changed: action id -> keys (renderer/shortcuts.js has the defaults). */
  shortcuts: Record<string, string[]>;
  /** Where each pool was left in the Reader, newest first (at most 500). */
  readerProgress: ReaderProgress[];
  /** Saved searches, in the user's order (at most 200). */
  presets: SearchPreset[];
  /** The last 50 searches, newest first. */
  searchHistory: SearchHistoryEntry[];
}

/** Where a search starts: a pool, set, favorites, a library folder (category/name) or a post. */
interface SearchLookup { kind: 'pool' | 'set' | 'fav' | 'library' | 'post'; value: string; name?: string }

/** Everything that makes a search: saved as a preset, kept in history, undone. */
interface SearchState {
  lookup: SearchLookup | null;
  on: string[];
  exclude: string[];
  /** "Any of these" (OR) tags. */
  any: string[];
  ratings: Rating[];
  order: string | null;
  groupBy: string | null;
}
interface SearchPreset { name: string; state: SearchState }
interface SearchHistoryEntry { state: SearchState; at: number }

type ReaderFit = 'page' | 'width' | 'scroll';

interface ReaderProgress {
  poolId: number;
  /** Page index, from 0. */
  page: number;
  total: number;
  updatedAt: number;
  rtl: boolean;
  fitMode: ReaderFit;
}

/** A saved pool folder's posts in reading order, and the pool it holds (if known). */
interface FolderPool { poolId: number | null; name: string; posts: Post[]; /** Files in the folder that _posts.json doesn't list (left out). */ unlisted: number }

/** How the window looks; the lock screen asks for it too. */
type Appearance = Pick<Settings, 'theme' | 'font' | 'textScale'> & {
  /** The theme to show: true for dark (dark, or 'system' when the OS is dark). */
  dark: boolean;
  /** The OS uses a dark theme (for previewing 'system'). */
  systemDark: boolean;
};
/** Settings as the window sees them: the API key never leaves the main process, and
 *  follows come through e6.follows. */
type UiSettings = Omit<Settings, 'apiKey' | 'follows' | 'readerProgress' | 'pinHash' | 'pinSalt' | 'pinFails' | 'pinWaitUntil'> & { apiKey: ''; hasApiKey: boolean };

/** A change from the window. A blank apiKey keeps the saved key; removeApiKey clears it. */
interface SettingsPatch extends Partial<Omit<Settings, 'saveRoots' | 'browse' | 'defaultRatings' | 'firstRun' | 'keyReentry' | 'follows' | 'readerProgress'>> {
  saveRoots?: Record<string, string>;
  browse?: Partial<BrowseConfig>;
  defaultRatings?: Partial<Record<Rating, boolean>>;
  removeApiKey?: boolean;
}

interface RelatedTag { name: string; weight: number }

interface TagInfo {
  name: string;
  category: TagCategory;
  count: number;
  related: RelatedTag[];
}

interface AutocompleteItem {
  name: string;
  count: number;
  category: TagCategory;
  alias: string | null;
}

interface PoolInfo {
  id: number;
  name: string;
  count: number;
  /** Post ids in reading order. */
  order: number[];
  category?: string;
  description?: string;
}

interface PoolPosts { pool: PoolInfo; posts: Post[] }

interface PostSetInfo { id: number; name: string; shortname: string; count: number }

interface SearchOptions {
  tags?: string;
  /** A page number, or a cursor such as "b12345" (posts before id 12345). */
  page?: number | string;
  limit?: number;
  prio?: number;
  ttlMs?: number;
}

/** Search options only the main process uses (follow checks). */
interface ApiSearchOptions extends SearchOptions {
  /** Skip the cache. */
  fresh?: boolean;
  /** 1 to 4; follow checks use 1 so a 429 stops the round at once. */
  maxTries?: number;
}

interface ApiStatus { queued: number; busy: boolean; pausedUntil: number }

interface IqdbHit { postId: number; score: number; post: Post }

interface IqdbArgs { bytes: Uint8Array }

/** A Fluffle result: an e621 post (post set) or a picture on another site. */
interface FluffleHit {
  platform: string;
  url: string;
  match: 'exact' | 'probable' | 'unlikely';
  /** For display only (Fluffle: not for cut-offs). */
  distance: number | null;
  isSfw: boolean;
  authors: string[];
  /** data: URL of Fluffle's thumbnail, for results not on e621. */
  thumb: string | null;
  postId: number | null;
  post: Post | null;
}

interface PickedFile { token: string; name: string; size: number }

interface Md5Result { md5: string; post: Post | null; local: boolean }

interface LibraryTarget { category: string; name: string; folder: string }

/** Where one saved post lives: a loose file, or an entry inside a compacted archive. */
interface LibraryRecord {
  id: number;
  md5: string | null;
  category: string;
  target: string;
  folder: string;
  file?: string;
  zip?: string;
  entry?: string;
  ext?: string;
  /** Inside an archive: the file's size as listed in _archive.json. */
  size?: number;
  post?: Post;
}

// ---------- the saved and removed record (main/record.js) ----------

interface RecordSaved { md5: string | null; folders: string[] }
interface RecordRemoved { md5: string | null; at: number; reason: string }
interface RecordFile { saved: Record<string, RecordSaved>; removed: Record<string, RecordRemoved>; ignored: Array<[number, number]> }
interface RemovedEntry extends RecordRemoved { id: number }
interface RemoveResult { removed: number; files: number; bytes: number; archived: number; failed: Array<{ id: number; message: string }> }

interface DuplicateCopy { id: number; category: string; target: string; file: string | null; archived: boolean; size: number }
interface DuplicateGroup { key: string; ids: number[]; copies: DuplicateCopy[]; reclaimable: number }
interface DuplicateReport { groups: DuplicateGroup[]; reclaimable: number }

interface BetterItem {
  kind: 'better' | 'deleted';
  id: number;
  folder: string;
  /** The loose copy Replace changes; null when the only copy is in an archive. */
  file: string | null;
  archived: boolean;
  /** The saved post as e621 has it now. */
  post: Post;
  better?: Post;
  reason: string;
}
interface BetterReport { items: BetterItem[]; checked: number; total: number; requests: number; stopped?: string; at: number }
/** folder: where the better post was saved; others: copies of the old post that were kept. */
interface ReplaceResult { folder: string; bytes: number; others: string[] }

interface LibraryFilter {
  tags?: string[];
  exclude?: string[];
  target?: { category: string; name: string } | null;
}

type SaveDest =
  | { mode: 'folder'; category: string; name: string; poolId?: number }
  | { mode: 'byArtist' };

type SaveState = 'saved' | 'already' | 'nourl' | 'failed' | 'skipped';

interface SaveProgress {
  id: number;
  state: SaveState;
  done?: number;
  total?: number;
  folder?: string;
  message?: string;
  /** File size, on 'saved'. */
  bytes?: number;
  /** The ref the window gave save:run, so a dialog can follow its own save. */
  ref?: string;
}

interface SaveSummary { saved: number; already: number; noUrl: number; failed: number; /** Removed before, so left out. */ skipped: number; folders: string[] }

type ArchiveFormat = '7z' | 'zip';

interface CompactOptions { format?: ArchiveFormat; useJxl?: boolean }

interface CompactPlanItem extends LibraryTarget { files: number; bytes: number; archived: number }

interface CompactProgress { folder: string; stage: string; message: string }

interface CompactResult { folder: string; packed?: number; saved?: number; skipped?: boolean; error?: string }

interface CompactTools { sevenZip: string | null; defaultFormat: ArchiveFormat; jxl: string | null }

interface CacheStats { files: number; bytes: number; dir: string }

interface AppInfo { userAgent: string; version: string; userData: string; keyStorage: string; platform: string; maxPresets: number; notArtists: string[]; noWhatsNew: boolean }

/** How a handler's result or error crosses IPC (see main.js handle and preload.js call). */
type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string; status?: number };

// ---------- following ----------

type FollowKind = 'artist' | 'tag' | 'pool' | 'set' | 'fav';

/** Where auto-saved posts of a follow go (null: the category folder for its kind). */
interface FollowTarget { category: string; name: string; poolId?: number }

interface Follow {
  /** kind:query, so the same thing can't be followed twice. */
  id: string;
  kind: FollowKind;
  /** The tags (artist, tag), the pool id, the set's short name, or the user (fav). */
  query: string;
  label: string;
  /** The pool's or set's name, for folder names. */
  name: string;
  saveTarget: FollowTarget | null;
  autoSave: boolean;
  /** Newest post id seen (artist, tag, pool): checks ask for id:>lastSeenId. */
  lastSeenId: number;
  /** Latest post ids of a set or favorites list, to spot additions (at most 300). */
  knownIds: number[];
  /** Posts found since the follow was last opened, newest first (at most 300). */
  newIds: number[];
  newCount: number;
  /** When it was last checked (ms), 0 for never. */
  lastChecked: number;
  lastError: string;
}

/** A follow as the window sees it. */
type UiFollow = Omit<Follow, 'knownIds'> & {
  /** The folder auto-save puts new posts in. */
  saveTo: string;
};

/** What the window sends to follow the current view. */
interface NewFollow {
  kind: FollowKind;
  query: string;
  label: string;
  name?: string;
  /** Newest post id on screen, so only later posts count as new. */
  lastSeenId?: number;
  /** Post ids on screen (sets, favorites). */
  knownIds?: number[];
  /** Only when following again after Undo. */
  autoSave?: boolean;
}

/** A message about auto-saves, shown once as a toast. */
interface FollowNotice { text: string; kind: 'ok' | 'err'; at: number }

interface FollowStatus {
  newTotal: number;
  /** Progress of a check round, or null when none runs. */
  checking: { done: number; total: number } | null;
  /** Auto-save progress for the status bar, or ''. */
  saving: string;
  lastRound: number;
  notice: FollowNotice | null;
}

interface FollowRoundResult {
  checked: number;
  /** Checked less than 10 minutes ago (Check now) or within the interval. */
  skipped: number;
  failed: number;
  /** New posts found in this round. */
  found: number;
  /** Why the round stopped early (e621 busy or unreachable), or null. */
  stopped: string | null;
}

/** One blacklist line: all of `all`, none of `none`, and at least one of `any` (if given). */
interface BlacklistRule { all: string[]; none: string[]; any: string[] }

// ---------- jobs (main/jobs.js) ----------

type JobKind = 'save' | 'autosave' | 'compact' | 'repair' | 'check' | 'cbz' | 'stats';
type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

interface JobFailure { id: number | null; reason: string }

interface JobInfo {
  id: number;
  kind: JobKind;
  label: string;
  /** net: downloads, one at a time; local: disk work, alongside one download. */
  lane: 'net' | 'local';
  total: number;
  done: number;
  /** The first 200 failures. */
  failed: JobFailure[];
  failedCount: number;
  bytes: number;
  startedAt: number;
  finishedAt: number;
  state: JobState;
  /** Why the whole job failed, if it did. */
  error: string;
  canRetry: boolean;
}

type ShortcutContext = 'global' | 'grid' | 'viewer' | 'reader' | 'slideshow';

/** One keyboard shortcut (renderer/shortcuts.js). */
interface ShortcutDef {
  id: string;
  label: string;
  /** Default keys, as combos like Ctrl+Shift+Z, ArrowLeft, Space, ?. */
  keys: string[];
  contexts: ShortcutContext[];
  /** Also works while typing in a box or with a dialog open (panic lock). */
  inField?: boolean;
}

interface BackupSummary {
  token: string;
  file: string;
  createdAt: string;
  version: string;
  includesKey: boolean;
  counts: { settings: number, follows: number, presets: number, history: number, readerProgress: number, viewed: number | null, removed: number | null };
  /** The username that goes with the backup's key ('' without a key). */
  account: string;
  /** The account the backup's key is for, when it isn't the one signed in now. */
  otherAccount: { from: string, to: string } | null;
  /** Follows in the backup that save new posts on their own. */
  autoSaveFollows: number;
  /** The backup's save folders that differ from this computer's: ok (exists here), missing, or network (not checked). */
  folders: { category: string, path: string, current: string, state: 'ok' | 'missing' | 'network' }[];
}

/** One problem Check and repair found. */
interface CheckIssue {
  kind: 'missing' | 'corrupt' | 'unlisted' | 'posts-missing' | 'posts-bad' | 'busy' | 'archive-missing' | 'archive-bad' | 'archive-unlisted' | 'archive-unchecked';
  /** Category/target. */
  folder: string;
  folderPath: string;
  id?: number;
  file?: string;
  archive?: string;
  message: string;
}

interface CheckReport {
  issues: CheckIssue[];
  /** Issues past the first 20000, not sent. */
  more: number;
  folders: number;
  files: number;
  archives: number;
  posts: number;
  bytes: number;
  deep: boolean;
  stopped?: string;
  /** Posts still listed whose files you removed (expected; not a problem). */
  removedListed: number;
  at: number;
}

interface RepairResult {
  fixed: number;
  failed: Array<{ id: number, folder: string, message: string }>;
  /** Posts e621 has deleted. */
  deleted: number[];
  stopped?: string;
}

/** What to export as CBZ: a library folder, a folder picked in the main process, or posts. */
type CbzSource =
  | { kind: 'folder', category: string, name: string }
  | { kind: 'dir', dir?: string }
  | { kind: 'posts', ids: number[], name?: string, poolId?: number | null, rtl?: boolean };

interface CbzResult {
  file: string;
  pages: number;
  skipped: { video: number, flash: number, other: number };
  failed: Array<{ id: number | null, message: string }>;
  bytes: number;
  stopped?: boolean;
}

interface StatCount { name: string; count: number }
interface LibraryStats {
  at: number;
  totals: { posts: number, files: number, bytes: number, folders: number, archived: number };
  byCategory: Record<string, { posts: number, files: number, bytes: number, folders: number }>;
  /** The 20 biggest folders. */
  folders: Array<{ category: string, name: string, posts: number, bytes: number, compacted: boolean }>;
  compact: { original: number, now: number, saved: number };
  /** Loose JPEG bytes, and about what Compact with JPEG XL would save on them. */
  estimate: { looseJpeg: number, saving: number };
  tags: Record<'artist' | 'species' | 'character' | 'copyright' | 'general', StatCount[]>;
  /** Tags whose category isn't known offline (left out of the tag charts). */
  uncategorizedTags: number;
  ratings: { s: number, q: number, e: number };
  types: StatCount[];
  months: Array<{ month: string, count: number }>;
  /** More than 36 months: only the last 36 are in months. */
  monthsCut: boolean;
  blacklisted: number;
}

/** What a CBZ export will do, shown before it starts. */
interface CbzPlan {
  name: string;
  /** Pictures and videos (videos go in only if asked). */
  pages: number;
  saved: number;
  /** Saved inside a compacted archive. */
  packed: number;
  download: number;
  downloadBytes: number;
  videos: number;
  flash: number;
  /** Not a picture, or hidden from you on e621. */
  unavailable: number;
}

interface ArtistPage {
  id: number;
  name: string;
  otherNames: string[];
  groupName: string;
  locked: boolean;
  linkedUserId: number | null;
  urls: Array<{ url: string, active: boolean }>;
}
interface ArtistInfo {
  name: string;
  /** null: e621 has no artist page for this name (or not known offline). */
  page: ArtistPage | null;
  /** Asked e621 at least once (page null means there is none). */
  known: boolean;
  at: number;
  /** Posts with the tag, when known. */
  count: number | null;
  /** From what's kept, as e621 couldn't be asked. */
  offline: boolean;
}
