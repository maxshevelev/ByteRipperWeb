import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import {
  type AgentAnswer,
  AgentCancelled,
  type AgentTool,
  AgentToolError,
} from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import { cPatternSearch } from "@/core/codeAnalysis/cPatternSearch";
import { type GuidEntry, GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { LibraryBody, LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  type ModuleIdentity,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import {
  memoryStore,
  sortedJSON,
  writeAnalysis,
  writeCodeIndex,
} from "@/core/codeAnalysis/storeTesting";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import {
  forgetCatalogues,
  installCatalogue,
  LocalizedText,
} from "@/core/localization/localization";
import { ReadOnlyPartCodec } from "@/core/parts/partCodec";
import { encodeUtf8 } from "@/core/text/utf";
import { compress } from "@/firmware/compression/firmwareCompression";
import * as Test from "@/firmware/testing/testImage";
import { type EFIGUID, guidBytes, guidFromText, guidKey } from "@/firmware/uefi/efiGuid";
import { GuidsCatalogue } from "@/firmware/uefi/guidsCatalogue";
import { type PatternWorker, patternWorkers } from "@/state/agent/codePatternWorker";
import { CodeReadings, INDEX_WAIT_MILLISECONDS } from "@/state/agent/codeReadings";
import { readyFirmware } from "@/state/firmwareReady";
import { firmwareFor } from "@/state/firmwareStore";
import { openCodePart } from "@/state/openLinkedPart";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import {
  type CodeAnalyses,
  codeAnalyses,
  type IndexReading,
  installCodeAnalyses,
} from "@/tools/codeAnalysisSource";
import { agentGuids } from "@/tools/uefi/agent/uefiAgentModule";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import type { WireNode } from "@/workers/protocol";

/**
 * `code_query` and `code_modules` (`Design/CODE_ANALYSIS_CLIENT.md`, stage 10a): a module's stored
 * code analysis read by its node in a dump, by its SHA-256 alone, or as a Code panel shows it.
 *
 * @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests
 * @upstream-differs the store is the app's reader over a store in memory, written as the server
 * writes one (`writeAnalysis`, `mirrorLibrary`, `writeCodeIndex`); `code_query` is asked of the
 * tool the service builds
 */

const agent = setUpFirmwareAgent({ readsCode: true });

const readings = (): CodeReadings => {
  const tools = agent.service.codeTools;
  if (tools === undefined) throw new Error("no code tools");
  return tools.readings;
};

/** The call a client makes, run on `tool`. */
async function run(
  tool: AgentTool,
  values: { [key: string]: Json },
  bound?: number
): Promise<Json> {
  const answer: AgentAnswer = await tool.run({
    tool: tool.name,
    arguments: new AgentArguments(values, bound),
    progress: () => {},
    signal: { aborted: false },
  });
  if (answer.kind !== "json") throw new Error(`not json: ${answer.text}`);
  return answer.value;
}

const query = (values: { [key: string]: Json }) => run(readings().queryTool(), values);

async function refusal(asked: Promise<unknown>): Promise<string> {
  try {
    await asked;
  } catch (error) {
    if (error instanceof AgentToolError) return error.message;
    throw error;
  }
  throw new Error("answered");
}

const list = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : []);
const field = (value: Json | undefined, ...path: (string | number)[]): Json | undefined => {
  let at = value;
  for (const step of path) {
    if (typeof step === "number") at = Array.isArray(at) ? at[step] : undefined;
    else at = member(at ?? null, step);
  }
  return at;
};

/** The app's reader over `store`, as the shell's client is over its mirror. */
async function readerOver(store: ContentStore): Promise<CodeAnalyses> {
  const refused = () => Promise.reject(new Error("not asked"));
  return {
    available: true,
    index: await CodeAnalysisIndex.load(store),
    object: (digest) => store.object(digest),
    artifact: (manifest) => store.artifactToShow(manifest),
    functions: (entries, digest) => store.functions(entries, digest),
    reviewHistory: () => Promise.resolve(undefined),
    revisionCode: refused,
    restore: refused,
    guidRegistry: () => store.guidRegistry(),
    libraryIndex: () => store.libraryIndex(),
    registerPins: () => Promise.resolve(new Map()),
    codeIndex: {
      record: (artifact, module) => store.codeIndex(artifact, module),
      nodes: (record) => store.codeIndexNodes(record),
      parts: (names) => store.functionUsageParts(names),
    },
  };
}

// The pattern's worker, here in this thread: the search is the worker's own (`cPatternSearch`).
patternWorkers.make = () => {
  let ended = false;
  const worker: PatternWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (request) =>
      setTimeout(() => {
        if (ended) return;
        worker.onmessage?.({
          data: cPatternSearch(request.alternatives, request.functions, request.summary),
        });
      }, 0),
    terminate: () => {
      ended = true;
    },
  };
  return worker;
};

afterEach(() => {
  installCodeAnalyses();
  readings().liveState = undefined;
});

// MARK: - By the module's SHA-256 (AgentDocumentsTests)

