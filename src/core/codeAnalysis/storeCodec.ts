import { sha256 } from "@/core/crypto/sha256";
import { deflateRawDecode, deflateRawEncode } from "@/firmware/compression/zlibCodec";

/**
 * The arithmetic the store spends its time in: raw DEFLATE both ways, the gzip trailer's CRC-32,
 * and SHA-256. Pure TypeScript by default, so the core and its tests run anywhere; the shell's
 * main process installs Node's (`node:zlib`, `node:crypto`), which do the same work in native
 * code — the main process serves every window, and a page waits on it while it hashes.
 *
 * What comes out is the same either way where it is compared: a digest is a digest, inflating
 * gives back the bytes deflated. A deflated stream is not compared anywhere — it is named by the
 * digest of what it inflates to — so Node's may differ from this repository's, and each reads the
 * other's.
 *
 * @web-only upstream calls the platform's zlib and CryptoKit directly; here the core has none,
 * and the shell hands it Node's
 */
export interface StoreCodec {
  /**
   * The bytes of a raw DEFLATE stream; throws for anything else, or past `limit` bytes of output.
   */
  inflateRaw(data: Uint8Array, limit: number): Uint8Array;
  /** `data` as a raw DEFLATE stream. */
  deflateRaw(data: Uint8Array): Uint8Array;
  /** The CRC-32 (IEEE) of `data`, as an unsigned number. */
  crc32(data: Uint8Array): number;
  /** The SHA-256 of `data`, thirty-two bytes. */
  sha256(data: Uint8Array): Uint8Array;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

/** The CRC-32 of the gzip trailer (RFC 1952), table-driven. */
function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * The codec in pure TypeScript: this repository's DEFLATE (`zlibCodec.ts`) and SHA-256.
 *
 * @web-only
 */
export const PURE_STORE_CODEC: StoreCodec = {
  inflateRaw: deflateRawDecode,
  deflateRaw: deflateRawEncode,
  crc32,
  sha256,
};

let installed: StoreCodec = PURE_STORE_CODEC;

/** The codec in force. @web-only */
export const storeCodec = (): StoreCodec => installed;

/**
 * Puts `codec` in force for every store of this process — what it leaves out stays pure
 * TypeScript; nothing puts the pure codec back.
 *
 * @web-only the shell's main process hands Node's codec here once, at launch
 */
export function installStoreCodec(codec?: Partial<StoreCodec>): void {
  installed = { ...PURE_STORE_CODEC, ...codec };
}
