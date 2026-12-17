/**
 * What the code-analysis tests share: the small TE module upstream's CodeModelTests and
 * CodeSyntaxTests both read.
 */

/** Writes `value`, `count` bytes little-endian, at `offset`. */
// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.write
function write(data: Uint8Array, offset: number, value: number, count: number): void {
  for (let index = 0; index < count; index++) {
    data[offset + index] = Math.floor(value / 2 ** (8 * index)) & 0xff;
  }
}

/** A TE image whose .text is at RVA 0x220 and file offset 0x68. */
// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.teModule
export function teModule(): Uint8Array {
  const data = new Uint8Array(0x100);
  data[0] = 0x56;
  data[1] = 0x5a;
  write(data, 2, 0x14c, 2);
  data[4] = 1;
  data[5] = 0x0b;
  write(data, 6, 0x200, 2);
  write(data, 8, 0x220, 4);
  write(data, 12, 0x220, 4);
  const section = 40;
  data.set(
    Array.from(".text", (char) => char.charCodeAt(0)),
    section
  );
  write(data, section + 8, 0x40, 4);
  write(data, section + 12, 0x220, 4);
  write(data, section + 16, 0x40, 4);
  write(data, section + 20, 0x240, 4);
  write(data, section + 36, 0x6000_0020, 4);
  return data;
}
