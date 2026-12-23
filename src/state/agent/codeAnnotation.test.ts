import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type AgentAnnotation, AnnotationCode } from "@/core/agent/agentAnnotation";
import { type Json, member } from "@/core/agent/json";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeLocation } from "@/core/codeAnalysis/codeLocation";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import * as Test from "@/firmware/testing/testImage";
import { memoryKeyValueStore } from "@/platform/storage/keyValueStore";
import {
  addAnnotation,
  agentAnnotationStore,
  allAnnotations,
  annotationsToStore,
  claimAnnotationId,
  discardAnnotationsForTesting,
  fileIdentityOf,
  refreshCodeNames,
  restoreAnnotations,
  setAnnotationsStorage,
} from "@/state/agent/agentAnnotationStore";
import { showsCode } from "@/state/codeScreen";
import { readyFirmware } from "@/state/firmwareReady";
import { firmwareFor, firmwareNodeAt, reachFirmwarePaths } from "@/state/firmwareStore";
import { noticeStore } from "@/state/noticeStore";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import { workspaceStore } from "@/state/workspaceStore";
import { type CodeAnalyses, installCodeAnalyses } from "@/tools/codeAnalysisSource";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";

/**
 * An annotation on a place in a module's code (`Design/CODE_ANALYSIS_CLIENT.md`, stage 9): kept
 * between visits as an optional field — what was kept before there were any still reads — told an
 * agent as `code`, opening the module's Code panel at its place, and naming its function as the
 * module's analysis does now.
 *
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testACodeAnnotationIsKeptBetweenLaunches
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testAnAnnotationOnCodeOpensTheCodePanelThere
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testACodeAnnotationNamesItsFunctionAsTheAnalysisDoesNow
 * @upstream-differs the annotation is put in the store as the code pane's Add Annotation… and the
 * agent's `function` form will make it (9b, G143); the rename comes as the app's index changing
 */

const agent = setUpFirmwareAgent();

const MODULE = teModule();
const DIGEST = (() => {
  const found = UEFICodeCandidates.module(MODULE);
  const digest = found === undefined ? undefined : SHA256Digest.fromHex(found.digest);
  if (digest === undefined) throw new Error("not a module");
  return digest;
})();

const artifactNaming = (name: string) =>
  CodeArtifact.fromData(
    encodeUtf8(
      `{"script_version":5,"ghidra":"12.1.2","program":{"image_base":"0x0"},"functions":[` +
        `{"entry":"0x220","name":"${name}","instructions":[` +
        `{"address":"0x220","bytes":"56","mnemonic":"PUSH","text":"PUSH ESI"},` +
        `{"address":"0x221","bytes":"57","mnemonic":"PUSH","text":"PUSH EDI"}]},` +
        `{"entry":"0x230","name":"entry","instructions":[` +
        `{"address":"0x230","bytes":"C3","mnemonic":"RET","text":"RET"}]}]}`
    )
  );

const manifestOf = (digest: SHA256Digest, rev = 1): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: digest, size: MODULE.length, name: "CpuPei" },
  recipe: { id: "code-v5-ghidra-12.1.2", exporter: 5, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: {
    sha256: SHA256Digest.of(encodeUtf8(`artifact ${rev}`)),
    size: 1,
    mediaType: "application/json",
  },
  source: {},
  analyzedAt: "2026-12-18T00:00:00Z",
  stats: AnalysisStats.make(),
  reading: { project: "p", rev },
});

/** The shell's client over one analysis of `digest` whose function 0x220 is called `name`. */
function shell(digest: SHA256Digest, name = "FUN_00000220", rev = 1): CodeAnalyses {
  const refused = () => Promise.reject(new Error("not asked"));
  return {
    available: true,
    index: new CodeAnalysisIndex([manifestOf(digest, rev)]),
    object: refused,
    artifact: async () => artifactNaming(name),
    functions: refused,
    reviewHistory: () => Promise.resolve(undefined),
    revisionCode: refused,
    restore: refused,
    guidRegistry: refused,
    registerPins: () => Promise.resolve(new Map()),
    codeIndex: { record: refused, nodes: refused, parts: refused },
  };
}

/** A PEIM holding the TE module. */
const image = () =>
  Test.image({
    volume: Test.volume({
      files: [
        Test.sectionedFile({ type: 0x06, sections: [Test.section({ type: 0x12, body: MODULE })] }),
      ],
    }),
  });

/** The id of the TE image section in pane A's tree: the volume's file's only section. */
async function moduleNode(): Promise<string> {
  await readyFirmware("a");
  await reachFirmwarePaths("a", [[0, 0, 0]]);
  const roots = firmwareFor("a")?.roots ?? [];
  const found = firmwareNodeAt(roots, [0, 0, 0]);
  if (found?.kind !== "section" || found.subtype !== 0x12) throw new Error("no TE section");
  return found.id.join(".");
}

const CODE: AnnotationCode = {
  module: DIGEST.hex,
  moduleName: "CpuPei",
  function: "0x220",
  functionName: "FUN_00000220",
  address: "0x221",
};

/** A code annotation on pane A's file, at the module's image node. */
function annotateCode(node: string, code: AnnotationCode = CODE): string {
  const identity = fileIdentityOf("a");
  if (identity === undefined) throw new Error("no file in pane A");
  const id = claimAnnotationId();
  const annotation: AgentAnnotation = {
    id,
    file: { kind: "disk", identity },
    range: undefined,
    node,
    title: "Reads ESI",
    note: "The first instruction.",
    decoded: undefined,
    relatedTo: [],
    site: undefined,
    author: "person",
    code,
  };
  addAnnotation(annotation, false);
  return id;
}

