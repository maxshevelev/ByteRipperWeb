import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import {
  ADDED_MARK,
  mergedDescriptions,
  REMOVED_MARK,
  tintedDescription,
} from "@/ui/code/codeDescription";
import {
  CodePaneController,
  commentRanges,
  type RevisionChoice,
} from "@/ui/code/codePaneController";

/**
 * The code compared with an earlier revision: the diff, the dump bar's picker, what a click in the
 * diff does, and the description drawn against a revision.
 */

const manifest = (revision?: number): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
  ...(revision === undefined ? {} : { reading: { rev: revision } }),
});

type Fn = Record<string, unknown>;

/** A function at `entry`, with one RET. */
const fn = (entry: string, name: string, c: string, extra: Fn = {}): Fn => ({
  entry,
  name,
  c,
  instructions: [{ address: entry, bytes: "C3", mnemonic: "RET", text: "RET" }],
  ...extra,
});

const artifactOf = (functions: Fn[], extra: Fn = {}): CodeArtifact =>
  CodeArtifact.fromData(
    JSON.stringify({ script_version: 5, program: { image_base: "0x0" }, functions, ...extra })
  );

/** One function F at 0x220 whose C is `c`. */
const single = (c: string): CodeArtifact => artifactOf([fn("0x220", "F", c)]);

/** Every place `word` stands in `c`, as spans of `kind`. */
function spans(c: string, word: string, kind: string): [number, number, string][] {
  const found: [number, number, string][] = [];
  for (let at = c.indexOf(word); at >= 0; at = c.indexOf(word, at + word.length)) {
    found.push([at, word.length, kind]);
  }
  return found;
}

const pane = (artifact: CodeArtifact, revision?: number): CodePaneController =>
  new CodePaneController(manifest(revision), CodeModel.withModuleBytes(artifact, teModule()));

const choice = (revision: number, changed?: CodeAddress[]): RevisionChoice => ({
  revision,
  title: `r${revision}`,
  hasCode: true,
  changed: changed === undefined ? undefined : new Set(changed.map((each) => each.value)),
});

const JUMP = true;

