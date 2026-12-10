import { type KeyShortcut, MOD, shortcut } from "@/core/keyBindings/keyShortcut";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { shortcutFromKeyEvent, TEXT_FIELD_SHORTCUTS } from "@/core/keyBindings/webKeys";
import { commandForShortcut, inShellEdition, shortcutPlatform } from "@/state/keyboardShortcuts";
import { isTextEntry } from "@/state/textFocusStore";
import { recordUsage, runningRowFrom } from "@/state/usageStatistics";
import { workspaceStore } from "@/state/workspaceStore";
import { isMenuAction, type MenuEntry } from "@/ui/shell/menuModel";

/**
 * The page's menu bar for the keyboard: a key-down is read as a shortcut, the chosen profile names
 * the command it runs, and the command runs as its menu row would — greyed, it does nothing
 * (`Design/KEYBOARD_SHORTCUTS.md`).
 *
 * One listener at the window, in the capture phase, as upstream's menu bar sees a key before the
 * view with the focus: the dump and the fields hear only what the profile leaves them. What a
 * focused text field or list keeps is upstream's `ShortcutTextGuard`, written out here.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#ShortcutTextGuard
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#ShortcutTextGuard.handle
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#ShortcutTextGuard.install
 * @upstream-differs a browser hands a page a key after it has been offered to nothing else, so the
 * guard is a list of keys the dispatcher leaves alone rather than a monitor that answers them
 */

/** What a key does once it has a command. */
interface CommandAction {
  readonly run: () => void;
  readonly disabled: boolean;
  /** The desktop shell's menu answers the key itself (`MenuAction.shellKey`). */
  readonly shellKey: boolean;
}

/**
 * A command's own answer to its key, where a key means more than the menu row: Copy and Paste,
 * whose bytes travel in the browser's own clipboard events. Answers whether it took the key.
 */
export type KeyAction = (target: Element | null) => boolean;

const fromMenus = new Map<string, Map<string, CommandAction>>();
const keyActions = new Map<string, KeyAction>();

/**
 * Hands the dispatcher the rows of a menu, as the menu draws them now: a command's row runs it,
 * and a greyed row takes its key and does nothing. `source` names the menu, so a second one — the
 * desktop shell's bar beside the page's — does not take the first's rows away.
 */
export function publishMenuCommands(source: string, entries: readonly MenuEntry[]): void {
  const rows = new Map<string, CommandAction>();
  for (const entry of entries) {
    if (!isMenuAction(entry) || entry.command === undefined) continue;
    rows.set(entry.command, {
      run: entry.onSelect,
      disabled: entry.disabled === true,
      shellKey: entry.shellKey === true,
    });
  }
  fromMenus.set(source, rows);
}

/** Gives a command a key action of its own; answers the way to take it back. */
export function registerKeyAction(command: string, action: KeyAction): () => void {
  keyActions.set(command, action);
  return () => {
    if (keyActions.get(command) === action) keyActions.delete(command);
  };
}

/**
 * Runs `command`'s key action on whatever has the keyboard, as its key would: the shell's Cut,
 * Copy and Paste rows when the profile leaves them no role (`desktopMenu.nativeMenus`).
 *
 * @web-only the rows Electron's roles stand for when the profile moves their keys
 */
export function runKeyAction(command: string): void {
  const target = typeof document === "undefined" ? null : document.activeElement;
  keyActions.get(command)?.(target);
}

function menuRow(command: string): CommandAction | undefined {
  for (const rows of fromMenus.values()) {
    const row = rows.get(command);
    if (row !== undefined) return row;
  }
  return undefined;
}

/** Whether the keyboard is in a dump: the one place ⌦ reaches a command from. */
export const inDump = (target: Element | null): boolean =>
  target?.closest(".hex-scroller") !== null && target !== null;

/**
 * Keys a platform has for a command besides the profile's, answered only while the profile gives
 * the chord nothing: F1 for the help, which is what a web application is expected to answer; on a
 * PC keyboard Ctrl+Y for Redo, as every editor there has it; and in the shell on Windows Ctrl+F4
 * for Close, which is how a document is closed there, and Ctrl+Shift+Z for Redo, which Default
 * there gives Ctrl+Y.
 *
 * @web-only upstream's menus carry one key per command
 */
