import { type FindEncoding, fromWire, previewJson, type WirePattern } from "@/core/agent/agentFind";
import type { Json } from "@/core/agent/json";
import { bareHexNumber, hexNumber } from "@/core/hexText/hexText";
import type { ByteStorage, Bytes } from "@/core/storage/byteStorage";
import type { ImageReader } from "@/firmware/imageReader";
import { nodeIdText, ROOT_ID } from "@/firmware/uefi/uefiNode";
import { nodeLabel, nodeSummary } from "@/tools/uefi/agent/uefiAgentQueries";
import { isSecret } from "@/tools/uefi/agent/uefiAgentRegions";
import { type AgentTree, nodeAtPath, parseNodeId } from "@/tools/uefi/agent/uefiAgentTree";
import {
  type ContentMatch,
  matchFileRange,
  runContentSearch,
} from "@/tools/uefi/uefiContentSearch";

/**
 * `find_bytes` with a node: the tree's Contents search, run where the tree is.
 *
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.find
 * @upstream-differs the tree is in the worker, so the search runs there
 */

/**
 * A buffer the tree holds as the storage the search engine reads.
 *
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#ReaderStorage
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#ReaderStorage.reader
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#ReaderStorage.size
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#ReaderStorage.read
 */
export class ReaderStorage implements ByteStorage {
  private readonly reader: ImageReader;

  constructor(reader: ImageReader) {
    this.reader = reader;
  }

  get size(): number {
    return this.reader.count;
  }

  async read(at: number, length: number): Promise<Bytes> {
    return this.peek(at, length) ?? new Uint8Array(0);
  }

  peek(at: number, length: number): Bytes | undefined {
    if (at >= this.size || length <= 0) return new Uint8Array(0);
    const bytes = this.reader.bytes({ start: at, end: Math.min(this.size, at + length) });
    return bytes === undefined ? undefined : bytes.slice();
  }

  async prefetch(): Promise<void> {}
}

export interface FindInNodeParams {
  readonly node: string;
  readonly patterns: readonly WirePattern[];
  readonly overlapping: boolean;
  readonly context: number;
  readonly first: number;
  readonly limit: number;
}

/**
 * `find_bytes` with `node`: what the UEFI tree holds at and under it, decompressed and decoded
 * (`runContentSearch`, the UEFI panel's Contents search), each match placed at its node and in its
 * volume.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.inTree
 * @upstream-differs runs in the worker that holds the tree, so the envelope and the page are made
 * there and handed back to the tool
 */
export async function findInNode(
  tree: AgentTree,
  params: FindInNodeParams,
  generation: number
): Promise<Json> {
  const start = params.node === "root" ? ROOT_ID : parseNodeId(params.node);
  const wanted = params.patterns.map(fromWire);
  const result = await runContentSearch(
    wanted.map((one) => one.pattern),
    start,
    tree,
    {
      generation,
      overlapping: params.overlapping,
      keep: params.first + params.limit,
      padding: params.context,
    }
  );
  const envelope: { [key: string]: Json } = {
    total: result.total,
    searched: hexNumber(result.searchedBytes),
    buffers: result.buffers,
  };
  const top = start.length === 0 ? undefined : nodeAtPath(tree, start);
  envelope.node = top === undefined ? "root" : nodeSummary(tree, top);
  if (result.unreadSections.length > 0) envelope.unread = result.unreadSections.map(nodeIdText);
  if (result.matches.length < Math.min(result.total, params.first + params.limit)) {
    envelope.note =
      "Too many matches to place them all in tree order; these are the first " +
      `${result.matches.length}. Search from a deeper \`node\` to narrow it.`;
  }
  const items: Json[] = result.matches
    .slice(params.first, params.first + params.limit)
    .map((match) => {
      const encoding: FindEncoding = wanted[match.pattern]?.encoding ?? "hex";
      const members = contentMatchEntry(match, encoding, tree);
      if (params.context <= 0) return members;
      // An area the flash map names for a secret gives its matches but not the bytes around them.
      const node = match.node === undefined ? undefined : nodeAtPath(tree, match.node);
      if (node !== undefined && isSecret(node, tree)) return { ...members, redacted: true };
      return {
        ...members,
        preview: previewJson(match.excerpt, encoding, match.excerptMatch.start),
      };
    });
  return { envelope, total: result.total, items };
}

