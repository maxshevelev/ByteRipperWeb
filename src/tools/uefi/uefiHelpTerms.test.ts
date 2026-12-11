/**
 * Ported from `UEFIHelpTermsTests.swift`: which glossary entry a node's `?`
 * opens.
 *
 * Two things are worth pinning — that a reader standing in a region is told
 * about *that* region rather than about regions in general, and that every term
 * this file names is one the book actually holds. A mapping into nothing is a
 * `?` that opens an empty popover on a bench.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { bundledHelpContent } from "@/core/help/bundledHelp";
import { type HelpBook, helpTerm } from "@/core/help/helpBook";
import { termId } from "@/core/help/helpIds";
import { loadHelpBook } from "@/core/help/helpLoader";
import type { EFIGUID } from "@/firmware/uefi/efiGuid";
import { FlashDeviceMap } from "@/firmware/uefi/flashDeviceMapFormat";
import { makeNode, type UEFINodeKind } from "@/firmware/uefi/uefiNode";
import { Sub } from "@/firmware/uefi/uefiTypes";
import { uefiHelpTerm } from "@/tools/uefi/uefiHelpTerms";

const node = (kind: UEFINodeKind, subtype?: number) =>
  makeNode({
    kind,
    subtype,
    name: "",
    header: { start: 0, end: 0x10 },
    body: { start: 0x10, end: 0x20 },
  });

describe("which entry a node's ? opens", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testAKindGoesToItsOwnEntry
  it("sends a kind to its own entry", () => {
    expect(uefiHelpTerm(node("volume"))).toBe(termId("volume"));
    expect(uefiHelpTerm(node("section"))).toBe(termId("section"));
    expect(uefiHelpTerm(node("flashDescriptor"))).toBe(termId("flash-descriptor"));
    expect(uefiHelpTerm(node("freeSpace"))).toBe(termId("free-space"));
    expect(uefiHelpTerm(node("nonUEFIData"))).toBe(termId("non-uefi-data"));
  });

  /**
   * The most useful thing the panel can explain about a region row is which
   * region the reader is standing in.
   */
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testARegionGoesToThatRegionsOwnEntry
  it("sends a region to that region's own entry", () => {
    expect(uefiHelpTerm(node("region", Sub.meRegion))).toBe(termId("me-region"));
    expect(uefiHelpTerm(node("region", Sub.gbeRegion))).toBe(termId("gbe-region"));
    expect(uefiHelpTerm(node("region", Sub.biosRegion))).toBe(termId("bios-region"));
    expect(uefiHelpTerm(node("region", Sub.bios2Region))).toBe(termId("bios-region"));
    // One nobody has written a page about falls back to the general entry
    // rather than to nothing.
    expect(uefiHelpTerm(node("region", 0xfe))).toBe(termId("region"));
    expect(uefiHelpTerm(node("region", undefined))).toBe(termId("region"));
  });

  /**
   * A pad file is a file only in the sense that every slot in a volume has a
   * header; sending the reader to the page about files would answer a question
   * they did not ask.
   */
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testAPadFileIsNotAFile
  it("does not call a pad file a file", () => {
    expect(uefiHelpTerm(node("file", 0xf0))).toBe(termId("pad-file"));
  });

  // A module is a file, but the question a reader asks of it is what kind of module it is: a
  // PEIM, a DXE driver, or one of the cores.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testAModuleGoesToItsKind
  it("sends a module to its kind", () => {
    expect(uefiHelpTerm(node("file", 0x04))).toBe(termId("pei"));
    expect(uefiHelpTerm(node("file", 0x05))).toBe(termId("dxe"));
    expect(uefiHelpTerm(node("file", 0x06))).toBe(termId("peim"));
    expect(uefiHelpTerm(node("file", 0x07))).toBe(termId("dxe-driver"));
    expect(uefiHelpTerm(node("file", 0x08))).toBe(termId("peim"));
    expect(uefiHelpTerm(node("file", 0x09))).toBe(termId("ffs-file"));
  });

  // A dependency section is the thing a reader most often wants explained, in every
  // dispatcher's flavour.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testADependencySectionGoesToItsEntry
  it("sends a dependency section to its entry", () => {
    for (const subtype of [0x13, 0x1b, 0x1c]) {
      expect(uefiHelpTerm(node("section", subtype))).toBe(termId("depex"));
    }
    expect(uefiHelpTerm(node("section", 0x19))).toBe(termId("section"));
  });

  /**
   * Every NVRAM store and entry answers the same question, so they share one
   * entry rather than each getting a page about a vendor's format.
   */
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testTheNVRAMStoresShareOneEntry
  it("gives every NVRAM store and entry the one entry", () => {
    const stores: UEFINodeKind[] = [
      "vssStore",
      "vss2Store",
      "ftwStore",
      "fdcStore",
      "sysFStore",
      "flashMapStore",
      "evsaStore",
      "cmdbStore",
      "vssEntry",
      "sysFEntry",
      "evsaEntry",
      "flashMapEntry",
    ];
    for (const kind of stores) {
      expect(uefiHelpTerm(node(kind)), `${kind} should read as an NVRAM store`).toBe(termId("vss"));
    }
  });
});

