import type { ModuleOrigin } from "@/core/codeAnalysis/models";
import { hexNumber } from "@/core/hexText/hexText";
import { L } from "@/core/localization/localization";
import { sameSpace } from "@/firmware/uefi/byteSpace";
import { guidEquals, guidFromText } from "@/firmware/uefi/efiGuid";
import { AMI_HASH_FILE, PHOENIX_HASH_FILE } from "@/firmware/uefi/knownGuids";
import {
  type CodeReadiness,
  lessReviewed,
  type RowProtection,
  type RowRole,
  type ToolRowMark,
  type ToolRowMarks,
  worstProblem,
} from "@/tools/toolRowMarks";
import { type ChecksumField, checksumFieldLabel } from "@/tools/uefi/uefiChecksumCheck";
import { isECImageNode } from "@/tools/uefi/uefiCodeCandidates";
import type { WireDiagnostic, WireNode, WireProtectedRange } from "@/workers/protocol";

/**
 * What a row of the UEFI tree wears besides its name
 * (`Design/ROW_MARKS.md` §5.1), decided here so it is tested without a window.
 *
 * The rail for every node inside a compressed section and for the section itself
 * while its row is open, the compressed badge on a compressed section, the badge
 * on what holds a list of protected ranges, and the problem icon for a wrong
 * checksum or a section that did not decompress.
 *
 * Once the panel has read the protected ranges, the Boot Guard background, the
 * partly-protected badge, the badge on what holds a list of ranges, and a
 * protected range whose hash does not match.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks
 */
export const UEFI_TREE_MARKS = {
  /**
   * Every mark this tree draws — what its legend lists.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.legendMarks
   */
  legendMarks: [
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
  ] as readonly ToolRowMark[],
} as const;

/**
 * The marks the legend lists where it is drawn: every one, but the code badge only where the app
 * reads code analyses — the desktop shell; a browser has none to badge.
 *
 * @web-only upstream's app always has a store to read, if only an empty folder on the Mac
 */
export const uefiLegendMarks = (codeAnalyses: boolean): readonly ToolRowMark[] =>
  codeAnalyses
    ? UEFI_TREE_MARKS.legendMarks
    : UEFI_TREE_MARKS.legendMarks.filter((mark) => mark !== "codeAnalysis");

/**
 * What one row wears.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.marks
 */
