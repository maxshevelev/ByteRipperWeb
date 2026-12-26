import { bareHexNumber, hexNumber } from "@/core/hexText/hexText";
import { L } from "@/core/localization/localization";
import { type ImageRange, rangeLength } from "@/firmware/imageReader";
import type { FITEditOutcome, FITRemovalOutcome } from "@/tools/fit/fitEditor";

/** What the FIT panel says after a change to the microcodes, in the modal that says it was done. */

/**
 * That the Top Swap backup of the boot block got the same change — said, because it is a second
 * place in the file the edit wrote to.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.topSwapNote
 */
function topSwapNote(backup: ImageRange | undefined): string {
  if (backup === undefined) return "";
  return ` ${L("The Top Swap backup at 0x%1$@ got the same change.", bareHexNumber(backup.start))}`;
}

/**
 * What the panel says after an add or a replace, with what the protected ranges said; nothing
 * where the change names no microcode — an agent's, which no note follows.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.note(for:describedAs:)
 */
export function editNote(
  outcome: FITEditOutcome,
  description: string | undefined
): string | undefined {
  if (description === undefined) return undefined;
  const at = hexNumber(outcome.range.start);
  const caveat = topSwapNote(outcome.topSwapBackup) + protectionNote(outcome.protectionWarnings);
  const replaced = outcome.replaced;
  if (replaced === undefined) return L("Added %1$@ at %2$@.", description, at) + caveat;
  // Whole sentences per case: the count decides the noun's form, and English's "s" is not a form
  // any other language can be built from.
  const was = bareHexNumber(replaced.updateRevision);
  let note: string;
  switch (outcome.moved) {
    case 0:
      note = L("Replaced %1$@ — revision %2$@ — at %3$@.", description, was, at);
      break;
    case 1:
      note = L(
        "Replaced %1$@ — revision %2$@ — at %3$@, and 1 microcode behind it moved to suit the new size.",
        description,
        was,
        at
      );
      break;
    default:
      note = L(
        "Replaced %1$@ — revision %2$@ — at %3$@, and %4$@ microcodes behind it moved to suit the new size.",
        description,
        was,
        at,
        outcome.moved
      );
  }
  return note + caveat;
}

/**
 * What the panel says after a removal. Moving a component changes its address, and anything
 * outside the FIT that named it will not know — Boot Guard being the one that matters.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.note(for:)
 */
export function removalNote(outcome: FITRemovalOutcome): string {
  const parts = [L("Entry %1$@ and its component are gone", outcome.entryIndex)];
  if (outcome.moved > 0) {
    parts.push(
      outcome.moved === 1
        ? L("1 microcode moved up and the rows now point there")
        : L("%1$@ microcodes moved up and the rows now point there", outcome.moved)
    );
  }
  if (outcome.erased !== undefined) {
    parts.push(
      L("0x%1$@ bytes erased at the end of the run", bareHexNumber(rangeLength(outcome.erased)))
    );
  }
  return `${parts.join("; ")}.${topSwapNote(outcome.topSwapBackup)}${protectionNote(outcome.protectionWarnings)}`;
}

/**
 * What the protected ranges said about the edit — and, where they were not read
 * at all, that they were not.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.protectionNote
 */
function protectionNote(warnings: readonly string[] | undefined): string {
  if (warnings === undefined)
    return ` ${L("Boot Guard and vendor protected ranges were not checked.")}`;
  if (warnings.length === 0) {
    return ` ${L("Nothing was written inside a Boot Guard or vendor protected range.")}`;
  }
  return ` ${warnings.join(" ")}`;
}
