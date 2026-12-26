import type { Json } from "@/core/agent/json";
import { L } from "@/core/localization/localization";
import {
  type CleaningOutcome,
  type CleaningStage,
  isUnproven,
} from "@/firmware/me/cleaning/meRegionCleaner";
import type { CleaningRefusal } from "@/firmware/me/cleaning/refusal";
import type { ManufacturingState } from "@/firmware/me/models/manufacturingFacts";

/**
 * Clear ME: what the reader is told before the region's factory state is written, or instead of it
 * (upstream's `Design/ME_CLEANING.md`). The panel's Clear ME and an agent's `me_clear` both work
 * from it; the changes themselves are worked out in the ME worker (`planPaneMeCleaning`).
 *
 * The words are put into the language in force where they are asked for: an agent asks under
 * `withEnglish`.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning
 */

/**
 * What the dialog lists while the changes are worked out, in this order. Worded as what they are,
 * preparation: nothing is written to the file before the user agrees, and the steps stay in sight
 * beside the question.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Step
 */
export type CleaningStep = "reading" | "layoutTable" | CleaningStage;

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Step.title */
export function cleaningStepTitle(step: CleaningStep): string {
  switch (step) {
    case "reading":
      return L("Read the ME region");
    case "layoutTable":
      return L("Load the EFS layout table");
    case "checking":
      return L("Check the firmware version and the file system");
    case "erasing":
      return L("Find the ME's working data outside the file system");
    case "buildingMFS":
      return L("Prepare a clean MFS volume");
    case "buildingEFS":
      return L("Prepare a clean EFS volume");
    case "comparing":
      return L("Check that only the ME's working data changes");
  }
}

/**
 * Only CSME 15 and 16 need the EFS layout table, and it may be a download.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.needsLayoutTable
 */
export const needsLayoutTable = (major: number): boolean => major === 15 || major === 16;

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.steps */
export const cleaningSteps = (major: number): readonly CleaningStep[] => [
  "reading",
  ...(needsLayoutTable(major) ? (["layoutTable"] as const) : []),
  "checking",
  "erasing",
  "buildingMFS",
  ...(major >= 15 ? (["buildingEFS"] as const) : []),
  "comparing",
];

/**
 * One line of the question asked before anything is written.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Line
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Line.text
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Line.isWarning
 */
export interface CleaningLine {
  readonly text: string;
  readonly isWarning: boolean;
}

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.confirmation */
export function cleaningConfirmation(
  outcome: Pick<CleaningOutcome, "major" | "areas">,
  manufacturing: ManufacturingState | undefined
): readonly CleaningLine[] {
  const fact = (text: string): CleaningLine => ({ text, isWarning: false });
  const warning = (text: string): CleaningLine => ({ text, isWarning: true });
  const lines = [
    fact(L("Areas that change: %1$@.", outcome.areas.join(", "))),
    fact(L("The firmware and the OEM settings are kept.")),
  ];
  switch (manufacturing) {
    case "willClose":
    case "unexpectedCombination":
      lines.push(warning(L("The first boot closes End of Manufacturing. This cannot be undone.")));
      break;
    case "willNotClose":
    case "noSwitch":
      break;
    case "unknown":
    case undefined:
      lines.push(
        warning(L("The first boot may close End of Manufacturing. This cannot be undone."))
      );
      break;
  }
  lines.push(warning(L("The fTPM keys are lost: BitLocker will ask for its recovery key.")));
  lines.push(
    warning(
      L("A cleaned region has not been tested on a board with another PCH. Keep the original dump.")
    )
  );
  if (isUnproven(outcome)) {
    lines.push(warning(L("CSME %1$@: not compared with a factory image.", String(outcome.major))));
  }
  return lines;
}

/**
 * Why the region is left as it is.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.explanation
 */
export function cleaningExplanation(refusal: CleaningRefusal): string {
  switch (refusal.kind) {
    case "noFileSystem":
      return L("No readable MFS file system was found in the ME region.");
    case "damagedPartitionTable":
      return L(
        "The partition table of the ME region is damaged: its entries contradict the region. Use a clean ME region of the same version."
      );
    case "unknownBounds":
      return L(
        "The bounds of the ME region are not known: the file has a BIOS and no readable flash descriptor."
      );
    case "unsupported":
      return refusal.major === undefined
        ? L("The version of the ME firmware could not be read.")
        : L(
            "Cleaning is not supported for this firmware (version %1$@). It is available for CSME 11 to 16, 18 and 19.",
            String(refusal.major)
          );
    case "unknownVariant":
      return L(
        "This variant of CSME %1$@ is laid out differently from those the cleaning is known for.",
        String(refusal.major)
      );
    case "alreadyClean":
      return L("The region is already clean: it holds no data of a board.");
    case "damagedFileSystem":
      return L(
        "The MFS file system is damaged: the configuration files cannot be read whole. Use a clean ME region of the same version."
      );
    case "noOEMConfiguration":
      return L(
        "The OEM settings (file 7, fitc.cfg) are no longer in the file system. Cleaning would lose them. Use a clean ME region of the same version and Flash Image Tool."
      );
    case "foreignIntelConfiguration":
      return L(
        "File 6 (intel.cfg) belongs to another version of the firmware, as it does after an ME update. Use a clean ME region of the same version and Flash Image Tool."
      );
    case "noFileTable":
      return L(
        "The layout of the EFS volume is not known. The table is downloaded: check the internet connection and try again."
      );
    case "damagedEFS":
      return L("The EFS volume is damaged. Use a clean ME region of the same version.");
  }
}

/**
 * What an agent's answer adds to the writes: the dialog's lines. Asked for under `withEnglish`.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentEdits.swift#MEAAgentEdits.report
 */
export function cleaningReport(
  outcome: Pick<CleaningOutcome, "major" | "areas">,
  manufacturing: ManufacturingState | undefined
): { readonly [key: string]: Json } {
  return {
    areas: [...outcome.areas],
    warnings: cleaningConfirmation(outcome, manufacturing)
      .filter((line) => line.isWarning)
      .map((line) => line.text),
  };
}
