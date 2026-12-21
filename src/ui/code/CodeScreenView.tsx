import { type ReactNode, useEffect, useState } from "react";
import { CodeModel, type ModuleRange } from "@/core/codeAnalysis/codeModel";
import type { AnalysisManifest } from "@/core/codeAnalysis/models";
import { ModuleRecords } from "@/core/codeAnalysis/moduleRecords";
import { ECRuntimeLayout } from "@/firmware/ecRuntimeData/ecRuntimeData";
import { codeAnalysisStore } from "@/state/codeAnalysisStore";
import {
  type CodeScreen,
  codeScreenDependencies,
  onCodeScreenDependencies,
  readCodeScreenFrom,
} from "@/state/codeScreen";
import type { DocumentOrigin } from "@/state/documentOrigin";
import { showWrapNotice } from "@/state/noticeStore";
import { setSearchedCode } from "@/state/searchStore";
import { type PaneId, surfaceOf } from "@/state/workspaceStore";
import { publishZones } from "@/state/zoneStore";
import { codeAnalyses } from "@/tools/codeAnalysisSource";
import { CodePane } from "@/ui/code/CodePane";
import { keptFunctionOrder, keptOnlyOpenWay } from "@/ui/code/codeNavigatorSettings";
import { CodePaneController } from "@/ui/code/codePaneController";

/**
 * The zone a function's bytes make in the dump: the dump's main one.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.codeRangeZoneID
 */
const CODE_RANGE_ZONE = "code-screen.function";

/**
 * The pane each screen is drawn by, made once: a panel folded and raised again, or redrawn, finds
 * the reader where they were, their way back with them.
 */
const panes = new WeakMap<CodeScreen, CodePaneController>();

/** What the pane asks of the panel holding it: its bytes selected and shown. */
interface ScreenSeams {
  readonly pane: PaneId;
  /** Where the part's bytes came from: the dump a chip read's run-time data is read from. */
  readonly origin: DocumentOrigin | undefined;
  readonly onSelectRange: (range: ModuleRange) => void;
  /** The dump brought to a range, the selection left as it is. */
  readonly onRevealRange: (range: ModuleRange) => void;
}

/**
 * The pane drawing `screen` over the module's `bytes`: made the first time, then the same one.
 *
 * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#presentCodeScreen
 */
function paneFor(screen: CodeScreen, bytes: Uint8Array, seams: ScreenSeams): CodePaneController {
  const made = panes.get(screen);
  if (made !== undefined) return made;
  const artifact = screen.manifest.artifact.sha256;
  const pane = new CodePaneController(
    screen.manifest,
    CodeModel.withModuleBytes(screen.artifact, bytes),
    {
      // The code of a cut artifact's function, read as it is shown.
      loadFunctions: (entries) => codeAnalyses().functions(entries, artifact),
      selectRange: (range) => seams.onSelectRange(range),
      // A function is a stretch of the dump to look at, not a selection to replace: it becomes
      // the focused zone, the dump's main highlight, and the dump is brought to it — each time,
      // the zone being the same one from function to function.
      // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.focusCodeRange
      // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
      focusRange: (range, name) => {
        if (range.end <= range.start) return;
        publishZones(seams.pane, {
          zones: [{ id: CODE_RANGE_ZONE, name, start: range.start, end: range.end }],
          focus: CODE_RANGE_ZONE,
        });
        seams.onRevealRange(range);
      },
    },
    screen.kept,
    { order: keptFunctionOrder(), onlyOpenWay: keptOnlyOpenWay() }
  );
  // A step through a name's occurrences that went round shows the plate a wrapped search shows.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  pane.onWrapOccurrences = (forward) => showWrapNotice(forward ? "forward" : "backward");
  pane.present(screen.kept);
  // The module's dependency expression, for the Interfaces tab: the one the screen opened with,
  // or one an opening from the tree gives it later.
  // @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.dependencies
  pane.dependencies = codeScreenDependencies(screen);
  onCodeScreenDependencies(screen, (outline) => {
    pane.dependencies = outline;
  });
  // The names every review gives a GUID, for the Interfaces tab.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  void codeAnalyses()
    .guidRegistry()
    .then(
      (registry) => {
        pane.guidRegistry = registry;
      },
      () => undefined
    );
  readCodeScreenFrom(screen, () => pane.record());
  // The reading's code index, which the store made: read as soon as the reading is open.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  pane.indexSource = codeAnalyses().codeIndex;
  // The module's description, read after the pane is drawn; a screen opened afresh opens on it.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.open
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  pane.loadModuleDescription(moduleDescription, screen.kept);
  // The rows of the record sections, from the reading's review document.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  pane.loadModuleRecords(moduleRecords, () =>
    codeAnalyses()
      .registerPins()
      .catch(() => new Map())
  );
  // The run-time data of the chip read the module was opened from, for the Data tab: read
  // wherever the pane is made — opened from the tree, by the agent, restored — so every route
  // shows the same.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.open
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  pane.readChipRead(() => chipReadAfterModule(seams.origin));
  panes.set(screen, pane);
  return pane;
}

/**
 * The bytes of the dump a Code panel's pane was taken out of, from where its module starts, as
 * long as a chip read: what the panel's Data tab reads an EC chip read's run-time data from.
 * Undefined without a parent, or where its bytes cannot be read.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+ChipRead.swift#PaneViewModel.chipReadAfterModule
 * @upstream-differs read from the parent's session in the session host, so asynchronously
 */