/** The Code panel's part, when one is open. */
const codePart = () =>
  Object.values(workspaceStore.getSnapshot().parts).find((part) => showsCode(part?.code));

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
  noticeStore.update(() => ({ current: undefined, leaving: undefined }));
});

describe("an annotation on code", () => {
  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testACodeAnnotationIsKeptBetweenLaunches
  it("is kept between visits, its place with it", async () => {
    const database = memoryKeyValueStore();
    setAnnotationsStorage(database);
    await restoreAnnotations();
    addAnnotation(
      {
        id: claimAnnotationId(),
        file: {
          kind: "disk",
          identity: { name: "x.bin", size: 16, modified: 1, path: "/tmp/x.bin" },
        },
        range: undefined,
        node: "0.0.0",
        title: "T",
        note: "",
        decoded: undefined,
        relatedTo: [],
        site: undefined,
        author: "agent",
        code: { ...CODE, module: "a".repeat(64) },
      },
      false
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await database.get<unknown>("annotations")).toEqual(annotationsToStore());

    discardAnnotationsForTesting();
    await restoreAnnotations();
    const [back] = allAnnotations();
    expect(back?.code).toEqual({ ...CODE, module: "a".repeat(64) });
    const location = back?.code === undefined ? undefined : AnnotationCode.location(back.code);
    expect(
      location !== undefined &&
        CodeLocation.equals(location, {
          function: new CodeAddress(0x220n),
          address: new CodeAddress(0x221n),
        })
    ).toBe(true);
    expect(back?.code === undefined ? "" : AnnotationCode.label(back.code)).toBe(
      "CpuPei ▸ FUN_00000220 @ 0x221"
    );
  });

  // What was kept before there were annotations on code reads as it did: no code place.
  // @upstream ByteRipperApp/Notes/AnnotationsFile.swift#AnnotationsFile.Stored.code
  it("leaves what was kept before the stage reading as before", async () => {
    discardAnnotationsForTesting();
    const database = memoryKeyValueStore();
    await database.put("annotations", {
      annotations: [
        {
          id: "a1",
          identity: { name: "a.rom", size: 16, modified: 1, path: "/a.rom" },
          range: [0, 4],
          node: undefined,
          title: "Old",
          note: "",
          decoded: undefined,
          relatedTo: [],
          site: undefined,
          author: "person",
        },
      ],
      order: ["a1"],
      fresh: [],
      unseen: [],
      nextId: 2,
    });
    setAnnotationsStorage(database);
    await restoreAnnotations();
    const [old] = allAnnotations();
    expect(old?.title).toBe("Old");
    expect(old?.range).toEqual([0, 4]);
    expect(old?.code).toBeUndefined();
    // Written again, it gains no field it did not have.
    expect(annotationsToStore().annotations[0]).not.toHaveProperty("code");
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testAnAnnotationOnCodeOpensTheCodePanelThere
  it("tells an agent its place in the code, and opens the Code panel there", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const id = annotateCode(node);

    const listed = (await agent.call("annotations")).json as Json;
    const [described] = member(listed, "annotations") as Json[];
    expect(member(described, "code")).toEqual({
      module: "CpuPei",
      sha256: DIGEST.hex,
      function: "FUN_00000220",
      entry: "0x220",
      address: "0x221",
    });
    expect(member(described, "node")).toBe(node);

    await agent.service.annotationTools.show(id, true);
    await until(() => codePart() !== undefined);
    const code = codePart()?.code;
    expect(showsCode(code)).toBe(true);
    if (!showsCode(code)) return;
    expect(code.screen.manifest.module.sha256.hex).toBe(DIGEST.hex);
    expect(code.screen.kept.place).toEqual({ function: "0x220", instruction: "0x221" });
  });

  // A module whose bytes have changed since the note was made is not the note's: it says so.
  // @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.openCode
  it("says when the module's bytes are no longer the ones it was made on", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const id = annotateCode(node, { ...CODE, module: "b".repeat(64) });
    await agent.service.annotationTools.show(id, true);
    expect(noticeStore.getSnapshot().current?.lines).toEqual([
      "The module changed after this analysis.",
      "The note was made on other bytes of this module.",
    ]);
    expect(codePart()).toBeUndefined();
  });

  // A rename published after the note was made renames what the note is about, found by the
  // function's address; the note's title stays the person's.
  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testACodeAnnotationNamesItsFunctionAsTheAnalysisDoesNow
  it("names its function as the module's analysis does now", async () => {
    discardAnnotationsForTesting();
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const id = annotateCode("0.0.0");
    refreshCodeNames();
    const annotation = () => agentAnnotationStore.getSnapshot().items.find((one) => one.id === id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(annotation()?.code?.functionName).toBe("FUN_00000220");

    installCodeAnalyses(shell(DIGEST, "LoadMicrocode", 2));
    await until(() => annotation()?.code?.functionName === "LoadMicrocode");
    const code = annotation()?.code;
    expect(code === undefined ? "" : AnnotationCode.label(code)).toBe(
      "CpuPei ▸ LoadMicrocode @ 0x221"
    );
    expect(annotation()?.title).toBe("Reads ESI");
  });
});
