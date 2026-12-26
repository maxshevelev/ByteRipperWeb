import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { AgentToolError } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { hexExtent } from "@/core/hexText/hexText";
import * as Test from "@/firmware/testing/testImage";
import { MTM, SERIAL, STANDARD_LOG, testBlock, testLog } from "@/firmware/testing/testLenovoDMI";
import { nvramVolume, vssStore } from "@/firmware/testing/testNvram";
import { guid, guidBytes, guidText } from "@/firmware/uefi/efiGuid";
import { DRIVER_LZMA, driverBody, streamBytes } from "@/firmware/uefi/testing/compressedFixtures";
import {
  dependencyAnswer,
  dependencyPushes,
  namedDependencies,
  runUefiAgentQuery,
  type UefiAgentQueryName,
  uefiAt,
  uefiFind,
  uefiNode,
  uefiTree,
} from "@/tools/uefi/agent/uefiAgentQueries";
import {
  agentTreeOver,
  allNodes,
  openEverything,
  parseNodeId,
} from "@/tools/uefi/agent/uefiAgentTree";

/**
 * What the UEFI Structure answers an agent from the bytes alone.
 *
 * @web-only upstream tests the queries through the app's tools (`AgentFirmwareToolsTests`); here the pure queries are tested alone
 */

const SETUP = guid("899407D7-99FE-43D8-9A21-79EC328CAC21");

/** An image: one volume holding a raw file with a name, and a driver with a UI section. */
function fixture() {
  const named = Test.sectionedFile({
    guid: SETUP,
    type: 7,
    sections: [Test.nameSection("Setup")],
  });
  const raw = Test.file({ body: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]) });
  return Test.image({ before: 0x100, volume: Test.volume({ files: [raw, named] }), after: 0x40 });
}

const args = (values: { [key: string]: Json } = {}) => new AgentArguments(values);
const context = { contentVersion: 1 };
const ids = (list: Json | undefined) => (list as Json[]).map((one) => member(one, "id"));

describe("uefi_tree", () => {
  it("gives the image's summary and the top of the tree", () => {
    const tree = agentTreeOver(fixture());
    const answer = uefiTree(tree, args(), context);
    expect(typeof member(answer, "image")).toBe("string");
    const children = member(answer, "children") as Json[];
    expect(children.length).toBeGreaterThan(0);
    expect(member(answer, "total")).toBe(children.length);
    expect(member(answer, "next")).toBeNull();
    expect(typeof member(children[0], "type")).toBe("string");
  });

  it("summarises an image whose top is a bare volume, with nothing wrapping it", () => {
    // Found in the real worker: the summary reads the words of the Type column, which the
    // parser's nodes do not carry themselves.
    const tree = agentTreeOver(
      nvramVolume({ stores: [vssStore({ variables: [], freeSpace: 0x40 })] })
    );
    expect(typeof member(uefiTree(tree, args(), context), "image")).toBe("string");
  });

  it("opens a container when asked for it, and goes down with depth", () => {
    const tree = agentTreeOver(fixture());
    const top = uefiTree(tree, args(), context);
    const first = (member(top, "children") as Json[])[0];
    const id = member(first, "id") as string;
    const down = uefiTree(tree, args({ node: id, depth: 2 }), context);
    expect(member(member(down, "node"), "id")).toBe(id);
    const children = member(down, "children") as Json[];
    expect(children.length).toBeGreaterThan(0);
    expect(children.some((child) => member(child, "below") !== undefined)).toBe(true);
  });

  it("refuses an id that names nothing", () => {
    const tree = agentTreeOver(fixture());
    expect(() => uefiTree(tree, args({ node: "9.9" }), context)).toThrow(AgentToolError);
    expect(() => uefiTree(tree, args({ node: "x" }), context)).toThrow(/is not a node id/);
  });

  it("pages with a cursor that a changed content refuses", () => {
    const tree = agentTreeOver(fixture());
    const volumeId = ids(member(uefiTree(tree, args(), context), "children"))[0] as string;
    const page = uefiTree(tree, args({ node: volumeId, limit: 1 }), context);
    const next = member(page, "next") as string;
    expect(typeof next).toBe("string");
    expect((member(page, "children") as Json[]).length).toBe(1);
    const second = uefiTree(tree, args({ node: volumeId, limit: 1, after: next }), context);
    expect((member(second, "children") as Json[]).length).toBe(1);
    expect(() =>
      uefiTree(tree, args({ node: volumeId, limit: 1, after: next }), { contentVersion: 2 })
    ).toThrow(/changed since that page/);
  });
});

