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
 * Return, Tab, Space, Escape, ⌫, a modifier alone — and for a chord with the
 * Windows key, which is the system's.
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
  // A Latin letter on whatever layout: the physical key's name, as a menu's
  // shortcuts answer to it.
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter !== null && !/^[a-z]$/i.test(name)) {
    return { kind: "character", character: (letter[1] ?? "").toLowerCase() };
  }
  const characters = Array.from(name);
  const single = characters.length === 1 ? characters[0] : undefined;
  const printable =
    single !== undefined && single.charCodeAt(0) > 0x20 && single.charCodeAt(0) !== 0x7f;
  const ascii = single !== undefined && /^[\x21-\x7e]$/.test(single);
  // ⌥ composes another character on a Mac, and a dead key composes none: the
  // key's own character is the one the shortcut is written with.
  const composed = (modifiers & MOD.option) !== 0 || !ascii;
  if (composed) {
    const pair = CODE_CHARACTERS[code];
    if (pair !== undefined) return { kind: "character", character: pair[event.shiftKey ? 1 : 0] };
    if (letter !== null) return { kind: "character", character: (letter[1] ?? "").toLowerCase() };
  }
  if (!printable || single === undefined) return undefined;
  return { kind: "character", character: single };
}

/**
 * The chords a browser keeps for itself and never hands to a page, or hands to
 * it only after it has acted: new and closed windows and tabs, the tab digits,
 * the developer tools, the page zoom, and on a Mac the application menu's own
 * keys. A shortcut on one of them is a shortcut that never runs, so the browser
 * edition leaves it off the menu and the recorder refuses it.
 *
 * The desktop shell owns its keys, and keeps none of these.
 *
 * @web-only upstream's menu bar answers every key it is given
 */
export function browserReservedShortcuts(platform: ShortcutPlatform): readonly KeyShortcut[] {
  const both = [
    "primary+n",
    "primary+t",
    "primary+w",
    "shift+primary+n",
    "shift+primary+t",
    "shift+primary+w",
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
  ];
  const own =
    platform === "mac"
      ? [
          "primary+q",
          "primary+h",
          "primary+,",
          "primary+?",
          "option+primary+i",
          "option+primary+j",
          "option+primary+c",
          "control+primary+f",
        ]
      : ["shift+primary+i", "shift+primary+j", "shift+primary+c", "F11", "F12", "option+F4"];
  return [...both, ...own].map(shortcut);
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
