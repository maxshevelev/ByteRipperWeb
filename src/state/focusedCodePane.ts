import { codeScreenFor, codeScreenPane, tabCodeScreen } from "@/state/codeScreen";
import { createStore } from "@/state/store";
import { workspaceStore } from "@/state/workspaceStore";

/**
 * What the window's commands ask of the code pane that has the keyboard: Back and Forward walk the
 * code's own jumps first, and Find Next and Find Previous step through a highlighted name.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.focusedCodePane
 * @upstream-differs the page has no responder chain: the pane says when it takes the keyboard and
 * when it gives it to something else
 */
export interface FocusedCodePane {
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  goBack(): void;
  goForward(): void;
  readonly answersFindNext: boolean;
  goToOccurrence(forward: boolean): void;
  subscribe(listener: () => void): () => void;
}

let focused: FocusedCodePane | undefined;
let stopFollowing: (() => void) | undefined;

/** Counts the changes of the pane in front and of what it can do, for what draws the commands. */
export const focusedCodeStore = createStore(0);

const bump = () => focusedCodeStore.update((count) => count + 1);

/**
 * The code pane that has the keyboard, or none. `leaving` lets a pane give it up only while it
 * is the one in front.
 */
export function setFocusedCodePane(
  pane: FocusedCodePane | undefined,
  leaving?: FocusedCodePane
): void {
  if (pane === undefined && leaving !== undefined && focused !== leaving) return;
  if (pane === focused) return;
  stopFollowing?.();
  focused = pane;
  stopFollowing = pane?.subscribe(bump);
  bump();
}

/**
 * The code pane the window's Back and Forward mean: the one with the keyboard; else the Code
 * panel that is up — with the keyboard somewhere else, as after a click on a link — and with no
 * panel up, the tab's code screen.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.focusedCodePane
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.codePanes
 */
export function focusedCodePane(): FocusedCodePane | undefined {
  if (focused !== undefined) return focused;
  const state = workspaceStore.getSnapshot();
  const front = state.dock.expanded;
  // The panel that is up, else the tab's own screen.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.frontCodePane
  const slot = tabCodeScreen(state.panes);
  const screen =
    front !== undefined
      ? codeScreenFor(`part:${front}`)
      : slot === undefined
        ? undefined
        : codeScreenFor(slot);
  const pane = screen === undefined ? undefined : codeScreenPane(screen);
  follow(pane);
  return pane;
}

/**
 * A code pane was drawn: the pane in front may be it now, so what draws the commands asks again.
 *
 * @web-only the commands are drawn from what they say, not asked as a menu opens
 */
export function noteCodePaneDrawn(): void {
  bump();
}

/** The pane in front without the keyboard, followed so what draws the commands is told of it. */
let followed: FocusedCodePane | undefined;
let stopFollowingFront: (() => void) | undefined;

/** @web-only the commands are drawn from what they say, not asked as a menu opens */
function follow(pane: FocusedCodePane | undefined): void {
  if (pane === followed) return;
  stopFollowingFront?.();
  followed = pane;
  stopFollowingFront = pane?.subscribe(bump);
}

/** The code pane Find Next and Find Previous step through, while a name is highlighted in it. */
export function codeFindSteps(): FocusedCodePane | undefined {
  return focused?.answersFindNext === true ? focused : undefined;
}