export function aliasFor(keyed: KeyShortcut): string | undefined {
  if (keyed.equals(shortcut("F1"))) return MenuCommandID.helpBook;
  if (shortcutPlatform() !== "windows") return undefined;
  if (keyed.equals(shortcut("primary+y"))) return MenuCommandID.redo;
  if (inShellEdition() && keyed.equals(shortcut("primary+F4"))) return MenuCommandID.close;
  if (inShellEdition() && keyed.equals(shortcut("shift+primary+z"))) return MenuCommandID.redo;
  return undefined;
}

/** The browser's own clipboard chord a shortcut is, if it is one. */
function clipboardChord(keyed: KeyShortcut): string | undefined {
  if (keyed.equals(shortcut("primary+x"))) return MenuCommandID.cut;
  if (keyed.equals(shortcut("primary+c"))) return MenuCommandID.copy;
  if (keyed.equals(shortcut("primary+v"))) return MenuCommandID.paste;
  return undefined;
}

/** When ⌘V was pressed in the dump for Paste Insert, until the paste it raises or the next key. */
let insertingPasteAt: number | undefined;

/**
 * How long a ⌘V waits for its paste event. The event does not come in the key's own task: on a
 * Mac the browser's Edit menu raises it once the page has left the key alone, a round trip later.
 */
const PASTE_INSERT_WINDOW_MS = 1000;

/**
 * Whether the paste event in hand is a Paste Insert — ⌘V under a profile that gives Paste Insert
 * the browser's own paste chord, as HxD's does. Read once by the dump's paste handler; a paste
 * after another key, a press, or too long after, is the profile's Paste.
 */
export function takePasteInsert(): boolean {
  const at = insertingPasteAt;
  insertingPasteAt = undefined;
  return at !== undefined && performance.now() - at < PASTE_INSERT_WINDOW_MS;
}

/**
 * A press anywhere ends a ⌘V's wait: a paste after it came from a menu, not from the key.
 *
 * @web-only the browser's paste event, which upstream's menu does not wait for
 */
export function forgetPasteInsert(): void {
  insertingPasteAt = undefined;
}

/** Whether a modal dialog stands between the menus and the workspace. */
function modalOpen(): boolean {
  if (typeof document === "undefined") return false;
  try {
    return document.querySelector("dialog:modal") !== null;
  } catch {
    return document.querySelector("dialog[open]") !== null;
  }
}

/**
 * Whether the keyboard is with nothing that selects its own: no control has it, or the
 * toolbar's button does. In the shell on a Mac the menu then answers Select All with the
 * active pane's bytes; off a Mac the page hears Ctrl+A first, so the dispatcher answers it.
 *
 * @web-only the key a Mac's menu sees before the page
 */
const withNothingToSelect = (target: Element | null): boolean =>
  target === null ||
  target.tagName === "BODY" ||
  target.tagName === "HTML" ||
  target.closest(".toolbar") !== null;

/** Whether `element` takes `command`'s key itself (`data-own-shortcuts`). */
const ownsCommand = (element: Element | null, command: string): boolean =>
  element?.closest(`[data-own-shortcuts~="${command}"]`) !== null && element !== null;

/**
 * Answers a key-down: runs the command the profile gives it and keeps the key from everything
 * else, or leaves the event as it was.
 */
