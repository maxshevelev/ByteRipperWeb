import { describe, expect, it } from "vitest";
import {
  CodeAddress,
  CodeArtifact,
  type CodeArtifact as CodeArtifactType,
  CodePostCode,
} from "@/core/codeAnalysis/codeArtifact";
import { decodingOneFunction } from "@/core/codeAnalysis/codeArtifactOneFunction";
import { CodeTypeUses, typesNamed, typeUses } from "@/core/codeAnalysis/codeArtifactTypeUses";
import { CodeArtifactError } from "@/core/codeAnalysis/errors";
import { fixtureBytes } from "@/core/testing/fixtureFile";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The typed artifact reader: what `ExportCode.java` writes is read as functions, instructions and
 * addresses; what it does not write is defaulted rather than guessed at, and an unknown exporter
 * version is refused.
 */

const address = (value: number | bigint) => new CodeAddress(BigInt(value));

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.decoded
const decoded = (json: string): CodeArtifactType => CodeArtifact.fromData(json);

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.fullArtifact
const fullArtifact = `
{
  "script_version": 2,
  "ghidra": "12.1.2",
  "program": {
    "name": "CpuPei",
    "language": "x86:LE:32:default",
    "image_base": "0x10000000",
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  },
  "blocks": [
    {"name": ".text", "start": "0x10001000", "end": "0x1000100F",
     "executable": true, "initialized": true}
  ],
  "strings": [
    {"address": "0x10002000", "type": "string", "value": "fixture"}
  ],
  "functions": [
    {
      "entry": "0x10001000",
      "name": "FUN_10001000",
      "size": 8,
      "signature": "undefined4 FUN_10001000(void)",
      "external": false,
      "thunk": false,
      "callers": ["0x10002000"],
      "callees": ["0x10003000"],
      "c": "return 0;",
      "instructions": [
        {"address": "0x10001000", "bytes": "55 8B EC",
         "mnemonic": "PUSH", "text": "PUSH EBP", "flow": "FALL_THROUGH",
         "references": [{"to": "0x10001001", "type": "FLOW"}]},
        {"address": "0x10001001", "bytes": "8B EC",
         "mnemonic": "MOV", "text": "MOV EBP,ESP", "flow": "FALL_THROUGH",
         "references": []}
      ]
    }
  ],
  "post_codes": [
    {"address": "0x10001002", "function": "0x10001000",
     "port": "0x80", "text": "OUT 0x80,AL"}
  ],
  "status_code_calls": [
    {"address": "0x10001003", "function": "0x10001000",
     "text": "CALL dword ptr [ECX + 0x58]", "context": ["PUSH 0x11004"]}
  ],
  "future_field": {"ignored": true}
}
`;

