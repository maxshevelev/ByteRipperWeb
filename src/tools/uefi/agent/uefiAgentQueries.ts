import { type AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import { AgentPage } from "@/core/agent/agentPage";
import { AgentToolError } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { bareHexNumber, hexExtent, hexNumber } from "@/core/hexText/hexText";
import { withEnglish } from "@/core/localization/localization";
import { isFileSpace } from "@/firmware/uefi/byteSpace";
import {
  DependencyExpression,
  dependencyKind,
  dependencyKindTitle,
  dependencyProblemText,
  operationGuid,
  operationName,
} from "@/firmware/uefi/dependencyExpression";
import { type EFIGUID, guidEquals, guidFromText, guidText } from "@/firmware/uefi/efiGuid";
import {
  type NodeID,
  nodeFileRange,
  nodeIdText,
  nodeRange,
  type UEFINode,
} from "@/firmware/uefi/uefiNode";
import { isProblemField, type NodeDetail } from "@/tools/toolDetail";
import {
  type AgentTree,
  allNodes,
  expanded,
  nodeAtPath,
  openEverything,
  parseNodeId,
  reachable,
  unknownNode,
} from "@/tools/uefi/agent/uefiAgentTree";
import { readsLenovoDMI, storedXORKey } from "@/tools/uefi/uefiLenovoDMIDetail";
import {
  type DisplayNode,
  ownName,
  subtypeText,
  summary,
  typeText,
} from "@/tools/uefi/uefiTreeDisplay";

/**
 * What the UEFI Structure answers an agent from the bytes alone, with its panel open or not: the
 * tree, one node in full, a search, and what holds an address.
 *
 * Every answer is read off the pane's one shared tree — the tree the panel draws — so a question
 * asked with the panel closed opens the same branches the panel will find open, and costs it nothing.
 *
 * Plain functions of a tree and the arguments: they run where the tree is, in the firmware worker,
 * and answer in English (`withEnglish`).
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries
 */

/** The questions the worker answers about the tree, by tool name. */
export type UefiAgentQueryName = "uefi_tree" | "uefi_node" | "uefi_find" | "uefi_at";

/** What a question knows besides the tree and the arguments. */
export interface UefiAgentContext {
  /** The content's version, which a page's cursor is bound to. */
  readonly contentVersion: number;
}

/**
 * A node as a row of an answer.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.summary
 */
export function nodeSummary(tree: AgentTree, node: UEFINode): { [key: string]: Json } {
  const entry: { [key: string]: Json } = {
    id: nodeIdText(node.id),
    type: typeText(node),
    name: ownName(node) ?? node.name,
    label: nodeLabel(node, tree),
  };
  const subtype = subtypeText(node);
  if (subtype !== "") entry.subtype = subtype;
  if (node.guid !== undefined) entry.guid = guidText(node.guid);
  const range = nodeFileRange(node);
  if (range !== undefined) {
    entry.start = hexNumber(range.start);
    entry.end = hexNumber(range.end);
  } else {
    entry.in_compressed = true;
    const own = nodeRange(node);
    entry.size = hexNumber(own.end - own.start);
  }
  if (node.isExpandable && node.children.length === 0) entry.children = "unread";
  else if (node.children.length > 0) entry.children = node.children.length;
  if (node.isErased) entry.erased = true;
  const key = storedXORKey(node, parentOf(tree, node), tree.reader);
  if (key !== undefined) entry.encoded = `XOR ${bareHexNumber(key, { digits: 2 })}`;
  const outer = enclosingCompression(tree, node);
  const algorithm = node.compression?.algorithm ?? outer?.algorithm;
  if (algorithm !== undefined) entry.compressed = algorithm;
  if (outer !== undefined) entry.compressed_in = nodeIdText(outer.section);
  return entry;
}

const parentOf = (tree: AgentTree, node: UEFINode): UEFINode | undefined =>
  node.id.length < 2 ? undefined : nodeAtPath(tree, node.id.slice(0, -1));

/**
 * The innermost compressed section `node` was decompressed out of — the node to open with
 * `part: "decompressed"` — and its algorithm; nothing for a node whose bytes are the file's. A
 * compressed section inside another has one too: its own `compressed` says how its body is
 * held, this says what it is in.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.enclosingCompression
 */
export function enclosingCompression(
  tree: AgentTree,
  node: UEFINode
): { readonly algorithm: string; readonly section: NodeID } | undefined {
  if (isFileSpace(node.space)) return undefined;
  const path = [...node.id];
  while (path.length > 0) {
    path.pop();
    const above = path.length === 0 ? undefined : nodeAtPath(tree, path);
    if (above?.compression !== undefined) {
      return { algorithm: above.compression.algorithm, section: above.id };
    }
  }
  return undefined;
}

/**
 * What to call a node to the person: its name as the panel's Name column shows it — and, where
 * that name says only what kind of thing it is (Padding, Unused, Raw…), where it is: its addresses,
 * or for one inside a compressed section the named node it is in. Never the id, which means
 * nothing on screen.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.label
 */
export function nodeLabel(node: UEFINode, tree: AgentTree | undefined): string {
  const name = ownName(node) ?? node.name;
  if (!isPlaceholder(name, node)) return name;
  const range = nodeFileRange(node);
  if (range !== undefined) return `${name}, ${hexExtent(range.start, range.end)}`;
  // In a buffer: the nearest node above with a name of its own.
  if (tree !== undefined) {
    const path = [...node.id];
    while (path.length > 1) {
      path.pop();
      const above = nodeAtPath(tree, path);
      if (above === undefined) break;
      const aboveName = ownName(above) ?? above.name;
      if (!isPlaceholder(aboveName, above)) return `${name} in ${aboveName}`;
    }
  }
  return name;
}

/**
 * Names that say what a node is rather than which one.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.placeholderNames
 */
const PLACEHOLDER_NAMES: ReadonlySet<string> = new Set([
  "unused",
  "unknown",
  "padding",
  "empty padding",
  "free space",
  "non-uefi data",
  "raw",
]);

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.isPlaceholder */
function isPlaceholder(name: string, node: UEFINode): boolean {
  const lowered = name.toLowerCase();
  return (
    PLACEHOLDER_NAMES.has(lowered) ||
    lowered === typeText(node).toLowerCase() ||
    lowered === subtypeText(node).toLowerCase()
  );
}

/** The names from the top of the tree down to `id`. @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.path */
export function pathNames(tree: AgentTree, id: NodeID): string[] {
  const names: string[] = [];
  for (let length = 1; length <= Math.max(1, id.length); length++) {
    const node = nodeAtPath(tree, id.slice(0, length));
    if (node !== undefined) names.push(ownName(node) ?? node.name);
  }
  return names;
}

// MARK: - uefi_tree

export const UEFI_TREE = {
  name: "uefi_tree",
  title: "UEFI tree",
  description:
    "The structure of a firmware image as the UEFI Structure panel shows it: regions, volumes, " +
    "files, sections, NVRAM stores and the rest. Without `node`, the top of the tree and a one-line " +
    "summary of the image; with it, that node and its children. `depth` (1–3) goes further down. " +
    "Each node: `id` (pass it back as `node`), type, subtype, name, GUID, its bytes (`start`, `end`, " +
    "or `in_compressed: true` when it lives inside a decompressed section and has no file address), " +
    "`compressed` — a compressed section's own algorithm, or for a node it decompresses to the " +
    "algorithm it came out of — and `compressed_in`, the innermost section it was decompressed out " +
    'of, on every node with `in_compressed`; `encoded` ("XOR 77") for a LENV block or entry stored ' +
    "encoded in the file; `counterpart` and `decoded_in` for a node also open in a part (see " +
    "`uefi_at`: {document, node, as}), " +
    'and `children` — a count, or "unread" for a container not opened yet (asking for it opens it). ' +
    "With `depth` above 1 a child carries the levels under it as `below`. Pages: `limit` is the most " +
    "children of `node` on one page, a ceiling — a page also stops before the answer passes the size " +
    'bound and then says `truncated: "size"`; pass `next` back as `after` until it is null. A child ' +
    'whose levels below are too large alone comes without them, marked `truncated: "item"`; ask for ' +
    "it as `node`. Ids belong to the document they were listed on: a part opened with `open_part` has " +
    "a tree of its own, with ids that start over (the parent's 0.3.4.1.2.5 is 0.0.5 in the " +
    "decoded block), so give the `document` the id came from. Asked of the parent while the focus is " +
    "on its part, or the other way round, the answer carries a `focus_note`; a refusal over an id of " +
    "the other one names the document that has it.",
  properties: {
    node: AgentSchema.string('A node id such as "0.2.5" from an earlier answer. Default: the top.'),
    depth: AgentSchema.integer("How many levels below the node. Default 1, at most 3."),
    limit: AgentSchema.limit(100, 400),
    after: AgentSchema.after,
  },
} as const;

/**
 * The tree as the display rules read it: each node with the words its Type and Subtype columns say.
 *
 * @upstream-differs the panel's nodes carry those words over the wire; the worker's are the parser's
 */
interface Shown extends DisplayNode<Shown> {}

function displayRoots(nodes: readonly UEFINode[]): Shown[] {
  return nodes.map((node) => ({
    kind: node.kind,
    name: node.name,
    typeText: typeText(node),
    subtypeText: subtypeText(node),
    children: displayRoots(node.children),
  }));
}

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.tree */
export function uefiTree(tree: AgentTree, args: AgentArguments, context: UefiAgentContext): Json {
  const id = parseNodeId(args.optionalString("node"));
  const depth = Math.max(1, Math.min(3, args.has("depth") ? args.integer("depth") : 1));
  const limit = args.limit(100, 400);
  const paging = new AgentPage(
    args,
    AgentPage.fingerprint([context.contentVersion, nodeIdText(id), depth])
  );

  const listed = (node: UEFINode, level: number): Json => {
    // The levels below first: asking for them opens the container, and the summary says how many
    // children it has, not that they are unread.
    const below =
      level < depth && (node.children.length > 0 || node.isExpandable)
        ? expanded(tree, node.id).map((child) => listed(child, level + 1))
        : undefined;
    const entry = nodeSummary(tree, node);
    if (below !== undefined) entry.below = below;
    return entry;
  };

  const answer: { [key: string]: Json } = {};
  if (id.length === 0) {
    answer.image = summary(displayRoots(tree.roots));
  } else {
    // The id is of an earlier answer; the containers above it may be closed since: a tree read
    // anew opens each at its first use.
    reachable(tree, id);
    const node = nodeAtPath(tree, id);
    if (node === undefined) throw unknownNode(id);
    answer.node = nodeSummary(tree, node);
  }
  const children = expanded(tree, id);
  const items = children.slice(paging.first, paging.first + limit).map((child) => listed(child, 1));
  answer.total = children.length;
  return paging.answer(answer, "children", items, children.length, args.answerBound, (item) => {
    if (
      typeof item !== "object" ||
      item === null ||
      Array.isArray(item) ||
      item.below === undefined
    ) {
      return undefined;
    }
    const { below: _below, ...rest } = item;
    return { ...rest, truncated: "item" };
  });
}

// MARK: - uefi_node

export const UEFI_NODE = {
  name: "uefi_node",
  title: "UEFI node",
  description:
    "Everything the UEFI Structure panel's detail says about one node: its fields (header values, " +
    "sizes, attributes, checksums — a wrong checksum is marked `problem`), its tables, the path of " +
    "names down to it, and the parser's diagnostics inside its bytes. NVRAM variables come with their " +
    "value decoded. A module with a dependency expression adds `dependencies`: the expression in " +
    "words, the GUIDs it pushes, every opcode with its offset, and what does not parse.",
  properties: { node: AgentSchema.string('The node\'s id, e.g. "0.2.5".') },
  required: ["node"],
} as const;

/**
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.node
 * @upstream-differs the parser's diagnostics are the page's to add: the worker keeps none, and the
 * panel's store holds what the branches opened so far complained of
 */
export function uefiNode(tree: AgentTree, args: AgentArguments): Json {
  const id = parseNodeId(args.string("node"));
  if (id.length === 0) {
    throw new AgentToolError("The top of the tree is not a node; call `uefi_tree`.");
  }
  reachable(tree, id);
  const node = nodeAtPath(tree, id);
  if (node === undefined) throw unknownNode(id);
  // A file's sections are its children; make sure they are read before the answer looks for a
  // dependency section among them.
  if (node.kind === "file") expanded(tree, id);
  const detail = tree.detail(node, id);
  const answer: { [key: string]: Json } = {
    node: nodeSummary(tree, node),
    path: pathNames(tree, id),
    ...detailMembers(detail),
    // A file's own name, the name its Name section gives it, as the panel's detail titles it.
    title: node.kind === "file" ? (ownName(node) ?? detail.title) : detail.title,
  };
  const dependencies = dependencyAnswer(tree, node);
  if (dependencies !== undefined) answer.dependencies = dependencies;
  return answer;
}

/**
 * What a node's detail says, as an answer's members: the title, the fields — a wrong checksum
 * marked `problem` — and the tables.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.detailMembers
 */
export function detailMembers(detail: NodeDetail): { [key: string]: Json } {
  const members: { [key: string]: Json } = {
    title: detail.title,
    fields: detail.fields.map((field) => {
      const entry: { [key: string]: Json } = { label: field.label, value: field.value };
      if (isProblemField(field)) entry.problem = true;
      return entry;
    }),
  };
  if (detail.tables.length > 0) {
    members.tables = detail.tables.map((table) => ({
      title: table.title,
      columns: [...table.columns],
      rows: table.rows.map((row) => row.map((cell) => cell.text)),
    }));
  }
  return members;
}

/**
 * Whether the node's detail is one that reads Lenovo's DMI store with the drivers that read it —
 * which the page searches for the first time it is asked, and waits for.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.lenovoDMIReaders
 */
export function uefiNodeReadsLenovoDMI(tree: AgentTree, args: AgentArguments): boolean {
  const id = parseNodeId(args.optionalString("node"));
  reachable(tree, id);
  const node = id.length === 0 ? undefined : nodeAtPath(tree, id);
  return node !== undefined && readsLenovoDMI(node.kind);
}

// MARK: - Dependency expressions

/**
 * The section that carries a dependency expression: the node itself when it is one, otherwise the
 * dependency section among a file's children.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.dependencySection
 */
export function dependencySection(node: UEFINode): UEFINode | undefined {
  const isDependency = (one: UEFINode) =>
    one.kind === "section" &&
    one.subtype !== undefined &&
    dependencyKind(one.subtype) !== undefined;
  if (isDependency(node)) return node;
  if (node.kind !== "file") return undefined;
  return node.children.find(isDependency);
}

/** The expression a node's dependency section holds, read from its own space; nothing without one. */
function dependencyOf(
  tree: AgentTree,
  node: UEFINode,
  withOffsets: boolean
): { section: UEFINode; kind: string; expression: DependencyExpression } | undefined {
  const section = dependencySection(node);
  const kind = section?.subtype === undefined ? undefined : dependencyKind(section.subtype);
  if (section === undefined || kind === undefined) return undefined;
  const bytes = tree.spaceReaders.readerFor(section.space)?.bytes(section.body);
  if (bytes === undefined) return undefined;
  const expression = new DependencyExpression(kind, bytes, withOffsets ? section.body.start : 0);
  return { section, kind: dependencyKindTitle(kind), expression };
}

/**
 * A module's dependency expression, as an agent reads it: the kind, the text, the GUIDs it pushes,
 * every opcode with its offset, and what does not parse. Nothing when the node has no dependency
 * expression.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.dependencyAnswer
 * @upstream-differs without the catalogue's names: the page holds the catalogue, and puts a name
 * in for each GUID it knows (`namedDependencies`) as it does for a file's title
 */
export function dependencyAnswer(tree: AgentTree, node: UEFINode): Json | undefined {
  const read = dependencyOf(tree, node, true);
  if (read === undefined) return undefined;
  const { expression } = read;
  return {
    kind: read.kind,
    section: nodeSummary(tree, read.section),
    expression: expression.text() ?? null,
    always: expression.isAlways,
    never: expression.isNever,
    malformed: expression.isMalformed,
    guids: expression.pushedGUIDs.map(guidText),
    tokens: expression.tokens.map((token) => {
      const entry: { [key: string]: Json } = {
        offset: hexNumber(token.offset),
        operation: operationName(token.operation),
      };
      const pushed = operationGuid(token.operation);
      if (pushed !== undefined) entry.guid = guidText(pushed);
      return entry;
    }),
    problems: withEnglish(() => expression.problems.map(dependencyProblemText)),
  };
}

/**
 * Whether `node`'s dependency expression asks for `guid`. False for a node without one.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.dependencyPushes
 */
export function dependencyPushes(guid: EFIGUID, node: UEFINode, tree: AgentTree): boolean {
  const read = dependencyOf(tree, node, false);
  return read?.expression.pushedGUIDs.some((one) => guidEquals(one, guid)) ?? false;
}

/**
 * A worker's `dependencies` with the catalogue's names in: a `name` on each pushed GUID's token,
 * and the name in place of the GUID in `expression` — which is what upstream's text with names
 * reads, since a GUID without a name is written as itself.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.dependencyAnswer
 * @upstream-differs the names are put in by the page, which holds the catalogue
 */
export function namedDependencies(
  dependencies: Json,
  nameOf: (guid: EFIGUID) => string | undefined
): Json {
  if (typeof dependencies !== "object" || dependencies === null || Array.isArray(dependencies)) {
    return dependencies;
  }
  const named = (text: Json | undefined): string | undefined => {
    if (typeof text !== "string") return undefined;
    const parsed = guidFromText(text);
    return parsed === undefined ? undefined : nameOf(parsed);
  };
  const tokens = Array.isArray(dependencies.tokens)
    ? dependencies.tokens.map((token) => {
        if (typeof token !== "object" || token === null || Array.isArray(token)) return token;
        const name = named(token.guid);
        return name === undefined ? token : { ...token, name };
      })
    : dependencies.tokens;
  let expression = dependencies.expression;
  if (typeof expression === "string" && Array.isArray(dependencies.guids)) {
    for (const one of dependencies.guids) {
      const name = named(one);
      if (typeof one === "string" && name !== undefined)
        expression = expression.split(one).join(name);
    }
  }
  return {
    ...dependencies,
    ...(expression === undefined ? {} : { expression }),
    ...(tokens === undefined ? {} : { tokens }),
  };
}

// MARK: - uefi_find

export const UEFI_FIND = {
  name: "uefi_find",
  title: "Find UEFI nodes",
  description:
    "Finds nodes anywhere in the image — opening every volume and decompressing every section it " +
    "can, which takes a few seconds on a large image the first time. Give any of: `name` (part of the " +
    "name, any case; the whole name with `exact`), `guid` (exact), `type` (the Type column, e.g. " +
    '"File", "Section", "Volume", "VSS entry", "NVAR entry"), `depends_on` (a PPI or protocol GUID — ' +
    "the files whose dependency expression pushes it, and only files). All given must match. Each " +
    "match has its id and the path of names to it; `total` counts them all. Pages: `limit` is a ceiling — a page " +
    'also stops before the answer passes the size bound and then says `truncated: "size"`; pass ' +
    "`next` back as `after` until it is null.",
  properties: {
    name: AgentSchema.string("Part of the node's name, any case."),
    exact: AgentSchema.boolean("Match the whole name rather than a part of it. Default false."),
    guid: AgentSchema.string('A GUID, e.g. "8C8CE578-8A3D-4F1C-9935-896185C32DD3".'),
    type: AgentSchema.string("The node type as the Type column shows it."),
    depends_on: AgentSchema.string(
      "A PPI or protocol GUID a module's dependency expression pushes."
    ),
    limit: AgentSchema.limit(50, 200),
    after: AgentSchema.after,
  },
} as const;

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.find */
export function uefiFind(tree: AgentTree, args: AgentArguments, context: UefiAgentContext): Json {
  const name = args.optionalString("name")?.toLowerCase();
  const guidArgument = args.optionalString("guid");
  let guid: string | undefined;
  if (guidArgument !== undefined) {
    // Parsed, so a GUID written another way is refused rather than matching nothing and reading
    // as "not in this image".
    const parsed = guidFromText(guidArgument.trim());
    if (parsed === undefined) {
      throw new AgentToolError(
        `\`guid\` is not a GUID: "${guidArgument}". Write it as 8C8CE578-8A3D-4F1C-9935-896185C32DD3.`
      );
    }
    guid = guidText(parsed).toUpperCase();
  }
  const type = args.optionalString("type")?.toLowerCase();
  const exact = args.bool("exact", false);
  const dependsOnArgument = args.optionalString("depends_on");
  let dependsOn: EFIGUID | undefined;
  if (dependsOnArgument !== undefined) {
    dependsOn = guidFromText(dependsOnArgument);
    if (dependsOn === undefined) {
      throw new AgentToolError(`\`depends_on\`: ${dependsOnArgument} is not a GUID.`);
    }
  }
  if (name === undefined && guid === undefined && type === undefined && dependsOn === undefined) {
    throw new AgentToolError("Give at least one of `name`, `guid`, `type` or `depends_on`.");
  }
  const limit = args.limit(50, 200);
  const paging = new AgentPage(
    args,
    AgentPage.fingerprint([
      context.contentVersion,
      name ?? null,
      guid ?? null,
      type ?? null,
      dependsOn === undefined ? null : guidText(dependsOn),
      exact,
    ])
  );
  openEverything(tree);

  const matches: Json[] = [];
  let total = 0;
  for (const node of allNodes(tree)) {
    if (name !== undefined) {
      const own = ownName(node) ?? "";
      const names = [node.name.toLowerCase(), own.toLowerCase()];
      if (!(exact ? names.includes(name) : names.some((one) => one.includes(name)))) continue;
    }
    if (
      guid !== undefined &&
      (node.guid === undefined || guidText(node.guid).toUpperCase() !== guid)
    ) {
      continue;
    }
    if (type !== undefined && typeText(node).toLowerCase() !== type) continue;
    if (
      dependsOn !== undefined &&
      (node.kind !== "file" || !dependencyPushes(dependsOn, node, tree))
    ) {
      continue;
    }
    total += 1;
    if (total > paging.first && matches.length < limit) {
      matches.push({ ...nodeSummary(tree, node), path: pathNames(tree, node.id) });
    }
  }
  return paging.answer({ total }, "matches", matches, total, args.answerBound);
}

// MARK: - uefi_at

export const UEFI_AT = {
  name: "uefi_at",
  title: "UEFI nodes at an address",
  description:
    "The chain of nodes that hold a byte of the file, outermost first — region, volume, file, " +
    "section — opening the containers on the way. The last one is the innermost. Each node as " +
    '`uefi_tree` gives it, with `encoded` ("XOR 77") for a LENV block or entry stored encoded and ' +
    "`compressed` / `compressed_in` for one inside a compressed section. A node whose " +
    "bytes are also those of an open part, or of the parent of the part asked about, names its " +
    'node there as `counterpart` ({document, node, as: "decoded" | "encoded" | "same"}), and ' +
    "`decoded_in` when that part is its LENV block opened decoded — read and show it there. Asked " +
    "of the parent while the focus is on its part, or the other way round, the answer carries a " +
    "`focus_note`.",
  properties: { offset: AgentSchema.offset('A file address, e.g. "0x7F3000".') },
  required: ["offset"],
} as const;

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.at */
export function uefiAt(tree: AgentTree, args: AgentArguments): Json {
  const offset = args.offset("offset");
  if (offset >= tree.size) {
    throw new AgentToolError(
      `Offset ${hexNumber(offset)} is past the end of the file, which is ${hexNumber(tree.size)} bytes long.`
    );
  }
  // Down through whatever covers the offset, opening each branch on the way. A byte of the file inside
  // a compressed stream is no one byte of what it decompresses to, so the chain ends at the section.
  const chain: UEFINode[] = [];
  let nodes: UEFINode[] = tree.roots;
  for (;;) {
    const node = nodes.find((one) => {
      const range = nodeFileRange(one);
      return range !== undefined && offset >= range.start && offset < range.end;
    });
    if (node === undefined) break;
    chain.push(node);
    if (node.kind === "section" && node.isExpandable) break;
    if (node.isExpandable) tree.open(node);
    nodes = node.children;
  }
  return { offset: hexNumber(offset), chain: chain.map((node) => nodeSummary(tree, node)) };
}

/** Runs the question a worker was asked, or fails with a sentence for the model. */
export function runUefiAgentQuery(
  name: UefiAgentQueryName,
  tree: AgentTree,
  args: AgentArguments,
  context: UefiAgentContext
): Json {
  switch (name) {
    case "uefi_tree":
      return uefiTree(tree, args, context);
    case "uefi_node":
      return uefiNode(tree, args);
    case "uefi_find":
      return uefiFind(tree, args, context);
    case "uefi_at":
      return uefiAt(tree, args);
  }
}

export { member };
