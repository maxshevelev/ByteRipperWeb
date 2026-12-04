/**
 * A keyboard shortcut, platform-neutral (`Design/KEYBOARD_SHORTCUTS.md`).
 *
 * Pure: the model of a shortcut, its stored form and its normal form, with no
 * DOM and no React. Upstream's `Packages/KeyBindings`, ported as it is, so a
 * table of shortcuts reads the same in Swift, in a settings record and here.
 */

/**
 * The modifiers of a shortcut, as a set of bits.
 *
 * `primary` is the modifier the platform's own commands are made with —
 * Command on a Mac, Ctrl on Windows and Linux — so that "Paste is primary+V" is
 * one fact everywhere. `control` is the Mac's ⌃, a modifier of its own there;
 * elsewhere it has no key to stand for, and a shortcut that needs it is
 * reported unavailable (`shortcutProblem`).
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyModifiers
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyModifiers.rawValue
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyModifiers.init
 * @upstream-differs a number of bits with named constants, where Swift has an `OptionSet`
 */
export type KeyModifiers = number;

/**
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyModifiers.primary
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyModifiers.shift
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyModifiers.option
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyModifiers.control
 */
export const MOD = {
  none: 0,
  primary: 1 << 0,
  shift: 1 << 1,
  option: 1 << 2,
  control: 1 << 3,
} as const;

/**
 * Every modifier with its name in the stored form, in the order the Mac draws
 * them (⌃⌥⇧⌘) — which is also the order they are written in.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyModifiers.named
 */
const NAMED_MODIFIERS: readonly (readonly [number, string])[] = [
  [MOD.control, "control"],
  [MOD.option, "option"],
  [MOD.shift, "shift"],
  [MOD.primary, "primary"],
];

/** Whether `modifiers` holds every bit of `wanted`. */
export const hasModifiers = (modifiers: KeyModifiers, wanted: number): boolean =>
  (modifiers & wanted) === wanted;

/**
 * The key of a shortcut, without its modifiers.
 *
 * A `character` key is the character the key types with Shift applied where
 * Shift changes it — `?`, not `/` — and a lowercase letter for a letter, whose
 * Shift is a modifier of the shortcut instead. That is how the Mac's menus
 * spell a key, and it is what keeps ⇧⌘/ and ⌘? from being two shortcuts for one
 * chord. A `function` key is F1 to F20; `forwardDelete` is ⌦ on a Mac and Del on
 * a PC keyboard.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#Key
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#Key.character
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#Key.function
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#Key.forwardDelete
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#Key.left
 */
export type Key =
  | { readonly kind: "character"; readonly character: string }
  | { readonly kind: "function"; readonly number: number }
  | { readonly kind: "forwardDelete" }
  // @web-only Insert, the key a PC keyboard switches the typing mode with: upstream's Mac
  // keyboards have none
  | { readonly kind: "insert" }
  | { readonly kind: "left" }
  | { readonly kind: "right" }
  | { readonly kind: "up" }
  | { readonly kind: "down" };

/** @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#Key.isArrow */
export const isArrow = (key: Key): boolean =>
  key.kind === "left" || key.kind === "right" || key.kind === "up" || key.kind === "down";

/** The function keys a shortcut may use. */
// @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.functionKeys
export const FUNCTION_KEYS = { lower: 1, upper: 20 } as const;

const isLetter = (character: string): boolean => /^\p{L}$/u.test(character);
const isUppercase = (character: string): boolean =>
  character !== character.toLowerCase() && character === character.toUpperCase();

/**
 * One key with its modifiers: what a menu command answers to.
 *
 * Immutable, and always in its normal form, so two shortcuts are the same chord
 * exactly when their `storageString`s are equal — which is how they are
 * compared and how they key a map.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.key
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.modifiers
 * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.description
 */
export class KeyShortcut {
  readonly key: Key;
  readonly modifiers: KeyModifiers;

