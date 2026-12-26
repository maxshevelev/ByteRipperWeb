import { describe, expect, it } from "vitest";
import { CodeArtifact, type CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { NewMarkChange } from "@/ui/code/newMarkChanges";

/** What the New plate lists: every change the C comparison cannot show, and nothing it does. */

type Row = Record<string, unknown>;

const artifact = (functions: Row[], equates: Row[] = [], types: Row[] = []): CodeArtifact =>
  CodeArtifact.fromData(
    JSON.stringify({
      script_version: 10,
      program: { image_base: "0x0" },
      functions,
      equates,
      types,
    })
  );

function fn(fields: Row = {}): CodeFunction {
  const row: Row = {
    entry: "0x220",
    name: "F",
    signature: "void F(void)",
    c: "void F(void)\n{\n  A();\n}\n",
    instructions: [{ address: "0x220", bytes: "C3", mnemonic: "RET", text: "RET" }],
    ...fields,
  };
  const found = artifact([row]).functions[0];
  if (found === undefined) throw new Error("no function");
  return found;
}

describe("NewMarkChange", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testARenameTheHeaderShowsIsNotListed
  it("does not list a rename the header shows", () => {
    const old = fn();
    const now = fn({
      name: "Init",
      signature: "void Init(void)",
      c: "void Init(void)\n{\n  A();\n}\n",
    });
    expect(NewMarkChange.between(old, now)).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testACodeChangeAloneIsNotListed
  it("does not list a change of the code alone", () => {
    expect(NewMarkChange.between(fn(), fn({ c: "void F(void)\n{\n  B();\n}\n" }))).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testAStepCommentTheCDoesNotPrintIsListed
  it("lists a step comment the C does not print", () => {
    const old = fn({ review_gaps: ["comments"] });
    const now = fn({ review_gaps: [] });
    expect(NewMarkChange.between(old, now)).toEqual([{ kind: "stepComments", added: true }]);
    expect(NewMarkChange.between(now, old)).toEqual([{ kind: "stepComments", added: false }]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testACommentTheCPrintsIsTheComparisons
  it("leaves a comment the C prints to the comparison", () => {
    const old = fn({ review_gaps: ["comments"] });
    const now = fn({ review_gaps: [], c: "void F(void)\n{\n  /* Ask the PPI */\n  A();\n}\n" });
    expect(NewMarkChange.between(old, now)).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testAPlateTheCDoesNotPrintIsListed
  it("lists a plate the C does not print", () => {
    const old = fn({ review_gaps: ["plate"] });
    const now = fn({ review_gaps: [] });
    expect(NewMarkChange.between(old, now)).toEqual([{ kind: "plateComment", added: true }]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testASignatureTheCDoesNotShowIsListed
  it("lists a signature the C does not show", () => {
    const now = fn({ signature: "void __fastcall F(void)" });
    expect(NewMarkChange.between(fn(), now)).toEqual([
      { kind: "signature", from: "void F(void)", to: "void __fastcall F(void)" },
    ]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testCustomStorageIsListed
  it("lists storage set by hand", () => {
    expect(NewMarkChange.between(fn(), fn({ custom_storage: true }))).toEqual([
      { kind: "customStorage", value: true },
    ]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testTheRegistryLinkIsListed
  it("lists the registry link", () => {
    const own = fn();
    const link = fn({ registry: "17" });
    expect(NewMarkChange.between(own, link)[0]).toEqual({
      kind: "bound",
      entry: "17",
      name: link.name,
    });
    expect(NewMarkChange.between(link, own)[0]).toEqual({
      kind: "unbound",
      entry: "17",
      name: link.name,
    });
    const other = fn({ registry: "18" });
    expect(NewMarkChange.between(link, other)[0]).toEqual({
      kind: "rebound",
      from: "17",
      to: "18",
      name: other.name,
    });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testAnotherVersionOfTheEntryIsListed
  it("lists another version of the entry", () => {
    const linked = fn({ registry: "17" });
    const old: CodeFunction = { ...linked, libraryEntry: { id: "CopyMem", version: 1, codes: [] } };
    const now: CodeFunction = { ...linked, libraryEntry: { id: "CopyMem", version: 2, codes: [] } };
    expect(NewMarkChange.between(old, now)).toEqual([
      { kind: "entryVersion", entry: "CopyMem", name: now.name, from: 1, to: 2 },
    ]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testTheNamesAndLevelsReasonsAreListed
  it("lists the name's and the level's reasons", () => {
    const old = fn({ name_source: "ANALYSIS", name_reason: "a", review_level: "partial" });
    const now = fn({
      name_source: "USER_DEFINED",
      name_reason: "b",
      signature_reason: "c",
      review_level: "full",
    });
    expect(NewMarkChange.between(old, now)).toEqual([
      { kind: "nameSource", from: "ANALYSIS", to: "USER_DEFINED" },
      { kind: "nameReason", reason: "b" },
      { kind: "signatureReason", reason: "c" },
      { kind: "reviewLevel", from: "partial", to: "full" },
    ]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testAConstantsMeaningIsListedAndAPrintedNameIsNot
  it("lists a constant's meaning, and not a name the C prints", () => {
    const equate = (name: string, comment: string): Row => ({
      name,
      value: "0x80",
      comment,
      references: [["0x220", 0]],
    });
    const body = (): Row => ({
      entry: "0x220",
      name: "F",
      c: "void F(void)\n{\n  OUT(POST);\n}\n",
      instructions: [{ address: "0x220", bytes: "C3", text: "RET" }],
    });
    const old = artifact([body()], [equate("POST", "port 0x80")]);
    const now = artifact([body()], [equate("POST", "the POST card's port"), equate("HIDDEN", "")]);
    const [before] = old.functions;
    const [after] = now.functions;
    if (before === undefined || after === undefined) throw new Error("no function");
    expect(
      NewMarkChange.between(before, after, { oldEquates: old.equates, newEquates: now.equates })
    ).toEqual([
      { kind: "equateAdded", name: "HIDDEN" },
      { kind: "equateDescribed", name: "POST" },
    ]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testAListingChangeUnderTheSameCIsListed
  it("lists a change of the listing under the same C", () => {
    const now = fn({
      instructions: [{ address: "0x220", bytes: "C3", text: "RET", flow: "TERMINATOR" }],
    });
    expect(NewMarkChange.between(fn(), now)).toEqual([{ kind: "listing", count: 1 }]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testAGlobalsTypeIsListed
  it("lists a global's type", () => {
    const old = fn({ globals: [{ offset: "0x10", name: "gBS", type: "void *" }] });
    const now = fn({ globals: [{ offset: "0x10", name: "gBS", type: "EFI_BOOT_SERVICES *" }] });
    expect(NewMarkChange.between(old, now)).toEqual([
      { kind: "globalType", name: "gBS", from: "void *", to: "EFI_BOOT_SERVICES *" },
    ]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testATypeRedefinedIsListedButDoesNotMarkNew
  it("lists a type redefined, which does not mark New", () => {
    const c = "void F(CTX *Ctx)\n{\n  A();\n}\n";
    const type = (body: string) => {
      const found = artifact([], [], [{ name: "CTX", kind: "struct", c: body }]).types[0];
      if (found === undefined) throw new Error("no type");
      return found;
    };
    const changes = NewMarkChange.between(fn({ c }), fn({ c }), {
      oldTypes: [type("struct CTX { int a; };")],
      newTypes: [type("struct CTX { int b; };")],
    });
    expect(changes).toEqual([{ kind: "typeDefinition", name: "CTX" }]);
    expect(changes.some(NewMarkChange.marksNew)).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/NewMarkChangesTests.swift#NewMarkChangesTests.testNeitherRevisionHasCode
  it("says neither revision has code", () => {
    expect(NewMarkChange.between(fn({ c: null }), fn({ c: null }))).toEqual([
      { kind: "noCodeEither" },
    ]);
  });
});
