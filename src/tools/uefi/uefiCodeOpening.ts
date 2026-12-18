import type { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import type { AnalysisManifest } from "@/core/codeAnalysis/models";
import { LocalizedText } from "@/core/localization/localization";
import { ReadOnlyPartCodec } from "@/core/parts/partCodec";
import { type CandidateNode, UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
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
 * @upstream-differs no `dependencies`: the dependency expression is the Code panel's Interfaces
 * tab, which comes with the reader's other lists (G141)
 */
export interface UEFICodeOpening {
  readonly partName: string;
  /** Where the part links back to in the dump, half-open. */
  readonly source: readonly [number, number];
  /** The module's bytes: an EC image's are [0, extent) of the node's body. */
  readonly bytes: Uint8Array;
  readonly manifest: AnalysisManifest;
  readonly artifact: CodeArtifact;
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
  };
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
