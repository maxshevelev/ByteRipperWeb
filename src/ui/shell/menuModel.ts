/**
 * What a menu is made of, wherever it is shown.
 *
 * The toolbar's menu and every right-click menu are the same list of commands
 * in the same shape — upstream builds both out of `NSMenu` and so does this,
 * which is what keeps "Add Bookmark at 00001000" saying the same thing
 * whether it was reached from the bar or from the dump.
 */

export interface MenuAction {
  readonly kind?: "action";
  readonly label: string;
  /** Shown greyed at the right — the shortcut, not a second control. */
  readonly shortcut?: string | undefined;
  /**
   * The command the row is, by its identifier (`menu.edit.find`): the chosen shortcut profile
   * gives it its key, and a key the profile gives it runs the row
   * (`src/ui/shell/shortcutDispatcher.ts`).
   *
   * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.command
   * @upstream-differs a field of the row, where AppKit sets the item's identifier
   */
  readonly command?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** Drawn with a tick: a setting that is on, or the chosen one of a group. */
  readonly checked?: boolean | undefined;
  /** A group of mutually exclusive choices reads as radio, not checkbox. */
  readonly exclusive?: boolean | undefined;
  /** Drawn in the warning colour — a command that removes or overwrites. */
  readonly destructive?: boolean | undefined;
  /**
   * The desktop shell's menu answers this shortcut itself. Every other key is
   * answered by the page and only drawn by the menu; a command the page has no
   * key handler for — the shell's zoom — needs the menu to register it.
   */
  readonly shellKey?: boolean | undefined;
  /**
   * The desktop shell's own editing command the item runs — what the system's Edit menu sends:
   * it raises the focused element's `cut`, `copy` or `paste` event, which a text field answers
   * with its text and the dump with its bytes. Only a native menu has these; the page's menu
   * leaves the keys to the browser.
   */
  readonly role?: "cut" | "copy" | "paste" | undefined;
  /**
   * One of the app's commands the desktop shell's menu runs itself, in any tab — New Tab, Exit,
   * the zoom (`desktop/appMenu.cjs`). The page's own menu runs `onSelect` as for any row.
   */
  readonly app?:
    | "newWindow"
    | "newTab"
    | "closeWindow"
    | "quit"
    | "zoomIn"
    | "zoomOut"
    | "zoomReset"
    | "moveTab"
    | "mergeAll"
    | "toggleTabBar"
    | undefined;
  /**
   * What the row says in the shell's menus wherever this page has no word on it — Undo, where
   * this page says Undo Typing. The label itself when not given.
   */
  readonly restingLabel?: string | undefined;
  /**
   * The first and the last row of a stretch of the shell's menus that a tab of the app's own may
   * hand over by itself, its rows having changed while no dump's page is there to build the menus:
   * the projects (`desktopMenu.publishProjectRows`).
   */
  readonly group?: "projects" | undefined;
  /** What a pause over the row says — the phrase upstream's `ControlHelp.describe` sets on an item. */
  readonly tooltip?: string | undefined;
  readonly onSelect: () => void;
}

export interface MenuSeparator {
  readonly kind: "separator";
}

export interface MenuHeading {
  readonly kind: "heading";
  readonly label: string;
  /**
   * A heading that is a menu of its own — File, Edit, View — rather than the
   * title of a group inside one. The page's commands menu makes the first kind
   * its first level and its commands the second (see `sectionsOf`); the desktop
   * shell's menu bar makes it its top-level menus.
   */
  readonly opensMenu?: boolean | undefined;
}

/** One section of the commands menu: a name at the first level, its commands at the second. */
export interface MenuSection {
  readonly label: string;
  readonly items: MenuEntry[];
}

export type MenuEntry = MenuAction | MenuSeparator | MenuHeading;

export const isMenuAction = (entry: MenuEntry): entry is MenuAction =>
  entry.kind === undefined || entry.kind === "action";

/** Narrows a list so a section with nothing in it takes no space. */
export function compactEntries(entries: readonly (MenuEntry | undefined)[]): MenuEntry[] {
  const kept = entries.filter((entry): entry is MenuEntry => entry !== undefined);
  const result: MenuEntry[] = [];
  for (const entry of kept) {
    const previous = result[result.length - 1];
    // No separator to open a menu, and never two in a row.
    if (entry.kind === "separator" && (previous === undefined || previous.kind === "separator")) {
      continue;
    }
    // A heading with no commands under it is a promise the menu does not keep.
    if (previous?.kind === "heading" && entry.kind === "separator") {
      result.pop();
      continue;
    }
    result.push(entry);
  }
  // A separator or a heading at the end has nothing after it to separate or
  // to title.
  while (result.length > 0) {
    const last = result[result.length - 1];
    if (last === undefined || isMenuAction(last)) break;
    result.pop();
  }
  return result;
}

/**
 * The flat command list as its sections, for the commands menu's two levels:
 * every heading that opens a menu of its own — File, Edit, … — opens a section
 * and owns the entries up to the next such heading. What comes before the
 * first heading is not a section's: the first level is the names, and the one
 * item that used to stand there (Settings…) sits at the foot of File now.
 */
export function sectionsOf(entries: readonly MenuEntry[]): MenuSection[] {
  const sections: MenuSection[] = [];
  let current: MenuSection | undefined;
  for (const entry of entries) {
    if (entry.kind === "heading" && entry.opensMenu === true) {
      current = { label: entry.label, items: [] };
      sections.push(current);
      continue;
    }
    if (current !== undefined) current.items.push(entry);
  }
  return sections;
}
