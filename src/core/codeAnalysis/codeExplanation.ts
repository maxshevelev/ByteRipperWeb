import type {
  BitPlace,
  CField,
  CodeAddress,
  CodeEquate,
  CodeFunction,
  CodeSymbol,
  CodeTypeDefinition,
  CUnreachable,
} from "@/core/codeAnalysis/codeArtifact";
import { CodeProgram, parseUnsigned } from "@/core/codeAnalysis/codeArtifact";
import type { CodeModel } from "@/core/codeAnalysis/codeModel";
import type { CodeLink, CodeToken, CodeTokenKind } from "@/core/codeAnalysis/codeSyntax";
import {
  ICU_SPACE,
  ICU_WORD_BOUNDARY,
  splitOmittingEmpty,
  trimCharacters,
  trimWhitespaces,
  trimWhitespacesAndNewlines,
} from "@/core/codeAnalysis/swiftStrings";

/**
 * What a name in the code stands for, as the Code panel shows it beside the name: a constant a
 * review named (`PCI_CONFIG_ADDRESS = 0xCF8`), a type the C names (`SEC_SERIAL_DEVICE_INFO`), a
 * field of a structure.
 *
 * The words are the review's: an enum member's comment, a type's description, a field's comment.
 * A name nobody explained still has its facts — the value, the enum, the C — and `text` is then
 * undefined.
 *
 * Upstream's `CodeModel` extension: here functions that take the model, as `cTokens` does.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel
 */

/**
 * What is explained: a constant by its name and value, a type, a field, the decompiler's one line
 * for the blocks it left out of the C as unreachable (`uses` are the blocks), a named global by
 * its address, or a call the processor model makes into one of its own named operations — x86's
 * `InterruptDescriptorTableRegister` for SIDT, with no function behind the name and nothing to
 * open.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Subject
 */
export type CodeExplanationSubject =
  | { readonly kind: "constant"; readonly name: string; readonly value: bigint }
  | { readonly kind: "type"; readonly name: string }
  | { readonly kind: "field"; readonly type: string; readonly offset: number }
  | { readonly kind: "unreachable"; readonly blocks: number }
  | { readonly kind: "global"; readonly address: CodeAddress }
  | { readonly kind: "pcodeOperation"; readonly name: string };

/**
 * An instruction that holds the constant, or a removed block's first.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Use
 */
export interface CodeExplanationUse {
  /**
   * The instruction's place in `CodeModel.lines`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Use.line
   */
  readonly line: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Use.function */
  readonly function: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Use.address */
  readonly address: CodeAddress;
}

/**
 * What the C does with a field in one place: a write or a comparison, of the number it names,
 * and what that number means where the field's comment says (`1 = +3VALW rail on`).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Access
 */
export interface CodeFieldAccess {
  /**
   * `write` or `compare`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Access.kind
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Access.Kind
   */
  readonly kind: "write" | "compare";
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Access.value */
  readonly value: bigint | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.Access.meaning */
  readonly meaning: string | undefined;
}

/**
 * What a name stands for.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.init
 */
