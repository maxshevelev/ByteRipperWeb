import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { type DesktopFiles, installDesktopFilesForTesting } from "@/platform/desktop/desktopFiles";
import { forgetShortcutBindings, shortcutLabel, shortcutPlatform } from "@/state/keyboardShortcuts";
import { settingsStore } from "@/state/settingsStore";
import {
  dispatchShortcutKey,
  forgetPasteInsert,
  publishMenuCommands,
  takePasteInsert,
} from "@/ui/shell/shortcutDispatcher";

/**
 * The menu bar for the keyboard: the chosen profile names the command, and the command's row runs.
 * The suite runs in Node, which reports the machine's platform: a primary chord is pressed with ⌘
 * on a Mac and with Ctrl elsewhere. The page's elements are stood in for by the two questions the dispatcher asks
 * of one — `instanceof Element` and `closest` — so no DOM dependency is brought in.
 *
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testChoosingAProfileAppliesIt
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testHxDMovesTheKeysOfTheMenuBar
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testAMenuAnswersBareFunctionKeys
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testUnderHxDATextFieldStillPastesOnCommandV
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testUnderHxDForwardDeleteStaysWithTheText
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testUnderHxDForwardDeleteStaysWithAViewThatIsNotTheDump
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testFunctionKeysStillReachTheMenuFromText
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testAConflictGivesTheKeyToTheFirstCommandOnly
 * @upstream ByteRipperTests/KeyboardShortcutsTests.swift#KeyboardShortcutsTests.testTheMenuBarAnswersABareKeyBeforeTheFocusedView
 * @upstream ByteRipperTests/GoToBookmarksTests.swift#GoToBookmarksTests.testForwardDeleteStillRemovesABookmarkUnderHxD
 * @upstream-differs the rows are published to the dispatcher by hand, where upstream's tests drive
 * the app's own menu bar
 */

/**
 * An element that is a dump (`.hex-scroller`), a text field (`input`), a toolbar's button
 * (`.toolbar`), or none of them (a list).
 */
class StandIn {
  readonly kind: "dump" | "field" | "list" | "toolbar";
  readonly tagName = "DIV";
  constructor(kind: "dump" | "field" | "list" | "toolbar") {
    this.kind = kind;
  }
  closest(selector: string): StandIn | null {
    const wanted = {
      dump: ".hex-scroller",
      field: "input",
      list: "[role=listbox]",
      toolbar: ".toolbar",
    }[this.kind];
    return selector.split(",").some((one) => one.trim() === wanted) ? this : null;
  }
}

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.Element ??= StandIn;
  g.HTMLElement ??= class {};
});

const ran: string[] = [];
// Node reports the machine's own platform, so a primary chord is ⌘ on a Mac and Ctrl elsewhere.
const mac = shortcutPlatform() === "mac";
const row = (command: string) => ({
  label: command,
  command,
  onSelect: () => {
    ran.push(command);
  },
});

function choose(choice: "default" | "hxd" | "custom", custom?: string): void {
  settingsStore.update((state) => ({ ...state, shortcutChoice: choice, shortcutsCustom: custom }));
  forgetShortcutBindings();
}

interface Pressed {
  defaultPrevented: boolean;
}

function press(
  target: StandIn,
  key: string,
  code: string,
  modifiers: { primary?: boolean; shiftKey?: boolean; ctrlAlt?: boolean } = {}
): Pressed {
  const event = {
    key,
    code,
    target,
    metaKey: modifiers.primary === true && mac,
    altKey: modifiers.ctrlAlt === true,
    ctrlKey: (modifiers.primary === true && !mac) || modifiers.ctrlAlt === true,
    shiftKey: modifiers.shiftKey === true,
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {},
  };
  dispatchShortcutKey(event as unknown as KeyboardEvent);
  return event;
}

