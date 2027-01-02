/**
 * EFS volumes built page by page, for the tests of the volume and of what is cleaned out of one. The
 * CRCs come from an independent bitwise implementation, so a shared wrong one cannot fake a "valid".
 */

export const PAGE_SIZE = 0x1000;
export const PAGE_HEADER_SIZE = 0x10;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
export const put16 = (bytes: Uint8Array, at: number, value: number) =>
  view(bytes).setUint16(at, value, true);
export const put32 = (bytes: Uint8Array, at: number, value: number) =>
  view(bytes).setUint32(at, value >>> 0, true);

export function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, one) => sum + one.length, 0));
  let at = 0;
  for (const one of parts) {
    out.set(one, at);
    at += one.length;
  }
  return out;
}

export function crcFromZero(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb8_8320 : crc >>> 1;
  }
  return crc >>> 0;
}

export function systemPage(options: {
  dictionary?: number;
  committed?: number;
  reserved?: number;
  revision?: number;
  order: readonly number[];
}): Uint8Array {
  const page = new Uint8Array(PAGE_SIZE).fill(0xff);
  put16(page, 0, 0x0001);
  put16(page, 2, options.dictionary ?? 0x000a);
  put32(page, 4, options.revision ?? 1);
  page[8] = 2;
  page[9] = options.committed ?? 2;
  page[10] = options.reserved ?? 0;
  page[11] = 1;
  put32(page, 12, crcFromZero(page.subarray(0, 12)));
  const index = concat(Uint8Array.from(options.order), new Uint8Array(8), new Uint8Array(4));
  put32(index, options.order.length + 8, crcFromZero(index.subarray(0, options.order.length + 8)));
  page.set(index, PAGE_HEADER_SIZE);
  return page;
}

export function dataPage(seed: number, reserved = false): Uint8Array {
  const page = new Uint8Array(PAGE_SIZE).fill(0xff);
  put16(page, 0, 0x0000);
  put16(page, 2, 0x0000);
  put32(page, 4, 1);
  page.fill(0, 8, 12);
  put32(page, 12, crcFromZero(page.subarray(0, 12)));
  if (!reserved) {
    for (let i = 0; i < PAGE_SIZE - PAGE_HEADER_SIZE - 4; i++)
      page[PAGE_HEADER_SIZE + i] = (seed + i) & 0xff;
  }
  put32(page, PAGE_SIZE - 8, 0xffff_ffff);
  const body = page.subarray(PAGE_HEADER_SIZE, PAGE_SIZE - 4);
  put32(page, PAGE_SIZE - 4, reserved ? 0xffff_ffff : crcFromZero(body));
  return page;
}

const BODY = PAGE_SIZE - PAGE_HEADER_SIZE - 0x08;

/**
 * A CSME 18-shaped volume (dictionary 0B, 12 + 6 Data pages, index in order), its Data pages
 * erased unless `written` puts metadata and bytes at a data-area offset.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/EFSTests.swift#EFSTests.csme18Volume
 */
export function csme18Volume(
  written: readonly { readonly offset: number; readonly size: number }[] = [],
  revision = 1,
  dictionary = 0x000b
): Uint8Array {
  const order = Array.from({ length: 18 }, (_, at) => at);
  const pages = order.map(() => dataPage(0, true));
  for (const file of written) {
    const bytes = [file.size & 0xff, file.size >> 8, 0x12, 0x34, ...Array(file.size).fill(0x5a)];
    bytes.forEach((byte, index) => {
      const at = file.offset + index;
      const page = pages[Math.floor(at / BODY)];
      if (page !== undefined) page[PAGE_HEADER_SIZE + (at % BODY)] = byte;
    });
  }
  return concat(systemPage({ revision, dictionary, committed: 12, reserved: 6, order }), ...pages);
}
