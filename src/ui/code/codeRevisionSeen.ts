import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import type { SHA256Digest } from "@/core/codeAnalysis/models";

/**
 * The revision a function was last seen at, and the code it had then — kept between launches,
 * per module and reading (recipe). With it the panel knows, when it opens, which functions changed
 * while the app was closed: a function whose code reads otherwise than it did when the reader last
 * saw it is new to them, and shows the mark and the comparison it stands for.
 *
 * The artifact itself is not kept: the revision in a record names the code in the store, and that
 * is read again when the mark is put up.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#SeenRecord
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#SeenRecord.init
 */
export interface SeenRecord {
  /**
   * The revision the reader last saw the function at.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#SeenRecord.revision
   */
  readonly revision: number;
  /**
   * The function as it read then: a digest of its name, signature and C.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#SeenRecord.fingerprint
   */
  readonly fingerprint: string;
}

/** @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#SeenRecord */
export const SeenRecord = {
  /**
   * The digest that stands for a function's code in a record.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#SeenRecord.fingerprint
   */
  fingerprint(name: string, signature: string | undefined, c: string | undefined): string {
    return CodeArtifact.fingerprint(name, signature, c);
  },

  /** Whether two records say the same, as Swift's synthesised `Equatable` compares them. */
  same(a: SeenRecord | undefined, b: SeenRecord | undefined): boolean {
    return a?.revision === b?.revision && a?.fingerprint === b?.fingerprint;
  },
};

/** One reading's records, as they are kept: `{"0x9A0629E": {"revision": 54, "fingerprint": …}}`. */
type Records = Record<string, SeenRecord>;

/**
 * The storage the records and the switch are kept in: the page's `localStorage`, which every page
 * of the app shares — every tab of the browser edition, every window of the desktop shell.
 * Undefined where a page has none, or refuses it.
 */
