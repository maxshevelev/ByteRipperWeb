import { u32 } from "@/firmware/me/bytes";
import { crc16, put16, put32 } from "@/firmware/me/cleaning/mfsBuilder";
import { CleaningRefused, refused } from "@/firmware/me/cleaning/refusal";
import { crc32FromZero } from "@/firmware/me/crypto/checksum";
import type { FileTable } from "@/firmware/me/data/fileTable";
import {
  allMFITFileTables,
  mfitCandidates,
  mfitWrittenFiles,
} from "@/firmware/me/data/mfitFileTables";
import {
  efsDataArea,
  efsPageKind,
  FOOTER_SIZE,
  INDEX_PADDING_LENGTH,
  PAGE_HEADER_SIZE,
  PAGE_SIZE,
  parseEfs,
} from "@/firmware/me/fileSystem/efs";
import type { EFSVolume } from "@/firmware/me/models/fileSystemFacts";

/**
 * An EFS volume without its files, as a factory image has it: the pages, and an empty slot at each
 * file's place (upstream's `Design/ME_CLEANING.md` §4).
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder
 */

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.body */
const BODY = PAGE_SIZE - PAGE_HEADER_SIZE - FOOTER_SIZE;

/**
 * Slots of CSME 16.1 volumes the published table of platform 0x10 does not list; seen in factory
 * images of 16.1.32.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.laterSlots16
 */
const LATER_SLOTS_16 = [0x6b5b, 0x6b9d, 0x6bda, 0x6c17, 0x6c44];

/**
 * The slots every factory image of 18 to 20 has and Intel's tables do not list, or a platform that
 * rewrote its pages leaves out (§4). Always written.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.factorySlots
 */
const FACTORY_SLOTS: ReadonlyMap<number, readonly number[]> = new Map([
  [
    18,
    [
      0x3878, 0x3ca4, 0x3f88, 0x3f90, 0x7092, 0x7116, 0x718a, 0x7262, 0x74c9, 0x7542, 0x7573,
      0x75a0,
    ],
  ],
  [19, [0x3ef8, 0x3f7c, 0x3f84, 0x6fca, 0x73f6, 0x7796, 0x780a, 0x78e2, 0x7b99]],
  [20, [0x3878, 0x3ef8, 0x3f7c, 0x3f84, 0x6fca, 0x73f6, 0x7796, 0x780a, 0x78e2, 0x7b99, 0x7bd5]],
]);

/**
 * The dictionaries those factory images have. In another one the same place can lie inside a file, as
 * all of them do in 1E.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.factoryDictionaries
 */
const FACTORY_DICTIONARIES: readonly number[] = [0x0a, 0x0b];

/**
 * Slots of volumes made by a later 18.1 build (2544, 2644; not 2383): written where the volume has
 * them.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.laterSlots18
 */
