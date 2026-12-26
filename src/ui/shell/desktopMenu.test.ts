import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import { forgetShortcutBindings } from "@/state/keyboardShortcuts";
import { languageStore, settingsStore } from "@/state/settingsStore";
import {
  acceleratorOf,
  type DesktopBridge,
  type FieldMenuLabels,
  type NativeMenu,
  type NativeMenuItem,
  type NativeMenuState,
  nativeMenus,
  pauseNativeKeys,
  publishFieldMenu,
  publishNativeMenu,
  publishNativeMenuState,
} from "@/ui/shell/desktopMenu";
import type { MenuEntry } from "@/ui/shell/menuModel";

/**
 * The command menu as the desktop shell's menu bar: the page's own list, cut
 * into menus at the headings that open one, with the commands left in the
 * page behind an id.
 */

describe("a shortcut as an accelerator", () => {
  it("spells the menu's symbols the way Electron reads them", () => {
    expect(acceleratorOf("⌘Z")).toBe("CmdOrCtrl+Z");
    expect(acceleratorOf("⇧⌘Z")).toBe("CmdOrCtrl+Shift+Z");
    expect(acceleratorOf("⌥⌘B")).toBe("CmdOrCtrl+Alt+B");
    expect(acceleratorOf("⌘L")).toBe("CmdOrCtrl+L");
    expect(acceleratorOf("⌘+")).toBe("CmdOrCtrl+Plus");
    expect(acceleratorOf("⌘-")).toBe("CmdOrCtrl+-");
    expect(acceleratorOf("⌘0")).toBe("CmdOrCtrl+0");
    expect(acceleratorOf("⌃F4")).toBe("Ctrl+F4");
    // Difference and matching-block navigation: the designation the native menu
    // draws beside the row is the same chord the page answers (Ctrl+Alt+arrow
    // on Windows) and the help carries for the shell edition.
    expect(acceleratorOf("⌥⌘→")).toBe("CmdOrCtrl+Alt+Right");
    expect(acceleratorOf("⌥⌘←")).toBe("CmdOrCtrl+Alt+Left");
    expect(acceleratorOf("⇧⌥⌘→")).toBe("CmdOrCtrl+Alt+Shift+Right");
    expect(acceleratorOf("⇧⌥⌘←")).toBe("CmdOrCtrl+Alt+Shift+Left");
  });

  it("leaves out what it cannot spell", () => {
    expect(acceleratorOf(undefined)).toBeUndefined();
    expect(acceleratorOf("")).toBeUndefined();
    expect(acceleratorOf("⌘?")).toBeUndefined();
  });
});

