import { MapDataError, type MapFile, MapKind, MapSection } from "@/firmware/mapData/mapFile";
import { decodedMapsOf } from "@/firmware/mapData/mapResources";
import type { FileTableEFSEntry, FileTableEntry } from "@/firmware/me/data/fileTable";
import {
  FOOTER_SIZE,
  METADATA_SIZE,
  PAGE_HEADER_SIZE,
  PAGE_SIZE,
} from "@/firmware/me/fileSystem/efs";
import type { FITVersion } from "@/firmware/me/models/firmwareFacts";

/**
 * One EFS table a Flash Image Tool carries: where each file of a volume of
 * that dictionary sits, and the `FTBL` row that gives it a path and its
 * Integrity flag — the two halves `FileTable.dat` keeps per platform, here
 * per tool.
 *
 * `FileTable.dat` has no table for the volumes CSME 18 and later write: their
 * MFS volume names FTBL platform 0x12, which the file does not carry, and the
 * platform byte no longer tells the generations apart — CSME 18 and CSME 20
 * both write 0x12, with different tables. The tool that built an image does
 * carry its table, as the blob upstream's `-mfs_ftbl` option parses; these are
 * those tables, taken from the tools by upstream's
 * `Skills/me-eom-structures/scripts/mfit_file_tables.py` and compiled into
 * `FileTables.bin`.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.init
 */
export interface MFITFileTable {
  /**
   * `mfit-<version>-<dictionary>`.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.id
   */
  readonly id: string;
  /**
   * The tool's own version (its PE file version).
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.tool
   */
  readonly tool: FITVersion;
  /**
   * The File Table Dictionary the table is for.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.dictionary
   */
  readonly dictionary: number;
  /**
   * The EFST revision — the volume's System page names it (`dictionaryRevision`).
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.revision
   */
  readonly revision: number;
  /**
   * The Data pages a volume built from this table commits and reserves.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.committedPages
   */
  readonly committedPages: number;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.reservedPages */
  readonly reservedPages: number;
  /**
   * The files, in the order they sit in the data area.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.entries
   */
  readonly entries: readonly FileTableEFSEntry[];
  /**
   * VFS ID → the `FTBL` row that claims the file. Missing where no row does
   * (the tool's `_UNLOCK` variants).
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.records
   */
  readonly records: ReadonlyMap<number, FileTableEntry>;
}

/**
 * The tool's version as it prints, `18.0.10.2285`.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.toolLabel
 */
export function mfitToolLabel(table: MFITFileTable): string {
  const { major, minor, hotfix, build } = table.tool;
  return `${major}.${minor}.${hotfix}.${build}`;
}

/**
 * The files the `FTBL` rows flag as Integrity-protected.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTable.integrityFileIDs
 */
export function mfitIntegrityFileIDs(table: MFITFileTable): ReadonlySet<number> {
  const ids = new Set<number>();
  for (const [vfs, record] of table.records) if (record.integrity) ids.add(vfs);
  return ids;
}

/**
 * The tools' EFS tables read from `FileTables.bin`. The file's header carries
 * the version the code was marked with too (`mapDataVersions.ts`); a file
 * whose version differs is refused before a section is read, and the volume
 * is then left unnamed, as it was before these tables existed.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.loaded
 */
function loaded(): readonly MFITFileTable[] | MapDataError {
  return decodedMapsOf("fileTable", decodeMFITFileTables);
}

/**
 * What went wrong, for the tests. `undefined` when the resource loaded.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.failure
 */
export function mfitFileTableFailure(): MapDataError | undefined {
  const tables = loaded();
  return tables instanceof MapDataError ? tables : undefined;
}

/**
 * Every table, in the resource's order. Empty when it did not load.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.all
 */
export function allMFITFileTables(): readonly MFITFileTable[] {
  const tables = loaded();
  return tables instanceof MapDataError ? [] : tables;
}

/**
 * The table with this id, for the presentation to name a volume's files with
 * the table the engine chose (`EFSVolume.fileTable`).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.table
 */
export function mfitFileTable(id: string): MFITFileTable | undefined {
  return allMFITFileTables().find((table) => table.id === id);
}

/**
 * The table this volume was built from, or `undefined` when none can be said
 * to be.
 *
 * The candidates are the tables of the firmware's own generation (the tool's
 * major is the firmware's) for the volume's dictionary and EFST revision, that
 * commit and reserve the volume's own page counts. A candidate fits when every
 * file it places is where the volume's bytes put one: the 4-byte metadata lies
 * inside the data area, and a written file (metadata `Size` other than 0xFFFF)
 * is no larger than the room the table gives it and ends inside the area. A
 * wrong table reads metadata out of the middle of another file, and a size
 * larger than its room is what that looks like — the same test upstream's
 * `efs_anl` makes before it trusts a file ("wrong EFST").
 *
 * A table confirms itself only by the files it finds written: a volume with
 * none (erased, or never booted) fits every candidate and confirms none, so
 * nothing is chosen and the volume stays unnamed. Of the tables that fit,
 * those that find the most written files are the best; a table that misses a
 * file reads erased flash where another reads content.
 *
 * Two builds of one generation can lay a dictionary out differently — MFIT
 * 18.1 adds two files to 18.0's 0A, 0B and 1E. The best tables must therefore
 * agree on what they read: the same files, at the same offsets, of the same
 * sizes. Then the reading is one and the same whichever is named, and the tool
 * whose version is nearest the firmware's is the label. If they disagree, the
 * bytes do not say which tool built the volume, and nothing is chosen.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.choose
 */