describe("the flash device map", () => {
  // Insyde's flash device map lays out the chip and holds no variables: it has
  // a page of its own, and so does each region whose type has one.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testTheFlashDeviceMapHasItsOwnEntry
  it("has its own entry", () => {
    for (const kind of [
      "flashDeviceMapStore",
      "flashDeviceMapEntry",
      "flashDeviceMapRegion",
    ] as const) {
      expect(uefiHelpTerm(node(kind)), kind).toBe(termId("flash-device-map"));
    }
    const region = (type: EFIGUID) => ({ kind: "flashDeviceMapRegion", guid: type });
    expect(uefiHelpTerm(region(FlashDeviceMap.ecFirmware))).toBe(termId("ec-firmware"));
    expect(uefiHelpTerm(region(FlashDeviceMap.variableDefaults))).toBe(termId("vss"));
    expect(uefiHelpTerm(region(FlashDeviceMap.biosVersionDataTable))).toBe(termId("bvdt"));
  });
});

describe("EC firmware in padding", () => {
  // Padding the parser named for an EC image opens the EC page; other padding,
  // the padding page.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testECFirmwareInPaddingOpensTheECPage
  it("opens the EC page", () => {
    expect(uefiHelpTerm({ kind: "padding", name: "EC firmware (ITE8226-EC-V0.00)" })).toBe(
      termId("ec-firmware")
    );
    expect(uefiHelpTerm({ kind: "padding", name: "EC firmware" })).toBe(termId("ec-firmware"));
    expect(uefiHelpTerm({ kind: "padding", name: "Padding" })).toBe(termId("padding"));
  });
});

describe("the Startup AP data", () => {
  // The Startup AP data lives in a pad file and is why that pad file must stay
  // where it is; the page about pad files says so.
  it("goes to the page about pad files", () => {
    expect(uefiHelpTerm(node("startupApData"))).toBe(termId("pad-file"));
  });
});

describe("an NVAR entry", () => {
  /**
   * It has a page of its own: what a reader asks of it is which of a
   * variable's entries holds the value now.
   */
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testAnNvarEntryHasItsOwnEntry
  it("has its own entry", () => {
    for (const kind of ["nvarEntry", "nvarGuidStore"] as const) {
      expect(uefiHelpTerm(node(kind)), kind).toBe(termId("nvar"));
    }
  });
});

describe("every mapping lands in the book", () => {
  let book: HelpBook;
  beforeAll(async () => {
    book = await loadHelpBook("en", bundledHelpContent);
  });

  /**
   * The test that matters: every node kind the parser can produce maps to a
   * term the book holds. A `?` that opens nothing is worse than no `?`.
   */
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIHelpTermsTests.swift#UEFIHelpTermsTests.testEveryKindMapsToATermTheBookHolds
  it("maps every kind the parser can produce to a term the glossary has", () => {
    const kinds: UEFINodeKind[] = [
      "capsule",
      "intelImage",
      "uefiImage",
      "flashDescriptor",
      "region",
      "volume",
      "file",
      "section",
      "microcode",
      "vssStore",
      "vss2Store",
      "ftwStore",
      "fdcStore",
      "sysFStore",
      "flashMapStore",
      "evsaStore",
      "cmdbStore",
      "slicData",
      "vssEntry",
      "sysFEntry",
      "evsaEntry",
      "flashMapEntry",
      "flashDeviceMapStore",
      "flashDeviceMapEntry",
      "flashDeviceMapRegion",
      "ecImage",
      "fitComponent",
      "nvarEntry",
      "nvarGuidStore",
      "startupApData",
      "padding",
      "freeSpace",
      "nonUEFIData",
    ];
    for (const kind of kinds) {
      const term = uefiHelpTerm(node(kind));
      if (term === undefined) continue;
      expect(
        helpTerm(book, term),
        `${kind} points at “${term}”, which is not in the glossary`
      ).toBeDefined();
    }
    // And every region the descriptor can name, which the mapping answers for
    // by subtype rather than by kind.
    for (const subtype of Object.values(Sub)) {
      const term = uefiHelpTerm(node("region", subtype));
      expect(
        helpTerm(book, term ?? termId("region")),
        `a region of subtype ${subtype} points at “${term}”, which is not in the glossary`
      ).toBeDefined();
    }
  });
});
