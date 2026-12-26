import type { Bookmark } from "@/core/bookmarks/bookmarkStore";
import type { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeLocation } from "@/core/codeAnalysis/codeLocation";
import type { AnalysisManifest } from "@/core/codeAnalysis/models";
import { L } from "@/core/localization/localization";
import { CopyPartCodec, type PartCodec, PartRefusal } from "@/core/parts/partCodec";
import { IMAGE_LAYOUT, type UEFIRootLayout } from "@/firmware/uefi/rootLayout";
import { agentShell } from "@/state/agent/agentShell";
import { seedOwnBookmarks } from "@/state/bookmarksStore";
import {
  type CodeScreen,
  codeModuleOf,
  codeScreenDependencies,
  codeScreenPane,
  giveCodeScreenDependencies,
  goToCodeScreenPlace,
  openedCodeScreen,
  showsCode,
} from "@/state/codeScreen";
import { DocumentOrigin } from "@/state/documentOrigin";
import { documentPartReader } from "@/state/documentPartReader";
import { wishFocusItemAt, wishShowItemAt, wishTopLevelRowsOpen } from "@/state/opensTopLevelRows";
import { activate } from "@/state/toolController";
import {
  openPart,
  type PaneId,
  type PartId,
  paneState,
  raisePart,
  reportAlert,
  setPaneCode,
  workspaceStore,
} from "@/state/workspaceStore";
import type { DependencyOutline } from "@/tools/dependencyOutline";

/**
 * Opens a part of `parent`'s file as a panel over it — the one way a part opens,
 * whoever asks: a zone, a node of a tool's tree, a body a tool decompressed
 * (`Design/GAPS.md` G4, G49; upstream's `Design/FRAGMENT_PANELS_PLAN.md`).
 *
 * `name` is what the panel, its pill and its link call the part: what was
 * opened — the node, the zone — and nothing else. Not the dump's name, which
 * the link names, and not what was done to the bytes, which the codec's badge
 * says.
 *
 * `codec` is the whole of what the part is: the panel shows what it decodes
 * from `source`, and Update in Parent writes back what it encodes. The link is
 * made here rather than by each caller because making it reads the source out
 * of the parent: one place does that, and a part opened without it is a part
 * nothing can put back. The window's bookmarks reach the panel only when the
 * codec keeps the source's offsets (`marksFor`).
 *
 * Resolves to the part, or to nothing when the bytes could not be decoded —
 * which has then been said.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openPart
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openFragment
 * @upstream-differs every decode is awaited: a quick one settles at once, and a
 * body to decompress comes back from the worker, so the two need no separate
 * paths
 */
