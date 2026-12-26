import { describe, expect, it } from "vitest";
import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import type { ModuleInterface } from "@/core/codeAnalysis/moduleInterfaces";
import { CodeInterfacesOutline, CodeStyledText } from "@/ui/code/codeInterfacesOutline";

/** The Interfaces tab's rows without a page: what each row says, in what tone, and where it leads. */

const located: ModuleInterface = {
  guid: "0AE8CE5D-E448-4437-A8D7-EBF5F194F731",
  name: "EFI_PEI_READ_ONLY_VARIABLE2_PPI",
  kind: "ppi",
  address: "0x221",
  condition: "only on S3 resume",
  purpose: "Reads the setup variables.",
  required: true,
  callback: "0x400",
};

describe("the Interfaces tab's rows", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeInterfacesOutlineTests.swift#CodeInterfacesOutlineTests.testAnInterfaceSaysWhyWhenWhatAndWhere
  it("says of an interface why, when, what and where", () => {
    const rows = CodeInterfacesOutline.details(located, (address) =>
      address.equals(new CodeAddress(0x221n)) ? "Entry+0x21" : undefined
    );
    expect(rows.map((row) => CodeStyledText.string(row.text))).toEqual([
      "Reads the setup variables.",
      "When: only on S3 resume",
      "PPI 0AE8CE5D-E448-4437-A8D7-EBF5F194F731",
      "At: Entry+0x21",
      "Callback: 0x400",
    ]);
    // A GUID is read character by character.
    expect(rows[2]?.text.at(-1)?.tone).toBe("mono");
    // A place in the code opens.
    expect(rows[3]?.address?.value).toBe(0x221n);
    expect(rows[3]?.text.at(-1)?.tone).toBe("link");
    // No instruction there: the address as written, no link.
    expect(rows[4]?.address).toBeUndefined();
    expect(rows[4]?.text.at(-1)?.tone).toBe("plain");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeInterfacesOutlineTests.swift#CodeInterfacesOutlineTests.testTheListsCarryTheirMarks
  it("carries each list's marks", () => {
    const groups = CodeInterfacesOutline.groups(
      { installs: [], locates: [located] },
      () => undefined
    );
    expect(groups.map((group) => group.title)).toEqual(["Installs", "Locates", "Notified of"]);
    expect(groups[1]?.entries?.[0]?.marks).toEqual(["required"]);
    // Not answered: no list.
    expect(CodeInterfacesOutline.groups(undefined, () => undefined)[0]?.entries).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeInterfacesOutlineTests.swift#CodeInterfacesOutlineTests.testADependencyExpressionReadsAsItsConditions
  it("reads a dependency expression as its conditions", () => {
    const rows = CodeInterfacesOutline.conditions({
      conditions: [
        { kind: "not", operand: { kind: "interface", guid: "G1", name: "gFirstPpiGuid" } },
        { kind: "anyOf", list: [{ kind: "interface", guid: "G2" }, { kind: "always" }] },
      ],
    });
    expect(rows.map((row) => CodeStyledText.string(row.text))).toEqual([
      "NOT gFirstPpiGuid",
      "One of",
    ]);
    // NOT is the format's word.
    expect(rows[0]?.text[0]?.tone).toBe("quiet");
    expect(rows[1]?.children.map((row) => CodeStyledText.string(row.text))).toEqual([
      "G2",
      "TRUE: the module waits for nothing",
    ]);
    expect(rows[1]?.children[0]?.guid).toBe("G2");
  });
});
