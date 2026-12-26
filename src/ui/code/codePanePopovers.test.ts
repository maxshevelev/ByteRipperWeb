import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeExplanation as Explanation } from "@/core/codeAnalysis/codeExplanation";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import {
  explanationFacts,
  explanationTitle,
  explanationWords,
  fieldLineRange,
  memberRange,
} from "@/ui/code/CodeExplanationPopover";
import { functionPlate } from "@/ui/code/CodeFunctionPopover";
import { reviewMark } from "@/ui/code/CodePane";
import { CodeNavigatorIcon } from "@/ui/code/codeNavigatorMarks";
import { CodePaneController } from "@/ui/code/codePaneController";

/**
 * What a name stands for and what a called function is: a click on a name the review explained,
 * or on a call, opens a popover off it.
 */

const manifest = (): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
});

const pane = (json: unknown) =>
  new CodePaneController(
    manifest(),
    CodeModel.withModuleBytes(CodeArtifact.fromData(JSON.stringify(json)), teModule())
  );

const model = (json: unknown) =>
  CodeModel.withModuleBytes(CodeArtifact.fromData(JSON.stringify(json)), teModule());

const shownText = (view: CodePaneController) => view.cText().text;
const slices = (view: CodePaneController, ranges: readonly { start: number; length: number }[]) =>
  ranges.map((range) => shownText(view).slice(range.start, range.start + range.length));

describe("the function popover", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAClickOnACallOpensTheFunctionsPopover
  it("opens what a called function is on a click on the call", () => {
    const json = {
      script_version: 5,
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x220",
          name: "First",
          c: "void First(void)\n{\n  Second();\n}\n",
          c_spans: [
            [5, 5, "function", "0x220"],
            [21, 6, "function", "0x230"],
          ],
          instructions: [{ address: "0x220", bytes: "C3", mnemonic: "RET", text: "RET" }],
        },
        {
          entry: "0x230",
          name: "Second",
          signature: "void Second(void)",
          c: "/* Sets the second thing up\n   for the first.\n\n   Returns nothing. */\n\n/* WARNING: odd */\nvoid Second(void)\n{\n}\n",
          instructions: [{ address: "0x230", bytes: "C3", mnemonic: "RET", text: "RET" }],
        },
      ],
    };
    const view = pane(json);
    view.restore(undefined, 0, undefined, true);

    // A double click goes nowhere: it is two clicks, and the popover opens.
    expect(view.clickC(22, false, { count: 1, dragged: false })).toBe(false);
    expect(view.clickC(22, false, { count: 2, dragged: false })).toBe(false);
    expect(view.state.function).toBe(0);
    // Its second click, over the popover the first opened, leaves it open.
    const opened = view.popover;
    expect(opened?.kind).toBe("function");
    expect(view.clickC(22, false, { count: 2, dragged: false })).toBe(false);
    expect(view.popover).toBe(opened);
    view.closePopover();

    expect(view.clickC(22, false)).toBe(false);
    const popover = view.popover;
    expect(popover?.kind === "function" ? popover.index : undefined).toBe(1);
    const called = view.model.functions[1];
    expect(called?.name).toBe("Second");
    // The popover's mark, as the pane hands it in: the list's mark of the function.
    if (called !== undefined) {
      expect(reviewMark(called).color).toBe(CodeNavigatorIcon.function.color);
    }
    expect(functionPlate(view.model.functions[1]?.c)).toBe(
      "Sets the second thing up for the first."
    );
    expect(view.model.functions[1]?.signature).toBe("void Second(void)");
    // Go to Function is the call's ⌘-click.
    if (popover?.kind === "function") view.jumpToDefinition(popover.index, popover.at.range);
    expect(view.state.function).toBe(1);
  });
});

