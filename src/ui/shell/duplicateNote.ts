import { L } from "@/core/localization/localization";
import { fileByteCountText } from "@/core/text/fileByteCount";
import type { SlotId } from "@/state/paneId";
import { showTransientMessage } from "@/state/transientMessageStore";
import { duplicatePane, paneState, workspaceStore } from "@/state/workspaceStore";

/**
 * The transient status line after a duplicate (§23): the source and the copy by name, and the
 * copy's size, the way a join reports its result (§22.2), before the line yields back.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.duplicate
 */
export function duplicateNote(sourceName: string, copyName: string, size: number): string {
  return L("Duplicated %1$@ as %2$@. Size: %3$@.", sourceName, copyName, fileByteCountText(size));
}

/**
 * Duplicates a pane into the other one and says so on the copy's pane, the one then active: the
 * command, and a pane dragged with ⌥ onto the free half, which is the same command (§23).
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.duplicate
 */
export async function duplicateWithNote(from: SlotId): Promise<void> {
  // The name the source carries now, so the line after it can name both ends of the copy.
  const sourceName = paneState(from)?.name ?? "";
  await duplicatePane(from);
  const into = workspaceStore.getSnapshot().activePane;
  const copy = paneState(into);
  if (into === from || copy === undefined) return;
  showTransientMessage(into, duplicateNote(sourceName, copy.name, copy.document.size));
}
