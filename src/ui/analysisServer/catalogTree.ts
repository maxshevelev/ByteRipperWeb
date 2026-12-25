import {
  type CatalogBoard,
  type CatalogCounts,
  type CatalogFirmware,
  type CatalogModule,
  type CatalogOverview,
  catalogTotal,
  isECFirmware,
} from "@/core/codeAnalysis/catalogClient";
import type { CatalogFailure } from "@/core/codeAnalysis/codeAnalysisShell";
import { L } from "@/core/localization/localization";
import { CodeNavigatorLook, type NavigatorMarkSpec } from "@/ui/code/codeNavigatorMarks";

/**
 * What a row of the catalogue's tree is.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.Kind
 */
export type CatalogNodeKind =
  | { readonly kind: "board"; readonly board: CatalogBoard }
  | { readonly kind: "firmware"; readonly firmware: CatalogFirmware }
  | { readonly kind: "unknown"; readonly counts: CatalogCounts }
  | { readonly kind: "module"; readonly module: CatalogModule }
  /** Under a branch being read, or one that could not be: why. */
  | { readonly kind: "placeholder"; readonly failure: CatalogFailure | undefined };

/**
 * A row of the catalogue's tree.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode
 */
export class CatalogTreeNode {
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.kind */
  readonly kind: CatalogNodeKind;
  /**
   * Undefined until read: a firmware's modules, read when it is opened.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.children
   */
  children: readonly CatalogTreeNode[] | undefined;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.isLoading */
  isLoading = false;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.loadingChild */
  loadingChild: CatalogTreeNode | undefined;

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.init */
  constructor(kind: CatalogNodeKind) {
    this.kind = kind;
    if (kind.kind === "board") {
      this.children = kind.board.firmware.map(
        (firmware) => new CatalogTreeNode({ kind: "firmware", firmware })
      );
    }
  }

