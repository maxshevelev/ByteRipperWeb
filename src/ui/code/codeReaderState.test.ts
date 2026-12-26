import { describe, expect, it } from "vitest";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { type CodeNode, type CodeNodeKind, CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  LibraryBody,
  LibraryIndex,
  type LibraryIndexEntry,
  type LibraryVariant,
} from "@/core/codeAnalysis/libraryIndex";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { memoryStore, sortedJSON } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";
import { CodeReaderState, FunctionRow, LibrarySection } from "@/ui/code/codeReaderState";

/**
 * The code screen's rules without a window: a search narrows the lists, a function the search
 * hides is brought back before it is selected, and an instruction selects the function that
 * holds it.
 */

const reader = (json: string, bytes?: Uint8Array, nodes?: CodeNodes) =>
  new CodeReaderState(CodeModel.withModuleBytes(CodeArtifact.fromData(json), bytes), nodes);

const fn = FunctionRow.function;

/**
 * A library function reaches a reader through the registry and no other way: a test writes
 * `review_level: library` on a row, with `library_kind` and `codes` when it needs them, and this
 * makes it an entry and a link, in a store of its own, and reads the artifact back as the panel
 * gets it.
 *
 * @upstream Packages/CodeView/Tests/CodeViewTests/RegistryFixture.swift#throughARegistry
 * @upstream-differs the app never writes the registry: the entries, their code and the index that
 * names them are written as a mirror copies them, where upstream offers them through
 * `putLibraryEntries`
 */
async function throughARegistry(json: string): Promise<CodeArtifact> {
  const store = await memoryStore();
  const module = SHA256Digest.of(encodeUtf8("registry fixture"));
  const object = JSON.parse(json) as { functions: Record<string, unknown>[] };
  const entries: Record<string, LibraryIndexEntry> = {};
  const bodies: Record<string, string> = {};
  for (const [position, row] of object.functions.entries()) {
    if (row.review_level !== "library") continue;
    const name = typeof row.name === "string" ? row.name : "";
    const kind = typeof row.library_kind === "string" ? row.library_kind : undefined;
    const entry = await store.putObject(sortedJSON({ schema: 1, name, kind }));
    const body = (salt: number) =>
      LibraryBody.make(
        0x10,
        (position + 1).toString(16).padStart(16, "0"),
        salt.toString(16).padStart(16, "0")
      );
    const first = body(0);
    // The instructions are the registry's: the link holds none.
    const code = await store.putObject(
      sortedJSON({ base: row.entry ?? "0x0", instructions: row.instructions ?? [] })
    );
    const codes = Array.isArray(row.codes) ? (row.codes as string[]) : undefined;
    const held = codes === undefined ? first : body(1);
    const variants: LibraryVariant[] =
      codes === undefined
        ? [{ body: first, module, code }]
        : [
            { body: first, module },
            { body: held, module, codes, code },
          ];
    entries[LibraryBody.key(first)] = {
      version: 1,
      entry,
      name,
      kind: kind ?? "edk2",
      source: {
        module,
        address: typeof row.entry === "string" ? row.entry : "",
        rev: 1,
        by: "test",
      },
      variants,
    };
    for (const variant of variants) bodies[LibraryBody.key(variant.body)] = LibraryBody.key(first);
    object.functions[position] = {
      entry: row.entry ?? "",
      registry: LibraryBody.key(first),
      body: LibraryBody.key(held),
    };
  }
  await store.mirrorLibrary({ ...LibraryIndex.make(), entries, bodies });
  return store.throughRegistry(CodeArtifact.fromData(JSON.stringify(object)));
}

const node = (kind: CodeNodeKind, name: string, group?: string): CodeNode => ({
  kind,
  name,
  c: name,
  level: "full",
  gaps: [],
  address: undefined,
  group,
});

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at);

