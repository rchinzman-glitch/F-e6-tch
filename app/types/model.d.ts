// Shared data shapes for the main process, the preload bridge and the window.
// Ambient (no imports or exports), so JSDoc anywhere in the app can name them directly.

type Rating = 's' | 'q' | 'e';

type TagCategory =
  | 'general' | 'artist' | 'contributor' | 'copyright' | 'character'
  | 'species' | 'invalid' | 'meta' | 'lore';

/** A post as e621 returns it. Both the current and the older post format are accepted. */
interface RawPost {
  id: number;
  rating?: Rating;
  created_at?: string;
  description?: string;
  uploader_name?: string;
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
}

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
  browse: BrowseConfig;
  sevenZipPath: string;
  jxlDir: string;
  /** True only until the first settings change after a fresh install. */
  firstRun?: boolean;
  /** The saved key couldn't be decrypted (after the rename, on Linux): ask for it again. */
  keyReentry?: boolean;
  /** The user chose Skip on "Sign in again": don't ask on every start. */
  keyReentrySkipped: boolean;
}

/** Settings as the window sees them: the API key never leaves the main process. */
type UiSettings = Omit<Settings, 'apiKey'> & { apiKey: ''; hasApiKey: boolean };

/** A change from the window. A blank apiKey keeps the saved key; removeApiKey clears it. */
interface SettingsPatch extends Partial<Omit<Settings, 'saveRoots' | 'browse' | 'defaultRatings' | 'firstRun' | 'keyReentry'>> {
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

interface ApiStatus { queued: number; busy: boolean; pausedUntil: number }

interface IqdbHit { postId: number; score: number; post: Post }

interface IqdbArgs { url?: string; bytes?: Uint8Array }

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
  post?: Post;
}

interface LibraryFilter {
  tags?: string[];
  exclude?: string[];
  target?: { category: string; name: string } | null;
}

type SaveDest =
  | { mode: 'folder'; category: string; name: string; poolId?: number }
  | { mode: 'byArtist' };

type SaveState = 'saved' | 'already' | 'nourl' | 'failed';

interface SaveProgress {
  id: number;
  state: SaveState;
  done?: number;
  total?: number;
  folder?: string;
  message?: string;
}

interface SaveSummary { saved: number; already: number; noUrl: number; failed: number; folders: string[] }

type ArchiveFormat = '7z' | 'zip';

interface CompactOptions { format?: ArchiveFormat; useJxl?: boolean }

interface CompactPlanItem extends LibraryTarget { files: number; bytes: number; archived: number }

interface CompactProgress { folder: string; stage: string; message: string }

interface CompactResult { folder: string; packed?: number; saved?: number; skipped?: boolean; error?: string }

interface CompactTools { sevenZip: string | null; defaultFormat: ArchiveFormat; jxl: string | null }

interface CacheStats { files: number; bytes: number; dir: string }

interface AppInfo { userAgent: string; version: string; userData: string; keyStorage: string; platform: string }

/** How a handler's result or error crosses IPC (see main.js handle and preload.js call). */
type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string; status?: number };
