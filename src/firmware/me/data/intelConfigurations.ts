import { decompressLzma } from "@/firmware/compression/firmwareDecompression";
import type { ImageRange } from "@/firmware/imageReader";
import { find, tagBytes, u16, u32 } from "@/firmware/me/bytes";
import { holdsBIOS } from "@/firmware/me/cleaning/biosSignature";
import { sha256, sha384 } from "@/firmware/me/crypto/digest";
import { meRegion } from "@/firmware/me/layout/flashDescriptor";

/**
 * Intel's default settings of CSME 11 to 14 — file 6 of the MFS volume, `intel.cfg` — by the
 * firmware build they belong to (upstream's `Design/ME_CLEANING.md` §6).
 *
 * A field update replaces the code and leaves the old file 6. The signed manifest of `FTPR` holds
 * the SHA-256 of the right one, so a file is chosen by that digest and by nothing else: no version
 * is guessed, and a file that is not the firmware's own cannot be returned.
 *
 * The catalogue is one resource, made upstream out of stock regions and dumps. It is encoded with a
 * password that stands here in the open: that keeps the content from being indexed and protects
 * nothing. It is served as it is, never decoded.
 *
 *     "BRIC", u16 format, u16 count, SHA-256 of the files' run,
 *     then encoded: LZMA of that run, count × (u32 length, bytes)
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations
 */

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.format */
const FORMAT = 1;
const TAG = tagBytes("BRIC");
const PASSWORD = tagBytes("ByteRipper intel.cfg");
/** More than the catalogue comes to; a larger size is a damaged file. */
const LIMIT = 64 * 2 ** 20;
/** The head before the encoded part. */
const HEAD = 40;

/** Where the catalogue's bytes come from: the app's own copy in the worker, the disk in a test. */
export type CatalogueSource = () => Uint8Array | undefined;

let source: CatalogueSource = () => undefined;
let held: readonly Uint8Array[] | undefined;

/** @web-only upstream reads its bundle */
export function installIntelConfigurationSource(next: CatalogueSource): void {
  source = next;
  held = undefined;
}

/**
 * The files of the catalogue the app carries; none where it is damaged.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.bundled
 */
export function bundledIntelConfigurations(): readonly Uint8Array[] {
  if (held === undefined) {
    const bytes = source();
    // Not read this time, as with no network: asked for again at the next need.
    if (bytes === undefined) return [];
    held = decodeIntelConfigurations(bytes) ?? [];
  }
  return held;
}

/**
 * The file the manifest of the firmware in `bounds` of `region` names, if `files` has it.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.file
 */
export function namedIntelConfiguration(
  region: Uint8Array,
  bounds: ImageRange,
  files: readonly Uint8Array[]
): Uint8Array | undefined {
  const manifest = manifestIn(region, bounds);
  if (manifest === undefined) return undefined;
  // Over all of them the short digest first: this SHA-384 is fifteen times slower.
  return (
    files.find((file) => holds(manifest, sha256(file))) ??
    files.find((file) => holds(manifest, sha384(file)))
  );
}

// MARK: - The catalogue's file

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.decode */
export function decodeIntelConfigurations(bytes: Uint8Array): Uint8Array[] | undefined {
  if (bytes.length <= HEAD || find(bytes, TAG, 0, TAG.length) !== 0 || u16(bytes, 4) !== FORMAT) {
    return undefined;
  }
  let joined: Uint8Array;
  try {
    joined = decompressLzma(codedConfigurations(bytes.subarray(HEAD)), LIMIT).bytes;
  } catch {
    return undefined;
  }
  if (find(bytes, sha256(joined), 8, HEAD) !== 8) return undefined;
  const files: Uint8Array[] = [];
  let at = 0;
  while (at + 4 <= joined.length) {
    const length = u32(joined, at);
    if (length === 0 || length > joined.length - at - 4) return undefined;
    files.push(joined.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return at === joined.length && files.length === u16(bytes, 6) ? files : undefined;
}

/**
 * XOR with SHA-256(password, block number): the same call encodes and decodes.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.coded
 */
export function codedConfigurations(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  const seed = new Uint8Array(PASSWORD.length + 4);
  seed.set(PASSWORD);
  for (let start = 0; start < out.length; start += 32) {
    new DataView(seed.buffer).setUint32(PASSWORD.length, start / 32, true);
    const key = sha256(seed);
    for (let at = start; at < Math.min(start + 32, out.length); at++) {
      out[at] = (out[at] ?? 0) ^ (key[at - start] ?? 0);
    }
  }
  return out;
}

// MARK: - The manifest

/**
 * Whether `file` is the file 6 of the firmware in `bounds` of `bytes`.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.isFirmwaresOwn
 */
export function isFirmwaresOwn(file: Uint8Array, bytes: Uint8Array, bounds: ImageRange): boolean {
  const manifest = manifestIn(bytes, bounds);
  return manifest !== undefined && isNamed(file, manifest);
}

/**
 * Whether `file` is the file 6 of another build than the firmware in `region`. Nothing where the
 * firmware's manifest is not found, or cannot be told from one of an update in a BIOS around it.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.isForeign
 */
export function isForeignIntelConfiguration(
  file: Uint8Array,
  region: Uint8Array
): boolean | undefined {
  const described = meRegion(region);
  if (described === undefined && holdsBIOS(region)) return undefined;
  const manifest = manifestIn(
    region,
    described === undefined
      ? { start: 0, end: region.length }
      : {
          start: described.base,
          end: Math.min(described.base + described.size, region.length),
        }
  );
  return manifest === undefined ? undefined : !isNamed(file, manifest);
}

/**
 * The head of the `FTPR` code partition, where its manifest is.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.manifest
 */
function manifestIn(bytes: Uint8Array, bounds: ImageRange): Uint8Array | undefined {
  const directory = tagBytes("$CPD");
  const partition = tagBytes("FTPR");
  const manifest = tagBytes("$MN2");
  for (
    let found = find(bytes, directory, bounds.start, bounds.end);
    found >= 0;
    found = find(bytes, directory, found + 4, bounds.end)
  ) {
    const end = Math.min(found + 0x3000, bounds.end);
    if (
      end - found > 16 &&
      find(bytes, partition, found + 12, found + 16) >= 0 &&
      find(bytes, manifest, found, end) >= 0
    ) {
      return bytes.subarray(found, end);
    }
  }
  return undefined;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Data/IntelConfigurations.swift#IntelConfigurations.isNamed */
const isNamed = (file: Uint8Array, manifest: Uint8Array): boolean =>
  holds(manifest, sha256(file)) || holds(manifest, sha384(file));

/** The manifest stores the digest in either byte order. */
const holds = (manifest: Uint8Array, digest: Uint8Array): boolean =>
  find(manifest, digest, 0, manifest.length) >= 0 ||
  find(manifest, digest.slice().reverse(), 0, manifest.length) >= 0;
