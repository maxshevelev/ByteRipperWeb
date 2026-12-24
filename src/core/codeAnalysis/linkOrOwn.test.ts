import { beforeEach, describe, expect, it } from "vitest";
import { CodeArtifact, type CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import {
  LibraryBody,
  LibraryIndex,
  type LibraryIndexEntry,
  type LibraryTakenOut,
} from "@/core/codeAnalysis/libraryIndex";
import { AnalysisManifest, SHA256Digest } from "@/core/codeAnalysis/models";
import { memoryStore, sortedJSON, writeAnalysis } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";

// `Design/TOOL_CONTRACTS.md` §7.7, as a reader meets it: a link reads the entry or the record it
// names, whatever the registry has learned since.
// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LinkOrOwnTests.swift#LinkOrOwnTests
// @upstream-differs only the reading half: the app never writes a store, so each case's index is
// mirrored as the server's write leaves it, where upstream's cases write it through a publish or a
// `changeLibrary`
describe("LinkOrOwn", () => {
  let store: ContentStore;
  const copy = "15-00112233445566aa-0123456789abcdef";
  const other = "16-1111111111111111-2222222222222222";
  const source = SHA256Digest.of(encodeUtf8("source"));
  const bodyOf = (key: string) => {
    const [size, full, specific] = key.split("-");
    return LibraryBody.make(Number.parseInt(size ?? "0", 16), full ?? "", specific ?? "");
  };

  beforeEach(async () => {
    store = await memoryStore();
  });

  // The entry's review and its code, as the case's publish leaves them in the store.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LinkOrOwnTests.swift#LinkOrOwnTests.register
  const objects = async (name: string) => ({
    review: await store.putObject(
      sortedJSON({
        schema: 1,
        name,
        kind: "edk2",
        plate: "the entry's",
        function: { entry: "0x1000", name, c: `entry text of ${name}`, size: 1 },
      })
    ),
    code: await store.putObject(
      sortedJSON({
        base: "0x1000",
        instructions: [{ address: "0x1000", bytes: "90", text: "NOP" }],
      })
    ),
  });

  const row = (
    name: string,
    review: SHA256Digest,
    variants: LibraryIndexEntry["variants"]
  ): LibraryIndexEntry => ({
    version: 1,
    entry: review,
    name,
    kind: "edk2",
    source: { module: source, address: "0x1000", rev: 1, by: "agent" },
    variants,
  });

  const record = (
    id: string,
    review: SHA256Digest,
    variant: LibraryTakenOut["variant"],
    reason: string
  ): LibraryTakenOut => ({
    id,
    name: "CopyMem",
    kind: "edk2",
    version: 1,
    entry: review,
    variant,
    source: { module: source, address: "0x1000", rev: 1, by: "agent" },
    reason,
    at: "2026-12-24T00:00:00Z",
  });

  // Module A's analysis, its function stored as a link to `copy`.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LinkOrOwnTests.swift#LinkOrOwnTests.read
  const read = async (): Promise<CodeFunction> => {
    const artifact = CodeArtifact.fromData(
      sortedJSON({
        script_version: 10,
        ghidra: "12.2",
        functions: [{ entry: "0x10", name: "Copy", body: copy, registry: copy }],
      })
    );
    const fn = (await store.throughRegistry(artifact)).functions[0];
    if (fn === undefined) throw new Error("no function");
    return fn;
  };

  // The module that made the entry cut its function again; another module links to the body it
  // was, and reads it until its own publish.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LinkOrOwnTests.swift#LinkOrOwnTests.testALinkToABodyCutAgainReadsItsRecord
  it("reads a link to a body cut again from its record", async () => {
    const { review, code } = await objects("CopyMem");
    await store.mirrorLibrary({
      ...LibraryIndex.make(),
      entries: { [copy]: row("CopyMem", review, [{ body: bodyOf(other), module: source, code }]) },
      bodies: { [other]: copy },
      takenOut: {
        [copy]: record(
          copy,
          review,
          { body: bodyOf(copy), module: source, code },
          `the function was cut again, ${other}`
        ),
      },
    });
    const fn = await read();
    expect(fn.c).toBe("entry text of CopyMem");
    expect(fn.instructions.length).toBe(1);
  });

  // A body split off is followed to its own entry, not to another that holds the same bytes and
  // calls something else.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LinkOrOwnTests.swift#LinkOrOwnTests.testASplitIsFollowedToItsOwnEntry
  it("follows a split to its own entry", () => {
    const entry = (name: string) => row(name, source, [{ body: bodyOf(other), module: source }]);
    const index: LibraryIndex = {
      ...LibraryIndex.make(),
      entries: { [`${other}-12345678`]: entry("Another"), [other]: entry("Split") },
      bodies: { [other]: `${other}-12345678` },
      sameBody: { [other]: [other] },
    };
    expect(LibraryIndex.standing(index, copy, other)).toEqual({ kind: "entry", id: other });
  });

  // Each way a link is followed, one case each: the entry the body is held by, the entry the link
  // names when nothing else holds the body, a record kept under the link's number, a short body by
  // its shape.
  // @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Door.swift#LibraryIndex.standing
  // @web-only upstream reaches these through its publishes; here each rule has its own case
  describe("where a link leads", () => {
    const held = (name: string, key: string) =>
      row(name, source, [{ body: bodyOf(key), module: source }]);

    it("follows the body to the entry that holds it", () => {
      const index: LibraryIndex = {
        ...LibraryIndex.make(),
        entries: { holder: held("Holder", other) },
        bodies: { [other]: "holder" },
      };
      expect(LibraryIndex.standing(index, copy, other)).toEqual({ kind: "entry", id: "holder" });
    });

    it("keeps the entry the link names where nothing holds its body", () => {
      const index: LibraryIndex = {
        ...LibraryIndex.make(),
        entries: { [copy]: held("CopyMem", copy) },
        bodies: { [copy]: copy },
      };
      expect(LibraryIndex.standing(index, copy, other)).toEqual({ kind: "entry", id: copy });
    });

    it("reads a record kept under the link's number", () => {
      const out = record("gone", source, { body: bodyOf(copy), module: source }, "out");
      const index: LibraryIndex = { ...LibraryIndex.make(), takenOut: { [copy]: out } };
      expect(LibraryIndex.standing(index, copy, other)).toEqual({ kind: "record", record: out });
      expect(LibraryIndex.standing(index, copy, undefined)).toEqual({
        kind: "record",
        record: out,
      });
    });

    it("takes a short body for the entry of its shape", () => {
      const short = "3-00112233445566aa-0123456789abcdef";
      const index: LibraryIndex = {
        ...LibraryIndex.make(),
        entries: { [short]: held("Short", short) },
        bodies: { [short]: short },
      };
      const sameShape = "3-00112233445566aa-ffffffffffffffff";
      expect(LibraryIndex.standing(index, short, sameShape)).toEqual({ kind: "entry", id: short });
      // Its record, too, by the shape.
      const out = record(short, source, { body: bodyOf(short), module: source }, "out");
      const taken: LibraryIndex = { ...LibraryIndex.make(), takenOut: { elsewhere: out } };
      expect(LibraryIndex.standing(taken, short, sameShape)).toEqual({
        kind: "record",
        record: out,
      });
    });

    // Two entries with one review object are two entries: each link reads its own.
    it("reads each of two entries that share a review as itself", async () => {
      const { review, code } = await objects("CopyMem");
      await store.mirrorLibrary({
        ...LibraryIndex.make(),
        entries: {
          [copy]: row("CopyMem", review, [{ body: bodyOf(copy), module: source, code }]),
          [other]: row("CopyMem", review, [{ body: bodyOf(other), module: source, code }]),
        },
        bodies: { [copy]: copy, [other]: other },
      });
      const artifact = CodeArtifact.fromData(
        sortedJSON({
          script_version: 10,
          ghidra: "12.2",
          functions: [
            { entry: "0x10", name: "A", body: copy, registry: copy },
            { entry: "0x20", name: "B", body: other, registry: other },
          ],
        })
      );
      const read = (await store.throughRegistry(artifact)).functions;
      expect(read.map((fn) => fn.libraryEntry?.id)).toEqual([copy, other]);
    });
  });

  // A collection deletes what nothing names: it must know everything that names.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LinkOrOwnTests.swift#LinkOrOwnTests.testACollectionStopsAtWhatItCannotRead
  // @upstream-differs the entry is mirrored as the server's publish leaves it, and the module's
  // analysis written as a mirror copies it
  it("stops a collection at what it cannot read", async () => {
    const { review, code } = await objects("CopyMem");
    await store.mirrorLibrary({
      ...LibraryIndex.make(),
      entries: { [copy]: row("CopyMem", review, [{ body: bodyOf(copy), module: source, code }]) },
      bodies: { [copy]: copy },
    });
    const manifest = await writeAnalysis(
      store,
      {
        sha256: SHA256Digest.of(encodeUtf8("A")),
        size: 4,
        name: "A",
        kind: "pe32",
        language: "x86:LE:32:default",
        imageBase: "0x0",
      },
      {
        id: "code-v10-types2-ghidra-12.2",
        exporter: 10,
        ghidra: "12.2",
        script: "ExportCode.java",
      },
      sortedJSON({
        script_version: 10,
        ghidra: "12.2",
        functions: [{ entry: "0x10", name: "Copy", body: copy, registry: copy }],
      })
    );
    const key = AnalysisManifest.key(manifest);
    if (key === undefined) throw new Error("no key");
    for (const path of [store.libraryIndexURL, store.manifestURL(key)]) {
      const whole = await store.files.read(path);
      if (whole === undefined) throw new Error(`no ${path}`);
      const objectsBefore = (await store.files.list(store.objectsURL)).length;
      await store.atomicWrite(encodeUtf8("damaged"), path);
      const error = await store.collectGarbage(false).catch((caught: unknown) => caught);
      expect((error as CodeAnalysisError).reason.kind).toBe("storeUnreadable");
      expect((await store.files.list(store.objectsURL)).length).toBe(objectsBefore);
      expect(await store.hasObject(review)).toBe(true);
      await store.atomicWrite(whole, path);
    }
    // Readable again, it keeps what is named.
    await store.collectGarbage(false);
    expect(await store.hasObject(review)).toBe(true);
    expect(await store.hasObject(code)).toBe(true);
  });

  // An index that cannot be read is not an empty one: it is named, and nothing reads it as none.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LinkOrOwnTests.swift#LinkOrOwnTests.testAnUnreadableRegistryIsNotAnEmptyOne
  // @upstream-differs read, not written: upstream's case is a publish refused by it
  it("names an unreadable registry rather than reading it as empty", async () => {
    await store.atomicWrite(encodeUtf8("damaged"), store.libraryIndexURL);
    const error = await store.libraryIndex().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CodeAnalysisError);
    expect((error as CodeAnalysisError).reason.kind).toBe("storeUnreadable");
    expect((error as Error).message).toMatch(/index\.json cannot be read: /u);
  });

  // A body taken out stays readable (S5): an index with no entries left is not an empty one.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LinkOrOwnTests.swift#LinkOrOwnTests.testALinkToATakenOutBodyReadsWithItsText
  it("reads a link to a taken-out body with its text", async () => {
    const { review, code } = await objects("CopyMem");
    await store.mirrorLibrary({
      ...LibraryIndex.make(),
      takenOut: {
        [copy]: record(copy, review, { body: bodyOf(copy), module: source, code }, "wrong"),
      },
    });
    const fn = await read();
    expect(fn.name).toBe("CopyMem");
    expect(fn.c).toBe("entry text of CopyMem");
    expect(fn.instructions.length).toBe(1);

    // And so it reads a function at a time, from the analysis cut into parts.
    // @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ContentStore+Parts.swift#ContentStore.functions
    const digest = await store.putObject(
      sortedJSON({
        script_version: 10,
        ghidra: "12.2",
        functions: [{ entry: "0x10", name: "Copy", body: copy, registry: copy }],
      })
    );
    const [part] = await store.functions(undefined, digest);
    expect(part?.name).toBe("CopyMem");
    expect(part?.c).toBe("entry text of CopyMem");
  });
});
