import { describe, expect, it } from "vitest";
import type { ModuleOrigin } from "@/core/codeAnalysis/models";
import { guidText } from "@/firmware/uefi/efiGuid";
import { AMI_HASH_FILE, PHOENIX_HASH_FILE } from "@/firmware/uefi/knownGuids";
import { ROW_MARK_SYMBOL } from "@/tools/toolRowMarkStyle";
import {
  CODE_READINESS_SYMBOL,
  type CodeReadiness,
  rowMarkChannel,
  type ToolRowMarks,
} from "@/tools/toolRowMarks";
import {
  checksumText,
  codeModule,
  holdsChecks,
  moduleFile,
  moduleFileMarks,
  moduleOrigin,
  summaryImage,
  UEFI_TREE_MARKS,
  uefiLegendMarks,
  uefiTreeMarks,
} from "@/tools/uefi/uefiTreeMarks";
import type { WireDiagnostic, WireNode, WireProtectedRange } from "@/workers/protocol";

/**
 * The UEFI tree's row marks (`Design/ROW_MARKS.md` §5.1), decided without a
 * window — upstream's `UEFITreeMarksTests`.
 *
 * Upstream hands `marks(for:in:)` a `UEFINode` and its image; this port hands
 * `uefiTreeMarks` the node the panel holds, as the worker wired it, plus the
 * parse's diagnostics — so a test builds that pair and states what the panel
 * gets. The one gap this port has and upstream has not is checked here too: the
 * Boot Guard background is never drawn (G3).
 */

const LZMA = { algorithm: "LZMA", decodes: true };

/**
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.section
 */
const section = (options: { isExpandable?: boolean; children?: WireNode[] } = {}): WireNode =>
  wire({
    kind: "section",
    subtype: 0x01,
    name: "LZMA compressed section",
    header: [0x60, 0x69],
    body: [0x69, 0x100],
    tail: [0x100, 0x100],
    compression: LZMA,
    ...(options.isExpandable === undefined ? {} : { isExpandable: options.isExpandable }),
    ...(options.children === undefined ? {} : { children: options.children }),
  });

/**
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.inner
 */
const inner = (): WireNode =>
  wire({ kind: "file", name: "Driver", header: [0, 0x18], body: [0x18, 0x40], space: [0x60] });

const hasRail = (marks: ToolRowMarks) =>
  marks.decompressedFrom !== undefined || marks.opensDecompressed === true;
/** A node's GUID as the wire carries it: text, not the value. */
const AMI_HASH_TEXT = guidText(AMI_HASH_FILE);
const PHOENIX_HASH_TEXT = guidText(PHOENIX_HASH_FILE);

function wire(options: Partial<WireNode> = {}): WireNode {
  const header: readonly [number, number] = options.header ?? [0, 0x18];
  return {
    id: options.id ?? [0],
    kind: options.kind ?? "file",
    subtype: options.subtype,
    name: options.name ?? "Driver",
    guid: options.guid,
    header,
    body: options.body ?? [0x18, 0x40],
    tail: options.tail ?? [0x40, 0x40],
    isFixed: options.isFixed ?? false,
    space: options.space ?? [],
    compression: options.compression,
    isErased: options.isErased ?? false,
    isExpandable: options.isExpandable ?? false,
    childDepth: options.childDepth ?? 0,
    typeText: options.typeText ?? "",
    subtypeText: options.subtypeText ?? "",
    children: options.children ?? [],
  };
}

const diagnostic = (message: string, offset: number): WireDiagnostic => ({
  message,
  severity: "error",
  offset,
});