export function uefiTreeMarks(options: {
  readonly node: WireNode;
  /** What the parse said, for the words on a section that did not decompress. */
  readonly diagnostics: readonly WireDiagnostic[];
  /** The node's checksum fields the last pass found wrong. */
  readonly badChecksums?: readonly ChecksumField[] | undefined;
  /** The tree, for the name of the section a node inside was decompressed from. */
  readonly roots?: readonly WireNode[] | undefined;
  /**
   * The node's row is open in the outline — state of the view, not of the tree,
   * which keeps a branch it has read after the row shuts.
   */
  readonly isOpen?: boolean | undefined;
  /** The protected ranges, once the panel has read them. */
  readonly protectedRanges?: readonly WireProtectedRange[] | undefined;
  /**
   * How far the review of this image node's stored code analysis has got; nothing when none is
   * stored.
   */
  readonly code?: CodeReadiness | undefined;
  /**
   * The row is the FFS file of analysed modules — the least reviewed of them (`codeModule`), open
   * or shut.
   */
  readonly codeModule?: CodeReadiness | undefined;
  /** Whose code the module is (`moduleOrigin`); drawn only on a module's file. */
  readonly origin?: ModuleOrigin | undefined;
  /** The module's file has a described image (`summaryImage`): it wears the (i) to its summary. */
  readonly moduleInfo?: boolean | undefined;
}): ToolRowMarks {
  const { node, diagnostics } = options;
  const errors: string[] = [];
  const cautions: string[] = [];
  if (options.badChecksums !== undefined && options.badChecksums.length > 0) {
    errors.push(checksumText(options.badChecksums));
  }
  const roles: RowRole[] = [];
  let opens = false;

  const compression = node.compression;
  if (compression !== undefined) {
    // Opened, or still closed and openable. A section that decodes and is
    // neither did not decompress — unless it had no body to try.
    const opened = node.children.some((child) => child.space.length !== node.space.length);
    const open = node.isExpandable || opened;
    const failed = compression.decodes && !open && node.body[1] > node.body[0];
    roles.push({
      kind: "compressed",
      algorithm: compression.algorithm,
      decoded: compression.decodes && !failed,
    });
    // The rail starts here while the row is open on what came out of the
    // section, so the reader sees the section and its subtree as one bracket.
    // Shut, or with nothing decompressed under it, there is nothing to tie it
    // to.
    opens = options.isOpen === true && opened;
    if (failed) {
      cautions.push(
        decompressionFailure(node, diagnostics) ??
          L("%1$@ data did not decompress", compression.algorithm)
      );
    }
  }

  const holds = holdsChecks(node);
  if (holds !== undefined) roles.push({ kind: "holdsChecks", words: holds });

  // How a Lenovo LENV block is stored, read off its bytes in the worker.
  if (node.encodingRole !== undefined) roles.push(node.encodingRole);

  let protection: RowProtection | undefined;
  if (options.protectedRanges !== undefined) {
    const ranges = options.protectedRanges;
    const covered = nodeProtection(node, ranges, options.roots ?? []);
    if (covered === "ibb") protection = "ibb";
    else if (covered === "protected") protection = "firmware";
    // Tinting a container for bytes it mostly is not would say the wrong thing;
    // the badge says "some of this".
    else if (covered === "partial") roles.push({ kind: "partlyProtected" });
    const hashes = hashProblems(node, ranges, holds !== undefined, options.roots ?? []);
    errors.push(...hashes.errors);
    cautions.push(...hashes.cautions);
  }

  // The badge the reader can act on leads. An image node normally wears no other role badge, so
  // this only matters if a future mark joins one.
  if (options.code !== undefined) {
    roles.unshift({ kind: "codeAnalysis", readiness: options.code });
  } else if (options.codeModule !== undefined) {
    // Only a module's own rows wear a circle — its file and its image's section; a row that holds
    // modules further in, a volume or a compressed section, wears none, shut or open.
    roles.unshift({ kind: "codeAnalysisModule", readiness: options.codeModule });
  }

  const from = decompressedFrom(node, options.roots ?? []);
  const origin = options.codeModule !== undefined ? options.origin : undefined;
  // An EC image's row is its module's own row: its (i) says what the image is, read from its
  // bytes, analysed or not.
  const moduleInfo =
    (options.codeModule !== undefined && options.moduleInfo === true) || isECImageNode(node);
  return {
    ...(protection === undefined ? {} : { protection }),
    ...(from === undefined ? {} : { decompressedFrom: from }),
    ...(opens ? { opensDecompressed: true } : {}),
    problem: worstProblem(errors, cautions),
    roles,
    ...(origin === undefined ? {} : { origin }),
    ...(moduleInfo ? { moduleInfo: true } : {}),
  };
}

/** The node at `path` in `roots`, as the panel holds the tree. */
function nodeAtPath<N extends { readonly children: readonly N[] }>(
  roots: readonly N[],
  path: readonly number[]
): N | undefined {
  let nodes = roots;
  let found: N | undefined;
  for (const index of path) {
    found = nodes[index];
    if (found === undefined) return undefined;
    nodes = found.children;
  }
  return found;
}

/** The id's text the tree keys its rows by: `"0.2.5"`. */
const keyOf = (path: readonly number[]): string => path.join(".");

/**
 * The row that stands for an analysed image's module: its FFS file, the nearest file above the
 * image. Nothing for an image no file holds.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.moduleFile
 */
export function moduleFile<N extends { readonly kind: string; readonly children: readonly N[] }>(
  image: readonly number[],
  roots: readonly N[]
): readonly number[] | undefined {
  const path = [...image];
  while (path.length > 0) {
    path.pop();
    if (nodeAtPath(roots, path)?.kind === "file") return [...path];
  }
  return undefined;
}

