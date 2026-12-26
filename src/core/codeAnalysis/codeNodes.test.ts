import { describe, expect, it } from "vitest";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { type CodeNode, CodeNodes, type ReadBytes } from "@/core/codeAnalysis/codeNodes";
import { CodeUsageNames, CodeUsages } from "@/core/codeAnalysis/codeUsages";
import { ArtifactStats } from "@/core/codeAnalysis/contentStore";
import { ECFlashDataDecoder } from "@/core/codeAnalysis/ecFlashDataDecoder";
import { fixtureBytes } from "@/core/testing/fixtureFile";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The Code tab's nodes, read from an artifact: which kind each datum and type is, and how far its
 * review has got.
 */

const address = (value: number) => new CodeAddress(BigInt(value));
const ofKind = (nodes: CodeNodes, kind: CodeNode["kind"]) =>
  CodeNodes.nodesOf(nodes, kind).map((index) => nodes.nodes[index] as CodeNode);

describe("the Code tab's nodes", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.artifact
  const artifact = (symbols: string, types: string, main = "") =>
    CodeArtifact.fromData(`
    {"script_version": 14, "ghidra": "12.2",
     "blocks": [{"name": "flash", "start": "0x0", "end": "0xFFFF", "executable": true, "initialized": true},
                {"name": "ram", "start": "0x80000", "end": "0x82FFF", "executable": false, "initialized": false},
                {"name": "regs", "start": "0xF00000", "end": "0xF0FFFF", "executable": false, "initialized": false}],
     "strings": [], "functions": [{"entry": "0x100", "name": "Main", "external": false, "thunk": false,
                                   "callers": [], "callees": []${main}}],
     "symbols": ${symbols}, "types": ${types}}`);

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.gpdrb
  const gpdrb = String.raw`
    {"name": "GPDRB_X", "path": "/GPDRB_X", "kind": "typedef", "size": 1,
     "c": "typedef struct _GPDRB_X {\n    UINT8 ACIN : 1; // GPB0, in: adapter present.\n    UINT8 Bit1 : 1; // GPB1: not used.\n    UINT8 LID : 1;\n} GPDRB_X;"}`;
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.gpdrbTag
  const gpdrbTag = String.raw`
    {"name": "_GPDRB_X", "path": "/_GPDRB_X", "kind": "struct", "size": 1,
     "c": "struct _GPDRB_X {\n    UINT8 ACIN : 1;\n};"}`;

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testATypedefStandsForItsStructAndAnEnumIsAConstant
  it("takes a typedef for its struct and an enum for a constant", () => {
    const enumType = String.raw`
      {"name": "PWR_STATE", "path": "/PWR_STATE", "kind": "typedef", "size": 4,
       "c": "typedef enum _PWR_STATE {\n    PwrBoot = 0x0, // after a cold start\n    PwrS0 = 0x1\n} PWR_STATE;"}`;
    const base = `{"name": "UINT8", "path": "/ProcessorBind.h/UINT8", "kind": "typedef", "size": 1, "c": "typedef uchar UINT8;"}`;
    const nodes = CodeNodes.of(artifact("[]", `[${gpdrb}, ${gpdrbTag}, ${enumType}, ${base}]`));
    expect(
      nodes.nodes.map((node) => node.name),
      "a base type is not the module's own"
    ).toEqual(["GPDRB_X", "PWR_STATE"]);
    expect(nodes.nodes.map((node) => node.kind)).toEqual(["type", "constant"]);
    // A named bit, a placeholder with a comment, a named bit with none: full.
    expect(nodes.nodes[0]?.level).toBe("full");
    expect(nodes.nodes[1]?.level, "one member has no comment").toBe("partial");
    expect(nodes.nodes[1]?.gaps).toEqual(["memberComments"]);
  });

  // A library's older revision is listed under its library, its revision said above its C
  // (TOOL_CONTRACTS §16.1 L6).
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testALibrarysOlderRevisionIsListedUnderItsLibraryWithItsRevision
  it("lists a library's older revision under its library, with its revision", () => {
    const old = String.raw`
      {"name": "PE_COFF_LOADER_IMAGE_CONTEXT", "path": "/revisions/edk2 before DllCharacteristics/PE_COFF_LOADER_IMAGE_CONTEXT",
       "kind": "typedef", "size": 8, "c": "typedef struct _PE_COFF_LOADER_IMAGE_CONTEXT {\n    UINT32 ImageAddress;\n} PE_COFF_LOADER_IMAGE_CONTEXT;"}`;
    const nodes = CodeNodes.of(artifact("[]", `[${old}]`)).nodes;
    const node = nodes.find((each) => each.name === "PE_COFF_LOADER_IMAGE_CONTEXT");
    expect(node?.library).toBe("edk2");
    expect(node?.c.startsWith("/* edk2, revision before DllCharacteristics */\n"), node?.c).toBe(
      true
    );
  });

  // TOOL_CONTRACTS §16.1 L4: a shared type is its library's, an EDK2 header's type EDK2's; a
  // shared type with no library named yet stays with the module's own, marked, at the module's own
  // reading.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testALibrarysTypesAreItsAndAnUnnamedSharedTypeIsMarked
  it("gives a library its types, and marks a shared type whose library is not named", () => {
    const shared = String.raw`
      {"name": "AMD_CPM_TABLE", "path": "/ByteRipper/AMD_CPM_TABLE", "kind": "typedef", "size": 4, "shared": true,
       "library": "amd", "c": "typedef struct _AMD_CPM_TABLE {\n    UINT32 Signature; // 'CPM'\n} AMD_CPM_TABLE;"}`;
    const unnamed = String.raw`
      {"name": "PEI_CORE_INSTANCE", "path": "/ByteRipper/PEI_CORE_INSTANCE", "kind": "typedef", "size": 4,
       "shared": true, "c": "typedef struct _PEI_CORE_INSTANCE {\n    UINT32 Unknown00;\n} PEI_CORE_INSTANCE;"}`;
    const header = String.raw`
      {"name": "EFI_PEI_SERVICES", "path": "/PiPeiCis.h/EFI_PEI_SERVICES", "kind": "typedef", "size": 4,
       "c": "typedef struct _EFI_PEI_SERVICES {\n    UINT64 Hdr;\n} EFI_PEI_SERVICES;"}`;
    const inner = String.raw`
      {"name": "_struct_1336", "path": "/PiFirmwareFile.h/_struct_1336", "kind": "struct", "size": 2,
       "c": "struct _struct_1336 {\n    /* 0x00 */ UINT8 Header;\n    /* 0x01 */ UINT8 File;\n} /* size 0x2 */;"}`;
    const status = String.raw`
      {"name": "EFI_STATUS", "path": "/UefiBaseType.h/EFI_STATUS", "kind": "enum", "size": 4,
       "c": "enum EFI_STATUS {\n    EFI_SUCCESS = 0x0,\n    EFI_WARN_UNKNOWN_GLYPH = 0x1\n};"}`;
    const base = `{"name": "UINT32", "path": "/ProcessorBind.h/UINT32", "kind": "typedef", "size": 4, "c": "typedef uint UINT32;"}`;
    const boolean = String.raw`
      {"name": "BOOLEAN", "path": "/ProcessorBind.h/BOOLEAN", "kind": "enum", "size": 1,
       "c": "enum BOOLEAN {\n    FALSE = 0x0,\n    TRUE = 0x1\n};"}`;
    const alias = `
      {"name": "EFI_PHYSICAL_ADDRESS", "path": "/UefiBaseType.h/EFI_PHYSICAL_ADDRESS", "kind": "typedef", "size": 8,
       "c": "typedef UINT64 EFI_PHYSICAL_ADDRESS;"}`;
    const nodes = CodeNodes.of(
      artifact(
        "[]",
        `[${shared}, ${unnamed}, ${header}, ${gpdrb}, ${inner}, ${status}, ${base}, ${boolean}, ${alias}]`
      )
    );
    const node = (name: string) => {
      const found = nodes.nodes.find((each) => each.name === name);
      if (found === undefined) throw new Error(`no node ${name}`);
      return found;
    };
    expect(node("AMD_CPM_TABLE").library).toBe("amd");
    expect(node("AMD_CPM_TABLE").level).toBe("library");
    expect(node("EFI_PEI_SERVICES").library).toBe("edk2");
    expect(node("PEI_CORE_INSTANCE").library).toBeUndefined();
    expect(node("PEI_CORE_INSTANCE").unnamedLibrary).toBe(true);
    expect(
      node("PEI_CORE_INSTANCE").level,
      "a shared type with no library named counts against the archive, not the module (§16.1 L4)"
    ).toBe("library");
    expect(node("GPDRB_X").library).toBeUndefined();
    expect(node("GPDRB_X").unnamedLibrary).toBeUndefined();
    expect(node("_struct_1336").library, "its parent's C names it").toBe("edk2");
    expect(node("EFI_STATUS").library).toBe("edk2");
    expect(node("EFI_STATUS").kind).toBe("constant");
    expect(
      nodes.nodes.find((each) => each.name === "UINT32"),
      "a base typedef is nobody's to read"
    ).toBeUndefined();
    expect(
      nodes.nodes.find((each) => each.name === "BOOLEAN"),
      "a scalar, an enum or not"
    ).toBeUndefined();
    expect(node("EFI_PHYSICAL_ADDRESS").library, "a header's alias is a name the C uses").toBe(
      "edk2"
    );
  });

  // TOOL_CONTRACTS §16.1 L3, L4: a library type the module wrote counts for its level until
  // complete; an own type withdrawn as a library's is short of full and says which type it is.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testALibraryTypeCountsForItsWriterAndAnInventedOneSaysWhatItIs
  it("counts a library type for its writer, and an invented one says what it is", () => {
    const written = String.raw`
      {"name": "PEI_CORE_FV_HANDLE", "path": "/ByteRipper/PEI_CORE_FV_HANDLE", "kind": "typedef", "size": 8,
       "shared": true, "library": "edk2", "written": true,
       "c": "typedef struct _PEI_CORE_FV_HANDLE {\n    /* 0x00 */ UINT32 FvHeader; // the volume\n    /* 0x04 */ undefined4 field_0x4;\n} PEI_CORE_FV_HANDLE;"}`;
    const held = String.raw`
      {"name": "AMD_CPM_TABLE", "path": "/ByteRipper/AMD_CPM_TABLE", "kind": "typedef", "size": 8, "shared": true,
       "library": "amd", "c": "typedef struct _AMD_CPM_TABLE {\n    /* 0x00 */ UINT32 Signature; // 'CPM'\n    /* 0x04 */ undefined4 field_0x4;\n} AMD_CPM_TABLE;"}`;
    const invented = String.raw`
      {"name": "PEI_CORE_FV_RECORD", "path": "/ByteRipper/PEI_CORE_FV_RECORD", "kind": "typedef", "size": 4,
       "is": "PEI_CORE_FV_HANDLE",
       "c": "typedef struct _PEI_CORE_FV_RECORD {\n    /* 0x00 */ UINT32 FvHeader; // the volume\n} PEI_CORE_FV_RECORD;"}`;
    const nodes = CodeNodes.of(artifact("[]", `[${written}, ${held}, ${invented}]`));
    const node = (name: string) => {
      const found = nodes.nodes.find((each) => each.name === name);
      if (found === undefined) throw new Error(`no node ${name}`);
      return found;
    };
    expect(node("PEI_CORE_FV_HANDLE").library).toBe("edk2");
    expect(node("PEI_CORE_FV_HANDLE").level, "its writer's review is charged with it").toBe(
      "partial"
    );
    expect(node("PEI_CORE_FV_HANDLE").gaps).toEqual(["fieldNames"]);
    expect(node("AMD_CPM_TABLE").level, "a holder is not charged with another's type").toBe(
      "library"
    );
    expect(node("PEI_CORE_FV_RECORD").libraryType).toBe("PEI_CORE_FV_HANDLE");
    expect(node("PEI_CORE_FV_RECORD").level, "unfinished, whatever its fields say").toBe("partial");
  });

  // §16.1 L4: a library's function type the C names — PeiCore's `PEICORE_ENTRY
  // *ShadowedCoreEntry` — is listed with the library's types; an own one is the module's alias,
  // as any other typedef of no structure.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testALibrarysFunctionTypeTheCNamesIsListed
  it("lists a library's function type the C names", () => {
    const held = `
      {"name": "PEICORE_ENTRY", "path": "/functions/PEICORE_ENTRY", "kind": "function", "size": 0, "shared": true,
       "library": "edk2", "c": "void PEICORE_ENTRY(EFI_SEC_PEI_HAND_OFF * SecCoreData);"}`;
    const own = `
      {"name": "PEICORE_FUNCTION_POINTER", "path": "/functions/PEICORE_FUNCTION_POINTER", "kind": "function", "size": 0,
       "c": "void PEICORE_FUNCTION_POINTER(EFI_SEC_PEI_HAND_OFF * SecCoreData);"}`;
    const nodes = CodeNodes.of(artifact("[]", `[${held}, ${own}]`));
    const entry = nodes.nodes.find((each) => each.name === "PEICORE_ENTRY");
    expect(entry?.library).toBe("edk2");
    expect(entry?.level).toBe("library");
    expect(nodes.nodes.find((each) => each.name === "PEICORE_FUNCTION_POINTER")).toBeUndefined();
  });

  // What the dump marks for a table or a variable: as many bytes as its type takes, a
  // structure's by its size, a table's by its count.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testADatumIsAsWideAsItsTypeAndATableAsItsCount
  it("makes a datum as wide as its type and a table as its count", () => {
    const entry = String.raw`
      {"name": "PWR_SEQ", "path": "/PWR_SEQ", "kind": "struct", "size": 6,
       "c": "typedef struct _PWR_SEQ {\n    UINT32 Gpio;\n    UINT16 Delay;\n} PWR_SEQ;"}`;
    const read = artifact("[]", `[${entry}]`);
    expect(CodeNodes.byteCount("PWR_SEQ[12]", read)).toBe(72);
    expect(CodeNodes.byteCount("UINT16", read)).toBe(2);
    expect(CodeNodes.byteCount("UINT8[0x10]", read), "a count it cannot read").toBeUndefined();
    expect(CodeNodes.byteCount("MYSTERY", read)).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testAFieldWithAPlaceholderNameAndNoCommentKeepsAStructPartial
  it("keeps a struct partial for a field with a placeholder name and no comment", () => {
    const type = String.raw`
      {"name": "ROW", "path": "/ROW", "kind": "typedef", "size": 8,
       "c": "typedef struct _ROW {\n    /* 0x00 */ UINT32 Level; // row number\n    /* 0x04 */ undefined4 field_0x4;\n} ROW;"}`;
    const node = CodeNodes.of(artifact("[]", `[${type}]`)).nodes[0];
    expect(node?.level).toBe("partial");
    expect(node?.gaps).toEqual(["fieldNames"]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testGhidrasFieldNamesAreNotNamesAndAFunctionPointerFieldIsReadByItsName
  it("takes Ghidra's field names for no names and reads a function pointer field by its name", () => {
    const type = String.raw`
      {"name": "PPI", "path": "/PPI", "kind": "typedef", "size": 8,
       "c": "typedef struct _PPI {\n    /* 0x00 */ EFI_STATUS (*Read)(EFI_PEI_SERVICES **PeiServices, UINTN Size);\n    /* 0x04 */ UINT32 field1_0x4;\n} PPI;"}`;
    const read = artifact("[]", `[${type}]`);
    const node = CodeNodes.of(read).nodes[0];
    expect(CodeNodes.fields(read.types[0]?.c ?? "").map((field) => field.name)).toEqual([
      "Read",
      "field1_0x4",
    ]);
    expect(node?.level, "field1_0x4 is Ghidra's name").toBe("partial");
    expect(CodeNodes.isPlaceholder("reg_status")).toBe(false);
    expect(CodeNodes.isPlaceholder("Reg_F01058")).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTests.testRegistersGroupByPeripheralAndVariablesByTheirNames
  it("groups registers by peripheral and variables by their names", () => {
    const symbols = `
      [{"address": "0xF01601", "name": "GPIO_GPDRB", "type": "GPDRB_X", "source": "USER_DEFINED"},
       {"address": "0xF01602", "name": "GPIO_GPDRC", "type": "undefined1", "source": "IMPORTED"},
       {"address": "0xF01603", "name": "GPIO_GPDRD", "type": "byte", "source": "IMPORTED"},
       {"address": "0xF01058", "name": "Reg_F01058", "type": "undefined1", "source": "USER_DEFINED"},
       {"address": "0x80000", "name": "TaskEventPending", "type": "UINT8[32]", "source": "USER_DEFINED",
        "comment": "one byte per task"},
       {"address": "0x80100", "name": "DAT_ram_00080100", "type": "undefined4", "source": "USER_DEFINED"},
       {"address": "0x100", "name": "Main", "type": "undefined", "source": "USER_DEFINED"},
       {"address": "0x200", "name": "LoopHead", "type": null, "source": "USER_DEFINED"}]`;
    const nodes = CodeNodes.of(artifact(symbols, `[${gpdrb}]`));
    const peripherals = ofKind(nodes, "peripheral");
    expect(peripherals.map((node) => node.name)).toEqual(["GPIO", "Reg"]);
    const gpio = peripherals[0];
    expect(gpio?.level, "an untouched register of the chip is left out").toBe("full");
    expect(
      gpio?.c.includes("typedef struct"),
      `a register's bits are its type's node: ${gpio?.c}`
    ).toBe(false);
    expect(gpio?.c).toContain("#define GPIO_GPDRB (*(volatile GPDRB_X *)0xF01601)");
    expect(peripherals[1]?.level).toBe("decompiled");
    expect(nodes.registerNames).toEqual(new Set(["GPIO_GPDRB", "Reg_F01058"]));

    const variables = ofKind(nodes, "variable");
    expect(variables.length, "no two names share a beginning: one node").toBe(1);
    expect(variables[0]?.name).toBe("Variables");
    expect(variables[0]?.grouping).toBe("rest");
    expect(variables[0]?.level, "one is named and typed, one is not").toBe("partial");
    expect(variables[0]?.gaps).toEqual(["name", "type"]);
    expect(variables[0]?.c).toBe(
      [
        "/* one byte per task */",
        "UINT8 TaskEventPending[32]; /* at 0x80000 */",
        "undefined4 DAT_ram_00080100; /* at 0x80100 */",
      ].join("\n")
    );
  });
});

/**
 * A register the code reads or writes is in its peripheral's node, though the loader named it
 * (exporter 14 marks it in the C); one it never touches is not.
 */
describe("a register the code touches", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesAccessedRegisterTests.testARegisterTheCodeWritesIsListedUnderItsPeripheral
  it("is listed under its peripheral", () => {
    const c = String.raw`void Main(void)\n{\n  SMFI_ECINDAR1 = 0xfe;\n}\n`;
    const artifact = CodeArtifact.fromData(`
      {"script_version": 14, "ghidra": "12.2",
       "blocks": [{"name": "flash", "start": "0x0", "end": "0xFFFF", "executable": true, "initialized": true}],
       "strings": [], "types": [],
       "functions": [{"entry": "0x100", "name": "Main", "external": false, "thunk": false, "callers": [], "callees": [],
                      "c": "${c}", "c_spans": [[20, 13, "global", "0xF0103C"]]}],
       "symbols": [{"address": "0xF0103C", "name": "SMFI_ECINDAR1", "type": "byte", "source": "IMPORTED"},
                   {"address": "0xF0103D", "name": "SMFI_ECINDAR2", "type": "byte", "source": "IMPORTED"}]}`);
    const nodes = CodeNodes.of(artifact);
    const smfi = nodes.nodes.find((node) => node.kind === "peripheral" && node.name === "SMFI");
    expect(smfi?.c).toBe("#define SMFI_ECINDAR1 (*(volatile byte *)0xF0103C)");
    expect(nodes.registerNames).toEqual(new Set(["SMFI_ECINDAR1"]));

    const names = CodeUsageNames.of(artifact, nodes);
    const usages = new CodeUsages();
    const fn = artifact.functions[0];
    if (fn !== undefined) usages.addFunction(fn);
    usages.addNodes(nodes, names);
    expect(
      usages.usages({ kind: "global", address: address(0xf0103c) }).map((usage) => usage.kind)
    ).toEqual(["definition", "write"]);
  });
});

/**
 * The review's groups: a group's variables are one node, the rest are one more; a type, an enum
 * and a table it listed name their group; a group is listed with its functions while something of
 * it is there.
 */
describe("the review's groups", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.enumC
  const enumC = "typedef enum _FAN_MODE {\n    FanAuto = 0, // auto\n} FAN_MODE;";

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.artifact
  const artifact = (symbols: [number, string][], groups = "[]", key = "groups") =>
    CodeArtifact.fromData(json(symbols, groups, key));

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.json
  const json = (symbols: [number, string][], groups = "[]", key = "groups") => {
    const list = symbols.map(
      ([at, name]) =>
        `{"address": "0x${at.toString(16)}", "name": "${name}", "type": "UINT32", "source": "USER_DEFINED", "comment": "about ${name}"}`
    );
    return `
      {"script_version": 14, "ghidra": "12.2",
       "blocks": [{"name": "ram", "start": "0x80000", "end": "0x82FFF", "executable": false, "initialized": false}],
       "strings": [],
       "functions": [{"entry": "0x100", "name": "FanSet", "external": false, "thunk": false, "callers": [], "callees": []},
                     {"entry": "0x200", "name": "PowerOn", "external": false, "thunk": false, "callers": [], "callees": []}],
       "symbols": [${list.join(",")}],
       "types": [{"name": "FAN_MODE", "path": "/FAN_MODE", "kind": "enum", "size": 1, "c": ${JSON.stringify(enumC)}}],
       "${key}": ${groups}}`;
  };

  // What no group holds, as the navigator's Other lists it, with the variables of the rest one by
  // one (ghidra-ec rule 9); the manifest counts them.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.testWhatNoGroupHoldsIsListed
  it("lists what no group holds", () => {
    const groups =
      '[{"name": "Fan", "description": "", "functions": ["0x100"], "variables": ["0x801B8"], ' +
      '"types": ["FAN_MODE"]}]';
    const symbols: [number, string][] = [
      [0x801b8, "gFanLevel"],
      [0x801bc, "gPowerState"],
    ];
    expect(CodeNodes.of(artifact(symbols, groups)).ungrouped).toEqual([
      "function PowerOn",
      "variable gPowerState",
    ]);
    expect(CodeNodes.of(artifact(symbols)).ungrouped).toEqual([
      "enum FAN_MODE",
      "function FanSet",
      "function PowerOn",
      "variable gFanLevel",
      "variable gPowerState",
    ]);
    expect(ArtifactStats.count(encodeUtf8(json(symbols, groups))).ungrouped).toBe(2);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.testNamesInCommonMakeNoGroup
  it("makes no group of names in common", () => {
    const nodes = CodeNodes.of(
      artifact([
        [0x801a4, "gTickJobDue60000"],
        [0x801a8, "gTickJobDue10Ph0"],
        [0x801ac, "gTickJobDue10Ph5"],
        [0x801b8, "gFanLevel"],
      ])
    );
    const variables = ofKind(nodes, "variable");
    expect(variables.map((node) => node.name)).toEqual(["Variables"]);
    expect(variables[0]?.grouping).toBe("rest");
    expect(variables[0]?.group).toBeUndefined();
    expect(nodes.groups.length).toBe(0);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.testAGroupHoldsFunctionsVariablesAndTypes
  it("holds a group's functions, variables and types", () => {
    const groups =
      '[{"name": "Fan", "description": "The fan\'s state.", "functions": ["0x100", "0x900"], ' +
      '"variables": ["0x801B8", "0x801C0"], "types": ["FAN_MODE"]}]';
    const nodes = CodeNodes.of(
      artifact(
        [
          [0x801b8, "gFanLevel"],
          [0x801bc, "gPowerState"],
          [0x801c0, "gFanTarget"],
        ],
        groups
      )
    );
    const variables = ofKind(nodes, "variable");
    expect(variables.map((node) => node.name)).toEqual(["Fan", "Other variables"]);
    expect(variables[0]?.grouping).toBe("review");
    expect(variables[0]?.group).toBe("Fan");
    expect(variables[0]?.c.startsWith("/* The fan's state. */\n\n"), variables[0]?.c).toBe(true);
    expect(variables[0]?.c).toContain("gFanTarget");
    expect(variables[1]?.c).toContain("gPowerState");
    expect(variables[1]?.group).toBeUndefined();
    expect(nodes.nodes.find((node) => node.name === "FAN_MODE")?.group).toBe("Fan");
    expect(nodes.groups, "a function the artifact lacks is not listed").toEqual([
      { name: "Fan", description: "The fan's state.", functions: [address(0x100)] },
    ]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.testAnEnumListedByItsTagIsInTheGroup
  it("puts an enum listed by its tag in the group", () => {
    const groups = '[{"name": "Fan", "description": "", "types": ["_FAN_MODE"]}]';
    const nodes = CodeNodes.of(artifact([[0x801b8, "gFanLevel"]], groups));
    expect(nodes.nodes.find((node) => node.name === "FAN_MODE")?.group).toBe("Fan");
    expect(nodes.groups.map((group) => group.name)).toEqual(["Fan"]);
  });

  // A group that lists the typedef of an enum the artifact holds only by its tag (NM-E681's
  // `BATT_CMD_NM_E681`, base `_BATT_CMD_NM_E681`) holds the tag: neither is in Other.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.testATagWhoseTypedefTheGroupListsIsInTheGroup
  it("puts a tag whose typedef the group lists in the group", () => {
    const tagged = "enum _BATT_CMD {\n    BattCmdMode = 3, // BatteryMode\n};";
    const text = json(
      [[0x801b8, "gFanLevel"]],
      '[{"name": "Battery", "description": "", "types": ["BATT_CMD"], "variables": ["0x801B8"], "functions": ["0x100", "0x200"]}]'
    ).replace(
      '"types": [{"name": "FAN_MODE"',
      `"types": [{"name": "_BATT_CMD", "path": "/_BATT_CMD", "kind": "enum", "size": 1, "c": ${JSON.stringify(tagged)}}, {"name": "FAN_MODE"`
    );
    const nodes = CodeNodes.of(CodeArtifact.fromData(text));
    expect(nodes.nodes.find((node) => node.name === "_BATT_CMD")?.group).toBe("Battery");
    expect(nodes.ungrouped).toEqual(["enum FAN_MODE"]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.testAGroupOfFunctionsAloneIsListed
  it("lists a group of functions alone", () => {
    const groups =
      '[{"name": "Power", "description": "", "functions": ["0x200"]}, ' +
      '{"name": "Gone", "description": "Nothing left.", "functions": ["0x900"]}]';
    const nodes = CodeNodes.of(artifact([[0x801b8, "gFanLevel"]], groups));
    expect(nodes.groups).toEqual([
      { name: "Power", description: undefined, functions: [address(0x200)] },
    ]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.testAnEarlierArtifactsGroupsOfVariablesAreGroups
  it("takes an earlier artifact's groups of variables for groups", () => {
    const groups = '[{"name": "Fan", "description": "Fan.", "addresses": ["0x801B8"]}]';
    const read = artifact(
      [
        [0x801b8, "gFanLevel"],
        [0x801bc, "gPowerState"],
      ],
      groups,
      "variable_groups"
    );
    expect(read.groups[0]?.variables).toEqual([address(0x801b8)]);
    const nodes = CodeNodes.of(read);
    expect(ofKind(nodes, "variable").map((node) => node.name)).toEqual(["Fan", "Other variables"]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesGroupTests.testTheRestIsNamedApartFromAGroupOfItsName
  it("names the rest apart from a group of its name", () => {
    const groups = '[{"name": "Other variables", "description": "", "variables": ["0x801C0"]}]';
    const nodes = CodeNodes.of(
      artifact(
        [
          [0x801b8, "gFanLevel"],
          [0x801c0, "gPowerState"],
        ],
        groups
      )
    );
    const variables = ofKind(nodes, "variable");
    expect(variables.map((node) => node.name)).toEqual(["Other variables", "Other variables 2"]);
    expect(variables.map((node) => node.grouping)).toEqual(["review", "rest"]);
  });
});

/** Writes a line to the test's output, as upstream's `print`. */
const print = (line: string): void =>
  (globalThis as { console?: { log(line: string): void } }).console?.log(line);

/** A variable of the environment the tests run in; nothing where it is unset. */
const environment = (name: string): string | undefined =>
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name];

/**
 * A real artifact's nodes, counted: set `CODE_NODES_ARTIFACT` to an assembled artifact's JSON to
 * see what the tab would list.
 */
describe("a real artifact's nodes", () => {
  const path = environment("CODE_NODES_ARTIFACT");
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesRealArtifactTests.testARealArtifactsNodesAreCounted
  it.skipIf(path === undefined)("are counted", () => {
    const artifact = CodeArtifact.fromData(fixtureBytes(path ?? ""));
    const imagePath = environment("CODE_NODES_IMAGE");
    const image = imagePath === undefined ? undefined : fixtureBytes(imagePath);
    const nodes = CodeNodes.of(artifact, (at, count) => {
      const start = Number(at.value);
      if (image === undefined || start + count > image.length) return undefined;
      return image.slice(start, start + count);
    });
    const table = nodes.nodes.find((node) => node.name === "PwrSeqTable_S5ToG3");
    if (table !== undefined) print(table.c);
    for (const kind of CodeNodes.kinds) {
      const of = ofKind(nodes, kind);
      const levels = CodeNodes.levels
        .map((level) => [level, of.filter((node) => node.level === level).length] as const)
        .filter(([, count]) => count > 0)
        .map(([level, count]) => `${level}=${count}`);
      print(`NODES ${kind}: ${of.length} [${levels.join(", ")}]`);
      for (const node of of.slice(0, 4)) {
        print(`NODE ${node.name} ${node.level} [${node.gaps.join(", ")}]`);
      }
    }
    expect(nodes.nodes.length).toBeGreaterThan(0);
  });
});

/** A table the review typed, in the image's bytes, reads as the array literal its bytes spell. */
describe("a typed table", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTableTests.testATypedTableIsAnArrayLiteralWithItsFieldsByName
  it("is an array literal with its fields by name", () => {
    const artifact = CodeArtifact.fromData(String.raw`
      {"script_version": 13, "ghidra": "12.2", "program": {"language": "NDS32:LE:32:default"},
       "blocks": [{"name": "flash", "start": "0x0", "end": "0xFFFF", "executable": true, "initialized": true}],
       "strings": [],
       "functions": [{"entry": "0x100", "name": "PwrStepRailsOff", "external": false, "thunk": false,
                      "callers": [], "callees": []}],
       "symbols": [{"address": "0x200", "name": "PwrSeqTable", "type": "STEP[2]", "source": "USER_DEFINED",
                    "comment": "S5 to G3"}],
       "types": [{"name": "STEP", "path": "/STEP", "kind": "typedef", "size": 8,
                  "c": "typedef struct _STEP {\n    /* 0x00 */ STEP_Fn * Step; // step\n    /* 0x04 */ UINT8 Delay; // passes\n    /* 0x05 */ UINT8 Wait; // wait\n} /* size 0x8 */ STEP;"}]}`);
    const bytes = new Uint8Array([0x00, 0x01, 0, 0, 10, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const nodes = CodeNodes.of(artifact, (at, count) =>
      at.value === 0x200n && count === 16 ? bytes : undefined
    );
    const table = nodes.nodes.find((node) => node.name === "PwrSeqTable");
    expect(table?.kind).toBe("constant");
    expect(table?.c).toBe(
      [
        "/* S5 to G3 */",
        "const STEP PwrSeqTable[2] = { /* at 0x200 */",
        "    [0] = { .Step = PwrStepRailsOff, .Delay = 0xA, .Wait = 1 },",
        "    [1] = { .Step = NULL, .Delay = 0, .Wait = 0 },",
        "};",
      ].join("\n")
    );
    expect(ofKind(nodes, "variable").length, "the table is not a variable as well").toBe(0);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTableTests.artifact
  const artifact = (language: string | undefined, symbols: string, types: string) => {
    const program = language === undefined ? "" : `, "program": {"language": "${language}"}`;
    return CodeArtifact.fromData(`
      {"script_version": 13, "ghidra": "12.2"${program},
       "blocks": [{"name": "data", "start": "0x0", "end": "0xFFFF", "executable": false, "initialized": true}],
       "strings": [],
       "functions": [{"entry": "0x100", "name": "OnNotify", "external": false, "thunk": false, "callers": [], "callees": []}],
       "symbols": ${symbols}, "types": ${types}}`);
  };

  // A GUID's last eight bytes are an array: printed as one number they read backwards, and a
  // review took that for the GUID (issue 82b32d8a).
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTableTests.testAnArrayFieldReadsInTheOrderOfItsBytes
  it("reads an array field in the order of its bytes", () => {
    const types = String.raw`
      [{"name": "EFI_GUID", "path": "/EFI_GUID", "kind": "typedef", "size": 16,
        "c": "typedef struct _GUID {\n    /* 0x00 */ UINT32 Data1;\n    /* 0x04 */ UINT16 Data2;\n    /* 0x06 */ UINT16 Data3;\n    /* 0x08 */ UINT8 Data4[8];\n} /* size 0x10 */ EFI_GUID;"},
       {"name": "ENTRY", "path": "/ENTRY", "kind": "typedef", "size": 24,
        "c": "typedef struct _ENTRY {\n    /* 0x00 */ EFI_GUID Name;\n    /* 0x10 */ INT16 Steps[2];\n    /* 0x14 */ UINT32 Size;\n} /* size 0x18 */ ENTRY;"}]`;
    const symbols = `[{"address": "0x200", "name": "gBoardGuid", "type": "EFI_GUID", "source": "USER_DEFINED"}, {"address": "0x300", "name": "Entry", "type": "ENTRY", "source": "USER_DEFINED"}]`;
    const guid = [
      0xab, 0x0d, 0x70, 0xc4, 0xb6, 0x41, 0xdf, 0x4f, 0xba, 0xf2, 0xff, 0x36, 0x97, 0xe3, 0xaa,
      0xcc,
    ];
    const nodes = CodeNodes.of(artifact("x86:LE:64:default", symbols, types), (at) =>
      at.value === 0x200n
        ? new Uint8Array(guid)
        : new Uint8Array([...guid, 0xff, 0xff, 2, 0, 0x10, 0, 0, 0])
    );
    const c = (name: string) => nodes.nodes.find((node) => node.name === name)?.c ?? "";
    expect(c("gBoardGuid")).toBe(
      "const EFI_GUID gBoardGuid = { .Data1 = 0xC4700DAB, .Data2 = 0x41B6, .Data3 = 0x4FDF, " +
        ".Data4 = { 0xBA, 0xF2, 0xFF, 0x36, 0x97, 0xE3, 0xAA, 0xCC } }; /* at 0x200 */"
    );
    expect(c("Entry")).toBe(
      "const ENTRY Entry = { .Name = { 0xC4700DAB, 0x41B6, 0x4FDF, " +
        "{ 0xBA, 0xF2, 0xFF, 0x36, 0x97, 0xE3, 0xAA, 0xCC } }, .Steps = { -1, 2 }, .Size = 0x10 }; /* at 0x300 */"
    );
  });

  // On x64 a pointer is eight bytes; a field typed with a typedef of a function pointer names the
  // function; a signed field reads with its sign; with no processor named a table of pointers is
  // not guessed at; and without the bytes the table is the same node, declared.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTableTests.testPointersAreTheProcessorsWidthAndSignedFieldsKeepTheirSign
  it("reads a pointer at the processor's width and a signed field with its sign", () => {
    const types = String.raw`
      [{"name": "NOTIFY_FN", "path": "/NOTIFY_FN", "kind": "typedef", "size": 8,
        "c": "typedef EFI_STATUS (*NOTIFY_FN)(VOID *Ppi);"},
       {"name": "DESC", "path": "/DESC", "kind": "typedef", "size": 16,
        "c": "typedef struct _DESC {\n    /* 0x00 */ INT32 Flags;\n    /* 0x08 */ NOTIFY_FN Notify;\n} /* size 0x10 */ DESC;"},
       {"name": "INT32", "path": "/ProcessorBind.h/INT32", "kind": "typedef", "size": 4, "c": "typedef int INT32;"}]`;
    const symbols = `[{"address": "0x200", "name": "Descriptors", "type": "DESC[2]", "source": "USER_DEFINED"}]`;
    const bytes = new Uint8Array(32);
    bytes.set([0xff, 0xff, 0xff, 0xff], 0);
    bytes[8] = 0x00;
    bytes[9] = 0x01;
    const read: ReadBytes = (_, count) => (count === 32 ? bytes : undefined);
    const x64 = CodeNodes.of(artifact("x86:LE:64:default", symbols, types), read);
    const table = x64.nodes.find((node) => node.name === "Descriptors");
    expect(table?.c).toContain("[0] = { .Flags = -1, .Notify = OnNotify }");
    expect(table?.c).toContain("[1] = { .Flags = 0, .Notify = NULL }");

    const unknown = CodeNodes.of(artifact(undefined, symbols, types), read);
    expect(
      unknown.nodes.find(
        (node) => node.name === "Descriptors" && node.kind === "constant" && node.c.includes("=")
      )
    ).toBeUndefined();

    const bare = CodeNodes.of(artifact("x86:LE:64:default", symbols, types));
    const declared = bare.nodes.find((node) => node.name === "Descriptors");
    expect(declared?.kind).toBe("constant");
    expect(declared?.declaration, "one node with or without the bytes").toBe(table?.declaration);
    expect(declared?.c).toContain("not at hand");
  });

  // A function-pointer field written out in the structure is a field of its own, and the field
  // before it keeps its width.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTableTests.testAFunctionPointerFieldLineIsParsed
  it("parses a function-pointer field line", () => {
    const c =
      "typedef struct _S {\n    /* 0x00 */ UINT32 Signature;\n    /* 0x08 */ EFI_STATUS (*Start)(VOID *This);\n} S;";
    const parsed = ECFlashDataDecoder.parseStruct(c, 16);
    expect(parsed?.fields.map((field) => field.name)).toEqual(["Signature", "Start"]);
    expect(parsed?.fields.map((field) => field.offset)).toEqual([0, 8]);
  });

  // A field of Ghidra's built-in signed type reads with its sign, an array of one is its bytes; a
  // function pointer's own pointer parameter or an array of them does not hide its name.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeNodesTests.swift#CodeNodesTableTests.testBuiltInSignedFieldsAndFunctionPointerArrays
  it("reads built-in signed fields and function-pointer arrays", () => {
    const types = String.raw`
      [{"name": "REC", "path": "/REC", "kind": "typedef", "size": 8,
        "c": "typedef struct _REC {\n    /* 0x00 */ char Name[4];\n    /* 0x04 */ int Count;\n} /* size 0x8 */ REC;"}]`;
    const symbols = `[{"address": "0x200", "name": "Recs", "type": "REC[1]", "source": "USER_DEFINED"}]`;
    const bytes = new Uint8Array([0x41, 0x42, 0x43, 0x84, 0xfe, 0xff, 0xff, 0xff]);
    const nodes = CodeNodes.of(artifact("x86:LE:32:default", symbols, types), (_, count) =>
      count === 8 ? bytes : undefined
    );
    const table = nodes.nodes.find((node) => node.name === "Recs");
    expect(table?.c).toContain(".Name = { 0x41, 0x42, 0x43, 0x84 }, .Count = -2");
    const c =
      "typedef struct _S {\n    /* 0x00 */ EFI_STATUS (*Register)(VOID (*Callback)(VOID));\n    /* 0x04 */ VOID (*Hooks[2])(VOID);\n} S;";
    const parsed = ECFlashDataDecoder.parseStruct(c, 12);
    expect(parsed?.fields.map((field) => field.name)).toEqual(["Register", "Hooks"]);
  });
});

describe("the nodes as the index keeps them", () => {
  // @web-only the index's own shape, which upstream's synthesized Codable needs no test of
  it("come back as they went", () => {
    const nodes = CodeNodes.make(
      [
        {
          kind: "variable",
          name: "Fan",
          c: "UINT8 gFan; /* at 0x80000 */",
          level: "full",
          gaps: [],
          address: address(0x80000),
          grouping: "review",
          group: "Fan",
        },
      ],
      new Set(["GPIO_GPDRB"]),
      [{ name: "Fan", description: undefined, functions: [address(0x100)] }]
    );
    const encoded = JSON.parse(JSON.stringify(CodeNodes.encode(nodes)));
    expect(encoded.nodes[0].kind).toBe(2);
    expect(CodeNodes.decode(encoded, "$")).toEqual(nodes);
    expect(() =>
      CodeNodes.decode({ ...encoded, nodes: [{ ...encoded.nodes[0], kind: 9 }] }, "$")
    ).toThrow();
  });
});
