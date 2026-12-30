import { LocalizedText } from "@/core/localization/localization";
import { ecFirmwareOf, isECImage, pagedECImage } from "@/firmware/ecImage/ecFirmware";
import { EC_SLOT_LIMIT } from "@/firmware/ecImage/ecPageCalls";
import { type ECPart, ECPartKind, ecFirmwareParts, ecPartKind } from "@/firmware/ecImage/ecParts";
import {
  type ECChipData,
  ecChipData,
  ecChipDataAreas,
  ecChipDataStart,
} from "@/firmware/ecRuntimeData/ecChipData";
import { ecAreaName } from "@/firmware/ecRuntimeData/ecRuntimeData";
import type { ImageRange, ImageReader } from "@/firmware/imageReader";
import { guidEquals } from "@/firmware/uefi/efiGuid";
import { FlashDeviceMap } from "@/firmware/uefi/flashDeviceMapFormat";
import { readITEFirmware } from "@/firmware/uefi/iteFirmware";
import type { Parser } from "@/firmware/uefi/parserState";
import { makeNode, namedBy, type UEFINode } from "@/firmware/uefi/uefiNode";

/**
 * An embedded controller's firmware image, recognised by what it carries
 * (`UEFI_IMAGE_FORMAT.md` §9): an ITE image by the signature block and
 * identification near its start (`ITEFirmware`), an ENE image by its code
 * (`ECPageCalls`), any other by the `PHCM` header it opens with — the format Microchip's MEC boot ROM reads, which does not say whose
 * chip the image is for.
 *
 * A block that holds EC firmware often holds more than one image — a second
 * controller's, a copy for recovery — each on a 4 KiB boundary. Nothing in either
 * format that is known says how long an image is. An image whose bytes begin with
 * the whole of an earlier one is a copy of it and as long as it — which keeps what
 * follows the last copy, a Dell EC region's log, out of it; any other image runs
 * to its last written byte before the next one. An erased run inside does not end
 * it: an ITE image keeps data at the end of its slot, past 40 KiB of erased bytes.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage
 */
export interface ECImage {
  /** @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.vendor */
  readonly vendor: ECVendor;
  /** @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.start */
  readonly start: number;
  /**
   * How long the image is: to its last written byte, or the length of the earlier
   * image it copies.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.written
   */
  readonly written: number;
  /**
   * Where the earlier image this one copies byte for byte starts.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.copyOf
   */
  readonly copyOf?: number | undefined;
}

/** @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.Vendor */
export type ECVendor =
  /** The identification the image carries, such as `ITE8380-EC-V1.43`. */
  | { readonly kind: "ite"; readonly identification: string }
  /**
   * An ENE 8051 image (`ENE_8051`), by the name it carries or its series, and where its last page
   * ends.
   */
  | { readonly kind: "ene"; readonly name: string; readonly slot: number }
  /**
   * A `PHCM` header: Microchip's MEC format, but not only Microchip's chips' — a
   * board can carry one whose two controllers are both ITE's. No string in the
   * image names the chip or the version, and the header's fields are not decoded.
   */
  | { readonly kind: "phcm" };

/**
 * What the image says it is, in the image's own words where it has any.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.name
 */
export function ecImageName(image: ECImage): string {
  switch (image.vendor.kind) {
    case "ite":
      return image.vendor.identification;
    case "ene":
      return image.vendor.name;
    case "phcm":
      return "PHCM image";
  }
}

/**
 * Whether what tells the image is long enough to be believed away from a block's
 * start: ITE's signature, or ENE's code; not a `PHCM` dword.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.isTrustedInside
 */
const isTrustedInside = (image: ECImage): boolean => image.vendor.kind !== "phcm";

/** `PHCM`, `MCHP` reversed: the header Microchip's MEC boot ROM reads. */
// @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.phcmSignature
const PHCM_SIGNATURE = 0x4d43_4850;
// @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.step
const STEP = 0x1000;

/**
 * How many places of one block may look like an ENE image and be none before no more
 * are read whole: a file can be made of such places.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.refusalLimit
 */
export const EC_REFUSAL_LIMIT = 16;
/**
 * How many earlier images one is compared with for being a copy.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.originalsLimit
 */
const ORIGINALS_LIMIT = 16;

/**
 * The signatures a directory of AMD's PSP opens with: the PSP's and the BIOS's, first and
 * second level (`$PSP`, `$PL2`, `$BHD`, `$BL2`).
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.amdDirectorySignatures
 */