/**
 * The badge a module's own file wears — the nearest file above an analysed image — open or shut:
 * the file is the module, and opening it to read its sections does not make it less so. The least
 * reviewed of its modules, should it hold more than one image.
 *
 * `analyzed` is keyed by the images' id text.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.codeModule
 */
export function codeModule(
  node: WireNode,
  analyzed: ReadonlyMap<string, CodeReadiness>,
  roots: readonly WireNode[]
): CodeReadiness | undefined {
  if (node.kind !== "file") return undefined;
  const own = keyOf(node.id);
  let least: CodeReadiness | undefined;
  for (const [image, readiness] of analyzed) {
    const path = pathOfKey(image);
    if (path.length <= node.id.length || keyOf(path.slice(0, node.id.length)) !== own) continue;
    const file = moduleFile(path, roots);
    if (file === undefined || keyOf(file) !== own) continue;
    least = least === undefined ? readiness : lessReviewed(least, readiness);
  }
  return least;
}

/**
 * The origin a row shows: only the module's own file shows it, open or shut — the one every
 * analysed image whose module the file is shares. The image's row, and the rows that hold several
 * modules, show none.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.origin
 */
export function moduleOrigin(
  node: WireNode,
  origins: ReadonlyMap<string, ModuleOrigin>,
  analyzed: ReadonlySet<string>,
  roots: readonly WireNode[]
): ModuleOrigin | undefined {
  if (node.kind !== "file") return undefined;
  const own = keyOf(node.id);
  const images = [...analyzed].filter((image) => {
    const file = moduleFile(pathOfKey(image), roots);
    return file !== undefined && keyOf(file) === own;
  });
  return oneOrigin(images.map((image) => origins.get(image)));
}

/**
 * The image whose summary a module's file shows behind its (i): the file's own analysed image whose
 * description has one, the first by its place should the file hold more. Nothing on any other row.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.summaryImage
 */
export function summaryImage(
  node: WireNode,
  described: ReadonlySet<string>,
  roots: readonly WireNode[]
): string | undefined {
  if (node.kind !== "file") return undefined;
  const own = keyOf(node.id);
  return firstByPlace(
    [...described].filter((image) => {
      const file = moduleFile(pathOfKey(image), roots);
      return file !== undefined && keyOf(file) === own;
    })
  );
}

/**
 * What a module's file shows of its analysed images, for every such file at once: `codeModule`,
 * `moduleOrigin` and `summaryImage` give the same answers one row at a time, each by going through
 * every analysed image.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.ModuleFileMarks
 */
export interface ModuleFileMarks {
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.ModuleFileMarks.codeModule */
  readonly codeModule: CodeReadiness | undefined;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.ModuleFileMarks.origin */
  readonly origin: ModuleOrigin | undefined;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.ModuleFileMarks.summaryImage */
  readonly summaryImage: string | undefined;
}

/**
 * `ModuleFileMarks` for every file that is an analysed image's module, by the file's id text,
 * worked out once for the tree rather than for each row it draws.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.moduleFileMarks
 */
export function moduleFileMarks(
  analyzed: ReadonlyMap<string, CodeReadiness>,
  origins: ReadonlyMap<string, ModuleOrigin>,
  described: ReadonlySet<string>,
  roots: readonly WireNode[]
): Map<string, ModuleFileMarks> {
  const group = (images: Iterable<string>): Map<string, string[]> => {
    const by = new Map<string, string[]>();
    for (const image of images) {
      const file = moduleFile(pathOfKey(image), roots);
      if (file === undefined) continue;
      const key = keyOf(file);
      by.set(key, [...(by.get(key) ?? []), image]);
    }
    return by;
  };
  const analyzedOf = group(analyzed.keys());
  const describedOf = group(described);
  const marks = new Map<string, ModuleFileMarks>();
  for (const file of new Set([...analyzedOf.keys(), ...describedOf.keys()])) {
    const own = analyzedOf.get(file) ?? [];
    let least: CodeReadiness | undefined;
    for (const image of own) {
      const readiness = analyzed.get(image);
      if (readiness === undefined) continue;
      least = least === undefined ? readiness : lessReviewed(least, readiness);
    }
    marks.set(file, {
      codeModule: least,
      origin: oneOrigin(own.map((image) => origins.get(image))),
      summaryImage: firstByPlace(describedOf.get(file) ?? []),
    });
  }
  return marks;
}

