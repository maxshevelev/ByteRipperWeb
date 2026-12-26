import { describe, expect, it } from "vitest";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel, type ModuleRange } from "@/core/codeAnalysis/codeModel";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import { CodePaneController, type CodePaneSeams } from "@/ui/code/codePaneController";

/**
 * A node shown — a type, a table, a constant or a group of variables — has only C, and the
 * bytes it stands for become the dump's zones in the function's place.
 */

const manifest: AnalysisManifest = {
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(new Uint8Array(0x1000)), size: 0x1000, name: "Ec", kind: "EC" },
  recipe: { id: "code-v13", exporter: 13, ghidra: "12.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-11-30T00:00:00+00:00",
  stats: AnalysisStats.make(),
};

const STEP_C = "void StepDelay(PWR_STEP *Step)\n{\n  Step->Delay = 1;\n}\n";

const artifact = CodeArtifact.fromData(
  encodeUtf8(
    JSON.stringify({
      script_version: 13,
      ghidra: "12.2",
      program: { language: "NDS32:LE:32:default" },
      blocks: [
        { name: "flash", start: "0x0", end: "0x8FF", executable: true, initialized: true },
        { name: "data", start: "0x900", end: "0xFFF", executable: false, initialized: false },
      ],
      symbols: [
        { address: "0x800", name: "PwrSeqTable", type: "PWR_STEP[2]", source: "USER_DEFINED" },
        { address: "0x900", name: "gFanLevel", type: "UINT16", source: "USER_DEFINED" },
        { address: "0x904", name: "gFanTarget", type: "UINT8", source: "USER_DEFINED" },
      ],
      types: [
        {
          name: "PWR_STEP",
          path: "/PWR_STEP",
          kind: "struct",
          size: 8,
          c: "typedef struct _PWR_STEP {\n    /* 0x00 */ UINT32 Step;\n    /* 0x04 */ UINT32 Delay;\n} /* size 0x8 */ PWR_STEP;",
        },
      ],
      groups: [{ name: "Fan", description: "", variables: ["0x900", "0x904"] }],
      functions: [
        {
          entry: "0x220",
          name: "FanSet",
          c: "void FanSet(void)\n{\n}\n",
          instructions: [{ address: "0x220", bytes: "C3", text: "RET" }],
        },
        {
          entry: "0x240",
          name: "StepDelay",
          c: STEP_C,
          c_spans: [[STEP_C.indexOf("PWR_STEP"), 8, "type"]],
          c_fields: [[STEP_C.indexOf("Delay"), 5, "PWR_STEP", 4]],
          instructions: [{ address: "0x240", bytes: "C3", text: "RET" }],
        },
      ],
    })
  )
);

/** An EC flash image: flat, its addresses its offsets. */
function flash(): Uint8Array {
  const bytes = new Uint8Array(0x1000);
  bytes[0] = 0x02;
  bytes.fill(0xa5, 0x40, 0x46);
  bytes[0x4a] = 0x5a;
  bytes[0x4b] = 0x5a;
  bytes[0x4c] = 0xaa;
  bytes[0x4e] = 0x55;
  bytes[0x4f] = 0x55;
  return bytes;
}

function pane(seams: CodePaneSeams = {}): CodePaneController {
  const view = new CodePaneController(
    manifest,
    CodeModel.withModuleBytes(artifact, flash()),
    seams
  );
  view.indexNowForTests(CodeNodes.of(artifact));
  view.selectFunction(0);
  return view;
}

const nodeNamed = (view: CodePaneController, name: string) =>
  view.state.nodes.nodes.findIndex((node) => node.name === name);

