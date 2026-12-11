import { createStore, type Store } from "@/state/store";
import {
  EMPTY_QUERY,
  hasSubtypes,
  sameQuery,
  type UEFITreeQuery,
} from "@/tools/uefi/uefiTreeSearch";

/**
 * The names the tree's search is kept under, and the shapes of what it asks for. Kept as codes
 * and text — no word of the interface, so a change of language leaves the query as it was. What a
 * panel holds is its `UEFISearchStateStore`.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.didChange
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.isOpenKey
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.typeKey
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.subtypeKey
 * @upstream-differs a store each panel subscribes to, where upstream posts a notification;
 * `localStorage` for the panel defaults
 */
/**
 * What the bar looks for: a node by what it is called, or a pattern in what the nodes hold.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.Mode
 */
export type UEFISearchMode = "names" | "contents";

/**
 * What the Contents search asks for: the text in its field, and whether in the whole tree or in
 * the node selected when it starts.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.Content
 */
export interface UEFIContentQuery {
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.Content.text */
  readonly text: string;
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.Content.wholeTree */
  readonly wholeTree: boolean;
}

/** What one panel's search holds at a moment. */
export interface UEFISearchState {
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.query */
  readonly query: UEFITreeQuery;
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.mode */
  readonly mode: UEFISearchMode;
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.content */
  readonly content: UEFIContentQuery;
  /**
   * Whether the bar is open: the reader opens it from the tree's header, and it stays so.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.isOpen
   */
  readonly isOpen: boolean;
  /** Moves on each time the field is asked to take the keyboard (Edit ▸ Find in the tree). */
  readonly focusToken: number;
}

const EMPTY_CONTENT: UEFIContentQuery = { text: "", wholeTree: true };

/**
 * One stored record for the whole bar, where upstream keeps a key apiece.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.textKey
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.modeKey
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.contentTextKey
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchSettings.contentFromSelectionKey
 */
export const SEARCH_KEY = "byteripper.uefiSearch";

/**
 * The state a stored string describes, or the empty one when it holds nothing of that
 * shape. A code is a number, and "none" is no number at all.
 */
export function parseSearchState(stored: string | null): UEFISearchState {
  const empty: UEFISearchState = {
    query: EMPTY_QUERY,
    mode: "names",
    content: EMPTY_CONTENT,
    isOpen: false,
    focusToken: 0,
  };
  if (stored === null) return empty;
  try {
    const value = JSON.parse(stored) as {
      text?: unknown;
      type?: unknown;
      subtype?: unknown;
      isOpen?: unknown;
      mode?: unknown;
      contentText?: unknown;
      contentFromSelection?: unknown;
    };
    const code = (one: unknown): number | undefined =>
      typeof one === "number" && Number.isInteger(one) && one >= 0 && one <= 0xff ? one : undefined;
    const type = code(value.type);
    return {
      query: {
        text: typeof value.text === "string" ? value.text : "",
        type,
        subtype: hasSubtypes(type) ? code(value.subtype) : undefined,
      },
      mode: value.mode === "contents" ? "contents" : "names",
      // Stored as "from the selection", so a bench that never touched the box searches the whole
      // tree.
      content: {
        text: typeof value.contentText === "string" ? value.contentText : "",
        wholeTree: value.contentFromSelection !== true,
      },
      isOpen: value.isOpen === true,
      focusToken: 0,
    };
  } catch {
    return empty;
  }
}

function stored(): UEFISearchState {
  try {
    return parseSearchState(localStorage.getItem(SEARCH_KEY));
  } catch {
    return parseSearchState(null);
  }
}

/** The stored record's fields, one per thing the bar asks for, as upstream keeps a key apiece. */
function record(state: UEFISearchState): Record<string, unknown> {
  return {
    text: state.query.text,
    type: state.query.type,
    subtype: state.query.subtype,
    isOpen: state.isOpen,
    mode: state.mode,
    contentText: state.content.text,
    contentFromSelection: !state.content.wholeTree,
  };
}

/**
 * Writes back the fields `next` changed from `previous`, and only those, over what is stored now:
 * another pane's panel may have stored a field since, and a change of the query here does not
 * take its mode, scope or open bar back to this panel's.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.set
 * @upstream-differs one record read, merged and written again, where upstream sets a key apiece
 */
function remember(previous: UEFISearchState, next: UEFISearchState): void {
  const before = record(previous);
  const after = record(next);
  const changed = Object.keys(after).filter((key) => before[key] !== after[key]);
  if (changed.length === 0) return;
  try {
    const current = record(stored());
    for (const key of changed) current[key] = after[key];
    localStorage.setItem(SEARCH_KEY, JSON.stringify(current));
  } catch {
    // A private window keeps the query for the tab alone.
  }
}

