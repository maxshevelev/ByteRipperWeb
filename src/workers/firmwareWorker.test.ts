import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256 } from "@/core/crypto/sha256";
import { sourceOver } from "@/firmware/byteSource";
import { lzmaCompress } from "@/firmware/compression/lzmaEncoder";
import { ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import { ECRuntimeLayout, NM_D711_LOG_PUSH } from "@/firmware/ecRuntimeData/ecRuntimeData";
import { FIT } from "@/firmware/fit/fitEntry";
import { readFitTable } from "@/firmware/fit/fitTable";
import { ImageReader } from "@/firmware/imageReader";
import { LenovoDMIFormat, smbiosKey } from "@/firmware/lenovoDmi/lenovoDmiFormat";
import { syntheticECImage } from "@/firmware/testing/ecImages";
import { APPLE_SERIAL, appleImage } from "@/firmware/testing/testAppleDMI";
import { BootGuardImage, bootPolicyV1 } from "@/firmware/testing/testBootGuard";
import { fitImage, fitMicrocode } from "@/firmware/testing/testFit";
import { HP_SERIAL, hpImage, hpVariables } from "@/firmware/testing/testHPDMI";
import * as Test from "@/firmware/testing/testImage";
import { MTM, SERIAL, STANDARD_LOG, testBlock, testLog } from "@/firmware/testing/testLenovoDMI";
import { EFS_SIGNATURE, fletcher32 } from "@/firmware/uefi/amdFirmware";
import type { FlashRegionType } from "@/firmware/uefi/descriptorParser";
import { allDMIStores } from "@/firmware/uefi/dmiStore";
import { guidText } from "@/firmware/uefi/efiGuid";
import { FFS } from "@/firmware/uefi/fileParser";
import { VOLUME_TOP_FILE } from "@/firmware/uefi/knownGuids";
import { LenovoDMIFirmwareReaders } from "@/firmware/uefi/lenovoDmiFirmwareReaders";
import { NAME_LZMA, nameBody, streamBytes } from "@/firmware/uefi/testing/compressedFixtures";
import { parseUefiImage } from "@/firmware/uefi/uefiImage";
import type { UEFINode } from "@/firmware/uefi/uefiNode";
import type { FirmwareWorkerRequest, FirmwareWorkerResponse, WireNode } from "@/workers/protocol";

/**
 * The bytes behind each `Blob` the test hands the worker. Node cannot read a
 * `Blob` synchronously, so the worker's reader is given the bytes it stands for.
 */
const contents = vi.hoisted(() => new WeakMap<Blob, Uint8Array>());

vi.mock("@/workers/blobByteSource", async () => {
  const { sourceOver } = await import("@/firmware/byteSource");
  return {
    BlobByteSource: class {
      constructor(blob: Blob) {
        const bytes = contents.get(blob);
        if (bytes === undefined) throw new Error("a blob the test did not make");
        // biome-ignore lint/correctness/noConstructorReturn: the stand-in is the source over the blob's bytes
        return sourceOver(bytes);
      }
    },
  };
});

/** Everything the worker has answered, in order. */
let posted: FirmwareWorkerResponse[] = [];
let job = 0;

beforeAll(async () => {
  vi.stubGlobal("self", { postMessage: (message: FirmwareWorkerResponse) => posted.push(message) });
  await import("@/workers/firmware.worker");
});

beforeEach(() => {
  posted = [];
});

/** A `Blob` over `bytes`, as the store hands the worker the pane's content. */
function blobOf(bytes: Uint8Array): Blob {
  const blob = new Blob([]);
  contents.set(blob, bytes);
  return blob;
}

/** Asks the worker, and hands back what it answered. */
function ask<Kind extends FirmwareWorkerResponse["kind"]>(
  request: FirmwareWorkerRequest,
  kind: Kind
): Extract<FirmwareWorkerResponse, { kind: Kind }> {
  posted = [];
  (self as unknown as { onmessage: (event: { data: FirmwareWorkerRequest }) => void }).onmessage({
    data: request,
  });
  const answer = posted.find((one) => one.kind === kind);
  if (answer === undefined) {
    throw new Error(`no ${kind} came back: ${posted.map((one) => one.kind).join(", ")}`);
  }
  return answer as Extract<FirmwareWorkerResponse, { kind: Kind }>;
}

/** Opens `bytes` as the pane's image: the top level, and nothing below what it gates. */
const open = (bytes: Uint8Array) =>
  ask({ kind: "openFirmware", id: ++job, content: blobOf(bytes) }, "firmwareRoots").roots;

/** One node's children, read now. */
const expand = (node: readonly number[]) =>
  ask({ kind: "firmwareChildren", id: ++job, node }, "firmwareChildren").children;

/**
 * The tree as the worker holds it, with nothing opened to answer: no node covers
 * an offset past the end, so the walk to it opens nothing.
 */
const look = (size: number) =>
  ask({ kind: "firmwareNodeAtOffset", id: ++job, offset: size }, "firmwareNodeAtOffset").roots;

/** Down through whatever covers `offset`, opening each branch on the way. */
const chain = (offset: number) =>
  ask({ kind: "firmwareNodeAtOffset", id: ++job, offset }, "firmwareNodeAtOffset");

const addresses = () =>
  ask({ kind: "firmwareAddresses", id: ++job }, "firmwareAddresses").addressDiff;

const invalidate = (bytes: Uint8Array, range: readonly [number, number], sizeDelta = 0) =>
  ask(
    { kind: "firmwareInvalidate", id: ++job, content: blobOf(bytes), range, sizeDelta },
    "firmwareInvalidated"
  ).roots;

const ranges = () => ask({ kind: "firmwareProtectedRanges", id: ++job }, "firmwareProtectedRanges");

/** A node of `nodes`, wherever it is in them. */
function all(nodes: readonly WireNode[]): WireNode[] {
  return nodes.flatMap((node) => [node, ...all(node.children)]);
}

const biosOf = (roots: readonly WireNode[]) =>
  roots[0]?.children.find((child) => child.name === "BIOS region") as WireNode;

const volumeA = Test.volume({
  length: 0x1000,
  files: [Test.file({ body: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) })],
});
const volumeB = Test.volume({
  length: 0x1000,
  files: [Test.file({ body: new Uint8Array([9, 9, 9]) })],
});

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, one) => total + one.length, 0));
  let at = 0;
  for (const one of parts) {
    out.set(one, at);
    at += one.length;
  }
  return out;
}

