import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type AgentAnnotation, AnnotationCode } from "@/core/agent/agentAnnotation";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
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
import * as Test from "@/firmware/testing/testImage";
import {
  addAnnotation,
  allAnnotations,
  annotationsToStore,
  claimAnnotationId,
  fileIdentityOf,
} from "@/state/agent/agentAnnotationStore";
import { showsCode } from "@/state/codeScreen";
import { readyFirmware } from "@/state/firmwareReady";
import { firmwareFor, firmwareNodeAt, reachFirmwarePaths } from "@/state/firmwareStore";
import type { PartId } from "@/state/paneId";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import { workspaceStore } from "@/state/workspaceStore";
import { type CodeAnalyses, installCodeAnalyses } from "@/tools/codeAnalysisSource";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import { applyCodeNotes } from "@/ui/code/CodeScreenView";
import type { CodeNote } from "@/ui/code/codeNote";
import { CodePaneController } from "@/ui/code/codePaneController";

/**
 * The annotations on a module's code in its Code panel (`Design/CODE_ANALYSIS_CLIENT.md`, stage
 * 9): a mark beside the function in the list, the title at the end of the instruction's row, the
 * notes heading the C; the row's menus opening them and adding one; and the person's note made
 * there, kept in the dump the panel was opened over.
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

const manifest = (): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(teModule()), size: 16, name: "CpuPei", kind: "TE" },
  recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8("a")), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt: "2026-10-25T15:00:00+00:00",
  stats: AnalysisStats.make(),
});

/** A call from one function to the next: upstream's `linkedArtifact`. */
const linkedArtifact = () =>
  CodeArtifact.fromData(
    JSON.stringify({
      script_version: 3,
      ghidra: "12.1.2",
      program: { image_base: "0x0" },
      functions: [
        {
          entry: "0x220",
          name: "FUN_00000220",
          c: "void FUN_00000220(void)\n{\n  entry();\n}\n",
          instructions: [
            { address: "0x220", bytes: "56", mnemonic: "PUSH", text: "PUSH ESI" },
            {
              address: "0x221",
              bytes: "E8 00",
              mnemonic: "CALL",
              text: "CALL 0x00000222",
              references: [{ to: "0x222", type: "UNCONDITIONAL_CALL" }],
            },
          ],
        },
        {
          entry: "0x222",
          name: "entry",
          c: "void entry(void)\n{\n}\n",
          instructions: [{ address: "0x222", bytes: "C3", mnemonic: "RET", text: "RET" }],
        },
      ],
    })
  );

