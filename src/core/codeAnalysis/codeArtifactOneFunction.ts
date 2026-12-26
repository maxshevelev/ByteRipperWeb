import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { decodeUtf8 } from "@/core/text/utf";

/**
 * An artifact read for one function: that function whole, every other one without its code, and
 * the tables of the analysis as they are. A diff opens one function, and decoding the code of
 * all the others is most of the time a whole revision takes to read. The others still name their
 * entries, so a call on a line of the function leads where it did.
 *
 * A function the artifact does not hold is simply not there, as in the whole artifact. Text that
 * does not read as an artifact's layout is decoded whole, which reports what is wrong with it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+OneFunction.swift#CodeArtifact.decoding
 */
export function decodingOneFunction(data: Uint8Array, entry: CodeAddress): CodeArtifact {
  const reduced = new Walk(data).artifact(entry);
  return CodeArtifact.fromData(reduced ?? data);
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const COMMA = 0x2c;
const COLON = 0x3a;

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));

/** What a function keeps out of its code: everything else is short. */
const CODE_KEYS = ["c", "c_spans", "c_sites", "c_fields", "c_unreachable", "instructions"].map(
  ascii
);
const FUNCTIONS_KEY = ascii("functions");
const ENTRY_KEY = ascii("entry");

const isSpace = (byte: number | undefined): boolean =>
  byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;

/**
 * Walks the JSON of an artifact without decoding it and writes the same text with the code taken
 * out of every function but one. It reads only what it must: where a value ends, and the keys of
 * the functions.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+OneFunction.swift#OneFunctionReader
 */
class Walk {
  private at = 0;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  private same(start: number, end: number, key: Uint8Array): boolean {
    if (end - start !== key.length) return false;
    for (let index = 0; index < key.length; index++) {
      if (this.bytes[start + index] !== key[index]) return false;
    }
    return true;
  }

  artifact(entry: CodeAddress): Uint8Array | undefined {
    if (!this.consume(OPEN_BRACE)) return undefined;
    for (;;) {
      this.skipSpace();
      const key = this.string();
      if (key === undefined) return undefined;
      if (!this.consume(COLON)) return undefined;
      this.skipSpace();
      if (this.same(key[0], key[1], FUNCTIONS_KEY)) {
        const start = this.at;
        const functions = this.functions(entry);
        if (functions === undefined) return undefined;
        const tail = this.bytes.subarray(this.at);
        const whole = new Uint8Array(start + functions.length + tail.length);
        whole.set(this.bytes.subarray(0, start), 0);
        whole.set(functions, start);
        whole.set(tail, start + functions.length);
        return whole;
      }
      if (!this.skipValue()) return undefined;
      // The functions are still to come.
      if (!this.consume(COMMA)) return undefined;
    }
  }

  /** The array of functions, each as it is to be decoded. */
  private functions(entry: CodeAddress): Uint8Array | undefined {
    if (!this.consume(OPEN_BRACKET)) return undefined;
    const out: number[] = [OPEN_BRACKET];
    this.skipSpace();
    if (this.bytes[this.at] === CLOSE_BRACKET) {
      this.at += 1;
      out.push(CLOSE_BRACKET);
      return Uint8Array.from(out);
    }
    let first = true;
    const pieces: Uint8Array[] = [];
    const flush = () => {
      if (out.length > 0) pieces.push(Uint8Array.from(out.splice(0)));
    };
    for (;;) {
      if (!first) out.push(COMMA);
      first = false;
      flush();
      const fn = this.function(entry);
      if (fn === undefined) return undefined;
      pieces.push(...fn);
      this.skipSpace();
      if (this.at >= this.bytes.length) return undefined;
      const next = this.bytes[this.at];
      this.at += 1;
      if (next === CLOSE_BRACKET) {
        out.push(CLOSE_BRACKET);
        flush();
        const length = pieces.reduce((sum, piece) => sum + piece.length, 0);
        const joined = new Uint8Array(length);
        let offset = 0;
        for (const piece of pieces) {
          joined.set(piece, offset);
          offset += piece.length;
        }
        return joined;
      }
      if (next !== COMMA) return undefined;
      this.skipSpace();
    }
  }