/**
 * One match as an agent reads it: `node` (as `uefi_tree` gives it), `node_offset` from its first
 * byte and `body_offset` from its body's, when it lies there, `volume` and
 * `volume_offset`, `start`/`end` in the file — or `in_compressed`, `buffer_start`/`buffer_end` and
 * the `section` whose decompressed bytes hold it — and `decoded` for a LENV block decoded.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentContentSearch.swift#UEFIAgentContentSearch.entry
 */
export function contentMatchEntry(
  match: ContentMatch,
  encoding: FindEncoding,
  tree: AgentTree
): { [key: string]: Json } {
  const members: { [key: string]: Json } = { encoding };
  const node = match.node === undefined ? undefined : nodeAtPath(tree, match.node);
  if (node !== undefined) members.node = nodeSummary(tree, node);
  if (match.nodeOffset !== undefined) members.node_offset = hexNumber(match.nodeOffset);
  if (match.bodyOffset !== undefined) members.body_offset = hexNumber(match.bodyOffset);
  const volume = match.volume === undefined ? undefined : nodeAtPath(tree, match.volume);
  if (volume !== undefined) {
    members.volume = { id: nodeIdText(volume.id), label: nodeLabel(volume, tree) };
  }
  if (match.volumeOffset !== undefined) members.volume_offset = hexNumber(match.volumeOffset);
  const range = matchFileRange(match);
  if (range !== undefined) {
    members.start = hexNumber(range.start);
    members.end = hexNumber(range.end);
  } else {
    members.in_compressed = true;
    members.buffer_start = hexNumber(match.range.start);
    members.buffer_end = hexNumber(match.range.end);
  }
  if (match.section !== undefined) members.section = nodeIdText(match.section);
  if (match.decodedXORKey !== undefined) {
    members.decoded = `XOR ${bareHexNumber(match.decodedXORKey, { digits: 2 })}`;
  }
  return members;
}

/**
 * How much of each match `find_bytes` answers: all of it, the row that says where and no more, or
 * only how many there are.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentContentSearch.swift#UEFIAgentContentSearch.shows
 */
export const FIND_SHOWS = ["full", "compact", "count"] as const;

/**
 * The schema's words for `show`, the same in every host.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentContentSearch.swift#UEFIAgentContentSearch.showHelp
 */
export const FIND_SHOW_HELP =
  'What to answer: "full" rows; "compact" rows, only where each match is; ' +
  '"count", `total` alone. Default "full".';

/**
 * `compact`: a match as the place to read it. The node by its id and the offsets in it; a match no
 * node holds keeps its address. The encoding only when more than one was searched.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentContentSearch.swift#UEFIAgentContentSearch.compact
 */
export function compactMatch(item: Json, keepingEncoding: boolean): Json {
  if (typeof item !== "object" || item === null || Array.isArray(item)) return item;
  const row: { [key: string]: Json } = {};
  const node = item.node;
  const id =
    typeof node === "object" && node !== null && !Array.isArray(node) ? node.id : undefined;
  if (id !== undefined && item.node_offset !== undefined) {
    row.node = id;
    row.node_offset = item.node_offset;
    if (item.body_offset !== undefined) row.body_offset = item.body_offset;
  } else {
    for (const key of ["start", "section", "buffer_start"]) {
      const value = item[key];
      if (value !== undefined) row[key] = value;
    }
  }
  if (keepingEncoding && item.encoding !== undefined) row.encoding = item.encoding;
  return row;
}
