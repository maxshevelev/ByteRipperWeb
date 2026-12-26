import { KeyShortcut, MOD, shortcut } from "@/core/keyBindings/keyShortcut";

/**
 * The identifiers of the menu commands a shortcut can be given to.
 *
 * A command's identifier is its help anchor where it has one
 * (`menu.edit.find-next`), and named the same way where it has none, so one name
 * follows the command from the menu to the help and into the settings record.
 * The menus set each on their item; the profiles below are keyed by them.
 *
 * Upstream's whole list is here, so a custom profile written by either edition
 * reads in the other; the web's own menus name only the commands they have
 * (`src/state/keyboardShortcuts.ts`).
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#MenuCommandID
 */
export const MenuCommandID = {
  // ByteRipper (the app menu)
  about: "menu.app.about",
  checkForUpdate: "menu.app.check-for-update",
  settings: "menu.app.settings",
  hide: "menu.app.hide",
  quit: "menu.app.quit",

  // File
  newFile: "menu.file.new",
  newWindow: "menu.file.new-window",
  newTab: "menu.file.new-tab",
  open: "menu.file.open",
  compareWith: "menu.file.compare-with",
  save: "menu.file.save",
  saveAs: "menu.file.save-as",
  revert: "menu.file.revert",
  updateInParent: "menu.file.update-in-parent",
  saveAsProject: "menu.file.save-as-project",
  closeProject: "menu.file.close-project",
  insertAtStart: "menu.file.insert-at-start",
  append: "menu.file.append",
  duplicate: "menu.file.duplicate",
  close: "menu.file.close",
  closeWindow: "menu.file.close-window",

  // Edit
  undo: "menu.edit.undo",
  redo: "menu.edit.redo",
  cut: "menu.edit.cut",
  copy: "menu.edit.copy",
  paste: "menu.edit.paste",
  pasteInsert: "menu.edit.paste-insert",
  deleteBytes: "menu.edit.delete-bytes",
  insertMode: "menu.edit.insert-mode",
  copyToOtherPane: "menu.edit.copy-to-other-pane",
  selectBlock: "menu.edit.select-block",
  fill: "menu.edit.fill",
  selectAll: "menu.edit.select-all",
  find: "menu.edit.find",
  findNext: "menu.edit.find-next",
  findPrevious: "menu.edit.find-previous",
  useSelectionForFind: "menu.edit.use-selection",
  findInFunctions: "menu.edit.find-in-functions",
  toggleBookmark: "menu.edit.bookmark-toggle",
  editBookmark: "menu.edit.bookmark-edit",
  /**
   * The bookmark list of the Go To form, which the web's menu has a row and a key for.
   *
   * @web-only upstream reaches the list through Go To's own tab, with no command of its own
   */
  bookmarks: "menu.edit.bookmarks",
  goTo: "menu.edit.go-to",
  addCut: "menu.edit.add-cut",
  merge: "menu.edit.merge",
  segments: "menu.edit.segments",

  // View
  paneLayout: "menu.view.pane-layout",
  swapPanes: "menu.view.swap-panes",
  minimap: "menu.view.minimap",
  minimapOverview: "menu.view.minimap-overview",
  back: "menu.view.back",
  forward: "menu.view.forward",
  nextDifference: "menu.view.next-difference",
  previousDifference: "menu.view.previous-difference",
  nextSame: "menu.view.next-same",
  previousSame: "menu.view.previous-same",
  zoomIn: "menu.view.zoom-in",
  zoomOut: "menu.view.zoom-out",
  fullScreen: "menu.view.full-screen",

  // Tools: None, then one per tool-module, which only the app knows.
  noTool: "menu.tools.none",

  // Window
  minimize: "menu.window.minimize",
  zoomWindow: "menu.window.zoom",
  agent: "menu.window.agent",
  notes: "menu.window.notes",
  cpuidLookup: "menu.window.cpuid-lookup",
  analysisServer: "menu.window.analysis-server",

  // Help
  helpBook: "menu.help.book",
  gettingStarted: "menu.help.getting-started",
  editingConstraints: "menu.help.editing-constraints",
  glossaryUEFI: "menu.help.glossary-uefi",
  glossaryME: "menu.help.glossary-me",
  provenance: "menu.help.provenance",
} as const;

/** @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#MenuCommandID.wordSize */
export const wordSizeCommand = (bytes: number): string => `menu.view.word-size.${bytes}`;

/** @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#MenuCommandID.tool */
export const toolCommand = (identifier: string): string => `menu.tools.${identifier}`;

