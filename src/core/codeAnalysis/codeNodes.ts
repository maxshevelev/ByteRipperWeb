import {
  CodeAddress,
  type CodeArtifact,
  type CodeBlock,
  CodeProgram,
  type CodeSymbol,
  type CodeTypeDefinition,
} from "@/core/codeAnalysis/codeArtifact";
import type { CodeToken } from "@/core/codeAnalysis/codeSyntax";
import { ECFlashDataDecoder } from "@/core/codeAnalysis/ecFlashDataDecoder";
import {
  DecodingError,
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readBool,
  readInt,
  readRaw,
  readString,
} from "@/core/codeAnalysis/json";
import { ModuleLayout } from "@/core/codeAnalysis/moduleLayout";
import {
  characters,
  compareStrings,
  ICU_END,
  isLetter,
  isNumber,
  splitAtWhitespace,
  splitOmittingEmpty,
  swiftInt,
  trimWhitespaces,
} from "@/core/codeAnalysis/swiftStrings";

/**
 * The module's code apart from its functions, as the Code tab lists it: the types the C names,
 * the peripherals (chip registers and other named addresses outside the image), the variables,
 * and the constants — each a node shown as C.
 *
 * Built from the artifact alone: the types and their C (`types`), the named data (`symbols`) and
 * the memory blocks. A node's level is read from what the review wrote — names, types, comments —
 * never proved from the code: a field the review named and explained is full even if the
 * explanation is later found wrong.
 */

/**
 * The four kinds, in the order the tab lists them (functions follow). The raw value is the
 * place in this order, as the index stores it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Kind
 */
export type CodeNodeKind = "type" | "peripheral" | "variable" | "constant";

/**
 * How far the review has got with a node, as a function's level reads: `full` every part has a
 * real name and meaning; `partial` something is named, something is not; `decompiled` only what
 * the decompiler or the loader made; `library` a type of a shared archive or a base type, nothing
 * to review here.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Level
 */
export type CodeNodeLevel = "full" | "partial" | "decompiled" | "library";

/**
 * What keeps a node from full, in words the view translates: `fieldNames` a field still has a
 * placeholder name and no comment; `memberComments` a member of an enum has no comment; `name`
 * the name is the loader's or the decompiler's (`DAT_`, `Reg_`); `type` the type is `undefined`;
 * `registerNames` a register of the peripheral is not named; `registerTypes` a bit structure of
 * the peripheral is not full.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Gap
 */
export type CodeNodeGap =
  | "fieldNames"
  | "memberComments"
  | "name"
  | "type"
  | "registerNames"
  | "registerTypes";

/**
 * How a node of variables came together: `review` the review put them together, and its C opens
 * with what they are for; `rest` the variables no group took.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Grouping
 */
export type CodeNodeGrouping = "review" | "rest";

const KINDS: readonly CodeNodeKind[] = ["type", "peripheral", "variable", "constant"];
const LEVELS: readonly CodeNodeLevel[] = ["full", "partial", "decompiled", "library"];
const GAPS: readonly CodeNodeGap[] = [
  "fieldNames",
  "memberComments",
  "name",
  "type",
  "registerNames",
  "registerTypes",
];

/**
 * One node of the Code tab.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.init
 */
export interface CodeNode {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.kind */
  readonly kind: CodeNodeKind;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.name */
  readonly name: string;
  /**
   * The C the node is shown as.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.c
   */
  readonly c: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.level */
  readonly level: CodeNodeLevel;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.gaps */
  readonly gaps: readonly CodeNodeGap[];
  /**
   * The address a variable or a peripheral's first register lives at.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.address
   */
  readonly address: CodeAddress | undefined;
  /**
   * What the node's New mark compares, when not its C: a table's declaration, so its C read with
   * or without the module's bytes is one node. What a table holds is not compared: a function,
   * type or member it names that a review renamed is marked New on its own.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.declaration
   */
  declaration?: string | undefined;
  /**
   * How a variables node came together; undefined for any other node.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.grouping
   */
  grouping?: CodeNodeGrouping | undefined;
  /**
   * The review's group the node is in: a type or an enum it put there, a table it listed, a
   * group's variables. Undefined outside every group, and for a peripheral.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.group
   */
  group?: string | undefined;
  /**
   * The library a library type belongs to — a shared type's, as the archive names it, or `edk2`
   * for one of EDK2's headers. Undefined for the module's own nodes.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.library
   */
  library?: string | undefined;
  /**
   * A shared type no agent has named the library of yet: listed with the module's own types,
   * marked. Its level is the module's own reading.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.unnamedLibrary
   */
  unnamedLibrary?: boolean | undefined;
  /**
   * The library's type an own type was withdrawn as (§16.1 L3): the node is short of full for it.
   * A field, not a `Gap`, so an app that does not know it still reads the node.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.libraryType
   */
  libraryType?: string | undefined;
}

/**
 * A group the review made, as the Code tab lists it: its name, what the subsystem does, and its
 * functions; its other members are the nodes that name it as their `group`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Group
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Group.init
 */
export interface CodeNodeGroup {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Group.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Group.description */
  readonly description: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Group.functions */
  readonly functions: readonly CodeAddress[];
}

/**
 * The module's nodes, its groups, and the names of the registers its peripherals hold.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes
 */
export interface CodeNodes {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.nodes */
  readonly nodes: readonly CodeNode[];
  /**
   * The review's groups, in the order it made them; a group with no member in the artifact is
   * not listed.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.groups
   */
  readonly groups: readonly CodeNodeGroup[];
  /**
   * The names of every register a peripheral node holds: the C draws them in the peripherals'
   * colour.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.registerNames
   */
  readonly registerNames: ReadonlySet<string>;
  /**
   * What no group of the review holds, as the code navigator's Other lists it, plus the variables
   * of the rest's node one by one: the module's own functions (stubs included; library links and
   * bodiless ones are no group's), RAM globals, types and enums. ghidra-ec rule 9 holds an EC
   * review short of complete while any is left (`ReviewProgress`). Each is `kind name`:
   * `function Foo`, `variable gBar`, `type T`, `enum E`. Undefined in nodes an index kept before
   * it was written (nodes text 7): not known, never none. Rule 9 decides from the artifact's
   * stats, not from an index.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.ungrouped
   */
  readonly ungrouped: readonly string[] | undefined;
}

