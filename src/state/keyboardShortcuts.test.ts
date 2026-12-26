import { afterEach, describe, expect, it, vi } from "vitest";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { type DesktopFiles, installDesktopFilesForTesting } from "@/platform/desktop/desktopFiles";
import { installDesktopOwnWindowsForTesting } from "@/platform/desktop/desktopWindows";
import {
  forgetShortcutBindings,
  menuOrder,
  shortcutConventions,
  shortcutLabel,
} from "@/state/keyboardShortcuts";

/** A PC's browser, or the desktop shell on one. */
function onAPC(shell: boolean): void {
  vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Windows" });
  installDesktopFilesForTesting(shell ? ({} as DesktopFiles) : null);
  forgetShortcutBindings();
}

describe("the Default profile's keys by edition", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    installDesktopFilesForTesting();
    forgetShortcutBindings();
  });

  it("are a Windows application's in the shell on a PC", () => {
    onAPC(true);
    expect(shortcutConventions()).toBe("windows");
    expect(shortcutLabel(MenuCommandID.close)).toBe("Ctrl+F4");
    expect(shortcutLabel(MenuCommandID.closeWindow)).toBe("Alt+F4");
    expect(shortcutLabel(MenuCommandID.redo)).toBe("Ctrl+Y");
    expect(shortcutLabel(MenuCommandID.findNext)).toBe("F3");
    expect(shortcutLabel(MenuCommandID.goTo)).toBe("Ctrl+G");
    expect(shortcutLabel(MenuCommandID.back)).toBe("Alt+Left");
    expect(shortcutLabel(MenuCommandID.insertMode)).toBe("Ins");
    expect(shortcutLabel(MenuCommandID.compareWith)).toBe("Ctrl+Shift+O");
  });

  it("stay a Mac's, Ctrl for ⌘, in a browser on a PC", () => {
    onAPC(false);
    expect(shortcutConventions()).toBe("mac");
    expect(shortcutLabel(MenuCommandID.goTo)).toBe("Ctrl+L");
    expect(shortcutLabel(MenuCommandID.findNext)).toBe("Ctrl+G");
    expect(shortcutLabel(MenuCommandID.compareWith)).toBe("Ctrl+Alt+O");
  });
});

describe("the commands of a window of the app's own", () => {
  afterEach(() => installDesktopOwnWindowsForTesting());

  it("list the Analysis Server tab in the shell alone", () => {
    installDesktopOwnWindowsForTesting(null);
    expect(menuOrder()).not.toContain(MenuCommandID.analysisServer);
    installDesktopOwnWindowsForTesting({} as never);
    expect(menuOrder()).toContain(MenuCommandID.analysisServer);
  });
});
