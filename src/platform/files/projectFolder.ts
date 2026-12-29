import type { OverlayEdits, OverlayRun } from "@/core/storage/editOverlayStorage";
import type { KeptFile, KeptFolder } from "@/core/workspace/keptFolder";
import type { Workspace } from "@/core/workspace/workspace";
import type { ShellProject } from "@/platform/desktop/desktopWindows";

/**
 * The open project's folder as a window's page reaches it: through the desktop shell, which keeps
 * the folder of the one project the app has open and writes it by path
 * (`Design/DESKTOP_WINDOWS.md`, D3). The page records its window's workspace into it and keeps the
 * bytes nothing else on disk has under keys of its own — an untitled document's content, a file's
 * unsaved changes — and never names a path.
 *
 * `Job.brw/` holds `Project.json`, every window front to back, and beside it only while there are
 * any `Untitled/<key>.bin` and `Edits/<key>.bin` (`desktop/projects.cjs`).
 *
 * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder
 * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.project
 * @upstream-differs the shell's main process writes the folder; a page has no path to write by
 */
export class ProjectFolder {
  /** What this window last recorded, so an identical snapshot is not sent again. */
  private lastWritten: string | undefined;

  readonly name: string;
  private readonly bridge: ProjectBridge;
  /**
   * The project's folder as the shell names it, sent with every request: the shell takes what is
   * meant for this project only while it is the one open (G147).
   */
  private readonly path: string;
  /** Hears which project the shell has open when it refuses a record meant for this one. */
  private readonly notOpen: ((open: ShellProject | null) => void) | undefined;

  constructor(
    name: string,
    bridge: ProjectBridge,
    path = name,
    notOpen?: (open: ShellProject | null) => void
  ) {
    this.name = name;
    this.bridge = bridge;
    this.path = path;
    this.notOpen = notOpen;
  }

  /**
   * Records this window's `workspace` into the project unless it is what was recorded last.
   * Answers whether anything was sent; one that fails throws — as one the shell refuses, the
   * project no longer being the one open, whose answer names the one that is when no command is
   * moving the app between them.
   *
   * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.write
   */
  async write(workspace: Workspace): Promise<boolean> {
    const text = JSON.stringify(workspace);
    if (text === this.lastWritten) return false;
    const answer = await this.bridge.record(workspace, this.path);
    if (this.isRefused(answer)) throw new Error("That project is not open.");
    this.lastWritten = text;
    return true;
  }

  /**
   * Asks the shell whether this project is still the one open, for a window whose snapshot never
   * came to its record — its kept files refused, which name no reason: one that is not is told as
   * a refused record is (G147).
   */
  async askWhetherOpen(): Promise<void> {
    this.isRefused(await this.bridge.standing(this.path));
  }

  private isRefused(answer: ProjectStanding | undefined): boolean {
    if (answer?.notOpen !== true) return false;
    if (answer.open !== undefined) this.notOpen?.(answer.open);
    return true;
  }

  /**
   * The project's `Kept/`, written by the shell (`Design/PORT_WINDOW_07A3928_21A2889.md`, P5–P6).
   *
   * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.keptFolder
   * @upstream-differs the shell's main process holds the files; the page names them
   */
  get kept(): KeptFolder {
    const { bridge, path } = this;
    return {
      id: `project:${this.name}`,
      file: (name) => new ProjectKeptFile(bridge, name, path),
      // The shell removes what no window of the project names, once every window has said.
      removeExcept: async (names) => {
        await bridge.keeps([...names], path);
      },
    };
  }
}

/**
 * A kept file in the open project's folder, written, read, cut back and put on the disk by the
 * shell.
 *
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/UndoJournal.swift#UndoJournal.init
 * @upstream-differs the shell's main process holds the file; the page names it
 */
export class ProjectKeptFile implements KeptFile {
  readonly readsBlocks = true;
  private readonly bridge: ProjectBridge;
  private readonly name: string;
  /** The project's folder the file is under, which the shell writes only while it is open. */
  private readonly project: string | undefined;

  constructor(bridge: ProjectBridge, name: string, project?: string) {
    this.bridge = bridge;
    this.name = name;
    this.project = project;
  }