/**
 * One panel's search: whether its bar is open, what it asks for and where.
 *
 * Every UEFI Structure panel — a pane's, a part panel's — has its own, and no panel follows
 * another's; only the pattern goes from one to the next, as it does between Find bars. A pane's
 * panel starts from what the last one left in the panel defaults and leaves its own there for the
 * next; a part panel starts shut and keeps what it changes to itself.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState
 */
export interface UEFISearchStateStore extends Store<UEFISearchState> {
  /**
   * Whether a change goes back to the defaults too, for the next panel.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.isStored
   */
  readonly isStored: boolean;
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.query */
  readonly setQuery: (query: UEFITreeQuery) => void;
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.mode */
  readonly setMode: (mode: UEFISearchMode) => void;
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.content */
  readonly setContent: (content: UEFIContentQuery) => void;
  /** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.isOpen */
  readonly setOpen: (isOpen: boolean) => void;
  /**
   * Edit ▸ Find with the keyboard in the tree or its details: the bar opens and the cursor goes
   * to the field.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.findPattern
   */
  readonly openForFind: () => void;
}

function searchState(initial: UEFISearchState, isStored: boolean): UEFISearchStateStore {
  const store = createStore<UEFISearchState>(initial);
  const change = (produce: (current: UEFISearchState) => UEFISearchState) =>
    store.update((current) => {
      const next = produce(current);
      if (next !== current && isStored) remember(current, next);
      return next;
    });
  return {
    ...store,
    isStored,
    setQuery: (query) =>
      change((current) => (sameQuery(current.query, query) ? current : { ...current, query })),
    setMode: (mode) =>
      change((current) => (current.mode === mode ? current : { ...current, mode })),
    setContent: (content) =>
      change((current) =>
        current.content.text === content.text && current.content.wholeTree === content.wholeTree
          ? current
          : { ...current, content }
      ),
    setOpen: (isOpen) =>
      change((current) => (current.isOpen === isOpen ? current : { ...current, isOpen })),
    openForFind: () =>
      change((current) => ({ ...current, isOpen: true, focusToken: current.focusToken + 1 })),
  };
}

/**
 * A pane's panel's search: from what the last one left in the defaults.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.forWindow
 * @upstream-differs a panel of either pane, the two of a window being two panels here as there
 */
export const searchStateForWindow = (): UEFISearchStateStore => searchState(stored(), true);

/**
 * A part panel's search: shut, and starting from what was last asked for, so the reader does
 * not type it again.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.forPart
 */
export const searchStateForPart = (): UEFISearchStateStore =>
  searchState({ ...stored(), isOpen: false }, false);

/** The search of each panel on screen, by the element that holds its tree and its details. */
const scopes = new WeakMap<Element, UEFISearchStateStore>();

/**
 * Gives the panel whose tree and details `element` holds its search, so Edit ▸ Find finds it;
 * answers what takes it back.
 *
 * @web-only upstream's menu reaches the panel through the responder chain
 */
export function registerSearchScope(element: Element, state: UEFISearchStateStore): () => void {
  scopes.set(element, state);
  return () => {
    if (scopes.get(element) === state) scopes.delete(element);
  };
}

/**
 * A callback ref for the element that holds a panel's tree and its details: registers `state`
 * for whichever element is mounted under it, and takes it back when that element goes. The
 * element comes and goes with the tree — not there while the image is read, a new one after it
 * is read again — so registering once, on the panel's first render, would leave ⌘F nothing to
 * find.
 *
 * @web-only upstream's menu reaches the panel through the responder chain
 */
export function searchScopeRef(state: UEFISearchStateStore): (element: Element | null) => void {
  let release: (() => void) | undefined;
  return (element) => {
    release?.();
    release = element === null ? undefined : registerSearchScope(element, state);
  };
}

/**
 * Edit ▸ Find with the keyboard in the tree or its details: that panel's search, not the dump's.
 * The bar opens and the cursor goes to the field.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.findPattern
 */
export function openTreeSearch(element: Element | null = document.activeElement): void {
  const scope = element?.closest("[data-uefi-search-scope]");
  if (scope == null) return;
  scopes.get(scope)?.openForFind();
}

/**
 * Whether the keyboard is in the tree's panel, where ⌘F is the tree's search.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.findPattern
 */
export const keyboardIsInTreePanel = (element: Element | null): boolean =>
  element?.closest("[data-uefi-search-scope]") != null;
