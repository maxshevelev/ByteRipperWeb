import type { ByteSource, Bytes } from "@/core/storage/byteStorage";
import type { ScratchStore } from "@/core/storage/scratchStore";

/**
 * Somewhere private to put a copy of a document's content.
 *
 * This is the browser's answer to upstream's `TemporaryFileStore`. The
 * origin-private file system is a real filesystem the page owns outright: no
 * picker, no permission prompt, not visible to the user, and — the part that
 * matters here — its files come back as `File` objects, which are exactly the
 * `ByteSource` the storage layer already reads through.
 *
 * Two things need it. `EditOverlayStorage`'s materialisation valve, which folds
 * a piece list that has grown too long into a fresh base; and Duplicate, whose
 * copy has to go on reading the content it was taken from after the original
 * has been edited or saved over.
 *
 * `src/core` may not reach any of this, which is why it names
 * {@link ScratchStore} and this implements it.
 *
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporaryFileStore.swift#TemporaryFileStore
 * @upstream-differs origin-private storage rather than a temporary directory
 */
export class OpfsScratchStore implements ScratchStore {
  /** @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporaryFileStore.swift#TemporaryFileStore.directory */
  private readonly prefix: string;
  private readonly written: string[] = [];
  private counter = 0;

  /**
   * @param prefix Distinguishes one store's files from another's. Each document
   * gets its own store, so its scratch goes when it does.
   *
   * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporaryFileStore.swift#TemporaryFileStore.init
   */
  constructor(
    prefix = `scratch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  ) {
    this.prefix = prefix;
    holdForThisPage(prefix);
  }

  /**
   * Whether this page has an origin-private file system at all. Having the call
   * is not enough: a page with no origin of its own — the single-file build
   * opened from disk, `file://` — has it, and Chrome refuses it there with a
   * SecurityError ("certain files are unsafe for access…"): a join, which
   * snapshots what it joined into it, failed with that message there, and so
   * would every other use. Answered no, each takes its way without one.
   */
  static isAvailable(): boolean {
    return (
      typeof navigator !== "undefined" &&
      navigator.storage?.getDirectory !== undefined &&
      globalThis.origin !== "null"
    );
  }

  /**
   * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporaryFileStore.swift#TemporaryFileStore.createTempURL
   * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporaryFileStore.swift#TemporaryFileStore.reserveTempURL
   * @upstream-differs writes the content and hands back a source: there is no path to give a caller
   */
  async write(content: AsyncIterable<Bytes>): Promise<ByteSource> {
    const root = await navigator.storage.getDirectory();
    const name = `${this.prefix}-${this.counter++}.bin`;
    const handle = await root.getFileHandle(name, { create: true });

    const stream = await handle.createWritable();
    try {
      for await (const chunk of content) await stream.write(chunk);
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => undefined);
      await root.removeEntry(name).catch(() => undefined);
      throw error;
    }

    this.written.push(name);
    // A `File` is a `ByteSource`, so the storage above reads it exactly as it
    // reads a file the user opened.
    return await handle.getFile();
  }

  /**
   * Drops everything but the newest write.
   *
   * The overlay reads through its previous base until the moment it swaps, so
   * this is called after the swap and never before.
   *
   * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporaryFileStore.swift#TemporaryFileStore.removeAll
   */
  async releaseAllButLatest(): Promise<void> {
    const doomed = this.written.splice(0, Math.max(0, this.written.length - 1));
    await this.remove(doomed);
  }

  /**
   * Drops everything. Called when the document that owns this store closes.
   *
   * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporaryFileStore.swift#TemporaryFileStore.removeAll
   */
  async releaseAll(): Promise<void> {
    const doomed = this.written.splice(0);
    await this.remove(doomed);
  }

  private async remove(names: readonly string[]): Promise<void> {
    if (names.length === 0) return;
    const root = await navigator.storage.getDirectory().catch(() => undefined);
    if (root === undefined) return;
    // A scratch file that will not delete is wasted quota and nothing worse, so
    // a failure here must not fail the operation that triggered it.
    await Promise.all(names.map((name) => root.removeEntry(name).catch(() => undefined)));
  }
}

/**
 * Deletes scratch files left by a session that ended badly.
 *
 * A crash or a killed tab leaves its files behind; nothing else will ever read
 * them, and without this they accumulate against the origin's quota until the
 * browser starts refusing writes. Run once at startup, and only against files
 * matching the naming scheme above so nothing else in the origin's storage is
 * touched.
 *
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporarySession.swift#TemporarySession.removeAbandoned
 * @upstream-differs a file goes when no live page holds its store's lock, found by its name in the
 *   origin's one private folder: there is no folder per process to lock, and every store's lock is
 *   held from the moment it is made, so no file of this scheme is without one while it is in use
 */
export async function sweepOrphanedScratch(): Promise<void> {
  if (!OpfsScratchStore.isAvailable()) return;
  try {
    // Another page of this origin — another window of the desktop shell, another tab — may be
    // reading its scratch right now: what a live page holds is not an orphan.
    const held = await heldPrefixes();
    const root = await navigator.storage.getDirectory();
    const directory = root as FileSystemDirectoryHandle & {
      keys?: () => AsyncIterableIterator<string>;
    };
    if (directory.keys === undefined) return;
    for await (const name of directory.keys()) {
      const match = /^(scratch-[0-9a-z]+-[0-9a-z]+)-\d+(?:-[0-9a-f]+)?\.bin$/.exec(name);
      if (match !== null && !held.has(match[1] ?? "")) {
        await root.removeEntry(name).catch(() => undefined);
      }
    }
  } catch {
    // No origin-private filesystem, or no permission to enumerate it.
  }
}

/**
 * What a store's lock is named by, before its prefix: the lock a sweep looks for.
 *
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporarySession.swift#TemporarySession.lockName
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporarySession.swift#TemporarySession.prefix
 * @upstream-differs one name for the lock, the store's own prefix after it, where upstream names
 *   the folder by a prefix and the lock file in it
 */
const LOCK_PREFIX = "byteripper-scratch:";

/**
 * Holds `prefix` for as long as this page lives, so a sweep in another page leaves its files be.
 * The browser lets the lock go with the page, however it ends.
 *
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporarySession.swift#TemporarySession
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/TemporarySession.swift#TemporarySession.init
 * @upstream-differs a Web Lock named for each store, held by the page, where upstream's process
 *   holds a file lock in a folder of its own: the origin's private storage has no file locks, and
 *   it is every page's of that origin at once
 */
export function holdForThisPage(prefix: string): void {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  void locks?.request(`${LOCK_PREFIX}${prefix}`, () => new Promise<void>(() => undefined));
}

/** The prefixes a live page of this origin holds. */
async function heldPrefixes(): Promise<Set<string>> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  const state = await locks?.query().catch(() => undefined);
  const names = [...(state?.held ?? []), ...(state?.pending ?? [])].map((one) => one.name ?? "");
  return new Set(
    names
      .filter((name) => name.startsWith(LOCK_PREFIX))
      .map((name) => name.slice(LOCK_PREFIX.length))
  );
}
