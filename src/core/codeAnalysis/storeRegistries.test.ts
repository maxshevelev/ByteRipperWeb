import { describe, expect, it } from "vitest";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { ContentStore } from "@/core/codeAnalysis/contentStore";
import {
  type ECRegisterEntry,
  ECRegisterFile,
  type ECRegisterState,
} from "@/core/codeAnalysis/ecRegisterRegistry";
import {
  GuidEntry,
  GuidName,
  GuidRegistry,
  GuidSource,
  interfacesMisnamed,
  interfacesNamed,
} from "@/core/codeAnalysis/guidRegistry";
import { parseJSON, readJSON } from "@/core/codeAnalysis/json";
import { LibraryEntryReview } from "@/core/codeAnalysis/libraryEntryReview";
import {
  LibraryBody,
  LibraryHistory,
  LibraryIndex,
  type LibraryIndexEntry,
} from "@/core/codeAnalysis/libraryIndex";
import type { ModuleInterface, ModuleInterfaces } from "@/core/codeAnalysis/moduleInterfaces";
import { MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import { digestOf, memoryStore } from "@/core/codeAnalysis/storeTesting";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * The registries a mirror holds — GUIDs, EC registers, the library — read as the server wrote
 * them. Upstream's tests fill them through the server's offers; here a test writes the file.
 */

const reset = "9C98130A-8921-45EB-86F3-16041C6BB7AD";
const rn = digestOf("AmdSocFp6RnPei");
const at = "2026-12-17T10:00:00+00:00";

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/GuidRegistryTests.swift#GuidRegistryTests.interface
function iface(guid: string, name: string, address = "0x100"): ModuleInterface {
  return { guid, name, kind: "ppi", address, condition: "always", purpose: "test" };
}

/** An entry as an offer leaves it at its first version. */
function guidEntry(name: string, source: GuidSource): GuidEntry {
  return { name, kind: "ppi", source, version: 1, by: "seed", at };
}

describe("GuidRegistry", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/GuidRegistryTests.swift#GuidRegistryTests.testANameIsWrittenTheRegistrysWay
  it("writes a name the registry's way", () => {
    expect(GuidName.registryForm("EFI_PEI_MEMORY_DISCOVERED_PPI")).toBe(
      "gEfiPeiMemoryDiscoveredPpiGuid"
    );
    expect(GuidName.registryForm("EfiPciIoProtocolGuid")).toBe("gEfiPciIoProtocolGuid");
    expect(GuidName.registryForm("gAmdFabricTopologyPpiGuid")).toBe("gAmdFabricTopologyPpiGuid");
    expect(GuidName.registryForm("gEfiPeiReadOnlyVariable2Ppi")).toBe(
      "gEfiPeiReadOnlyVariable2PpiGuid"
    );
    expect(GuidName.registryForm("not a name")).toBeUndefined();
    expect(GuidName.canonicalGUID("{9c98130a-8921-45eb-86f3-16041c6bb7ad}")).toBe(reset);
    expect(GuidName.canonicalGUID("9C98130A-8921-45EB-86F3")).toBeUndefined();
    expect(GuidName.placeholder("ppi", reset)).toBe("gUnknownPpi9C98130AGuid");
    expect(GuidName.placeholder("protocol", reset)).toBe("gUnknownProtocol9C98130AGuid");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/GuidRegistryTests.swift#GuidRegistryTests.testARecordReadsUnderTheRegistrysNamesAndAMisnamedEntryIsFound
  // @upstream-differs the registry is written as the server's seed leaves it
  it("reads a record under the registry's names and finds a misnamed entry", async () => {
    const memory = "F894643D-C449-42D1-8EA8-85BDD8C65BDE";
    const unknown = "11111111-2222-3333-4444-555555555555";
    const record: ModuleInterfaces = {
      installs: [iface(reset, "AMD_FACTORY_RESET_PPI")],
      locates: [
        iface(memory, "gEfiPeiMemoryDiscoveredPpiGuid"),
        iface(unknown, "gSomethingPpiGuid"),
      ],
      notifies: undefined,
    };
    // A store never seeded checks nothing.
    expect(interfacesMisnamed(record, GuidRegistry.make())).toEqual([]);
    const store = await memoryStore();
    await store.mirrorGuids(
      GuidRegistry.make({
        [memory]: guidEntry(
          "gEfiPeiMemoryDiscoveredPpiGuid",
          GuidSource.edk2("t", "MdePkg/MdePkg.dec:1")
        ),
        [reset]: guidEntry("gAmdFactoryResetPpiGuid", GuidSource.review(rn, "0x9A0F1C0")),
      })
    );
    const registry = await store.guidRegistry();
    const named = interfacesNamed(record, registry);
    expect(named.installs?.[0]?.name).toBe("gAmdFactoryResetPpiGuid");
    expect(named.locates?.map((entry) => entry.name)).toEqual([
      "gEfiPeiMemoryDiscoveredPpiGuid",
      "gSomethingPpiGuid",
    ]);
    expect(named.notifies).toBeUndefined();
    const wrong = interfacesMisnamed(record, registry);
    expect(wrong.map((entry) => entry.guid)).toEqual([reset, unknown]);
    expect(wrong[0]?.why).toContain("gAmdFactoryResetPpiGuid");
    expect(wrong[1]?.why).toContain("ghidra_guid_add");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/GuidRegistryTests.swift#GuidRegistryTests.testAMirrorDropsARemovedEntry
  // @upstream-differs the server's registry before and after the removal is built here
  it("has a mirror drop a removed entry", async () => {
    const mirror = await memoryStore("/mirror");
    expect(Object.keys((await mirror.guidRegistry()).entries)).toEqual([]);
    await mirror.mirrorGuids(
      GuidRegistry.make({
        [reset]: guidEntry("gAmdFactoryResetPpiGuid", GuidSource.review(rn, "0x9A0F1C0")),
      })
    );
    expect((await mirror.guidRegistry()).entries[reset]).toBeDefined();
    await mirror.mirrorGuids(GuidRegistry.make());
    expect((await mirror.guidRegistry()).entries[reset]).toBeUndefined();
  });

  // @web-only the registry comes back from its file as it went, written the store's way
  it("round-trips through the file", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const registry = GuidRegistry.make({
      [reset]: {
        ...guidEntry("gAmdFactoryResetPpiGuid", GuidSource.review(rn, "0x9A0F1C0")),
        citations: [{ module: rn, address: "0x9A0F1C0" }],
      },
    });
    await store.mirrorGuids(registry);
    expect(await store.guidRegistry()).toEqual(registry);
    const text = decodeUtf8((await files.read(store.guidRegistryURL)) ?? new Uint8Array());
    expect(text.startsWith('{\n  "entries" : {')).toBe(true);
    const entries = (parseJSON(text) as { entries: Record<string, unknown> }).entries;
    expect(GuidEntry.decode(entries[reset], "$")).toEqual(registry.entries[reset]);
  });
});

/** A state as an offer leaves it. */
function state(
  name: string,
  changedIn: number,
  fields: Partial<ECRegisterState> = {}
): ECRegisterState {
  return { name, status: "firmware", by: "Agent", at, changedIn, ...fields };
}

describe("ECRegisterRegistry", () => {
  const chip = "it8227e";

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECRegisterRegistryTests.swift#ECRegisterRegistryTests.testTheMapAtAnyVersionIsRebuilt
  // @upstream-differs the file is written as the server's four offers leave it
  it("rebuilds the map at any version", async () => {
    const key = ECRegisterFile.key("register", 0xf01c00n);
    expect(key).toBe("0x00F01C00");
    const store = await memoryStore();
    const first = state("SMB_4P7USL", 1, { status: "unverified", width: 1, block: "SMB" });
    const third = state("SMB_HOSTA_A", 3, {
      status: "guess",
      width: 1,
      block: "SMB",
      replacedIn: 4,
    });
    const fourth = state("SMB_HOSTA_A", 4, { width: 1, block: "SMB", description: "host status" });
    const entries: Record<string, ECRegisterEntry> = {
      [key]: { current: fourth, history: [{ ...first, replacedIn: 3 }, third] },
      [ECRegisterFile.key("register", 0xf01c01n)]: {
        current: state("SMB_HOCTL_A", 2, { width: 1, block: "SMB" }),
      },
    };
    await store.mirrorRegisters(ECRegisterFile.make(chip, 4, entries));
    const file = await store.registerFile(chip);
    expect(file.version).toBe(4);
    expect(ECRegisterFile.state(file, "register", key, 0)).toBeUndefined();
    expect(ECRegisterFile.state(file, "register", key, 1)?.name).toBe("SMB_4P7USL");
    expect(ECRegisterFile.state(file, "register", key, 2)?.name).toBe("SMB_4P7USL");
    expect(ECRegisterFile.state(file, "register", key, 3)?.status).toBe("guess");
    expect(ECRegisterFile.state(file, "register", key, 4)?.description).toBe("host status");
    expect(Object.keys(ECRegisterFile.map(file, "register", 1)).length).toBe(1);
    expect(Object.keys(ECRegisterFile.map(file, "register", 2)).length).toBe(2);
    expect(ECRegisterFile.everName(file, "SMB_4P7USL", "register")).toEqual([key]);
    expect(ECRegisterFile.everName(file, "SMB_NONE", "register")).toEqual([]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECRegisterRegistryTests.swift#ECRegisterRegistryTests.testTheFileRoundTripsThroughJSON
  // @upstream-differs the file is written as the server's two offers leave it
  it("round-trips the file through JSON", async () => {
    const files = new MemoryStoreFiles();
    const store = await memoryStore("/store", files);
    const evidence = { module: digestOf("ItEcNmD562"), addresses: ["0x3C5A"] };
    const written = ECRegisterFile.make(
      chip,
      2,
      {
        [ECRegisterFile.key("register", 0xf01c00n)]: {
          current: state("SMB_HOSTA_A", 1, {
            width: 1,
            block: "SMB",
            bits: [{ lsb: 0, width: 2, name: "LV", meaning: "levels" }],
            evidence,
          }),
        },
      },
      { [ECRegisterFile.key("irq", 160n)]: { current: state("SMB_E", 2, { evidence }) } }
    );
    await store.mirrorRegisters(written);
    const file = await store.registerFile(chip);
    expect(
      ECRegisterFile.decode(readJSON(ContentStore.encode(ECRegisterFile.encode(file))), "$")
    ).toEqual(file);
    expect(file).toEqual(written);
    const text = decodeUtf8((await files.read(store.registerFileURL(chip))) ?? new Uint8Array());
    expect(text).toContain('"changedIn"');
    expect(await store.registerChips()).toEqual(["it8227e"]);
    expect(await store.registerSummaries()).toEqual([{ chip, version: 2, registers: 1, irqs: 1 }]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECRegisterRegistryTests.swift#ECRegisterRegistryTests.testAMirrorWritesOnlyAChange
  // @upstream-differs the writes are counted, where upstream compares the file's modification time
  it("has a mirror write only a change", async () => {
    const files = new MemoryStoreFiles();
    const mirror = await memoryStore("/mirror", files);
    const served = ECRegisterFile.make(chip, 1, {
      [ECRegisterFile.key("register", 0xf01c00n)]: { current: state("SMB_HOSTA_A", 1) },
    });
    await mirror.mirrorRegisters(served);
    let writes = 0;
    const write = files.write.bind(files);
    files.write = async (path, data) => {
      writes += 1;
      return write(path, data);
    };
    // The same file is not written again.
    await mirror.mirrorRegisters(served);
    expect(writes).toBe(0);
    expect(await mirror.registerFile(chip)).toEqual(served);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECRegisterRegistryTests.swift#ECRegisterRegistryTests.testPinsAreTheBitsOfTheChipsPackage
  it("reads pins as the bits of the chip's package", () => {
    const bits = [
      { lsb: 0, width: 1, name: "GPF0", pin: "85", package: "TQFP128", source: "boardview" },
      { lsb: 1, width: 1, name: "GPF1", pin: "A7", package: "BGA", source: "other board" },
      { lsb: 2, width: 1, name: "GPF2" },
    ];
    const file = ECRegisterFile.make("it8227e", 1, {
      "0x00F01606": { current: state("GPIO_GPDRF", 1, { bits, at: "2026-11-29T00:00:00Z" }) },
    });
    expect(ECRegisterFile.pins(file, "TQFP128")).toEqual({
      GPF0: { pin: "85", source: "boardview" },
    });
    expect(ECRegisterFile.pins(file, undefined)).toEqual({});
  });

  // @web-only a chip with no registry is refused by name, and an unseeded one is empty
  it("refuses a chip it has no registry of, and reads an unseeded one as empty", async () => {
    const store = await memoryStore();
    await expect(store.registerFile("it5570")).rejects.toThrow(
      "no register registry for chip it5570: known are it8227e"
    );
    expect(await store.registerFile(chip)).toEqual(ECRegisterFile.make(chip));
    expect(await store.registerChips()).toEqual([]);
  });
});

describe("LibraryRegistry", () => {
  const first = digestOf("AmdSocFp6CznPei");
  const body = LibraryBody.make(0x15, "00112233445566aa", "0123456789abcdef");

  /** The index and history `putLibraryEntries` leaves for SetMem, at `version` versions. */
  async function published(store: ContentStore, versions: number) {
    const objects = [];
    for (let version = 1; version <= versions; version += 1) {
      objects.push(
        await store.putObject(
          encodeUtf8(
            JSON.stringify({ kind: "edk2", name: "SetMem", plate: `v${version}`, schema: 1 })
          )
        )
      );
    }
    const source = { module: first, address: "0x9A91116", rev: 32 + versions, by: "agent" };
    const last = objects[objects.length - 1];
    if (last === undefined) throw new Error("no version");
    const entry: LibraryIndexEntry = {
      version: versions,
      entry: last,
      name: "SetMem",
      kind: "edk2",
      source,
      variants: [{ body, module: first }],
    };
    const index: LibraryIndex = {
      ...LibraryIndex.make(),
      entries: { [LibraryBody.key(body)]: entry },
      bodies: { [LibraryBody.key(body)]: LibraryBody.key(body) },
    };
    const history: LibraryHistory = {
      id: LibraryBody.key(body),
      versions: objects.map((object, at) => ({
        version: at + 1,
        entry: object,
        source: { ...source, rev: 33 + at },
        recordedAt: "2026-12-17T10:00:00+00:00",
      })),
    };
    await store.mirrorLibrary(index);
    await store.atomicWrite(
      ContentStore.encode(LibraryHistory.encode(history)),
      store.libraryHistoryURL(history.id)
    );
    return { index, objects };
  }

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryRegistryTests.swift#LibraryRegistryTests.testCollectionKeepsEveryVersion
  // @upstream-differs the index and the history are written as the server's two publishes leave
  // them
  it("keeps every version through a collection", async () => {
    const store = await memoryStore();
    const { objects } = await published(store, 2);
    const versions = (await store.libraryHistory(LibraryBody.key(body)))?.versions.map(
      (version) => version.entry.hex
    );
    expect(versions).toEqual(objects.map((object) => object.hex));
    await store.collectGarbage(false);
    for (const object of objects) expect(await store.hasObject(object)).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryRegistryTests.swift#LibraryRegistryTests.testAMirrorTakesTheServedIndex
  // @upstream-differs the served index is written as the server's publish leaves it
  it("has a mirror take the served index", async () => {
    const files = new MemoryStoreFiles();
    const server = await memoryStore("/server", files);
    await published(server, 1);
    const served = await server.libraryIndex();
    const mirror = await memoryStore("/mirror", files);
    await mirror.mirrorLibrary(served);
    expect(await mirror.libraryIndex()).toEqual(served);
    expect(served.libraries).toEqual(LibraryIndex.declaredLibraries(served));
  });

  // @web-only an id that would leave the history folder is refused, an empty store has an
  // empty index, and the registry's state is the digest of its index
  it("refuses an unsafe id and reads an empty store as an empty index", async () => {
    const store = await memoryStore();
    await expect(store.libraryHistory("../x")).rejects.toThrow();
    expect(await store.libraryHistory("abc")).toBeUndefined();
    expect((await store.libraryIndex()).entries).toEqual({});
    expect(await store.registryState()).toBe("none");
    await published(store, 1);
    expect(await store.registryState()).toMatch(/^[0-9a-f]{64}$/u);
  });
});

describe("LibraryEntryReview", () => {
  const entry = (object: Record<string, unknown>): Uint8Array => encodeUtf8(JSON.stringify(object));

  // An entry's review is read for what it lacks by the same words a function's gaps use — so
  // the two can be compared before either is changed, without Ghidra.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryRegistryTests.swift#LibraryRegistryTests.testAnEntryReviewsGapsAreReadFromItsObject
  it("reads an entry review's gaps from its object", () => {
    const complete = entry({
      name: "SetMem",
      plate: "EDK2 BaseMemoryLib",
      return_type: "void",
      comments: [{ offset: "0x0", kind: "eol", text: "why" }],
      params: [{ ordinal: 0, name: "Buffer", type: "void *" }],
      locals: [{ storage: "Stack[0x4]:4", first_use: "-0x1", name: "Index", type: "UINTN" }],
    });
    expect(LibraryEntryReview.gaps(complete)).toEqual([]);

    const thin = entry({
      name: "FUN_00001000",
      plate: "",
      return_type: "undefined8",
      comments: [],
      params: [
        { ordinal: 0, name: "param_1", type: "undefined4" },
        { ordinal: 1, name: "Count", type: "UINTN" },
      ],
      locals: [{ storage: "Stack[0x8]:4", first_use: "-0x1", name: "local_8", type: "undefined4" }],
    });
    expect(LibraryEntryReview.gaps(thin)).toEqual([
      "name",
      "plate",
      "comments",
      "params",
      "locals",
      "return",
    ]);

    // A register or a value split over registers is the decompiler's piece, as `assess` reads
    // it: not a gap a review left.
    const fragments = entry({
      name: "ReadSmn",
      plate: "AGESA",
      return_type: "UINT32",
      comments: [{ offset: "0x0" }],
      params: [{ name: "Address", type: "UINT32" }],
      locals: [
        { storage: "ECX:4", first_use: "0x4", name: "extraout_EDX", type: "UINT32" },
        { storage: "EDX:4,EAX:4", first_use: "0x8", name: "uVar1", type: "undefined8" },
        { storage: "HASH:5f75a4dce4:1", first_use: "0x6", name: "in_EAX", type: "UINT32" },
      ],
    });
    expect(LibraryEntryReview.gaps(fragments)).toEqual([]);

    const stack = entry({
      name: "ReadSmn",
      plate: "AGESA",
      return_type: "UINT32",
      comments: [{ offset: "0x0" }],
      params: [{ name: "Address", type: "UINT32" }],
      locals: [{ storage: "Stack[-0x4]:4", first_use: "-0x1", name: "uVar1", type: "UINT32" }],
    });
    // a stack local the review never named is a gap
    expect(LibraryEntryReview.gaps(stack)).toEqual(["locals"]);

    const placeholder = entry({
      name: "LibAmdIoWrite",
      plate: "AGESA",
      return_type: "void",
      comments: [{ offset: "0x0" }],
      params: [
        { name: "Port", type: "undefined4" },
        { name: "Value", type: "UINT8" },
      ],
      locals: [],
    });
    // a parameter the review never typed
    expect(LibraryEntryReview.gaps(placeholder)).toEqual(["params"]);
    expect(LibraryEntryReview.gaps(encodeUtf8("not json"))).toEqual([]);
  });

  // @web-only upstream's rules as ICU and Foundation read them: a name ending in a line
  // terminator is still the placeholder before it, a digit of any script is a digit, a plate of
  // U+FEFF alone is a plate, and bytes that are not UTF-8 are no object
  it("reads a placeholder, a plate and the bytes as ICU and Foundation do", () => {
    for (const name of [
      "param_1\n",
      "uVar3\r\n",
      "local_8\u2028",
      "FUN_1000\u0085",
      "undefined4\n",
    ]) {
      expect(LibraryEntryReview.isPlaceholder(name)).toBe(true);
    }
    expect(LibraryEntryReview.isPlaceholder("param_1\n\n")).toBe(false);
    expect(LibraryEntryReview.isPlaceholder("undefined\nX")).toBe(false);
    // ARABIC-INDIC DIGIT ONE and FULLWIDTH DIGIT TWO are decimal digits to ICU.
    expect(LibraryEntryReview.isPlaceholder("param_\u0661")).toBe(true);
    expect(LibraryEntryReview.isPlaceholder("uVar\uFF12")).toBe(true);
    expect(LibraryEntryReview.isPlaceholder("Count")).toBe(false);

    const withPlate = (plate: string) =>
      entry({ name: "SetMem", plate, return_type: "void", comments: [{}], params: [], locals: [] });
    expect(LibraryEntryReview.gaps(withPlate("\uFEFF"))).toEqual([]);
    expect(LibraryEntryReview.gaps(withPlate(" \u00A0\u3000\n\t"))).toEqual(["plate"]);
    expect(LibraryEntryReview.gaps(new Uint8Array([0x7b, 0xff, 0x7d]))).toEqual([]);
  });

  // A published analysis' gaps by entry: what the review recorded, plus a placeholder return
  // type, so a registry decision reads the same words the panel shows — and never the listing's
  // unused stack slots.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryRegistryTests.swift#LibraryRegistryTests.testAnAnalysissGapsAreReadByEntry
  it("reads an analysis' gaps by entry", () => {
    const artifact = CodeArtifact.fromData(`{"script_version": 9, "ghidra": "12.1.2", "functions": [
      {"entry": "0x1000", "name": "SetMem", "signature": "void SetMem(void)",
       "review_gaps": ["plate"], "instructions": [{"address": "0x1000", "text": "RET"}]},
      {"entry": "0x2000", "name": "RShiftU64", "signature": "undefined8 RShiftU64(UINT64 A)",
       "instructions": [{"address": "0x2000", "text": "RET"}]}
    ]}`);
    const gaps = CodeArtifact.reviewGapsByEntry(artifact);
    expect(gaps["0x1000"]).toEqual(["plate"]);
    // an undefined return type is the decompiler's
    expect(gaps["0x2000"]).toEqual(["return"]);
    expect(gaps["0x3000"]).toBeUndefined();
  });

  // TOOL_CONTRACTS §18 W10: the same names `ExportCode.placeholder` takes for Ghidra's own.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryRegistryTests.swift#LibraryRegistryTests.testEveryFormOfGhidrasNameForAStackVariableIsAPlaceholder
  it("takes every form of Ghidra's name for a stack variable for a placeholder", () => {
    for (const name of [
      "local_88",
      "local_res10",
      "uStack_c4",
      "pUStack_b8",
      "auStack_28",
      "SStack_60",
      "apuStack_28",
      "aiStack_8",
      "Stack_10",
      "in_stack_00000008",
      "uStackX_14",
      "uStackY_30",
      "uStack0000000c",
      "uStack_18_00",
      "local_18_00",
      "uStack0000000000000030",
    ]) {
      expect(LibraryEntryReview.isPlaceholder(name), name).toBe(true);
    }
    for (const name of [
      "TaskStack_1",
      "IrqStack_0",
      "TopOfStack",
      "StackBase",
      "Stack_Pointer",
      "local_buffer",
      "Buffer_00",
    ]) {
      expect(LibraryEntryReview.isPlaceholder(name), name).toBe(false);
    }
  });

  // What the C still prints under a placeholder: locals and parameters, each once, with no word
  // of a comment or a type taken for one; and no gap.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryRegistryTests.swift#LibraryRegistryTests.testTemporariesAreReadFromTheCAndAreNotAGap
  it("reads temporaries from the C, and they are not a gap", () => {
    const c =
      "/* uVar9 */ undefined4 f(int param_1) { int uVar1; in_ECX = uVar1 + Named + param_1 + uVar1; }";
    const span = (text: string, kind: string, from = 0): unknown[] => [
      c.indexOf(text, from),
      text.length,
      kind,
    ];
    const spans = [
      span("uVar9", "comment"),
      span("undefined4", "type"),
      span("param_1", "parameter"),
      span("uVar1", "local"),
      span("in_ECX", "local"),
      span("Named", "local"),
      span("uVar1", "local", c.length - 8),
    ];
    const artifact = CodeArtifact.fromData(
      JSON.stringify({
        script_version: 9,
        program: { image_base: "0x0" },
        functions: [
          {
            entry: "0x10",
            name: "F",
            c,
            c_spans: spans,
            review_level: "library",
            review_gaps: [],
            instructions: [],
          },
          { entry: "0x20", name: "NoSpans", c: "uVar1;", instructions: [] },
        ],
      })
    );
    const [first, second] = artifact.functions;
    if (first === undefined || second === undefined) throw new Error("two functions");
    expect(LibraryEntryReview.temporaries(first)).toEqual(["param_1", "uVar1", "in_ECX"]);
    // no spans, nothing claimed
    expect(LibraryEntryReview.temporaries(second)).toEqual([]);
    expect(first.reviewGaps).toEqual([]);
  });
});
