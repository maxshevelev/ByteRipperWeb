import { afterEach, describe, expect, it } from "vitest";
import { type CodeScreen, drawsCodeScreen } from "@/state/codeScreen";
import {
  codeFindSteps,
  type FocusedCodePane,
  focusedCodeStore,
  setFocusedCodePane,
} from "@/state/focusedCodePane";
import {
  canNavigateBack,
  canNavigateForward,
  navigateBack,
  navigateForward,
} from "@/state/navigationStore";
import type { CodePaneController } from "@/ui/code/codePaneController";

/** A code pane as the window's commands see it, counting what they asked of it. */
function stand(canGoBack: boolean, answersFindNext = false) {
  const asked: string[] = [];
  const listeners = new Set<() => void>();
  const pane: FocusedCodePane & { asked: string[]; change(): void } = {
    asked,
    canGoBack,
    canGoForward: false,
    answersFindNext,
    goBack: () => asked.push("back"),
    goForward: () => asked.push("forward"),
    goToOccurrence: (forward) => asked.push(forward ? "next" : "previous"),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change() {
      for (const listener of listeners) listener();
    },
  };
  return pane;
}

afterEach(() => setFocusedCodePane(undefined));

describe("the code pane with the keyboard", () => {
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.navigateBack
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.canNavigateBack
  it("takes View ▸ Back first, and leaves the tab's history the rest", () => {
    const pane = stand(true);
    setFocusedCodePane(pane);
    expect(canNavigateBack()).toBe(true);
    navigateBack();
    expect(pane.asked).toEqual(["back"]);
    // Nothing ahead in the code: Forward is the tab's.
    expect(canNavigateForward()).toBe(false);
    navigateForward();
    expect(pane.asked).toEqual(["back"]);
  });

  it("is the menus' target only while it has the keyboard, and says when it changes", () => {
    const pane = stand(true, true);
    const before = focusedCodeStore.getSnapshot();
    setFocusedCodePane(pane);
    expect(codeFindSteps()).toBe(pane);
    pane.change();
    expect(focusedCodeStore.getSnapshot()).toBe(before + 2);
    // Another pane giving it up does not take this one's place away.
    setFocusedCodePane(undefined, stand(false));
    expect(codeFindSteps()).toBe(pane);
    setFocusedCodePane(undefined, pane);
    expect(codeFindSteps()).toBeUndefined();
    expect(canNavigateBack()).toBe(false);
  });
});

describe("the code pane in front without the keyboard", () => {
  // A pane drawn may be the one in front now: what draws the commands is told.
  // @web-only the commands are drawn from what they say, not asked as a menu opens
  it("tells the commands when a code pane is drawn", () => {
    const before = focusedCodeStore.getSnapshot();
    drawsCodeScreen({} as CodeScreen, stand(true) as unknown as CodePaneController);
    expect(focusedCodeStore.getSnapshot()).toBe(before + 1);
  });
});
