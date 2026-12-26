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
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";
import * as Test from "@/firmware/testing/testImage";
import { guidFromText, guidKey } from "@/firmware/uefi/efiGuid";
import { GuidsCatalogue } from "@/firmware/uefi/guidsCatalogue";
import { memoryKeyValueStore } from "@/platform/storage/keyValueStore";
import {
  addAnnotation,
  agentAnnotationStore,
  allAnnotations,
  annotationsToStore,
  claimAnnotationId,
  discardAnnotationsForTesting,
  fileIdentityOf,
  restoreAnnotations,
  setAnnotationsStorage,
} from "@/state/agent/agentAnnotationStore";
import { answeredAsk } from "@/state/agent/agentWindows";
import { withSitesNamed } from "@/state/agent/annotationSites";
import { codeScreenPane, showsCode } from "@/state/codeScreen";
import { readyFirmware } from "@/state/firmwareReady";
import { firmwareFor, firmwareNodeAt, reachFirmwarePaths } from "@/state/firmwareStore";
import { noticeStore } from "@/state/noticeStore";
import type { PartId } from "@/state/paneId";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import { closePart, foldParts, type PaneId, workspaceStore } from "@/state/workspaceStore";
import { type CodeAnalyses, installCodeAnalyses } from "@/tools/codeAnalysisSource";
import { agentGuids } from "@/tools/uefi/agent/uefiAgentModule";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import { paneFor } from "@/ui/code/codeScreenWiring";

/**
 * An annotation on a place in a module's code (`Design/CODE_ANALYSIS_CLIENT.md`, stage 9): kept
 * between visits as an optional field — what was kept before there were any still reads — told an
 * agent as `code`, opening the module's Code panel at its place, and naming its function as the
 * module's analysis does now.
 *
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testACodeAnnotationIsKeptBetweenLaunches
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testAnAnnotationOnCodeOpensTheCodePanelThere
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testACodeAnnotationNamesItsFunctionAsTheAnalysisDoesNow
 * @upstream-differs the rename comes as the app's index changing
 */

const agent = setUpFirmwareAgent({ readsCode: true });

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

const manifestOf = (digest: SHA256Digest, rev = 1, source = {}): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: digest, size: MODULE.length, name: "CpuPei" },
  recipe: { id: "code-v5-ghidra-12.1.2", exporter: 5, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: {
    sha256: SHA256Digest.of(encodeUtf8(`artifact ${rev}`)),
    size: 1,
    mediaType: "application/json",
  },
  source,
  analyzedAt: "2026-12-18T00:00:00Z",
  stats: AnalysisStats.make(),
  reading: { project: "p", rev },
});

/** The shell's client over one analysis of `digest` whose function 0x220 is called `name`. */
function shell(
  digest: SHA256Digest,
  name = "FUN_00000220",
  rev = 1,
  source: AnalysisManifest["source"] = {}
): CodeAnalyses {
  const refused = () => Promise.reject(new Error("not asked"));
  return {
    available: true,
    index: new CodeAnalysisIndex([manifestOf(digest, rev, source)]),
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

/** The code screen the Code panel `part` shows. */
const codeOf = (part: PartId) => {
  const code = workspaceStore.getSnapshot().parts[part]?.code;
  if (!showsCode(code)) throw new Error("no code screen");
  return code.screen;
};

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
  it("is made by an agent at a place in the code, and opens the Code panel there", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const made = (
      await agent.call("annotate", {
        title: "Reads ESI",
        note: "The first instruction.",
        node,
        function: "FUN_00000220",
        address: "0x221",
      })
    ).json as Json;
    expect(member(member(made, "code"), "function")).toBe("FUN_00000220");
    expect(member(member(made, "code"), "address")).toBe("0x221");
    expect(member(made, "node")).toBe(node);
    const id = member(made, "id") as string;
    const annotation = allAnnotations().find((one) => one.id === id);
    // The module is the file's own bytes: drawn over the instruction.
    expect(annotation?.range).toBeDefined();
    expect(codePart()).toBeUndefined();

    const listed = (await agent.call("annotations")).json as Json;
    const [described] = member(listed, "annotations") as Json[];
    expect(member(described, "code")).toEqual({
      module: "CpuPei",
      sha256: DIGEST.hex,
      function: "FUN_00000220",
      entry: "0x220",
      address: "0x221",
    });

    await agent.service.annotationTools.show(id, true);
    await until(() => codePart() !== undefined);
    const code = codePart()?.code;
    expect(showsCode(code)).toBe(true);
    if (!showsCode(code)) return;
    expect(code.screen.manifest.module.sha256.hex).toBe(DIGEST.hex);
    expect(code.screen.kept.place).toEqual({ function: "0x220", instruction: "0x221" });
  });

  // An annotation put in the store as the code form makes it — kept from an earlier visit — tells
  // an agent its place in the code, and opens the Code panel there.
  // @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.openCode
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
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const opened = await agent.call("open_code", { node });
    expect(opened.isError).toBe(false);
    const panel = Object.entries(workspaceStore.getSnapshot().parts).find(([, part]) =>
      showsCode(part?.code)
    )?.[0];
    if (panel === undefined) throw new Error("no Code panel");
    const id = await agent.service.annotationTools.addCodeNote(
      "Mine",
      "",
      { function: new CodeAddress(0x220n) },
      panel as PaneId
    );
    const annotation = () => agentAnnotationStore.getSnapshot().items.find((one) => one.id === id);
    expect(annotation()?.code?.functionName).toBe("FUN_00000220");

    installCodeAnalyses(shell(DIGEST, "LoadMicrocode", 2));
    await until(() => annotation()?.code?.functionName === "LoadMicrocode");
    const code = annotation()?.code;
    expect(code === undefined ? "" : AnnotationCode.label(code)).toBe("CpuPei ▸ LoadMicrocode");
    expect(annotation()?.title).toBe("Mine");
  });
});

