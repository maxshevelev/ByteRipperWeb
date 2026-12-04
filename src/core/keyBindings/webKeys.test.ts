import { describe, expect, it } from "vitest";
import { shortcut } from "@/core/keyBindings/keyShortcut";
import { catalogueBindings } from "@/core/keyBindings/shortcutCatalog";
import {
  browserReservedShortcuts,
  isBrowserReserved,
  isShellReserved,
  type ShortcutKeyEvent,
  shortcutFromKeyEvent,
} from "@/core/keyBindings/webKeys";

const press = (
  key: string,
  code: string,
  held: Partial<ShortcutKeyEvent> = {}
): ShortcutKeyEvent => ({
  key,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...held,
});

const storage = (event: ShortcutKeyEvent, platform: "mac" | "windows") =>
  shortcutFromKeyEvent(event, platform)?.storageString;

describe("a key event read as a shortcut", () => {
  it("reads ⌘ as primary on a Mac and Ctrl everywhere else", () => {
    expect(storage(press("s", "KeyS", { metaKey: true }), "mac")).toBe("primary+s");
    expect(storage(press("s", "KeyS", { ctrlKey: true }), "windows")).toBe("primary+s");
    expect(storage(press("f", "KeyF", { metaKey: true, ctrlKey: true }), "mac")).toBe(
      "control+primary+f"
    );
    // The Windows key is the system's.
    expect(storage(press("s", "KeyS", { metaKey: true }), "windows")).toBeUndefined();
  });

  it("reads Insert, and Alt with an arrow", () => {
    expect(storage(press("Insert", "Insert"), "windows")).toBe("insert");
    expect(storage(press("ArrowLeft", "ArrowLeft", { altKey: true }), "windows")).toBe(
      "option+left"
    );
  });

  it("reads Shift on a letter as a modifier and on a sign as the sign it types", () => {
    expect(storage(press("S", "KeyS", { metaKey: true, shiftKey: true }), "mac")).toBe(
      "shift+primary+s"
    );
    expect(storage(press("?", "Slash", { metaKey: true, shiftKey: true }), "mac")).toBe(
      "primary+?"
    );
  });

  it("reads the key Option composed a character with", () => {
    expect(storage(press("¬", "KeyL", { metaKey: true, altKey: true }), "mac")).toBe(
      "option+primary+l"
    );
    expect(storage(press("≠", "Equal", { metaKey: true, altKey: true }), "mac")).toBe(
      "option+primary+="
    );
  });

  it("reads a letter of another alphabet as the Latin letter of its key", () => {
    expect(storage(press("с", "KeyC", { ctrlKey: true }), "windows")).toBe("primary+c");
  });

  it("reads a letter the same with Caps Lock on: Shift is the Shift key's alone", () => {
    expect(storage(press("S", "KeyS", { ctrlKey: true }), "windows")).toBe("primary+s");
    expect(storage(press("S", "KeyS", { metaKey: true }), "mac")).toBe("primary+s");
    expect(storage(press("s", "KeyS", { ctrlKey: true, shiftKey: true }), "windows")).toBe(
      "shift+primary+s"
    );
  });

  it("makes no shortcut of a key typed with AltGr", () => {
    const altGr = (key: string, code: string) =>
      press(key, code, {
        ctrlKey: true,
        altKey: true,
        getModifierState: (modifier) => modifier === "AltGraph",
      });
    expect(storage(altGr("@", "KeyQ"), "windows")).toBeUndefined();
    expect(storage(altGr("€", "KeyE"), "windows")).toBeUndefined();
    // Ctrl+Alt held as themselves is still a chord.
    expect(storage(press("e", "KeyE", { ctrlKey: true, altKey: true }), "windows")).toBe(
      "option+primary+e"
    );
  });

  it("reads a German keyboard by the letters it types", () => {
    // Z and Y swap places: the letter is the shortcut, not the key's US name.
    expect(storage(press("z", "KeyY", { ctrlKey: true }), "windows")).toBe("primary+z");
    expect(storage(press("y", "KeyZ", { ctrlKey: true }), "windows")).toBe("primary+y");
    // Its own letters are keys of their own, never the US sign that sits there.
    expect(storage(press("ü", "BracketLeft", { ctrlKey: true }), "windows")).toBeUndefined();
    expect(storage(press("ö", "Semicolon", { ctrlKey: true }), "windows")).toBeUndefined();
    expect(storage(press("ß", "Minus", { ctrlKey: true }), "windows")).toBeUndefined();
    expect(storage(press("ü", "BracketLeft", { metaKey: true }), "mac")).toBeUndefined();
  });

  it("reads function keys, Del and the arrows", () => {
    expect(storage(press("F3", "F3"), "windows")).toBe("F3");
    expect(storage(press("F3", "F3", { shiftKey: true }), "mac")).toBe("shift+F3");
    expect(storage(press("Delete", "Delete"), "windows")).toBe("forward-delete");
    expect(storage(press("ArrowRight", "ArrowRight", { altKey: true, metaKey: true }), "mac")).toBe(
      "option+primary+right"
    );
  });

  it("makes no shortcut of Return, Tab, Space, Escape, ⌫ or a modifier alone", () => {
    for (const [key, code] of [
      ["Enter", "Enter"],
      ["Tab", "Tab"],
      [" ", "Space"],
      ["Escape", "Escape"],
      ["Backspace", "Backspace"],
      ["Shift", "ShiftLeft"],
      ["Meta", "MetaLeft"],
    ] as const) {
      expect(storage(press(key, code, { metaKey: true }), "mac"), key).toBeUndefined();
    }
  });
});

