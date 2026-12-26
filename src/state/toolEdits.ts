import { ContentChanged, WritePastEnd } from "@/core/document/binaryDocument";
import { L } from "@/core/localization/localization";
import type { SessionView } from "@/core/session/sessionView";
import { editingHooks, isSlot, type PaneId, paneState } from "@/state/workspaceStore";
import {
  type ToolTransaction,
  transactionProblemMessage,
  validateTransaction,
} from "@/tools/toolTransaction";

/**
 * Which content something was worked out for: the document, and how many times its bytes had
 * changed — every document counts from zero, so the count alone does not tell two files apart.
 * Without a count, only the document matters.
 *
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.contentVersion
 */
export interface ContentStamp {
  readonly document: SessionView;
  readonly generation?: number;
}

/** The pane's content as it is now, or nothing with no file open. */
export function contentStamp(pane: PaneId): Required<ContentStamp> | undefined {
  const document = paneState(pane)?.document;
  return document === undefined ? undefined : { document, generation: document.contentGeneration };
}

/** Whether the pane still shows the content `stamp` was taken of. */
export function contentIsStill(pane: PaneId, stamp: ContentStamp): boolean {
  const now = contentStamp(pane);
  return (
    now?.document === stamp.document &&
    (stamp.generation === undefined || now.generation === stamp.generation)
  );
}

/**
 * Applies a tool's transaction to a pane, as one undoable step.
 *
 * The tool computes the writes and the *document* performs them, because that
 * is the only way an edit this application makes can be taken back with the
 * same key the user's own typing is. The whole transaction goes into one edit
 * group, so `Undo Add Microcode` takes back the component, the row, the count
 * and the checksum together — an image carrying three of the four is worse than
 * an image carrying none.
 *
 * `over` is the content the writes were worked out for: over any other nothing is written.
 *
 * Returns the reason nothing was written, or nothing when it all was.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolHost.swift#ToolHost.apply
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.apply
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.applyToolWrites
 */
export async function applyTransaction(
  pane: PaneId,
  transaction: ToolTransaction,
  over?: ContentStamp
): Promise<string | undefined> {
  const checked = validateTransaction(transaction);
  if (!checked.ok) return transactionProblemMessage(checked.problem);

  const slot = paneState(pane);
  if (slot === undefined) return L("That pane has no file open.");
  // @upstream ByteRipperApp/Tools/PaneToolHost.swift#ToolHostError.readOnly
  if (slot.readOnly === true) return L("This file is open read-only.");
  if (over !== undefined && slot.document !== over.document) return changedMeanwhile();
  // In its turn among the keystrokes. Closing a half-typed byte changes no bytes and no count, so
  // `over` holds through it; a keystroke still waiting there does change them, and refuses it.
  const problem = await slot.typing.applyToolWrites(() =>
    applyDocumentTransaction(slot.document, checked.transaction, over?.generation)
  );
  if (problem !== undefined) return problem;
  // Told as a typed byte is: the comparison, the search, the map and the cuts
  // all hold claims about these bytes. Without it a copy into the other pane
  // left its bytes marked as differing — the two panes repainted what they
  // held, but the comparison had not heard that the bytes now agreed — until
  // something else made it look again. Only a file slot is compared, as the
  // typing path has it.
  if (isSlot(pane)) {
    for (const write of checked.transaction.writes) {
      editingHooks.onEdit?.(pane, {
        kind: "overwrite",
        start: write.offset,
        end: write.offset + write.bytes.length,
      });
    }
  }
  return undefined;
}

/** Why nothing was written over content that is no longer the one asked about. @web-only see {@link ContentStamp} */
export const changedMeanwhile = (): string => L("The file was changed in the meantime. Try again.");

/**
 * Applies a transaction to a document no pane of this window shows — a part's parent shown in
 * another window — as one undoable step there. What a pane's edit tells the window around it is
 * the caller's to tell the window that shows it.
 *
 * One request to the session's host, which writes every stretch or none. `generation` is the
 * content they were worked out for, compared there: an edit on its way to the host is counted too.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.applyToolWrites
 */
export async function applyDocumentTransaction(
  document: SessionView,
  transaction: ToolTransaction,
  generation?: number
): Promise<string | undefined> {
  const checked = validateTransaction(transaction);
  if (!checked.ok) return transactionProblemMessage(checked.problem);
  const { name, writes } = checked.transaction;
  try {
    await document.overwriteAll(
      writes.map((write) => ({ at: write.offset, bytes: write.bytes })),
      name,
      generation
    );
  } catch (error) {
    if (error instanceof ContentChanged) return changedMeanwhile();
    if (error instanceof WritePastEnd) {
      return L("That change would write past the end of this file.");
    }
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
}
