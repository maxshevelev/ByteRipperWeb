import { describe, expect, it } from "vitest";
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