export async function openLinkedPart(options: {
  /** The pane the bytes came out of — a file slot, or another part. */
  readonly parent: PaneId;
  /** What the panel, its pill and its link are called. */
  readonly name: string;
  /** Where the bytes are in the parent: what the link points at. Half-open. */
  readonly source: readonly [number, number];
  /**
   * What a panel opened on the part should read its bytes as — the parent's
   * tree is what knows (`askFirmwareLayout`).
   */
  readonly layout?: UEFIRootLayout | undefined;
  /** What the part is, both ways; a copy of the source when nothing says otherwise. */
  readonly codec?: PartCodec | undefined;
  /**
   * A tool to switch on in the part's panel — UEFI Structure for a node taken out of its tree,
   * with the tree's first level open.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openPart
   */
  readonly tool?: string | undefined;
  /**
   * What to select in the part once it is up, in the part's own addresses: a Contents search
   * match. A part of the same bytes already open is raised and selected rather than opened twice.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolHost.swift#ToolHost.openPart
   */
  readonly selecting?: readonly [number, number] | undefined;
  /**
   * The byte, in the part's own addresses, whose item the panel's tool puts in focus once it is
   * open — its node selected, its zone outlined — rather than a selection of bytes. A part of the
   * same bytes already open is raised and focused in, as with `selecting`.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openPart
   * @upstream Packages/UEFIContentSource/Sources/UEFIContentSource/UEFIPartOpening.swift#UEFIPartOpening.openPart
   */
  readonly focusing?: number | undefined;
  /** Of a part a session brings back: its bytes had been put back into the parent. */
  readonly wasPutBack?: boolean | undefined;
}): Promise<PartId | undefined> {
  const { parent, name, source } = options;
  const slot = paneState(parent);
  if (slot === undefined) return undefined;
  const codec = options.codec ?? new CopyPartCodec();
  if (options.selecting !== undefined || options.focusing !== undefined) {
    const open = Object.entries(workspaceStore.getSnapshot().parts).find(([, held]) => {
      const origin = held?.origin;
      return (
        origin !== undefined &&
        origin.parent === parent &&
        origin.sourceRange[0] === source[0] &&
        origin.sourceRange[1] === source[1] &&
        origin.codec.constructor === codec.constructor &&
        held?.name === name
      );
    });
    if (open !== undefined) {
      const part = open[0] as PartId;
      raisePart(part);
      if (options.tool !== undefined) {
        // Raised again for another place: its tree goes to the node of that place too.
        if (options.focusing !== undefined) wishFocusItemAt(part, options.focusing);
        else if (options.selecting !== undefined) {
          wishShowItemAt(part, options.selecting[0], options.selecting[1]);
        }
        activate(options.tool, part);
      }
      if (options.selecting !== undefined) await select(part, options.selecting);
      return part;
    }
  }
  let bytes: Uint8Array;
  try {
    bytes = await codec.decode({
      content: documentPartReader(slot.document),
      source,
      name: slot.name,
      partName: name,
    });
  } catch (error) {
    reportAlert(
      error instanceof PartRefusal ? error.title.text : L("Those bytes could not be read."),
      error instanceof PartRefusal
        ? error.messageText.text
        : error instanceof Error
          ? error.message
          : String(error),
      "problem"
    );
    return undefined;
  }
  const origin = await DocumentOrigin.of({
    parent,
    source,
    partName: name,
    codec,
    ...(options.layout === undefined ? {} : { layout: options.layout }),
    content: bytes,
    wasPutBack: options.wasPutBack,
  });
  const part = openPart(bytes, name, origin);
  if (options.tool !== undefined) {
    wishTopLevelRowsOpen(part);
    // A match selected in the part: its tree opens to the node the match is in.
    if (options.focusing !== undefined) wishFocusItemAt(part, options.focusing);
    else if (options.selecting !== undefined) {
      wishShowItemAt(part, options.selecting[0], options.selecting[1]);
    }
    activate(options.tool, part);
  }
  if (options.selecting !== undefined) await select(part, options.selecting);
  return part;
}

/** Selects `[start, end)` of `part` and brings it on screen, through the shell's reveal. */
async function select(part: PartId, range: readonly [number, number]): Promise<void> {
  if (agentShell.reveal !== undefined) {
    await agentShell.reveal(part, range[0], range[1], true);
    return;
  }
  await paneState(part)?.typing.setSelection(range[0], range[1]);
}

/**
 * Opens a module's bytes as a Code panel over `parent` (`Design/CODE_ANALYSIS_CLIENT.md`, stage
 * 6): a part like a body opened from the tree, through the read-only codec the opening hands over —
 * Update in Parent refuses it with the analysis's reason — and the panel the code screen the
 * analysis makes it. A Code panel of the same module already open over `parent` is raised rather
 * than opened twice.
 *
 * Resolves to the panel's part, or to nothing when the bytes could not be read, which has then
 * been said.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openCode
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.openCode
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.codePanel
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.openCode
 *
 * `location`, where given, is where the code opens: an open panel is moved there.
 */