describe("the list as menus", () => {
  const ran: string[] = [];
  const entries: MenuEntry[] = [
    { label: "Settings…", onSelect: () => ran.push("settings") },
    { kind: "separator" },
    { kind: "heading", label: "File", opensMenu: true },
    { label: "Open…", onSelect: () => ran.push("open") },
    { label: "Save", disabled: true, onSelect: () => ran.push("save") },
    { kind: "separator" },
    { kind: "heading", label: "View", opensMenu: true },
    { label: "Show Minimap", shortcut: "⌘M", onSelect: () => ran.push("minimap") },
    { kind: "separator" },
    { kind: "heading", label: "Grouping distance" },
    { label: "16 bytes", checked: true, exclusive: true, onSelect: () => ran.push("16") },
    { label: "Wrap", checked: false, onSelect: () => ran.push("wrap") },
    { kind: "separator" },
  ];

  it("starts a menu at every heading that opens one, and ends File with Settings", () => {
    const { menus } = nativeMenus(entries);

    expect(menus.map((menu) => menu.label)).toEqual(["File", "View"]);
    expect(menus[0]?.items.map((one) => one.label ?? one.type)).toEqual([
      "Open…",
      "Save",
      "separator",
      "Settings…",
    ]);
  });

  it("keeps a group's title greyed inside its menu, and the items' states", () => {
    const view = nativeMenus(entries).menus[1]?.items ?? [];

    expect(view[0]).toMatchObject({ label: "Show Minimap", accelerator: "CmdOrCtrl+M" });
    expect(view[2]).toEqual({ type: "normal", label: "Grouping distance", enabled: false });
    expect(view[3]).toMatchObject({ type: "radio", checked: true });
    expect(view[4]).toMatchObject({ type: "checkbox", checked: false });
    expect(view.at(-1)?.type).not.toBe("separator");
    expect(nativeMenus(entries).menus[0]?.items[1]).toMatchObject({ enabled: false });
  });

  it("runs the page's own command for the id a click sends back", () => {
    const { menus, commands } = nativeMenus(entries);
    const open = menus[0]?.items.find((one) => one.label === "Open…");

    commands.get(open?.id ?? "")?.();

    expect(ran).toEqual(["open"]);
  });

  it("reads an ampersand as itself, not as a mnemonic", () => {
    const { menus } = nativeMenus([
      { kind: "heading", label: "Tools", opensMenu: true },
      { label: "Find & Replace", onSelect: () => {} },
    ]);

    expect(menus[0]?.items[0]?.label).toBe("Find && Replace");
  });

  // Cut, Copy and Paste run the system's editing commands, which raise the focused element's
  // events: a text field answers with its text, the dump with its bytes.
  // They keep the system's keys whatever the profile gives the command: the role is what gives a
  // field ⌘C at all, and a profile's own key is the page's to answer.
  it("hands Cut, Copy and Paste to the shell as its own roles, keys and all", () => {
    const { menus } = nativeMenus([
      { kind: "heading", label: "Edit", opensMenu: true },
      {
        label: "Copy",
        command: "menu.edit.copy",
        shortcut: "⌘K",
        shellKey: true,
        role: "copy",
        onSelect: () => {},
      },
    ]);

    expect(menus[0]?.items[0]).toMatchObject({
      role: "copy",
      accelerator: "CmdOrCtrl+C",
      registerAccelerator: true,
    });
  });

  // HxD gives ⌘V to Paste Insert: the Paste role takes HxD's ⌘B, and ⌘V is drawn on Paste Insert
  // alone, for the page to answer.
  it("moves a role off a system key the profile gives another command", () => {
    choose("hxd");
    const { menus } = nativeMenus(editMenu);
    const [paste, insert] = menus[0]?.items ?? [];
    expect(paste).toMatchObject({ role: "paste", accelerator: "CmdOrCtrl+B" });
    expect(insert).toMatchObject({ accelerator: "CmdOrCtrl+V" });
    expect(insert?.registerAccelerator).toBeUndefined();
    expect(insert?.role).toBeUndefined();
  });

  it("makes a plain item of a role with no key of its own and its system key taken", () => {
    choose("custom", JSON.stringify({ base: "hxd", changes: { "menu.edit.paste": "" } }));
    const paste = nativeMenus(editMenu).menus[0]?.items[0];
    expect(paste?.role).toBeUndefined();
    expect(paste?.accelerator).toBeUndefined();
    expect(paste?.id).toBeDefined();
  });
});

const editMenu: MenuEntry[] = [
  { kind: "heading", label: "Edit", opensMenu: true },
  {
    label: "Paste",
    command: "menu.edit.paste",
    shellKey: true,
    role: "paste",
    onSelect: () => {},
  },
  { label: "Paste Insert…", command: "menu.edit.paste-insert", onSelect: () => {} },
];

function choose(choice: "default" | "hxd" | "custom", custom?: string): void {
  settingsStore.update((state) => ({ ...state, shortcutChoice: choice, shortcutsCustom: custom }));
  forgetShortcutBindings();
}

afterEach(() => choose("default"));

