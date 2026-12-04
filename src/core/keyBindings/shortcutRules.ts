import { isArrow, type KeyShortcut, MOD } from "@/core/keyBindings/keyShortcut";
import type { ShortcutConventions } from "@/core/keyBindings/shortcutCatalog";
import type { ShortcutPlatform } from "@/core/keyBindings/shortcutDisplay";

/**
 * Why a shortcut cannot be given to a command.
 *
 * - `needsCommandModifier` — a key that types (a letter, a digit, a sign) or an
 *   arrow, pressed without primary or ⌃ — or, where Default follows Windows (the desktop shell
 *   on a PC), Alt. It belongs to whatever has the focus:
 *   the dump takes hex digits and arrows as edits and moves, and a text field
 *   takes every one of them.
 * - `reservedForCaret` — primary+arrow and primary+Shift+arrow move the caret in
 *   the dump to the row's ends and the file's; they are not menu commands, and a
 *   menu shortcut would take them away.
 * - `unavailableOnPlatform` — ⌃ on Windows, which has no such key apart from
 *   Ctrl, and Ctrl is primary there.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutProblem
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutProblem.needsCommandModifier
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutProblem.reservedForCaret
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutProblem.unavailableOnPlatform
 */
export type ShortcutProblem = "needsCommandModifier" | "reservedForCaret" | "unavailableOnPlatform";

/**
 * What stops this shortcut being given to a command, or nothing.
 *
 * Function keys and ⌦ are allowed bare: nothing types them, and they are what
 * HxD's Find Again (F3) and Delete (Del) are on.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#KeyShortcut.problem
 */
export function shortcutProblem(
  keyed: KeyShortcut,
  platform: ShortcutPlatform = "mac",
  conventions: ShortcutConventions = "mac"
): ShortcutProblem | undefined {
  const modifiers = keyed.modifiers;
  if (platform === "windows" && (modifiers & MOD.control) !== 0) return "unavailableOnPlatform";
  switch (keyed.key.kind) {
    case "function":
    case "forwardDelete":
    case "insert":
      return undefined;
    default: {
      // In a Windows application Alt makes a command's key as Ctrl does — Alt+← for Back, as
      // everywhere there — where a Mac's ⌥ only types another character, and a browser keeps
      // Alt with a letter for its own menus.
      // @web-only upstream's rules are a Mac's
      const commandModifiers =
        conventions === "windows"
          ? MOD.primary | MOD.control | MOD.option
          : MOD.primary | MOD.control;
      if ((modifiers & commandModifiers) === 0) return "needsCommandModifier";
      const onlyPrimaryAndShift = (modifiers & ~(MOD.primary | MOD.shift)) === 0;
      if (isArrow(keyed.key) && (modifiers & MOD.primary) !== 0 && onlyPrimaryAndShift) {
        return "reservedForCaret";
      }
      return undefined;
    }
  }
}

/**
 * One shortcut that more than one command is given. The commands are in menu
 * order: the first is the one that answers the keys; the others keep the
 * shortcut only on paper, marked in the editor, until it is resolved.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutConflict
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutConflict.shortcut
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutConflict.commands
 */
export interface ShortcutConflict {
  readonly shortcut: KeyShortcut;
  readonly commands: readonly string[];
}

/** @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutConflict.responder */
export const conflictResponder = (conflict: ShortcutConflict): string => conflict.commands[0] ?? "";

/**
 * Every shortcut given to more than one command, in the order its first command
 * comes in `order`. A command missing from `order` counts after every listed
 * one, by its identifier, so the answer never depends on a map's order.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutConflicts
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutConflicts.find
 */
export function findConflicts(
  bindings: ReadonlyMap<string, KeyShortcut>,
  order: readonly string[]
): ShortcutConflict[] {
  const rank = new Map<string, number>();
  order.forEach((command, index) => {
    if (!rank.has(command)) rank.set(command, index);
  });
  const compare = (lhs: string, rhs: string): number => {
    const l = rank.get(lhs);
    const r = rank.get(rhs);
    if (l !== undefined && r !== undefined) return l - r;
    if (l !== undefined) return -1;
    if (r !== undefined) return 1;
    return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
  };
  const byShortcut = new Map<string, { shortcut: KeyShortcut; commands: string[] }>();
  for (const [command, keyed] of bindings) {
    const entry = byShortcut.get(keyed.storageString);
    if (entry === undefined)
      byShortcut.set(keyed.storageString, { shortcut: keyed, commands: [command] });
    else entry.commands.push(command);
  }
  return [...byShortcut.values()]
    .filter((entry) => entry.commands.length > 1)
    .map((entry) => ({ shortcut: entry.shortcut, commands: [...entry.commands].sort(compare) }))
    .sort((a, b) => compare(conflictResponder(a), conflictResponder(b)));
}

/**
 * The bindings a menu can carry: every conflict resolved in favour of its
 * responder, the other commands left without a shortcut.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutConflicts.resolved
 */
export function resolveConflicts(
  bindings: ReadonlyMap<string, KeyShortcut>,
  order: readonly string[]
): Map<string, KeyShortcut> {
  const result = new Map(bindings);
  for (const conflict of findConflicts(bindings, order)) {
    for (const loser of conflict.commands.slice(1)) result.delete(loser);
  }
  return result;
}