describe("the code against a revision", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheDiffShowsWhatTheRevisionChanged
  it("shows what the revision changed, on the C side alone", () => {
    const previous = single("void F(void)\n{\n  A();\n}\n");
    const view = pane(single("void F(void)\n{\n  B();\n}\n"));
    expect(view.canShowRevisionDiff).toBe(false);
    expect(view.showsRevisionDiff).toBe(false);

    view.setComparisonRevision(66, previous);
    expect(view.canShowRevisionDiff).toBe(true);
    expect(view.showsRevisionDiff).toBe(true);
    expect(view.diffView.counts).toEqual({ added: 1, removed: 1 });
    const shown = view.diffView.shownText;
    expect(shown).toContain("-   A();");
    expect(shown).toContain("+   B();");
    expect(shown).toContain("void F(void)");
    const rows = view.diffView.shownDiff?.rows ?? [];
    expect(rows.find((row) => row.text.includes("A();"))?.kind).toBe("removed");
    expect(rows.find((row) => row.text.includes("B();"))?.kind).toBe("added");
    expect(rows.find((row) => row.text.includes("void F"))?.kind).toBe("same");
    // The code in the diff is the artifact's own, drawn by its tokens.
    const tokens = view.diffView.drawnTokens();
    const kindOf = (word: string) => {
      const at = shown.indexOf(word);
      return tokens.find((token) => token.start === at)?.kind;
    };
    expect(kindOf("void")).toBe("type");

    // The comparison is the C side's alone: the listing is this revision's.
    view.showDecompiledC(false);
    expect(view.showsRevisionDiff).toBe(false);
    view.showDecompiledC(true);
    expect(view.showsRevisionDiff).toBe(true);

    view.setComparisonRevision(undefined, undefined);
    expect(view.showsRevisionDiff).toBe(false);
    expect(view.showsC).toBe(true);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheDumpBarComparesWithARevisionChosen
  it("compares, in the dump bar, with a revision chosen", () => {
    const view = pane(single("void F(void)\n{\n  B();\n}\n"));
    expect(view.comparisonIsShown).toBe(false);
    expect(view.canShowRevisionDiff).toBe(false);

    view.setRevisionChoices(
      [
        { revision: 54, title: "r54 — 31.10.2026, agent", hasCode: true },
        { revision: 53, title: "r53 — 30.10.2026, agent", hasCode: false },
      ],
      55
    );
    expect(view.comparisonIsShown).toBe(true);
    expect(view.compareLabelText).toBe("This revision (r55)");
    expect(view.revisionChoiceTitles).toEqual([
      "No comparison",
      "r54 — 31.10.2026, agent",
      "r53 — 30.10.2026, agent",
    ]);
    const enabled = (tag: number) =>
      view.revisionMenu.choices.find((each) => each.tag === tag)?.isEnabled;
    expect(enabled(54)).toBe(true);
    expect(enabled(53)).toBe(false);
    expect(view.comparisonResetIsEnabled).toBe(false);

    const chosen: (number | undefined)[] = [];
    view.onChooseRevision = (revision) => chosen.push(revision);
    view.chooseRevisionMenuTag(54);
    expect(chosen).toEqual([54]);
    view.chooseRevisionMenuTag(-1);
    expect(chosen).toEqual([54, undefined]);

    view.setComparisonRevision(54, single("void F(void)\n{\n  A();\n}\n"));
    expect(view.canShowRevisionDiff).toBe(true);
    expect(view.comparisonResetIsEnabled).toBe(true);
    expect(view.showsRevisionDiff).toBe(true);
    expect(view.diffView.shownText).toContain("-   A();");

    view.setComparisonRevision(undefined, undefined);
    expect(view.canShowRevisionDiff).toBe(false);
    expect(view.comparisonResetIsEnabled).toBe(false);

    // A module whose history holds no comparable revision keeps the bar where the reader expects
    // it, with nothing to pick yet.
    view.setRevisionChoices([], 55, { knowsRevisions: true });
    expect(view.comparisonIsShown).toBe(true);
    expect(view.revisionChoiceTitles).toEqual(["No comparison"]);
    expect(view.comparisonResetIsEnabled).toBe(false);
    expect(view.showsRevisionDiff).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testThePickerOffersTheRevisionsThatChangedTheFunction
  it("offers the revisions that changed the function on screen", () => {
    const view = pane(
      artifactOf([
        fn("0x220", "A", "void A(void)\n{\n}\n"),
        fn("0x240", "B", "void B(void)\n{\n}\n"),
      ]),
      14
    );
    view.restore(undefined, 1, undefined, true);
    const other = view.selectedFunction?.entry as CodeAddress;
    view.restore(undefined, 0, undefined, true);
    const entry = view.selectedFunction?.entry as CodeAddress;
    const choices = [
      choice(13, [other]),
      choice(12, [entry]),
      choice(11, []),
      choice(10, [entry, other]),
      choice(9),
    ];

    view.setRevisionChoices(choices, 14, { currentChanged: new Set() });
    expect(view.revisionChoiceTitles).toEqual(["No comparison", "r10", "r9"]);
    view.setRevisionChoices(choices, 14, { currentChanged: new Set([entry.value]) });
    expect(view.revisionChoiceTitles).toEqual(["No comparison", "r12", "r10", "r9"]);
    view.setRevisionChoices(choices, 14, { currentChanged: undefined });
    expect(view.revisionChoiceTitles).toEqual(["No comparison", "r12", "r10", "r9"]);

    view.setRevisionChoices(choices, 14, { currentChanged: new Set() });
    view.setComparisonRevision(13, single("x\n"));
    expect(view.revisionChoiceTitles).toContain("r13");
    view.setComparisonRevision(undefined, undefined);
    expect(view.revisionChoiceTitles).not.toContain("r13");

    view.selectFunction(1);
    expect(view.selectedFunction?.entry.value).toBe(other.value);
    expect(view.revisionChoiceTitles).toEqual(["No comparison", "r10", "r9"]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAComparisonStaysNamedWhenTheRevisionListArrives
  it("keeps a comparison named when the revision list arrives", () => {
    const previous = single("void F(void)\n{\n  A();\n}\n");
    const view = pane(single("void F(void)\n{\n  B();\n}\n"));
    // The mark puts the comparison up first; the history arrives after it.
    view.markRevisionChange(previous, 54);
    view.selectFunction(0);
    expect(view.showsRevisionDiff).toBe(true);
    view.setRevisionChoices([{ revision: 55, title: "r55", hasCode: true }], 56);
    expect(view.selectedRevisionTitle).toBe("r54");
    expect(view.revisionChoiceTitles).toContain("r54");

    view.setComparisonRevision(55, previous, true);
    view.setRevisionChoices([{ revision: 55, title: "r55 — the list", hasCode: true }], 56);
    expect(view.selectedRevisionTitle).toBe("r55 — the list");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAPickedRevisionIsReadForTheFunctionOnScreen
  it("reads a picked revision for the function on screen", async () => {
    const two = (a: string, b: string) => artifactOf([fn("0x220", "A", a), fn("0x240", "B", b)]);
    const view = pane(two("now a\n", "now b\n"), 102);
    view.setRevisionChoices([{ revision: 100, title: "r100", hasCode: true }], 102);
    let reads = 0;
    const older = two("was a\n", "was b\n");
    const pick = () =>
      view.compareWithPickedRevision(100, () => {
        reads += 1;
        return Promise.resolve(older);
      });

    view.selectFunction(0);
    await pick();
    expect(view.diffView.shownText).toContain("was a");
    view.selectFunction(1);
    expect(view.showsRevisionDiff).toBe(false);
    await pick();
    expect(view.diffView.shownText).toContain("was b");
    expect(reads).toBe(2);
    view.selectFunction(0);
    expect(view.comparisonRevision).toBe(100);
    expect(view.diffView.shownText).toContain("was a");
    expect(reads).toBe(2);
    view.selectFunction(1);
    expect(view.diffView.shownText).toContain("was b");
    view.selectFunction(0);

    // Reset and the same pick again: the read is still held.
    view.setComparisonRevision(undefined, undefined, true);
    await pick();
    expect(view.diffView.shownText).toContain("was a");
    expect(reads).toBe(2);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAPickInTheBarIsNotOverwrittenByALaterAnswer
  it("keeps the pick made last, whatever answers later", async () => {
    const view = pane(single("void F(void)\n{\n  B();\n}\n"));
    view.setRevisionChoices(
      [
        { revision: 54, title: "r54", hasCode: true },
        { revision: 53, title: "r53", hasCode: true },
      ],
      55
    );
    view.selectFunction(0);
    const unreadable: number[] = [];
    view.onRevisionUnreadable = (revision) => unreadable.push(revision);
    const r54 = single("void F(void)\n{\n  From54();\n}\n");
    const r53 = single("void F(void)\n{\n  From53();\n}\n");

    let answer: (artifact: CodeArtifact | undefined) => void = () => {};
    const first = view.compareWithPickedRevision(
      54,
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    await view.compareWithPickedRevision(53, () => Promise.resolve(r53));
    expect(view.selectedRevisionTitle).toBe("r53");
    answer(r54);
    await first;
    expect(view.selectedRevisionTitle).toBe("r53");
    expect(view.diffView.shownText).toContain("From53");

    // A read that fails keeps the comparison there was, and says so.
    await view.compareWithPickedRevision(54, () => Promise.resolve(undefined));
    expect(unreadable).toEqual([54]);
    expect(view.selectedRevisionTitle).toBe("r53");
    expect(view.diffView.shownText).toContain("From53");

    // Reset while a read is under way: nothing comes back, nothing is reported.
    let pending: (artifact: CodeArtifact | undefined) => void = () => {};
    const unanswered = view.compareWithPickedRevision(
      54,
      () =>
        new Promise((resolve) => {
          pending = resolve;
        })
    );
    view.setComparisonRevision(undefined, undefined, true);
    pending(undefined);
    await unanswered;
    expect(unreadable).toEqual([54]);
    expect(view.selectedRevisionTitle).toBe("No comparison");

    // A long read is named on the bar's left, the one begun last on top.
    view.workShownAfter = 0;
    let answer54: (artifact: CodeArtifact | undefined) => void = () => {};
    const waited = view.compareWithPickedRevision(
      54,
      () =>
        new Promise((resolve) => {
          answer54 = resolve;
        })
    );
    expect(view.shownWork?.words).toBe("Reading revision r54…");
    let answer51: (artifact: CodeArtifact | undefined) => void = () => {};
    const replacing = view.compareWithPickedRevision(
      51,
      () =>
        new Promise((resolve) => {
          answer51 = resolve;
        })
    );
    expect(view.shownWork?.words).toBe("Reading revision r51…");
    answer51(r53);
    await replacing;
    expect(view.shownWork).toBeUndefined();
    answer54(r54);
    await waited;
    expect(view.shownWork).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testADamagedRevisionStaysSaidInTheDumpBar
  it("says in the dump bar, for its function and until the next pick, why a revision did not come", async () => {
    const view = pane(
      artifactOf([
        fn("0x220", "A", "void A(void)\n{\n}\n"),
        fn("0x240", "B", "void B(void)\n{\n}\n"),
      ]),
      55
    );
    view.setRevisionChoices([{ revision: 54, title: "r54", hasCode: true }], 55, {
      knowsRevisions: true,
    });
    view.workShownAfter = 0;
    view.selectFunction(0);
    view.onRevisionUnreadable = () => view.showRevisionProblem("damaged");
    await view.compareWithPickedRevision(54, () => Promise.resolve(undefined));
    expect(view.shownProblem).toBe("damaged");

    view.selectFunction(1);
    expect(view.shownProblem).toBeUndefined();
    view.selectFunction(0);
    expect(view.shownProblem).toBe("damaged");

    let answer: (artifact: CodeArtifact | undefined) => void = () => {};
    const pick = view.compareWithPickedRevision(
      54,
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    expect(view.shownProblem).toBeUndefined();
    expect(view.shownWork?.words).toBe("Reading revision r54…");
    view.onRevisionUnreadable = undefined;
    answer(undefined);
    await pick;
    expect(view.shownProblem).toBeUndefined();

    // Another analysis the panel could not draw is about no function, and stays.
    view.recipeLoadFailed("analysis damaged");
    expect(view.shownProblem).toBe("analysis damaged");
    view.selectFunction(1);
    expect(view.shownProblem).toBe("analysis damaged");
    view.recipeLoadFailed(undefined);
    expect(view.shownProblem).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testADiffOpenedAgainStartsWithNoSelection
  it("opens a diff again with no selection", () => {
    const two = (value: string) =>
      artifactOf(
        ["First", "Second"].map((name, at) =>
          fn(
            at === 0 ? "0x220" : "0x230",
            name,
            `void ${name}(void)\n{\n  Use(${value});\n  Other(7);\n}\n`
          )
        )
      );
    const view = pane(two("1"));
    view.restore(undefined, 0, undefined, true);
    view.setComparisonRevision(54, two("2"), true);
    expect(view.showsRevisionDiff).toBe(true);
    const shown = view.diffView.shownText;
    view.diffView.selectedRange = { start: shown.indexOf("Other(7)"), length: 8 };

    view.follow({ kind: "function", index: 1 });
    expect(view.showsRevisionDiff).toBe(false);
    expect(view.diffView.shownText).toBe(shown);
    view.follow({ kind: "function", index: 0 });
    expect(view.showsRevisionDiff).toBe(true);
    expect(view.diffView.shownText).toBe(shown);
    expect(view.diffView.selectedRange.length).toBe(0);
  });
});

describe("a revision's download in the dump bar", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheDumpBarTellsADownloadFromTheRead
  it("tells a download from the read, and another revision's download is not the read's", async () => {
    const view = pane(single("void F(void)\n{\n}\n"));
    view.workShownAfter = 0;
    let open: () => void = () => {};
    const reading = view.whileReadingRevision(
      54,
      () =>
        new Promise<void>((resolve) => {
          open = resolve;
        })
    );
    expect(view.shownWork?.words).toBe("Reading revision r54…");
    view.noteRevisionDownload(53, true);
    expect(view.shownWork?.words).toBe("Reading revision r54…");
    view.noteRevisionDownload(53, false);
    view.noteRevisionDownload(54, true);
    expect(view.shownWork?.words).toBe("Downloading revision r54…");
    // Two reads of one revision wait on one object: both have to have it.
    view.noteRevisionDownload(54, true);
    view.noteRevisionDownload(54, false);
    expect(view.shownWork?.words).toBe("Downloading revision r54…");
    view.noteRevisionDownload(54, false);
    expect(view.shownWork?.words).toBe("Reading revision r54…");
    open();
    await reading;
    expect(view.shownWork).toBeUndefined();
  });
});

describe("a click in the diff", () => {
  const ported = (call: string): CodeArtifact => {
    const c = `void F(void)\n{\n  Port = mPort + ${call};\n}\n`;
    return artifactOf(
      [fn("0x220", "F", c, { c_spans: [[c.indexOf("mPort"), 5, "global", "0x230"]] })],
      {
        symbols: [
          {
            address: "0x230",
            name: "mPort",
            type: "UINT16",
            source: "USER_DEFINED",
            comment: "The port the board's EC answers on.",
          },
        ],
      }
    );
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAClickInTheDiffHighlightsAndExplains
  it("highlights a name on both sides and explains it from its revision", async () => {
    const view = pane(ported("1"));
    view.setComparisonRevision(54, ported("2"));
    expect(view.showsRevisionDiff).toBe(true);
    const at = view.diffView.shownText.indexOf("mPort") + 1;
    expect(view.clickDiff(at, false)).toBe(false);
    expect(view.diffView.highlightedRanges).toHaveLength(2);
    const popover = view.popover;
    expect(popover?.kind === "explanation" ? popover.explanation.subject : undefined).toEqual({
      kind: "global",
      address: new CodeAddress(0x230n),
    });
    // The first of the two is on the removed line: the earlier revision's model explains it.
    const read = popover?.kind === "explanation" ? popover.read : undefined;
    expect(read?.functions[0]?.c).toBe(view.diffBaselineModel?.functions[0]?.c);
    expect(read?.functions[0]?.c).not.toBe(view.model.functions[0]?.c);
    expect(popover?.at.side).toBe("diff");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAClickInAnUnchangedDiffLineExplainsItsName
  it("explains a name on a line both revisions share from this one", () => {
    const tall = (call: string): CodeArtifact => {
      const body = ["  Port = mPort + 1;"];
      for (let step = 1; step <= 40; step++) body.push(`  Step${step}();`);
      body.push(`  Helper(${call});`);
      const c = `void F(void)\n{\n${body.join("\n")}\n}\n`;
      return artifactOf(
        [fn("0x220", "F", c, { c_spans: [[c.indexOf("mPort"), 5, "global", "0x230"]] })],
        { symbols: [{ address: "0x230", name: "mPort", type: "UINT16", source: "USER_DEFINED" }] }
      );
    };
    const view = pane(tall("0x10"));
    view.setComparisonRevision(54, tall("0x20"));
    expect(view.showsRevisionDiff).toBe(true);
    const at = view.diffView.shownText.indexOf("mPort") + 1;
    expect(view.clickDiff(at, false)).toBe(false);
    const popover = view.popover;
    expect(popover?.kind === "explanation" ? popover.explanation.subject : undefined).toEqual({
      kind: "global",
      address: new CodeAddress(0x230n),
    });
    expect(popover?.kind === "explanation" ? popover.read : "none").toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAJumpOnAVariableInTheDiffSelectsItsDefinition
  it("selects a variable's definition on a jump", () => {
    const declared = (declaration: string): CodeArtifact => {
      const c = `void F(int Count)\n{\n  ${declaration};\n  Use(Count);\n  Use(value);\n  Free(value);\n}\n`;
      return artifactOf([
        fn("0x220", "F", c, {
          c_spans: [...spans(c, "value", "local"), ...spans(c, "Count", "parameter")],
        }),
      ]);
    };
    const view = pane(declared("UINT8 value = 1"));
    view.setComparisonRevision(54, declared("UINT16 value = 2"));
    expect(view.showsRevisionDiff).toBe(true);
    const shown = view.diffView.shownText;
    const oldDeclaration = shown.indexOf("UINT16 value") + 7;
    const newDeclaration = shown.indexOf("UINT8 value") + 6;
    expect(oldDeclaration).toBeLessThan(newDeclaration);
    const use = shown.indexOf("Use(value)") + 4;
    const parameterUse = shown.indexOf("Use(Count)") + 4;

    expect(view.clickDiff(use + 1, JUMP)).toBe(true);
    expect(view.diffView.selectedRange).toEqual({ start: newDeclaration, length: 5 });
    expect(view.clickDiff(parameterUse + 1, false, { count: 2, dragged: false })).toBe(false);
    expect(view.clickDiff(parameterUse + 1, JUMP)).toBe(true);
    expect(view.diffView.selectedRange).toEqual({
      start: shown.indexOf("int Count") + 4,
      length: 5,
    });
    expect(view.clickDiff(use + 1, false)).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAClickOnAVariableInTheDiffHighlightsIt
  it("highlights a variable's every occurrence", () => {
    const valued = (call: string): CodeArtifact => {
      const c = `void F(void)\n{\n  UINT8 value = 0;\n  value = value + 1;\n  Helper(${call});\n}\n`;
      return artifactOf([fn("0x220", "F", c, { c_spans: spans(c, "value", "local") })]);
    };
    const view = pane(valued("0x10"));
    view.setComparisonRevision(54, valued("0x20"));
    expect(view.showsRevisionDiff).toBe(true);
    const shown = view.diffView.shownText;
    expect(view.clickDiff(shown.indexOf("value") + 1, false)).toBe(false);
    expect(view.diffView.highlightedRanges).toHaveLength(3);
  });
});

describe("the diff's place, its names and its fields", () => {
  const longBody = Array.from({ length: 60 }, (_, at) => `  Step${at + 1}();\n`).join("");
  /** Long at 0x100 and Short at 0x200. */
  const forLines = (long: string, short: string): CodeArtifact =>
    artifactOf([fn("0x100", "Long", long), fn("0x200", "Short", short)]);
  const current = () =>
    forLines(`void Long(void)\n{\n${longBody}}\n`, "void Short(void)\n{\n  A();\n}\n");
  const baseline = () =>
    forLines(`void Long(void)\n{\n${longBody}  Old();\n}\n`, "void Short(void)\n{\n  B();\n}\n");
  /** The view's half: the top line it reads is the one the diff was last scrolled to. */
  const scrolled = (view: CodePaneController, top: () => number): void => {
    view.readTopLine = () => view.diffView.topNewLine(top());
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheDiffOfAnotherFunctionStartsAtItsTop
  it("reads another function's diff from its top", () => {
    const view = pane(current());
    // A pick is one function's: each of the two is compared by its own.
    view.selectFunction(1);
    view.setComparisonRevision(54, baseline(), true);
    view.selectFunction(0);
    view.setComparisonRevision(54, baseline(), true);
    expect(view.showsRevisionDiff).toBe(true);
    let top = 20;
    scrolled(view, () => top);
    expect(view.diffView.topNewLine(top)).toBeGreaterThan(0);

    const before = view.diffView.scrollRequest?.serial ?? 0;
    view.selectFunction(1);
    expect(view.showsRevisionDiff).toBe(true);
    // Another function's diff is read from its top.
    expect(view.diffView.scrollRequest?.serial).toBeGreaterThan(before);
    expect(view.diffView.scrollRequest?.row).toBe(0);
    top = 0;
    expect(view.diffView.shownText).toContain("void Short(void)");
  });

  // A line of another function — a link, Back, a search's line — is that function arrived at: its
  // own code, not the comparison of the function left behind.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testALineOfAnotherFunctionLeavesTheComparisonBehind
  it("leaves the comparison behind on a line of another function", () => {
    const now = forLines("void Long(void)\n{\n  A();\n}\n", "void Short(void)\n{\n  B();\n}\n");
    // Short differs in that revision too, but the reader compared Long alone: Short is read as it
    // is.
    const then = forLines(
      "void Long(void)\n{\n  Old();\n}\n",
      "void Short(void)\n{\n  OldB();\n}\n"
    );
    const view = pane(now);
    view.selectFunction(0);
    view.setComparisonRevision(54, then, true);
    expect(view.showsRevisionDiff).toBe(true);
    const line = view.model.lines.findIndex((each) => each.function === 1);
    expect(line).toBeGreaterThanOrEqual(0);
    view.selectInstruction(line);
    expect(view.state.function).toBe(1);
    // Short has no comparison of its own.
    expect(view.showsRevisionDiff).toBe(false);
    view.selectInstruction(view.model.lines.findIndex((each) => each.function === 0));
    // Back at Long, its own comparison.
    expect(view.showsRevisionDiff).toBe(true);
  });

  // A list's row (a POST or status code) opens a line of another function as a link does: that
  // function's own comparison, the list still in front.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testASiteOfAnotherFunctionLeavesTheComparisonBehind
  it("leaves the comparison behind at a site of another function, the list still in front", () => {
    const now = forLines("void Long(void)\n{\n  A();\n}\n", "void Short(void)\n{\n  B();\n}\n");
    const then = forLines(
      "void Long(void)\n{\n  Old();\n}\n",
      "void Short(void)\n{\n  OldB();\n}\n"
    );
    const view = pane(now);
    view.selectFunction(0);
    view.setComparisonRevision(54, then, true);
    expect(view.showsRevisionDiff).toBe(true);
    view.selectList("postCodes");
    const line = view.model.lines.findIndex((each) => each.function === 1);
    const held = view.model.lines[line];
    if (held === undefined) throw new Error("no line of Short");
    view.showSite(held.instruction.address);
    expect(view.state.function).toBe(1);
    // Short has no comparison of its own.
    expect(view.showsRevisionDiff).toBe(false);
    // The list stays in front.
    expect(view.state.list).toBe("postCodes");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAComparisonOpensAtTheLineTheCodeWasLeftAt
  it("opens a comparison at the line the code was left at", () => {
    const view = pane(current());
    view.setComparisonRevision(54, baseline(), true);
    view.restoreTopLines({ "0x100": 30 });
    view.selectFunction(0);
    expect(view.showsRevisionDiff).toBe(true);
    const row = view.diffView.scrollRequest?.row ?? -1;
    expect(row).toBeGreaterThan(0);
    scrolled(view, () => row);
    // The comparison opens at line 30 of the code.
    expect(view.topLinePositions["0x100"]).toBe(30);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testANameInTheDiffGoesToItsDefinitionAsInTheC
  it("takes a name in the diff to its definition, as the C does", () => {
    const flagged = (value: string): CodeArtifact => {
      const c = `void F(void)\n{\n  gFlags = (FLAGS)${value};\n  gFlags = (FLAGS)7;\n}\n`;
      const flagsC = "typedef struct _FLAGS {\n    UINT8 On : 1; // on\n} /* size 0x1 */ FLAGS;";
      return artifactOf([fn("0x220", "F", c, { c_spans: spans(c, "FLAGS", "type") })], {
        types: [{ name: "FLAGS", path: "/FLAGS", kind: "typedef", size: 1, c: flagsC }],
      });
    };
    const view = pane(flagged("1"));
    view.indexNowForTests();
    const typeNode = view.state.nodes.nodes.findIndex((node) => node.name === "FLAGS");
    expect(typeNode).toBeGreaterThanOrEqual(0);
    const c = view.model.functions[0]?.c ?? "";
    // The C goes there.
    expect(view.definitionAt(c.indexOf("(FLAGS)1") + 1)).toBeDefined();

    for (const line of ["(FLAGS)7", "(FLAGS)1", "(FLAGS)2"]) {
      view.selectFunction(0);
      view.setComparisonRevision(54, flagged("2"));
      expect(view.showsRevisionDiff).toBe(true);
      const at = view.diffView.shownText.indexOf(line);
      expect(at, line).toBeGreaterThanOrEqual(0);
      expect(view.clickDiff(at + 2, JUMP), line).toBe(true);
      // The type's node.
      expect(view.state.node, line).toBe(typeNode);
    }
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAFieldInTheDiffExplainsItself
  it("explains a field in the diff", () => {
    const grouped = (value: string): CodeArtifact => {
      const c = `void F(GROUP *Group)\n{\n  Use(Group->SequenceCount);\n  Set(${value},Group->SequenceCount);\n}\n`;
      const fields: [number, number, string, number][] = [];
      for (
        let at = c.indexOf("SequenceCount");
        at >= 0;
        at = c.indexOf("SequenceCount", at + "SequenceCount".length)
      ) {
        fields.push([at, "SequenceCount".length, "GROUP", 4]);
      }
      const structC =
        "struct GROUP {\n    /* 0x00 */ UINT32 Base;\n" +
        "    /* 0x04 */ UINT32 SequenceCount; // how many follow\n} /* size 0x8 */;";
      return artifactOf([fn("0x220", "F", c, { c_fields: fields })], {
        types: [{ name: "GROUP", kind: "struct", size: 8, c: structC }],
      });
    };
    const view = pane(grouped("1"));
    view.setComparisonRevision(54, grouped("2"));
    expect(view.showsRevisionDiff).toBe(true);

    const shown = view.diffView.shownText;
    const text = (range: { start: number; length: number }) =>
      shown.slice(range.start, range.start + range.length);
    // The shared line once, and the changed line on each side.
    expect(view.diffView.explainable.map(text)).toEqual(Array(3).fill("SequenceCount"));
    const ask = (range: { start: number }, count: number) => {
      view.closePopover();
      expect(view.clickDiff(range.start + 1, false, { count, dragged: false })).toBe(false);
      return view.popover?.kind === "explanation" ? view.popover : undefined;
    };
    const removed = shown.indexOf("Set(2,Group->SequenceCount)");
    const added = shown.indexOf("Set(1,Group->SequenceCount)");
    expect(removed).toBeGreaterThanOrEqual(0);
    expect(added).toBeGreaterThanOrEqual(0);
    const within = (start: number, line: string) => (range: { start: number; length: number }) =>
      range.start >= start && range.start < start + line.length;
    const onRemoved = view.diffView.explainable.find(
      within(removed, "Set(2,Group->SequenceCount)")
    );
    const onAdded = view.diffView.explainable.find(within(added, "Set(1,Group->SequenceCount)"));
    if (onRemoved === undefined || onAdded === undefined) throw new Error("no field on a side");
    // The current revision's line.
    const now = ask(onAdded, 1);
    expect(now).toBeDefined();
    expect((now?.read ?? view.model).functions[0]?.c).toBe(view.model.functions[0]?.c);
    // The earlier revision's line.
    const then = ask(onRemoved, 1);
    expect(then).toBeDefined();
    expect((then?.read ?? view.model).functions[0]?.c).toBe(
      view.diffBaselineModel?.functions[0]?.c
    );
    // A double click asks too, as in the C.
    expect(ask(onAdded, 2)).toBeDefined();
    view.closePopover();
  });
});

describe("the description against a revision", () => {
  const SAMPLE = `# CpuPei

Initialises the **CPU** in PEI; *probably* AMD's.

## Interfaces

| Interface | Kind |
|---|---|
| gEfiPeiStallPpiGuid | consumes |

## Flow

1. [The caller](0x220) runs first.
   - then \`entry\` returns
2. See <https://example.com> and [a file](notes.md).`;

  const OLDER = `# CpuPei

Initialises the CPU in PEI.

## Flow

1. [The caller](0x220) runs first.`;

  /** A pane at `revision` on the description's module, its description `SAMPLE`. */
  const describedPane = (revision: number): CodePaneController => {
    const view = pane(
      artifactOf([
        fn("0x220", "FUN_00000220", "void FUN_00000220(void)\n{\n  entry();\n}\n"),
        fn("0x300", "entry", "void entry(void)\n{\n}\n"),
      ]),
      revision
    );
    view.setModuleDescription(SAMPLE);
    return view;
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheBarComparesTheDescriptionWithTheRevisionsThatChangedIt
  it("is compared with the revisions that changed it", async () => {
    const view = describedPane(5);
    const asked: number[] = [];
    view.onReadDescription = (revision) => {
      asked.push(revision);
      return Promise.resolve(revision === 4 ? OLDER : "");
    };
    view.setRevisionChoices(
      [
        { revision: 4, title: "r4", hasCode: true, changedDescription: true },
        { revision: 3, title: "r3", hasCode: true, changedDescription: false },
        { revision: 2, title: "r2", hasCode: true, changedDescription: true },
      ],
      5,
      { currentChangedDescription: true }
    );
    expect(view.revisionChoiceTitles).toEqual(["No comparison", "r4", "r3", "r2"]);

    view.showDescription(true);
    expect(view.revisionChoiceTitles).toEqual(["No comparison", "r4", "r2"]);
    view.chooseRevisionMenuTag(4);
    await view.descriptionRead;
    expect(asked).toEqual([4]);
    expect(view.descriptionComparisonRevision).toBe(4);
    expect(view.selectedRevisionTitle).toBe("r4");
    expect(view.comparisonResetIsEnabled).toBe(true);
    const counts = view.descriptionDiffCounts;
    expect(counts?.added).toBeGreaterThan(0);
    expect(counts?.removed).toBeGreaterThan(0);
    const tints = view.description.tints;
    expect(tints.some((tint) => tint.removed)).toBe(true);
    expect(tints.some((tint) => !tint.removed)).toBe(true);
    const text = view.description.document.text;
    expect(text).toContain("Initialises the CPU in PEI.");
    expect(text).not.toContain("\uE000");
    expect(text).not.toContain("+");

    view.showDescription(false);
    expect(view.comparisonRevision).toBeUndefined();
    expect(view.selectedRevisionTitle).toBe("No comparison");
    view.showDescription(true);
    expect(view.selectedRevisionTitle).toBe("r4");
    expect(asked).toEqual([4]);

    const at = view.description.document.text.indexOf("The caller");
    expect(view.followDescriptionLink(at)).toBe(true);
    expect(view.showsDescription).toBe(false);
    view.showDescription(true);

    view.chooseRevisionMenuTag(-1);
    expect(view.descriptionComparisonRevision).toBeUndefined();
    expect(view.descriptionDiffCounts).toBeUndefined();
    expect(view.description.tints).toEqual([]);
    expect(view.comparisonResetIsEnabled).toBe(false);
  });

  /** What the pane keeps to itself of a New mark's comparison. */
  type Marked = {
    descriptionMark: number | undefined;
    descriptionChoice: unknown;
    applyDescriptionComparison(): void;
    leaveDescriptionMark(): void;
  };
  const readsThree = (): CodePaneController => {
    const view = describedPane(5);
    view.onReadDescription = (revision) => Promise.resolve(revision === 3 ? OLDER : undefined);
    view.showDescription(true);
    return view;
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheEnglishOfAComparisonGoesWithIt
  it("lets the English of a comparison go with it", async () => {
    const view = readsThree();
    view.chooseDescriptionRevision(3);
    await view.descriptionRead;
    expect(view.description.comparesOnRequest).toBe(true);
    // The marks cleared: nothing chosen, nothing marked.
    const inside = view as unknown as Marked;
    inside.descriptionChoice = undefined;
    inside.applyDescriptionComparison();
    expect(view.description.comparesOnRequest).toBe(false);
    view.chooseDescriptionRevision(4);
    await view.descriptionRead;
    expect(view.description.comparesOnRequest).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAnUnreadableRevisionPutsBackWhatStood
  it("puts back what stood when the revision picked cannot be read", async () => {
    const view = readsThree();
    const inside = view as unknown as Marked;
    inside.descriptionMark = 3;
    inside.applyDescriptionComparison();
    await view.descriptionRead;
    expect(view.descriptionComparisonRevision).toBe(3);
    view.chooseDescriptionRevision(4);
    expect(view.description.comparesOnRequest).toBe(true);
    await view.descriptionRead;
    expect(view.description.comparesOnRequest).toBe(false);
    expect(inside.descriptionChoice).toBeUndefined();
    expect(view.descriptionComparisonRevision).toBe(3);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testLeavingBeforeAnUnreadableRevisionKeepsTheMarksComparison
  it("keeps the mark's comparison when left before an unreadable revision", async () => {
    const view = readsThree();
    const inside = view as unknown as Marked;
    inside.descriptionMark = 3;
    inside.applyDescriptionComparison();
    await view.descriptionRead;
    view.chooseDescriptionRevision(4);
    inside.leaveDescriptionMark();
    await view.descriptionRead;
    inside.applyDescriptionComparison();
    await view.descriptionRead;
    expect(inside.descriptionMark).toBeUndefined();
    expect(view.descriptionComparisonRevision).toBe(3);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testANewRevisionShowsItsDescriptionInsteadOfTheOldDiff
  it("keeps the reader's comparison over a new reading's description", async () => {
    const view = describedPane(5);
    view.onReadDescription = (revision) => Promise.resolve(revision === 3 ? OLDER : undefined);
    view.showDescription(true);
    view.chooseDescriptionRevision(3);
    await view.descriptionRead;
    expect(view.descriptionDiffCounts).toBeDefined();

    view.adoptReading(
      { ...view.manifest, reading: { project: "p", rev: 6 } },
      CodeModel.withModuleBytes(view.model.artifact, teModule())
    );
    view.setModuleDescription("# New\n\nText.");
    await view.descriptionRead;
    expect(view.descriptionComparisonRevision).toBe(3);
    expect(view.descriptionDiffCounts).toBeDefined();
    expect(view.description.tints.length).toBeGreaterThan(0);
    expect(view.description.document.text).toContain("Text.");
  });
});

describe("the two descriptions as one text", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheMergedDescriptionMarksWhatEachSideAloneHas
  it("marks what each side alone has, and the marks go once drawn", () => {
    const merged = mergedDescriptions(
      "A.\n\nB.\n\n| a | b |\n|---|---|\n| 1 | 2 |",
      "A.\n\nC.\n\n| a | b |\n|---|---|\n| 1 | 3 |"
    );
    expect(merged.diff.added).toBe(2);
    expect(merged.diff.removed).toBe(2);
    expect(merged.markdown).toContain(`\n${REMOVED_MARK}B.\n`);
    expect(merged.markdown).toContain(`\n${ADDED_MARK}C.\n`);
    expect(merged.markdown).toContain(`| ${ADDED_MARK}1 | ${ADDED_MARK}3 |`);
    const table = mergedDescriptions("A.", "A.\n\n| a | b |\n|---|:-:|\n| 1 | 2 |").markdown;
    expect(table).toContain("\n|---|:-:|\n");
    const run = (start: number, text: string) => ({ start, text });
    const drawn = `A.\n${REMOVED_MARK}B.\n${ADDED_MARK}C.\nD.`;
    const { document, tints } = tintedDescription({
      text: drawn,
      paragraphs: [0, 3, 7, 11].map((start, at) => ({
        start,
        kind: "text" as const,
        indent: 0,
        quoted: false,
        spaceBefore: 0,
        spaceAfter: 0,
        runs: [run(start, drawn.slice(start, [3, 7, 11, drawn.length][at]))],
      })),
    } as unknown as Parameters<typeof tintedDescription>[0]);
    expect(document.text).toBe("A.\nB.\nC.\nD.");
    expect(tints).toEqual([
      { range: { start: 3, length: 3 }, removed: true },
      { range: { start: 6, length: 3 }, removed: false },
    ]);
  });
});

/** Whether one of `ranges` covers the character `into` past `word` in `text`. */
const covered = (
  ranges: readonly { readonly start: number; readonly length: number }[],
  text: string,
  word: string,
  into: number
): boolean => {
  const at = text.indexOf(word);
  expect(at, word).toBeGreaterThanOrEqual(0);
  return ranges.some((range) => range.start <= at + into && at + into < range.start + range.length);
};

describe("the comments' font in the C and in the diff", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testALineCommentIsInTheCommentFont
  it("sets a line comment in the comments' font, in the C and in the diff, as a block one", () => {
    const artifact = (value: string) => {
      const c = `void F(void)\n{\n  /* step */\n  Use(${value}); // why\n}\n`;
      return artifactOf([
        fn("0x220", "F", c, {
          c_spans: [
            [0, 4, "keyword"],
            [c.indexOf("/* step */"), 10, "comment"],
            [c.indexOf("// why"), 6, "comment"],
          ],
        }),
      ]);
    };
    const view = pane(artifact("1"));
    view.restore(undefined, 0, undefined, true);
    const c = view.cText().text;
    const comments = commentRanges(c);
    expect(covered(comments, c, "// why", 3)).toBe(true);
    expect(covered(comments, c, "/* step */", 3)).toBe(true);
    expect(covered(comments, c, "Use", 1)).toBe(false);
    view.setComparisonRevision(54, artifact("2"));
    expect(view.showsRevisionDiff).toBe(true);
    const diff = view.diffView.shownText;
    expect(covered(view.diffView.shownComments, diff, "// why", 3)).toBe(true);
    expect(covered(view.diffView.shownComments, diff, "/* step */", 3)).toBe(true);
    expect(covered(view.diffView.shownComments, diff, "Use", 1)).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testEveryLineOfALongCommentIsInTheCommentFontInTheDiff
  it("sets every line of a long comment in the comments' font in the diff", () => {
    const artifact = (tail: string) =>
      single(
        `\n/* Line one of the plate.\n   Line two of the plate.\n   ${tail} */\n\nvoid F(void) {\n  return;\n}\n`
      );
    const view = pane(artifact("The new end."));
    view.restore(undefined, 0, undefined, true);
    view.setComparisonRevision(54, artifact("The old end."));
    expect(view.showsRevisionDiff).toBe(true);
    const diff = view.diffView.shownText;
    for (const words of ["Line one", "Line two", "The new end", "The old end"]) {
      expect(covered(view.diffView.shownComments, diff, words, 2), words).toBe(true);
    }
  });
});