describe("what a name stands for", () => {
  const c =
    "void ResetEntry(SEC_SERIAL_DEVICE_INFO *Info)\n{\n  out(PCI_CONFIG_ADDRESS,Info->BaudRate);\n}\n";
  const at = (word: string) => c.indexOf(word);
  const structC =
    "struct SEC_SERIAL_DEVICE_INFO {\n    /* 0x00 */ UINT32 Base; // I/O base\n" +
    "    /* 0x04 */ UINT32 BaudRate; // bits per second\n} /* size 0x8 */;";
  const json = {
    script_version: 5,
    program: { image_base: "0x0" },
    functions: [
      {
        entry: "0x220",
        name: "ResetEntry",
        c,
        c_spans: [
          [at("SEC_SERIAL_DEVICE_INFO"), 22, "type"],
          [at("PCI_CONFIG_ADDRESS"), 18, "constant"],
          [at("Info->"), 4, "parameter"],
        ],
        c_fields: [[at("BaudRate"), 8, "SEC_SERIAL_DEVICE_INFO", 4]],
        instructions: [
          { address: "0x220", bytes: "66 BA F8 0C", mnemonic: "MOV", text: "MOV DX,0xcf8" },
        ],
      },
    ],
    equates: [
      {
        name: "PCI_CONFIG_ADDRESS",
        value: "0xCF8",
        enum: "FCH_IO_PORT",
        comment: "PCI configuration address port.",
        references: [["0x220", 1]],
      },
    ],
    types: [{ name: "SEC_SERIAL_DEVICE_INFO", kind: "struct", size: 8, c: structC }],
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAClickOnAnExplainedNameOpensWhatItStandsFor
  it("opens what an explained name stands for on a click", () => {
    const view = pane(json);
    view.restore(undefined, 0, undefined, true);
    const clickOn = (word: string) => {
      view.closePopover();
      expect(view.clickC(at(word) + 1, false)).toBe(false);
      return view.shownExplanation;
    };

    // What explains itself is marked; a parameter is not.
    expect(new Set(slices(view, view.explainableInC()))).toEqual(
      new Set(["SEC_SERIAL_DEVICE_INFO", "PCI_CONFIG_ADDRESS", "BaudRate"])
    );
    expect(
      view.explainableInListing(
        { text: "MOV DX,0xcf8", tokens: [{ start: 7, length: 5, kind: "constant" }] },
        0
      )
    ).toEqual([{ start: 7, length: 5 }]);

    const constant = clickOn("PCI_CONFIG_ADDRESS");
    expect(constant?.text).toBe("PCI configuration address port.");
    expect(constant?.uses).toEqual([]);
    if (constant !== undefined) {
      expect(explanationFacts(constant, model(json))).toBe("0xCF8 = 3320 · enum FCH_IO_PORT");
    }
    expect(clickOn("SEC_SERIAL_DEVICE_INFO")?.c?.startsWith("struct SEC_SERIAL_DEVICE_INFO")).toBe(
      true
    );
    const field = clickOn("BaudRate");
    expect(field?.name).toBe("SEC_SERIAL_DEVICE_INFO.BaudRate");
    expect(field?.text).toBe("bits per second");
    const line = fieldLineRange(structC, 4, "BaudRate");
    expect(
      line === undefined ? undefined : structC.slice(line.start, line.start + line.length)
    ).toBe("    /* 0x04 */ UINT32 BaudRate; // bits per second");
    expect(clickOn("Info")).toBeUndefined();
    expect(CodePaneController.listingNumber("0xcf8")).toBe(0xcf8n);
    expect(CodePaneController.listingNumber("-0x1")).toBe(0xffff_ffff_ffff_ffffn);
    expect(CodePaneController.listingNumber("DX")).toBeUndefined();

    // A place under the popover's list is a move: Back returns to the C the popover was opened
    // over, even when the use is in the same function and on the instruction already selected.
    expect(clickOn("PCI_CONFIG_ADDRESS")).toBeDefined();
    const back = view.canGoBack;
    view.goToUse(0);
    expect(view.canGoBack).toBe(true);
    expect(view.popover).toBeUndefined();
    view.goBack();
    expect(view.canGoBack).toBe(back);
    expect(view.cSelection).toEqual({ start: at("PCI_CONFIG_ADDRESS"), length: 18 });

    // A press on an explained name that became a drag selecting text opens nothing: it was a
    // selection, not a question.
    view.closePopover();
    expect(view.clickC(at("PCI_CONFIG_ADDRESS") + 1, false, { count: 1, dragged: true })).toBe(
      false
    );
    expect(view.shownExplanation).toBeUndefined();
  });

  it("tells a click from a drag", () => {
    const point = { x: 10, y: 10 };
    expect(CodePaneController.pressDragged(point, { x: 12, y: 12 })).toBe(false);
    expect(CodePaneController.pressDragged(point, { x: 14, y: 10 })).toBe(true);
    const made = { start: 3, length: 8 };
    expect(
      CodePaneController.pressDragged(point, point, {
        before: undefined,
        after: made,
        selectsWord: false,
      })
    ).toBe(true);
    // A selection left there before, and the word a double click selects, are no drag.
    expect(
      CodePaneController.pressDragged(point, point, {
        before: made,
        after: made,
        selectsWord: false,
      })
    ).toBe(false);
    expect(
      CodePaneController.pressDragged(point, point, {
        before: undefined,
        after: made,
        selectsWord: true,
      })
    ).toBe(false);
  });

  it("finds an enum member's whole line", () => {
    const e = "enum EFI_STATUS {\n    EFI_LOAD_ERROR_2 = 0x2,\n    EFI_LOAD_ERROR = 0x1,\n};";
    const found = memberRange(e, "EFI_LOAD_ERROR");
    expect(found === undefined ? undefined : e.slice(found.start, found.start + found.length)).toBe(
      "    EFI_LOAD_ERROR = 0x1,"
    );
  });
});

describe("a click on a global", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAClickOnAGlobalSaysWhatItIs
  it("says what it is, and a Ctrl-click points at its bytes without moving Back", () => {
    const c = "void F(void)\n{\n  Port = mPort;\n}\n";
    const json = {
      script_version: 5,
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x220",
          name: "F",
          c,
          c_spans: [[c.indexOf("mPort"), 5, "global", "0x230"]],
          instructions: [
            {
              address: "0x220",
              bytes: "66 A1",
              mnemonic: "MOV",
              text: "MOV AX,[0x220]",
              references: [{ to: "0x230", type: "READ" }],
            },
          ],
        },
      ],
      symbols: [
        {
          address: "0x230",
          name: "mPort",
          type: "UINT16",
          source: "USER_DEFINED",
          comment: "The port the board's EC answers on. Source: the board's schematic.",
        },
      ],
    };
    const module = teModule();
    module[0x78] = 0x56;
    module[0x79] = 0x57;
    const artifact = CodeArtifact.fromData(JSON.stringify(json));
    let selected: { start: number; end: number } | undefined;
    const view = new CodePaneController(manifest(), CodeModel.withModuleBytes(artifact, module), {
      selectRange: (range) => {
        selected = range;
      },
    });
    view.restore(undefined, 0, undefined, true);
    const at = shownText(view).indexOf("mPort");
    expect(slices(view, view.explainableInC())).toEqual(["mPort"]);
    expect(view.clickC(at + 1, false)).toBe(false);
    const global = view.shownExplanation;
    expect(global?.subject).toMatchObject({ kind: "global" });
    expect(global?.value).toBe("0x5756 = 22358");
    expect(global?.uses).toEqual([]);
    if (global !== undefined) {
      expect(explanationFacts(global, CodeModel.withModuleBytes(artifact, module))).toBe(
        "UINT16 at address 0x78\nIn the image: 0x5756 = 22358"
      );
      const words = explanationWords(global);
      expect(words === undefined ? undefined : Explanation.splitSource(words).source).toBe(
        "Source: the board's schematic."
      );
    }
    view.closePopover();

    // A double click on a name that explains itself asks it, as a click does — it does not move
    // to the name's bytes.
    expect(view.clickC(at + 1, false, { count: 2, dragged: false })).toBe(false);
    expect(view.shownExplanation?.subject).toMatchObject({ kind: "global" });
    expect(selected).toBeUndefined();
    view.closePopover();

    // Ctrl/⌘ is how the global's bytes are asked for: both of a UINT16, not its first.
    expect(view.clickC(at + 1, true)).toBe(true);
    expect(selected).toEqual({ start: 0x78, end: 0x7a });
    // The bytes moved, the code did not: the function on screen is the one the reader was on, no
    // place was added, and the place the reader stays on keeps no mark of the global's name.
    expect(view.selectedFunction?.name).toBe("F");
    expect(view.canGoBack).toBe(false);
    expect(view.carriedHistory.views.at(-1)?.cMark).toBeUndefined();
  });
});

