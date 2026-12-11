import { afterEach, describe, expect, it, vi } from "vitest";
import { takeDropFocus } from "@/platform/desktop/desktopWindows";

/** Files dropped from another app bring the app forward with the window they fell on. */
describe("a drop's focus", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // @upstream ByteRipperTests/DropFocusTests.swift#DropFocusTests.testADropFromAnotherAppActivatesTheAppAndItsWindow
  it("asks the shell to bring the app forward with this window", () => {
    const takeFocus = vi.fn();
    const focus = vi.fn();
    vi.stubGlobal("window", { byteripperDesktop: { takeDropFocus: takeFocus }, focus });

    takeDropFocus();

    expect(takeFocus).toHaveBeenCalledOnce();
    expect(focus).not.toHaveBeenCalled();
  });

  it("in a browser asks only for the page's focus", () => {
    const focus = vi.fn();
    vi.stubGlobal("window", { focus });

    takeDropFocus();

    expect(focus).toHaveBeenCalledOnce();
  });
});