/**
 * A profile the app ships: `default`, the app's own keys — a Mac app's where
 * the platform has one, ⌘G for Find Next, ⌘L for Go To — and `hxd`, the keys of
 * HxD, the hex editor most technicians learned on Windows: F3 for Find Again,
 * Ctrl+G for Go To, Ctrl+V pasting by inserting and Ctrl+B by overwriting. Ctrl
 * is primary, so on a Mac they are ⌘.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#ShortcutProfileID
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#ShortcutProfileID.standard
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#ShortcutProfileID.hxd
 * @upstream-differs a string union of the stored names, where Swift calls the first case `standard`
 */
export type ShortcutProfileID = "default" | "hxd";

/** Every shipped profile, in the order the Profile menu lists them. */
export const SHORTCUT_PROFILES: readonly ShortcutProfileID[] = ["default", "hxd"];

export const isShortcutProfileID = (value: unknown): value is ShortcutProfileID =>
  value === "default" || value === "hxd";

const keys = (table: Readonly<Record<string, string>>): ReadonlyMap<string, KeyShortcut> =>
  new Map(Object.entries(table).map(([command, storage]) => [command, shortcut(storage)]));

/**
 * The Default profile, apart from the Tools menu (see {@link catalogueBindings}).
 * A command missing here has no shortcut.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#ShortcutCatalog.standard
 * @upstream-differs Help is primary+/: upstream's ⌘? is ⇧⌘/ in a browser, which several engines
 * have spent; None has no key, primary+0 being the browser's and the desktop shell's Actual Size;
 * the bookmark list's option+primary+B is the web's own
 */
export const STANDARD_SHORTCUTS: ReadonlyMap<string, KeyShortcut> = keys({
  [MenuCommandID.settings]: "primary+,",
  [MenuCommandID.hide]: "primary+h",
  [MenuCommandID.quit]: "primary+q",

  [MenuCommandID.newFile]: "primary+n",
  [MenuCommandID.newWindow]: "shift+primary+n",
  [MenuCommandID.newTab]: "primary+t",
  [MenuCommandID.open]: "primary+o",
  [MenuCommandID.compareWith]: "option+primary+o",
  [MenuCommandID.save]: "primary+s",
  [MenuCommandID.saveAs]: "shift+primary+s",
  [MenuCommandID.close]: "primary+w",
  [MenuCommandID.closeWindow]: "shift+primary+w",

  [MenuCommandID.undo]: "primary+z",
  [MenuCommandID.redo]: "shift+primary+z",
  [MenuCommandID.cut]: "primary+x",
  [MenuCommandID.copy]: "primary+c",
  [MenuCommandID.paste]: "primary+v",
  [MenuCommandID.insertMode]: "option+primary+i",
  [MenuCommandID.copyToOtherPane]: "option+primary+c",
  [MenuCommandID.selectAll]: "primary+a",
  [MenuCommandID.find]: "primary+f",
  [MenuCommandID.findNext]: "primary+g",
  [MenuCommandID.findPrevious]: "shift+primary+g",
  [MenuCommandID.useSelectionForFind]: "primary+e",
  [MenuCommandID.findInFunctions]: "shift+primary+f",
  [MenuCommandID.toggleBookmark]: "primary+d",
  [MenuCommandID.editBookmark]: "shift+primary+d",
  [MenuCommandID.bookmarks]: "option+primary+b",
  [MenuCommandID.goTo]: "primary+l",
  [MenuCommandID.segments]: "option+primary+s",

  [MenuCommandID.paneLayout]: "option+primary+l",
  [MenuCommandID.minimap]: "shift+primary+m",
  [MenuCommandID.minimapOverview]: "option+primary+m",
  [MenuCommandID.back]: "primary+[",
  [MenuCommandID.forward]: "primary+]",
  [MenuCommandID.nextDifference]: "option+primary+right",
  [MenuCommandID.previousDifference]: "option+primary+left",
  [MenuCommandID.nextSame]: "option+shift+primary+right",
  [MenuCommandID.previousSame]: "option+shift+primary+left",
  [MenuCommandID.zoomIn]: "primary+=",
  [MenuCommandID.zoomOut]: "primary+-",
  [MenuCommandID.fullScreen]: "control+primary+f",

  [MenuCommandID.minimize]: "primary+m",

  [MenuCommandID.helpBook]: "primary+/",
});

/**
 * Whose conventions the Default profile follows: a Mac's, as upstream's does, or a Windows
 * application's — the desktop shell on Windows, where the Mac's keys with Ctrl for ⌘ read as a
 * port.
 *
 * @web-only upstream runs on a Mac alone
 */
export type ShortcutConventions = "mac" | "windows";

