import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  type CodeUsageNames,
  CodeUsagePart,
  type CodeUsageSubject,
  type CodeUsages,
} from "@/core/codeAnalysis/codeUsages";
import { type Encoded, Keyed, type Read, readInt } from "@/core/codeAnalysis/json";
import { trimWhitespacesAndNewlines } from "@/core/codeAnalysis/swiftStrings";

/**
 * The nodes of a revision and their usages, as one object of the index.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes.init
 */
export interface CodeIndexNodes {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes.nodes */
  readonly nodes: CodeNodes;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes.usages */
  readonly usages: CodeUsagePart;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes */
export const CodeIndexNodes = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes */
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      version: c.decode("version", readInt),
      nodes: c.decode("nodes", CodeNodes.decode),
      usages: c.decode("usages", CodeUsagePart.decode),
    };
  }) as Read<CodeIndexNodes>,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+CodeIndex.swift#CodeIndexNodes */
  encode(nodes: CodeIndexNodes): Encoded {
    return {
      version: nodes.version,
      nodes: CodeNodes.encode(nodes.nodes),
      usages: CodeUsagePart.encode(nodes.usages),
    };
  },
};

/**
 * A revision's code index read as answers: what a name stands for, where it is defined and used,
 * the nodes. What `code_query` asks, and what the Code tab's navigation asks, of the same index.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery
 */
export class CodeIndexQuery {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery.nodes */
  readonly nodes: CodeNodes;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery.usages */
  readonly usages: CodeUsages;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery.names */
  readonly names: CodeUsageNames;

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery.init */
  constructor(nodes: CodeNodes, usages: CodeUsages, names: CodeUsageNames) {
    this.nodes = nodes;
    this.usages = usages;
    this.names = names;
  }

  /**
   * The subject a name stands for: `Function`, a global, a type, a constant; `Type.field`;
   * `Function:local`. A function's or a global's address names it too. A name of several kinds
   * is taken in that order.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery.subject
   */
  subject(text: string): CodeUsageSubject | undefined {
    const name = trimWhitespacesAndNewlines(text);
    if (name === "") return undefined;
    const colon = name.indexOf(":");
    if (colon >= 0) {
      const entry = this.entry(name.slice(0, colon));
      const local = name.slice(colon + 1);
      if (entry === undefined || local === "" || !this.usages.locals(entry).has(local)) {
        return undefined;
      }
      return { kind: "local", function: entry, name: local };
    }
    const dot = name.indexOf(".");
    if (dot >= 0 && this.names.types.has(name.slice(0, dot))) {
      return this.usages.field(name.slice(dot + 1), name.slice(0, dot));
    }
    const fn = this.names.functions.get(name);
    if (fn !== undefined) return { kind: "function", address: fn };
    const global = this.names.globals.get(name);
    if (global !== undefined) return { kind: "global", address: global };
    if (this.names.types.has(name)) return { kind: "type", name };
    if (this.names.constants.has(name)) return { kind: "constant", name };
    const address = CodeAddress.fromHex(name);
    if (address !== undefined) {
      const named = (map: ReadonlyMap<string, CodeAddress>) =>
        [...map.values()].some((each) => each.equals(address));
      if (
        this.usages.functions.some((each) => each.equals(address)) ||
        named(this.names.functions)
      ) {
        return { kind: "function", address };
      }
      if (named(this.names.globals)) return { kind: "global", address };
    }
    return undefined;
  }

  private entry(fn: string): CodeAddress | undefined {
    const named = this.names.functions.get(fn);
    if (named !== undefined) return named;
    const address = CodeAddress.fromHex(fn);
    return address !== undefined && this.usages.functions.some((each) => each.equals(address))
      ? address
      : undefined;
  }

  /**
   * The name a subject is written with. A field is written as the C writes it, and by its offset
   * where no usage reads it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery.name
   */
  name(subject: CodeUsageSubject): string {
    switch (subject.kind) {
      case "function":
        return this.functionName(subject.address);
      case "global": {
        for (const [name, address] of this.names.globals) {
          if (address.equals(subject.address)) return name;
        }
        return subject.address.description;
      }
      case "type":
      case "constant":
        return subject.name;
      case "field": {
        const usage = this.usages.usages(subject)[0];
        if (usage !== undefined && usage.rangeInLine.end <= usage.lineText.length) {
          const spelled = usage.lineText.slice(usage.rangeInLine.start, usage.rangeInLine.end);
          return `${subject.type}.${spelled}`;
        }
        return `${subject.type}+0x${subject.offset.toString(16).toUpperCase()}`;
      }
      case "local":
        return `${this.functionName(subject.function)}:${subject.name}`;
    }
  }

  /**
   * A function's name by its entry; its address when it has none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery.functionName
   */
  functionName(entry: CodeAddress): string {
    for (const [name, address] of this.names.functions) {
      if (address.equals(entry)) return name;
    }
    return entry.description;
  }

  /**
   * The node named `name`, or undefined.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeIndexQuery.swift#CodeIndexQuery.node
   */
  node(name: string): number | undefined {
    const index = this.nodes.nodes.findIndex((node) => node.name === name);
    return index < 0 ? undefined : index;
  }
}
