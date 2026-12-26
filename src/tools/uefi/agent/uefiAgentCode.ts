import type { Json } from "@/core/agent/json";
import { nodeIdText } from "@/firmware/uefi/uefiNode";
import { dependencyAnswer } from "@/tools/uefi/agent/uefiAgentQueries";
import { type AgentTree, nodeAtPath, openEverything } from "@/tools/uefi/agent/uefiAgentTree";
import { type CodeScanIndex, nodeIDOf, UEFICodeScan } from "@/tools/uefi/uefiCodeScan";

/**
 * One image node of a dump whose bytes are a module the store has an analysis of, as `code_modules`
 * lists it: what the tree alone says of it. The page puts the analysis beside it.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modules
 * @upstream-differs what the tree says of a row, read where the tree is; the page holds the index,
 * names the dependency expression's GUIDs (`namedDependencies`) and names the node, as the panel
 * does, from the tree it holds
 */
export interface CodeModuleNode {
  /** The image node's id text. */
  readonly node: string;
  /** The module's digest, in hex: the index's key. */
  readonly digest: string;
  /**
   * The FFS file's dependency expression, as `dependencyAnswer` gives it: null where the file has
   * none, and nothing where no file holds the image.
   */
  readonly depex?: Json;
  /** Whether the node is in decompressed bytes. */
  readonly inCompressed: boolean;
}

/**
 * The image nodes of the whole tree — every branch opened, compressed ones too — whose bytes are a
 * module of `modules` (each a digest's hex and its module's size), in tree order.
 *
 * A module is wherever its bytes are, and the tree reads lazily: what is opened stays open for the
 * panel, and the bytes' hash decides which node is which module.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modules
 * @upstream-differs the index's digests and sizes come with the question, as the panel's code scan
 * is asked them
 */
export function codeModuleNodes(
  tree: AgentTree,
  modules: readonly (readonly [digest: string, size: number])[]
): CodeModuleNode[] {
  if (modules.length === 0) return [];
  openEverything(tree);
  const digests = new Set(modules.map(([digest]) => digest));
  const index: CodeScanIndex<string> = {
    isEmpty: false,
    analyzedSizes: new Set(modules.map(([, size]) => size)),
    newest: (digest) => (digests.has(digest) ? digest : undefined),
  };
  const readers = tree.spaceReaders;
  const found = UEFICodeScan.scan(tree.image(), index, {
    bytesOf: (node) => readers.readerFor(node.space)?.bytes(node.body),
  });
  const ids = [...found.keys()]
    .map((text) => nodeIDOf(text) ?? [])
    .sort((a, b) => {
      for (let at = 0; at < Math.min(a.length, b.length); at++) {
        const step = (a[at] ?? 0) - (b[at] ?? 0);
        if (step !== 0) return step;
      }
      return a.length - b.length;
    });
  const rows: CodeModuleNode[] = [];
  for (const id of ids) {
    const text = nodeIdText(id);
    const digest = found.get(text);
    const node = nodeAtPath(tree, id);
    if (digest === undefined || node === undefined) continue;
    // The dependency expression is the FFS file's, beside the image: read from the dump for every
    // module, reviewed or not.
    // @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeMarks.swift#UEFITreeMarks.moduleFile
    let file: ReturnType<typeof nodeAtPath>;
    for (let length = id.length - 1; length > 0 && file === undefined; length--) {
      const above = nodeAtPath(tree, id.slice(0, length));
      if (above?.kind === "file") file = above;
    }
    rows.push({
      node: text,
      digest,
      ...(file === undefined ? {} : { depex: dependencyAnswer(tree, file) ?? null }),
      inCompressed: (node.space?.length ?? 0) > 0,
    });
  }
  return rows;
}
