import type { Json } from "@/core/agent/json";
import { L } from "@/core/localization/localization";
import type { UnlockOutcome, UnlockRefusal } from "@/firmware/me/cleaning/descriptorUnlocker";
import type { FirmwareAnalysis } from "@/firmware/me/models/firmwareAnalysis";
import type { CleaningLine } from "@/tools/me/meaCleaning";

/**
 * Unlock FD: what the reader is told before the descriptor and the setting are written, or instead of
 * it. The panel's button and an agent's `me_unlock_descriptor` both work from it.
 *
 * The words are put into the language in force where they are asked for: an agent asks under
 * `withEnglish`.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock
 */

/** What the question and the answer are made from: an outcome without its writes. */
export type UnlockSummary = Pick<UnlockOutcome, "opensRights" | "eom" | "isInitialized">;

/** @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.confirmation */
export function unlockConfirmation(
  outcome: UnlockSummary,
  analysis: Pick<FirmwareAnalysis, "uepSettings"> | undefined
): readonly CleaningLine[] {
  const lines: CleaningLine[] = [];
  const fact = (text: string) => lines.push({ text, isWarning: false });
  const warning = (text: string) => lines.push({ text, isWarning: true });
  if (outcome.opensRights) fact(L("All flash regions become readable and writable."));
  switch (outcome.eom) {
    case "cleared":
      fact(L("EOM on First Boot is turned off in the ME configuration."));
      break;
    case "alreadyOff":
      fact(L("EOM on First Boot is already off in the ME configuration."));
      break;
    case "notFound":
      warning(L("The EOM setting was not found in the ME configuration and is not changed."));
      break;
  }
  if (outcome.isInitialized) {
    warning(
      L(
        "The ME region holds a board's data with its own copy of the EOM setting. For a new PCH, use Clear ME as well."
      )
    );
  }
  if (verifiesDescriptor(analysis)) {
    warning(
      L("Flash descriptor verification is on: the board may not accept a changed descriptor.")
    );
  }
  return lines;
}

/**
 * What the unlocking has done to the ME configuration.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.changes
 */
export function unlockChanges(
  outcome: Pick<UnlockSummary, "eom" | "isInitialized">
): readonly CleaningLine[] {
  const lines: CleaningLine[] = [];
  switch (outcome.eom) {
    case "cleared":
      lines.push({ text: L("EOM on First Boot: Enabled → Disabled"), isWarning: false });
      break;
    case "alreadyOff":
      lines.push({ text: L("No changes: EOM on First Boot was already off."), isWarning: false });
      break;
    case "notFound":
      lines.push({ text: L("No changes: the EOM setting was not found."), isWarning: true });
      break;
  }
  if (outcome.isInitialized) {
    lines.push({
      text: L("The copy of the setting in the ME's working data is not changed."),
      isWarning: true,
    });
  }
  return lines;
}

const VERIFICATION_NAMES: readonly string[] = ["FdvEnabled", "fdv_en", "FDV_EN"];

/**
 * The build's `FdvEnabled`: four bits up to CSME 14, one from 15.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.verifiesDescriptor
 */
const verifiesDescriptor = (analysis: Pick<FirmwareAnalysis, "uepSettings"> | undefined): boolean =>
  analysis?.uepSettings?.some(
    ({ name, value }) => VERIFICATION_NAMES.includes(name) && (value === 15 || value === 1)
  ) ?? false;

/** @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.explanation */
export function unlockExplanation(refusal: UnlockRefusal): string {
  switch (refusal.kind) {
    case "noDescriptor":
      return L("The file does not begin with a flash descriptor.");
    case "damagedDescriptor":
      return L("The flash descriptor is damaged: its sections are not where they should be.");
    case "unsupported":
      return refusal.major === undefined
        ? L("The version of the ME firmware could not be read.")
        : L(
            "Unlocking is not supported for this firmware (version %1$@). It is available for CSME 11 to 16 and 18 to 20.",
            String(refusal.major)
          );
    case "alreadyUnlocked":
      return L(
        "Access to all flash regions is already open, and the ME configuration does not set EOM on First Boot."
      );
  }
}

/** The agent's words for what became of the setting. */
const EOM_ANSWERS = { cleared: "cleared", alreadyOff: "already_off", notFound: "not_found" };

/**
 * What an agent's answer adds to the writes: the dialog's lines. Asked for under `withEnglish`.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentEdits.swift#MEAAgentEdits.report
 */
export function unlockReport(
  outcome: UnlockSummary,
  analysis: Pick<FirmwareAnalysis, "uepSettings"> | undefined
): { readonly [key: string]: Json } {
  return {
    rights: outcome.opensRights,
    eom: EOM_ANSWERS[outcome.eom],
    warnings: unlockConfirmation(outcome, analysis)
      .filter((line) => line.isWarning)
      .map((line) => line.text),
  };
}
