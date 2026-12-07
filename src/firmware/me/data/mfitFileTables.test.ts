import { describe, expect, it } from "vitest";
import { MAP_DATA_VERSIONS } from "@/firmware/mapData/mapDataVersions";
import { MapDataError, MapFile } from "@/firmware/mapData/mapFile";
import { mapFileOf } from "@/firmware/mapData/mapResources";
import type { FileTableEFSEntry } from "@/firmware/me/data/fileTable";
import {
  allMFITFileTables,
  chooseMFITFileTable,
  decodeMFITFileTables,
  holdsOnlyUnwrittenMetadata,
  MFIT_PAGE_DATA_SIZE,
  type MFITFileTable,
  mfitFileTable,
  mfitFileTableFailure,
  mfitIntegrityFileIDs,
  mfitNoneFindsAFile,
  mfitToolLabel,
  mfitWrittenFiles,
} from "@/firmware/me/data/mfitFileTables";
import type { FITVersion } from "@/firmware/me/models/firmwareFacts";

/**
 * The EFS file tables the Flash Image Tools carry (`FileTables.bin`), and the choice of one for a
 * volume `FileTable.dat` has no table for.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests
 */

const version = (major: number, minor: number, hotfix: number, build: number): FITVersion => ({
  major,
  minor,
  hotfix,
  build,
});

