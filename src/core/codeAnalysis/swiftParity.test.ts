import { describe, expect, it } from "vitest";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeTypeUses, typeUses } from "@/core/codeAnalysis/codeArtifactTypeUses";
import { fieldLine } from "@/core/codeAnalysis/codeExplanation";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import { withLabels } from "@/core/codeAnalysis/codeSyntax";
import { CodeUsages } from "@/core/codeAnalysis/codeUsages";
import { ECFlashDataDecoder } from "@/core/codeAnalysis/ecFlashDataDecoder";
import { FieldDisplay } from "@/core/codeAnalysis/fieldDisplay";
import { DecodingError, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import {
  AnalysisManifest,
  AnalysisRecipe,
  BundleInfo,
  ModuleIdentity,
  ModuleOrigin,
  ReviewRevision,
  SHA256Digest,
  SourceIdentity,
} from "@/core/codeAnalysis/models";
import { ModuleInterfaces } from "@/core/codeAnalysis/moduleInterfaces";
import { ModuleRecords, RecordValue } from "@/core/codeAnalysis/moduleRecords";
import { ModuleSummary } from "@/core/codeAnalysis/moduleSummary";
import {
  compareStrings,
  isLetter,
  isNumber,
  splitAtWhitespace,
  splitKeepingEmpty,
  splitOmittingEmpty,
  swiftDoubleDescription,
  trimWhitespaces,
  trimWhitespacesAndNewlines,
} from "@/core/codeAnalysis/swiftStrings";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * Where JavaScript's own reading of text and JSON differs from Foundation's, the ports read as the
 * Swift does. Every expectation here was taken from the Swift itself (macOS, Swift 6.4).
 */

const BOM = Uint8Array.of(0xef, 0xbb, 0xbf);
const join = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const utf16le = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length * 2);
  for (let index = 0; index < text.length; index++) {
    out[index * 2] = text.charCodeAt(index) & 0xff;
    out[index * 2 + 1] = text.charCodeAt(index) >> 8;
  }
  return out;
};

const artifact = JSON.stringify({
  script_version: 2,
  program: { name: "M", language: "x86:LE:32:default", image_base: "0x1000" },
  functions: [],
});

describe("a JSON document, read as Foundation reads it", () => {
  // @web-only `JSON.parse` refuses a byte-order mark, which `JSONDecoder` reads past
  it("reads past a UTF-8 byte-order mark", () => {
    expect(CodeArtifact.fromData(join(BOM, encodeUtf8(artifact))).program?.name).toBe("M");
    const review = encodeUtf8(
      JSON.stringify({
        origin: { category: "vendor", confidence: "inferred" },
        interfaces: { installs: [] },
        records: { irq_map: { status: "complete", rows: [] } },
      })
    );
    expect(ModuleOrigin.of(join(BOM, review))?.category).toBe("vendor");
    expect(ModuleInterfaces.of(join(BOM, review))?.installs).toEqual([]);
    expect(ModuleRecords.of(join(BOM, review)).get("irq_map")?.status).toBe("complete");
    // One mark, not two.
    expect(() => CodeArtifact.fromData(join(BOM, BOM, encodeUtf8(artifact)))).toThrow(
      DecodingError
    );
  });

  // @web-only a lenient decoder reads a malformed byte as U+FFFD, which Foundation refuses
  it("refuses bytes that are not UTF-8", () => {
    const text = encodeUtf8(artifact.replace('"M"', '"M\u0001"'));
    const bad = text.map((byte) => (byte === 0x01 ? 0xff : byte));
    expect(() => CodeArtifact.fromData(bad)).toThrow(DecodingError);
    expect(
      ModuleRecords.of(
        join(
          encodeUtf8('{"records":{"x":{"status":"complete","note":"'),
          Uint8Array.of(0xc3),
          encodeUtf8('"}}}')
        )
      ).records.size
    ).toBe(0);
  });

  // @web-only `JSON.parse` keeps half of a surrogate pair, which no Swift string holds
  it("refuses an escape that spells half of a surrogate pair", () => {
    expect(() => CodeArtifact.fromData(artifact.replace('"M"', '"\\ud800"'))).toThrow(
      DecodingError
    );
    expect(() => readJSON('{"\\udc00":1}')).toThrow(DecodingError);
    expect(readJSON('{"a":"\\ud83d\\ude00"}')).toEqual({ a: "\u{1F600}" });
  });

  // @web-only `JSON.parse` reads 1e400 as Infinity; Foundation refuses it
  it("refuses a number past a double's range", () => {
    expect(() => readJSON('{"a":1e400}')).toThrow(DecodingError);
  });

  // @web-only Foundation tells UTF-16 from UTF-8 by the zero bytes; `JSON.parse` takes text
  it("reads UTF-16, with or without its mark", () => {
    expect(CodeArtifact.fromData(utf16le(artifact)).program?.name).toBe("M");
    expect(
      CodeArtifact.fromData(join(Uint8Array.of(0xff, 0xfe), utf16le(artifact))).program?.name
    ).toBe("M");
  });
});

