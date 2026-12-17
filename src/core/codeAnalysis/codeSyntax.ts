import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import type { CodeModel } from "@/core/codeAnalysis/codeModel";
import { ICU_LINE_END, ICU_LINE_START, ICU_WORD_BOUNDARY } from "@/core/codeAnalysis/swiftStrings";

/**
 * What a token is.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeToken.Kind
 */
export type CodeTokenKind =
  | "keyword"
  | "comment"
  | "type"
  | "constant"
  | "string"
  | "parameter"
  | "local"
  | "function"
  | "global"
  | "label"
  | "mnemonic"
  | "address"
  | "bytes"
  /**
   * A call the processor model makes into one of its own named operations — x86's
   * `InterruptDescriptorTableRegister` for SIDT. It reads as a call and opens an explanation;
   * there is nothing to go to.
   */
  | "pcode"
  /** An annotation's words beside the code: the agent's, the person's. */
  | "note"
  | "personNote"
  /** A chip register's name: a named address outside the image. */
  | "register";

/**
 * Where a click on a token goes: a function of the module, an instruction of the listing, or
 * bytes of the module that are not code; or a `goto`'s label — the place in the same function's
 * C where the label is defined, `NAME:` on a line of its own. A label goes by name, since a label
 * the review renamed no longer spells its address.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeLink
 */
export type CodeLink =
  | { readonly kind: "function"; readonly index: number }
  | { readonly kind: "line"; readonly index: number }
  | { readonly kind: "bytes"; readonly address: CodeAddress }
  | { readonly kind: "label"; readonly name: string };

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeLink */
export const CodeLink = {
  /** Whether two links go to the same place (upstream's synthesized `Equatable`). */
  equals(a: CodeLink | undefined, b: CodeLink | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    switch (a.kind) {
      case "function":
      case "line":
        return b.kind === a.kind && b.index === a.index;
      case "bytes":
        return b.kind === "bytes" && b.address.equals(a.address);
      case "label":
        return b.kind === "label" && b.name === a.name;
    }
  },
};

/**
 * One coloured, perhaps clickable, stretch of a line of code: where it is in UTF-16 units — the
 * units an attributed string counts, and a JS string's — what it is, and where a click on it goes.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeToken
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeToken.init
 */
export interface CodeToken {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeToken.start */
  readonly start: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeToken.length */
  readonly length: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeToken.kind */
  readonly kind: CodeTokenKind;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeToken.link */
  readonly link?: CodeLink | undefined;
}

const token = (
  start: number,
  length: number,
  kind: CodeTokenKind,
  link?: CodeLink | undefined
): CodeToken => (link === undefined ? { start, length, kind } : { start, length, kind, link });

// MARK: - C

/**
 * The tokens of a function's decompiled C. A v4 artifact says what each token is; an older one is
 * read by a small C lexer that knows the artifact's function names and Ghidra's `DAT_`/`LAB_`
 * spelling of an address, so a call is a link either way.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeModel.cTokens
 */
export function cTokens(model: CodeModel, index: number): CodeToken[] {
  const c = model.functions[index]?.c;
  if (c === undefined) return [];
  return withLabels(spannedTokens(model, index, c), c);
}

function spannedTokens(model: CodeModel, index: number, c: string): CodeToken[] {
  const spans = model.functions[index]?.cSpans ?? [];
  if (spans.length === 0) return lexC(model, c);
  const length = c.length;
  const tokens: CodeToken[] = [];
  for (const span of spans) {
    const kind = span.kind;
    if (kind === undefined || span.start + span.length > length) continue;
    const link = span.target === undefined ? undefined : model.link(span.target);
    switch (kind) {
      case "constant": {
        const text = utf16Slice(c, span.start, span.length);
        const isString = text.startsWith('"') || text.startsWith('L"') || text.startsWith('u"');
        tokens.push(token(span.start, span.length, isString ? "string" : "constant"));
        break;
      }
      case "function":
        tokens.push(
          token(
            span.start,
            span.length,
            "function",
            link ?? functionLink(model, utf16Slice(c, span.start, span.length))
          )
        );
        break;
      case "global":
        tokens.push(token(span.start, span.length, "global", link));
        break;
      default:
        tokens.push(token(span.start, span.length, kind));
    }
  }
  return tokens;
}

