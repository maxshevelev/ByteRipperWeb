import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { closePart, openPart, workspaceStore } from "@/state/workspaceStore";
import { foldOnEscape } from "@/ui/shell/escapeFold";

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({ ...state, parts: {}, dock: EMPTY_DOCK }));
});

/** A press of `key`, recording whether it was taken. */
const press = (key = "Escape") => {
  const event = {
    key,
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
  };
  return event;
};

/**
 * Escape over a raised panel folds it — unless a dialog is up, whose key it is: the question over
 * the panel is answered first, and the panel stays.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.cancelOperation
 */
describe("Escape over a raised panel", () => {
  it("folds the panel", () => {
    openPart(new Uint8Array(4), "part");
    expect(workspaceStore.getSnapshot().dock.expanded).toBeDefined();
    let folded = 0;
    const event = press();

    foldOnEscape(
      event,
      () => false,
      () => folded++
    );

    expect(folded).toBe(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves the panel, and the key, to a dialog that is up", () => {
    openPart(new Uint8Array(4), "part");
    let folded = 0;
    const event = press();

    foldOnEscape(
      event,
      () => true,
      () => folded++
    );

    expect(folded).toBe(0);
    expect(event.defaultPrevented, "the browser closes the dialog on it").toBe(false);
  });

  it("does nothing with no panel up, or for another key", () => {
    let folded = 0;
    foldOnEscape(
      press(),
      () => false,
      () => folded++
    );
    openPart(new Uint8Array(4), "part");
    foldOnEscape(
      press("Enter"),
      () => false,
      () => folded++
    );
    expect(folded).toBe(0);
  });
});