export async function openCodePart(options: {
  readonly parent: PaneId;
  readonly name: string;
  readonly source: readonly [number, number];
  readonly manifest: AnalysisManifest;
  readonly artifact: CodeArtifact;
  readonly codec: PartCodec;
  readonly dependencies?: DependencyOutline | undefined;
  readonly location?: CodeLocation | undefined;
}): Promise<PartId | undefined> {
  const { parent, manifest, location } = options;
  const module = manifest.module.sha256.hex;
  // One opening at a time per module and parent: a second asked for while the first is under way
  // is the first, moved to the second's place once it is open.
  const key = `${parent} ${module}`;
  const pending = openingCode.get(key);
  if (pending !== undefined) {
    const part = await pending;
    const code = part === undefined ? undefined : paneState(part)?.code;
    if (part !== undefined && showsCode(code) && location !== undefined) {
      if (!CodeLocation.isEmpty(location)) {
        const { screen } = code;
        // A pane draws the screen: it goes there. None yet: the screen opens there instead.
        if (codeScreenPane(screen) !== undefined) goToCodeScreenPlace(screen, location);
        else {
          setPaneCode(part, {
            kind: "screen",
            screen: openedCodeScreen(
              screen.manifest,
              screen.artifact,
              codeScreenDependencies(screen),
              location
            ),
          });
        }
      }
    }
    return part;
  }
  const opening = (async () => {
    const open = Object.entries(workspaceStore.getSnapshot().parts).find(
      ([, held]) =>
        held?.origin?.parent === parent &&
        held.code !== undefined &&
        codeModuleOf(held.code) === module
    );
    if (open !== undefined) {
      const part = open[0] as PartId;
      // One that came back as its bytes, its analysis not read then, is the code screen now.
      const code = open[1]?.code;
      if (!showsCode(code)) {
        setPaneCode(part, {
          kind: "screen",
          screen: openedCodeScreen(manifest, options.artifact, options.dependencies, location),
        });
      } else {
        // The open panel takes the expression this opening read.
        if (options.dependencies !== undefined) {
          giveCodeScreenDependencies(code.screen, options.dependencies);
        }
        if (location !== undefined && !CodeLocation.isEmpty(location)) {
          goToCodeScreenPlace(code.screen, location);
        }
      }
      raisePart(part);
      return part;
    }
    const part = await openLinkedPart({
      parent,
      name: options.name,
      source: options.source,
      codec: options.codec,
      layout: IMAGE_LAYOUT,
    });
    if (part === undefined) return undefined;
    setPaneCode(part, {
      kind: "screen",
      screen: openedCodeScreen(manifest, options.artifact, options.dependencies, location),
    });
    return part;
  })();
  openingCode.set(key, opening);
  try {
    return await opening;
  } finally {
    openingCode.delete(key);
  }
}

/** The Code panel of `module` (hex) that is a part of nothing: one opened from the catalogue. */
export function catalogueCodePanel(module: string): PartId | undefined {
  const open = Object.entries(workspaceStore.getSnapshot().parts).find(
    ([, held]) =>
      held !== undefined &&
      held.origin === undefined &&
      showsCode(held.code) &&
      codeModuleOf(held.code) === module
  );
  return open?.[0] as PartId | undefined;
}

/**
 * Raises the Code panel of `module` (hex) of the catalogue where the reader left it; false when
 * none is open.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.codePanel
 */
export function raiseCatalogueCode(module: string): boolean {
  const open = catalogueCodePanel(module);
  if (open !== undefined) raisePart(open);
  return open !== undefined;
}

/**
 * A module's code with no dump behind it: its panel raised where the reader left it, or opened
 * over the bytes the server keeps, which are read-only.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.openCode
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.name
 */
export function openCatalogueCode(opening: {
  readonly manifest: AnalysisManifest;
  readonly artifact: CodeArtifact;
  readonly bytes: Uint8Array;
}): PartId {
  const { manifest, artifact, bytes } = opening;
  const { name, sha256 } = manifest.module;
  const open = catalogueCodePanel(sha256.hex);
  if (open !== undefined) {
    raisePart(open);
    return open;
  }
  const part = openPart(bytes, name === "" ? sha256.hex : name, undefined, true);
  setPaneCode(part, { kind: "screen", screen: openedCodeScreen(manifest, artifact) });
  return part;
}

/**
 * A panel of the catalogue the session brings back: `screen`, or the bytes alone when its analysis
 * is gone, with its marks — up or as a pill. Whatever is up is left alone for a pill.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.reopen
 */
export function reopenCatalogueCode(reopened: {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly screen: CodeScreen | undefined;
  readonly marks: readonly Bookmark[];
  readonly raising: boolean;
}): PartId {
  const { screen } = reopened;
  const part = openPart(reopened.bytes, reopened.name, undefined, true, reopened.raising);
  if (screen !== undefined) setPaneCode(part, { kind: "screen", screen });
  seedOwnBookmarks(part, reopened.marks);
  return part;
}

/** The Code panels being opened, by parent and module: what a second asking waits for. */
const openingCode = new Map<string, Promise<PartId | undefined>>();
