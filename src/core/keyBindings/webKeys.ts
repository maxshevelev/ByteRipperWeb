import {
  FUNCTION_KEYS,
  type Key,
  KeyShortcut,
  MOD,
  shortcut,
} from "@/core/keyBindings/keyShortcut";
import type { ShortcutPlatform } from "@/core/keyBindings/shortcutDisplay";

/**
 * What the web edition adds to the shortcut model: reading a key event as a
 * shortcut, and the chords a browser keeps for itself.
 *
 * Pure: it takes the few fields of a keyboard event that matter, so every rule
 * is testable without a DOM.
 */

/** The part of a keyboard event a shortcut is read from. */
export interface ShortcutKeyEvent {
  readonly key: string;
  readonly code?: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  /**
   * The browser's own question about a modifier: AltGr is asked as `AltGraph`. Windows reports
   * AltGr as Ctrl+Alt, so without it a Polish `ł` (AltGr+L) would read as Ctrl+Alt+L.
   */
  readonly getModifierState?: (key: string) => boolean;
}

/**
 * The character a physical key types on a US layout, unshifted and shifted —
 * what a shortcut is spelt with when the event's own character is not it: an
 * Option-composed `¬` for ⌥⌘L on a Mac, a Cyrillic letter, a dead key.
 */
const CODE_CHARACTERS: Readonly<Record<string, readonly [string, string]>> = {
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Backquote: ["`", "~"],
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  Digit1: ["1", "!"],
  Digit2: ["2", "@"],
  Digit3: ["3", "#"],
  Digit4: ["4", "$"],
  Digit5: ["5", "%"],
  Digit6: ["6", "^"],
  Digit7: ["7", "&"],
  Digit8: ["8", "*"],
  Digit9: ["9", "("],
  Digit0: ["0", ")"],
};

/**
 * The shortcut a key-down is, or nothing for a key no shortcut can be made of —
 * Return, Tab, Space, Escape, ⌫, a modifier alone — for a chord with the
 * Windows key, which is the system's, and for a character typed with AltGr,
 * which is a character and not a chord.
 *
 * The modifiers are read for the platform: ⌘ is primary on a Mac and ⌃ is
 * control; Ctrl is primary everywhere else. The key is the character the key
 * types with Shift applied (`?` for ⇧/), as upstream reads it; a letter is read
 * as its Latin letter whatever the layout — the key that types `с` on a Russian
 * layout answers as `c` — and an Option-composed character as the key's own.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.shortcut
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.modifiers
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.asciiCharacter
 * @upstream-differs a browser's key event, whose `code` names the physical key, in place of an
 * `NSEvent` and the system's ASCII-capable layout
 */
export function shortcutFromKeyEvent(
  event: ShortcutKeyEvent,
  platform: ShortcutPlatform
): KeyShortcut | undefined {
  if (event.getModifierState?.("AltGraph") === true) return undefined;
  let modifiers = MOD.none;
  if (platform === "mac") {
    if (event.metaKey) modifiers |= MOD.primary;
    if (event.ctrlKey) modifiers |= MOD.control;
  } else {
    if (event.metaKey) return undefined;
    if (event.ctrlKey) modifiers |= MOD.primary;
  }
  if (event.altKey) modifiers |= MOD.option;
  if (event.shiftKey) modifiers |= MOD.shift;
  const key = keyOf(event, modifiers);
  return key === undefined ? undefined : new KeyShortcut(key, modifiers);
}

function keyOf(event: ShortcutKeyEvent, modifiers: number): Key | undefined {
  const name = event.key;
  const fn = /^F(\d{1,2})$/.exec(name);
  if (fn !== null) {
    const number = Number(fn[1]);
    return number >= FUNCTION_KEYS.lower && number <= FUNCTION_KEYS.upper
      ? { kind: "function", number }
      : undefined;
  }
  switch (name) {
    case "Delete":
      return { kind: "forwardDelete" };
    case "Insert":
      return { kind: "insert" };
    case "ArrowLeft":
      return { kind: "left" };
    case "ArrowRight":
      return { kind: "right" };
    case "ArrowUp":
      return { kind: "up" };
    case "ArrowDown":
      return { kind: "down" };
    default:
      break;
  }
  const code = event.code ?? "";
  const letter = /^Key([A-Z])$/.exec(code);
  const codeLetter = letter === null ? undefined : (letter[1] ?? "").toLowerCase();
  const characters = Array.from(name);
  const single = characters.length === 1 ? characters[0] : undefined;
  // A Latin letter is the letter, lowercase whatever Caps Lock says: Shift is a modifier only
  // when Shift is held, so Caps Lock never turns Ctrl+S into Save As.
  if (single !== undefined && /^[a-z]$/i.test(single)) {
    return { kind: "character", character: single.toLowerCase() };
  }
  // ⌥ composes another character on a Mac (¬ for ⌥L), and a dead key composes none: the key's
  // own character, as it is on a US layout, is the one the shortcut is written with.
  if ((modifiers & MOD.option) !== 0 || name === "Dead") {
    const pair = CODE_CHARACTERS[code];
    if (pair !== undefined) return { kind: "character", character: pair[event.shiftKey ? 1 : 0] };
    if (codeLetter !== undefined) return { kind: "character", character: codeLetter };
  }
  if (single === undefined) return undefined;
  const ascii = /^[\x21-\x7e]$/.test(single);
  if (ascii) return { kind: "character", character: single };
  // A letter of another script — Cyrillic, Greek — answers as the key it is on, as a menu's
  // shortcuts do on such a layout: the key that types `с` is ⌘C.
  if (/\p{L}/u.test(single) && !/\p{Script=Latin}/u.test(single)) {
    if (codeLetter !== undefined) return { kind: "character", character: codeLetter };
    const pair = CODE_CHARACTERS[code];
    if (pair !== undefined) return { kind: "character", character: pair[event.shiftKey ? 1 : 0] };
    return undefined;
  }
  // A Latin letter beyond ASCII (ü, ß, ł) or a sign beyond it (§) is a key of its own, which no
  // shortcut is written with: it is not the US key that sits where it does.
  return undefined;
}

