import type { KeyShortcut } from "@/core/keyBindings/keyShortcut";
import {
  catalogueBindings,
  MenuCommandID,
  type ShortcutConventions,
  type ShortcutProfileID,
  toolCommand,
} from "@/core/keyBindings/shortcutCatalog";
import { displayString, type ShortcutPlatform } from "@/core/keyBindings/shortcutDisplay";
import { resolveConflicts } from "@/core/keyBindings/shortcutRules";
import { CustomShortcuts, type ShortcutChoice } from "@/core/keyBindings/shortcutSettings";
import { isBrowserReserved } from "@/core/keyBindings/webKeys";
import { L } from "@/core/localization/localization";
import { agentBridge } from "@/platform/desktop/agentBridge";
import { inDesktopShell } from "@/platform/desktop/desktopFiles";
import { desktopOwnWindows } from "@/platform/desktop/desktopWindows";
import { saveVerb } from "@/platform/files/capabilities";
import { setShortcutChoice, setShortcutsCustom, settingsStore } from "@/state/settingsStore";
import { canKeepProjects } from "@/state/workspace/projects";
import { workspaceStore } from "@/state/workspaceStore";
import { TOOLS } from "@/tools/registry";
import { detectKeyboardPlatform } from "@/ui/pane/hexKeys";

/**
 * The keyboard shortcuts the menus answer to (`Design/KEYBOARD_SHORTCUTS.md`): which profile is
 * chosen, the custom profile, and the bridge between the pure `keyBindings` model and the page's
 * menus and key events.
 *
 * Read live from the settings store and written through it, the way the other settings are. A
 * change reaches the command menu, the desktop shell's menu bar, the key dispatcher and the help's
 * chords at once: each of them asks here.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.didChangeNotification
 * @upstream-differs the settings store is what a view subscribes to, in place of a notification
 */

// MARK: - The edition

/** The platform shortcuts are drawn for and read on: a Mac's keyboard, or a PC's. */
export const shortcutPlatform = (): ShortcutPlatform =>
  detectKeyboardPlatform() === "apple" ? "mac" : "windows";

/**
 * Whose keys the Default profile follows here: a Windows application's in the desktop shell on a
 * PC, a Mac's everywhere else — a browser keeps too many of the Windows keys (Ctrl+F4, F3, F1)
 * for them to be the page's.
 *
 * @web-only upstream runs on a Mac alone
 */
export const shortcutConventions = (): ShortcutConventions =>
  inShellEdition() && shortcutPlatform() === "windows" ? "windows" : "mac";

/**
 * Whether the page is the desktop shell's, whose menu bar answers every key, or a browser tab's,
 * whose browser keeps some for itself.
 *
 * @web-only the two editions of one page
 */
export const inShellEdition = (): boolean => inDesktopShell();

// MARK: - The commands

/** One command of the menus, as the Settings tab lists it. */
export interface MenuCommand {
  readonly id: string;
  /** The command's own name, whatever its row in a menu says at the moment. */
  readonly title: string;
  /** The menu it is in: File, Edit, … */
  readonly menu: string;
}

/**
 * What the reader reads for a command in a sentence: "Edit ▸ Find Next".
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#MenuCommand.path
 */
export const commandPath = (command: MenuCommand): string => `${command.menu} ▸ ${command.title}`;

interface CommandRow {
  readonly id: string;
  readonly title: () => string;
  /** Whether this edition and this page have the command at all. */
  readonly when?: () => boolean;
}

const shellOnly = () => inShellEdition();

/**
 * Every command of the menus, in their order: what conflicts are settled by and what the Settings
 * tab lists.
 *
 * A table rather than the menu read back: the page's menu is built by a component as it draws, and
 * some of its rows rename themselves as they are validated — Show Minimap becomes Hide Minimap, Add
 * Bookmark becomes Delete Bookmark — where the list must call a command by its own name. The order
 * is the web's menu's: File, Edit, Bookmarks, Segments, View, Tools, Window, Help.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.commands
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#MenuCommand
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#MenuCommand.id
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#MenuCommand.title
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#MenuCommand.menu
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#MenuCommand.list
 * @upstream-differs a table beside the menu rather than a menu bar built to be read, and only the
 * commands this edition has: no Hide and Quit, no Minimize or Zoom, no Enter Full
 * Screen, no Use Selection for Find (⌘F takes the selection), no word-size items (the toolbar's
 * select) and no Update in Parent (the pane's own header)
 */
