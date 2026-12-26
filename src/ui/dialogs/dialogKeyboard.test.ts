import { describe, expect, it } from "vitest";
import { keyboardBackAfterDialog, keyboardToDump } from "@/ui/dialogs/Dialog";

/**
 * Where the keyboard goes when a dialog has gone. The browser gives it back to what had it before
 * the dialog opened, which for a command chosen in a menu is the menu's item, gone with the menu:
 * it would stay on the page's body. It goes back to what had it before the menu — a dump, a tool's
 * tree, a list — while that is still there and can take it, and to the dump in front only when
 * nothing had it, or what had it has gone; a command that named the dump has it given there.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.focusActiveHexView
 */
describe("the keyboard after a dialog", () => {
  const body = { id: "body" } as unknown as HTMLElement;

  /** A page whose active element follows what was focused, and an element that can take it. */
  function page(active: unknown = body) {
    const at = { activeElement: active as Element | null, body };
    const element = (connected = true, takes = true) => {
      const one = {
        isConnected: connected,
        focus() {
          if (takes) at.activeElement = one as unknown as Element;
        },
      };
      return one;
    };
    return { at, element };
  }

  it("goes back to what had it before the menu, a tool's tree say", () => {
    const { at, element } = page();
    const tree = element();
    const given: unknown[] = [];
    keyboardBackAfterDialog(at, tree, (pane) => given.push(pane ?? "front"));
    expect(at.activeElement).toBe(tree);
    expect(given, "never into a dump the person was not at").toEqual([]);
  });

  it("goes to the dump in front when what had it is gone, or cannot take it", () => {
    for (const before of [page().element(false), page().element(true, false)]) {
      const { at } = page();
      const given: unknown[] = [];
      keyboardBackAfterDialog(at, before, (pane) => given.push(pane ?? "front"));
      expect(given).toEqual(["front"]);
    }
  });

  it("goes to the dump in front when nothing had it", () => {
    const { at } = page(null);
    const given: unknown[] = [];
    keyboardBackAfterDialog(at, undefined, (pane) => given.push(pane ?? "front"));
    expect(given).toEqual(["front"]);
  });

  it("stays where the browser gave it back, when that was somewhere", () => {
    const { at, element } = page({ id: "dump" });
    const tree = element();
    const given: unknown[] = [];
    keyboardBackAfterDialog(at, tree, (pane) => given.push(pane ?? "front"));
    expect(given).toEqual([]);
    expect(at.activeElement).toEqual({ id: "dump" });
  });

  // Go To gives the dump the keyboard by name, as upstream's does.
  // @upstream ByteRipperApp/Window/SurfaceHost+GoTo.swift#SurfaceHost.goTo
  it("goes to the dump a command named, whatever had it before", () => {
    const { at, element } = page({ id: "button" });
    const tree = element();
    const focused: unknown[] = [];
    keyboardToDump("part:1", true, (pane) => focused.push(pane));
    expect(focused, "not while its dialog is up").toEqual([]);
    const given: unknown[] = [];
    keyboardBackAfterDialog(at, tree, (pane) => given.push(pane ?? "front"));
    expect(given).toEqual(["part:1"]);
    keyboardToDump("a", false, (pane) => focused.push(pane));
    expect(focused, "and at once with none up").toEqual(["a"]);
  });
});
