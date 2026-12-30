import type { Json } from "@/core/agent/json";
import { L } from "@/core/localization/localization";
import type { CleaningOutcome, CleaningStage } from "@/firmware/me/cleaning/meRegionCleaner";
import type { Unfit } from "@/firmware/me/cleaning/oemSettingsSource";
import type { CleaningRefusal, RefusalCause } from "@/firmware/me/cleaning/refusal";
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
 * One line of the question Unlock FD asks.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Line
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Line.text
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Line.isWarning
 */
export interface CleaningLine {
  readonly text: string;
  readonly isWarning: boolean;
}

/** What the words are made from: an outcome without its writes. */
export type CleaningSummary = Omit<CleaningOutcome, "writes">;

// MARK: - What the question says

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.areas */
export const cleaningAreas = (outcome: CleaningSummary): string =>
  L("Areas to be cleaned: %1$@.", outcome.areas.join(", "));

/**
 * `file` and `intelFile` are the names of the files the reader chose.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.changes
 */
export function cleaningChanges(
  outcome: CleaningSummary,
  chosen: { readonly file: string; readonly intelFile: string }
): readonly string[] {
  const { configuration } = outcome;
  const given = configuration.source;
  const lines = [cleaningAreas(outcome)];
  if (given?.isOEMTaken === true) {
    lines.push(L("The OEM settings will be taken from %1$@.", chosen.file));
  } else if (!configuration.isOEMRebuilt) {
    lines.push(L("The OEM settings will be kept."));
  } else if (given !== undefined && given.settings.length > 0) {
    lines.push(
      L(
        "The OEM settings will be restored from the MFS working files, the missing ones taken from %1$@.",
        chosen.file
      )
    );
  } else {
    lines.push(
      configuration.unread.length === 0
        ? L("The OEM settings will be restored from the MFS working files.")
        : L(
            "The OEM settings will be restored from the MFS working files, the missing ones get Intel's defaults."
          )
    );
  }
  if (given?.isIntelTaken === true) {
    lines.push(
      L("Intel's default settings (intel.cfg) will be taken from %1$@.", chosen.intelFile)
    );
  } else if (configuration.isIntelReplaced) {
    lines.push(
      L(
        "Intel's default settings (intel.cfg) are from another build of the ME and will be replaced with those for this version."
      )
    );
  }
  return lines;
}

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.warnings */
export function cleaningWarnings(
  outcome: CleaningSummary,
  manufacturing: ManufacturingState | undefined
): readonly string[] {
  const { configuration } = outcome;
  const lines: string[] = [];
  if (configuration.dropped.length > 0) {
    lines.push(
      L(
        "The OEM had changed these settings, and this version of the ME no longer has them: %1$@.",
        settingNames(configuration.dropped)
      )
    );
  }
  if (configuration.isAMTUsed) {
    lines.push(
      L(
        "AMT (Active Management Technology, Intel's remote management) may have been in use on this board: its settings can differ from the factory's."
      )
    );
  }
  lines.push(L("The fTPM keys are lost: BitLocker will ask for its recovery key."));
  if (
    configuration.source?.closesManufacturing === true ||
    manufacturing === "willClose" ||
    manufacturing === "unexpectedCombination"
  ) {
    lines.push(L("The first boot closes End of Manufacturing. This cannot be undone."));
  } else if (manufacturing === "unknown" || manufacturing === undefined) {
    lines.push(L("The first boot may close End of Manufacturing. This cannot be undone."));
  }
  lines.push(L("Keep the original dump."));
  return lines;
}

/**
 * The settings the cleaned region has otherwise than the board had them, for a reader no page has
 * listed them to.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.losses
 */
export function cleaningLosses(outcome: CleaningSummary): readonly string[] {
  const { unread, uncertain } = outcome.configuration;
  return [
    ...(unread.length === 0
      ? []
      : [
          L(
            "These files are encrypted or damaged and get Intel's defaults: %1$@.",
            settingNames(unread)
          ),
        ]),
    ...(uncertain.length === 0
      ? []
      : [
          L("These settings may differ from the original fitc.cfg: %1$@.", settingNames(uncertain)),
        ]),
  ];
}

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.noOEMFile */
export const noOEMFile = (isDamaged: boolean): string =>
  isDamaged
    ? L("The file with the OEM settings in the MFS (fitc.cfg) is damaged.")
    : L("The MFS has no file with the OEM settings (fitc.cfg).");

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.foreignIntel */
export const foreignIntel = (): string =>
  L(
    "The file with Intel's default settings in the MFS (intel.cfg) is from another build of the ME."
  );

/**
 * By the file's name, as the Configuration tab heads it, or by the number a file goes by from CSME 13
 * on.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.name
 */
export const settingName = (path: string): string =>
  path.includes("/") ? (path.split("/").filter(Boolean).at(-1) ?? "") : `0x${path}`;

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.names */
export const settingNames = (paths: readonly string[]): string =>
  [...new Set(paths.map(settingName))].join(", ");

/**
 * In the words of Flash Image Tool's own help, cut short; `arben` from CSME 13, `hdcp_ports` from
 * CSME 11 and 16. `mphytbl` is told by its name.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.purpose
 */