function commandTable(): readonly (readonly [string, readonly CommandRow[]])[] {
  const row = (id: string, title: () => string, when?: () => boolean): CommandRow =>
    when === undefined ? { id, title } : { id, title, when };
  return [
    [
      L("File", { context: "menu" }),
      [
        row(MenuCommandID.newFile, () => L("New File")),
        row(MenuCommandID.newWindow, () => L("New Window"), shellOnly),
        row(MenuCommandID.newTab, () => L("New Tab"), shellOnly),
        row(MenuCommandID.open, () => L("Open…")),
        row(MenuCommandID.compareWith, () => L("Compare with…")),
        row(MenuCommandID.saveAsProject, () => L("Save as Project…"), canKeepProjects),
        row(MenuCommandID.closeProject, () => L("Close Project"), canKeepProjects),
        row(MenuCommandID.save, () =>
          saveVerb(workspaceStore.getSnapshot().capabilities) === "Save" ? L("Save") : L("Download")
        ),
        row(MenuCommandID.saveAs, () =>
          saveVerb(workspaceStore.getSnapshot().capabilities) === "Save"
            ? L("Save As…")
            : L("Download As…")
        ),
        row(MenuCommandID.revert, () => L("Revert to Saved")),
        row(MenuCommandID.insertAtStart, () => L("Insert File at Start…")),
        row(MenuCommandID.append, () => L("Append File…")),
        row(MenuCommandID.duplicate, () => L("Duplicate")),
        row(MenuCommandID.close, () => L("Close")),
        row(MenuCommandID.closeWindow, () => L("Close Window"), shellOnly),
        row(MenuCommandID.settings, () => L("Settings…")),
      ],
    ],
    [
      L("Edit", { context: "menu" }),
      [
        row(MenuCommandID.undo, () => L("Undo")),
        row(MenuCommandID.redo, () => L("Redo")),
        row(MenuCommandID.cut, () => L("Cut", { context: "edit" })),
        row(MenuCommandID.copy, () => L("Copy")),
        row(MenuCommandID.paste, () => L("Paste")),
        row(MenuCommandID.pasteInsert, () => L("Paste Insert…")),
        row(MenuCommandID.selectAll, () => L("Select All")),
        row(MenuCommandID.copyToOtherPane, () => L("Copy to Other Pane")),
        row(MenuCommandID.selectBlock, () => L("Select Block…")),
        row(MenuCommandID.fill, () => L("Fill Selection with…")),
        row(MenuCommandID.deleteBytes, () => L("Delete Bytes…")),
        row(MenuCommandID.insertMode, () => L("Insert Mode")),
        row(MenuCommandID.find, () => L("Find…")),
        row(MenuCommandID.findNext, () => L("Find Next")),
        row(MenuCommandID.findPrevious, () => L("Find Previous")),
        row(MenuCommandID.findInFunctions, () => L("Find in All Functions")),
        row(MenuCommandID.goTo, () => L("Go To Position…")),
      ],
    ],
    [
      L("Bookmarks", { context: "menu" }),
      [
        row(MenuCommandID.toggleBookmark, () => L("Add Bookmark")),
        row(MenuCommandID.editBookmark, () => L("Edit Bookmark…")),
        row(MenuCommandID.bookmarks, () => L("Bookmarks…")),
      ],
    ],
    [
      L("Segments", { context: "menu" }),
      [
        row(MenuCommandID.addCut, () => L("Split Here…")),
        row(MenuCommandID.merge, () => L("Merge")),
        row(MenuCommandID.segments, () => L("Segments…")),
      ],
    ],
    [
      L("View", { context: "menu" }),
      [
        row(MenuCommandID.paneLayout, () => L("Toggle Pane Layout")),
        row(MenuCommandID.swapPanes, () => L("Swap Panes")),
        row(MenuCommandID.minimap, () => L("Show Minimap")),
        row(MenuCommandID.back, () => L("Back")),
        row(MenuCommandID.forward, () => L("Forward")),
        row(MenuCommandID.nextDifference, () => L("Next Difference")),
        row(MenuCommandID.previousDifference, () => L("Previous Difference")),
        row(MenuCommandID.nextSame, () => L("Next Same Block")),
        row(MenuCommandID.previousSame, () => L("Previous Same Block")),
      ],
    ],
    [
      L("Tools"),
      [
        row(MenuCommandID.noTool, () => L("None")),
        ...TOOLS.map((tool) => row(toolCommand(tool.id), () => tool.title)),
      ],
    ],
    [
      L("Window", { context: "menu" }),
      [
        row(
          MenuCommandID.notes,
          () => L("Annotations"),
          () => desktopOwnWindows() !== undefined
        ),
        row(
          MenuCommandID.agent,
          () => L("Agent"),
          // What `agentService.isAvailable` says of the page's one service, read without loading
          // it: the service is built from modules that load this one (G150).
          () => agentBridge() !== undefined
        ),
        row(MenuCommandID.cpuidLookup, () => L("Intel CPUID Lookup")),
        row(
          MenuCommandID.analysisServer,
          () => L("Analysis Server"),
          () => desktopOwnWindows() !== undefined
        ),
      ],
    ],
    [
      L("Help", { context: "menu" }),
      [
        row(MenuCommandID.helpBook, () => L("ByteRipper Help")),
        row(MenuCommandID.gettingStarted, () => L("Getting Started")),
        row(MenuCommandID.editingConstraints, () => L("Editing Constraints")),
        row(MenuCommandID.glossaryUEFI, () => L("Glossary: UEFI Images")),
        row(MenuCommandID.glossaryME, () => L("Glossary: Intel ME")),
        row(MenuCommandID.provenance, () => L("Where This Knowledge Comes From")),
        row(MenuCommandID.about, () => L("About ByteRipper")),
        row(MenuCommandID.checkForUpdate, () => L("Check for Update…"), shellOnly),
      ],
    ],
  ];
}

