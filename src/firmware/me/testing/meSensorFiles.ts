import { tagBytes } from "@/firmware/me/bytes";
import type { MFSBuiltFile } from "@/firmware/me/cleaning/mfsBuilder";
import { file } from "@/firmware/me/testing/meCleaningRegions";

/**
 * A sensor configuration: its tag, its length, a second tag, the content.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.sensors
 */
export const sensors = (length: number, fill: number, tag = 0x1b): number[] => [
  ...[5, 0, length & 0xff, length >> 8, 0, tag, 0, 4],
  ...new Array<number>(length - 8).fill(fill),
];

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.le */
const le = (value: number, count: number): number[] =>
  Array.from({ length: count }, (_, at) => Math.floor(value / 256 ** at) & 0xff);

const padded = (name: string): number[] => [
  ...tagBytes(name),
  ...new Array<number>(12 - name.length).fill(0),
];

/**
 * File 7 with the sensor configuration between two other files: named records on CSME 12, numbered
 * ones on 14.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.oemStream
 */
export function oemStream(major: number, body: readonly number[]): Uint8Array {
  const before = [1, 2, 3];
  const after = [4, 5];
  if (major >= 13) {
    const start = 4 + 3 * 12;
    const record = (id: number, offset: number, size: number) => [
      ...le(id, 4),
      ...le(offset, 4),
      ...le(size, 2),
      ...le(1, 2),
    ];
    return Uint8Array.from([
      ...le(3, 4),
      ...record(0x1003_a080, start, before.length),
      ...record(0x1000_2100, start + 3, body.length),
      ...record(0x1003_a100, start + 3 + body.length, after.length),
      ...before,
      ...body,
      ...after,
    ]);
  }
  const record = (name: string, at: { folder?: boolean; size?: number; offset?: number }) => [
    ...padded(name),
    ...le(0, 2),
    ...le(at.folder === true ? 0x1000 : 0, 2),
    ...le(1, 2),
    ...le(at.size ?? 0, 2),
    ...le(0, 4),
    ...le(at.offset ?? 0, 4),
  ];
  const start = 4 + 7 * 28;
  return Uint8Array.from([
    ...le(7, 4),
    ...record("home", { folder: true }),
    ...record("first", { size: 3, offset: start }),
    ...record("ish_srv", { folder: true }),
    ...record("INTC_pdt", { size: body.length, offset: start + 3 }),
    ...record("..", { folder: true }),
    ...record("last", { size: 2, offset: start + 3 + body.length }),
    ...record("..", { folder: true }),
    ...before,
    ...body,
    ...after,
  ]);
}

/**
 * The files a platform adds, its own copy of the configuration among them.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.runningFiles
 */
export function runningFiles(major: number, body: readonly number[]): MFSBuiltFile[] {
  const table = new Array<number>(0x28).fill(0x77);
  if (major >= 13) return [file(257, [...body, ...table])];
  const row = (index: number, name: string, folder = false) => [
    ...le(index, 4),
    ...le(0x200 | (folder ? 0x4000 : 0), 2),
    ...le(0, 10),
    ...padded(name),
  ];
  return [
    file(8, [...row(8, ".", true), ...row(8, "..", true), ...row(30, "ish_srv", true), ...table]),
    file(30, [...row(30, ".", true), ...row(8, "..", true), ...row(31, "INTC_pdt"), ...table]),
    file(31, [...body, ...table]),
  ];
}