export interface CodeExplanation {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.subject */
  readonly subject: CodeExplanationSubject;
  /**
   * The name as the code writes it: `PCI_CONFIG_ADDRESS`, `SEC_SERIAL_DEVICE_INFO`,
   * `SEC_SERIAL_DEVICE_INFO.BaudRate`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.name
   */
  readonly name: string;
  /**
   * The enum a constant is a member of; undefined for a bare name and for a type.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.enumName
   */
  readonly enumName: string | undefined;
  /**
   * A type's kind as C says it — `struct`, `union`, `enum`, `typedef` — or a global's type.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.kind
   */
  readonly kind: string | undefined;
  /**
   * A type's size in bytes, 0 when it has none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.size
   */
  readonly size: number;
  /**
   * A field's declaration, `UINT32 BaudRate`, as the type's C writes it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.declaration
   */
  readonly declaration: string | undefined;
  /**
   * The review's words for it; undefined when there are none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.text
   */
  readonly text: string | undefined;
  /**
   * The type's C: a type's own, a structure's for a field, an enum's for a constant that is one
   * of its members; undefined when the artifact holds none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.c
   */
  readonly c: string | undefined;
  /**
   * The places the popover lists: the removed blocks of unreachable code, in address order.
   * Empty for any other subject — a name's usages are the code index's, behind Show Usages.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.uses
   */
  readonly uses: readonly CodeExplanationUse[];
  /**
   * What a global holds in the image, `0xF8000000 = 4160749568` or a GUID; undefined for
   * anything else, or when the bytes are not at hand.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.value
   */
  value?: string | undefined;
  /**
   * A bit field's bits, as Ghidra laid them out; undefined for any other field.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.bits
   */
  bits?: BitPlace | undefined;
  /**
   * The named global the field is read from or written to in this place of the C — a register
   * of the chip — and its address.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.register
   */
  register?: { readonly name: string; readonly address: CodeAddress } | undefined;
  /**
   * The field is read from a local that holds a copy of the register: the only global of the
   * module with the field's type.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.registerIsCopy
   */
  registerIsCopy?: boolean;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.access */
  access?: CodeFieldAccess | undefined;
  /**
   * The GPIO pin the bit is, as the chip names it (`GPB4`): a one-bit field of a port's data
   * register. Undefined when the register is no port's.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.pin
   */
  pin?: string | undefined;
}

/** The fields every explanation has, the rest left at their defaults. */
function explanation(
  subject: CodeExplanationSubject,
  name: string,
  fields: Partial<Omit<CodeExplanation, "subject" | "name">> = {}
): CodeExplanation {
  return {
    subject,
    name,
    enumName: fields.enumName,
    kind: fields.kind,
    size: fields.size ?? 0,
    declaration: fields.declaration,
    text: fields.text,
    c: fields.c,
    uses: fields.uses ?? [],
    value: fields.value,
    registerIsCopy: false,
  };
}

const SOURCE = new RegExp(`(^|(?<=[.;)]${ICU_SPACE}))Sources?( of the [a-z]+)?:`, "u");

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation */
export const CodeExplanation = {
  /**
   * The review's words split where they name their source — `… Source: PCI 3.0, 3.2.2.3.2`,
   * `Source of the name: Linux …` — so the meaning reads first and the reference can be set
   * apart. Undefined source when the words name none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeExplanation.splitSource
   */
  splitSource(text: string): { text: string; source: string | undefined } {
    const found = SOURCE.exec(text);
    if (found === null) return { text, source: undefined };
    const words = trimWhitespacesAndNewlines(text.slice(0, found.index));
    const source = trimWhitespacesAndNewlines(text.slice(found.index));
    return { text: words, source: source === "" ? undefined : source };
  },
};

const isNameStart = (text: string) => /^[_\p{L}\p{M}]/u.test(text);

const nonEmpty = (text: string | undefined): string | undefined => {
  if (text === undefined) return undefined;
  const trimmed = trimWhitespacesAndNewlines(text);
  return trimmed === "" ? undefined : trimmed;
};

/**
 * The explanation for a C token of function `index`: an equate's name written as a constant, a
 * type, or a structure field. Undefined for anything else, and for a name the artifact holds
 * nothing about.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.explanation
 */