/** Every command this page has, in menu order. */
export function menuCommands(): MenuCommand[] {
  const result: MenuCommand[] = [];
  for (const [menu, rows] of commandTable()) {
    for (const one of rows) {
      if (one.when !== undefined && !one.when()) continue;
      result.push({ id: one.id, title: one.title(), menu });
    }
  }
  return result;
}

/** @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.menuOrder */
export const menuOrder = (): string[] => menuCommands().map((command) => command.id);

/**
 * The Tools menu's tool-modules, in its order: they take ⌘1…⌘9.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.toolIdentifiers
 */
export const toolIdentifiers = (): string[] => TOOLS.map((tool) => tool.id);

// MARK: - The setting

/**
 * The profile the menus answer to. Default until someone picks another; Custom chosen with
 * nothing stored is a record someone edited by hand, and the default is the honest reading of it.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.choice
 */
export function shortcutChoice(): ShortcutChoice {
  const choice = settingsStore.getSnapshot().shortcutChoice;
  if (choice === "custom" && storedCustomShortcuts() === undefined) return "default";
  return choice;
}

/**
 * The custom profile as stored; nothing until someone first edits one.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.storedCustom
 */
export function storedCustomShortcuts(): CustomShortcuts | undefined {
  const text = settingsStore.getSnapshot().shortcutsCustom;
  return text === undefined ? undefined : CustomShortcuts.decode(text);
}

/** @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.set */
export function chooseShortcuts(choice: ShortcutChoice): void {
  setShortcutChoice(choice);
}

/** @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.set */
export function keepCustomShortcuts(custom: CustomShortcuts): void {
  setShortcutsCustom(custom.encoded());
}

/**
 * Every shortcut of a profile, conflicts included — of the commands this page has.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.bindings
 * @upstream-differs narrowed to this edition's commands, so a key upstream gives a command the web
 * has not got is neither drawn nor counted in a conflict
 */
