/**
 * The file system a code-analysis store lies on, as the store asks it: read a file, write one
 * atomically, list a folder, say what a path is, remove, make a folder. Paths are absolute and
 * `/`-separated, the store's root joined with the names upstream's layout gives.
 *
 * In the desktop shell the main process answers it from the disk under `userData`; in tests a
 * `MemoryStoreFiles` does.
 *
 * @web-only upstream's store calls `FileManager` and `Data(contentsOf:)` directly and
 * synchronously; the shell's main process must not block every window on disk IO, so here every
 * call is asynchronous and goes through this interface, which also keeps `src/core` free of Node
 */
export interface StoreFiles {
  /** The file's bytes; undefined when there is no file there (or a folder). */
  read(path: string): Promise<Uint8Array | undefined>;
  /**
   * Writes `data` so that a reader sees the old file or the new one, never part of either:
   * `Data.write(to:options: .atomic)`. Makes the folders above it.
   */
  write(path: string, data: Uint8Array): Promise<void>;
  /** The names in a folder, in no particular order; empty when it is not one. */
  list(path: string): Promise<string[]>;
  /** What is at `path`: a file, a folder, or nothing. */
  kind(path: string): Promise<"file" | "directory" | undefined>;
  /** Removes a file, or a folder and all it holds; nothing there is no error. */
  remove(path: string): Promise<void>;
  /** Makes a folder and those above it; one already there is no error. */
  makeDirectory(path: string): Promise<void>;
}

/**
 * Whether Windows makes a file or a folder of this name as it is: not a device's name (CON, PRN,
 * AUX, NUL, COM1–COM9, LPT1–LPT9, in any case, with an extension or without), and not ending in a
 * dot or a space, which Windows drops. A name the server gives — a store's identity, a recipe, a
 * library entry's id — becomes a path in the mirror.
 *
 * @web-only upstream's mirror lives on macOS, which takes every safe name as it is; the shell
 * runs on Windows too
 */
export function isPortableName(name: string): boolean {
  if (name.endsWith(".") || name.endsWith(" ")) return false;
  const stem = (name.split(".")[0] ?? "").toUpperCase();
  return !/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/u.test(stem);
}

/** `parent/name`, without doubling a slash. */
export function joinPath(parent: string, ...names: string[]): string {
  let path = parent;
  for (const name of names) path = path.endsWith("/") ? `${path}${name}` : `${path}/${name}`;
  return path;
}

/** The last name of a path. */
export function lastPathComponent(path: string): string {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** The folder a path is in. */
export function deletingLastPathComponent(path: string): string {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const at = trimmed.lastIndexOf("/");
  return at <= 0 ? "/" : trimmed.slice(0, at);
}

/**
 * A file system held in memory: what the store's tests run on, and what a test writes the exact
 * on-disk layout of a store into.
 *
 * @web-only the tests' stand-in for a folder on disk; upstream's tests use a temporary directory
 */
export class MemoryStoreFiles implements StoreFiles {
  private readonly files = new Map<string, Uint8Array>();
  private readonly folders = new Set<string>(["/"]);

  private static normal(path: string): string {
    return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  }

  async read(path: string): Promise<Uint8Array | undefined> {
    const data = this.files.get(MemoryStoreFiles.normal(path));
    return data === undefined ? undefined : data.slice();
  }

  async write(path: string, data: Uint8Array): Promise<void> {
    const normal = MemoryStoreFiles.normal(path);
    if (this.folders.has(normal)) throw new Error(`${normal} is a folder`);
    await this.makeDirectory(deletingLastPathComponent(normal));
    this.files.set(normal, data.slice());
  }

  async list(path: string): Promise<string[]> {
    const normal = MemoryStoreFiles.normal(path);
    if (!this.folders.has(normal)) return [];
    const prefix = normal === "/" ? "/" : `${normal}/`;
    const names = new Set<string>();
    for (const each of [...this.files.keys(), ...this.folders]) {
      if (each.length > prefix.length && each.startsWith(prefix)) {
        const rest = each.slice(prefix.length);
        if (!rest.includes("/")) names.add(rest);
      }
    }
    return [...names];
  }

  async kind(path: string): Promise<"file" | "directory" | undefined> {
    const normal = MemoryStoreFiles.normal(path);
    if (this.files.has(normal)) return "file";
    return this.folders.has(normal) ? "directory" : undefined;
  }

  async remove(path: string): Promise<void> {
    const normal = MemoryStoreFiles.normal(path);
    this.files.delete(normal);
    if (!this.folders.has(normal) || normal === "/") return;
    const prefix = `${normal}/`;
    for (const key of [...this.files.keys()]) if (key.startsWith(prefix)) this.files.delete(key);
    for (const key of [...this.folders])
      if (key === normal || key.startsWith(prefix)) this.folders.delete(key);
  }

  async makeDirectory(path: string): Promise<void> {
    let normal = MemoryStoreFiles.normal(path);
    while (normal !== "/" && normal !== "") {
      if (this.files.has(normal)) throw new Error(`${normal} is a file`);
      this.folders.add(normal);
      normal = deletingLastPathComponent(normal);
    }
  }
}