const AMD_DIRECTORY_SIGNATURES: ReadonlySet<number> = new Set([
  0x5053_5024, 0x324c_5024, 0x4448_4224, 0x324c_4224,
]);

const sameVendor = (left: ECVendor, right: ECVendor): boolean =>
  left.kind === "ite"
    ? right.kind === "ite" && left.identification === right.identification
    : left.kind === "ene"
      ? right.kind === "ene" && left.name === right.name && left.slot === right.slot
      : right.kind === "phcm";

/** The places read whole that held no ENE image, counted over one block. */
interface Refusals {
  count: number;
}

/**
 * The image starting at `start`, or nothing when none does. `refused` counts the places
 * read whole that held none.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.image
 */
function vendorAt(
  start: number,
  limit: number,
  reader: ImageReader,
  refused: Refusals
): ECVendor | undefined {
  if (reader.uint32(start) === PHCM_SIGNATURE) return { kind: "phcm" };
  const ite = readITEFirmware(start, limit, reader);
  if (ite !== undefined) return { kind: "ite", identification: ite.identification };
  return eneAt(start, limit, reader, refused);
}

/**
 * An ENE image at `start`. Few bytes are read where there is none: the reset vector, the
 * build record and the interrupts' places come first.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.ene
 */
function eneAt(
  start: number,
  limit: number,
  reader: ImageReader,
  refused: Refusals
): ECVendor | undefined {
  if (refused.count >= EC_REFUSAL_LIMIT || limit <= start + 0x8100) return undefined;
  const first = reader.bytesAt(start, 1)?.[0];
  if (first !== 0x02 && first !== 0x80) return undefined;
  const record = reader.bytesAt(start + 0x0f82, 4);
  if (record === undefined || record[0] !== 0 || record[1] !== 0 || record[3] !== 0x20) {
    return undefined;
  }
  const vectors = reader.bytesAt(start + 0x8003, 249);
  if (vectors === undefined) return undefined;
  let jumps = 0;
  for (let at = 0; at < 249; at += 8) if (vectors[at] === 0x02) jumps += 1;
  if (jumps < 16) return undefined;
  const bytes = reader.bytesAt(start, Math.min(limit - start, EC_SLOT_LIMIT));
  if (bytes === undefined) return undefined;
  const image = pagedECImage(bytes);
  if (image === undefined) {
    refused.count += 1;
    return undefined;
  }
  const name = image.name ?? image.series;
  return { kind: "ene", name: name === undefined ? "ENE" : `ENE ${name}`, slot: image.slotEnd };
}

/**
 * Every image in `range`, at each 4 KiB boundary, each running to its last written
 * byte before the next one starts.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.all
 */
export function allECImages(range: ImageRange, reader: ImageReader, emptyByte = 0xff): ECImage[] {
  const starts: { readonly at: number; readonly vendor: ECVendor }[] = [];
  const directories: number[] = [];
  const refused: Refusals = { count: 0 };
  // An ENE image says where it ends: no other starts before that.
  let taken = range.start;
  for (let at = range.start; at < range.end; at += STEP) {
    const vendor = at >= taken ? vendorAt(at, range.end, reader, refused) : undefined;
    if (vendor !== undefined) {
      starts.push({ at, vendor });
      if (vendor.kind === "ene") taken = at + vendor.slot;
    } else {
      const signature = reader.uint32(at);
      if (signature !== undefined && AMD_DIRECTORY_SIGNATURES.has(signature)) directories.push(at);
    }
  }
  const images: ECImage[] = [];
  starts.forEach((found, index) => {
    const next = starts[index + 1]?.at ?? range.end;
    let end = Math.min(next, directories.find((one) => one > found.at) ?? next);
    if (found.vendor.kind === "ene") end = Math.min(end, found.at + found.vendor.slot);
    const written = lastWritten({ start: found.at, end }, reader, emptyByte) - found.at;
    const original = copiedFrom(found.vendor, found.at, written, images, reader);
    images.push(
      original === undefined
        ? { vendor: found.vendor, start: found.at, written }
        : {
            vendor: found.vendor,
            start: found.at,
            written: original.written,
            copyOf: original.start,
          }
    );
  });
  return images;
}

/**
 * The image's bytes, as far as written: what a copy is told by.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.range
 */
export const ecImageRange = (image: ECImage): ImageRange => ({
  start: image.start,
  end: image.start + image.written,
});