export function bindingsFor(choice: ShortcutChoice): Map<string, KeyShortcut> {
  const all =
    choice === "custom"
      ? (storedCustomShortcuts() ?? new CustomShortcuts("default")).bindings(
          toolIdentifiers(),
          shortcutConventions()
        )
      : catalogueBindings(choice, toolIdentifiers(), shortcutConventions());
  const known = new Set(menuOrder());
  return new Map([...all].filter(([command]) => known.has(command)));
}

interface Cached {
  readonly choice: ShortcutChoice;
  readonly custom: string | undefined;
  readonly shell: boolean;
  readonly language: string;
  readonly bindings: Map<string, KeyShortcut>;
  readonly effective: Map<string, KeyShortcut>;
  /** The effective shortcuts with the browser's own chords still in: what the help names. */
  readonly resolved: Map<string, KeyShortcut>;
  readonly byShortcut: Map<string, string>;
}

let cached: Cached | undefined;

/**
 * The chosen profile's shortcuts, and what the menus carry of them — kept until the next change:
 * the dispatcher asks once per keystroke, and the menu once per row.
 */
function current(): Cached {
  const { shortcutChoice: stored, shortcutsCustom } = settingsStore.getSnapshot();
  const shell = inShellEdition();
  const language = L("File", { context: "menu" });
  if (
    cached !== undefined &&
    cached.choice === stored &&
    cached.custom === shortcutsCustom &&
    cached.shell === shell &&
    cached.language === language
  ) {
    return cached;
  }
  const bindings = bindingsFor(shortcutChoice());
  const resolved = resolveConflicts(bindings, menuOrder());
  const effective = new Map(resolved);
  // A browser keeps some chords for itself: a command on one of them is one the page never hears
  // of, so the menu does not promise it.
  if (!shell) {
    const platform = shortcutPlatform();
    for (const [command, keyed] of [...effective]) {
      if (isBrowserReserved(keyed, platform)) effective.delete(command);
    }
  }
  const byShortcut = new Map(
    [...effective].map(([command, keyed]) => [keyed.storageString, command])
  );
  cached = {
    choice: stored,
    custom: shortcutsCustom,
    shell,
    language,
    bindings,
    effective,
    resolved,
    byShortcut,
  };
  return cached;
}

/** Forgets what was worked out, for a test that changes the edition or the tools. */
export function forgetShortcutBindings(): void {
  cached = undefined;
}

/**
 * The chosen profile's shortcuts, conflicts included.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.bindings
 */
export const chosenBindings = (): ReadonlyMap<string, KeyShortcut> => current().bindings;

/**
 * The shortcuts the menus actually carry: the chosen profile's, with each conflict left to the
 * first of its commands in the menu — and, in a browser, without the chords it keeps.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.effectiveBindings
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.apply
 * @upstream-differs a browser's own chords are left off
 */
export const effectiveBindings = (): ReadonlyMap<string, KeyShortcut> => current().effective;

/**
 * What a command answers to now, as the menus have it.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.shortcut
 */
export const shortcutFor = (command: string): KeyShortcut | undefined =>
  current().effective.get(command);

/** The command a shortcut runs now, or nothing. */
export const commandForShortcut = (keyed: KeyShortcut): string | undefined =>
  current().byShortcut.get(keyed.storageString);

/**
 * The shortcut as the menus draw it on this platform, or nothing.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.displayString
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.showShortcut
 */
export function shortcutLabel(command: string): string | undefined {
  const keyed = shortcutFor(command);
  return keyed === undefined ? undefined : displayString(keyed, shortcutPlatform());
}

/**
 * How a sentence tells the reader to give `command`: its shortcut, or — when the profile gives it
 * none — where it is in the menus, "Edit ▸ Undo".
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.gesture
 */
export function gestureFor(command: string): string {
  const label = shortcutLabel(command);
  if (label !== undefined) return label;
  const found = menuCommands().find((one) => one.id === command);
  return found === undefined ? command : commandPath(found);
}

/**
 * The name of a shipped profile, as the Profile menu shows it.
 *
 * @upstream ByteRipperApp/Settings/ShortcutsSettingsViewController.swift#ShortcutsSettingsViewController.name
 */
