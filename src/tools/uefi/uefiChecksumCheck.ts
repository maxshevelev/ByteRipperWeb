import { L } from "@/core/localization/localization";
import type { ImageReader } from "@/firmware/imageReader";
import { sameSpace } from "@/firmware/uefi/byteSpace";
import {
  type ChecksumRepair,
  repairsForAMDDirectory,
  repairsForFile,
  repairsForMicrocode,
  repairsForVolume,
} from "@/firmware/uefi/checksumRepair";
import { sum8 } from "@/firmware/uefi/checksums";
import { marksHeaderInvalid, volumeErasePolarity } from "@/firmware/uefi/fileParser";
import { SpaceReaders } from "@/firmware/uefi/spaceReaders";
import type { UEFIImage } from "@/firmware/uefi/uefiImage";
import { nodeIdText, nodeRange, type UEFINode } from "@/firmware/uefi/uefiNode";

/**
 * Tells whether a node's checksums are right, using the same repairs that would
 * fix them — one source for validity, the red flag and the Fix write.
 *
 * Nothing here reads diagnostics, and nothing here is looked up by offset: what
 * is wrong is kept by the node it is wrong with, so a node of a decompressed
 * buffer and one of the file that share an offset share nothing else.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck
 */

/**
 * A checksum a node of a known kind carries, so a caller can say which one of
 * them is wrong without looking at byte offsets.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumField
 */
export type ChecksumField = "volume" | "fileHeader" | "fileBody" | "microcode" | "pspDirectory";

/**
 * What to call the field where the panel has to name it.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumField.label
 */
export function checksumFieldLabel(field: ChecksumField): string {
  switch (field) {
    case "volume":
      return L("volume header");
    case "fileHeader":
      return L("file header");
    case "fileBody":
      return L("file body");
    case "microcode":
      return L("microcode");
    case "pspDirectory":
      return L("PSP directory", { context: "checksum" });
  }
}

/** What is wrong, by the text of the node's id (`nodeIdText`). */
export type RepairsByNode = ReadonlyMap<string, readonly ChecksumRepair[]>;

/**
 * The revision of the volume a node lives in, or nothing when the node has no
 * volume around it. A volume's subtype is its revision.
 *
 * Only a file's body checksum needs it: when the file's checksum attribute bit
 * is unset the body must be the fixed value of the volume's revision.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.volumeRevision
 */
export const volumeRevisionOf = (node: UEFINode, image: UEFIImage): number | undefined =>
  volumeOf(node, image.allNodes)?.subtype;

/**
 * The erase polarity of the volume a node lives in, which is what a file's
 * state byte is read under (`marksHeaderInvalid`).
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.volumeErasePolarity
 */
export function volumeErasePolarityOf(
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader
): boolean | undefined {
  const volume = volumeOf(node, image.allNodes);
  return volume === undefined ? undefined : volumeErasePolarity(volume, reader);
}

/**
 * The innermost volume covering the node: the nodes run outermost first, so the
 * last containing volume is the deepest one. In the node's own space: a volume
 * in the file and a file in a decompressed buffer share no offsets worth
 * comparing.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.volume
 */
function volumeOf(node: UEFINode, nodes: readonly UEFINode[]): UEFINode | undefined {
  const at = node.header.start;
  return nodes.findLast((candidate) => {
    if (candidate.kind !== "volume" || !sameSpace(candidate.space, node.space)) return false;
    const range = nodeRange(candidate);
    return at >= range.start && at < range.end;
  });
}

/**
 * The writes that put a node's checksums right, or none when they already are.
 *
 * A file with no volume around it validates its header only: its body's fixed
 * value needs the volume revision.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.repairs
 */
export function repairsForNode(
  node: UEFINode,
  volume: { readonly revision: number | undefined; readonly erasePolarity?: boolean | undefined },
  reader: ImageReader
): ChecksumRepair[] {
  switch (node.kind) {
    case "volume":
      return repairsForVolume(node, reader);
    case "microcode":
      return repairsForMicrocode(node, reader);
    case "amdDirectory":
      return repairsForAMDDirectory(node, reader);
    case "file":
      return volume.revision === undefined
        ? fileHeaderRepairs(node, reader)
        : repairsForFile(node, volume.revision, reader, volume.erasePolarity);
    default:
      return [];
  }
}

/**
 * Whether a node is of a kind `repairsForNode` checks: the one list of them, for
 * the panel's pass and the agent's.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.carriesChecksum
 */
