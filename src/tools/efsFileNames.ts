import type {
  FileTable,
  FileTableEFSEntry,
  FileTableEntry,
  FileTableResolution,
} from "@/firmware/me/data/fileTable";
import { mfitFileTable, mfitToolLabel } from "@/firmware/me/data/mfitFileTables";
import type { EFSVolume } from "@/firmware/me/models/fileSystemFacts";

/**
 * What an EFS volume's files are called, and what the file table says about
 * them, looked up in `FileTable.dat` (upstream `efs_anl`, MEA.py 8817).
 *
 * An EFS volume needs *two* tables, which is what makes this a value of its own
 * rather than the MFS lookup with another key. `EFST` says where each file sits
 * in the volume's data area and what it is called; the `FTBL` rows beside it —
 * keyed by the same file ID — hold the path and the Integrity flag. The engine
 * has already used the halves it needs to cut the data area into files
 * (`EFSVolume.files`); what is looked up here is the text, which the result
 * model never carries (reference/result-model.md): the name, the path and the
 * flags the table states about each file.
 *
 * `.none` is a panel with nothing looked up: before the table arrives, and on a
 * machine that cannot reach the database. The engine's file list is then empty
 * too — a volume whose pages carry no directory has nothing to list without the
 * table — so there is nothing to name.
 *
 * Ported from `Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift`.
 */
export class EFSFileNames {
  /**
   * File ID → the `EFST` record that names it.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.names
   */
  readonly names: ReadonlyMap<number, FileTableEFSEntry>;

  /**
   * File ID → the `FTBL` record that gives it a path and its flags. Missing
   * where no row claims the file — upstream prints an error and stores the file
   * anyway (MEA.py 8936), and the row here keeps its name.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.records
   */
  readonly records: ReadonlyMap<number, FileTableEntry>;

  /**
   * Which table the lookup read, and whether either half of it was assumed
   * rather than named by the MFS volume beside this one. `undefined` when
   * nothing was looked up.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.resolution
   */
  readonly resolution: FileTableResolution | undefined;

  /**
   * The table revision the EFS System page names (`dictionaryRevision`).
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.revision
   */
  readonly revision: number | undefined;

  /**
   * Whether that platform and dictionary carry an `EFST` at all, so the panel
   * can tell "no table for this volume" from "a table that named nothing in it".
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.hasTable
   */
  readonly hasTable: boolean;

  /**
   * The Flash Image Tool whose table named the files (`18.0.10.2285`), where
   * the engine located them with one (`EFSVolume.fileTable`). `undefined` when
   * the names come from `FileTable.dat`.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.tool
   */
  readonly tool: string | undefined;

  /**
   * The dictionary of the tool's table, for its label.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.toolDictionary
   */
  readonly toolDictionary: number | undefined;

  /** @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.init */
  constructor(options: {
    readonly names: ReadonlyMap<number, FileTableEFSEntry>;
    readonly records: ReadonlyMap<number, FileTableEntry>;
    readonly resolution: FileTableResolution | undefined;
    readonly revision: number | undefined;
    readonly hasTable: boolean;
    readonly tool?: string | undefined;
    readonly toolDictionary?: number | undefined;
  }) {
    this.names = options.names;
    this.records = options.records;
    this.resolution = options.resolution;
    this.revision = options.revision;
    this.hasTable = options.hasTable;
    this.tool = options.tool;
    this.toolDictionary = options.toolDictionary;
  }

  /**
   * Nothing looked up.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.none
   */
  static readonly none = new EFSFileNames({
    names: new Map(),
    records: new Map(),
    resolution: undefined,
    revision: undefined,
    hasTable: false,
  });

  /**
   * The same value, back from the worker that looked it up: a structured clone
   * carries the fields and not the class.
   *
   * @web-only upstream's lookup crosses an actor boundary, which keeps the type
   */
  static received(held: EFSFileNames): EFSFileNames {
    return new EFSFileNames({
      names: held.names,
      records: held.records,
      resolution: held.resolution,
      revision: held.revision,
      hasTable: held.hasTable,
      tool: held.tool,
      toolDictionary: held.toolDictionary,
    });
  }

