import { describe, expect, it } from "vitest";
import { memberRange } from "@/ui/code/CodeExplanationPopover";
import { CodeNavigatorIcon, functionMark } from "@/ui/code/codeNavigatorMarks";
import { LibrarySection } from "@/ui/code/codeReaderState";

describe("the navigator's marks", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAFunctionsMarkFollowsItsReviewLevel
  it("marks a function by how far its review has got", () => {
    expect(functionMark("full")).toBe(CodeNavigatorIcon.function);
    expect(functionMark("partial")).toBe(CodeNavigatorIcon.partialFunction);
    expect(functionMark("decompiled")).toBe(CodeNavigatorIcon.decompiledFunction);
    expect(functionMark("library", LibrarySection.edk2)).toBe(CodeNavigatorIcon.function);
    expect(functionMark("library")).toBe(CodeNavigatorIcon.function);
    expect(functionMark("noBody")).toBe(CodeNavigatorIcon.bodylessFunction);
    expect(functionMark("unknown")).toBe(CodeNavigatorIcon.function);

    // The two framed marks read apart by their colour alone.
    expect(CodeNavigatorIcon.partialFunction.glyph).toEqual({ kind: "framedLetter", text: "f" });
    expect(CodeNavigatorIcon.decompiledFunction.glyph).toEqual({ kind: "framedLetter", text: "f" });
    expect(CodeNavigatorIcon.partialFunction.color).toBe("orange");
    expect(CodeNavigatorIcon.decompiledFunction.color).toBe("red");

    // A function with no body takes the group heading's grey, in the same frame.
    expect(CodeNavigatorIcon.bodylessFunction.glyph).toEqual({ kind: "framedLetter", text: "f" });
    expect(CodeNavigatorIcon.bodylessFunction.color).toBe("gray");
    expect(CodeNavigatorIcon.group("noBody").color).toBe("gray");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAnEnumMemberIsMarkedOnItsOwnLine
  it("marks an enum member on the line that names it", () => {
    const c =
      "enum EFI_STATUS {\n    EFI_SUCCESS = 0x0,\n    EFI_LOAD_ERROR = 0x80000001,\n" +
      "    EFI_LOAD_ERROR_2 = 0x2\n}";
    const range = memberRange(c, "EFI_LOAD_ERROR");
    expect(range).toBeDefined();
    if (range === undefined) return;
    expect(c.slice(range.start, range.start + range.length)).toBe(
      "    EFI_LOAD_ERROR = 0x80000001,"
    );
    expect(memberRange(c, "EFI_NOT_HERE")).toBeUndefined();
  });
});