describe("the resource", () => {
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testTheResourceLoadsWithTheVersionTheCodeWasMarkedWith
  it("loads with the version the code was marked with", () => {
    expect(mfitFileTableFailure()).toBeUndefined();
    const tools = new Set(allMFITFileTables().map(mfitToolLabel));
    expect(tools).toEqual(
      new Set(["18.0.10.2285", "18.1.18.2749", "19.0.0.1854", "20.0.0.1482", "21.0.2.1482"])
    );
    // Five dictionaries per tool, as each tool's blob carries them.
    expect(allMFITFileTables()).toHaveLength(25);
  });

  // The table the CSME 18 dumps at hand were built from, as MFIT 18.0 states it: where its files
  // sit, and which of them carry an Integrity table.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testTheCSME18TableKeepsTheToolsPlacesAndFlags
  it("keeps the CSME 18 tool's places and flags", () => {
    const table = mfitFileTable("mfit-18.0.10.2285-0B");
    if (table === undefined) throw new Error("no mfit-18.0.10.2285-0B");
    expect(table.tool).toEqual(version(18, 0, 10, 2285));
    expect(table.dictionary).toBe(0x0b);
    expect(table.revision).toBe(1);
    expect(table.committedPages).toBe(12);
    expect(table.reservedPages).toBe(6);
    expect(table.entries).toHaveLength(18);
    const offsets = table.entries.map((entry) => entry.dataOffset);
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));

    const smip = table.entries.find((entry) => entry.name === "SMIP");
    expect(smip?.fileID).toBe(19);
    expect(smip?.page).toBe(3);
    expect(smip?.pageOffset).toBe(132);
    // A Data page holds 0xFE8 bytes of files.
    expect(smip?.dataOffset).toBe(3 * 0xfe8 + 132);
    expect(smip?.size).toBe(2104);
    expect(table.records.get(19)?.path).toBe("/home/rbe/smip");
    expect(table.records.get(19)?.integrity).toBe(true);
    expect(table.records.get(19)?.fileID).toBe("10023E00");

    // The tool's `_UNLOCK` variants have no FTBL row, and stay unflagged.
    const unlock = table.entries.find((entry) => entry.name === "ICC_MPHYTBL_UNLOCK");
    if (unlock === undefined) throw new Error("no ICC_MPHYTBL_UNLOCK");
    expect(table.records.get(unlock.fileID)).toBeUndefined();
    expect(mfitIntegrityFileIDs(table).has(19)).toBe(true);
    expect(mfitIntegrityFileIDs(table).has(unlock.fileID)).toBe(false);
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testAStaleVersionIsRefusedBeforeAnySectionIsRead
  it("refuses a stale version before any section is read", () => {
    const bytes = new Uint8Array(mapFileOf("fileTable").bytes);
    const expected = MAP_DATA_VERSIONS.fileTable.version;
    const wrong = expected + 1;
    new DataView(bytes.buffer).setUint32(8, wrong, true);
    let failure: unknown;
    try {
      decodeMFITFileTables(new MapFile(bytes, expected));
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(MapDataError);
    expect((failure as MapDataError).failure).toEqual({
      kind: "versionMismatch",
      file: wrong,
      code: expected,
    });
  });
});

describe("choosing a table", () => {
  /** A table of three files at 0, 0x10 and 0x20, each with the room given. */
  const table = (
    id: string,
    tool: FITVersion,
    options: {
      offsets?: readonly number[];
      sizes?: readonly number[];
      dictionary?: number;
      committed?: number;
    } = {}
  ): MFITFileTable => {
    const { offsets = [0, 0x10, 0x20], sizes = [8, 8, 8], dictionary = 0x0b } = options;
    const entries: FileTableEFSEntry[] = offsets.map((offset, index) => ({
      dataOffset: offset,
      page: 0,
      pageOffset: offset,
      size: sizes[index] ?? 0,
      fileID: index,
      reserved: 0,
      name: `FILE${index}`,
    }));
    return {
      id,
      tool,
      dictionary,
      revision: 1,
      committedPages: options.committed ?? 12,
      reservedPages: 6,
      entries,
      records: new Map(),
    };
  };

  /**
   * A data area with a 6-byte file at 0, nothing written at 0x10, and a 4-byte file at 0x20:
   * each file is its 4-byte metadata (`Size`, unknown) and then its bytes; the rest is erased
   * flash.
   */
  const area = (): Uint8Array => {
    const bytes = new Uint8Array(0x40).fill(0xff);
    bytes.set([6, 0, 0x12, 0x34, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41], 0);
    bytes.set([4, 0, 0x12, 0x34, 0x42, 0x42, 0x42, 0x42], 0x20);
    return bytes;
  };

  const eighteen = version(18, 0, 5, 2098);
  const tool18 = version(18, 0, 10, 2285);

  const choose = (tables: readonly MFITFileTable[], firmware: FITVersion = eighteen) =>
    chooseMFITFileTable({
      from: tables,
      dataArea: area(),
      dictionary: 0x0b,
      revision: 1,
      committedPages: 12,
      reservedPages: 6,
      firmware,
    });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testATableWhoseFilesTheAreaHoldsIsChosen
  it("chooses a table whose files the area holds", () => {
    const fits = table("fits", tool18);
    expect(mfitWrittenFiles(fits, area())).toHaveLength(2);
    expect(choose([fits])?.id).toBe("fits");
  });

  // A wrong table reads its metadata out of the middle of a file: the "size" there is the file's
  // own content, larger than the room the table gives — upstream's "wrong EFST".
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testATableThatReadsAFileLargerThanItsRoomIsRefused
  it("refuses a table that reads a file larger than its room", () => {
    const shifted = table("shifted", tool18, { offsets: [0, 0x06, 0x20] });
    expect(mfitWrittenFiles(shifted, area())).toBeUndefined();
    expect(choose([shifted])).toBeUndefined();

    // A 6-byte file in 4 bytes of room.
    expect(choose([table("cramped", tool18, { sizes: [4, 8, 8] })])).toBeUndefined();
    // Metadata that does not fit in the area.
    expect(choose([table("pastTheEnd", tool18, { offsets: [0, 0x10, 0x3e] })])).toBeUndefined();
  });

  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testOnlyTheFirmwaresOwnGenerationAndTheVolumesShapeAreCandidates
  it("takes only the firmware's own generation and the volume's shape", () => {
    // A CSME 20 tool's table is not a CSME 18 volume's.
    expect(choose([table("twenty", version(20, 0, 0, 1482))])).toBeUndefined();
    expect(choose([table("dict", tool18, { dictionary: 0x0a })])).toBeUndefined();
    expect(choose([table("pages", tool18, { committed: 23 })])).toBeUndefined();
  });

  // The table that finds more written files wins; between two that read the same files, the tool
  // nearest the firmware's version is the label.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testTheTableThatFindsMostFilesAndThenTheNearestToolWins
  it("prefers the table that finds most files, then the nearest tool", () => {
    const nearer = table("18.0", tool18);
    const farther = table("18.1", version(18, 1, 18, 2749));
    expect(choose([farther, nearer])?.id).toBe("18.0");
    expect(choose([nearer, farther], version(18, 1, 20, 2800))?.id).toBe("18.1");

    // A table that misses the file at 0x20 reads erased flash where the other reads a file: it
    // finds fewer, and loses however near it is.
    const missing = table("missing", version(18, 0, 5, 2098), { offsets: [0, 0x10, 0x30] });
    expect(mfitWrittenFiles(missing, area())).toHaveLength(1);
    expect(choose([missing, farther])?.id).toBe("18.1");
  });

  // A volume with nothing written fits every table and confirms none: an erased or never-booted
  // EFS is not named after the nearest tool.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testAnAreaWithNothingWrittenConfirmsNoTable
  it("confirms no table from an area with nothing written", () => {
    const erased = new Uint8Array(0x40).fill(0xff);
    const tool = table("18.0", tool18);
    expect(mfitWrittenFiles(tool, erased)).toHaveLength(0);
    expect(
      chooseMFITFileTable({
        from: [tool],
        dataArea: erased,
        dictionary: 0x0b,
        revision: 1,
        committedPages: 12,
        reservedPages: 6,
        firmware: eighteen,
      })
    ).toBeUndefined();
  });

  // Two tables that find as many files but read them differently — another file at an offset, or
  // another size — leave the bytes unable to say which tool built the volume: nothing is chosen,
  // however near one is.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testBestTablesThatReadDifferentFilesChooseNothing
  it("chooses nothing when the best tables read different files", () => {
    // Both find two files; the second reads the file at 0x20 as file 7.
    const one = table("one", version(18, 0, 5, 2098));
    const renamed = [...one.entries];
    renamed[2] = {
      dataOffset: 0x20,
      page: 0,
      pageOffset: 0x20,
      size: 8,
      fileID: 7,
      reserved: 0,
      name: "OTHER",
    };
    const other: MFITFileTable = {
      ...one,
      id: "other",
      tool: version(18, 1, 18, 2749),
      entries: renamed,
    };
    expect(choose([one, other])).toBeUndefined();
  });
});

describe("a volume no table names", () => {
  // A never-booted volume names no table, but when every table that could have built it finds it
  // empty, it is known to hold no file. With no candidate, or one that finds a file, nothing is
  // known that way.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testAVolumeEveryCandidateFindsEmptyHoldsNoFile
  it("knows a volume every candidate finds empty to hold no file", () => {
    const empty = new Uint8Array(18 * MFIT_PAGE_DATA_SIZE).fill(0xff);
    const tables = allMFITFileTables();
    const firmware = (major: number): FITVersion => ({
      major,
      minor: 0,
      hotfix: 5,
      build: 2066,
    });
    const query = (area: Uint8Array, major = 18) => ({
      from: tables,
      dataArea: area,
      dictionary: 0x0a,
      revision: 1,
      committedPages: 12,
      reservedPages: 6,
      firmware: firmware(major),
    });
    const none = (area: Uint8Array, major = 18) => mfitNoneFindsAFile(query(area, major));
    expect(chooseMFITFileTable(query(empty))).toBeUndefined();
    expect(none(empty)).toBe(true);
    expect(none(empty, 22)).toBe(false);
    const slots = empty.slice();
    slots.set([0xff, 0xff, 0x6c, 0x2d], 0x100);
    expect(none(slots)).toBe(true);
    const stray = empty.slice();
    stray.set([0x20, 0x00, 0x12, 0x34], 0x100);
    expect(none(stray)).toBe(false);
    expect(holdsOnlyUnwrittenMetadata(slots)).toBe(true);
    const lowFF = empty.slice();
    lowFF.set([0xff, 0x01, 0x6c, 0xff, 0x5a, 0x5a, 0x5a, 0x5a], 0x100);
    expect(holdsOnlyUnwrittenMetadata(lowFF)).toBe(false);
    expect(holdsOnlyUnwrittenMetadata(Uint8Array.from([0x6c, 0x2d, 0xff]))).toBe(false);
    const written = empty.slice();
    const smip = 3 * MFIT_PAGE_DATA_SIZE + 132;
    written[smip] = 0x10;
    written[smip + 1] = 0x00;
    expect(none(written)).toBe(false);
  });
});

describe("the shipped 18.x tables", () => {
  const eighteen = version(18, 0, 5, 2098);
  const page = MFIT_PAGE_DATA_SIZE;
  const write = (area: Uint8Array, size: number, offset: number) => {
    area.set([size & 0xff, size >> 8, 0x12, 0x34], offset);
    area.fill(0x5a, offset + 4, offset + 4 + size);
  };

  // MFIT 18.1 lays out 0A as 18.0 does plus two files (30, 31) at the end. A volume with those
  // written is 18.1's whatever the firmware's version; one without them reads the same through
  // both, and the nearer tool is the label.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testOn0ATheShipped18xTablesAreToldApartByTheirExtraFiles
  it("tells the 0A tables apart by 18.1's extra files", () => {
    const area = new Uint8Array(18 * page).fill(0xff);
    write(area, 0x10, 3 * page + 132); // SMIP, in both
    const pick = (firmware: FITVersion) =>
      chooseMFITFileTable({
        from: allMFITFileTables(),
        dataArea: area,
        dictionary: 0x0a,
        revision: 1,
        committedPages: 12,
        reservedPages: 6,
        firmware,
      })?.id;
    expect(pick(eighteen)).toBe("mfit-18.0.10.2285-0A");
    expect(pick(version(18, 1, 20, 2800))).toBe("mfit-18.1.18.2749-0A");

    const extra = mfitFileTable("mfit-18.1.18.2749-0A")?.entries.find(
      (entry) => entry.fileID === 30
    );
    if (extra === undefined) throw new Error("no file 30 in 18.1's 0A");
    write(area, 0x20, extra.dataOffset);
    // 18.0's table does not see file 30, so it finds fewer.
    expect(pick(eighteen)).toBe("mfit-18.1.18.2749-0A");
  });

  // 0C is the same in both 18.x tools: the nearer one is the label.
  // @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MFITFileTableTests.swift#MFITFileTableTests.testOn0CTheIdentical18xTablesGiveTheNearerTool
  it("labels the identical 0C tables with the nearer tool", () => {
    const area = new Uint8Array(18 * page).fill(0xff);
    area.set([2, 0, 0x12, 0x34, 0x5a, 0x5a], 3 * page + 132);
    const pick = (firmware: FITVersion) =>
      chooseMFITFileTable({
        dataArea: area,
        dictionary: 0x0c,
        revision: 1,
        committedPages: 12,
        reservedPages: 6,
        firmware,
      })?.id;
    expect(pick(eighteen)).toBe("mfit-18.0.10.2285-0C");
    expect(pick(version(18, 1, 20, 2800))).toBe("mfit-18.1.18.2749-0C");
  });
});
