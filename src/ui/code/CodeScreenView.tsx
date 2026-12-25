import { type ReactNode, useEffect, useState } from "react";
import { AnnotationCode } from "@/core/agent/agentAnnotation";
import { analysisLoadProblem } from "@/core/codeAnalysis/codeAnalysisShell";
import { CodeAddress, type CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import type { CodeLocation } from "@/core/codeAnalysis/codeLocation";
import { CodeModel, type ModuleRange } from "@/core/codeAnalysis/codeModel";
import type { AnalysisManifest, SHA256Digest } from "@/core/codeAnalysis/models";
import { ModuleRecords } from "@/core/codeAnalysis/moduleRecords";
import { L } from "@/core/localization/localization";
import type { CodeScreenState } from "@/core/workspace/workspace";
import { ECRuntimeLayout } from "@/firmware/ecRuntimeData/ecRuntimeData";
import { agentAnnotationStore, allAnnotations } from "@/state/agent/agentAnnotationStore";
import { agentService } from "@/state/agent/agentService";
import { revealAnnotationCards } from "@/state/agent/annotationWindows";
import { codeAnalysisStore } from "@/state/codeAnalysisStore";
import {
  type CodeScreen,
  carryCodeScreenFrom,
  codeScreenDependencies,
  drawsCodeScreen,
  giveCodeScreenDependencies,
  onCodeScreenDependencies,
  onCodeScreenPlace,
  readCodeScreenFrom,
  showsCode,
  storedReading,
  takeAskedCodeScreenPlace,
} from "@/state/codeScreen";
import type { DocumentOrigin } from "@/state/documentOrigin";
import { readCodeDependencies } from "@/state/firmwareStore";
import { showNotesLeaving } from "@/state/navigationStore";
import { askNote } from "@/state/noteFormStore";
import { showWrapNotice } from "@/state/noticeStore";
import { setSearchedCode } from "@/state/searchStore";
import { recordUsage } from "@/state/usageStatistics";
import {
  type PaneId,
  paneState,
  reportAlert,
  setPaneCode,
  surfaceOf,
} from "@/state/workspaceStore";
import { CODE_RANGE_ZONE, clearCodeRange, publishZones } from "@/state/zoneStore";
import { codeAnalyses, observeCodeAnalyses } from "@/tools/codeAnalysisSource";
import { codeImageModule } from "@/tools/uefi/uefiCodeOpening";
import { CodePane, codeTitleBarHelp } from "@/ui/code/CodePane";
import { keptFunctionOrder, keptOnlyOpenWay } from "@/ui/code/codeNavigatorSettings";
import type { CodeNote } from "@/ui/code/codeNote";
import {
  type CodeHistory,
  CodePaneController,
  type RevisionChoice,
} from "@/ui/code/codePaneController";
import { CodeRevisionSeen } from "@/ui/code/codeRevisionSeen";
import { revisionDescription, revisions } from "@/ui/code/codeStoreRevisions";

/**
 * The pane each screen is drawn by, made once: a panel folded and raised again, or redrawn, finds
 * the reader where they were, their way back with them.
 */
const panes = new WeakMap<CodeScreen, CodePaneController>();

/** What the pane asks of the panel holding it: its bytes selected and shown. */
export interface ScreenSeams {
  readonly pane: PaneId;
  /** Where the part's bytes came from: the dump a chip read's run-time data is read from. */
  readonly origin: DocumentOrigin | undefined;
  readonly onSelectRange: (range: ModuleRange) => void;
  /** The bytes a name in the C stands for: selected, shown and plated in the dump. */
  readonly onPointBytes: (range: ModuleRange) => void;
  /** The dump brought to a range, the selection left as it is. */
  readonly onRevealRange: (range: ModuleRange) => void;
}

/**
 * The panel each pane is joined to now: what its selections and zones go to. A screen that moves
 * — a Code panel carried into a slot of the window — keeps its pane, and the join is made again
 * to where it is shown. Kept by the pane, which stays the same across a new reading drawn in it,
 * where the screen does not.
 */
const joins = new WeakMap<CodePaneController, { current: ScreenSeams }>();

/**
 * Joins the pane drawing `screen` to the panel showing it now. A screen shown afresh in its new
 * place then marks its function as that dump's zone, as one first drawn does.
 *
 * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
 * @upstream-differs the pane's callbacks read the join, which is replaced, where upstream sets
 * the callbacks again: a controller's seams are given once, as it is made
 */
export function joinScreenSeams(pane: CodePaneController, seams: ScreenSeams): void {
  const join = joins.get(pane);
  // Every pane is made by `paneFor`, which joins it: a pane without a join is a bug, not a pane
  // to leave where it was.
  if (join === undefined) throw new Error("A code pane was made without its join.");
  join.current = seams;
}

/**
 * The pane drawing `screen` over the module's `bytes`: made the first time, then the same one,
 * joined again to the panel showing it (`joinScreenSeams`).
 *
 * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#presentCodeScreen
 */
export function paneFor(
  screen: CodeScreen,
  bytes: Uint8Array,
  given: ScreenSeams
): CodePaneController {
  const drawn = panes.get(screen);
  if (drawn !== undefined) {
    joinScreenSeams(drawn, given);
    return drawn;
  }
  const join = { current: given };
  // What the pane asks goes to wherever the screen is shown now.
  const seams = {
    get pane() {
      return join.current.pane;
    },
    get origin() {
      return join.current.origin;
    },
    onSelectRange: (range: ModuleRange) => join.current.onSelectRange(range),
    onPointBytes: (range: ModuleRange) => join.current.onPointBytes(range),
    onRevealRange: (range: ModuleRange) => join.current.onRevealRange(range),
  };
  // The pane, once made: a later reading drawn in it reads its functions from its own artifact.
  let made: CodePaneController | undefined;
  const pane = new CodePaneController(
    screen.manifest,
    CodeModel.withModuleBytes(screen.artifact, bytes),
    {
      // The code of a cut artifact's function, read as it is shown.
      // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeRevisions
      loadFunctions: (entries) =>
        codeAnalyses().functions(entries, (made?.manifest ?? screen.manifest).artifact.sha256),
      selectRange: (range) => seams.onSelectRange(range),
      // The bytes a name in the C stands for get the find indicator's yellow plate, so the eye
      // finds them in the dump.
      // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
      pointBytes: (range) => seams.onPointBytes(range),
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
      // A type, a table, a constant or a group of variables shown takes the function's zone
      // away; a tool-module's map is left alone.
      // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
      clearFocus: () => clearCodeRange(seams.pane),
      // A table's or a group of variables' bytes as the zones, each datum by its name; the first
      // is the focused one, and the dump is brought to it.
      // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.focusCodeRanges
      // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
      focusRanges: (ranges) => {
        const first = ranges[0];
        if (first === undefined) return;
        const zones = ranges.flatMap((each, index) =>
          each.range.end <= each.range.start
            ? []
            : [
                {
                  id: index === 0 ? CODE_RANGE_ZONE : `${CODE_RANGE_ZONE}.${index}`,
                  name: each.name,
                  start: each.range.start,
                  end: each.range.end,
                },
              ]
        );
        const focus = zones[0];
        if (focus !== undefined) publishZones(seams.pane, { zones, focus: focus.id });
        seams.onRevealRange(first.range);
      },
    },
    screen.kept,
    { order: keptFunctionOrder(), onlyOpenWay: keptOnlyOpenWay() }
  );
  made = pane;
  joins.set(pane, join);
  // A note on the code is the person's as one on the dump is: the same form, the same panel.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  pane.onAnnotate = (location, name) => annotateCode(seams.pane, location, name);
  pane.onOpenNote = (id) => {
    showNotesLeaving(seams.pane);
    revealAnnotationCards([id]);
  };
  // A step through a name's occurrences that went round shows the plate a wrapped search shows.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  pane.onWrapOccurrences = (forward) => showWrapNotice(forward ? "forward" : "backward");
  // The marks go first: the function the place opens on is open, and its mark goes with the
  // selection. The pane is joined to the store before it is drawn: the records of the last launch
  // are read before the pane's own opening can note anything.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#presentCodeScreen
  joinScreen(screen, pane);
  pane.setNewMarks(screen.newMarks ?? []);
  pane.restoreComparisons(screen.comparisons ?? new Map(), screen.newMarks);
  // The annotations on the module's code, shown at their places.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  applyCodeNotes(pane);
  pane.present(screen.kept, screen.openCalls, screen.place);
  // The module's description, read after the pane is drawn; a screen opened afresh opens on it.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.open
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  pane.loadModuleDescription(moduleDescription, screen.kept, screen.place);
  // A place an opening asked of the panel before it was ever drawn — open but folded, or restored
  // folded — is where it goes now, as a drawn panel is moved at once.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.openCode
  const asked = takeAskedCodeScreenPlace(screen);
  if (asked !== undefined) pane.goTo(asked);
  // The rows of the record sections, from the reading's review document.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  loadRecords(pane);
  // The run-time data of the chip read the module was opened from, for the Data tab: read
  // wherever the pane is made — opened from the tree, by the agent, restored — so every route
  // shows the same.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.open
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
  pane.readChipRead(() => chipReadAfterModule(seams.origin));
  // A Code panel that did not come by way of the UEFI tree — one the workspace brings back —
  // reads its module's dependency expression from the parent dump's tree; a screen that carries
  // one shows it (`joinScreen`), in a panel and in a tab alike.
  // @upstream ByteRipperApp/Fragments/FragmentPanels+Dependencies.swift#CodePaneView.showDependencies
  const parent = seams.origin?.parent;
  if (codeScreenDependencies(screen) === undefined && parent !== undefined) {
    readDependencies(pane, screen, seams.pane, parent);
  }
  return pane;
}

/**
 * Hands the code pane the annotations on its module's code, from whatever dump they were made on:
 * a note is about the code, and the same module's code is the same wherever it is.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.applyCodeNotes
 * @upstream-differs one pane at a time, each listening for itself: the web's panes are not held in
 * one list the tab walks
 */
export function applyCodeNotes(pane: CodePaneController): void {
  const module = pane.manifest.module.sha256.hex;
  pane.setNotes(
    allAnnotations().flatMap((annotation): CodeNote[] => {
      const code = annotation.code;
      if (code === undefined || code.module !== module) return [];
      return [
        {
          id: annotation.id,
          title: annotation.title,
          note: annotation.note,
          location: AnnotationCode.location(code),
          byPerson: annotation.author === "person",
        },
      ];
    })
  );
}

/**
 * The code pane's Add Annotation…: asks for a title and a note — the place's name suggested — and
 * puts them on the place in the code, in the dump the panel was opened over; the Annotations panel
 * then comes up.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.annotateCode
 */
// help: panel.code.annotate
function annotateCode(pane: PaneId, location: CodeLocation, name: string): void {
  // The words upstream's, the window the panel it is here, as the dump's form says.
  askNote({
    message: L("Add Annotation"),
    information: L(
      "The annotation is shown beside the code and listed in the Annotations panel. A double-click on it opens the code here."
    ),
    button: L("Add"),
    title: name,
    note: "",
    done: (title, note) =>
      void agentService.annotationTools.addCodeNote(title, note, location, pane, name).then(
        () => {
          recordUsage({ kind: "noteAction", action: "add" });
          showNotesLeaving(pane);
        },
        () =>
          reportAlert(
            L("Could not add the annotation"),
            L("The module of this code was not found in the dump it was opened over."),
            "problem"
          )
      ),
  });
}

/**
 * Reads the module's dependency expression from the parent dump's tree once that is ready, so the
 * Interfaces tab of a Code panel that did not come by way of the tree shows it as one opened from
 * the tree does. The panel opens at once; the expression follows. A parent with no UEFI image, or
 * a module the tree does not find, leaves the tab as it is.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Dependencies.swift#CodePaneView.readDependencies
 * @upstream-differs given to the screen the pane draws by then (`giveCodeScreenDependencies`), which
 * a redraw carries on: the web's redraw draws the pane from its screen
 */
function readDependencies(
  pane: CodePaneController,
  screen: CodeScreen,
  shownIn: PaneId,
  parent: PaneId
): void {
  const fileName = paneState(parent)?.file.name ?? "";
  // Wanted only while the pane has none and is still drawn: asked once the tree is ready, before
  // the module is looked for in it, and again on the answer.
  const wanted = () => pane.dependencies === undefined && !pane.isDisposed;
  void readCodeDependencies(parent, codeImageModule(screen.manifest), fileName, wanted).then(
    (outline) => {
      if (outline === undefined || !wanted()) return;
      const now = paneState(shownIn)?.code;
      const shown = showsCode(now) && panes.get(now.screen) === pane ? now.screen : screen;
      giveCodeScreenDependencies(shown, outline);
      pane.dependencies = outline;
    },
    () => undefined
  );
}

/**
 * Joins `screen` to the pane drawing it: the dependency expression the Interfaces tab shows, the
 * names every review gives a GUID, the reader's choices the workspace reads, and the reading's
 * code index — what a pane is given for each reading it draws.
 *
 * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeRevisions
 */
function joinScreen(
  screen: CodeScreen,
  pane: CodePaneController,
  previous?: { readonly revision: number; readonly artifact: CodeArtifact }
): void {
  panes.set(screen, pane);
  // What reads the panel's pane once it is on screen — an agent's `open_code` — is told.
  drawsCodeScreen(screen, pane);
  // The module's dependency expression, for the Interfaces tab: the one the screen opened with,
  // or one an opening from the tree gives it later.
  // @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.dependencies
  pane.dependencies = codeScreenDependencies(screen);
  onCodeScreenDependencies(screen, (outline) => {
    pane.dependencies = outline;
  });
  // A place an opening of the module asks the open panel to go to: a link to the code from the
  // UEFI tree's run-time data.
  // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openCode
  onCodeScreenPlace(screen, (location) => pane.goTo(location));
  // The names every review gives a GUID, for the Interfaces tab: an answer for a reading the pane
  // has since left is let go.
  const generation = pane.readingGeneration;
  void codeAnalyses()
    .guidRegistry()
    .then(
      (registry) => {
        if (pane.readingGeneration === generation) pane.guidRegistry = registry;
      },
      () => undefined
    );
  readCodeScreenFrom(screen, () => pane.record());
  carryCodeScreenFrom(screen, () => ({
    comparisons: new Map(pane.keptComparisons),
    newMarks: pane.newMarks,
    openCalls: pane.openCallEntries,
  }));
  // The reading's code index, which the store made: read as soon as the reading is open.
  pane.indexSource = codeAnalyses().codeIndex;
  wireCodeRevisions(pane, previous);
}

/**
 * The dump bar's revision picker: the module's history read from the store, and the code of the
 * revision chosen in it. `previous` is the revision this pane replaced when a later one arrived.
 *
 * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeRevisions
 */
function wireCodeRevisions(
  pane: CodePaneController,
  given?: { readonly revision: number; readonly artifact: CodeArtifact }
): void {
  // An artifact shown from its index holds no code to compare with: that revision is read from
  // the store like any other.
  const previous = given?.artifact.functions.some((fn) => CodeFunction.codeIsPending(fn))
    ? undefined
    : given;
  const manifest = pane.manifest;
  const generation = pane.readingGeneration;
  const analyses = codeAnalyses();
  const module = manifest.module.sha256;
  const recipe = manifest.recipe.id;
  let digests = new Map<number, SHA256Digest>();
  const failedPicks = new Map<number, unknown>();
  // The dump bar tells a download from this machine's own work.
  const downloading = (revision: number) => (underWay: boolean) =>
    pane.noteRevisionDownload(revision, underWay);
  // The records of the last launch, read before anything can write: the pane's own `present`
  // notes the function it opens on, and that note — taken over a map the pane has not been given
  // yet — would run ahead of this read and leave nothing to compare with.
  const kept = CodeRevisionSeen.records(module, recipe);
  // What the reader has had in front of them is kept function by function, so a revision that
  // arrived while the app was closed still puts the functions it changed up as New — against the
  // code they last saw.
  pane.onSeenChanged = (records) => CodeRevisionSeen.save(records, module, recipe);
  pane.onChooseRevision = (revision) => {
    // The function it was picked for: the code may take long enough to read that the reader has
    // moved on.
    const fn = pane.openFunctionEntry;
    if (revision === undefined) {
      pane.setComparisonRevision(undefined, undefined, true, fn);
      return;
    }
    if (previous !== undefined && previous.revision === revision) {
      pane.setComparisonRevision(revision, previous.artifact, true, fn);
      return;
    }
    const digest = digests.get(revision);
    if (digest === undefined) {
      pane.setComparisonRevision(undefined, undefined, true, fn);
      return;
    }
    void pane.compareWithPickedRevision(revision, async () => {
      try {
        return await analyses.revisionCode(
          digest,
          revision,
          fn === undefined ? undefined : new CodeAddress(fn),
          downloading(revision)
        );
      } catch (error) {
        failedPicks.set(revision, error);
        return undefined;
      }
    });
  };
  // What a store answered stays in the dump bar; a connection that failed answered nothing, and
  // the cloud shows it.
  pane.onRevisionUnreadable = (revision) => {
    if (!failedPicks.has(revision)) return;
    const failure = failedPicks.get(revision);
    failedPicks.delete(revision);
    const words = analysisLoadProblem(failure);
    if (words !== undefined) pane.showRevisionProblem(words);
  };
  const history = pane.whileWorking(L("Reading the module's revisions…"), () =>
    revisions(manifest, analyses)
  );
  // The description at a revision, for the description's comparison: "" for a revision that had
  // none.
  pane.onReadDescription = async (revision) => {
    const descriptions = (await history).descriptions;
    if (!descriptions.has(revision)) return undefined;
    const digest = descriptions.get(revision);
    if (digest === undefined) return "";
    return revisionDescription(digest, analyses);
  };
  // What a New mark compares with is read when a function asks for it, and for that function: a
  // revision's code is the size of the whole analysis.
  pane.onReadRevision = async (revision, fn) => {
    if (previous !== undefined && previous.revision === revision) return previous.artifact;
    const options = (await history).options;
    const digest = options.find((option) => option.choice.revision === revision)?.artifact;
    if (digest === undefined) return undefined;
    try {
      return await analyses.revisionCode(digest, revision, fn, downloading(revision));
    } catch {
      return undefined;
    }
  };
  void history.then(async (loaded) => {
    if (pane.readingGeneration !== generation) return;
    const options = loaded.options;
    digests = new Map();
    for (const option of options) {
      if (!digests.has(option.choice.revision)) {
        digests.set(option.choice.revision, option.artifact);
      }
    }
    const choices: RevisionChoice[] = options.map((option) => option.choice);
    if (previous !== undefined) {
      const at = choices.findIndex((choice) => choice.revision === previous.revision);
      const found = choices[at];
      if (found !== undefined) choices[at] = { ...found, hasCode: true };
      else
        choices.unshift({
          revision: previous.revision,
          title: `r${previous.revision}`,
          hasCode: true,
        });
    }
    pane.setRevisionChoices(choices, manifest.reading?.rev, {
      knowsRevisions: loaded.hasHistory,
      currentChanged: loaded.currentChanged,
      currentChangedDescription: loaded.currentChangedDescription,
    });

    // The functions the last launch saw at another revision than the one on screen are New
    // against the revision their record names, and the records say which without any code. A
    // record whose revision the store holds no code for cannot be compared, and its function
    // waits unseen.
    const named = new Set([...kept.values()].map((record) => record.revision));
    const available = new Set([...named].filter((revision) => digests.has(revision)));
    const inHand = new Map<number, CodeArtifact>();
    if (previous !== undefined && named.has(previous.revision)) {
      available.add(previous.revision);
      inHand.set(previous.revision, previous.artifact);
    }
    pane.restoreSeen(kept, inHand, available);
    // Only a function with no record takes code to judge.
    for (;;) {
      const revision = pane.nextRevisionToSettle;
      if (revision === undefined) break;
      const digest = digests.get(revision);
      let read: CodeArtifact | undefined;
      if (digest !== undefined) {
        const fn = pane.functionToSettle;
        read = await pane.whileReadingRevision(revision, () =>
          analyses.revisionCode(digest, revision, fn, downloading(revision)).catch(() => undefined)
        );
      }
      if (pane.readingGeneration !== generation) return;
      pane.settleUnrecorded(revision, read);
    }
  });
}

/**
 * Reads the rows of the record sections for the reading the pane shows, with the register
 * registry's pins for a GPIO record.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodePaneView.loadModuleDescription
 */
function loadRecords(pane: CodePaneController): void {
  pane.loadModuleRecords(moduleRecords, () =>
    codeAnalyses()
      .registerPins()
      .catch(() => new Map())
  );
}

/**
 * The store changed: the code screen `pane` shows, whose analysis now names another artifact or
 * reading — a review published again, a re-run that replaced it — is drawn from it, where the
 * reader is when the store has answered. A screen whose analysis is unchanged, or gone, stays as
 * it is. Of several asks for one screen the last asked is the one drawn, in whatever order the
 * store answers: an earlier one's answer, or its failure, is let go.
 *
 * @upstream ByteRipperApp/Fragments/CodeStoreFollower.swift#CodeStoreFollower.changed
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.redrawCodeScreen
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.redrawCode
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.codeManifests
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.drawAnalysis
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.codeRedraws
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.Entry.redraws
 * @upstream-differs each screen on screen follows the page's index, where upstream's window
 * follows the store's folder for every screen and panel of its tab; the asks are counted by the
 * screen, where upstream counts them by the panel and by the tab: a pane here takes a new screen
 * for each reading, and an ask for the one before is no ask for it
 */
export async function codeStoreChanged(pane: PaneId): Promise<void> {
  const code = paneState(pane)?.code;
  if (!showsCode(code)) return;
  const shown = code.screen;
  const controller = panes.get(shown);
  if (controller === undefined) return;
  const analyses = codeAnalyses();
  // The newest reading the page's index holds, read as the change is seen: no look at the store
  // that began earlier can name an older one after it (`CodeStoreFollower.scans`).
  // @upstream ByteRipperApp/Fragments/CodeStoreFollower.swift#CodeStoreFollower.scans
  const manifest = storedReading(analyses.index, shown.manifest);
  if (manifest === undefined) return;
  const ask = (redraws.get(shown) ?? 0) + 1;
  redraws.set(shown, ask);
  // Whether the screen is still the one asked for, after the store answered, and this the last
  // ask for it: the pane may have gone, or taken another screen, or been asked for a later
  // analysis.
  const stillShown = (): boolean => {
    const now = paneState(pane)?.code;
    return showsCode(now) && now.screen === shown && redraws.get(shown) === ask;
  };
  let artifact: CodeArtifact;
  try {
    artifact = await analyses.artifact(manifest);
  } catch (error) {
    if (!stillShown()) return;
    // The pane keeps the analysis it has, and says why in the dump bar; a connection that failed
    // says nothing there, the cloud shows it.
    controller.recipeLoadFailed(analysisLoadProblem(error));
    return;
  }
  if (!stillShown()) return;
  // The screen as it stands now, not as it stood when the store was asked: the reader went on
  // meanwhile — the function, the instruction, ASM or C, the lines each function was left at, the
  // Search tab (`captureCodeScreenState`, `drawAnalysis`); Back and Forward, by address, carried
  // over to the new reading.
  const kept = controller.record();
  const history = controller.carriedHistory;
  redrawCodeScreen(pane, shown, controller, manifest, artifact, kept, history);
}

/**
 * How many times another analysis was asked for, by the screen asked for: the last asked is the
 * one drawn, in whatever order the store answers.
 */
const redraws = new WeakMap<CodeScreen, number>();

/**
 * Draws `manifest`'s artifact in the pane already drawing `shown`: only the data changes, never
 * the views — the navigator's tab, its filter, the description open or not and the dump stay as
 * the reader left them — at the place `kept` took, with the same ASM/C side.
 *
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.redrawCodeScreen
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.replaceCodeScreen
 */
function redrawCodeScreen(
  pane: PaneId,
  shown: CodeScreen,
  controller: CodePaneController,
  manifest: AnalysisManifest,
  artifact: CodeArtifact,
  kept: Omit<CodeScreenState, "manifest">,
  history: CodeHistory
): void {
  const next: CodeScreen = {
    manifest,
    artifact,
    kept,
    dependencies: codeScreenDependencies(shown),
    // What the screen holds as it stands now, not as it stood when the store was asked: the marks
    // the reader has not opened yet stay with it, or a redraw of a reading that did not move would
    // take them.
    comparisons: new Map(controller.keptComparisons),
    newMarks: controller.newMarks,
    openCalls: controller.openCallEntries,
  };
  // A later revision of the same reading: the pane drawn next compares with the one it replaced.
  // Another recipe is a different reading, not a revision.
  const before = shown.manifest.reading?.rev;
  const now = manifest.reading?.rev;
  const previous =
    shown.manifest.recipe.id === manifest.recipe.id &&
    before !== undefined &&
    now !== undefined &&
    now > before
      ? { revision: before, artifact: controller.model.artifact }
      : undefined;
  controller.adoptReading(
    manifest,
    CodeModel.withModuleBytes(artifact, controller.model.moduleBytes)
  );
  controller.loadModuleDescription(moduleDescription);
  loadRecords(controller);
  // A later revision of the same reading: the functions it changed wear New until opened.
  if (previous !== undefined) controller.markRevisionChange(previous.artifact, previous.revision);
  joinScreen(next, controller, previous);
  setPaneCode(pane, { kind: "screen", screen: next });
  // The marks and the comparisons go first: the function the place opens on is open, and is
  // compared as it was left (`presentCodeScreen`).
  controller.setNewMarks(next.newMarks ?? []);
  controller.restoreComparisons(next.comparisons ?? new Map(), next.newMarks);
  controller.present(next.kept, next.openCalls);
  controller.focusSelectedFunction();
  controller.adoptHistory(history);
  // The notes are placed again in the new reading's functions.
  // @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.redrawCodeScreen
  applyCodeNotes(controller);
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
 */
export function CodeScreenView({
  screen,
  pane,
  read,
  size,
  origin,
  onSelectRange,
  onPointBytes,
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
  /** Selects and shows the bytes a name in the C stands for, with the find indicator's plate. */
  readonly onPointBytes: (range: ModuleRange) => void;
  /** Brings the dump to a range without selecting it. */
  readonly onRevealRange: (range: ModuleRange) => void;
  /**
   * The dump, told of each selection made in it, with what its title bar shows before the panel's
   * own buttons: the code's help, while there is code to read.
   */
  readonly dump: (
    onSelection: (selection: { start: number; end: number }) => void,
    headerAccessory?: ReactNode
  ) => ReactNode;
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
          setController(
            paneFor(screen, bytes, { pane, origin, onSelectRange, onPointBytes, onRevealRange })
          );
        }
      },
      () => {
        if (current) setFailed(true);
      }
    );
    return () => {
      current = false;
    };
  }, [controller, read, size, screen, pane, origin, onSelectRange, onPointBytes, onRevealRange]);

  // A screen shown on another pane than the one its pane was joined to — a Code panel carried into
  // a slot of the window — is joined again to this one: its selections and zones go here.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  useEffect(() => {
    if (controller === undefined) return;
    joinScreenSeams(controller, { pane, origin, onSelectRange, onPointBytes, onRevealRange });
  }, [controller, pane, origin, onSelectRange, onPointBytes, onRevealRange]);

  // An annotation on code changed: the panel shows it, as upstream's window does on the agent
  // service's news.
  // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.applyCodeNotes
  useEffect(() => {
    if (controller === undefined) return;
    applyCodeNotes(controller);
    return agentAnnotationStore.subscribe(() => applyCodeNotes(controller));
  }, [controller]);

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

  // The store changed — a review published again, a re-run that replaced it: the screen is drawn
  // from the reading it holds now, where the reader was.
  // @upstream ByteRipperApp/Fragments/CodeStoreFollower.swift#CodeStoreFollower.follow
  // @upstream-differs also looked at as the pane is drawn: a panel folded into its pill is not on
  // the page, so it hears nothing while folded — upstream's folded panel keeps its view and is
  // drawn again with the rest of the tab
  useEffect(() => {
    if (controller === undefined) return;
    void codeStoreChanged(pane);
    return observeCodeAnalyses(() => void codeStoreChanged(pane));
  }, [controller, pane]);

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
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  return (
    <CodePane
      controller={controller}
      surface={surfaceOf(pane)}
      dump={dump(onSelection, codeTitleBarHelp())}
    />
  );
}