describe("the shortcut dispatcher", () => {
  const dump = new StandIn("dump");
  const field = new StandIn("field");
  const list = new StandIn("list");

  beforeEach(() => {
    ran.length = 0;
    publishMenuCommands("test", [
      row(MenuCommandID.find),
      row(MenuCommandID.findNext),
      row(MenuCommandID.goTo),
      row(MenuCommandID.deleteBytes),
      row(MenuCommandID.selectAll),
      row(MenuCommandID.undo),
    ]);
  });

  afterEach(() => {
    choose("default");
  });

  it("runs the command the chosen profile gives the key", () => {
    choose("default");
    const event = press(dump, "l", "KeyL", { primary: true });
    expect(ran).toEqual([MenuCommandID.goTo]);
    expect(event.defaultPrevented).toBe(true);
    expect(shortcutLabel(MenuCommandID.goTo)).toBe(mac ? "⌘L" : "Ctrl+L");

    choose("hxd");
    ran.length = 0;
    press(dump, "g", "KeyG", { primary: true });
    press(dump, "F3", "F3");
    expect(ran).toEqual([MenuCommandID.goTo, MenuCommandID.findNext]);
    expect(shortcutLabel(MenuCommandID.findNext)).toBe("F3");
  });

  // @web-only Alt codes, on a PC keyboard in the application for Windows
  it("leaves Alt with the keypad's digits to a text field, which types a character by its code", () => {
    vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Windows" });
    installDesktopFilesForTesting({} as DesktopFiles);
    try {
      choose(
        "custom",
        JSON.stringify({ base: "default", changes: { "menu.edit.go-to": "option+1" } })
      );
      const alt = (target: StandIn, code: string) => {
        const event = {
          key: "1",
          code,
          target,
          metaKey: false,
          altKey: true,
          ctrlKey: false,
          shiftKey: false,
          defaultPrevented: false,
          preventDefault() {
            event.defaultPrevented = true;
          },
          stopPropagation() {},
        };
        dispatchShortcutKey(event as unknown as KeyboardEvent);
      };
      alt(field, "Numpad1");
      expect(ran).toEqual([]);
      alt(field, "Digit1");
      alt(dump, "Numpad1");
      expect(ran).toEqual([MenuCommandID.goTo, MenuCommandID.goTo]);
    } finally {
      vi.unstubAllGlobals();
      installDesktopFilesForTesting();
    }
  });

  // @web-only the shell's menu answers Select All, but off a Mac the page hears the key first
  it("runs Select All from the dump in the shell on Windows, whose menu never hears Ctrl+A", () => {
    const shellRow = { ...row(MenuCommandID.selectAll), shellKey: true };
    const ctrlA = (target: StandIn, metaKey: boolean) => {
      const event = {
        key: "a",
        code: "KeyA",
        target,
        metaKey,
        altKey: false,
        ctrlKey: !metaKey,
        shiftKey: false,
        defaultPrevented: false,
        preventDefault() {
          event.defaultPrevented = true;
        },
        stopPropagation() {},
      };
      dispatchShortcutKey(event as unknown as KeyboardEvent);
      return event;
    };
    installDesktopFilesForTesting({} as DesktopFiles);
    try {
      publishMenuCommands("test", [shellRow]);
      vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Windows" });
      choose("default");
      const event = ctrlA(dump, false);
      expect(ran).toEqual([MenuCommandID.selectAll]);
      expect(event.defaultPrevented).toBe(true);
      // A field and a list still select their own; with the toolbar's button, or with nothing
      // focused, it is the active pane's bytes, as the menu's on a Mac.
      ctrlA(field, false);
      ctrlA(list, false);
      expect(ran).toEqual([MenuCommandID.selectAll]);
      expect(ctrlA(new StandIn("toolbar"), false).defaultPrevented).toBe(true);
      ctrlA({} as StandIn, false);
      expect(ran).toEqual([
        MenuCommandID.selectAll,
        MenuCommandID.selectAll,
        MenuCommandID.selectAll,
      ]);

      vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Macintosh" });
      choose("default");
      ran.length = 0;
      expect(ctrlA(dump, true).defaultPrevented).toBe(false);
      expect(ran).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      installDesktopFilesForTesting();
    }
  });

  it("follows a custom profile", () => {
    choose(
      "custom",
      JSON.stringify({ base: "default", changes: { "menu.edit.go-to": "primary+j" } })
    );
    press(dump, "j", "KeyJ", { primary: true });
    press(dump, "l", "KeyL", { primary: true });
    expect(ran).toEqual([MenuCommandID.goTo]);
  });

  it("leaves a text field its own editing keys", () => {
    choose("default");
    const event = press(field, "a", "KeyA", { primary: true });
    press(field, "z", "KeyZ", { primary: true });
    expect(ran).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
    press(dump, "a", "KeyA", { primary: true });
    expect(ran).toEqual([MenuCommandID.selectAll]);
  });

  it("leaves Select All to whatever holds the keyboard, outside the dump", () => {
    choose("default");
    const event = press(list, "a", "KeyA", { primary: true });
    expect(ran).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it("never runs a Ctrl+Alt character from a text field, which is how AltGr types there", () => {
    // ⌃⌥E on a Mac, Ctrl+Alt+E on a PC: the chord a layout without AltGr's own report types € on.
    const chord = mac ? "control+option+e" : "option+primary+e";
    choose("custom", JSON.stringify({ base: "default", changes: { "menu.edit.go-to": chord } }));
    const event = press(field, "e", "KeyE", { ctrlAlt: true });
    expect(ran).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
    press(dump, "e", "KeyE", { ctrlAlt: true });
    expect(ran).toEqual([MenuCommandID.goTo]);
  });

  // The browser's Edit menu raises ⌘V's paste a round trip after the key, not in its own task.
  it("keeps ⌘V's Paste Insert for the paste that follows, until another key or a press", async () => {
    choose("hxd");
    takePasteInsert();
    press(dump, "v", "KeyV", { primary: true });
    await new Promise((settle) => setTimeout(settle, 5));
    expect(takePasteInsert()).toBe(true);
    expect(takePasteInsert()).toBe(false);

    press(dump, "v", "KeyV", { primary: true });
    forgetPasteInsert();
    expect(takePasteInsert()).toBe(false);

    press(dump, "v", "KeyV", { primary: true });
    press(dump, "k", "KeyK", { primary: true, shiftKey: true });
    expect(takePasteInsert()).toBe(false);

    choose("default");
    press(dump, "v", "KeyV", { primary: true });
    expect(takePasteInsert()).toBe(false);
  });

  it("gives Del to Delete Bytes from the dump only", () => {
    choose("hxd");
    press(field, "Delete", "Delete");
    expect(ran).toEqual([]);
    press(dump, "Delete", "Delete");
    expect(ran).toEqual([MenuCommandID.deleteBytes]);
  });

  it("leaves ⌦ to a list under HxD, where it removes the selected row", () => {
    // The Go To form's bookmark list: Delete Bytes must not take its key.
    choose("hxd");
    const event = press(list, "Delete", "Delete");
    expect(ran).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it("lets a function key reach the menu from a text field", () => {
    choose("hxd");
    press(field, "F3", "F3");
    expect(ran).toEqual([MenuCommandID.findNext]);
  });

  it("gives a shared key to the first command in menu order only", () => {
    choose(
      "custom",
      JSON.stringify({ base: "default", changes: { "menu.edit.go-to": "primary+f" } })
    );
    press(dump, "f", "KeyF", { primary: true });
    expect(ran).toEqual([MenuCommandID.find]);
    expect(shortcutLabel(MenuCommandID.goTo)).toBeUndefined();
  });

  it("does nothing for a key no command has", () => {
    choose("default");
    const event = press(dump, "k", "KeyK", { primary: true, shiftKey: true });
    expect(ran).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });
});
