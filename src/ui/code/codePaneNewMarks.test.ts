import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { type CodeNode, CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import { CodePaneController } from "@/ui/code/codePaneController";
import { CodeRevisionSeen, type SeenRecord } from "@/ui/code/codeRevisionSeen";

/**
 * The New marks: the functions, the description and the module's other code a revision changed
 * wear **New** until the reader has left them, a plate says what the comparison cannot, and what
 * was seen is kept between launches.
 */

const manifest = (revision?: number, description?: string): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
  ...(revision === undefined
    ? {}
    : {
        reading: {
          project: "p",
          rev: revision,
          ...(description === undefined
            ? {}
            : { description: SHA256Digest.of(encodeUtf8(description)) }),
        },
      }),
});

type Row = Record<string, unknown>;

/** A function at `entry`, with one RET. */
const fn = (entry: string, name: string, c: string | undefined, extra: Row = {}): Row => ({
  entry,
  name,
  ...(c === undefined ? {} : { c }),
  instructions: [{ address: entry, bytes: "C3", mnemonic: "RET", text: "RET" }],
  ...extra,
});

const artifactOf = (functions: Row[], extra: Row = {}): CodeArtifact =>
  CodeArtifact.fromData(
    JSON.stringify({ script_version: 2, program: { image_base: "0x0" }, functions, ...extra })
  );

/** One function, as upstream's `oneFunction` makes it. */
const oneFunction = (
  name: string,
  signature: string,
  c: string | undefined,
  options: { entry?: string; gaps?: string[]; registry?: string } = {}
): CodeArtifact =>
  artifactOf([
    fn(options.entry ?? "0x220", name, c, {
      signature,
      ...(options.gaps === undefined ? {} : { review_gaps: options.gaps }),
      ...(options.registry === undefined ? {} : { registry: options.registry }),
    }),
  ]);

const pane = (artifact: CodeArtifact, revision?: number, description?: string) =>
  new CodePaneController(
    manifest(revision, description),
    CodeModel.withModuleBytes(artifact, teModule())
  );

const record = (name: string, c: string, revision: number): SeenRecord => ({
  revision,
  fingerprint: CodeArtifact.fingerprint(name, undefined, c),
});

const records = (entries: Record<string, SeenRecord>): Map<string, SeenRecord> =>
  new Map(Object.entries(entries));

/** The page's storage, a map: what `CodeRevisionSeen` keeps between launches. */
let held: Map<string, string>;
beforeEach(() => {
  held = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
    key: (index: number) => [...held.keys()][index] ?? null,
    get length() {
      return held.size;
    },
  });
});
afterEach(() => {
  CodeRevisionSeen.dropPending();
  vi.unstubAllGlobals();
});

