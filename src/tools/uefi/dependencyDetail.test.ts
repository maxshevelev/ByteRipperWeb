import { describe, expect, it } from "vitest";
import * as Test from "@/firmware/testing/testImage";
import { guid, guidBytes } from "@/firmware/uefi/efiGuid";
import { agentTreeOver, allNodes, openEverything } from "@/tools/uefi/agent/uefiAgentTree";

/**
 * The dependency expression is not in the details of a module or of its dependency section: upstream
 * reads it in the Code panel's Interfaces tab, and an agent in `uefi_node`'s `dependencies`.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/DependencyDetailTests.swift#DependencyDetailTests
 */
describe("a module's dependency expression in the detail", () => {
  const first = guid("11111111-1111-1111-1111-111111111111");
  const second = guid("22222222-2222-2222-2222-222222222222");

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/DependencyDetailTests.swift#DependencyDetailTests.testNeitherTheFileNorItsSectionShowsTheExpression
  it("is shown neither for the file nor for its section", () => {
    const depex = [0x02, ...guidBytes(first), 0x02, ...guidBytes(second), 0x03, 0x08];
    const peim = Test.sectionedFile({
      type: 0x06,
      sections: [Test.section({ type: 0x1b, body: Uint8Array.from(depex) })],
    });
    const tree = agentTreeOver(Test.image({ volume: Test.volume({ files: [peim] }) }));
    openEverything(tree);
    const file = allNodes(tree).find((node) => node.kind === "file" && node.subtype === 0x06);
    const section = file?.children.find((node) => node.subtype === 0x1b);
    expect(file).toBeDefined();
    expect(section).toBeDefined();
    for (const node of [file, section]) {
      if (node === undefined) continue;
      const detail = tree.detail(node, node.id);
      const labels = detail.fields.map((field) => field.label);
      expect(labels).not.toContain("Dependencies");
      expect(labels).not.toContain("Dependency problem");
      expect(detail.tables.some((table) => table.title === "Dependency expression")).toBe(false);
    }
  });
});