describe("the chords a browser keeps", () => {
  it("include the tabs and windows on every platform", () => {
    for (const platform of ["mac", "windows"] as const) {
      for (const chord of ["primary+t", "primary+n", "primary+w", "shift+primary+n", "primary+1"]) {
        expect(isBrowserReserved(shortcut(chord), platform), `${platform} ${chord}`).toBe(true);
      }
    }
    expect(isBrowserReserved(shortcut("primary+s"), "mac")).toBe(false);
  });

  it("include closing the tab, Alt+F4 and clearing the history on Windows, and not on a Mac", () => {
    for (const chord of ["primary+F4", "option+F4", "shift+primary+forward-delete", "F11", "F12"]) {
      expect(isBrowserReserved(shortcut(chord), "windows"), chord).toBe(true);
      expect(isBrowserReserved(shortcut(chord), "mac"), chord).toBe(false);
    }
  });

  it("keep the shell's quit, hide and close chords apart from the browser's", () => {
    for (const chord of ["primary+q", "primary+h", "option+primary+h"]) {
      expect(isShellReserved(shortcut(chord), "mac"), chord).toBe(true);
    }
    expect(isShellReserved(shortcut("option+F4"), "windows")).toBe(true);
    expect(isShellReserved(shortcut("primary+w"), "mac")).toBe(false);
    expect(isShellReserved(shortcut("primary+q"), "windows")).toBe(false);
  });

  it("leave a Mac's ⌘? to the page", () => {
    expect(isBrowserReserved(shortcut("primary+?"), "mac")).toBe(false);
  });

  it("leave HxD's keys alone", () => {
    const hxd = catalogueBindings("hxd", []);
    for (const command of [
      "menu.edit.find-next",
      "menu.edit.find-previous",
      "menu.edit.go-to",
      "menu.edit.paste",
      "menu.edit.paste-insert",
      "menu.edit.delete-bytes",
      "menu.edit.select-block",
      "menu.edit.redo",
    ]) {
      const keyed = hxd.get(command);
      expect(keyed, command).toBeDefined();
      for (const platform of ["mac", "windows"] as const) {
        expect(
          browserReservedShortcuts(platform).some((reserved) => keyed?.equals(reserved)),
          `${platform} ${command}`
        ).toBe(false);
      }
    }
  });
});
