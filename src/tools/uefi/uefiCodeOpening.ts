import type { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import type { AnalysisManifest } from "@/core/codeAnalysis/models";
import { LocalizedText } from "@/core/localization/localization";
import { ReadOnlyPartCodec } from "@/core/parts/partCodec";
import {
  type DependencyCondition,
  DependencyExpression,
  dependencyKind,
  operationName,
} from "@/firmware/uefi/dependencyExpression";
import { type EFIGUID, guidText } from "@/firmware/uefi/efiGuid";
import type { NodeID, UEFINode } from "@/firmware/uefi/uefiNode";
import { DependencyOutline, type DependencyOutlineCondition } from "@/tools/dependencyOutline";
import { type AgentTree, openEverything, reachable } from "@/tools/uefi/agent/uefiAgentTree";
import { type CandidateNode, UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import { type CodeScanIndex, nodeIDOf, UEFICodeScan } from "@/tools/uefi/uefiCodeScan";
import {
  codePartName,
  nodeOpen,
  type PartNamedNode,
  type ZonedNode,
} from "@/tools/uefi/uefiPresenter";

/**
 * Everything a Code panel is opened with, read and checked: the module's bytes, the analysis that
 * matches them, its artifact, and where the part links back to in the dump.
 *
 * One way to it for every route: **Open with Code** in the tree, the double click on an analysed
 * image, the EC image's (i), the module summary's (i) — and, as their stages come, an agent's
 * `open_code` (G143) and a double click on an annotation on code (G142). None of them needs the
 * UEFI panel to have scanned the tree first: the node's bytes are hashed here, and the index says
 * which analysis they have.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.partName
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.source
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.bytes
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.manifest
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.artifact
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.dependencies
 */
export interface UEFICodeOpening {
  readonly partName: string;
  /** Where the part links back to in the dump, half-open. */
  readonly source: readonly [number, number];
  /** The module's bytes: an EC image's are [0, extent) of the node's body. */
  readonly bytes: Uint8Array;
  readonly manifest: AnalysisManifest;
  readonly artifact: CodeArtifact;
  /**
   * The dependency expression of the FFS file holding the image, for the panel's Interfaces tab:
   * every route to a Code panel shows it, not only the tree's. Nothing where the image sits in no
   * file.
   */
  readonly dependencies?: DependencyOutline | undefined;
}

/**
 * What stopped an opening.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.Failure
 */
export type UEFICodeOpeningFailure =
  | "noAnalysis"
  | "unreadableBytes"
  | "changed"
  | "unreadableAnalysis";

/**
 * An opening that stopped, with what stopped it.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.Failure
 * @upstream-differs an `Error` carrying the case, where upstream's enum is the error
 */
export class UEFICodeOpeningError extends Error {
  readonly failure: UEFICodeOpeningFailure;

  constructor(failure: UEFICodeOpeningFailure) {
    super(failureText(failure).text);
    this.name = "UEFICodeOpeningError";
    this.failure = failure;
  }
}

/**
 * A failure in the words the panel shows.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.Failure.text
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFICodeOpening+Codec.swift#UEFICodeOpening.Failure.message
 */
export function failureText(failure: UEFICodeOpeningFailure): LocalizedText {
  switch (failure) {
    case "noAnalysis":
      return LocalizedText.of("There is no code analysis to open here.");
    case "unreadableBytes":
      return LocalizedText.of("Those bytes could not be read.");
    case "changed":
      return LocalizedText.of("The module changed after this analysis.");
    case "unreadableAnalysis":
      return LocalizedText.of("The code analysis could not be read.");
  }
}

/** A node of the tree as an opening reads it: a wire node has all of it. */
export type CodeOpeningNode = ZonedNode &
  CandidateNode &
  PartNamedNode & {
    readonly id: readonly number[];
    readonly space: readonly number[];
  };

/**
 * Reads node `node`'s module and the analysis stored for it.
 *
 * `preferred` is the analysis to open when it still matches the bytes — the one the tree's badge
 * was drawn from — at its recipe's latest revision; otherwise the newest the index has for them.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.prepare
 * The roots are the panel's — the tree as the UEFI panel holds it, every branch it has read — so
 * every route here goes through an open panel; the agent's `open_code` (G143), which has none, will
 * need them from the firmware worker.
 *
 * @upstream-differs the bytes are read through `read` — the firmware worker holds the tree — and the
 * artifact through `artifact`, the app's; the index is the one the page holds, never read again
 * here
 */
export async function prepareCodeOpening(options: {
  readonly node: CodeOpeningNode;
  /**
   * The tree's roots as the panel holds them, where the node's compressed section and module file
   * are found.
   */
  readonly roots: readonly CodeOpeningNode[];
  /** The bytes of `range` in the space `space` names; nothing when they cannot be read. */
  readonly read: (
    space: readonly number[],
    range: readonly [number, number]
  ) => Promise<Uint8Array | undefined>;
  readonly index: CodeAnalysisIndex;
  readonly artifact: (manifest: AnalysisManifest) => Promise<CodeArtifact>;
  readonly preferred?: AnalysisManifest | undefined;
  /** The GUID catalogue's name of a GUID, for the dependency expression. */
  readonly names?: ((guid: EFIGUID) => string | undefined) | undefined;
}): Promise<UEFICodeOpening> {
  const { node, roots, preferred, index } = options;
  // A node with no header of its own — the padding or map region an EC image is — has no body
  // apart from itself.
  const open = UEFICodeCandidates.isCandidate(node)
    ? (nodeOpen(node, true, roots) ?? nodeOpen(node, false, roots))
    : undefined;
  if (open === undefined) throw new UEFICodeOpeningError("noAnalysis");
  const bytes = await options.read(node.space, node.body);
  if (bytes === undefined || bytes.length === 0) {
    throw new UEFICodeOpeningError("unreadableBytes");
  }
  // The module the bytes are: an EC image's is [0, extent) of them, identified with the bytes the
  // EC rewrites normalised.
  const module = UEFICodeCandidates.module(bytes);
  if (module === undefined) throw new UEFICodeOpeningError("noAnalysis");
  // The preferred analysis as the index has it now: the tree drew its badge from a revision a
  // publish has since replaced.
  const manifest =
    (preferred === undefined
      ? undefined
      : index.manifestsFor(module.digest).find((one) => one.recipe.id === preferred.recipe.id)) ??
    index.newest(module.digest);
  if (manifest === undefined) {
    throw new UEFICodeOpeningError(preferred === undefined ? "noAnalysis" : "changed");
  }
  let artifact: CodeArtifact;
  try {
    artifact = await options.artifact(manifest);
  } catch {
    throw new UEFICodeOpeningError("unreadableAnalysis");
  }
  const ec = module.ec;
  if (ec !== undefined) {
    // The part links back to the image's extent in the file; inside a buffer it links to the
    // section the buffer came out of, whole.
    const start = open.source[0];
    const source: readonly [number, number] =
      open.space.length === 0 ? [start, start + ec.extent] : open.source;
    return {
      partName: ecPartName(manifest.module.name, ec.version, node.name),
      source,
      bytes: module.bytes,
      manifest,
      artifact,
    };
  }
  return {
    partName: codePartName(node, roots, bytes) ?? open.partName,
    source: open.source,
    bytes,
    manifest,
    artifact,
    dependencies: await dependencyOutline(node.id, roots, options.read, options.names),
  };
}

/**
 * What `imageNode` reads of an analysis: its module's digest, in hex, and size, and where the
 * analysis says it was made from.
 *
 * @upstream-differs upstream's `AnalysisManifest`, as plain data for the worker that holds the tree
 */
export interface CodeImageModule {
  readonly digest: string;
  readonly size: number;
  readonly source: { readonly document?: string | undefined; readonly node?: string | undefined };
}

/** @web-only the part of a manifest `imageNode` reads */
export function codeImageModule(manifest: AnalysisManifest): CodeImageModule {
  return {
    digest: manifest.module.sha256.hex,
    size: manifest.module.size,
    source: { document: manifest.source.document, node: manifest.source.node },
  };
}

/**
 * The image node in `tree` whose bytes `module`'s analysis was made from: the node the analysis
 * names first, when this is its file, then every node the tree has open, then — the last resort
 * — the tree with every compressed section opened. How a Code panel that did not come from the
 * tree — one a session brings back — finds its file.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.imageNode
 * @upstream-differs synchronous, in the worker that holds the tree; every container opened as the
 * agent's queries open them (`openEverything`)
 */
export function imageNode(
  module: CodeImageModule,
  tree: AgentTree,
  fileName: string
): NodeID | undefined {
  for (const id of UEFICodeScan.sourceNodeIDs({ manifests: [module] }, fileName)) {
    reachable(tree, id);
  }
  const index: CodeScanIndex<string> = {
    isEmpty: false,
    analyzedSizes: new Set([module.size]),
    newest: (digest) => (digest === module.digest ? digest : undefined),
  };
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1) openEverything(tree);
    const readers = tree.spaceReaders;
    const found = UEFICodeScan.scan(tree.image(), index, {
      bytesOf: (node) => readers.readerFor(node.space)?.bytes(node.body),
    });
    const ids = [...found.keys()].map(nodeIDOf).filter((id): id is NodeID => id !== undefined);
    ids.sort(comparePaths);
    const first = ids[0];
    if (first !== undefined) return first;
  }
  return undefined;
}