describe("the annotations in the code", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testAnnotationsShowAtTheirPlaceInTheCode
  it("shows each at its place: the instruction's row, the function's row and its C", () => {
    const pane = new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(linkedArtifact(), teModule())
    );
    pane.setNotes([
      {
        id: "a1",
        title: "Saves ESI",
        note: "",
        location: { address: new CodeAddress(0x220n) },
        byPerson: false,
      },
      {
        id: "a2",
        title: "The caller",
        note: "Calls entry.",
        location: { function: new CodeAddress(0x220n) },
        byPerson: true,
      },
    ]);
    pane.selectFunction(0);
    const [row] = pane.listing();
    expect(row?.text.endsWith("◆ a1 Saves ESI")).toBe(true);
    // The note's words in its author's hue.
    expect(row?.tokens.at(-1)).toMatchObject({ kind: "note", length: "◆ a1 Saves ESI".length });
    pane.showDecompiledC(true);
    const shown = pane.cText();
    expect(
      shown.text.startsWith("// ◆ a1 Saves ESI @ 0x68\n// ◆ a2 The caller — Calls entry.\n\n")
    ).toBe(true);
    expect(shown.text.endsWith("void FUN_00000220(void)\n{\n  entry();\n}\n")).toBe(true);
    // The function's row wears the mark of both, its menu opens the one on the function itself.
    expect(pane.notesOnFunction(0).map((note) => note.id)).toEqual(["a1", "a2"]);
    expect(pane.rowMenu(0)?.notes.map((note) => note.title)).toEqual(["The caller"]);
    expect(pane.listingMenu(0)?.notes.map((note) => note.title)).toEqual(["Saves ESI"]);
    // Without the app's form there is nothing to add; with it, the place and its name.
    expect(pane.rowMenu(0)?.annotate).toBeUndefined();
    expect(pane.listingMenu(1)).toBeUndefined();
    const asked: string[] = [];
    pane.onAnnotate = (location, name) =>
      asked.push(`${location.function?.description} ${location.address?.description} ${name}`);
    pane.rowMenu(0)?.annotate?.();
    pane.listingMenu(1)?.annotate?.();
    expect(asked).toEqual([
      "0x220 undefined FUN_00000220",
      `0x220 0x221 FUN_00000220 @ ${pane.model.displayAddress(new CodeAddress(0x221n))}`,
    ]);
    const opened: string[] = [];
    pane.onOpenNote = (id) => opened.push(id);
    pane.listingMenu(0)?.notes[0]?.open();
    expect(opened).toEqual(["a1"]);
  });

  // The C on screen begins with the notes: what is found in the function's own C is found past
  // them.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.cShift
  it("finds the function's own C past the notes heading it", () => {
    const pane = new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(linkedArtifact(), teModule())
    );
    pane.selectFunction(0);
    pane.showDecompiledC(true);
    const bare = pane.cText().text;
    const call = bare.indexOf("entry();");
    const before = pane.cText().kind === "code" ? pane.cText() : undefined;
    pane.setNotes([
      {
        id: "a2",
        title: "The caller",
        note: "",
        location: { function: new CodeAddress(0x220n) },
        byPerson: true,
      },
    ]);
    const shift = pane.cShift;
    expect(shift).toBe("// ◆ a2 The caller\n\n".length);
    const shown = pane.cText();
    // Every token of the C is where it was, the notes' length further on.
    const link = (text: typeof before) =>
      text?.kind === "code"
        ? text.tokens.find((token) => token.link?.kind === "function")
        : undefined;
    expect(link(shown.kind === "code" ? shown : undefined)?.start).toBe(
      (link(before)?.start ?? 0) + shift
    );
    expect(shown.text.slice(call + shift).startsWith("entry();")).toBe(true);
    // Notes put again as they were change nothing.
    const version = pane.cText().text;
    pane.setNotes([...pane.notes]);
    expect(pane.cText().text).toBe(version);
  });

  // Notes coming or going draw the C again under them: nothing of the text before stays selected,
  // where it would cover other characters now.
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.setNotes
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateC
  it("selects nothing of the C once notes come or go", () => {
    const pane = new CodePaneController(
      manifest(),
      CodeModel.withModuleBytes(linkedArtifact(), teModule())
    );
    pane.selectFunction(0);
    pane.showDecompiledC(true);
    const selected = () => {
      const range = pane.cSelection;
      return range === undefined ? "" : pane.cTextOf(range);
    };
    pane.selectInC({ start: 0, length: 4 });
    expect(selected()).toBe("void");
    const note: CodeNote = {
      id: "a2",
      title: "The caller",
      note: "",
      location: { function: new CodeAddress(0x220n) },
      byPerson: true,
    };
    pane.setNotes([note, { ...note, id: "a3" }]);
    expect(selected()).toBe("");
    const own = pane.cText().text.indexOf("void");
    pane.selectInC({ start: own, length: 4 });
    expect(selected()).toBe("void");
    pane.setNotes([]);
    expect(selected()).toBe("");
  });
});

