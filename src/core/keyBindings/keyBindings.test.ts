import { describe, expect, it } from "vitest";
import { KeyShortcut, MOD, shortcut } from "@/core/keyBindings/keyShortcut";
import {
  catalogueBindings,
  MenuCommandID,
  SHORTCUT_PROFILES,
  STANDARD_SHORTCUTS,
  toolCommand,
  WINDOWS_CHANGES,
} from "@/core/keyBindings/shortcutCatalog";
import { displayString } from "@/core/keyBindings/shortcutDisplay";
import {
  conflictResponder,
  findConflicts,
  resolveConflicts,
  shortcutProblem,
} from "@/core/keyBindings/shortcutRules";
import { CustomShortcuts, shortcutChoiceFrom } from "@/core/keyBindings/shortcutSettings";

/** Ported from `KeyBindingsTests.swift`. */

const read = (storage: string) => KeyShortcut.fromStorage(storage);

describe("a shortcut", () => {
  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#KeyShortcutTests.testStoredFormReadsBack
  it("reads its stored form back", () => {
    for (const text of [
      "primary+s",
      "shift+primary+s",
      "shift+F3",
      "forward-delete",
      "option+primary+left",
      "control+primary+f",
      "primary+plus",
      "primary+?",
      "primary+,",
      "F20",
    ]) {
      expect(read(text)?.storageString, text).toBe(text);
    }
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#KeyShortcutTests.testStoredFormRefusesWhatIsNotAShortcut
  it("refuses a stored form that is not a shortcut", () => {
    for (const text of [
      "",
      "primary+",
      "primary+shift",
      "F21",
      "F0",
      "meta+a",
      "primary+primary+a",
      "primary+ab",
      "primary+ ",
      "shift+primary+/",
      "shift+primary+?",
    ]) {
      expect(read(text), text).toBeUndefined();
    }
  });

  // AppKit's "S" is ⇧S, and ⇧⌘/ is ⌘?: one chord, one shortcut.
  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#KeyShortcutTests.testNormalFormMakesOneChordOneShortcut
  it("makes one chord one shortcut", () => {
    expect(new KeyShortcut({ kind: "character", character: "S" }, MOD.primary).storageString).toBe(
      new KeyShortcut({ kind: "character", character: "s" }, MOD.primary | MOD.shift).storageString
    );
    expect(
      new KeyShortcut({ kind: "character", character: "?" }, MOD.primary | MOD.shift).storageString
    ).toBe(new KeyShortcut({ kind: "character", character: "?" }, MOD.primary).storageString);
    // Shift stays on a key that types nothing.
    expect(new KeyShortcut({ kind: "function", number: 3 }, MOD.shift).modifiers).toBe(MOD.shift);
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#KeyShortcutTests.testDisplayOnBothPlatforms
  it("is drawn for both platforms", () => {
    const goTo = shortcut("option+primary+l");
    expect(displayString(goTo, "mac")).toBe("⌥⌘L");
    expect(displayString(goTo, "windows")).toBe("Ctrl+Alt+L");
    const findPrevious = shortcut("shift+F3");
    expect(displayString(findPrevious, "mac")).toBe("⇧F3");
    expect(displayString(findPrevious, "windows")).toBe("Shift+F3");
    expect(displayString(shortcut("forward-delete"), "mac")).toBe("⌦");
    expect(displayString(shortcut("forward-delete"), "windows")).toBe("Del");
    expect(displayString(shortcut("option+shift+primary+right"), "mac")).toBe("⌥⇧⌘→");
    // No Windows key stands for ⌃.
    expect(displayString(shortcut("control+primary+f"), "windows")).toBe("⌃+Ctrl+F");
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#KeyShortcutTests.testRules
  it("keeps the rules", () => {
    expect(shortcutProblem(shortcut("a"))).toBe("needsCommandModifier");
    expect(shortcutProblem(shortcut("option+a"))).toBe("needsCommandModifier");
    expect(shortcutProblem(shortcut("left"))).toBe("needsCommandModifier");
    expect(shortcutProblem(shortcut("primary+left"))).toBe("reservedForCaret");
    expect(shortcutProblem(shortcut("shift+primary+down"))).toBe("reservedForCaret");
    expect(shortcutProblem(shortcut("option+primary+left"))).toBeUndefined();
    expect(shortcutProblem(shortcut("F3"))).toBeUndefined();
    expect(shortcutProblem(shortcut("forward-delete"))).toBeUndefined();
    expect(shortcutProblem(shortcut("control+a"))).toBeUndefined();
    expect(shortcutProblem(shortcut("control+primary+f"), "windows")).toBe("unavailableOnPlatform");
    expect(shortcutProblem(shortcut("control+primary+f"), "mac")).toBeUndefined();
  });
});

describe("the shipped profiles", () => {
  const tools = ["uefi", "me", "fit"];

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#ShortcutProfileTests.testShippedProfilesHaveNoConflictsAndKeepTheRules
  it("have no conflicts and keep the rules", () => {
    for (const profile of SHORTCUT_PROFILES) {
      const bindings = catalogueBindings(profile, tools);
      expect(findConflicts(bindings, []), profile).toEqual([]);
      for (const [command, keyed] of bindings) {
        expect(shortcutProblem(keyed, "mac"), `${profile} ${command} ${keyed}`).toBeUndefined();
      }
    }
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#ShortcutProfileTests.testToolsTakeTheDigits
  // @upstream-differs None has no key here: primary+0 is the browser's and the shell's Actual Size
  it("give the tools the digits", () => {
    const bindings = catalogueBindings("default", tools);
    expect(bindings.get(MenuCommandID.noTool)).toBeUndefined();
    expect(bindings.get(toolCommand("uefi"))?.storageString).toBe("primary+1");
    expect(bindings.get(toolCommand("fit"))?.storageString).toBe("primary+3");
    const many = Array.from({ length: 12 }, (_, index) => `t${index}`);
    const withMany = catalogueBindings("default", many);
    expect(withMany.get(toolCommand("t8"))?.storageString).toBe("primary+9");
    // Digits run out at nine.
    expect(withMany.get(toolCommand("t9"))).toBeUndefined();
  });

  // The keys in the HxD screenshots, Ctrl read as primary.
  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#ShortcutProfileTests.testHxDProfile
  it("give HxD its keys", () => {
    const hxd = catalogueBindings("hxd", tools);
    const expected: Record<string, string> = {
      [MenuCommandID.undo]: "primary+z",
      [MenuCommandID.cut]: "primary+x",
      [MenuCommandID.copy]: "primary+c",
      [MenuCommandID.pasteInsert]: "primary+v",
      [MenuCommandID.paste]: "primary+b",
      [MenuCommandID.deleteBytes]: "forward-delete",
      [MenuCommandID.selectBlock]: "primary+e",
      [MenuCommandID.selectAll]: "primary+a",
      [MenuCommandID.find]: "primary+f",
      [MenuCommandID.findNext]: "F3",
      [MenuCommandID.findPrevious]: "shift+F3",
      [MenuCommandID.goTo]: "primary+g",
    };
    for (const [command, keyed] of Object.entries(expected)) {
      expect(hxd.get(command)?.storageString, command).toBe(keyed);
    }
    expect(hxd.get(MenuCommandID.useSelectionForFind)).toBeUndefined();
    // The rest stays Default.
    expect(hxd.get(MenuCommandID.save)?.storageString).toBe("primary+s");
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#ShortcutProfileTests.testConflictsInMenuOrder
  it("settle a conflict in menu order", () => {
    const bindings = catalogueBindings("default", []);
    bindings.set(MenuCommandID.goTo, shortcut("primary+g"));
    const order = [MenuCommandID.findNext, MenuCommandID.goTo];
    const conflicts = findConflicts(bindings, order);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.commands).toEqual([MenuCommandID.findNext, MenuCommandID.goTo]);
    const resolved = resolveConflicts(bindings, order);
    expect(resolved.get(MenuCommandID.findNext)?.storageString).toBe("primary+g");
    expect(resolved.get(MenuCommandID.goTo)).toBeUndefined();
    // Reversed order, reversed winner.
    const reversed = findConflicts(bindings, [...order].reverse());
    expect(reversed[0] && conflictResponder(reversed[0])).toBe(MenuCommandID.goTo);
  });
});

describe("the custom profile", () => {
  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#CustomShortcutsTests.testChangesOverTheBase
  it("is changes over its base", () => {
    const custom = new CustomShortcuts("hxd")
      .set(shortcut("primary+k"), MenuCommandID.find, [])
      .set(undefined, MenuCommandID.save, []);
    const bindings = custom.bindings([]);
    expect(bindings.get(MenuCommandID.find)?.storageString).toBe("primary+k");
    expect(bindings.get(MenuCommandID.save)).toBeUndefined();
    // The base shows through.
    expect(bindings.get(MenuCommandID.findNext)?.storageString).toBe("F3");
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#CustomShortcutsTests.testSettingTheBaseShortcutForgetsTheChange
  it("forgets a change that sets the base's own shortcut", () => {
    let custom = new CustomShortcuts("default")
      .set(shortcut("primary+k"), MenuCommandID.find, [])
      .set(shortcut("primary+f"), MenuCommandID.find, []);
    expect(custom.changes.size).toBe(0);
    custom = custom.set(undefined, MenuCommandID.find, []).restore(MenuCommandID.find);
    expect(custom.equals(new CustomShortcuts("default"))).toBe(true);
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#CustomShortcutsTests.testRebaseKeepsWhatWasSetAndTakesTheRestFromTheNewBase
  it("keeps what was set when it is moved onto another base", () => {
    const custom = new CustomShortcuts("default")
      .set(shortcut("primary+k"), MenuCommandID.find, [])
      .set(shortcut("F3"), MenuCommandID.findNext, [])
      .rebase("hxd", []);
    expect(custom.base).toBe("hxd");
    // F3 is HxD's own: no change any more.
    expect([...custom.changes.keys()].sort()).toEqual([MenuCommandID.find]);
    const bindings = custom.bindings([]);
    expect(bindings.get(MenuCommandID.find)?.storageString).toBe("primary+k");
    // The rest is HxD's.
    expect(bindings.get(MenuCommandID.goTo)?.storageString).toBe("primary+g");
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#CustomShortcutsTests.testStoredFormReadsBack
  it("reads its stored form back", () => {
    const custom = new CustomShortcuts("hxd")
      .set(shortcut("primary+k"), MenuCommandID.find, [])
      .set(undefined, MenuCommandID.goTo, []);
    const text = custom.encoded();
    expect(text).toBe(
      '{"base":"hxd","changes":{"menu.edit.find":"primary+k","menu.edit.go-to":""}}'
    );
    expect(CustomShortcuts.decode(text)?.equals(custom)).toBe(true);
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#CustomShortcutsTests.testAnUnreadableChangeIsDroppedNotTheProfile
  it("drops a change that does not read, not the profile", () => {
    const custom = CustomShortcuts.decode(
      '{"base":"default","changes":{"a":"hyper+x","b":"primary+k"}}'
    );
    expect(custom?.changes.size).toBe(1);
    expect(CustomShortcuts.decode('{"base":"emacs"}')).toBeUndefined();
  });

  // @upstream Packages/KeyBindings/Tests/KeyBindingsTests/KeyBindingsTests.swift#CustomShortcutsTests.testChoice
  it("reads the choice back", () => {
    for (const choice of ["custom", "default", "hxd"] as const) {
      expect(shortcutChoiceFrom(choice)).toBe(choice);
    }
    expect(shortcutChoiceFrom("vim")).toBeUndefined();
  });
});

// @web-only Default on Windows (`Design/KEYBOARD_SHORTCUTS.md`, "Default on Windows")
describe("Default on Windows", () => {
  const tools = ["uefi", "me", "fit"];
  const windows = (profile: "default" | "hxd") => catalogueBindings(profile, tools, "windows");

  it("takes a Windows application's keys", () => {
    const expected: Record<string, string | undefined> = {
      [MenuCommandID.close]: "primary+F4",
      [MenuCommandID.closeWindow]: "option+F4",
      [MenuCommandID.redo]: "primary+y",
      [MenuCommandID.findNext]: "F3",
      [MenuCommandID.findPrevious]: "shift+F3",
      [MenuCommandID.goTo]: "primary+g",
      [MenuCommandID.helpBook]: "F1",
      [MenuCommandID.back]: "option+left",
      [MenuCommandID.forward]: "option+right",
      [MenuCommandID.insertMode]: "insert",
      [MenuCommandID.compareWith]: "shift+primary+o",
      [MenuCommandID.copyToOtherPane]: "shift+primary+c",
      [MenuCommandID.bookmarks]: "shift+primary+b",
      [MenuCommandID.paneLayout]: "shift+primary+l",
      [MenuCommandID.segments]: "shift+primary+e",
      [MenuCommandID.minimapOverview]: undefined,
      [MenuCommandID.quit]: undefined,
      // The rest is Default's.
      [MenuCommandID.save]: "primary+s",
      [MenuCommandID.find]: "primary+f",
      [toolCommand("uefi")]: "primary+1",
    };
    const bindings = windows("default");
    for (const [command, keyed] of Object.entries(expected)) {
      expect(bindings.get(command)?.storageString, command).toBe(keyed);
    }
  });

  it("leaves no Ctrl+Alt+letter, which is AltGr on a PC layout", () => {
    for (const [command, keyed] of windows("default")) {
      const ctrlAlt = MOD.primary | MOD.option;
      const isCharacter = keyed.key.kind === "character";
      expect(isCharacter && (keyed.modifiers & ctrlAlt) === ctrlAlt, command).toBe(false);
    }
  });

  it("has no conflicts and keeps a PC keyboard's rules, with HxD over it too", () => {
    for (const profile of SHORTCUT_PROFILES) {
      const bindings = windows(profile);
      expect(findConflicts(bindings, []), profile).toEqual([]);
      for (const [command, keyed] of bindings) {
        expect(
          shortcutProblem(keyed, "windows", "windows"),
          `${profile} ${command} ${keyed}`
        ).toBeUndefined();
      }
    }
  });

  it("puts HxD's keys over it", () => {
    const hxd = windows("hxd");
    expect(hxd.get(MenuCommandID.pasteInsert)?.storageString).toBe("primary+v");
    expect(hxd.get(MenuCommandID.selectBlock)?.storageString).toBe("primary+e");
    expect(hxd.get(MenuCommandID.close)?.storageString).toBe("primary+F4");
  });

  it("changes nothing on a Mac", () => {
    expect(catalogueBindings("default", [])).toEqual(new Map(STANDARD_SHORTCUTS));
    expect(WINDOWS_CHANGES.size).toBeGreaterThan(0);
  });

  it("is the base a custom profile changes", () => {
    const custom = new CustomShortcuts("default").set(
      shortcut("primary+k"),
      MenuCommandID.goTo,
      [],
      "windows"
    );
    const bindings = custom.bindings([], "windows");
    expect(bindings.get(MenuCommandID.goTo)?.storageString).toBe("primary+k");
    expect(bindings.get(MenuCommandID.findNext)?.storageString).toBe("F3");
    // Setting Windows Default's own key is no change.
    expect(
      new CustomShortcuts("default").set(shortcut("F3"), MenuCommandID.findNext, [], "windows")
        .changes.size
    ).toBe(0);
  });
});

describe("a PC keyboard's keys", () => {
  it("make a command's key with Alt as with Ctrl, in the application for Windows", () => {
    expect(shortcutProblem(shortcut("option+left"), "windows", "windows")).toBeUndefined();
    expect(shortcutProblem(shortcut("option+k"), "windows", "windows")).toBeUndefined();
    expect(shortcutProblem(shortcut("left"), "windows", "windows")).toBe("needsCommandModifier");
    // A browser on a PC keeps Alt with a letter for its own menus, and a Mac's ⌥ types.
    expect(shortcutProblem(shortcut("option+k"), "windows")).toBe("needsCommandModifier");
    expect(shortcutProblem(shortcut("option+left"), "mac")).toBe("needsCommandModifier");
  });

  it("include Insert, bare, written as a PC writes it", () => {
    expect(read("insert")?.storageString).toBe("insert");
    expect(shortcutProblem(shortcut("insert"), "windows")).toBeUndefined();
    expect(displayString(shortcut("insert"), "windows")).toBe("Ins");
    expect(displayString(shortcut("shift+insert"), "windows")).toBe("Shift+Ins");
    expect(displayString(shortcut("option+left"), "windows")).toBe("Alt+Left");
  });
});