  /**
   * The names for one volume, looked up once up front.
   *
   * `platform` and `dictionary` are the **MFS** volume's, not this volume's own
   * Dictionary field: upstream hands `efs_anl` the values it read out of the MFS
   * volume header (MEA.py 5618), and the EFS page's Dictionary is only checked
   * against them (`EFSVolume.matchesMFSDictionary`). −1 for either means no MFS
   * volume decoded alongside, which the table's own fallbacks then answer.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.init
   */
  static forVolume(options: {
    readonly table: FileTable;
    readonly volume: EFSVolume;
    readonly platform: number;
    readonly dictionary: number;
  }): EFSFileNames {
    const { table, volume, platform, dictionary } = options;
    // The engine located the files with a tool's table: name them with the
    // same one, or the rows would carry names from a table that does not
    // describe the volume.
    const named = EFSFileNames.fromToolTableOf(volume);
    if (named !== undefined) return named;
    if (table.isEmpty) return EFSFileNames.none;
    const resolution = table.resolve(platform, dictionary);
    const revision = volume.dictionaryRevision;
    const hasTable = table.hasEFST(resolution.platform, resolution.dictionary);
    const entries = table.efsEntries(resolution.platform, resolution.dictionary, revision) ?? [];
    const names = new Map<number, FileTableEFSEntry>();
    for (const entry of entries) names.set(entry.fileID, entry);
    const records = table.recordsForFileIndices(
      names.keys(),
      resolution.platform,
      resolution.dictionary
    );
    return new EFSFileNames({ names, records, resolution, revision, hasTable });
  }

  /**
   * The names from the Flash Image Tool table the engine located the files
   * with, or `undefined` when it used none. Needs no download: the tools'
   * tables ship with the app.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.init
   */
  static fromToolTableOf(volume: EFSVolume): EFSFileNames | undefined {
    const table = volume.fileTable === undefined ? undefined : mfitFileTable(volume.fileTable);
    if (table === undefined) return undefined;
    const names = new Map<number, FileTableEFSEntry>();
    for (const entry of table.entries) names.set(entry.fileID, entry);
    return new EFSFileNames({
      names,
      records: table.records,
      resolution: undefined,
      revision: table.revision,
      hasTable: true,
      tool: mfitToolLabel(table),
      toolDictionary: table.dictionary,
    });
  }

  /**
   * True when the lookup named nothing — no `EFST` for this volume, or none at
   * its revision.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.isEmpty
   */
  get isEmpty(): boolean {
    return this.names.size === 0;
  }

  /**
   * What the file is called, e.g. `BUP_MBP`.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.name
   */
  name(fileID: number): string | undefined {
    return this.names.get(fileID)?.name;
  }

  /**
   * The `FTBL` row that describes the file, or `undefined` where none claims it.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.record
   */
  record(fileID: number): FileTableEntry | undefined {
    return this.records.get(fileID);
  }

  /**
   * How the tables the rows were read from are named on the volume's own row:
   * the platform and dictionary in the form the file keys them by, the table
   * revision the volume asked for, and a word when either half was assumed
   * rather than named by the MFS volume (upstream warns in the same place —
   * `check_ftbl_pl` / `check_ftbl_id`).
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/EFSFileNames.swift#EFSFileNames.tableLabel
   */
  get tableLabel(): string | undefined {
    if (
      this.tool !== undefined &&
      this.toolDictionary !== undefined &&
      this.revision !== undefined
    ) {
      return `Flash Image Tool ${this.tool}, dictionary ${hexByte(this.toolDictionary)} rev ${hexByte(this.revision)}`;
    }
    const resolution = this.resolution;
    if (resolution === undefined || this.revision === undefined) return undefined;
    let text = `${hexByte(resolution.platform)} / ${hexByte(resolution.dictionary)} rev ${hexByte(this.revision)}`;
    if (!this.hasTable) return `${text} — no EFST in FileTable.dat`;
    if (this.names.size === 0) return `${text} — no EFST at that revision`;
    const assumed = [
      resolution.assumedPlatform ? "platform" : undefined,
      resolution.assumedDictionary ? "dictionary" : undefined,
    ].filter((one): one is string => one !== undefined);
    if (assumed.length > 0) {
      text += ` (assumed ${assumed.join(" and ")})`;
    }
    return text;
  }
}

/** Two upper-case hex digits — the form the file keys platform and dictionary by. */
function hexByte(value: number): string {
  return value.toString(16).toUpperCase().padStart(2, "0");
}