// MARK: - Labels

/**
 * `NAME:` alone on its line, as the decompiler writes a label — the line's ends as ICU's
 * `anchorsMatchLines` finds them, which also end a line at U+000B, U+000C and U+0085.
 */
const LABEL_DEFINITION = new RegExp(
  String.raw`${ICU_LINE_START}[ \t]*([A-Za-z_][A-Za-z0-9_]*):[ \t]*${ICU_LINE_END}`,
  "dgv"
);
/** `goto NAME;`, after ICU's word boundary, which knows every script's words. */
const GOTO_STATEMENT = new RegExp(
  String.raw`${ICU_WORD_BOUNDARY}goto[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*;`,
  "dgv"
);
/** An identifier after ICU's word boundary. */
const SIGNATURE_WORD = new RegExp(`${ICU_WORD_BOUNDARY}[A-Za-z_][A-Za-z0-9_]*`, "gv");

/** Whether two stretches share a unit, as `NSIntersectionRange(…).length > 0` says. */
const intersects = (aStart: number, aLength: number, bStart: number, bLength: number) =>
  Math.min(aStart + aLength, bStart + bLength) - Math.max(aStart, bStart) > 0;

/**
 * `tokens` with the C's labels in them: each `goto NAME;` a link to where `NAME:` stands, and that
 * definition a label too, so a click on either highlights both. The decompiler marks no label in
 * its spans, and the lexer knew only Ghidra's `LAB_` spelling, so they are read off the text here
 * — read, never rewritten. A `goto` or a colon inside a comment or a string is not one.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeModel.withLabels
 */
export function withLabels(tokens: readonly CodeToken[], c: string): CodeToken[] {
  const quoted = tokens.filter((each) => each.kind === "comment" || each.kind === "string");
  const isQuoted = (start: number, length: number) =>
    quoted.some((each) => intersects(each.start, each.length, start, length));
  const labels: CodeToken[] = [];
  const defined = new Set<string>();
  for (const match of c.matchAll(LABEL_DEFINITION)) {
    const name = match[1];
    const at = match.indices?.[1];
    if (name === undefined || at === undefined) continue;
    if (C_KEYWORDS.has(name) || isQuoted(at[0], name.length)) continue;
    defined.add(name);
    labels.push(token(at[0], name.length, "label"));
  }
  for (const match of c.matchAll(GOTO_STATEMENT)) {
    const name = match[1];
    const at = match.indices?.[1];
    if (name === undefined || at === undefined || isQuoted(at[0], name.length)) continue;
    labels.push(
      token(at[0], name.length, "label", defined.has(name) ? { kind: "label", name } : undefined)
    );
  }
  if (labels.length === 0 && !tokens.some((each) => each.kind === "label")) return [...tokens];
  const kept = tokens.filter(
    (each) =>
      each.kind !== "label" &&
      !labels.some((label) => intersects(label.start, label.length, each.start, each.length))
  );
  return [...kept, ...labels].sort((a, b) => a.start - b.start);
}

function functionLink(model: CodeModel, name: string): CodeLink | undefined {
  const index = model.functionsByName.get(name);
  return index === undefined ? undefined : { kind: "function", index };
}

/** `length` UTF-16 units of `text` from `start`; empty when they run past its end. */
function utf16Slice(text: string, start: number, length: number): string {
  if (start < 0 || length < 0 || start + length > text.length) return "";
  return text.slice(start, start + length);
}