/**
 * Two volumes back to back in the BIOS region, so region-level and volume-level
 * expansion can be tested independently of each other.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.twoVolumeImage
 */
function twoVolumeImage(): Uint8Array {
  return Test.intelImage({
    size: 0x8000,
    regions: [
      { type: "descriptor", start: 0, end: 0x1000 },
      { type: "me", start: 0x1000, end: 0x2000 },
      { type: "bios", start: 0x4000, end: 0x8000 },
    ],
    contents: new Map<FlashRegionType, Uint8Array>([["bios", concat(volumeA, volumeB)]]),
  });
}

/**
 * The image the second pass is written for: a BIOS region whose last volume ends
 * at the top of the file and holds a Volume Top File.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.anchoredImage
 */
function anchoredImage(): Uint8Array {
  const volume = Test.volume({
    length: 0x1000,
    // Eight bytes, so the file ends eight-byte aligned and the pad file in
    // front of the VTF starts where the walk looks for it.
    files: [Test.file({ body: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) })],
    lastFile: Test.volumeTopFile({ size: 0x100 }),
  });
  return Test.intelImage({
    size: 0x8000,
    regions: [
      { type: "descriptor", start: 0, end: 0x1000 },
      { type: "me", start: 0x1000, end: 0x2000 },
      { type: "bios", start: 0x7000, end: 0x8000 },
    ],
    contents: new Map<FlashRegionType, Uint8Array>([["bios", volume]]),
  });
}

/**
 * An image whose Boot Policy names one IBB segment and the post-IBB range, with
 * the DXE Core inside an LZMA section.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.bootGuardImage
 */
function bootGuardImage(): { image: BootGuardImage; segment: { start: number; end: number } } {
  const image = new BootGuardImage({ dxeCoreCompressed: true });
  const segment = { start: image.ibb.start, end: image.ibb.start + 0x100 };
  image.install(
    bootPolicyV1({
      segments: [{ base: image.address(segment.start), size: 0x100 }],
      ibbHash: image.sha256Of(segment),
      postIbbHash: image.sha256Of(BootGuardImage.dxeVolume),
    })
  );
  return { image, segment };
}

/**
 * The shared, incrementally read parse — a region's raw-area scan and a volume's
 * file walk deferred until a row asks for them — as the worker holds it.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests
 * @upstream-differs the tree is the worker's and each answer is synchronous: what upstream awaits, a request answers at once, and what is being read is the store's (`firmwareAsks.test.ts`)
 */