describe("a node shown", () => {
  // @web-only upstream's view keeps its segmented control to itself, and has no test of it
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.syncModeToSelection
  it("has no ASM/C switch, shows its C, and gives the listing chosen back on a function", () => {
    const view = pane();
    view.modeChanged(false);
    expect(view.showsC).toBe(false);
    view.selectNode(nodeNamed(view, "PWR_STEP"));
    expect(view.modeControlHidden).toBe(true);
    expect(view.showsC, "a node has only C").toBe(true);
    view.selectNode(nodeNamed(view, "Fan"));
    expect(view.showsC).toBe(true);
    view.selectFunction(0);
    expect(view.modeControlHidden).toBe(false);
    expect(view.showsC, "the listing chosen before").toBe(false);

    // A reader in the C stays in the C.
    view.modeChanged(true);
    view.selectNode(nodeNamed(view, "PWR_STEP"));
    view.selectInstruction(0);
    expect(view.state.node).toBeUndefined();
    expect(view.modeControlHidden).toBe(false);
    expect(view.showsC).toBe(true);
  });

  // @web-only upstream's view hands the ranges to the app's wiring, and has no test of it
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.byteRanges
  it("marks a table's or a group's bytes in the dump, each datum by its name", () => {
    const focused: (readonly { range: ModuleRange; name: string }[])[] = [];
    let cleared = 0;
    const view = pane({
      focusRanges: (ranges) => focused.push(ranges),
      clearFocus: () => {
        cleared += 1;
      },
    });
    view.selectNode(nodeNamed(view, "PwrSeqTable"));
    expect(focused.at(-1)).toEqual([{ range: { start: 0x800, end: 0x810 }, name: "PwrSeqTable" }]);
    view.selectNode(nodeNamed(view, "Fan"));
    expect(focused.at(-1), "as wide as each variable's type").toEqual([
      { range: { start: 0x900, end: 0x902 }, name: "gFanLevel" },
      { range: { start: 0x904, end: 0x905 }, name: "gFanTarget" },
    ]);
    expect(cleared).toBe(0);
    view.selectNode(nodeNamed(view, "PWR_STEP"));
    expect(cleared, "a type has no bytes of its own").toBe(1);
  });

  // @web-only the click is the view's, tested by none upstream
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.explainC
  it("makes a clicked variable of the group the focused zone, the others staying marked", () => {
    const focused: (readonly { range: ModuleRange; name: string }[])[] = [];
    const view = pane({ focusRanges: (ranges) => focused.push(ranges) });
    view.selectNode(nodeNamed(view, "Fan"));
    const shown = view.cText();
    const at = shown.text.indexOf("gFanTarget");
    expect(shown.kind === "code" && shown.tokens.some((token) => token.start === at)).toBe(true);
    view.clickC(at + 1, false);
    expect(focused.at(-1)?.map((each) => each.name)).toEqual(["gFanTarget", "gFanLevel"]);
    const popover = view.popover;
    expect(popover?.kind === "explanation" && popover.explanation.name, "it explains itself").toBe(
      "gFanTarget"
    );
  });

  // On a node's C what is marked as explaining itself is what a click there explains, not the
  // places of the function under it.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.explainableInC
  // @web-only upstream's view draws the marks itself, and tests none of a node's
  it("marks in a node's C what a click there explains", () => {
    const view = pane();
    view.selectFunction(1);
    const ofFunction = view.cText();
    const slice = (range: { start: number; length: number }, text: string) =>
      text.slice(range.start, range.start + range.length);
    expect(view.explainableInC().map((range) => slice(range, ofFunction.text))).toEqual([
      "PWR_STEP",
      "Delay",
    ]);
    view.selectNode(nodeNamed(view, "Fan"));
    const shown = view.cText();
    const marked = view.explainableInC();
    expect(marked.map((range) => slice(range, shown.text))).toEqual(["gFanLevel", "gFanTarget"]);
    for (const range of marked) {
      view.closePopover();
      view.clickC(range.start + 1, false);
      const popover = view.popover;
      expect(popover?.kind === "explanation" && popover.explanation.name).toBe(
        slice(range, shown.text)
      );
    }
  });

  // Another reading is a new pane upstream: the switch is shown again, and the listing chosen
  // before a node of the old reading is not brought back.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.adoptReading
  // @web-only upstream makes a new pane for the reading, which has the switch and no listing kept
  it("shows the switch again for another reading, and forgets the listing kept for a node", () => {
    const view = pane();
    view.modeChanged(false);
    view.selectNode(nodeNamed(view, "Fan"));
    expect(view.modeControlHidden).toBe(true);
    const empty = CodeArtifact.fromData(
      encodeUtf8('{"script_version":13,"ghidra":"12.2","functions":[]}')
    );
    view.adoptReading(manifest, CodeModel.withModuleBytes(empty, flash()));
    expect(view.state.function).toBeUndefined();
    expect(view.modeControlHidden).toBe(false);
    expect(view.showsC).toBe(true);
    view.adoptReading(manifest, CodeModel.withModuleBytes(artifact, flash()));
    view.selectFunction(0);
    expect(view.showsC, "no listing kept from the reading before").toBe(true);
  });
});