describe("a revision's New marks", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testARevisionMarksChangedFunctionsUntilTheReaderMovesOn
  // @upstream-differs the rows read off the controller (`functionIsNew`) where upstream reads the
  // table's cells; the badge's ink on a selected row is the stylesheet's
  it("marks the functions a revision changed until the reader moves on", () => {
    const current = artifactOf([
      fn("0x220", "FUN_00000220", undefined),
      fn("0x355", "entry", "return 0;"),
    ]);
    const previous = artifactOf([
      fn("0x220", "FUN_00000220", undefined),
      fn("0x355", "entry", "return 1;"),
    ]);
    const view = pane(current);
    expect(view.functionIsNew(1)).toBe(false);

    view.markRevisionChange(previous);
    expect(view.functionIsNew(1)).toBe(true);
    expect(view.functionIsNew(0)).toBe(false);

    view.selectFunction(1);
    expect(view.functionIsNew(1)).toBe(true);
    view.selectFunction(0);
    expect(view.functionIsNew(1)).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheDiffShowsWhatTheRevisionChanged
  it("puts the comparison with the revision before back on the function it changed", () => {
    const previous = oneFunction("F", "void F(void)", "void F(void)\n{\n  A();\n}\n");
    const view = pane(oneFunction("F", "void F(void)", "void F(void)\n{\n  B();\n}\n"));
    expect(view.canShowRevisionDiff).toBe(false);
    view.markRevisionChange(previous, 66);
    expect(view.canShowRevisionDiff).toBe(true);
    view.setComparisonRevision(66, previous);
    view.setComparisonRevision(undefined, undefined);
    view.selectFunction(0);
    expect(view.comparisonRevision).toBe(66);
    expect(view.showsRevisionDiff).toBe(true);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testThePlateSaysWhatChangedBesidesTheCode
  // @upstream-differs the words' selection and size are the stylesheet's
  it("says on the plate what changed besides the code", () => {
    const before = oneFunction("F", "void F(void)", "void F(void)\n{\n  A();\n}", {
      gaps: ["comments"],
    });
    const after = oneFunction("F", "void F(void)", "void F(void)\n{\n  A();\n}", { gaps: [] });
    const view = pane(after);
    view.markRevisionChange(before, 23);
    view.selectFunction(0);
    expect(view.newMarks).not.toEqual([]);
    expect(view.newBannerIsShown).toBe(true);
    expect(view.newBannerTitle).toBe("New against r23");
    expect(view.newBannerBullets).toEqual([
      "Step comments added (end-of-line or post): the C does not print them.",
      "The code reads the same in both revisions, so the comparison has nothing to show.",
    ]);
    expect(view.showsRevisionDiff).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testARenameTheHeaderShowsNeedsNoPlate
  it("puts up no plate for a rename the header shows", () => {
    const before = oneFunction(
      "FUN_0012AB40",
      "void FUN_0012AB40(void)",
      "void FUN_0012AB40(void)\n{\n  A();\n}"
    );
    const after = oneFunction(
      "PspSmmFatalError",
      "void PspSmmFatalError(void)",
      "void PspSmmFatalError(void)\n{\n  A();\n}"
    );
    const view = pane(after);
    view.markRevisionChange(before, 23);
    view.selectFunction(0);
    expect(view.newMarks).not.toEqual([]);
    expect(view.newBannerIsShown).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testThePlateNamesTheRegistryEntryLinked
  it("names on the plate the registry entry linked", () => {
    const before = oneFunction("F", "void F(void)", "void F(void)\n{\n}");
    const after = oneFunction("F", "void F(void)", "void F(void)\n{\n}", { registry: "17" });
    const view = pane(after);
    view.markRevisionChange(before, 23);
    view.selectFunction(0);
    expect(view.newBannerIsShown).toBe(true);
    expect(view.newBannerBullets[0]?.startsWith("Linked to the library registry entry")).toBe(true);
    expect(view.newBannerBullets[0]).toContain("(17)");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testACodeOnlyChangeNeedsNoPlate
  it("puts up no plate for a change of the code alone", () => {
    const before = oneFunction("F", "void F(void)", "{\n  A();\n}");
    const after = oneFunction("F", "void F(void)", "{\n  B();\n}");
    const view = pane(after);
    view.markRevisionChange(before, 23);
    view.selectFunction(0);
    expect(view.newMarks).not.toEqual([]);
    expect(view.showsRevisionDiff).toBe(true);
    expect(view.newBannerIsShown).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testThePlateSaysAFunctionWasAdded
  it("says on the plate that the revision added the function", () => {
    const before = oneFunction("G", "void G(void)", "{\n}", { entry: "0x260" });
    const after = oneFunction("F", "void F(void)", "{\n}", { entry: "0x220" });
    const view = pane(after);
    view.markRevisionChange(before, 23);
    view.selectFunction(0);
    expect(view.newBannerBullets).toEqual(["The function is not in r23: this revision added it."]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testACarriedMarkWhoseRevisionReadsTheSameIsDropped
  it("drops a carried mark whose revision reads as the code does now", () => {
    const current = oneFunction("F", "void F(void)", "{\n  A();\n}");
    const between = oneFunction("F", "void F(void)", "{\n  B();\n}");
    const view = pane(current, 3);
    const entry = current.functions[0]?.entry ?? new CodeAddress(0n);
    view.setNewMarks([{ entry, baseline: { revision: 1, artifact: current } }]);
    expect(view.newMarks).toEqual([]);

    view.markRevisionChange(between, 2);
    view.setNewMarks([{ entry, baseline: { revision: 1, artifact: current } }]);
    expect(view.newMarks.map((mark) => mark.baseline.revision)).toEqual([2]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testANewMarkKeepsTheRevisionItWasNewAgainst
  it("keeps the revision a mark was new against", () => {
    const one = (c: string) => oneFunction("F", "void F(void)", `void F(void)\n{\n  ${c}();\n}\n`);
    const [a, b, c] = [one("A"), one("B"), one("C")];
    const view = pane(c);
    view.markRevisionChange(b, 54);
    view.markRevisionChange(a, 53);
    expect(view.newMarks.length).toBe(1);
    expect(view.newMarks[0]?.baseline.revision).toBe(54);

    view.selectFunction(0);
    expect(view.comparisonRevision).toBe(54);
    expect(view.showsRevisionDiff).toBe(true);

    const next = pane(c);
    next.markRevisionChange(b, 55);
    expect(next.newMarks[0]?.baseline.revision).toBe(55);
    next.setNewMarks(view.newMarks);
    expect(next.newMarks[0]?.baseline.revision).toBe(54);

    next.selectFunction(0);
    expect(next.comparisonRevision).toBe(54);
    next.setComparisonRevision(55, b, true);
    expect(next.comparisonRevision).toBe(55);
    expect(next.showsRevisionDiff).toBe(true);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAComparisonFromANewMarkIsThatFunctionsAlone
  it("keeps a comparison a New mark put up to that function alone", () => {
    const g = "void G(void)\n{\n  Same();\n}\n";
    const two = (f: string) => artifactOf([fn("0x220", "F", f), fn("0x260", "G", g)]);
    const previous = two("void F(void)\n{\n  A();\n}\n");
    const current = two("void F(void)\n{\n  B();\n}\n");
    const view = pane(current);
    view.markRevisionChange(previous, 54);

    view.selectFunction(0);
    expect(view.comparisonRevision).toBe(54);
    expect(view.showsRevisionDiff).toBe(true);
    view.selectFunction(1);
    expect(view.comparisonRevision).toBeUndefined();
    expect(view.showsRevisionDiff).toBe(false);

    expect(view.newMarks).toEqual([]);
    view.selectFunction(0);
    expect(view.comparisonRevision).toBe(54);
    expect(view.showsRevisionDiff).toBe(true);

    view.selectFunction(1);
    view.setComparisonRevision(53, previous, true);
    expect(view.comparisonRevision).toBe(53);
    expect(view.showsRevisionDiff).toBe(false);
    view.selectFunction(0);
    expect(view.comparisonRevision).toBe(54);
    view.selectFunction(1);
    expect(view.comparisonRevision).toBe(53);

    view.selectFunction(0);
    view.chooseRevisionMenuTag(-1);
    view.setComparisonRevision(undefined, undefined, true);
    view.selectFunction(1);
    view.selectFunction(0);
    expect(view.comparisonRevision).toBeUndefined();
    view.selectFunction(1);
    expect(view.comparisonRevision).toBe(53);

    const next = pane(two("void F(void)\n{\n  C();\n}\n"));
    view.selectFunction(0);
    view.setComparisonRevision(54, previous, true);
    next.markRevisionChange(current, 55);
    next.setNewMarks(view.newMarks);
    next.restoreComparisons(view.keptComparisons, view.newMarks);
    next.selectFunction(1);
    expect(next.comparisonRevision).toBe(53);
    next.selectFunction(0);
    expect(next.comparisonRevision).toBe(55);
  });
});

describe("a list's row arriving at another function", () => {
  // @web-only upstream's arrive reloads the function table when the function left had a New mark
  // (3353d9c4's review): here the row chosen in POST or Status is the controller's `listRow`, which
  // arriving does not touch
  it("keeps the POST row chosen while the New mark of the function left is taken", () => {
    const functions = (long: string) => [
      fn("0x100", "Long", `void Long(void)\n{\n  ${long}();\n}\n`),
      fn("0x200", "Short", "void Short(void)\n{\n  B();\n}\n"),
    ];
    const posts = {
      post_codes: [{ address: "0x200", function: "0x200", port: "0x80", text: "OUT 0x80, AL" }],
    };
    const view = pane(artifactOf(functions("A"), posts));
    view.markRevisionChange(artifactOf(functions("Old"), posts), 23);
    view.selectFunction(0);
    expect(view.newMarks.map((mark) => mark.entry.description)).toEqual(["0x100"]);
    // The list's first row is chosen and opens Short's line, leaving Long.
    view.selectList("postCodes");
    expect(view.state.function).toBe(1);
    expect(view.newMarks).toEqual([]);
    expect(view.state.list).toBe("postCodes");
    expect(view.listRow).toBe(0);
  });
});

describe("what was seen, between launches", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testARecordMadeAgainstAnotherCopyMarksNothing
  it("marks nothing for a record made against another copy", () => {
    const current = oneFunction("F", "void F(void)", "{\n  A();\n}");
    const view = pane(current, 54);
    view.selectFunction(0);
    view.restoreSeen(
      records({ "0x220": { revision: 53, fingerprint: "another copy" } }),
      new Map([[53, current]])
    );
    expect(view.newMarks).toEqual([]);
    expect(view.seenRecords.get("0x220")?.revision).toBe(54);
    expect(view.newBannerIsShown).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAFunctionWithNoRecordStaysNewInTheNextPane
  it("keeps a function with no record New in the next pane", () => {
    const kept = fn("0x220", "Kept", "void Kept(void) {}\n");
    const before = artifactOf([kept]);
    const after = artifactOf([kept, fn("0x260", "Added", "void Added(void) {}\n")]);
    const next = () => pane(after, 140);
    const baselines = (given: ReadonlyMap<string, SeenRecord>) => {
      const found = new Map<number, CodeArtifact>();
      for (const each of new Set([...given.values()].map((one) => one.revision))) {
        found.set(each, each === 139 ? before : after);
      }
      return found;
    };
    const first = next();
    const start = records({ "0x220": record("Kept", "void Kept(void) {}\n", 139) });
    first.restoreSeen(start, baselines(start));
    expect(first.newMarks.map((mark) => mark.entry.value)).toEqual([0x260n]);

    const second = next();
    second.restoreSeen(first.seenRecords, baselines(first.seenRecords));
    expect(second.newMarks.map((mark) => mark.entry.value)).toEqual([0x260n]);
    expect(second.newMarks[0]?.baseline.revision).toBe(139);

    second.clearNewMarks();
    const third = next();
    third.restoreSeen(second.seenRecords, baselines(second.seenRecords));
    expect(third.newMarks.length).toBe(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testMarksAreUpWithoutReadingARevisionsCode
  it("puts the marks up without reading a revision's code", async () => {
    const three = (a: string, b: string, d: string) =>
      artifactOf([fn("0x220", "A", a), fn("0x240", "B", b), fn("0x260", "D", d)]);
    const now = three("now a\n", "now b\n", "same\n");
    const r100 = three("was a\n", "was b\n", "same\n");
    const r101 = three("was a\n", "now b\n", "same\n");
    const view = pane(now, 102);
    const asked: number[] = [];
    view.onReadRevision = (revision) => {
      asked.push(revision);
      return Promise.resolve(revision === 100 ? r100 : r101);
    };
    view.restoreSeen(
      records({
        "0x220": record("A", "was a\n", 100),
        "0x240": record("B", "stale copy\n", 101),
        "0x260": record("D", "same\n", 100),
      }),
      new Map(),
      new Set([100, 101])
    );
    expect(new Set(view.newMarks.map((mark) => mark.entry.value))).toEqual(
      new Set([0x220n, 0x240n])
    );
    expect(view.nextRevisionToSettle).toBeUndefined();
    expect(view.seenRecords.get("0x260")?.revision).toBe(102);

    view.selectFunction(0);
    await view.revisionRead;
    expect(view.comparisonRevision).toBe(100);
    expect(asked.filter((each) => each === 100).length).toBe(1);
    expect(asked).not.toContain(101);

    view.selectFunction(1);
    await view.revisionRead;
    expect(asked.filter((each) => each === 101).length).toBe(1);
    expect(view.newMarks.some((mark) => mark.entry.value === 0x240n)).toBe(false);
    expect(view.comparisonRevision).toBeUndefined();
    expect(view.seenRecords.get("0x240")?.revision).toBe(102);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAnotherFunctionAgainstTheSameRevisionIsReadForItself
  it("reads the same revision again for another function", async () => {
    const two = (a: string, b: string) => artifactOf([fn("0x220", "A", a), fn("0x240", "B", b)]);
    const now = two("now a\n", "now b\n");
    const view = pane(now, 102);
    const asked: bigint[] = [];
    // Each read holds the one function it was made for, as the store's are.
    view.onReadRevision = (_revision, function_) => {
      asked.push(function_.value);
      const was = function_.value === 0x220n ? "was a\n" : "was b\n";
      return Promise.resolve(
        artifactOf([fn(function_.description, function_.value === 0x220n ? "A" : "B", was)])
      );
    };
    view.restoreSeen(
      records({ "0x220": record("A", "was a\n", 100), "0x240": record("B", "was b\n", 100) }),
      new Map(),
      new Set([100])
    );

    view.selectFunction(0);
    await view.revisionRead;
    expect(view.comparisonRevision).toBe(100);
    expect(view.showsRevisionDiff).toBe(true);
    expect(view.diffView.shownText).toContain("was a");
    view.selectFunction(1);
    await view.revisionRead;
    expect(view.comparisonRevision).toBe(100);
    expect(view.diffView.shownText).toContain("was b");
    expect(asked).toEqual([0x220n, 0x240n]);
    view.selectFunction(0);
    await view.revisionRead;
    expect(view.diffView.shownText).toContain("was a");
    expect(asked.length).toBe(2);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testOnlyOneFunctionWithNoRecordIsReadForItself
  it("reads a revision for the one function with no record alone", () => {
    const paneOf = (entries: string[]) => {
      const view = pane(artifactOf(entries.map((entry) => fn(entry, `F${entry}`, "now\n"))), 113);
      view.restoreSeen(
        records({ "0x999": { revision: 108, fingerprint: "gone" } }),
        new Map(),
        new Set([112])
      );
      return view;
    };
    const one = paneOf(["0x220"]);
    expect(one.nextRevisionToSettle).toBe(112);
    expect(one.functionToSettle?.value).toBe(0x220n);
    const two = paneOf(["0x220", "0x240"]);
    expect(two.nextRevisionToSettle).toBe(112);
    expect(two.functionToSettle).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAFunctionWithNoRecordReadsOnlyTheRevisionsItNeeds
  it("reads for a function with no record only the revisions it needs", () => {
    const current = oneFunction("F", "void F(void)", "{\n  A();\n}");
    const older = oneFunction("F", "void F(void)", "{\n}");
    const view = pane(current, 113);
    view.restoreSeen(
      records({ "0x999": { revision: 108, fingerprint: "gone" } }),
      new Map(),
      new Set([100, 108, 112])
    );
    expect(view.newMarks.length).toBe(0);
    expect(view.nextRevisionToSettle).toBe(112);
    view.settleUnrecorded(112, older);
    expect(view.newMarks.map((mark) => mark.baseline.revision)).toEqual([112]);
    expect(view.nextRevisionToSettle).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAFunctionWithNoRecordIsNewAgainstARevisionThatDiffers
  it("marks a function with no record New against a revision that differs", () => {
    const current = oneFunction("F", "void F(void)", "{\n  A();\n}");
    const older = oneFunction("G", "void G(void)", "{\n}", { entry: "0x260" });
    const view = pane(current, 113);
    view.selectFunction(0);
    view.restoreSeen(
      records({ "0x260": { revision: 108, fingerprint: "the other function" } }),
      new Map([
        [113, current],
        [108, older],
      ])
    );
    expect(view.newMarks.map((mark) => mark.baseline.revision)).toEqual([108]);
    expect(view.newBannerIsShown).toBe(true);
    expect(view.newBannerBullets).toEqual(["The function is not in r108: this revision added it."]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAFunctionWithNoRecordReadingTheSameEverywhereIsNotNew
  it("does not mark a function with no record that reads the same everywhere", () => {
    const current = oneFunction("F", "void F(void)", "{\n  A();\n}");
    const view = pane(current, 113);
    view.selectFunction(0);
    view.restoreSeen(
      records({ "0x260": { revision: 113, fingerprint: "the other function" } }),
      new Map([[113, current]])
    );
    expect(view.newMarks).toEqual([]);
    expect(view.seenRecords.get("0x220")?.revision).toBe(113);
    expect(view.newBannerIsShown).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheBarsButtonClearsEveryNewMark
  // @upstream-differs the button read off the controller (`clearNewMarksIsEnabled`, `clearNewMarks`)
  it("clears every New mark from the bar's button", () => {
    const before = oneFunction("F", "void F(void)", "{\n  A();\n}", { gaps: ["comments"] });
    const after = oneFunction("F2", "void F2(void)", "{\n  B();\n}", { gaps: [] });
    const view = pane(after, 54);
    expect(view.clearNewMarksIsEnabled).toBe(false);
    let kept: ReadonlyMap<string, SeenRecord> = new Map();
    view.onSeenChanged = (given) => {
      kept = new Map(given);
    };
    view.restoreSeen(
      records({ "0x220": { revision: 53, fingerprint: "the code as it read" } }),
      new Map([[53, before]])
    );
    view.selectFunction(0);
    expect(view.newMarks).not.toEqual([]);
    expect(view.clearNewMarksIsEnabled).toBe(true);
    expect(view.comparisonRevision).toBe(53);
    expect(view.newBannerIsShown).toBe(true);

    view.clearNewMarks();

    expect(view.newMarks).toEqual([]);
    expect(view.clearNewMarksIsEnabled).toBe(false);
    expect(view.comparisonRevision).toBeUndefined();
    expect(view.keptComparisons.size).toBe(0);
    expect(view.showsRevisionDiff).toBe(false);
    expect(view.newBannerIsShown).toBe(false);
    expect(kept.get("0x220")?.revision).toBe(54);

    const next = pane(after, 54);
    next.restoreSeen(kept, new Map([[54, after]]));
    expect(next.newMarks).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testClearingBeforeTheRecordsArriveHolds
  it("keeps marks cleared before the records arrive cleared", () => {
    const before = oneFunction("F", "void F(void)", "{\n  A();\n}");
    const after = oneFunction("F", "void F(void)", "{\n  B();\n}");
    const view = pane(after, 54);
    view.markRevisionChange(before, 53);
    view.clearNewMarks();
    view.restoreSeen(
      records({ "0x220": { revision: 53, fingerprint: "the code as it read" } }),
      new Map([[53, before]])
    );
    expect(view.newMarks).toEqual([]);
    expect(view.seenRecords.get("0x220")?.revision).toBe(54);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAFunctionChangedWhileTheAppWasClosedComesUpNew
  it("marks a function changed while the app was closed New", () => {
    const g = "void G(void)\n{\n  Same();\n}\n";
    const two = (f: string) => artifactOf([fn("0x220", "F", f), fn("0x260", "G", g)]);
    const before = two("void F(void)\n{\n  A();\n}\n");
    const after = two("void F(void)\n{\n  B();\n}\n");
    const start = records({
      "0x220": record("F", before.functions[0]?.c ?? "", 53),
      "0x260": record("G", g, 53),
    });
    const view = pane(after, 54);
    view.restoreSeen(start, new Map([[53, before]]));

    expect(view.newMarks.length).toBe(1);
    expect(view.newMarks[0]?.entry.value).toBe(0x220n);
    expect(view.newMarks[0]?.baseline.revision).toBe(53);
    expect(view.seenRecords.get("0x220")?.revision).toBe(53);
    expect(view.seenRecords.get("0x260")?.revision).toBe(54);

    let saved: ReadonlyMap<string, SeenRecord> = new Map();
    view.onSeenChanged = (given) => {
      saved = new Map(given);
    };
    view.selectFunction(0);
    expect(view.comparisonRevision).toBe(53);
    expect(view.showsRevisionDiff).toBe(true);
    expect(view.seenRecords.get("0x220")?.revision).toBe(54);
    expect(saved.get("0x220")?.revision).toBe(54);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testANeverSeenFunctionIsNewAndTheFirstOpenIsSeen
  it("marks a function never seen New, and sees everything at a first open", () => {
    const current = artifactOf([
      fn("0x220", "F", "void F(void) {}"),
      fn("0x260", "G", "void G(void) {}"),
    ]);
    const view = pane(current, 54);
    const saved: ReadonlyMap<string, SeenRecord>[] = [];
    view.onSeenChanged = (given) => saved.push(new Map(given));
    view.restoreSeen(new Map(), new Map());
    expect(view.newMarks).toEqual([]);
    const functions = [...view.seenRecords].filter(
      ([key]) => key !== CodePaneController.descriptionSeenKey
    );
    expect(functions.length).toBe(2);
    expect(new Set([...view.seenRecords.values()].map((each) => each.revision))).toEqual(
      new Set([54])
    );
    expect(saved.length).toBe(1);

    const older = artifactOf([fn("0x260", "G", "void G(void) {}")]);
    const next = pane(current, 54);
    next.restoreSeen(
      records({ "0x260": record("G", "void G(void) {}", 53) }),
      new Map([[53, older]])
    );
    expect(next.newMarks.map((mark) => mark.entry.value)).toEqual([0x220n]);
    expect(next.newMarks[0]?.baseline.revision).toBe(53);
    next.selectFunction(0);
    expect(next.comparisonRevision).toBe(53);
    expect(next.showsRevisionDiff).toBe(true);
    expect(next.diffView.counts).toEqual({ added: 1, removed: 0 });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testSeenRecordsAreKeptByModuleAndRecipe
  it("keeps the records by module and reading", () => {
    const module = SHA256Digest.of(encodeUtf8("module"));
    const seen: SeenRecord = { revision: 54, fingerprint: "abc" };
    CodeRevisionSeen.save(new Map([["0x220", seen]]), module, "code-v2");
    expect(CodeRevisionSeen.records(module, "code-v2")).toEqual(new Map([["0x220", seen]]));
    expect(CodeRevisionSeen.records(module, "code-v3").size).toBe(0);
    expect(held.size).toBe(0);
    CodeRevisionSeen.write();
    expect(held.size).toBe(1);
    expect(CodeRevisionSeen.records(module, "code-v2")).toEqual(new Map([["0x220", seen]]));
    CodeRevisionSeen.save(new Map(), module, "code-v2");
    expect(CodeRevisionSeen.records(module, "code-v2").size).toBe(0);
    CodeRevisionSeen.write();
    expect(CodeRevisionSeen.records(module, "code-v2").size).toBe(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testSwitchingTheNewMarksOffMarksNothingAndKeepsTheRecords
  // @upstream-differs the pane hears the switch through an observer the test registers, as the
  // pane on screen does (`CodePane`)
  it("marks nothing with the marks switched off, and keeps the records", () => {
    expect(CodeRevisionSeen.tracksNewMarks()).toBe(true);
    const before = oneFunction("F", "void F(void)", "{\n  A();\n}", { gaps: ["comments"] });
    const after = oneFunction("F2", "void F2(void)", "{\n  B();\n}", { gaps: [] });
    const stale = records({ "0x220": { revision: 53, fingerprint: "the code as it read" } });
    const other = SHA256Digest.of(encodeUtf8("another module"));
    CodeRevisionSeen.save(stale, other, "code-v2");

    const view = pane(after, 54);
    const stop = CodeRevisionSeen.observeTracking(() => view.newMarkTrackingChanged());
    try {
      let kept: ReadonlyMap<string, SeenRecord> = new Map();
      view.onSeenChanged = (given) => {
        kept = new Map(given);
      };
      view.restoreSeen(stale, new Map([[53, before]]));
      view.selectFunction(0);
      expect(view.newMarks).not.toEqual([]);
      expect(view.newBannerIsShown).toBe(true);

      CodeRevisionSeen.set(false);
      expect(view.newMarks).toEqual([]);
      expect(view.newBannerIsShown).toBe(false);
      expect(kept.get("0x220")?.revision).toBe(54);
      expect(CodeRevisionSeen.records(other, "code-v2").size).toBe(0);

      const off = pane(after, 54);
      let offKept: ReadonlyMap<string, SeenRecord> = new Map();
      off.onSeenChanged = (given) => {
        offKept = new Map(given);
      };
      off.restoreSeen(stale, new Map([[53, before]]));
      expect(off.newMarks).toEqual([]);
      expect(offKept.get("0x220")?.revision).toBe(54);
      const entry = after.functions[0]?.entry ?? new CodeAddress(0n);
      off.setNewMarks([{ entry, baseline: { revision: 53, artifact: before } }]);
      expect(off.newMarks).toEqual([]);
      off.markRevisionChange(before, 53);
      expect(off.newMarks).toEqual([]);

      CodeRevisionSeen.set(true);
      const on = pane(after, 54);
      on.restoreSeen(offKept, new Map());
      expect(on.newMarks).toEqual([]);
      on.markRevisionChange(before, 53);
      expect(on.newMarks.map((mark) => mark.entry.value)).toEqual([entry.value]);
    } finally {
      stop();
    }
  });
});

describe("the description's New mark", () => {
  const SAMPLE = "# CpuPei\n\nInitialises the **CPU** in PEI.\n";
  const OLDER = "# CpuPei\n\nInitialises the CPU.\n";

  /** A pane at `revision` whose reading names `description`, shown with it. */
  const describedPane = (revision: number, description: string): CodePaneController => {
    const view = pane(
      artifactOf([
        fn("0x220", "FUN_00000220", "void FUN_00000220(void)\n{\n  entry();\n}\n"),
        fn("0x300", "entry", "void entry(void)\n{\n}\n"),
      ]),
      revision,
      description
    );
    view.restore(undefined, 1, undefined, true);
    view.setModuleDescription(description);
    return view;
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testADescriptionChangedSinceItWasReadIsNew
  // @upstream-differs the badge's place beside the book is the stylesheet's
  it("marks a description changed since it was read New", async () => {
    const view = describedPane(5, SAMPLE);
    view.onReadDescription = (revision) => Promise.resolve(revision === 3 ? OLDER : undefined);
    expect(view.descriptionIsNew).toBe(false);
    const older = SHA256Digest.of(encodeUtf8(OLDER)).hex;
    view.restoreSeen(
      records({ [CodePaneController.descriptionSeenKey]: { revision: 3, fingerprint: older } }),
      new Map()
    );
    expect(view.descriptionIsNew).toBe(true);

    view.clickDescriptionButton();
    await view.descriptionRead;
    expect(view.descriptionComparisonRevision).toBe(3);
    expect(view.descriptionIsNew).toBe(true);
    expect(view.seenRecords.get(CodePaneController.descriptionSeenKey)?.revision).toBe(5);

    view.clickDescriptionButton();
    expect(view.descriptionIsNew).toBe(false);
    view.clickDescriptionButton();
    expect(view.descriptionComparisonRevision).toBe(3);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testADescriptionReadAsItIsIsNotNewAndClearTakesTheMark
  it("does not mark a description read as it is; Clear takes the mark", () => {
    const same = SHA256Digest.of(encodeUtf8(SAMPLE)).hex;
    const unchanged = describedPane(5, SAMPLE);
    unchanged.restoreSeen(
      records({ [CodePaneController.descriptionSeenKey]: { revision: 3, fingerprint: same } }),
      new Map()
    );
    expect(unchanged.descriptionIsNew).toBe(false);

    const fresh = describedPane(5, SAMPLE);
    fresh.restoreSeen(new Map(), new Map());
    expect(fresh.descriptionIsNew).toBe(false);
    expect(fresh.seenRecords.get(CodePaneController.descriptionSeenKey)?.fingerprint).toBe(same);

    const marked = describedPane(5, SAMPLE);
    marked.restoreSeen(
      records({ [CodePaneController.descriptionSeenKey]: { revision: 3, fingerprint: "older" } }),
      new Map()
    );
    expect(marked.descriptionIsNew).toBe(true);
    marked.clearNewMarks();
    expect(marked.descriptionIsNew).toBe(false);
    expect(marked.seenRecords.get(CodePaneController.descriptionSeenKey)?.fingerprint).toBe(same);
  });
});

describe("the New marks of the module's other code", () => {
  const nodesArtifact = (): CodeArtifact =>
    CodeArtifact.fromData(
      encodeUtf8(`{"script_version": 13, "ghidra": "12.2",
 "blocks": [{"name": "flash", "start": "0x0", "end": "0xFFF", "executable": true, "initialized": true},
            {"name": "ram", "start": "0x80000", "end": "0x80FFF", "executable": false, "initialized": false},
            {"name": "regs", "start": "0xF00000", "end": "0xF0FFFF", "executable": false, "initialized": false}],
 "symbols": [{"address": "0xF01601", "name": "GPIO_GPDRB", "type": "GPDRB_X", "source": "USER_DEFINED"},
             {"address": "0x80000", "name": "gPowerState", "type": "UINT8", "source": "USER_DEFINED"}],
 "types": [{"name": "GPDRB_X", "path": "/GPDRB_X", "kind": "typedef", "size": 1,
            "c": "typedef struct _GPDRB_X {\\n    UINT8 ACIN : 1; // adapter present\\n} GPDRB_X;"}],
 "functions": [
  {"entry": "0x220", "name": "ReadLid", "c": "void ReadLid(void)\\n{\\n    x = GPIO_GPDRB.ACIN;\\n}\\n",
   "instructions": [{"address": "0x220", "bytes": "56", "text": "PUSH ESI"}]}]}`)
    );
  const nodesPane = () => {
    const view = new CodePaneController(
      manifest(8),
      CodeModel.withModuleBytes(nodesArtifact(), new Uint8Array(0x1000))
    );
    view.indexNowForTests();
    return view;
  };
  const changedFirst = (nodes: CodeNodes): CodeNode => {
    const first = nodes.nodes[0];
    if (first === undefined) throw new Error("no node");
    return { ...first, c: `${first.c}\n/* changed */` };
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testANewNodeHasThePlateThatSaysWhy
  it("says on the plate why a node is New", () => {
    const view = nodesPane();
    const nodes = view.state.nodes;
    view.markRevisionChange(nodesArtifact(), 7);
    const added: CodeNode = {
      kind: "type",
      name: "HostCmd",
      c: "typedef UINT8 HostCmd;",
      level: "full",
      gaps: [],
      address: undefined,
    };
    view.indexNowForTests(
      CodeNodes.make(
        [added, changedFirst(nodes), ...nodes.nodes.slice(1)],
        nodes.registerNames,
        nodes.groups
      )
    );
    expect(view.nodeIsNew(0)).toBe(true);
    expect(view.nodeIsNew(1)).toBe(true);
    view.selectFunction(0);
    view.selectNode(0);
    expect(view.newBannerIsShown).toBe(true);
    expect(view.newBannerTitle).toBe("New entry against r7");
    expect(view.newBannerBullets).toEqual(["The entry is not in r7: this revision added it."]);
    view.selectNode(1);
    expect(view.newBannerBullets).toEqual([
      "Its C reads otherwise than in r7. A comparison is drawn for functions only.",
    ]);
    view.selectNode(0);
    expect(view.newBannerIsShown).toBe(false);
    view.selectFunction(0);
    expect(view.newBannerIsShown).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testAMarkUnderTheNodeOnScreenPutsThePlateUp
  it("puts the plate up under the node on screen", () => {
    const view = nodesPane();
    const nodes = view.state.nodes;
    view.selectFunction(0);
    view.selectNode(0);
    expect(view.newBannerIsShown).toBe(false);
    view.markRevisionChange(nodesArtifact(), 7);
    view.indexNowForTests(
      CodeNodes.make(
        [changedFirst(nodes), ...nodes.nodes.slice(1)],
        nodes.registerNames,
        nodes.groups
      )
    );
    expect(view.state.node).toBe(0);
    expect(view.newBannerIsShown).toBe(true);
    expect(view.newBannerTitle).toBe("New entry against r7");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNodesNavigatorTests.swift#CodeNodesNavigatorTests.testTheChosenNodeKeepsItsRowWhenANewMarkGoesAndWhenAGroupFolds
  // @upstream-differs the chosen row read off the controller (`chosenRows`)
  it("keeps the chosen node's row when a New mark goes and when a group folds", () => {
    const view = nodesPane();
    const before = CodeNodes.make(
      view.state.nodes.nodes.map((node) => ({ ...node, c: `${node.c}\n/* old */` })),
      view.state.nodes.registerNames,
      view.state.nodes.groups
    );
    view.markNodeChanges(before);
    for (const kind of ["type", "peripheral", "variable"] as const) {
      if (!view.state.isKindExpanded(kind)) view.state.toggleKindExpanded(kind);
    }
    view.selectNode(0);
    view.selectNode(2);
    expect(view.chosenRows).toEqual([view.state.rowOfNode(2)]);
    expect(view.cText().text).toContain("gPowerState");
    view.state.toggleKindExpanded("peripheral");
    expect(view.chosenRows).toEqual([view.state.rowOfNode(2)]);
  });
});