const C_KEYWORDS: ReadonlySet<string> = new Set([
  "if",
  "else",
  "while",
  "do",
  "for",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "return",
  "goto",
  "sizeof",
  "struct",
  "union",
  "enum",
  "typedef",
  "const",
  "volatile",
  "static",
  "extern",
  "unsigned",
  "signed",
]);

const C_TYPES: ReadonlySet<string> = new Set([
  "void",
  "char",
  "short",
  "int",
  "long",
  "float",
  "double",
  "bool",
  "byte",
  "word",
  "dword",
  "qword",
  "uint",
  "ushort",
  "ulong",
  "uchar",
  "longlong",
  "ulonglong",
  "undefined",
  "undefined1",
  "undefined2",
  "undefined4",
  "undefined8",
  "code",
  "wchar_t",
  "wchar16",
  "size_t",
  "BOOLEAN",
  "UINT8",
  "UINT16",
  "UINT32",
  "UINT64",
  "UINTN",
  "INT8",
  "INT16",
  "INT32",
  "INT64",
  "INTN",
  "CHAR8",
  "CHAR16",
  "VOID",
]);

const isIdentifierStart = (unit: number) =>
  (unit >= 0x41 && unit <= 0x5a) || (unit >= 0x61 && unit <= 0x7a) || unit === 0x5f;
const isIdentifier = (unit: number) => isIdentifierStart(unit) || (unit >= 0x30 && unit <= 0x39);

/**
 * The C lexer for an artifact without spans: comments, strings and numbers; keywords and types; a
 * function's name as a link to it; and Ghidra's `DAT_0001f2c0`, `PTR_…`, `LAB_…` as links to the
 * address they spell.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeModel.lexC
 */
export function lexC(model: CodeModel, text: string): CodeToken[] {
  const count = text.length;
  const unit = (at: number) => text.charCodeAt(at);
  const tokens: CodeToken[] = [];
  let index = 0;
  while (index < count) {
    const here = unit(index);
    const next = index + 1 < count ? unit(index + 1) : 0;
    if (here === 0x2f && next === 0x2a) {
      // /* … */
      let end = index + 2;
      while (end + 1 < count && !(unit(end) === 0x2a && unit(end + 1) === 0x2f)) end += 1;
      end = Math.min(count, end + 2);
      tokens.push(token(index, end - index, "comment"));
      index = end;
    } else if (here === 0x2f && next === 0x2f) {
      // // …
      let end = index;
      while (end < count && unit(end) !== 0x0a) end += 1;
      tokens.push(token(index, end - index, "comment"));
      index = end;
    } else if (
      here === 0x22 ||
      here === 0x27 ||
      (here === 0x4c && (next === 0x22 || next === 0x27))
    ) {
      // "…" '…'
      const quote = here === 0x4c ? next : here;
      let end = index + (here === 0x4c ? 2 : 1);
      while (end < count && unit(end) !== quote && unit(end) !== 0x0a) {
        end += unit(end) === 0x5c ? 2 : 1;
      }
      end = Math.min(count, end + 1);
      tokens.push(token(index, end - index, "string"));
      index = end;
    } else if (here >= 0x30 && here <= 0x39) {
      // 0x1F, 42
      let end = index + 1;
      while (end < count && isIdentifier(unit(end))) end += 1;
      tokens.push(token(index, end - index, "constant"));
      index = end;
    } else if (isIdentifierStart(here)) {
      let end = index + 1;
      while (end < count && isIdentifier(unit(end))) end += 1;
      const found = identifierToken(model, text.slice(index, end), index);
      if (found !== undefined) tokens.push(found);
      index = end;
    } else {
      index += 1;
    }
  }
  return tokens;
}

/**
 * The tokens of a function's signature, for which an artifact has no spans: what the lexer knows,
 * and each other word as the function's C calls it, which is how a type the review named gets its
 * colour. No token is a link: the signature says what the function is.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeModel.signatureTokens
 */
