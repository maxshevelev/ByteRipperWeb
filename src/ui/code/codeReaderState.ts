import { CodeAddress, type CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import type { CodeModel, CodeModelLine } from "@/core/codeAnalysis/codeModel";
import { type CodeNodeKind, CodeNodes } from "@/core/codeAnalysis/codeNodes";
import { compareStrings, trimWhitespacesAndNewlines } from "@/core/codeAnalysis/swiftStrings";
import { standardCompare } from "@/firmware/intelCpuid/cpuidLookup";

/**
 * How the Functions list is laid out: as the artifact lists the functions (by entry address), as
 * the tree of calls around the selected function, or by the groups the review made.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionOrder
 */
export type FunctionOrder = "address" | "calls" | "groups";

/** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionOrder */
export const FunctionOrder = {
  /** In upstream's raw values' order: what a kept choice is read back by. */
  allCases: ["address", "calls", "groups"] as readonly FunctionOrder[],
};

/**
 * How far the review has got with a function: its mark in every order, the readiness band's
 * shares, and — for the library functions and the stubs — a heading of the grouped order.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionGroup
 */
export type FunctionGroup =
  | "full"
  | "partial"
  | "decompiled"
  | "library"
  | "noBody"
  | "stub"
  | "unknown";

/**
 * A library under Shared Libraries, by the name the registry or the shared types give it: `edk2`,
 * `amd`, `insyde`, `board:NM-D562`, …; empty for a library function whose kind was never recorded
 * (TOOL_CONTRACTS §16.1 L4).
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.LibrarySection
 * @upstream-differs the name itself, where upstream wraps it in a struct: a string is a value
 * JavaScript's sets and maps compare by
 */
export type LibrarySection = string;

/** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.LibrarySection */
export const LibrarySection = {
  edk2: "edk2" as LibrarySection,
  amd: "amd" as LibrarySection,
  intel: "intel" as LibrarySection,
  ite: "ite" as LibrarySection,
  toolchain: "toolchain" as LibrarySection,
  unrecorded: "" as LibrarySection,

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.LibrarySection.description */
  description(section: LibrarySection): string {
    return section === "" ? "unrecorded" : section;
  },

  /**
   * The order Shared Libraries lists them in: the specifications and reference code, the vendors
   * by name, the boards, and a kind never recorded last.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.LibrarySection.ordered
   */
  ordered(a: LibrarySection, b: LibrarySection): number {
    const rank = (section: LibrarySection) => {
      const known = ["edk2", "amd", "intel", "ite", "toolchain"].indexOf(section);
      if (known >= 0) return known;
      if (section === "") return 7;
      return section.startsWith("board:") ? 6 : 5;
    };
    const l = rank(a);
    const r = rank(b);
    return l !== r ? l - r : standardCompare(a, b);
  },
};

/**
 * What the left navigator lists. One at a time, so every function stays visible when Functions
 * is chosen; the other lists are a click away.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.List
 */
export type CodeList = "functions" | "strings" | "postCodes" | "statusCodes";

/**
 * One row of the Functions list: a heading, a library kind's heading inside the Shared Libraries
 * group, or a function and how deep in the call tree or the groups it sits.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionRow
 */
export type FunctionRow =
  | { readonly kind: "group"; readonly group: FunctionGroup }
  | { readonly kind: "section"; readonly section: LibrarySection }
  | { readonly kind: "reviewGroup"; readonly index: number }
  | { readonly kind: "other" }
  | { readonly kind: "function"; readonly index: number; readonly level: number }
  | { readonly kind: "callsCut" }
  | { readonly kind: "nodeKind"; readonly nodeKind: CodeNodeKind }
  | { readonly kind: "node"; readonly index: number };

/** The rows, made as upstream's cases are written. */
export const FunctionRow = {
  group: (group: FunctionGroup): FunctionRow => ({ kind: "group", group }),
  section: (section: LibrarySection): FunctionRow => ({ kind: "section", section }),
  reviewGroup: (index: number): FunctionRow => ({ kind: "reviewGroup", index }),
  other: { kind: "other" } as FunctionRow,
  function: (index: number, level: number): FunctionRow => ({ kind: "function", index, level }),
  callsCut: { kind: "callsCut" } as FunctionRow,
  nodeKind: (nodeKind: CodeNodeKind): FunctionRow => ({ kind: "nodeKind", nodeKind }),
  node: (index: number): FunctionRow => ({ kind: "node", index }),

  /**
   * The function's place in the artifact, undefined for a heading.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionRow.function
   */
  functionOf(row: FunctionRow | undefined): number | undefined {
    return row?.kind === "function" ? row.index : undefined;
  },

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionRow.node */
  nodeOf(row: FunctionRow | undefined): number | undefined {
    return row?.kind === "node" ? row.index : undefined;
  },

  /**
   * Whether the row is a heading — a group or a library kind — and not a function.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionRow.isHeading
   */
  isHeading(row: FunctionRow): boolean {
    return row.kind !== "function" && row.kind !== "node";
  },

  /**
   * How far the row is set in: a group's heading, a library kind's heading under it, or a
   * function of the tree or the groups.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.FunctionRow.level
   */
  level(row: FunctionRow): number {
    switch (row.kind) {
      case "function":
        return row.level;
      case "section":
      case "node":
        return 1;
      default:
        return 0;
    }
  },

  /** Whether two rows are the same case with the same values, as Swift's `==` has it. */
  equals(a: FunctionRow | undefined, b: FunctionRow | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    return rowKey(a) === rowKey(b);
  },
};

/** A row as one string: what two rows are compared by, and what React keys a row with. */
export function rowKey(row: FunctionRow): string {
  switch (row.kind) {
    case "group":
      return `g:${row.group}`;
    case "section":
      return `s:${row.section}`;
    case "reviewGroup":
      return `r:${row.index}`;
    case "other":
      return "o";
    case "function":
      return `f:${row.index}:${row.level}`;
    case "callsCut":
      return "cut";
    case "nodeKind":
      return `k:${row.nodeKind}`;
    case "node":
      return `n:${row.index}`;
  }
}

/** A place of the call tree as a key: the functions from a root down to it. */
const pathKey = (path: readonly number[]): string => path.join(",");

const startsWith = (path: readonly number[], prefix: readonly number[]): boolean =>
  prefix.length <= path.length && prefix.every((each, at) => path[at] === each);

/**
 * Swift's `caseInsensitiveCompare`: the two strings with case folded away, in Swift's order.
 *
 * @upstream-differs lower case for Foundation's case folding: the two differ only for a few
 * letters (ß, final sigma), which a function name of a firmware module does not hold
 */
function caseInsensitiveCompare(a: string, b: string): number {
  return compareStrings(a.toLowerCase(), b.toLowerCase());
}

/** The kinds in upstream's `CaseIterable` order. */
const nodeKinds: readonly CodeNodeKind[] = ["type", "peripheral", "variable", "constant"];

let contentIDs = 0;

/**
 * What the code screen is showing, apart from how it is drawn: the list in the navigator, the
 * search over it, the selected function and instruction.
 *
 * The presentation layer of the Code panel. The code pane draws this state and turns clicks into
 * its calls; the rules — a function the search hides is brought back before it is selected, an
 * instruction selects its function — live here, where a test reaches them without a window.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState
 * @upstream-differs a class whose calls change it in place, where upstream's is a value type: the
 * pane holds one and draws it again after a call, and `carried` makes the copy upstream's
 * assignment would
 */
export class CodeReaderState {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.model */
  readonly model: CodeModel;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.list */
  list: CodeList = "functions";
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.searchText */
  searchText = "";
  /**
   * The selected function by its place in the artifact, not by a row: the navigator may be
   * showing strings at the time.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.function
   */
  function: number | undefined;
  /**
   * The selected node of the module's other code; the C shows it in place of the function's while
   * it is chosen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.node
   */
  node: number | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.nodes */
  nodes: CodeNodes;
  /**
   * Names what the model's code and the nodes are now: new with every state, every read of
   * functions and every change of the nodes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.contentID
   * @upstream-differs a number counted up, for upstream's `UUID`
   */
  contentID = ++contentIDs;
  /** All start closed: the functions are what a reader opens the tab for. */
  private collapsedKinds = new Set<CodeNodeKind>(nodeKinds);
  private kindCounts = new Map<CodeNodeKind, number>();
  /**
   * The selected instruction by its place in the whole listing.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.line
   */
  line: number | undefined;

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.listedFunctions */
  listedFunctions: number[] = [];
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.listedStrings */
  listedStrings: number[] = [];
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.listedPostCodes */
  listedPostCodes: number[] = [];
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.listedStatusCodes */
  listedStatusCodes: number[] = [];

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.functionOrder */
  functionOrder: FunctionOrder = "address";
  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.functionRows */
  functionRows: FunctionRow[] = [];
  private functionRowByIndex = new Map<number, number>();
  private callPaths: number[][] = [];
  private callRowByPath = new Map<string, number>();
  /**
   * Whether the call tree keeps to the one way down to the place being read, its calls under it,
   * and leaves the function's other ways out.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.showsOnlyOpenWay
   */
  showsOnlyOpenWay = false;
  private openCalls = new Map<string, number[]>();
  private closedCalls = new Set<string>();
  private shownOpenCalls = new Set<string>();
  private selectedCallPath: number[] | undefined;
  private knownCalls = new Map<number, number[]>();
  private knownWays: { focus: number; ways: number[][]; cut: boolean } | undefined;
  /** Stubs start closed: a body that does nothing is not what a reader came for. */
  private collapsedGroups = new Set<FunctionGroup>(["stub"]);
  private openReviewGroups = new Set<string>();
  private reviewGroupCounts = new Map<number, number>();
  private otherCollapsed = true;
  private otherCount = 0;
  private groupCounts = new Map<FunctionGroup, number>();
  private collapsedSections = new Set<LibrarySection>();
  private sectionCounts = new Map<LibrarySection, number>();

  /**
   * A reader over `model`. Its nodes are the code index's, which the store makes and the pane
   * reads: none until they come.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.init
   */
  constructor(model: CodeModel, nodes: CodeNodes = CodeNodes.make([], new Set())) {
    this.model = model;
    this.nodes = nodes;
    this.refilter();
    this.selectFunction(0);
  }

  /**
   * The same reader over another artifact of the module: the list in front, its order, its
   * filter and what was folded stay; the selection and the call tree's places are numbered by the
   * old artifact, so the caller puts them back.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.carried
   */
  carried(model: CodeModel): CodeReaderState {
    // The nodes stay until the new reading's index brings its own.
    const next = new CodeReaderState(model, this.nodes);
    next.list = this.list;
    next.functionOrder = this.functionOrder;
    next.searchText = this.searchText;
    next.showsOnlyOpenWay = this.showsOnlyOpenWay;
    next.collapsedGroups = new Set(this.collapsedGroups);
    next.openReviewGroups = new Set(this.openReviewGroups);
    next.otherCollapsed = this.otherCollapsed;
    next.collapsedSections = new Set(this.collapsedSections);
    next.collapsedKinds = new Set(this.collapsedKinds);
    next.refilter();
    return next;
  }

  private get artifact() {
    return this.model.artifact;
  }

  // MARK: - The navigator

  /**
   * The number of rows the list in front has.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.rowCount
   */
  get rowCount(): number {
    const counts: Record<CodeList, number> = {
      functions: this.functionRows.length,
      strings: this.listedStrings.length,
      postCodes: this.listedPostCodes.length,
      statusCodes: this.listedStatusCodes.length,
    };
    return counts[this.list];
  }

  /**
   * Switches the navigator. Returns whether anything changed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.show
   */
  showList(list: CodeList): boolean {
    if (this.list === list) return false;
    this.list = list;
    return true;
  }

  /**
   * Lays the Functions list out in `order`. Returns whether anything changed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.show
   */
  showOrder(order: FunctionOrder): boolean {
    if (this.functionOrder === order) return false;
    this.functionOrder = order;
    this.refilter();
    return true;
  }

  /**
   * Filters every list. Functions match their name, signature, address or instruction text;
   * strings and the two call lists match what they say.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.search
   */
  search(text: string): void {
    this.searchText = trimWhitespacesAndNewlines(text);
    this.refilter();
  }

  /**
   * Takes the nodes of the reading's code index. The node chosen stays chosen by its kind and
   * name, or is let go when the index has none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.setNodes
   */
  setNodes(nodes: CodeNodes): void {
    const chosen = this.node === undefined ? undefined : this.nodes.nodes[this.node];
    this.nodes = nodes;
    if (chosen === undefined) {
      this.node = undefined;
    } else {
      const found = nodes.nodes.findIndex(
        (each) => each.kind === chosen.kind && each.name === chosen.name
      );
      this.node = found < 0 ? undefined : found;
    }
    this.contentID = ++contentIDs;
    this.refilter();
  }

  private refilter(): void {
    const needle = this.searchText.toLowerCase();
    const matches = (...fields: string[]) =>
      needle === "" || fields.some((field) => field.toLowerCase().includes(needle));
    this.layOutFunctions(this.model.functionsMatching(needle), needle !== "");
    const artifact = this.artifact;
    this.listedStrings = artifact.strings
      .map((_, index) => index)
      .filter((index) => {
        const entry = artifact.strings[index];
        return entry !== undefined && matches(entry.value, entry.type, entry.address.description);
      });
    // POST codes by value, the places that send one together, and what the analysis could not
    // tell after the codes it could.
    this.listedPostCodes = artifact.postCodes
      .map((_, index) => index)
      .filter((index) => {
        const entry = artifact.postCodes[index];
        if (entry === undefined) return false;
        const at = entry.function === undefined ? undefined : this.model.functionAt(entry.function);
        const fn = at === undefined ? "" : (this.model.functions[at]?.name ?? "");
        return (
          matches(
            entry.text,
            entry.port,
            entry.address.description,
            fn,
            entry.value === undefined ? "" : `0x${entry.value.toString(16).toUpperCase()}`
          ) || entry.via.some((wrapper) => matches(wrapper.name ?? ""))
        );
      })
      .sort((left, right) => {
        const a = artifact.postCodes[left]?.value;
        const b = artifact.postCodes[right]?.value;
        if (a !== undefined && b !== undefined && a !== b) return a < b ? -1 : 1;
        if (a !== undefined && b === undefined) return -1;
        if (a === undefined && b !== undefined) return 1;
        return left - right;
      });
    this.listedStatusCodes = artifact.statusCodeCalls
      .map((_, index) => index)
      .filter((index) => {
        const entry = artifact.statusCodeCalls[index];
        return (
          entry !== undefined &&
          (matches(entry.text, entry.address.description) ||
            entry.context.some((each) => matches(each)))
        );
      });
  }

  /**
   * The navigator row of a function, when Functions lists it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.row
   */
  rowOfFunction(index: number): number | undefined {
    const path = this.selectedCallPath;
    if (path !== undefined && path[path.length - 1] === index) {
      const row = this.callRowByPath.get(pathKey(path));
      if (row !== undefined) return row;
    }
    return this.functionRowByIndex.get(index);
  }

  /**
   * The rows the selected function stands at. In the call tree that is every place it has, a
   * recursive call among them; in any other layout, its row.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.selectedFunctionRows
   */
  get selectedFunctionRows(): number[] {
    const fn = this.function;
    if (fn === undefined) return [];
    const row = this.rowOfFunction(fn);
    if (row === undefined) return [];
    if (this.functionOrder !== "calls" || this.searchText !== "") return [row];
    const rows: number[] = [];
    this.functionRows.forEach((each, at) => {
      if (FunctionRow.functionOf(each) === fn) rows.push(at);
    });
    return rows;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.functionRow */
  functionRow(row: number): FunctionRow | undefined {
    return this.functionRows[row];
  }

  /**
   * The function at `row`, undefined for a heading and for a row out of reach.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.function
   */
  functionAtRow(row: number): number | undefined {
    return FunctionRow.functionOf(this.functionRow(row));
  }

  // MARK: - Laying the Functions list out

  private layOutFunctions(matching: number[], searching: boolean): void {
    this.groupCounts = new Map();
    this.sectionCounts = new Map();
    this.reviewGroupCounts = new Map();
    this.otherCount = 0;
    this.kindCounts = new Map();
    this.callPaths = [];
    this.callRowByPath = new Map();
    this.shownOpenCalls = new Set();
    switch (this.functionOrder) {
      case "address":
        this.functionRows = matching.map((index) => FunctionRow.function(index, 0));
        break;
      case "calls":
        this.functionRows = this.callRows(matching, searching);
        break;
      case "groups":
        this.functionRows = this.groupRows(matching, searching);
        break;
    }
    this.listedFunctions = [];
    for (const row of this.functionRows) {
      const fn = FunctionRow.functionOf(row);
      if (fn !== undefined) this.listedFunctions.push(fn);
    }
    this.functionRowByIndex = new Map();
    this.functionRows.forEach((item, row) => {
      // The first of a function's places answers for it.
      const fn = FunctionRow.functionOf(item);
      if (fn !== undefined && !this.functionRowByIndex.has(fn))
        this.functionRowByIndex.set(fn, row);
    });
    this.callPaths.forEach((path, row) => {
      this.callRowByPath.set(pathKey(path), row);
    });
    this.layOutNodes(this.searchText.toLowerCase());
  }

  /**
   * The module's other code ahead of the functions, in the orders by address and by calls: a
   * heading per kind that has nodes the search finds, and its nodes by name while it is open. A
   * search opens every kind it finds in. By groups only the peripherals; the rest are the groups'
   * and Other's.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.layOutNodes
   */
  private layOutNodes(needle: string): void {
    // The call tree lists functions only: no node and no library type, with or without a search.
    if (this.functionOrder === "calls") return;
    const rows: FunctionRow[] = [];
    // By groups only the peripherals head the list: the chip's, never a subsystem's, so no group
    // holds them.
    const kinds: readonly CodeNodeKind[] =
      this.functionOrder === "groups" ? ["peripheral"] : nodeKinds;
    for (const kind of kinds) {
      const members = CodeNodes.nodesOf(this.nodes, kind).filter(
        (index) =>
          !this.isSharedLibraryNode(index) &&
          (this.functionOrder !== "groups" || this.nodes.nodes[index]?.group === undefined) &&
          this.nodeMatches(index, needle)
      );
      if (members.length === 0) continue;
      this.kindCounts.set(kind, members.length);
      rows.push(FunctionRow.nodeKind(kind));
      if (needle === "" && this.collapsedKinds.has(kind)) continue;
      rows.push(...members.map(FunctionRow.node));
    }
    // By address the library types follow the module's own; by groups they are with the library
    // functions.
    if (this.functionOrder !== "groups") rows.push(...this.libraryRows([], needle));
    if (rows.length === 0) return;
    const shift = rows.length;
    this.functionRows = [...rows, ...this.functionRows];
    for (const [fn, row] of this.functionRowByIndex) this.functionRowByIndex.set(fn, row + shift);
    for (const [path, row] of this.callRowByPath) this.callRowByPath.set(path, row + shift);
    if (this.callPaths.length > 0) {
      this.callPaths = [...Array.from({ length: shift }, () => []), ...this.callPaths];
    }
  }

  /** Whether a node is found by a search for `needle`: its name, and a variables node by its C. */
  private nodeMatches(index: number, needle: string): boolean {
    const node = this.nodes.nodes[index];
    if (node === undefined) return false;
    return (
      needle === "" ||
      node.name.toLowerCase().includes(needle) ||
      (node.kind === "variable" && node.c.toLowerCase().includes(needle))
    );
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isKindExpanded */
  isKindExpanded(kind: CodeNodeKind): boolean {
    return !this.collapsedKinds.has(kind);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.toggleKindExpanded */
  toggleKindExpanded(kind: CodeNodeKind): void {
    if (this.collapsedKinds.has(kind)) this.collapsedKinds.delete(kind);
    else this.collapsedKinds.add(kind);
    this.refilter();
  }

  /**
   * The row of a node, when the list shows it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.row
   */
  rowOfNode(index: number): number | undefined {
    const row = this.functionRows.findIndex((each) => each.kind === "node" && each.index === index);
    return row < 0 ? undefined : row;
  }

  /**
   * Chooses a node: its C is shown until a function is chosen again. By groups, a closed review
   * group, Other or the peripherals' heading opens to show it. Returns whether the rows were laid
   * out again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.selectNode
   */
  selectNode(index: number | undefined): boolean {
    this.node = index !== undefined && this.nodes.nodes[index] !== undefined ? index : undefined;
    const node = this.node === undefined ? undefined : this.nodes.nodes[this.node];
    if (node?.library !== undefined) {
      const section = node.library;
      if (!this.collapsedGroups.has("library") && !this.collapsedSections.has(section)) {
        return false;
      }
      this.collapsedGroups.delete("library");
      this.collapsedSections.delete(section);
      this.refilter();
      return true;
    }
    if (node?.unnamedLibrary === true) {
      if (!this.collapsedGroups.has("library")) return false;
      this.collapsedGroups.delete("library");
      this.refilter();
      return true;
    }
    if (this.functionOrder !== "groups" || node === undefined) return false;
    if (node.group !== undefined) {
      if (this.openReviewGroups.has(node.group)) return false;
      this.openReviewGroups.add(node.group);
    } else if (node.kind === "peripheral") {
      if (!this.collapsedKinds.has("peripheral")) return false;
      this.collapsedKinds.delete("peripheral");
    } else {
      if (!this.otherCollapsed || this.nodes.groups.length === 0) return false;
      this.otherCollapsed = false;
    }
    this.refilter();
    return true;
  }

  /**
   * The review group a function is in, by its place in `nodes.groups`; undefined for a function
   * in none. A library function and a stub are listed under their own headings.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.reviewGroup
   */
  reviewGroup(index: number): number | undefined {
    const group = this.group(index);
    if (group === "library" || group === "stub") return undefined;
    const entry = this.model.functions[index]?.entry;
    if (entry === undefined) return undefined;
    const found = this.nodes.groups.findIndex((each) =>
      each.functions.some((fn) => fn.equals(entry))
    );
    return found < 0 ? undefined : found;
  }

  /**
   * The grouped order: the review's groups by name, each with its types, constants, variables and
   * functions; what no group holds; the stubs; and the library functions under their kinds.
   */
  private groupRows(matching: number[], searching: boolean): FunctionRow[] {
    const rows: FunctionRow[] = [];
    const needle = this.searchText.toLowerCase();
    const byGroup = new Map<number, number[]>();
    const other: number[] = [];
    const entryGroups = new Map<bigint, number>();
    this.nodes.groups.forEach((listed, group) => {
      for (const entry of listed.functions) {
        if (!entryGroups.has(entry.value)) entryGroups.set(entry.value, group);
      }
    });
    for (const index of matching) {
      const level = this.group(index);
      if (level === "library" || level === "stub") continue;
      const entry = this.model.functions[index]?.entry;
      const group = entry === undefined ? undefined : entryGroups.get(entry.value);
      if (group !== undefined) {
        const list = byGroup.get(group) ?? [];
        list.push(index);
        byGroup.set(group, list);
      } else {
        other.push(index);
      }
    }
    const kindOrder: readonly CodeNodeKind[] = ["type", "constant", "variable", "peripheral"];
    const named = this.nodes.groups
      .map((_, index) => index)
      .sort((a, b) =>
        standardCompare(this.nodes.groups[a]?.name ?? "", this.nodes.groups[b]?.name ?? "")
      );
    for (const group of named) {
      const name = this.nodes.groups[group]?.name ?? "";
      const functions = [...(byGroup.get(group) ?? [])].sort(this.byName);
      const members = this.nodes.nodes
        .map((_, index) => index)
        .filter(
          (index) => this.nodes.nodes[index]?.group === name && this.nodeMatches(index, needle)
        )
        .sort((a, b) => this.byKindAndName(a, b, kindOrder));
      if (functions.length === 0 && members.length === 0) continue;
      this.reviewGroupCounts.set(group, functions.length + members.length);
      rows.push(FunctionRow.reviewGroup(group));
      if (!searching && !this.openReviewGroups.has(name)) continue;
      rows.push(...members.map(FunctionRow.node));
      rows.push(...functions.map((index) => FunctionRow.function(index, 1)));
    }
    // A module the review did not divide is one group: its types, constants, variables and
    // functions head the list with no heading of their own, the stubs and the library after them.
    if (this.nodes.groups.length === 0) rows.push(...this.oneGroupRows(other, needle, kindOrder));
    // What no group holds follows the groups; the stubs come after it, and the library
    // functions, which are not the module's own work, close the list.
    if (this.nodes.groups.length > 0) {
      rows.push(...this.otherRows(other, needle, searching, kindOrder));
    }
    const stubs = matching.filter((index) => this.group(index) === "stub").sort(this.byName);
    if (stubs.length > 0) {
      this.groupCounts.set("stub", stubs.length);
      rows.push(FunctionRow.group("stub"));
      if (!this.collapsedGroups.has("stub")) {
        rows.push(...stubs.map((index) => FunctionRow.function(index, 1)));
      }
    }
    rows.push(
      ...this.libraryRows(
        matching.filter((index) => this.group(index) === "library"),
        needle
      )
    );
    return rows;
  }

  /**
   * Shared Libraries: each library the module uses, its types first, then its functions
   * (TOOL_CONTRACTS §16.1 L4); a library with none the search finds is not shown. The other
   * orders list the functions where they stand in the code, and only the types here.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.libraryRows
   */
  private libraryRows(functions: number[], needle: string): FunctionRow[] {
    const types = this.nodes.nodes
      .map((_, index) => index)
      .filter(
        (index) => this.nodes.nodes[index]?.library !== undefined && this.nodeMatches(index, needle)
      )
      .sort((a, b) => this.byKindAndName(a, b, ["type", "constant"]));
    // A held type no agent named the library of stands in Shared Libraries itself, above the named
    // ones (§16.1 L4).
    const unnamed = this.nodes.nodes
      .map((_, index) => index)
      .filter((index) => {
        const node = this.nodes.nodes[index];
        return (
          node?.library === undefined &&
          node?.unnamedLibrary === true &&
          this.nodeMatches(index, needle)
        );
      })
      .sort((a, b) => this.byKindAndName(a, b, ["type", "constant"]));
    if (types.length === 0 && unnamed.length === 0 && functions.length === 0) return [];
    this.groupCounts.set("library", types.length + unnamed.length + functions.length);
    const rows: FunctionRow[] = [FunctionRow.group("library")];
    if (this.collapsedGroups.has("library") && needle === "") return rows;
    rows.push(...unnamed.map(FunctionRow.node));
    const sections = new Set<LibrarySection>();
    for (const index of functions) {
      const section = this.librarySection(index);
      if (section !== undefined) sections.add(section);
    }
    for (const index of types) sections.add(this.nodes.nodes[index]?.library ?? "");
    for (const section of [...sections].sort(LibrarySection.ordered)) {
      const own = types.filter((index) => this.nodes.nodes[index]?.library === section);
      const calls = functions
        .filter((index) => this.librarySection(index) === section)
        .sort(this.byName);
      this.sectionCounts.set(section, own.length + calls.length);
      rows.push(FunctionRow.section(section));
      if (this.collapsedSections.has(section) && needle === "") continue;
      rows.push(...own.map(FunctionRow.node));
      rows.push(...calls.map((index) => FunctionRow.function(index, 2)));
    }
    return rows;
  }

  /**
   * The row of the heading `row` stands under: a library's for its types and functions, Shared
   * Libraries' for a library and for a type with no library named; undefined for a row under no
   * heading. A library and a node are set in alike, so a library's row is known by what it is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.headingRow
   */
  headingRow(row: number): number | undefined {
    const item = this.functionRow(row);
    if (item === undefined || FunctionRow.level(item) === 0) return undefined;
    let above: number | undefined;
    for (let index = row - 1; index >= 0; index--) {
      const other = this.functionRow(index);
      if (other === undefined || other.kind === "node") continue;
      if (
        FunctionRow.level(other) < FunctionRow.level(item) ||
        (other.kind === "section" && item.kind !== "section")
      ) {
        above = index;
        break;
      }
    }
    const heading = above === undefined ? undefined : this.functionRow(above);
    if (above === undefined || heading === undefined || !FunctionRow.isHeading(heading)) {
      return undefined;
    }
    // A module with no groups lists its own nodes under no heading, after the peripherals'
    // (`oneGroupRows`).
    if (
      heading.kind === "nodeKind" &&
      item.kind === "node" &&
      this.nodes.nodes[item.index]?.kind !== heading.nodeKind
    ) {
      return undefined;
    }
    return above;
  }

  /**
   * Whether a node is a library's — its library named or not yet — and so listed in Shared
   * Libraries, never among the module's own (§16.1 L4).
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isSharedLibraryNode
   */
  isSharedLibraryNode(index: number): boolean {
    const node = this.nodes.nodes[index];
    return node !== undefined && (node.library !== undefined || node.unnamedLibrary === true);
  }

  /** Nodes by their kinds' order, then by name as the functions read. */
  private byKindAndName(a: number, b: number, kindOrder: readonly CodeNodeKind[]): number {
    const left = this.nodes.nodes[a];
    const right = this.nodes.nodes[b];
    if (left === undefined || right === undefined) return 0;
    const l = Math.max(0, kindOrder.indexOf(left.kind));
    const r = Math.max(0, kindOrder.indexOf(right.kind));
    if (l !== r) return l - r;
    return standardCompare(left.name, right.name);
  }

  private oneGroupRows(
    functions: number[],
    needle: string,
    kindOrder: readonly CodeNodeKind[]
  ): FunctionRow[] {
    const members = this.nodes.nodes
      .map((_, index) => index)
      .filter(
        (index) =>
          this.nodes.nodes[index]?.kind !== "peripheral" &&
          !this.isSharedLibraryNode(index) &&
          this.nodeMatches(index, needle)
      )
      .sort((a, b) => this.byKindAndName(a, b, kindOrder));
    return [
      ...members.map(FunctionRow.node),
      ...[...functions].sort(this.byName).map((index) => FunctionRow.function(index, 0)),
    ];
  }

  /**
   * Whether the grouped order lists the module as one group, under no heading: the review made
   * none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.listsOneGroup
   */
  get listsOneGroup(): boolean {
    return this.functionOrder === "groups" && this.nodes.groups.length === 0;
  }

  private otherRows(
    functions: number[],
    needle: string,
    searching: boolean,
    kindOrder: readonly CodeNodeKind[]
  ): FunctionRow[] {
    const members = this.nodes.nodes
      .map((_, index) => index)
      .filter((index) => {
        const node = this.nodes.nodes[index];
        return (
          node !== undefined &&
          node.group === undefined &&
          !this.isSharedLibraryNode(index) &&
          node.kind !== "peripheral" &&
          this.nodeMatches(index, needle)
        );
      })
      .sort((a, b) => this.byKindAndName(a, b, kindOrder));
    const count = members.length + functions.length;
    if (count === 0) return [];
    this.otherCount = count;
    if (!searching && this.otherCollapsed) return [FunctionRow.other];
    return [
      FunctionRow.other,
      ...members.map(FunctionRow.node),
      ...[...functions].sort(this.byName).map((index) => FunctionRow.function(index, 1)),
    ];
  }

  /**
   * Whose library a library function is; undefined for a function at any other level.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.librarySection
   */
  librarySection(index: number): LibrarySection | undefined {
    const fn = this.model.functions[index];
    if (fn?.reviewLevel !== "library") return undefined;
    return fn.libraryKind ?? LibrarySection.unrecorded;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isSectionExpanded */
  isSectionExpanded(section: LibrarySection): boolean {
    return !this.collapsedSections.has(section);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.toggleSectionExpanded */
  toggleSectionExpanded(section: LibrarySection): void {
    if (this.collapsedSections.has(section)) this.collapsedSections.delete(section);
    else this.collapsedSections.add(section);
    this.refilter();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isReviewGroupExpanded */
  isReviewGroupExpanded(group: number): boolean {
    const found = this.nodes.groups[group];
    return found !== undefined && this.openReviewGroups.has(found.name);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.toggleReviewGroupExpanded */
  toggleReviewGroupExpanded(group: number): void {
    const found = this.nodes.groups[group];
    if (found === undefined) return;
    if (this.openReviewGroups.has(found.name)) this.openReviewGroups.delete(found.name);
    else this.openReviewGroups.add(found.name);
    this.refilter();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isOtherExpanded */
  get isOtherExpanded(): boolean {
    return !this.otherCollapsed;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.toggleOtherExpanded */
  toggleOtherExpanded(): void {
    this.otherCollapsed = !this.otherCollapsed;
    this.refilter();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isGroupExpanded */
  isGroupExpanded(group: FunctionGroup): boolean {
    return !this.collapsedGroups.has(group);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.toggleGroupExpanded */
  toggleGroupExpanded(group: FunctionGroup): void {
    if (this.collapsedGroups.has(group)) this.collapsedGroups.delete(group);
    else this.collapsedGroups.add(group);
    this.refilter();
  }

  /** The navigator's alphabetical order: by name, case aside; one name keeps the artifact's order. */
  private readonly byName = (left: number, right: number): number => {
    const order = caseInsensitiveCompare(
      this.model.functions[left]?.name ?? "",
      this.model.functions[right]?.name ?? ""
    );
    return order === 0 ? left - right : order;
  };

  /**
   * The review group a function belongs to, in any order of the list; an artifact from before v7
   * is shown as unrecorded rather than guessed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.group
   */
  group(index: number): FunctionGroup {
    switch (this.model.functions[index]?.reviewLevel) {
      case "full":
        return "full";
      case "partial":
        return "partial";
      case "decompiled":
        return "decompiled";
      case "library":
        return "library";
      case "no_body":
        return "noBody";
      case "stub":
        return "stub";
      default:
        return "unknown";
    }
  }

  /**
   * How many functions the heading at `row` covers, open or closed; undefined when the row is
   * not a heading.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.groupCount
   */
  groupCount(row: number): number | undefined {
    const at = this.functionRow(row);
    switch (at?.kind) {
      case "group":
        return this.groupCounts.get(at.group);
      case "section":
        return this.sectionCounts.get(at.section);
      case "nodeKind":
        return this.kindCounts.get(at.nodeKind);
      case "reviewGroup":
        return this.reviewGroupCounts.get(at.index);
      case "other":
        return this.otherCount;
      default:
        return undefined;
    }
  }

  /**
   * How many places a look at the tree may visit on its way to the selected function, how many
   * ways down to it are listed, and how many of the calls under it open by themselves.
   */
  private static readonly callPathVisits = 50_000;
  private static readonly callPathRows = 2_000;
  private static readonly callTreeRows = 1_000;

  /**
   * The call tree around the selected function, as rows: every way down to it from the tops of
   * the trees, all of it open, and under it the tree of what it calls. A search shows what it
   * matches as one alphabetical list.
   */
  private callRows(matching: number[], searching: boolean): FunctionRow[] {
    if (this.model.functions.length === 0) return [];
    if (searching) {
      return [...matching].sort(this.byName).map((index) => FunctionRow.function(index, 0));
    }
    const focus = this.function;
    if (focus === undefined) return this.callRoots().map((index) => FunctionRow.function(index, 0));
    const known = new Map(this.knownCalls);
    const callsOf = (index: number): number[] => {
      const held = known.get(index);
      if (held !== undefined) return held;
      const found = this.calls(index);
      known.set(index, found);
      return found;
    };
    const isRecursive = (path: readonly number[]) =>
      path.length > 0 && path.slice(0, -1).includes(path[path.length - 1] as number);

    let ways: number[][];
    let cut: boolean;
    if (this.knownWays !== undefined && this.knownWays.focus === focus) {
      ({ ways, cut } = this.knownWays);
    } else {
      ({ ways, cut } = this.callWays(focus, callsOf));
      this.knownWays = { focus, ways, cut };
    }
    const kept = this.selectedCallPath;
    const keptKey = kept === undefined ? undefined : pathKey(kept);
    const home =
      kept !== undefined &&
      kept[kept.length - 1] === focus &&
      ways.some((way) => pathKey(way) === keptKey)
        ? kept
        : ways.find((way) => way[way.length - 1] === focus);
    this.selectedCallPath = home;

    // The calls under the selected function open nearest first, as far as the list has room.
    const open = new Set<string>();
    if (home !== undefined) {
      const waiting: number[][] = [home];
      let next = 0;
      let room = CodeReaderState.callTreeRows;
      while (next < waiting.length) {
        const path = waiting[next] as number[];
        next += 1;
        if (isRecursive(path) || this.closedCalls.has(pathKey(path))) continue;
        const last = path[path.length - 1] as number;
        const calls = callsOf(last);
        if (calls.length === 0 || calls.length > room) continue;
        room -= calls.length;
        open.add(pathKey(path));
        for (const callee of calls) waiting.push([...path, callee]);
      }
    }

    const rows: FunctionRow[] = [];
    const paths: number[][] = [];
    const shownOpen = new Set<string>();
    const add = (path: number[]) => {
      const index = path[path.length - 1];
      if (index === undefined) return;
      rows.push(FunctionRow.function(index, path.length - 1));
      paths.push(path);
    };
    const addCalls = (path: number[]) => {
      const last = path[path.length - 1];
      const key = pathKey(path);
      if (
        last === undefined ||
        isRecursive(path) ||
        this.closedCalls.has(key) ||
        !(open.has(key) || this.openCalls.has(key))
      ) {
        return;
      }
      const calls = callsOf(last);
      if (calls.length === 0) return;
      shownOpen.add(key);
      for (const callee of calls) {
        add([...path, callee]);
        addCalls([...path, callee]);
      }
    };
    let folded: number[] | undefined;
    for (const way of ways) {
      if (this.showsOnlyOpenWay && !(home !== undefined && startsWith(home, way))) continue;
      if (folded !== undefined && startsWith(way, folded)) continue;
      folded = undefined;
      add(way);
      if (way[way.length - 1] === focus) {
        addCalls(way);
      } else if (this.closedCalls.has(pathKey(way))) {
        folded = way;
      } else {
        shownOpen.add(pathKey(way));
      }
    }
    this.knownCalls = known;
    this.shownOpenCalls = shownOpen;
    this.callPaths = paths;
    if (cut && !this.showsOnlyOpenWay) rows.push(FunctionRow.callsCut);
    return rows;
  }

  /**
   * Every way down to `focus` from the tops of the trees, a place before the places under it, and
   * whether the walk stopped before it had them all.
   */
  private callWays(
    focus: number,
    callsOf: (index: number) => number[]
  ): { ways: number[][]; cut: boolean } {
    const callersOf = new Map<number, number[]>();
    this.model.functions.forEach((_, index) => {
      for (const callee of callsOf(index)) {
        const list = callersOf.get(callee) ?? [];
        list.push(index);
        callersOf.set(callee, list);
      }
    });
    const leading = new Set<number>();
    const waiting = [focus];
    for (let index = waiting.pop(); index !== undefined; index = waiting.pop()) {
      if (leading.has(index)) continue;
      leading.add(index);
      waiting.push(...(callersOf.get(index) ?? []));
    }

    const ways: number[][] = [];
    const onWay = new Set<number>();
    let visits = 0;
    let cut = false;
    const walk = (path: number[]): boolean => {
      const index = path[path.length - 1];
      if (index === undefined) return false;
      visits += 1;
      if (visits > CodeReaderState.callPathVisits) {
        cut = true;
        return false;
      }
      const start = ways.length;
      ways.push(path);
      if (index === focus) return true;
      onWay.add(index);
      let arrives = false;
      for (const callee of callsOf(index)) {
        if (!leading.has(callee) || onWay.has(callee)) continue;
        if (ways.length >= CodeReaderState.callPathRows) {
          cut = true;
          break;
        }
        if (walk([...path, callee])) arrives = true;
      }
      onWay.delete(index);
      // Every way on from here came back to a function already passed.
      if (!arrives) ways.splice(start);
      return arrives;
    };
    for (const root of this.callRoots()) if (leading.has(root)) walk([root]);
    return { ways, cut };
  }

  /** The functions a function calls, each once, alphabetically. */
  private calls(index: number): number[] {
    const found = new Set<number>();
    for (const callee of this.model.functions[index]?.callees ?? []) {
      const at = this.model.functionAt(callee);
      if (at !== undefined) found.add(at);
    }
    return [...found].sort(this.byName);
  }

  /**
   * The tops of the trees: the image's entry, then the functions nothing calls, then the first of
   * each circle no root reaches, each set alphabetically.
   */
  private callRoots(): number[] {
    const functions = this.model.functions;
    const roots = functions
      .map((_, index) => index)
      .filter((index) => functions[index]?.callers.length === 0)
      .sort(this.byName);
    // The image's entry first, where the headers or the name place it.
    const entry = this.entryFunction();
    if (entry !== undefined) {
      const at = roots.indexOf(entry);
      if (at >= 0) roots.splice(at, 1);
      roots.unshift(entry);
    }
    const reached = new Set<number>();
    const reach = (start: number) => {
      const waiting = [start];
      for (let index = waiting.pop(); index !== undefined; index = waiting.pop()) {
        if (reached.has(index)) continue;
        reached.add(index);
        for (const callee of functions[index]?.callees ?? []) {
          const at = this.model.functionAt(callee);
          if (at !== undefined) waiting.push(at);
        }
      }
    };
    roots.forEach(reach);
    const byName = functions.map((_, index) => index).sort(this.byName);
    for (const index of byName) {
      if (reached.has(index)) continue;
      roots.push(index);
      reach(index);
    }
    return roots;
  }

  /**
   * The place a row of the call tree stands for; undefined in any other layout.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.callPath
   */
  callPath(row: number): number[] | undefined {
    const path = this.callPaths[row];
    return path === undefined || path.length === 0 ? undefined : path;
  }

  /**
   * The row of a place, when the tree shows it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.row
   */
  rowOfCallPath(path: readonly number[]): number | undefined {
    return this.callRowByPath.get(pathKey(path));
  }

  /**
   * Keeps the call tree to the way down to the place being read, or shows every way again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.showOnlyOpenWay
   */
  showOnlyOpenWay(only: boolean): void {
    if (this.showsOnlyOpenWay === only) return;
    this.showsOnlyOpenWay = only;
    if (this.functionOrder === "calls" && this.searchText === "") this.layOutFunctions([], false);
  }

  /**
   * Whether the row is the place the selected function's calls open at.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isOpenPlace
   */
  isOpenPlace(row: number): boolean {
    const path = this.callPath(row);
    return (
      path !== undefined &&
      this.selectedCallPath !== undefined &&
      pathKey(path) === pathKey(this.selectedCallPath)
    );
  }

  /**
   * Whether the row lies on the way down to the place the selected function's calls open at.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isOnChosenWay
   */
  isOnChosenWay(row: number): boolean {
    const path = this.callPath(row);
    const chosen = this.selectedCallPath;
    if (path === undefined || chosen === undefined || path.length > chosen.length) return false;
    return startsWith(chosen, path);
  }

  /**
   * Whether this place gives calls to open. A function already on the way down is a recursive
   * call: its row says so and goes no deeper.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.hasCalls
   */
  hasCalls(path: readonly number[]): boolean {
    const index = path[path.length - 1];
    if (index === undefined || this.isRecursiveCall(path)) return false;
    return this.calls(index).length > 0;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isRecursiveCall */
  isRecursiveCall(path: readonly number[]): boolean {
    const index = path[path.length - 1];
    if (index === undefined) return false;
    return path.slice(0, -1).includes(index);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.isExpanded */
  isExpanded(path: readonly number[]): boolean {
    return this.shownOpenCalls.has(pathKey(path));
  }

  /**
   * Opens or closes one place. The same function under another caller stays as it is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.toggleExpanded
   */
  toggleExpanded(path: readonly number[]): void {
    if (!this.hasCalls(path)) return;
    const key = pathKey(path);
    if (this.shownOpenCalls.has(key)) {
      this.closedCalls.add(key);
      this.openCalls.delete(key);
    } else {
      this.closedCalls.delete(key);
      this.openCalls.set(key, [...path]);
    }
    this.refilter();
  }

  /**
   * The reader chose the function at this row: that is the place its selection stays at, and its
   * calls open under.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.chooseCallPlace
   */
  chooseCallPlace(row: number): void {
    const path = this.callPath(row);
    if (path === undefined) return;
    if (this.selectedCallPath !== undefined && pathKey(path) === pathKey(this.selectedCallPath)) {
      return;
    }
    const fn = this.function;
    if (path[path.length - 1] !== fn || fn === undefined) {
      this.selectedCallPath = path;
      return;
    }
    // Where a circle closes is not a place of its own to read from.
    if (this.isRecursiveCall(path)) return;
    this.selectedCallPath = path;
    // Its calls open here and close at its other places.
    const key = pathKey(path);
    for (const [placeKey, place] of [...this.openCalls]) {
      const at = place.indexOf(fn);
      if (at >= 0 && pathKey(place.slice(0, at + 1)) !== key) this.openCalls.delete(placeKey);
    }
    this.closedCalls.delete(key);
    if (this.searchText === "") this.layOutFunctions([], false);
  }

  /**
   * The places open now by the functions' entries, which outlive a revision.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.openCallEntries
   */
  get openCallEntries(): CodeAddress[][] {
    return [...this.openCalls.values()].map((path) =>
      path.map((index) => this.model.functions[index]?.entry ?? new CodeAddress(0n))
    );
  }

  /**
   * Opens the places a pane before this one had open; a function no longer here takes its place
   * with it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.openCallPlaces
   */
  openCallPlaces(places: readonly (readonly CodeAddress[])[]): void {
    for (const place of places) {
      const path: number[] = [];
      for (const entry of place) {
        const at = this.model.functionAt(entry);
        if (at !== undefined) path.push(at);
      }
      if (path.length === place.length) this.openCalls.set(pathKey(path), path);
    }
    this.refilter();
  }

  /**
   * The module's entry: the function at the image's entry point when the module's headers are
   * known, or else the one Ghidra named `entry`.
   */
  private entryFunction(): number | undefined {
    const layout = this.model.layout;
    if (layout !== undefined) {
      const base = this.artifact.program?.imageBase?.value ?? layout.imageBase;
      const wrap = (value: bigint) => BigInt.asUintN(64, value);
      const candidates = [wrap(base + BigInt(layout.entryPoint))];
      // A TE image's entry point is counted from the image base the loader takes the stripped
      // header off.
      if (layout.format === "te") candidates.push(wrap(base + BigInt(layout.entryPoint) - 40n));
      for (const address of candidates) {
        const index = this.model.functionAt(new CodeAddress(address));
        if (index !== undefined) return index;
      }
    }
    // An EC image starts with its vectors: the word at 0 jumps to the reset code, which the EC
    // pass names `ResetEntry`.
    const names = layout?.format === "flat" ? ["ResetEntry", "entry"] : ["entry"];
    for (const name of names) {
      const index = this.model.functions.findIndex(
        (fn) => caseInsensitiveCompare(fn.name, name) === 0
      );
      if (index >= 0) return index;
    }
    return undefined;
  }

  /**
   * Makes Functions the list in front, with the search cleared when it hides `index`. Returns
   * whether the navigator changed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.reveal
   */
  reveal(index: number): boolean {
    if (this.model.functions[index] === undefined) return false;
    let changed = this.showList("functions");
    if (this.rowOfFunction(index) === undefined) {
      if (this.searchText !== "") {
        this.search("");
        changed = true;
      }
      const grouped = this.functionOrder === "groups";
      if (grouped && this.collapsedGroups.has(this.group(index))) {
        this.collapsedGroups.delete(this.group(index));
        this.refilter();
        changed = true;
      }
      const group = this.reviewGroup(index);
      const groupName = group === undefined ? undefined : this.nodes.groups[group]?.name;
      if (grouped && groupName !== undefined && !this.openReviewGroups.has(groupName)) {
        this.openReviewGroups.add(groupName);
        this.refilter();
        changed = true;
      }
      if (
        grouped &&
        this.nodes.groups.length > 0 &&
        this.otherCollapsed &&
        this.reviewGroup(index) === undefined &&
        this.group(index) !== "library" &&
        this.group(index) !== "stub"
      ) {
        this.otherCollapsed = false;
        this.refilter();
        changed = true;
      }
      const section = this.librarySection(index);
      if (grouped && section !== undefined && this.collapsedSections.has(section)) {
        this.collapsedSections.delete(section);
        this.refilter();
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Takes in functions' code read after the model was made.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.load
   */
  load(functions: readonly CodeFunction[]): void {
    this.model.load(functions);
    this.contentID = ++contentIDs;
    if (this.function !== undefined && this.line === undefined) {
      this.line = this.model.linesOfFunction(this.function)[0]?.global;
    }
    // A search looks through the instructions, which are here now.
    if (this.searchText !== "") this.refilter();
  }

  // MARK: - Selection

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.selectedFunction */
  get selectedFunction(): CodeFunction | undefined {
    return this.function === undefined ? undefined : this.model.functions[this.function];
  }

  /**
   * The selected function's instructions — the listing shows one function, the way C does.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.lines
   */
  get lines(): readonly CodeModelLine[] {
    return this.function === undefined ? [] : this.model.linesOfFunction(this.function);
  }

  /**
   * The listing row of an instruction, when it is in the selected function.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.row
   */
  rowOfLine(line: number): number | undefined {
    const lines = this.lines;
    const first = lines[0]?.global;
    if (first === undefined || line < first || line >= first + lines.length) return undefined;
    return line - first;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.selectedRow */
  get selectedRow(): number | undefined {
    return this.line === undefined ? undefined : this.rowOfLine(this.line);
  }

  /**
   * Selects a function and its first instruction.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.selectFunction
   */
  selectFunction(index: number): void {
    if (this.model.functions[index] === undefined) return;
    const moved = this.function !== index;
    this.function = index;
    this.node = undefined;
    this.line = this.model.linesOfFunction(index)[0]?.global;
    if (moved) this.layOutCallsAroundSelection();
  }

  /**
   * Selects an instruction, and the function that holds it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.selectLine
   */
  selectLine(global: number): void {
    const line = this.model.lines[global];
    if (line === undefined) return;
    const moved = this.function !== line.function;
    this.node = undefined;
    this.function = line.function;
    this.line = global;
    if (moved) this.layOutCallsAroundSelection();
  }

  /**
   * The call tree stands around the selected function: another selection lays it out anew, every
   * way down to it open whatever was folded before.
   */
  private layOutCallsAroundSelection(): void {
    if (this.functionOrder !== "calls") return;
    this.openCalls = new Map();
    this.closedCalls = new Set();
    if (this.searchText === "") this.layOutFunctions([], false);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeReaderState.swift#CodeReaderState.selectedLine */
  get selectedLine(): CodeModelLine | undefined {
    return this.line === undefined ? undefined : this.model.lines[this.line];
  }
}
