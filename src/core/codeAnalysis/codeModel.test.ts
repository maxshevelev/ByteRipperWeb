import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import {
  CodeAddress,
  CodeArtifact,
  type CodeArtifact as CodeArtifactType,
  CodeFunction,
} from "@/core/codeAnalysis/codeArtifact";
import {
  artifactFunctionNamed,
  artifactIndices,
  functionContaining,
  placeText,
} from "@/core/codeAnalysis/codeLocation";
import { CodeModel, isWideString } from "@/core/codeAnalysis/codeModel";
import { ContentStore } from "@/core/codeAnalysis/contentStore";
import {
  diskStoreFiles,
  environment,
  milliseconds,
  print,
  slashedPath,
} from "@/core/codeAnalysis/storeTesting";

/**
 * The artifact's indices: what the Code panel and an agent look up on every click must agree with
 * what a walk of the artifact would find.
 */

const address = (value: number) => new CodeAddress(BigInt(value));

describe("the code model", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.artifact
  const artifact = () =>
    CodeArtifact.fromData(`
    {"script_version":3,"program":{"image_base":"0x0","language":"x86:LE:32:default"},
     "strings":[{"address":"0x240","type":"unicode","value":"AB"}],
     "functions":[
      {"entry":"0x220","name":"FUN_00000220","signature":"void FUN_00000220(void)",
       "instructions":[
        {"address":"0x220","bytes":"74 01","mnemonic":"JZ","text":"JZ 0x00000223",
         "references":[{"to":"0x223","type":"CONDITIONAL_JUMP"}]},
        {"address":"0x222","bytes":"90","mnemonic":"NOP","text":"NOP"},
        {"address":"0x223","bytes":"E8 00 00 00 00","mnemonic":"CALL","text":"CALL 0x00000230",
         "references":[{"to":"0x230","type":"UNCONDITIONAL_CALL"}]}]},
      {"entry":"0x230","name":"entry","instructions":[
        {"address":"0x230","bytes":"B8 40 02 00 00","mnemonic":"MOV","text":"MOV EAX,0x240",
         "references":[{"to":"0x240","type":"DATA"}]},
        {"address":"0x238","bytes":"C3","mnemonic":"RET","text":"RET"}]}
     ]}`);

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.model
  const model = () => CodeModel.withModuleBytes(artifact(), teModule());

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.testFunctionsAreFoundByEntryAndByName
  it("finds functions by entry and by name", () => {
    const m = model();
    expect(m.functionAt(address(0x230))).toBe(1);
    expect(m.functionAt(address(0x231))).toBeUndefined();
    expect(m.functionNamed("entry")).toBe(1);
    expect(m.functionNamed("0x220")).toBe(0);
    expect(m.linesOfFunction(1).map((line) => line.global)).toEqual([3, 4]);
    expect(m.name(address(0x230))).toBe("entry");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.testSearchMatchesNamesSignaturesAndInstructions
  it("matches names, signatures and instructions in a search", () => {
    const m = model();
    expect(m.functionsMatching("")).toEqual([0, 1]);
    expect(m.functionsMatching("nop")).toEqual([0]);
    expect(m.functionsMatching("VOID")).toEqual([0]);
    expect(m.functionsMatching("ret")).toEqual([1]);
    expect(m.functionsMatching("nothing")).toEqual([]);
  });

  // The TE header strips 0x1B8 bytes and keeps 40, so RVA 0x220 is module offset 0x68.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.testALineIsFoundByTheBytesItCovers
  it("finds a line by the bytes it covers", () => {
    const m = model();
    const at = (start: number, end: number) => m.lineForModuleRange({ start, end });
    expect(m.moduleRangeOfLine(0)).toEqual({ start: 0x68, end: 0x6a });
    expect(at(0x68, 0x68)).toBe(0);
    expect(at(0x69, 0x69), "inside the JZ").toBe(0);
    expect(at(0x6a, 0x6b)).toBe(1);
    expect(at(0x6c, 0x70)).toBe(2);
    expect(at(0x7a, 0x7a), "inside the MOV").toBe(3);
    expect(at(0x7e, 0x7e), "in the gap after it, the nearest one before").toBe(3);
    expect(at(0x7e, 0x82), "a range from the gap reaches the RET").toBe(4);
    expect(at(0x90, 0x90)).toBe(4);
    expect(at(0x10, 0x10), "before the code").toBeUndefined();
    expect(m.moduleRangeOfFunction(0)).toEqual({ start: 0x68, end: 0x70 });
  });

  // A function whose code is not read yet is placed by the size the index gives it, as its whole
  // artifact places it: the size comes before the lines.
  // @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeModel.swift#CodeModel.moduleRange
  it("places a function whose code is not read by its size", () => {
    const skeleton = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 5,
        program: { image_base: "0x0", language: "x86:LE:32:default" },
        functions: [
          { entry: "0x220", name: "FUN_00000220", size: 8, fingerprint: "0" },
          { entry: "0x230", name: "entry", fingerprint: "1" },
        ],
      })
    );
    const m = CodeModel.withModuleBytes(skeleton, teModule());
    expect(m.isPending(0)).toBe(true);
    expect(m.moduleRangeOfFunction(0)).toEqual({ start: 0x68, end: 0x70 });
    expect(m.moduleRangeOfFunction(1), "no size and no code: no place").toBeUndefined();
  });

  // A jump's target is written as the module offset the listing's first column shows; an
  // immediate that is not a reference stays as it was.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.testTargetsAreWrittenAsModuleOffsets
  it("writes targets as module offsets", () => {
    const m = model();
    const lines = m.lines;
    const instruction = (index: number) => {
      const found = lines[index]?.instruction;
      if (found === undefined) throw new Error(`no line ${index}`);
      return found;
    };
    expect(m.displayText(instruction(0))).toBe("JZ 0x6B");
    expect(m.displayText(instruction(2))).toBe("CALL 0x78");
    expect(m.displayText(instruction(1))).toBe("NOP");
    expect(m.displayAddress(address(0x220))).toBe("0x68");
    expect(
      m.displayAddress(address(0x9000)),
      "an address with no bytes keeps Ghidra's spelling"
    ).toBe("0x9000");

    const unmapped = CodeModel.withModuleBytes(artifact(), undefined);
    expect(unmapped.displayText(instruction(0))).toBe("JZ 0x00000223");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.testUsesNameTheInstructionsThatReferToAnAddress
  it("names the instructions that refer to an address as its uses", () => {
    const m = model();
    expect(m.uses(address(0x230)).map((use) => use.from)).toEqual([address(0x223)]);
    expect(m.uses(address(0x240)).map((use) => use.function)).toEqual([1]);
    expect(m.uses(address(0x240))[0]?.type).toBe("DATA");
    expect(m.uses(address(0x222))).toEqual([]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.testAWideStringCoversTwoBytesACharacter
  it("covers two bytes a character for a wide string", () => {
    const m = model();
    const entry = m.artifact.strings[0];
    if (entry === undefined) throw new Error("no string");
    expect(isWideString(entry)).toBe(true);
    expect(m.moduleRangeOfString(entry), "two characters and the terminator").toEqual({
      start: 0x88,
      end: 0x8e,
    });
  });
});

describe("a place in code", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeLocationTests.testALocationIsFoundAsAFunctionAndAnInstruction
  it("is found as a function and an instruction", () => {
    const artifact = CodeArtifact.fromData(`
    {"script_version":4,"functions":[
      {"entry":"0x10","name":"a","instructions":[{"address":"0x10","text":"NOP"},{"address":"0x11","text":"RET"}]},
      {"entry":"0x20","name":"b","instructions":[{"address":"0x20","text":"RET"}]}]}`);
    expect(artifactIndices(artifact, { function: address(0x20) }).function).toBe(1);
    expect(artifactIndices(artifact, { function: address(0x20) }).line).toBeUndefined();
    const instruction = artifactIndices(artifact, { address: address(0x11) });
    expect(instruction.function, "the function holding the instruction").toBe(0);
    expect(instruction.line).toBe(1);
    expect(
      artifactIndices(artifact, { function: address(0x20), address: address(0x20) }).line
    ).toBe(2);
    expect(artifactIndices(artifact, { address: address(0x99) }).function).toBeUndefined();
    expect(artifactFunctionNamed(artifact, "b")?.entry).toEqual(address(0x20));
    expect(artifactFunctionNamed(artifact, "0x10")?.name).toBe("a");
    expect(functionContaining(artifact, address(0x11))?.name).toBe("a");
    expect(placeText(artifact, address(0x20)), "an entry: the name and the address").toBe(
      "b (0x20)"
    );
    expect(placeText(artifact, address(0x11)), "inside: the offset from the entry").toBe(
      "a + 0x1 (0x11)"
    );
  });
});

// A model made from a cut artifact's index and given its functions' code as they are read reads
// as one made from the whole artifact.
describe("a model read function by function", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelLoadingTests.swift#CodeModelLoadingTests.function
  const fn = (entry: number, name: string, target: number | undefined) => {
    const call: Record<string, unknown> = {
      address: `0x${entry.toString(16)}`,
      bytes: "E8",
      mnemonic: "CALL",
      text: "CALL",
    };
    if (target !== undefined) {
      call.references = [{ to: `0x${target.toString(16)}`, type: "UNCONDITIONAL_CALL" }];
    }
    return {
      entry: `0x${entry.toString(16)}`,
      name,
      signature: `void ${name}(void)`,
      size: 6,
      c: `void ${name}(void) { /* ${name.repeat(40)} */ }`,
      instructions: [
        call,
        { address: `0x${(entry + 5).toString(16)}`, bytes: "C3", mnemonic: "RET", text: "RET" },
      ],
    };
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelLoadingTests.swift#CodeModelLoadingTests.stored
  // @upstream-differs the index is made here in the shape the store's `skeleton(of:)` gives it —
  // each function's name, signature, size and fingerprint, and no code — and a function's code is
  // the whole artifact's: the store that cuts and reads them comes with the mirror (G136)
  const stored = (): { skeleton: CodeArtifactType; whole: CodeArtifactType } => {
    const whole = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 9,
        program: { image_base: "0x0" },
        functions: [
          fn(0x100, "Alpha", 0x300),
          fn(0x200, "Beta", 0x300),
          fn(0x300, "Gamma", undefined),
        ],
      })
    );
    const skeleton = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 9,
        program: { image_base: "0x0" },
        functions: whole.functions.map((each) => ({
          entry: each.entry.description,
          name: each.name,
          signature: each.signature,
          size: each.size,
          fingerprint: CodeFunction.readingFingerprint(each),
        })),
      })
    );
    return { skeleton, whole };
  };
  const functionsOf = (whole: CodeArtifactType, entries: CodeAddress[] | undefined) =>
    whole.functions.filter(
      (each) => entries === undefined || entries.some((entry) => entry.equals(each.entry))
    );

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelLoadingTests.swift#CodeModelLoadingTests.testAnIndexHoldsNamesAndNoCode
  it("holds names and no code in an index", () => {
    const { skeleton, whole } = stored();
    expect(skeleton.functions.map((each) => each.name)).toEqual(
      whole.functions.map((each) => each.name)
    );
    expect(
      skeleton.functions.every(
        (each) =>
          CodeFunction.codeIsPending(each) && each.c === undefined && each.instructions.length === 0
      )
    ).toBe(true);
    expect(skeleton.functions.map(CodeFunction.readingFingerprint)).toEqual(
      whole.functions.map(CodeFunction.readingFingerprint)
    );

    const model = CodeModel.withModuleBytes(skeleton, new Uint8Array());
    expect([...model.pendingFunctions]).toEqual([0, 1, 2]);
    expect(model.lines.length).toBe(0);
    expect(model.pendingFunction(address(0x205))).toBe(1);
    expect(model.pendingFunction(address(0x206))).toBeUndefined();
    expect(model.functionAt(address(0x200))).toBe(1);
    expect(functionContaining(skeleton, address(0x205))?.name).toBe("Beta");
    expect(functionContaining(skeleton, address(0x206))).toBeUndefined();
  });

  // The order they are read in leaves the places already handed out alone, and what the model
  // says in the end is what the whole one says.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelLoadingTests.swift#CodeModelLoadingTests.testFunctionsReadInAnyOrderEndAsTheWhole
  it("ends as the whole, whatever order its functions are read in", () => {
    const { skeleton, whole } = stored();
    const model = CodeModel.withModuleBytes(skeleton, new Uint8Array());

    model.load(functionsOf(whole, [address(0x300)]));
    expect([...model.pendingFunctions]).toEqual([0, 1]);
    const gammaLine = model.lineAt(address(0x300));
    if (gammaLine === undefined) throw new Error("Gamma not read");
    expect(model.lines[gammaLine]?.function).toBe(2);
    expect(model.functions[2]?.c).toBeDefined();
    expect(model.functions[1]?.c).toBeUndefined();
    expect(model.uses(address(0x300)).length, "the callers are not read yet").toBe(0);

    model.load(functionsOf(whole, undefined));
    expect(model.pendingFunctions.size).toBe(0);
    expect(model.lineAt(address(0x300)), "a line keeps its place").toBe(gammaLine);
    expect(model.lines[gammaLine]?.instruction.address).toEqual(address(0x300));

    const reference = CodeModel.withModuleBytes(whole, new Uint8Array());
    expect(model.functions.map((each) => each.c)).toEqual(
      reference.functions.map((each) => each.c)
    );
    expect(model.functions.map(CodeFunction.readingFingerprint)).toEqual(
      reference.functions.map(CodeFunction.readingFingerprint)
    );
    expect(model.uses(address(0x300)).map((use) => use.from)).toEqual(
      reference.uses(address(0x300)).map((use) => use.from)
    );
    const addresses = (m: CodeModel) =>
      new Set(m.lines.map((line) => line.instruction.address.value));
    expect(addresses(model)).toEqual(addresses(reference));
  });

  // An artifact kept whole, or written before the index, is not pending.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelLoadingTests.swift#CodeModelLoadingTests.testAWholeArtifactHasNothingPending
  // @upstream-differs only the model's half: that the store finds no index in what is not an
  // artifact is the store's, and comes with the mirror (G136)
  it("has nothing pending for a whole artifact", () => {
    const { whole } = stored();
    expect(CodeModel.withModuleBytes(whole, new Uint8Array()).pendingFunctions.size).toBe(0);
  });
});

