import {
  type CatalogBoard,
  type CatalogCounts,
  type CatalogDevice,
  type CatalogFirmware,
  type CatalogModule,
  type CatalogOverview,
  catalogTotal,
  isECFirmware,
  isECModule,
} from "@/core/codeAnalysis/catalogClient";
import type { CatalogFailure, CatalogModuleFailure } from "@/core/codeAnalysis/codeAnalysisShell";
import { L } from "@/core/localization/localization";
import { type CodeReadiness, codeReadinessOf, codeReadinessWords } from "@/tools/toolRowMarks";
import { CodeNavigatorLook, type NavigatorMarkSpec } from "@/ui/code/codeNavigatorMarks";
import { spelledKey } from "@/ui/code/navigatorKey";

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

  /**
   * What the node says, to tell whether one chosen before a swap and after it says the same.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.signature
   */
  get signature(): string {
    return JSON.stringify(this.kind);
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
 * Why a module of the catalogue does not open with its code, in the reader's language.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.Failure.message
 */
export function catalogModuleWords(failure: CatalogModuleFailure): string {
  switch (failure.kind) {
    case "noAnalysis":
      return L("The store holds no analysis of this module.");
    case "noBytes":
      return L(
        "The analysis server keeps no bytes of this module. Open it from a dump that holds it."
      );
    case "unreadable":
      return L("The module's code could not be read: %1$@", failure.message);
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

/**
 * What a node's card shows.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.Content
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.Content.title
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.Content.mark
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.Content.fields
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.Content.sentence
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.Content.isModule
 */
export interface CatalogCardContent {
  readonly title: string;
  /**
   * The mark before the title: a branch's own, or a module's readiness.
   *
   * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.Content.Mark
   */
  readonly mark:
    | { readonly kind: "look"; readonly look: NavigatorMarkSpec }
    | { readonly kind: "readiness"; readonly readiness: CodeReadiness };
  readonly fields: readonly { readonly label: string; readonly value: string }[];
  /** A sentence under the fields: what a node with no fields of its own is. */
  readonly sentence?: string | undefined;
  /** A module's card: the button to its code, and its description. */
  readonly isModule?: boolean | undefined;
}

/**
 * The card's content for a node; `parent` is the node it stands under. Where a module is listed
 * and its description are read afterwards.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.card
 */
export function catalogCard(
  node: CatalogTreeNode,
  parent: CatalogTreeNode | undefined
): CatalogCardContent | undefined {
  const { kind } = node;
  switch (kind.kind) {
    case "board": {
      const { board } = kind;
      const devices = deviceNames(board.devices ?? []);
      return {
        title: board.title,
        mark: { kind: "look", look: CodeNavigatorLook.board },
        fields: [
          { label: L("Board"), value: board.board },
          ...(board.model === undefined ? [] : [{ label: L("Model"), value: board.model }]),
          ...(devices.length === 0 ? [] : [{ label: L("Devices"), value: lines(devices) }]),
          { label: L("Firmware"), value: lines(board.firmware.map(firmwareName)) },
        ],
      };
    }
    case "firmware": {
      const { firmware } = kind;
      const isEC = isECFirmware(firmware);
      return {
        title: firmwareName(firmware),
        mark: { kind: "look", look: CodeNavigatorLook.firmware(isEC) },
        fields: [
          ...(parent?.kind.kind === "board"
            ? [{ label: L("Board"), value: parent.kind.board.title }]
            : []),
          { label: L("Version"), value: firmware.version ?? L("Not known") },
          { label: L("Kind"), value: isEC ? L("EC firmware") : L("UEFI firmware") },
          ...(isEC ? [{ label: L("EC chip"), value: firmware.chip ?? L("Not known") }] : []),
          { label: L("Modules"), value: countLines(firmware.counts) },
        ],
      };
    }
    case "unknown":
      return {
        title: L("Unknown"),
        mark: { kind: "look", look: CodeNavigatorLook.unknown },
        fields: [{ label: L("Modules"), value: countLines(kind.counts) }],
        sentence: L(
          "Published modules the catalogue does not yet tie to a board. The analysis server's administrator ties a module to its board on the console's Catalogue page."
        ),
      };
    case "module": {
      const { module } = kind;
      const readiness = codeReadinessOf(module.readiness);
      return {
        title: node.name,
        mark: { kind: "readiness", readiness },
        fields: [
          { label: L("Review"), value: codeReadinessWords(readiness) },
          { label: L("Kind"), value: isECModule(module) ? L("EC image") : L("UEFI module") },
          ...(module.revision === undefined
            ? []
            : [{ label: L("Revision"), value: String(module.revision) }]),
          { label: "SHA-256", value: module.module },
        ],
        isModule: true,
      };
    }
    default:
      return undefined;
  }
}

/**
 * Where a module is listed, a line per firmware: the board, then the firmware's name.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.foundIn
 */
export function foundIn(ids: ReadonlySet<string>, roots: readonly CatalogTreeNode[]): string {
  const found = roots.flatMap(({ kind }) =>
    kind.kind === "board"
      ? kind.board.firmware
          .filter((firmware) => ids.has(firmware.id))
          .map((firmware) => `${kind.board.title} · ${firmwareName(firmware)}`)
      : []
  );
  return found.length === 0 ? L("No board yet") : found.join("\n");
}

/**
 * The devices a board was read from: maker and model, each once.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.deviceNames
 */
function deviceNames(devices: readonly CatalogDevice[]): string[] {
  const names = devices.map(({ vendor, model }) =>
    [vendor, model].filter((part) => part !== undefined).join(" ")
  );
  return [...new Set(names)].filter((name) => name !== "");
}

/**
 * A list, a line each, the first ten and how many more: a card has no scroller of its own.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.lines
 */
function lines(items: readonly string[]): string {
  if (items.length <= 10) return items.join("\n");
  return [...items.slice(0, 10), L("and %1$@ more", items.length - 10)].join("\n");
}

/**
 * How far a set of modules is reviewed, a line per level.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.countLines
 */
function countLines(counts: CatalogCounts): string {
  return [
    L("%1$@ fully reviewed", counts.complete),
    L("%1$@ partly reviewed", counts.partial),
    L("%1$@ with Ghidra's analysis only", counts.mechanical),
  ].join("\n");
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
      // An id is the server's own text: spelled so that no id reads as a path of two.
      const own = `${spelledKey(id)}${before === 0 ? "" : `#${before}`}`;
      const key = parent === undefined ? own : `${parent}/${own}`;
      const isOpen = node.isContainer && open.has(key);
      rows.push({ key, node, depth, parent, open: isOpen });
      if (isOpen) walk(node.shownChildren, depth + 1, key);
    }
  };
  walk(roots, 0, undefined);
  return rows;
}