export function settingPurpose(name: string): string {
  switch (name) {
    case "hdcp_ports":
      return L("Ports of the internal 5K display, for HDCP");
    case "lspcon_port":
      return L("Port with an LSPCON converter: HDMI 4K with HDCP 2.2");
    case "arben":
      return L("Protection of ME modules against a return to an old version");
    case "sysintid1":
      return L("ODM ID for Intel Services");
    case "sysintid2":
      return L("System Integrator ID for Intel Services");
    case "sysintid3":
      return L("Reserved ID, not used");
    case "cfg_rules":
      return L("ME features: AMT, the MEBx menu and others");
    case "mphytbl":
      return L("Parameters of the PCH's high-speed lanes");
    case "eom":
      return L("Whether the first boot closes End of Manufacturing");
    default:
      return L("Purpose unknown");
  }
}

// MARK: - Why not

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.explanation */
export function causeExplanation(cause: RefusalCause): string {
  switch (cause.kind) {
    case "generation":
      return L(
        "For CSME %1$@, restoring it from the MFS working files is not supported.",
        String(cause.major)
      );
    case "unreadable":
      return L("It cannot be restored from the MFS working files: they cannot be read.");
    case "missing":
      // More than a few say no more than that the folder is not whole.
      return L(
        "It cannot be restored from the MFS working files; missing: %1$@.",
        settingNames(cause.paths.slice(0, 6)) + (cause.paths.length > 6 ? ", …" : "")
      );
  }
}

/** Why there is no plan: a refusal, a file of no use, or what went wrong. */
export type CleaningFailure =
  | { readonly refusal: CleaningRefusal }
  | { readonly unfit: Unfit }
  /** What reading the file threw. */
  | { readonly problem: string }
  /** The dump was edited while the plan was worked out. @web-only upstream works over a snapshot */
  | { readonly isChanged: true };

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.explanation */
export function failureExplanation(failure: CleaningFailure): string {
  if ("refusal" in failure) return cleaningExplanation(failure.refusal);
  if ("isChanged" in failure) return L("The file was changed in the meantime. Try again.");
  return L("Could not read the file: %1$@", "problem" in failure ? failure.problem : "");
}

/**
 * Why nothing can be taken from the file the reader chose.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.explanation
 */
export function fileExplanation(failure: CleaningFailure, version: string, dump: string): string {
  if (!("unfit" in failure)) return failureExplanation(failure);
  const { unfit } = failure;
  switch (unfit.kind) {
    case "noRegion":
      return L("No ME region with a readable MFS in this file");
    case "unknownBounds":
      return cleaningExplanation({ kind: "unknownBounds" });
    case "otherVariant":
      return L("The settings are for another variant of the ME (Corporate or Consumer)");
    case "biosGuard":
      return L(
        "A BIOS update packed for BIOS Guard: ByteRipper cannot take the ME region out of it"
      );
    case "otherGeneration":
      return L(
        "ME version %1$@, the dump has %2$@: a file of the same generation is needed",
        version,
        dump
      );
    case "otherBuild":
      return L("ME version %1$@: its intel.cfg does not suit version %2$@", version, dump);
    case "noSettings":
      return unfit.isStock
        ? L("No fitc.cfg: this is Intel's universal ME region")
        : L("No fitc.cfg: it was lost after the board had run");
    case "damaged":
      return L("The configuration files in its MFS are damaged");
  }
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
      return noOEMFile(refusal.isDamaged);
    case "foreignIntelConfiguration":
      return foreignIntel();
    case "noFileTable":
      return L(
        "The layout of the EFS volume is not known. The table is downloaded: check the internet connection and try again."
      );
    case "damagedEFS":
      return L("The EFS volume is damaged. Use a clean ME region of the same version.");
  }
}

/**
 * What an agent's answer adds to the writes: the dialog's warnings. Asked for under `withEnglish`.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentEdits.swift#MEAAgentEdits.report
 */
export function cleaningReport(
  outcome: CleaningSummary,
  manufacturing: ManufacturingState | undefined
): { readonly [key: string]: Json } {
  return {
    areas: [...outcome.areas],
    intel_cfg: outcome.configuration.isIntelReplaced ? "replaced" : "kept",
    oem_settings: outcome.configuration.isOEMRebuilt ? "rebuilt" : "kept",
    dropped: [...outcome.configuration.dropped],
    unread: [...outcome.configuration.unread],
    uncertain: [...outcome.configuration.uncertain],
    warnings: [...cleaningLosses(outcome), ...cleaningWarnings(outcome, manufacturing)],
  };
}

/**
 * What an agent is told of a refusal: two of them a person can answer with a file. Asked for under
 * `withEnglish`.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentEdits.swift#MEAAgentEdits.reason
 */
export function cleaningReason(refusal: CleaningRefusal): string {
  const text = cleaningExplanation(refusal);
  switch (refusal.kind) {
    case "noOEMConfiguration":
      return (
        `${text} ${causeExplanation(refusal.cause)} The settings can be taken from the vendor's ` +
        "BIOS or a dump of the same board with fitc.cfg in its MFS: the person chooses the file " +
        "with Clear ME in the ME Analyzer."
      );
    case "foreignIntelConfiguration":
      return (
        `${text} ByteRipper does not have the right one. It can be taken from an ME region of ` +
        "exactly the same version, Intel's universal one too: the person chooses the file with " +
        "Clear ME in the ME Analyzer."
      );
    default:
      return text;
  }
}