describe("numbers, as NSNumber keeps them", () => {
  // @web-only `JSON.parse` rounds past 2^53 and forgets `4.0`, which `NSNumber` remembers
  it("keeps a row's integers exact and its fractions as Swift writes a Double", () => {
    const review =
      '{"records":{"t":{"status":"complete","rows":[{"a":9007199254740993,"b":18446744073709551615,"c":4.0,"d":2.5e-7,"e":1e16,"f":18446744073709551616,"g":4}]}}}';
    const row = ModuleRecords.of(review).get("t")?.rows[0];
    const text = (key: string) => RecordValue.text(row?.get(key) ?? RecordValue.null);
    expect(text("a")).toBe("9007199254740993");
    expect(text("b")).toBe("-1");
    expect(text("c")).toBe("4.0");
    expect(text("d")).toBe("2.5e-07");
    expect(text("e")).toBe("1e+16");
    expect(row?.get("f")?.kind).toBe("double");
    expect(row?.get("g")).toEqual(RecordValue.int(4));
    expect(ModuleRecords.rowKey(row ?? new Map(), ["a", "c"])).toBe("a 9007199254740993, c 4.0");
  });

  // @web-only `NSNumber.int64Value` wraps a 64-bit unsigned integer, where a double rounds it
  it("reads a display's `none` as its 64-bit pattern", () => {
    const display = FieldDisplay.fromJSON(
      readJSON('{"kind":"number","none":[18446744073709551615,4.9,1e19],"base":16.7}', {
        exactNumbers: true,
      })
    );
    expect(display?.none).toEqual([-1n, 4n, (1n << 63n) - 1n]);
    expect(display?.base).toBe(16);
  });

  // @web-only a Double's `description`, which `String(number)` spells otherwise
  it("writes a Double as Swift's description does", () => {
    expect(
      [1e16, 2.5e-7, 4, 1e15, 0.0001, 1e-5, 2 ** 53, 2 ** 53 + 2, -0, 1234567890123456.8].map(
        swiftDoubleDescription
      )
    ).toEqual([
      "1e+16",
      "2.5e-07",
      "4.0",
      "1000000000000000.0",
      "0.0001",
      "1e-05",
      "9007199254740992.0",
      "9.007199254740994e+15",
      "-0.0",
      "1234567890123456.8",
    ]);
  });
});

describe("a field's value, as Darwin's %g writes it", () => {
  // @web-only `toFixed` and `toExponential` round a tie up; Darwin's `printf` to the even digit
  it("rounds a tie on the exact value to the even digit", () => {
    expect(FieldDisplay.text(FieldDisplay.make("number", { scale: 0.5 }), 246913n, 4)).toBe(
      "123456"
    );
    expect(FieldDisplay.text(FieldDisplay.make("number", { scale: 0.25 }), 49381n, 4)).toBe(
      "12345.2"
    );
    expect(FieldDisplay.text(FieldDisplay.make("number"), 1234565_000_000_000n, 8)).toBe(
      "1.23456e+15"
    );
    expect(FieldDisplay.text(FieldDisplay.make("number"), 1234505_000_000_000n, 8)).toBe(
      "1.2345e+15"
    );
  });
});

