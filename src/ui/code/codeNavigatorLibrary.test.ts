import { describe, expect, it } from "vitest";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { registryDetail, sectionTitle } from "@/ui/code/CodePane";
import { CodeNavigatorIcon, functionMark, libraryBadge } from "@/ui/code/codeNavigatorMarks";
import { LibrarySection } from "@/ui/code/codeReaderState";

describe("the library in the navigator", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheLibraryRegistryShowsOnTheBadgeTheHoverAndTheHeader
  // @upstream-differs without a window: the heading's badge, the plain mark and the hover are read
  // from what the list draws them by; the header over the code carries no library badge here
  it("shows the library on the heading's badge and the registry in the hover", () => {
    expect(libraryBadge(LibrarySection.edk2)).toBe("EDK2");
    // A library function the plain mark.
    expect(functionMark("library", LibrarySection.edk2)).toEqual(CodeNavigatorIcon.function);
    const [own] = CodeArtifact.fromData(
      `{"script_version":9,"functions":[{"entry":"0x500","name":"OwnWork","instructions":[]}]}`
    ).functions;
    if (own === undefined) throw new Error("no function");
    // A function of the module says nothing of it.
    expect(registryDetail(own)).toBeUndefined();
    const linked = { ...own, libraryEntry: { id: "10-a-b", version: 1, codes: [] } };
    expect(registryDetail(linked)).toBe(
      "Shared library function. Stored in the library registry, entry version 1"
    );
    const variant = { ...own, libraryEntry: { id: "10-a-b", version: 1, codes: ["0x10199"] } };
    expect(registryDetail(variant)).toContain("A variant: assert codes 0x10199");
  });

  // A library under Shared Libraries by the name the registry gives it: a vendor as it writes its
  // own name, a board after the word Board, a known library by its title.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.title
  // @web-only upstream reads these titles only through a drawn window
  it("names a vendor's and a board's library", () => {
    expect(sectionTitle(LibrarySection.amd)).toBe("AMD AGESA");
    expect(sectionTitle(LibrarySection.unrecorded)).toBe("Kind not recorded");
    expect(sectionTitle("insyde")).toBe("Insyde");
    expect(sectionTitle("ami")).toBe("AMI");
    expect(sectionTitle("board:NM-D562")).toBe("Board NM-D562");
    expect(libraryBadge("board:NM-D562")).toBe("NM-D562");
    expect(libraryBadge("msi")).toBe("MSI");
    expect(
      ["board:X", "", "insyde", "toolchain", "edk2", "ami"].sort(LibrarySection.ordered)
    ).toEqual(["edk2", "toolchain", "ami", "insyde", "board:X", ""]);
  });
});
