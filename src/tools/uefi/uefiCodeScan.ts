import type { UEFIImage } from "@/firmware/uefi/uefiImage";
import type { UEFINode } from "@/firmware/uefi/uefiNode";
import { type NodeID, nodeIdText } from "@/firmware/uefi/uefiNode";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";

/**
 * What the scan asks of an index: whether it holds anything, the body lengths an analysis was made
 * from, and the newest analysis of a module by its digest's hex. `CodeAnalysisIndex` is one; the
 * worker, which is handed only the modules' digests and sizes, makes another.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex
 * @upstream-differs the part of the index the scan reads, so the scan runs where the bytes are
 */
export interface CodeScanIndex<Found> {
  readonly isEmpty: boolean;
  readonly analyzedSizes: ReadonlySet<number>;
  newest(digest: string): Found | undefined;
}

/**
 * The image nodes whose own bytes have a usable analysis in the store.
 *
 * The bytes are supplied by the caller, so the scan does not know whether a node is in the file or
 * in a decompressed buffer; the worker passes a reader for the node's space, and a test passes the
 * bytes directly. A body whose length no analysis was made from is rejected before it is read or
 * hashed.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeScan.swift#UEFICodeScan
 */
export const UEFICodeScan = {
  /**
   * The paths analyses name in their `source.node`, once each.
   *
   * They are hints, not proof: the path is used to open the branch a module lives in, and the
   * body's SHA-256 still decides whether the analysis is about the node now there. A path that does
   * not parse, or the root, is left out. With `document`, only analyses made from that document are
   * named: a path is relative to the image it was read from, and the store holds analyses of other
   * dumps too.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeScan.swift#UEFICodeScan.sourceNodeIDs
   */
  sourceNodeIDs(
    index: {
      readonly manifests: readonly {
        readonly source: {
          readonly document?: string | undefined;
          readonly node?: string | undefined;
        };
      }[];
    },
    document?: string
  ): NodeID[] {
    const seen = new Set<string>();
    const ids: NodeID[] = [];
    for (const manifest of index.manifests) {
      if (document !== undefined && manifest.source.document !== document) continue;
      const text = manifest.source.node;
      const id = text === undefined ? undefined : nodeIDOf(text);
      if (id === undefined || id.length === 0) continue;
      const key = nodeIdText(id);
      if (seen.has(key)) continue;
      seen.add(key);
      ids.push(id);
    }
    return ids;
  },

  /**
   * The nodes found, by their id's text, with what the index answered for each.
   *
   * - `only`: the nodes to examine, by their id's text; undefined for every materialized node.
   * - `bytesOf`: the node's body, or undefined when its space cannot be read.
   * - `hashed`: told of each body read and hashed — how a caller sees the prefilter at work.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeScan.swift#UEFICodeScan.scan
   * @upstream-differs no cancellation of its own: the worker hands it a turn's worth of nodes at a
   * time and stops between turns
   */
  scan<Found>(
    image: UEFIImage,
    index: CodeScanIndex<Found>,
    options: {
      readonly only?: ReadonlySet<string> | undefined;
      readonly bytesOf: (node: UEFINode) => Uint8Array | undefined;
      readonly hashed?: ((node: UEFINode) => void) | undefined;
    }
  ): Map<string, Found> {
    const found = new Map<string, Found>();
    if (index.isEmpty) return found;
    const candidates = image.allNodes.filter((node) => {
      if (options.only !== undefined && !options.only.has(nodeIdText(node.id))) return false;
      if (!UEFICodeCandidates.isCandidate(node)) return false;
      // An EC image's module is shorter than its node: its extent is read from the bytes.
      return (
        UEFICodeCandidates.isECImage(node) ||
        index.analyzedSizes.has(node.body.end - node.body.start)
      );
    });
    for (const node of candidates) {
      const data = options.bytesOf(node);
      if (data === undefined || data.length !== node.body.end - node.body.start) continue;
      if (!UEFICodeCandidates.isImageData(data)) continue;
      options.hashed?.(node);
      const module = UEFICodeCandidates.module(data);
      if (module === undefined) continue;
      const manifest = index.newest(module.digest);
      if (manifest === undefined) continue;
      found.set(nodeIdText(node.id), manifest);
    }
    return found;
  },
};

/**
 * A node id from its text: `"root"` for the root, dot-separated indices otherwise; nothing for any
 * other text.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeScan.swift#UEFICodeScan.sourceNodeIDs
 * @upstream-differs upstream's failable `NodeID(_ description:)`, which the web's `NodeID` — a
 * plain array — has no constructor for
 */
export function nodeIDOf(text: string): NodeID | undefined {
  if (text === "root") return [];
  const parts = text.split(".");
  if (parts.some((part) => !/^[0-9]+$/.test(part))) return undefined;
  return parts.map(Number);
}