// While a shortcut is recorded the shell's menu answers no key (`desktop/appMenu.cjs`): the page
// tells it so, with the words of a Mac's application menu, which the shell then draws itself.
describe("the menu's keys while a shortcut is recorded", () => {
  let seen: NativeMenuState[];

  beforeEach(() => {
    seen = [];
    (globalThis as { byteripperDesktop?: unknown }).byteripperDesktop = {
      setMenuShape: () => {},
      setMenuState: (state: NativeMenuState) => seen.push(state),
    };
  });

  afterEach(() => {
    pauseNativeKeys(false);
    delete (globalThis as { byteripperDesktop?: unknown }).byteripperDesktop;
  });

  it("takes every key away, and gives them back", () => {
    publishNativeMenu(editMenu);
    pauseNativeKeys(true);
    const paused = seen.at(-1);
    expect(paused?.keys).toBe(false);
    expect(paused?.appMenu).toEqual({
      hide: "Hide ByteRipper",
      hideOthers: "Hide Others",
      quit: "Quit ByteRipper",
    });
    pauseNativeKeys(false);
    expect(seen.at(-1)?.keys).toBe(true);
  });
});

// The app's menus cross once, as the app's; how their items stand crosses on its own, by ids an
// item keeps in every tab.
describe("the menus and their state", () => {
  let shapes: NativeMenu[][];
  let states: NativeMenuState[];

  beforeEach(() => {
    shapes = [];
    states = [];
    (globalThis as { byteripperDesktop?: unknown }).byteripperDesktop = {
      setMenuShape: (menus: NativeMenu[]) => shapes.push(menus),
      setMenuState: (state: NativeMenuState) => states.push(state),
    };
  });

  afterEach(() => {
    delete (globalThis as { byteripperDesktop?: unknown }).byteripperDesktop;
  });

  const undoing = (label: string): MenuEntry[] => [
    { kind: "heading", label: "Edit", opensMenu: true },
    {
      label,
      restingLabel: "Undo",
      command: "menu.edit.undo",
      onSelect: () => {},
    },
    { label: "New Tab", command: "menu.file.new-tab", app: "newTab", onSelect: () => {} },
    { label: "Wrap", checked: true, onSelect: () => {} },
  ];

  it("gives each item an id of its own, in its resting words, with no state", () => {
    publishNativeMenu(undoing("Undo Typing"));
    expect(shapes.at(-1)?.[0]?.items).toEqual([
      { type: "normal", id: "menu.edit.undo", label: "Undo", accelerator: "CmdOrCtrl+Z" },
      { type: "normal", id: "app.newTab", label: "New Tab", app: "newTab" },
      { type: "checkbox", id: "m:Edit:Wrap", label: "Wrap" },
    ]);
    expect(states.at(-1)?.items).toEqual({
      "menu.edit.undo": { enabled: true, label: "Undo Typing" },
      "app.newTab": { enabled: true },
      "m:Edit:Wrap": { enabled: true, checked: true },
    });
  });

  it("sends the menus again only when they change, and the state whenever it does", () => {
    publishNativeMenu(undoing("Undo Fill"));
    const sent = shapes.length;
    publishNativeMenu(undoing("Undo Paste"));
    expect(shapes.length).toBe(sent);
    expect(states.at(-1)?.items["menu.edit.undo"]?.label).toBe("Undo Paste");
  });

  it("a page that builds no menus says only how the items it runs stand", () => {
    const before = shapes.length;
    publishNativeMenuState([
      { label: "Settings…", command: "menu.app.settings", onSelect: () => {} },
      { label: "Undo", command: "menu.edit.undo", disabled: true, onSelect: () => {} },
    ]);
    expect(shapes.length).toBe(before);
    expect(states.at(-1)?.items).toEqual({
      "menu.app.settings": { enabled: true },
      "menu.edit.undo": { enabled: false },
    });
  });

  // @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testARecentFileOpensInANewTabFromATabWithNoDump
  it("a tab with no dump runs Open Recent's rows and Clear Menu as its own", () => {
    const opened: string[] = [];
    let cleared = 0;
    publishNativeMenuState(
      [{ label: "Settings…", command: "menu.app.settings", onSelect: () => {} }],
      {
        rows: [
          { name: "a.bin", open: () => opened.push("a.bin") },
          { name: "b.bin", enabled: false, open: () => opened.push("b.bin") },
        ],
        clear: () => cleared++,
      }
    );
    expect(states.at(-1)?.items).toEqual({
      "menu.app.settings": { enabled: true },
      "recent.0": { enabled: true },
      "recent.1": { enabled: false },
      "recent.clear": { enabled: true },
    });
    const run = (globalThis as Record<string, unknown>).__byteripperMenuCommand as (
      id: string
    ) => void;
    run("recent.0");
    run("recent.clear");
    expect(opened).toEqual(["a.bin"]);
    expect(cleared).toBe(1);
  });
});