// The person's note made from the code panel, in the dump the panel was opened over.
describe("Add Annotation… in the code panel", () => {
  const agent = setUpFirmwareAgent();
  const MODULE = teModule();
  const DIGEST = (() => {
    const found = UEFICodeCandidates.module(MODULE);
    const digest = found === undefined ? undefined : SHA256Digest.fromHex(found.digest);
    if (digest === undefined) throw new Error("not a module");
    return digest;
  })();
  const artifact = () =>
    CodeArtifact.fromData(
      encodeUtf8(
        `{"script_version":5,"ghidra":"12.1.2","program":{"image_base":"0x0"},"functions":[` +
          `{"entry":"0x220","name":"FUN_00000220","instructions":[` +
          `{"address":"0x220","bytes":"56","mnemonic":"PUSH","text":"PUSH ESI"}]},` +
          `{"entry":"0x230","name":"entry","instructions":[` +
          `{"address":"0x230","bytes":"C3","mnemonic":"RET","text":"RET"}]}]}`
      )
    );
  const analysis = (): AnalysisManifest => ({
    schema: CodeAnalysisSchema.current,
    module: { sha256: DIGEST, size: MODULE.length, name: "CpuPei" },
    recipe: {
      id: "code-v5-ghidra-12.1.2",
      exporter: 5,
      ghidra: "12.1.2",
      script: "ExportCode.java",
    },
    artifact: { sha256: SHA256Digest.of(encodeUtf8("artifact")), size: 1, mediaType: "x" },
    source: {},
    analyzedAt: "2026-12-18T00:00:00Z",
    stats: AnalysisStats.make(),
    reading: { project: "p", rev: 1 },
  });
  const shell = (): CodeAnalyses => {
    const refused = () => Promise.reject(new Error("not asked"));
    return {
      available: true,
      index: new CodeAnalysisIndex([analysis()]),
      object: refused,
      artifact: async () => artifact(),
      functions: refused,
      reviewHistory: () => Promise.resolve(undefined),
      revisionCode: refused,
      restore: refused,
      guidRegistry: refused,
      registerPins: () => Promise.resolve(new Map()),
      codeIndex: { record: refused, nodes: refused, parts: refused },
    };
  };
  const image = () =>
    Test.image({
      volume: Test.volume({
        files: [
          Test.sectionedFile({
            type: 0x06,
            sections: [Test.section({ type: 0x12, body: MODULE })],
          }),
        ],
      }),
    });
  const until = async (done: () => boolean) => {
    for (let tries = 0; tries < 200 && !done(); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };

  beforeAll(() => {
    vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
  });

  afterEach(() => {
    installCodeAnalyses();
  });

  /** Pane A's dump with an agent's note on the module's code, and the Code panel it opens. */
  const openPanel = async (): Promise<{ panel: PartId; node: string }> => {
    installCodeAnalyses(shell());
    agent.open(image());
    await readyFirmware("a");
    await reachFirmwarePaths("a", [[0, 0, 0]]);
    const found = firmwareNodeAt(firmwareFor("a")?.roots ?? [], [0, 0, 0]);
    const node = found?.id.join(".") ?? "";
    const identity = fileIdentityOf("a");
    if (identity === undefined) throw new Error("no file in pane A");
    const opening: AgentAnnotation = {
      id: claimAnnotationId(),
      file: { kind: "disk", identity },
      range: undefined,
      node,
      title: "Opening",
      note: "",
      decoded: undefined,
      relatedTo: [],
      site: undefined,
      author: "agent",
      code: {
        module: DIGEST.hex,
        moduleName: "CpuPei",
        function: "0x220",
        functionName: "FUN_00000220",
      },
    };
    addAnnotation(opening, false);
    await agent.service.annotationTools.show(opening.id, true);
    const parts = () => Object.entries(workspaceStore.getSnapshot().parts);
    await until(() => parts().some(([, part]) => showsCode(part?.code)));
    const [panel] = parts().find(([, part]) => showsCode(part?.code)) ?? [];
    if (panel === undefined) throw new Error("no Code panel");
    return { panel: panel as PartId, node };
  };

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testThePersonAnnotatesCodeFromTheCodePanel
  // @upstream-differs the panel is opened by a note's double click, `open_code` being G143's; what
  // reaches the panel is read off a pane given the store's notes, as the panel's view gives them
  it("keeps the note in the dump the panel was opened over, and shows it there", async () => {
    const { panel, node } = await openPanel();
    const model = CodeModel.withModuleBytes(artifact(), MODULE);
    const id = await agent.service.annotationTools.addCodeNote(
      "Mine",
      "",
      { function: new CodeAddress(0x230n) },
      panel,
      { manifest: analysis(), model }
    );
    const annotation = allAnnotations().find((one) => one.id === id);
    expect(annotation?.author).toBe("person");
    expect(annotation?.code?.functionName).toBe("entry");
    expect(annotation?.code === undefined ? "" : AnnotationCode.label(annotation.code)).toBe(
      "CpuPei ▸ entry"
    );
    expect(annotation?.node).toBe(node);
    // The function's bytes, where the module's image is the file's own.
    expect(annotation?.range).toBeDefined();

    const pane = new CodePaneController(analysis(), model);
    applyCodeNotes(pane);
    expect(pane.notes.map((note) => note.title)).toEqual(["Opening", "Mine"]);
    expect(pane.notes.map((note) => note.byPerson)).toEqual([false, true]);
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testThePersonsNoteOnARecordOfTheCode
  // @upstream-differs the panel is opened by a note's double click, `open_code` being G143's; the
  // note is kept through the database's copy of what is written, where upstream codes it as JSON
  it("keeps a note on a record of the code by the record, names it on its card, and shows it", async () => {
    const { panel } = await openPanel();
    const model = CodeModel.withModuleBytes(artifact(), MODULE);
    const id = await agent.service.annotationTools.addCodeNote(
      "Mine",
      "",
      { record: "type:FAN" },
      panel,
      { manifest: analysis(), model },
      "FAN"
    );
    const annotation = allAnnotations().find((one) => one.id === id);
    expect(annotation?.code === undefined ? "" : AnnotationCode.label(annotation.code)).toBe(
      "CpuPei ▸ FAN"
    );
    expect(annotation?.range).toBeUndefined();
    // An agent is told the record, not a function.
    // @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.describe
    if (annotation === undefined) throw new Error("no annotation");
    expect((agent.service.annotationTools.describe(annotation) as { code?: unknown }).code).toEqual(
      {
        module: "CpuPei",
        sha256: DIGEST.hex,
        record: "FAN",
      }
    );
    const stored = annotationsToStore().annotations.find((one) => one.id === id);
    const back = structuredClone(stored)?.code;
    expect(back === undefined ? undefined : AnnotationCode.location(back)).toEqual({
      record: "type:FAN",
    });

    const pane = new CodePaneController(analysis(), model);
    applyCodeNotes(pane);
    expect(pane.notes.find((note) => note.title === "Mine")?.location.record).toBe("type:FAN");
  });
});