/**
 * The end of the last byte in `range` that is not `emptyByte`, or the range's start
 * when every byte is.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.lastWritten
 */
function lastWritten(range: ImageRange, reader: ImageReader, emptyByte: number): number {
  let end = range.end;
  while (end > range.start) {
    const start = end - Math.min(STEP, end - range.start);
    const bytes = reader.bytesAt(start, end - start);
    if (bytes === undefined) return end;
    const last = bytes.findLastIndex((byte) => byte !== emptyByte);
    if (last >= 0) return start + last + 1;
    end = start;
  }
  return range.start;
}

/**
 * The earlier image whose whole bytes this one begins with, if any — of the same
 * vendor, and no longer than what this one has written. A copy is no original, and only
 * the first `ORIGINALS_LIMIT` are looked at.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.copied
 */
function copiedFrom(
  vendor: ECVendor,
  start: number,
  written: number,
  earlier: readonly ECImage[],
  reader: ImageReader
): ECImage | undefined {
  const originals: ECImage[] = [];
  for (const one of earlier) {
    if (originals.length === ORIGINALS_LIMIT) break;
    if (one.copyOf === undefined) originals.push(one);
  }
  return originals.find((original) => {
    if (!sameVendor(original.vendor, vendor) || original.written === 0) return false;
    if (original.written > written) return false;
    const mine = reader.bytesAt(start, original.written);
    const theirs = reader.bytes(ecImageRange(original));
    return (
      mine !== undefined &&
      theirs !== undefined &&
      mine.length === theirs.length &&
      mine.every((byte, index) => byte === theirs[index])
    );
  });
}

/**
 * The node subtype an EC image row carries when it is a copy of an earlier image
 * in the same block. Not UEFITool's — it classifies these bytes as padding — so it
 * is free to say this.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.copySubtype
 */
export const EC_COPY_SUBTYPE = 1;

const roundedUp = (size: number): number => Math.ceil(size / STEP) * STEP;

/**
 * The name padding gets when it holds EC firmware — with the image's name after it
 * when it holds one, alone when its rows name the images.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.paddingName
 */
export const EC_PADDING_NAME = "EC firmware";

/**
 * Whether `node` is padding the parser named for the EC firmware in it, which the
 * panel's help and details key on.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImage.isECFirmwarePadding
 */
export const isECFirmwarePadding = (node: {
  readonly kind: string;
  readonly name?: string | undefined;
}): boolean =>
  node.kind === "padding" &&
  node.name !== undefined &&
  (node.name === EC_PADDING_NAME || node.name.startsWith(`${EC_PADDING_NAME} (`));

/**
 * `node` — padding, an EC Firmware region of the flash device map, or the
 * descriptor's EC region — read as the EC firmware it holds
 * (`UEFI_IMAGE_FORMAT.md` §9). One image at its start names it; more than that
 * gives it a row per image, each named by its own, and padding for what lies
 * between them, and the block keeps a name of its own. Nothing when no image is
 * there.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#Parser.readingECFirmware
 */
export function readingECFirmware(
  parser: Parser,
  node: UEFINode,
  emptyByte: number
): UEFINode | undefined {
  const images = allECImages(node.body, parser.reader, emptyByte);
  const first = images[0];
  if (first === undefined) return undefined;
  // Padding names only what opens it: an image further in is a guess about the
  // bytes before it, and is a row inside it instead (`cuttingECFirmware`).
  if (node.kind === "padding" && first.start !== node.body.start) return undefined;
  const read: UEFINode = { ...node };
  const base = node.kind === "padding" ? EC_PADDING_NAME : node.name;
  // One image at the start: the block is that image, and says which and how long
  // it is. A region of the flash device map is as long as its entry says — the
  // firmware's own statement of its slot, erased tail and all; anything else is
  // measured as a row would be. With several images the entry is the region's size
  // and no one image's, so the rows below are measured by their bytes. An ENE image
  // says where it ends: a longer block that holds more is not that image.
  let holdsMore = false;
  if (first.vendor.kind === "ene" && first.start + first.vendor.slot < node.body.end) {
    const after = { start: first.start + first.vendor.slot, end: node.body.end };
    holdsMore = lastWritten(after, parser.reader, emptyByte) > after.start;
  }
  if (images.length <= 1 && !holdsMore && first.start === node.body.start) {
    read.name = `${base} (${ecImageName(first)})`;
    read.namedImageLength =
      node.kind === "flashDeviceMapRegion"
        ? node.body.end - node.body.start
        : Math.min(roundedUp(Math.max(first.written, 1)), node.body.end - node.body.start);
    read.children = ecParts(parser, node.body);
    return read;
  }
  // Several: each row names its own, and the block names none of them.
  read.name = base;

  const children: UEFINode[] = [];
  let at = node.body.start;
  images.forEach((image, index) => {
    children.push(...parser.padding(at, image.start, emptyByte));
    const next = images[index + 1]?.start ?? node.body.end;
    const end = Math.min(image.start + roundedUp(Math.max(image.written, 1)), next);
    children.push(
      makeNode({
        kind: "ecImage",
        subtype: image.copyOf === undefined ? undefined : EC_COPY_SUBTYPE,
        name: ecImageName(image),
        header: { start: image.start, end: image.start },
        body: { start: image.start, end },
        isFixed: true,
        children: ecParts(parser, { start: image.start, end }),
      })
    );
    at = end;
  });
  children.push(...parser.padding(at, node.body.end, emptyByte));
  read.children = children;
  return read;
}