describe("lines, cut where Swift cuts them", () => {
  // @web-only `split(separator: "\n")` cuts at a `\n` Character, and `\r\n` is one of its own
  it("leaves a CRLF text in one piece", () => {
    expect(splitOmittingEmpty("a\r\nb", "\n")).toEqual(["a\r\nb"]);
    expect(splitKeepingEmpty("a\n\nb\r\n", "\n")).toEqual(["a", "", "b\r\n"]);
    expect(splitOmittingEmpty("a:\u0301b", ":")).toEqual(["a:\u0301b"]);
    expect(ModuleSummary.of("# T\r\n\r\nText\r\n")).toBeUndefined();
    expect(ModuleSummary.of("# T\n\r\nText")).toBe("\r\nText");
  });

  // @web-only as above: the C of a CRLF function is one line to upstream's readers
  it("reads a CRLF function and enum as upstream does", () => {
    const fn = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 2,
        program: { name: "M", language: "x86:LE:32:default", image_base: "0x1000" },
        functions: [{ entry: "0x1000", name: "f", c: "EFI_X a;\r\nEFI_X b;" }],
      })
    );
    const uses = typeUses(fn, new Set(["EFI_X"]));
    expect(uses.functions[0]?.lineCount).toBe(1);
    expect(uses.functions[0]?.lines[0]?.text).toBe("EFI_X a;\r\nEFI_X b;");
    const parsed = ECFlashDataDecoder.parseEnum("enum E {\r\n    A = 0x1,\r\n    B = 0x2\r\n}", 1);
    expect(parsed?.members.length).toBe(1);
  });
});

describe("trimming, by Foundation's character sets", () => {
  // @web-only JavaScript's `trim` takes U+FEFF off and leaves U+0085; Foundation the opposite
  it("trims U+0085 and U+200B, and keeps U+FEFF", () => {
    expect(trimWhitespacesAndNewlines("\u0085 x\u200b\u2028")).toBe("x");
    expect(trimWhitespacesAndNewlines("\ufeffx")).toBe("\ufeffx");
    expect(trimWhitespaces("\u200bx\u00a0")).toBe("x");
    expect(CodeAddress.fromHex("\u00850x10")?.value).toBe(0x10n);
    expect(CodeAddress.fromHex("\ufeff0x10")).toBeUndefined();
  });
});

describe("what upstream's encoders write, in its keys' order", () => {
  const digest = SHA256Digest.of("m");
  const keys = (encoded: unknown): string[] =>
    Object.keys(JSON.parse(swiftJSONString(encoded as never)) as object);

  // @web-only a synthesized encoder writes its `CodingKeys` in their declared order
  it("writes each manifest type's keys as its CodingKeys declare them", () => {
    const module: ModuleIdentity = {
      sha256: digest,
      size: 1,
      name: "m",
      kind: "PE32",
      language: "x86",
      imageBase: "0x1000",
      phase: "pei",
    };
    expect(keys(ModuleIdentity.encode(module))).toEqual([
      "sha256",
      "size",
      "name",
      "kind",
      "language",
      "phase",
      "image_base",
    ]);
    const revision: ReviewRevision = {
      project: "p",
      rev: 1,
      review: digest,
      artifact: digest,
      changedFunctions: ["0x1"],
      recordedAt: "t",
      by: "b",
      profile: "uefi@1",
    };
    expect(keys(ReviewRevision.encode(revision))).toEqual([
      "project",
      "rev",
      "review",
      "artifact",
      "by",
      "profile",
      "recorded_at",
      "changed_functions",
    ]);
    const recipe = {
      script: "s",
      exporter: 2,
      id: "code-v2",
      extra: 1,
    } as unknown as AnalysisRecipe;
    expect(keys(AnalysisRecipe.encode(recipe))).toEqual(["id", "exporter", "script"]);
    const source = { node: "n", path: "p" } as SourceIdentity;
    expect(keys(SourceIdentity.encode(source))).toEqual(["path", "node"]);
    const manifest: AnalysisManifest = {
      schema: 1,
      module,
      recipe: { id: "r", exporter: 2, script: "s" },
      artifact: { sha256: digest, size: 1, mediaType: "application/json" },
      source: {},
      analyzedAt: "t",
      stats: {
        functions: 0,
        instructions: 0,
        strings: 0,
        postCodeWrites: 0,
        statusCodeCandidates: 0,
      },
      reading: { rev: 1 },
    };
    expect(keys(AnalysisManifest.encode(manifest))).toEqual([
      "schema",
      "module",
      "recipe",
      "artifact",
      "source",
      "stats",
      "reading",
      "analyzed_at",
    ]);
    expect(keys(BundleInfo.encode({ schema: 1, createdAt: "t", analyses: [] }))).toEqual([
      "schema",
      "analyses",
      "created_at",
    ]);
    const origin = { vendor: "V", category: "vendor", confidence: "inferred" } as ModuleOrigin;
    expect(keys(ModuleOrigin.encode(origin))).toEqual(["category", "confidence", "vendor"]);
    const uses = CodeTypeUses.encode({
      functions: [{ entry: "0x1", name: "f", inSignature: true, lines: [], lineCount: 0 }],
      data: [],
      types: [],
      holdsTheType: false,
    }) as { functions: object[] };
    expect(Object.keys(uses.functions[0] ?? {})).toEqual([
      "entry",
      "name",
      "lines",
      "in_signature",
      "line_count",
    ]);
  });
});

