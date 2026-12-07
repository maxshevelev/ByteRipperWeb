import { describe, expect, it } from "vitest";
import type {
  MFSState,
  MFSStateBasis,
  MFSStateEFS,
  MFSStateStep,
} from "@/firmware/me/models/firmwareFacts";
import { fileSystemStateReading } from "@/tools/fileSystemStateReading";
import { fileSystemStateText } from "@/tools/meaStateBasisText";
import type { ToolValueTone } from "@/tools/toolValueTone";

/**
 * The File System State's word and colour are one reading: a state is never drawn in another
 * state's colour, and a state that cannot be stood behind is not said.
 *
 * @upstream Packages/MEPresentation/Tests/MEPresentationTests/FileSystemStateReadingTests.swift#FileSystemStateReadingTests
 */

const basis = (efs: MFSStateEFS, step: MFSStateStep): MFSStateBasis => ({
  reservedFiles: { kind: "notRead" },
  efs,
  configuration: step === "configuration" ? ["FITC", "CDMD"] : [],
  decidedBy: step,
});

describe("the File System State reading", () => {
  // @upstream Packages/MEPresentation/Tests/MEPresentationTests/FileSystemStateReadingTests.swift#FileSystemStateReadingTests.testEveryStateHasItsOwnColour
  it("gives every state its own colour", () => {
    const cases: [MFSState, MFSStateStep, string, ToolValueTone][] = [
      ["unconfigured", "nothing", "Unconfigured", "good"],
      ["configured", "configuration", "Configured", "good"],
      ["initialized", "efs", "Initialized", "caution"],
    ];
    for (const [state, step, name, tone] of cases) {
      const efs: MFSStateEFS = step === "efs" ? { kind: "holdsFiles" } : { kind: "noFileContent" };
      const reading = fileSystemStateReading(state, basis(efs, step));
      expect(reading.name).toBe(name);
      expect(reading.tone).toBe(tone);
    }
    expect(fileSystemStateReading("error", undefined).tone).toBe("bad");
  });

  // @upstream Packages/MEPresentation/Tests/MEPresentationTests/FileSystemStateReadingTests.swift#FileSystemStateReadingTests.testAStateAStepCouldNotReachIsUndetermined
  it("says Undetermined, in the ordinary colour, for a state a step could not reach", () => {
    const steps: MFSStateEFS[] = [
      { kind: "unreadable", offset: 0x54e000 },
      { kind: "filesNotNamed" },
    ];
    for (const efs of steps) {
      const reading = fileSystemStateReading("configured", basis(efs, "configuration"));
      expect(reading.verdict).toBe("undetermined");
      expect(reading.name).toBe("Undetermined");
      expect(reading.tone).toBe("standard");
      expect(reading.line.startsWith("Undetermined (configuration: FITC, CDMD; EFS: ")).toBe(true);
    }
  });

  // @upstream Packages/MEPresentation/Tests/MEPresentationTests/FileSystemStateReadingTests.swift#FileSystemStateReadingTests.testAnEmptyEFSLeavesConfiguredStanding
  it("leaves Configured standing over an empty EFS", () => {
    const reading = fileSystemStateReading(
      "configured",
      basis({ kind: "noFileContent" }, "configuration")
    );
    expect(reading.line).toBe("Configured (configuration: FITC, CDMD)");
    expect(reading.tone).toBe("good");
  });

  // @upstream Packages/MEPresentation/Tests/MEPresentationTests/FileSystemStateReadingTests.swift#FileSystemStateReadingTests.testTheCopiedLineIsTheReadingsLine
  it("copies the reading's line", () => {
    const b = basis({ kind: "filesNotNamed" }, "configuration");
    expect(fileSystemStateText("configured", b)).toBe(fileSystemStateReading("configured", b).line);
  });
});