/**
 * What a Windows application's keys change against Default; `null` takes a command's shortcut
 * away. Ctrl+F4 closes the document in front and Alt+F4 the window; Ctrl+Y is Redo, F3 Find
 * Next, Ctrl+G Go To, F1 the help, Alt+← and Alt+→ Back and Forward, Insert the typing mode. A
 * Ctrl+Alt+letter chord is AltGr on many layouts there — `ś` on Polish for Ctrl+Alt+S — and so
 * no command's key: those commands take Ctrl+Shift instead, and the minimap's overview, with no
 * such key free, takes none. A Mac's Hide, Quit, Minimize and ⌃⌘F take none either. HxD's
 * changes apply over these.
 *
 * @web-only `Design/KEYBOARD_SHORTCUTS.md`, "Default on Windows"
 */
export const WINDOWS_CHANGES: ReadonlyMap<string, KeyShortcut | null> = new Map<
  string,
  KeyShortcut | null
>([
  [MenuCommandID.close, shortcut("primary+F4")],
  [MenuCommandID.closeWindow, shortcut("option+F4")],
  [MenuCommandID.redo, shortcut("primary+y")],
  [MenuCommandID.findNext, shortcut("F3")],
  [MenuCommandID.findPrevious, shortcut("shift+F3")],
  [MenuCommandID.goTo, shortcut("primary+g")],
  [MenuCommandID.helpBook, shortcut("F1")],
  [MenuCommandID.back, shortcut("option+left")],
  [MenuCommandID.forward, shortcut("option+right")],
  [MenuCommandID.insertMode, shortcut("insert")],
  [MenuCommandID.compareWith, shortcut("shift+primary+o")],
  [MenuCommandID.copyToOtherPane, shortcut("shift+primary+c")],
  [MenuCommandID.bookmarks, shortcut("shift+primary+b")],
  [MenuCommandID.paneLayout, shortcut("shift+primary+l")],
  [MenuCommandID.segments, shortcut("shift+primary+e")],
  [MenuCommandID.minimapOverview, null],
  // A Mac's: Windows hides, quits and minimizes otherwise, and has no ⌃ for full screen.
  [MenuCommandID.hide, null],
  [MenuCommandID.quit, null],
  [MenuCommandID.minimize, null],
  [MenuCommandID.fullScreen, null],
]);

/**
 * What HxD changes against Default; `null` takes a command's shortcut away.
 *
 * From HxD's Edit and Search menus. Its commands this app has no counterpart
 * for — Replace (Ctrl+R), Copy Offset (Alt+Ins) — have nothing to bind; the
 * rest keep their Default keys, which are HxD's too wherever HxD has one
 * (Ctrl+Z, X, C, A, F, S, O, N).
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#ShortcutCatalog.hxdChanges
 */
export const HXD_CHANGES: ReadonlyMap<string, KeyShortcut | null> = new Map<
  string,
  KeyShortcut | null
>([
  // Ctrl+Y, as in HxD 2 and every Windows editor.
  [MenuCommandID.redo, shortcut("primary+y")],
  // Paste write is Ctrl+B and Paste insert Ctrl+V. In the dump this app's
  // Paste overwrites, so it takes Ctrl+B; a text field still pastes on
  // primary+V whatever the profile.
  [MenuCommandID.paste, shortcut("primary+b")],
  [MenuCommandID.pasteInsert, shortcut("primary+v")],
  [MenuCommandID.deleteBytes, shortcut("forward-delete")],
  [MenuCommandID.selectBlock, shortcut("primary+e")],
  // HxD has no such command, and Select Block took its key.
  [MenuCommandID.useSelectionForFind, null],
  [MenuCommandID.findNext, shortcut("F3")],
  [MenuCommandID.findPrevious, shortcut("shift+F3")],
  [MenuCommandID.goTo, shortcut("primary+g")],
]);

/**
 * Every shortcut of a profile. `toolIdentifiers` are the Tools menu's
 * tool-modules in its order: they take primary+1 to primary+9 in every
 * profile, as many as there are digits for. `conventions` is whose keys Default follows (see
 * {@link ShortcutConventions}).
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#ShortcutCatalog
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#ShortcutCatalog.bindings
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutCatalog.swift#ShortcutCatalog.keys
 */
export function catalogueBindings(
  profile: ShortcutProfileID,
  toolIdentifiers: readonly string[],
  conventions: ShortcutConventions = "mac"
): Map<string, KeyShortcut> {
  const result = new Map(STANDARD_SHORTCUTS);
  if (conventions === "windows") {
    for (const [command, keyed] of WINDOWS_CHANGES) {
      if (keyed === null) result.delete(command);
      else result.set(command, keyed);
    }
  }
  toolIdentifiers.slice(0, 9).forEach((identifier, index) => {
    result.set(
      toolCommand(identifier),
      new KeyShortcut({ kind: "character", character: String(index + 1) }, MOD.primary)
    );
  });
  if (profile === "hxd") {
    for (const [command, keyed] of HXD_CHANGES) {
      if (keyed === null) result.delete(command);
      else result.set(command, keyed);
    }
  }
  return result;
}