/** A named field of a structure's C: its name, its type, and whether a comment explains it. */
// @web-only upstream's tuple `(name: String, type: String, commented: Bool)`
export interface CField {
  readonly name: string;
  readonly type: string;
  readonly commented: boolean;
}

/** Reads a stretch of the module's bytes at an address; undefined where the module holds none. */
export type ReadBytes = (address: CodeAddress, count: number) => Uint8Array | undefined;

/**
 * What every table of one artifact is read with, built once.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.TableContext
 */
export interface TableContext {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.TableContext.types */
  readonly types: ReadonlyMap<string, string>;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.TableContext.sizes */
  readonly sizes: ReadonlyMap<string, number>;
  /**
   * Undefined when the artifact does not name its processor: a pointer's width is then not
   * known, and a table of pointers is not read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.TableContext.pointerWidth
   */
  readonly pointerWidth: number | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.TableContext.init */
export function tableContext(artifact: CodeArtifact): TableContext {
  const types = new Map<string, string>();
  const sizes = new Map<string, number>();
  for (const type of artifact.types) {
    if (!types.has(type.name)) types.set(type.name, type.c);
    if (!sizes.has(type.name)) sizes.set(type.name, type.size);
  }
  const program = artifact.program;
  const pointerWidth =
    program?.language === undefined ? undefined : CodeProgram.is64Bit(program) ? 8 : 4;
  return { types, sizes, pointerWidth };
}

/**
 * Whether `address` lies in the block; its end is the last address in it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeArtifact.Block
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeArtifact.Block.contains
 */
export function blockContains(block: CodeBlock, address: CodeAddress): boolean {
  return block.start.value <= address.value && address.value <= block.end.value;
}

const MAX_U64 = 0xffff_ffff_ffff_ffffn;

/** A little-endian number, its bytes past the eighth shifted out as Swift's `<<` shifts them. */
function littleEndian(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let index = bytes.length - 1; index >= 0; index--) {
    value = ((value << 8n) | BigInt(bytes[index] ?? 0)) & MAX_U64;
  }
  return value;
}

/** `String(format: "0x%llX", value)`. */
const hexText = (value: bigint) => `0x${value.toString(16).toUpperCase()}`;

const byAddress = (a: CodeAddress | undefined, b: CodeAddress | undefined) => {
  const left = a?.value ?? 0n;
  const right = b?.value ?? 0n;
  return left < right ? -1 : left > right ? 1 : 0;
};

/** The text before the first `{`. */
/** `^field\d*_0x[0-9a-f]+$` as ICU reads it: any script's decimal digits, `$` before a last line break. */
const PLACEHOLDER_FIELD = new RegExp(String.raw`^field\p{Nd}*_0x[0-9a-f]+${ICU_END}`, "u");
/** `^reg_[0-9a-f]+$` as ICU reads it. */
const PLACEHOLDER_REGISTER = new RegExp(`^reg_[0-9a-f]+${ICU_END}`, "u");

/** The category of a type kept under `/revisions/<library> <revision>/`; undefined for any other. */
const revisionCategory = (type: CodeTypeDefinition): string | undefined => {
  const path = type.path;
  if (path === undefined || !path.startsWith("/revisions/")) return undefined;
  const rest = path.slice("/revisions/".length);
  const slash = rest.indexOf("/");
  return slash < 0 ? rest : rest.slice(0, slash);
};