/** The one origin every image shares; nothing when they differ, or one has none and another one. */
function oneOrigin(found: readonly (ModuleOrigin | undefined)[]): ModuleOrigin | undefined {
  const first = found[0];
  if (first === undefined) return undefined;
  const same = (left: ModuleOrigin | undefined): boolean =>
    left !== undefined &&
    left.category === first.category &&
    left.confidence === first.confidence &&
    left.vendor === first.vendor;
  return found.every(same) ? first : undefined;
}

/** The first of the ids by their place in the tree: their paths compared index by index. */
function firstByPlace(images: readonly string[]): string | undefined {
  let first: string | undefined;
  for (const image of images) {
    if (first === undefined || precedes(pathOfKey(image), pathOfKey(first))) first = image;
  }
  return first;
}

const precedes = (left: readonly number[], right: readonly number[]): boolean => {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const a = left[index] as number;
    const b = right[index] as number;
    if (a !== b) return a < b;
  }
  return left.length < right.length;
};

const pathOfKey = (key: string): number[] => (key === "" ? [] : key.split(".").map(Number));

/**
 * The file bytes a node's protection is decided by: its own, or — for a node
 * inside a compressed section, whose offsets mean nothing in the file — those of
 * the outermost compressed section that holds it.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ProtectedRanges.swift#ProtectedRanges.fileRange
 */
function fileRangeHolding(
  node: WireNode,
  roots: readonly WireNode[]
): readonly [number, number] | undefined {
  const outermost = node.space[0];
  if (outermost === undefined) {
    return [node.header[0], Math.max(node.header[1], node.body[1], node.tail[1])];
  }
  const section = sectionAtOffset(roots, outermost);
  return section === undefined
    ? undefined
    : [section.header[0], Math.max(section.header[1], section.body[1], section.tail[1])];
}

/**
 * Against the union of the ranges, so that neither their order nor a node
 * spanning two adjacent segments changes the answer.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/ProtectedRanges.swift#ProtectedRanges.protection
 */
function nodeProtection(
  node: WireNode,
  ranges: readonly WireProtectedRange[],
  roots: readonly WireNode[]
): "ibb" | "protected" | "partial" | undefined {
  const own = fileRangeHolding(node, roots);
  if (own === undefined || own[1] <= own[0]) return undefined;
  const placed = ranges.flatMap((one) => (one.range === undefined ? [] : [one.range]));
  if (!placed.some((one) => one[0] < own[1] && own[0] < one[1])) return undefined;
  const ibb = ranges.flatMap((one) => (one.isIbb && one.range !== undefined ? [one.range] : []));
  if (union(ibb).some((one) => one[0] <= own[0] && own[1] <= one[1])) return "ibb";
  if (union(placed).some((one) => one[0] <= own[0] && own[1] <= one[1])) return "protected";
  return "partial";
}

