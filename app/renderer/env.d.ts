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

type TagState = 'on' | 'ex';

/** Anything h() accepts as a child: nodes, text, or nothing. */
type Kid = Node | string | number | null | undefined | false;

/** The window's state (app.js). */
interface AppState {
  settings: UiSettings;
  source: Source;
  tagStates: Map<string, TagState>;
  ratings: Record<Rating, boolean>;
  posts: Post[];
  postIds: Set<number>;
  loading: boolean;
  done: boolean;
  gen: number;
  emptyPages: number;
  selected: Set<number>;
  anchor: number | null;
  groupBy: string | null;
  cats: Map<string, TagCategory>;
  poolNames: Map<number, string>;
  saved: Set<number>;
  blRules: BlacklistRule[];
  showHidden: boolean;
  cells: Map<number, HTMLElement>;
  view: { list: Post[]; idx: number; original: boolean; external?: boolean };
}

/** One blacklist line: all of `all`, none of `none`, and at least one of `any` (if given). */
interface BlacklistRule { all: string[]; none: string[]; any: string[] }
