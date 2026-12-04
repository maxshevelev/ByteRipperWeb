import { KeyShortcut } from "@/core/keyBindings/keyShortcut";
import {
  catalogueBindings,
  isShortcutProfileID,
  type ShortcutConventions,
  type ShortcutProfileID,
} from "@/core/keyBindings/shortcutCatalog";

/**
 * The custom profile: one of the shipped profiles, and the commands whose
 * shortcut differs from it.
 *
 * Kept as changes rather than as a full table, so that a command a later
 * version adds — or a key a shipped profile later moves — reaches a custom
 * profile too, wherever its owner has not decided otherwise.
 *
 * Immutable: every change answers a new profile, so a store can hold one and a
 * view can compare two.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.base
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.changes
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.init
 * @upstream-differs a value whose changes answer a new one, where Swift's struct mutates in place
 */
export class CustomShortcuts {
  /** A command's own shortcut; `null` where its owner took the shortcut away. */
  readonly changes: ReadonlyMap<string, KeyShortcut | null>;
  /** The profile the changes are made over. */
  readonly base: ShortcutProfileID;

  constructor(
    base: ShortcutProfileID,
    changes: ReadonlyMap<string, KeyShortcut | null> = new Map()
  ) {
    this.base = base;
    this.changes = changes;
  }

  /** @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.bindings */
  bindings(
    toolIdentifiers: readonly string[],
    conventions: ShortcutConventions = "mac"
  ): Map<string, KeyShortcut> {
    const result = catalogueBindings(this.base, toolIdentifiers, conventions);
    for (const [command, keyed] of this.changes) {
      if (keyed === null) result.delete(command);
      else result.set(command, keyed);
    }
    return result;
  }

  /**
   * Gives `command` a shortcut, or none. Setting the base profile's own
   * shortcut forgets the change, so Restore and setting the same keys by hand
   * leave the same profile behind.
   *
   * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.set
   */
  set(
    keyed: KeyShortcut | undefined,
    command: string,
    toolIdentifiers: readonly string[],
    conventions: ShortcutConventions = "mac"
  ): CustomShortcuts {
    const inherited = catalogueBindings(this.base, toolIdentifiers, conventions).get(command);
    const changes = new Map(this.changes);
    const same =
      keyed === undefined
        ? inherited === undefined
        : inherited !== undefined && keyed.equals(inherited);
    if (same) changes.delete(command);
    else changes.set(command, keyed ?? null);
    return new CustomShortcuts(this.base, changes);
  }

  /**
   * Puts the profile on another base and keeps what its owner set: every
   * command keeps the shortcut it has now if it was changed, and takes the new
   * base's otherwise. A change that the new base already makes is no longer a
   * change and is forgotten.
   *
   * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.rebase
   */
  rebase(
    profile: ShortcutProfileID,
    toolIdentifiers: readonly string[],
    conventions: ShortcutConventions = "mac"
  ): CustomShortcuts {
    if (profile === this.base) return this;
    let rebased = new CustomShortcuts(profile);
    for (const [command, keyed] of this.changes) {
      rebased = rebased.set(keyed ?? undefined, command, toolIdentifiers, conventions);
    }
    return rebased;
  }

  /**
   * Back to the base profile's shortcut.
   *
   * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.restore
   */
  restore(command: string): CustomShortcuts {
    if (!this.changes.has(command)) return this;
    const changes = new Map(this.changes);
    changes.delete(command);
    return new CustomShortcuts(this.base, changes);
  }

  equals(other: CustomShortcuts | undefined): boolean {
    return other !== undefined && other.encoded() === this.encoded();
  }

  /**
   * JSON: `{"base":"hxd","changes":{"menu.edit.find-next":"F3","menu.edit.go-to":""}}`,
   * an empty string being no shortcut. Sorted keys, so the same profile is the
   * same text.
   *
   * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.encoded
   * @upstream-differs text rather than bytes: the settings store keeps a string
   */
  encoded(): string {
    const changes: Record<string, string> = {};
    for (const command of [...this.changes.keys()].sort()) {
      changes[command] = this.changes.get(command)?.storageString ?? "";
    }
    return JSON.stringify({ base: this.base, changes });
  }

  /**
   * Reads `encoded()` back. A change that does not read — written by a later
   * version with a key this one does not know — is dropped rather than failing
   * the whole profile.
   *
   * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#CustomShortcuts.init
   */
  static decode(text: string): CustomShortcuts | undefined {
    let object: unknown;
    try {
      object = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (typeof object !== "object" || object === null) return undefined;
    const record = object as { base?: unknown; changes?: unknown };
    if (!isShortcutProfileID(record.base)) return undefined;
    const changes = new Map<string, KeyShortcut | null>();
    if (typeof record.changes === "object" && record.changes !== null) {
      for (const [command, value] of Object.entries(record.changes as Record<string, unknown>)) {
        if (typeof value !== "string") continue;
        if (value === "") {
          changes.set(command, null);
          continue;
        }
        const keyed = KeyShortcut.fromStorage(value);
        if (keyed !== undefined) changes.set(command, keyed);
      }
    }
    return new CustomShortcuts(record.base, changes);
  }
}

/**
 * Which profile the menus answer to: a shipped one, or the custom one.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#ShortcutChoice
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#ShortcutChoice.profile
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#ShortcutChoice.custom
 * @upstream-differs the stored form itself — a shipped profile's identifier, or `custom` — where
 * Swift has an enum with a payload
 */
export type ShortcutChoice = ShortcutProfileID | "custom";

/**
 * The stored form read back: a shipped profile's identifier, or `custom`.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#ShortcutChoice.init
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutSettings.swift#ShortcutChoice.storageString
 */
export function shortcutChoiceFrom(storage: unknown): ShortcutChoice | undefined {
  if (storage === "custom") return "custom";
  return isShortcutProfileID(storage) ? storage : undefined;
}