/** Sorted, disjoint, with touching ranges joined. */
function union(ranges: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  const merged: [number, number][] = [];
  for (const range of [...ranges].filter((one) => one[1] > one[0]).sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last !== undefined && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}

/**
 * A protected range whose hash does not check out, on the node it starts at and
 * on the node holding the list that names it. An IBB that does not match is a
 * caution, not an error: the reference implementation never makes that
 * comparison, and until it is confirmed against boards known to boot it is not a
 * verdict.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.hashProblems
 */
function hashProblems(
  node: WireNode,
  ranges: readonly WireProtectedRange[],
  holdsList: boolean,
  roots: readonly WireNode[]
): { errors: string[]; cautions: string[] } {
  const errors: string[] = [];
  const cautions: string[] = [];
  if (node.space.length !== 0) return { errors, cautions };
  const own = fileRangeHolding(node, roots);
  if (own === undefined || own[1] <= own[0]) return { errors, cautions };
  for (const range of ranges) {
    const startsHere =
      range.range !== undefined && range.range[0] === own[0] && own[1] <= range.range[1];
    const namesIt = holdsList && own[0] <= range.source[0] && range.source[0] < own[1];
    if (!startsHere && !namesIt) continue;
    if (range.verdict === "mismatch") {
      const where = range.range === undefined ? "" : ` at ${hexNumber(range.range[0])}`;
      const text = L("%1$@%2$@ does not match its hash", range.name, where);
      if (range.isIbb) cautions.push(text);
      else errors.push(text);
    } else if (range.verdict === "unsupported") {
      const where = range.range === undefined ? "" : ` at ${hexNumber(range.range[0])}`;
      cautions.push(
        L(
          "%1$@%2$@ could not be checked: %3$@ is not computed here",
          range.name,
          where,
          range.unsupported ?? "that algorithm"
        )
      );
    }
  }
  return { errors: unique(errors), cautions: unique(cautions) };
}

const unique = (lines: readonly string[]) => [...new Set(lines)];

/** The file-space node whose header starts at `offset`. */
function sectionAtOffset(roots: readonly WireNode[], offset: number): WireNode | undefined {
  let nodes = roots;
  let innermost: WireNode | undefined;
  for (;;) {
    const found = nodes.find(
      (one) =>
        one.space.length === 0 &&
        offset >= one.header[0] &&
        offset < Math.max(one.header[1], one.body[1], one.tail[1])
    );
    if (found === undefined) break;
    innermost = found;
    nodes = found.children;
  }
  return innermost?.header[0] === offset ? innermost : undefined;
}

/**
 * The rail's words: which section the node's bytes came out of.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.decompressedFrom
 */
function decompressedFrom(node: WireNode, roots: readonly WireNode[]): string | undefined {
  const outermost = node.space[0];
  if (outermost === undefined) return undefined;
  const section = sectionNamed(roots, outermost) ?? L("a compressed section");
  const text = L("Decompressed from %1$@ at %2$@", section, hexNumber(outermost));
  return node.space.length > 1
    ? L("%1$@, %2$@ compressed sections deep", text, node.space.length)
    : text;
}

/** The name of the file-space node whose header starts at `offset`. */
const sectionNamed = (roots: readonly WireNode[], offset: number): string | undefined =>
  sectionAtOffset(roots, offset)?.name;

/**
 * What the parse said when this section did not decompress, found where the
 * parse put it: at the section in the file, or inside the buffer the section
 * itself sits in.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.decompressionFailure
 */
function decompressionFailure(
  node: WireNode,
  diagnostics: readonly WireDiagnostic[]
): string | undefined {
  return diagnostics.find((one) => {
    if (!one.message.includes("decompress")) return false;
    if (node.space.length === 0) {
      return one.inside === undefined && one.offset === node.header[0];
    }
    return (
      one.inside !== undefined &&
      one.inside.offset === node.header[0] &&
      sameSpace(one.inside.space, node.space)
    );
  })?.message;
}

/**
 * Which of a node's checksums is wrong, since "invalid" alone leaves the reader
 * to open the detail to find out.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.checksumText
 */
export function checksumText(fields: readonly ChecksumField[]): string {
  const names = fields.map(checksumFieldLabel).sort();
  return names.length === 1
    ? L("Invalid %1$@ checksum", names[0] ?? "")
    : L("Invalid checksums: %1$@", names.join(", "));
}

/**
 * The words on the badge of a node that holds a list of protected ranges —
 * nothing for every other node.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.holdsChecks
 * @upstream-differs the Insyde flash device map has no arm: this port parses no
 * Insyde NVRAM store yet (G6)
 */
export function holdsChecks(node: WireNode): string | undefined {
  if (node.space.length !== 0) return undefined;
  if (node.kind !== "file" || node.guid === undefined) return undefined;
  const guid = guidFromText(node.guid);
  if (guid === undefined) return undefined;
  if (guidEquals(guid, AMI_HASH_FILE)) {
    return L("Holds the AMI vendor hash table: ranges the firmware checks at boot");
  }
  if (guidEquals(guid, PHOENIX_HASH_FILE)) {
    return L("Holds the Phoenix vendor hash table: ranges the firmware checks at boot");
  }
  return undefined;
}
