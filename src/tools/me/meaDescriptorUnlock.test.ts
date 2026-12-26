import { describe, expect, it } from "vitest";
import type { UnlockedEOM } from "@/firmware/me/cleaning/descriptorUnlocker";
import type { UEPReading } from "@/firmware/me/models/configurationFacts";
import { unlockChanges, unlockConfirmation, unlockReport } from "@/tools/me/meaDescriptorUnlock";

describe("Unlock FD", () => {
  const outcome = (eom: UnlockedEOM, isInitialized: boolean) => ({
    opensRights: true,
    eom,
    isInitialized,
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests.testAnAgentIsToldWhatUnlockingLeaves
  it("tells an agent what unlocking leaves", () => {
    const clean = unlockReport(outcome("cleared", false), undefined);
    expect(clean).toEqual({ rights: true, eom: "cleared", warnings: [] });
    const used = unlockReport(outcome("notFound", true), undefined);
    expect(used.eom).toBe("not_found");
    // The setting, and the board's own copy.
    expect(used.warnings).toHaveLength(2);
    expect(unlockReport(outcome("alreadyOff", false), undefined).eom).toBe("already_off");
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests.testTheDialogAfterUnlockingSaysWhatHasChanged
  it("says what has changed after unlocking", () => {
    const warns = (eom: UnlockedEOM, isInitialized: boolean) =>
      unlockChanges(outcome(eom, isInitialized)).map((line) => line.isWarning);
    expect(warns("cleared", false)).toEqual([false]);
    expect(warns("alreadyOff", false)).toEqual([false]);
    expect(warns("notFound", false)).toEqual([true]);
    expect(warns("cleared", true)).toEqual([false, true]);
  });

  // @web-only upstream's tests leave the verification without a case of their own
  it("warns of a verified descriptor, under each generation's name of the setting", () => {
    const told = (name: string, value: number) =>
      unlockConfirmation(outcome("cleared", false), {
        uepSettings: [{ name, value } as UEPReading],
      }).filter((line) => line.isWarning).length;
    expect(told("FdvEnabled", 15)).toBe(1);
    expect(told("fdv_en", 1)).toBe(1);
    expect(told("FDV_EN", 1)).toBe(1);
    expect(told("FDV_EN", 0)).toBe(0);
    expect(told("BtgEnabled", 1)).toBe(0);
  });
});