export function explanationOfC(
  model: CodeModel,
  token: CodeToken,
  index: number
): CodeExplanation | undefined {
  const fn = model.functions[index];
  const c = fn?.c;
  if (fn === undefined || c === undefined) return undefined;
  const text = cSlice(c, token.start, token.length);
  switch (token.kind) {
    case "constant": {
      // The decompiler writes an equate as its name where the number was.
      if (!isNameStart(text)) return undefined;
      // The C is the registry's: what it prints means what the entry says.
      const own = fn.entryEquates.find((equate) => equate.name === text);
      if (own !== undefined) return equateExplanation(model, own);
      const held = new Set(fn.instructions.map((instruction) => instruction.address.value));
      const candidates = model.artifact.equates.filter((equate) => equate.name === text);
      // A name in two enums with two values: the one this function holds.
      const equate =
        candidates.find((each) => each.references.some((use) => held.has(use.address.value))) ??
        candidates[0];
      if (equate !== undefined) return equateExplanation(model, equate);
      // No equate behind the name: the decompiler printed it because a variable is an enum, and
      // the member's line is in that enum's C.
      return memberExplanation(model, text);
    }
    case "type":
      return typeExplanation(model, text);
    case "pcode":
      return explanation({ kind: "pcodeOperation", name: text }, text);
    case "global":
      // By the address it links to; one with no bytes in the module links nowhere and is found
      // by its name.
      return globalByLinkOrName(model, text, token.link);
    case "comment": {
      const removed = fn.cUnreachable;
      if (
        removed === undefined ||
        removed.start !== token.start ||
        removed.length !== token.length
      ) {
        return undefined;
      }
      return unreachableExplanation(model, removed, text);
    }
    default: {
      const field = fn.cFields.find(
        (each) => each.start === token.start && each.length === token.length
      );
      return field === undefined ? undefined : fieldExplanation(model, field, text, index);
    }
  }
}

function globalByLinkOrName(
  model: CodeModel,
  text: string,
  link: CodeLink | undefined
): CodeExplanation | undefined {
  if (link?.kind === "bytes") return explanationOfGlobal(model, link.address);
  const symbol = model.artifact.symbols.find((each) => each.name === text);
  return symbol === undefined ? undefined : explanationOfGlobal(model, symbol.address);
}

/**
 * The explanation for a name of C that no function holds — a node's: a constant by its equate or
 * its enum, a type, a global by its link or its name.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.explanation
 */
export function explanationOfName(
  model: CodeModel,
  text: string,
  kind: CodeTokenKind,
  link: CodeLink | undefined
): CodeExplanation | undefined {
  switch (kind) {
    case "constant": {
      if (!isNameStart(text)) return undefined;
      const equate = model.artifact.equates.find((each) => each.name === text);
      if (equate !== undefined) return equateExplanation(model, equate);
      return memberExplanation(model, text);
    }
    case "type":
      return typeExplanation(model, text);
    case "global":
      return globalByLinkOrName(model, text, link);
    default:
      return undefined;
  }
}

/**
 * The structure field named at UTF-16 offset `character` of function `index`'s C, if one is.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.field
 */
export function fieldAtC(model: CodeModel, character: number, index: number): CField | undefined {
  return model.functions[index]?.cFields.find(
    (field) => field.start <= character && character < field.start + field.length
  );
}

/**
 * The explanation for the field named at a place in function `index`'s C.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.explanation
 */
export function explanationOfField(
  model: CodeModel,
  field: CField,
  index: number
): CodeExplanation | undefined {
  const c = model.functions[index]?.c;
  if (c === undefined) return undefined;
  return fieldExplanation(model, field, cSlice(c, field.start, field.length), index);
}

/**
 * The explanation for a constant of the listing: the equate the instruction on `line` holds with
 * that value. The listing writes the number, the name is what the review gave it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.explanation
 */
export function explanationOfConstant(
  model: CodeModel,
  value: bigint,
  line: number
): CodeExplanation | undefined {
  const address = model.lines[line]?.instruction.address;
  if (address === undefined) return undefined;
  const width = operandMask(value);
  const equate = model.artifact.equates.find(
    (each) =>
      each.references.some((use) => use.address.equals(address)) &&
      (each.value === value || (each.value & width) === (value & width))
  );
  return equate === undefined ? undefined : equateExplanation(model, equate);
}

/**
 * The explanation for a named global at `address`: its type, where it is, what the image holds
 * there and the review's words for it. Undefined for an address no symbol names.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.explanation
 */
