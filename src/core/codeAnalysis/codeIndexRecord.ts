import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import {
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readInt,
  readString,
} from "@/core/codeAnalysis/json";
import { SHA256Digest } from "@/core/codeAnalysis/models";

/**
 * A revision's code index as the store names it: the record naming, for an artifact, each
 * function's usages and the object of its nodes. The value type only — making, keeping and
 * reading the index from the store directory (`ContentStore+CodeIndex`) come with the mirror
 * (G136).
 */

/**
 * One function's usages, by the object that holds them.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.Function
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.Function.init
 */
export interface CodeIndexFunction {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.Function.entry */
  readonly entry: CodeAddress;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.Function.usages */
  readonly usages: SHA256Digest;
}

/**
 * The record naming an artifact's index.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.init
 */
export interface CodeIndexRecord {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.version */
  readonly version: number;
  /**
   * The `currentNodesText` the nodes were made by; undefined before it was kept.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.nodesText
   */
  readonly nodesText?: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.artifact */
  readonly artifact: SHA256Digest;
  /**
   * The module whose bytes the tables were read from; undefined when the store had none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.module
   */
  readonly module?: SHA256Digest | undefined;
  /**
   * The library registry the functions were read through: the digest of its index, or `none`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.registry
   */
  readonly registry: string;
  /**
   * Each function's usages, in the artifact's order.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.functions
   */
  readonly functions: readonly CodeIndexFunction[];
  /**
   * The nodes and their usages.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.nodes
   */
  readonly nodes: SHA256Digest;
}

const readFunction: Read<CodeIndexFunction> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    entry: c.decode("entry", CodeAddress.decode),
    usages: c.decode("usages", SHA256Digest.decode),
  };
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord */
export const CodeIndexRecord = {
  /**
   * What a reader has to know to read the index: the parts' format and what a usage means.
   * Raised when a reader of the version before would read it wrongly, and only then: a server
   * and an app of different versions do not read each other's index. Every part carries it, and
   * a part of another version is not read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.currentVersion
   */
  currentVersion: 4,

  /**
   * What the nodes' own C looks like, and where its usages stand. Raised when `CodeNodes` writes
   * the same node otherwise, or `CodeUsages` places a name in it otherwise: a store that makes
   * indexes makes them again, and a reader of any build shows what it is given.
   * 1: an array in a constant is its elements, not one number.
   * 2: a single structure datum prints a field on each line.
   * 3: a library's types are nodes of their library (TOOL_CONTRACTS §16.1 L4).
   * 4: a header's scalar (`UINT32`, `BOOLEAN`) is no node.
   * 5: a header's alias of a scalar (`EFI_PHYSICAL_ADDRESS`) is one again.
   * 6: a library type the module wrote counts for its level, one with no library named does not,
   *    and an own type withdrawn as a library's says which (TOOL_CONTRACTS §16.1 L3, L4).
   * 7: a library's function type the C names is a node, and a function-pointer typedef a
   *    structure's field is declared with comes with the structure.
   * 8: the nodes say what no group holds (`ungrouped`); kept nodes of 7 have none, and read it
   *    as not known.
   * 9: a datum whose value is a name (`gST = NULL`) is defined at its own name, not at the value.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.currentNodesText
   */
  currentNodesText: 9,

  /**
   * Every object the record names.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord.objects
   */
  objects(record: CodeIndexRecord): SHA256Digest[] {
    return [...record.functions.map((fn) => fn.usages), record.nodes];
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord */
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      version: c.decode("version", readInt),
      nodesText: c.decodeIfPresent("nodesText", readInt),
      artifact: c.decode("artifact", SHA256Digest.decode),
      module: c.decodeIfPresent("module", SHA256Digest.decode),
      registry: c.decode("registry", readString),
      functions: c.decode("functions", readArray(readFunction)),
      nodes: c.decode("nodes", SHA256Digest.decode),
    };
  }) as Read<CodeIndexRecord>,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexRecord */
  encode(record: CodeIndexRecord): Encoded {
    return {
      version: record.version,
      nodesText: record.nodesText,
      artifact: record.artifact.encode(),
      module: record.module?.encode(),
      registry: record.registry,
      functions: record.functions.map((fn) => ({
        entry: fn.entry.encode(),
        usages: fn.usages.encode(),
      })),
      nodes: record.nodes.encode(),
    };
  },
};