const LATER_SLOTS_18 = [0x79dc, 0x7a19];

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.emptied */
export function emptiedEfs(
  old: Uint8Array,
  options: {
    readonly major: number;
    readonly platform: number;
    readonly dictionary: number;
    readonly fileTable: FileTable | undefined;
  }
): Uint8Array {
  const { major } = options;
  const volume = parseEfs(old, 0, old.length, 0, options.dictionary);
  if (volume === undefined || !volume.systemHeaderCRCValid || !volume.indexesCRCValid) {
    throw refused("damagedEFS");
  }
  const committed = volume.dataPagesCommitted;
  const count = committed + volume.dataPagesReserved;
  const area = efsDataArea(old, 0, old.length, volume.dataPageOrder);
  if (area.length !== count * BODY || (count + 2) * PAGE_SIZE > old.length) {
    throw refused("damagedEFS");
  }
  const places = placesOf(volume, area, options);
  for (let page = 0; page < count; page++) {
    // An empty slot off the table: its size is FFFF and the marker is this page's.
    const mark = marker(page);
    for (let at = page * BODY; at < (page + 1) * BODY - 3; at++) {
      if (
        area[at] === 0xff &&
        area[at + 1] === 0xff &&
        area[at + 2] === mark[0] &&
        area[at + 3] === mark[1]
      ) {
        places.add(at);
      }
    }
  }
  const later = major === 16 ? LATER_SLOTS_16 : major === 18 ? LATER_SLOTS_18 : [];
  for (const at of later) {
    if (at + 4 <= area.length && area.subarray(at, at + 4).some((byte) => byte !== 0xff)) {
      places.add(at);
    }
  }

  // What is not written in the old volume was not in the factory's either, but for the slots known
  // to be in all of them.
  const written = new Set(
    [...places].filter(
      (at) => at + 4 <= area.length && !(area[at + 2] === 0xff && area[at + 3] === 0xff)
    )
  );
  for (const at of FACTORY_SLOTS.get(major) ?? []) written.add(at);

  let systemBase: number | undefined;
  for (let page = 0; page < Math.floor(old.length / PAGE_SIZE); page++) {
    const base = page * PAGE_SIZE;
    if (efsPageKind(old, base) !== "system") continue;
    if (systemBase === undefined || u32(old, systemBase + 4) < u32(old, base + 4)) {
      systemBase = base;
    }
  }
  const from = systemBase ?? 0;
  const system = old.slice(from, from + 12);
  put32(system, 4, 1);
  const index = new Uint8Array(count + INDEX_PADDING_LENGTH);
  for (let page = 0; page < count; page++) index[page] = page;

  const out = new Uint8Array(old.length).fill(0xff);
  const first = sealed(system);
  out.set(first, 0);
  out.set(sealed(index), first.length);
  const dataHeader = sealed(Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
  for (let page = 0; page < count; page++) {
    const bytes = new Uint8Array(PAGE_SIZE).fill(0xff);
    bytes.set(dataHeader);
    for (const at of written) {
      if (Math.floor(at / BODY) === page && (at % BODY) + 4 <= BODY) {
        bytes.set(marker(page), PAGE_HEADER_SIZE + (at % BODY) + 2);
      }
    }
    if (page < committed) {
      put32(bytes, PAGE_SIZE - 4, crc32FromZero(bytes.subarray(PAGE_HEADER_SIZE, PAGE_SIZE - 4)));
    }
    out.set(bytes, (page + 2) * PAGE_SIZE);
  }
  return out;
}

/**
 * Where the files of this very platform and dictionary sit — never the stand-in
 * `FileTable.resolve` falls back to: a slot at a wrong place is a wrong volume.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.places
 */
function placesOf(
  volume: EFSVolume,
  area: Uint8Array,
  options: {
    readonly major: number;
    readonly platform: number;
    readonly dictionary: number;
    readonly fileTable: FileTable | undefined;
  }
): Set<number> {
  const { major, platform, dictionary, fileTable } = options;
  if (major >= 18) {
    if (!FACTORY_DICTIONARIES.includes(volume.dictionary)) {
      throw new CleaningRefused({ kind: "unknownVariant", major });
    }
    // Of the tools' tables, those that read the volume and find the most of its files.
    const fitting = mfitCandidates({
      from: allMFITFileTables(),
      dictionary: volume.dictionary,
      revision: volume.dictionaryRevision,
      committedPages: volume.dataPagesCommitted,
      reservedPages: volume.dataPagesReserved,
      firmware: { major, minor: 0, hotfix: 0, build: 0 },
    }).flatMap((table) => {
      const written = mfitWrittenFiles(table, area);
      return written === undefined ? [] : [{ table, count: written.length }];
    });
    if (fitting.length === 0) throw new CleaningRefused({ kind: "unknownVariant", major });
    const most = Math.max(...fitting.map((one) => one.count));
    return new Set(
      fitting
        .filter((one) => one.count === most)
        .flatMap((one) => one.table.entries.map((entry) => entry.dataOffset))
    );
  }
  if (fileTable === undefined) throw refused("noFileTable");
  const resolution = fileTable.resolve(platform, dictionary);
  const entries = fileTable.efsEntries(platform, dictionary, volume.dictionaryRevision);
  if (
    resolution.assumedPlatform ||
    resolution.assumedDictionary ||
    entries === undefined ||
    entries.length === 0
  ) {
    throw refused("noFileTable");
  }
  return new Set(entries.map((entry) => entry.dataOffset));
}

/**
 * What a slot of data page `page` is marked with.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.marker
 */
function marker(page: number): Uint8Array {
  const mark = new Uint8Array(2);
  put16(mark, 0, crc16(Uint8Array.of(page >>> 8, page & 0xff)));
  return mark;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/EFSBuilder.swift#EFSBuilder.sealed */
function sealed(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length + 4);
  out.set(bytes);
  put32(out, bytes.length, crc32FromZero(bytes));
  return out;
}
