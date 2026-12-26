import { describe, expect, it } from "vitest";
import { sourceOver } from "@/firmware/byteSource";
import { ImageReader } from "@/firmware/imageReader";
import { makeNode, makeSpan } from "@/firmware/uefi/uefiNode";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";

/**
 * Which nodes count as module images: the structural test, then the magic bytes. The unit is the
 * image body, not the FFS file and not the container.
 *
 * @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeCandidatesTests.swift#UEFICodeCandidatesTests
 */

// @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeCandidatesTests.swift#UEFICodeCandidatesTests.section
const section = (type: number) =>
  makeNode({
    kind: "section",
    subtype: type,
    name: "Section",
    header: { start: 0, end: 4 },
    body: { start: 4, end: 0x40 },
  });

describe("code candidates", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeCandidatesTests.swift#UEFICodeCandidatesTests.testOnlyImageSectionsAndFilesAreCandidates
  it("are image sections and files only", () => {
    expect(UEFICodeCandidates.isCandidate(section(0x10))).toBe(true);
    expect(UEFICodeCandidates.isCandidate(section(0x12))).toBe(true);
    expect(UEFICodeCandidates.isCandidate(section(0x19))).toBe(false);

    const file = makeNode({
      kind: "file",
      subtype: 0x01,
      name: "Module",
      header: { start: 0, end: 0x18 },
      body: { start: 0x18, end: 0x40 },
    });
    expect(UEFICodeCandidates.isCandidate(file)).toBe(true);
    expect(
      UEFICodeCandidates.isCandidate(
        makeSpan({ kind: "padding", name: "Padding", range: { start: 0, end: 0x10 } })
      )
    ).toBe(false);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeCandidatesTests.swift#UEFICodeCandidatesTests.testTheMagicDecidesWhetherABodyIsAnImage
  it("are images when the magic says so", () => {
    expect(UEFICodeCandidates.isImageData(Uint8Array.from([0x4d, 0x5a, 0x90]))).toBe(true);
    expect(UEFICodeCandidates.isImageData(Uint8Array.from([0x56, 0x5a, 0x00]))).toBe(true);
    expect(UEFICodeCandidates.isImageData(Uint8Array.from([0x4d]))).toBe(false);
    expect(UEFICodeCandidates.isImageData(Uint8Array.from([0x00, 0x00]))).toBe(false);
    expect(UEFICodeCandidates.isImageData(new Uint8Array())).toBe(false);

    const node = section(0x10);
    const bytes = new Uint8Array(0x40);
    bytes[4] = 0x4d;
    bytes[5] = 0x5a;
    expect(UEFICodeCandidates.isImageNode(node, new ImageReader(sourceOver(bytes)))).toBe(true);
    bytes[4] = 0;
    expect(UEFICodeCandidates.isImageNode(node, new ImageReader(sourceOver(bytes)))).toBe(false);
  });

  // @upstream Modules/UEFITool/Tests/UEFIToolTests/UEFICodeCandidatesTests.swift#UEFICodeCandidatesTests.testAMagicInAForeignSectionDoesNotMakeAnImage
  it("are not made images by a magic in a foreign section", () => {
    const bytes = new Uint8Array(0x40);
    bytes[4] = 0x4d;
    bytes[5] = 0x5a;
    expect(UEFICodeCandidates.isImageNode(section(0x19), new ImageReader(sourceOver(bytes)))).toBe(
      false
    );
  });
});