describe("Unicode, as ICU and Swift's Character read it", () => {
  // @web-only JavaScript's `\b` knows ASCII words; ICU's every script's
  it("finds a word boundary as ICU does", () => {
    const labels = (c: string) => withLabels([], c).map((each) => each.start);
    expect(labels("goto a;")).toEqual([5]);
    expect(labels("égoto a;")).toEqual([]);
    expect(labels(" \u0301goto a;")).toEqual([7]);
    expect(fieldLine("    /* 0x00 */ UINT8 Nameé;", 0, "Name")).toBeUndefined();
    expect(fieldLine("    /* 0x00 */ UINT8 Name;", 0, "Name")?.declaration).toBe("UINT8 Name");
  });

  // @web-only ICU's `\d` is any script's decimal digit, its `\s` has U+0085
  it("reads digits and white space as ICU does", () => {
    expect(CodeNodes.isPlaceholder("field\u0663_0x4")).toBe(true);
    const parsed = ECFlashDataDecoder.parseStruct("struct S {\n\u0085/* 0x00 */ UINT8 A;\n}", 1);
    expect(parsed?.fields.map((field) => field.name)).toEqual(["A"]);
    expect(splitAtWhitespace("55\u00858B\ufeffEC")).toEqual(["55", "8B\ufeffEC"]);
  });

  // @web-only a Character is a grapheme, and `isLetter` tests its first scalar's alphabetic
  it("tests Characters, not code points", () => {
    expect(CodeUsages.isIdentifier("a\u0301b")).toBe(true);
    expect(CodeUsages.constantName("A\u0301B = 1,")).toBe("A\u0301B");
    expect(isLetter("\u2160")).toBe(true);
    expect(isNumber("\u4e07")).toBe(true);
    const c = `EFI_X ${"e\u0301".repeat(200)}`;
    const fn = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 2,
        program: { name: "M", language: "x86:LE:32:default", image_base: "0x1000" },
        functions: [{ entry: "0x1000", name: "f", c }],
      })
    );
    const quoted = typeUses(fn, new Set(["EFI_X"])).functions[0]?.lines[0]?.text ?? "";
    expect(quoted).toBe(`EFI_X ${"e\u0301".repeat(154)}`);
  });

  // @web-only Swift's `<` compares the scalars of the canonical form, not UTF-16 units
  it("orders strings as Swift's < does", () => {
    expect(compareStrings("\u00e9", "e\u0301")).toBe(0);
    expect(compareStrings("\uff61", "\u{1f600}")).toBe(-1);
    expect(compareStrings("a\u0301b", "\u00e1a")).toBe(1);
  });
});