  async write(at: number, bytes: Uint8Array): Promise<void> {
    await this.bridge.kept({ op: "write", name: this.name, at, bytes }, this.project);
  }

  async read(at: number, count: number): Promise<Uint8Array> {
    return (await this.bridge.kept(
      { op: "read", name: this.name, at, count },
      this.project
    )) as Uint8Array;
  }

  /** @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/UndoJournal.swift#UndoJournal.init */
  async truncate(length: number): Promise<void> {
    await this.bridge.kept({ op: "truncate", name: this.name, at: length }, this.project);
  }

  /** @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/UndoJournal.swift#UndoJournal.synchronize */
  async synchronize(): Promise<void> {
    await this.bridge.kept({ op: "sync", name: this.name }, this.project);
  }

  async size(): Promise<number | undefined> {
    return (await this.bridge.kept({ op: "size", name: this.name }, this.project)) as
      | number
      | undefined;
  }

  /** The file stays: the project keeps it until no window names it. */
  close(): void {}
}

/**
 * What the shell says of a project that is not the one open, with `open`, the one that is, when no
 * command is moving the app between them.
 */
export interface ProjectStanding {
  readonly notOpen?: boolean;
  readonly open?: ShellProject | null;
}

/** The shell's half of a project, as its preload script exposes it. */
export interface ProjectBridge {
  /** Records the window's workspace into project `into`: refused once it is not the one open. */
  record(workspace: Workspace, into?: string): Promise<ProjectStanding | undefined>;
  /** Whether project `into` is the one open: nothing said while it is. */
  standing(into: string): Promise<ProjectStanding | undefined>;
  /**
   * The names of the files this window keeps under project `into`'s `Kept/`; the shell removes
   * the rest — while it is the one open.
   */
  keeps(names: readonly string[], into?: string): Promise<void>;
  /** A kept file under `Kept/` of project `into`, by its name; refused once it is not open. */
  kept(
    request:
      | {
          readonly op: "write";
          readonly name: string;
          readonly at: number;
          readonly bytes: Uint8Array;
        }
      | { readonly op: "read"; readonly name: string; readonly at: number; readonly count: number }
      | { readonly op: "truncate"; readonly name: string; readonly at: number }
      | { readonly op: "sync" | "size"; readonly name: string },
    into?: string
  ): Promise<Uint8Array | number | undefined>;
}

/**
 * A project's name from its folder's: without the extension.
 *
 * @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.currentProjectName
 * @upstream-differs `.brw`, not `.brp`: the two keep different workspaces (windows of one tab here,
 * windows of tabs there), so neither may take the other's folder for its own
 */
export const projectName = (folder: string): string => folder.replace(/\.brw$/i, "");

/**
 * Whether a folder's name says it is a project.
 *
 * @upstream ByteRipperApp/Workspace/RecentProjectsStore.swift#URL.isByteRipperProject
 * @upstream-differs `.brw`, as `projectName`
 */
export const isProjectFolderName = (name: string): boolean => /\.brw$/i.test(name);

/**
 * A file's changes as they are written: the length of a JSON header, the header — the size of the
 * file and the runs over it — and the bytes editing added.
 */
export function encodeEdits(edits: OverlayEdits): Uint8Array {
  const header = new TextEncoder().encode(
    JSON.stringify({ baseSize: edits.baseSize, runs: edits.runs })
  );
  const out = new Uint8Array(4 + header.length + edits.added.length);
  new DataView(out.buffer).setUint32(0, header.length, true);
  out.set(header, 4);
  out.set(edits.added, 4 + header.length);
  return out;
}

/** The changes `encodeEdits` wrote, or nothing for bytes that are not such a record. */
export function decodeEdits(bytes: Uint8Array): OverlayEdits | undefined {
  if (bytes.length < 4) return undefined;
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(0, true);
  if (4 + length > bytes.length) return undefined;
  try {
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as {
      baseSize?: unknown;
      runs?: unknown;
    };
    if (typeof header.baseSize !== "number" || !Array.isArray(header.runs)) return undefined;
    return {
      baseSize: header.baseSize,
      runs: header.runs as OverlayRun[],
      added: bytes.slice(4 + length),
    };
  } catch {
    return undefined;
  }
}
