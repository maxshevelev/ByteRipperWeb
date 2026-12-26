import type { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { artifactIndices, CodeLocation } from "@/core/codeAnalysis/codeLocation";
import { readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { AnalysisManifest, AnalysisReading } from "@/core/codeAnalysis/models";
import { L } from "@/core/localization/localization";
import type { PartBadge } from "@/core/parts/partCodec";
import { encodeUtf8 } from "@/core/text/utf";
import type { CodeScreenState } from "@/core/workspace/workspace";
import { noteCodePaneDrawn } from "@/state/focusedCodePane";
import {
  frontSurface,
  type PaneId,
  paneState,
  type SurfaceId,
  WORKSPACE_SURFACE,
  workspaceStore,
} from "@/state/workspaceStore";
import { type CodeAnalyses, codeAnalyses } from "@/tools/codeAnalysisSource";
import type { DependencyOutline } from "@/tools/dependencyOutline";
import type { CodePaneController, FunctionComparison, NewMark } from "@/ui/code/codePaneController";

/**
 * What a Code panel is beyond its pane: the analysis and the bytes it was opened on, and what the
 * reader had chosen in it (`Design/CODE_ANALYSIS_CLIENT.md`, stage 6). It belongs to the panel, not
 * to the dock holding it: a panel that moves to another tab, or to a tab in another window, arrives
 * as the screen it was, not as a plain dump.
 *
 * The code itself — the functions, the listing, the C — is drawn from it by the code pane
 * (`CodeScreenView`), over the part's bytes, read-only, under the `Code` badge.
 *
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.manifest
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.artifact
 * @upstream-differs no `bytes`: they are the part's own document and its read-only codec's; the
 * reader's choices the workspace writes are read from the pane drawing the screen
 * (`readCodeScreenFrom`), and what no workspace writes — the comparisons, the New marks and the
 * call tree's open places — from what that pane carries (`carryCodeScreenFrom`); `dependencies`
 * given after the screen opened are kept beside it (`giveCodeScreenDependencies`)
 */
export interface CodeScreen {
  readonly manifest: AnalysisManifest;
  readonly artifact: CodeArtifact;
  /** What the reader had chosen, as the workspace writes it; the manifest aside. */
  readonly kept: Omit<CodeScreenState, "manifest">;
  /**
   * The module's dependency expression, read from its firmware file when the panel was opened
   * from the UEFI tree; nothing when it was not. Not written to a workspace: a panel restored
   * without it shows no DEPEX.
   *
   * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.dependencies
   */
  readonly dependencies?: DependencyOutline | undefined;
  /**
   * What each function was left compared with, by its entry: carried to the pane drawn next for
   * a later reading. Not written to a workspace: a comparison is the session's.
   *
   * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.comparisons
   */
  readonly comparisons?: ReadonlyMap<bigint, FunctionComparison> | undefined;
  /**
   * The functions a revision changed that the reader has not opened yet: carried to the pane
   * drawn next for a later reading, so a change not looked at is not lost to the one after it.
   * Not written to a workspace: what was seen is kept between launches by `CodeRevisionSeen`.
   *
   * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.newMarks
   */
  readonly newMarks?: readonly NewMark[] | undefined;
  /**
   * The places open in the call tree, by the entries that outlive a revision: carried to the
   * pane drawn next, so the tree does not close under the reader. Not written to a workspace.
   *
   * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.openCalls
   */
  readonly openCalls?: readonly (readonly CodeAddress[])[] | undefined;
  /**
   * The place the screen was opened at, preferred over `kept`'s: a record of the code, which the
   * workspace's place by address cannot hold. Not written to a workspace: what is written is the
   * place the reader is at.
   *
   * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.place
   */
  readonly place?: CodeLocation | undefined;
}

/**
 * A pane's code, as the panel holds it: the screen it shows, or — where it could not be shown, a
 * browser or a store without the analysis — the record it came back with, written down again
 * untouched so that a later launch can show it.
 *
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#PanelContent.Screen
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#PanelContent.screen
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.heldCodeScreens
 * @upstream-differs the held record is kept with the pane, where upstream keeps it beside the
 * window by the pane's identity: a pane here is replaced, never refilled, when it takes another
 * document, so the record goes with the document it was about
 */
export type PanelCode =
  | { readonly kind: "screen"; readonly screen: CodeScreen }
  | { readonly kind: "held"; readonly record: CodeScreenState };

/**
 * Whether `code` is a screen the panel shows — what the `Code` badge says.
 *
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#PanelContent.Screen.isCode
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#PanelContent.code
 */
export const showsCode = (code: PanelCode | undefined): code is PanelCode & { kind: "screen" } =>
  code?.kind === "screen";

/**
 * The pane the tab shows as its code screen: the one file open, when that file is a code screen.
 * A comparison is an ordinary one, whatever its panes were — the screen is kept for the return to
 * one pane.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.hasCodeScreen
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.leaveCodeScreenForComparison
 */
export function tabCodeScreen(
  panes: Readonly<Record<"a" | "b", { readonly code?: PanelCode | undefined } | undefined>>
): "a" | "b" | undefined {
  const open = (["a", "b"] as const).filter((id) => panes[id] !== undefined);
  const [only] = open;
  return open.length === 1 && only !== undefined && showsCode(panes[only]?.code) ? only : undefined;
}

/**
 * The code screen `pane` is showing — the tab's own, or a Code panel's — or nothing.
 *
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreen
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.codeScreen
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.codeScreen
 * @upstream-differs read off the pane, which holds its screen (`PaneState.code`), where upstream
 *   asks the tab and then the panel holding it
 */
export function codeScreenFor(pane: PaneId): CodeScreen | undefined {
  const code = paneState(pane)?.code;
  return showsCode(code) ? code.screen : undefined;
}

/**
 * Whether what is in front on `surface` is a code screen: a Code panel, or the tab's own. A code
 * screen is a fixed reader — functions and code — so neither a tool-module nor a map may be put
 * over it.
 *
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.toolSelectionAllowed
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.minimapAllowed
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.frontIsCode
 */
export function codeScreenInFront(surface: SurfaceId = frontSurface()): boolean {
  if (surface !== WORKSPACE_SURFACE) return showsCode(paneState(surface)?.code);
  return tabCodeScreen(workspaceStore.getSnapshot().panes) !== undefined;
}

/**
 * The module `code` is about, as a hex digest — a held record's too, read from the manifest it
 * keeps — or nothing where the record does not read.
 *
 * @web-only what `FragmentPanels.codePanel` compares, over a held record as well as a screen
 */
export function codeModuleOf(code: PanelCode): string | undefined {
  if (code.kind === "screen") return code.screen.manifest.module.sha256.hex;
  try {
    return AnalysisManifest.decode(readJSON(encodeUtf8(code.record.manifest)), "$").module.sha256
      .hex;
  } catch {
    return undefined;
  }
}

/**
 * The badge a Code panel wears: the panel is the code reader, not a part of the file that merely
 * happens to be read-only. The codec's own `Read-only` is still what refuses Update in Parent; this
 * one says what the reader is looking at.
 *
 * @upstream ByteRipperApp/Pane/CodeBadge.swift#PartBadge.code
 */
export function codeBadge(): PartBadge {
  return {
    text: L("Code"),
    explanation: L(
      "This panel reads the module's stored code analysis. Its bytes are a read-only snapshot."
    ),
    symbolName: "ellipsis.curlybraces",
  };
}

const readers = new WeakMap<CodeScreen, () => Omit<CodeScreenState, "manifest">>();

/**
 * Lets the pane drawing `screen` say what the reader has chosen in it, read whenever the
 * workspace writes the screen down — the place, ASM or C, the line each function was left at.
 *
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.captureCodeScreenState
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.selectedFunction
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.selectedInstruction
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.place
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.showsC
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.topLines
 * @upstream-differs the choices are the workspace record's fields (`CodeScreenState`), read
 * through the screen, which outlives the pane drawing it, where upstream
 * asks the window's pane
 */
export function readCodeScreenFrom(
  screen: CodeScreen,
  read: () => Omit<CodeScreenState, "manifest">
): void {
  readers.set(screen, read);
}

/**
 * The record a workspace writes of `code`, or of nothing.
 *
 * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#CodeScreenState.init
 */
export function codeScreenRecord(code: PanelCode | undefined): CodeScreenState | undefined {
  if (code === undefined) return undefined;
  if (code.kind === "held") return code.record;
  const { manifest } = code.screen;
  // What the reader has chosen since, from the pane drawing the screen; as it came, before one is.
  const kept = readers.get(code.screen)?.() ?? code.screen.kept;
  return {
    ...kept,
    manifest: swiftJSONString(AnalysisManifest.encode(manifest)),
  };
}

/** What the pane drawing a screen carries with it that no workspace writes down. */
const carriers = new WeakMap<
  CodeScreen,
  () => Pick<CodeScreen, "comparisons" | "newMarks" | "openCalls">
>();

/**
 * Lets the pane drawing `screen` say what it carries beyond the record: each function's
 * comparison, the New marks not yet opened and the call tree's open places.
 *
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.comparisons
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.newMarks
 */
export function carryCodeScreenFrom(
  screen: CodeScreen,
  carry: () => Pick<CodeScreen, "comparisons" | "newMarks" | "openCalls">
): void {
  carriers.set(screen, carry);
}

/**
 * The screen as it stands now, a value of its own: the reading it shows, the place, ASM or C,
 * the line each function was left at, the comparisons, the New marks and the call tree's open
 * places — what a copy of the
 * panel is drawn from, by a pane of its own, so the two go their own way from there.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.screen
 * @upstream-differs read from the pane drawing the screen into a new screen, where upstream's
 * screen is a value the panel's content copies
 */
export function codeScreenAsItStands(screen: CodeScreen): CodeScreen {
  const carried = carriers.get(screen)?.();
  return {
    manifest: screen.manifest,
    artifact: screen.artifact,
    kept: readers.get(screen)?.() ?? screen.kept,
    dependencies: codeScreenDependencies(screen),
    comparisons: carried?.comparisons ?? screen.comparisons,
    newMarks: carried?.newMarks ?? screen.newMarks,
    openCalls: carried?.openCalls ?? screen.openCalls,
  };
}

/** The expression a screen was given after it opened: an opening from the tree of a panel open. */
const givenDependencies = new WeakMap<CodeScreen, DependencyOutline>();
/** The pane drawing a screen, told of an expression given it. */
const dependencyListeners = new WeakMap<CodeScreen, (outline: DependencyOutline) => void>();

/**
 * The module's dependency expression the screen shows: the one it opened with, or one given it
 * since.
 *
 * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.dependencies
 */
export function codeScreenDependencies(screen: CodeScreen): DependencyOutline | undefined {
  return givenDependencies.get(screen) ?? screen.dependencies;
}

/**
 * Gives an open screen the expression an opening read from the tree, and the pane drawing it.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openCode
 * @upstream-differs the screen is a value the workspace holds: the expression given later is kept
 * beside it, and the pane told
 */
export function giveCodeScreenDependencies(screen: CodeScreen, outline: DependencyOutline): void {
  givenDependencies.set(screen, outline);
  dependencyListeners.get(screen)?.(outline);
}

/** Tells `listener` of an expression given `screen` from now on. */
export function onCodeScreenDependencies(
  screen: CodeScreen,
  listener: (outline: DependencyOutline) => void
): void {
  dependencyListeners.set(screen, listener);
}

/**
 * The analysis a screen showing `shown` is to be drawn from now that the store changed: the
 * reading the store holds under its module and recipe, followed to the module's later revision
 * under another recipe — a review published again, a re-run that replaced it. Undefined while
 * that names the same artifact and reading, or the analysis is gone from the store: the screen
 * stays as it is. A new reading over the same artifact — a description, a comment — is a new
 * revision to show too.
 *
 * @upstream ByteRipperApp/Fragments/CodeStoreFollower.swift#CodeStoreFollower.changed
 * @upstream-differs read from the page's index of the mirror's usable analyses, where upstream
 * opens the store's folder: an analysis the index lists is one whose artifact the store can read
 */
export function storedReading(
  index: CodeAnalysisIndex,
  shown: AnalysisManifest
): AnalysisManifest | undefined {
  if (AnalysisManifest.key(shown) === undefined) return undefined;
  // The reading is followed, not the recipe: a publish through a newer exporter puts the next
  // revision under another recipe and leaves this one where it was.
  const current =
    index.manifestsFor(shown.module.sha256).find((each) => each.recipe.id === shown.recipe.id) ??
    shown;
  const now = index.latestReading(current);
  if (sameManifest(now, shown)) return undefined;
  return now.artifact.sha256.hex !== shown.artifact.sha256.hex ||
    !sameReading(now.reading, shown.reading)
    ? now
    : undefined;
}

/** Whether two manifests say the same, as Swift's synthesised `Equatable` compares them. */
function sameManifest(a: AnalysisManifest, b: AnalysisManifest): boolean {
  return (
    swiftJSONString(AnalysisManifest.encode(a)) === swiftJSONString(AnalysisManifest.encode(b))
  );
}

/** Whether two readings say the same, as Swift's synthesised `Equatable` compares them. */
function sameReading(a: AnalysisReading | undefined, b: AnalysisReading | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return swiftJSONString(AnalysisReading.encode(a)) === swiftJSONString(AnalysisReading.encode(b));
}

/**
 * A screen just opened from the tree: on its C, nothing chosen yet — or, with `location`, at
 * that place: the screen's first function and instruction, as a restored screen's would be, or
 * the record it holds.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.openCode
 */
export function openedCodeScreen(
  manifest: AnalysisManifest,
  artifact: CodeArtifact,
  dependencies?: DependencyOutline,
  location?: CodeLocation
): CodeScreen {
  if (location === undefined || CodeLocation.isEmpty(location)) {
    return { manifest, artifact, kept: { showsC: true }, dependencies };
  }
  // A record is no function nor instruction: the screen holds it, and the pane opens it.
  if (location.record !== undefined) {
    return { manifest, artifact, kept: { showsC: true }, dependencies, place: location };
  }
  const place = artifactIndices(artifact, location);
  return {
    manifest,
    artifact,
    kept: {
      showsC: true,
      selectedFunction: place.function,
      selectedInstruction: place.line,
      place: {
        function: location.function?.description,
        instruction: location.address?.description,
      },
    },
    dependencies,
  };
}

/** The pane drawing a screen, told of a place an opening asks it to go to. */
const placeListeners = new WeakMap<CodeScreen, (location: CodeLocation) => void>();
/** The place an opening asked of a screen no pane has drawn yet: where the first one goes. */
const placesAsked = new WeakMap<CodeScreen, CodeLocation>();

/**
 * Moves the open screen `screen` to `location`, as an opening of the module at a place asks of a
 * panel already open.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openCode
 * @upstream-differs the screen is a value the workspace holds: the pane drawing it is told, and a
 * screen not drawn yet — a panel open but never on screen — keeps the place for the pane that
 * draws it first, as upstream's view, made with its panel, is moved at once
 */
export function goToCodeScreenPlace(screen: CodeScreen, location: CodeLocation): void {
  const listener = placeListeners.get(screen);
  if (listener === undefined) placesAsked.set(screen, location);
  else listener(location);
}

/**
 * The pane drawing each screen, once one is drawn.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.Entry.codePane
 * @upstream-differs kept by the screen, where upstream's panel entry keeps its view
 */
const drawingPanes = new WeakMap<CodeScreen, CodePaneController>();
/**
 * Says that `pane` draws `screen` now: a screen first drawn, or a new reading drawn in the same
 * pane.
 *
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codePaneView
 * @upstream-differs the pane is made by the view that draws the panel, or by what reads a panel
 * not drawn yet, so the one drawing a screen is told rather than held by the panel
 */
export function drawsCodeScreen(screen: CodeScreen, pane: CodePaneController): void {
  drawingPanes.set(screen, pane);
  // The window's Back and Forward follow the pane in front, which may be this one now.
  noteCodePaneDrawn();
}

/**
 * The code pane drawing `screen`, once one draws it.
 *
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codePaneView
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.codePane
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.codePaneView
 */
export function codeScreenPane(screen: CodeScreen): CodePaneController | undefined {
  return drawingPanes.get(screen);
}

/**
 * The place an opening asked of `screen` before any pane drew it, taken: what the pane that draws
 * it first goes to once it has opened on the screen's own place.
 */
export function takeAskedCodeScreenPlace(screen: CodeScreen): CodeLocation | undefined {
  const asked = placesAsked.get(screen);
  placesAsked.delete(screen);
  return asked;
}

/** Tells `listener` of a place `screen` is asked to go to from now on. */
export function onCodeScreenPlace(
  screen: CodeScreen,
  listener: (location: CodeLocation) => void
): void {
  placeListeners.set(screen, listener);
}

/**
 * The code screen `record` stands for, read again from the store as it is now: the analysis it
 * names, at the latest reading the store holds — a review published again while the screen was
 * closed is what it shows — or, when that is not to be had, the analysis as written. Rejects with
 * the reason in words when neither is.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.restoredCodeScreen
 * @upstream-differs the store is read in the shell's main process (`CodeAnalyses.restore`), not
 * through this page's index, which a launch may not have been answered yet; the reasons are the
 * store's words
 */
export async function restoredCodeScreen(
  record: CodeScreenState,
  analyses: CodeAnalyses = codeAnalyses()
): Promise<CodeScreen> {
  let saved: AnalysisManifest;
  try {
    saved = AnalysisManifest.decode(readJSON(encodeUtf8(record.manifest)), "$");
  } catch {
    throw new CodeNotRestored(L("The saved description of the analysis could not be read."));
  }
  let found: { readonly manifest: AnalysisManifest; readonly artifact: CodeArtifact };
  try {
    found = await analyses.restore(saved);
  } catch (error) {
    throw new CodeNotRestored(
      L(
        "The analysis could not be read: %1$@",
        error instanceof Error ? error.message : String(error)
      )
    );
  }
  return codeScreenOf(record, found);
}

/** The screen `record` stands for, over the analysis read for it. */
export function codeScreenOf(
  record: CodeScreenState,
  { manifest, artifact }: { readonly manifest: AnalysisManifest; readonly artifact: CodeArtifact }
): CodeScreen {
  return { manifest, artifact, kept: keptOf(record) };
}

/**
 * What the reader had chosen, out of a record read from a file: a field that is not what it should
 * be is passed over, as one never written, so that a damaged record costs the place and not the
 * panel. What this build does not know goes on with the record.
 *
 * @web-only JSON carries no types here, where upstream's `Codable` refuses such a record whole
 */
function keptOf({ manifest: _written, ...record }: CodeScreenState): CodeScreen["kept"] {
  const { selectedFunction, selectedInstruction, place, showsC, topLines, search, ...unknown } =
    record;
  const index = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : undefined);
  const text = (value: unknown) => (typeof value === "string" ? value : undefined);
  const isObject = (value: unknown) =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  return {
    ...unknown,
    selectedFunction: index(selectedFunction),
    selectedInstruction: index(selectedInstruction),
    place:
      place !== undefined && isObject(place)
        ? { function: text(place.function), instruction: text(place.instruction) }
        : undefined,
    showsC: showsC === true,
    topLines:
      topLines !== undefined && isObject(topLines)
        ? Object.fromEntries(
            Object.entries(topLines).filter(([, line]) => index(line) !== undefined)
          )
        : undefined,
    search: isObject(search) ? search : undefined,
  };
}

/**
 * Why a code screen did not come back, in words for the restore's warning.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#CodeRestoreFailure
 */
export class CodeNotRestored extends Error {
  /** @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#CodeRestoreFailure.reason */
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = "CodeNotRestored";
    this.reason = reason;
  }
}

/**
 * The code a pane brings back from `record`: its screen where the store gives the analysis, and
 * otherwise the record held — silently in a browser, which reads no analyses and only keeps what
 * the shell wrote, and with the reason where the shell could not read it.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.finishWorkspaceFragment
 * @upstream-differs a browser keeps the record without a word: it shows no code anywhere, and the
 * panel is its part's bytes there by design (`Design/CODE_ANALYSIS_CLIENT.md`)
 */
export async function codeComingBack(
  record: CodeScreenState,
  analyses: CodeAnalyses = codeAnalyses()
): Promise<{ readonly code: PanelCode; readonly reason?: string | undefined }> {
  if (!analyses.available) return { code: { kind: "held", record } };
  try {
    return { code: { kind: "screen", screen: await restoredCodeScreen(record, analyses) } };
  } catch (error) {
    const reason =
      error instanceof CodeNotRestored
        ? error.reason
        : error instanceof Error
          ? error.message
          : String(error);
    return { code: { kind: "held", record }, reason };
  }
}