describe("what a row wears", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAPlainNodeWearsNothing
  it("gives a plain node nothing", () => {
    const marks = uefiTreeMarks({
      node: wire({ kind: "padding", name: "Padding", header: [0, 0x10], body: [0x10, 0x10] }),
      diagnostics: [],
    });

    expect(marks.problem).toBeUndefined();
    expect(marks.roles).toEqual([]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAWrongChecksumIsAnError
  it("makes a wrong checksum an error, saying which one is wrong", () => {
    const marks = uefiTreeMarks({
      node: wire(),
      diagnostics: [],
      badChecksums: ["fileHeader", "fileBody"],
    });

    expect(marks.problem?.isError).toBe(true);
    expect(marks.problem?.lines).toEqual(["Invalid checksums: file body, file header"]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAnOpenedOrOpenableSectionWearsTheCompressedBadge
  it("gives a compressed section the badge, and no problem for not being opened yet", () => {
    const opened = uefiTreeMarks({ node: section({ children: [inner()] }), diagnostics: [] });
    expect(opened.roles).toEqual([{ kind: "compressed", algorithm: "LZMA", decoded: true }]);

    const closed = uefiTreeMarks({ node: section({ isExpandable: true }), diagnostics: [] });
    expect(closed.roles).toEqual([{ kind: "compressed", algorithm: "LZMA", decoded: true }]);
    // Not opened yet is not a failure.
    expect(closed.problem).toBeUndefined();
  });

  /**
   * A node inside a compressed section wears the rail, and its tooltip says
   * which section the bytes came out of.
   *
   * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testANodeInsideWearsTheRailAndSaysWhereFrom
   */
  it("gives a node inside the rail, and says where from", () => {
    const roots = [section({ children: [inner()] })];
    const marks = uefiTreeMarks({ node: inner(), diagnostics: [], roots });

    expect(marks.decompressedFrom).toBe("Decompressed from LZMA compressed section at 0x60");
    expect(marks.problem).toBeUndefined();
    expect(marks.roles).toEqual([]);
  });

  /**
   * A section whose row is open on what came out of it starts the rail its
   * subtree wears, so the two read as one bracket; its bytes are still the
   * file's, so it says no "decompressed from". Shut, it has nothing to tie the
   * rail to — even with the branch read.
   *
   * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testASectionStartsTheRailOnlyWhileItsRowIsOpen
   */
  it("starts the rail at a section only while its row is open", () => {
    const opened = section({ children: [inner()] });
    const open = uefiTreeMarks({ node: opened, diagnostics: [], isOpen: true });
    expect(open.opensDecompressed).toBe(true);
    expect(hasRail(open)).toBe(true);
    expect(open.decompressedFrom).toBeUndefined();

    // Read, but shut.
    expect(hasRail(uefiTreeMarks({ node: opened, diagnostics: [], isOpen: false }))).toBe(false);
    // Nothing under it yet.
    const closed = section({ isExpandable: true });
    expect(hasRail(uefiTreeMarks({ node: closed, diagnostics: [], isOpen: true }))).toBe(false);
  });

  /**
   * A section that did not decompress is a caution, in the parse's own words.
   *
   * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testASectionThatDidNotDecompressIsACaution
   */
  it("makes a section that did not decompress a caution", () => {
    const failed = section();
    const marks = uefiTreeMarks({
      node: failed,
      diagnostics: [diagnostic("LZMA data does not decompress", 0x60)],
    });

    expect(marks.roles).toEqual([{ kind: "compressed", algorithm: "LZMA", decoded: false }]);
    expect(marks.problem?.lines).toEqual(["LZMA data does not decompress"]);
    expect(marks.problem?.isError).toBe(false);
    // Nothing came out of it to bracket.
    expect(hasRail(marks)).toBe(false);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAnUndecodedAlgorithmIsGreyAndNotAProblem
  it("marks an algorithm this port does not decode as such, and not as a problem", () => {
    const marks = uefiTreeMarks({
      node: wire({
        kind: "section",
        name: "Brotli compressed section",
        compression: { algorithm: "Brotli", decodes: false },
      }),
      diagnostics: [],
    });

    expect(marks.roles).toEqual([{ kind: "compressed", algorithm: "Brotli", decoded: false }]);
    expect(marks.problem).toBeUndefined();
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/ProtectionMarksTests.swift#ProtectionMarksTests.testRangesNotReadYetMarkNothing
  it("marks nothing while the ranges have not been read", () => {
    const marks = uefiTreeMarks({
      node: wire({ kind: "file", name: "Driver", compression: undefined }),
      diagnostics: [],
    });

    expect(marks.protection).toBeUndefined();
    expect(marks.roles).toEqual([]);
  });
});

describe("the checksums a node is reported for", () => {
  // @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.checksumText
  it("names the one that is wrong", () => {
    expect(checksumText(["fileBody"])).toBe("Invalid file body checksum");
  });

  // @web-only the row once looked the sum up by offset, and found another node's
  it("takes nothing from what the parse said at the same offset", () => {
    const node = wire({ header: [0x100, 0x118], body: [0x118, 0x140], space: [0x60] });
    const said = diagnostic("file body checksum is 0xC9, computed 0xD", 0x111);

    expect(uefiTreeMarks({ node, diagnostics: [said] }).problem).toBeUndefined();
  });
});

describe("what holds a list of protected ranges", () => {
  // @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.holdsChecks
  it("names the vendor hash table a file withholds, and only those", () => {
    expect(holdsChecks(wire({ kind: "file", guid: AMI_HASH_TEXT }))).toContain(
      "AMI vendor hash table"
    );
    expect(holdsChecks(wire({ kind: "file", guid: PHOENIX_HASH_TEXT }))).toContain(
      "Phoenix vendor hash table"
    );
    expect(holdsChecks(wire({ kind: "file", guid: PHOENIX_HASH_TEXT }))).toContain(
      "ranges the firmware checks at boot"
    );
  });

  it("says nothing about a file that holds none, or about a node that is not a file", () => {
    expect(holdsChecks(wire({ kind: "file" }))).toBeUndefined();
    expect(holdsChecks(wire({ kind: "volume", guid: AMI_HASH_TEXT }))).toBeUndefined();
    expect(holdsChecks(wire({ kind: "file", guid: "not a guid" }))).toBeUndefined();
  });

  // @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.holdsChecks
  it("wears the badge for it", () => {
    const marks = uefiTreeMarks({
      node: wire({ kind: "file", guid: AMI_HASH_TEXT }),
      diagnostics: [],
    });

    expect(marks.roles).toHaveLength(1);
    expect(marks.roles?.[0]?.kind).toBe("holdsChecks");
  });

  // @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.holdsChecks
  it("recognises a hash table by GUID and nothing else, since the Insyde arm is unported (G6)", () => {
    // Upstream's third arm keys on the `flashDeviceMapStore` *kind*, which this
    // port has not typed, so nothing here can wear that badge.
    expect(
      holdsChecks(wire({ kind: "file", guid: "1B45CC0A-156A-428A-AF62-49864DA0E6E6" }))
    ).toBeUndefined();
    expect(
      holdsChecks(wire({ kind: "file", guid: "00000000-0000-0000-0000-000000000000" }))
    ).toBeUndefined();
  });
});

describe("the legend", () => {
  // @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.legendMarks
  it("lists exactly the marks this tree draws", () => {
    expect(UEFI_TREE_MARKS.legendMarks).toEqual([
      "protectedIBB",
      "protectedFirmware",
      "decompressed",
      "error",
      "caution",
      "codeAnalysis",
      "compressed",
      "compressedUndecoded",
      "holdsChecks",
      "partlyProtected",
      "encoded",
      "decoded",
    ]);
    for (const mark of UEFI_TREE_MARKS.legendMarks) {
      expect(["background", "problem", "role", "rail"]).toContain(rowMarkChannel(mark));
    }
  });
});

/**
 * The Boot Guard marks of the UEFI tree. Ported from upstream's
 * `ProtectionMarksTests`, which hands `marks(for:in:)` an image; this port hands
 * the panel's own nodes and the ranges as the worker wired them.
 */
describe("what the protected ranges mark", () => {
  const driver = () =>
    wire({ id: [0, 0], kind: "file", name: "Driver", header: [0x48, 0x60], body: [0x60, 0x200] });
  const hashes = () =>
    wire({
      id: [0, 1],
      kind: "file",
      name: "Hashes",
      guid: AMI_HASH_TEXT,
      header: [0x200, 0x218],
      body: [0x218, 0x280],
    });
  const volume = () =>
    wire({
      id: [0],
      kind: "volume",
      name: "FFSv2",
      header: [0, 0x48],
      body: [0x48, 0x1000],
      children: [driver(), hashes()],
    });

  const range = (options: {
    kind: string;
    range?: readonly [number, number];
    source: readonly [number, number];
    verdict?: WireProtectedRange["verdict"];
    isIbb?: boolean;
  }): WireProtectedRange => ({
    kind: options.kind,
    range: options.range,
    source: options.source,
    algorithms: ["SHA-256"],
    verdict: options.verdict ?? "matches",
    name: options.kind === "ibb" ? "Boot Guard IBB segment" : "AMI vendor hash range (v2)",
    isIbb: options.isIbb ?? options.kind === "ibb",
  });

  const marksOf = (node: WireNode, ranges: readonly WireProtectedRange[]) =>
    uefiTreeMarks({ node, diagnostics: [], roots: [volume()], protectedRanges: ranges });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/ProtectionMarksTests.swift#ProtectionMarksTests.testANodeInsideTheIBBIsTintedAndAVolumePartlyInsideWearsTheBadge
  it("tints a node inside the IBB, and badges a volume only partly inside", () => {
    const ranges = [range({ kind: "ibb", range: [0x48, 0x200], source: [0x900, 0x940] })];

    expect(marksOf(driver(), ranges).protection).toBe("ibb");
    // A volume is not tinted for bytes it mostly is not.
    expect(marksOf(volume(), ranges).protection).toBeUndefined();
    expect(marksOf(volume(), ranges).roles).toEqual([{ kind: "partlyProtected" }]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/ProtectionMarksTests.swift#ProtectionMarksTests.testAFirmwareCheckedRangeIsTheOtherTint
  it("gives a firmware-checked range the other tint", () => {
    const ranges = [range({ kind: "amiV2", range: [0x48, 0x200], source: [0x218, 0x240] })];

    expect(marksOf(driver(), ranges).protection).toBe("firmware");
  });

  /**
   * The hash file wears the badge of what it holds, and the mismatch of a range
   * it names — as does the node the range starts at.
   *
   * @upstream Modules/UEFITool/Tests/UEFIToolTests/ProtectionMarksTests.swift#ProtectionMarksTests.testTheHashFileHoldsChecksAndAMismatchIsAnError
   */
  it("badges the hash file and makes a mismatch an error", () => {
    const ranges = [
      range({ kind: "amiV2", range: [0x48, 0x200], source: [0x218, 0x240], verdict: "mismatch" }),
    ];

    const hashFile = marksOf(hashes(), ranges);
    expect(hashFile.roles?.some((role) => role.kind === "holdsChecks")).toBe(true);
    expect(hashFile.problem?.isError).toBe(true);
    expect(marksOf(driver(), ranges).problem?.isError).toBe(true);
  });

  /**
   * The reference never compares the IBB digest, so a mismatch here is a caution
   * until boards known to boot confirm it.
   *
   * @upstream Modules/UEFITool/Tests/UEFIToolTests/ProtectionMarksTests.swift#ProtectionMarksTests.testAnIBBThatDoesNotMatchIsACaution
   */
  it("makes an IBB that does not match a caution", () => {
    const ranges = [
      range({ kind: "ibb", range: [0x48, 0x200], source: [0x900, 0x940], verdict: "mismatch" }),
    ];

    expect(marksOf(driver(), ranges).problem?.isError).toBe(false);
  });
});

// @web-only the browser reads no code analyses: its legend names no code badge
describe("the legend in a browser", () => {
  it("leaves the code badge out where no analyses are read", () => {
    expect(uefiLegendMarks(false)).not.toContain("codeAnalysis");
    expect(uefiLegendMarks(true)).toEqual(UEFI_TREE_MARKS.legendMarks);
    expect(uefiLegendMarks(false)).toEqual(
      UEFI_TREE_MARKS.legendMarks.filter((mark) => mark !== "codeAnalysis")
    );
  });
});

/**
 * The code badge: on an analysed image, and on its module's file.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests
 */
describe("the code badge", () => {
  const plainMarks = (node: WireNode, options: Partial<Parameters<typeof uefiTreeMarks>[0]> = {}) =>
    uefiTreeMarks({ node, diagnostics: [], roots: [node], ...options });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAnAnalyzedImageWearsTheCodeBadge
  it("is worn by an analysed image", () => {
    const node = wire({
      kind: "section",
      subtype: 0x10,
      name: "PE32 image",
      header: [0, 4],
      body: [4, 0x100],
    });
    const marks = plainMarks(node, { code: "partial" });
    expect(marks.roles).toEqual([{ kind: "codeAnalysis", readiness: "partial" }]);
    expect(marks.problem).toBeUndefined();
    expect(rowMarkChannel("codeAnalysis")).toBe("role");
    expect(UEFI_TREE_MARKS.legendMarks).toContain("codeAnalysis");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testTheBadgeIsFilledAsFarAsTheReviewHasGot
  it("is a circle filled as far as the review has got", () => {
    expect(CODE_READINESS_SYMBOL.mechanical).toBe("circle");
    expect(CODE_READINESS_SYMBOL.partial).toBe("circle.lefthalf.filled");
    expect(CODE_READINESS_SYMBOL.complete).toBe("circle.fill");
    // The legend shows the middle one.
    expect(ROW_MARK_SYMBOL.codeAnalysis).toBe("circle.lefthalf.filled");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testTheImageItselfKeepsItsOwnBadge
  it("is kept by the image itself", () => {
    const node = wire({
      id: [0, 3, 1],
      kind: "section",
      subtype: 0x12,
      name: "TE image",
      header: [0, 4],
      body: [4, 0x100],
    });
    expect(plainMarks(node, { code: "mechanical" }).roles).toEqual([
      { kind: "codeAnalysis", readiness: "mechanical" },
    ]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAVolumeWearsNoBadgeForWhatItHolds
  it("is not worn by a volume for what it holds", () => {
    const volume = wire({
      id: [0],
      kind: "volume",
      name: "FV",
      header: [0, 0x48],
      body: [0x48, 0x100],
    });
    expect(codeModule(volume, new Map([["0.3.1", "partial"]]), [volume])).toBeUndefined();
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAnImageWithoutAnAnalysisWearsNoCodeBadge
  it("is not worn by an image without an analysis", () => {
    const node = wire({
      kind: "section",
      subtype: 0x12,
      name: "TE image",
      header: [0, 4],
      body: [4, 0x100],
    });
    expect(plainMarks(node).roles).toEqual([]);
  });
});

/**
 * A tree of one volume `[0]` holding a PEIM file `[0, 0]` with its image `[0, 0, 1]`, and a file
 * `[0, 1]` holding a compressed section `[0, 1, 0]` with a volume whose file `[0, 1, 0, 0, 0]`
 * holds the image `[0, 1, 0, 0, 0, 0]`.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.tree
 */
function moduleTree(): WireNode[] {
  const section = (id: number[], subtype: number, name: string, children: WireNode[] = []) =>
    wire({ id, kind: "section", subtype, name, header: [0, 4], body: [4, 0x100], children });
  const file = (id: number[], name: string, children: WireNode[]) =>
    wire({ id, kind: "file", name, header: [0, 0x18], body: [0x18, 0x100], children });
  const peim = file([0, 0], "CpuPei", [
    section([0, 0, 0], 0x1b, "PEI dependency"),
    section([0, 0, 1], 0x10, "PE32 image"),
  ]);
  const innerFile = file([0, 1, 0, 0, 0], "Dxe", [section([0, 1, 0, 0, 0, 0], 0x10, "PE32 image")]);
  const innerVolume = wire({
    id: [0, 1, 0, 0],
    kind: "volume",
    name: "FV",
    header: [0, 0x48],
    body: [0x48, 0x100],
    children: [innerFile],
  });
  const container = file([0, 1], "Volume image", [
    section([0, 1, 0], 0x01, "Compressed section", [innerVolume]),
  ]);
  return [
    wire({
      id: [0],
      kind: "volume",
      name: "FV",
      header: [0, 0x48],
      body: [0x48, 0x100],
      children: [peim, container],
    }),
  ];
}

const nodeOf = (roots: readonly WireNode[], id: readonly number[]): WireNode => {
  let nodes = roots;
  let found: WireNode | undefined;
  for (const index of id) {
    found = nodes[index];
    nodes = found?.children ?? [];
  }
  if (found === undefined) throw new Error(`no node ${id.join(".")}`);
  return found;
};

describe("a module's file", () => {
  const roots = moduleTree();
  const marksOf = (node: WireNode, options: Partial<Parameters<typeof uefiTreeMarks>[0]> = {}) =>
    uefiTreeMarks({ node, diagnostics: [], roots, ...options });
  const isCode = (marks: ToolRowMarks) =>
    (marks.roles ?? []).some(
      (role) => role.kind === "codeAnalysis" || role.kind === "codeAnalysisModule"
    );

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAModuleFileKeepsItsBadgeOpenOrShut
  it("keeps its badge open or shut", () => {
    const file = nodeOf(roots, [0, 0]);
    const analyzed = new Map<string, CodeReadiness>([["0.0.1", "complete"]]);
    expect(moduleFile([0, 0, 1], roots)).toEqual([0, 0]);
    expect(codeModule(file, analyzed, roots)).toBe("complete");
    // An analysis in another file.
    expect(codeModule(file, new Map([["0.1.0.0.0.0", "complete"]]), roots)).toBeUndefined();
    for (const isOpen of [false, true]) {
      expect(marksOf(file, { codeModule: "complete", isOpen }).roles).toEqual([
        { kind: "codeAnalysisModule", readiness: "complete" },
      ]);
    }
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testASectionInAModuleFileWearsNothing
  it("says it for the sections in it", () => {
    const dependency = nodeOf(roots, [0, 0, 0]);
    expect(codeModule(dependency, new Map([["0.0.1", "partial"]]), roots)).toBeUndefined();
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAContainerOfModulesWearsNoCircle
  it("is not a container of modules, which wears no circle", () => {
    const container = nodeOf(roots, [0, 1]);
    const compressed = nodeOf(roots, [0, 1, 0]);
    const analyzed = new Map<string, CodeReadiness>([["0.1.0.0.0.0", "partial"]]);
    // The module's file is deeper.
    expect(codeModule(container, analyzed, roots)).toBeUndefined();
    expect(codeModule(compressed, analyzed, roots)).toBeUndefined();
    for (const node of [container, compressed]) {
      for (const isOpen of [false, true]) expect(isCode(marksOf(node, { isOpen }))).toBe(false);
    }
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testAModuleFileShowsItsLeastReviewedImage
  it("shows its least reviewed image", () => {
    const file = nodeOf(roots, [0, 0]);
    const analyzed = new Map<string, CodeReadiness>([
      ["0.0.1", "complete"],
      ["0.0.0", "mechanical"],
    ]);
    expect(codeModule(file, analyzed, roots)).toBe("mechanical");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testTheOriginStandsOnlyOnTheModuleFile
  it("is the only row the origin stands on", () => {
    const file = nodeOf(roots, [0, 0]);
    const module = nodeOf(roots, [0, 0, 1]);
    const container = nodeOf(roots, [0, 1]);
    const edk2: ModuleOrigin = { category: "edk2", confidence: "established" };
    const origins = new Map<string, ModuleOrigin>([
      ["0.0.1", edk2],
      ["0.1.0.0.0.0", edk2],
    ]);
    const analyzed = new Set(origins.keys());
    expect(moduleOrigin(file, origins, analyzed, roots)).toEqual(edk2);
    // The image keeps only its circle; a container is not the module.
    expect(moduleOrigin(module, origins, analyzed, roots)).toBeUndefined();
    expect(moduleOrigin(container, origins, analyzed, roots)).toBeUndefined();

    expect(marksOf(file, { codeModule: "complete", origin: edk2 }).origin).toEqual(edk2);
    expect(marksOf(module, { code: "complete", origin: edk2 }).origin).toBeUndefined();
    // No analysis, no origin.
    expect(marksOf(file, { origin: edk2 }).origin).toBeUndefined();
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testTheModuleFileOfADescribedModuleWearsTheInfoButton
  it("wears the (i) of a described module", () => {
    const file = nodeOf(roots, [0, 0]);
    const module = nodeOf(roots, [0, 0, 1]);
    const container = nodeOf(roots, [0, 1]);
    const described = new Set(["0.0.1", "0.1.0.0.0.0"]);
    expect(summaryImage(file, described, roots)).toBe("0.0.1");
    expect(summaryImage(module, described, roots)).toBeUndefined();
    expect(summaryImage(container, described, roots)).toBeUndefined();
    expect(summaryImage(file, new Set(), roots)).toBeUndefined();

    expect(marksOf(file, { codeModule: "partial", moduleInfo: true }).moduleInfo).toBe(true);
    // No analysis on the row, no (i).
    expect(marksOf(file, { moduleInfo: true }).moduleInfo).toBeUndefined();
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFITreeMarksTests.swift#UEFITreeMarksTests.testModuleFileMarksForTheWholeTreeAgreeWithEachRow
  it("is marked for the whole tree as each row works it out", () => {
    const edk2: ModuleOrigin = { category: "edk2", confidence: "established" };
    const analyzed = new Map<string, CodeReadiness>([
      ["0.0.1", "complete"],
      ["0.0.0", "mechanical"],
      ["0.1.0.0.0.0", "partial"],
    ]);
    const origins = new Map<string, ModuleOrigin>([
      ["0.0.1", edk2],
      ["0.1.0.0.0.0", edk2],
    ]);
    const described = new Set(["0.0.1", "0.1.0.0.0.0"]);
    const all = moduleFileMarks(analyzed, origins, described, roots);
    expect(all.size).toBeGreaterThan(0);
    const walk = (node: WireNode): void => {
      const one = all.get(node.id.join("."));
      expect(one?.codeModule).toEqual(codeModule(node, analyzed, roots));
      expect(one?.origin).toEqual(moduleOrigin(node, origins, new Set(analyzed.keys()), roots));
      expect(one?.summaryImage).toEqual(summaryImage(node, described, roots));
      node.children.forEach(walk);
    };
    roots.forEach(walk);
  });
});
