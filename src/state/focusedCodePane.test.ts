import { afterEach, describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { AnalysisStats, CodeAnalysisSchema, SHA256Digest } from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import { type CodeScreen, drawsCodeScreen } from "@/state/codeScreen";
import {
  codeFindSteps,
  type FocusedCodePane,
  focusedCodeStore,
  setFocusedCodePane,
} from "@/state/focusedCodePane";
import {
  canNavigateBack,
  canNavigateForward,
  navigateBack,
  navigateForward,
} from "@/state/navigationStore";
import { CodePaneController } from "@/ui/code/codePaneController";

/** A code pane as the window's commands see it, counting what they asked of it. */
function stand(canGoBack: boolean, answersFindNext = false) {
  const asked: string[] = [];
  const listeners = new Set<() => void>();
  const pane: FocusedCodePane & { asked: string[]; change(): void } = {
    asked,
    canGoBack,
    canGoForward: false,
    answersFindNext,
    goBack: () => asked.push("back"),
    goForward: () => asked.push("forward"),
    goToOccurrence: (forward) => asked.push(forward ? "next" : "previous"),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change() {
      for (const listener of listeners) listener();
    },
  };
  return pane;
}

afterEach(() => setFocusedCodePane(undefined));

describe("the code pane with the keyboard", () => {
  // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.navigateBack
  // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.canNavigateBack
  it("takes View ▸ Back first, and leaves the tab's history the rest", () => {
    const pane = stand(true);
    setFocusedCodePane(pane);
    expect(canNavigateBack()).toBe(true);
    navigateBack();
    expect(pane.asked).toEqual(["back"]);
    // Nothing ahead in the code: Forward is the tab's.
    expect(canNavigateForward()).toBe(false);
    navigateForward();
    expect(pane.asked).toEqual(["back"]);
  });

  it("is the menus' target only while it has the keyboard, and says when it changes", () => {
    const pane = stand(true, true);
    const before = focusedCodeStore.getSnapshot();
    setFocusedCodePane(pane);
    expect(codeFindSteps()).toBe(pane);
    pane.change();
    expect(focusedCodeStore.getSnapshot()).toBe(before + 2);
    // Another pane giving it up does not take this one's place away.
    setFocusedCodePane(undefined, stand(false));
    expect(codeFindSteps()).toBe(pane);
    setFocusedCodePane(undefined, pane);
    expect(codeFindSteps()).toBeUndefined();
    expect(canNavigateBack()).toBe(false);
  });
});

describe("the code pane in front without the keyboard", () => {
  // A pane drawn may be the one in front now: what draws the commands is told.
  // @web-only the commands are drawn from what they say, not asked as a menu opens
  it("tells the commands when a code pane is drawn", () => {
    const before = focusedCodeStore.getSnapshot();
    drawsCodeScreen({} as CodeScreen, stand(true) as unknown as CodePaneController);
    expect(focusedCodeStore.getSnapshot()).toBe(before + 1);
  });
});

describe("Back in a Code panel", () => {
  // Back from a place opened under a popover's "Used at" in another function returns to where the
  // popover was opened — through the window's View ▸ Back.
  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testBackFromAUseInAnotherFunctionReturns
  it("returns from a use in another function to where the popover was opened", () => {
    const a = "void A(void)\n{\n  out(PCI_CONFIG_ADDRESS,1);\n}\n";
    const b = "void B(void)\n{\n  x = 1;\n  out(PCI_CONFIG_ADDRESS,2);\n}\n";
    const name = "PCI_CONFIG_ADDRESS";
    const artifact = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 5,
        ghidra: "12.1.2",
        program: { image_base: "0x0" },
        functions: [
          {
            entry: "0x0",
            name: "A",
            c: a,
            c_spans: [[a.indexOf(name), name.length, "constant"]],
            instructions: [
              { address: "0x0", bytes: "66 BA F8 0C", mnemonic: "MOV", text: "MOV DX,0xcf8" },
            ],
          },
          {
            entry: "0x10",
            name: "B",
            c: b,
            c_spans: [[b.indexOf(name), name.length, "constant"]],
            instructions: [
              { address: "0x10", bytes: "90", mnemonic: "NOP", text: "NOP" },
              { address: "0x11", bytes: "66 BA F8 0C", mnemonic: "MOV", text: "MOV DX,0xcf8" },
            ],
          },
        ],
        equates: [
          {
            name,
            value: "0xCF8",
            references: [
              ["0x0", 1],
              ["0x11", 1],
            ],
          },
        ],
      })
    );
    const code = new CodePaneController(
      {
        schema: CodeAnalysisSchema.current,
        module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
        recipe: {
          id: "code-v5-ghidra-12.1.2",
          exporter: 5,
          ghidra: "12.1.2",
          script: "ExportCode.java",
        },
        artifact: {
          sha256: SHA256Digest.of(encodeUtf8("artifact")),
          size: 8,
          mediaType: "application/json",
        },
        source: {},
        analyzedAt: "2026-10-25T15:00:00+00:00",
        stats: AnalysisStats.make(),
      },
      CodeModel.withModuleBytes(artifact, teModule())
    );
    code.restore(undefined, 0, undefined, true);
    // The panel has the keyboard, as a click into it gives it.
    setFocusedCodePane(code);

    code.goToUse(2);
    expect(code.selectedFunction?.name).toBe("B");
    expect(code.canGoBack).toBe(true);
    navigateBack();
    expect(code.selectedFunction?.name, "back where the popover was opened").toBe("A");
  });
});