describe("the lazy tree", () => {
  describe("roots and region-level laziness", () => {
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testRootsAreAvailableImmediatelyWithoutExpandingRegions
    it("has its roots at once, without opening a region", () => {
      const roots = open(twoVolumeImage());
      expect(roots.map((node) => node.kind)).toEqual(["intelImage"]);
      expect(roots[0]?.children.map((node) => node.kind)).toEqual([
        "flashDescriptor",
        "region",
        "padding",
        "region",
      ]);
      const bios = biosOf(roots);
      expect(bios.children).toEqual([]);
      expect(bios.isExpandable).toBe(true);
    });

    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testExpandingARegionRunsInTheBackgroundAndFillsInVolumes
    it("fills a region in with its volumes when it is opened", () => {
      const bios = biosOf(open(twoVolumeImage()));
      const children = expand(bios.id);
      expect(children.filter((node) => node.kind === "volume")).toHaveLength(2);
      // Kept: asking again answers without reading again.
      expect(expand(bios.id).filter((node) => node.kind === "volume")).toHaveLength(2);
    });

    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testAnMERegionThatIsNotReadFurtherIsNeverExpandable
    it("never offers to open an ME region it does not read further", () => {
      const me = open(twoVolumeImage())[0]?.children.find((node) => node.name === "ME region");
      expect(me?.isExpandable).toBe(false);
      expect(me?.children).toEqual([]);
    });
  });

  describe("volume-level laziness", () => {
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testExpandingAVolumeRunsInTheBackgroundAndFillsInFiles
    it("fills a volume in with its files when it is opened", () => {
      const bios = biosOf(open(twoVolumeImage()));
      const first = expand(bios.id)[0] as WireNode;
      expect(first.isExpandable).toBe(true);
      expect(first.children).toEqual([]);

      expect(expand(first.id).filter((node) => node.kind === "file")).toHaveLength(1);
    });

    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testExpandingOneVolumeDoesNotDisturbItsSibling
    it("leaves a volume's sibling closed when it is opened", () => {
      const bytes = twoVolumeImage();
      const bios = biosOf(open(bytes));
      const volumes = expand(bios.id).filter((node) => node.kind === "volume");
      expect(volumes).toHaveLength(2);

      expand((volumes[0] as WireNode).id);

      const sibling = biosOf(look(bytes.length)).children[1] as WireNode;
      expect(sibling.isExpandable).toBe(true);
      expect(sibling.children).toEqual([]);
    });
  });

  describe("addresses, from the VTF and nothing else", () => {
    // The mapping is worked out without opening the containers on the way: the
    // answer matches what a full parse of the same bytes says.
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testResolvingAddressesFindsTheVtfWithoutParsingTheImage
    // @upstream-differs no reset vector crosses the wire: the mapping is what the panel asks for
    it("finds the VTF without parsing the image", () => {
      const bytes = anchoredImage();
      open(bytes);

      expect(addresses()).toBe(parseUefiImage(sourceOver(bytes)).addressDiff);
      expect(addresses()).toBeDefined();
      // Nothing was opened to learn it: the VTF ends the image.
      expect(biosOf(look(bytes.length)).children).toEqual([]);
    });

    // The anchor is marked wherever the tree reaches it — which, since the
    // mapping is worked out from the tail without opening anything, is only once
    // the volume holding the VTF has been walked.
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testTheVtfIsMarkedFixedOnceItsBranchIsOpen
    it("marks the VTF fixed once its branch is open", () => {
      const bytes = anchoredImage();
      open(bytes);
      expect(addresses()).toBeDefined();
      const vtf = guidText(VOLUME_TOP_FILE);
      expect(all(look(bytes.length)).find((node) => node.guid === vtf)).toBeUndefined();

      const opened = chain(0x7f80).roots;

      expect(all(opened).find((node) => node.guid === vtf)?.isFixed).toBe(true);
    });

    // A programmer can append bytes of its own after the chip's. The VTF ends the
    // BIOS region the descriptor names, not the file, and the tail still answers.
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testBytesAppendedAfterTheBiosRegionDoNotHideTheVtf
    it("finds the VTF past bytes appended after the BIOS region", () => {
      const bytes = concat(anchoredImage(), new Uint8Array(0xc00).fill(0xff));
      open(bytes);

      expect(addresses()).toBe(0x1_0000_0000 - 0x8000);
      // Found at the region's end, without a walk.
      expect(biosOf(look(bytes.length)).children).toEqual([]);
    });

    // No VTF is not a defect — a dump of one region has none — and the mapping
    // staying unknown is the whole of what that means.
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testAnImageWithNoVtfResolvesToNoMapping
    it("has no mapping for an image with no VTF", () => {
      open(twoVolumeImage());
      expect(addresses()).toBeUndefined();
    });

    // An edit re-opens the question: the anchor may have moved, and the reset
    // vector may be the bytes that were just typed over.
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testAnEditMakesTheMappingUnresolvedAgain
    // @upstream-differs the next ask works the mapping out again from the bytes as they now are, where upstream's says it is unresolved until asked: what is asserted is that the answer is the new bytes'
    it("works the mapping out again after an edit", () => {
      const bytes = anchoredImage();
      open(bytes);
      expect(addresses()).toBeDefined();

      // The VTF typed over.
      const edited = Uint8Array.from(bytes);
      edited.fill(0x00, 0x7f00, 0x8000);
      invalidate(edited, [0x7f00, 0x8000]);

      expect(addresses()).toBeUndefined();
    });
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testMaterializingAnOffsetOpensOnlyItsOwnChain
  it("opens only an offset's own chain when it is reached", () => {
    const bytes = twoVolumeImage();
    const bios = biosOf(open(bytes));

    const reached = chain(bios.header[0] + 0x40);

    const path = reached.path ?? [];
    let nodes: readonly WireNode[] = reached.roots;
    const kinds = path.map((index) => {
      const node = nodes[index] as WireNode;
      nodes = node.children;
      return node.kind;
    });
    expect(kinds[0]).toBe("intelImage");
    expect(kinds).toContain("region");
    expect(kinds).toContain("volume");
    // The sibling volume, which the chain never touched, is still closed.
    const sibling = biosOf(reached.roots).children[1] as WireNode;
    expect(sibling.isExpandable).toBe(true);
    expect(sibling.children).toEqual([]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testFullyExpandedMatchesTheEagerParse
  it("matches the eager parse once everything is opened", () => {
    const bytes = twoVolumeImage();
    const eager = parseUefiImage(sourceOver(bytes));

    const expandEverything = (nodes: readonly WireNode[]): WireNode[] =>
      nodes.map((node) => ({
        ...node,
        children: expandEverything(node.isExpandable ? expand(node.id) : node.children),
      }));
    const lazy = expandEverything(open(bytes));

    const shape = (node: { kind: string; name: string }, header: readonly number[]) =>
      `${node.kind} ${node.name} ${header.join("-")}`;
    const eagerAll = (nodes: readonly UEFINode[]): UEFINode[] =>
      nodes.flatMap((node) => [node, ...eagerAll(node.children)]);
    expect(all(lazy).map((node) => shape(node, node.header))).toEqual(
      eagerAll(eager.roots).map((node) => shape(node, [node.header.start, node.header.end]))
    );
  });

  describe("protected ranges", () => {
    // Read over a copy of the tree: the same ranges a whole parse finds — through
    // the compressed section the DXE Core is in — while the tree the reader sees
    // has opened nothing for them.
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testProtectedRangesAreReadWithoutOpeningTheTree
    it("reads them without opening the tree", () => {
      const { image } = bootGuardImage();
      const before = open(image.bytes);

      const read = ranges();

      expect(read.ranges.map((one) => one.kind)).toEqual(["ibb", "postIbb"]);
      expect(read.ranges.map((one) => one.verdict)).toEqual(["matches", "matches"]);
      expect(read.raw).toEqual(
        parseUefiImage(sourceOver(image.bytes), { readsProtectedRanges: true }).protectedRanges
      );
      // The reading opened a copy.
      expect(look(image.bytes.length)).toEqual(before);
    });

    // An edit drops what was read off the bytes it changed, and the next reading
    // sees the new bytes.
    // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LazyUEFITreeTests.swift#LazyUEFITreeTests.testAnEditForgetsTheRangesAndTheNextReadingSeesIt
    it("forgets them on an edit, and the next reading sees it", () => {
      const { image, segment } = bootGuardImage();
      open(image.bytes);
      expect(ranges().ranges[0]?.verdict).toBe("matches");

      const edited = Uint8Array.from(image.bytes);
      edited[segment.start] = 0x00;
      invalidate(edited, [segment.start, segment.start + 1]);

      expect(ranges().ranges[0]?.verdict).toBe("mismatch");
    });
  });
});

/**
 * A compressed section, reached by the walk to an offset and opened only when a
 * row asks for it.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/CompressedSectionTests.swift#LazyCompressedSectionTests
 */
describe("a lazy compressed section", () => {
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/CompressedSectionTests.swift#LazyCompressedSectionTests.testAReachedSectionIsNotDecodedUntilItIsOpened
  it("is not decoded until it is opened", () => {
    const section = Test.compressionSection(0x02, streamBytes(NAME_LZMA), nameBody().length);
    open(
      concat(
        Test.volume({ length: 0x1000, files: [Test.sectionedFile({ sections: [section] })] }),
        Test.volume({ length: 0x1000, files: [Test.file({ body: new Uint8Array([1, 2, 3]) })] })
      )
    );

    // The section's header is at 0x60: volume header 0x48, file header 0x18.
    const reached = chain(0x70);
    let nodes: readonly WireNode[] = reached.roots;
    let last: WireNode | undefined;
    for (const index of reached.path ?? []) {
      last = nodes[index];
      nodes = last?.children ?? [];
    }
    expect(last?.kind).toBe("section");
    // Reaching it does not open it.
    expect(last?.isExpandable).toBe(true);
    expect(last?.children).toEqual([]);

    const children = expand(last?.id ?? []);
    expect(children.map((node) => node.name)).toEqual(["InnerDriver"]);
    expect(children[0]?.space).toEqual([0x60]);
  });
});

/**
 * Lenovo's DMI store, as the worker finds it for the panel's button and the details: the
 * stores wherever they lie, and which drivers name an entry's key.
 */
describe("the board's identity stores", () => {
  const STORE = Uint8Array.from([
    ...testLog(STANDARD_LOG.slice(2), 0x77),
    ...testBlock({ generation: 3, key: 0x77, entries: [SERIAL, MTM] }),
    ...testBlock({ generation: 4, key: 0x77, entries: [SERIAL] }),
  ]);
  /** A 64 KiB image: the store at `0x8000`, and a driver in a volume at `0x1000`. */
  function image(withDriver: boolean): Uint8Array {
    const bytes = new Uint8Array(0x10000).fill(0xff);
    bytes.set(STORE, 0x8000);
    if (withDriver) {
      const code = Uint8Array.from([
        ...new Array<number>(0x20).fill(0),
        ...LenovoDMIFormat.smbiosNamespace,
        0x00,
        0x04,
      ]);
      const driver = Test.sectionedFile({
        sections: [Test.section({ type: 0x10, body: code }), Test.nameSection("L05SmbiosOverride")],
      });
      bytes.set(Test.volume({ length: 0x1000, files: [driver] }), 0x1000);
    }
    return bytes;
  }

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LenovoDMIStoreTests.swift#LenovoDMIStoreTests.testTheTreeFindsTheStoreWhereverItLies
  it("finds the store wherever it lies", () => {
    open(image(false));
    expect(ask({ kind: "firmwareDmiStores", id: ++job }, "firmwareDmiStores").stores).toEqual([
      { kind: "lenovoDMIStore", range: [0x8000, 0xc000] },
    ]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LenovoDMIStoreTests.swift#LenovoDMIStoreTests.testAnImageWithoutAStoreHasNone
  it("finds none in an image without a store", () => {
    const bytes = image(false);
    bytes.fill(0xff, 0x8000, 0xc000);
    open(bytes);
    expect(ask({ kind: "firmwareDmiStores", id: ++job }, "firmwareDmiStores").stores).toEqual([]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/LenovoDMIStoreTests.swift#LenovoDMIStoreTests.testTheTreeNamesTheDriversThatReadAnEntry
  it("names the drivers that read an entry, by their files", () => {
    open(image(true));
    const found = ask({ kind: "firmwareLenovoReaders", id: ++job }, "firmwareLenovoReaders");
    expect(found.found).toBe(true);
    const readers = new LenovoDMIFirmwareReaders(new Map(found.readers));
    expect(readers.driversOf(smbiosKey(0x0400))).toEqual(["L05SmbiosOverride"]);
    expect(readers.driversOf(smbiosKey(0x0200))).toEqual([]);
  });

  it("has no readers to name where the image has no Lenovo store", () => {
    const bytes = image(true);
    bytes.fill(0xff, 0x8000, 0xc000);
    open(bytes);
    expect(ask({ kind: "firmwareLenovoReaders", id: ++job }, "firmwareLenovoReaders").found).toBe(
      false
    );
  });
});

/**
 * HP's identity, as the worker finds it for the panel's DMI button and names its row: the
 * `HP_MUD` entry, found without the panel opening the way to it, on a copy the store marks
 * deleted too.
 */
describe("HP's DMI area", () => {
  /** The `HP_MUD` entry's range in the file, as the parser and the reader find it. */
  function mudRange(bytes: Uint8Array): [number, number] {
    const source = sourceOver(bytes);
    const [store] = allDMIStores(parseUefiImage(source).roots, new ImageReader(source));
    if (store === undefined) throw new Error("no HP_MUD entry");
    return [store.range.start, store.range.end];
  }

  /** The wire nodes below `nodes`, every branch read. */
  function everything(nodes: readonly WireNode[]): WireNode[] {
    return nodes.flatMap((node) => [
      node,
      ...everything(node.isExpandable ? expand(node.id) : node.children),
    ]);
  }

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/HPDMIAreaTests.swift#HPDMIAreaTests.testTheTreeFindsTheEntry
  it("finds the entry without the panel opening the way to it", () => {
    const bytes = hpImage(hpVariables({ mudState: 0x3c }));
    const [start, end] = mudRange(bytes);
    open(bytes);
    expect(ask({ kind: "firmwareDmiStores", id: ++job }, "firmwareDmiStores").stores).toEqual([
      { kind: "vssEntry", range: [start, end] },
    ]);
  });

  it("names the entry by its serial, on a marked copy too", () => {
    for (const mudState of [0x3f, 0x3c]) {
      const rows = everything(open(hpImage(hpVariables({ mudState }))));
      const mud = rows.filter((one) => one.isHPDMIArea === true);
      expect(mud.map((one) => one.valueRow)).toEqual([`HP_MUD · ${HP_SERIAL}`]);
      expect(rows.find((one) => one.name === "BuildId")?.isHPDMIArea).toBeUndefined();
    }
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/AppleDMIAreaTests.swift#AppleDMIAreaTests.testTheDMIStoresSeeTheStore
  it("finds Apple's SysF store, and the row says whose it is", () => {
    const rows = everything(open(appleImage()));
    const stores = ask({ kind: "firmwareDmiStores", id: ++job }, "firmwareDmiStores").stores;
    expect(stores.map((store) => store.kind)).toEqual(["sysFStore"]);
    const store = rows.find((one) => one.kind === "sysFStore");
    expect(store?.isAppleDMIArea).toBe(true);
    expect(store?.valueRow).toBe(`Apple SysF store · ${APPLE_SERIAL}`);
    // Apple's identity variables say what they hold beside their name.
    // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIAppleDMIDetailTests.swift#UEFIAppleDMIDetailTests.testTheTableLeadsToTheVariables
    expect(rows.find((one) => one.name === "ssn")?.valueRow).toBe(`ssn = ${APPLE_SERIAL}`);
  });

  // A field of HP_MUD is a row that says what it holds.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHPDMIDetailTests.swift#UEFIHPDMIDetailTests.testTheFieldsAreRowsAndTheTableLeadsToThem
  it("names a field of HP_MUD by its value", () => {
    const rows = everything(open(hpImage(hpVariables())));
    const fields = rows.filter((one) => one.kind === "dmiField");
    expect(fields).toHaveLength(6);
    expect(fields[0]?.valueRow).toBe(`Serial number = ${HP_SERIAL}`);
  });
});

describe("an edit of the FIT over a tree nobody has opened", () => {
  const FIRST = 0x4060;

  /**
   * A volume at 0x4000 whose one raw file is a microcode with no room behind it
   * in the file, the volume's free space after it, and a FIT that names it.
   */
  function runInAFile(): Uint8Array {
    const run = Test.file({
      type: FFS.rawType,
      attributes: FFS.checksumBit,
      body: fitMicrocode({ signature: 0x0008_06ec, totalSize: 0x100 }),
    });
    return fitImage({
      rows: [{ type: FIT.microcodeType, target: FIRST }],
      addressDiff: 0xffff_0000,
      contents: new Map([[0x4000, Test.volume({ length: 0x1000, files: [run] })]]),
    });
  }

  // @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.placementTable
  it("grows the file holding the run, though its volume was never opened", () => {
    const bytes = runInAFile();
    const roots = open(bytes);
    // The precondition: the volume holding the run is still shut, as it is for
    // a reader who opened the FIT panel and nothing of the tree.
    const shut = all(roots).find((node) => node.kind === "volume");
    expect(shut?.isExpandable).toBe(true);

    const edit = ask(
      {
        kind: "fitEdit",
        id: ++job,
        edit: {
          kind: "addOrReplace",
          component: fitMicrocode({ signature: 0x0008_06eb, totalSize: 0x100 }),
        },
      },
      "fitEdit"
    );

    expect(edit.problem).toBeUndefined();
    expect(edit.landed).toEqual([FIRST + 0x100, FIRST + 0x200]);
    const edited = Uint8Array.from(bytes);
    for (const write of edit.writes) edited.set(write.bytes, write.offset);
    const tree = parseUefiImage(sourceOver(edited));
    // The file covers both components, its size and its checksums put right —
    // not the new one left loose in the volume's free space behind it.
    const file = tree.allNodes.find((node) => node.kind === "file");
    expect(file === undefined ? -1 : file.body.end).toBe(FIRST + 0x200);
    expect(tree.allNodes.some((node) => node.kind === "nonUEFIData")).toBe(false);
    expect(tree.diagnostics.filter((one) => one.detail.kind === "checksumMismatch")).toEqual([]);
    expect(readFitTable(new ImageReader(sourceOver(edited)), tree).problems).toEqual([]);
  });
});

describe("an EC chip read's run-time data in the detail", () => {
  // The worker's lazily built tree answers the part's detail with the tables, as a parse of
  // the whole image does.
  // @web-only the detail is built in the worker, over the tree it has opened so far
  it("follows the run-time part's rows with its tables", () => {
    const bytes = syntheticECImage(ECRuntimeLayout.chipSize);
    bytes.set(NM_D711_LOG_PUSH, 0x11436);
    bytes.set([0, 0x66, 0x30, 0x40, 4, 0x01, 0, 0], ECRuntimeLayout.eventLog);
    const roots = open(bytes);
    const parts = roots[0]?.children.length === 0 ? expand([0]) : (roots[0]?.children ?? []);
    const at = parts.findIndex((one) => one.name === "EC run-time data");
    expect(at).toBeGreaterThan(-1);
    const detail = ask({ kind: "firmwareDetail", id: ++job, node: [0, at] }, "firmwareDetail");
    expect(detail.detail.tables.map((table) => table.title)).toEqual([
      "Run-time data",
      "Event log · 0x2B800",
    ]);
  });
});

describe("the checksum pass", () => {
  const verify = () => ask({ kind: "firmwareChecksums", id: ++job }, "firmwareChecksums");

  /**
   * An 8 MiB AMD flash: the EFS at `0x20000` names the `$PSP` directory at `0x31000`, which
   * lists one blob at `0x32000`.
   *
   * @upstream ByteRipperTests/UEFIChecksumFlowTests.swift#UEFIChecksumFlowTests.amdFlash
   */
  function amdFlash(): Uint8Array {
    const mapped = 0xff80_0000;
    const bytes = new Uint8Array(0x80_0000).fill(0xff);
    const view = new DataView(bytes.buffer);
    const put32 = (value: number, at: number) => view.setUint32(at, value >>> 0, true);
    put32(EFS_SIGNATURE, 0x2_0000);
    for (let field = 4; field < 0x50; field += 4) put32(0, 0x2_0000 + field);
    put32(mapped + 0x3_1000, 0x2_0014);
    bytes.set([0x24, 0x50, 0x53, 0x50], 0x3_1000); // "$PSP"
    for (const [offset, value] of [
      [8, 1],
      [12, 0],
      [16, 1],
      [20, 0x100],
      [24, mapped + 0x3_2000],
      [28, 0],
    ] as const) {
      put32(value, 0x3_1000 + offset);
    }
    put32(fletcher32(bytes.subarray(0x3_1008, 0x3_1020)), 0x3_1004);
    bytes.fill(0x11, 0x3_2000, 0x3_2100);
    return bytes;
  }

  // An AMD PSP directory with a wrong Fletcher-32 is flagged by the panel's own pass, and Fix
  // Checksum writes the right value.
  // @upstream ByteRipperTests/UEFIChecksumFlowTests.swift#UEFIChecksumFlowTests.testAWrongPSPDirectoryChecksumIsFlaggedAndFixed
  it("flags a wrong PSP directory checksum, and the fix writes the right one", () => {
    const pristine = amdFlash();
    const corrupt = Uint8Array.from(pristine);
    corrupt[0x3_1004] = (corrupt[0x3_1004] ?? 0) ^ 0xff;
    open(corrupt);
    const directory = all(chain(0x3_1000).roots).find((node) => node.kind === "amdDirectory");
    expect(directory).toBeDefined();
    const node = directory?.id ?? [];

    expect([...verify().badChecksums]).toEqual([[node.join("."), ["pspDirectory"]]]);
    const { writes } = ask({ kind: "firmwareRepair", id: ++job, node }, "firmwareRepair");
    expect(writes).toEqual([{ offset: 0x3_1004, bytes: pristine.slice(0x3_1004, 0x3_1008) }]);
  });

  // Each branch is read once, as it appears: a second ask with nothing new has nothing to say.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.checkedIDs
  it("reads only the nodes that have appeared since the last pass", () => {
    const corrupt = Uint8Array.from(volumeA);
    const at = parseUefiImage(sourceOver(volumeA)).roots[0]?.children[0]?.header.start ?? 0;
    corrupt[at] = (corrupt[at] ?? 0) ^ 0xff; // a byte of the file's GUID
    open(corrupt);

    expect([...verify().badChecksums]).toEqual([]); // the volume, still shut
    expand([0]);
    expect([...verify().badChecksums]).toEqual([["0.0", ["fileHeader"]]]);
    expect(() => verify()).toThrow("no firmwareChecksums came back");
  });
});

/**
 * The code scan: the image nodes whose bytes are a module a stored analysis was made from,
 * hashed in the worker against the digests and sizes the page names (G138's done-when).
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests
 */
describe("the code scan", () => {
  /** A TE image's bytes: the magic, then the body. */
  const te = (fill: number) => Uint8Array.from([0x56, 0x5a, ...new Array<number>(30).fill(fill)]);
  const MODULE = te(7);
  const hex = (bytes: Uint8Array) =>
    Array.from(sha256(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const named = [[hex(MODULE), MODULE.length]] as const;

  /** A volume of one file holding the TE section. */
  const plain = (module: Uint8Array) =>
    concat(
      Test.volume({
        length: 0x1000,
        files: [Test.sectionedFile({ sections: [Test.section({ type: 0x12, body: module })] })],
      }),
      Test.volume({ length: 0x1000, files: [Test.file({ body: new Uint8Array([1, 2, 3]) })] })
    );

  const scan = (modules: readonly (readonly [string, number])[], restart = false) =>
    ask({ kind: "firmwareCodeScan", id: ++job, modules, restart }, "firmwareCodeScan");

  /** Every node of the tree as the worker holds it now, by id text. */
  const ids = (roots: readonly WireNode[]) => all(roots).map((node) => node.id.join("."));

  /** The TE section's id text: the volume, its file, the section — opened. */
  function openToSection(bytes: Uint8Array): string {
    open(bytes);
    const reached = chain(0x48 + 0x18 + 4);
    return (reached.path ?? []).join(".");
  }

  // @web-only G138's done-when: an empty mirror hashes nothing
  it("hashes nothing for an empty index", () => {
    openToSection(plain(MODULE));
    const answer = scan([], true);
    expect(answer.found).toEqual([]);
    expect(answer.hashed).toBe(0);
    expect(answer.done).toBe(true);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testABodyOfAnotherLengthIsNotHashed
  it("reads and hashes no body of a length no module has", () => {
    openToSection(plain(MODULE));
    const answer = scan([[hex(MODULE), MODULE.length + 1]], true);
    expect(answer.found).toEqual([]);
    expect(answer.hashed).toBe(0);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnAnalyzedTEImageIsFound
  it("finds an analysed TE image, once", () => {
    const section = openToSection(plain(MODULE));
    const answer = scan(named, true);
    expect(answer.restart).toBe(true);
    expect(answer.found).toEqual([[section, hex(MODULE)]]);
    expect(answer.hashed).toBe(1);
    // Examined once: asked again with the same modules, nothing is hashed twice.
    const again = scan(named);
    expect(again.found).toEqual([]);
    expect(again.hashed).toBe(0);
    // Other modules start it over.
    expect(scan(named, true).found).toEqual([[section, hex(MODULE)]]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAChangedBodyIsNotFound
  // @upstream-differs through an edit of the open image: the badge goes with the changed byte
  it("finds nothing once a byte of the module changes", () => {
    const bytes = plain(MODULE);
    const section = openToSection(bytes);
    expect(scan(named, true).found).toEqual([[section, hex(MODULE)]]);

    const at = 0x48 + 0x18 + 4 + MODULE.length - 1;
    const edited = bytes.slice();
    edited[at] = (edited[at] ?? 0) ^ 0xff;
    invalidate(edited, [at, at + 1]);
    chain(0x48 + 0x18 + 4);
    // The same modules, after the edit: every candidate is examined again, and the changed one
    // is another module.
    const answer = scan(named);
    expect(answer.found).toEqual([]);
    expect(answer.hashed).toBe(1);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnImageInsideACompressedSectionIsFound
  // @upstream-differs through the worker's lazy tree: G138's done-when, the module is found once
  // its compressed branch is read, and not before
  it("finds a module in a compressed section once its branch is read", () => {
    const inner = Test.section({ type: 0x12, body: MODULE });
    const stream = lzmaCompress(inner, { dictionarySize: 1 << 16 });
    if (!stream.ok) throw new Error("the stream did not encode");
    const compressed = Test.compressionSection(0x02, stream.bytes, inner.length);
    open(
      concat(
        Test.volume({ length: 0x1000, files: [Test.sectionedFile({ sections: [compressed] })] }),
        Test.volume({ length: 0x1000, files: [Test.file({ body: new Uint8Array([1, 2, 3]) })] })
      )
    );
    const reached = chain(0x70);
    const path = reached.path ?? [];
    expect(scan(named, true).found).toEqual([]);

    const children = expand(path);
    expect(children).toHaveLength(1);
    const child = [...path, 0].join(".");
    expect(ids(look(0x2000))).toContain(child);
    expect(scan(named).found).toEqual([[child, hex(MODULE)]]);
  });

  // @web-only an edit reads the image again and shuts its branches: the module inside the
  // compressed one, unchanged, is found again once the branch the analysis names is reached again
  it("finds an unchanged module in a compressed section again after an edit that shuts it", () => {
    const inner = Test.section({ type: 0x12, body: MODULE });
    const stream = lzmaCompress(inner, { dictionarySize: 1 << 16 });
    if (!stream.ok) throw new Error("the stream did not encode");
    const compressed = Test.compressionSection(0x02, stream.bytes, inner.length);
    const bytes = concat(
      Test.volume({ length: 0x1000, files: [Test.sectionedFile({ sections: [compressed] })] }),
      Test.volume({ length: 0x1000, files: [Test.file({ body: new Uint8Array([1, 2, 3]) })] })
    );
    open(bytes);
    const path = chain(0x70).path ?? [];
    const child = [...path, 0];
    ask({ kind: "firmwareReach", id: ++job, paths: [child] }, "firmwareReach");
    expect(scan(named, true).found).toEqual([[child.join("."), hex(MODULE)]]);

    // A byte of the volume's free space changes: the volume is read again, its branches shut.
    const at = 0xf00;
    const edited = bytes.slice();
    edited[at] = (edited[at] ?? 0) ^ 0xff;
    invalidate(edited, [at, at + 1]);
    expect(ids(look(0x2000))).not.toContain(child.join("."));
    expect(scan(named).found).toEqual([]);

    ask({ kind: "firmwareReach", id: ++job, paths: [child] }, "firmwareReach");
    expect(scan(named).found).toEqual([[child.join("."), hex(MODULE)]]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeScanTests.swift#UEFICodeScanTests.testAnAnalyzedECImageIsFoundByItsModuleIdentity
  // @upstream-differs through the worker, over the EC image the tests share: its node's length is
  // no reason to skip it, and the digest is the module's identity, not the node's bytes'
  it("finds an EC image by its module's identity", () => {
    const ec = syntheticECImage();
    const firmware = ecFirmwareOf(ec);
    if (firmware === undefined) throw new Error("the EC image did not read");
    const roots = open(ec);
    const node = all(roots).find((one) => one.children[0]?.kind === "ecImagePart");
    expect(node).toBeDefined();
    const answer = scan([[firmware.sha256, firmware.extent]], true);
    expect(answer.found).toEqual([[node?.id.join("."), firmware.sha256]]);
  });
});
