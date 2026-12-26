import { describe, expect, it } from "vitest";
import { type Json, member } from "@/core/agent/json";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import {
  appLanguage,
  forgetCatalogues,
  installCatalogue,
  L,
} from "@/core/localization/localization";
import { closeFirmware, parsePaneFirmware } from "@/state/firmwareStore";
import { surfaceOf } from "@/state/paneId";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import { compressedTestImage, fitTestImage, uefiTestImage } from "@/state/testing/firmwareImages";
import { sessionOn, toolController } from "@/state/toolController";
import { paneState } from "@/state/workspaceStore";

/**
 * The module tools and the firmware queries of the find and edit tools, over the real parser
 * (`firmwareAgent`): what the tree says of a node, what a compressed section holds, the checksums
 * an agent puts right.
 *
 * @upstream ByteRipperTests/AgentModuleToolsTests.swift#AgentModuleToolsTests
 * @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests
 * @upstream ByteRipperTests/AgentEditToolsTests.swift#AgentEditToolsTests
 */

const agent = setUpFirmwareAgent();
const { call, open } = agent;

/** An answer that must have been one, as JSON. */
async function answer(name: string, args: { [key: string]: Json } = {}): Promise<Json> {
  const answered = await call(name, args);
  if (answered.isError || answered.json === undefined) {
    throw new Error(`${name} refused: ${answered.text}`);
  }
  return answered.json;
}

/** The id `uefi_find` gives the driver of `uefiTestImage`. */
async function driverID(): Promise<string> {
  const found = await answer("uefi_find", { name: "MyDriver", exact: true, type: "File" });
  const id = member((member(found, "matches") as Json[])[0], "id");
  if (typeof id !== "string") throw new Error(`no driver in ${JSON.stringify(found)}`);
  return id;
}

/** `length` bytes of pane A's document from `at`, as it now holds them. */
async function bytes(at: number, length: number): Promise<number[]> {
  const document = paneState("a")?.document;
  if (document === undefined) throw new Error("nothing open in A");
  return [...(await document.read(at, length))];
}

