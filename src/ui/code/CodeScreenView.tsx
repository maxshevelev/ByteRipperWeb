import { type ReactNode, useEffect, useState } from "react";
import type { ModuleRange } from "@/core/codeAnalysis/codeModel";
import { agentAnnotationStore } from "@/state/agent/agentAnnotationStore";
import { codeAnalysisStore } from "@/state/codeAnalysisStore";
import type { CodeScreen } from "@/state/codeScreen";
import type { DocumentOrigin } from "@/state/documentOrigin";
import { setSearchedCode } from "@/state/searchStore";
import { type PaneId, surfaceOf } from "@/state/workspaceStore";
import {
  codeAnalyses,
  moduleDescription,
  observeCodeAnalyses,
  observeTranslations,
} from "@/tools/codeAnalysisSource";
import { CodePane, codeTitleBarHelp } from "@/ui/code/CodePane";
import {
  applyCodeNotes,
  codeStoreChanged,
  joinScreenSeams,
  paneFor,
  paneOfScreen,
} from "@/ui/code/codeScreenWiring";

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
  const [controller, setController] = useState(() => paneOfScreen(screen));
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

  // Another translation of the description may be there to read.
  // @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.reloadTranslations
  useEffect(() => {
    if (controller === undefined) return;
    return observeTranslations(() => controller.reloadTranslations(moduleDescription));
  }, [controller]);

  // The analysis server back after the index could not be read: it is read again from it.
  // @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#wireCodeScreen
  useEffect(() => {
    if (controller === undefined) return;
    // Upstream hears of the location only when its state changes; the store also says when the
    // settings or a heartbeat came, so only a change into `connected`, its list copied, reads again.
    const isReady = (): boolean => {
      const { status } = codeAnalysisStore.getSnapshot();
      return status?.state.kind === "connected" && status.copyingList !== true;
    };
    let was = isReady();
    return codeAnalysisStore.subscribe(() => {
      const now = isReady();
      const arrived = now && !was;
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