export function explanationOfGlobal(
  model: CodeModel,
  address: CodeAddress
): CodeExplanation | undefined {
  const symbol = model.artifact.symbols.find((each) => each.address.equals(address));
  if (symbol === undefined) return undefined;
  return explanation({ kind: "global", address }, symbol.name, {
    kind: symbol.type,
    text: nonEmpty(symbol.comment ?? symbol.reason),
    value: symbolValue(model, symbol),
  });
}

/**
 * How many bytes a datum of `type` takes: a GUID's 16, an integer's width, a pointer's;
 * undefined for a type this reader does not size.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.width
 */
export function widthOfType(model: CodeModel, type: string): number | undefined {
  const program = model.artifact.program;
  const pointer = program !== undefined && CodeProgram.is64Bit(program) ? 8 : 4;
  switch (type) {
    case "EFI_GUID":
    case "GUID":
      return 16;
    case "UINT8":
    case "INT8":
    case "BOOLEAN":
    case "CHAR8":
    case "byte":
    case "uchar":
    case "char":
    case "bool":
      return 1;
    case "UINT16":
    case "INT16":
    case "CHAR16":
    case "word":
    case "ushort":
    case "short":
    case "wchar16":
      return 2;
    case "UINT32":
    case "INT32":
    case "dword":
    case "uint":
    case "int":
      return 4;
    case "UINT64":
    case "INT64":
    case "qword":
    case "ulonglong":
    case "longlong":
    case "EFI_PHYSICAL_ADDRESS":
      return 8;
    case "UINTN":
    case "INTN":
    case "EFI_STATUS":
      return pointer;
    default:
      return type.endsWith("*") ? pointer : undefined;
  }
}

/** What the image holds at a symbol whose type says how to read it. */
function symbolValue(model: CodeModel, symbol: CodeSymbol): string | undefined {
  const bytes = model.moduleBytes;
  const width = symbol.type === undefined ? undefined : widthOfType(model, symbol.type);
  if (bytes === undefined || width === undefined) return undefined;
  const range = model.moduleRange(symbol.address, width);
  if (range === undefined || range.end > bytes.length) return undefined;
  const raw = bytes.subarray(range.start, range.end);
  const hex = (slice: Uint8Array) =>
    [...slice].map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join("");
  if (width === 16) {
    const reversed = (slice: Uint8Array) => hex(slice.slice().reverse());
    return [
      reversed(raw.subarray(0, 4)),
      reversed(raw.subarray(4, 6)),
      reversed(raw.subarray(6, 8)),
      hex(raw.subarray(8, 10)),
      hex(raw.subarray(10, 16)),
    ].join("-");
  }
  let number = 0n;
  for (let index = raw.length - 1; index >= 0; index--) {
    number = ((number << 8n) | BigInt(raw[index] ?? 0)) & 0xffff_ffff_ffff_ffffn;
  }
  return numberText(number);
}

/**
 * A type by name, as the artifact holds it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.typeDefinition
 */
export function typeDefinitionNamed(
  model: CodeModel,
  name: string
): CodeTypeDefinition | undefined {
  return model.artifact.types.find((type) => type.name === name);
}

// MARK: - Building one

/** A member is read with its enum's declaration beside it, the way a field is with its structure's. */
function equateExplanation(model: CodeModel, equate: CodeEquate): CodeExplanation {
  const enumC =
    equate.enumName === undefined ? undefined : typeDefinitionNamed(model, equate.enumName)?.c;
  return explanation({ kind: "constant", name: equate.name, value: equate.value }, equate.name, {
    enumName: equate.enumName,
    text: nonEmpty(equate.comment),
    c: enumC,
  });
}

