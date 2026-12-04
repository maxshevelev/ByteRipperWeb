import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { readPastedBytes } from "@/platform/clipboard/byteClipboard";
import type { PaneId } from "@/state/paneId";
import { paneInFront, paneState } from "@/state/workspaceStore";
import { inDump, registerKeyAction } from "@/ui/shell/shortcutDispatcher";

/**
 * Edit ▸ Paste and Edit ▸ Paste Insert… where no paste event carries the bytes: a menu row, or a
 * key the profile gives the command that is not the browser's own paste chord — HxD's ⌘B. The
 * clipboard is read as the page may read it, which a browser asks the reader about first.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.pasteInsert
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.pasteWrite
 * @upstream-differs the clipboard read is a promise a browser may refuse; a refusal or a clipboard
 * that holds no bytes pastes nothing, where upstream reports the error
 */
export async function pasteFromClipboard(pane: PaneId, insert: boolean): Promise<void> {
  const bytes = await readPastedBytes();
  if (bytes === undefined || bytes.length === 0) return;
  await paneState(pane)?.typing.pasteBytes(bytes, insert);
}

/**
 * The key actions of Cut, Copy and Paste on a key that is not the browser's own chord for them:
 * Cut and Copy raise the clipboard event the dump answers, and Paste reads the clipboard into the
 * pane in front. On their own chords the browser's events carry them, and the dispatcher leaves
 * those keys alone.
 *
 * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
 * @upstream-differs the browser's own clipboard events, where AppKit's menu sends `cut:`, `copy:`
 * and `paste:` up the responder chain
 */
export function installClipboardKeys(): () => void {
  const raise = (verb: "cut" | "copy") => (target: Element | null) => {
    if (!inDump(target)) return false;
    // Raised while the key is being handled, so the browser lets the page write the clipboard.
    document.execCommand(verb);
    return true;
  };
  const stops = [
    registerKeyAction(MenuCommandID.cut, raise("cut")),
    registerKeyAction(MenuCommandID.copy, raise("copy")),
    registerKeyAction(MenuCommandID.paste, () => {
      const pane = paneInFront();
      if (paneState(pane) === undefined) return false;
      void pasteFromClipboard(pane, false);
      return true;
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
