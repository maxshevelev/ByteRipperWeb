import { L } from "@/core/localization/localization";
import type { SessionView } from "@/core/session/sessionView";
import type { BIOSGuardUpdate } from "@/firmware/uefi/biosGuardUpdate";
import {
  applyTransaction,
  type ContentStamp,
  changedMeanwhile,
  contentStamp,
} from "@/state/toolEdits";
import type { PaneId } from "@/state/workspaceStore";
import { type UEFIUpdateComparison, updateTransaction } from "@/tools/uefi/uefiUpdateComparison";

/** A dump's region held against an update file, and the content of the dump it was read of. */
export interface ComparedUpdate {
  readonly comparison: UEFIUpdateComparison;
  readonly update: BIOSGuardUpdate;
  readonly over: ContentStamp;
}

/**
 * Reads the region as it is now, with the content it is read of — or says why not. `asked` is the
 * document the comparison was asked for: the region's place is that file's, and another may have
 * been opened in the pane while the update file was chosen.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.compareWithUpdate
 */
export async function readForUpdate(
  pane: PaneId,
  asked: SessionView | undefined,
  start: number,
  end: number
): Promise<{ readonly dump: Uint8Array; readonly over: ContentStamp } | string> {
  const over = contentStamp(pane);
  if (over === undefined) return L("Could not read the file.");
  if (over.document !== asked) return changedMeanwhile();
  const dump = await over.document.read(start, end - start);
  return dump.length === end - start ? { dump, over } : L("Could not read the file.");
}

/**
 * Writes the ticked parts as one undo step, only over the content they were compared with. Answers
 * how many bytes differed, or why nothing was written; nothing at all when nothing is to write.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.writeFromUpdate
 * @upstream-differs refused once the content has changed: the dump can change under the dialog from
 *   another window or an agent, which upstream's sheet leaves to the write
 */
export async function writeUpdate(
  pane: PaneId,
  compared: ComparedUpdate,
  chosen: ReadonlySet<number>
): Promise<{ readonly bytes: number; readonly problem: string | undefined } | undefined> {
  const transaction = updateTransaction(compared.comparison, chosen, compared.update);
  if (transaction === undefined) return undefined;
  // The bytes that differed, as the dialog counted them — not the length of the writes,
  // which take a short gap between two differences along.
  let bytes = 0;
  for (const index of chosen) bytes += compared.comparison.rows[index]?.differingBytes ?? 0;
  return { bytes, problem: await applyTransaction(pane, transaction, compared.over) };
}