// A real store's artifacts, cut into parts: each opens from its index and ends as the whole. Set
// `PARTS_MIGRATED` to a store's folder to run it.
// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelLoadingTests.swift#CodeModelLoadingRealStoreTests
describe("a real store's artifacts read function by function", () => {
  const path = environment("PARTS_MIGRATED");
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelLoadingTests.swift#CodeModelLoadingRealStoreTests.testRealArtifactsOpenFastAndEndAsTheWhole
  it.skipIf(path === undefined)(
    "open fast and end as the whole",
    async () => {
      const store = await ContentStore.open(await diskStoreFiles(), slashedPath(path ?? ""), {
        create: false,
      });
      let checked = 0;
      let functions = 0;
      let slowestOpen = 0;
      let slowestWhole = 0;
      for (const manifest of await store.analyses()) {
        const digest = manifest.artifact.sha256;
        const begun = milliseconds();
        const skeleton = await store.skeleton(digest);
        if (skeleton === undefined) continue;
        const model = CodeModel.withModuleBytes(skeleton, new Uint8Array());
        slowestOpen = Math.max(slowestOpen, milliseconds() - begun);
        const begunWhole = milliseconds();
        const whole = await store.artifact(manifest);
        const reference = CodeModel.withModuleBytes(whole, new Uint8Array());
        slowestWhole = Math.max(slowestWhole, milliseconds() - begunWhole);
        expect(skeleton.functions.map(CodeFunction.readingFingerprint), digest.hex).toEqual(
          whole.functions.map(CodeFunction.readingFingerprint)
        );
        const middle = Math.floor(skeleton.functions.length / 2);
        const entry = skeleton.functions[middle]?.entry;
        if (entry !== undefined) {
          model.load(await store.functions(new Set([entry.value]), digest));
          expect(model.functions[middle]?.c, digest.hex).toBe(whole.functions[middle]?.c);
        }
        model.load(await store.functions(undefined, digest));
        expect(model.pendingFunctions.size, digest.hex).toBe(0);
        expect(
          model.functions.map((each) => each.c),
          digest.hex
        ).toEqual(whole.functions.map((each) => each.c));
        const addresses = (m: CodeModel) =>
          new Set(m.lines.map((line) => line.instruction.address.value));
        expect(addresses(model), digest.hex).toEqual(addresses(reference));
        checked += 1;
        functions += whole.functions.length;
      }
      print(
        `real store: ${checked} artifacts, ${functions} functions; slowest index open ${slowestOpen / 1000} s, slowest whole ${slowestWhole / 1000} s`
      );
      expect(checked).toBeGreaterThan(0);
    },
    600_000
  );
});

