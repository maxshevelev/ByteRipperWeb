import { createStore } from "@/state/store";

/**
 * What the window's commands ask of the code pane that has the keyboard: Back and Forward walk the
 * code's own jumps first, and Find Next and Find Previous step through a highlighted name.
 *
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.focusedCodePane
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

/** @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.focusedCodePane */
export function focusedCodePane(): FocusedCodePane | undefined {
  return focused;
}

/** The code pane Find Next and Find Previous step through, while a name is highlighted in it. */
export function codeFindSteps(): FocusedCodePane | undefined {
  return focused?.answersFindNext === true ? focused : undefined;
}