/**
 * `nodes` with the padding and the EC Firmware map regions that hold EC firmware
 * read as it.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#Parser.readingECFirmware
 */
export function readingECFirmwareIn(
  parser: Parser,
  nodes: readonly UEFINode[],
  emptyByte: number
): UEFINode[] {
  return nodes.map((node): UEFINode => {
    if (
      node.kind === "flashDeviceMapRegion" &&
      node.guid !== undefined &&
      guidEquals(node.guid, FlashDeviceMap.ecFirmware)
    ) {
      return readingECFirmware(parser, node, emptyByte) ?? node;
    }
    if (node.kind !== "padding") return node;
    // Padding a table has already read rows into: the EC firmware is looked for
    // among them, not over them.
    if (node.children.length > 0) {
      return { ...node, children: readingECFirmwareIn(parser, node.children, emptyByte) };
    }
    if (node.isErased) return node;
    return (
      readingECFirmware(parser, node, emptyByte) ??
      cuttingECFirmware(parser, node, emptyByte) ??
      node
    );
  });
}

/**
 * Padding that holds an ITE or ENE image further in than its start, with the image as a
 * row inside it: the padding before, the EC firmware, the padding after. The
 * padding stays what the structures around it made it, and keeps its name — the EC
 * firmware is one part of it, and what else it holds is read into rows beside it.
 * An AMD board's first padding is like this — the PSP's directories and their
 * blobs, then the EC image, with nothing to announce any of them to the raw-area
 * scan. The image's row is named the way padding opening on one is, and ends where
 * the last image's bytes do. Only ITE's signature and ENE's code are trusted this
 * far from a start: a `PHCM` dword is four bytes, which data turns up. Nothing when there
 * is no such image inside.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#Parser.cuttingECFirmware
 */
export function cuttingECFirmware(
  parser: Parser,
  node: UEFINode,
  emptyByte: number
): UEFINode | undefined {
  const images = allECImages(node.body, parser.reader, emptyByte).filter(isTrustedInside);
  const first = images[0];
  const last = images[images.length - 1];
  if (first === undefined || last === undefined || first.start <= node.body.start) {
    return undefined;
  }
  const end = Math.min(last.start + roundedUp(Math.max(last.written, 1)), node.body.end);
  const block = parser.padding(first.start, end, emptyByte)[0];
  const named = block === undefined ? undefined : readingECFirmware(parser, block, emptyByte);
  if (named === undefined) return undefined;
  return {
    ...node,
    children: [
      ...parser.padding(node.body.start, first.start, emptyByte),
      named,
      ...parser.padding(end, node.body.end, emptyByte),
    ],
  };
}

/**
 * The parts of the EC image that `range` holds, read by `ECFirmware` from its bytes:
 * the vectors, the signature, the code, the `.data` initializer, the erased space past
 * the image, a chip read's run-time data. None when the bytes are not an image of a
 * family `ecImage` knows, or hold more than the image and its erased tail.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#Parser.ecParts
 */