const headOf = (c: string) => {
  const open = c.indexOf("{");
  return open < 0 ? c : c.slice(0, open);
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes */
export const CodeNodes = {
  kinds: KINDS,
  levels: LEVELS,
  gaps: GAPS,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.init */
  make(
    nodes: readonly CodeNode[],
    registerNames: ReadonlySet<string>,
    groups: readonly CodeNodeGroup[] = [],
    ungrouped: readonly string[] | undefined = []
  ): CodeNodes {
    return { nodes, registerNames, groups, ungrouped };
  },

  /**
   * What the node is known by across revisions: its kind and name.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.Node.key
   */
  key(node: CodeNode): string {
    return `${node.kind}:${node.name}`;
  },

  /**
   * The nodes of `kind`, by their places.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.nodes
   */
  nodesOf(nodes: CodeNodes, kind: CodeNodeKind): number[] {
    const found: number[] = [];
    nodes.nodes.forEach((node, index) => {
      if (node.kind === kind) found.push(index);
    });
    return found;
  },

  /**
   * Tokens for the register names in `c` that no token of `taken` covers: the decompiler writes
   * a register as plain text, and the C draws it in the peripherals' colour.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.registerTokens
   */
  registerTokens(nodes: CodeNodes, c: string, taken: readonly CodeToken[]): CodeToken[] {
    if (nodes.registerNames.size === 0) return [];
    const covered = new Set<number>();
    for (const token of taken) {
      for (let at = token.start; at < token.start + token.length; at++) covered.add(at);
    }
    const isWord = (unit: number) =>
      (unit >= 0x30 && unit <= 0x39) ||
      (unit >= 0x41 && unit <= 0x5a) ||
      (unit >= 0x61 && unit <= 0x7a) ||
      unit === 0x5f;
    const tokens: CodeToken[] = [];
    let index = 0;
    while (index < c.length) {
      if (!isWord(c.charCodeAt(index))) {
        index += 1;
        continue;
      }
      let end = index;
      while (end < c.length && isWord(c.charCodeAt(end))) end += 1;
      if (!covered.has(index) && nodes.registerNames.has(c.slice(index, end))) {
        tokens.push({ start: index, length: end - index, kind: "register" });
      }
      index = end;
    }
    return tokens;
  },

  // MARK: - Building

  /**
   * The nodes of an artifact, its tables read from the module's bytes when they are given and
   * their headers can be read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.init
   */
  withModuleBytes(artifact: CodeArtifact, moduleBytes: Uint8Array | undefined): CodeNodes {
    let layout: ModuleLayout | undefined;
    if (moduleBytes !== undefined) {
      try {
        layout = new ModuleLayout(moduleBytes);
      } catch {
        layout = undefined;
      }
    }
    if (layout === undefined || moduleBytes === undefined) return CodeNodes.of(artifact);
    const imageBase = artifact.program?.imageBase?.value;
    const found = layout;
    return CodeNodes.of(artifact, (address, count) => {
      const offset = found.fileOffset(address, imageBase);
      if (offset === undefined || offset + count > moduleBytes.length) return undefined;
      return moduleBytes.slice(offset, offset + count);
    });
  },

  /**
   * The nodes of an artifact. `read` gives a stretch of the module's bytes at an address,
   * undefined where the module holds none: a typed table in the image is then written as the
   * array literal its bytes spell.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.init
   */
  of(artifact: CodeArtifact, read?: ReadBytes): CodeNodes {
    const types = CodeNodes.uniqueTypes(artifact.types);
    // A thing is in one group; were a name listed twice, the first group keeps it.
    const typeGroups = new Map<string, string>();
    const addressGroups = new Map<bigint, string>();
    for (const group of artifact.groups) {
      for (const type of group.types) if (!typeGroups.has(type)) typeGroups.set(type, group.name);
      for (const address of group.variables) {
        if (!addressGroups.has(address.value)) addressGroups.set(address.value, group.name);
      }
    }
    const byName = new Map<string, CodeTypeDefinition>();
    for (const type of types) if (!byName.has(type.name)) byName.set(type.name, type);
    const tables = tableContext(artifact);
    let nodes: CodeNode[] = [];
    const typeLevels = new Map<string, CodeNodeLevel>();
    for (const type of types) {
      const constant = CodeNodes.isEnum(type);
      const [level, gaps] = constant ? CodeNodes.enumLevel(type) : CodeNodes.typeLevel(type);
      typeLevels.set(type.name, level);
      // A library's type: a shared one with its library named, or one of EDK2's headers. Listed
      // under its library, not reviewed here.
      const library = CodeNodes.library(type);
      if (library !== undefined) {
        // A scalar — any type of ProcessorBind.h, `UINT32` and `BOOLEAN` too — is nobody's to
        // read. A header's alias of one (`EFI_PHYSICAL_ADDRESS`) is a name the C uses, and stays.
        if (!type.shared && type.path?.startsWith("/ProcessorBind.h/")) continue;
        // A library's older revision says which, above its C.
        const revision = CodeNodes.revision(type);
        // One this module wrote counts against its review until it is complete; any other is no
        // module's to review (§16.1 L4).
        const written = type.shared && type.written && level !== "library";
        nodes.push({
          kind: constant ? "constant" : "type",
          name: type.name,
          c: revision === undefined ? type.c : `/* ${library}, revision ${revision} */\n${type.c}`,
          level: written ? level : "library",
          gaps: written ? gaps : [],
          address: undefined,
          library,
        });
        continue;
      }
      // A base type (`UINT32`, `BOOLEAN`) is nobody's to review.
      if (level === "library" && !type.shared) continue;
      // A shared type no agent named the library of counts against the archive, not this
      // module: listed, marked, and not counted (L4).
      let node: CodeNode = {
        kind: constant ? "constant" : "type",
        name: type.name,
        c: type.c,
        level: type.shared ? "library" : level,
        gaps: type.shared ? [] : gaps,
        address: undefined,
        ...(type.shared ? { unnamedLibrary: true } : {}),
      };
      // An own type withdrawn as a library's is unfinished, whatever its fields say, until what
      // uses it takes the library's (L3).
      const real = type.isLibraryType;
      if (real !== undefined && !type.shared) {
        node = {
          kind: node.kind,
          name: node.name,
          c: node.c,
          level: level === "full" ? "partial" : level,
          gaps,
          address: undefined,
          libraryType: real,
        };
      }
      // Ghidra names an enum by its tag (`_EFLASH_DATA_ADDR`), and the typedef that names it
      // stands for it here. A group may list the typedef the artifact does not carry
      // (`BATT_CMD_NM_E681`, whose base is the tag the C prints): the tag is in that group.
      const tag = CodeNodes.tag(type.c);
      const untagged = type.name.slice(1);
      node.group =
        typeGroups.get(type.name) ??
        (tag === undefined ? undefined : typeGroups.get(tag)) ??
        (type.name.startsWith("_") && !byName.has(untagged) ? typeGroups.get(untagged) : undefined);
      nodes.push(node);
    }
    const functionEntries = new Set(artifact.functions.map((fn) => fn.entry.value));
    const names = new Map<bigint, string>();
    for (const symbol of artifact.symbols) names.set(symbol.address.value, symbol.name);
    const functions = new Map<bigint, string>();
    for (const fn of artifact.functions) functions.set(fn.entry.value, fn.name);
    const registers = new Map<string, CodeSymbol[]>();
    const registerNames = new Set<string>();
    // The registers the module's code reads or writes: a C that names one marks it with its
    // address (exporter 14).
    const accessed = new Set<bigint>();
    for (const fn of artifact.functions) {
      for (const span of fn.cSpans) {
        if (span.kind === "global" && span.target !== undefined) accessed.add(span.target.value);
      }
    }
    // An artifact with no memory blocks cannot tell a register from a variable: its data is not
    // listed.
    for (const symbol of artifact.symbols) {
      if (
        symbol.type === undefined ||
        functionEntries.has(symbol.address.value) ||
        artifact.blocks.length === 0
      ) {
        continue;
      }
      const block = artifact.blocks.find((each) => blockContains(each, symbol.address));
      if (block === undefined || CodeNodes.isRegisterBlock(block)) {
        // The loader names and types every register of the chip (IMPORTED, `byte`); those the
        // module never touches say nothing of it. A register counts once the code reads or
        // writes it, or the review named it or gave it a structure of bits.
        const definition = byName.get(CodeNodes.baseType(symbol.type));
        if (
          !accessed.has(symbol.address.value) &&
          symbol.source !== "USER_DEFINED" &&
          !(definition !== undefined && CodeNodes.fields(definition.c).length > 0)
        ) {
          continue;
        }
        const peripheral = CodeNodes.peripheral(symbol.name);
        registers.set(peripheral, [...(registers.get(peripheral) ?? []), symbol]);
        registerNames.add(symbol.name);
      } else if (!block.executable || symbol.source === "USER_DEFINED") {
        if (CodeNodes.isUndefined(symbol.type) && symbol.source !== "USER_DEFINED") continue;
        // A table the review typed, in the image's bytes, is a constant: what it holds is
        // written out field by field.
        if (block.initialized) {
          const table = CodeNodes.table(symbol, tables, read, names, functions);
          if (table !== undefined) {
            nodes.push({ ...table, group: addressGroups.get(symbol.address.value) });
            continue;
          }
        }
        nodes.push(CodeNodes.variable(symbol));
      }
    }
    const variables = nodes.filter((node) => node.kind === "variable");
    nodes = nodes.filter((node) => node.kind !== "variable");
    nodes.push(...CodeNodes.variableNodes(variables, artifact.groups));
    for (const [name, members] of registers) {
      nodes.push(
        CodeNodes.peripheralNode(
          name,
          [...members].sort((a, b) => byAddress(a.address, b.address)),
          byName,
          typeLevels
        )
      );
    }
    const sorted = [...nodes].sort((a, b) => {
      const kind = KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind);
      return kind !== 0 ? kind : compareStrings(a.name.toLowerCase(), b.name.toLowerCase());
    });
    // A group is listed while something of it is in the artifact: a function, or a node that
    // names it.
    const grouped = new Set(nodes.map((node) => node.group).filter((group) => group !== undefined));
    const listed: CodeNodeGroup[] = [];
    for (const group of artifact.groups) {
      if (listed.some((each) => each.name === group.name)) continue;
      const entries = [...new Set(group.functions.map((address) => address.value))]
        .filter((value) => functionEntries.has(value))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((value) => new CodeAddress(value));
      if (entries.length === 0 && !grouped.has(group.name)) continue;
      const description =
        group.description === undefined || group.description === "" ? undefined : group.description;
      listed.push({ name: group.name, description, functions: entries });
    }
    const groupedEntries = new Set(
      artifact.groups.flatMap((group) => group.functions.map((address) => address.value))
    );
    const ungrouped = artifact.functions
      .filter(
        (fn) =>
          fn.registryNumber === undefined &&
          fn.reviewLevel !== "no_body" &&
          !fn.external &&
          !groupedEntries.has(fn.entry.value)
      )
      .map((fn) => `function ${fn.name}`);
    ungrouped.push(
      ...variables
        .filter((node) => node.address === undefined || !addressGroups.has(node.address.value))
        .map((node) => `variable ${node.name}`)
    );
    ungrouped.push(
      ...nodes
        .filter(
          (node) =>
            (node.kind === "type" || node.kind === "constant") &&
            node.group === undefined &&
            node.library === undefined &&
            node.unnamedLibrary !== true
        )
        .map(
          (node) =>
            (node.kind === "type" ? "type " : node.address === undefined ? "enum " : "table ") +
            node.name
        )
    );
    return {
      nodes: sorted,
      registerNames,
      groups: listed,
      ungrouped: ungrouped.sort(compareStrings),
    };
  },

  /**
   * A struct Ghidra lists both as `typedef struct _X {…} X` and as `struct _X {…}` is one type:
   * the typedef stands for it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.uniqueTypes
   */
  uniqueTypes(types: readonly CodeTypeDefinition[]): CodeTypeDefinition[] {
    const named = new Set<string>();
    for (const type of types) {
      if (type.kind !== "typedef") continue;
      const tag = CodeNodes.tag(type.c);
      if (tag !== undefined) named.add(tag);
    }
    const seen = new Set<string>();
    return types.filter((type) => {
      // A function type is the module's alias of a prototype, as a typedef of no structure is; a
      // library's one the C names is listed with its types (§16.1 L4).
      if (type.kind === "function" && !type.shared) return false;
      if (
        (type.kind === "struct" || type.kind === "union" || type.kind === "enum") &&
        named.has(type.name)
      ) {
        return false;
      }
      if (seen.has(type.name)) return false;
      seen.add(type.name);
      return true;
    });
  },

  /**
   * The tag a `typedef struct _X {` declares, undefined for another typedef.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.tag
   */
  tag(c: string): string | undefined {
    const words = splitAtWhitespace(headOf(c));
    if (words.length < 3 || words[0] !== "typedef") return undefined;
    if (!["struct", "union", "enum"].includes(words[1] ?? "")) return undefined;
    return words[2];
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.isEnum */
  isEnum(type: CodeTypeDefinition): boolean {
    if (type.kind === "enum") return true;
    const head = headOf(type.c);
    return head.startsWith("typedef enum") || head.startsWith("enum ");
  },

  /**
   * The fields of a `struct` body: on each line, the word before `:`, `;` or `[`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.fields
   */
  fields(c: string): CField[] {
    const open = c.indexOf("{");
    const close = c.lastIndexOf("}");
    if (open < 0 || close < 0 || open >= close) return [];
    const found: CField[] = [];
    for (const raw of splitOmittingEmpty(c.slice(open + 1, close), "\n")) {
      let line = raw;
      const comment = line.indexOf("//");
      const commented = comment >= 0;
      if (commented) line = line.slice(0, comment);
      // `/* 0x04 */` before the type.
      for (;;) {
        const start = line.indexOf("/*");
        if (start < 0) break;
        const end = line.indexOf("*/", start + 2);
        if (end < 0) break;
        line = line.slice(0, start) + line.slice(end + 2);
      }
      const semicolon = line.lastIndexOf(";");
      if (semicolon < 0) continue;
      let declaration = line.slice(0, semicolon);
      // A function pointer, `RET (*Name)(ARGS)`: the name is in the first parentheses.
      const pointer = declaration.indexOf("(*");
      if (pointer >= 0) {
        const closing = declaration.indexOf(")", pointer + 2);
        if (closing >= 0) {
          const name = trimWhitespaces(declaration.slice(pointer + 2, closing));
          found.push({ name, type: "function pointer", commented });
          continue;
        }
      }
      const colon = declaration.indexOf(":");
      if (colon >= 0) declaration = declaration.slice(0, colon);
      const bracket = declaration.indexOf("[");
      if (bracket >= 0) declaration = declaration.slice(0, bracket);
      const words = splitAtWhitespace(declaration, "*");
      const name = words.at(-1);
      if (words.length < 2 || name === undefined) continue;
      found.push({ name, type: words.slice(0, -1).join(" "), commented });
    }
    return found;
  },

  /**
   * A name no one chose: Ghidra's, the loader's, or a review's placeholder for a field it did not
   * name.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.isPlaceholder
   */
  isPlaceholder(name: string): boolean {
    const lower = name.toLowerCase();
    // Ghidra's own field names (`field_0x4`, `field0_0x0`) and the loader's register names
    // (`Reg_F01058`); a review's snake_case name such as `reg_status` is a name.
    if (PLACEHOLDER_FIELD.test(lower)) return true;
    if (PLACEHOLDER_REGISTER.test(lower)) return true;
    for (const prefix of ["unknown", "undefined", "dat_", "gunk", "unk_", "padding_", "astruct"]) {
      if (lower.startsWith(prefix)) return true;
    }
    // `Bit3`, a bit nobody named.
    const rest = characters(lower).slice(3);
    if (lower.startsWith("bit") && rest.length > 0 && rest.every(isNumber)) return true;
    return false;
  },

  /**
   * The element type of `TYPE[N]`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.baseType
   */
  baseType(type: string | undefined): string {
    return (type ?? "").split("[")[0] ?? "";
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.isUndefined */
  isUndefined(type: string | undefined): boolean {
    return type === undefined || type.startsWith("undefined");
  },

  /**
   * The library a type is listed under: a shared type's as the archive names it, `edk2` for one
   * of EDK2's headers; undefined for the module's own and for a shared type no agent named the
   * library of.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.library
   */
  library(type: CodeTypeDefinition): string | undefined {
    // A library's older revision, kept under `/revisions/<library> <revision>/`.
    const category = revisionCategory(type);
    if (category !== undefined) {
      const library = splitOmittingEmpty(category, " ")[0];
      if (library !== undefined) return library;
    }
    if (type.shared) return type.library;
    return type.path?.includes(".h/") ? "edk2" : undefined;
  },

  /**
   * The revision of a library's type kept as an older one; undefined for any other.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.revision
   */
  revision(type: CodeTypeDefinition): string | undefined {
    const category = revisionCategory(type);
    if (category === undefined) return undefined;
    // Swift's `split(separator: " ", maxSplits: 1)`: the empty pieces before the first word are
    // left out, and the rest is one piece whatever it holds.
    const head = category.replace(/^ +/u, "");
    const space = head.indexOf(" ");
    if (space < 0) return undefined;
    const rest = head.slice(space + 1);
    return rest.length === 0 ? undefined : rest;
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.typeLevel */
  typeLevel(type: CodeTypeDefinition): [CodeNodeLevel, CodeNodeGap[]] {
    const fields = CodeNodes.fields(type.c);
    if (type.path?.includes(".h/")) return ["library", []];
    if (fields.length === 0) {
      // A structure of the module with a size and no field: nothing named yet. Any other typedef
      // is a base type.
      return type.c.includes("{") ? ["decompiled", ["fieldNames"]] : ["library", []];
    }
    if (type.name.startsWith("astruct") || type.name.startsWith("_astruct")) {
      return ["decompiled", ["fieldNames"]];
    }
    const named = fields.filter(
      (field) =>
        (!CodeNodes.isPlaceholder(field.name) || field.commented) &&
        !CodeNodes.isUndefined(field.type)
    );
    if (named.length === fields.length) return ["full", []];
    return [named.length === 0 ? "decompiled" : "partial", ["fieldNames"]];
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.enumLevel */
  enumLevel(type: CodeTypeDefinition): [CodeNodeLevel, CodeNodeGap[]] {
    if (type.path?.includes(".h/")) return ["library", []];
    const open = type.c.indexOf("{");
    const close = type.c.lastIndexOf("}");
    if (open < 0 || close < 0 || open >= close) return ["library", []];
    const members = splitOmittingEmpty(type.c.slice(open + 1, close), "\n").filter((line) => {
      const first = [...trimWhitespaces(line)][0];
      return line.includes("=") || (first !== undefined && isLetter(first));
    });
    if (members.length === 0) return ["library", []];
    const commented = members.filter((line) => line.includes("//")).length;
    if (commented === members.length) return ["full", []];
    return [commented === 0 ? "decompiled" : "partial", ["memberComments"]];
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.isRegisterBlock */
  isRegisterBlock(block: CodeBlock): boolean {
    const name = block.name.toLowerCase();
    return name === "regs" || name.startsWith("mmio") || name === "registers";
  },

  /**
   * The peripheral a register belongs to: the part of its name before the first `_` (`GPIO` of
   * `GPIO_GPDRB`); a register without one is its own.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.peripheral
   */
  peripheral(name: string): string {
    const underscore = name.indexOf("_");
    return underscore <= 0 ? name : name.slice(0, underscore);
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.variable */
  variable(symbol: CodeSymbol): CodeNode {
    const gaps: CodeNodeGap[] = [];
    if (CodeNodes.isPlaceholder(symbol.name)) gaps.push("name");
    if (CodeNodes.isUndefined(symbol.type)) gaps.push("type");
    const level: CodeNodeLevel =
      gaps.length === 0 ? "full" : gaps.length === 2 ? "decompiled" : "partial";
    return {
      kind: "variable",
      name: symbol.name,
      c: CodeNodes.declaration(symbol, false),
      level,
      gaps,
      address: symbol.address,
    };
  },

  /**
   * How many bytes a datum of `type` takes — `T`, `T[N]` or a pointer — by the sizes the
   * artifact's types give, as a table node reads them; undefined for a type it does not size.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.byteCount
   */
  byteCount(type: string, artifact: CodeArtifact): number | undefined {
    let element = trimWhitespaces(type);
    let count = 1;
    const bracket = element.indexOf("[");
    if (bracket >= 0 && element.endsWith("]")) {
      const n = swiftInt(element.slice(bracket + 1, element.length - 1));
      if (n === undefined || n <= 0) return undefined;
      count = n;
      element = trimWhitespaces(element.slice(0, bracket));
    }
    const context = tableContext(artifact);
    const width =
      element.endsWith("*") || element === "pointer"
        ? context.pointerWidth
        : (ECFlashDataDecoder.width(element, context.types) ?? context.sizes.get(element));
    if (width === undefined || width <= 0) return undefined;
    return width * count;
  },

  /**
   * The most elements a table spells out; the rest are counted.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.tableRows
   */
  tableRows: 512,

  /**
   * The most elements of an array field one line spells out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.arrayElements
   */
  arrayElements: 64,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.isSigned */
  isSigned(type: string): boolean {
    return [
      "INT8",
      "INT16",
      "INT32",
      "INT64",
      "INTN",
      "char",
      "short",
      "int",
      "long",
      "sbyte",
      "sword",
      "sdword",
      "sqword",
      "int8_t",
      "int16_t",
      "int32_t",
      "int64_t",
    ].includes(type);
  },

  /**
   * A table — or one record — the review typed with a structure, an enum or a pointer, as C
   * writes its value: one line per element, each field by name. A pointer names what it points
   * at where the module names it; an enum value its member. Undefined for raw bytes (a font, a
   * buffer): those are not spelled out. Without the module's bytes the table is still the same
   * node: its declaration, and a note that what it holds cannot be read here.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.table
   */
  table(
    symbol: CodeSymbol,
    context: TableContext,
    read: ReadBytes | undefined,
    names: ReadonlyMap<bigint, string>,
    functions: ReadonlyMap<bigint, string>
  ): CodeNode | undefined {
    if (symbol.type === undefined) return undefined;
    let element = symbol.type;
    let count: number | undefined;
    const bracket = element.indexOf("[");
    if (bracket >= 0 && element.endsWith("]")) {
      count = swiftInt(element.slice(bracket + 1, -1));
      element = element.slice(0, bracket);
      if (count === undefined) return undefined;
    }
    const byName = context.types;
    const sizes = context.sizes;
    // A pointer, or a typedef of a function pointer (`typedef void (*X)(…)`).
    const isPointer = (type: string) => {
      const c = byName.get(type);
      return (
        type === "pointer" ||
        type === "function pointer" ||
        type.endsWith("*") ||
        (c?.startsWith("typedef") === true && c.includes("(*"))
      );
    };
    const pointer = isPointer(element);
    const hex = (value: bigint) => (value < 10n ? String(value) : hexText(value));
    // A signed field's value as the number it is: `-1`, not `0xFF`.
    const signed = (value: bigint, bytes: number) => {
      if (bytes <= 0) return hex(value);
      const bits = BigInt(Math.min(bytes, 8) * 8);
      if (bits >= 64n || ((value >> (bits - 1n)) & 1n) !== 1n) {
        return bits === 64n && BigInt.asIntN(64, value) < 0n
          ? String(BigInt.asIntN(64, value))
          : hex(value);
      }
      return String(BigInt.asIntN(64, value) - (1n << bits));
    };
    const pointed = (value: bigint) => {
      if (value === 0n) return "NULL";
      const fn = functions.get(value);
      if (fn !== undefined) return fn;
      const name = names.get(value);
      return name === undefined ? hexText(value) : `&${name}`;
    };
    const widthOf = (type: string) => ECFlashDataDecoder.width(type, byName);
    let width: number;
    let format: (raw: Uint8Array) => string;
    const c = byName.get(element);
    const parsed =
      pointer || c === undefined
        ? undefined
        : ECFlashDataDecoder.parseStruct(c, sizes.get(element) ?? 0);
    const structSize = parsed === undefined ? undefined : (widthOf(element) ?? sizes.get(element));
    const enumValues =
      pointer ||
      c === undefined ||
      (parsed !== undefined && structSize !== undefined && structSize > 0)
        ? undefined
        : ECFlashDataDecoder.parseEnum(c, sizes.get(element) ?? 4);
    if (pointer) {
      if (context.pointerWidth === undefined) return undefined;
      width = context.pointerWidth;
      format = (raw) => pointed(littleEndian(raw));
    } else if (parsed !== undefined && structSize !== undefined && structSize > 0) {
      width = structSize;
      const pointers = new Set(
        parsed.fields.filter((field) => isPointer(field.type)).map((field) => field.name)
      );
      // A pointer field's width is the processor's: not known, not read.
      if (pointers.size > 0 && context.pointerWidth === undefined) return undefined;
      // A signed field's width: its type's, Ghidra's built-in ones (`char`, `int`) included; an
      // array is not one number.
      const widths = new Map<string, number>();
      for (const field of parsed.fields) {
        if (widths.has(field.name)) continue;
        widths.set(
          field.name,
          field.count !== undefined ? 0 : (widthOf(field.type) ?? sizes.get(field.type) ?? 0)
        );
      }
      // An array is its elements in the order they stand, and a GUID its four parts: as one
      // number the bytes would read backwards.
      const whole = new Map<string, (raw: Uint8Array) => string | undefined>();
      for (const field of parsed.fields) {
        if (whole.has(field.name)) continue;
        const each =
          field.count !== undefined &&
          field.count > 0 &&
          field.bits === undefined &&
          !isPointer(field.type)
            ? (widthOf(field.type) ?? sizes.get(field.type))
            : undefined;
        if (field.count !== undefined && each !== undefined && [1, 2, 4, 8].includes(each)) {
          const fieldC = byName.get(field.type);
          const values =
            fieldC === undefined ? undefined : ECFlashDataDecoder.parseEnum(fieldC, each);
          if (values === undefined && fieldC?.includes("{") === true) continue;
          const fieldCount = field.count;
          whole.set(field.name, (raw) => {
            if (field.offset + fieldCount * each > raw.length) return undefined;
            const shown: string[] = [];
            for (let index = 0; index < Math.min(fieldCount, CodeNodes.arrayElements); index++) {
              const at = field.offset + index * each;
              const value = littleEndian(raw.subarray(at, at + each));
              const member =
                values === undefined
                  ? undefined
                  : ECFlashDataDecoder.member(values, value, each)?.name;
              shown.push(
                member ??
                  (CodeNodes.isSigned(field.type) && field.type !== "char"
                    ? signed(value, each)
                    : hex(value))
              );
            }
            const more =
              fieldCount > CodeNodes.arrayElements
                ? ` /* … ${fieldCount - CodeNodes.arrayElements} more */`
                : "";
            return `{ ${shown.join(", ")}${more} }`;
          });
          continue;
        }
        if (field.count === undefined && (field.type === "EFI_GUID" || field.type === "GUID")) {
          whole.set(field.name, (raw) => {
            if (field.offset + 16 > raw.length) return undefined;
            const guid = raw.subarray(field.offset, field.offset + 16);
            const bytes = [...guid.subarray(8)].map((byte) => hex(BigInt(byte)));
            return `{ ${[
              hex(littleEndian(guid.subarray(0, 4))),
              hex(littleEndian(guid.subarray(4, 6))),
              hex(littleEndian(guid.subarray(6, 8))),
              `{ ${bytes.join(", ")} }`,
            ].join(", ")} }`;
          });
        }
      }
      format = (raw) => {
        const fields = ECFlashDataDecoder.fieldsOfStruct(parsed, raw, byName);
        const parts = fields.map((field) => {
          const spelled = whole.get(field.name)?.(raw);
          if (spelled !== undefined) return `.${field.name} = ${spelled}`;
          const value = pointers.has(field.name)
            ? pointed(field.value)
            : (field.member ??
              (CodeNodes.isSigned(field.type) && field.bits === undefined
                ? signed(field.value, widths.get(field.name) ?? 0)
                : hex(field.value)));
          return `.${field.name} = ${value}`;
        });
        return `{ ${parts.join(", ")} }`;
      };
    } else if (enumValues !== undefined) {
      const enumWidth = Math.max(sizes.get(element) ?? 4, 1);
      width = enumWidth;
      format = (raw) => {
        const value = littleEndian(raw);
        return ECFlashDataDecoder.member(enumValues, value, enumWidth)?.name ?? hex(value);
      };
    } else {
      return undefined;
    }
    const address = hexText(symbol.address.value);
    const lines: string[] = [];
    if (symbol.comment !== undefined && symbol.comment !== "")
      lines.push(`/* ${symbol.comment} */`);
    const shown = pointer && element === "pointer" ? "void *" : element;
    const declared = `const ${shown} ${symbol.name}${count === undefined ? "" : `[${count}]`}`;
    const variable = CodeNodes.variable(symbol);
    const declaration = [...lines, `${declared}; /* at ${address} */`].join("\n");
    const total = width * (count ?? 1);
    const bytes = read?.(symbol.address, total);
    if (bytes === undefined || bytes.length !== total) {
      return {
        kind: "constant",
        name: symbol.name,
        c: [...lines, `${declared}; /* at ${address}; the module's bytes are not at hand */`].join(
          "\n"
        ),
        level: variable.level,
        gaps: variable.gaps,
        address: symbol.address,
        declaration,
      };
    }
    if (count !== undefined) {
      lines.push(`${declared} = { /* at ${address} */`);
      for (let index = 0; index < Math.min(count, CodeNodes.tableRows); index++) {
        lines.push(`    [${index}] = ${format(bytes.slice(index * width, (index + 1) * width))},`);
      }
      if (count > CodeNodes.tableRows)
        lines.push(`    /* … ${count - CodeNodes.tableRows} more */`);
      lines.push("};");
    } else {
      lines.push(`${declared} = ${format(bytes)}; /* at ${address} */`);
    }
    return {
      kind: "constant",
      name: symbol.name,
      c: lines.join("\n"),
      level: variable.level,
      gaps: variable.gaps,
      address: symbol.address,
      declaration,
    };
  },

  /**
   * The variables as nodes: one for each group the review made, and the variables no group took
   * in one more. Each node lists its variables in address order, and its level is the lowest of
   * theirs. A node is known by its kind and its name: groups of one name are one group.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.variableNodes
   */
  variableNodes(variables: readonly CodeNode[], groups: CodeArtifact["groups"]): CodeNode[] {
    let left = [...variables].sort((a, b) => byAddress(a.address, b.address));
    const nodes: CodeNode[] = [];
    const reviewed: { name: string; note: string | undefined; members: CodeNode[] }[] = [];
    for (const group of groups) {
      const addresses = new Set(group.variables.map((address) => address.value));
      const holds = (node: CodeNode) =>
        node.address !== undefined && addresses.has(node.address.value);
      const members = left.filter(holds);
      if (members.length === 0) continue;
      left = left.filter((node) => !holds(node));
      const note =
        group.description === undefined || group.description === ""
          ? undefined
          : `/* ${group.description} */`;
      const known = reviewed.find((each) => each.name === group.name);
      if (known !== undefined) {
        known.members.push(...members);
        known.note = known.note ?? note;
      } else {
        reviewed.push({ name: group.name, note, members });
      }
    }
    for (const group of reviewed) {
      nodes.push({
        ...CodeNodes.variablesNode(group.name, group.members, "review", group.note),
        group: group.name,
      });
    }
    if (left.length > 0) {
      // The rest's name is the view's to translate; a group the review named the same is a group
      // of its own all the same.
      const base = nodes.length === 0 ? "Variables" : "Other variables";
      let name = base;
      let number = 2;
      while (reviewed.some((each) => each.name === name)) {
        name = `${base} ${number}`;
        number += 1;
      }
      nodes.push(CodeNodes.variablesNode(name, left, "rest", undefined));
    }
    return nodes;
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.variablesNode */
  variablesNode(
    name: string,
    variables: readonly CodeNode[],
    grouping: CodeNodeGrouping,
    note: string | undefined
  ): CodeNode {
    const ordered = [...variables].sort((a, b) => byAddress(a.address, b.address));
    const levels = new Set(ordered.map((node) => node.level));
    const only = (level: CodeNodeLevel) => levels.size === 1 && levels.has(level);
    const level: CodeNodeLevel = only("full")
      ? "full"
      : only("decompiled")
        ? "decompiled"
        : "partial";
    const gaps = GAPS.filter((gap) => ordered.some((node) => node.gaps.includes(gap)));
    const body = ordered.map((node) => node.c).join("\n");
    return {
      kind: "variable",
      name,
      c: note === undefined ? body : `${note}\n\n${body}`,
      level,
      gaps,
      address: ordered[0]?.address,
      grouping,
    };
  },

  /**
   * `TYPE NAME[N]; /* at ADDRESS *\/` with the comment above it, as the C of a global; a register
   * is `#define NAME (*(volatile TYPE *)ADDRESS)`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.declaration
   */
  declaration(symbol: CodeSymbol, volatile: boolean): string {
    let type = symbol.type ?? "undefined";
    let suffix = "";
    const bracket = type.indexOf("[");
    if (bracket >= 0) {
      suffix = type.slice(bracket);
      type = type.slice(0, bracket);
    }
    const lines: string[] = [];
    if (symbol.comment !== undefined && symbol.comment !== "")
      lines.push(`/* ${symbol.comment} */`);
    const address = hexText(symbol.address.value);
    if (volatile) lines.push(`#define ${symbol.name} (*(volatile ${type} *)${address})`);
    else lines.push(`${type} ${symbol.name}${suffix}; /* at ${address} */`);
    return lines.join("\n");
  },

  /**
   * A peripheral's node: the registers alone. A register's structure of bits is its type's
   * node, which its name in the C leads to; a structure not yet full still keeps the peripheral
   * from full.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes.peripheralNode
   */
  peripheralNode(
    name: string,
    registers: readonly CodeSymbol[],
    types: ReadonlyMap<string, CodeTypeDefinition>,
    levels: ReadonlyMap<string, CodeNodeLevel>
  ): CodeNode {
    const gaps: CodeNodeGap[] = [];
    if (registers.some((register) => CodeNodes.isPlaceholder(register.name))) {
      gaps.push("registerNames");
    }
    for (const register of registers) {
      const type = CodeNodes.baseType(register.type);
      const definition = types.get(type);
      if (definition === undefined || CodeNodes.fields(definition.c).length === 0) continue;
      const level = levels.get(type);
      if ((level === "partial" || level === "decompiled") && !gaps.includes("registerTypes")) {
        gaps.push("registerTypes");
      }
    }
    const named = registers.filter((register) => !CodeNodes.isPlaceholder(register.name)).length;
    const level: CodeNodeLevel =
      gaps.length === 0 ? "full" : named === 0 ? "decompiled" : "partial";
    return {
      kind: "peripheral",
      name,
      c: registers.map((register) => CodeNodes.declaration(register, true)).join("\n"),
      level,
      gaps,
      address: registers[0]?.address,
    };
  },

  // MARK: - Codable

  /**
   * The nodes as the index stores them (`CodeIndexNodes`): Swift's synthesized keys, a kind and
   * a level by their raw numbers.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes
   * @upstream-differs the register names are written sorted, where a Swift `Set` writes them in
   * no order a reader may count on
   */
  encode(nodes: CodeNodes): Encoded {
    return {
      nodes: nodes.nodes.map((node) => ({
        kind: KINDS.indexOf(node.kind),
        name: node.name,
        c: node.c,
        level: LEVELS.indexOf(node.level),
        gaps: [...node.gaps],
        address: node.address?.encode(),
        declaration: node.declaration,
        grouping: node.grouping,
        group: node.group,
        library: node.library,
        unnamedLibrary: node.unnamedLibrary,
        libraryType: node.libraryType,
      })),
      groups: nodes.groups.map((group) => ({
        name: group.name,
        description: group.description,
        functions: group.functions.map((address) => address.encode()),
      })),
      registerNames: [...nodes.registerNames].sort(compareStrings),
      ungrouped: nodes.ungrouped === undefined ? undefined : [...nodes.ungrouped],
    };
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeNodes.swift#CodeNodes */
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      nodes: c.decode("nodes", readArray(readNode)),
      groups: c.decode("groups", readArray(readGroup)),
      registerNames: new Set(c.decode("registerNames", readArray(readString))),
      ungrouped: c.decodeIfPresent("ungrouped", readArray(readString)),
    };
  }) as Read<CodeNodes>,
};

/** One of `values` by its raw number: a Swift `Int` enum's raw value. */
const readIndexed =
  <T>(values: readonly T[]): Read<T> =>
  (value, path) => {
    const raw = readInt(value, path);
    const found = values[raw];
    if (raw < 0 || found === undefined) {
      throw new DecodingError(`${raw} is not one of 0…${values.length - 1}`, path);
    }
    return found;
  };

const readNode: Read<CodeNode> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    kind: c.decode("kind", readIndexed(KINDS)),
    name: c.decode("name", readString),
    c: c.decode("c", readString),
    level: c.decode("level", readIndexed(LEVELS)),
    gaps: c.decode("gaps", readArray(readRaw(GAPS))),
    address: c.decodeIfPresent("address", CodeAddress.decode),
    declaration: c.decodeIfPresent("declaration", readString),
    grouping: c.decodeIfPresent("grouping", readRaw<CodeNodeGrouping>(["review", "rest"])),
    group: c.decodeIfPresent("group", readString),
    library: c.decodeIfPresent("library", readString),
    unnamedLibrary: c.decodeIfPresent("unnamedLibrary", readBool),
    libraryType: c.decodeIfPresent("libraryType", readString),
  };
};

const readGroup: Read<CodeNodeGroup> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    name: c.decode("name", readString),
    description: c.decodeIfPresent("description", readString),
    functions: c.decode("functions", readArray(CodeAddress.decode)),
  };
};
