import { sha256 } from "@/core/crypto/sha256";
import type { ECFirmware } from "@/firmware/ecImage/ecFirmware";
import { ecFirmwareOf, isECImage as isECData } from "@/firmware/ecImage/ecFirmware";
import type { ImageReader } from "@/firmware/imageReader";

/**
 * Which nodes can be a code-analysis module. The unit is the TE/PE32 image, not the FFS file and
 * not the section as a container: the node whose **body** is the image.
 *
 * The structural test is cheap and does not read bytes. `isImage` reads the two magic bytes and is
 * the one that decides; a PE32 or TE section whose body is padding is a candidate structurally and
 * not an image.
 *
 * An EC firmware image is a module too: the node the tree cut into the image's parts. Its module
 * is not the node's bytes but [0, extent) with the bytes the EC rewrites normalised, so its
 * identity is `ECFirmware`'s, never the body's plain SHA-256.
 *
 * Written over the shape a node has both in the worker's tree and on the wire, so the panel and
 * the worker ask the same question.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates
 */
export const UEFICodeCandidates = {
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.pe32Section */
  pe32Section: 0x10,
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.teSection */
  teSection: 0x12,

  /**
   * A section whose type says image, or a file whose body may be one. A typed file whose body
   * reads as sections is not filtered here; its body does not begin with the magic, so `isImage`
   * answers.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.isCandidate
   */
  isCandidate(node: CandidateNode): boolean {
    if (isECImageNode(node)) return true;
    switch (node.kind) {
      case "section":
        return (
          node.subtype === UEFICodeCandidates.pe32Section ||
          node.subtype === UEFICodeCandidates.teSection
        );
      case "file":
        return true;
      default:
        return false;
    }
  },

  /**
   * Whether `node`'s body begins `MZ` or `VZ`, read through the reader for the node's own space.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.isImage
   */
  isImageNode(
    node: CandidateNode & { readonly body: { readonly start: number; readonly end: number } },
    reader: ImageReader
  ): boolean {
    if (!UEFICodeCandidates.isCandidate(node) || node.body.end - node.body.start < 2) return false;
    const magic = reader.bytes({ start: node.body.start, end: node.body.start + 2 });
    return magic !== undefined && UEFICodeCandidates.isImageData(magic);
  },

  /**
   * Whether the bytes are an image a module can be: a PE32 or TE image, or an EC firmware image.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.isImage
   */
  isImageData(data: Uint8Array): boolean {
    return UEFICodeCandidates.isImageMagic(data) || isECData(data);
  },

  /**
   * The node holding an EC image the parser read (`ECFirmware`): the one its parts are the rows
   * of. No bytes are read.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.isECImage
   */
  isECImage: (node: { readonly children: readonly { readonly kind: string }[] }): boolean =>
    isECImageNode(node),

  /**
   * The module the bytes of a candidate's body are, and its identity: the bytes themselves for a
   * PE32 or TE image; for an EC image, the part [0, extent) as read — the dump's own bytes —
   * identified as `ECFirmware` identifies it. Nothing when they are neither.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.module
   * @upstream-differs the digest as lowercase hex, which is how it crosses from the worker
   */
  module(
    data: Uint8Array
  ):
    | { readonly digest: string; readonly bytes: Uint8Array; readonly ec: ECFirmware | undefined }
    | undefined {
    if (UEFICodeCandidates.isImageMagic(data)) {
      return { digest: hexOf(sha256(data)), bytes: data, ec: undefined };
    }
    if (!isECData(data)) return undefined;
    const firmware = ecFirmwareOf(data);
    if (firmware === undefined) return undefined;
    return { digest: firmware.sha256, bytes: data.subarray(0, firmware.extent), ec: firmware };
  },

  /**
   * Whether the bytes begin with a PE32 (`MZ`) or TE (`VZ`) image's magic.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.isImage
   */
  isImageMagic(bytes: Uint8Array): boolean {
    if (bytes.length < 2) return false;
    return (bytes[0] === 0x4d && bytes[1] === 0x5a) || (bytes[0] === 0x56 && bytes[1] === 0x5a);
  },
};

/** What the candidate test reads of a node: the worker's and the wire's alike. */
export interface CandidateNode {
  readonly kind: string;
  readonly subtype?: number | undefined;
  readonly children: readonly { readonly kind: string }[];
}

/**
 * The node holding an EC image the parser read (`ECFirmware`): the one its parts are the rows of.
 * No bytes are read.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeCandidates.swift#UEFICodeCandidates.isECImage
 */
export const isECImageNode = (node: {
  readonly children: readonly { readonly kind: string }[];
}): boolean => node.children[0]?.kind === "ecImagePart";

const hexOf = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
