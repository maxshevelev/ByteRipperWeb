import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeAddress, CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import {
  type CodeLink,
  type CodeToken,
  cTokens,
  listingRow,
  signatureTokens,
} from "@/core/codeAnalysis/codeSyntax";

/**
 * The tokens a line of code is coloured and followed by: a call is a link to its function whether
 * the artifact says so (v4 spans) or the lexer finds it by name (v2, v3).
 */

const address = (value: number) => new CodeAddress(BigInt(value));
const bytesAt = (value: number): CodeLink => ({ kind: "bytes", address: address(value) });

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.model
function model(version: number, spans = ""): CodeModel {
  const c = String.raw`void FUN_00000220(void)\n{\n  /* note */\n  gBS = 0;\n  entry(\"x\", DAT_00000240);\n}\n`;
  const artifact = CodeArtifact.fromData(String.raw`
    {"script_version":${version},"program":{"image_base":"0x0"},
     "symbols":[{"address":"0x240","name":"gBS","type":"EFI_BOOT_SERVICES *","source":"ANALYSIS",
                 "reason":"written from a EFI_BOOT_SERVICES* value"}],
     "functions":[
      {"entry":"0x220","name":"FUN_00000220","name_source":"DEFAULT","c":"${c}"${spans},
       "instructions":[
        {"address":"0x220","bytes":"E8 00 00 00 00","mnemonic":"CALL","text":"CALL 0x00000230",
         "references":[{"to":"0x230","type":"UNCONDITIONAL_CALL"}]},
        {"address":"0x225","bytes":"74 01","mnemonic":"JZ","text":"JZ 0x00000220",
         "references":[{"to":"0x220","type":"CONDITIONAL_JUMP"}]},
        {"address":"0x227","bytes":"8B 05 00 00 00 00","mnemonic":"MOV","text":"MOV EAX,dword ptr [0x00000240]",
         "references":[{"to":"0x240","type":"READ"}]}]},
      {"entry":"0x230","name":"entry","name_source":"ANALYSIS","name_reason":"the entry point",
       "c":"void entry(void)\n{\n  return;\n}\n",
       "instructions":[{"address":"0x230","bytes":"C3","mnemonic":"RET","text":"RET"}]}]}`);
  return CodeModel.withModuleBytes(artifact, teModule());
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.text
function text(m: CodeModel, token: CodeToken): string {
  const c = m.functions[0]?.c ?? "";
  return c.slice(token.start, token.start + token.length);
}

describe("the tokens of code", () => {
  // A signature has no spans of its own: a type the review named takes its kind from the
  // function's C, and the function's name is no link.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.testASignatureIsColouredAsTheFunctionsCCallsIt
  it("colours a signature as the function's C calls it", () => {
    const c = "EFI_STATUS Setup(UINT32 Count)\n{\n}\n";
    const spans = [
      ["EFI_STATUS", "type"],
      ["UINT32", "type"],
      ["Count", "parameter"],
    ].map(([word = "", kind]) => [c.indexOf(word), word.length, kind]);
    const signature = "EFI_STATUS Setup(UINT32 Count, void *Base)";
    const artifact = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 5,
        program: { image_base: "0x0" },
        functions: [
          {
            entry: "0x0",
            name: "Setup",
            signature,
            c,
            c_spans: spans,
            instructions: [{ address: "0x0", bytes: "C3", mnemonic: "RET", text: "RET" }],
          },
        ],
      })
    );
    const m = CodeModel.withModuleBytes(artifact, teModule());
    const tokens = signatureTokens(m, 0);
    expect(tokens.map((each) => signature.slice(each.start, each.start + each.length))).toEqual([
      "EFI_STATUS",
      "Setup",
      "UINT32",
      "Count",
      "void",
    ]);
    expect(tokens.map((each) => each.kind)).toEqual([
      "type",
      "function",
      "type",
      "parameter",
      "type",
    ]);
    expect(tokens.every((each) => each.link === undefined)).toBe(true);
    expect(signatureTokens(m, 1)).toEqual([]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.testTheLexerLinksCallsAndGhidraAddresses
  it("links calls and Ghidra's addresses in the lexer", () => {
    const m = model(3);
    const tokens = cTokens(m, 0);
    const token = (word: string) => tokens.find((each) => text(m, each) === word);
    expect(token("void")?.kind).toBe("type");
    expect(token("/* note */")?.kind).toBe("comment");
    expect(token('"x"')?.kind).toBe("string");
    expect(token("0")?.kind).toBe("constant");
    expect(token("entry")?.link, "a call by name leads to its function").toEqual({
      kind: "function",
      index: 1,
    });
    expect(token("FUN_00000220")?.link).toEqual({ kind: "function", index: 0 });
    expect(token("DAT_00000240")?.link, "Ghidra's address spelling leads to the bytes").toEqual(
      bytesAt(0x240)
    );
  });

  // A v4 artifact's spans say what each token is; the lexer is not asked.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.testSpansDecideWhenTheArtifactHasThem
  it("takes the spans when the artifact has them", () => {
    // "gBS" starts at 41: the signature (23) and "\n{\n" (3), then "  /* note */\n" (13) and two
    // spaces.
    const m = model(
      4,
      `,"c_spans":[[41,3,"global","0x240"],[52,5,"function","0x230"],[0,4,"type"],[9,99,"local"]]`
    );
    const tokens = cTokens(m, 0);
    expect(
      tokens.map((each) => each.kind),
      "a span past the end of the text is dropped"
    ).toEqual(["global", "function", "type"]);
    const [first, second] = tokens;
    if (first === undefined || second === undefined) throw new Error("no tokens");
    expect(text(m, first)).toBe("gBS");
    expect(first.link).toEqual(bytesAt(0x240));
    expect(second.link).toEqual({ kind: "function", index: 1 });
    expect(m.artifact.symbols[0]?.name).toBe("gBS");
    const [fn0, fn1] = m.functions;
    if (fn0 === undefined || fn1 === undefined) throw new Error("no functions");
    expect(CodeFunction.hasPlaceholderName(fn0)).toBe(true);
    expect(fn1.nameReason).toBe("the entry point");
    expect(CodeFunction.hasPlaceholderName(fn1)).toBe(false);
  });

  // A listing row's targets are links: a call to its function, a jump to its instruction, a read
  // to its bytes.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.testAListingRowLinksItsTargets
  it("links a listing row's targets", () => {
    const m = model(3);
    const targets = (line: number) => {
      const row = listingRow(m, line);
      return row.tokens
        .filter((each) => each.link !== undefined)
        .map((each) => [row.text.slice(each.start, each.start + each.length), each.link] as const);
    };
    expect(targets(0).map(([shown]) => shown)).toEqual(["0x78"]);
    expect(targets(0)[0]?.[1]).toEqual({ kind: "function", index: 1 });
    expect(targets(1)[0]?.[1], "a jump to an entry leads to the function").toEqual({
      kind: "function",
      index: 0,
    });
    expect(targets(2)[0]?.[1]).toEqual(bytesAt(0x240));
    const row = listingRow(m, 0);
    expect(row.text.startsWith("0x68")).toBe(true);
    const mnemonic = row.tokens.find((each) => each.kind === "mnemonic");
    expect(mnemonic && row.text.slice(mnemonic.start, mnemonic.start + mnemonic.length)).toBe(
      "CALL"
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.testAJumpInsideAFunctionLeadsToTheInstruction
  it("leads a jump inside a function to the instruction", () => {
    const m = model(3);
    expect(m.link(address(0x225))).toEqual({ kind: "line", index: 1 });
    expect(m.link(address(0x230))).toEqual({ kind: "function", index: 1 });
    expect(m.link(address(0x9000)), "outside the module").toBeUndefined();
  });

  // A `goto` leads to its label, whatever the label is called: Ghidra's `LAB_` spelling or a name
  // the review gave it. The decompiler marks no label, so they are read off the text; one in a
  // comment is not one, and `default:` is a keyword.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeSyntaxTests.swift#CodeSyntaxTests.testAGotoLeadsToItsLabelByName
  it("leads a goto to its label by name", () => {
    const c =
      "void F(int x)\n{\n  /* goto Skip; */\n  if (x) goto LAB_00000225;\n  goto Done;\n" +
      "  switch (x) {\n  default:\n    break;\n  }\nLAB_00000225:\n  x = 1;\nDone:\n  return;\n}\n";
    const comment = "/* goto Skip; */";
    const artifact = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 5,
        program: { image_base: "0x0" },
        functions: [
          {
            entry: "0x220",
            name: "F",
            c,
            c_spans: [[c.indexOf(comment), comment.length, "comment"]],
            instructions: [{ address: "0x220", bytes: "90", mnemonic: "NOP", text: "NOP" }],
          },
        ],
      })
    );
    const m = CodeModel.withModuleBytes(artifact, undefined);
    const labels = cTokens(m, 0).filter((each) => each.kind === "label");
    const shown = labels.map((each) => [c.slice(each.start, each.start + each.length), each.link]);
    expect(
      shown.map(([name]) => name),
      "two gotos and two definitions, in reading order"
    ).toEqual(["LAB_00000225", "Done", "LAB_00000225", "Done"]);
    expect(
      shown.map(([, link]) => link),
      "a goto links to its label; the definition links nowhere"
    ).toEqual([
      { kind: "label", name: "LAB_00000225" },
      { kind: "label", name: "Done" },
      undefined,
      undefined,
    ]);
  });
});
