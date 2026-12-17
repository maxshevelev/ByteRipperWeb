import { describe, expect, it } from "vitest";
import { type CField, CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import {
  type CodeExplanation,
  cSlice,
  CodeExplanation as Explanation,
  explanationOfC,
  explanationOfConstant,
  explanationOfField,
  fieldAtC,
  numberText,
} from "@/core/codeAnalysis/codeExplanation";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { type CodeToken, cTokens } from "@/core/codeAnalysis/codeSyntax";

const address = (value: number) => new CodeAddress(BigInt(value));
const modelOf = (json: unknown) =>
  new CodeModel(CodeArtifact.fromData(JSON.stringify(json)), undefined);

/**
 * What a name in the code stands for: a constant a review named, a type the C names, a field of
 * a structure — with the review's words for it.
 */
describe("an explanation", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.c
  const c =
    "void ResetEntry(SEC_SERIAL_DEVICE_INFO *Info)\n{\n  out(PCI_CONFIG_ADDRESS,Info->BaudRate);\n}\n";

  // The enum the constant belongs to, as the exporter writes it: a member a line, its value after
  // `=`, its comment after the comma.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.enumC
  const enumC =
    "enum FCH_IO_PORT {\n    PCI_CONFIG_ADDRESS = 0xCF8, // PCI configuration address port\n" +
    "    PCI_CONFIG_DATA = 0xCFC\n}";

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.model
  const model = () => {
    const at = (word: string) => c.indexOf(word);
    const structC =
      "struct SEC_SERIAL_DEVICE_INFO {\n    /* 0x00 */ UINT32 Base; // I/O base of the UART\n" +
      "    /* 0x04 */ UINT32 BaudRate; // bits per second, 115200 on this board\n} /* size 0x8 */;";
    return modelOf({
      script_version: 5,
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x100",
          name: "ResetEntry",
          c,
          c_spans: [
            [at("SEC_SERIAL_DEVICE_INFO"), 22, "type"],
            [at("PCI_CONFIG_ADDRESS"), 18, "constant"],
            [at("Info->"), 4, "parameter"],
          ],
          c_fields: [[at("BaudRate"), 8, "SEC_SERIAL_DEVICE_INFO", 4]],
          instructions: [
            { address: "0x100", bytes: "66 BA F8 0C", mnemonic: "MOV", text: "MOV DX,0xcf8" },
            { address: "0x104", bytes: "66 EF", mnemonic: "OUT", text: "OUT DX,EAX" },
            { address: "0x106", bytes: "B0 01", mnemonic: "MOV", text: "MOV AL,0x1" },
          ],
        },
      ],
      equates: [
        {
          name: "PCI_CONFIG_ADDRESS",
          value: "0xCF8",
          enum: "FCH_IO_PORT",
          comment: "PCI configuration address port. Source: PCI Local Bus Spec 3.0",
          references: [["0x100", 1]],
        },
        {
          name: "LEGACY_IO_EN",
          value: "0x1",
          enum: null,
          comment: null,
          references: [["0x106", 1]],
        },
      ],
      types: [
        {
          name: "SEC_SERIAL_DEVICE_INFO",
          path: "/ByteRipper/SEC_SERIAL_DEVICE_INFO",
          kind: "struct",
          size: 8,
          description: "The UART SEC reports through.",
          c: structC,
        },
        { name: "FCH_IO_PORT", path: "/ByteRipper/FCH_IO_PORT", kind: "enum", size: 4, c: enumC },
      ],
    });
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.token
  const token = (m: CodeModel, word: string): CodeToken => {
    const found = cTokens(m, 0).find((each) => cSlice(c, each.start, each.length) === word);
    if (found === undefined) throw new Error(`no token ${word}`);
    return found;
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testAConstantANameStandsForExplainsItself
  it("of a constant a name stands for explains it", () => {
    const m = model();
    const explained = explanationOfC(m, token(m, "PCI_CONFIG_ADDRESS"), 0);
    expect(explained?.subject).toEqual({
      kind: "constant",
      name: "PCI_CONFIG_ADDRESS",
      value: 0xcf8n,
    });
    expect(explained?.enumName).toBe("FCH_IO_PORT");
    expect(numberText(0xcf8n)).toBe("0xCF8 = 3320");
    expect(numberText(1n)).toBe("0x1");
    expect(explained?.text).toBe("PCI configuration address port. Source: PCI Local Bus Spec 3.0");
    expect(explained?.uses.length, "its usages are Show Usages'").toBe(0);
    expect(explained?.c, "the member brings its enum, so the popover can mark its line").toBe(
      enumC
    );
  });

  // The decompiler prints an enum member's name when the variable it is compared with is that
  // enum — no equate stands behind it. The member's line in the enum's C is what explains it.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testAnEnumMemberWithoutAnEquateIsExplainedByItsEnum
  it("of an enum member without an equate comes from its enum", () => {
    const load = "void Load(void)\n{\n  Status = EFI_LOAD_ERROR;\n}\n";
    const at = load.indexOf("EFI_LOAD_ERROR");
    const statusC =
      "enum EFI_STATUS {\n    EFI_SUCCESS = 0x0,\n" +
      "    EFI_LOAD_ERROR = 0x80000001, // the image was not a valid one\n    EFI_LOAD_ERROR_2 = 0x2\n}";
    const m = modelOf({
      script_version: 5,
      functions: [
        {
          entry: "0x100",
          name: "Load",
          c: load,
          c_spans: [[at, "EFI_LOAD_ERROR".length, "constant"]],
          instructions: [{ address: "0x100", bytes: "90", mnemonic: "NOP", text: "NOP" }],
        },
      ],
      equates: [],
      types: [
        { name: "EFI_STATUS", path: "/PiDxeCis.h/EFI_STATUS", kind: "enum", size: 4, c: statusC },
      ],
    });
    const found = cTokens(m, 0).find(
      (each) => cSlice(load, each.start, each.length) === "EFI_LOAD_ERROR"
    );
    const explained = found === undefined ? undefined : explanationOfC(m, found, 0);
    expect(explained?.subject).toEqual({
      kind: "constant",
      name: "EFI_LOAD_ERROR",
      value: 0x80000001n,
    });
    expect(explained?.enumName).toBe("EFI_STATUS");
    expect(explained?.text).toBe("the image was not a valid one");
    expect(explained?.c, "the enum comes along, so the popover can mark the member's line").toBe(
      statusC
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testTheListingsNumberIsTheSameName
  it("of the listing's number is the same name", () => {
    const m = model();
    expect(explanationOfConstant(m, 0xcf8n, 0)?.name).toBe("PCI_CONFIG_ADDRESS");
    expect(explanationOfConstant(m, 0xcf8n, 1), "the OUT holds no constant").toBeUndefined();
    const bare = explanationOfConstant(m, 1n, 2);
    expect(bare).toBeDefined();
    expect(bare?.enumName, "a bare name has its value and no enum").toBeUndefined();
    expect(bare?.text).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testATypeShowsItsC
  it("of a type shows its C", () => {
    const m = model();
    const explained = explanationOfC(m, token(m, "SEC_SERIAL_DEVICE_INFO"), 0);
    expect(explained?.kind).toBe("struct");
    expect(explained?.size).toBe(8);
    expect(explained?.text).toBe("The UART SEC reports through.");
    expect(explained?.c).toContain("UINT32 BaudRate;");
    expect(explanationOfC(m, token(m, "Info"), 0), "a parameter is not explained").toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testAFieldShowsItsLineAndComment
  it("of a field shows its line and comment", () => {
    const m = model();
    const at = c.indexOf("BaudRate");
    const field = fieldAtC(m, at + 3, 0);
    const explained = field === undefined ? undefined : explanationOfField(m, field, 0);
    expect(explained?.name).toBe("SEC_SERIAL_DEVICE_INFO.BaudRate");
    expect(explained?.declaration).toBe("UINT32 BaudRate");
    expect(explained?.subject).toEqual({
      kind: "field",
      type: "SEC_SERIAL_DEVICE_INFO",
      offset: 4,
    });
    expect(explained?.text).toBe("bits per second, 115200 on this board");
    expect(fieldAtC(m, at - 3, 0)).toBeUndefined();
  });

  // The decompiler's warnings for removed blocks, folded into one line, open the list of the
  // blocks, each a way to its instructions.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testTheRemovedBlocksLineListsTheBlocks
  it("of the removed blocks' line lists the blocks", () => {
    const entry =
      "void Entry(void)\n{\n  /* WARNING: Removing 2 unreachable blocks */\n  return;\n}\n";
    const warning = "/* WARNING: Removing 2 unreachable blocks */";
    const at = entry.indexOf(warning);
    const m = modelOf({
      script_version: 5,
      functions: [
        {
          entry: "0x100",
          name: "Entry",
          c: entry,
          c_spans: [[at, warning.length, "comment"]],
          c_unreachable: [at, warning.length, ["0x106", "0x102"]],
          instructions: [
            { address: "0x100", bytes: "90", mnemonic: "NOP", text: "NOP" },
            { address: "0x102", bytes: "90", mnemonic: "NOP", text: "NOP" },
            { address: "0x106", bytes: "C3", mnemonic: "RET", text: "RET" },
          ],
        },
      ],
    });
    const line = cTokens(m, 0).find((each) => each.kind === "comment");
    const explained = line === undefined ? undefined : explanationOfC(m, line, 0);
    expect(explained?.subject).toEqual({ kind: "unreachable", blocks: 2 });
    expect(
      explained?.uses.map((use) => use.address),
      "in address order"
    ).toEqual([address(0x102), address(0x106)]);
    expect(explained?.uses.map((use) => use.line)).toEqual([1, 2]);
    expect(
      explanationOfC(m, { start: 0, length: 4, kind: "comment" }, 0),
      "another comment explains nothing"
    ).toBeUndefined();
  });

  // The words for a name read first; where they come from is set apart.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testTheSourceIsSetApart
  it("sets the source apart", () => {
    const msr =
      "C001_1023, the table-walker configuration. Source of the name: Linux msr-index.h; the bits: not confirmed.";
    expect(Explanation.splitSource(msr).text).toBe("C001_1023, the table-walker configuration.");
    expect(Explanation.splitSource(msr).source).toBe(
      "Source of the name: Linux msr-index.h; the bits: not confirmed."
    );
    const port = Explanation.splitSource(
      "PCI configuration address port. Source: PCI Local Bus Spec 3.0"
    );
    expect(port.text).toBe("PCI configuration address port.");
    expect(port.source).toBe("Source: PCI Local Bus Spec 3.0");
    expect(Explanation.splitSource("bits per second, 115200 on this board").source).toBeUndefined();
    expect(
      Explanation.splitSource("The open source of the port").source,
      "a word, not a reference"
    ).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testAnArtifactWithoutThemStillReads
  it("needs nothing of an artifact without equates or types", () => {
    const artifact = CodeArtifact.fromData('{"script_version":5,"functions":[]}');
    expect(artifact.equates).toEqual([]);
    expect(artifact.types).toEqual([]);
  });

  // A call the processor model makes into one of its own named operations — x86's SIDT — is
  // explained as that instruction: no function stands behind the name, and the span carries no
  // target, so there is nowhere to go.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeExplanationTests.swift#CodeExplanationTests.testAPCodeOperationIsExplainedAsAnInstruction
  it("of a p-code operation explains it as an instruction", () => {
    const dispatcher =
      "void PeiDispatcher(void)\n{\n  InterruptDescriptorTableRegister(&Idtr);\n}\n";
    const at = dispatcher.indexOf("InterruptDescriptorTableRegister");
    const m = modelOf({
      script_version: 6,
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x100",
          name: "PeiDispatcher",
          c: dispatcher,
          c_spans: [[at, 32, "pcode"]],
          instructions: [
            { address: "0x100", bytes: "0F 01 08", mnemonic: "SIDT", text: "SIDT dword ptr [EAX]" },
          ],
        },
      ],
    });
    const found = cTokens(m, 0)[0];
    expect(found?.kind).toBe("pcode");
    expect(found?.link, "a p-code operation has nowhere to go").toBeUndefined();
    const explained = found === undefined ? undefined : explanationOfC(m, found, 0);
    expect(explained?.subject).toEqual({
      kind: "pcodeOperation",
      name: "InterruptDescriptorTableRegister",
    });
    expect(explained?.text, "the words are the panel's, not the artifact's").toBeUndefined();
  });
});

/**
 * A bit field of a chip register in the C: where its bits are, as Ghidra laid them out, the
 * register it is selected from, what this place does with it, and the GPIO pin it is.
 */
describe("a bit field's explanation", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.c
  const c =
    "void PowerOn(void)\n{\n  GPIO_GPDRB.EC_ON_3VALW = 0x0;\n  if (GPIO_GPDRB.LID_SW_N == 1) {\n    GVar1.Bits5_7 = 2;\n  }\n}\n";
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.typeC
  const typeC = [
    "struct GPDRB_NM_D562 {",
    "    /* 0x00 */ UINT8 ACIN_R : 1; // ACIN_R (GPB0), input.",
    "    /* 0x00 */ UINT8 LID_SW_N : 1; // LID_SW_N (GPB1), input: 0 = lid closed, 1 = lid open.",
    "    /* 0x00 */ UINT8 Bit2 : 1;",
    "    /* 0x00 */ UINT8 Bit3 : 1;",
    "    /* 0x00 */ UINT8 EC_ON_3VALW : 1; // EC_ON_3VALW (GPB4), output: 0 = +3VALW rail off, 1 = +3VALW rail on.",
    "    /* 0x00 */ UINT8 Bits5_7 : 3;",
    "} /* size 0x1 */;",
  ].join("\n");
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.symbols
  const gpdrb = { address: "0xF01602", name: "GPIO_GPDRB", type: "GPDRB_NM_D562" };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.model
  const model = (type = typeC, symbols: unknown[] = [gpdrb]) => {
    const at = (word: string, nth = 0) => {
      let found = -1;
      for (let index = 0; index <= nth; index++) found = c.indexOf(word, found + 1);
      return found;
    };
    return modelOf({
      script_version: 12,
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x100",
          name: "PowerOn",
          c,
          c_spans: [
            [at("GPIO_GPDRB"), 10, "global", "0xF01602"],
            [at("GPIO_GPDRB", 1), 10, "global", "0xF01602"],
            [at("GVar1"), 5, "local"],
          ],
          c_fields: [
            [at("EC_ON_3VALW"), 11, "GPDRB_NM_D562", 0, 0, 4, 1],
            [at("LID_SW_N"), 8, "GPDRB_NM_D562", 0, 0, 1, 1],
            [at("Bits5_7"), 7, "GPDRB_NM_D562", 0, 0, 5, 3],
          ],
          instructions: [{ address: "0x100", bytes: "90", mnemonic: "NOP", text: "NOP" }],
        },
      ],
      symbols,
      types: [
        {
          name: "GPDRB_NM_D562",
          path: "/ByteRipper/GPDRB_NM_D562",
          kind: "struct",
          size: 1,
          c: type,
        },
      ],
    });
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.explained
  const explained = (word: string, m = model()): CodeExplanation => {
    const field = fieldAtC(m, c.indexOf(word), 0);
    const found = field === undefined ? undefined : explanationOfField(m, field, 0);
    if (found === undefined) throw new Error(`no explanation of ${word}`);
    return found;
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.testAWriteSaysItsBitRegisterValueAndPin
  it("of a write says its bit, register, value and pin", () => {
    const field = explained("EC_ON_3VALW");
    expect(field.name).toBe("GPDRB_NM_D562.EC_ON_3VALW");
    expect(field.bits).toEqual({ storage: 0, first: 4, count: 1 });
    expect(field.register?.name).toBe("GPIO_GPDRB");
    expect(field.register?.address).toEqual(address(0xf01602));
    expect(field.access).toEqual({ kind: "write", value: 0n, meaning: "+3VALW rail off" });
    expect(field.pin).toBe("GPB4");
    expect(field.text).toBe("EC_ON_3VALW (GPB4), output: 0 = +3VALW rail off, 1 = +3VALW rail on.");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.testAOneByteTypeWithoutOffsetMarksReadsTheSame
  it("of a one-byte type without offset marks reads the same", () => {
    // Exporter 13 writes a one-byte type's fields without `/* 0x00 */`.
    const field = explained("EC_ON_3VALW", model(typeC.replaceAll("/* 0x00 */ ", "")));
    expect(field.access).toEqual({ kind: "write", value: 0n, meaning: "+3VALW rail off" });
    expect(field.text).toBe("EC_ON_3VALW (GPB4), output: 0 = +3VALW rail off, 1 = +3VALW rail on.");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.testAComparisonSaysTheValueItComparesWith
  it("of a comparison says the value it compares with", () => {
    const field = explained("LID_SW_N");
    expect(field.access).toEqual({ kind: "compare", value: 1n, meaning: "lid open" });
    expect(field.pin).toBe("GPB1");
  });

  // A field read through a local is a copy of the one global of its type; a wide field is no
  // pin, and a value its comment does not name has no meaning.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.testAFieldOfALocalIsACopyOfTheRegister
  it("of a field of a local is a copy of the register", () => {
    const field = explained("Bits5_7");
    expect(field.bits).toEqual({ storage: 0, first: 5, count: 3 });
    expect(field.register?.name).toBe("GPIO_GPDRB");
    expect(field.registerIsCopy).toBe(true);
    expect(field.pin).toBeUndefined();
    expect(field.access).toEqual({ kind: "write", value: 2n, meaning: undefined });
    expect(explained("EC_ON_3VALW").registerIsCopy).toBe(false);
  });

  // Two globals of the type: the copy is of neither.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.testATypeTwoGlobalsHaveNamesNoCopy
  it("names no copy of a type two globals have", () => {
    const two = model(typeC, [
      gpdrb,
      { address: "0xF01603", name: "GPIO_GPDRC", type: "GPDRB_NM_D562" },
    ]);
    expect(explained("Bits5_7", two).register).toBeUndefined();
  });

  // An older exporter's entry has no bits: the field reads as before.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeBitFieldExplanationTests.swift#CodeBitFieldExplanationTests.testAnOlderFieldHasNoBits
  // @upstream-differs read through an artifact: the field's decoder is the artifact's own here
  it("of an older field has no bits", () => {
    const artifact = CodeArtifact.fromData(
      '{"script_version":12,"functions":[{"entry":"0x0","name":"F","c":"abc T.x","c_fields":[[3, 4, "T", 8]]}]}'
    );
    const fields: CField[] = artifact.functions[0]?.cFields ?? [];
    expect(fields[0]?.bits).toBeUndefined();
    expect(fields[0]?.offset).toBe(8);
  });
});
