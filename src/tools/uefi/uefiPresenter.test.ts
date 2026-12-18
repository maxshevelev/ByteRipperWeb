import { describe, expect, it } from "vitest";
import {
  codePartName,
  nodeIDOfZone,
  nodeOpen,
  partName,
  uefiZones,
  uefiZonesOutlining,
  type ZonedNode,
} from "@/tools/uefi/uefiPresenter";
import { normalizedZones, zonesContaining } from "@/tools/zone";

/** Ported from upstream's `UEFIToolTests` — the zones a selected node publishes. */

const node = (options: Partial<ZonedNode> & Pick<ZonedNode, "header" | "body">): ZonedNode => ({
  id: [0],
  name: "",
  tail: [options.body[1], options.body[1]],
  ...options,
});

describe("the zones a node publishes", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testNothingSelectedPublishesNothing
  it("publishes nothing while nothing is selected", () => {
    expect(uefiZones(undefined)).toEqual({ zones: [], focus: undefined });
  });

  // Two zones, not three: the body's own start is where the header ends.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testANodeWithAHeaderPublishesItsBodyAndFocusesIt
  // @upstream ByteRipperTests/UEFIToolFlowTests.swift#UEFIToolFlowTests.testSelectingANodePublishesItsBody
  it("publishes a node with a header and its body, and focuses the body", () => {
    const zones = uefiZones(
      node({ id: [1, 2, 0], name: "VTF", header: [0x1000, 0x1018], body: [0x1018, 0x1100] })
    );

    expect(zones.zones.map((zone) => zone.id)).toEqual(["1.2.0", "1.2.0#body"]);
    expect(zones.zones.map((zone) => [zone.start, zone.end])).toEqual([
      [0x1000, 0x1100],
      [0x1018, 0x1100],
    ]);
    expect(zones.zones.map((zone) => zone.name)).toEqual(["VTF", "VTF body"]);
    expect(zones.focus).toBe("1.2.0#body");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testATailStaysInsideTheNodesOwnZone
  it("keeps a tail inside the node's own zone, and the body stops before it", () => {
    const zones = uefiZones(
      node({ header: [0x200, 0x218], body: [0x218, 0x2f8], tail: [0x2f8, 0x300] })
    );

    expect([zones.zones[0]?.start, zones.zones[0]?.end]).toEqual([0x200, 0x300]);
    expect([zones.zones[1]?.start, zones.zones[1]?.end]).toEqual([0x218, 0x2f8]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testANodeWithoutAHeaderPublishesOneZone
  it("publishes one zone for a node without a header", () => {
    const zones = uefiZones(node({ id: [4], header: [0x2000, 0x2000], body: [0x2000, 0x4000] }));

    expect(zones.zones).toHaveLength(1);
    expect([zones.zones[0]?.start, zones.zones[0]?.end]).toEqual([0x2000, 0x4000]);
    expect(zones.focus).toBe("4");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testANodeWithoutABodyPublishesOneZone
  it("publishes one zone for a node without a body", () => {
    const zones = uefiZones(node({ id: [2], header: [0x10, 0x28], body: [0x28, 0x28] }));

    expect(zones.zones).toHaveLength(1);
    expect(zones.focus).toBe("2");
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testAnUnnamedNodesBodyIsStillNamed
  it("still names an unnamed node's body", () => {
    const zones = uefiZones(node({ header: [0, 0x18], body: [0x18, 0x40] }));

    expect(zones.zones.map((zone) => zone.name)).toEqual(["", "Body"]);
  });
});

describe("the zones as the dump draws them", () => {
  // Nesting is legal, and the focus still names a zone that is in the map.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testTheNestedZonesSurviveNormalisation
  it("keep the node and its body, nested, through normalisation", () => {
    const drawable = normalizedZones(
      uefiZones(node({ id: [0], name: "FFSv2", header: [0, 0x48], body: [0x48, 0x1000] })),
      0x1000
    );

    expect(drawable.zones).toHaveLength(2);
    expect(drawable.focus).toBe("0#body");
    // A byte in the header is in the node's zone and no other.
    expect(zonesContaining(drawable, 0x10).map((zone) => zone.id)).toEqual(["0"]);
    expect(zonesContaining(drawable, 0x48).map((zone) => zone.id)).toEqual(["0", "0#body"]);
  });
});

describe("a zone id read back into a node's path", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testZoneIdsRoundTripToNodePaths
  it("round-trips the ids the panel publishes", () => {
    expect(
      nodeIDOfZone(uefiZones(node({ id: [1, 2, 0], header: [0, 8], body: [8, 16] })).focus ?? "")
    ).toEqual([1, 2, 0]);
    expect(nodeIDOfZone("0")).toEqual([0]);
    expect(nodeIDOfZone("3.1")).toEqual([3, 1]);
  });

  // A part's zone leads to the node it is part of: the reader picked "VTF body"
  // in the dump and the row they want is VTF. Any part, not only the one
  // published today — the suffix is not what identifies the node.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testAPartsZoneIdLeadsToItsNode
  it("sends a part's zone to the node the part is of", () => {
    expect(nodeIDOfZone("1.2.0#body")).toEqual([1, 2, 0]);
    expect(nodeIDOfZone("1.2.0#header")).toEqual([1, 2, 0]);
    expect(nodeIDOfZone("0#body")).toEqual([0]);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIPresenterTests.testAZoneIdThatIsNotAPathIsRejected
  it("refuses an id that is not a path", () => {
    expect(nodeIDOfZone("")).toBeUndefined();
    expect(nodeIDOfZone("root")).toBeUndefined();
    expect(nodeIDOfZone("1.x")).toBeUndefined();
    expect(nodeIDOfZone("1..2")).toBeUndefined();
    expect(nodeIDOfZone("#body")).toBeUndefined();
    expect(nodeIDOfZone("1.x#body")).toBeUndefined();
  });

  // A field Swift's `Int(_:)` would refuse is a refusal for the whole id, where
  // JavaScript's looser numeric readers would take all three of these.
  it("reads a field the way Swift's Int does, not the way Number does", () => {
    expect(nodeIDOfZone("1e3")).toBeUndefined();
    expect(nodeIDOfZone("0x10")).toBeUndefined();
    expect(nodeIDOfZone(" ")).toBeUndefined();
    expect(nodeIDOfZone("+1.2")).toEqual([1, 2]);
  });
});

describe("a range outlined from a detail row", () => {
  // A region picked in the detail is outlined beside the focused node's zones and
  // takes the focus; picking it again does not draw it twice.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFIToolTests.swift#UEFIDetailTests.testOutliningARangeAddsItOverTheFocusedNode
  it("is added over the focused node and takes the focus, once", () => {
    const focused = uefiZones(
      node({ id: [0], name: "Insyde flash device map", header: [0, 0x1c], body: [0x1c, 0xc4] })
    );
    const outlined = uefiZonesOutlining({ start: 0x1000, end: 0x2000 }, "EC Firmware", focused);

    expect(outlined.zones.slice(0, -1)).toEqual(focused.zones);
    expect(outlined.zones.at(-1)).toMatchObject({
      start: 0x1000,
      end: 0x2000,
      name: "EC Firmware",
    });
    expect(outlined.focus).toBe(outlined.zones.at(-1)?.id);
    // Picking it in the dump leads to no node.
    expect(nodeIDOfZone(outlined.focus ?? "")).toBeUndefined();
    expect(uefiZonesOutlining({ start: 0x1000, end: 0x2000 }, "EC Firmware", outlined)).toEqual(
      outlined
    );
  });
});

describe("what a part opened from a module is called", () => {
  const row = (
    id: number[],
    kind: string,
    subtype: number,
    name: string,
    header: [number, number],
    children: ZonedNode[] = []
  ): ZonedNode => ({
    id,
    kind,
    subtype,
    name,
    header,
    body: [header[1], header[1] + 0x10],
    tail: [header[1] + 0x10, header[1] + 0x10],
    space: [],
    children,
  });

  // Any section of a module opens under the module's name; a Name section's own name is its
  // text, as the parser reads it. The file itself keeps its own name.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/CodePartNameTests.swift#CodePartNameTests.testACodePanelIsNamedAfterItsModuleAndFormat
  it("names a section of a module after the module", () => {
    const pe32 = row([0, 0, 1], "section", 0x10, "PE32 image", [0x1c, 0x20]);
    const ui = row([0, 0, 0], "section", 0x15, "SecCore", [0x18, 0x1c]);
    const secCore = row([0, 0], "file", 0x03, "SecCore", [0, 0x18], [ui, pe32]);
    const te = row([0, 1, 0], "section", 0x12, "TE image", [0x9c, 0xa0]);
    const peim = row([0, 1], "file", 0x06, "S3RestoreAcpiPei", [0x80, 0x98], [te]);
    const volume = row([0], "volume", 0, "Volume", [0, 0], [secCore, peim]);
    const roots = [volume];

    // A Code panel: the module the tree names and the image's format.
    const mz = Uint8Array.of(0x4d, 0x5a);
    const vz = Uint8Array.of(0x56, 0x5a);
    expect(codePartName(pe32, roots, mz)).toBe("SecCore ▸ PE32");
    expect(codePartName(te, roots, vz)).toBe("S3RestoreAcpiPei ▸ TE");
    // A file whose body is the image: the bytes say the format.
    expect(codePartName(peim, roots, vz)).toBe("S3RestoreAcpiPei ▸ TE");
    // No file, no module name.
    expect(codePartName(volume, roots, new Uint8Array())).toBeUndefined();

    expect(partName(ui, true, roots)).toBe("SecCore ▸ SecCore");
    expect(partName(ui, false, roots)).toBe("SecCore ▸ SecCore with header");
    expect(nodeOpen(pe32, true, roots)?.partName).toBe("SecCore ▸ PE32");
    expect(partName(secCore, true, roots)).toBe("SecCore body");
    expect(partName(pe32, true)).toBe("PE32 image body");
  });

  // A module whose Name section is inside its compressed section has no name on its file
  // header: the parser names the file by its type. Its panel takes the name the tree shows.
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/CodePartNameTests.swift#CodePartNameTests.testAModuleNamedInsideItsCompressedSectionIsCalledByThatName
  it("calls a module named inside its compressed section by that name", () => {
    const name = row([0, 0, 0, 0], "section", 0x15, "AhciBusPei", [0x30, 0x34]);
    const pe32 = row([0, 0, 0, 1], "section", 0x10, "PE32 image", [0x4c, 0x50]);
    const lzma = row([0, 0, 0], "section", 0x02, "LZMA section", [0x18, 0x30], [name, pe32]);
    const file = row([0, 0], "file", 0x06, "PEIM", [0, 0x18], [lzma]);
    const roots = [row([0], "volume", 0, "Volume", [0, 0], [file])];

    expect(codePartName(pe32, roots, Uint8Array.of(0x4d, 0x5a))).toBe("AhciBusPei ▸ PE32");
    expect(partName(pe32, true, roots)).toBe("AhciBusPei ▸ PE32");
    expect(partName(file, true, roots)).toBe("AhciBusPei body");
  });
});
