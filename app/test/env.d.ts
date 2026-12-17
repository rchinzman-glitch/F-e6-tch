// Types for code the tests run inside the app's window (page.evaluate, waitForFunction).
// The renderer's globals are loosely typed here: the renderer's own tsconfig checks them.
declare const e6: any, S: any, Viewed: any, Dialogs: any, Searches: any, Reader: any, Follows: any,
  Tidy: any, Help: any, Browse: any, Backup: any;
declare function openViewer(...a: any[]): any;
declare function applySettings(...a: any[]): any;
declare function setSource(...a: any[]): any;
declare function reload(...a: any[]): any;
declare function visiblePosts(...a: any[]): any;
declare function queryString(...a: any[]): any;
declare function currentPost(...a: any[]): any;
declare function cycleTag(...a: any[]): any;
declare function updateCounts(...a: any[]): any;
declare function renderViewer(...a: any[]): any;
declare function renderGrid(...a: any[]): any;
declare function refreshLibraryCount(...a: any[]): any;
declare function loadMore(...a: any[]): any;
declare function renderSidebar(...a: any[]): any;
declare function repaint(...a: any[]): any;
declare function applyAppearance(...a: any[]): any;
declare function closeViewer(...a: any[]): any;
declare function toast(...a: any[]): any;
declare function h(...a: any[]): any;
interface Window { [key: string]: any }
// querySelector results used as the inputs and pictures the tests know them to be.
interface Element { value: any; selectedOptions: HTMLCollectionOf<HTMLOptionElement>; complete: boolean; naturalWidth: number; dataset: DOMStringMap; click(): void; blur(): void }
