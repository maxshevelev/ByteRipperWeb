import { describe, expect, it } from "vitest";
import { sourceOver } from "@/firmware/byteSource";
import { ECPartKind } from "@/firmware/ecImage/ecParts";
import {
  ECAreaKind,
  ECRuntimeLayout as Layout,
  NM_D711_LOG_PUSH,
} from "@/firmware/ecRuntimeData/ecRuntimeData";
import { chipRead, syntheticECImage } from "@/firmware/testing/ecImages";
import { parseUefiImage, type UEFIImage } from "@/firmware/uefi/uefiImage";
import { nodeRange, type UEFINode } from "@/firmware/uefi/uefiNode";

/**
 * Ported from `ECRuntimeTreeTests.swift`: a chip read of the EC cut into its run-time
 * data's areas, from the folder `EC_CHIP_READS` names.
 */

/** @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECRuntimeTreeTests.swift#ECRuntimeTreeTests.nodes */
function nodes(image: UEFIImage, test: (node: UEFINode) => boolean): UEFINode[] {
  const found: UEFINode[] = [];
  const walk = (node: UEFINode) => {
    if (test(node)) found.push(node);
    node.children.forEach(walk);
  };
  image.roots.forEach(walk);
  return found;
}

const range = (node: UEFINode) => {
  const { start, end } = nodeRange(node);
  return [start, end];
};

const runtimePart = (image: UEFIImage) =>
  nodes(image, (node) => node.kind === "ecImagePart" && node.subtype === ECPartKind.runtimeData)[0];

/** Between and after the areas: free space, and nothing left out. */
function expectNoGap(part: UEFINode): void {
  let at = part.body.start;
  for (const child of part.children) {
    expect(child.body.start).toBe(at);
    at = child.body.end;
  }
  expect(at).toBe(part.body.end);
}

const d562 = chipRead("ITE_I2C_822702_192KB_CRC32_0x48A9B982.orig.bin");

describe("an EC chip read in the UEFI tree", () => {
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/ECRuntimeTreeTests.swift#ECRuntimeTreeTests.testTheRuntimeDataOfNMD562IsCutIntoItsAreas
  it.skipIf(d562 === undefined)("cuts NM-D562's run-time data into its areas", () => {
    const image = parseUefiImage(sourceOver(d562 as Uint8Array));
    const part = runtimePart(image);
    expect(part).toBeDefined();
    if (part === undefined) return;
    // From the first area.
    expect(range(part)).toEqual([0x2a600, 0x30000]);
    const areas = part.children.filter((child) => child.kind === "ecRuntimeArea");
    expect(areas.map((area) => area.subtype)).toEqual([1, 2, 3, 4]);
    expect(areas.map(range)).toEqual([
      [0x2a600, 0x2a601],
      [0x2a800, 0x2a801],
      [0x2b800, 0x2b880],
      [0x2bc00, 0x2bc01],
    ]);
    expect(areas.map((area) => area.isErased)).toEqual([false, false, false, true]);
    expectNoGap(part);
    const free = nodes(
      image,
      (node) =>
        node.kind === "ecImagePart" && node.subtype === ECPartKind.free && node.body.end === 0x2a600
    )[0];
    expect(free?.isErased).toBe(true);
  });

  // The same over a chip read built byte by byte, which every run has: a build no review has
  // seen, told as NM-D711's by its log routine.
  // @web-only upstream's only tree test needs the chip reads; this one runs everywhere
  it("cuts a synthetic NM-D711 chip read into its parts and areas", () => {
    const bytes = syntheticECImage(Layout.chipSize);
    bytes.set(NM_D711_LOG_PUSH, 0x11436);
    bytes.set([0, 0x66, 0x30, 0x40, 4, 0x01, 0, 0], Layout.eventLog);
    bytes[Layout.bootWatchdog] = 0x01;
    const image = parseUefiImage(sourceOver(bytes));
    const parts = nodes(image, (node) => node.kind === "ecImagePart" && node.id.length === 2);
    expect(parts.map((part) => part.subtype)).toEqual([
      ECPartKind.vectors,
      ECPartKind.signature,
      ECPartKind.code,
      ECPartKind.free,
      ECPartKind.runtimeData,
    ]);
    const part = runtimePart(image);
    expect(part).toBeDefined();
    if (part === undefined) return;
    // From the first area, NM-D711's host flags: 0x2A600 is not used there.
    expect(range(part)).toEqual([Layout.hostFlags, Layout.chipSize]);
    const areas = part.children.filter((child) => child.kind === "ecRuntimeArea");
    expect(areas.map((area) => area.subtype)).toEqual([
      ECAreaKind.hostFlags,
      ECAreaKind.eventLog,
      ECAreaKind.bootWatchdog,
      ECAreaKind.autoPowerOn,
    ]);
    expect(areas.map((area) => area.isErased)).toEqual([true, false, false, true]);
    expect(areas.map((area) => area.name)).toEqual([
      "Host flags",
      "Event log",
      "Boot watchdog",
      "Auto power-on",
    ]);
    expectNoGap(part);
  });

  // A BIOS copy — the same image with its run-time areas erased — has no run-time data.
  // @web-only the counterpart of the test above
  it("gives a BIOS copy no run-time data", () => {
    const bytes = syntheticECImage(Layout.chipSize);
    const image = parseUefiImage(sourceOver(bytes));
    expect(runtimePart(image)).toBeUndefined();
    expect(nodes(image, (node) => node.kind === "ecImagePart").map((part) => part.subtype)).toEqual(
      [ECPartKind.vectors, ECPartKind.signature, ECPartKind.code, ECPartKind.free]
    );
  });
});
