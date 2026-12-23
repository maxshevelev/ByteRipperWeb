import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import { type CodeNode, CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import { CodeReadinessDisplay } from "@/tools/codeReadinessDisplay";
import { codeReadinessOf, codeReadinessWords } from "@/tools/toolRowMarks";
import { headerGroup, headerMark, recipeSummary, reviewDetail } from "@/ui/code/CodePane";
import { CodeNavigatorIcon } from "@/ui/code/codeNavigatorMarks";
import { CodePaneController } from "@/ui/code/codePaneController";

/**
 * The marks before the module's name in the navigator's head and before the function's name in
 * the header over the code.
 */

/** The page's storage, kept in memory: Node has none of its own. */
function memoryStorage(): Storage {
  const held = new Map<string, string>();
  return {
    get length() {
      return held.size;
    },
    clear: () => held.clear(),
    getItem: (key) => held.get(key) ?? null,
    key: (index) => [...held.keys()][index] ?? null,
    removeItem: (key) => void held.delete(key),
    setItem: (key, value) => void held.set(key, value),
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const manifest = (reading?: AnalysisManifest["reading"]): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
  ...(reading === undefined ? {} : { reading }),
});

const artifact = (functions: Record<string, unknown>[]): CodeArtifact =>
  CodeArtifact.fromData(
    JSON.stringify({ script_version: 9, program: { image_base: "0x0" }, functions })
  );

const pane = (shown: AnalysisManifest, code: CodeArtifact): CodePaneController =>
  new CodePaneController(shown, CodeModel.withModuleBytes(code, teModule()));

const own = artifact([
  {
    entry: "0x220",
    name: "FUN_00000220",
    review_level: "partial",
    review_gaps: ["name", "plate"],
    instructions: [],
  },
]);

describe("the module's marks", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheTitleShowsReadinessAndOriginBeforeTheName
  // @upstream-differs without a window: what the marks say is read from the pane, not their
  // places, which the stylesheet lays out
  it("shows how far the review has got and whose code it is before the name", () => {
    const reviewed = manifest({ rev: 3, origin: { category: "amd", confidence: "inferred" } });
    const view = pane(reviewed, own);
    expect(view.moduleMarks.origin).toBe("AMD");
    expect(view.moduleMarks.readiness).toBe(
      codeReadinessWords(codeReadinessOf(AnalysisManifest.reviewProgress(reviewed)))
    );

    // No review: the empty circle, no origin.
    const plain = pane(manifest(), own);
    expect(plain.moduleMarks.readiness).toBe(codeReadinessWords("mechanical"));
    expect(plain.moduleMarks.origin).toBeUndefined();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheTitleCircleFollowsTheSetting
  it("takes the circle away while Settings has it switched off, and keeps the origin", () => {
    const reviewed = manifest({ rev: 3, origin: { category: "amd", confidence: "inferred" } });
    const view = pane(reviewed, own);
    const words = codeReadinessWords(codeReadinessOf(AnalysisManifest.reviewProgress(reviewed)));
    expect(view.moduleMarks.readiness).toBe(words);

    CodeReadinessDisplay.set(false);
    expect(view.moduleMarks.readiness).toBeUndefined();
    expect(view.moduleMarks.origin).toBe("AMD");
    const opened = pane(reviewed, own);
    expect(opened.moduleMarks.readiness).toBeUndefined();

    CodeReadinessDisplay.set(true);
    expect(view.moduleMarks.readiness).toBe(words);
  });
});

describe("the function's mark in the header", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheHeaderReadsModuleRevisionAndFunction
  // @upstream-differs the mark and its hover alone: the header's layout is the stylesheet's
  it("stands before the function's name and says where its review stands", () => {
    const view = pane(manifest({ rev: 14 }), own);
    view.selectFunction(0);
    const fn = view.model.functions[0];
    if (fn === undefined) throw new Error("no function");
    const mark = headerMark(view);
    expect(mark?.marks).toEqual([CodeNavigatorIcon.partialFunction]);
    expect(mark?.detail).toBe(reviewDetail(fn));
    expect(mark?.detail).toBe(
      "Review: partly reviewed — the name is a placeholder, missing plate comment"
    );
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheLibraryRegistryShowsOnTheBadgeTheHoverAndTheHeader
  // @upstream-differs the header's half; the list's is in codeNavigatorLibrary.test.ts
  it("carries the badge of a library function, with what the registry says", () => {
    const code = artifact([
      { entry: "0x100", name: "CopyGuid", instructions: [] },
      { entry: "0x500", name: "OwnWork", review_level: "full", instructions: [] },
    ]);
    const linked = code.functions[0];
    if (linked === undefined) throw new Error("no function");
    // What the library registry's view sets on a function it holds.
    code.functions[0] = {
      ...linked,
      reviewLevel: "library",
      libraryKind: "edk2",
      libraryEntry: { id: "10-a-b", version: 1, codes: [] },
    } as typeof linked;
    const view = pane(manifest(), code);
    const at = view.model.functions.findIndex((fn) => fn.name === "CopyGuid");
    view.selectFunction(at);
    const mark = headerMark(view);
    expect(mark?.marks).toEqual([CodeNavigatorIcon.library("EDK2"), CodeNavigatorIcon.function]);
    expect(mark?.detail).toBe(
      "Shared library function. Stored in the library registry, entry version 1"
    );
    view.selectFunction(view.model.functions.findIndex((fn) => fn.name === "OwnWork"));
    expect(headerMark(view)?.marks).toEqual([CodeNavigatorIcon.function]);
    expect(headerMark(view)?.detail).toBe("Review: fully reviewed");
  });
});

describe("a shared type's mark in the header", () => {
  // No library to badge: Shared Libraries' own mark, where it stands, before the kind's plain sign
  // its row wears; a named library's type wears its library's badge.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateFunctionMark
  // @web-only upstream's view keeps its header's image to itself, and has no test of it
  it("wears Shared Libraries' mark when no library is named", () => {
    const view = pane(manifest(), own);
    const type = (name: string): CodeNode => ({
      kind: "type",
      name,
      c: `typedef int ${name};`,
      level: "library",
      gaps: [],
      address: undefined,
    });
    view.indexNowForTests(
      CodeNodes.make(
        [
          { ...type("AMD_HEAP_NODE"), unnamedLibrary: true },
          { ...type("AMD_CPM"), library: "amd" },
        ],
        new Set()
      )
    );
    view.selectNode(0);
    expect(headerMark(view)?.marks).toEqual([
      CodeNavigatorIcon.group("library"),
      CodeNavigatorIcon.node("type", "full"),
    ]);
    view.selectNode(1);
    expect(headerMark(view)?.marks).toEqual([
      CodeNavigatorIcon.library("AMD"),
      CodeNavigatorIcon.node("type", "full"),
    ]);
  });
});

describe("the review's group in the header", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheHeaderNamesTheGroupBeforeTheName
  it("names the group before the function or the node, its description on the pointer", () => {
    const view = pane(
      manifest(),
      artifact([
        { entry: "0x220", name: "FanSet", instructions: [] },
        { entry: "0x300", name: "PowerOn", instructions: [] },
      ])
    );
    const entry = view.model.functions[0]?.entry;
    if (entry === undefined) throw new Error("no function");
    // The index arrives while the function is on screen: the header takes the group then.
    view.selectFunction(0);
    expect(headerGroup(view)).toBeUndefined();
    const grouped: CodeNode = {
      kind: "constant",
      name: "FAN_MODE",
      c: "enum FAN_MODE { FanAuto = 0 };",
      level: "full",
      gaps: [],
      address: undefined,
      group: "Fan",
    };
    const loose: CodeNode = {
      kind: "type",
      name: "LOOSE_T",
      c: "typedef int LOOSE_T;",
      level: "full",
      gaps: [],
      address: undefined,
    };
    view.indexNowForTests(
      CodeNodes.make([grouped, loose], new Set(), [
        { name: "Fan", description: "The fan.", functions: [entry] },
      ])
    );
    expect(headerGroup(view)).toEqual({ text: "Fan \u203A", words: "The fan." });
    expect(view.groupName({ function: 0 })).toBe("Fan");
    const at = (name: string) => view.state.nodes.nodes.findIndex((node) => node.name === name);
    expect(view.groupName({ node: at("FAN_MODE") })).toBe("Fan");
    expect(view.groupName({ node: at("LOOSE_T") })).toBeUndefined();
    view.selectNode(at("FAN_MODE"));
    expect(headerGroup(view)?.text).toBe("Fan \u203A");
    view.selectNode(at("LOOSE_T"));
    expect(headerGroup(view)).toBeUndefined();
    view.selectFunction(1);
    expect(headerGroup(view)).toBeUndefined();
  });

  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateGroupInHeader
  it("says so when the review has not described the group", () => {
    const view = pane(manifest(), artifact([{ entry: "0x220", name: "FanSet", instructions: [] }]));
    const entry = view.model.functions[0]?.entry;
    if (entry === undefined) throw new Error("no function");
    view.selectFunction(0);
    view.indexNowForTests(
      CodeNodes.make([], new Set(), [{ name: "Power", description: "", functions: [entry] }])
    );
    expect(headerGroup(view)?.words).toBe("The review has not described this group.");
  });
});

describe("the versions line", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheHeaderReadsModuleRevisionAndFunction
  // @upstream-differs the line's words alone: its place and size are the stylesheet's
  it("names the analysis and the Ghidra version it ran in", () => {
    expect(recipeSummary(manifest())).toBe("code-v2 · Ghidra 12.1.2");
    const plain = manifest();
    expect(
      recipeSummary({ ...plain, recipe: { ...plain.recipe, id: "custom", ghidra: undefined } })
    ).toBe("custom");
    expect(recipeSummary({ ...plain, recipe: { ...plain.recipe, ghidra: "" } })).toBe("code-v2");
  });
});