  /** The rows of a firmware's modules, or of "Unknown"'s. */
  static modules(modules: readonly CatalogModule[]): CatalogTreeNode[] {
    return modules.map((module) => new CatalogTreeNode({ kind: "module", module }));
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.shownChildren */
  get shownChildren(): readonly CatalogTreeNode[] {
    return this.loadingChild === undefined ? (this.children ?? []) : [this.loadingChild];
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.isContainer */
  get isContainer(): boolean {
    return this.containerID !== undefined;
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.loadsModules */
  get loadsModules(): boolean {
    return this.kind.kind === "firmware" || this.kind.kind === "unknown";
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.isPlaceholder */
  get isPlaceholder(): boolean {
    return this.kind.kind === "placeholder";
  }

  /**
   * What a reload finds the node by, to open it again.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.containerID
   */
  get containerID(): string | undefined {
    switch (this.kind.kind) {
      case "board":
        return `board:${this.kind.board.id}`;
      case "firmware":
        return `firmware:${this.kind.firmware.id}`;
      case "unknown":
        return "unknown";
      default:
        return undefined;
    }
  }

  /**
   * The row's mark, as the code navigator draws a heading's.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.mark
   */
  get mark(): NavigatorMarkSpec | undefined {
    switch (this.kind.kind) {
      case "board":
        return CodeNavigatorLook.board;
      case "firmware":
        return CodeNavigatorLook.firmware(isECFirmware(this.kind.firmware));
      case "unknown":
        return CodeNavigatorLook.unknown;
      default:
        return undefined;
    }
  }

  /**
   * The name as the row reads it, without the count: what Copy Name gives.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.name
   */
  get name(): string {
    const kind = this.kind;
    switch (kind.kind) {
      case "board":
        return kind.board.title;
      case "firmware":
        return firmwareName(kind.firmware);
      case "unknown":
        return L("Unknown");
      case "module":
        return kind.module.name === "" ? kind.module.module : kind.module.name;
      default:
        return kind.failure === undefined
          ? L("Reading the modules…")
          : catalogFailureText(kind.failure);
    }
  }

  /**
   * The name as the row is drawn: a firmware's and Unknown's with how many modules it holds.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.title
   */
  get title(): string {
    const kind = this.kind;
    if (kind.kind === "firmware") return `${this.name} (${catalogTotal(kind.firmware.counts)})`;
    if (kind.kind === "unknown") return `${this.name} (${catalogTotal(kind.counts)})`;
    return this.name;
  }

  /**
   * The row's tooltip: a module's is its SHA-256.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.detail
   */
  get detail(): string | undefined {
    const kind = this.kind;
    switch (kind.kind) {
      case "firmware": {
        const { counts, chip } = kind.firmware;
        const modules = L(
          "Modules: %1$@ fully reviewed, %2$@ partly reviewed, %3$@ with Ghidra's analysis only",
          counts.complete,
          counts.partial,
          counts.mechanical
        );
        return chip === undefined ? modules : `${L("Chip: %1$@", chip)}\n${modules}`;
      }
      case "unknown":
        return L("Published modules not yet tied to a board");
      case "module":
        return kind.module.module;
      default:
        return undefined;
    }
  }
}

/**
 * A firmware's name as the tree gives it, without the count.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.firmwareName
 */
export function firmwareName(firmware: CatalogFirmware): string {
  const isEC = isECFirmware(firmware);
  if (firmware.version === undefined) return instanceName(firmware.instance, isEC);
  return isEC ? L("EC %1$@", firmware.version) : firmware.version;
}

/**
 * The server names a firmware with no version in English; the tree says it in the reader's
 * language.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.instanceName
 */
export function instanceName(instance: string | undefined, isEC: boolean): string {
  switch (instance) {
    case "BIOS dump":
      return L("BIOS dump");
    case "EC dump":
      return L("EC dump");
    case "Not identified":
      return L("Not identified");
    case undefined:
      return isEC ? L("EC dump") : L("BIOS dump");
    default:
      return instance;
  }
}

/**
 * Why the catalogue could not be read, in the reader's language.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.failure
 */
export function catalogFailureText(failure: CatalogFailure): string {
  switch (failure.kind) {
    case "otherVersion":
      return failure.serverIsNewer
        ? L(
            "The analysis server keeps a newer catalogue than this version of ByteRipper reads. Update ByteRipper to see it."
          )
        : L(
            "The analysis server keeps an older catalogue than this version of ByteRipper reads. Update the server to see it."
          );
    case "noCatalogue":
      return L(
        "This analysis server keeps no catalogue: it is older than this version of ByteRipper. Update the server to see it."
      );
    case "gone":
      return L("This firmware is no longer in the catalogue.");
    case "other":
      return L("The catalogue could not be read: %1$@", failure.message);
  }
}

/** The tree's roots: the boards, and "Unknown" only while it holds a module. */
export function catalogRoots(overview: CatalogOverview): CatalogTreeNode[] {
  const boards = overview.boards.map((board) => new CatalogTreeNode({ kind: "board", board }));
  return catalogTotal(overview.unknown) > 0
    ? [...boards, new CatalogTreeNode({ kind: "unknown", counts: overview.unknown })]
    : boards;
}

/** A row on screen: its node, how deep it stands, and the branch it stands in. */
export interface CatalogRow {
  /** What names the row across a reload (`choiceKey`). */
  readonly key: string;
  readonly node: CatalogTreeNode;
  readonly depth: number;
  /** The row it stands under. */
  readonly parent: string | undefined;
  readonly open: boolean;
}

/**
 * The rows the tree shows, the branches of `open` open. A row's key names it across a reload: a
 * board's, a firmware's or Unknown's id, or a module's SHA-256, after the key of the branch it
 * stands in.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.choiceKey
 * @upstream-differs a firmware's key names its board too, so that one listed under two boards is
 * two rows, each opened by itself; upstream's outline tells the two apart by identity
 */
export function catalogRows(
  roots: readonly CatalogTreeNode[],
  open: ReadonlySet<string>
): CatalogRow[] {
  const rows: CatalogRow[] = [];
  const walk = (nodes: readonly CatalogTreeNode[], depth: number, parent: string | undefined) => {
    const seen = new Map<string, number>();
    for (const node of nodes) {
      const id =
        node.containerID ??
        (node.kind.kind === "module" ? node.kind.module.module : node.kind.kind);
      const before = seen.get(id) ?? 0;
      seen.set(id, before + 1);
      const key = `${parent === undefined ? "" : `${parent}/`}${id}${before === 0 ? "" : `#${before}`}`;
      const isOpen = node.isContainer && open.has(key);
      rows.push({ key, node, depth, parent, open: isOpen });
      if (isOpen) walk(node.shownChildren, depth + 1, key);
    }
  };
  walk(roots, 0, undefined);
  return rows;
}