describe("the removed blocks", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheRemovedBlocksLineListsWhereTheyAre
  it("lists where the removed blocks are", () => {
    const summary = "/* WARNING: Removing 20 unreachable blocks */";
    const c = `void Entry(void)\n{\n  ${summary}\n  return;\n}\n`;
    const place = c.indexOf(summary);
    const hex = (value: number) => `0x${value.toString(16).toUpperCase()}`;
    const json = {
      script_version: 5,
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x220",
          name: "Entry",
          c,
          c_spans: [[place, summary.length, "comment"]],
          c_unreachable: [
            place,
            summary.length,
            Array.from({ length: 20 }, (_, at) => hex(0x221 + at)),
          ],
          instructions: Array.from({ length: 21 }, (_, at) => ({
            address: hex(0x220 + at),
            bytes: "90",
            mnemonic: "NOP",
            text: "NOP",
          })),
        },
      ],
    };
    const view = pane(json);
    view.restore(undefined, 0, undefined, true);
    expect(slices(view, view.explainableInC())).toEqual([summary]);
    view.clickC(place + 3, false);
    const removed = view.shownExplanation;
    expect(removed?.subject).toEqual({ kind: "unreachable", blocks: 20 });
    expect(removed?.uses.map((use) => use.line)).toEqual(
      Array.from({ length: 20 }, (_, at) => at + 1)
    );
    if (removed === undefined) return;
    expect(explanationTitle(removed)).toBe("Unreachable blocks");
    expect(explanationFacts(removed, model(json))).toBe("20 blocks removed from the C");
    expect(explanationWords(removed)).toBeDefined();
  });
});

