import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import { CodeFunctionPopover } from "@/ui/code/CodeFunctionPopover";
import { CodePane, drawnCLines, reviewDetail, reviewMark } from "@/ui/code/CodePane";
import { CodePaneController } from "@/ui/code/codePaneController";

/** The pane as it is drawn, not only as its controller answers. */

const MODULE = teModule();

const manifest = (): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(MODULE), size: MODULE.length, name: "CpuPei", kind: "TE" },
  recipe: { id: "code", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
});

const LINKED = `{"script_version":3,"ghidra":"12.1.2","program":{"image_base":"0x0"},
 "functions":[
  {"entry":"0x220","name":"FUN_00000220","c":"void FUN_00000220(void)\\n{\\n  entry();\\n}\\n",
   "instructions":[
    {"address":"0x220","bytes":"56","mnemonic":"PUSH","text":"PUSH ESI"},
    {"address":"0x221","bytes":"E8 00","mnemonic":"CALL","text":"CALL 0x00000222",
     "references":[{"to":"0x222","type":"UNCONDITIONAL_CALL"}]}]},
  {"entry":"0x222","name":"entry","c":"void entry(void)\\n{\\n}\\n","instructions":[
    {"address":"0x222","bytes":"C3","mnemonic":"RET","text":"RET"}]}
 ]}`;

const controller = () =>
  new CodePaneController(
    manifest(),
    CodeModel.withModuleBytes(CodeArtifact.fromData(LINKED), MODULE)
  );

const draw = (pane: CodePaneController) =>
  renderToStaticMarkup(<CodePane controller={pane} dump={<div className="the-dump" />} />);