/** The order of two paths, lexicographic, as upstream's `lexicographicallyPrecedes`. */
function comparePaths(left: readonly number[], right: readonly number[]): number {
  for (let at = 0; at < Math.min(left.length, right.length); at++) {
    const difference = (left[at] ?? 0) - (right[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

/**
 * The dependency expression of the FFS file holding module image `node` in `tree`, the GUIDs
 * unnamed; `none` where the file has none, nothing where the image sits in no file.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.dependencyOutline
 * @upstream-differs the tree's nodes read as `dependencyOutline` reads the panel's, each section's
 * bytes from its own space
 */
export function treeDependencyOutline(
  node: NodeID,
  tree: AgentTree
): Promise<DependencyOutline | undefined> {
  const view = (one: UEFINode): DependencyNode => ({
    kind: one.kind,
    subtype: one.subtype,
    body: [one.body.start, one.body.end],
    space: one.space,
    get children() {
      return one.children.map(view);
    },
  });
  const readers = tree.spaceReaders;
  return dependencyOutline(node, tree.roots.map(view), async (space, range) =>
    readers.readerFor(space)?.bytes({ start: range[0], end: range[1] })
  );
}

/** A node of the tree as the dependency expression is looked for in it. */
interface DependencyNode {
  readonly kind?: string | undefined;
  readonly subtype?: number | undefined;
  readonly body: readonly [number, number];
  readonly space?: readonly number[] | undefined;
  readonly children?: readonly DependencyNode[] | undefined;
}

/**
 * The dependency expression of the FFS file holding image `image`, with the GUIDs named; `none`
 * where the file has none, nothing where the image sits in no file.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.dependencyOutline
 * @upstream-differs the section's bytes are read through `read`, as the module's are: the firmware
 * worker holds the tree
 */
export async function dependencyOutline(
  image: readonly number[],
  roots: readonly DependencyNode[],
  read: (
    space: readonly number[],
    range: readonly [number, number]
  ) => Promise<Uint8Array | undefined>,
  names: (guid: EFIGUID) => string | undefined = () => undefined
): Promise<DependencyOutline | undefined> {
  // The module's file: the nearest file above the image (`UEFITreeMarks.moduleFile`).
  const chain: DependencyNode[] = [];
  let nodes: readonly DependencyNode[] | undefined = roots;
  for (const index of image) {
    const found: DependencyNode | undefined = nodes?.[index];
    if (found === undefined) return undefined;
    chain.push(found);
    nodes = found.children;
  }
  chain.pop();
  const file = [...chain].reverse().find((each) => each.kind === "file");
  if (file === undefined) return undefined;
  // The section that carries the expression (`UEFIAgentQueries.dependencySection`).
  const section = file.children?.find(
    (one) =>
      one.kind === "section" &&
      one.subtype !== undefined &&
      dependencyKind(one.subtype) !== undefined
  );
  const kind = section?.subtype === undefined ? undefined : dependencyKind(section.subtype);
  if (section === undefined || kind === undefined) return DependencyOutline.none;
  const bytes = await read(section.space ?? [], section.body);
  if (bytes === undefined) return DependencyOutline.none;
  return outline(new DependencyExpression(kind, bytes), names);
}

/**
 * The expression for the code panel: each GUID with its name, a choice as a group of its own.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.outline
 */
export function outline(
  expression: DependencyExpression,
  names: (guid: EFIGUID) => string | undefined
): DependencyOutline {
  const convert = (condition: DependencyCondition): DependencyOutlineCondition => {
    switch (condition.kind) {
      case "guid":
        return { kind: "interface", guid: guidText(condition.guid), name: names(condition.guid) };
      case "not":
        return { kind: "not", operand: convert(condition.operand) };
      case "allOf":
      case "anyOf":
        return { kind: condition.kind, list: condition.list.map(convert) };
      case "always":
        return { kind: "always" };
      case "never":
        return { kind: "never" };
    }
  };
  const conditions = expression.conditions;
  const prefix = expression.dispatchPrefix;
  const prefixName = prefix === undefined ? undefined : operationName(prefix);
  if (conditions === undefined || expression.isMalformed) {
    return { conditions: [], prefix: prefixName, unreadable: true };
  }
  return { conditions: conditions.map(convert), prefix: prefixName };
}

/**
 * What an EC image's Code panel and its tab are called: the module's name as its review stored
 * it, then the format, `IT8227E EC (Legion 5 NM-D562) ▸ EC`. An analysis with no name falls back
 * to the firmware's version, then to the tree's node.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.ecPartName
 */
export function ecPartName(module: string, version: string | undefined, node: string): string {
  const name = module.trim();
  return `${name.length === 0 ? (version ?? node) : name} ▸ EC`;
}

/**
 * The read-only codec the part is opened with: Update in Parent refuses the snapshot, with the
 * reason.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFICodeOpening+Codec.swift#UEFICodeOpening.codec
 */
export function codeOpeningCodec(opening: Pick<UEFICodeOpening, "bytes">): ReadOnlyPartCodec {
  return new ReadOnlyPartCodec(
    opening.bytes,
    LocalizedText.of("This cannot be put back"),
    LocalizedText.of("A code analysis is a snapshot; edit the dump and analyze the module again.")
  );
}

/**
 * What the module summary's **Open with Code** comes to once the module's code is loaded: ready to
 * open, or the reason it cannot be — also where the summary's image is not in the tree the panel
 * holds, which leaves no spinner standing.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.codeReady
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.codeFailed
 * @upstream-differs a value the popover is rendered with, worked out apart from the panel
 */
export async function summaryCode<Node>(
  image: Node | undefined,
  prepare: (node: Node) => Promise<UEFICodeOpening>,
  present: (opening: UEFICodeOpening) => void
): Promise<
  | { readonly kind: "ready"; readonly open: () => void }
  | { readonly kind: "failed"; readonly message: string }
> {
  try {
    if (image === undefined) throw new UEFICodeOpeningError("noAnalysis");
    const opening = await prepare(image);
    return { kind: "ready", open: () => present(opening) };
  } catch (error) {
    const message =
      error instanceof UEFICodeOpeningError
        ? failureText(error.failure).text
        : error instanceof Error
          ? error.message
          : String(error);
    return { kind: "failed", message };
  }
}