export function signatureTokens(model: CodeModel, index: number): CodeToken[] {
  const fn = model.functions[index];
  const signature = fn?.signature;
  if (fn === undefined || signature === undefined) return [];
  const named = new Map<string, CodeTokenKind>();
  if (fn.c !== undefined) {
    for (const each of cTokens(model, index)) {
      if (each.kind === "type" || each.kind === "parameter") {
        named.set(utf16Slice(fn.c, each.start, each.length), each.kind);
      }
    }
  }
  const tokens = lexC(model, signature).map((each) => token(each.start, each.length, each.kind));
  const known = new Set(tokens.map((each) => each.start));
  for (const match of signature.matchAll(SIGNATURE_WORD)) {
    const kind = named.get(match[0]);
    if (known.has(match.index) || kind === undefined) continue;
    tokens.push(token(match.index, match[0].length, kind));
  }
  return tokens.sort((a, b) => a.start - b.start);
}

/** Ghidra's spellings of an unnamed place by its address, and what each names. */
const ADDRESS_PREFIXES: readonly (readonly [string, CodeTokenKind])[] = [
  ["DAT_", "global"],
  ["PTR_", "global"],
  ["LAB_", "label"],
  ["FUN_", "function"],
];

function identifierToken(model: CodeModel, word: string, start: number): CodeToken | undefined {
  const length = word.length;
  if (C_KEYWORDS.has(word)) return token(start, length, "keyword");
  if (C_TYPES.has(word)) return token(start, length, "type");
  const index = model.functionsByName.get(word);
  if (index !== undefined) return token(start, length, "function", { kind: "function", index });
  // Ghidra spells an unnamed place by its address.
  for (const [prefix, kind] of ADDRESS_PREFIXES) {
    if (!word.startsWith(prefix)) continue;
    const digits = /^[0-9A-Fa-f]*/.exec(word.slice(prefix.length))?.[0] ?? "";
    const address = digits === "" ? undefined : CodeAddress.fromHex(digits);
    if (address === undefined) continue;
    return token(start, length, kind, model.link(address));
  }
  if (word.startsWith("param_")) return token(start, length, "parameter");
  return undefined;
}

// MARK: - The listing

/** Swift's `padding(toLength:withPad:" ",startingAt:0)`: padded, or cut, to `length`. */
const padded = (text: string, length: number) =>
  text.length >= length ? text.slice(0, length) : text.padEnd(length, " ");

/**
 * A listing row and its tokens: the module offset, the bytes, the mnemonic, and the instruction's
 * targets written as module offsets — each target a link to the function, instruction or bytes it
 * names.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeSyntax.swift#CodeModel.listingRow
 */
export function listingRow(
  model: CodeModel,
  line: number
): { readonly text: string; readonly tokens: CodeToken[] } {
  const instruction = model.lines[line]?.instruction;
  if (instruction === undefined) return { text: "", tokens: [] };
  const address = model.displayAddress(instruction.address);
  const addressColumn = padded(address, 10);
  const bytes = Array.from(instruction.bytes, (byte) =>
    byte.toString(16).toUpperCase().padStart(2, "0")
  ).join(" ");
  const byteColumn = padded(bytes, 26);
  const prefix = `${addressColumn}  ${byteColumn}  `;
  const shown = model.display(instruction);
  const tokens = [
    token(0, address.length, "address"),
    token(addressColumn.length + 2, bytes.length, "bytes"),
  ].filter((each) => each.length > 0);
  const base = prefix.length;
  const space = shown.text.indexOf(" ");
  const mnemonicLength = space < 0 ? shown.text.length : space;
  if (mnemonicLength > 0) tokens.push(token(base, mnemonicLength, "mnemonic"));
  for (const target of shown.targets) {
    let kind: CodeTokenKind;
    switch (target.link?.kind) {
      case "function":
        kind = "function";
        break;
      case "line":
      case "label":
        kind = "label";
        break;
      default:
        kind = "global";
    }
    tokens.push(token(base + target.start, target.length, kind, target.link));
  }
  return { text: prefix + shown.text, tokens };
}