export function chooseMFITFileTable(options: {
  readonly from?: readonly MFITFileTable[];
  readonly dataArea: Uint8Array;
  readonly dictionary: number;
  readonly revision: number;
  readonly committedPages: number;
  readonly reservedPages: number;
  readonly firmware: FITVersion;
}): MFITFileTable | undefined {
  const { dataArea, firmware } = options;
  const fitting: { readonly table: MFITFileTable; readonly written: readonly WrittenFile[] }[] = [];
  for (const table of mfitCandidates(options)) {
    const written = mfitWrittenFiles(table, dataArea);
    if (written === undefined || written.length === 0) continue;
    fitting.push({ table, written });
  }
  if (fitting.length === 0) return undefined;
  const most = Math.max(...fitting.map((one) => one.written.length));
  const best = fitting.filter((one) => one.written.length === most);
  const reading = readingKey(best[0]?.written ?? []);
  if (!best.every((one) => readingKey(one.written) === reading)) return undefined;
  const distance = (tool: FITVersion): readonly number[] => [
    Math.abs(tool.minor - firmware.minor),
    Math.abs(tool.hotfix - firmware.hotfix),
    Math.abs(tool.build - firmware.build),
  ];
  let nearest = best[0];
  for (const one of best) {
    if (nearest === undefined || precedes(distance(one.table.tool), distance(nearest.table.tool))) {
      nearest = one;
    }
  }
  return nearest?.table;
}

/**
 * True when the volume is known to hold no file, though no table can be named
 * for it: there are candidates, every one fits the area and finds no file
 * written, and the area itself holds nothing but erased bytes and unwritten
 * metadata (`holdsOnlyUnwrittenMetadata`), so a file the candidates do not place
 * is not missed. False with no candidate: then nothing is known.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.noneFindsAFile
 */
export function mfitNoneFindsAFile(options: {
  readonly from?: readonly MFITFileTable[];
  readonly dataArea: Uint8Array;
  readonly dictionary: number;
  readonly revision: number;
  readonly committedPages: number;
  readonly reservedPages: number;
  readonly firmware: FITVersion;
}): boolean {
  const found = mfitCandidates(options);
  return (
    found.length > 0 &&
    found.every((table) => mfitWrittenFiles(table, options.dataArea)?.length === 0) &&
    holdsOnlyUnwrittenMetadata(options.dataArea)
  );
}

/**
 * True when every byte of the area is erased (0xFF) except the second half of
 * unwritten file metadata: the Flash Image Tool lays out every file slot with a
 * `Size` of 0xFFFF and a written 16-bit word beside it, so an empty volume holds
 * runs of at most two non-erased bytes, each right after a 0xFFFF. A written
 * file's `Size` is under 0xFF00, so its high byte joins the word beside it in a
 * run of three or more.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.holdsOnlyUnwrittenMetadata
 */
export function holdsOnlyUnwrittenMetadata(area: Uint8Array): boolean {
  let index = 0;
  while (index < area.length) {
    if (area[index] === 0xff) {
      index += 1;
      continue;
    }
    let end = index;
    while (end < area.length && area[end] !== 0xff) end += 1;
    if (end - index > 2 || index < 2 || area[index - 1] !== 0xff || area[index - 2] !== 0xff) {
      return false;
    }
    index = end;
  }
  return true;
}

/**
 * The tables of the firmware's own generation for the volume's dictionary and
 * EFST revision that commit and reserve its page counts.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.candidates
 */
export function mfitCandidates(options: {
  readonly from?: readonly MFITFileTable[];
  readonly dictionary: number;
  readonly revision: number;
  readonly committedPages: number;
  readonly reservedPages: number;
  readonly firmware: FITVersion;
}): MFITFileTable[] {
  return (options.from ?? allMFITFileTables()).filter(
    (table) =>
      table.tool.major === options.firmware.major &&
      table.dictionary === options.dictionary &&
      table.revision === options.revision &&
      table.committedPages === options.committedPages &&
      table.reservedPages === options.reservedPages
  );
}

/**
 * One file a table finds written: which file, where, and how long.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.WrittenFile
 */
