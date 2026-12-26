import { handleAnswer } from "@/platform/files/handleAnswer";
import { type KeyValueStore, openKeyValueStore } from "@/platform/storage/keyValueStore";
import { createStore } from "@/state/store";

/**
 * The files opened most recently, most recent first, for File ▸ Open Recent.
 *
 * @upstream ByteRipperApp/Documents/RecentFilesStore.swift
 * @upstream-differs a row holds a `FileSystemFileHandle`, not a path — the page
 * never sees a file's path (the File System Access API hides it), and the handle
 * is what re-opens the file *with its write access*, keeping Save in place.
 * @upstream-differs kept in IndexedDB (the web's preferences file), not
 * `UserDefaults`; the identity of a row is the file's name, the closest thing to
 * a path the page has, so two same-named files in different folders are one row.
 */

/**
 * The permission surface a browser's handle carries, typed where lib.dom stops:
 * `FileSystemFileHandle` there knows no `queryPermission` or `requestPermission`,
 * though a Chromium handle does.
 */
interface HandlePermissions {
  queryPermission?(descriptor: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
}

/**
 * How many opened files the menu is worth showing. More than a reader re-opens
 * from memory, and the menu's width is not an argument for hundreds of rows.
 *
 * @upstream ByteRipperApp/Documents/RecentFilesStore.swift#RecentFilesStore.limit
 */
export const RECENT_FILE_LIMIT = 10;

/** One row of File ▸ Open Recent: the handle that re-opens the file, and the name it shows. */
export interface RecentFileEntry {
  readonly handle: FileSystemFileHandle;
  readonly name: string;
  /**
   * The file's full path, where the desktop shell knew it (a drop, the file input): what the row
   * is re-opened by when its handle does not answer.
   *
   * @web-only upstream's row is the path
   */
  readonly path?: string | undefined;
}

export interface RecentFilesState {
  readonly rows: readonly RecentFileEntry[];
}

/**
 * One list for the whole origin, not per workspace: upstream's lives in
 * `UserDefaults`, per app, and so do these — every window and tab of the origin
 * shares what was opened last.
 *
 * @upstream ByteRipperApp/Documents/RecentFilesStore.swift
 */
export const recentFilesStore = createStore<RecentFilesState>({ rows: [] });

const DATABASE = "byteripper-recent-files";
const KEY = "recent";

let storage: KeyValueStore | undefined;
const values = (): KeyValueStore => {
  storage ??= openKeyValueStore(DATABASE);
  return storage;
};

/** Points the recent files at another store: a test's memory one. */
export function setRecentFilesStorage(store: KeyValueStore): void {
  storage = store;
}

function persist(rows: readonly RecentFileEntry[]): void {
  void values()
    .put(KEY, rows)
    .then(() => channel?.postMessage("changed"));
}

/**
 * Where a change to the list is announced to the app's other windows and the browser's other
 * tabs, which read it again: the list is the app's, so Open Recent reads alike in every window.
 *
 * @web-only upstream's windows read one `UserDefaults` list; here each window is a page
 * holding the list in a store of its own
 */
const CHANNEL = "byteripper-recent-files";
let channel: BroadcastChannel | undefined;

function listenToOtherWindows(): void {
  if (channel !== undefined || typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => {
    void values()
      .get<RecentFileEntry[]>(KEY)
      .then((stored) =>
        recentFilesStore.update(() => ({
          rows: Array.isArray(stored) ? stored : [],
        }))
      )
      .catch(() => undefined);
  };
  (channel as { unref?: () => void }).unref?.();
}

/**
 * Records a successful open: moves the file to the front, drops any older entry
 * for the same name, and caps the list at the limit. A re-open hands a fresh
 * handle to the same file, so the new one replaces the old — its grant is the
 * one the next re-open will use. Returns whether the list changed: re-opening
 * the file already at the front is the common case, and it rewrites nothing.
 *
 * @upstream ByteRipperApp/Documents/RecentFilesStore.swift#RecentFilesStore.record
 * @upstream-differs keyed by name rather than by the standardized path
 */
export function recordRecentFile(
  handle: FileSystemFileHandle,
  name: string,
  path?: string
): boolean {
  const before = recentFilesStore.getSnapshot().rows;
  const row: RecentFileEntry = path === undefined ? { handle, name } : { handle, name, path };
  const next = [row, ...before.filter((one) => one.name !== name)].slice(0, RECENT_FILE_LIMIT);
  // The common case is re-opening the file already at the front, which changes
  // nothing; the list is read by name, so the list changed only when the names,
  // in order, changed.
  // A path learnt for the file at the front changes it too: it is what a silent handle falls back on.
  const changed =
    next.length !== before.length ||
    next.some((one, at) => one.name !== before[at]?.name) ||
    (path !== undefined && before[0]?.path !== path);
  if (!changed) return false;
  recentFilesStore.update(() => ({ rows: next }));
  persist(next);
  return true;
}

/**
 * Forgets every recent file — **Clear Menu** in File ▸ Open Recent. The menu
 * then empties of its own accord: it is rebuilt from this store, so the rows are
 * gone the moment the list is.
 *
 * @upstream ByteRipperApp/Documents/RecentFilesStore.swift#RecentFilesStore.clear
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.clearRecentFiles
 * @upstream-differs the menu is emptied by rebuilding it from the store, not by
 * `removeAllItems`
 */
export function clearRecentFiles(): void {
  recentFilesStore.update(() => ({ rows: [] }));
  void values()
    .remove(KEY)
    .then(() => channel?.postMessage("changed"));
}

/**
 * Drops one row — a file that is gone, found out when re-opening it by name.
 * Rows are identified by name, and a name occurs at most once, so this is exact.
 */
export function dropRecentFile(name: string): void {
  const rows = recentFilesStore.getSnapshot().rows;
  const next = rows.filter((row) => row.name !== name);
  if (next.length === rows.length) return;
  recentFilesStore.update(() => ({ rows: next }));
  persist(next);
}

/**
 * The file a stored handle points at, its read permission asked for when it is
 * not already held. Only reading: opening changes nothing, and a browser asked for
 * writing says it is about to save changes — Save asks for writing itself when it
 * writes, so the re-opened file keeps Save in place all the same. The caller must
 * be the user gesture that may be allowed to ask — **File ▸ Open Recent**
 * clicking a row is; a launch, pruning at start, is not, and so does not call
 * this at all.
 *
 * @upstream-differs upstream re-opens by the path it kept; a browser gives the page
 * no path, only the handle, and the handle is what carries the access with it
 */
export async function fileFromRecentHandle(handle: FileSystemFileHandle): Promise<File> {
  const permissions = handle as HandlePermissions;
  // Each step in time or a `TimeoutError` (`handleAnswer`): a handle that never answers would
  // leave the open waiting for ever, and the reader with nothing on screen.
  if (permissions.queryPermission !== undefined && permissions.requestPermission !== undefined) {
    const state = await handleAnswer(permissions.queryPermission({ mode: "read" }));
    if (state !== "granted") await handleAnswer(permissions.requestPermission({ mode: "read" }));
  }
  return handleAnswer(handle.getFile());
}

/**
 * Drops rows whose file is no longer reachable. A row that cannot be opened is a
 * ghost in the menu, and the ghost outlives the file for as long as the list is
 * not touched — which can be forever. Called at launch, the way upstream prunes
 * its bookmarks.
 *
 * A row is dropped only when `getFile()` answers `NotFound`; a permission
 * refusal, or a file the reader has not yet re-allowed, is kept, so a valid file
 * is never mistaken for a deleted one.
 *
 * @upstream ByteRipperApp/Documents/RecentFilesStore.swift#RecentFilesStore.pruneMissing
 * @upstream-differs a handle that will not read is dropped only on `NotFound`,
 * never on a permission or I/O failure
 */
export async function pruneMissingRecentFiles(): Promise<void> {
  const current = recentFilesStore.getSnapshot().rows;
  if (current.length === 0) return;
  const kept: RecentFileEntry[] = [];
  for (const row of current) {
    try {
      const permissions = row.handle as HandlePermissions;
      const state =
        permissions.queryPermission === undefined
          ? "granted"
          : await handleAnswer(permissions.queryPermission({ mode: "read" }));
      // A launch has no gesture to ask with, so a not-granted handle is only
      // *read* when it already may be; the row stays, not deleted for asking.
      // One that does not answer stays too: its file may be there.
      if (state === "granted") await handleAnswer(row.handle.getFile());
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") continue;
    }
    kept.push(row);
  }
  if (kept.length === current.length) return;
  recentFilesStore.update(() => ({ rows: kept }));
  persist(kept);
}

/**
 * Reads the origin's recents back and follows them as the other windows change them, for a page
 * that opens none: it sweeps nothing, so it writes nothing.
 *
 * @web-only upstream's windows read one `UserDefaults` list
 */
export async function followRecentFiles(): Promise<void> {
  listenToOtherWindows();
  const stored = await values().get<RecentFileEntry[]>(KEY);
  if (stored !== undefined && Array.isArray(stored)) {
    recentFilesStore.update(() => ({ rows: stored }));
  }
}

/**
 * Reads the origin's recents back, then sweeps the files that are gone. Called
 * once by the shell.
 *
 * @upstream-differs upstream reads its list synchron from `UserDefaults`; this
 * reads it from IndexedDB and prunes afterwards
 */
export async function restoreRecentFiles(): Promise<void> {
  await followRecentFiles();
  await pruneMissingRecentFiles();
}