describe("the code pane as drawn", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheFunctionsSitLeftOfTheCodeAndTheBytesBelowIt
  it("draws the functions, the code, and the bytes under the bar", () => {
    const html = draw(controller());
    expect(html.indexOf("code-navigator")).toBeLessThan(html.indexOf("code-main"));
    expect(html.indexOf("code-area")).toBeLessThan(html.indexOf("code-dump-bar"));
    expect(html.indexOf("code-dump-bar")).toBeLessThan(html.indexOf("the-dump"));
    expect(html).toContain(">FUN_00000220<");
    expect(html).toContain(">entry<");
  });

  it("opens on the C, the function's name in the header, its placeholder quieter", () => {
    const html = draw(controller());
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>C<\/button>/);
    expect(html).toMatch(/class="code-title" data-placeholder="">FUN_00000220</);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheStaleBannerIsSaidOutLoud
  it("says the stale banner as a status", () => {
    const pane = controller();
    expect(draw(pane)).not.toContain("The module changed after this analysis.");
    pane.setStale(true);
    expect(draw(pane)).toMatch(/role="status"[^>]*>The module changed after this analysis\./);
  });

  it("draws the listing on the ASM side, the instruction at hand marked", () => {
    const pane = controller();
    pane.showDecompiledC(false);
    const html = draw(pane);
    expect(html).toContain('class="code-listing"');
    expect(html).toMatch(/aria-selected="true"[^>]*data-selected=""/);
    expect(html).toContain(">PUSH<");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testACallInTheCLeadsToItsFunctionAndBackReturns
  it("draws a call in the C as a link, and the function's own name in its signature as none", () => {
    const lines = drawnCLines(controller());
    const signature = lines[0]?.find((run) => run.text === "FUN_00000220");
    expect(signature?.kind).toBe("function");
    expect(signature?.link).toBeUndefined();
    const call = lines[2]?.find((run) => run.text === "entry");
    expect(call?.link).toEqual({ kind: "function", index: 1 });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheBarFoldsTheHexDumpAway
  it("offers to fold the bytes away from the bar", () => {
    const html = draw(controller());
    expect(html).toMatch(/aria-pressed="true"[^>]*title="Hide hex dump"/);
  });

  it("lays the list out by address with the three orders under it", () => {
    const html = draw(controller());
    for (const order of ["By address", "Call tree", "By group"]) {
      expect(html).toContain(`aria-label="${order}"`);
    }
    expect(html).toMatch(/aria-pressed="true" data-chosen="" aria-label="By address"/);
    expect(html).toContain('placeholder="Filter"');
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheClearButtonGoesWithTheFunctionsList
  // @upstream-differs the button is in the markup or not, where upstream's is hidden
  it("puts Clear New marks under the functions list only", () => {
    const pane = controller();
    expect(draw(pane)).toContain('class="code-clear-new-marks"');
    pane.selectList("strings");
    expect(draw(pane)).not.toContain('class="code-clear-new-marks"');
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheVersionsLineIsPlain
  // @upstream-differs where the line stands is the stylesheet's: here it follows the module line in
  // the head, and opens nothing
  it("draws the versions line under the module's name, as a plain line", () => {
    const html = draw(controller());
    const head = html.slice(html.indexOf("code-navigator-head"), html.indexOf("code-lists"));
    expect(head.indexOf('class="code-module-name"')).toBeLessThan(
      head.indexOf('class="code-recipe-line"')
    );
    expect(head).toMatch(
      /class="code-recipe-line"><svg[^>]*>.*?<\/svg><span>code · Ghidra 12\.1\.2<\/span><\/div>/
    );
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheHeaderNamesTheGroupBeforeTheName
  // @upstream-differs drawn: the group's words are `headerGroup`'s, tested in codePaneMarks.test.ts
  it("draws the review's group before the function's name over the code", () => {
    const pane = controller();
    expect(draw(pane)).not.toContain("code-header-group");
    const entry = pane.model.functions[0]?.entry;
    if (entry === undefined) throw new Error("no function");
    pane.indexNowForTests(
      CodeNodes.make([], new Set(), [{ name: "Fan", description: "The fan.", functions: [entry] }])
    );
    const html = draw(pane);
    expect(html).toMatch(
      /class="code-header-group" title="The fan\.">Fan ›<\/span><span class="code-title"/
    );
  });
});

describe("the Functions list to a screen reader", () => {
  it("says how deep each row stands, in every order", () => {
    const pane = controller();
    const levels = () =>
      [...draw(pane).matchAll(/class="code-nav-row"[^>]*aria-level="(\d+)"/g)].map(
        (each) => each[1]
      );
    expect(levels()).toEqual(["1", "1"]);
    const [first] = pane.model.functions;
    if (first === undefined) throw new Error("no function");
    pane.indexNowForTests(
      CodeNodes.make([], new Set(), [{ name: "Fan", description: "", functions: [first.entry] }])
    );
    pane.setFunctionOrder("groups");
    // The group's heading with its function under it, and Other with the other one.
    for (let at = 0; at < pane.state.rowCount; at++) {
      const row = pane.state.functionRow(at);
      if (row?.kind === "other" && !pane.state.isOtherExpanded) pane.toggleHeading(row);
      if (row?.kind === "reviewGroup" && !pane.state.isReviewGroupExpanded(row.index)) {
        pane.toggleHeading(row);
      }
    }
    expect(levels()).toEqual(["1", "2", "1", "2"]);
  });
});

describe("a long comment of the C as drawn", () => {
  const PLATE = `{"script_version":3,"program":{"image_base":"0x0"},
   "functions":[{"entry":"0x220","name":"F",
    "c":"/* First line of a plate\\n   goes on here. */\\nvoid F(void)\\n{\\n}\\n",
    "instructions":[{"address":"0x220","bytes":"C3","mnemonic":"RET","text":"RET"}]}]}`;
  const plate = () =>
    new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(CodeArtifact.fromData(PLATE), MODULE)
    );

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeCommentReflowTests.swift#CodeCommentReflowShownTests.testAPlateKeepsItsParagraphsAndCopiesAsShown
  it("reads as one paragraph, in the comments' font, and copies as it is shown", () => {
    const pane = plate();
    const rows = drawnCLines(pane);
    const first = rows[0]?.map((run) => run.text).join("");
    expect(first).toBe("/* First line of a plate goes on here. */");
    expect(rows[0]?.every((run) => run.marks.includes("comment"))).toBe(true);
    expect(rows[1]?.map((run) => run.text).join("")).toBe("void F(void)");
    const text = pane.cText().text;
    expect(pane.cTextOf({ start: 0, length: text.indexOf("void") })).toBe(
      "/* First line of a plate goes on here. */\n"
    );
    // A view narrower than the comment wraps it, every row after the first under its words.
    const narrow = drawnCLines(pane, 120);
    expect(narrow.length).toBeGreaterThan(rows.length);
  });
});

describe("the function popover as drawn", () => {
  // @web-only drawn: upstream's test reads the popover's `mark`, here the pane's `reviewMark`
  // (codePanePopovers.test.ts); this is the mark in the markup, before the name, its hover the
  // review's words
  it("draws the function's review mark before its name, the review's words on it", () => {
    const model = CodeModel.withModuleBytes(CodeArtifact.fromData(LINKED), MODULE);
    const fn = model.functions[1];
    if (fn === undefined) throw new Error("no function");
    const html = renderToStaticMarkup(
      <CodeFunctionPopover
        model={model}
        index={1}
        mark={reviewMark(fn)}
        markDetail={reviewDetail(fn)}
        anchor={null}
        onGo={() => {}}
        onShowUsages={() => {}}
        onClose={() => {}}
      />
    );
    const mark = html.indexOf("code-function-popover-mark");
    expect(mark).toBeGreaterThan(-1);
    expect(html.indexOf("code-mark", mark)).toBeGreaterThan(mark);
    expect(mark).toBeLessThan(html.indexOf(">entry<"));
    expect(html).toContain(`title="${reviewDetail(fn)}"`);
  });
});
