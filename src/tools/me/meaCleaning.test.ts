import { describe, expect, it } from "vitest";
import { cleaningReport, cleaningSteps } from "@/tools/me/meaCleaning";

/**
 * What Clear ME tells the reader, a person or an agent.
 *
 * @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningTests.swift#MEACleaningTests
 */
describe("Clear ME", () => {
  const outcome = (major: number) => ({ major, areas: ["MFS", "UEP"] });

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
});