  /**
   * One function: the whole text for the one asked for, and for any other only the members that
   * are not its code.
   */
  private function(entry: CodeAddress): Uint8Array[] | undefined {
    this.skipSpace();
    const start = this.at;
    if (!this.consume(OPEN_BRACE)) return undefined;
    const kept: [number, number][] = [];
    let isAsked = false;
    this.skipSpace();
    if (this.bytes[this.at] === CLOSE_BRACE) {
      this.at += 1;
      return [this.bytes.subarray(start, this.at)];
    }
    for (;;) {
      this.skipSpace();
      const memberStart = this.at;
      const key = this.string();
      if (key === undefined) return undefined;
      if (!this.consume(COLON)) return undefined;
      this.skipSpace();
      const valueStart = this.at;
      if (!this.skipValue()) return undefined;
      if (this.same(key[0], key[1], ENTRY_KEY) && this.bytes[valueStart] === QUOTE) {
        const text = decodeUtf8(this.bytes.subarray(valueStart + 1, this.at - 1));
        isAsked = CodeAddress.fromHex(text)?.equals(entry) ?? false;
      }
      if (!CODE_KEYS.some((code) => this.same(key[0], key[1], code))) {
        kept.push([memberStart, this.at]);
      }
      this.skipSpace();
      if (this.at >= this.bytes.length) return undefined;
      const next = this.bytes[this.at];
      this.at += 1;
      if (next === CLOSE_BRACE) break;
      if (next !== COMMA) return undefined;
    }
    if (isAsked) return [this.bytes.subarray(start, this.at)];
    const out: Uint8Array[] = [Uint8Array.of(OPEN_BRACE)];
    kept.forEach(([from, to], index) => {
      if (index > 0) out.push(Uint8Array.of(COMMA));
      out.push(this.bytes.subarray(from, to));
    });
    out.push(Uint8Array.of(CLOSE_BRACE));
    return out;
  }

  private skipSpace(): void {
    while (this.at < this.bytes.length && isSpace(this.bytes[this.at])) this.at += 1;
  }

  private consume(byte: number): boolean {
    this.skipSpace();
    if (this.at >= this.bytes.length || this.bytes[this.at] !== byte) return false;
    this.at += 1;
    return true;
  }

  /** Where the contents of the string at `at` lie, quotes off, and `at` past it. */
  private string(): [number, number] | undefined {
    const start = this.at + 1;
    return this.skipString() ? [start, this.at - 1] : undefined;
  }

  private skipString(): boolean {
    if (this.at >= this.bytes.length || this.bytes[this.at] !== QUOTE) return false;
    this.at += 1;
    const start = this.at;
    // `indexOf`, not a loop: the C of a function is one long string, and strings are most of
    // what is walked over.
    while (this.at < this.bytes.length) {
      const index = this.bytes.indexOf(QUOTE, this.at);
      if (index < 0) return false;
      let slashes = 0;
      while (index - slashes > start && this.bytes[index - slashes - 1] === BACKSLASH) slashes += 1;
      this.at = index + 1;
      if (slashes % 2 === 0) return true;
    }
    return false;
  }

  /** Past the value at `at`: a string, a number or a word, or an object or array to its end. */
  private skipValue(): boolean {
    if (this.at >= this.bytes.length) return false;
    const first = this.bytes[this.at];
    if (first === QUOTE) return this.skipString();
    if (first === OPEN_BRACE || first === OPEN_BRACKET) {
      let depth = 0;
      while (this.at < this.bytes.length) {
        const byte = this.bytes[this.at];
        if (byte === QUOTE) {
          if (!this.skipString()) return false;
          continue;
        }
        if (byte === OPEN_BRACE || byte === OPEN_BRACKET) depth += 1;
        else if (byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
          depth -= 1;
          if (depth === 0) {
            this.at += 1;
            return true;
          }
        }
        this.at += 1;
      }
      return false;
    }
    while (this.at < this.bytes.length) {
      const byte = this.bytes[this.at];
      if (byte === COMMA || byte === CLOSE_BRACE || byte === CLOSE_BRACKET || isSpace(byte)) {
        return true;
      }
      this.at += 1;
    }
    return false;
  }
}
