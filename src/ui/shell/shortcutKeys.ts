import { installClipboardKeys } from "@/ui/shell/clipboardCommands";
import { dispatchShortcutKey, forgetPasteInsert } from "@/ui/shell/shortcutDispatcher";

/**
 * The app's shortcuts, from anywhere in the page: one listener at the window, ahead of the dump and
 * the fields, reads a key as the chosen profile's shortcut and runs the menu row it names
 * (`shortcutDispatcher`, `Design/KEYBOARD_SHORTCUTS.md`). Installed once for every page of the app
 * as it starts — the workspace, a tab of the app's own in the desktop shell, the help's window —
 * each running the rows it publishes, so no page can be left without its keys. The browser is
 * waiting behind ⌘F and ⌘S with answers of its own, so a command is taken here before anything
 * else can have it. Cut, Copy and Paste on a key that is not the browser's own chord read and write
 * the clipboard through their key actions.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.apply
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#ShortcutTextGuard.install
 * @upstream-differs a page hears a key before the menu does (Chromium's order), so the page is the
 * menu bar for its keys; the shell's menu answers only the keys of its `shellKey` rows
 */
export function installShortcutKeys(): () => void {
  const stopClipboard = installClipboardKeys();
  window.addEventListener("keydown", dispatchShortcutKey, { capture: true });
  window.addEventListener("pointerdown", forgetPasteInsert, { capture: true });
  return () => {
    window.removeEventListener("keydown", dispatchShortcutKey, { capture: true });
    window.removeEventListener("pointerdown", forgetPasteInsert, { capture: true });
    stopClipboard();
  };
}