describe("uefi_node", () => {
  it("gives the node's fields, tables and the path of names down to it", () => {
    const tree = agentTreeOver(fixture());
    const found = uefiFind(tree, args({ type: "File" }), context);
    const file = (member(found, "matches") as Json[])[0];
    const answer = uefiNode(tree, args({ node: member(file, "id") as string }));
    expect(member(member(answer, "node"), "id")).toBe(member(file, "id"));
    expect((member(answer, "fields") as Json[]).length).toBeGreaterThan(0);
    expect((member(answer, "path") as Json[]).length).toBeGreaterThan(1);
    expect(typeof member(answer, "title")).toBe("string");
  });

  it("refuses the top and an unknown node", () => {
    const tree = agentTreeOver(fixture());
    expect(() => uefiNode(tree, args({ node: "root" }))).toThrow(/not a node/);
    expect(() => uefiNode(tree, args({ node: "7.7.7" }))).toThrow(/No node 7.7.7/);
  });
});

describe("uefi_find", () => {
  it("finds a file by the name its Name section gives it, whole or in part, any case", () => {
    const tree = agentTreeOver(fixture());
    const part = uefiFind(tree, args({ name: "SET" }), context);
    expect((member(part, "matches") as Json[]).some((one) => member(one, "name") === "Setup")).toBe(
      true
    );
    const exact = uefiFind(tree, args({ name: "setup", exact: true }), context);
    expect(member(exact, "total")).toBeGreaterThanOrEqual(1);
    expect(member(uefiFind(tree, args({ name: "Set", exact: true }), context), "total")).toBe(0);
  });

  // A node is named to the person by its label: the name, with its addresses where the name is only
  // a kind.
  // @upstream ByteRipperTests/AgentModuleToolsTests.swift#AgentModuleToolsTests.testANodeIsNamedByItsLabelAndLinked
  // @upstream-differs no link: a page is never told the path of a file it opens
  it("names a node by its label, with its addresses where its name is only a kind", () => {
    const tree = agentTreeOver(fixture());
    const setup = (
      member(uefiFind(tree, args({ name: "setup" }), context), "matches") as Json[]
    )[0];
    expect(member(setup, "label")).toBe("Setup");
    const found = uefiFind(tree, args({ type: "Padding" }), context);
    const padding = (member(found, "matches") as Json[])[0];
    // The label is the person's: first to last byte, where `end` is the agent's, the first
    // byte after.
    const start = Number(member(padding, "start"));
    const end = Number(member(padding, "end"));
    expect(member(padding, "label")).toBe(`${member(padding, "name")}, ${hexExtent(start, end)}`);
  });

  it("finds by GUID and by type, and wants at least one of the three", () => {
    const tree = agentTreeOver(fixture());
    expect(
      member(
        uefiFind(tree, args({ guid: "899407d7-99fe-43d8-9a21-79ec328cac21" }), context),
        "total"
      )
    ).toBe(1);
    expect(member(uefiFind(tree, args({ type: "volume" }), context), "total")).toBe(1);
    expect(() => uefiFind(tree, args(), context)).toThrow(/Give at least one/);
  });
});