  /**
   * A shortcut in its normal form: a letter lowercase, and Shift kept only
   * where it is not already in the character (see {@link Key}).
   *
   * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.init
   */
  constructor(key: Key, modifiers: KeyModifiers = MOD.none) {
    if (key.kind === "character") {
      const character = key.character;
      if (isLetter(character)) {
        this.key = { kind: "character", character: character.toLowerCase() };
        // An uppercase letter is how AppKit writes ⇧ into a key equivalent
        // ("S" for ⇧⌘S); the normal form says it outright.
        this.modifiers = isUppercase(character) ? modifiers | MOD.shift : modifiers;
      } else {
        this.key = key;
        this.modifiers = modifiers & ~MOD.shift;
      }
    } else {
      this.key = key;
      this.modifiers = modifiers;
    }
  }

  /**
   * The shortcut as it is written down: modifier names and the key, joined by
   * `+` — `shift+primary+s`, `shift+F3`, `forward-delete`. The settings keep it
   * in this form and the profiles are written in it.
   *
   * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.storageString
   */
  get storageString(): string {
    const names = NAMED_MODIFIERS.filter(([bit]) => (this.modifiers & bit) !== 0).map(
      ([, name]) => name
    );
    return [...names, tokenFor(this.key)].join("+");
  }

  toString(): string {
    return this.storageString;
  }

  equals(other: KeyShortcut | undefined): boolean {
    return other !== undefined && other.storageString === this.storageString;
  }

  /**
   * Reads `storageString` back; nothing for anything that is not one — `shift`
   * with a character that is not a letter included: such a key is written as
   * the character Shift makes (`primary+?`), and silently reading
   * `shift+primary+/` as ⌘/ would be a different shortcut from the one written.
   *
   * @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.init
   */
  static fromStorage(storage: string): KeyShortcut | undefined {
    // The key is the last component, and `+` is a key of its own spelled
    // `plus`, so splitting on `+` is unambiguous.
    const parts = storage.split("+");
    const last = parts[parts.length - 1];
    if (last === undefined) return undefined;
    const key = keyFor(last);
    if (key === undefined) return undefined;
    let modifiers = MOD.none;
    for (const name of parts.slice(0, -1)) {
      const bit = NAMED_MODIFIERS.find(([, named]) => named === name)?.[0];
      if (bit === undefined || (modifiers & bit) !== 0) return undefined;
      modifiers |= bit;
    }
    if (key.kind === "character" && !isLetter(key.character) && (modifiers & MOD.shift) !== 0) {
      return undefined;
    }
    return new KeyShortcut(key, modifiers);
  }
}

/** `KeyShortcut.fromStorage`, for a table known to be well formed. */
export function shortcut(storage: string): KeyShortcut {
  const read = KeyShortcut.fromStorage(storage);
  if (read === undefined) throw new Error(`not a shortcut: ${storage}`);
  return read;
}

/** @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.namedKeys */
const NAMED_KEYS: readonly (readonly [string, string])[] = [
  ["forwardDelete", "forward-delete"],
  ["insert", "insert"],
  ["left", "left"],
  ["right", "right"],
  ["up", "up"],
  ["down", "down"],
];

/** @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.token */
function tokenFor(key: Key): string {
  switch (key.kind) {
    case "character":
      return key.character === "+" ? "plus" : key.character;
    case "function":
      return `F${key.number}`;
    default:
      return NAMED_KEYS.find(([kind]) => kind === key.kind)?.[1] ?? "";
  }
}

/** @upstream Packages/KeyBindings/Sources/KeyBindings/KeyShortcut.swift#KeyShortcut.key */
function keyFor(token: string): Key | undefined {
  if (token === "plus") return { kind: "character", character: "+" };
  const named = NAMED_KEYS.find(([, name]) => name === token)?.[0];
  if (named !== undefined) return { kind: named } as Key;
  const fn = /^F(\d+)$/.exec(token);
  if (fn !== null) {
    const number = Number(fn[1]);
    return number >= FUNCTION_KEYS.lower && number <= FUNCTION_KEYS.upper
      ? { kind: "function", number }
      : undefined;
  }
  const characters = Array.from(token);
  const character = characters[0];
  if (characters.length !== 1 || character === undefined || /^\s$/u.test(character)) {
    return undefined;
  }
  return { kind: "character", character };
}