describe("what is a use of memory", () => {
  // Issue f441e71e: a register and a stack slot are no memory address, but what is stored keeps
  // them.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeModelTests.swift#CodeModelTests.testARegisterOrAStackSlotIsNoUseOfMemory
  it("leaves a register or a stack slot out of the uses, and keeps what is stored", () => {
    const model = (language: string, rows: string) =>
      new CodeModel(
        CodeArtifact.fromData(`
        {"script_version":3,"program":{"image_base":"0x0","language":"${language}"},
         "functions":[{"entry":"0x400","name":"F","instructions":[${rows}]}]}`),
        undefined
      );
    const uses = (m: CodeModel, at: bigint) =>
      m.uses(new CodeAddress(at)).map((use) => Number(use.from.value));
    const x86 = model(
      "x86:LE:64:default",
      `
      {"address":"0x400","mnemonic":"MOV","text":"MOV ECX,0x8","references":[{"to":"0x8","type":"WRITE"}]},
      {"address":"0x405","mnemonic":"LEA","text":"LEA RCX,[RBP + -0x14]","references":[{"to":"0xFFFFFFFFFFFFFFEC","type":"DATA"}]},
      {"address":"0x409","mnemonic":"MOV","text":"MOV EAX,dword ptr [0x0000003c]","references":[{"to":"0x3C","type":"READ"},{"to":"0x0","type":"WRITE"}]},
      {"address":"0x410","mnemonic":"MOV","text":"MOV EAX,dword ptr [0x2740]","references":[{"to":"0x2740","type":"READ"}]},
      {"address":"0x412","mnemonic":"MOVSXD","text":"MOVSXD RCX,dword ptr [RAX + 0x3c]","references":[{"to":"0x3C","type":"READ"},{"to":"0x8","type":"WRITE"}]},
      {"address":"0x414","mnemonic":"MOV","text":"MOV AH,0x2","references":[{"to":"0x1","type":"WRITE"}]},
      {"address":"0x416","mnemonic":"CALL","text":"CALL 0x00000080","references":[{"to":"0x80","type":"UNCONDITIONAL_CALL"},{"to":"0x0","type":"WRITE"}]},
      {"address":"0x418","mnemonic":"MOV","text":"MOV EAX,dword ptr [0x00000018]","references":[{"to":"0x18","type":"READ"}]}`
    );
    expect(uses(x86, 0x8n)).toEqual([]);
    expect(uses(x86, 0x0n)).toEqual([]);
    expect(uses(x86, 0xffff_ffff_ffff_ffecn)).toEqual([]);
    expect(uses(x86, 0x3cn), "no register starts there").toEqual([0x409, 0x412]);
    expect(uses(x86, 0x1n), "AH").toEqual([]);
    expect(uses(x86, 0x18n), "a register's offset, but the instruction names the address").toEqual([
      0x418,
    ]);
    expect(uses(x86, 0x2740n)).toEqual([0x410]);
    expect(uses(x86, 0x80n), "a call goes where it goes").toEqual([0x416]);
    expect(x86.lines[0]?.instruction.references.length, "what is stored is kept").toBe(1);

    const nds32 = model(
      "NDS32:LE:32:default",
      `
      {"address":"0x400","mnemonic":"movi","text":"movi a1,0x2000","references":[{"to":"0x4","type":"WRITE"}]},
      {"address":"0x404","mnemonic":"mfsr","text":"mfsr a2,0x00a9","references":[{"to":"0x2A4","type":"READ"}]},
      {"address":"0x406","mnemonic":"sbi","text":"sbi a0,[a1 + 0x8d]","references":[{"to":"0x8D","type":"WRITE"}]},
      {"address":"0x408","mnemonic":"sbi","text":"sbi a0,[a5 + 0x324]","references":[{"to":"0x80324","type":"WRITE"}]}`
    );
    expect(uses(nds32, 0x4n)).toEqual([]);
    expect(uses(nds32, 0x2a4n)).toEqual([]);
    expect(uses(nds32, 0x8dn), "an EC's flash begins at 0").toEqual([0x406]);
    expect(uses(nds32, 0x80324n)).toEqual([0x408]);

    const i8051 = model(
      "8051:BE:16:default",
      `{"address":"0x400","mnemonic":"MOV","text":"MOV A,0x20","references":[{"to":"0x20","type":"READ"}]}`
    );
    expect(uses(i8051, 0x20n), "an 8051's low addresses are its RAM").toEqual([0x400]);
  });
});