// `annotate`'s code form beside the rest of what an annotation is (stage 10d).
describe("annotate's code form", () => {
  const made = async (args: { [key: string]: Json }): Promise<Json> => {
    const answer = await agent.call("annotate", { title: "T", ...args });
    if (answer.isError) throw new Error(answer.text);
    return answer.json as Json;
  };
  const documentOf = (pane: PaneId) => agent.service.desk.placeOf(pane)?.id ?? "";

  // The place a card stands for is named as the UEFI Structure panel names it — the catalogue's
  // name over the parser's — in the app's language on the card and in English for an agent.
  // @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.site
  describe("the site", () => {
    const FILE = guidFromText("8B5C0D3A-41F1-4F2E-9C4B-0A1B2C3D4E5F");
    const held = agentGuids.source;
    afterEach(() => {
      agentGuids.source = held;
      forgetCatalogues();
    });
    const named = () =>
      Test.image({
        volume: Test.volume({
          files: [
            Test.sectionedFile({
              ...(FILE === undefined ? {} : { guid: FILE }),
              type: 0x06,
              sections: [Test.section({ type: 0x12, body: MODULE })],
            }),
          ],
        }),
      });

    it("is named by the catalogue, for the card in the app's language and in English for an agent", async () => {
      agentGuids.source = {
        load: async () =>
          new GuidsCatalogue(new Map([[FILE === undefined ? "" : guidKey(FILE), "CpuPeiFile"]])),
        changes: () => () => undefined,
        freshness: () => undefined,
        markStale: () => undefined,
      };
      installCatalogue({ language: "ru", entries: { "%1$@: %2$@": "%1$@ ▸ %2$@" } });
      installCodeAnalyses(shell(DIGEST));
      agent.open(named());
      const node = await moduleNode();
      for (const answer of [
        await made({ node, function: "entry" }),
        await made({ node }),
        await made({ offset: 0x100, length: 1 }),
      ]) {
        expect(member(answer, "label")).toMatch(/^CpuPeiFile: |: CpuPeiFile$|^CpuPeiFile/);
        const kept = allAnnotations().find((one) => one.id === member(answer, "id"));
        expect(kept?.site?.agentLabel).toBe(member(answer, "label"));
        expect(kept?.site?.label).toBe(kept?.site?.agentLabel?.replace(": ", " ▸ "));
      }
      const [first] = allAnnotations();
      expect(first?.site?.label).toBe("CpuPeiFile ▸ TE image");
      expect(first?.site?.agentLabel).toBe("CpuPeiFile: TE image");
    });

    // A node the page's tree does not hold — its branch not read, or the tree changed after the
    // worker answered — keeps the worker's name.
    it("keeps the worker's name for a node the page cannot name", async () => {
      agent.open(named());
      await moduleNode();
      expect(
        await withSitesNamed("a", { ask: "site" }, { label: "Worker: name", node: "7.7.7" })
      ).toEqual({ label: "Worker: name", node: "7.7.7" });
      expect(
        await withSitesNamed(
          "a",
          { ask: "nodePlace" },
          { range: null, decoded: null, site: { label: "Worker: name", node: "7.7.7" } }
        )
      ).toEqual({
        range: null,
        decoded: null,
        site: { label: "Worker: name", node: "7.7.7" },
      });
    });

    // Another window's question of this window's tree is named here, as this window's own is.
    // @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.places
    it("names the site another window asks of this window's tree", async () => {
      agentGuids.source = {
        load: async () =>
          new GuidsCatalogue(new Map([[FILE === undefined ? "" : guidKey(FILE), "CpuPeiFile"]])),
        changes: () => () => undefined,
        freshness: () => undefined,
        markStale: () => undefined,
      };
      agent.open(named());
      const node = await moduleNode();
      const answered = await answeredAsk(
        {
          document: documentOf("a"),
          query: "uefi_annotation",
          values: { ask: "site", node },
        },
        agent.service.desk.places()
      );
      expect(answered).toEqual({
        answer: { label: "CpuPeiFile: TE image", agentLabel: "CpuPeiFile: TE image", node },
        error: undefined,
      });
    });

    // What was kept before there was an English label tells an agent the one it has.
    // @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.describe
    it("tells an agent the card's label where an earlier build kept no other", async () => {
      agent.open(image());
      const node = await moduleNode();
      const id = annotateCode(node);
      agentAnnotationStore.update((state) => ({
        ...state,
        items: state.items.map((one) =>
          one.id === id ? { ...one, site: { label: "Old label", node } } : one
        ),
      }));
      const listed = (await agent.call("annotations")).json as Json;
      const [described] = member(listed, "annotations") as Json[];
      expect(member(described, "label")).toBe("Old label");
    });
  });

  // The same place annotated twice is two annotations, and several asked at once are each made.
  // @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.annotateCode
  it("makes one annotation each time, several at once too", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const once = await made({ node, function: "entry" });
    const twice = await made({ node, function: "entry" });
    expect(member(twice, "id")).not.toBe(member(once, "id"));
    const atOnce = await Promise.all([
      made({ node, function: "FUN_00000220" }),
      made({ node, address: "0x221" }),
      made({ node, function: "entry", title: "Third" }),
    ]);
    expect(new Set(atOnce.map((one) => member(one, "id"))).size).toBe(3);
    expect(atOnce.map((one) => member(member(one, "code"), "function"))).toEqual([
      "FUN_00000220",
      "FUN_00000220",
      "entry",
    ]);
    expect(allAnnotations()).toHaveLength(5);
  });

  // Two dumps holding the module, a call on each at once: each annotation is its dump's.
  it("keeps each of two dumps' annotations asked at once in its own dump", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image(), "a", "front.bin");
    agent.open(image(), "b", "back.bin");
    const node = await moduleNode();
    await readyFirmware("b");
    const [front, back] = await Promise.all([
      made({ document: documentOf("a"), node, function: "FUN_00000220" }),
      made({ document: documentOf("b"), node, function: "entry" }),
    ]);
    const kept = (answer: Json) => allAnnotations().find((one) => one.id === member(answer, "id"));
    const nameOf = (answer: Json) => {
      const file = kept(answer)?.file;
      return file?.kind === "disk" ? file.identity.name : undefined;
    };
    expect(nameOf(front)).toBe("front.bin");
    expect(nameOf(back)).toBe("back.bin");
    expect(kept(front)?.code?.functionName).toBe("FUN_00000220");
    expect(kept(back)?.code?.functionName).toBe("entry");
    expect(member(front, "document")).toBe(documentOf("a"));
    expect(member(back, "document")).toBe(documentOf("b"));
  });

  // An analysis read as its index, each function's code asked for as it is needed: the place's
  // instruction and its bytes come with its function's code.
  it("reads the function's code for the place in an analysis read as its index", async () => {
    const whole = artifactNaming("FUN_00000220");
    const skeleton = CodeArtifact.fromData(
      encodeUtf8(
        JSON.stringify({
          script_version: 5,
          ghidra: "12.1.2",
          program: { image_base: "0x0" },
          functions: whole.functions.map((fn) => ({
            entry: fn.entry.description,
            name: fn.name,
            size: fn.size,
            fingerprint: CodeArtifact.fingerprint(fn.name, fn.signature, fn.c),
          })),
        })
      )
    );
    const asked: bigint[] = [];
    installCodeAnalyses({
      ...shell(DIGEST),
      artifact: async () => skeleton,
      functions: async (entries) => {
        asked.push(...(entries ?? []));
        return whole.functions.filter((fn) => entries?.has(fn.entry.value) ?? true);
      },
    });
    agent.open(image());
    const node = await moduleNode();
    const answer = await made({ node, address: "0x221" });
    expect(asked).toEqual([0x220n]);
    expect(member(member(answer, "code"), "function")).toBe("FUN_00000220");
    const kept = allAnnotations().find((one) => one.id === member(answer, "id"));
    // The instruction's own byte in the module, in the file.
    expect(kept?.range === undefined ? 0 : kept.range[1] - kept.range[0]).toBe(1);
  });

  /**
   * The module's analysis read as its index — each function's place and size, not its code — with
   * a store that gives the code asked for, refuses it, or never answers, as `store.mode` says.
   */
  const indexedAnalysis = () => {
    const whole = artifactNaming("FUN_00000220");
    const sizes = new Map([
      [0x220n, 2],
      [0x230n, 1],
    ]);
    const skeleton = CodeArtifact.fromData(
      encodeUtf8(
        JSON.stringify({
          script_version: 5,
          ghidra: "12.1.2",
          program: { image_base: "0x0" },
          functions: whole.functions.map((fn) => ({
            entry: fn.entry.description,
            name: fn.name,
            size: sizes.get(fn.entry.value),
            fingerprint: CodeArtifact.fingerprint(fn.name, fn.signature, fn.c),
          })),
        })
      )
    );
    const store = { mode: "gives" as "gives" | "refuses" | "silent", asked: [] as bigint[] };
    installCodeAnalyses({
      ...shell(DIGEST),
      artifact: async () => skeleton,
      functions: (entries) => {
        store.asked.push(...(entries ?? []));
        if (store.mode === "refuses") return Promise.reject(new Error("the store is gone"));
        if (store.mode === "silent") return new Promise(() => undefined);
        return Promise.resolve(
          whole.functions.filter((fn) => entries?.has(fn.entry.value) ?? true)
        );
      },
    });
    return store;
  };

  /** The Code panel `open_code` opened at `args`, its pane drawn. */
  const openedPanel = async (args: { [key: string]: Json }): Promise<PartId> => {
    const opened = await agent.call("open_code", args);
    if (opened.isError) throw new Error(opened.text);
    const part = Object.entries(workspaceStore.getSnapshot().parts).find(([, one]) =>
      showsCode(one?.code)
    )?.[0] as PartId | undefined;
    if (part === undefined) throw new Error("no Code panel");
    return part;
  };

  // The person's note from the Code panel on what it shows takes the code the pane has read: a
  // store that has since gone — refusing, or never answering — does not stand in its way.
  for (const mode of ["refuses", "silent"] as const) {
    it(`keeps the person's note on code the pane shows when the store ${mode}`, async () => {
      const store = indexedAnalysis();
      agent.open(image());
      const node = await moduleNode();
      const panel = await openedPanel({ node, address: "0x221" });
      store.mode = mode;
      store.asked = [];
      const onInstruction = await agent.service.annotationTools.addCodeNote(
        "On the instruction",
        "",
        { function: new CodeAddress(0x220n), address: new CodeAddress(0x221n) },
        panel
      );
      const onFunction = await agent.service.annotationTools.addCodeNote(
        "On the function",
        "",
        { function: new CodeAddress(0x220n) },
        panel
      );
      // A function's row whose code was never read: the index has its entry, name and size.
      expect(codeScreenPane(codeOf(panel))?.model.isPending(1)).toBe(true);
      const onUnread = await agent.service.annotationTools.addCodeNote(
        "On a function never read",
        "",
        { function: new CodeAddress(0x230n) },
        panel
      );
      expect(store.asked).toEqual([]);
      const kept = (id: string) => allAnnotations().find((one) => one.id === id);
      const length = (id: string) => {
        const range = kept(id)?.range;
        return range === undefined ? undefined : range[1] - range[0];
      };
      expect(kept(onInstruction)?.code?.address).toBe("0x221");
      expect(length(onInstruction)).toBe(1);
      expect(kept(onFunction)?.code?.functionName).toBe("FUN_00000220");
      expect(length(onFunction)).toBe(2);
      expect(kept(onUnread)?.code?.functionName).toBe("entry");
      expect(length(onUnread)).toBe(1);
    });
  }

  // A folded panel's pane keeps the code it read under the registry it was read under: asked by
  // the panel or by the dump's node, code_query reads what the store gives under the registry now.
  // @web-only upstream reads the whole artifact for each question (`CodeReadings.whole`)
  it("reads a folded panel's code under the registry the store has now", async () => {
    const registry = { changes: 0 };
    const whole = artifactNaming("FUN_00000220");
    const skeleton = CodeArtifact.fromData(
      encodeUtf8(
        JSON.stringify({
          script_version: 5,
          ghidra: "12.1.2",
          program: { image_base: "0x0" },
          functions: whole.functions.map((fn) => ({
            entry: fn.entry.description,
            name: fn.name,
            size: fn.entry.value === 0x220n ? 2 : 1,
            fingerprint: CodeArtifact.fingerprint(fn.name, fn.signature, fn.c),
          })),
        })
      )
    );
    installCodeAnalyses({
      ...shell(DIGEST),
      artifact: async () => skeleton,
      functions: async (entries) =>
        whole.functions
          .filter((fn) => entries?.has(fn.entry.value) ?? true)
          .map((fn) => ({ ...fn, c: `// read under registry ${registry.changes}\n` })),
      registryChanges: () => registry.changes,
    });
    agent.open(image());
    const node = await moduleNode();
    const panel = await openedPanel({ node, address: "0x221" });
    await until(() => codeScreenPane(codeOf(panel))?.model.isPending(0) === false);
    foldParts();
    registry.changes += 1;
    const document = agent.service.desk.placeOf(panel)?.id ?? "";
    const c = (args: { [key: string]: Json }) =>
      agent.call("code_query", { ...args, what: "c", function: "0x220" });
    const byPanel = await c({ document });
    expect(byPanel.isError).toBe(false);
    expect(byPanel.text).toContain("read under registry 1");
    const byNode = await c({ node });
    expect(byNode.text).toContain("read under registry 1");
  });

  // An instruction neither the pane nor the store has is refused: its place cannot be found.
  it("refuses an instruction whose code neither the pane nor the store has", async () => {
    const store = indexedAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const panel = await openedPanel({ node, address: "0x221" });
    store.mode = "refuses";
    const document = agent.service.desk.placeOf(panel)?.id ?? "";
    const answer = await agent.call("annotate", { title: "T", document, address: "0x230" });
    expect(answer.isError).toBe(true);
    expect(answer.text).toBe(`The store cannot give the code of module ${DIGEST.hex}.`);
    expect(allAnnotations()).toEqual([]);
  });

  // A part of the dump given as `document` with a node of its own tree: the annotation is the
  // dump's, at the module's node in the dump's tree.
  it("puts a note on a node of a part at the module's node in the dump", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const part = (await agent.call("open_part", { node: "0.0" })).json as Json;
    const document = member(part, "document") as string;
    const modules = (await agent.call("code_modules", { document })).json as Json;
    const [row] = member(modules, "modules") as Json[];
    const inPart = member(row, "node") as string;
    expect(inPart).not.toBe(node);
    const answer = await made({ document, node: inPart, function: "entry" });
    expect(member(answer, "node")).toBe(node);
    expect(member(answer, "document")).toBe(documentOf("a"));
  });

  // A Code panel given as `document`: the annotation is its dump's, at the module's node there.
  it("puts a note on a Code panel in the dump the panel was opened over", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const opened = (await agent.call("open_code", { node })).json as Json;
    const answer = await made({
      document: member(opened, "document") as string,
      function: "entry",
    });
    expect(member(answer, "node")).toBe(node);
    expect(member(answer, "document")).toBe(documentOf("a"));
  });

  // Refused in upstream's words: a dump without the module's node, a function the analysis does
  // not have, an address in no instruction.
  // @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.annotateCode
  it("refuses a place it cannot find, in upstream's words", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const refusal = async (args: { [key: string]: Json }) => {
      const answer = await agent.call("annotate", { title: "T", ...args });
      expect(answer.isError).toBe(true);
      return answer.text;
    };
    expect(await refusal({ function: "entry" })).toMatch(
      /^front\.bin \(d\d+\) is not a Code panel\. Give the module's image `node`/
    );
    expect(await refusal({ node, function: "Nowhere" })).toBe(
      'No function "Nowhere" in this analysis. `code_query` lists them.'
    );
    expect(await refusal({ node, address: "0x999" })).toBe(
      'No instruction at 0x999 in this analysis: give an address `code_query` lists under "instructions".'
    );
    expect(allAnnotations()).toEqual([]);
  });

  // What an annotation keeps and tells is the module's name, its hash and the place: nothing of
  // where the analysis was made — no path on the server, no address of it.
  it("keeps and tells nothing of where the analysis came from", async () => {
    installCodeAnalyses(
      shell(DIGEST, "FUN_00000220", 1, {
        path: "/srv/byteripper/secret-dump.bin",
        document: "https://analysis.example:8443/secret",
      })
    );
    agent.open(image());
    const node = await moduleNode();
    const answer = await made({ node, function: "entry", reveal: true });
    // `reveal` opens the code at the place, as the card's double-click does.
    await until(() => codePart() !== undefined);
    expect(codePart()).toBeDefined();
    const listed = (await agent.call("annotations")).json as Json;
    for (const text of [
      JSON.stringify(answer),
      JSON.stringify(listed),
      JSON.stringify(annotationsToStore()),
    ]) {
      expect(text).not.toContain("secret");
      expect(text).not.toContain("analysis.example");
    }
  });

  // A card whose module has a newer revision opens it at the function by its entry; a card whose
  // module's analysis is not in the mirror says so and opens nothing.
  // @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.openCode
  it("opens a newer revision at its place, and says when there is no analysis to open", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const id = member(await made({ node, function: "FUN_00000220" }), "id") as string;
    installCodeAnalyses(shell(DIGEST, "LoadMicrocode", 2));
    await agent.service.annotationTools.show(id, true);
    await until(() => codePart() !== undefined);
    const code = codePart()?.code;
    if (!showsCode(code)) throw new Error("no Code panel");
    expect(code.screen.manifest.reading?.rev).toBe(2);
    expect(code.screen.kept.place).toEqual({ function: "0x220", instruction: undefined });

    for (const [part] of Object.entries(workspaceStore.getSnapshot().parts)) {
      closePart(part as PartId);
    }
    installCodeAnalyses();
    await agent.service.annotationTools.show(id, true);
    expect(noticeStore.getSnapshot().current?.lines).toEqual([
      "There is no code analysis to open here.",
    ]);
    expect(codePart()).toBeUndefined();
  });

  // A card opened over a Code panel that is open but has never been drawn — opened and folded,
  // or restored folded — takes it to the card's place once it is drawn, as it moves a drawn one.
  // @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.openCode
  it("takes a panel open but never drawn to its place", async () => {
    installCodeAnalyses(shell(DIGEST));
    agent.open(image());
    const node = await moduleNode();
    const first = member(await made({ node, function: "FUN_00000220" }), "id") as string;
    const second = member(await made({ node, function: "entry" }), "id") as string;
    await agent.service.annotationTools.show(first, true);
    await until(() => codePart() !== undefined);
    const part = Object.entries(workspaceStore.getSnapshot().parts).find(([, one]) =>
      showsCode(one?.code)
    )?.[0] as PartId | undefined;
    if (part === undefined) throw new Error("no Code panel");
    expect(codeScreenPane(codeOf(part))).toBeUndefined();
    await agent.service.annotationTools.show(second, true);
    // Drawn now, as the view draws the panel it raised.
    const pane = paneFor(codeOf(part), MODULE, {
      pane: part,
      origin: undefined,
      onSelectRange: () => undefined,
      onPointBytes: () => undefined,
      onRevealRange: () => undefined,
    });
    await until(() => pane.selectedFunction?.name === "entry");
    expect(pane.selectedFunction?.name).toBe("entry");
  });

  // The browser reads no code analyses: its `annotate` takes no place in code, and a card on code
  // kept elsewhere says there is no analysis to open rather than opening anything.
  describe("in the browser", () => {
    const browser = setUpFirmwareAgent();
    it("refuses the code form as an argument it does not take, and opens no code", async () => {
      browser.open(image());
      const node = await moduleNode();
      const answer = await browser.call("annotate", { title: "T", node, function: "entry" });
      expect(answer.isError).toBe(true);
      expect(answer.text).toBe(
        "`annotate` takes no argument `function`. It takes: document, length, node, note, offset, " +
          "path, related_to, reveal, title."
      );
      const id = annotateCode(node);
      await browser.service.annotationTools.show(id, true);
      expect(noticeStore.getSnapshot().current?.lines).toEqual([
        "There is no code analysis to open here.",
      ]);
      expect(codePart()).toBeUndefined();
    });
  });
});
