import { L } from "@/core/localization/localization";
import { APPLE_OVERRIDES_VARIABLE } from "@/firmware/uefi/appleOverrides";
import { pictureFileExtension, pictureFormatOf } from "@/firmware/uefi/picture";
import {
  DECOMPRESSED_BODY_LAYOUT,
  IMAGE_LAYOUT,
  type UEFIRootLayout,
} from "@/firmware/uefi/rootLayout";
import { displayName, type NameText } from "@/firmware/uefi/uefiNode";
import type { RebuildTarget } from "@/firmware/uefi/uefiRebuild";
import { type CandidateNode, UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import { type OwnNameNode, ownName } from "@/tools/uefi/uefiTreeDisplay";
import type { ZoneMap } from "@/tools/zone";

/**
 * The zones a selected node publishes. Ported from upstream's
 * `UEFIPresenter.zones(for:)`.
 *
 * The node itself, and — when it has a header of its own — its body as a zone
 * inside it, which is the focus. Two zones, not three: "where does the header
 * end" is the question a bench opens a dump to answer, and the body's own start
 * answers it; a third zone over the header would draw a boundary the other two
 * already show. The node's zone stays because it says how far the structure
 * reaches, and it is what the tail of an FFSv1 file falls inside.
 *
 * Only this node, never its children: a parse is thousands of nodes, and
 * outlining a store's two hundred variables at once is how the dump stops being
 * readable.
 *
 * A node inside a compressed section is not a range of the file, and its buffer
 * offsets drawn over the dump would outline unrelated bytes. What it publishes
 * is the section that holds it — the bytes that really are it — named after
 * both, and picking that zone brings back the section, which is all the file can
 * say. `roots` is where that section is found; without them such a node
 * publishes nothing.
 */

/** The fields of a node a zone is made from — a wire node has them. */
export interface ZonedNode {
  readonly id: readonly number[];
  readonly name: string;
  /** The made-up name put into words, where the caller has it: what a panel is called. */
  readonly nameText?: NameText | undefined;
  /**
   * What the node is, where the caller has it — a wire node does. It decides
   * one thing here: whether the node is a structure the image can be laid out
   * again around.
   */
  readonly kind?: string | undefined;
  /** What the picture is, where the caller has it: the extension a save offers. */
  readonly subtype?: number | undefined;
  readonly header: readonly [number, number];
  readonly body: readonly [number, number];
  readonly tail: readonly [number, number];
  /** Which bytes the ranges are in; the file, when it is missing. */
  readonly space?: readonly number[] | undefined;
  readonly children?: readonly ZonedNode[] | undefined;
}

/** What separates a part of a node from the node in a zone id. */
const PART_SEPARATOR = "#";

/**
 * The fields an export is decided from. A wire node has them, and so does a
 * parsed one once its ranges are written as pairs.
 */
export interface CompressedSectionNode {
  /** Where the row is in the tree, where the caller has it: what finds its module's name. */
  readonly id?: readonly number[] | undefined;
  readonly kind: string;
  readonly subtype?: number | undefined;
  readonly name: string;
  readonly nameText?: NameText | undefined;
  readonly header: readonly [number, number];
  readonly body: readonly [number, number];
  readonly tail: readonly [number, number];
  readonly space: readonly number[];
  /** @upstream Packages/UEFIImage/Sources/UEFIImage/UEFINode.swift#UEFINode.compression */
  readonly compression?: { readonly algorithm: string; readonly decodes: boolean } | undefined;
  readonly isExpandable: boolean;
  readonly children?: readonly { readonly space: readonly number[] }[] | undefined;
}

/**
 * What a compressed section has that is worth taking out decompressed: which buffer it
 * opens to, and what the two commands offering it are called. All of the buffer: a node
 * inside it needs no second item, since opening or saving it is reading those bytes
 * (`nodeOpenTitle`).
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.DecompressedBody
 */
export interface DecompressedBody {
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.DecompressedBody.space */
  readonly space: readonly number[];
  /**
   * What a panel opened on it reads the bytes as.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.DecompressedBody.layout
   */
  readonly layout: UEFIRootLayout;
  /**
   * What a saved file is called: on disk nothing but the name tells the body
   * from the section it came out of.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.DecompressedBody.suggestedName
   */
  readonly suggestedName: string;
  /**
   * What the panel is called (`partName`).
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.DecompressedBody.partName
   */
  readonly partName: string;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.DecompressedBody.saveTitle */
  readonly saveTitle: string;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.DecompressedBody.openTitle */
  readonly openTitle: string;
}

/**
 * What the buffer `space` was compressed with — `LZMA`, `Tiano`, `Zlib` — read
 * off the node it is the body of: the innermost one, which is what the panel's
 * bytes came straight out of. `BIOS Guard` for a region a BIOS Guard update
 * assembles. Nothing for the file.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.compressionName
 * @upstream-differs over the rows the panel holds rather than the parsed image:
 * the node a buffer came out of is an ancestor of every row inside it, so it is
 * among them
 */
export function compressionName(
  space: readonly number[],
  roots: readonly CompressionHolder[]
): string | undefined {
  const last = space[space.length - 1];
  if (last === undefined) return undefined;
  const parent = space.slice(0, -1);
  // Several nodes can start where the section does — an AMD firmware entry is the first thing in
  // the Boot Firmware Volume that holds it — so the holder is the one that opens into this space,
  // not merely the first one found at its address.
  const find = (nodes: readonly CompressionHolder[]): CompressionHolder | undefined => {
    for (const node of nodes) {
      if (sameSpace(node.space, parent) && node.header[0] === last && opensIntoBuffer(node)) {
        return node;
      }
      const inside = find(node.children ?? []);
      if (inside !== undefined) return inside;
    }
    return undefined;
  };
  const holder = find(roots);
  if (holder === undefined) return undefined;
  // A BIOS Guard update's region is assembled from its blocks, not
  // decompressed, and its badge says what it is.
  if (holder.kind === "biosGuardUpdate") return "BIOS Guard";
  return holder.compression?.algorithm;
}

/**
 * Whether a row's body is a buffer of its own — what `decompressedBody` offers — rather than the
 * bytes of the space it lies in.
 *
 * @upstream-differs upstream asks `decompressedBody(for:)?.space`, which also needs the row
 * opened or openable; any row found at a buffer's own address is one or the other
 */
function opensIntoBuffer(node: CompressionHolder): boolean {
  return (
    node.kind === "section" ||
    node.kind === "biosGuardUpdate" ||
    (node.kind === "amdFirmwareEntry" && node.compression !== undefined)
  );
}

/** The fields `compressionName` reads off a row of the tree. */
export interface CompressionHolder {
  readonly kind: string;
  readonly header: readonly [number, number];
  readonly space: readonly number[];
  readonly compression?: { readonly algorithm: string } | undefined;
  readonly children?: readonly CompressionHolder[] | undefined;
}

/**
 * A compressed section offers everything it decompresses to — one that opened, and one
 * still closed that would: the row already says it is compressed, and the buffer is
 * decoded when it is read. A node inside a decoded buffer needs no second item: opening
 * or saving it is reading those bytes (`nodeOpenTitle`). Nothing else has anything
 * decompressed to offer — its bytes are the file's, and the dump already has those.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.decompressedBody
 */
export function decompressedBody(
  node: CompressedSectionNode,
  roots?: readonly PartNamedNode[]
): DecompressedBody | undefined {
  const children = node.children ?? [];
  const opened = children.some((child) => !sameSpace(child.space, node.space));
  const closed = node.compression?.decodes === true && node.isExpandable && children.length === 0;
  const holdsBuffer =
    node.kind === "section" ||
    node.kind === "biosGuardUpdate" ||
    (node.kind === "amdFirmwareEntry" && node.compression !== undefined);
  if (!holdsBuffer || !(opened || closed)) return undefined;
  // A BIOS Guard update holds a BIOS region, assembled from its blocks rather than
  // decompressed, and the items say which.
  if (node.kind === "biosGuardUpdate") {
    return {
      space: [...node.space, node.header[0]],
      layout: IMAGE_LAYOUT,
      suggestedName: "BIOS region.bin",
      partName: partName(node, true, roots),
      saveTitle: L("Save Assembled BIOS Region as…"),
      openTitle: L("Open Assembled BIOS Region"),
    };
  }
  // A saved file that came *out* of a section says so in its name. Without it the section
  // saved as a node and the same section's decompressed body land under one name —
  // `LZMA Section.bin` twice — and the two hold entirely different bytes. A node with no
  // name is already called `decompressed`, so it says it once. A panel says it with the
  // codec's badge on its pill, and its name is the section's. Both say `body` after the
  // section's name where it has a header.
  const base = Array.from(node.name.length === 0 ? "decompressed" : node.name)
    .map((character) => ("/:".includes(character) ? "_" : character))
    .join("");
  const marked =
    (node.name.length === 0 ? base : `${base} decompressed`) + (hasHeader(node) ? " body" : "");
  return {
    // The buffer this section opens to: its own space with the section's header offset on
    // the end.
    // @upstream Packages/UEFIImage/Sources/UEFIImage/ByteSpace.swift#ByteSpace.inside
    space: [...node.space, node.header[0]],
    // What a panel opened on it reads the bytes as: a run of sections out of a compressed
    // section, a stretch of flash out of the BIOS image the AMD PSP inflates.
    layout: node.kind === "section" ? DECOMPRESSED_BODY_LAYOUT : IMAGE_LAYOUT,
    suggestedName: `${marked}.bin`,
    partName: partName(node, true, roots),
    saveTitle: L("Save Decompressed Body as…"),
    openTitle: L("Open Decompressed Body"),
  };
}

/**
 * The variable in an Apple system-flags store whose data is a bzip2 stream
 * (`AppleOverrides`): it has no section to open, but its data unpacks to text the reader
 * wants as a file.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.isBZip2Variable
 */
export function isBZip2Variable(node: { readonly kind: string; readonly name: string }): boolean {
  return node.kind === "sysFEntry" && node.name === APPLE_OVERRIDES_VARIABLE;
}

/**
 * The descriptor's BIOS region — what a vendor's update file carries, and so the row it is
 * compared from (`uefiUpdateComparison`).
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.isBIOSRegion
 */
export function isBIOSRegion(node: {
  readonly kind: string;
  readonly subtype?: number | undefined;
  readonly space: readonly number[];
}): boolean {
  return node.kind === "region" && node.subtype === 0x01 && node.space.length === 0;
}

/**
 * What a double click on a node's row opens: the body a compressed section decompresses
 * to; the whole node, header and all, where it holds rows of its own — opened so, the
 * panel's tree is that node with its rows, a DMI store or a volume as the structure it is,
 * where its body alone read as rows with nothing over them; otherwise the node's body, and
 * the whole node where it has no body apart from itself (padding, free space, a node with a
 * header and nothing after it). The same choices the tree's menu offers, taken without
 * asking.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.Content
 */
export type NodeContent = "decompressedBody" | "body" | "node";

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.content */
export function contentOf(node: CompressedSectionNode & ZonedNode): NodeContent {
  if (decompressedBody(node) !== undefined) return "decompressedBody";
  if ((node.children ?? []).length > 0 || node.isExpandable) return "node";
  if (node.header[1] > node.header[0] && nodeOpenTitle(node, true) !== undefined) return "body";
  return "node";
}

/**
 * What a double click on a node opens: its code, where the node is an image whose bytes have a
 * stored analysis, and otherwise what it holds (`contentOf`).
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.OpenChoice
 */
export type OpenChoice = "code" | NodeContent;

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.openChoice */
export function openChoice(
  node: CompressedSectionNode & ZonedNode & CandidateNode,
  hasCode: boolean
): OpenChoice {
  if (hasCode && UEFICodeCandidates.isCandidate(node)) return "code";
  return contentOf(node);
}

/**
 * Whether the tree's menu offers the body-opening item. False for an analyzed image: **Open with
 * Code** holds the same bytes plus the code. `Save Body…` is a different question and is not
 * governed here.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.offersBodyOpen
 */
export function offersBodyOpen(node: ZonedNode & CandidateNode, hasCode: boolean): boolean {
  if (hasCode && UEFICodeCandidates.isCandidate(node)) return false;
  return nodeOpenTitle(node, true) !== undefined;
}

/**
 * What a Code panel opened on image `node` is called: the module the tree names, then the image's
 * format — `SecCore ▸ PE32`. Nothing where no file holds the node.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.codePartName
 */
export function codePartName(
  node: PartNamedNode & { readonly id: readonly number[] },
  roots: readonly PartNamedNode[],
  bytes: Uint8Array
): string | undefined {
  const module = moduleName(node.id, roots);
  if (module === undefined) return undefined;
  return `${module} ▸ ${imageFormatOf(node, bytes)}`;
}

/**
 * The image format as the section type says it, or as the bytes do for a file whose body is the
 * image.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.imageFormat
 */
export function imageFormatOf(
  node: { readonly kind?: string | undefined; readonly subtype?: number | undefined },
  bytes: Uint8Array
): string {
  return imageFormat(node) ?? (bytes[0] === 0x56 && bytes[1] === 0x5a ? "TE" : "PE32");
}

/**
 * What a fragment panel opened from `node` is called — the node, its body, what it
 * decompresses or unpacks to, its LENV block decoded: the node's name as the tree shows it,
 * and `body` after it for the body of a node that has a header, since the node and its body
 * are two different stretches of bytes. Nothing else: not the dump's name, which the panel's
 * link names, and not what was done to the bytes, which the codec's badge on the pill says.
 *
 * A section of a module's file is named after the module first, since `Raw` or `PE32 image`
 * alone is the same in every module: `SecCore ▸ PE32`, `AmdSpiRom ▸ Raw`. Its body is the
 * section the tree shows, an image type shortened to its format; the whole section, header
 * and all, says `with header`. That needs the tree's `roots` to find the file.
 *
 * `body` and `with header` are English in every language, as in a saved file's name: the
 * name is the file's, and a file's name is not translated.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.partName
 * @upstream-differs the language in force, as `displayName` has it, where upstream takes one;
 * the tree's roots where upstream takes the image
 */
export function partName(
  node: PartNamedNode,
  body = false,
  roots?: readonly PartNamedNode[]
): string {
  const shown = fileName(node) ?? displayName(node);
  const name = shown.length === 0 ? L("Node") : shown;
  if (node.kind === "section" && node.id !== undefined && roots !== undefined) {
    const module = moduleName(node.id, roots);
    if (module !== undefined) {
      const section = imageFormat(node) ?? name;
      return `${module} ▸ ${section}${body || !hasHeader(node) ? "" : " with header"}`;
    }
  }
  return body && hasHeader(node) ? `${name} body` : name;
}

/** What `partName` reads off a row of the tree — a wire node has it. */
export interface PartNamedNode {
  readonly id?: readonly number[] | undefined;
  readonly kind?: string | undefined;
  readonly subtype?: number | undefined;
  readonly name: string;
  readonly nameText?: NameText | undefined;
  readonly header: readonly [number, number];
  readonly children?: readonly unknown[] | undefined;
}

/**
 * The name of the FFS file at or above node `id`, as the tree shows it; nothing when there
 * is none or it has no name.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.moduleName
 */
export function moduleName(
  id: readonly number[],
  roots: readonly PartNamedNode[]
): string | undefined {
  // The chain from the top down to the node, so that the nearest file above it is the last
  // one on the way.
  let nodes: readonly PartNamedNode[] = roots;
  let nearest: PartNamedNode | undefined;
  for (const index of id) {
    const node = nodes[index];
    if (node === undefined) break;
    if (node.kind === "file") nearest = node;
    nodes = (node.children ?? []) as readonly PartNamedNode[];
  }
  if (nearest === undefined) return undefined;
  const name = fileName(nearest) ?? displayName(nearest);
  return name.length === 0 ? undefined : name;
}

/**
 * A file's name as the tree shows it ahead of its header's: the text of its Name section,
 * found inside a compressed section too. A PEIM whose Name section is compressed has none on
 * its header, and the parser names it by its type — `PEIM` — which every such module shares.
 * Nothing for a node that is not a file, or a file with no Name section.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.fileName
 */
function fileName(node: PartNamedNode): string | undefined {
  if (node.kind !== "file") return undefined;
  return ownName({ kind: "file", children: node.children as readonly OwnNameNode[] | undefined });
}

/**
 * An image section's format, `PE32`, `PIC`, `TE`; nothing for any other.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.imageFormat
 */
export function imageFormat(node: {
  readonly kind?: string | undefined;
  readonly subtype?: number | undefined;
}): string | undefined {
  if (node.kind !== "section") return undefined;
  switch (node.subtype) {
    case 0x10:
      return "PE32";
    case 0x11:
      return "PIC";
    case 0x12:
      return "TE";
    default:
      return undefined;
  }
}

/** Whether `node` has a header, so that its body is less than the node. */
const hasHeader = (node: { readonly header: readonly [number, number] }): boolean =>
  node.header[1] > node.header[0];

/**
 * A saved file's name: the dump it came out of, then what it is —
 * `bios_Inner decompressed.bin` — so files saved from two dumps do not land under one name.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen.saveName
 */
export function saveName(suggestedName: string, fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const stem = dot <= 0 ? fileName : fileName.slice(0, dot);
  return stem.length === 0 ? suggestedName : `${stem}_${suggestedName}`;
}

/**
 * A file name made out of a node's own name: the characters a path is built
 * from become underscores, so a section called `a/b:c` cannot arrive as a
 * directory nobody asked for.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.nodeOpen
 */
const fileNameOf = (name: string, fallback: string): string =>
  Array.from(name.length === 0 ? fallback : name)
    .map((character) => ("/:".includes(character) ? "_" : character))
    .join("");

/**
 * What opening a node — or its body alone — as a panel of its own means
 * (`Design/FRAGMENT_PANELS_PLAN.md`).
 *
 * Every node can be opened: a volume, a file, a section, and a node inside a
 * compressed section as much as one in the file. The way to study a part of an
 * image is often to read it as a file — its own offsets from zero, its own
 * search, its own tree — and the tree is where the reader is already pointing
 * at the part they mean.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen
 * @upstream-differs no `layout`: what a UEFI panel opened on the part should
 * read the bytes as is the tree's answer, and the tree is in the worker —
 * `askFirmwarePart` asks it at the moment the part is opened
 */
export interface NodeOpen {
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen.space */
  readonly space: readonly number[];
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen.range */
  readonly range: readonly [number, number];
  /**
   * The file bytes the part links back to: the node's own where they are the
   * file's, and the compressed section they came out of where they are not.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen.source
   */
  readonly source: readonly [number, number];
  /**
   * Where the bytes go back to through the rebuild planner, when the part is
   * something the image's structure can be laid out again around
   * (`Design/UEFI/UPDATE_IN_PARENT.md` §6).
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen.rebuild
   */
  readonly rebuild?: RebuildTarget | undefined;
  /**
   * What a saved file is called after: what it is.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen.suggestedName
   */
  readonly suggestedName: string;
  /**
   * What the panel is called (`partName`).
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen.partName
   */
  readonly partName: string;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.NodeOpen.menuTitle */
  readonly menuTitle: string;
}

/**
 * What the tree's menu calls opening `node`, or nothing where there is nothing
 * there to open: an empty range, or a body that is the whole node anyway.
 *
 * The title alone, for a menu built where the image is not at hand; `nodeOpen`
 * answers the rest.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.nodeOpenTitle
 */
export function nodeOpenTitle(node: ZonedNode, body: boolean, encoded = false): string | undefined {
  const whole = wholeRange(node);
  const range = body ? node.body : whole;
  if (range[1] <= range[0]) return undefined;
  if (body && range[0] === whole[0] && range[1] === whole[1]) return undefined;
  // A node whose bytes the file holds XOR-encoded — a LENV block, or an entry in one: the title
  // says that what opens is the bytes as stored, beside the item that opens them decoded.
  if (encoded && node.name.length > 0) {
    return body ? L("Open Encoded Body of “%1$@”", node.name) : L("Open Encoded “%1$@”", node.name);
  }
  // The name is poured in, never spelled into the key: a key built at run time
  // is a key no translator can find.
  // A node inside a compressed section is read from the buffer the section decoded to, and
  // its titles say so: there is no second item for "the bytes it decompressed to" — they
  // are what opening it opens.
  const decompressed = (node.space ?? []).length !== 0;
  if (node.name.length === 0) {
    if (decompressed) return body ? L("Open Decompressed Node Body") : L("Open Decompressed Node");
    return body ? L("Open Node Body") : L("Open Node");
  }
  if (decompressed) {
    return body
      ? L("Open Decompressed Body of “%1$@”", node.name)
      : L("Open Decompressed “%1$@”", node.name);
  }
  return body ? L("Open Body of “%1$@”", node.name) : L("Open “%1$@”", node.name);
}

/**
 * What the tree's menu calls saving `node` — or its body alone — to a file:
 * offered wherever opening it is, since it is the same bytes, and named `encoded` the same way.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.nodeSaveTitle
 */
export function nodeSaveTitle(node: ZonedNode, body: boolean, encoded = false): string | undefined {
  if (nodeOpenTitle(node, body) === undefined) return undefined;
  if (encoded && node.name.length > 0) {
    return body
      ? L("Save Encoded Body of “%1$@” as…", node.name)
      : L("Save Encoded “%1$@” as…", node.name);
  }
  const decompressed = (node.space ?? []).length !== 0;
  if (node.name.length === 0) {
    if (decompressed)
      return body ? L("Save Decompressed Node Body as…") : L("Save Decompressed Node as…");
    return body ? L("Save Node Body as…") : L("Save Node as…");
  }
  if (decompressed) {
    return body
      ? L("Save Decompressed Body of “%1$@” as…", node.name)
      : L("Save Decompressed “%1$@” as…", node.name);
  }
  return body ? L("Save Body of “%1$@” as…", node.name) : L("Save “%1$@” as…", node.name);
}

/**
 * What opening `node` would do, or nothing when there is nothing there to open:
 * an empty range, a body that is the whole node, or a part of a buffer whose
 * compressed section cannot be traced back to the file.
 *
 * `roots` is where that section is found, exactly as it is for a node's zones;
 * without them a node inside a buffer cannot be opened, because nothing can say
 * which bytes of the file it really is.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.nodeOpen
 */
export function nodeOpen(
  node: ZonedNode,
  body: boolean,
  roots?: readonly ZonedNode[]
): NodeOpen | undefined {
  const title = nodeOpenTitle(node, body);
  if (title === undefined) return undefined;
  const space = node.space ?? [];
  // Where it links back to: a node of the file is its own source, one in a
  // buffer is the compressed section holding it — and a section nothing can
  // find is a part with no way home, which upstream refuses to open at all.
  const range: readonly [number, number] = body ? [node.body[0], node.body[1]] : wholeRange(node);
  const source = space.length === 0 ? range : fileSourceOf(node, roots ?? []);
  if (source === undefined) return undefined;
  // Bytes of a decoded buffer say so in a saved file's name, so that a node and the node of
  // the same name in the file do not land as one file. A panel says so with the codec's badge
  // on its pill. `body` as a panel's name says it: only where there is a header the body is
  // less than the node.
  const decompressed = space.length === 0 ? "" : " decompressed";
  const suffix = body && hasHeader(node) ? " body" : "";
  // A whole node of the file is a structure the image can be laid out again
  // around; a body, or a slice of a buffer, is bytes going back where they
  // were, through the section they came out of.
  const own: RebuildTarget = { space, range: { start: range[0], end: range[1] } };
  const rebuild =
    space.length === 0 && !body ? (LAID_OUT_AGAIN.has(node.kind ?? "") ? own : undefined) : own;
  return {
    space,
    range,
    source,
    ...(rebuild === undefined ? {} : { rebuild }),
    // A picture or a sound saves as what it is, so the file opens in a viewer or a player.
    suggestedName: `${fileNameOf(node.name, "node")}${decompressed}${suffix}.${extensionOf(node)}`,
    partName: partName(node, body, roots),
    menuTitle: title,
  };
}

/** A picture's or a sound's own extension, and `bin` for everything else. */
function extensionOf(node: ZonedNode): string {
  if (node.kind === "sound") return "wav";
  if (node.kind !== "picture" || node.subtype === undefined) return "bin";
  const format = pictureFormatOf(node.subtype);
  return format === undefined ? "bin" : pictureFileExtension(format);
}

/**
 * The kinds a rebuild can lay the image out again around.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFIRebuild.swift#UEFIRebuild.target
 * @upstream-differs read off the node in hand rather than by looking for a node
 * of the image with that exact range: the node the reader asked about is that
 * node, and the tree here is the panel's wire copy
 */
const LAID_OUT_AGAIN = new Set(["volume", "file", "section"]);

/**
 * Where a node's bytes are held in the file: its own range, or — for a node
 * inside a compressed section — the outermost section's.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.fileSource
 */
export function fileSourceOf(
  node: ZonedNode,
  roots: readonly ZonedNode[]
): readonly [number, number] | undefined {
  const outermost = node.space?.[0];
  if (outermost === undefined) return wholeRange(node);
  const section = sectionAt(roots, outermost);
  return section === undefined ? undefined : wholeRange(section);
}

/**
 * Everything a node covers, header through tail.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFINode.swift#UEFINode.range
 */
const wholeRange = (node: ZonedNode): readonly [number, number] => [
  node.header[0],
  Math.max(node.header[0], node.header[1], node.body[1], node.tail[1]),
];

/** Two spaces are the same buffer when they are the same chain of sections. */
const sameSpace = (left: readonly number[], right: readonly number[]): boolean =>
  left.length === right.length && left.every((offset, index) => offset === right[index]);

/**
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.zones
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.zoneID
 * @upstream-differs the zone id is built inline from the node's path
 */
export function uefiZones(node: ZonedNode | undefined, roots?: readonly ZonedNode[]): ZoneMap {
  if (node === undefined) return { zones: [], focus: undefined };
  const outermost = node.space?.[0];
  if (outermost !== undefined) {
    const section = sectionAt(roots ?? [], outermost);
    if (section === undefined) return { zones: [], focus: undefined };
    const name = node.name === "" ? "Compressed" : node.name;
    return zonesOf(section, L("%1$@ (in %2$@)", name, section.name));
  }
  return zonesOf(node, node.name);
}

/**
 * The zones of the node in focus with a range added and put in focus — a region
 * an Insyde map names, picked in the detail: the reader sees where it lies
 * without the tree moving off the map. The range's id is no node's path, so
 * picking it in the dump leads nowhere.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.zones
 */
export function uefiZonesOutlining(
  range: { readonly start: number; readonly end: number },
  name: string,
  focused: ZoneMap
): ZoneMap {
  const outline = {
    id: `range:${range.start}-${range.end}`,
    name,
    start: range.start,
    end: range.end,
  };
  return {
    zones: [...focused.zones.filter((zone) => zone.id !== outline.id), outline],
    focus: outline.id,
  };
}

/**
 * The file-space node whose header starts at `offset` — the compressed section a
 * space names, found the way upstream finds it: down the chain of nodes covering
 * that byte of the file, and only one of the file's own.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.zones
 */
function sectionAt(roots: readonly ZonedNode[], offset: number): ZonedNode | undefined {
  let nodes = roots;
  let innermost: ZonedNode | undefined;
  for (;;) {
    const found = nodes.find((one) => {
      if ((one.space?.length ?? 0) !== 0) return false;
      const end = Math.max(one.header[1], one.body[1], one.tail[1]);
      return offset >= one.header[0] && offset < end;
    });
    if (found === undefined) break;
    innermost = found;
    nodes = found.children ?? [];
  }
  return innermost?.header[0] === offset ? innermost : undefined;
}

function zonesOf(node: ZonedNode, name: string): ZoneMap {
  // The node's path, `1.2.0` — the same key the tree's rows use, and stable
  // across a re-parse of the same image.
  const id = node.id.join(".");
  const whole = {
    id,
    name,
    start: node.header[0],
    end: Math.max(node.header[1], node.body[1], node.tail[1]),
  };

  // A node with no header of its own — padding, free space, data nobody claimed
  // — is all body, and a node with no body has none to draw. Either way the
  // body's zone would be the node's own drawn twice.
  const hasHeader = node.header[1] > node.header[0];
  const hasBody = node.body[1] > node.body[0];
  if (!hasHeader || !hasBody) return { zones: [whole], focus: whole.id };

  const body = {
    id: `${id}${PART_SEPARATOR}body`,
    name: node.name.length === 0 ? L("Body") : `${node.name} body`,
    start: node.body[0],
    end: node.body[1],
  };
  // Outermost first, the order the dump draws. The body is the focus: it is
  // what the node holds, and what is in front of it is the header.
  return { zones: [whole, body], focus: body.id };
}

/**
 * The trip back: the user picked a zone in the dump and the panel has to expand
 * to the node it came from. Undefined for an id this tool did not make.
 *
 * A part's zone leads to the same node as the whole of it — the reader picked
 * "MyDriver body" in the dump and the row they want is MyDriver.
 *
 * The path is digits and dots, so the `#` separator can never be confused with
 * anything in one; a field that is not a number is a refusal rather than a zero,
 * which is what keeps an id from anywhere else out of the tree.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIPresenter.swift#UEFIPresenter.nodeID
 */
export function nodeIDOfZone(id: string): readonly number[] | undefined {
  // `split` on a string that does not contain the separator answers one empty
  // field, which the emptiness guard below turns into a refusal — the same as
  // upstream's `split(omittingEmptySubsequences: false)[0]`.
  const path = id.split(PART_SEPARATOR)[0] ?? "";
  if (path.length === 0) return undefined;
  const fields = path.split(".");
  // `Number` alone would read `1e3` and `0x10` as numbers, where Swift's
  // `Int(_:)` reads only an optionally signed run of digits; a field it refuses
  // is a refusal for the whole id.
  const numbers = fields.filter((field) => /^[+-]?\d+$/.test(field)).map(Number);
  if (numbers.length !== fields.length) return undefined;
  return numbers;
}
