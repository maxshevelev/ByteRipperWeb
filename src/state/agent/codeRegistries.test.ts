import { afterEach, describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { type AgentTool, AgentToolError } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import {
  type ECRegisterEntry,
  ECRegisterFile,
  type ECRegisterState,
} from "@/core/codeAnalysis/ecRegisterRegistry";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import {
  LibraryBody,
  LibraryHistory,
  type LibraryIndex,
  type LibraryIndexEntry,
} from "@/core/codeAnalysis/libraryIndex";
import { type ModuleIdentity, SHA256Digest } from "@/core/codeAnalysis/models";
import { memoryStore, sortedJSON } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";
import { guidTool, libraryTool, registerTool, snakeCased } from "@/state/agent/codeRegistries";
import { type CodeAnalyses, installCodeAnalyses } from "@/tools/codeAnalysisSource";

/**
 * `library_registry`, `guid_registry` and `register_registry` (`Design/CODE_ANALYSIS_CLIENT.md`,
 * stage 10b): the shared registries read from the store the app reads.
 *
 * @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests
 * @upstream-differs the store is the app's reader over a store in memory, its registries written
 * as the server's offers leave them (`mirrorLibrary`, `mirrorGuids`, `mirrorRegisters`, a history
 * written where the server writes it): taking an offer is the server's
 */

const at = "2026-11-01T00:00:00Z";
// @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.module
const moduleBytes = encodeUtf8("module");
const module: ModuleIdentity = {
  sha256: SHA256Digest.of(moduleBytes),
  size: moduleBytes.length,
  name: "CpuPei",
  kind: "TE",
  language: "x86:LE:32:default",
  imageBase: "0x0",
};

/** The app's reader over `store`, its registries with it. */
async function install(store: ContentStore): Promise<void> {
  const refused = () => Promise.reject(new Error("not asked"));
  const analyses: CodeAnalyses = {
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
    registries: {
      guids: () => store.guidRegistry(),
      library: () => store.libraryIndex(),
      libraryHistory: (id) => store.libraryHistory(id),
      registerFile: (chip) => store.registerFile(chip),
      object: (digest) => store.object(digest),
    },
  };
  installCodeAnalyses(analyses);
}

afterEach(() => installCodeAnalyses());

/** The call a client makes, run on `tool`. */
async function run(
  tool: AgentTool,
  values: { [key: string]: Json },
  options: { bound?: number; signal?: { aborted: boolean } } = {}
): Promise<Json> {
  const answer = await tool.run({
    tool: tool.name,
    arguments: new AgentArguments(values, options.bound),
    progress: () => {},
    signal: options.signal ?? { aborted: false },
  });
  if (answer.kind !== "json") throw new Error(`not json: ${answer.text}`);
  return answer.value;
}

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
  let here = value;
  for (const step of path) {
    if (typeof step === "number") here = Array.isArray(here) ? here[step] : undefined;
    else here = member(here ?? null, step);
  }
  return here;
};

/** An entry of one body, `0x20` units of `00112233445566aa`, as a publish of `module` leaves it. */
async function entryOf(
  store: ContentStore,
  name: string,
  kind: string,
  specific: string,
  review: unknown = { name, plate: "evidence" },
  size = 0x20,
  full = "00112233445566aa"
): Promise<[string, LibraryIndexEntry]> {
  const body = LibraryBody.make(size, full, specific);
  const entry = await store.putObject(sortedJSON(review));
  const source = { module: module.sha256, address: "0x1000", rev: 3, by: "agent" };
  return [
    LibraryBody.key(body),
    { version: 1, entry, name, kind, source, variants: [{ body, module: module.sha256 }] },
  ];
}

/** The index of `entries`, each holding its own body. */
function indexOf(
  entries: [string, LibraryIndexEntry][],
  more: Partial<LibraryIndex> = {}
): LibraryIndex {
  return {
    schema: 1,
    entries: Object.fromEntries(entries),
    bodies: Object.fromEntries(entries.map(([id]) => [id, id])),
    ...more,
  };
}

/** The first version's history, written where the server writes it. */
async function writeHistory(
  store: ContentStore,
  id: string,
  entry: LibraryIndexEntry
): Promise<void> {
  const history = {
    id,
    versions: [{ version: 1, entry: entry.entry, source: entry.source, recordedAt: at }],
  };
  await store.atomicWrite(sortedJSON(LibraryHistory.encode(history)), store.libraryHistoryURL(id));
}