export function dispatchShortcutKey(event: KeyboardEvent): void {
  insertingPasteAt = undefined;
  if (event.defaultPrevented || modalOpen()) return;
  const keyed = shortcutFromKeyEvent(event, shortcutPlatform());
  if (keyed === undefined) return;
  const command = commandForShortcut(keyed) ?? aliasFor(keyed);
  if (command === undefined) return;
  const target = event.target instanceof Element ? event.target : null;

  // A text field keeps its own editing keys, whatever command the profile gives them — and on a
  // PC keyboard every Ctrl+Alt character, which is how a layout without AltGr's own report types
  // its third-level characters (ł, €, @).
  if (target !== null && isTextEntry(target)) {
    if (TEXT_FIELD_SHORTCUTS.some((text) => text.equals(keyed))) {
      // In the shell a system chord the profile gives another command — HxD's ⌘V, Paste Insert —
      // is on no Edit menu role (`desktopMenu.nativeMenus`), and a Mac's Electron has no other
      // way to it: the field's own Cut, Copy or Paste is run here.
      const chord = clipboardChord(keyed);
      if (inShellEdition() && chord !== undefined && chord !== command) {
        if (keyActions.get(chord)?.(target) === true) {
          event.preventDefault();
          event.stopPropagation();
        }
      }
      return;
    }
    const ctrlAlt = MOD.option | (shortcutPlatform() === "mac" ? MOD.control : MOD.primary);
    if (keyed.key.kind === "character" && (keyed.modifiers & ctrlAlt) === ctrlAlt) return;
    // Insert is the field's: the typing mode it switches is the dump's.
    if (keyed.key.kind === "insert") return;
    // Alt with the keypad's digits types a character by its code on Windows (Alt+0169, ©).
    if (event.code?.startsWith("Numpad") === true && keyed.modifiers === MOD.option) return;
  }
  // ⌦ — bare, or with ⇧ or ⌥ — reaches a command only from the dump: anywhere else it deletes in
  // a field or removes a list's row, and with nothing focused it does nothing.
  if (
    keyed.key.kind === "forwardDelete" &&
    (keyed.modifiers & (MOD.primary | MOD.control)) === 0 &&
    !inDump(target)
  ) {
    return;
  }
  if (ownsCommand(target, command)) return;
  // Select All belongs to whatever holds the keyboard: the dump's bytes from the dump, and a tool's
  // details, the help or a tree select their own — as they did before the profiles. In the shell
  // off a Mac, with nothing that selects its own, it is the active pane's, as the menu's on a Mac.
  const pageFirst = command === MenuCommandID.selectAll && shortcutPlatform() !== "mac";
  if (
    command === MenuCommandID.selectAll &&
    !inDump(target) &&
    !(pageFirst && inShellEdition() && withNothingToSelect(target))
  ) {
    return;
  }

  // The browser's own clipboard chords carry their bytes in its own events: Cut, Copy and Paste on
  // their own chords are left to them, and Paste Insert on ⌘V marks the paste the dump is about to
  // receive.
  const chord = clipboardChord(keyed);
  if (chord !== undefined && chord === command) return;
  // In the browser, Paste Insert on ⌘V marks the paste the dump is about to receive. In the shell
  // no menu role carries the chord then (`desktopMenu.nativeMenus`), so the command's own row
  // reads the clipboard, inserting, whichever of page and menu sees a key first.
  if (
    chord === MenuCommandID.paste &&
    command === MenuCommandID.pasteInsert &&
    inDump(target) &&
    !inShellEdition()
  ) {
    insertingPasteAt = performance.now();
    return;
  }

  const own = keyActions.get(command);
  if (own?.(target) === true) {
    event.preventDefault();
    event.stopPropagation();
    recordUsage({ kind: "commandUsed", command, via: "key" });
    return;
  }
  const row = menuRow(command);
  // The shell's menu registers this row's key and answers it itself; running it here too would
  // open a second window. Except Select All off a Mac: there the page hears a key before the
  // menu, and the page's own select-all takes Ctrl+A, so the menu never sees it. Selecting
  // every byte twice, should both answer, selects them once.
  if (row === undefined) return;
  if (row.shellKey && inShellEdition() && !pageFirst) return;
  // A greyed command takes its key and does nothing, while a file is open — the browser's own
  // answer to ⌘S or ⌘F would be a stranger one. With nothing open the key is the browser's.
  const { panes } = workspaceStore.getSnapshot();
  if (row.disabled) {
    if (panes.a !== undefined || panes.b !== undefined) {
      event.preventDefault();
      event.stopPropagation();
    }
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  runningRowFrom("key", () => row.run());
  recordUsage({ kind: "commandUsed", command, via: "key" });
}