export const carriesChecksum = (node: UEFINode): boolean =>
  node.kind === "volume" ||
  node.kind === "file" ||
  node.kind === "microcode" ||
  node.kind === "amdDirectory";

/**
 * The writes that put every node's checksum right, by node id; a node whose
 * checksums are all right, or unreadable, is not in it.
 *
 * Each node is read from its own space: a file inside a compressed section is
 * checked against the buffer the section decompresses to, and its repairs are
 * offsets into that buffer — good for a flag and for a "should be", never for a
 * write.
 *
 * `only` is the set of node ids worth reading, which is what lets a panel over a
 * lazily read tree check each branch once, as it opens.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.repairs
 */
export function repairsInImage(
  image: UEFIImage,
  readers: SpaceReaders,
  only?: ReadonlySet<string> | undefined
): Map<string, readonly ChecksumRepair[]> {
  const result = new Map<string, readonly ChecksumRepair[]>();
  const nodes = image.allNodes;
  const volumes = nodes.filter((node) => node.kind === "volume");
  for (const node of nodes) {
    if (!carriesChecksum(node)) continue;
    const id = nodeIdText(node.id);
    if (only !== undefined && !only.has(id)) continue;
    // A section on the way in that no longer decodes has nothing to read.
    const reader = readers.readerFor(node.space);
    if (reader === undefined) continue;
    const volume = node.kind === "file" ? volumeOf(node, volumes) : undefined;
    const repairs = repairsForNode(
      node,
      {
        revision: volume?.subtype,
        erasePolarity: volume === undefined ? undefined : volumeErasePolarity(volume, reader),
      },
      reader
    );
    if (repairs.length > 0) result.set(id, repairs);
  }
  return result;
}

/**
 * Which checksum field of every node is wrong, by node id.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.badFields
 */
export const badFields = (
  image: UEFIImage,
  reader: ImageReader
): Map<string, readonly ChecksumField[]> =>
  fieldsInImage(repairsInImage(image, new SpaceReaders(reader)), image);

/**
 * The checksum fields a set of per-node repairs stand for, by node id — the
 * light mapping a caller that already has them applies without a second pass
 * over the bytes.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.fields
 */
export function fieldsInImage(
  repairsByNode: RepairsByNode,
  image: UEFIImage
): Map<string, readonly ChecksumField[]> {
  const result = new Map<string, readonly ChecksumField[]>();
  for (const node of image.allNodes) {
    const id = nodeIdText(node.id);
    const repairs = repairsByNode.get(id);
    if (repairs !== undefined) result.set(id, fieldsOfRepairs(repairs, node));
  }
  return result;
}

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.fields */
const fieldsOfRepairs = (repairs: readonly ChecksumRepair[], node: UEFINode): ChecksumField[] => [
  ...new Set(repairs.map((repair) => checksumFieldOf(node, repair))),
];

/**
 * The checksum field one repair of `node` stands for. A volume's and a microcode
 * image's every repair is their one checksum; a file's two checksum bytes sit at
 * fixed offsets, so which byte was written tells header from body apart.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.fields
 */
export function checksumFieldOf(node: UEFINode, repair: ChecksumRepair): ChecksumField {
  switch (node.kind) {
    case "microcode":
      return "microcode";
    case "amdDirectory":
      return "pspDirectory";
    case "file":
      return repair.offset === node.header.start + 0x11 ? "fileBody" : "fileHeader";
    default:
      return "volume";
  }
}

/**
 * A volume-less file's header checksum: the header half of `repairsForFile`.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIChecksumCheck.swift#UEFIChecksumCheck.fileHeaderRepairs
 */
function fileHeaderRepairs(file: UEFINode, reader: ImageReader): ChecksumRepair[] {
  const at = file.header.start;
  const storedHeader = reader.uint8(at + 0x10);
  const storedBody = reader.uint8(at + 0x11);
  const state = reader.uint8(at + 0x17);
  const headerBytes = reader.bytes(file.header);
  if (
    storedHeader === undefined ||
    storedBody === undefined ||
    state === undefined ||
    headerBytes === undefined ||
    marksHeaderInvalid(state, undefined)
  ) {
    return [];
  }
  const sum = (sum8(headerBytes) - storedHeader - storedBody - state) & 0xff;
  const computed = (0x100 - sum) & 0xff;
  return computed === storedHeader ? [] : [{ offset: at + 0x10, bytes: Uint8Array.of(computed) }];
}