describe("guid_registry", () => {
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testTheGUIDRegistryIsReadFromTheStore
  it("is read from the store: a list narrowed, and one GUID in any spelling", async () => {
    const store = await memoryStore();
    const reviewed = SHA256Digest.of(encodeUtf8("ChipsetSvcPei"));
    await store.mirrorGuids(
      GuidRegistry.make({
        "F894643D-C449-42D1-8EA8-85BDD8C65BDE": {
          name: "gEfiPeiMemoryDiscoveredPpiGuid",
          kind: "ppi",
          source: { kind: "edk2", tag: "edk2-stable202608", file: "MdePkg/MdePkg.dec:512" },
          version: 1,
          by: "seed",
          at,
        },
        "9C98130A-8921-45EB-86F3-16041C6BB7AD": {
          name: "gAmdFactoryResetPpiGuid",
          kind: "ppi",
          source: { kind: "review", module: reviewed, address: "0x100" },
          version: 1,
          by: "seed",
          at,
          citations: [{ module: reviewed, address: "0x100" }],
        },
      })
    );
    await install(store);
    const tool = guidTool();
    const all = await run(tool, {});
    expect(list(field(all, "entries")).map((row) => field(row, "name"))).toEqual([
      "gAmdFactoryResetPpiGuid",
      "gEfiPeiMemoryDiscoveredPpiGuid",
    ]);
    expect(field(await run(tool, { source: "edk2" }), "total")).toBe(1);
    expect(field(await run(tool, { search: "9c98" }), "total")).toBe(1);
    const one = await run(tool, { guid: "{9c98130a-8921-45eb-86f3-16041c6bb7ad}" });
    expect(field(one, "name")).toBe("gAmdFactoryResetPpiGuid");
    expect(field(one, "guid")).toBe("9C98130A-8921-45EB-86F3-16041C6BB7AD");
    expect(list(field(one, "citations")).length).toBe(1);
  });

  // @web-only a page with no copy of the store
  it("lists nothing where the app holds no copy", async () => {
    installCodeAnalyses();
    expect(await run(guidTool(), {})).toEqual({ entries: [], total: 0 });
  });
});

describe("register_registry", () => {
  /** A state as an offer leaves it. */
  const state = (
    name: string,
    changedIn: number,
    fields: Partial<ECRegisterState> = {}
  ): ECRegisterState => ({ name, status: "unverified", by: "test", at, changedIn, ...fields });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testTheRegisterRegistryIsReadFromTheStore
  it("is read from the store: a list narrowed, and one entry with its history", async () => {
    const store = await memoryStore();
    const reviewed = SHA256Digest.of(encodeUtf8("ItEcNmD562"));
    // The four offers: SMB_4P7USL, replaced by SMB_HOSTA_A, then SMFI_SMECCS, then SMB_E.
    const registers: Record<string, ECRegisterEntry> = {
      [ECRegisterFile.key("register", 0xf01c00n)]: {
        current: state("SMB_HOSTA_A", 2, {
          width: 1,
          block: "SMB",
          status: "firmware",
          evidence: { module: reviewed, addresses: ["0x3C5A"] },
        }),
        history: [state("SMB_4P7USL", 1, { width: 1, block: "SMB", replacedIn: 2 })],
      },
      [ECRegisterFile.key("register", 0xf01020n)]: {
        current: state("SMFI_SMECCS", 3, { width: 1, block: "SMFI" }),
      },
    };
    const irqs: Record<string, ECRegisterEntry> = {
      [ECRegisterFile.key("irq", 160n)]: {
        current: state("SMB_E", 4, { status: "guess", evidence: { text: "IER20 bit 0" } }),
      },
    };
    await store.mirrorRegisters(ECRegisterFile.make("it8227e", 4, registers, irqs));
    await install(store);
    const tool = registerTool();
    const all = await run(tool, {});
    expect(field(all, "stamp")).toBe("it8227e@4");
    expect(field(all, "total")).toBe(3);
    expect(list(field(all, "entries")).map((row) => field(row, "name"))).toEqual([
      "SMFI_SMECCS",
      "SMB_HOSTA_A",
      "SMB_E",
    ]);
    expect(field(await run(tool, { kind: "irq" }), "total")).toBe(1);
    expect(field(await run(tool, { status: "unverified" }), "total")).toBe(1);
    expect(field(await run(tool, { block: "smb" }), "total")).toBe(1);
    expect(field(await run(tool, { search: "hosta" }), "total")).toBe(1);
    expect(field(await run(tool, { since_version: 3 }), "total")).toBe(2);

    const one = await run(tool, { address: "0xf01c00" });
    expect(field(one, "key")).toBe("0x00F01C00");
    expect(field(one, "current", "name")).toBe("SMB_HOSTA_A");
    expect(field(one, "current", "changed_in")).toBe(2);
    expect(field(one, "history", 0, "name")).toBe("SMB_4P7USL");
    expect(field(one, "history", 0, "replaced_in")).toBe(2);
    expect(field(await run(tool, { irq: 160 }), "current", "status")).toBe("guess");

    // An address the registry does not hold is refused.
    await refusal(run(tool, { address: "0xF01C01" }));
    // An unknown chip is refused.
    await refusal(run(tool, { chip: "it9999" }));
  });

  // @web-only Foundation's `convertToSnakeCase`, which the entry's fields are written with
  it("writes a field's name as Foundation's snake case does", () => {
    expect(
      ["changedIn", "replacedIn", "removedIn", "name", "myURLProperty", "URLValue"].map(snakeCased)
    ).toEqual(["changed_in", "replaced_in", "removed_in", "name", "my_url_property", "u_rl_value"]);
  });
});