describe("the code artifact", () => {
  // MARK: - The Python-side fixture

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testThePythonFixtureDecodes
  // @upstream-differs the object is read from `fixtures/bundleObject.json`, extracted once from
  // upstream's `Fixtures/bundle.zip` (its one `objects/` entry, stored uncompressed): the bundle's
  // reader is the store's, not this one's
  it("reads the sparse v2 artifact the Python side wrote", () => {
    const artifact = CodeArtifact.fromData(
      fixtureBytes("src/core/codeAnalysis/fixtures/bundleObject.json")
    );
    expect(artifact.scriptVersion).toBe(2);
    expect(artifact.ghidra).toBe("12.1.2");
    expect(artifact.program).toBeUndefined();
    expect(artifact.blocks).toEqual([]);
    expect(artifact.functions.length).toBe(2);
    expect(artifact.functions.map((f) => f.instructions.length)).toEqual([2, 1]);
    expect(artifact.strings.length).toBe(1);
    expect(artifact.postCodes.length).toBe(1);
    expect(artifact.statusCodeCalls.length).toBe(1);
    expect(artifact.functions[0]?.instructions[0]?.bytes).toEqual(new Uint8Array());
  });

  // MARK: - The full shape

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAFullArtifactKeepsItsProgramBytesAndReferences
  it("keeps a full artifact's program, bytes and references", () => {
    const artifact = decoded(fullArtifact);
    expect(artifact.scriptVersion).toBe(2);
    expect(artifact.ghidra).toBe("12.1.2");
    const program = artifact.program;
    expect(program?.name).toBe("CpuPei");
    expect(program?.language).toBe("x86:LE:32:default");
    expect(program?.imageBase).toEqual(address(0x1000_0000));
    expect(program?.sha256).toBe("a".repeat(64));

    const block = artifact.blocks[0];
    expect(block?.name).toBe(".text");
    expect(block?.start).toEqual(address(0x1000_1000));
    expect(block?.end).toEqual(address(0x1000_100f));
    expect(block?.executable).toBe(true);
    expect(block?.initialized).toBe(true);

    const fn = artifact.functions[0];
    expect(fn?.entry).toEqual(address(0x1000_1000));
    expect(fn?.name).toBe("FUN_10001000");
    expect(fn?.size).toBe(8);
    expect(fn?.signature).toBe("undefined4 FUN_10001000(void)");
    expect(fn?.external).toBe(false);
    expect(fn?.thunk).toBe(false);
    expect(fn?.callers).toEqual([address(0x1000_2000)]);
    expect(fn?.callees).toEqual([address(0x1000_3000)]);
    expect(fn?.c).toBe("return 0;");

    const instruction = fn?.instructions[0];
    expect(instruction?.address).toEqual(address(0x1000_1000));
    expect(instruction?.bytes).toEqual(Uint8Array.of(0x55, 0x8b, 0xec));
    expect(instruction?.mnemonic).toBe("PUSH");
    expect(instruction?.text).toBe("PUSH EBP");
    expect(instruction?.flow).toBe("FALL_THROUGH");
    expect(instruction?.references[0]?.to).toEqual(address(0x1000_1001));
    expect(instruction?.references[0]?.type).toBe("FLOW");

    const postCode = artifact.postCodes[0];
    expect(postCode?.address).toEqual(address(0x1000_1002));
    expect(postCode?.function).toEqual(address(0x1000_1000));
    expect(postCode?.port).toBe("0x80");

    const status = artifact.statusCodeCalls[0];
    expect(status?.address).toEqual(address(0x1000_1003));
    expect(status?.context).toEqual(["PUSH 0x11004"]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testUnknownFieldsAreIgnored
  it("ignores fields it does not know", () => {
    const artifact = decoded(fullArtifact);
    expect(artifact.functions.length).toBe(1);
    expect(artifact.functions[0]?.name).toBe("FUN_10001000");
  });

  // MARK: - Refusals

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAnUnknownScriptVersionIsRefused
  it("refuses an unknown script version", () => {
    // One past what the exporter writes: 14 is a version this app reads.
    const json = '{"script_version": 15, "ghidra": "12.1.2", "functions": []}';
    const refused = (() => {
      try {
        decoded(json);
      } catch (error) {
        return error;
      }
      return undefined;
    })();
    expect(refused).toBeInstanceOf(CodeArtifactError);
    expect((refused as CodeArtifactError).reason).toEqual({
      kind: "unsupportedVersion",
      version: 15,
    });
  });

  // MARK: - Review levels (v7)

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAReviewLevelAndItsGapsDecode
  it("reads a v7 function's review level and its gaps", () => {
    const artifact = decoded(`
    {"script_version": 7, "ghidra": "12.1.2", "functions": [
      {"entry": "0x10", "name": "Initialize", "instructions": [],
       "review_level": "partial", "review_gaps": ["plate", "locals"]}
    ]}`);
    const fn = artifact.functions[0];
    expect(fn?.reviewLevel).toBe("partial");
    expect(fn?.reviewGaps).toEqual(["plate", "locals"]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAStoredFunctionCannotSayItIsLibrary
  it("does not read a stored function's claim to be a library function", () => {
    const artifact = decoded(`
    {"script_version": 8, "ghidra": "12.1.2", "functions": [
      {"entry": "0x10", "name": "IoWrite", "instructions": [],
       "review_level": "library", "review_gaps": [], "library_kind": "amd",
       "library_entry": {"id": "x", "version": 1, "state": "entry"}}
    ]}`);
    const fn = artifact.functions[0];
    expect(fn?.libraryKind).toBeUndefined();
    expect(fn?.libraryEntry).toBeUndefined();
    expect(fn?.registryNumber).toBeUndefined();
    expect(fn?.reviewLevel).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAFunctionWithoutAReviewLevelHasNone
  it("leaves a level unrecorded before v7, with no gaps", () => {
    const artifact = decoded(
      '{"script_version": 6, "functions": [{"entry": "0x10", "name": "F"}]}'
    );
    const fn = artifact.functions[0];
    expect(fn?.reviewLevel).toBeUndefined();
    expect(fn?.reviewGaps).toEqual([]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAnUnknownReviewLevelDecodesAsNil
  it("reads a level it does not know as none, without failing the module", () => {
    const artifact = decoded(`
    {"script_version": 7, "functions": [
      {"entry": "0x10", "name": "F", "review_level": "extremely-full"}
    ]}`);
    expect(artifact.functions[0]?.reviewLevel).toBeUndefined();
  });

  // MARK: - POST codes (v5)

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAVersion5PostCodeCarriesItsValueAndItsWrappers
  it("reads a v5 POST code's value, its wrappers and why it is unresolved", () => {
    const artifact = decoded(`
    {"script_version": 5, "ghidra": "12.1.2",
     "functions": [{"entry": "0x10", "name": "Caller", "c": "  Halt(0x20320120);\\n",
                    "c_sites": [[2, 4, "0x14"]], "instructions": []}],
     "post_codes": [
      {"address": "0x14", "function": "0x10", "port": "0x80", "value": "0x20320120", "width": 4,
       "via": [{"function": "0x40", "name": "Halt"}], "text": "CALL 0x40"},
      {"address": "0x44", "function": "0x40", "port": "0x80", "value": null, "width": 4,
       "unresolved": "value-computed", "branch_undecided": true, "via": [], "text": "OUT DX,EAX"}],
     "port_writes": [{"address": "0x50", "function": "0x10", "port": "0x70", "value": "0x8F",
                      "width": 1, "via": [], "text": "OUT 0x70,AL"}]}`);
    const sent = artifact.postCodes[0];
    expect(sent?.value).toBe(0x2032_0120n);
    expect(sent?.width).toBe(4);
    expect(sent && CodePostCode.portNumber(sent)).toBe(0x80n);
    expect(sent?.via.map((w) => w.name)).toEqual(["Halt"]);
    expect(sent?.unresolved).toBeUndefined();
    expect(artifact.postCodes[1]?.value).toBeUndefined();
    expect(artifact.postCodes[1]?.unresolved).toBe("value-computed");
    expect(artifact.postCodes.map((code) => code.branchUndecided)).toEqual([false, true]);
    expect(artifact.portWrites.map(CodePostCode.portNumber)).toEqual([0x70n]);
    const site = artifact.functions[0]?.cSites[0];
    expect([site?.start, site?.length]).toEqual([2, 4]);
    expect(site?.address).toEqual(address(0x14));
  });

  // MARK: - Status-code candidates

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAV2SixtyFourBitImageHasNoStatusCodeCandidates
  it("drops a v2 64-bit image's status-code candidates", () => {
    const artifact = (version: number, language: string) =>
      decoded(`
        {"script_version":${version},"program":{"language":"${language}"},
         "status_code_calls":[{"address":"0x10A5","text":"CALL qword ptr [RAX + 0x58]"}]}`);
    expect(artifact(2, "x86:LE:64:default").statusCodeCalls).toEqual([]);
    expect(artifact(2, "x86:LE:32:default").statusCodeCalls.length).toBe(1);
    // A v3 exporter's list is its own decision.
    expect(artifact(3, "x86:LE:64:default").statusCodeCalls.length).toBe(1);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAMalformedAddressIsRefused
  it("refuses a malformed address", () => {
    const json = `
    {"script_version":2,"functions":[
      {"entry":"0x10","name":"F","instructions":[
        {"address":"not-an-address","text":"RET"}]}]}`;
    expect(() => decoded(json)).toThrow();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAMalformedInstructionByteStringIsRefused
  it("refuses a malformed instruction byte string", () => {
    const json = `
    {"script_version":2,"functions":[
      {"entry":"0x10","name":"F","instructions":[
        {"address":"0x10","bytes":"55 ZZ EC","text":"PUSH EBP"}]}]}`;
    expect(() => decoded(json)).toThrow();
  });

  // MARK: - CodeAddress

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeArtifactTests.testAnAddressIsSpelledTheWayGhidraSpellsIt
  it("spells an address the way Ghidra spells it", () => {
    expect(CodeAddress.fromHex("0x4bf")).toEqual(address(0x4bf));
    expect(CodeAddress.fromHex("4BF")).toEqual(address(0x4bf));
    expect(CodeAddress.fromHex("0x4BF")?.description).toBe("0x4BF");
    expect(CodeAddress.fromHex("")).toBeUndefined();
    expect(CodeAddress.fromHex("0x")).toBeUndefined();
    expect(CodeAddress.fromHex("0xGG")).toBeUndefined();
    expect(CodeAddress.fromHex("0x1_0000_0000_0000_0000")).toBeUndefined();
  });

  // MARK: - Links (ModuleFormatTests)

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleFormatTests.swift#ModuleFormatTests.testALinkDecodesWithNoDescription
  it("takes no description from a link, whatever a file holds", () => {
    const key = "15-00112233445566aa-0123456789abcdef";
    const data = JSON.stringify({
      script_version: 10,
      ghidra: "12.2",
      functions: [
        {
          entry: "0x10",
          registry: key,
          name: "Smuggled",
          signature: "void Smuggled(void)",
          c: "smuggled",
          review_level: "full",
          review_gaps: ["plate"],
          instructions: [{ address: "0x10", bytes: "90", text: "NOP" }],
        },
      ],
    });
    const read = CodeArtifact.fromData(data).functions[0];
    expect(read?.registryNumber).toBe(key);
    expect(read?.c).toBeUndefined();
    expect(read?.signature).toBeUndefined();
    expect(read?.reviewLevel).toBeUndefined();
    expect(read?.reviewGaps).toEqual([]);
    expect(read?.name).not.toContain("Smuggled");
  });
});

describe("an artifact read for one function", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.testAnArtifactReadForOneFunctionHoldsOnlyItsCode
  it("holds only that function's code and otherwise reads as the whole one does", () => {
    const text = String.raw`
    { "script_version" : 7, "ghidra": "12.1",
      "program": {"image_base": "0x0"},
      "functions": [
        {"entry": "0x10", "name": "A", "signature": "void A(void)", "c": "a \" quote } ] \\",
         "c_spans": [[0, 1, "keyword"]], "instructions": [
           {"address": "0x10", "bytes": "C3", "mnemonic": "RET", "text": "RET"}]},
        {"name": "B", "c": "b", "entry": "0x20", "callers": ["0x10"],
         "instructions": [{"address": "0x20", "bytes": "90", "mnemonic": "NOP", "text": "]}"}]},
        {"entry": "0x30", "name": "C"}
      ],
      "symbols": [{"address": "0x40", "name": "mPort", "source": "USER_DEFINED"}] }`;
    const data = encodeUtf8(text);
    const whole = CodeArtifact.fromData(data);
    const read = decodingOneFunction(data, address(0x20));

    expect(read.functions.map((f) => f.name)).toEqual(["A", "B", "C"]);
    // The function asked for is as it was.
    expect(read.functions[1]).toEqual(whole.functions[1]);
    expect(read.functions[0]?.c).toBeUndefined();
    expect(read.functions[0]?.instructions).toEqual([]);
    expect(read.functions[0]?.cSpans).toEqual([]);
    // The others keep what is not code.
    expect(read.functions[0]?.signature).toBe("void A(void)");
    expect(read.symbols).toEqual(whole.symbols);
    expect(read.ghidra).toBe(whole.ghidra);

    const missing = decodingOneFunction(data, address(0x99));
    expect(missing.functions.every((f) => f.c === undefined)).toBe(true);
    // A function it does not hold is simply not there.
    expect(missing.functions.length).toBe(3);

    const first = decodingOneFunction(data, address(0x10));
    // Escapes in the C do not end its string.
    expect(first.functions[0]).toEqual(whole.functions[0]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.testAnUnreadableArtifactIsRefusedAsAWholeOneIs
  it("refuses text that is not an artifact's layout as the whole read refuses it", () => {
    for (const text of ["", "[]", '{"functions": [{"entry": "0x10"', '{"functions": []}']) {
      expect(() => decodingOneFunction(encodeUtf8(text), address(0x10)), text).toThrow();
    }
  });
});

describe("where an analysis names a type", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeTypeUsesTests.artifact
  const artifact = () =>
    CodeArtifact.fromData(String.raw`
    {"script_version":4,
     "functions":[
      {"entry":"0x100","name":"InSignature","signature":"void InSignature(ROM_COPY *Copy)",
       "c":"void InSignature(ROM_COPY *Copy)\n{\n  Copy->Size = 0;\n}","instructions":[]},
      {"entry":"0x200","name":"ByTag","signature":"void ByTag(void)",
       "c":"void ByTag(void)\n{\n  _ROM_COPY Local;\n}","instructions":[]},
      {"entry":"0x300","name":"InAComment","signature":"void InAComment(void)",
       "c":"/* was ROM_COPY */\nvoid InAComment(void)\n{\n}","instructions":[]},
      {"entry":"0x400","name":"LongerName","signature":"void LongerName(ROM_COPY_EX *A)",
       "c":"{\n  MY_ROM_COPY B;\n}","instructions":[]}],
     "symbols":[{"address":"0x500","name":"gCopy","type":"ROM_COPY *"},
                {"address":"0x508","name":"gOther","type":"UINTN"}],
     "types":[{"name":"ROM_COPY","kind":"typedef","size":8,"c":"typedef struct _ROM_COPY ROM_COPY;"},
              {"name":"HOLDER","kind":"struct","size":8,"c":"struct HOLDER { ROM_COPY *Copy; };"}]}`);

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeTypeUsesTests.testItFindsWholeIdentifiersOnly
  it("finds whole identifiers only, by the name and the tag, comments included", () => {
    const uses = typeUses(artifact(), new Set(["ROM_COPY", "_ROM_COPY"]));
    // ROM_COPY_EX and MY_ROM_COPY are other names.
    expect(uses.functions.map((f) => f.name)).toEqual(["InSignature", "ByTag", "InAComment"]);
    expect(uses.functions[0]?.inSignature).toBe(true);
    expect(uses.functions[1]?.inSignature).toBe(false);
    expect(uses.functions[1]?.lines[0]?.text).toBe("_ROM_COPY Local;");
    expect(uses.functions[1]?.lines[0]?.line).toBe(3);
    expect(uses.data.map((d) => d.name)).toEqual(["gCopy"]);
    expect(uses.types).toEqual(["HOLDER"]);
    expect(uses.holdsTheType).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeTypeUsesTests.testANameNothingUsesIsEmpty
  it("finds nothing for a name nothing uses", () => {
    expect(CodeTypeUses.isEmpty(typeUses(artifact(), new Set(["NOT_HERE"])))).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeArtifactTests.swift#CodeTypeUsesTests.testTypesNamedAgreeWithTheUsesOfEach
  it("finds with one reading for many names what the reading for each finds", () => {
    const read = artifact();
    const words = new Set(["NOT_HERE", "ROM_COPY", "_ROM_COPY"]);
    for (const type of read.types) {
      words.add(type.name);
      words.add(`_${type.name}`);
    }
    for (const symbol of read.symbols) if (symbol.type !== undefined) words.add(symbol.type);
    const found = typesNamed(read, words);
    expect(found.size).toBeGreaterThan(0);
    for (const word of words) {
      if (word.includes(" ") || word.includes("*") || word.includes("[")) continue;
      expect(found.has(word), word).toBe(!CodeTypeUses.isEmpty(typeUses(read, new Set([word]))));
    }
  });
});
