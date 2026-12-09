import { NavigationHistory } from "@/core/navigation/navigationHistory";

/**
 * Back and Forward of the Annotations tab in the desktop shell: the places in the dumps' tabs the
 * tab was come to from, and those its Back left — stacks of its own beside each dump tab's
 * history, as upstream's Annotations window keeps.
 *
 * Every tab is a page of its own here, so a stop names the page of the dump's tab and a token for
 * the place, which that page keeps (`navigationStore`): a place holds the page's documents, which
 * no other page can hold. The stacks are kept where every page of the app reads them, so they
 * outlive the Annotations tab being closed, as upstream's window controller does.
 *
 * In a browser the annotations are a panel of the workspace, and the tab's one history holds it
 * as a place (`NOTES_PLACE`); none of this is used there.
 *
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController
 */

/**
 * A place in a dump's tab the Annotations tab was come to from, or goes on to.
 *
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.Stop
 * @upstream-differs the page of the tab and a token for the place, where upstream holds the
 * controller weakly and the place itself
 */
export interface NotesStop {
  /** @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.Stop.controller */
  readonly page: string;
  /** @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.Stop.place */
  readonly token: string;
}

interface Stops {
  /** @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.backStops */
  readonly back: readonly NotesStop[];
  /** @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.forwardStops */
  readonly forward: readonly NotesStop[];
}

/**
 * What the stops need of the app's pages: this page's name, whether another is still open, and a
 * way to send one of them back to its place. Set by the windows' channel (`annotationWindows`).
 */
export interface NotesCourier {
  readonly page: string;
  isLive(page: string): boolean;
  /** Asks `stop`'s page to come back to its place: by the Annotations tab's Back, or Forward. */
  arrive(stop: NotesStop, back: boolean): void;
}

const KEY = "byteripper-notes-stops";
const NONE: Stops = { back: [], forward: [] };
let courier: NotesCourier | undefined;
/** The stacks, where no page's storage is there to hold them: a test's. */
let held: Stops = NONE;
const listeners = new Set<() => void>();

/** Hands the stops the app's pages. */
export function setNotesCourier(given: NotesCourier | undefined): void {
  courier = given;
  changed();
}

/** This page among the app's pages, once the channel is up. */
export const notesCourierPage = (): string | undefined => courier?.page;

function storage(): Storage | undefined {
  try {
    // A page's own: Node has a global of the name that warns when touched.
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

const isStop = (one: unknown): one is NotesStop =>
  typeof one === "object" &&
  one !== null &&
  typeof (one as NotesStop).page === "string" &&
  typeof (one as NotesStop).token === "string";

function read(): Stops {
  const store = storage();
  if (store === undefined) return held;
  try {
    const value = JSON.parse(store.getItem(KEY) ?? "null") as Partial<Stops> | null;
    if (value === null) return NONE;
    return {
      back: Array.isArray(value.back) ? value.back.filter(isStop) : [],
      forward: Array.isArray(value.forward) ? value.forward.filter(isStop) : [],
    };
  } catch {
    return NONE;
  }
}

function write(stops: Stops): void {
  // As far back as a tab's own history reaches. A stop in a page since closed stays until it is
  // walked past or pushed out: a page just started may not yet have heard of every other one.
  const last = (list: readonly NotesStop[]) => list.slice(-NavigationHistory.capacity);
  const kept = { back: last(stops.back), forward: last(stops.forward) };
  const store = storage();
  if (store === undefined) held = kept;
  else {
    try {
      store.setItem(KEY, JSON.stringify(kept));
    } catch {
      held = kept;
    }
  }
  changed();
}

const isLive = (page: string): boolean =>
  courier !== undefined && (page === courier.page || courier.isLive(page));

function changed(): void {
  for (const listener of listeners) listener();
}

/** Hears the stops change — here or in another page — and the pages they name come and go. */
export function onNotesStopsChanged(listener: () => void): () => void {
  listeners.add(listener);
  const fromElsewhere = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", fromElsewhere);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", fromElsewhere);
  };
}

/** Tells the listeners that the pages the stops name have changed. */
export const notesPagesChanged = (): void => changed();

/**
 * The Annotations tab comes after `stop`'s place — a note made there, or the dump tab's Forward:
 * its Back returns there.
 *
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.cameForward
 * @upstream-differs the tab is shown by the caller, which asks for it from its own window
 */
export function notesCameForward(stop: NotesStop): void {
  const stops = read();
  write({ back: [...stops.back, stop], forward: [] });
}

/**
 * The dump tab's Back has come to the Annotations tab from `stop`'s place: its Forward goes there
 * again.
 *
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.cameBack
 * @upstream-differs the tab is shown by the caller, which asks for it from its own window
 */
export function notesCameBack(stop: NotesStop): void {
  const stops = read();
  write({ back: stops.back, forward: [...stops.forward, stop] });
}

/**
 * The last stop whose page is still open; ones closed since are passed.
 *
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.pop
 */
function pop(list: readonly NotesStop[]): { stop?: NotesStop; rest: NotesStop[] } {
  const rest = [...list];
  for (let stop = rest.pop(); stop !== undefined; stop = rest.pop()) {
    if (isLive(stop.page)) return { stop, rest };
  }
  return { rest };
}

/**
 * View ▸ Back, and the toolbar's, in the Annotations tab: to where the tab was come to from.
 *
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.navigateBack
 */
export function notesNavigateBack(): void {
  const stops = read();
  const { stop, rest } = pop(stops.back);
  write({ back: rest, forward: stops.forward });
  if (stop !== undefined) courier?.arrive(stop, true);
}

/**
 * View ▸ Forward, and the toolbar's, in the Annotations tab: to where its Back came from.
 *
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.navigateForward
 */
export function notesNavigateForward(): void {
  const stops = read();
  const { stop, rest } = pop(stops.forward);
  write({ back: stops.back, forward: rest });
  if (stop !== undefined) courier?.arrive(stop, false);
}

/** @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.canNavigateBack */
export const notesCanNavigateBack = (): boolean => read().back.some((one) => isLive(one.page));

/** @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.canNavigateForward */
export const notesCanNavigateForward = (): boolean =>
  read().forward.some((one) => isLive(one.page));

/** Forgets every stop: a test's fresh start. */
export function forgetNotesStopsForTesting(): void {
  held = NONE;
  storage()?.removeItem(KEY);
  changed();
}