// help: panel.uefi.ec-runtime-data
export async function chipReadAfterModule(
  origin: DocumentOrigin | undefined
): Promise<Uint8Array | undefined> {
  const parent = origin?.parentView;
  if (origin === undefined || parent === undefined) return undefined;
  const start = origin.sourceRange[0];
  if (start >= parent.size) return undefined;
  const length = Math.min(ECRuntimeLayout.chipSize, parent.size - start);
  try {
    return await parent.read(start, length);
  } catch {
    return undefined;
  }
}

/**
 * The module description the manifest's reading names, as Markdown; undefined when it names none,
 * or the store cannot give it as text.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.moduleDescription
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore.swift#ContentStore.moduleDescription
 */
async function moduleDescription(manifest: AnalysisManifest): Promise<string | undefined> {
  const digest = manifest.reading?.description;
  if (digest === undefined) return undefined;
  try {
    // Text that is not UTF-8 is an invalid object.
    return new TextDecoder("utf-8", { fatal: true }).decode(await codeAnalyses().object(digest));
  } catch {
    return undefined;
  }
}

/**
 * The records of the review document the manifest's reading names; undefined when it names none,
 * or the document cannot be read.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.moduleRecords
 */
async function moduleRecords(manifest: AnalysisManifest): Promise<ModuleRecords | undefined> {
  const digest = manifest.reading?.review;
  if (digest === undefined) return undefined;
  try {
    return ModuleRecords.of(await codeAnalyses().object(digest));
  } catch {
    return undefined;
  }
}

/**
 * A Code panel's middle: the code pane over the part's bytes, joined to them — an instruction
 * selects its bytes, a byte selection shows the instruction that holds it, a function is the
 * dump's main zone — and saying when the module no longer matches the analysis.
 *
 * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
 * @upstream-differs the bytes a name stands for are selected, without upstream's find-indicator
 * plate; the revisions are G141's
 */
export function CodeScreenView({
  screen,
  pane,
  read,
  size,
  origin,
  onSelectRange,
  onRevealRange,
  dump,
}: {
  readonly screen: CodeScreen;
  readonly pane: PaneId;
  /** Reads the part's bytes, which are the module's. */
  readonly read: (at: number, length: number) => Promise<Uint8Array>;
  readonly size: number;
  readonly origin: DocumentOrigin | undefined;
  readonly onSelectRange: (range: ModuleRange) => void;
  /** Brings the dump to a range without selecting it. */
  readonly onRevealRange: (range: ModuleRange) => void;
  /** The dump, told of each selection made in it. */
  readonly dump: (onSelection: (selection: { start: number; end: number }) => void) => ReactNode;
}) {
  const [controller, setController] = useState(() => panes.get(screen));
  const [failed, setFailed] = useState(false);

  // The module's bytes, read once: the listing's offsets and a global's bytes are measured in them.
  useEffect(() => {
    if (controller !== undefined) return;
    let current = true;
    read(0, size).then(
      (bytes) => {
        if (current) {
          setController(paneFor(screen, bytes, { pane, origin, onSelectRange, onRevealRange }));
        }
      },
      () => {
        if (current) setFailed(true);
      }
    );
    return () => {
      current = false;
    };
  }, [controller, read, size, screen, pane, origin, onSelectRange, onRevealRange]);

  // The panel shown on a function marks it as the dump's zone, with no click.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.open
  useEffect(() => {
    controller?.focusSelectedFunction();
  }, [controller]);

  // The bytes no longer the ones analysed: said over the code. The parent's news asks again.
  useEffect(() => {
    if (controller === undefined || origin === undefined) return;
    let current = true;
    const ask = () =>
      void origin.state().then((state) => {
        if (current) controller.setStale(state !== "intact");
      });
    ask();
    const stop = origin.onParentChanged(ask);
    return () => {
      current = false;
      stop();
    };
  }, [controller, origin]);

  // The analysis server back after the index could not be read: it is read again from it.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  useEffect(() => {
    if (controller === undefined) return;
    // Upstream hears of the location only when its state changes; the store also says when the
    // settings or a heartbeat came, so only a change into `connected` reads again.
    let was = codeAnalysisStore.getSnapshot().status?.state.kind;
    return codeAnalysisStore.subscribe(() => {
      const now = codeAnalysisStore.getSnapshot().status?.state.kind;
      const arrived = now === "connected" && was !== "connected";
      was = now;
      if (arrived) controller.readIndexAgain(codeAnalyses().codeIndex);
    });
  }, [controller]);

  // The panel's bar searches this pane's code while it is here.
  // @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.contentChanged
  useEffect(() => {
    if (controller === undefined) return;
    const surface = surfaceOf(pane);
    setSearchedCode(surface, controller);
    return () => setSearchedCode(surface, undefined, controller);
  }, [controller, pane]);

  const onSelection = (selection: { start: number; end: number }) =>
    controller?.selectModuleRange({ start: selection.start, end: selection.end });
  if (controller === undefined) {
    // The dump is shown while the bytes are read, and alone if they cannot be.
    return failed ? dump(() => {}) : null;
  }
  return <CodePane controller={controller} surface={surfaceOf(pane)} dump={dump(onSelection)} />;
}
