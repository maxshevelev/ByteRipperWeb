import { type Key, type KeyShortcut, MOD } from "@/core/keyBindings/keyShortcut";

/**
 * The platform a shortcut is drawn for and checked against: `mac`, or
 * `windows` — which the web edition also uses on Linux, whose keyboards and
 * menus spell a chord the same way.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutPlatform
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutPlatform.mac
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutRules.swift#ShortcutPlatform.windows
 */
export type ShortcutPlatform = "mac" | "windows";

/**
 * The shortcut as a reader sees it written on the platform: `⌥⌘L`, `⇧F3`, `⌦`
 * on a Mac — what its menus draw — and `Ctrl+Alt+L`, `Shift+F3`, `Del` on
 * Windows, the way HxD's menus write them.
 *
 * On Windows `control` is drawn as the Mac's `⌃`: no Windows key stands for it
 * (`shortcutProblem` reports it unavailable), and drawing it as one would
 * promise a key that does nothing.
 *
 * @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutDisplay.swift#KeyShortcut.displayString
 */
export function displayString(keyed: KeyShortcut, platform: ShortcutPlatform = "mac"): string {
  const has = (bit: number) => (keyed.modifiers & bit) !== 0;
  if (platform === "mac") {
    const glyphs: readonly (readonly [number, string])[] = [
      [MOD.control, "⌃"],
      [MOD.option, "⌥"],
      [MOD.shift, "⇧"],
      [MOD.primary, "⌘"],
    ];
    return (
      glyphs
        .filter(([bit]) => has(bit))
        .map(([, glyph]) => glyph)
        .join("") + macKey(keyed.key)
    );
  }
  const names: readonly (readonly [number, string])[] = [
    [MOD.control, "⌃"],
    [MOD.primary, "Ctrl"],
    [MOD.shift, "Shift"],
    [MOD.option, "Alt"],
  ];
  return [...names.filter(([bit]) => has(bit)).map(([, name]) => name), windowsKey(keyed.key)].join(
    "+"
  );
}

/** @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutDisplay.swift#KeyShortcut.macKey */
function macKey(key: Key): string {
  switch (key.kind) {
    case "character":
      return key.character.toUpperCase();
    case "function":
      return `F${key.number}`;
    case "forwardDelete":
      return "⌦";
    case "insert":
      return "Insert";
    case "left":
      return "←";
    case "right":
      return "→";
    case "up":
      return "↑";
    case "down":
      return "↓";
  }
}

/** @upstream Packages/KeyBindings/Sources/KeyBindings/ShortcutDisplay.swift#KeyShortcut.windowsKey */
function windowsKey(key: Key): string {
  switch (key.kind) {
    case "character":
      return key.character.toUpperCase();
    case "function":
      return `F${key.number}`;
    case "forwardDelete":
      return "Del";
    case "insert":
      return "Ins";
    case "left":
      return "Left";
    case "right":
      return "Right";
    case "up":
      return "Up";
    case "down":
      return "Down";
  }
}
