import { describe, expect, it } from "vitest";
import {
  type CleanedConfiguration,
  KEPT_CONFIGURATION,
} from "@/firmware/me/cleaning/meRegionCleaner";
import { cleaningConfirmation, cleaningReport, cleaningSteps } from "@/tools/me/meaCleaning";

/**
 * What Clear ME tells the reader, a person or an agent.
 *
 * @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests
 */
describe("Clear ME", () => {
  const outcome = (
    major: number,
    configuration: Partial<CleanedConfiguration> = {},
    platform: number | undefined = undefined
  ) => ({
    major,
    platform,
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
    // The fTPM keys, and no trial on another PCH.
    expect(quiet.warnings).toHaveLength(2);
    // End of Manufacturing, the keys, no trial on another PCH, no factory image.
    expect(cleaningReport(outcome(13), "willClose").warnings).toHaveLength(4);
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests.testCSME145IsNamedAsUnproven
  it("names CSME 14.5 as unproven", () => {
    const texts = (platform: number) =>
      cleaningConfirmation(outcome(14, {}, platform), "willNotClose").map(({ text }) => text);
    expect(texts(5)).toContain("CSME 14.5: not compared with a factory image.");
    expect(texts(2).some((text) => text.includes("not compared"))).toBe(false);
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests.testWhatWasRebuiltIsSaid
  it("says what was rebuilt", () => {
    const warnings = (configuration: Partial<CleanedConfiguration>) =>
      cleaningConfirmation(outcome(11, configuration), "willNotClose").filter(
        ({ isWarning }) => isWarning
      ).length - 2;
    expect(warnings({ isIntelReplaced: true })).toBe(0);
    expect(warnings({ isIntelReplaced: true, dropped: ["10090100"] })).toBe(1);
    // The vendor's image is more exact.
    expect(warnings({ isOEMRebuilt: true })).toBe(1);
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
    expect(
      cleaningConfirmation(outcome(11, lost), undefined).some(({ text }) =>
        text.includes("most often in eom.")
      )
    ).toBe(true);
    expect(cleaningReport(outcome(11), undefined)["oem_settings"]).toBe("kept");
  });
});