export function ecParts(parser: Parser, range: ImageRange): UEFINode[] {
  const bytes = parser.reader.bytes(range);
  if (bytes === undefined || !isECImage(bytes)) return [];
  const firmware = ecFirmwareOf(bytes);
  if (firmware === undefined) return [];
  // A chip read whose run-time data this build can read starts that part at its first
  // area, and cuts it into the areas.
  const runtime = ecChipData(bytes, firmware);
  const parts: ECPart[] = ecFirmwareParts(firmware);
  // An erased area is told too where its place is known: the image's tail is cut there.
  const tail = parts[parts.length - 1];
  if (runtime !== undefined && !firmware.chipRead && tail?.kind === ECPartKind.free) {
    const cut = ecChipDataStart(runtime);
    const end = ecChipDataAreas(runtime).at(-1)?.end;
    if (end !== undefined && tail.start <= cut && cut < tail.end) {
      parts.splice(
        -1,
        1,
        { kind: ECPartKind.free, start: tail.start, end: cut },
        { kind: ECPartKind.runtimeData, start: cut, end },
        { kind: ECPartKind.free, start: end, end: tail.end }
      );
    }
  }
  const index = parts.findIndex((part) => part.kind === ECPartKind.runtimeData);
  const old = parts[index];
  if (runtime !== undefined && old !== undefined) {
    // Never into the part before: an image that reaches past where the run-time data
    // would start keeps its bytes.
    const previous = parts[index - 1];
    const floor = previous?.kind === ECPartKind.free ? previous.start : old.start;
    const start = Math.max(ecChipDataStart(runtime), floor);
    parts[index] = { kind: ECPartKind.runtimeData, start, end: old.end };
    if (previous?.kind === ECPartKind.free) {
      parts[index - 1] = { kind: ECPartKind.free, start: previous.start, end: start };
    } else if (old.start < start) {
      parts.splice(index, 0, { kind: ECPartKind.free, start: old.start, end: start });
    }
  }
  const offset = (value: number) => range.start + value;
  return parts
    .filter((part) => part.start < part.end)
    .map((part) => {
      const body = { start: offset(part.start), end: offset(part.end) };
      return makeNode({
        kind: "ecImagePart",
        subtype: part.kind,
        ...namedBy(ecImagePartName(part.kind)),
        header: { start: body.start, end: body.start },
        body,
        isFixed: true,
        isErased: part.kind === ECPartKind.free,
        children:
          part.kind === ECPartKind.runtimeData && runtime !== undefined
            ? runtimeAreas(runtime, part, offset)
            : [],
      });
    });
}

/**
 * The run-time data's areas in `range`, with the erased space between them as free
 * space.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#Parser.runtimeAreas
 */
function runtimeAreas(
  runtime: ECChipData,
  range: { readonly start: number; readonly end: number },
  offset: (value: number) => number
): UEFINode[] {
  const nodes: UEFINode[] = [];
  let at = range.start;
  const free = (end: number) => {
    if (at >= end) return;
    const body = { start: offset(at), end: offset(end) };
    nodes.push(
      makeNode({
        kind: "ecImagePart",
        subtype: ECPartKind.free,
        ...namedBy(ecImagePartName(ECPartKind.free)),
        header: { start: body.start, end: body.start },
        body,
        isFixed: true,
        isErased: true,
      })
    );
  };
  for (const area of ecChipDataAreas(runtime)) {
    if (area.start < at) continue;
    free(area.start);
    const body = { start: offset(area.start), end: offset(area.end) };
    nodes.push(
      makeNode({
        kind: "ecRuntimeArea",
        subtype: area.kind,
        ...namedBy(ecAreaName(area.kind)),
        header: { start: body.start, end: body.start },
        body,
        isFixed: true,
        isErased: area.erased,
      })
    );
    at = area.end;
  }
  free(range.end);
  return nodes;
}

/**
 * The kind of the EC image part `node` is; nothing for any other node.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImagePart
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImagePart.kind
 */
export const ecImagePartKind = (node: {
  readonly kind: string;
  readonly subtype?: number | undefined;
}): ECPartKind | undefined => (node.kind === "ecImagePart" ? ecPartKind(node.subtype) : undefined);

/**
 * What a part of an EC image is called in the tree.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ECFirmware.swift#ECImagePart.name
 */
export function ecImagePartName(kind: ECPartKind): LocalizedText {
  switch (kind) {
    case ECPartKind.vectors:
      return LocalizedText.of("Vector table");
    case ECPartKind.signature:
      return LocalizedText.of("Signature and version");
    case ECPartKind.code:
      return LocalizedText.of("Code and constants");
    case ECPartKind.dataInitializer:
      return LocalizedText.of("Initial values of variables");
    case ECPartKind.free:
      return LocalizedText.of("Free space");
    case ECPartKind.runtimeData:
      return LocalizedText.of("EC run-time data");
  }
}