export interface WrittenFile {
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.WrittenFile.fileID */
  readonly fileID: number;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.WrittenFile.dataOffset */
  readonly dataOffset: number;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.WrittenFile.size */
  readonly size: number;
}

/** A reading as one comparable value: upstream compares two `Set<WrittenFile>`. */
function readingKey(files: readonly WrittenFile[]): string {
  return files
    .map((file) => `${file.fileID}:${file.dataOffset}:${file.size}`)
    .sort()
    .join(",");
}

/** Swift's `lexicographicallyPrecedes` over two distances of one length. */
function precedes(left: readonly number[], right: readonly number[]): boolean {
  for (let at = 0; at < left.length; at += 1) {
    const a = left[at] ?? 0;
    const b = right[at] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}

/**
 * The files the table finds written in the area, or `undefined` when a file
 * it places cannot be where it says.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.writtenFiles
 */
export function mfitWrittenFiles(
  table: MFITFileTable,
  area: Uint8Array
): readonly WrittenFile[] | undefined {
  const written: WrittenFile[] = [];
  for (const entry of table.entries) {
    const start = entry.dataOffset;
    if (start < 0 || start + METADATA_SIZE > area.length) return undefined;
    const size = (area[start] ?? 0) | ((area[start + 1] ?? 0) << 8);
    if (size === 0xffff) continue;
    if (size > entry.size || start + METADATA_SIZE + size > area.length) return undefined;
    written.push({ fileID: entry.fileID, dataOffset: start, size });
  }
  return written;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.mapRecordSize */
const MAP_RECORD_SIZE = 36;
/** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.fileRecordSize */
const FILE_RECORD_SIZE = 40;

/**
 * A Data page's bytes between its header and footer: the stride of the
 * table's page numbers in the data area.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.pageDataSize
 */
export const MFIT_PAGE_DATA_SIZE = PAGE_SIZE - PAGE_HEADER_SIZE - FOOTER_SIZE;

/**
 * The tables in a validated `FileTables.bin` (`Design/MAP_DATA.md` upstream,
 * "Kind 7: file table").
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/MFITFileTableData.swift#MFITFileTables.decode
 */
export function decodeMFITFileTables(file: MapFile): MFITFileTable[] {
  if (file.kind !== MapKind.fileTable) {
    throw new MapDataError({ kind: "wrongKind", mapKind: file.kind });
  }
  const mapsSection = file.requireSection(MapSection.maps);
  const filesSection = file.requireSection(MapSection.files);

  const count = file.u32(mapsSection.offset);
  const mapsAt = file.records(mapsSection, 4, count, MAP_RECORD_SIZE, "map");
  const tables: MFITFileTable[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = mapsAt + index * MAP_RECORD_SIZE;
    const id = file.string(file.u32(at)) ?? "";
    const tool: FITVersion = {
      major: file.u16(at + 8),
      minor: file.u16(at + 10),
      hotfix: file.u16(at + 12),
      build: file.u16(at + 14),
    };
    const dictionary = file.u16(at + 16);
    const revision = file.u16(at + 18);
    const committedPages = file.u16(at + 20);
    const reservedPages = file.u16(at + 22);
    const fileCount = file.u32(at + 28);
    const filesOffset = file.u32(at + 32);
    const filesAt = file.records(filesSection, filesOffset, fileCount, FILE_RECORD_SIZE, "file");
    const entries: FileTableEFSEntry[] = [];
    const records = new Map<number, FileTableEntry>();
    for (let fileIndex = 0; fileIndex < fileCount; fileIndex += 1) {
      const record = filesAt + fileIndex * FILE_RECORD_SIZE;
      const name = file.string(file.u32(record)) ?? "";
      const vfs = file.u16(record + 8);
      const page = file.u16(record + 10);
      const pageOffset = file.u16(record + 12);
      const size = file.u16(record + 14);
      const flags = file.u16(record + 26);
      entries.push({
        dataOffset: page * MFIT_PAGE_DATA_SIZE + pageOffset,
        page,
        pageOffset,
        size,
        fileID: vfs,
        reserved: file.u32(record + 32),
        name,
      });
      if ((flags & 1) === 0) continue;
      const access = file.u16(record + 20);
      records.set(vfs, {
        fileID: file
          .u32(record + 16)
          .toString(16)
          .toUpperCase()
          .padStart(8, "0"),
        path: file.string(file.u32(record + 4)) ?? "",
        integrity: (access & 1) !== 0,
        encryption: (access & 2) !== 0,
        antiReplay: (access & 4) !== 0,
        accessUnknown: access >> 3,
        groupID: file.u16(record + 22),
        userID: file.u16(record + 24),
        vfsID: vfs,
        unknown: file.u32(record + 28),
      });
    }
    tables.push({
      id,
      tool,
      dictionary,
      revision,
      committedPages,
      reservedPages,
      entries: entries.sort((a, b) => a.dataOffset - b.dataOffset),
      records,
    });
  }
  return tables;
}
