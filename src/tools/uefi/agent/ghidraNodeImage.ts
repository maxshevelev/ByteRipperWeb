import { AgentToolError } from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { CatalogComposition } from "@/core/codeAnalysis/catalog";
import { GhidraModuleImage, TEImageSignature } from "@/core/codeAnalysis/ghidraModuleImage";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { withEnglish } from "@/core/localization/localization";
import { decodeUtf8 } from "@/core/text/utf";
import type { UEFINode } from "@/firmware/uefi/uefiNode";
import { nodeBytes } from "@/tools/uefi/agent/uefiAgentNodeData";
import { nodeLabel } from "@/tools/uefi/agent/uefiAgentQueries";
import { type AgentTree, nodeAtPath } from "@/tools/uefi/agent/uefiAgentTree";
import { UEFICatalogWalk } from "@/tools/uefi/uefiCatalogWalk";
import { openEverythingUnder } from "@/tools/uefi/uefiContentSearch";
import { ownName } from "@/tools/uefi/uefiTreeDisplay";

/**
 * The dump's half of `ghidra_create` by a node, where the tree is: the node's image bytes, the name
 * its module gets, and — when the server keeps a catalogue — the dump's SHA-256 and its
 * composition by the shared walk. What it answers goes to the main process, which sends it.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraNodeOpen.swift#GhidraNodeOpen.image
 * @upstream-differs the tree's half alone: the document is the page's, the create the main
 * process's, and the tree the firmware worker's
 */
export interface GhidraNodeImage {
  /** The node's body, the module's bytes. */
  readonly image: Uint8Array;
  /** The module's name: an EC image's version string, or the file it is in. */
  readonly name: string;
  /** The dump as the catalogue reads it; nothing when not asked, or when it cannot be read whole. */
  readonly reading?: GhidraDumpReading | undefined;
}

/** A dump's SHA-256 and its composition, as the main process is handed them. */
export interface GhidraDumpReading {
  /** The SHA-256 of the whole document as read, lowercase hex. */
  readonly dump: string;
  /** The composition as `JSONEncoder` writes it: the body of `catalog/composition`. */
  readonly composition: Json;
}

/**
 * The node's image, its module's name and, with `origin`, the dump's reading. The image and the
 * reading's hash are read in the first turn, before anything waits; `current` says the tree's
 * version once the opening has run, and a tree changed meanwhile gives no reading.
 */
export async function ghidraNodeImage(
  tree: AgentTree,
  node: string,
  origin: boolean,
  contentVersion: number,
  current: () => number = () => contentVersion
): Promise<GhidraNodeImage> {
  const found = nodeBytes(tree, node, "body");
  const bytes = found.reader.bytes(found.range);
  if (bytes === undefined || bytes.length !== found.range.end - found.range.start) {
    throw new AgentToolError(`The bytes of node ${node} could not be read.`);
  }
  // A copy of its own: it leaves the worker, and the tree's buffer stays the tree's.
  const image = bytes.slice();
  if (!TEImageSignature.isImage(image)) {
    throw new AgentToolError(
      `Node ${node} is not a PE32 or TE image, nor an EC firmware image: \`uefi_find\` with ` +
        'name "PE32 image" or "TE image" lists those.'
    );
  }
  const named = nameOf(tree, found.node, image);
  const reading = origin
    ? await GhidraCatalogReading.reading(tree, contentVersion, current)
    : undefined;
  return { image, name: named, reading };
}

/** The module's name: an EC image's version string, or the file it is in. */
function nameOf(tree: AgentTree, node: UEFINode, image: Uint8Array): string {
  // An EC image is named by its version string: the node it sits in is a region or padding, not a
  // file.
  const ec = GhidraModuleImage.ecModuleName(image);
  if (ec !== undefined) return ec;
  const above: UEFINode[] = [];
  const path = [...node.id];
  while (path.length > 1) {
    path.pop();
    const one = nodeAtPath(tree, path);
    if (one === undefined) break;
    above.push(one);
  }
  return GhidraNodeName.moduleName(node, above, tree);
}

