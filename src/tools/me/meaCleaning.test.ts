import { describe, expect, it } from "vitest";
import {
  type CleanedConfiguration,
  KEPT_CONFIGURATION,
} from "@/firmware/me/cleaning/meRegionCleaner";
import { cleaningReason, cleaningReport, cleaningSteps } from "@/tools/me/meaCleaning";

/**
 * What Clear ME tells the reader, a person or an agent.
 *
 * @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests
 */
describe("Clear ME", () => {
  const outcome = (major: number, configuration: Partial<CleanedConfiguration> = {}) => ({
    major,
    areas: ["MFS", "UEP"],
    configuration: { ...KEPT_CONFIGURATION, ...configuration },
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests.testTheEFSVolumeIsAStepFrom15
  it("has the EFS volume as a step from 15", () => {
    expect(cleaningSteps(14)).not.toContain("buildingEFS");
    expect(cleaningSteps(15)).toContain("buildingEFS");
    expect([14, 15, 16, 18].map((major) => cleaningSteps(major).includes("layoutTable"))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests.testAnAgentIsToldEveryWarning
  it("tells an agent every warning", () => {
    const quiet = cleaningReport(outcome(16), "willNotClose");
    expect(quiet.areas).toEqual(["MFS", "UEP"]);
    // The fTPM keys, and to keep the dump.
    expect(quiet.warnings).toHaveLength(2);
    // End of Manufacturing as well.
    expect(cleaningReport(outcome(13), "willClose").warnings).toHaveLength(3);
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests.testWhatWasRebuiltIsSaid
  it("says what was rebuilt", () => {
    const warnings = (configuration: Partial<CleanedConfiguration>) =>
      (cleaningReport(outcome(11, configuration), "willNotClose").warnings as unknown[]).length - 2;
    expect(warnings({ isIntelReplaced: true })).toBe(0);
    expect(warnings({ isIntelReplaced: true, dropped: ["10090100"] })).toBe(1);
    expect(warnings({ isOEMRebuilt: true })).toBe(0);
    const lost = {
      isIntelReplaced: true,
      isOEMRebuilt: true,
      unread: ["home/pavp/hdcp_ports"],
      uncertain: ["home/mca/eom"],
      isAMTUsed: true,
    };
    expect(warnings(lost)).toBe(3);
    expect(cleaningReport(outcome(11, lost), "willNotClose")).toMatchObject({
      intel_cfg: "replaced",
      oem_settings: "rebuilt",
      unread: ["home/pavp/hdcp_ports"],
      uncertain: ["home/mca/eom"],
    });
    expect(cleaningReport(outcome(11), undefined)["oem_settings"]).toBe("kept");
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests.testAnAgentIsToldWhatAPersonCanDoAboutARefusal
  it("tells an agent what a person can do about a refusal", () => {
    const gone = cleaningReason({
      kind: "noOEMConfiguration",
      isDamaged: false,
      cause: { kind: "missing", paths: ["home/icc/prof0"] },
    });
    expect(gone).toContain("prof0");
    expect(gone).toContain("vendor's BIOS");
    expect(cleaningReason({ kind: "foreignIntelConfiguration" })).toContain("same version");
    expect(cleaningReason({ kind: "alreadyClean" })).not.toContain("Clear ME in");
  });
});