describe("the module tools", () => {
  // @upstream ByteRipperTests/AgentModuleToolsTests.swift#AgentModuleToolsTests.testEveryModuleToolIsListedWithADocumentArgument
  it("are all listed, each UEFI one with a `document` argument", () => {
    const tools = agent.service.allTools();
    const names = tools.map((tool) => tool.name);
    for (const name of [
      "uefi_tree",
      "uefi_node",
      "uefi_find",
      "uefi_at",
      "uefi_select",
      "uefi_selection",
      "open_panel",
    ]) {
      expect(names).toContain(name);
    }
    for (const tool of tools.filter((one) => one.name.startsWith("uefi_"))) {
      expect(member(member(tool.inputSchema, "properties"), "document"), tool.name).toBeDefined();
    }
    // It changes what is on screen.
    expect(tools.find((one) => one.name === "uefi_select")?.annotations.readOnly).toBe(false);
  });

  // @upstream ByteRipperTests/AgentModuleToolsTests.swift#AgentModuleToolsTests.testTheTreeIsReadWithThePanelClosed
  it("read the tree with the panel closed, and leave it closed", async () => {
    open(uefiTestImage());
    const panel = () => sessionOn(toolController.getSnapshot(), surfaceOf("a")).activeIdentifier;
    expect(panel()).toBeUndefined();
    const top = await answer("uefi_tree", { depth: 3 });
    expect(member(top, "document")).toBe("d1");
    expect(JSON.stringify(top)).toContain('"name":"MyDriver"');
    // A question does not open the panel.
    expect(panel()).toBeUndefined();
  });

  // @upstream ByteRipperTests/AgentModuleToolsTests.swift#AgentModuleToolsTests.testFindNodeAndAtAgreeOnTheDriver
  it("agree on the driver: found, described and holding an address", async () => {
    open(uefiTestImage());
    const id = await driverID();

    const node = await answer("uefi_node", { node: id });
    expect(member(member(node, "node"), "name")).toBe("MyDriver");
    expect(member(member(node, "node"), "start")).toBe("0x48");
    expect((member(node, "path") as Json[]).at(-1)).toBe("MyDriver");
    const labels = (member(node, "fields") as Json[]).map((one) => member(one, "label"));
    expect(labels).toContain("GUID");

    const chain = member(await answer("uefi_at", { offset: "0x60" }), "chain") as Json[];
    // The driver holds 0x60, and the outermost comes first.
    expect(chain.some((one) => member(one, "id") === id)).toBe(true);
    expect(member(chain[0], "start")).toBe("0x0");
  });

  // @upstream ByteRipperTests/AgentModuleToolsTests.swift#AgentModuleToolsTests.testABadNodeIdSaysWhereIdsComeFrom
  it("say, for an id that is none, where ids come from", async () => {
    open(uefiTestImage());
    const refused = await call("uefi_node", { node: "volume" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("uefi_tree");
    const missing = await call("uefi_node", { node: "9.9.9" });
    expect(missing.isError).toBe(true);
    expect(missing.text.startsWith("No node 9.9.9"), missing.text).toBe(true);
  });

  // @upstream ByteRipperTests/AgentModuleToolsTests.swift#AgentModuleToolsTests.testAnUnknownModuleIsRefusedWithTheOnesThereAre
  it("refuse a module there is none of, naming the ones there are", async () => {
    open(uefiTestImage());
    const refused = await call("open_panel", { module: "nope" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("uefi-structure");
  });

  // @upstream ByteRipperTests/AgentModuleToolsTests.swift#AgentModuleToolsTests.testAnswersAreInEnglishWhateverTheWindowSpeaks
  it("answer in English whatever the window speaks", async () => {
    open(uefiTestImage());
    const id = await driverID();
    installCatalogue(await loadCatalogue("ru"));
    try {
      expect(appLanguage()).toBe("ru");
      // The window does speak Russian: the panel's own label for the row is not "Kind".
      expect(L("Kind")).not.toBe("Kind");
      const node = await answer("uefi_node", { node: id });
      const labels = (member(node, "fields") as Json[]).map((one) => member(one, "label"));
      expect(labels).toContain("Kind");
    } finally {
      forgetCatalogues();
    }
  });
});

describe("a compressed section, searched and read", () => {
  // Text only the decompressed bytes hold: not found in the file's bytes, found with `node` — from
  // the section, from the file above it, from the whole image — at its place in what the section
  // decompresses to, and read there by `uefi_node_data`.
  // @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests.testANodeIsSearchedInWhatItHoldsDecompressed
  it("searches a node in what it holds decompressed", async () => {
    open(compressedTestImage("SECRET-MODEL-GH51G"));
    const inFile = await answer("find_bytes", { text: "GH51G" });
    // The file holds it compressed.
    expect(member(inFile, "total")).toBe(0);

    const found = await answer("find_bytes", {
      node: "root",
      text: "gh51g",
      ignore_case: true,
      context: 4,
    });
    expect(member(found, "node")).toBe("root");
    expect(member(found, "total")).toBe(1);
    expect(member(found, "buffers")).toBe(1);
    const match = (member(found, "matches") as Json[])[0];
    expect(member(match, "in_compressed")).toBe(true);
    expect(member(match, "start")).toBeUndefined();
    expect(member(member(match, "node"), "name")).toBe("Raw");
    expect(member(member(match, "volume"), "id")).toBeDefined();
    expect(member(member(match, "preview"), "before")).toBe(4);
    expect(member(member(match, "preview"), "text")).toBe("DEL-GH51G....");
    const section = member(match, "section");
    const at = member(match, "buffer_start");
    if (typeof section !== "string" || typeof at !== "string") {
      throw new Error(`no section or buffer_start in ${JSON.stringify(match)}`);
    }
    const read = await answer("uefi_node_data", {
      node: section,
      part: "decompressed",
      offset: at,
      length: 5,
      format: "ascii",
    });
    expect(member(read, "text")).toBe("GH51G");
    expect(member(read, "in_compressed")).toBe(true);

    const fromSection = await answer("find_bytes", { node: section, hex: "47 48 35 31 47" });
    expect(member(fromSection, "total")).toBe(1);
    const underFile = await answer("find_bytes", { node: "0.0", hex: "47 48 ?? 31 47" });
    expect(member(member(underFile, "node"), "type")).toBe("File");
    expect(member(underFile, "total")).toBe(1);

    const bad = await call("find_bytes", { text: "x", node: "9.9" });
    expect(bad.text.startsWith("No node 9.9")).toBe(true);
    const ranged = await call("find_bytes", { text: "x", node: "root", offset: "0x10" });
    expect(ranged.isError).toBe(true);
  });

  // A node of the file reads as `read` reads the same bytes; a node that is no compressed section
  // has nothing decompressed to read.
  // @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests.testANodeOfTheFileReadsAsReadDoes
  it("reads, for a node of the file, as `read` does", async () => {
    open(uefiTestImage());
    const node = await answer("uefi_node_data", { node: "0", part: "all", length: 32 });
    expect(member(node, "file_start")).toBe("0x0");
    expect(member(node, "in_compressed")).toBe(false);
    const read = await answer("read", { offset: 0, length: 32 });
    expect(member(node, "rows")).toEqual(member(read, "rows"));
    const header = await call("uefi_node_data", { node: "0", part: "decompressed" });
    expect(header.isError).toBe(true);
    expect(header.text).toContain("is not a compressed section");
  });
});

describe("find_bytes answering less, and taking its pattern from a node", () => {
  // @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests.testACountAndACompactRowAnswerTheSameSearch
  it("answers a count and a compact row for the same search", async () => {
    open(compressedTestImage("SECRET-MODEL-GH51G"));
    const full = await answer("find_bytes", { node: "root", text: "GH51G" });
    const count = await answer("find_bytes", { node: "root", text: "GH51G", show: "count" });
    expect(member(count, "total")).toBe(member(full, "total"));
    expect(member(count, "matches")).toEqual([]);
    expect(member(count, "next")).toBeNull();

    const compact = await answer("find_bytes", { node: "root", text: "GH51G", show: "compact" });
    const row = (member(compact, "matches") as Json[])[0];
    const whole = (member(full, "matches") as Json[])[0];
    expect(member(row, "node")).toBe(member(member(whole, "node"), "id"));
    expect(member(row, "node_offset")).toBe(member(whole, "node_offset"));
    // A text searches two encodings.
    expect(member(row, "encoding")).toBe(member(whole, "encoding"));
    expect(member(row, "volume")).toBeUndefined();

    const hex = await answer("find_bytes", {
      node: "root",
      hex: "47 48 35 31 47",
      show: "compact",
    });
    // One pattern, nothing to tell apart.
    expect(member((member(hex, "matches") as Json[])[0], "encoding")).toBeUndefined();

    open(uefiTestImage());
    const plain = await answer("find_bytes", { hex: "5F 46 56 48", show: "compact" });
    const first = (member(plain, "matches") as Json[])[0];
    expect(member(first, "start")).toBeDefined();
    expect(member(first, "where")).toBeUndefined();
    const refused = await call("find_bytes", { text: "x", show: "count", context: 4 });
    expect(refused.isError).toBe(true);
  });

  // Each offset of a match, given to the part it goes with, reads the match's own bytes, here in a
  // node inside a compressed section.
  // @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests.testAMatchsOffsetsReadItInTheirOwnParts
  it("reads a match through each of its offsets in its own part", async () => {
    open(compressedTestImage("SECRET-MODEL-GH51G"));
    const found = await answer("find_bytes", { node: "root", text: "GH51G", encoding: "ascii" });
    const match = (member(found, "matches") as Json[])[0];
    const node = member(member(match, "node"), "id") as string;
    const all = member(match, "node_offset") as string;
    const body = member(match, "body_offset") as string;
    // The node has a header.
    expect(all).not.toBe(body);
    for (const [part, offset] of [
      ["all", all],
      ["body", body],
    ] as const) {
      const read = await answer("uefi_node_data", {
        node,
        part,
        offset,
        length: "0x5",
        format: "ascii",
      });
      expect(member(read, "text")).toBe("GH51G");
    }
  });

  // A pattern taken from a node reads as the same bytes written out, holes included, and finds what
  // the tree holds decompressed.
  // @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests.testAPatternComesFromANodesBytes
  it("takes a pattern from a node's bytes", async () => {
    open(compressedTestImage("SECRET-MODEL-GH51G"));
    const found = await answer("find_bytes", { node: "root", text: "GH51G", encoding: "ascii" });
    const match = (member(found, "matches") as Json[])[0];
    const section = member(match, "section") as string;
    const place = `${member(match, "buffer_start") as string}+5`;
    const exact = await answer("find_bytes", {
      node: "root",
      pattern_node: section,
      pattern_part: "decompressed",
      pattern_range: place,
    });
    expect(member(exact, "total")).toBe(1);
    expect(member((member(exact, "matches") as Json[])[0], "encoding")).toBe("hex");
    const holes = await answer("find_bytes", {
      node: "root",
      pattern_node: section,
      pattern_part: "decompressed",
      pattern_range: place,
      any: ["0x2+1"],
      show: "count",
    });
    expect(member(holes, "total")).toBe(1);

    const from = { pattern_node: section, pattern_part: "decompressed" };
    for (const bad of [
      { pattern_node: section },
      { pattern_range: "0x0+1" },
      { ...from, pattern_range: "0x0+1", hex: "AA" },
      { ...from, pattern_range: "0x0+0x7FFFFFF" },
      { ...from, pattern_range: "0x0+2", any: ["0x0+2"] },
      { ...from, pattern_range: "0x0+2", any: ["0x1+2"] },
    ]) {
      expect((await call("find_bytes", bad)).isError).toBe(true);
    }
  });

  // Several places of a node in one call read as each alone does.
  // @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests.testRangesReadSeveralPlacesOfANode
  it("reads several places of a node in one call", async () => {
    open(uefiTestImage());
    const first = await answer("uefi_node_data", {
      node: "0",
      part: "all",
      offset: "0x10",
      length: 16,
    });
    const second = await answer("uefi_node_data", {
      node: "0",
      part: "all",
      offset: "0x28",
      length: 8,
    });
    const both = await answer("uefi_node_data", {
      node: "0",
      part: "all",
      ranges: ["0x10+0x10", "0x28+8"],
    });
    const rows = member(both, "ranges") as Json[];
    expect(member(rows[0], "rows")).toEqual(member(first, "rows"));
    expect(member(rows[1], "rows")).toEqual(member(second, "rows"));
    expect(member(rows[1], "offset")).toBe("0x28");
    expect(member(both, "size")).toBe(member(first, "size"));

    const size = member(first, "size") as string;
    expect(
      (await call("uefi_node_data", { node: "0", part: "all", ranges: [`${size}+1`] })).isError
    ).toBe(true);
    // Lengths that would overflow a sum, or an offset that would overflow with its length, are refused.
    for (const bad of [
      ["10"],
      ["0x0+0"],
      ["0x0+0x1001"],
      ["0x0+0xFFFFFFFFFFFFFFFF", "0x0+0x1"],
      ["0xFFFFFFFFFFFFFFFF+0x2"],
    ]) {
      expect((await call("uefi_node_data", { node: "0", ranges: bad })).isError).toBe(true);
    }
    expect(
      (await call("uefi_node_data", { node: "0", offset: "0x0", ranges: ["0x0+1"] })).isError
    ).toBe(true);
  });
});

describe("the checksums an agent puts right", () => {
  // @upstream ByteRipperTests/AgentEditToolsTests.swift#AgentEditToolsTests.testAVolumeChecksumIsPutRightAsOneUndoStep
  it("puts a volume's right as one undo step, once editing is allowed", async () => {
    const good = uefiTestImage();
    const corrupt = good.slice();
    corrupt[0x32] = (corrupt[0x32] ?? 0) ^ 0xff;
    open(corrupt);

    const refused = await call("uefi_fix_checksum", { node: "0" });
    expect(refused.text.startsWith("Editing is switched off."), refused.text).toBe(true);

    agent.service.setEditsAllowed(true);
    const fixed = await answer("uefi_fix_checksum", { node: "0" });
    expect(await bytes(0x32, 2)).toEqual([...good.slice(0x32, 0x34)]);
    expect(member(fixed, "undo")).toBe("Agent: Fix Checksum");
    expect(paneState("a")?.document.undoLabel).toBe("Agent: Fix Checksum");

    const again = await call("uefi_fix_checksum", { node: "0" });
    expect(again.text).toBe("The checksums of 0 already check out; nothing to write.");
  });

  // @upstream ByteRipperTests/AgentEditToolsTests.swift#AgentEditToolsTests.testTheFITChecksumIsPutRight
  it("puts the FIT's right", async () => {
    open(fitTestImage(0x42));
    agent.service.setEditsAllowed(true);
    const before = await answer("fit_table");
    const should = member(member(before, "table"), "checksum_should_be");
    const start = member(member(before, "table"), "start");
    if (typeof should !== "string" || typeof start !== "string") {
      throw new Error(`no checksum to put right in ${JSON.stringify(before)}`);
    }

    const fixed = await answer("fit_fix_checksum");
    expect(member(fixed, "undo")).toBe("Agent: Fix FIT Checksum");
    const after = await answer("fit_table");
    expect(member(member(after, "table"), "checksum")).toBe(should);
    const problems = (member(after, "problems") as Json[] | undefined) ?? [];
    expect(problems.some((one) => member(one, "severity") === "error")).toBe(false);
    const offset = Number.parseInt(start.slice(2), 16) + 0x0f;
    expect((await bytes(offset, 1))[0]).toBe(Number.parseInt(should.slice(2), 16));

    const again = await call("fit_fix_checksum");
    expect(again.text).toBe("The FIT checksum is already correct; nothing to write.");
  });

  const closing = () => closeFirmware("a");
  const replacing = () => void parsePaneFirmware("a");
  it.each([
    [
      "fitEdit",
      closing,
      "The file was closed while the change was being worked out. Nothing was written.",
    ],
    [
      "fitEdit",
      replacing,
      "The file changed while the change was being worked out. Nothing was written.",
    ],
    [
      "fitRead",
      closing,
      "The FIT was not read: the file changed, was closed or was asked again meanwhile. Try again.",
    ],
  ])(
    "ends a FIT edit with a reason when the tree goes under its %s",
    async (asked, act, reason) => {
      const image = fitTestImage();
      open(image);
      agent.service.setEditsAllowed(true);
      agent.answerInstead((request) => {
        if (request.kind === asked) act();
        return undefined;
      });
      const refused = await call("fit_remove_microcode", { entry: 1 });
      expect(refused.isError).toBe(true);
      expect(refused.text).toBe(reason);
      expect(await bytes(0, image.length)).toEqual([...image]);
    }
  );
});