describe("a module read from the store alone", () => {
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.recipe
  const recipe = {
    id: "code-v4-ghidra-12.1.2",
    exporter: 4,
    ghidra: "12.1.2",
    script: "ExportCode.java",
  };
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.module
  const bytes = encodeUtf8("module");
  const module: ModuleIdentity = {
    sha256: SHA256Digest.of(bytes),
    size: bytes.length,
    name: "CpuPei",
    kind: "TE",
    language: "x86:LE:32:default",
    imageBase: "0x0",
  };
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.artifact
  const ARTIFACT = `{"script_version": 4, "ghidra": "12.1.2", "functions": [
      {"entry": "0x1000", "name": "entry", "size": 1, "signature": "void entry(void)",
       "c": "void entry(void)\\n{\\n  return;\\n}\\n",
       "instructions": [{"address": "0x1000", "text": "RET"}]}
    ], "strings": [], "post_codes": [], "status_code_calls": []}`;

  async function storeWith(artifact: string): Promise<ContentStore> {
    const store = await memoryStore();
    await writeAnalysis(store, module, recipe, encodeUtf8(artifact));
    installCodeAnalyses(await readerOver(store));
    return store;
  }

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testAQueryByModuleReadsTheStoreWithNoDump
  it("reads the store with no dump", async () => {
    await storeWith(ARTIFACT);
    const members = await query({ module: module.sha256.hex, what: "functions" });
    const search = await query({
      module: module.sha256.hex,
      what: "c",
      search: "RETURN",
      limit: 1,
    });
    expect(list(field(search, "matches")).length).toBe(1);
    expect(field(search, "functions_matched")).toBe(field(search, "total"));
    expect(field(members, "module")).toBe("CpuPei");
    expect(field(members, "sha256")).toBe(module.sha256.hex);
    expect(field(members, "recipe")).toBe(recipe.id);
    expect(field(members, "functions", 0, "name")).toBe("entry");
    expect(field(members, "document")).toBeUndefined();
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testAPatternSummaryCountsEachAlternativePerFunction
  it("counts a pattern's alternatives per function", async () => {
    await storeWith(`{"script_version": 4, "ghidra": "12.1.2", "functions": [
        {"entry": "0x1000", "name": "entry", "size": 1, "signature": "void entry(void)",
         "c": "void entry(void)\\n{\\n  undefined4 uVar1;\\n  uVar1 = 0;\\nLAB_00001010:\\n  return;\\n}\\n",
         "instructions": [{"address": "0x1000", "text": "RET"}]},
        {"entry": "0x2000", "name": "Done", "size": 1, "signature": "void Done(void)",
         "c": "void Done(void)\\n{\\n  return;\\n}\\n",
         "instructions": [{"address": "0x2000", "text": "RET"}]}
      ], "strings": [], "post_codes": [], "status_code_calls": []}`);
    const sha = module.sha256.hex;
    const found = await query({
      module: sha,
      what: "c",
      pattern: "undefined|LAB_|[ui]Var\\d",
      summary: true,
    });
    const rows = list(field(found, "functions"));
    expect(rows.map((row) => field(row, "entry"))).toEqual(["0x1000"]);
    const patterns = field(rows[0], "patterns");
    expect(field(patterns, "undefined", "count")).toBe(1);
    expect(field(patterns, "LAB_", "line")).toBe(5);
    expect(field(patterns, "[ui]Var\\d", "count")).toBe(2);
    expect(field(patterns, "[ui]Var\\d", "text")).toBe("undefined4 uVar1;");

    // Lines, without `summary`.
    const lines = await query({ module: sha, what: "c", pattern: "lab_" });
    expect(field(lines, "matches", 0, "line")).toBe(5);

    // A regular expression given as `search` is text, and finds nothing: the answer says so and
    // names `pattern`, rather than reading as a module with nothing left to name.
    const asText = await query({ module: sha, what: "c", search: "LAB_|[ui]Var\\d" });
    expect(field(asText, "total")).toBe(0);
    expect(String(field(asText, "note"))).toContain("`pattern`");
    // Text that finds something, or holds no sign of a pattern, needs no note.
    const none = await query({ module: sha, what: "c", search: "nothing here" });
    expect(field(none, "note")).toBeUndefined();

    // Where a pattern does nothing, it is refused.
    await refusal(query({ module: sha, what: "functions", pattern: "x" }));
  });

  // A pattern is ICU's, as upstream compiles it: what means the same is read so, what ICU refuses
  // is refused in upstream's words, and what JavaScript cannot say is refused by name rather than
  // finding nothing.
  // @web-only upstream's engine is ICU
  it("reads a pattern as ICU does", async () => {
    await storeWith(`{"script_version": 4, "ghidra": "12.1.2", "functions": [
        {"entry": "0x1000", "name": "entry", "size": 1, "signature": "void entry(void)",
         "c": "void entry(void)\\n{\\n  Log(\\"L\\tx\\");\\n  pcVar1 = (char *)0;\\n}\\n",
         "instructions": [{"address": "0x1000", "text": "RET"}]}
      ], "strings": [], "post_codes": [], "status_code_calls": []}`);
    const sha = module.sha256.hex;
    const lines = async (pattern: string) =>
      list(field(await query({ module: sha, what: "c", pattern }), "matches")).map((row) =>
        field(row, "line")
      );
    // A blank that is a space or a tab, a character by its code, text quoted as it is, and a
    // leading `(?i)`, which the search does already.
    expect(await lines("Log\\(\\h*\\x{22}\\x{4C}\\h")).toEqual([3]);
    expect(await lines("\\Q(char *)\\E")).toEqual([4]);
    expect(await lines("(?i)PCVAR\\d")).toEqual([4]);
    expect(await lines("\\p{Lu}og")).toEqual([3]);
    expect(await refusal(query({ module: sha, what: "c", pattern: "(?>pc)Var" }))).toBe(
      "`pattern` uses an atomic group, `(?>…)`, which is not supported here: (?>pc)Var"
    );
    expect(await refusal(query({ module: sha, what: "c", pattern: "Log|x{" }))).toBe(
      "`pattern` is not a regular expression: Log|x{"
    );
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testALongFunctionsInstructionsAreReadToTheEnd
  it("reads a long function's instructions to the end, page by page", async () => {
    const lines = Array.from(
      { length: 1200 },
      (_, at) => `{"address": "0x${(0x1000 + at).toString(16)}", "text": "NOP"}`
    );
    await storeWith(`{"script_version": 4, "ghidra": "12.1.2", "functions": [
        {"entry": "0x1000", "name": "entry", "size": 1200, "signature": "void entry(void)",
         "instructions": [${lines.join(",")}]}
      ], "strings": [], "post_codes": [], "status_code_calls": []}`);
    const seen: string[] = [];
    let after: Json | undefined;
    do {
      const values: { [key: string]: Json } = {
        module: module.sha256.hex,
        what: "instructions",
        function: "entry",
        limit: 500,
      };
      if (typeof after === "string") values.after = after;
      const page = await query(values);
      expect(field(page, "total")).toBe(1200);
      expect(list(field(page, "instructions")).length).toBeLessThanOrEqual(500);
      for (const row of list(field(page, "instructions"))) seen.push(String(field(row, "address")));
      after = field(page, "next");
    } while (typeof after === "string");
    expect(seen.length).toBe(1200);
    expect(new Set(seen).size).toBe(1200);
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testTheLibrarySummaryCountsTheRegistry
  // @upstream-differs the registry is written as a mirror copies it, its two entries the module's,
  // and the artifact as the server's relink leaves it: the app never writes a registry
  it("counts the registry in the library summary", async () => {
    const body1 = LibraryBody.make(0x10, "1111111111111111", "aaaaaaaaaaaaaaaa");
    const body2 = LibraryBody.make(0x20, "2222222222222222", "bbbbbbbbbbbbbbbb");
    const key1 = LibraryBody.key(body1);
    const key2 = LibraryBody.key(body2);
    const store = await storeWith(`{"script_version": 10, "ghidra": "12.1.2", "functions": [
        {"entry": "0x1000", "registry": "${key1}", "body": "${key1}",
         "instructions": [{"address": "0x1000", "text": "RET"}]},
        {"entry": "0x1020", "registry": "${key2}", "body": "${key2}",
         "instructions": [{"address": "0x1020", "text": "RET"}]},
        {"entry": "0x1040", "name": "AsmWriteTr",
         "instructions": [{"address": "0x1040", "text": "RET"}]},
        {"entry": "0x1060", "name": "OwnFull", "signature": "void OwnFull(void)", "review_level": "full",
         "c": "void OwnFull(void) {}",
         "instructions": [{"address": "0x1060", "text": "RET"}]},
        {"entry": "0x1080", "name": "OwnPartly", "signature": "undefined8 OwnPartly(void)",
         "review_level": "partial", "review_gaps": ["plate", "locals"],
         "instructions": [{"address": "0x1080", "text": "RET"}]}
      ]}`);
    const entry = async (name: string, kind: string, plate: string) =>
      store.putObject(sortedJSON({ name, kind, plate }));
    const source = (rev: number) => ({
      module: module.sha256,
      address: "0x1000",
      rev,
      by: "agent",
    });
    await store.mirrorLibrary({
      ...LibraryIndex.make(),
      entries: {
        [key1]: {
          version: 1,
          entry: await entry("SetMem", "edk2", "v1"),
          name: "SetMem",
          kind: "edk2",
          source: source(1),
          variants: [{ body: body1, module: module.sha256 }],
        },
        // The second entry moved on: the module's mark is a version behind.
        [key2]: {
          version: 2,
          entry: await entry("LibAmdIoWrite", "amd", "v2"),
          name: "LibAmdIoWrite",
          kind: "amd",
          source: source(2),
          variants: [{ body: body2, module: module.sha256 }],
        },
      },
      bodies: { [key1]: key1, [key2]: key2 },
    });
    installCodeAnalyses(await readerOver(store));

    const answer = await query({ module: module.sha256.hex, what: "functions" });
    const library = field(answer, "library");
    const levels = field(answer, "review_levels");
    expect(field(levels, "full")).toBe(1);
    expect(field(levels, "partial")).toBe(1);
    expect(field(levels, "decompiled")).toBe(0);
    expect(field(levels, "library")).toBe(2); // a link reads as its entry
    expect(field(levels, "no_body")).toBe(0);
    expect(field(levels, "unrecorded")).toBe(1);
    const only = await query({ module: module.sha256.hex, what: "functions", level: "partial" });
    expect(field(only, "total")).toBe(1);
    expect(field(only, "functions", 0, "name")).toBe("OwnPartly");
    expect(field(only, "review_levels", "full")).toBe(1); // the counts stay whole
    expect(field(library, "edk2")).toBe(1);
    expect(field(library, "amd")).toBe(1);
    expect(field(library, "intel")).toBe(0);
    expect(field(library, "links")).toBe(2);
    expect(field(library, "installed")).toBe(2); // both entries came from this module
    for (const gone of ["with_entry", "entry", "conflict", "edited", "differs", "below_bar"]) {
      expect(field(library, gone), gone).toBeUndefined();
    }
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testAnOldTagCountsAsNothing
  // @upstream-differs the artifact is written as the server's publish stores it (`ModuleFormat`,
  // the server's): the old `library` level of a function with gaps becomes `partial` there, and
  // the old `library_kind` is read past here; what upstream asserts of the level is the server's
  // rewrite, so it is not asserted
  it("counts an old tag as nothing", async () => {
    await storeWith(`{"script_version": 9, "ghidra": "12.1.2", "functions": [
        {"entry": "0x1020", "name": "SetJump", "signature": "undefined8 SetJump(void)",
         "library_kind": "edk2", "review_level": "partial", "review_gaps": ["locals"],
         "instructions": [{"address": "0x1020", "text": "RET"}]}
      ]}`);
    const answer = await query({ module: module.sha256.hex, what: "functions" });
    const row = field(answer, "functions", 0);
    expect(field(answer, "library", "links")).toBe(0);
    expect(field(answer, "library", "edk2")).toBe(0);
    expect(field(row, "library_kind")).toBeNull();
    expect(field(row, "library_entry")).toBeNull();
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testTheQuerySaysWhenTheStoredAnalysisIsBehindTheLiveProgram
  it("says when the stored analysis is behind the live program", async () => {
    await storeWith(ARTIFACT);
    const sha = module.sha256.hex;
    readings().liveState = async () => true;
    const behind = await query({ module: sha, what: "c", function: "entry" });
    expect(field(behind, "live")).toBe(true);
    expect(field(behind, "unpublished_writes")).toBe(true);
    expect(field(behind, "unpublished_note")).toBeDefined();

    readings().liveState = async () => false;
    const saved = await query({ module: sha });
    expect(field(saved, "live")).toBe(true);
    expect(field(saved, "unpublished_writes")).toBe(false);
    expect(field(saved, "unpublished_note")).toBeUndefined();
    expect(field(saved, "library")).toBeDefined(); // the registry block is still there

    readings().liveState = async () => undefined;
    const closed = await query({ module: sha });
    expect(field(closed, "live")).toBe(false);
    expect(field(closed, "unpublished_writes")).toBeUndefined(); // nothing is open, nothing is behind

    // A server that cannot be asked: unknown, so neither field, never `live: false`.
    readings().liveState = () => Promise.reject(new Error("cannot connect to host"));
    const unknown = await query({ module: sha });
    expect(field(unknown, "live")).toBeUndefined();
    expect(field(unknown, "unpublished_writes")).toBeUndefined();
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testUsagesDefinitionAndNodesComeFromTheCodeIndex
  // @upstream-differs the index is written as the server writes one (`writeCodeIndex`): the app
  // never makes an index
  it("reads usages, definitions and nodes from the code index", async () => {
    const fn = (entry: string, name: string, c: string, words: [string, string, string][]) => {
      const spans: Json[] = [];
      for (const [word, kind, target] of words) {
        let at = c.indexOf(word);
        while (at >= 0) {
          spans.push([at, word.length, kind, target]);
          at = c.indexOf(word, at + word.length);
        }
      }
      return {
        entry,
        name,
        c,
        c_spans: spans,
        instructions: [{ address: entry, bytes: "C3", text: "RET" }],
      };
    };
    const entry = fn("0x1000", "Start", "void Start(void)\n{\n  Helper();\n  gCount = 1;\n}\n", [
      ["Start", "function", "0x1000"],
      ["Helper", "function", "0x2000"],
      ["gCount", "global", "0x8000"],
    ]);
    const helper = fn("0x2000", "Helper", "void Helper(void)\n{\n  gCount = gCount + 1;\n}\n", [
      ["Helper", "function", "0x2000"],
      ["gCount", "global", "0x8000"],
    ]);
    const document = {
      script_version: 13,
      ghidra: "12.1.2",
      functions: [entry, helper],
      blocks: [
        {
          name: "text",
          start: "0x1000",
          end: "0x3000",
          executable: true,
          initialized: true,
        },
        {
          name: "ram",
          start: "0x8000",
          end: "0x9000",
          executable: false,
          initialized: false,
        },
      ],
      symbols: [{ address: "0x8000", name: "gCount", type: "UINT32", source: "USER_DEFINED" }],
      strings: [],
      post_codes: [],
      status_code_calls: [],
      // A library's type the module wrote, and one it only holds (§16.1 L4).
      types: [
        {
          name: "CORE_RECORD",
          path: "/CORE_RECORD",
          kind: "struct",
          size: 4,
          shared: true,
          library: "edk2",
          written: true,
          c: "typedef struct _CORE_RECORD {\n    UINT32 Size; // bytes\n} CORE_RECORD;",
        },
        {
          name: "HELD_RECORD",
          path: "/HELD_RECORD",
          kind: "struct",
          size: 4,
          shared: true,
          library: "edk2",
          c: "typedef struct _HELD_RECORD {\n    UINT32 Size;\n} HELD_RECORD;",
        },
      ],
    };
    const store = await memoryStore();
    const manifest = await writeAnalysis(
      store,
      module,
      recipe,
      encodeUtf8(JSON.stringify(document))
    );
    installCodeAnalyses(await readerOver(store));
    const ask = (values: { [key: string]: Json }) =>
      query({ ...values, module: module.sha256.hex });

    // No index yet: the store that keeps none is told apart from a failure.
    expect(await refusal(ask({ what: "usages", name: "Helper" }))).toBe(
      `The store has no code index of module ${module.sha256.hex}: an analysis server older ` +
        "than the index keeps none."
    );
    await writeCodeIndex(store, manifest.artifact.sha256, module.sha256);

    const calls = await ask({ what: "usages", name: "Helper" });
    expect(field(calls, "name")).toBe("Helper");
    expect(field(calls, "counts", "called_by")).toBe(1);
    expect(field(calls, "counts", "defined")).toBe(1);
    const called = list(field(calls, "usages")).find((one) => field(one, "kind") === "called_by");
    expect(field(called, "function", "name")).toBe("Start");
    expect(field(called, "line")).toBe(3);
    expect(field(called, "text")).toBe("Helper();");

    const writes = await ask({ what: "usages", name: "gCount" });
    expect(field(writes, "counts", "written_by")).toBe(2);
    expect(field(writes, "counts", "read_by")).toBe(1);
    // Page by page, the same usages in the same order, and the same total.
    // @web-only the page's items alone are built
    const paged: Json[] = [];
    let after: Json | undefined;
    do {
      const values: { [key: string]: Json } = { what: "usages", name: "gCount", limit: 1 };
      if (typeof after === "string") values.after = after;
      const one = await ask(values);
      expect(field(one, "total")).toBe(field(writes, "total"));
      paged.push(...list(field(one, "usages")));
      after = field(one, "next");
    } while (typeof after === "string");
    expect(paged).toEqual(field(writes, "usages"));

    const defined = await ask({ what: "definition", name: "0x2000" });
    expect(field(defined, "definitions", 0, "function", "entry")).toBe("0x2000");

    const nodes = await ask({ what: "nodes" });
    const variable = list(field(nodes, "nodes")).find((one) => field(one, "kind") === "variable");
    const named = field(variable, "name");
    if (typeof named !== "string") throw new Error("no variable node");
    const one = await ask({ what: "nodes", name: named });
    expect(String(field(one, "c"))).toContain("gCount");
    // A library's type says whose it is; the one its module wrote keeps the level it counts for,
    // the other is the library's.
    const types = list(field(nodes, "nodes"));
    const written = types.find((each) => field(each, "name") === "CORE_RECORD");
    expect(field(written, "library")).toBe("edk2");
    expect(field(written, "written")).toBe(true);
    const held = types.find((each) => field(each, "name") === "HELD_RECORD");
    expect(field(held, "library")).toBe("edk2");
    expect(field(held, "level")).toBe("library");
    expect(field(held, "written")).toBeUndefined();

    expect(await refusal(ask({ what: "usages", name: "Nobody" }))).toContain("Nobody");
    expect(await refusal(ask({ what: "usages" }))).toContain("`name`");
  });

  // The agent reads English whatever the interface's language: a refusal the app's side words in
  // Russian for its panels never reaches it.
  // @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.indexQuery
  // @upstream-differs the app's side is a reader whose refusals are Russian unless asked for an
  // agent (`asked`), as the shell's main process answers
  it("refuses in English when the interface is Russian", async () => {
    installCatalogue(await loadCatalogue("ru"));
    try {
      const store = await memoryStore();
      const manifest = await writeAnalysis(store, module, recipe, encodeUtf8(ARTIFACT));
      await writeCodeIndex(store, manifest.artifact.sha256, module.sha256);
      const reader = await readerOver(store);
      const russian = () => Promise.reject(new Error("Сервер не отвечает."));
      const sha = module.sha256.hex;
      installCodeAnalyses({
        ...reader,
        artifact: (_, asked) =>
          asked === undefined
            ? russian()
            : Promise.reject(new Error("The analysis server could not be reached.")),
        functions: russian,
      });
      // The skeleton of the index's names.
      expect(await refusal(query({ module: sha, what: "usages", name: "entry" }))).toBe(
        `The code index of module ${sha} could not be read: The analysis server could not be reached.`
      );
      // The artifact a question reads.
      expect(await refusal(query({ module: sha }))).toBe(
        `The store has no readable analysis of module ${sha}.`
      );
      // The code a question reads.
      installCodeAnalyses({ ...reader, functions: russian });
      expect(await refusal(query({ module: sha, what: "c", function: "entry" }))).toBe(
        `The store cannot give the code of module ${sha}.`
      );
      // What the page could not decode gets the same beginning.
      installCodeAnalyses({
        ...reader,
        codeIndex: {
          ...reader.codeIndex,
          nodes: () => Promise.reject(new Error("$.nodes: not an array")),
        },
      });
      expect(await refusal(query({ module: sha, what: "nodes" }))).toBe(
        `The code index of module ${sha} could not be read: $.nodes: not an array`
      );
    } finally {
      forgetCatalogues();
    }
  });

  /** A module of `count` functions, each with a little C, and a reader that counts its reads. */
  async function countedStore(count: number) {
    const functions = Array.from({ length: count }, (_, at) => {
      const entry = `0x${(0x1000 + at * 0x10).toString(16)}`;
      return `{"entry": "${entry}", "name": "F${at}", "size": 1, "signature": "void F${at}(void)",
        "c": "void F${at}(void)\\n{\\n  return;\\n}\\n",
        "instructions": [{"address": "${entry}", "text": "CALL 0x1000",
          "references": [{"to": "0x1000", "type": "UNCONDITIONAL_CALL"}]}]}`;
    });
    const store = await memoryStore();
    await writeAnalysis(
      store,
      module,
      recipe,
      encodeUtf8(`{"script_version": 4, "ghidra": "12.1.2", "functions": [${functions.join(",")}],
        "strings": [], "post_codes": [], "status_code_calls": []}`)
    );
    const reader = await readerOver(store);
    const counted = { reads: 0, registry: 0 };
    const analyses: CodeAnalyses = {
      ...reader,
      functions: (entries, digest) => {
        counted.reads += 1;
        return reader.functions(entries, digest);
      },
      registryChanges: () => counted.registry,
    };
    installCodeAnalyses(analyses);
    return { analyses, counted };
  }

  // A cancelled call reads no more of the module's code; what it read stays held for the next.
  // @web-only upstream reads the whole artifact at once (`CodeReadings.whole`)
  it("stops reading the code when the call is cancelled", async () => {
    const batches = 5;
    const { counted } = await countedStore(CodeReadings.functionsPerRead * batches);
    const signal = { aborted: false };
    const analyses = codeAnalyses();
    installCodeAnalyses({
      ...analyses,
      functions: (entries, digest) => {
        if (counted.reads === 2) signal.aborted = true;
        return analyses.functions(entries, digest);
      },
    });
    const uses = { module: module.sha256.hex, what: "uses", address: "0x1000" };
    await expect(readings().answer(new AgentArguments(uses), signal)).rejects.toBeInstanceOf(
      AgentCancelled
    );
    expect(counted.reads).toBe(3);
    const answer = await readings().answer(new AgentArguments(uses));
    expect(answer.kind).toBe("json");
    expect(counted.reads).toBe(batches);
  });

  // A document closed while its module's code is read stops the reading.
  // @web-only upstream reads the whole artifact at once (`CodeReadings.whole`)
  it("stops reading the code of a document that closed", async () => {
    const { analyses, counted } = await countedStore(CodeReadings.functionsPerRead * 2);
    const manifest = analyses.index.newest(module.sha256);
    if (manifest === undefined) throw new Error("no manifest");
    const source = {
      manifest,
      artifact: await analyses.artifact(manifest),
      bytes: undefined,
      document: "d99",
      node: undefined,
    };
    expect(await refusal(readings().withCode(source, "every"))).toBe(
      "The document was closed before its module's code was read."
    );
    expect(counted.reads).toBe(0);
  });

  // What is held of a module's code is the registry's too: a change of it alone reads it again.
  // @web-only upstream reads the whole artifact for each question (`CodeReadings.whole`)
  it("reads the code again when the library registry changes", async () => {
    const { counted } = await countedStore(2);
    const c = { module: module.sha256.hex, what: "c", function: "F1" };
    await query(c);
    await query(c);
    expect(counted.reads).toBe(1);
    counted.registry += 1;
    await query(c);
    expect(counted.reads).toBe(2);
  });

  // What is held of a module's code is let go after a while with no question, and when other
  // analyses come.
  // @web-only upstream holds no module's code between questions
  it("lets the code held go when it is no longer wanted", async () => {
    const { analyses, counted } = await countedStore(2);
    const c = { module: module.sha256.hex, what: "c", function: "F1" };
    await query(c);
    readings().sweepHeld(Date.now());
    await query(c);
    expect(counted.reads).toBe(1);
    readings().sweepHeld(Date.now() + CodeReadings.heldIdleMilliseconds);
    await query(c);
    expect(counted.reads).toBe(2);
    installCodeAnalyses(await readerOver(await memoryStore()));
    installCodeAnalyses(analyses);
    await query(c);
    expect(counted.reads).toBe(3);
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testAModuleTheStoreHasNothingForIsRefusedByName
  it("refuses by name a module the store has nothing for", async () => {
    installCodeAnalyses(await readerOver(await memoryStore()));
    const other = SHA256Digest.of(encodeUtf8("other")).hex;
    expect(await refusal(query({ module: other }))).toBe(
      `The store has no readable analysis of module ${other}.`
    );
  });
});

// MARK: - Before the index is read

// The page reads the store's index after it starts: a call made before that — the app just
// launched, by the agent even — waits for it, a read that failed says so, and only a store that
// is truly empty is said to hold nothing.
// @web-only upstream's agent reads the store's folder in the call
describe("the store's index while it is read", () => {
  const recipe = {
    id: "code-v4-ghidra-12.1.2",
    exporter: 4,
    ghidra: "12.1.2",
    script: "ExportCode.java",
  };
  const bytes = encodeUtf8("module");
  const module: ModuleIdentity = {
    sha256: SHA256Digest.of(bytes),
    size: bytes.length,
    name: "CpuPei",
  };
  const ARTIFACT = `{"script_version": 4, "ghidra": "12.1.2", "functions": [
      {"entry": "0x1000", "name": "entry", "instructions": [{"address": "0x1000", "text": "RET"}]}]}`;

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for the first read", async () => {
    const store = await memoryStore();
    await writeAnalysis(store, module, recipe, encodeUtf8(ARTIFACT));
    const reader = await readerOver(store);
    let answer: ((reading: IndexReading) => void) | undefined;
    const first = new Promise<IndexReading>((resolve) => {
      answer = resolve;
    });
    installCodeAnalyses({ ...reader, index: CodeAnalysisIndex.empty, readIndex: () => first });
    const asked = query({ module: module.sha256.hex });
    await new Promise((resolve) => setTimeout(resolve, 5));
    answer?.({ index: reader.index });
    expect(field(await asked, "functions", 0, "name")).toBe("entry");
  });

  it("refuses a read that failed in words of its own", async () => {
    const reader = await readerOver(await memoryStore());
    installCodeAnalyses({
      ...reader,
      readIndex: () => Promise.resolve({ failure: "the mirror is unreadable" }),
    });
    expect(await refusal(query({ module: module.sha256.hex }))).toBe(
      "The analysis store could not be opened."
    );
    agent.open(new Uint8Array(64));
    expect((await agent.call("code_modules")).text).toContain(
      "The analysis store could not be opened."
    );
  });

  it("says a store that is truly empty holds nothing", async () => {
    const reader = await readerOver(await memoryStore());
    installCodeAnalyses({ ...reader, readIndex: () => Promise.resolve({ index: reader.index }) });
    agent.open(new Uint8Array(64));
    expect(field((await agent.call("code_modules")).json, "note")).toBe(
      "The code store holds no analyses; the ghidra-uefi skill makes them."
    );
  });

  it("waits a while at most", async () => {
    const reader = await readerOver(await memoryStore());
    installCodeAnalyses({ ...reader, readIndex: () => new Promise<IndexReading>(() => {}) });
    vi.useFakeTimers();
    const asked = refusal(query({ module: module.sha256.hex }));
    await vi.advanceTimersByTimeAsync(INDEX_WAIT_MILLISECONDS);
    expect(await asked).toContain("has not been read yet");
  });
});

// MARK: - By a node of a dump (CodeAgentTests)

describe("a module read by its node in a dump", () => {
  // The recipe the suite's store is set up with (`setUp`).
  const recipe = {
    id: "code-v4-ghidra-12.1.2",
    exporter: 4,
    ghidra: "12.1.2",
    script: "ExportCode.java",
  };
  const MODULE = teModule();
  const DIGEST = SHA256Digest.of(MODULE);
  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.artifact
  const ARTIFACT = `{"script_version":5,"ghidra":"12.1.2","program":{"image_base":"0x0","language":"x86:LE:32:default"},
     "post_codes":[
      {"address":"0x221","function":"0x220","port":"0x80","value":"0x2F9","width":4,
       "via":[{"function":"0x230","name":"entry"}],"text":"PUSH EDI"},
      {"address":"0x230","function":"0x230","port":"0x80","value":null,"width":4,
       "unresolved":"value-computed","via":[],"text":"RET"},
      {"address":"0x220","function":"0x220","port":"0x80","value":"0x23B","width":4,"via":[],"text":"PUSH ESI"}],
     "functions":[
      {"entry":"0x220","name":"FUN_00000220","name_source":"DEFAULT","instructions":[
        {"address":"0x220","bytes":"56","mnemonic":"PUSH","text":"PUSH ESI"},
        {"address":"0x221","bytes":"57","mnemonic":"PUSH","text":"PUSH EDI"}]},
      {"entry":"0x230","name":"entry","name_source":"IMPORTED","c":"void entry(void)\\n{\\n}\\n",
       "instructions":[{"address":"0x230","bytes":"C3","mnemonic":"RET","text":"RET"}]}]}`;

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.setUp
  async function withTheAnalysis(): Promise<void> {
    const store = await memoryStore();
    await writeAnalysis(
      store,
      {
        sha256: DIGEST,
        size: MODULE.length,
        name: "CpuPei",
        kind: "TE",
        language: "x86:LE:32:default",
        imageBase: "0x0",
      },
      recipe,
      encodeUtf8(ARTIFACT)
    );
    installCodeAnalyses(await readerOver(store));
  }

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.image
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

  /** The image node `code_modules` finds the module at. */
  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.moduleNode
  async function moduleNode(): Promise<string> {
    const answer = (await agent.call("code_modules")).json;
    const modules = list(field(answer, "modules"));
    expect(modules.length).toBe(1);
    expect(field(modules[0], "module")).toBe("CpuPei");
    expect(field(modules[0], "recipes", 0)).toBe("code-v4-ghidra-12.1.2");
    return String(field(modules[0], "node"));
  }

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testTheCodeIsReadFromTheStoreByNodeWithNoPanelOpen
  it("reads the code from the store by node with no panel open", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const functions = await query({ node });
    expect(field(functions, "node")).toBe(node);
    expect(list(field(functions, "functions")).map((row) => field(row, "name"))).toEqual([
      "FUN_00000220",
      "entry",
    ]);
    // The module's bytes give the offsets.
    expect(field(functions, "functions", 0, "offset")).toBe("0x68");
    const c = await query({ node, what: "c", function: "entry" });
    expect(field(c, "c")).toBe("void entry(void)\n{\n}\n");
  });

  // Two questions by node at once each read the module's bytes: neither read gives way to the
  // other.
  // @web-only the bytes are read through the pane's firmware worker, each ask by its own id
  it("answers two questions by node asked at once", async () => {
    await withTheAnalysis();
    agent.open(image());
    const node = await moduleNode();
    const [first, second] = await Promise.all([
      agent.call("code_query", { node }),
      agent.call("code_query", { node, what: "c", function: "entry" }),
    ]);
    expect(first.isError, first.text).toBe(false);
    expect(second.isError, second.text).toBe(false);
    expect(field(second.json, "c")).toBe("void entry(void)\n{\n}\n");
  });

  // An analysis the app's side cannot give is refused in English, whatever the interface says.
  // @web-only the opening's refusal is the panel's words, given here in English
  it("refuses a node's unreadable analysis in English when the interface is Russian", async () => {
    await withTheAnalysis();
    installCatalogue(await loadCatalogue("ru"));
    try {
      const reader = codeAnalyses();
      installCodeAnalyses({
        ...reader,
        artifact: () => Promise.reject(new Error("Сервер не отвечает.")),
      });
      agent.open(image());
      const node = await moduleNode();
      expect(await refusal(query({ node }))).toBe("The code analysis could not be read.");
    } finally {
      forgetCatalogues();
    }
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testTheCodeIsReadByTheModuleHashAlone
  it("reads the code by the module's hash alone", async () => {
    await withTheAnalysis();
    const functions = await query({ module: DIGEST.hex });
    expect(field(functions, "sha256")).toBe(DIGEST.hex);
    expect(list(field(functions, "functions")).length).toBe(2);
    // No bytes, so no module offsets.
    expect(field(functions, "functions", 0, "offset")).toBeNull();
    await refusal(query({ module: "0".repeat(64) }));
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testThePostCodesAreReadByValue
  it("reads the POST codes by value", async () => {
    await withTheAnalysis();
    const all = await query({ module: DIGEST.hex, what: "post_codes" });
    const codes = list(field(all, "post_codes"));
    expect(codes.map((code) => field(code, "value"))).toEqual(["0x23B", "0x2F9", null]);
    expect(field(codes[1], "via", 0)).toBe("entry");
    expect(field(codes[1], "function")).toBe("FUN_00000220");
    expect(field(codes[2], "unresolved")).toBe("value-computed");

    const one = await query({ module: DIGEST.hex, what: "post_codes", search: "0x2f9" });
    expect(list(field(one, "post_codes")).map((code) => field(code, "address"))).toEqual(["0x221"]);
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testANodeWithNoAnalysisIsRefusedWithTheWayOn
  it("refuses a node with no analysis, with the way on", async () => {
    await withTheAnalysis();
    agent.open(image());
    await readyFirmware("a");
    expect(await refusal(query({ node: "0" }))).toContain("code_modules");
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testADocumentWithoutANodeIsRefusedInTheHostsWords
  it("refuses a document without a node in the host's words", async () => {
    await withTheAnalysis();
    agent.open(new Uint8Array(64), "a", "a.bin");
    const said = await refusal(query({}));
    expect(said).toMatch(/^a\.bin \(d\d+\) is not a Code panel\. Give the module's image `node`/);
  });

  // What a row says of its node, as the panel names it (`UEFITreeDisplay.nameAfterParent`, in
  // English, over the catalogue with the registry's names): the file's own name, else the
  // catalogue's or the registry's for its GUID, else the GUID; the file's dependency expression;
  // and whether the module is in decompressed bytes.
  // @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modules
  describe("a row of the list", () => {
    const FILE = guidFromText("8B5C0D3A-41F1-4F2E-9C4B-0A1B2C3D4E5F");
    const NEEDED = guidFromText("0AE8CE5D-E448-4437-A8D7-EBF5F194F731");
    const held = agentGuids.source;
    afterEach(() => {
      agentGuids.source = held;
    });
    const catalogueOf = (names: [EFIGUID | undefined, string][]) => {
      agentGuids.source = {
        load: async () =>
          new GuidsCatalogue(
            new Map(names.map(([guid, name]) => [guid === undefined ? "" : guidKey(guid), name]))
          ),
        changes: () => () => undefined,
        freshness: () => undefined,
        markStale: () => undefined,
      };
    };
    const depex = (): Uint8Array =>
      Test.section({
        type: 0x1b,
        body: new Uint8Array([0x02, ...(NEEDED === undefined ? [] : guidBytes(NEEDED)), 0x08]),
      });
    const dump = (sections: Uint8Array[]) =>
      Test.image({
        volume: Test.volume({
          files: [
            Test.sectionedFile({
              ...(FILE === undefined ? {} : { guid: FILE }),
              type: 0x06,
              sections,
            }),
          ],
        }),
      });
    const row = async (): Promise<Json | undefined> => {
      const modules = list(field((await agent.call("code_modules")).json, "modules"));
      expect(modules.length).toBe(1);
      return modules[0];
    };
    const TE = () => Test.section({ type: 0x12, body: MODULE });

    it("names the node by the file's own name", async () => {
      await withTheAnalysis();
      catalogueOf([[FILE, "CatalogueName"]]);
      agent.open(dump([TE(), Test.nameSection("CpuPei")]));
      expect(field(await row(), "label")).toBe("CpuPei: TE image");
    });

    it("names a file with no name of its own by the catalogue, the registry over it", async () => {
      await withTheAnalysis();
      catalogueOf([[FILE, "CatalogueName"]]);
      agent.open(dump([TE()]));
      expect(field(await row(), "label")).toBe("CatalogueName: TE image");

      const reader = codeAnalyses();
      const named = { name: "gRegistryNameGuid" } as GuidEntry;
      installCodeAnalyses({
        ...reader,
        guidRegistry: () =>
          Promise.resolve(GuidRegistry.make({ "8B5C0D3A-41F1-4F2E-9C4B-0A1B2C3D4E5F": named })),
      });
      expect(field(await row(), "label")).toBe("gRegistryNameGuid: TE image");
    });

    it("names a file nothing names by its GUID", async () => {
      await withTheAnalysis();
      catalogueOf([]);
      agent.open(dump([TE()]));
      expect(field(await row(), "label")).toBe("8B5C0D3A-41F1-4F2E-9C4B-0A1B2C3D4E5F: TE image");
    });

    it("gives the file's dependency expression, named", async () => {
      await withTheAnalysis();
      catalogueOf([[NEEDED, "gNeededPpiGuid"]]);
      agent.open(dump([depex(), TE()]));
      const found = await row();
      expect(field(found, "depex", "expression")).toBe("gNeededPpiGuid");
      expect(field(found, "in_compressed")).toBeUndefined();
    });

    it("says a module in decompressed bytes is", async () => {
      await withTheAnalysis();
      catalogueOf([]);
      const inner = TE();
      agent.open(
        dump([Test.compressionSection(0x02, compress(inner, { variant: "LZMA" }), inner.length)])
      );
      expect(field(await row(), "in_compressed")).toBe(true);
    });

    // Two lists asked at once each reach the branches the worker opened: the second request does
    // not let the first one's wait go before the tree it asked for has come.
    // @web-only the page's copy of the tree, which upstream's app reads in the call
    it("names the node in each of two lists asked at once", async () => {
      await withTheAnalysis();
      catalogueOf([]);
      const inner = TE();
      agent.open(
        dump([Test.compressionSection(0x02, compress(inner, { variant: "LZMA" }), inner.length)])
      );
      await readyFirmware("a");
      const [first, second] = await Promise.all([
        agent.call("code_modules"),
        agent.call("code_modules"),
      ]);
      for (const answer of [first, second]) {
        expect(field(answer.json, "modules", 0, "label")).toBe("LZMA compressed section: TE image");
      }
    });
  });

  it("lists nothing, and says so, while the store holds no analyses", async () => {
    agent.open(image());
    const answer = (await agent.call("code_modules")).json;
    expect(field(answer, "modules")).toEqual([]);
    expect(field(answer, "note")).toBe(
      "The code store holds no analyses; the ghidra-uefi skill makes them."
    );
  });
});

// MARK: - An EC image (AgentDocumentsTests)

describe("an EC firmware image", () => {
  const recipe = {
    id: "code-v4-ghidra-12.1.2",
    exporter: 4,
    ghidra: "12.1.2",
    script: "ExportCode.java",
  };
  const ARTIFACT = `{"script_version": 4, "ghidra": "12.1.2", "functions": [
      {"entry": "0x1000", "name": "entry", "size": 1, "signature": "void entry(void)",
       "c": "void entry(void)\\n{\\n  return;\\n}\\n",
       "instructions": [{"address": "0x1000", "text": "RET"}]}
    ], "strings": [], "post_codes": [], "status_code_calls": []}`;

  const ecBytes = (): Uint8Array => {
    const bytes = new Uint8Array(0x4000).fill(0xff);
    bytes.set([0x48, 0x00, 0x00, 0x00], 0);
    bytes.set(
      [
        0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0xa5, 0x94, 0x85, 0x12, 0x5a, 0x5a, 0xaa, 0xaf, 0x55,
        0x55,
      ],
      0x80
    );
    bytes.set(encodeUtf8("ITE8380-EC-V9.99"), 0x90);
    bytes.fill(0x11, 0xa0, 0x200);
    return bytes;
  };

  async function withTheAnalysis(reading?: Parameters<typeof writeAnalysis>[4]): Promise<string> {
    const bytes = ecBytes();
    const digest = UEFICodeCandidates.module(bytes)?.digest;
    if (digest === undefined) throw new Error("not a module");
    expect(digest).not.toBe(SHA256Digest.of(bytes).hex);
    const store = await memoryStore();
    const sha256 = SHA256Digest.fromHex(digest);
    if (sha256 === undefined) throw new Error("no digest");
    await writeAnalysis(
      store,
      {
        sha256,
        size: 0x200,
        name: "ITE8380-EC-V9.99",
        kind: "EC",
        language: "NDS32:LE:32:default",
      },
      recipe,
      encodeUtf8(ARTIFACT),
      reading
    );
    installCodeAnalyses(await readerOver(store));
    agent.open(bytes, "a", "ec.bin");
    return digest;
  }

  /** The node whose first child is the EC image's part, and that part. */
  async function imageNode(): Promise<{ node: string; part: string }> {
    await readyFirmware("a");
    const search = (nodes: readonly WireNode[]): WireNode | undefined => {
      for (const one of nodes) {
        if (one.children[0]?.kind === "ecImagePart") return one;
        const inner = search(one.children);
        if (inner !== undefined) return inner;
      }
      return undefined;
    };
    const found = search(firmwareFor("a")?.roots ?? []);
    const part = found?.children[0];
    if (found === undefined || part === undefined) throw new Error("no EC image node");
    return { node: found.id.join("."), part: part.id.join(".") };
  }

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testANodeHoldingAnECImageReadsItsModule
  it("reads a node holding an EC image by its module", async () => {
    const digest = await withTheAnalysis();
    const { node, part } = await imageNode();
    const members = await query({ document: "d1", node, what: "functions" });
    expect(field(members, "sha256")).toBe(digest);
    expect(field(members, "module")).toBe("ITE8380-EC-V9.99");
    expect(await refusal(query({ document: "d1", node: part }))).toContain(
      "nor an EC firmware image"
    );
  });

  // An EC image's row is named as the panel names it, by what it carries and its size: the
  // block named after the one image it holds gives that size inside the parentheses.
  // @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.baseName
  it("names an EC module's node with its size", async () => {
    await withTheAnalysis();
    const modules = list(field((await agent.call("code_modules")).json, "modules"));
    expect(modules.length).toBe(1);
    expect(field(modules[0], "label")).toBe("EC firmware (ITE8380-EC-V9.99, 4 KB)");
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testAnECModuleListsItsRecordStatuses
  it("lists an EC module's record statuses", async () => {
    await withTheAnalysis({
      reading: {
        rev: 2,
        profile: "ec-ite-nds32@2",
        records: { irq_map: "complete", ec_ram: "partial", gpio: "none" },
      },
    });
    const { node } = await imageNode();
    const members = await query({ document: "d1", node, what: "functions" });
    expect(field(members, "records")).toEqual({
      irq_map: "complete",
      host_commands: "unanswered",
      ec_ram: "partial",
      smbus_peers: "unanswered",
      gpio: "none",
      eflash_area: "unanswered",
    });
    expect(field(members, "interfaces")).toBeNull();
  });
});

// MARK: - Pages (CodeModulesPageTests)

// Issue 5b7aac4f: `code_modules` on a large dump overran the answer's bound in one; it comes in
// pages that each fit, and `next` walks them all.
describe("the modules' pages", () => {
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeModulesPageTests.testPagesFitTheBoundAndWalkTheListOnce
  it("fit the bound and walk the list once", () => {
    const bound = 98_304;
    const row = (id: string): Json => ({ node: id, interfaces: "x".repeat(2_500) });
    const ids = Array.from({ length: 160 }, (_, at) => `0.6.4.0.0.${at}.2`);
    const seen: string[] = [];
    let after: Json | undefined = null;
    let pages = 0;
    do {
      const raw: { [key: string]: Json } = { document: "d3" };
      if (typeof after === "string") raw.after = after;
      const answer = CodeReadings.modulesPageAnswer(
        { document: "d3" },
        ids,
        new AgentArguments(raw, bound),
        row
      );
      expect(encodeUtf8(JSON.stringify(answer)).length).toBeLessThanOrEqual(bound);
      expect(field(answer, "total")).toBe(160);
      for (const one of list(field(answer, "modules"))) seen.push(String(field(one, "node")));
      after = field(answer, "next") ?? null;
      pages += 1;
    } while (after !== null && pages < 20);
    expect(seen).toEqual(ids);
    expect(pages).toBeGreaterThan(1);
  });
});

// MARK: - A Code panel (LinkedPartTests)

describe("a Code panel read as it shows", () => {
  // @upstream ByteRipperTests/LinkedPartTests.swift#LinkedPartTests.testTheAgentReadsTheCodeArtifact
  // @upstream-differs the panel is opened as the app opens one (`openCodePart`), over a dump in
  // pane A, and the tool is the one the service builds
  it("reads the artifact the panel shows", async () => {
    vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
    agent.open(new Uint8Array(0x300).fill(0xaa));
    const bytes = new Uint8Array(0x100).fill(0x90);
    const manifest: AnalysisManifest = {
      schema: CodeAnalysisSchema.current,
      module: {
        sha256: SHA256Digest.of(bytes),
        size: bytes.length,
        name: "CpuPei",
        kind: "TE",
        language: "x86:LE:32:default",
        imageBase: "0x0",
      },
      recipe: {
        id: "code-v2-ghidra-12.1.2",
        exporter: 2,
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
    };
    const artifact = CodeArtifact.fromData(
      encodeUtf8(`{"script_version":2,"ghidra":"12.1.2","strings":[
        {"address":"0x10","type":"string","value":"hello"}],
       "functions":[{"entry":"0x0","name":"entry","c":"void entry(void) { }","instructions":[
        {"address":"0x0","bytes":"90","mnemonic":"NOP","text":"NOP"},
        {"address":"0x1","bytes":"E8 00 00 00 00","mnemonic":"CALL","text":"CALL 0x00000020",
         "references":[{"to":"0x20","type":"UNCONDITIONAL_CALL"}]}]},
        {"entry":"0x20","name":"FUN_00000020","instructions":[
        {"address":"0x20","bytes":"C3","mnemonic":"RET","text":"RET"}]}]}`)
    );
    const part = await openCodePart({
      parent: "a",
      name: "CpuPei body",
      source: [0x100, 0x200],
      manifest,
      artifact,
      codec: new ReadOnlyPartCodec(
        bytes,
        LocalizedText.of("This cannot be put back"),
        LocalizedText.of(
          "A code analysis is a snapshot; edit the dump and analyze the module again."
        )
      ),
    });
    expect(part).toBeDefined();
    const tool = readings().tools()[0];
    if (tool === undefined) throw new Error("no tool");
    expect(tool.name).toBe("code_query");

    const functions = await run(tool, { what: "functions" });
    expect(field(functions, "module")).toBe("CpuPei");
    expect(field(functions, "functions", 0, "name")).toBe("entry");

    const strings = await run(tool, { what: "strings" });
    expect(field(strings, "strings", 0, "value")).toBe("hello");

    const c = await run(tool, { what: "c", function: "entry" });
    expect(field(c, "c")).toBe("void entry(void) { }");

    const uses = await run(tool, { what: "uses", address: "0x20" });
    const found = list(field(uses, "uses"));
    expect(found.length).toBe(1);
    expect(field(found[0], "from")).toBe("0x1");
    expect(field(found[0], "function")).toBe("entry");
  });
});