describe("library_registry", () => {
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testTheRegistryShowsItsCodeWithTheCalleesName
  it("shows its code with the callee's name", async () => {
    const store = await memoryStore();
    const [callerKey, callerEntry] = await entryOf(
      store,
      "CopyMemFastcall",
      "edk2",
      "aaaaaaaaaaaaaaaa",
      { name: "CopyMemFastcall", kind: "edk2" },
      0x20,
      "1111111111111111"
    );
    const [calleeKey, calleeEntry] = await entryOf(
      store,
      "InternalMemCopyMem",
      "edk2",
      "bbbbbbbbbbbbbbbb",
      { name: "InternalMemCopyMem", kind: "edk2" },
      0x10,
      "2222222222222222"
    );
    // The code the relink teaches the caller's entry: its call by the callee's entry.
    const code = await store.putObject(
      sortedJSON({
        base: "0x1000",
        instructions: [
          {
            address: "0x1000",
            bytes: "E8 3B 00 00 00",
            flow: "CALL",
            mnemonic: "CALL",
            references: [{ entry: calleeKey, to: "0x1040", type: "UNCONDITIONAL_CALL" }],
            text: "CALL 0x00001040",
          },
        ],
      })
    );
    const taught: LibraryIndexEntry = {
      ...callerEntry,
      variants: callerEntry.variants.map((variant) => ({ ...variant, code })),
    };
    await store.mirrorLibrary(
      indexOf([
        [callerKey, taught],
        [calleeKey, calleeEntry],
      ])
    );
    await install(store);
    const answer = await run(libraryTool(), { id: callerKey, part: "instructions" });
    const row = list(field(answer, "items"))[0];
    expect(field(row, "offset")).toBe("0x0");
    expect(field(row, "text")).toBe("CALL InternalMemCopyMem");
    expect(field(row, "address")).toBeUndefined();
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testTheLibraryRegistryListsEntriesAndOpensOne
  it("lists entries and opens one", async () => {
    const store = await memoryStore();
    const setMem = await entryOf(store, "SetMem", "edk2", "0000000000000001");
    const amd = await entryOf(store, "LibAmdIoWrite", "amd", "0000000000000002");
    await store.mirrorLibrary(indexOf([setMem, amd]));
    await writeHistory(store, ...amd);
    await install(store);
    const tool = libraryTool();

    const listed = await run(tool, { kind: "amd" });
    expect(field(listed, "total")).toBe(1);
    const first = list(field(listed, "entries"))[0];
    expect(field(first, "name")).toBe("LibAmdIoWrite");
    expect(field(first, "source", "module")).toBe(module.sha256.hex);

    const id = field(first, "id");
    expect(typeof id).toBe("string");
    const entry = await run(tool, { id: id as string });
    expect(field(entry, "review", "plate")).toBe("evidence");
    expect(list(field(entry, "history")).length).toBe(1);

    // Opened an entry the registry has not got.
    await refusal(run(tool, { id: "nothing" }));
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testALargeRecordedFunctionIsReadInParts
  it("reads a large recorded function in parts", async () => {
    const store = await memoryStore();
    const instructions = Array.from({ length: 500 }, (_, place) => ({
      address: `0x${place.toString(16)}`,
      text: "x".repeat(200),
    }));
    const review = {
      name: "LargeOne",
      plate: "evidence",
      signature: "VOID LargeOne(VOID)",
      locals: [{ name: "Index", storage: "EAX:4" }],
      constants: [{ name: "SIZE", value: 4 }],
      comments: [{ offset: "0x4", kind: "pre", text: "step" }],
      function: {
        name: "LargeOne",
        c: "void LargeOne(void) {}",
        instructions,
        c_spans: [[1, 2, "comment"]],
      },
    };
    await store.mirrorLibrary(
      indexOf([await entryOf(store, "LargeOne", "edk2", "0000000000000001", review)])
    );
    await install(store);
    const tool = libraryTool();
    const bound = 24 << 10;
    const read = (values: { [key: string]: Json }) => run(tool, values, { bound });
    const size = (value: Json) => encodeUtf8(JSON.stringify(value)).length;
    const id = "20-00112233445566aa-0000000000000001";
    const whole = await read({ id });
    expect(size(whole)).toBeLessThan(bound);
    // The header: signature and plate; C, locals, constants and comments are parts.
    expect(field(whole, "review", "plate")).toBe("evidence");
    expect(field(whole, "review", "signature")).toBe("VOID LargeOne(VOID)");
    expect(field(whole, "review", "function", "c")).toBeUndefined();
    expect(field(whole, "review", "locals")).toBeUndefined();
    expect(field(whole, "review", "constants")).toBeUndefined();
    expect(field(whole, "review", "comments")).toBeUndefined();
    expect(field(whole, "review", "function", "instructions")).toBeUndefined();
    expect(field(whole, "function_parts", "instructions", "items")).toBe(500);
    expect(field(whole, "function_parts", "c", "items")).toBe(1);
    expect(field(whole, "function_parts", "locals", "items")).toBe(1);
    expect(field(await read({ id, part: "c" }), "value")).toBe("void LargeOne(void) {}");
    expect(list(field(await read({ id, part: "locals" }), "items")).length).toBe(1);
    expect(field(await read({ id, part: "comments" }), "items", 0, "text")).toBe("step");
    const verbose = await read({ id, verbose: true });
    expect(field(verbose, "review", "function", "c")).toBe("void LargeOne(void) {}");
    expect(list(field(verbose, "review", "constants")).length).toBe(1);
    expect(field(verbose, "review", "function", "instructions")).toBeUndefined();

    let count = 0;
    let after: Json | undefined;
    do {
      const values: { [key: string]: Json } = { id, part: "instructions", limit: 1000 };
      if (typeof after === "string") values.after = after;
      const page = await read(values);
      expect(size(page)).toBeLessThanOrEqual(bound);
      count += list(field(page, "items")).length;
      after = field(page, "next");
    } while (typeof after === "string");
    expect(count).toBe(500);
    // Read a part of no entry.
    await refusal(read({ part: "instructions" }));
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#CodeReadingsTests.testTheRegistryListsNarrowAndATakenOutEntryKeepsItsHistory
  it("lists narrow, and a taken-out entry keeps its history", async () => {
    const store = await memoryStore();
    const [gone, goneEntry] = await entryOf(store, "GoneOne", "edk2", "0000000000000001");
    const [kept, keptEntry] = await entryOf(store, "KeptOne", "edk2", "0000000000000002");
    expect(gone).toBe("20-00112233445566aa-0000000000000001");
    expect(kept).toBe("20-00112233445566aa-0000000000000002");
    // As the server leaves the take-out of GoneOne and the citation of KeptOne.
    const variant = goneEntry.variants[0];
    if (variant === undefined) throw new Error("no variant");
    await store.mirrorLibrary(
      indexOf([[kept, keptEntry]], {
        takenOut: {
          [gone]: {
            id: gone,
            name: "GoneOne",
            kind: "edk2",
            version: 1,
            entry: goneEntry.entry,
            variant,
            source: goneEntry.source,
            reason: "reads module data",
            by: "agent",
            at,
          },
        },
        sources: { [kept]: { file: "a.c", line: 7, by: "agent", at } },
      })
    );
    await writeHistory(store, gone, goneEntry);
    await install(store);
    const tool = libraryTool();
    const plain = await run(tool, {});
    expect(list(field(plain, "entries")).length).toBe(1);
    expect(field(plain, "taken_out")).toBeUndefined();
    expect(field(plain, "taken_out_total")).toBe(1);
    expect(field(plain, "sources_total")).toBe(1);

    const out = await run(tool, { show: "taken_out" });
    expect(field(out, "taken_out", 0, "reason")).toBe("reads module data");
    const cited = await run(tool, { show: "sources", search: "kept" });
    expect(field(cited, "sources", 0, "citations", 0, "line")).toBe(7);
    expect(field(await run(tool, { search: "kept" }), "taken_out_total")).toBe(0);
    expect(
      list(field(await run(tool, { show: "sources", search: "gone" }), "sources")).length
    ).toBe(0);

    const entry = await run(tool, { id: gone });
    expect(field(entry, "name")).toBe("GoneOne");
    expect(field(entry, "version")).toBeDefined();
    expect(list(field(entry, "history")).length).toBeGreaterThan(0);
  });
});