function storage(): Storage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The prefix of the keys the records are kept under: one key a reading,
 * `byteripper.codeRevisionSeen/<module>/<recipe>`.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.key
 * @upstream-differs a key a reading, where upstream keeps every reading under one key: a page's
 * storage is small (5 MB an origin in Chromium, shared with the app's other settings), and one
 * blob of every module's records would fill it and be parsed whole on every read and write
 */
const PREFIX = "byteripper.codeRevisionSeen/";

/**
 * The one key earlier development builds kept every reading under. Never released, so it is not
 * read; it is taken out once, so that it holds none of the storage.
 */
const RETIRED_KEY = "byteripper.codeRevisionSeen";
let retiredRemovedFrom: Storage | undefined;

function removeRetired(from: Storage): void {
  if (retiredRemovedFrom === from) return;
  retiredRemovedFrom = from;
  try {
    from.removeItem(RETIRED_KEY);
  } catch {
    // Nothing to take out where nothing can be.
  }
}

/**
 * One reading's records as they are kept.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.load
 */
function load(from: Storage | undefined, reading: string): Records {
  if (from === undefined) return {};
  removeRetired(from);
  try {
    const text = from.getItem(PREFIX + reading);
    if (text === null) return {};
    return decode(JSON.parse(text));
  } catch {
    return {};
  }
}

/**
 * The records as JSON reads them. One record that is not a record makes the reading's whole
 * entry unreadable, as `JSONDecoder` finds it: the reading is then a first open.
 */
function decode(value: unknown): Records {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const read: Records = {};
  for (const [key, record] of Object.entries(value)) {
    if (typeof record !== "object" || record === null) return {};
    const { revision, fingerprint } = record as Partial<SeenRecord>;
    if (
      typeof revision !== "number" ||
      !Number.isInteger(revision) ||
      typeof fingerprint !== "string"
    ) {
      return {};
    }
    read[key] = { revision, fingerprint };
  }
  return read;
}

/**
 * The readings saved and not yet written, and the storage they go to. A move in the code panel
 * saves its reading; the storage holds every reading of every module, so it is written once the
 * moves pause — at most `writeDelay` later, and when the page goes — not on each move.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.pending
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.pendingDefaults
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.writeScheduled
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.quitObserver
 */
let pending = new Map<string, Records>();
let pendingStorage: Storage | undefined;
let writeScheduled = false;
let quitObserved = false;

/**
 * Each reading as this page last read it from the storage or wrote it there: what a write tells
 * this page's changes by. An entry the page's records hold otherwise than this is one the page
 * changed; any other entry is left as the storage has it, which another page may have changed.
 */
let known = new Map<string, Records>();
let knownStorage: Storage | undefined;

function knownIn(into: Storage, reading: string): Records | undefined {
  return knownStorage === into ? known.get(reading) : undefined;
}

function remember(into: Storage, reading: string, records: Records): void {
  if (knownStorage !== into) {
    known = new Map();
    knownStorage = into;
  }
  known.set(reading, records);
}

/**
 * This page's records of a reading laid over what the storage holds now: an entry this page
 * changed since it last read or wrote the reading — set, moved or taken out — is this page's;
 * every other is the storage's.
 */
function merged(ours: Records, base: Records | undefined, stored: Records): Records {
  if (base === undefined) return { ...stored, ...ours };
  const result: Records = { ...stored };
  for (const key of new Set([...Object.keys(ours), ...Object.keys(base)])) {
    const mine = ours[key];
    if (SeenRecord.same(mine, base[key])) continue;
    if (mine === undefined) delete result[key];
    else result[key] = mine;
  }
  return result;
}

/** Told whenever the switch moves, in this page or in another of the app's. */
const trackingListeners = new Set<() => void>();

/**
 * The readings each function and description was last seen at, kept between launches: what
 * the Code panel puts up as New when it opens.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen
 * @upstream-differs kept in the page's `localStorage`, which every page of the app shares, where
 * upstream keeps them in the app's defaults; a key a reading (`PREFIX`) where upstream has one for
 * all; written when the page goes (`pagehide`) where upstream writes when the app quits. Several
 * tabs and windows on one reading are usual here, so a write lays this page's changed entries over
 * what the storage holds rather than replacing the reading (upstream's one process lets the last
 * pane win), and a switch-off another page makes drops what this page saved before it. A write
 * the storage refuses stays waiting for the next, where upstream's defaults never refuse one.
 */
export const CodeRevisionSeen = {
  /**
   * What was kept for one reading: each function's entry and its record.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.records
   */
  records(module: SHA256Digest, recipe: string): Map<string, SeenRecord> {
    const reading = name(module, recipe);
    const from = storage();
    const held = pendingStorage === from ? pending.get(reading) : undefined;
    if (held !== undefined) return new Map(Object.entries(held));
    const kept = load(from, reading);
    if (from !== undefined) remember(from, reading, kept);
    return new Map(Object.entries(kept));
  },

  /** @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.writeDelay */
  writeDelay: 1000,

  /**
   * Keeps a reading's records; a reading with none is taken out of the storage.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.save
   */
  save(records: ReadonlyMap<string, SeenRecord>, module: SHA256Digest, recipe: string): void {
    const into = storage();
    if (pendingStorage !== into) pending = new Map();
    pendingStorage = into;
    pending.set(name(module, recipe), Object.fromEntries(records));
    if (!quitObserved && typeof window !== "undefined") {
      quitObserved = true;
      window.addEventListener("pagehide", () => CodeRevisionSeen.write());
    }
    if (writeScheduled) return;
    writeScheduled = true;
    setTimeout(() => CodeRevisionSeen.write(), CodeRevisionSeen.writeDelay);
  },

  /**
   * Forgets what waits to be written: the storage it was for is gone.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.dropPending
   */
  dropPending(): void {
    pending = new Map();
    pendingStorage = undefined;
  },

  /**
   * Writes the readings saved since the last write: each into its own key, laid over what the
   * storage holds for it now. A reading the storage refuses stays waiting for the next write.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.write
   */
  write(): void {
    writeScheduled = false;
    // Only into the storage it was saved for, while that is the storage.
    const into = pendingStorage;
    if (into === undefined || into !== storage() || pending.size === 0) return;
    removeRetired(into);
    const refused = new Map<string, Records>();
    for (const [reading, records] of pending) {
      const all = merged(records, knownIn(into, reading), load(into, reading));
      try {
        if (Object.keys(all).length === 0) into.removeItem(PREFIX + reading);
        else into.setItem(PREFIX + reading, JSON.stringify(all));
        remember(into, reading, all);
      } catch {
        // A storage that is full or refused: the reading waits for the next write.
        refused.set(reading, records);
      }
    }
    pending = refused;
    pendingStorage = refused.size > 0 ? into : undefined;
  },

  // MARK: - Whether the marks are kept at all

  /**
   * The key Settings ▸ Code Analysis writes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.tracksNewMarksKey
   */
  tracksNewMarksKey: "byteripper.tracksNewCodeMarks",

  /**
   * Whether a function or a description a revision changed is put up as New. On with nothing
   * stored.
   *
   * Off means every change counts as read the moment it is on screen: no mark, no banner, and the
   * records go on being written — each pane drawn records what it shows as seen at its revision.
   * Switching the marks off forgets every reading's records: a reading with none is a first open,
   * which is seeded as seen and marks nothing. So a module not opened while the marks were off is
   * not, once they are on again, marked for every change it took in that time; a module opened
   * then is as far along as what was on screen. With the marks back on, the next revision that
   * changes a function marks it, as before.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.tracksNewMarks
   */
  tracksNewMarks(): boolean {
    try {
      return storage()?.getItem(CodeRevisionSeen.tracksNewMarksKey) !== "false";
    } catch {
      return true;
    }
  },

  /**
   * Moves the switch, and tells the panes on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.set
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.trackingDidChange
   */
  set(tracksNewMarks: boolean): void {
    const was = CodeRevisionSeen.tracksNewMarks();
    try {
      storage()?.setItem(CodeRevisionSeen.tracksNewMarksKey, tracksNewMarks ? "true" : "false");
    } catch {
      // A page whose storage is refused keeps the switch for its own life only.
    }
    // Forgotten before the panes hear of it: each then records its own reading as seen, and that
    // record stays.
    if (was && !tracksNewMarks) CodeRevisionSeen.clear();
    toldTracking();
  },

  /**
   * Calls `handler` whenever the switch moves, in this page or another of the app's; the caller
   * keeps what it returns, which stops it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.observeTracking
   */
  observeTracking(handler: () => void): () => void {
    trackingListeners.add(handler);
    return () => trackingListeners.delete(handler);
  },

  /**
   * Forgets everything kept.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.clear
   */
  clear(): void {
    forgetHeld();
    const from = storage();
    if (from === undefined) return;
    removeRetired(from);
    try {
      const keys: string[] = [];
      for (let index = 0; index < from.length; index++) {
        const key = from.key(index);
        if (key?.startsWith(PREFIX)) keys.push(key);
      }
      for (const key of keys) from.removeItem(key);
    } catch {
      // Nothing was kept where nothing can be.
    }
  },
};

function toldTracking(): void {
  for (const listener of [...trackingListeners]) listener();
}

/** Forgets what this page saved and what it last read: the records it stood on are gone. */
function forgetHeld(): void {
  pending = new Map();
  pendingStorage = undefined;
  known = new Map();
  knownStorage = undefined;
}

// Another page of the app moved the switch: the key changed under this one. Switched off there,
// every reading's records went with it, and what this page saved before that is not written over
// them: its panes record their own readings again as they hear of the switch.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => storageChanged(event.key, event.newValue));
}

/**
 * Another page of the app changed the storage under `key` (`null`: cleared it all) to `newValue`.
 *
 * @web-only the storage is shared by the app's pages, which tell each other through its `storage`
 * event; exported for a test, which has no window to raise one
 */
export function storageChanged(key: string | null, newValue: string | null): void {
  if (key === null) forgetHeld();
  else if (key === CodeRevisionSeen.tracksNewMarksKey && newValue === "false") forgetHeld();
  if (key === CodeRevisionSeen.tracksNewMarksKey || key === null) toldTracking();
}

/** @upstream Packages/CodeView/Sources/CodeView/CodeRevisionSeen.swift#CodeRevisionSeen.name */
function name(module: SHA256Digest, recipe: string): string {
  return `${module.hex}/${recipe}`;
}
