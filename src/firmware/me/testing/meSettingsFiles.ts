import { tagBytes } from "@/firmware/me/bytes";
import type { MFSBuiltFile } from "@/firmware/me/cleaning/mfsBuilder";
import { file } from "@/firmware/me/testing/meCleaningRegions";

/** Files 6 and 7 of CSME 11–14, and the running files of `/home`, for the tests of Clear ME. */

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.le */
export const le = (value: number, count: number): number[] =>
  Array.from({ length: count }, (_, at) => Math.floor(value / 256 ** at) & 0xff);

const padded = (name: string): number[] => [
  ...tagBytes(name),
  ...new Array<number>(12 - name.length).fill(0),
];

/** A path under `home`, its options, its mode and its value. */
export type NamedSetting = readonly [
  path: string,
  options: number,
  mode: number,
  value: readonly number[],
];

/**
 * A stream of named records.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.named
 */
export function named(settings: readonly NamedSetting[]): Uint8Array {
  const rows: { name: string; mode: number; options: number; value?: readonly number[] }[] = [
    { name: "home", mode: 0x1000, options: 0 },
  ];
  const open: string[] = [];
  const go = (folders: readonly string[]) => {
    while (open.some((folder, at) => folders[at] !== folder)) {
      rows.push({ name: "..", mode: 0x1000, options: 0 });
      open.pop();
    }
    for (const folder of folders.slice(open.length)) {
      rows.push({ name: folder, mode: 0x1000, options: 0 });
      open.push(folder);
    }
  };
  for (const [path, options, mode, value] of settings) {
    const parts = path.split("/");
    const name = parts.pop() ?? "";
    go(parts);
    rows.push({ name, mode, options, value });
  }
  go([]);
  rows.push({ name: "..", mode: 0x1000, options: 0 });
  const start = 4 + rows.length * 28;
  const table = le(rows.length, 4);
  const values: number[] = [];
  for (const { name, mode, options, value } of rows) {
    table.push(...padded(name), ...le(0, 2), ...le(mode, 2), ...le(options, 2));
    table.push(...le(value?.length ?? 0, 2), ...le(0, 4));
    table.push(...le(start + (value === undefined ? 0 : values.length), 4));
    values.push(...(value ?? []));
  }
  return Uint8Array.from([...table, ...values]);
}

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.numbered */
export function numbered(
  settings: readonly { id: number; options: number; value: readonly number[] }[]
): Uint8Array {
  const table = le(settings.length, 4);
  const values: number[] = [];
  for (const { id, options, value } of settings) {
    table.push(...le(id, 4), ...le(4 + settings.length * 12 + values.length, 4));
    table.push(...le(value.length, 2), ...le(options, 2));
    values.push(...value);
  }
  return Uint8Array.from([...table, ...values]);
}

/**
 * CSME 13 and 14 name a setting by its number; every one here is the OEM's.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.numbered
 */
export const numberedOEM = (
  ...settings: readonly (readonly [id: number, value: readonly number[]])[]
): Uint8Array => numbered(settings.map(([id, value]) => ({ id, options: 1, value })));

/** A running file: its path under `home`, and its value; none is an encrypted file. */
export type RunningFile = readonly [path: string, value: readonly number[] | undefined];

/**
 * The low-level files of `/home`.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.running
 */
export function homeFiles(files: readonly RunningFile[]): MFSBuiltFile[] {
  const row = (index: number, text: string, mode: number) => [
    ...le(index, 4),
    ...le(mode, 2),
    ...le(0, 10),
    ...padded(text),
  ];
  const markers = [...row(8, ".", 0x4200), ...row(8, "..", 0x4200)];
  const folders = new Map<string, number>([["", 8]]);
  const contents = new Map<number, number[]>([[8, [...markers]]]);
  let next = 20;
  for (const [path, value] of files) {
    const parts = path.split("/");
    const name = parts.pop() ?? "";
    let at = "";
    for (const folder of parts) {
      const parent = folders.get(at) ?? 0;
      at += `/${folder}`;
      if (folders.has(at)) continue;
      folders.set(at, next);
      contents.get(parent)?.push(...row(next, folder, 0x4200));
      contents.set(next, [...markers]);
      next += 1;
    }
    contents.get(folders.get(at) ?? 0)?.push(...row(next, name, value === undefined ? 0x400 : 0));
    // Nothing is stored of an empty file but its row.
    if (value === undefined || value.length > 0) contents.set(next, [...(value ?? [0xee, 0xee])]);
    next += 1;
  }
  for (const index of folders.values()) {
    contents.get(index)?.push(...new Array<number>(0x28).fill(0x77));
  }
  return [...contents]
    .sort(([one], [two]) => one - two)
    .map(([index, content]) => file(index, content));
}

/** @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.intel */
export const intelStream = (value: number, port = 1): Uint8Array =>
  named([
    ["a/x", 1, 0, [value]],
    ["pavp/hdcp_ports", 1, 0x400, [port]],
  ]);

/**
 * A file 6 with none of the settings of `intelStream`.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.otherVariant
 */
export const OTHER_VARIANT = named(
  Array.from({ length: 9 }, (_, at): NamedSetting => [`a/${at}`, 1, 0, [1]])
);

/**
 * Two files the configuration map of CSME 12 has.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/OEMSettingsFileTests.swift#OEMSettingsFileTests.mapped
 */
export const MAPPED = named([
  ["mca/eom", 1, 0, [0]],
  ["pavp/lspcon_port", 1, 0x400, [0]],
]);