describe("uefi_at", () => {
  it("gives the chain of nodes holding a byte, outermost first", () => {
    const bytes = fixture();
    const tree = agentTreeOver(bytes);
    const answer = uefiAt(tree, args({ offset: 0x100 + 0x60 }));
    const chain = member(answer, "chain") as Json[];
    expect(chain.length).toBeGreaterThanOrEqual(2);
    expect(chain.map((one) => member(one, "type"))).toContain("Volume");
    expect(member(chain[0], "type")).toBe("Image");
    expect(member(answer, "offset")).toBe("0x160");
  });

  it("is refused past the end of the file, and ends at the padding for a byte in it", () => {
    const bytes = fixture();
    const tree = agentTreeOver(bytes);
    expect(() => uefiAt(tree, args({ offset: bytes.length }))).toThrow(/past the end/);
    const padded = member(uefiAt(tree, args({ offset: 0 })), "chain") as Json[];
    expect(padded.at(-1) === undefined ? "" : member(padded.at(-1), "type")).toBe("Padding");
  });
});

describe("the worker's entry", () => {
  it("runs a query by name", () => {
    const tree = agentTreeOver(fixture());
    const names: UefiAgentQueryName[] = ["uefi_tree", "uefi_find"];
    expect(
      names.map(
        (name) =>
          typeof runUefiAgentQuery(
            name,
            tree,
            args(name === "uefi_find" ? { type: "File" } : {}),
            context
          )
      )
    ).toEqual(["object", "object"]);
  });
});

describe("how the file holds a node", () => {
  /** A volume whose one file holds an LZMA compression section. */
  const compressedTree = () =>
    agentTreeOver(
      Test.volume({
        length: 0x2000,
        files: [
          Test.sectionedFile({
            sections: [
              Test.compressionSection(0x02, streamBytes(DRIVER_LZMA), driverBody().length),
            ],
          }),
        ],
      })
    );

  // An id outlives the tree it was listed on: the first question of a tree read anew is about a
  // node inside containers nobody has opened since, and the tree opens the way to it.
  // @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.tree
  it("opens the way to a node an earlier answer named, over a tree read anew", () => {
    const sections = member(
      uefiFind(compressedTree(), args({ type: "Section" }), context),
      "matches"
    ) as Json[];
    const inside = sections.find((one) => member(one, "compressed_in") !== undefined);
    const id = member(inside, "id") as string;
    expect(id.split(".").length).toBeGreaterThan(2);

    const answer = uefiTree(compressedTree(), args({ node: id }), context);

    expect(member(member(answer, "node"), "id")).toBe(id);
  });

  // A compressed section and every node it decompresses to say how the file holds them, and the
  // latter which section to open.
  // @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests.testACompressedSectionAndWhatItHoldsSayTheyAreCompressed
  it("says a compressed section, and what it holds, are compressed", () => {
    const tree = compressedTree();
    const sections = member(
      uefiFind(tree, args({ type: "Section" }), context),
      "matches"
    ) as Json[];
    const section = sections.find((one) => member(one, "compressed") !== undefined);
    expect(section).toBeDefined();
    const algorithm = member(section, "compressed");
    expect(typeof algorithm).toBe("string");
    expect(member(section, "compressed_in")).toBeUndefined();
    const below = uefiTree(tree, args({ node: member(section, "id") as string }), context);
    const child = (member(below, "children") as Json[])[0];
    expect(member(child, "compressed")).toBe(algorithm);
    expect(member(child, "compressed_in")).toBe(member(section, "id"));
    expect(member(child, "in_compressed")).toBe(true);
    // What holds the section is the file's.
    const at = uefiAt(tree, args({ offset: member(section, "start") as string }));
    const chain = member(at, "chain") as Json[];
    const outside = chain.slice(0, -1);
    expect(outside.length).toBeGreaterThan(0);
    expect(outside.every((one) => member(one, "compressed") === undefined)).toBe(true);
  });

  // A LENV block, and an entry in it, stored encoded say so.
  // @upstream ByteRipperTests/AgentFindToolsTests.swift#AgentFindToolsTests.testANodeNamesItsDecodedCounterpartAndTheOtherWayRound
  it("says a LENV block stored encoded is, with the key", () => {
    const tree = agentTreeOver(
      Uint8Array.from([
        ...new Array<number>(0x4000).fill(0xff),
        ...testLog(STANDARD_LOG.slice(2), 0x77),
        ...testBlock({ generation: 3, key: 0x77, entries: [SERIAL, MTM] }),
        ...testBlock({ generation: 4, key: 0x77, entries: [SERIAL] }),
        ...new Array<number>(0x4000).fill(0xff),
      ])
    );
    const blocks = member(
      uefiFind(tree, args({ name: "LENV block" }), context),
      "matches"
    ) as Json[];
    expect(blocks.length).toBe(2);
    expect(blocks.every((one) => member(one, "encoded") === "XOR 77")).toBe(true);
    const entries = member(uefiFind(tree, args({ name: "serial" }), context), "matches") as Json[];
    expect(entries.length).toBe(2);
    expect(entries.every((one) => member(one, "encoded") === "XOR 77")).toBe(true);
    // The log, a row of the same store, is not stored encoded.
    const log = member(uefiFind(tree, args({ name: "Change log" }), context), "matches") as Json[];
    expect(member(log[0], "encoded")).toBeUndefined();
    // Nothing else says it.
    const plain = agentTreeOver(fixture());
    const all = member(uefiFind(plain, args({ type: "File" }), context), "matches") as Json[];
    expect(all.every((one) => member(one, "encoded") === undefined)).toBe(true);
  });
});