function unreachableExplanation(
  model: CodeModel,
  removed: CUnreachable,
  text: string
): CodeExplanation {
  const uses: CodeExplanationUse[] = [];
  const blocks = [...removed.blocks].sort((a, b) =>
    a.value < b.value ? -1 : a.value > b.value ? 1 : 0
  );
  for (const address of blocks) {
    const line = model.lineAt(address);
    const held = line === undefined ? undefined : model.lines[line];
    if (line === undefined || held === undefined) continue;
    uses.push({ line, function: held.function, address });
  }
  return explanation({ kind: "unreachable", blocks: removed.blocks.length }, text, { uses });
}

/**
 * A constant the decompiler printed as a name with no equate behind it — an enum member, because
 * the variable it is compared with is that enum. The member's line in the enum's C carries its
 * value, and its comment when the review wrote one.
 */
function memberExplanation(model: CodeModel, name: string): CodeExplanation | undefined {
  for (const type of model.artifact.types) {
    const member = enumMember(name, type.c);
    if (member === undefined) continue;
    return explanation({ kind: "constant", name, value: member.value }, name, {
      enumName: type.name,
      text: member.comment,
      c: type.c,
    });
  }
  return undefined;
}

/**
 * The exporter's enum line — `    EFI_LOAD_ERROR = 0x80000001, // what it means` — read for the
 * member `name`: its value and its comment. The name has to be the whole name, so
 * `EFI_LOAD_ERROR` is not found on `EFI_LOAD_ERROR_2`'s line.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.enumMember
 */
export function enumMember(
  name: string,
  c: string
): { value: bigint; comment: string | undefined } | undefined {
  for (const raw of splitOmittingEmpty(c, "\n")) {
    const line = trimWhitespaces(raw);
    const equals = line.indexOf("=");
    if (equals < 0 || trimWhitespaces(line.slice(0, equals)) !== name) continue;
    let rest = trimWhitespaces(line.slice(equals + 1));
    let comment: string | undefined;
    const slashes = rest.indexOf("//");
    if (slashes >= 0) {
      comment = trimWhitespaces(rest.slice(slashes + 2));
      rest = trimWhitespaces(rest.slice(0, slashes));
    }
    rest = trimCharacters(rest, " ,;");
    const value = rest.startsWith("0x") ? parseUnsigned(rest.slice(2), 16) : undefined;
    if (value === undefined) continue;
    return { value, comment: nonEmpty(comment) };
  }
  return undefined;
}

function typeExplanation(model: CodeModel, name: string): CodeExplanation | undefined {
  const type = typeDefinitionNamed(model, name);
  if (type === undefined) return undefined;
  return explanation({ kind: "type", name: type.name }, type.name, {
    kind: type.kind,
    size: type.size,
    text: nonEmpty(type.description),
    c: type.c,
  });
}

function fieldExplanation(
  model: CodeModel,
  field: CField,
  name: string,
  index: number
): CodeExplanation | undefined {
  const type = typeDefinitionNamed(model, field.type);
  const fn = model.functions[index];
  if (type === undefined || fn === undefined) return undefined;
  const declared =
    fieldLine(type.c, field.bits?.storage ?? field.offset, name) ??
    fieldLine(type.c, field.offset, name);
  const comment = nonEmpty(declared?.comment);
  const explained = explanation(
    { kind: "field", type: type.name, offset: field.offset },
    `${type.name}.${name}`,
    {
      kind: type.kind,
      size: type.size,
      declaration: declared?.declaration,
      text: comment,
      c: type.c,
    }
  );
  const bits = field.bits;
  if (bits === undefined) return explained;
  explained.bits = bits;
  const c = fn.c ?? "";
  explained.register = registerBefore(model, field, fn, c);
  if (explained.register === undefined) {
    const copied = copiedRegister(model, field, fn, c);
    if (copied !== undefined) {
      explained.register = copied;
      explained.registerIsCopy = true;
    }
  }
  explained.access = fieldAccess(field, c, comment);
  if (explained.register !== undefined && bits.count === 1) {
    explained.pin = pinOf(explained.register.name, bits.storage * 8 + bits.first);
  }
  return explained;
}

