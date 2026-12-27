import { describe, expect, it } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeAddress, CodeArtifact, type CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel, type ModuleRange } from "@/core/codeAnalysis/codeModel";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { textQuery } from "@/core/find/textFindContent";
import { encodeUtf8 } from "@/core/text/utf";
import { CodePaneController, type CodePaneSeams } from "@/ui/code/codePaneController";

/**
 * The pane the app puts beside a module's bytes, without a page: the functions, the listing, the
 * C, the links followed and Back, and the bytes the code points at.
 */

const MODULE = new Uint8Array([0x56, 0x5a, ...new Uint8Array(14)]);

const manifest = (): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(MODULE), size: MODULE.length, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: {
    sha256: SHA256Digest.of(encodeUtf8("artifact")),
    size: 8,
    mediaType: "application/json",
  },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
});

const ARTIFACT = `{"script_version":2,"ghidra":"12.1.2","program":{"image_base":"0x0"},
 "functions":[
  {"entry":"0x220","name":"FUN_00000220","callers":["0x355"],"callees":["0x355"],"instructions":[
    {"address":"0x220","bytes":"56","mnemonic":"PUSH","text":"PUSH ESI"},
    {"address":"0x221","bytes":"57","mnemonic":"PUSH","text":"PUSH EDI"}]},
  {"entry":"0x355","name":"entry","c":"return 0;","instructions":[
    {"address":"0x355","bytes":"8B 54 24 08","mnemonic":"MOV","text":"MOV EDX,dword ptr [ESP + 0x8]"}]}
 ]}`;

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

const pane = (json: string, bytes: Uint8Array = teModule(), seams: CodePaneSeams = {}) =>
  new CodePaneController(
    manifest(),
    CodeModel.withModuleBytes(CodeArtifact.fromData(json), bytes),
    seams
  );

const shownC = (view: CodePaneController) => view.cText().text;