export const GhidraNodeName = {
  /**
   * The name a module gets: its FFS file's, read through every section the image sits in — a
   * compressed one included, whose name is the kind of section and not the module's (FatPei came
   * out as `LZMA-section`). The node's label when no file holds it. `above` is nearest first.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraNodeOpen.swift#GhidraNodeOpen.moduleName
   */
  moduleName(node: UEFINode, above: readonly UEFINode[], tree?: AgentTree): string {
    const file = above.find((one) => one.kind === "file");
    const named =
      file === undefined
        ? undefined
        : (ownName(file) ?? (file.name === "" ? undefined : file.name));
    let label = named;
    if (label === undefined) {
      const text = nodeLabel(node, tree);
      label = text.split(" in ").at(-1) ?? text;
    }
    const name = Array.from(label, (one) => (/^[A-Za-z0-9._-]$/u.test(one) ? one : "-")).join("");
    return name === "" ? "module" : name;
  },
};

/**
 * The dump's reading for the catalogue: the SHA-256 of the whole document as read and its
 * composition by the shared walk (`UEFICatalogWalk`), the tree opened first as the content search
 * opens it — every branch but the ME region's. One reading per document while its content stays
 * the same.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraCatalogOrigin.swift#GhidraCatalogOrigin
 * @upstream-differs the worker's half: the reading, kept in the worker that holds the tree; the
 * origin made of it (`GhidraCatalogOrigin.origin`) is the main process's
 */
export const GhidraCatalogReading = {
  /**
   * The largest document hashed whole: a firmware dump is far smaller.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraCatalogOrigin.swift#GhidraCatalogOrigin.largest
   */
  largest: 512 * 1024 * 1024,

  /**
   * The reading of the worker's one document, by the content version it was read at.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraCatalogOrigin.swift#GhidraCatalogOrigin.readings
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraCatalogOrigin.swift#GhidraCatalogOrigin.Reading
   */
  kept: undefined as { readonly version: number; readonly reading: GhidraDumpReading } | undefined,

  /**
   * The dump's reading; nothing when it cannot be read whole, and the create then records no
   * source. `current` is the tree's version as it is now: the opening is waited for, and a tree
   * changed meanwhile — or an opening that failed — gives no reading and keeps none, so a tree
   * half opened is never walked.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraCatalogOrigin.swift#GhidraCatalogOrigin.reading
   * @upstream-differs the bytes hashed, the opening and the walk are of one version of the tree,
   * which the worker counts: upstream's opening cannot fail, the web's can (a branch that does not
   * read), and then nothing is walked
   */
  async reading(
    tree: AgentTree,
    version: number,
    current: () => number = () => version
  ): Promise<GhidraDumpReading | undefined> {
    const kept = GhidraCatalogReading.kept;
    if (kept !== undefined && kept.version === version) return kept.reading;
    if (tree.size > GhidraCatalogReading.largest) return undefined;
    const bytes = tree.reader.bytes({ start: 0, end: tree.size });
    if (bytes === undefined || bytes.length !== tree.size) return undefined;
    const dump = SHA256Digest.of(bytes);
    try {
      // The names the opening gives its nodes are the English ones an agent reads.
      await withEnglish(() => openEverythingUnder(undefined, tree));
    } catch {
      return undefined;
    }
    if (current() !== version) return undefined;
    const readers = tree.spaceReaders;
    const result = withEnglish(() =>
      UEFICatalogWalk.walk(dump, tree.image(), (node) =>
        readers.readerFor(node.space)?.bytes(node.body)
      )
    );
    const reading: GhidraDumpReading = {
      dump: dump.hex,
      composition: JSON.parse(decodeUtf8(CatalogComposition.encoded(result.composition))) as Json,
    };
    GhidraCatalogReading.kept = { version, reading };
    return reading;
  },
};