// The Open Recent submenu the page hangs on the shell's File menu. The bridge
// the shell's preload puts on the window is faked, so publishNativeMenu runs
// its real path and the menus it would send are what is read back.
describe("File ▸ Open Recent", () => {
  const fileOnly: MenuEntry[] = [
    { kind: "heading", label: "File", opensMenu: true },
    { label: "Open…", onSelect: () => {} },
    { label: "Save", disabled: true, onSelect: () => {} },
  ];
  let seen: NativeMenu[][];

  beforeEach(() => {
    seen = [];
    (globalThis as { byteripperDesktop?: DesktopBridge }).byteripperDesktop = {
      setMenuShape: (menus: readonly NativeMenu[]) => seen.push(menus as NativeMenu[]),
      setMenuState: () => {},
      setFieldMenu: () => {},
      zoom: () => {},
      quit: () => {},
      newWindow: () => {},
      closeWindow: () => {},
      canInstallUpdate: false,
      installUpdate: () => Promise.resolve({ status: "cancelled" }),
      latestRelease: () => Promise.resolve(undefined),
      cancelUpdate: () => {},
      onUpdateProgress: () => () => {},
    } as DesktopBridge;
  });

  afterEach(() => {
    delete (globalThis as { byteripperDesktop?: DesktopBridge }).byteripperDesktop;
  });

  const submenu = (menus: readonly NativeMenu[]): readonly NativeMenuItem[] =>
    menus.find((menu) => menu.label === "File")?.items.find((one) => one.type === "submenu")
      ?.submenu ?? [];

  it("lists the files, then Clear Menu set apart by a separator", () => {
    publishNativeMenu(fileOnly, {
      rows: [
        { name: "a.bin", open: () => {} },
        { name: "b.bin", open: () => {} },
      ],
      clear: () => {},
    });

    expect(submenu(seen[seen.length - 1] ?? []).map((one) => one.label ?? one.type)).toEqual([
      "a.bin",
      "b.bin",
      "separator",
      "Clear Menu",
    ]);
  });

  it("shows a greyed Empty where the list is empty", () => {
    publishNativeMenu(fileOnly, { rows: [], clear: () => {} });

    expect(submenu(seen[seen.length - 1] ?? [])).toEqual([{ type: "normal", label: "Empty" }]);
  });
});

// A text field's right-click menu is the shell's, built from the words the page hands it: its
// Cut is Edit ▸ Cut's, not the segments dialog's, and a language switch hands them again.
describe("a text field's menu", () => {
  let seen: FieldMenuLabels[];

  beforeEach(() => {
    seen = [];
    (globalThis as { byteripperDesktop?: unknown }).byteripperDesktop = {
      setFieldMenu: (labels: FieldMenuLabels) => seen.push(labels),
    };
  });

  afterEach(() => {
    delete (globalThis as { byteripperDesktop?: unknown }).byteripperDesktop;
    forgetCatalogues();
  });

  it("hands the shell its words, and hands them again in a new language", () => {
    publishFieldMenu();
    expect(seen).toEqual([{ cut: "Cut", copy: "Copy", paste: "Paste", selectAll: "Select All" }]);

    installCatalogue({
      language: "ru",
      entries: {
        Cut: "Разрезать",
        "edit|Cut": "Вырезать",
        Copy: "Скопировать",
        Paste: "Вставить",
        "Select All": "Выделить всё",
      },
    });
    languageStore.update((version) => version + 1);

    expect(seen.at(-1)).toEqual({
      cut: "Вырезать",
      copy: "Скопировать",
      paste: "Вставить",
      selectAll: "Выделить всё",
    });
  });
});