describe("the code pane", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testThePaneListsFunctionsAndInstructions
  it("lists the functions and the selected function's instructions", () => {
    const view = pane(ARTIFACT, MODULE);
    expect(view.model.functions.length).toBe(2);
    expect(view.model.lines.length).toBe(3);
    expect(view.listing().length).toBe(2);
    expect(view.selectedInstruction?.address.value).toBe(0x220n);
    expect(view.selectedFunction?.name).toBe("FUN_00000220");
    expect(shownC(view)).toBe("No decompiled C for this function.");

    view.selectInstruction(2);
    expect(view.selectedInstruction?.address.value).toBe(0x355n);
    expect(view.selectedFunction?.name).toBe("entry");
    expect(view.listing().length).toBe(1);
    expect(shownC(view)).toBe("return 0;");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testARestoredScreenKeepsItsPlace
  it("keeps a restored screen's place", () => {
    const view = pane(ARTIFACT);
    view.selectInstruction(2);
    view.restore(undefined, 1, 2, true);
    expect(view.selectedFunction?.name).toBe("entry");
    expect(view.selectedInstruction?.address.value).toBe(0x355n);
    expect(view.state.function).toBe(1);
    expect(view.state.line).toBe(2);
    expect(view.showsC).toBe(true);
    expect(shownC(view)).toBe("return 0;");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheSideCanBeChosenWithoutMovingTheReader
  it("chooses the side without moving the reader", () => {
    const view = pane(ARTIFACT);
    view.selectInstruction(2);
    view.showDecompiledC(true);
    expect(view.showsC).toBe(true);
    expect(shownC(view)).toBe("return 0;");
    expect(view.state.line).toBe(2);
    view.showDecompiledC(false);
    expect(view.showsC).toBe(false);
    expect(view.state.line).toBe(2);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAPlaceByAddressWinsOverStaleIndices
  it("takes a place by address over stale indices", () => {
    const view = pane(ARTIFACT);
    view.selectInstruction(2);
    const place = view.selectedLocation;
    expect(place?.address?.value).toBe(0x355n);

    view.restore(place, 0, 0, false);
    expect(view.selectedFunction?.name).toBe("entry");
    expect(view.selectedInstruction?.address.value).toBe(0x355n);

    view.restore({ function: new CodeAddress(0xdeadn) }, 1, 2, false);
    expect(view.state.line).toBe(2);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAPaneTakesOverAnotherPanesHistory
  it("takes over another pane's history by address", () => {
    const first = pane(ARTIFACT);
    first.restore(undefined, 0, undefined, false);
    first.goTo({ address: new CodeAddress(0x355n) });
    expect(first.canGoBack).toBe(true);
    const carried = first.carriedHistory;
    expect(carried.places.length).toBe(2);

    const second = pane(ARTIFACT);
    second.restore(first.selectedLocation, undefined, undefined, false);
    second.adoptHistory(carried);
    expect(second.canGoBack).toBe(true);
    second.goBack();
    expect(second.state.function).toBe(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheCarriedHistoryKeepsWhereEachPlaceWasScrolled
  it("carries each place's mark in the C over to another pane", () => {
    const first = pane(LINKED);
    first.restore(undefined, 0, undefined, true);
    const shown = first.cText();
    if (shown.kind !== "code") throw new Error("no C");
    const at = shown.text.indexOf("entry");
    const call = first
      .drawnCTokens(shown.tokens)
      .find((token) => token.start === at && token.link !== undefined);
    if (call?.link === undefined) throw new Error("no call");
    first.follow(call.link, false, { start: call.start, length: call.length });
    const carried = first.carriedHistory;

    const second = pane(LINKED);
    second.restore(first.selectedLocation, undefined, undefined, true);
    second.adoptHistory(carried);
    expect(second.selectedFunction?.name).toBe("entry");
    second.goBack();
    expect(second.selectedFunction?.name).toBe("FUN_00000220");
    // The same C, so the same mark.
    expect(second.lastFlash).toMatchObject({ kind: "c", range: { start: at, length: 5 } });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testACallInTheCLeadsToItsFunctionAndBackReturns
  it("follows a call in the C to its function, and Back returns", () => {
    const view = pane(LINKED);
    view.restore(undefined, 0, undefined, true);
    const shown = view.cText();
    expect(shown.kind).toBe("code");
    if (shown.kind !== "code") return;
    const at = shown.text.indexOf("entry");
    const call = view
      .drawnCTokens(shown.tokens)
      .find((token) => token.start === at && token.link !== undefined);
    expect(call?.link).toEqual({ kind: "function", index: 1 });
    if (call?.link === undefined) return;
    view.follow(call.link, false, { start: call.start, length: call.length });
    expect(view.selectedFunction?.name).toBe("entry");
    expect(view.canGoBack).toBe(true);

    view.goBack();
    expect(view.selectedFunction?.name).toBe("FUN_00000220");
    expect(view.cSelection).toEqual({ start: at, length: 5 });
    expect(view.lastFlash).toMatchObject({ kind: "c", range: { start: at, length: 5 } });
    expect(view.canGoForward).toBe(true);
    view.goForward();
    expect(view.selectedFunction?.name).toBe("entry");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAGotoGoesToItsLabel
  it("goes from a goto to its label", () => {
    const c =
      "void F(int x)\n{\n  if (x) goto LAB_00000222;\n  goto Done;\n  x = 2;\n" +
      "LAB_00000222:\n  x = 1;\nDone:\n  return;\n}\n";
    const view = pane(
      JSON.stringify({
        script_version: 5,
        program: { image_base: "0x0" },
        functions: [
          {
            entry: "0x220",
            name: "F",
            c,
            instructions: [
              { address: "0x220", bytes: "90", mnemonic: "NOP", text: "NOP" },
              { address: "0x221", bytes: "90", mnemonic: "NOP", text: "NOP" },
              { address: "0x222", bytes: "C3", mnemonic: "RET", text: "RET" },
            ],
          },
        ],
      })
    );
    view.restore(undefined, 0, undefined, true);
    const shown = view.cText();
    if (shown.kind !== "code") throw new Error("no C");
    const linkAt = (at: number) =>
      shown.tokens.find((token) => token.start === at && token.link !== undefined)?.link;
    const gotoLab = c.indexOf("LAB_00000222");
    const definition = c.indexOf("LAB_00000222:");
    const toLab = linkAt(gotoLab);
    expect(toLab).toEqual({ kind: "label", name: "LAB_00000222" });
    if (toLab === undefined) return;

    view.follow(toLab, false, { start: gotoLab, length: 12 });
    expect(view.cSelection).toEqual({ start: definition, length: 12 });
    expect(view.selectedInstruction?.address.value).toBe(0x222n);
    expect(view.lastFlash).toMatchObject({ kind: "c", range: { start: definition, length: 12 } });
    view.goBack();
    expect(view.cSelection).toEqual({ start: gotoLab, length: 12 });

    const done = linkAt(c.indexOf("Done;"));
    expect(done).toEqual({ kind: "label", name: "Done" });
    if (done === undefined) return;
    view.follow(done);
    expect(view.cSelection).toEqual({ start: c.indexOf("Done:"), length: 4 });
    expect(view.canGoBack).toBe(true);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheBytesOfAGlobalDoNotSteerTheCode
  it("lets the bytes of a global not steer the code", () => {
    const c = "void F(void)\n{\n  Port = g;\n}\n";
    const at = c.indexOf("Port = g");
    let selected: ModuleRange | undefined;
    const seams: CodePaneSeams = {
      // The app's wiring: the selection made in the dump is reported back to the code panel.
      selectRange: (range) => {
        selected = range;
        view.selectModuleRange(range);
      },
    };
    const view = pane(
      JSON.stringify({
        script_version: 5,
        program: { image_base: "0x0" },
        functions: [
          {
            entry: "0x220",
            name: "F",
            c,
            c_spans: [[at + 7, 1, "global", "0x240"]],
            instructions: [
              { address: "0x220", bytes: "8B 00", mnemonic: "MOV", text: "MOV AX,[0x240]" },
            ],
          },
          {
            entry: "0x230",
            name: "G",
            c: "void G(void)\n{\n}\n",
            instructions: [{ address: "0x230", bytes: "C3", mnemonic: "RET", text: "RET" }],
          },
        ],
        symbols: [{ address: "0x240", name: "g", type: "UINT16", source: "USER_DEFINED" }],
      }),
      teModule(),
      seams
    );
    view.restore(undefined, 0, undefined, true);
    const shown = view.cText();
    if (shown.kind !== "code") throw new Error("no C");
    const link = shown.tokens.find((token) => token.start === at + 7)?.link;
    expect(link?.kind).toBe("bytes");
    if (link === undefined) return;
    view.follow(link);
    expect(selected).toEqual({ start: 0x88, end: 0x8a });
    expect(view.selectedFunction?.name).toBe("F");
    // The dump's report comes through the session host, after the call: still the pane's asking.
    view.selectModuleRange({ start: 0x88, end: 0x8a });
    expect(view.selectedFunction?.name).toBe("F");
    // Another selection ends the asking: the same bytes selected again are the reader's own.
    view.selectModuleRange({ start: 0x68, end: 0x69 });
    expect(view.selectedFunction?.name).toBe("F");
    view.selectModuleRange({ start: 0x88, end: 0x8a });
    expect(view.selectedFunction?.name).toBe("G");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testANameOfDataHasThePanesMenuAndPointsAtItsBytes
  // @upstream-differs the menu's titles and the click itself are the page's; what they hand the
  // app is read here
  it("points at the bytes of a name of data, not only selects them", () => {
    const c = "void F(void)\n{\n  Port = mPort + 7;\n}\n";
    const at = c.indexOf("mPort");
    const pointed: ModuleRange[] = [];
    const selected: ModuleRange[] = [];
    const view = pane(
      JSON.stringify({
        script_version: 5,
        program: { image_base: "0x0" },
        functions: [
          {
            entry: "0x220",
            name: "F",
            c,
            c_spans: [
              [at, 5, "global", "0x230"],
              [c.indexOf("7"), 1, "constant"],
            ],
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
        symbols: [{ address: "0x230", name: "mPort", type: "UINT16", source: "USER_DEFINED" }],
      }),
      teModule(),
      {
        pointBytes: (range) => pointed.push(range),
        selectRange: (range) => selected.push(range),
      }
    );
    view.restore(undefined, 0, undefined, true);
    const shown = view.cText();
    if (shown.kind !== "code") throw new Error("no C");
    const link = shown.tokens.find((token) => token.start === at)?.link;
    if (link === undefined) throw new Error("no link");
    view.follow(link);
    // Both bytes of the UINT16.
    expect(pointed).toEqual([{ start: 0x78, end: 0x7a }]);
    expect(selected).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheStaleBannerIsSaidOutLoud
  it("says the stale banner", () => {
    const view = pane(ARTIFACT, MODULE);
    view.setStale(true);
    expect(view.staleText).toBe("The module changed after this analysis.");
    view.setStale(false);
    expect(view.staleText).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testSelectionCrossesBetweenTheListingAndTheBytes
  it("crosses the selection between the listing and the bytes", () => {
    const ranges: ModuleRange[] = [];
    const focused: ModuleRange[] = [];
    const view = pane(ARTIFACT, teModule(), {
      selectRange: (range) => ranges.push(range),
      focusRange: (range) => focused.push(range),
    });
    view.selectInstruction(0);
    expect(ranges.at(-1)).toEqual({ start: 0x68, end: 0x69 });
    view.selectInstruction(1);
    expect(ranges.at(-1)).toEqual({ start: 0x69, end: 0x6a });

    view.selectModuleRange({ start: 0x68, end: 0x69 });
    expect(view.selectedInstruction?.address.value).toBe(0x220n);

    const selected = ranges.at(-1);
    view.selectFunction(0);
    expect(focused.at(-1)).toEqual({ start: 0x68, end: 0x6a });
    expect(ranges.at(-1)).toEqual(selected);
  });

  // The keys on the grouped list: a heading is chosen as a row is, the code on screen staying;
  // → opens it, ← on a row under it goes up to it, ← on it closes it; the next function chosen
  // ends the heading's choice.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheFunctionOrderSwitchGroupsTheList
  it("chooses a heading as a row and opens and closes it with the side arrows", () => {
    const view = pane(ARTIFACT, teModule());
    view.setFunctionOrder("groups");
    // Divided, what no group holds is under Other, which starts closed.
    view.state.setNodes(
      CodeNodes.make([], new Set(), [{ name: "Elsewhere", description: undefined, functions: [] }])
    );
    expect(view.state.rowCount).toBe(1);
    const shown = view.state.function;
    view.chooseRow(0);
    expect(view.state.function).toBe(shown);
    expect(view.chosenRows).toEqual([0]);
    expect(view.navigatorSideArrow(true)).toBe(true);
    expect(view.state.rowCount).toBe(3);
    expect(view.chosenRows).toEqual([0]);
    expect(view.navigatorSideArrow(true)).toBe(true);
    expect(view.state.rowCount).toBe(3);
    // ↓ walks onto the rows under it, each chosen as a click chooses it.
    view.moveFunctionRow(1);
    view.moveFunctionRow(1);
    expect(view.chosenRows).toEqual([2]);
    expect(view.navigatorSideArrow(false)).toBe(true);
    expect(view.chosenRows).toEqual([0]);
    expect(view.navigatorSideArrow(false)).toBe(true);
    expect(view.state.rowCount).toBe(1);
    expect(view.chosenRows).toEqual([0]);
    view.selectFunction(1);
    expect(view.chosenHeadingRow).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAChangeOfListOrOrderLeavesTheFunctionOnScreen
  it("leaves the function on screen when the list or its order changes", () => {
    const view = pane(ARTIFACT, teModule());
    view.setFunctionOrder("address");
    view.selectFunction(1);
    const shown = view.state.function;
    expect(shown).toBeDefined();
    for (const order of ["groups", "address", "calls", "address"] as const) {
      view.setFunctionOrder(order);
      expect(view.state.function).toBe(shown);
    }
    for (const list of ["strings", "functions"] as const) {
      view.selectList(list);
      expect(view.state.function).toBe(shown);
    }
    expect(view.chosenRows).toEqual([1]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheCallTreeSelectsEveryPlaceOfTheFunction
  // @upstream-differs the rows are read off the controller: no fonts, frames or zoom here; the
  //   clicked way and the arrows are checked besides
  it("moves to the place clicked in the call tree, on another way to the same function", () => {
    const ret = (at: string) => `[{"address":"${at}","bytes":"C3","text":"RET"}]`;
    const shared = `{"script_version":2,"functions":[
      {"entry":"0x100","name":"A","callers":[],"callees":["0x300"],"instructions":${ret("0x100")}},
      {"entry":"0x200","name":"B","callers":[],"callees":["0x300"],"instructions":${ret("0x200")}},
      {"entry":"0x300","name":"Shared","callers":["0x100","0x200"],"callees":[],
       "instructions":${ret("0x300")}}]}`;
    const focused: ModuleRange[] = [];
    const view = pane(shared, teModule(), { focusRange: (range) => focused.push(range) });
    view.setFunctionOrder("calls");
    view.selectFunction(2);
    const way = () => [0, 1, 2, 3].filter((row) => view.state.isOnChosenWay(row));
    expect(view.chosenRows).toEqual([1, 3]);
    expect(way()).toEqual([0, 1]);
    focused.length = 0;
    view.chooseRow(3);
    expect(view.chosenRow).toBe(3);
    expect(view.chosenRows).toEqual([1, 3]);
    expect(way()).toEqual([2, 3]);
    expect(focused).toEqual([]);
    view.chooseRow(1);
    expect(view.chosenRow).toBe(1);
    expect(way()).toEqual([0, 1]);
    // The arrows leave from the place in front, not from the function's last place.
    view.moveFunctionRow(1);
    expect(view.state.function).toBe(1);
    expect(view.chosenRow).toBe(view.state.rowOfFunction(1));
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAClickOnTheChosenFunctionMarksItsZoneAgain
  it("marks the chosen function's zone again on a click", () => {
    const focused: ModuleRange[] = [];
    const view = pane(ARTIFACT, teModule(), { focusRange: (range) => focused.push(range) });
    view.selectFunction(0);
    const row = view.state.rowOfFunction(0);
    expect(row).toBeDefined();
    focused.length = 0;
    view.chooseRow(row ?? -1);
    expect(focused).toEqual([{ start: 0x68, end: 0x6a }]);
  });

  // The screen opening on a function marks its zone without a click.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.focusSelectedFunction
  it("marks the function on screen as the zone without a click", () => {
    const focused: ModuleRange[] = [];
    const view = pane(ARTIFACT, teModule(), { focusRange: (range) => focused.push(range) });
    view.selectFunction(0, false);
    expect(focused).toEqual([]);
    view.focusSelectedFunction();
    expect(focused).toEqual([{ start: 0x68, end: 0x6a }]);
  });

  it("keeps the screen's record and puts it back", () => {
    const view = pane(ARTIFACT);
    view.selectInstruction(2);
    view.showDecompiledC(false);
    const record = view.record();
    expect(record.place).toEqual({ function: "0x355", instruction: "0x355" });
    expect(record.showsC).toBe(false);

    const other = pane(ARTIFACT);
    other.present(record);
    expect(other.selectedFunction?.name).toBe("entry");
    expect(other.state.line).toBe(2);
    expect(other.showsC).toBe(false);
  });
});

/** A pane opened on a cut artifact's index reads a function's code when it is shown. */
describe("the code pane's reading", () => {
  const json = (entry: string, name: string, code: boolean) => {
    const c = `void ${name}(void) { }`;
    const body = code
      ? `"c":"${c}","instructions":[{"address":"${entry}","bytes":"C3","mnemonic":"RET","text":"RET"}]`
      : `"fingerprint":"${CodeArtifact.fingerprint(name, undefined, c)}"`;
    return `{"entry":"${entry}","name":"${name}","size":1,${body}}`;
  };
  const artifact = (code: boolean) =>
    `{"script_version":9,"program":{"image_base":"0x0"},"functions":[${json("0x220", "Alpha", code)},${json("0x330", "Beta", code)}]}`;

  class Loader {
    asked: (bigint[] | undefined)[] = [];
    failing = false;
  }

  const lazyPane = (loader: Loader) => {
    const whole = CodeArtifact.fromData(artifact(true));
    return new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(CodeArtifact.fromData(artifact(false)), new Uint8Array(0x400)),
      {
        loadFunctions: async (entries) => {
          loader.asked.push(entries === undefined ? undefined : [...entries]);
          if (loader.failing) return undefined;
          return whole.functions.filter(
            (fn: CodeFunction) => entries === undefined || entries.has(fn.entry.value)
          );
        },
      }
    );
  };

  const settle = async () => {
    for (let at = 0; at < 20; at++) await Promise.resolve();
  };

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testTheFunctionOnScreenIsReadAloneAndDrawn
  it("reads the function on screen alone and draws it", async () => {
    const loader = new Loader();
    const view = lazyPane(loader);
    expect(shownC(view)).not.toContain("void Alpha");
    expect(view.isReading).toBe(true);
    await settle();
    expect(loader.asked).toEqual([[0x220n]]);
    expect(shownC(view)).toContain("void Alpha(void)");
    expect([...view.model.pendingFunctions]).toEqual([1]);
    expect(view.isReading).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testTheSearchTabReadsEveryFunctionFirst
  it("reads every function before the Search tab searches", async () => {
    const loader = new Loader();
    const view = lazyPane(loader);
    await settle();
    view.searchAllFunctions(textQuery("void"));
    for (
      let tries = 0;
      tries < 400 && (view.isSearchingAll || view.searchItems.length === 0);
      tries++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(
      loader.asked.some(
        (asked) => asked === undefined || (asked.length === 1 && asked[0] === 0x330n)
      )
    ).toBe(true);
    expect(view.searchItems.map((item) => item.name)).toEqual(["Alpha", "Beta"]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testAReadForTheReadingBeforeIsLetGo
  it("lets a read for the reading before go", async () => {
    const loader = new Loader();
    const view = lazyPane(loader);
    const later = CodeArtifact.fromData(
      `{"script_version":9,"program":{"image_base":"0x0"},"functions":[${json("0x220", "Gamma", true)},${json("0x330", "Beta", true)}]}`
    );
    view.adoptReading(manifest(), CodeModel.withModuleBytes(later, undefined));
    await settle();
    expect(loader.asked).toEqual([[0x220n]]);
    expect(view.model.functions.map((fn) => fn.name)).toEqual(["Gamma", "Beta"]);
    expect(shownC(view)).toContain("void Gamma(void)");
    expect(shownC(view)).not.toContain("void Alpha");
  });

  // Whoever waits for a function's code is answered when a new reading takes the pane first: the
  // read it waited for is let go.
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testAWaitForCodeEndsWhenANewReadingArrives
  it("answers a wait for code when a new reading arrives", async () => {
    let release: (() => void) | undefined;
    const view = new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(CodeArtifact.fromData(artifact(false)), new Uint8Array(0x400)),
      {
        loadFunctions: () =>
          new Promise((resolve) => {
            release = () => resolve(undefined);
          }),
      }
    );
    await settle();
    let answered = false;
    void view.readCode({ function: CodeAddress.fromHex("0x330") }).then(() => {
      answered = true;
    });
    await settle();
    expect(release, "the read is under way").toBeDefined();
    expect(answered).toBe(false);
    view.adoptReading(
      manifest(),
      CodeModel.withModuleBytes(CodeArtifact.fromData(artifact(true)), undefined)
    );
    await settle();
    expect(answered).toBe(true);
    release?.();
    await settle();
  });

  // The one wait of the pane's own that is answered so: a search that was reading every function.
  // With the Search tab behind, no record asks for it again.
  // @web-only upstream's search compares the words alone, and has no run to be let go of
  it("searches the new reading when one arrives while every function is read", async () => {
    let release: (() => void) | undefined;
    const view = new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(CodeArtifact.fromData(artifact(false)), new Uint8Array(0x400)),
      {
        loadFunctions: () =>
          new Promise((resolve) => {
            release = () => resolve(undefined);
          }),
      }
    );
    view.searchAllFunctions(textQuery("void"));
    await settle();
    expect(view.searchSummary).toBe("Reading all functions…");
    view.showSearchTab(false);
    view.adoptReading(
      manifest(),
      CodeModel.withModuleBytes(CodeArtifact.fromData(artifact(true)), undefined)
    );
    let finished = 0;
    view.onSearchAllFinished = () => {
      finished += 1;
    };
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.searchSummary).not.toBe("Reading all functions…");
    expect(view.isSearchingAll).toBe(false);
    expect(view.searchItems.length).toBeGreaterThan(0);
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(finished, "the words are searched once").toBe(1);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testAFailedReadSaysSoAndTriesAgainOnReturn
  it("says a failed read and tries again on return", async () => {
    const loader = new Loader();
    loader.failing = true;
    const view = lazyPane(loader);
    await settle();
    expect(shownC(view)).toContain("has not been read");
    expect(loader.asked.length).toBe(1);

    loader.failing = false;
    view.follow({ kind: "function", index: 1 });
    await settle();
    expect(shownC(view)).toContain("void Beta(void)");
    view.follow({ kind: "function", index: 0 });
    await settle();
    expect(shownC(view)).toContain("void Alpha(void)");
    expect(view.model.pendingFunctions.size).toBe(0);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testAFunctionOpenedUnreadIsFlashedOnceRead
  it("flashes a function opened unread once it is read", async () => {
    const loader = new Loader();
    const view = lazyPane(loader);
    await settle();
    view.restore(undefined, 0, undefined, true);
    view.follow({ kind: "function", index: 1 });
    expect(view.lastFlash).toBeUndefined();
    await settle();
    const text = shownC(view);
    expect(view.lastFlash).toMatchObject({
      kind: "c",
      range: { start: text.indexOf("Beta"), length: 4 },
    });
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testALineKeptSurvivesTheWaitForTheCode
  it("keeps a line through the wait for the code", async () => {
    const loader = new Loader();
    const view = lazyPane(loader);
    view.restoreTopLines({ "0x220": 20 });
    expect(view.topLinePositions["0x220"]).toBe(20);
    await settle();
    expect(shownC(view)).toContain("void Alpha(void)");
    expect(view.topLineOfShownFunction).toBe(20);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testAWholeArtifactIsNeverRead
  it("never reads a whole artifact", async () => {
    const asked: unknown[] = [];
    const view = new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(CodeArtifact.fromData(artifact(true)), new Uint8Array(0x400)),
      {
        loadFunctions: async (entries) => {
          asked.push(entries);
          return undefined;
        },
      }
    );
    await settle();
    expect(asked).toEqual([]);
    expect(view.isReading).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneLazyReadingTests.swift#CodePaneLazyReadingTests.testASelectionIsNotCarriedToAnotherFunction
  it("carries no selection to another function", async () => {
    const loader = new Loader();
    const view = lazyPane(loader);
    view.restore(undefined, 0, undefined, true);
    await settle();
    view.cSelection = { start: 5, length: 5 };
    view.follow({ kind: "function", index: 1 });
    expect(view.cSelection).toBeUndefined();
    await settle();
    expect(shownC(view)).toContain("void Beta");
    expect(view.cSelection).toBeUndefined();
    view.cSelection = { start: 5, length: 4 };
    view.goBack();
    await settle();
    expect(shownC(view)).toContain("void Alpha");
    expect(view.cSelection).toBeUndefined();
    view.goForward();
    await settle();
    expect(view.cSelection).toBeUndefined();
  });
});