/**
 * The chords the browser edition does not use, in two kinds.
 *
 * - **Reserved**: the browser acts on them and never hands them to a page —
 *   new, closed and restored tabs and windows, a private window, quitting; on
 *   Windows Ctrl+F4 (close the tab), Alt+F4 and Ctrl+Shift+Del (clear data).
 *   Chromium's reserved set (`IsReservedCommandOrKey`) and Firefox's.
 * - **Left to the browser**: a page could take them with `preventDefault`, and
 *   this one does not, as it never has — switching to a tab by its number, the
 *   page zoom (which is this edition's zoom), the developer tools, and on a Mac
 *   Hide, the browser's own settings and full screen.
 *
 * A shortcut on either is left off the menu and refused by the recorder; the
 * desktop shell owns its keys and keeps none of these.
 *
 * @web-only upstream's menu bar answers every key it is given
 */
export function browserReservedShortcuts(platform: ShortcutPlatform): readonly KeyShortcut[] {
  const reserved = [
    "primary+n",
    "primary+t",
    "primary+w",
    "shift+primary+n",
    "shift+primary+t",
    "shift+primary+w",
    ...(platform === "mac"
      ? ["primary+q"]
      : ["primary+F4", "option+F4", "shift+primary+forward-delete"]),
  ];
  const leftToTheBrowser = [
    "primary+1",
    "primary+2",
    "primary+3",
    "primary+4",
    "primary+5",
    "primary+6",
    "primary+7",
    "primary+8",
    "primary+9",
    "primary+0",
    "primary+=",
    "primary+-",
    "primary+plus",
    ...(platform === "mac"
      ? [
          "primary+h",
          "primary+,",
          "option+primary+i",
          "option+primary+j",
          "option+primary+c",
          "control+primary+f",
        ]
      : ["shift+primary+i", "shift+primary+j", "shift+primary+c", "F11", "F12"]),
  ];
  return [...reserved, ...leftToTheBrowser].map(shortcut);
}

/**
 * The chords the desktop shell's system keeps for the app itself, outside the page's menus: on a
 * Mac the application menu's Quit, Hide and Hide Others, on Windows Alt+F4, which closes the
 * window. A command is never given one, so recording one cannot quit, hide or close the app.
 *
 * @web-only upstream's Hide and Quit are commands of its own menu, which a profile lists
 */
export function shellReservedShortcuts(platform: ShortcutPlatform): readonly KeyShortcut[] {
  return (platform === "mac" ? ["primary+q", "primary+h", "option+primary+h"] : ["option+F4"]).map(
    shortcut
  );
}

/** Whether the shell's system keeps `keyed` for the app (see {@link shellReservedShortcuts}). */
export function isShellReserved(keyed: KeyShortcut, platform: ShortcutPlatform): boolean {
  return shellReservedShortcuts(platform).some((reserved) => reserved.equals(keyed));
}

/** Whether a browser keeps `keyed` for itself on `platform` (see {@link browserReservedShortcuts}). */
export function isBrowserReserved(keyed: KeyShortcut, platform: ShortcutPlatform): boolean {
  return browserReservedShortcuts(platform).some((reserved) => reserved.equals(keyed));
}

/**
 * The text editing chords every platform gives a text field: Cut, Copy, Paste,
 * Select All, Undo and Redo. A focused field keeps them whatever the profile
 * gives them (`Design/KEYBOARD_SHORTCUTS.md`, "Text and lists keep their keys").
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#ShortcutTextGuard.textCommands
 * @upstream-differs the chords alone: the field answers them itself, as a browser's does
 */
export const TEXT_FIELD_SHORTCUTS: readonly KeyShortcut[] = [
  "primary+x",
  "primary+c",
  "primary+v",
  "primary+a",
  "primary+z",
  "shift+primary+z",
].map(shortcut);
