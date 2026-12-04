/**
 * Bytes as hex text, and back.
 *
 * Ported from `ClipboardCodec.swift`. Hex text is what travels: it pastes into
 * a forum post, a bug report, a terminal, and back into this application. The
 * parser is deliberately generous about what it accepts — space-separated,
 * run-together, `0x`-prefixed, with or without line breaks — because what
 * arrives on a clipboard came from somewhere else and was formatted by
 * somebody else's tool.
 */

import { bareHexNumber } from "@/core/hexText/hexText";

/**
 * Bytes as uppercase pairs separated by spaces, wrapped every 16.
 *
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/ClipboardCodec.swift#ClipboardCodec.hexText
 */
export function formatHex(bytes: Uint8Array, perLine = 16): string {
  const ascii = formatHexASCII(bytes, perLine);
  // Turned into a string a run at a time: one call per character would be millions of calls,
  // and one call for the whole would overflow the stack with its arguments. (`TextDecoder` is
  // faster still, and is the clipboard's, `hexClipboardText`: it is a DOM global, which
  // `src/core` does without.)
  const parts: string[] = [];
  for (let at = 0; at < ascii.length; at += 0x8000) {
    parts.push(
      String.fromCharCode.apply(null, ascii.subarray(at, at + 0x8000) as unknown as number[])
    );
  }
  return parts.join("");
}

/**
 * `formatHex`'s text as ASCII, for a clipboard entry built as a blob: a selection past a few
 * hundred megabytes is more text than a string can hold.
 *
 * @web-only upstream's `hexText` is a `String`; a JavaScript string has a length limit a
 * clipboard blob does not
 */
export function formatHexASCII(bytes: Uint8Array, perLine = 16): Uint8Array<ArrayBuffer> {
  if (bytes.length === 0) return new Uint8Array(0);
  // Written into one buffer: a whole dump's selection is tens of megabytes of text, which a
  // string per byte would take seconds and gigabytes to build.
  const out = new Uint8Array(bytes.length * 3 - 1);
  let at = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (i > 0) out[at++] = i % perLine === 0 ? 0x0a : 0x20;
    const byte = bytes[i] as number;
    out[at++] = HEX_DIGITS[byte >> 4] as number;
    out[at++] = HEX_DIGITS[byte & 0x0f] as number;
  }
  return out;
}

/** `0`–`9`, `A`–`F`, as ASCII codes. */
const HEX_DIGITS = Uint8Array.from("0123456789ABCDEF", (digit) => digit.charCodeAt(0));

/** The value of a hex digit's character code, or -1 for any other character. */
function nibbleOf(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  const lower = code | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : -1;
}

/** What separates tokens: whitespace, as `\s` matches it, and list punctuation. */
function isSeparator(code: number): boolean {
  if (code === 0x20 || (code >= 0x09 && code <= 0x0d)) return true;
  if (code === 0x2c || code === 0x3b || code === 0x7c) return true;
  return code >= 0x80 && /\s/.test(String.fromCharCode(code));
}

/**
 * Hex text as bytes, or `undefined` when the text does not unambiguously read
 * as one.
 *
 * Strict, as upstream's is, and for a reason worth stating: a generous parser
 * that simply kept every hex digit would read "hello world" as `ED` and paste
 * a byte into somebody's firmware. Whitespace and list punctuation separate
 * tokens; each token must be hex digits through and through, after an optional
 * `0x`. An odd number of digits is refused rather than guessed at —
 * a missing nibble means the paste was truncated.
 *
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/ClipboardCodec.swift#ClipboardCodec.bytes
 * @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/ClipboardCodec.swift#ClipboardCodec.CodecError
 * @upstream-differs answers undefined for text that is not hex, rather than throwing invalidHexText
 */
export function parseHex(text: string): Uint8Array | undefined {
  // One pass over the characters, with no token strings: a pasted dump is tens of megabytes of
  // text. Whitespace and list punctuation separate; upstream splits on whitespace alone, but
  // `0x00, 0x0F, 0xFF` is what a C array puts on a clipboard and refusing it would be
  // strictness without a purpose.
  const bytes = new Uint8Array(Math.ceil(text.length / 2));
  let nibbles = 0;
  let at = 0;
  while (at < text.length) {
    if (isSeparator(text.charCodeAt(at))) {
      at++;
      continue;
    }
    // A token: an optional per-token `0x` prefix, as a disassembler writes it, then hex digits
    // through and through, at least one.
    if (text.charCodeAt(at) === 0x30 && (text.charCodeAt(at + 1) | 0x20) === 0x78) at += 2;
    const first = at;
    for (; at < text.length; at++) {
      const code = text.charCodeAt(at);
      if (isSeparator(code)) break;
      const nibble = nibbleOf(code);
      if (nibble < 0) return undefined;
      const index = nibbles >> 1;
      bytes[index] = nibbles % 2 === 0 ? nibble << 4 : (bytes[index] as number) | nibble;
      nibbles++;
    }
    if (at === first) return undefined;
  }
  if (nibbles === 0 || nibbles % 2 !== 0) return undefined;
  return bytes.slice(0, nibbles / 2);
}

/**
 * An address, as the offset column writes it.
 *
 * Eight upper-case digits, zero-padded, with no `0x` — upstream's
 * `bareAddress`. One place decides it, so the column, the menus that name an
 * offset, the bookmark list and the panes' status line all spell an address the
 * same way, and a reader can compare two of them at a glance.
 *
 * @upstream ByteRipperApp/Hex/HexView.swift#UInt64.bareAddress
 * @upstream ByteRipperApp/Hex/HexView.swift#UInt64.hexAddress
 */
export function hexAddress(offset: number): string {
  return bareHexNumber(offset, { digits: 8 });
}
