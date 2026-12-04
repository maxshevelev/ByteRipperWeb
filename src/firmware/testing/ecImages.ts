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
