/**
 * What a failed bridge call rejects with: a plain object, not an Error, because an Error
 * crossing to the page keeps only its message. status is the HTTP status, 0 for none.
 */
interface BridgeFailure { message: string; status: number }

// The API that preload.js exposes to the window as `window.e6`.
// preload.js is checked against this interface, so the two cannot drift apart.

/** Subscribes to a main-process event; the returned function unsubscribes. */
type Subscribe<T> = (fn: (payload: T) => void) => () => void;

interface E6Bridge {
  settings: {
    get(): Promise<UiSettings>;
    set(patch: SettingsPatch): Promise<UiSettings>;
    defaults(): Promise<UiSettings>;
    /** Theme, font and text size; answered while locked too. */
    appearance(): Promise<Appearance>;
    /** The OS switched between light and dark (matters with theme 'system'). */
    onAppearance: Subscribe<Appearance>;
  };
  posts: {
    search(opts: SearchOptions): Promise<Post[]>;
    get(id: number): Promise<Post | null>;
    byIds(ids: number[]): Promise<Post[]>;
    /** Favorites (on) or unfavorites a post on your e621 account. */
    favorite(id: number, on: boolean): Promise<{ favorited: boolean, favs: number | null }>;
    /** Votes up (1) or down (-1) on your account; the same vote again takes it back. */
    vote(id: number, score: 1 | -1): Promise<{ score: number | null, up: number | null, down: number | null, ourScore: number }>;
  };
  tags: {
    info(names: string[], prio?: number): Promise<Record<string, TagInfo>>;
    autocomplete(q: string): Promise<AutocompleteItem[]>;
    /** What each name is an active alias of, or null. Cached a day. */
    aliases(names: string[]): Promise<Record<string, string | null>>;
    /** Up to 5 existing tags close to a name with no posts. */
    suggest(name: string): Promise<AutocompleteItem[]>;
  };
  pools: {
    info(ids: number[]): Promise<Record<number, PoolInfo>>;
    find(text: string): Promise<PoolInfo[]>;
    posts(id: number): Promise<PoolPosts>;
  };
  sets: {
    find(text: string): Promise<PostSetInfo | null>;
  };
  library: {
    scan(): Promise<{ count: number }>;
    saved(ids: number[]): Promise<number[]>;
    posts(filter: LibraryFilter): Promise<Post[]>;
    targets(): Promise<LibraryTarget[]>;
    /** Offline; kept until the library changes. */
    stats(): Promise<LibraryStats | null>;
    /** A saved folder's posts in reading order (offline), for the Reader. */
    folderPool(target: { category: string; name: string }): Promise<FolderPool>;
    /** Runs as a job; resolves when it ends (null if cancelled before it started). */
    save(ids: number[], dest: SaveDest, ref?: string, opts?: { allowRemoved?: boolean }): Promise<SaveSummary | null>;
    /** Moves every loose copy to the trash and records the posts as removed. */
    remove(ids: number[]): Promise<RemoveResult>;
    /** Posts with a loose file, posts only inside archives, and the loose files' size. */
    copiesOf(ids: number[]): Promise<{ loose: number[]; archiveOnly: number[]; bytes: number }>;
    onProgress: Subscribe<SaveProgress>;
    onChanged: Subscribe<{ count: number }>;
  };
  notes: {
    /** Active translation notes of posts that have them (kept a day). */
    get(ids: number[]): Promise<Record<number, Note[]>>;
  };
  artist: {
    /** The artist's e621 page (kept a day; offline: only what's kept). */
    info(name: string, opts?: { offline?: boolean }): Promise<ArtistInfo>;
  };
  compact: {
    plan(): Promise<CompactPlanItem[]>;
    tools(): Promise<CompactTools>;
    run(folders: string[], opts: CompactOptions): Promise<CompactResult[] | null>;
    onProgress: Subscribe<CompactProgress>;
  };
  lock: {
    status(): Promise<LockStatus>;
    /** Locks now (with no PIN set, the screen is just covered). */
    lock(): Promise<LockStatus>;
    /** ok, or how long to wait before the next try and how many tries are left before waits start. */
    unlock(pin: string): Promise<{ ok: boolean, waitMs: number, left: number | null }>;
    /** Sets, changes ('' removes) the PIN; needs the current one when there is one. */
    setPin(current: string, next: string): Promise<LockStatus>;
    /** Forgot PIN with the saved API key: right, the PIN is removed and the app restarts. */
    forgotKey(key: string): Promise<{ ok: boolean, waitMs: number, left: number | null }>;
    /** Forgot PIN without the key: removes the PIN, the saved sign-in, the search history and the viewed list, then restarts. */
    forgotReset(): Promise<boolean>;
    onChanged: Subscribe<LockStatus>;
  };
  backup: {
    /** Asks where, then writes a backup; the path, or null if cancelled. */
    save(opts: { includeKey?: boolean, includeViewed?: boolean }): Promise<string | null>;
    /** Asks for a backup file and reads it; what's in it, or null if cancelled. */
    open(): Promise<BackupSummary | null>;
    /** folders: category -> 'backup' or a folder chosen here; others keep this computer's. */
    restore(token: string, opts: BackupRestoreOptions): Promise<{ undo: string }>;
    undo(): Promise<void>;
    status(): Promise<{ canUndo: boolean, folder: string, lastAuto: string }>;
    openFolder(): Promise<void>;
  };
  viewed: {
    /** Ids of posts viewed (a second or more in the viewer or Reader), not yet forgotten. */
    list(): Promise<number[]>;
    /** Marks posts viewed now; how many were new. */
    mark(ids: number[]): Promise<number>;
    /** Forgets every viewed post; how many there were. */
    clear(): Promise<number>;
    /** Puts back what the last clear() forgot; how many there are now. */
    undoClear(): Promise<number>;
    /** A problem reading the list at start (shown once), or null. */
    problem(): Promise<{ message: string; folder: string } | null>;
  };
  reverse: {
    /** Both give a token; the file itself stays in the main process (e6media://pick/<token>). */
    pick(): Promise<PickedFile | null>;
    /** A dropped file: by its path, or its bytes when it isn't on disk (dragged from a browser). */
    fromDrop(file: File): Promise<PickedFile>;
    /** A link: an e621 post found by number or MD5, or else the picture fetched and handed back as a pick. */
    url(url: string): Promise<{ post: Post | null; local: boolean; pick: PickedFile | null }>;
    md5(token: string): Promise<Md5Result>;
    iqdb(args: IqdbArgs): Promise<IqdbHit[]>;
    /** Fluffle (only when turned on in Settings): the picture as PNG or JPEG bytes. */
    fluffle(args: { bytes: Uint8Array }): Promise<FluffleHit[]>;
  };
  follows: {
    list(): Promise<UiFollow[]>;
    status(): Promise<FollowStatus>;
    add(f: NewFollow): Promise<UiFollow>;
    remove(id: string): Promise<void>;
    /** Undo for remove: brings the follow back as it was. */
    restore(id: string): Promise<UiFollow>;
    setAutoSave(id: string, on: boolean): Promise<UiFollow | null>;
    /** These new posts were seen (the user left the follow's view). */
    seen(id: string, ids: number[]): Promise<void>;
    checkNow(): Promise<FollowRoundResult>;
    onStatus: Subscribe<FollowStatus>;
    onChanged: Subscribe<null>;
  };
  record: {
    /** Which of these ids you removed before. */
    removedOf(ids: number[]): Promise<number[]>;
    /** The newest 1000, and how many there are. */
    list(): Promise<{ items: RemovedEntry[]; total: number }>;
    /** They may be saved again. */
    unremove(ids: number[]): Promise<number>;
    /** A problem reading the record at start (shown once), or null. */
    problem(): Promise<{ message: string; folder: string } | null>;
  };
  media: {
    /** The saved pages the Reader wants now (post ids); null when it closes. */
    readerWanted(ids: number[] | null, gen: number): Promise<void>;
  };
  file: {
    /** Asks where to save; null if cancelled. */
    saveJson(defaultName: string, data: unknown): Promise<string | null>;
    /** Asks for a file and parses it; null if cancelled. */
    openJson(): Promise<unknown>;
  };
  tidy: {
    duplicates(): Promise<DuplicateReport>;
    removeCopies(files: string[]): Promise<RemoveResult>;
    /** Runs as a job; null if cancelled while queued. */
    better(): Promise<BetterReport | null>;
    replace(oldId: number, newId: number, file: string): Promise<ReplaceResult>;
    ignore(id: number, better: number): Promise<void>;
  };
  cbz: {
    /** Counts what an export will do (pages, downloads); null for any folder. */
    plan(src: CbzSource): Promise<CbzPlan | null>;
    /** Asks where to save (and which folder, for kind 'dir'), then exports as a job. null if cancelled. */
    export(src: CbzSource, opts: { includeVideos?: boolean }): Promise<CbzResult | null>;
    /** Shows an exported file in the file manager. */
    show(file: string): Promise<void>;
  };
  check: {
    /** Offline; runs as a job (null if cancelled while queued). folder: one library folder, or null for all. */
    run(folder: string | null, deep: boolean): Promise<CheckReport | null>;
    redownload(items: Array<{ folder: string, id: number, file?: string }>): Promise<RepairResult | null>;
    addUnlisted(items: Array<{ folder: string, id: number, file: string }>): Promise<RepairResult | null>;
    rebuild(folder: string): Promise<RepairResult | null>;
    /** Asks where, then writes the text; the path, or null if cancelled. */
    saveReport(text: string): Promise<string | null>;
  };
  reader: {
    progress(poolId: number): Promise<ReaderProgress | null>;
    setProgress(entry: Omit<ReaderProgress, 'updatedAt'>): Promise<ReaderProgress | null>;
    /** Synchronous, for beforeunload. */
    setProgressNow(entry: Omit<ReaderProgress, 'updatedAt'>): void;
  };
  search: {
    /** Written within 3 s (or on quit); gives the list as kept. */
    setHistory(list: SearchHistoryEntry[]): Promise<SearchHistoryEntry[]>;
  };
  jobs: {
    list(): Promise<JobInfo[]>;
    cancel(id: number): Promise<void>;
    moveUp(id: number): Promise<void>;
    /** Queues the failures again as a new job; gives its id. */
    retry(id: number): Promise<number | null>;
    clear(): Promise<void>;
    onChanged: Subscribe<JobInfo[]>;
  };
  cache: {
    stats(): Promise<CacheStats>;
    clear(): Promise<void>;
  };
  shell: {
    open(url: string): Promise<void>;
    openPath(path: string): Promise<void>;
    pickFolder(start?: string): Promise<string | null>;
  };
  app: {
    info(): Promise<AppInfo>;
  };
  onApiStatus: Subscribe<ApiStatus>;
}

interface BackupRestoreOptions { mode: 'merge' | 'replace'; folders?: Record<string, string>; keepAccount?: boolean }

interface LockStatus { hasPin: boolean; hasKey: boolean; locked: boolean; idleMin: number; waitMs: number }