/**
 * What `uefi_node` answers about a module's dependency expression, and what `uefi_find`'s
 * `depends_on` matches: the same tree the panel reads.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/DependencyAgentTests.swift#DependencyAgentTests
 */
describe("dependency expressions", () => {
  const first = guid("11111111-1111-1111-1111-111111111111");
  const second = guid("22222222-2222-2222-2222-222222222222");
  const unrelated = guid("33333333-3333-3333-3333-333333333333");

  const depexTree = (fileType: number, sectionType: number, depex: readonly number[]) => {
    const module = Test.sectionedFile({
      guid: guid("33333333-3333-3333-3333-333333333333"),
      type: fileType,
      sections: [Test.section({ type: sectionType, body: Uint8Array.from(depex) })],
    });
    const driver = Test.sectionedFile({
      guid: guid("44444444-4444-4444-4444-444444444444"),
      type: 0x07,
      sections: [Test.nameSection("Driver")],
    });
    const tree = agentTreeOver(Test.image({ volume: Test.volume({ files: [module, driver] }) }));
    openEverything(tree);
    return tree;
  };
  const peiTree = () =>
    depexTree(0x06, 0x1b, [0x02, ...guidBytes(first), 0x02, ...guidBytes(second), 0x03, 0x08]);
  const file = (tree: ReturnType<typeof agentTreeOver>, type: number) => {
    const found = allNodes(tree).find((node) => node.kind === "file" && node.subtype === type);
    if (found === undefined) throw new Error("no such file");
    return found;
  };
  const names = new Map([
    [guidText(first), "First PPI"],
    [guidText(second), "Second PPI"],
  ]);
  const nameOf = (one: Parameters<typeof guidText>[0]) => names.get(guidText(one));

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/DependencyAgentTests.swift#DependencyAgentTests.testADXEDriverAnswerSaysDXE
  it("say DXE for a DXE driver's", () => {
    const tree = depexTree(0x07, 0x13, [0x00, 0x02, ...guidBytes(first), 0x08]);
    const named = namedDependencies(dependencyAnswer(tree, file(tree, 0x07)) ?? null, (one) =>
      guidText(one) === guidText(first) ? "First Protocol" : undefined
    );
    expect(member(named, "kind")).toBe("DXE");
    expect(member(named, "expression")).toBe("BEFORE First Protocol");
    expect(member(named, "problems")).toEqual([]);
    const tokens = member(named, "tokens") as Json[];
    expect(member(tokens[0], "operation")).toBe("BEFORE");
    expect(member(tokens[1], "operation")).toBe("PUSH");
    expect(member(tokens[1], "name")).toBe("First Protocol");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/DependencyAgentTests.swift#DependencyAgentTests.testTheNodeAnswerCarriesTheExpression
  it("are carried by the node's answer", () => {
    const tree = peiTree();
    const answer = namedDependencies(dependencyAnswer(tree, file(tree, 0x06)) ?? null, nameOf);
    expect(member(answer, "kind")).toBe("PEI");
    expect(member(answer, "expression")).toBe("First PPI AND Second PPI");
    expect(member(answer, "always")).toBe(false);
    expect(member(answer, "malformed")).toBe(false);
    expect(member(answer, "guids")).toEqual([guidText(first), guidText(second)]);
    expect(member(answer, "problems")).toEqual([]);
    const tokens = member(answer, "tokens") as Json[];
    expect(tokens.length).toBe(4);
    expect(member(tokens[0], "operation")).toBe("PUSH");
    expect(member(tokens[0], "guid")).toBe(guidText(first));
    expect(member(tokens[0], "name")).toBe("First PPI");
    expect(member(tokens[2], "operation")).toBe("AND");
    expect(member(tokens[3], "operation")).toBe("END");
    // And `uefi_node` on the module carries it.
    const id = file(tree, 0x06).id.join(".");
    expect(member(member(uefiNode(tree, args({ node: id })), "dependencies"), "kind")).toBe("PEI");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/DependencyAgentTests.swift#DependencyAgentTests.testDependsOnMatchesTheFilesThatPushTheGUID
  it("match the files that push a GUID with depends_on", () => {
    const tree = peiTree();
    const peim = file(tree, 0x06);
    const driver = file(tree, 0x07);
    expect(dependencyPushes(first, peim, tree)).toBe(true);
    expect(dependencyPushes(second, peim, tree)).toBe(true);
    expect(dependencyPushes(unrelated, peim, tree)).toBe(false);
    expect(dependencyPushes(first, driver, tree)).toBe(false);
    const found = uefiFind(tree, args({ depends_on: guidText(second) }), context);
    expect(ids(member(found, "matches"))).toEqual([peim.id.join(".")]);
    expect(() => uefiFind(tree, args({ depends_on: "nope" }), context)).toThrow(/is not a GUID/);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/DependencyAgentTests.swift#DependencyAgentTests.testAFileWithoutADependencyHasNoAnswer
  it("are none for a file without one", () => {
    const tree = peiTree();
    expect(dependencyAnswer(tree, file(tree, 0x07))).toBeUndefined();
  });
});

describe("node ids and GUIDs an agent gives", () => {
  // An agent's node id is digits between single dots: a slip never reads as another node.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testAnAgentsNodeIdThatIsNotAPathIsRefused
  it("refuse a node id that is not a path", () => {
    expect(parseNodeId("0.2.5")).toEqual([0, 2, 5]);
    expect(parseNodeId(undefined)).toEqual([]);
    for (const text of ["0..2.5", "0.2.5.", ".5", "0.+2", "", "0.2a", "0.\u0662"]) {
      expect(() => parseNodeId(text), text).toThrow(AgentToolError);
    }
  });

  it("refuse a GUID to find that is not one, rather than match nothing", () => {
    const tree = agentTreeOver(fixture());
    expect(() => uefiFind(tree, args({ guid: "899407D7" }), context)).toThrow(/is not a GUID/);
    const found = uefiFind(tree, args({ guid: `{${guidText(SETUP).toLowerCase()}}` }), context);
    expect(member(found, "total")).toBe(1);
  });
});