const isAsciiName = (unit: number) =>
  unit === 0x5f ||
  (unit >= 0x30 && unit <= 0x39) ||
  (unit >= 0x41 && unit <= 0x5a) ||
  (unit >= 0x61 && unit <= 0x7a);

/**
 * The named global a field is selected from — `GPIO_GPDRB` in `GPIO_GPDRB.EC_ON_3VALW` — with its
 * address; undefined for a field of a local or a pointer's target. A volatile register's name is
 * written without a span: it is found by its name among the module's symbols.
 */
function registerBefore(
  model: CodeModel,
  field: CField,
  fn: CodeFunction,
  c: string
): { name: string; address: CodeAddress } | undefined {
  if (field.start <= 0 || field.start > c.length || c.charCodeAt(field.start - 1) !== 0x2e) {
    return undefined;
  }
  const span = fn.cSpans.find(
    (each) => each.kind === "global" && each.start + each.length === field.start - 1
  );
  if (span?.target !== undefined) {
    return { name: cSlice(c, span.start, span.length), address: span.target };
  }
  let begin = field.start - 1;
  while (begin > 0 && isAsciiName(c.charCodeAt(begin - 1))) begin -= 1;
  if (begin >= field.start - 1) return undefined;
  const name = cSlice(c, begin, field.start - 1 - begin);
  if (
    fn.cSpans.some(
      (each) => each.start === begin && (each.kind === "local" || each.kind === "parameter")
    )
  ) {
    return undefined;
  }
  const symbol = model.artifact.symbols.find((each) => each.name === name);
  return symbol === undefined ? undefined : { name, address: symbol.address };
}

/**
 * The register a local is a copy of, for a field read through it (`GVar1.LID_SW_N`): the
 * module's only global whose type is the field's structure. A type two globals have names no one
 * register.
 */
function copiedRegister(
  model: CodeModel,
  field: CField,
  fn: CodeFunction,
  c: string
): { name: string; address: CodeAddress } | undefined {
  if (field.start <= 0 || field.start > c.length || c.charCodeAt(field.start - 1) !== 0x2e) {
    return undefined;
  }
  if (
    !fn.cSpans.some((each) => each.kind === "local" && each.start + each.length === field.start - 1)
  ) {
    return undefined;
  }
  const bare = (name: string) => name.replace(/^_+/u, "");
  const holders = model.artifact.symbols.filter(
    (symbol) => symbol.type !== undefined && bare(symbol.type) === bare(field.type)
  );
  const only = holders[0];
  return holders.length === 1 && only !== undefined
    ? { name: only.name, address: only.address }
    : undefined;
}

const ACCESS = new RegExp(`^${ICU_SPACE}*(==|!=|=)${ICU_SPACE}*(0[xX][0-9A-Fa-f]+|[0-9]+)?`, "u");

/**
 * What the C does with the field right after its name: `= 0x0;` writes, `== 0` and `!= 1`
 * compare. The number is read when it is one; its meaning comes from the field's comment,
 * `1 = +3VALW rail on`, and from nowhere else.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.access
 */
export function fieldAccess(
  field: CField,
  c: string,
  comment: string | undefined
): CodeFieldAccess | undefined {
  const end = field.start + field.length;
  if (end > c.length) return undefined;
  const match = ACCESS.exec(c.slice(end, Math.min(c.length, end + 64)));
  if (match === null) return undefined;
  const found = trimWhitespaces(match[0]);
  const kind = found.startsWith("==") || found.startsWith("!=") ? "compare" : "write";
  const digits = found.replace(/^[=! ]+/u, "");
  const value =
    digits.startsWith("0x") || digits.startsWith("0X")
      ? parseUnsigned(digits.slice(2), 16)
      : parseUnsigned(digits, 10);
  return { kind, value, meaning: value === undefined ? undefined : meaningOf(value, comment) };
}

/**
 * The words a field's comment gives a value: `1 = +3VALW rail on` for 1.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.meaning
 */
