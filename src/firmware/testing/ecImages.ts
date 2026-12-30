/**
 * EC images for the tests: the real ones a machine names in its environment, as
 * upstream's tests take them, and a synthetic ITE image built byte by byte.
 *
 * @web-only upstream reads the environment and the files in each test
 */

import { fixtureBytes, fixtureExists } from "@/core/testing/fixtureFile";
import { encodeUtf8 } from "@/core/text/utf";

/** A variable of the environment the tests run in; nothing in a browser or where it is unset. */
export const testEnvironment = (name: string): string | undefined => {
  const value = (globalThis as { process?: { env: Record<string, string | undefined> } }).process
    ?.env[name];
  return value === undefined || value === "" ? undefined : value;
};

/**
 * The bytes of the file the environment variable `name` names; nothing when it names none.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.image
 */
export function namedImage(name: string): Uint8Array | undefined {
  const path = testEnvironment(name);
  return path === undefined || !fixtureExists(path) ? undefined : fixtureBytes(path);
}

/**
 * The chip read `file` in the folder `EC_CHIP_READS` names: the five Legion reads, NM-D562
 * twice, NM-D563, NM-D711 twice. Nothing when the folder or the file is not there.
 *
 * @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataRealReadTests.data
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECRuntimeTreeTests.swift#ECRuntimeTreeTests.tree
 */
export function chipRead(file: string): Uint8Array | undefined {
  const folder = testEnvironment("EC_CHIP_READS");
  if (folder === undefined) return undefined;
  const path = `${folder}/${file}`;
  return fixtureExists(path) ? fixtureBytes(path) : undefined;
}

/**
 * An ITE NDS32 image `size` bytes long, erased: the reset vector jumping to itself (no
 * start-up code to read), the signature block, the version, and `0x11` from 0x100 to
 * 0x1FE.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ECFirmwareTests.swift#ECFirmwareTests.testPartsOfASyntheticImage
 */
export function syntheticECImage(size = 0x2c000, version = "ITE8380-EC-V9.99"): Uint8Array {
  const data = new Uint8Array(size).fill(0xff);
  data.set([0x48, 0x00, 0x00, 0x00], 0);
  data.set(
    [
      0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0x94, 0x85, 0x12, 0x5a, 0x5a, 0xaa, 0xaf, 0x55,
      0x55,
    ],
    0x80
  );
  data.set(encodeUtf8(version), 0x90);
  data.fill(0x11, 0x100, 0x1fe);
  return data;
}

/**
 * Writes `parts` into `bytes`, each at its offset.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.put
 */
function putAll(
  bytes: Uint8Array,
  parts: readonly (readonly [at: number, part: readonly number[]])[]
): void {
  for (const [at, part] of parts) bytes.set(part, at);
}

/**
 * A stub that selects the page XDATA 0x1005 holds plus `change`.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.stub
 */
export const eneStub = (change: number): number[] => [
  ...[0xc0, 0x82, 0xc0, 0x83, 0x90, 0x10, 0x01, 0xe0, 0xd0, 0x83, 0xd0, 0x82, 0xc0, 0xe0, 0x74],
  ...[0xa9, 0xc0, 0xe0, 0x74, 0xfd, 0xc0, 0xe0, 0xc0, 0x82, 0xc0, 0x83, 0x90, 0x10, 0x05, 0xe0],
  ...(change < 0 ? [0xc3, 0x94, -change] : [0x24, change]),
  ...[0x90, 0x10, 0x01, 0xf0, 0x22],
];

/**
 * `MOV DPTR,#target; AJMP stub`, for a row in the stub's 2 KB.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.row
 */
export const eneRow = (target: number, stub: number): number[] => [
  0x90,
  target >> 8,
  target & 0xff,
  (((stub >> 8) & 7) << 5) | 1,
  stub & 0xff,
];

/**
 * An ENE image of `size` bytes: code to 0x26ACD, erased after it.
 *
 * @upstream Packages/ECImage/Tests/ECImageTests/ENEFirmwareTests.swift#ENEFirmwareTests.image
 */
export function eneImage(size = 0x28000, name = "ABC12"): Uint8Array {
  const data = new Uint8Array(size).fill(0xff);
  for (let at = 0; at < Math.min(size, 0x26acd); at++) data[at] = (at * 7) | 1;
  const record = [0xff, 0xff, 0, 0, 0x06, 0x20, 0x18, 0x02, 0x09, ...encodeUtf8("904x"), 0, 0, 0];
  putAll(data, [
    [0, [0x02, 0x0e, 0xe2]],
    [0x0f80, record],
    [0x4000, [0x1e, 0x18, 0x00, 0x41, 0x00, 0x0c]],
    [0x4006, [...encodeUtf8(name), ...new Array<number>(8 - name.length).fill(0)]],
    [0x26acc, [0x22]],
    // Stubs less 2 and plus 2, 3, 7 and 8; a row to each but the last.
    [0x5000, eneStub(-2)],
    [0x5026, eneStub(2)],
    [0x504b, eneStub(3)],
    [0x50df, eneStub(7)],
    [0x5104, eneStub(8)],
    [0x5200, eneRow(0x1234, 0x5000)],
    [0x5205, eneRow(0x0010, 0x5026)],
    [0x520a, eneRow(0x3fff, 0x504b)],
    [0x520f, eneRow(0x0100, 0x50df)],
    // The code that computes a record's address: 0x27000 + 0x80 * n.
    [
      0x16e6e,
      [
        0x75, 0xf0, 0x80, 0xa4, 0xff, 0xe4, 0x2f, 0xff, 0xe5, 0xf0, 0x34, 0x70, 0xfe, 0xe4, 0x34,
        0x02, 0xfd,
      ],
    ],
  ]);
  // The interrupts: every vector but 5, 6 and 7, 0 and 2 to one handler.
  for (let number = 0; number < 32; number++) {
    data.set([0x02, 0x90, number === 2 ? 0 : number], 0x8003 + 8 * number);
  }
  for (let number = 5; number <= 7; number++) data[0x8003 + 8 * number] = 0x22;
  return data;
}

/**
 * The bytes that tell an ENE image, with one call into page 4: its last page ends at 0x14000.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECImageTests.swift#ECImageTests.ene
 */
export function shortENEImage(name = "ABC12"): Uint8Array {
  const image = new Uint8Array(0x14000).fill(0xff);
  putAll(image, [
    [0, [0x02, 0x0e, 0xe2]],
    [0x0f82, [0, 0, 0x06, 0x20, 0x18, 0x02, 0x09, ...encodeUtf8("904x"), 0, 0, 0]],
    [0x4000, [0x1e, 0x18, 0x00, 0x41, 0x00, 0x0c, ...encodeUtf8(name), 0, 0, 0]],
    [0x5026, eneStub(2)],
    [0x5205, eneRow(0x0010, 0x5026)],
    [0x10010, [0x22]],
  ]);
  for (let number = 0; number < 32; number++) image.set([0x02, 0x90, number], 0x8003 + 8 * number);
  return image;
}
