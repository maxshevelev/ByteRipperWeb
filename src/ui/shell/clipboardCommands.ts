import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { readPastedBytes } from "@/platform/clipboard/byteClipboard";
import { focusDump } from "@/state/navigationStore";
import type { PaneId } from "@/state/paneId";
import { isTextEntry } from "@/state/textFocusStore";
import { paneInFront, paneState } from "@/state/workspaceStore";
import { inDump, registerKeyAction } from "@/ui/shell/shortcutDispatcher";

/**
 * Edit ▸ Paste and Edit ▸ Paste Insert… where no paste event carries the bytes: a menu row, or a
 * key the profile gives the command that is not the browser's own paste chord — HxD's ⌘B. The
 * clipboard is read as the page may read it, which a browser asks the reader about first.
 *
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.pasteInsert
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.pasteWrite
 * @upstream-differs the clipboard read is a promise a browser may refuse; a refusal or a clipboard
 * that holds no bytes pastes nothing, where upstream reports the error
 */
export async function pasteFromClipboard(pane: PaneId, insert: boolean): Promise<void> {
  const bytes = await readPastedBytes();
  if (bytes === undefined || bytes.length === 0) return;
  await paneState(pane)?.typing.pasteBytes(bytes, insert);
}

/**
 * Edit ▸ Select All with the dump in front: every byte of `pane` — the pane in front, the part of
 * the panel that is up — and the keyboard to that pane, not to the dump behind a panel.
 *
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.selectAll
 */
export async function selectAllOfPane(pane: PaneId): Promise<void> {
  const slot = paneState(pane);
  if (slot === undefined) return;
  await slot.typing.selectAll();
  focusDump(pane);
}

/**
 * The clipboard's text typed into the text field that has the keyboard, as its own Paste would —
 * a field pastes into itself whatever key the profile gives Paste, and never into the dump.
 *
 * @upstream-differs AppKit sends `paste:` up the responder chain to the field; a page reads the
 * clipboard and types the text, which keeps the field's own undo
 */
async function pasteTextInto(field: Element): Promise<void> {
  let text: string;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    return;
  }
  if (text === "" || !field.isConnected) return;
  if (field instanceof HTMLElement) field.focus();
  document.execCommand("insertText", false, text);
}

/**
 * The key actions of Cut, Copy, Paste and Paste Insert on a key that is not the browser's own
 * chord for them. In a text field each acts on the field: Cut and Copy raise its clipboard event,
 * and a paste types the clipboard's text into it. In the dump Cut and Copy raise the clipboard
 * event the dump answers, and Paste reads the clipboard into the pane in front; Paste Insert is
 * left to its menu row, which asks first. On their own chords the browser's events carry them, and
 * the dispatcher leaves those keys alone.
 *
 * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
 * @upstream-differs the browser's own clipboard events, where AppKit's menu sends `cut:`, `copy:`
 * and `paste:` up the responder chain
 */
export function installClipboardKeys(): () => void {
  const raise = (verb: "cut" | "copy") => (target: Element | null) => {
    if (target === null || !(inDump(target) || isTextEntry(target))) return false;
    // Raised while the key is being handled, so the browser lets the page write the clipboard.
    document.execCommand(verb);
    return true;
  };
  const intoField = (target: Element | null): boolean => {
    if (target === null || !isTextEntry(target)) return false;
    void pasteTextInto(target);
    return true;
  };
  const stops = [
    registerKeyAction(MenuCommandID.cut, raise("cut")),
    registerKeyAction(MenuCommandID.copy, raise("copy")),
    registerKeyAction(MenuCommandID.paste, (target) => {
      if (intoField(target)) return true;
      // Anywhere but the dump the key is not the dump's to answer.
      if (target !== null && !inDump(target) && target !== document.body) return false;
      const pane = paneInFront();
      if (paneState(pane) === undefined) return false;
      void pasteFromClipboard(pane, false);
      return true;
    }),
    registerKeyAction(MenuCommandID.pasteInsert, intoField),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
