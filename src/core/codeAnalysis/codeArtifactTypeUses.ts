import type { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import type { Encoded } from "@/core/codeAnalysis/json";
import {
  characters,
  isNameCharacter,
  prefixCharacters,
  splitKeepingEmpty,
  trimWhitespaces,
} from "@/core/codeAnalysis/swiftStrings";

/**
 * A line of a function's C that names the type.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Line
 */
export interface CodeTypeUseLine {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Line.line */
  readonly line: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Line.text */
  readonly text: string;
}

/**
 * A function naming the type: in its signature, its C — locals, casts and its comments alike —
 * or both, with the first lines of the C that do.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Function
 */
export interface CodeTypeUseFunction {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Function.entry */
  readonly entry: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Function.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Function.inSignature */
  readonly inSignature: boolean;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Function.lines */
  readonly lines: readonly CodeTypeUseLine[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Function.lineCount */
  readonly lineCount: number;
}

/**
 * A datum typed with it, or whose comment names it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Datum
 */
export interface CodeTypeUseDatum {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Datum.address */
  readonly address: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Datum.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Datum.type */
  readonly type?: string | undefined;
}

/**
 * Where a stored analysis names a type: what a review has to walk when a name turns out to be
 * false and is taken out of the shared archive.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.init
 */
export interface CodeTypeUses {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.functions */
  readonly functions: readonly CodeTypeUseFunction[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.data */
  readonly data: readonly CodeTypeUseDatum[];
  /**
   * The module's other types whose C names it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.types
   */
  readonly types: readonly string[];
  /**
   * Whether the module's own types include it, by one of the names.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.holdsTheType
   */
  readonly holdsTheType: boolean;
}

/** How many lines of C a function's entry quotes, and how much of each. */
const QUOTED_LINES = 3;
const QUOTED_CHARACTERS = 160;

/**
 * The identifiers of `text`: runs of `Character`s that are letters, numbers or `_`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeArtifact.identifiers
 */
const identifiers = (text: string): string[] => {
  // ASCII has no grapheme of more than one unit but `\r\n`, which is no name character either.
  if (/^[\0-\x7f]*$/u.test(text)) return text.match(/[A-Za-z0-9_]+/gu) ?? [];
  const words: string[] = [""];
  for (const character of characters(text)) {
    if (isNameCharacter(character)) words[words.length - 1] += character;
    else words.push("");
  }
  return words.filter((word) => word.length > 0);
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses */
export const CodeTypeUses = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.isEmpty */
  isEmpty(uses: CodeTypeUses): boolean {
    return (
      uses.functions.length === 0 &&
      uses.data.length === 0 &&
      uses.types.length === 0 &&
      !uses.holdsTheType
    );
  },

  /**
   * The JSON an agent is answered with, keys as upstream encodes them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.CodingKeys
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeTypeUses.Function.CodingKeys
   */
  encode(uses: CodeTypeUses): Encoded {
    return {
      functions: uses.functions.map((fn) => ({
        entry: fn.entry,
        name: fn.name,
        lines: fn.lines.map((line) => ({ line: line.line, text: line.text })),
        in_signature: fn.inSignature,
        line_count: fn.lineCount,
      })),
      data: uses.data.map((datum) => ({
        address: datum.address,
        name: datum.name,
        type: datum.type,
      })),
      types: uses.types,
      holds_the_type: uses.holdsTheType,
    };
  },
};

/**
 * Where this analysis names any of `names`, whole identifiers only: the name `PPI` is not found
 * in `EFI_PPI_DESCRIPTOR`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeArtifact.typeUses
 */
export function typeUses(artifact: CodeArtifact, names: ReadonlySet<string>): CodeTypeUses {
  const named = (text: string | undefined): boolean =>
    text !== undefined && identifiers(text).some((word) => names.has(word));
  const found: CodeTypeUseFunction[] = [];
  for (const fn of artifact.functions) {
    const signature = named(fn.signature);
    const lines: CodeTypeUseLine[] = [];
    let count = 0;
    if (fn.c !== undefined && named(fn.c)) {
      splitKeepingEmpty(fn.c, "\n").forEach((line, index) => {
        if (!named(line)) return;
        count += 1;
        if (lines.length >= QUOTED_LINES) return;
        const text = trimWhitespaces(line);
        lines.push({ line: index + 1, text: prefixCharacters(text, QUOTED_CHARACTERS) });
      });
    }
    if (!signature && count === 0) continue;
    found.push({
      entry: fn.entry.description,
      name: fn.name,
      inSignature: signature,
      lines,
      lineCount: count,
    });
  }
  const data = artifact.symbols
    .filter((symbol) => named(symbol.type) || named(symbol.comment))
    .map((symbol) => ({
      address: symbol.address.description,
      name: symbol.name,
      type: symbol.type,
    }));
  const others = artifact.types
    .filter((type) => !names.has(type.name) && named(type.c))
    .map((type) => type.name);
  return {
    functions: found,
    data,
    types: others,
    holdsTheType: artifact.types.some((type) => names.has(type.name)),
  };
}

/**
 * Which of `names` this analysis names anywhere `typeUses` looks, or holds as a type of its own:
 * one reading for any number of names.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+TypeUses.swift#CodeArtifact.typesNamed
 */
export function typesNamed(artifact: CodeArtifact, names: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  const look = (text: string | undefined) => {
    if (text === undefined) return;
    for (const word of identifiers(text)) if (names.has(word)) found.add(word);
  };
  for (const fn of artifact.functions) {
    look(fn.signature);
    look(fn.c);
  }
  for (const symbol of artifact.symbols) {
    look(symbol.type);
    look(symbol.comment);
  }
  for (const type of artifact.types) {
    look(type.name);
    look(type.c);
  }
  return found;
}