describe("the code reader's state", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.state
  const state = () =>
    reader(`
    {"script_version":3,
     "strings":[{"address":"0x300","value":"BootOrder","type":"unicode"},
                {"address":"0x320","value":"Setup","type":"unicode"}],
     "functions":[
      {"entry":"0x220","name":"FUN_00000220","instructions":[
        {"address":"0x220","bytes":"56","text":"PUSH ESI"},
        {"address":"0x221","bytes":"C3","text":"RET"}]},
      {"entry":"0x230","name":"entry","instructions":[
        {"address":"0x230","bytes":"90","text":"NOP"}]},
      {"entry":"0x240","name":"FUN_00000240","instructions":[
        {"address":"0x240","bytes":"C3","text":"RET"}]}]}`);

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.sharedState
  const sharedState = () =>
    reader(`
    {"script_version":4,
     "functions":[
      {"entry":"0x100","name":"A","callers":[],"callees":["0x300"],"instructions":[]},
      {"entry":"0x200","name":"B","callers":[],"callees":["0x300"],"instructions":[]},
      {"entry":"0x300","name":"Shared","callers":["0x100","0x200"],"callees":["0x400"],"instructions":[]},
      {"entry":"0x400","name":"Leaf","callers":["0x300"],"callees":[],"instructions":[]}]}`);

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.calledState
  const calledState = () =>
    reader(`
    {"script_version":4,
     "functions":[
      {"entry":"0x220","name":"FUN_00000220","callers":["0x230"],
       "callees":["0x240"],"instructions":[
        {"address":"0x220","bytes":"C3","text":"RET"}]},
      {"entry":"0x230","name":"entry","callers":[],"callees":["0x220","0x240"],
       "instructions":[{"address":"0x230","bytes":"C3","text":"RET"}]},
      {"entry":"0x240","name":"FUN_00000240","callers":["0x220","0x230"],
       "callees":[],"instructions":[
        {"address":"0x240","bytes":"C3","text":"RET"}]},
      {"entry":"0x250","name":"FUN_00000250","callers":[],"callees":[],
       "instructions":[{"address":"0x250","bytes":"C3","text":"RET"}]}]}`);

  const circle = () =>
    reader(`
    {"script_version":4,
     "functions":[
      {"entry":"0x100","name":"A","callers":["0x200"],"callees":["0x200"],"instructions":[]},
      {"entry":"0x200","name":"B","callers":["0x100"],"callees":["0x100"],"instructions":[]}]}`);

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testItOpensOnTheFirstFunctionAndItsFirstInstruction
  it("opens on the first function and its first instruction", () => {
    const s = state();
    expect(s.function).toBe(0);
    expect(s.line).toBe(0);
    expect(s.selectedRow).toBe(0);
    expect(s.listedFunctions).toEqual([0, 1, 2]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testSearchNarrowsEveryList
  it("narrows every list by a search", () => {
    const s = state();
    s.search("  ret ");
    expect(s.listedFunctions).toEqual([0, 2]);
    expect(s.rowOfFunction(2)).toBe(1);
    expect(s.rowOfFunction(1)).toBeUndefined();
    s.search("boot");
    expect(s.listedStrings).toEqual([0]);
    s.showList("strings");
    expect(s.rowCount).toBe(1);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testRevealingAHiddenFunctionClearsTheSearch
  it("clears the search to reveal a function it hides", () => {
    const s = state();
    s.showList("strings");
    s.search("ret");
    expect(s.reveal(0)).toBe(true);
    expect(s.list).toBe("functions");
    expect(s.searchText).toBe("ret");
    expect(s.reveal(1)).toBe(true);
    expect(s.searchText).toBe("");
    expect(s.reveal(1)).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testAnInstructionSelectsItsFunction
  it("selects an instruction's function with it", () => {
    const s = state();
    s.selectLine(3);
    expect(s.function).toBe(2);
    expect(s.selectedRow).toBe(0);
    s.selectLine(1);
    expect(s.function).toBe(0);
    expect(s.selectedRow).toBe(1);
    expect(s.lines.map((line) => line.instruction.text)).toEqual(["PUSH ESI", "RET"]);
    s.selectFunction(1);
    expect(s.line).toBe(2);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTheGroupedOrderListsAnUndividedModuleAsOneGroup
  it("lists an undivided module as one group by groups", () => {
    const s = state();
    expect(s.showOrder("groups")).toBe(true);
    expect(s.listsOneGroup).toBe(true);
    expect(s.functionRows).toEqual([fn(1, 0), fn(0, 0), fn(2, 0)]);
    expect(s.functionAtRow(0)).toBe(1);
    expect(s.rowOfFunction(2)).toBe(2);
    expect(s.showOrder("groups")).toBe(false);
    expect(s.groupCount(0)).toBeUndefined();
    expect(s.reveal(2)).toBe(false);
    expect(s.isOtherExpanded).toBe(false);

    s.search("entry");
    expect(s.functionRows).toEqual([fn(1, 0)]);
    s.search("");
    s.showOrder("address");
    expect(s.listsOneGroup).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testAnUndividedModulesNodesLeadItsFunctions
  it("leads an undivided module's functions with its nodes", async () => {
    const artifact = await throughARegistry(`
    {"script_version":7,
     "functions":[
      {"entry":"0x100","name":"Main","review_level":"full","instructions":[]},
      {"entry":"0x400","name":"CopyMem","review_level":"library","instructions":[]},
      {"entry":"0x500","name":"Empty","review_level":"stub","instructions":[]}]}`);
    const nodes = CodeNodes.make(
      [
        node("variable", "Variables"),
        node("type", "MAIN_T"),
        node("peripheral", "GPIO"),
        node("constant", "MODE"),
      ],
      new Set(),
      []
    );
    const s = new CodeReaderState(CodeModel.withModuleBytes(artifact, undefined), nodes);
    s.showOrder("groups");
    expect(s.functionRows).toEqual([
      FunctionRow.nodeKind("peripheral"),
      FunctionRow.node(1),
      FunctionRow.node(3),
      FunctionRow.node(0),
      fn(0, 0),
      FunctionRow.group("stub"),
      FunctionRow.group("library"),
      FunctionRow.section(LibrarySection.unrecorded),
      fn(1, 2),
    ]);
    expect(s.selectNode(0)).toBe(false);
    expect(s.rowOfNode(0)).toBeDefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testAReviewGroupHoldsItsFunctionsAndItsNodes
  it("holds a review group's functions and nodes", async () => {
    const artifact = await throughARegistry(`
    {"script_version":7,
     "functions":[
      {"entry":"0x100","name":"FanSet","review_level":"full","instructions":[]},
      {"entry":"0x150","name":"FanGet","review_level":"partial","review_gaps":["plate"],"instructions":[]},
      {"entry":"0x200","name":"PowerOn","review_level":"decompiled","instructions":[]},
      {"entry":"0x400","name":"CopyMem","review_level":"library","instructions":[]},
      {"entry":"0x500","name":"Empty","review_level":"stub","instructions":[]},
      {"entry":"0x600","name":"Loose","review_level":"full","instructions":[]}]}`);
    const a = (value: number) => new CodeAddress(BigInt(value));
    const nodes = CodeNodes.make(
      [
        node("constant", "FAN_MODE", "Fan"),
        node("variable", "Fan", "Fan"),
        node("type", "LOOSE_T"),
        node("peripheral", "GPIO"),
        node("variable", "gLoose"),
        node("type", "FAN_T", "Fan"),
      ],
      new Set(),
      [
        { name: "Power", description: undefined, functions: [a(0x200)] },
        { name: "Fan", description: "The fan.", functions: [a(0x100), a(0x150), a(0x400)] },
      ]
    );
    const s = new CodeReaderState(CodeModel.withModuleBytes(artifact, undefined), nodes);
    s.showOrder("groups");
    expect(s.functionRows).toEqual([
      FunctionRow.nodeKind("peripheral"),
      FunctionRow.reviewGroup(1),
      FunctionRow.reviewGroup(0),
      FunctionRow.other,
      FunctionRow.group("stub"),
      FunctionRow.group("library"),
      FunctionRow.section(LibrarySection.unrecorded),
      fn(3, 2),
    ]);
    expect(s.groupCount(0)).toBe(1);
    expect(s.groupCount(1)).toBe(5);
    expect(s.groupCount(3)).toBe(3);
    expect(s.reviewGroup(3)).toBeUndefined();

    s.toggleReviewGroupExpanded(1);
    expect(s.functionRows.slice(1, 8)).toEqual([
      FunctionRow.reviewGroup(1),
      FunctionRow.node(5),
      FunctionRow.node(0),
      FunctionRow.node(1),
      fn(1, 1),
      fn(0, 1),
      FunctionRow.reviewGroup(0),
    ]);

    s.toggleOtherExpanded();
    expect(s.functionRows.slice(8, 13)).toEqual([
      FunctionRow.other,
      FunctionRow.node(2),
      FunctionRow.node(4),
      fn(5, 1),
      FunctionRow.group("stub"),
    ]);
    s.toggleOtherExpanded();
    s.selectNode(4);
    expect(s.isOtherExpanded).toBe(true);
    expect(s.rowOfNode(4)).toBeDefined();

    expect(s.reveal(2)).toBe(true);
    expect(s.isReviewGroupExpanded(0)).toBe(true);
    s.toggleReviewGroupExpanded(1);
    s.selectNode(0);
    expect(s.isReviewGroupExpanded(1)).toBe(true);
    expect(s.rowOfNode(0)).toBeDefined();

    s.search("fanget");
    expect(s.functionRows).toEqual([FunctionRow.reviewGroup(1), fn(1, 1)]);
  });

  // TOOL_CONTRACTS §16.1 L4: a shared type with no library named is in Shared Libraries itself,
  // above the named libraries and under none of them, and never among the module's own types — in
  // any order; choosing it opens Shared Libraries.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testASharedTypeWithNoLibraryIsAboveTheLibraries
  it("sets a shared type with no library named above the libraries", async () => {
    const artifact = await throughARegistry(`
    {"script_version":8,
     "functions":[
      {"entry":"0x100","name":"IoWrite","review_level":"library","library_kind":"amd","instructions":[]},
      {"entry":"0x500","name":"Mine","review_level":"full","instructions":[]}]}`);
    const s = new CodeReaderState(CodeModel.withModuleBytes(artifact, undefined));
    const own: CodeNode = { ...node("type", "OWN_T"), c: "typedef int OWN_T;" };
    const unnamed: CodeNode = {
      ...node("type", "AMD_HEAP_NODE"),
      c: "typedef int AMD_HEAP_NODE;",
      level: "library",
      unnamedLibrary: true,
    };
    const amd: CodeNode = {
      ...node("type", "AMD_CPM"),
      c: "typedef int AMD_CPM;",
      level: "library",
      library: "amd",
    };
    s.setNodes(CodeNodes.make([own, unnamed, amd], new Set()));
    s.showOrder("groups");
    expect(s.functionRows).toEqual([
      FunctionRow.node(0),
      fn(1, 0),
      FunctionRow.group("library"),
      FunctionRow.node(1),
      FunctionRow.section("amd"),
      FunctionRow.node(2),
      fn(0, 2),
    ]);
    expect(s.groupCount(2), "Shared Libraries counts it").toBe(3);

    s.showOrder("address");
    expect(s.functionRows.slice(0, 5), "by address it heads Shared Libraries").toEqual([
      FunctionRow.nodeKind("type"),
      FunctionRow.group("library"),
      FunctionRow.node(1),
      FunctionRow.section("amd"),
      FunctionRow.node(2),
    ]);
    s.toggleKindExpanded("type");
    expect(s.functionRows.slice(0, 3), "and the module's types do not hold it").toEqual([
      FunctionRow.nodeKind("type"),
      FunctionRow.node(0),
      FunctionRow.group("library"),
    ]);
    expect(s.functionRows.filter((row) => row.kind === "node" && row.index === 1).length).toBe(1);

    s.showOrder("groups");
    s.toggleGroupExpanded("library");
    expect(s.rowOfNode(1)).toBeUndefined();
    expect(s.selectNode(1), "choosing it opens Shared Libraries").toBe(true);
    expect(s.rowOfNode(1)).toBeDefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testLibraryFunctionsSitUnderTheirKinds
  it("sets library functions under their kinds", async () => {
    const artifact = await throughARegistry(`
    {"script_version":8,
     "functions":[
      {"entry":"0x100","name":"IoWrite","review_level":"library","library_kind":"amd","instructions":[]},
      {"entry":"0x200","name":"ZeroMem","review_level":"library","library_kind":"edk2","instructions":[]},
      {"entry":"0x300","name":"CopyMem","review_level":"library","library_kind":"edk2","instructions":[]},
      {"entry":"0x400","name":"OldTag","review_level":"library","instructions":[]},
      {"entry":"0x500","name":"Mine","review_level":"full","instructions":[]}]}`);
    const s = new CodeReaderState(CodeModel.withModuleBytes(artifact, undefined));
    s.showOrder("groups");
    expect(s.functionRows).toEqual([
      fn(4, 0),
      FunctionRow.group("library"),
      FunctionRow.section("edk2"),
      fn(2, 2),
      fn(1, 2),
      FunctionRow.section("amd"),
      fn(0, 2),
      FunctionRow.section(LibrarySection.unrecorded),
      fn(3, 2),
    ]);
    expect(s.groupCount(1)).toBe(4);
    expect(s.groupCount(2)).toBe(2);
    expect(s.librarySection(0)).toBe("amd");
    expect(s.librarySection(4)).toBeUndefined();

    s.toggleSectionExpanded("edk2");
    expect(s.isSectionExpanded("edk2")).toBe(false);
    expect(s.functionRows.slice(2, 4)).toEqual([
      FunctionRow.section("edk2"),
      FunctionRow.section("amd"),
    ]);
    expect(s.groupCount(2)).toBe(2);
    expect(s.reveal(1)).toBe(true);
    expect(s.isSectionExpanded("edk2")).toBe(true);
  });

  // TOOL_CONTRACTS §16.1 L4: Shared Libraries holds a library per node, its types first and then
  // its functions; a vendor follows the known libraries and a board follows the vendors. By
  // address only the types are there, after the module's own; choosing one opens its library.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testALibrarysTypesComeBeforeItsFunctions
  it("lists a library's types before its functions", async () => {
    const artifact = await throughARegistry(`
    {"script_version":8,
     "functions":[
      {"entry":"0x100","name":"IoWrite","review_level":"library","library_kind":"amd","instructions":[]},
      {"entry":"0x500","name":"Mine","review_level":"full","instructions":[]}]}`);
    const s = new CodeReaderState(CodeModel.withModuleBytes(artifact, undefined));
    const typeNode = (name: string, library?: string): CodeNode => ({
      kind: "type",
      name,
      c: `typedef int ${name};`,
      level: library === undefined ? "full" : "library",
      gaps: [],
      address: undefined,
      library,
    });
    s.setNodes(
      CodeNodes.make(
        [
          typeNode("OWN_T"),
          typeNode("AMD_CPM", "amd"),
          typeNode("EC_RAM", "board:NM-D562"),
          typeNode("INSYDE_T", "insyde"),
        ],
        new Set()
      )
    );
    s.showOrder("groups");
    expect(s.functionRows).toEqual([
      FunctionRow.node(0),
      fn(1, 0),
      FunctionRow.group("library"),
      FunctionRow.section(LibrarySection.amd),
      FunctionRow.node(1),
      fn(0, 2),
      FunctionRow.section("insyde"),
      FunctionRow.node(3),
      FunctionRow.section("board:NM-D562"),
      FunctionRow.node(2),
    ]);
    expect(s.groupCount(2)).toBe(4);
    // A library counts its types and its functions.
    expect(s.groupCount(3)).toBe(2);
    // ← goes from a type or a function to its library, and from a library to Shared Libraries.
    expect(Array.from({ length: 10 }, (_, row) => s.headingRow(row))).toEqual([
      undefined,
      undefined,
      undefined,
      2,
      3,
      3,
      2,
      6,
      2,
      8,
    ]);

    s.showOrder("address");
    // By address the library types follow the module's own, without the functions.
    expect(s.functionRows.slice(0, 4)).toEqual([
      FunctionRow.nodeKind("type"),
      FunctionRow.group("library"),
      FunctionRow.section(LibrarySection.amd),
      FunctionRow.node(1),
    ]);
    // The function stays in its place.
    expect(s.functionRows.some((row) => FunctionRow.equals(row, fn(0, 0)))).toBe(true);

    s.toggleSectionExpanded(LibrarySection.amd);
    expect(s.functionRows.some((row) => FunctionRow.equals(row, FunctionRow.node(1)))).toBe(false);
    // Choosing a library type opens its library.
    expect(s.selectNode(1)).toBe(true);
    expect(s.functionRows.some((row) => FunctionRow.equals(row, FunctionRow.node(1)))).toBe(true);

    s.showOrder("calls");
    // No headings by calls.
    expect(
      Array.from({ length: s.rowCount }, (_, row) => s.headingRow(row)).every(
        (row) => row === undefined
      )
    ).toBe(true);
    // The call tree lists functions only.
    expect(s.functionRows.some((row) => row.kind === "node" || row.kind === "nodeKind")).toBe(
      false
    );
    // No library type heading by calls.
    expect(
      s.functionRows.some((row) => FunctionRow.equals(row, FunctionRow.section(LibrarySection.amd)))
    ).toBe(false);
    s.search("amd");
    // Nor with a search.
    expect(s.functionRows.some((row) => FunctionRow.equals(row, FunctionRow.node(1)))).toBe(false);
    // A node chosen by calls has no row.
    expect(s.rowOfNode(0)).toBeUndefined();
  });

  // A module with no review groups lists its own types after the peripherals, under no heading:
  // ← on one does not go to Peripherals.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testATypeAfterThePeripheralsIsNotUnderThem
  it("sets a type after the peripherals under no heading", async () => {
    const artifact = await throughARegistry(`
    {"script_version":8,
     "functions":[{"entry":"0x500","name":"Mine","review_level":"full","instructions":[]}]}`);
    const s = new CodeReaderState(CodeModel.withModuleBytes(artifact, undefined));
    const own = (kind: CodeNodeKind, name: string, c: string): CodeNode => ({
      kind,
      name,
      c,
      level: "full",
      gaps: [],
      address: undefined,
    });
    s.setNodes(
      CodeNodes.make(
        [own("peripheral", "GPIO", ""), own("type", "OWN_T", "typedef int OWN_T;")],
        new Set()
      )
    );
    s.showOrder("groups");
    if (!s.functionRows.some((row) => FunctionRow.equals(row, FunctionRow.node(0)))) {
      s.toggleKindExpanded("peripheral");
    }
    expect(s.functionRows.slice(0, 3)).toEqual([
      FunctionRow.nodeKind("peripheral"),
      FunctionRow.node(0),
      FunctionRow.node(1),
    ]);
    expect([0, 1, 2].map((row) => s.headingRow(row))).toEqual([undefined, 0, undefined]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTheTreeHoldsTheWaysDownToTheSelectedFunction
  it("holds the ways down to the selected function in the tree", () => {
    const s = reader(`
    {"script_version":4,
     "functions":[
      {"entry":"0x100","name":"CopyMem","callers":["0x180"],"callees":[],
       "instructions":[{"address":"0x100","bytes":"C3","text":"RET"}]},
      {"entry":"0x180","name":"SocFp6CznPeiEntry","callers":[],
       "callees":["0x100","0x1C0"],"instructions":[
        {"address":"0x180","bytes":"C3","text":"RET"}]},
      {"entry":"0x1C0","name":"ApplyTable","callers":["0x180"],"callees":[],
       "instructions":[{"address":"0x1C0","bytes":"C3","text":"RET"}]},
      {"entry":"0x200","name":"OnNotify","callers":[],"callees":["0x1C0"],
       "instructions":[{"address":"0x200","bytes":"C3","text":"RET"}]}]}`);
    s.showOrder("calls");
    expect(s.functionRows).toEqual([fn(1, 0), fn(0, 1)]);
    s.selectFunction(2);
    expect(s.functionRows).toEqual([fn(3, 0), fn(2, 1), fn(1, 0), fn(2, 1)]);
    expect(s.listedFunctions).toEqual([3, 2, 1, 2]);
    s.selectFunction(1);
    expect(s.functionRows).toEqual([fn(1, 0), fn(2, 1), fn(0, 1)]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTheCallTreeStartsAtTheEntryTheHeadersName
  it("starts the call tree at the entry the headers name", () => {
    const module = new Uint8Array(0x400);
    const view = new DataView(module.buffer);
    const u16 = (at: number, value: number) => view.setUint16(at, value, true);
    const u32 = (at: number, value: number) => view.setUint32(at, value, true);
    module[0] = 0x4d;
    module[1] = 0x5a;
    u32(0x3c, 0x40);
    module[0x40] = 0x50;
    module[0x41] = 0x45;
    u16(0x44, 0x14c);
    u16(0x46, 1);
    u16(0x54, 0x60); // SizeOfOptionalHeader
    u16(0x58, 0x10b);
    u32(0x58 + 16, 0x1200); // AddressOfEntryPoint
    u32(0x58 + 28, 0x400000); // ImageBase
    u32(0x58 + 32, 0x1000); // SectionAlignment
    u32(0x58 + 36, 0x200); // FileAlignment
    u32(0x58 + 60, 0x200); // SizeOfHeaders
    const section = 0x58 + 0x60;
    [...".text"].forEach((character, at) => {
      module[section + at] = character.charCodeAt(0);
    });
    u32(section + 8, 0x200); // VirtualSize
    u32(section + 12, 0x1000); // VirtualAddress
    u32(section + 16, 0x200); // SizeOfRawData
    u32(section + 20, 0x200); // PointerToRawData
    u32(section + 36, 0x6000_0020);

    const s = reader(
      `
    {"script_version":4,"program":{"image_base":"0x400000"},
     "functions":[
      {"entry":"0x401000","name":"Helper","callers":["0x401200"],"callees":[],
       "instructions":[{"address":"0x401000","bytes":"C3","text":"RET"}]},
      {"entry":"0x401200","name":"AmdModuleEntry","callers":["0x401300"],
       "callees":["0x401000"],"instructions":[
        {"address":"0x401200","bytes":"C3","text":"RET"}]},
      {"entry":"0x401300","name":"Dispatcher","callers":[],"callees":["0x401200"],
       "instructions":[{"address":"0x401300","bytes":"C3","text":"RET"}]}]}`,
      module
    );
    s.showOrder("calls");
    expect(s.functionRows).toEqual([fn(1, 0), fn(0, 1), fn(2, 0), fn(1, 1), fn(0, 2)]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTheGroupsAndTheirCallsReadAlphabetically
  it("reads the groups and their calls alphabetically", () => {
    const s = reader(`
    {"script_version":4,
     "functions":[
      {"entry":"0x100","name":"Zebra","review_level":"full",
       "callers":["0x400"],"callees":["0x300","0x200"],"instructions":[]},
      {"entry":"0x200","name":"Alpha","review_level":"full",
       "callers":["0x100"],"callees":[],"instructions":[]},
      {"entry":"0x300","name":"Middle","review_level":"full",
       "callers":["0x100"],"callees":[],"instructions":[]},
      {"entry":"0x400","name":"Zulu","review_level":"full",
       "callers":[],"callees":["0x100"],"instructions":[]}]}`);
    s.showOrder("groups");
    expect(s.functionRows).toEqual([fn(1, 0), fn(2, 0), fn(0, 0), fn(3, 0)]);
    s.showOrder("calls");
    expect(s.functionRows).toEqual([fn(3, 0), fn(0, 1), fn(1, 2), fn(2, 2)]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTheTreeFoldsAndASelectionOpensItAgain
  it("folds the tree, and a selection opens it again", () => {
    const s = calledState();
    s.showOrder("calls");
    expect(s.functionRows).toEqual([fn(1, 0), fn(0, 1), fn(2, 2)]);
    expect(s.isExpanded([1])).toBe(true);
    expect(s.isExpanded([1, 0])).toBe(true);

    s.toggleExpanded([1, 0]);
    expect(s.functionRows).toEqual([fn(1, 0), fn(0, 1)]);
    s.toggleExpanded([1]);
    expect(s.functionRows).toEqual([fn(1, 0)]);

    s.selectFunction(2);
    expect(s.functionRows).toEqual([fn(1, 0), fn(0, 1), fn(2, 2), fn(2, 1)]);
    expect(s.hasCalls([1, 2])).toBe(false);
    s.toggleExpanded([1, 2]);
    expect(s.isExpanded([1, 2])).toBe(false);

    expect(s.reveal(3)).toBe(false);
    s.selectFunction(3);
    expect(s.functionRows).toEqual([fn(3, 0)]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTheCallsOpenUnderTheChosenPlace
  it("opens the calls under the chosen place", () => {
    const s = sharedState();
    s.selectFunction(2);
    s.showOrder("calls");
    expect(s.functionRows).toEqual([fn(0, 0), fn(2, 1), fn(3, 2), fn(1, 0), fn(2, 1)]);
    expect(s.rowOfFunction(2)).toBe(1);
    expect(s.isExpanded([1, 2])).toBe(false);
    expect(s.hasCalls([1, 2])).toBe(true);

    s.toggleExpanded([1, 2]);
    expect(s.rowCount).toBe(6);
    s.toggleExpanded([1, 2]);

    s.chooseCallPlace(4);
    expect(s.functionRows).toEqual([fn(0, 0), fn(2, 1), fn(1, 0), fn(2, 1), fn(3, 2)]);
    expect(s.rowOfFunction(2)).toBe(3);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testEveryPlaceOfTheSelectedFunctionIsItsRow
  it("takes every place of the selected function for its row", () => {
    const s = sharedState();
    s.selectFunction(2);
    expect(s.selectedFunctionRows).toEqual([s.rowOfFunction(2)]);
    s.showOrder("calls");
    expect(s.selectedFunctionRows).toEqual([1, 4]);
    s.search("Shared");
    expect(s.selectedFunctionRows).toEqual([0]);
    s.search("");
    s.toggleExpanded([0]);
    expect(s.selectedFunctionRows).toEqual([2]);

    const c = circle();
    c.showOrder("calls");
    expect(c.selectedFunctionRows).toEqual([0, 2]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testAnotherPlaceTakesTheCallsAndLeavesTheRestAsItWas
  it("gives the calls to another place and leaves the rest as it was", () => {
    const s = sharedState();
    s.selectFunction(2);
    s.showOrder("calls");
    s.toggleExpanded([1, 2]);
    expect(s.isExpanded([1, 2])).toBe(true);
    expect(s.isExpanded([0, 2])).toBe(true);
    s.toggleExpanded([1, 2]);

    s.toggleExpanded([0, 2]);
    expect(s.isExpanded([0, 2])).toBe(false);
    s.chooseCallPlace(s.rowOfCallPath([1, 2]) ?? -1);
    expect(s.isExpanded([1, 2])).toBe(true);
    expect(s.isExpanded([0, 2])).toBe(false);
    s.chooseCallPlace(s.rowOfCallPath([0, 2]) ?? -1);
    expect(s.isExpanded([0, 2])).toBe(true);
    expect(s.isExpanded([1, 2])).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTheTreeCanKeepToTheOpenWay
  it("keeps the tree to the open way", () => {
    const s = sharedState();
    s.selectFunction(2);
    s.showOrder("calls");
    s.chooseCallPlace(4);
    s.showOnlyOpenWay(true);
    expect(s.functionRows).toEqual([fn(1, 0), fn(2, 1), fn(3, 2)]);
    expect(s.selectedFunctionRows).toEqual([1]);
    s.selectFunction(3);
    expect(s.functionRows).toEqual([fn(0, 0), fn(2, 1), fn(3, 2)]);
    s.selectFunction(2);
    s.showOnlyOpenWay(false);
    expect(s.rowCount).toBe(5);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTheWayDownFollowsTheOpenPlace
  it("follows the open place with the way down", () => {
    const s = sharedState();
    s.selectFunction(2);
    s.showOrder("calls");
    const marked = () => range(0, s.rowCount - 1).filter((row) => s.isOnChosenWay(row));
    expect(marked()).toEqual([0, 1]);
    s.chooseCallPlace(4);
    expect(marked()).toEqual([2, 3]);
    s.selectFunction(3);
    expect(marked()).toEqual([0, 1, 2]);
    s.search("Leaf");
    expect(marked()).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testChoosingTheCallThatClosesACircleMovesNothing
  it("moves nothing for the call that closes a circle", () => {
    const s = circle();
    s.showOrder("calls");
    const rows = s.functionRows;
    s.chooseCallPlace(2);
    expect(s.functionRows).toEqual(rows);
    expect(s.rowOfFunction(0)).toBe(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testAFunctionChosenInTheTreeKeepsItsPlace
  it("keeps the place a function was chosen at in the tree", () => {
    const s = sharedState();
    s.selectFunction(2);
    s.showOrder("calls");
    s.chooseCallPlace(2);
    s.selectFunction(3);
    expect(s.functionRows).toEqual([fn(0, 0), fn(2, 1), fn(3, 2), fn(1, 0), fn(2, 1), fn(3, 2)]);
    expect(s.rowOfFunction(3)).toBe(2);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testARecursiveCallHasNoCallsToOpen
  it("gives a recursive call no calls to open", () => {
    const s = circle();
    s.showOrder("calls");
    expect(s.functionRows).toEqual([fn(0, 0), fn(1, 1), fn(0, 2)]);
    expect(s.hasCalls([0, 1, 0])).toBe(false);
    expect(s.isRecursiveCall([0, 1, 0])).toBe(true);
    expect(s.isRecursiveCall([0, 1])).toBe(false);
    s.selectFunction(1);
    expect(s.functionRows).toEqual([fn(0, 0), fn(1, 1), fn(0, 2)]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testACircleLeavesNoDeadWayBehind
  it("leaves no dead way behind a circle", () => {
    const s = reader(`
    {"script_version":4,
     "functions":[
      {"entry":"0x100","name":"Focus","callers":["0x300"],"callees":[],"instructions":[]},
      {"entry":"0x200","name":"Root","callers":[],"callees":["0x300","0x400"],"instructions":[]},
      {"entry":"0x300","name":"A","callers":["0x200","0x400"],"callees":["0x100","0x400"],"instructions":[]},
      {"entry":"0x400","name":"B","callers":["0x200","0x300"],"callees":["0x300"],"instructions":[]}]}`);
    s.showOrder("calls");
    expect(s.functionRows).toEqual([fn(1, 0), fn(2, 1), fn(0, 2), fn(3, 1), fn(2, 2), fn(0, 3)]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testTooManyWaysStopTheListAndSaySo
  it("stops a list of too many ways and says so", () => {
    const functions = [
      `{"entry":"0x10","name":"Focus","callers":[],"callees":[],"instructions":[]}`,
    ];
    for (let level = 1; level <= 30; level++) {
      const next =
        level === 1
          ? `"0x10"`
          : `"0x${((level - 1) * 256).toString(16)}","0x${((level - 1) * 256 + 1).toString(16)}"`;
      for (const side of [0, 1]) {
        functions.push(
          `{"entry":"0x${(level * 256 + side).toString(16)}","name":"L${level}_${side}","callers":[],"callees":[${next}],"instructions":[]}`
        );
      }
    }
    const s = reader(`{"script_version":4,"functions":[${functions.join(",")}]}`);
    s.showOrder("calls");
    expect(s.functionRows[s.functionRows.length - 1]).toEqual(FunctionRow.callsCut);
    expect(s.rowCount).toBeLessThan(2_100);
    expect(s.rowOfFunction(0)).toBeDefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testOpenPlacesCrossARevision
  it("carries the places opened across a revision", () => {
    const s = sharedState();
    s.selectFunction(2);
    s.showOrder("calls");
    s.toggleExpanded([1, 2]);
    const carried = s.openCallEntries;

    const next = sharedState();
    next.selectFunction(2);
    next.showOrder("calls");
    next.openCallPlaces([...carried, [new CodeAddress(0x999n)]]);
    expect(next.functionRows).toEqual(s.functionRows);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testASearchIsOneAlphabeticalList
  it("lists a search in the call tree flat", () => {
    const s = calledState();
    s.showOrder("calls");
    s.search("FUN_00000250");
    expect(s.functionRows).toEqual([fn(3, 0)]);
    s.search("FUN_00000240");
    expect(s.functionRows).toEqual([fn(2, 0)]);
    s.search("");
    expect(s.functionRows[0]).toEqual(fn(1, 0));
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeReaderStateTests.swift#CodeReaderStateTests.testSearchResultsReadAlphabetically
  it("reads a search's matches alphabetically", () => {
    const s = reader(`
    {"script_version":4,
     "functions":[
      {"entry":"0x100","name":"Zebra","callers":["0x400"],"callees":["0x300","0x200"],
       "instructions":[]},
      {"entry":"0x200","name":"Alpha","callers":["0x100"],"callees":[],"instructions":[]},
      {"entry":"0x300","name":"Middle","callers":["0x100"],"callees":[],"instructions":[]},
      {"entry":"0x400","name":"Zulu","callers":[],"callees":["0x100"],"instructions":[]}]}`);
    s.showOrder("calls");
    // "0x" is in every function's entry address, so every function matches.
    s.search("0x");
    expect(s.functionRows).toEqual([fn(1, 0), fn(2, 0), fn(0, 0), fn(3, 0)]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigationRulesTests.swift#CodeStubGroupTests.testTheStubsGroupStartsClosed
  it("starts the stubs' group closed", () => {
    const s = reader(`
    {"script_version":11,"functions":[{"entry":"0x10","name":"Isr_Stub","review_level":"stub",
      "instructions":[{"address":"0x10","bytes":"C3","text":"RET"}]}]}`);
    expect(s.isGroupExpanded("stub")).toBe(false);
    expect(s.isGroupExpanded("full")).toBe(true);
  });
});
