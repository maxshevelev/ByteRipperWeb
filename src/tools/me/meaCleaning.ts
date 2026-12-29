import type { Json } from "@/core/agent/json";
import { L } from "@/core/localization/localization";
import {
  type CleaningOutcome,
  type CleaningStage,
  cleanedVersion,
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
  outcome: Omit<CleaningOutcome, "writes">,
  manufacturing: ManufacturingState | undefined
): readonly CleaningLine[] {
  const { configuration } = outcome;
  const fact = (text: string): CleaningLine => ({ text, isWarning: false });
  const warning = (text: string): CleaningLine => ({ text, isWarning: true });
  const lines = [
    fact(L("Areas that change: %1$@.", outcome.areas.join(", "))),
    fact(
      configuration.isOEMRebuilt
        ? L(
            "The firmware is kept. The OEM settings (file 7, fitc.cfg) are gone from the region and are rebuilt from the ME's working files."
          )
        : L("The firmware and the OEM settings are kept.")
    ),
  ];
  if (configuration.isIntelReplaced) {
    lines.push(
      fact(
        L(
          "File 6 (intel.cfg, Intel's default ME settings) is from another build of the ME and is replaced with the one for this version."
        )
      )
    );
  }
  if (configuration.dropped.length > 0) {
    lines.push(
      warning(
        L(
          "The OEM had changed these settings, and this version of the ME no longer has them: %1$@.",
          settingNames(configuration.dropped)
        )
      )
    );
  }
  if (configuration.isOEMRebuilt) {
    if (configuration.unread.length > 0) {
      lines.push(
        warning(
          L(
            "These files are encrypted or damaged and get Intel's defaults: %1$@.",
            settingNames(configuration.unread)
          )
        )
      );
    }
    lines.push(
      warning(
        configuration.uncertain.length === 0
          ? L(
              "The rebuilt settings can differ from the factory's. The vendor's BIOS image for this board is more exact if it has a clean ME region."
            )
          : L(
              "The rebuilt settings can differ from the factory's, most often in %1$@. The vendor's BIOS image for this board is more exact if it has a clean ME region.",
              settingNames(configuration.uncertain)
            )
      )
    );
    if (configuration.isAMTUsed) {
      lines.push(
        warning(
          L(
            "AMT (Active Management Technology, Intel's remote management) may have been in use on this board: its settings can differ from the factory's."
          )
        )
      );
    }
  }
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
    lines.push(
      warning(L("CSME %1$@: not compared with a factory image.", cleanedVersion(outcome)))
    );
  }
  return lines;
}

/**
 * By the files' names, as the Configuration tab heads them, or by the number a file goes by from CSME
 * 13 on.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.names
 */
const settingNames = (paths: readonly string[]): string =>
  paths
    .map((path) => (path.includes("/") ? (path.split("/").at(-1) ?? "") : `0x${path}`))
    .join(", ");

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
    case "changedUEP":
      return L(
        "The UEP partition is not as the factory left it. For CSME 14.5 it is not known what a board writes there."
      );
    case "alreadyClean":
      return L("The region is already clean: it holds no data of a board.");
    case "damagedFileSystem":
      return L(
        "The MFS file system is damaged: the configuration files cannot be read whole. Use a clean ME region of the same version."
      );
    case "noOEMConfiguration":
      return L(
        "The OEM settings (file 7, fitc.cfg) are no longer in the file system and cannot be rebuilt from the ME's working files. Cleaning would lose them. Rebuild the region in Flash Image Tool from a clean ME region of the same version."
      );
    case "foreignIntelConfiguration":
      return L(
        "File 6 (intel.cfg, Intel's default ME settings) is from another build of the ME than its code. The likely cause is a BIOS or ME update: it replaces the code and leaves the file system as it was. The code may also have been replaced by hand. The board works, because the ME has already created its working files. After cleaning it would create them again, from a file that does not belong to this code. ByteRipper does not have the right file for this version. Rebuild the region in Flash Image Tool from a clean ME region of the same version."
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
  outcome: Omit<CleaningOutcome, "writes">,
  manufacturing: ManufacturingState | undefined
): { readonly [key: string]: Json } {
  return {
    areas: [...outcome.areas],
    intel_cfg: outcome.configuration.isIntelReplaced ? "replaced" : "kept",
    oem_settings: outcome.configuration.isOEMRebuilt ? "rebuilt" : "kept",
    dropped: [...outcome.configuration.dropped],
    unread: [...outcome.configuration.unread],
    uncertain: [...outcome.configuration.uncertain],
    warnings: cleaningConfirmation(outcome, manufacturing)
      .filter((line) => line.isWarning)
      .map((line) => line.text),
  };
}