describe("a p-code operation", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAPCodeOperationOpensItsInstruction
  it("opens the instruction it stands for", () => {
    const c = "void PeiDispatcher(void)\n{\n  InterruptDescriptorTableRegister(&Idtr);\n}\n";
    const place = c.indexOf("InterruptDescriptorTableRegister");
    const view = pane({
      script_version: 6,
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x100",
          name: "PeiDispatcher",
          c,
          c_spans: [[place, 32, "pcode"]],
          instructions: [
            {
              address: "0x100",
              bytes: "0F 01 08",
              mnemonic: "SIDT",
              text: "SIDT dword ptr [EAX]",
            },
          ],
        },
      ],
    });
    view.restore(undefined, 0, undefined, true);
    expect(slices(view, view.explainableInC())).toEqual(["InterruptDescriptorTableRegister"]);
    view.clickC(place + 1, false);
    const explained = view.shownExplanation;
    expect(explained?.subject).toEqual({
      kind: "pcodeOperation",
      name: "InterruptDescriptorTableRegister",
    });
    if (explained === undefined) return;
    expect(explanationTitle(explained)).toBe("SIDT / LIDT");
    const words = explanationWords(explained) ?? "";
    expect(words).toContain("p-code operation");
    expect(words).toContain("nothing is returned");
  });
});