export function meaningOf(value: bigint, comment: string | undefined): string | undefined {
  if (comment === undefined) return undefined;
  const pattern = new RegExp(
    `(?:^|[${ICU_SPACE}:;,(])${value}${ICU_SPACE}*=${ICU_SPACE}*([^.;,)]+)`,
    "u"
  );
  const words = pattern.exec(comment)?.[1];
  if (words === undefined) return undefined;
  const trimmed = trimWhitespaces(words);
  return trimmed === "" ? undefined : trimmed;
}

/**
 * The pin a bit of a GPIO port's data register is: bit 4 of `GPIO_GPDRB` is `GPB4`. The port is
 * the register name's last letter after `GPDR`, as the chip's register names write it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.pin
 */
export function pinOf(name: string, bit: number): string | undefined {
  const found = /GPDR([A-M])$/u.exec(name);
  if (bit >= 8 || found?.[1] === undefined) return undefined;
  return `GP${found[1]}${bit}`;
}

/** `RegExp`'s own escape: every character a pattern gives a meaning. */
const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * A field's line in a type's C as the exporter writes it — `    /* 0x04 *\/ UINT32 BaudRate; //
 * comment` — split into the declaration and the comment. A one-byte type's lines have no offset
 * mark (exporter 13): there the field is at 0. A union's fields share an offset: the one with
 * this name.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.fieldLine
 */
export function fieldLine(
  c: string,
  offset: number,
  name: string
): { declaration: string; comment: string | undefined } | undefined {
  const mark = `/* 0x${offset.toString(16).toUpperCase().padStart(2, "0")} */`;
  const named = new RegExp(`${ICU_WORD_BOUNDARY}${escapePattern(name)}${ICU_WORD_BOUNDARY}`, "v");
  for (const raw of splitOmittingEmpty(c, "\n")) {
    const line = trimWhitespaces(raw);
    let rest: string;
    if (line.startsWith(mark)) {
      rest = trimWhitespaces(line.slice(mark.length));
    } else if (
      offset === 0 &&
      !line.startsWith("/*") &&
      (line.endsWith(";") || line.includes("; // "))
    ) {
      rest = line;
    } else {
      continue;
    }
    let comment: string | undefined;
    const slashes = rest.indexOf(" // ");
    if (slashes >= 0) {
      comment = rest.slice(slashes + 4);
      rest = rest.slice(0, slashes);
    }
    const declaration = rest.endsWith(";") ? rest.slice(0, -1) : rest;
    if (!named.test(declaration)) continue;
    return { declaration, comment };
  }
  return undefined;
}

/**
 * `0xCF8 = 3320`; a small number is the same in both and is written once.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.number
 */
export function numberText(value: bigint): string {
  const hex = `0x${value.toString(16).toUpperCase()}`;
  return value < 10n ? hex : `${hex} = ${value}`;
}

/**
 * The mask of the narrowest operand that holds `value`: the listing may write a byte's 0xFF
 * where the equate holds it sign-extended.
 */
function operandMask(value: bigint): bigint {
  if (value <= 0xffn) return 0xffn;
  if (value <= 0xffffn) return 0xffffn;
  if (value <= 0xffff_ffffn) return 0xffff_ffffn;
  return 0xffff_ffff_ffff_ffffn;
}

/**
 * `length` UTF-16 units of `text` from `start`; empty when they are not all there.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeExplanation.swift#CodeModel.slice
 */
export function cSlice(text: string, start: number, length: number): string {
  if (start < 0 || length < 0 || start + length > text.length) return "";
  // A stretch that cuts a surrogate pair is no string Swift makes of the units.
  const splits = (at: number) =>
    at > 0 &&
    at < text.length &&
    (text.charCodeAt(at - 1) & 0xfc00) === 0xd800 &&
    (text.charCodeAt(at) & 0xfc00) === 0xdc00;
  if (splits(start) || splits(start + length)) return "";
  return text.slice(start, start + length);
}