export function profileName(profile: ShortcutProfileID): string {
  return profile === "default" ? L("Default") : "HxD";
}

/**
 * Whether Backspace in the dump deletes bytes, as Del does: on a PC keyboard, where Del and
 * Backspace are two keys, while the profile gives bare Del to Delete Bytes — as HxD's does, whose
 * Backspace takes out the byte before the caret. A Mac's ⌫ stays the dump's own.
 *
 * @web-only `Design/KEYBOARD_SHORTCUTS.md`, "The web edition": a Mac keyboard has one delete key,
 * and Fn for the other
 */
export function backspaceDeletesBytes(): boolean {
  if (shortcutPlatform() !== "windows") return false;
  return shortcutFor(MenuCommandID.deleteBytes)?.storageString === "forward-delete";
}

// MARK: - The help's chords

/** The commands the help's `[[key:…]]` names that are the menus', by the help's own ids. */
const HELP_COMMANDS: Readonly<Record<string, string>> = {
  newWindow: MenuCommandID.newWindow,
  newTab: MenuCommandID.newTab,
  closeWindow: MenuCommandID.closeWindow,
  undo: MenuCommandID.undo,
  redo: MenuCommandID.redo,
  selectAll: MenuCommandID.selectAll,
  copyToOtherPane: MenuCommandID.copyToOtherPane,
  save: MenuCommandID.save,
  copy: MenuCommandID.copy,
  cut: MenuCommandID.cut,
  paste: MenuCommandID.paste,
  find: MenuCommandID.find,
  findNext: MenuCommandID.findNext,
  findInFunctions: MenuCommandID.findInFunctions,
  goTo: MenuCommandID.goTo,
  minimap: MenuCommandID.minimap,
  bookmark: MenuCommandID.toggleBookmark,
  editBookmark: MenuCommandID.editBookmark,
  back: MenuCommandID.back,
  forward: MenuCommandID.forward,
  nextDifference: MenuCommandID.nextDifference,
  previousDifference: MenuCommandID.previousDifference,
  nextSameBlock: MenuCommandID.nextSame,
  previousSameBlock: MenuCommandID.previousSame,
  help: MenuCommandID.helpBook,
  settings: MenuCommandID.settings,
};

/** The menu command a help chord id names, or nothing for a chord outside the profile (zoom). */
function helpMenuCommand(helpCommand: string): string | undefined {
  const tool = /^tool([1-9])$/.exec(helpCommand);
  if (tool !== null) {
    const one = TOOLS[Number(tool[1]) - 1];
    return one === undefined ? undefined : toolCommand(one.id);
  }
  return HELP_COMMANDS[helpCommand];
}

/**
 * How the help spells a chord it names, `[[key:find]]`: the chosen profile's shortcut for the
 * command, as this keyboard writes it — or, where the profile gives the command none, its place in
 * the menus, which is a path to read rather than keys to press. A chord outside the profile, the
 * shell's zoom, answers nothing and is spelled by the help's own table.
 *
 * The browser's own chords are named still: a page names them only in the shell's half of an
 * edition phrase.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.gesture
 * @upstream-differs the help resolves its chords at read time (`helpKeys.ts`), so the book follows
 * the profile without a page of its own per profile
 */
export function helpKeyRun(
  helpCommand: string
): { readonly text: string; readonly form: "chord" | "path" } | undefined {
  const command = helpMenuCommand(helpCommand);
  if (command === undefined) return undefined;
  const keyed = current().resolved.get(command);
  if (keyed !== undefined) return { text: displayString(keyed, shortcutPlatform()), form: "chord" };
  const found = menuCommands().find((one) => one.id === command);
  return found === undefined ? undefined : { text: commandPath(found), form: "path" };
}

/**
 * {@link helpKeyRun} as plain text, for the places that read the book as words: search and the
 * plain titles.
 *
 * @web-only the words of {@link helpKeyRun}, where only words are drawn
 */
export function helpChord(helpCommand: string): string | undefined {
  return helpKeyRun(helpCommand)?.text;
}
