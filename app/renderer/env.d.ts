// Globals the window gets from preload.js.
declare const e6: E6Bridge;

/** What the grid shows. */
type Source =
  | { type: 'latest' }
  | { type: 'pool'; id: number; name?: string }
  | { type: 'set'; shortname: string; name?: string }
  | { type: 'fav'; user: string }
  | { type: 'post'; id: number; opened?: boolean }
  | { type: 'library'; target?: { category: string; name: string } | null }
  | { type: 'browse' };

/** on: must have; ex: must not have; any: at least one of the "any" tags. */
type TagState = 'on' | 'ex' | 'any';

/** Anything h() accepts as a child: nodes, text, or nothing. */
type Kid = Node | string | number | null | undefined | false;

/** The window's state (app.js). */
interface AppState {
  settings: UiSettings;
  notArtists: Set<string>;
  source: Source;
  tagStates: Map<string, TagState>;
  ratings: Record<Rating, boolean>;
  posts: Post[];
  postIds: Set<number>;
  loading: boolean;
  done: boolean;
  gen: number;
  emptyPages: number;
  /** Pages in a row that Hide (viewed) left empty; paging pauses after 3. */
  viewedEmpty: number;
  viewedPaused: boolean;
  selected: Set<number>;
  anchor: number | null;
  groupBy: string | null;
  cats: Map<string, TagCategory>;
  poolNames: Map<number, string>;
  saved: Set<number>;
  removed: Set<number>;
  newIds: Set<number>;
  focusId: number | null;
  blRules: BlacklistRule[];
  showHidden: boolean;
  cells: Map<number, HTMLElement>;
  view: { list: Post[]; idx: number; original: boolean; external?: boolean };
}


/** Only defined when main/ loads blacklist.js through require. */
declare var module: { exports: unknown } | undefined;

/** renderer/shortcuts.js, loaded as a plain script (it also exports itself for the docs script). */
declare const SHORTCUTS: ShortcutDef[];
declare function keyLabel(combo: string): string;
declare const CONTEXT_NAMES: Record<ShortcutContext, string>;
declare const COMBO_RE: RegExp;

/** renderer/blacklist.js, loaded as a plain script (it also exports itself for main/). */
declare const Blacklist: {
  parse(text: unknown): BlacklistRule[];
  matches(rules: BlacklistRule[], post: Post): boolean;
  singleTags(rules: BlacklistRule[]): Set<string>;
  tagSetOf(post: Post): Set<string>;
};
