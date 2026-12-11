import { type AgentArguments, AgentSchema, parseOffset } from "@/core/agent/agentArguments";
import {
  contextArgument,
  MAX_CONTEXT,
  previewJson,
  toWire,
  type WantedPattern,
  wantedPatterns,
} from "@/core/agent/agentFind";
import { AgentPage } from "@/core/agent/agentPage";
import {
  type AgentCall,
  type AgentTool,
  AgentToolError,
  agentTool,
  jsonAnswer,
  READ_ONLY,
  VIEW,
} from "@/core/agent/agentTool";
import { type Json, jsonText, member } from "@/core/agent/json";
import { halfOpenHexText, hexExtent, hexNumber } from "@/core/hexText/hexText";
import { CopyPartCodec, type PartCodec } from "@/core/parts/partCodec";
import { maskedMatches, maskedPattern } from "@/core/search/maskedSearch";
import type { ByteStorage } from "@/core/storage/byteStorage";
import { LenovoDMIBlockCodec } from "@/firmware/lenovoDmi/lenovoDmiValue";
import { LENVBlock } from "@/firmware/lenovoDmi/lenvBlock";
import { IMAGE_LAYOUT, sameLayout, type UEFIRootLayout } from "@/firmware/uefi/rootLayout";
import type { AgentDesk } from "@/state/agent/agentDesk";
import type { AgentDiffTools } from "@/state/agent/agentDiffTools";
import { placeJson } from "@/state/agent/agentDiffTools";
import { rangeJson } from "@/state/agent/agentHostTools";
import type { AgentModuleTools } from "@/state/agent/agentModuleTools";
import { firmwareNodeOf } from "@/state/agent/agentNodeSource";
import { readyFirmware } from "@/state/firmwareReady";
import {
  askFirmwareLayout,
  askFirmwarePart,
  askUefiAgent,
  readSpaceBytes,
} from "@/state/firmwareStore";
import { openLinkedPart } from "@/state/openLinkedPart";
import { surfaceOf } from "@/state/paneId";
import { partsLinkedTo } from "@/state/partUpdate";
import { sessionOn, toolController } from "@/state/toolController";
import { UEFIPartCodec } from "@/state/uefiPartCodec";
import { type PaneId, type PartId, paneState, raisePart } from "@/state/workspaceStore";
import type { ToolAgentPlace, ToolReadHost } from "@/tools/toolAgent";
import { compactMatch, FIND_SHOW_HELP, FIND_SHOWS } from "@/tools/uefi/agent/uefiAgentFind";
import { PATTERN_PROPERTIES } from "@/tools/uefi/agent/uefiAgentNodeData";
import { isSecretName } from "@/tools/uefi/agent/uefiAgentRegions";
import {
  compressionName,
  decompressedBody,
  fileSourceOf,
  nodeOpen,
} from "@/tools/uefi/uefiPresenter";
import type { WireNode } from "@/workers/protocol";

/**
 * Searching a document's bytes, and opening a stretch of them as a part (`Design/PORT_AGENT.md`,
 * search and extract).
 *
 * The search is the find bar's own engine (`maskedMatches`), so an agent and a person find the same;
 * it is given holes in a hex pattern, and matches overlap as they do in the find bar unless
 * `overlapping` is false. A node inside a
 * compressed section is searched in what the tree decompressed it to. A part opens as the window
 * opens one — Open Zone's way for a range, the UEFI panel's Open for a node — over its parent,
 * linked back to it.
 *
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.desk
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.diff
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.init
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.tools
 */

/**
 * The tool's description. `contents` says what the document's bytes are to this host — the
 * panel's, unsaved edits included; `opensParts`, whether it has `open_part`; `extra` is said last.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.description
 */
export function findDescription(contents: string, opensParts: boolean, extra = ""): string {
  return (
    "Every place a text or a byte pattern occurs, in one of two scopes. Without `node`: " +
    contents +
    " — the find bar's own search — in address order, `offset`/`end` limiting the range. With " +
    '`node` (an id from `uefi_tree`, `uefi_find` or `uefi_at`, or "root" for the whole image): what ' +
    "the UEFI tree holds at and under that node — every container opened, every compressed section " +
    "searched in what it decompresses to (nested ones too), a BIOS Guard update in its assembled " +
    "region, a Lenovo LENV block stored XOR-encoded decoded — and only so: a compressed stream or an " +
    "encoded block as stored is not searched, nor is an ME region. Opening everything takes a few " +
    "seconds on a large image the first time; the same search of unchanged bytes again — a next " +
    "page — is answered from the last one. A text the file holds only compressed is found this way " +
    "and not the other. `text` is looked for as ASCII, as UTF-16LE, or both (`encoding`, default " +
    "both), any case with `ignore_case`; `hex` is bytes, with `??` for a byte that may be anything " +
    '("24 ?? 4D 49"); `guid` is a GUID as code writes it, "CDEA2BD3-FC25-4C1C-B97C-B31186064990", ' +
    "looked for as the 16 bytes it is in an image — the first three groups byte-reversed: " +
    "D3 2B EA CD 25 FC 1C 4C B9 7C B3 11 86 06 49 90. Each match: the `encoding` that matched; " +
    "without `node`, `start`, `end` (half-open file addresses) and `where` it is, as `diff` places " +
    "a run; with `node`, in tree order, the `node` that holds it whole (as `uefi_tree` gives it) " +
    'with `node_offset`, from its first byte (its part "all"), and `body_offset`, from its body\'s, ' +
    'when the match lies in the body (its part "body", what `uefi_node_data` and `pattern_part` ' +
    "read by default), its `volume` and `volume_offset`, and `start`/`end` in the file — or, inside " +
    "a compressed section, `in_compressed: true`, the `section`" +
    (opensParts ? ' (open it with `open_part` part "decompressed")' : "") +
    " and `buffer_start`/`buffer_end` in what it decompresses to, which `uefi_node_data` reads — " +
    'and `decoded` ("XOR 77") in a LENV block decoded. With `context`, a `preview` of the bytes ' +
    "around it — none, and `redacted: true`, in an area the flash map names MSDM, Password or Key. " +
    "`total` counts every match; with `node`, `unread` lists the compressed sections that would " +
    'not decompress. Matches overlap, as in the find bar: "AA" in "AAAA" is three, or two with ' +
    "`overlapping` false. Pages: `limit` is a ceiling — a page also stops before the answer passes " +
    'the size bound and says `truncated: "size"`; pass `next` back as `after` until it is null. ' +
    '`show` "compact" answers each match as where it is and no more — `node` by its id with ' +
    '`node_offset` and `body_offset`, or `start` — and "count" answers `total` alone. ' +
    "`pattern_node`, `pattern_range` and `pattern_part` take the pattern from a node's bytes " +
    "instead of `text` or `hex`, the place it came from among the matches; `any` marks bytes of it " +
    "that may be anything, such as an operand that holds an address." +
    (extra === "" ? "" : ` ${extra}`)
  );
}

/**
 * The tool's arguments. `document` is the host's to describe.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.properties
 */
export function findProperties(document: string): { [key: string]: Json } {
  return {
    ...PATTERN_PROPERTIES,
    document: AgentSchema.string(document),
    text: AgentSchema.string("A text to find. Give one of `text`, `hex` and `guid`."),
    hex: AgentSchema.string('Bytes to find, as hex pairs; `??` for any byte: "24 ?? 4D 49".'),
    guid: AgentSchema.string(
      'A GUID to find, "CDEA2BD3-FC25-4C1C-B97C-B31186064990", braces optional: its bytes in memory.'
    ),
    encoding: AgentSchema.choice(
      ["ascii", "utf16le", "both"],
      'How `text` is stored. Default "both".'
    ),
    ignore_case: AgentSchema.boolean(
      "Letters in either case — ASCII letters of `text`. Default false."
    ),
    overlapping: AgentSchema.boolean(
      "Count matches that overlap one another, as the find bar does. Default true."
    ),
    offset: AgentSchema.offset(
      "Where the search of the document starts. Default 0x0. Not with `node`."
    ),
    end: AgentSchema.offset(
      "The first byte after the searched range. Default: the end. Not with `node`."
    ),
    node: AgentSchema.string(
      'Search what the UEFI tree holds at and under this node, decompressed and decoded; "root" for the whole image.'
    ),
    context: AgentSchema.integer(
      `Bytes before and after each match to show in \`preview\`. Default 0, at most ${MAX_CONTEXT}.`
    ),
    show: AgentSchema.choice(FIND_SHOWS, FIND_SHOW_HELP),
    limit: AgentSchema.limit(100, 1000),
    after: AgentSchema.after,
  };
}

export class AgentFindTools {
  private readonly desk: AgentDesk;
  /** Where a match is in the firmware: the byte comparison's own helper. */
  private readonly diff: AgentDiffTools;
  private readonly moduleTools: AgentModuleTools;

  constructor(desk: AgentDesk, diff: AgentDiffTools, moduleTools: AgentModuleTools) {
    this.desk = desk;
    this.diff = diff;
    this.moduleTools = moduleTools;
  }

  tools(): AgentTool[] {
    return [this.findTool(), this.openPartTool()];
  }

  // MARK: - find_bytes

  /**
   * `find_bytes`, over the document's bytes as they are stored, unsaved edits included — or with
   * `node`, what the tree holds under it.
   *
   * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.findTool
   */
  private findTool(): AgentTool {
    return agentTool({
      name: "find_bytes",
      title: "Find bytes or text",
      description: findDescription(
        "the document's bytes as they are stored, with unsaved edits",
        true,
        "With `survey`, which dumps of a folder hold a string."
      ),
      inputSchema: AgentSchema.object(
        findProperties("The document's id from `documents`. Default: the focused one.")
      ),
      annotations: READ_ONLY,
      run: async (call) => jsonAnswer(await this.find(call)),
    });
  }

  /**
   * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.find
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.run
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.inBytes
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.paging
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.dropPreview
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.Document
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.Document.id
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.Document.named
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.Document.init
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.locate
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentFind.swift#UEFIAgentFind.placeJSON
   * @upstream-differs a match is placed by the byte comparison's own locator (`AgentDiffTools`), and
   * the document is the desk's place, which names itself
   */
  async find(call: AgentCall): Promise<Json> {
    const args = call.arguments;
    const place = this.desk.placeNamed(args.optionalString("document"));
    const host = this.moduleTools.hostFor(place);
    const wanted = (await this.nodePattern(host, args)) ?? wantedPatterns(args);
    const overlapping = args.bool("overlapping", true);
    const context = contextArgument(args);
    const show = args.choice("show", FIND_SHOWS, "full");
    if (show !== "full" && context > 0) {
      throw new AgentToolError('`context` shows bytes around a match: it needs `show` "full".');
    }
    const limit = show === "count" ? 0 : args.limit(100, 1000);
    const question: { [key: string]: Json } = { ...args.values };
    delete question.after;
    delete question.limit;
    const paging = new AgentPage(
      args,
      AgentPage.fingerprint([place.id, host.contentVersion, jsonText(question)])
    );
    const envelope: { [key: string]: Json } = { document: place.id };
    const nodeText = args.optionalString("node");
    const offset = args.optionalOffset("offset") ?? 0;

    let total: number;
    let items: { [key: string]: Json }[];
    let inTree = false;
    if (nodeText !== undefined) {
      if (args.has("offset") || args.has("end")) {
        throw new AgentToolError(
          "`offset` and `end` are the document's: with `node` the search covers what the tree holds " +
            "under it, decompressed and decoded, which is no one range of addresses. Leave them out, or " +
            "search the document without `node`."
        );
      }
      await readyFirmware(host.pane);
      const response = await askUefiAgent(host.pane, {
        query: "uefi_find_bytes",
        values: {
          node: nodeText,
          patterns: wanted.map((one) => ({ ...toWire(one) })) as unknown as Json,
          overlapping,
          context,
          first: paging.first,
          limit,
        },
        answerBound: args.answerBound,
        contentVersion: host.contentVersion,
      });
      if (response.error !== undefined) throw new AgentToolError(response.error);
      const found = response.answer as {
        envelope: { [key: string]: Json };
        total: number;
        items: { [key: string]: Json }[];
      };
      Object.assign(envelope, found.envelope);
      total = found.total;
      items = found.items;
      inTree = true;
    } else {
      const size = place.document.size;
      const end = args.optionalOffset("end") ?? size;
      if (size === 0) throw new AgentToolError(`${place.named} holds no bytes to search.`);
      if (offset >= size) {
        throw new AgentToolError(
          `\`offset\` ${hexNumber(offset)} is past the end of ${place.named}, which is ${hexNumber(size)} bytes long.`
        );
      }
      if (offset >= end) {
        throw new AgentToolError(
          `\`end\` ${hexNumber(end)} is not after \`offset\` ${hexNumber(offset)}: the range holds no bytes.`
        );
      }
      if (end > size) {
        throw new AgentToolError(
          `The range ${halfOpenHexText(offset, end)} is not inside ${place.named}, which is ${hexNumber(size)} bytes long.`
        );
      }
      envelope.range = rangeJson(offset, end);
      if (wanted.every((one) => one.pattern.bytes.length > end - offset)) {
        throw new AgentToolError("The pattern is longer than the range searched.");
      }
      const found = await this.searchDocument(call, place.document.storage, wanted, {
        range: { start: offset, end },
        overlapping,
        first: paging.first,
        limit,
        context,
      });
      total = found.total;
      items = found.items;
    }
    envelope.total = total;

    if (show === "count") {
      envelope.matches = [];
      envelope.next = null;
      delete envelope.note;
      return envelope;
    }
    if (show === "compact") {
      const rows = items.map((item) => compactMatch(item, wanted.length > 1));
      return paging.answer(envelope, "matches", rows, total, args.answerBound);
    }

    // Where each match is: the firmware's areas it lies in (a tree search's were placed in the tree,
    // and its secret areas redacted there).
    if (!inTree) {
      const spans = items.map((one) => ({
        start: parseOffset(String(one.start)) ?? 0,
        end: parseOffset(String(one.end)) ?? 0,
      }));
      const places: ToolAgentPlace[][] = await this.diff.locate(host, spans);
      for (const [index, item] of items.entries()) {
        item.where = (places[index] ?? []).map(placeJson);
      }
    }
    // An area the flash map names for a secret — MSDM, a password, a key — gives its matches but
    // not the bytes around them.
    if (context > 0 && !inTree) {
      for (const item of items) {
        const places = Array.isArray(item.where) ? item.where : [];
        const secret = places.some((one) => {
          const name = member(one, "name");
          return typeof name === "string" && isSecretName(name);
        });
        if (!secret) continue;
        delete item.preview;
        item.redacted = true;
      }
    }
    return paging.answer(envelope, "matches", items, total, args.answerBound, (item) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return undefined;
      const members = item as { [key: string]: Json };
      if (members.preview === undefined) return undefined;
      const { preview: _dropped, ...rest } = members;
      return { ...rest, truncated: "item" };
    });
  }

  /**
   * The pattern `find_bytes` was asked to take from a node's bytes, read where the tree is; nothing
   * when it was not asked for. Its arguments are checked before the tree is asked.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentNodeData.swift#UEFIAgentNodeData.pattern
   * @upstream-differs the bytes are read by the worker that holds the tree, and made the find bar's
   * pattern here
   */
  private async nodePattern(
    host: ToolReadHost,
    args: AgentArguments
  ): Promise<WantedPattern[] | undefined> {
    if (!args.has("pattern_node")) {
      for (const name of ["pattern_part", "pattern_range", "any"]) {
        if (args.has(name)) {
          throw new AgentToolError(`\`${name}\` belongs to \`pattern_node\`, which was not given.`);
        }
      }
      return undefined;
    }
    if (args.has("text") || args.has("hex")) {
      throw new AgentToolError("Give `text`, `hex` or `pattern_node`, one of them.");
    }
    await readyFirmware(host.pane);
    const response = await askUefiAgent(host.pane, {
      query: "uefi_find_pattern",
      values: args.values,
      answerBound: args.answerBound,
      contentVersion: host.contentVersion,
    });
    if (response.error !== undefined) throw new AgentToolError(response.error);
    const found = response.answer as { bytes: number[]; wild: boolean[] } | null | undefined;
    if (found === null || found === undefined) return undefined;
    return [{ pattern: maskedPattern(found.bytes, { isWild: found.wild }), encoding: "hex" }];
  }

  private async searchDocument(
    call: AgentCall,
    storage: ByteStorage,
    wanted: readonly WantedPattern[],
    options: {
      readonly range: { start: number; end: number };
      readonly overlapping: boolean;
      readonly first: number;
      readonly limit: number;
      readonly context: number;
    }
  ): Promise<{ total: number; items: { [key: string]: Json }[] }> {
    let total = 0;
    const page: { start: number; end: number; pattern: number }[] = [];
    await maskedMatches(
      wanted.map((one) => one.pattern),
      storage,
      (match, pattern) => {
        if (total >= options.first && page.length < options.limit) {
          page.push({ start: match.start, end: match.end, pattern });
        }
        total += 1;
        return true;
      },
      {
        range: options.range,
        overlapping: options.overlapping,
        shouldCancel: () => call.signal.aborted,
      }
    );
    const items: { [key: string]: Json }[] = [];
    for (const match of page) {
      const encoding = wanted[match.pattern]?.encoding ?? "hex";
      const members: { [key: string]: Json } = {
        encoding,
        start: hexNumber(match.start),
        end: hexNumber(match.end),
      };
      if (options.context > 0) {
        const around = {
          start: Math.max(0, match.start - Math.min(options.context, match.start)),
          end: Math.min(storage.size, match.end + options.context),
        };
        const bytes = await storage.read(around.start, around.end - around.start);
        members.preview = previewJson(bytes, encoding, match.start - around.start);
      }
      items.push(members);
    }
    return { total, items };
  }

  // MARK: - open_part

  private openPartTool(): AgentTool {
    return agentTool({
      name: "open_part",
      title: "Open a part",
      description:
        "Opens a stretch of a document as a part of its own, in a fragment panel over its parent's " +
        "pane — as Open Zone and the UEFI Structure panel's Open do — and answers its new `document` " +
        "id. This is the way to open a node, compressed or not, or any stretch you want to read or " +
        "edit: it keeps the person in the window they are in, with the parent showing behind the " +
        "panel. The part's " +
        "addresses start at 0, so two blocks at different addresses of two dumps compare with `diff` " +
        "and `compare`; every tool that takes `document` works on it. Give `offset` and `length`, or " +
        '`node` (with `part`) for a UEFI node: "all" (the default) or "body" for its bytes — a node ' +
        'inside a compressed section opens as what it decompressed to — "decompressed" for what a ' +
        'compressed section decompresses to, "decoded" for a Lenovo LENV block (or one of its ' +
        "entries) decoded, its XOR encoding removed. The part stays linked: edits to it stay " +
        "in it until the person puts them back with Update in Parent, which for a decompressed node " +
        "compresses them again. The answer says which `part` opened, and a LENV block opened " +
        'without "decoded" comes with a `hint`. Asking again for a part that is already open ' +
        "raises its panel and answers `reused: true` with its `document` — not a second copy. " +
        "`tool_panel` names the tool panel the part shows, null when none: `open_panel` with the " +
        "part's `document` opens one on it. From then on the UEFI tools name the same node in the " +
        "parent and the part (`counterpart`, `decoded_in`), and a call that names the parent while the " +
        "focus is on the part answers with a `focus_note`. " +
        "The new part takes the focus, so a call that leaves out `document` now goes to the part, " +
        "and a node id belongs to the document it was listed on, the parent: give `document` " +
        "(the `parent` of the answer) when you go on with that node. A part has its own tree, " +
        "with its own ids: the parent's 0.3.4.1.2.5 is 0.0.5 in the decoded block. The parent must be " +
        "on screen (`show` puts a background dump there). " +
        "Closes with `close_dump` or by the person.",
      inputSchema: AgentSchema.object({
        document: AgentSchema.string("The parent's id from `documents`. Default: the focused one."),
        offset: AgentSchema.offset("Where the part starts in the parent."),
        length: AgentSchema.offset("How many bytes the part is."),
        node: AgentSchema.string("Instead of `offset` and `length`: a UEFI node's id."),
        part: AgentSchema.choice(
          PART_KINDS,
          "With `node`: the whole node, its body, what a compressed section decompresses to, or a LENV block decoded. " +
            'Default "all".'
        ),
        name: AgentSchema.string(
          "What the part is called. Default: the parent's name and what it is."
        ),
      }),
      annotations: VIEW,
      run: async (call) => jsonAnswer(await this.openPart(call.arguments)),
    });
  }

  /** @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.openPart */
  async openPart(args: AgentArguments): Promise<Json> {
    const place = this.desk.placeNamed(args.optionalString("document"));
    const parent = place.onScreen();
    const named = args.optionalString("name");
    const answer: { [key: string]: Json } = { parent: place.id };

    const nodeText = args.optionalString("node");
    if (nodeText !== undefined) {
      if (args.has("offset") || args.has("length")) {
        throw new AgentToolError("Give `node`, or `offset` and `length` — not both.");
      }
      const which = args.choice("part", PART_KINDS, "all");
      const body = which === "body";
      const { node, roots } = await firmwareNodeOf(parent, nodeText);
      if (which === "decompressed" || which === "decoded") {
        const plan =
          which === "decompressed"
            ? await this.decompressedPart(node, roots, nodeText, parent, {
                answerBound: args.answerBound,
                contentVersion: this.moduleTools.hostFor(place).contentVersion,
              })
            : await this.decodedPart(node, nodeText, parent);
        answer.node = nodeText;
        answer.part = which;
        answer.in_compressed = which === "decompressed";
        answer.source = rangeJson(plan.source[0], plan.source[1]);
        answer.size = hexNumber(plan.size);
        const reused = this.reusedPart(parent, plan);
        if (reused !== undefined) return this.reuse(reused, answer);
        return this.finishOpening(
          await openLinkedPart({
            parent,
            name: named ?? plan.name,
            source: plan.source,
            layout: plan.layout,
            codec: plan.codec,
          }),
          answer
        );
      }
      const open = nodeOpen(node, body, roots);
      if (open === undefined) {
        throw new AgentToolError(
          `Node ${nodeText} cannot be opened as a part: there is nothing there, ` +
            "or its compressed section cannot be traced back to the file."
        );
      }
      // As the UEFI panel's Open: the file's own bytes go back as they are, or through the planner for
      // a structure; a decompressed node's go back through its section, compressed again.
      const codec =
        open.space.length === 0 && open.rebuild === undefined
          ? new CopyPartCodec()
          : new UEFIPartCodec({
              pane: parent,
              target: open.rebuild ?? {
                space: open.space,
                range: { start: open.range[0], end: open.range[1] },
              },
              compression: compressionName(open.space, roots),
            });
      const defaultName = open.partName;
      answer.node = nodeText;
      answer.part = which;
      answer.in_compressed = open.space.length !== 0;
      answer.source = rangeJson(open.source[0], open.source[1]);
      answer.size = hexNumber(open.range[1] - open.range[0]);
      // A LENV block opened as it is reads as XOR noise, and nothing in the answer said there was
      // a decoded way to open it.
      if (node.decodableBlock !== undefined) {
        answer.hint =
          "A Lenovo LENV block: its bytes are XOR-encoded as they are in the file. " +
          'part: "decoded" opens it decoded.';
      }
      const layout = await askFirmwareLayout(parent, { node: node.id, body });
      const reused = this.reusedPart(parent, {
        source: open.source,
        layout,
        codec,
        name: defaultName,
      });
      if (reused !== undefined) return this.reuse(reused, answer);
      return this.finishOpening(
        await openLinkedPart({
          parent,
          name: named ?? defaultName,
          source: open.source,
          layout,
          codec,
        }),
        answer
      );
    }
    if (!args.has("offset") || !args.has("length")) {
      throw new AgentToolError("Give `offset` and `length`, or `node`.");
    }
    const offset = args.offset("offset");
    const length = args.offset("length");
    const size = place.document.size;
    if (!(length > 0 && offset < size && length <= size - offset)) {
      throw new AgentToolError(
        `${hexNumber(offset)} and ${hexNumber(length)} bytes do not fit in ${place.named}, which is ${hexNumber(size)} bytes long.`
      );
    }
    const source: [number, number] = [offset, offset + length];
    // As Open Zone: a stretch that is a structure of the image goes back through the rebuild
    // planner, any other as it is.
    const reading = await askFirmwarePart(parent, { range: source });
    const codec =
      reading.rebuild === undefined
        ? new CopyPartCodec()
        : new UEFIPartCodec({ pane: parent, target: reading.rebuild });
    answer.source = rangeJson(source[0], source[1]);
    answer.size = hexNumber(length);
    const defaultName = hexExtent(source[0], source[1]);
    const reused = this.reusedPart(
      parent,
      { source, layout: reading.layout, codec, name: defaultName },
      true
    );
    if (reused !== undefined) return this.reuse(reused, answer);
    return this.finishOpening(
      await openLinkedPart({
        parent,
        name: named ?? defaultName,
        source,
        layout: reading.layout,
        codec,
      }),
      answer
    );
  }

  /**
   * The panel of `parent` that already holds this part, if one does: the same bytes of the
   * parent, read the same way, under the name it would be given. A second call for the same part
   * raises that panel instead of opening a copy beside it — a copy the reader has to close, and
   * edits that would then be in one of two places.
   *
   * The name compared is the one the part is given when the call names none (`plan.name`), as
   * upstream compares it: a part opened under a `name` of the agent's own is not found again by
   * it, and a call that names one opens a panel of its own.
   *
   * A part asked for by address is also found under the name builds gave it before they wrote a
   * range first to last (`acceptsEarlierName`); a node asked for never is.
   *
   * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.reusedPart
   */
  private reusedPart(
    parent: PaneId,
    plan: Pick<PartPlan, "source" | "layout" | "codec" | "name">,
    acceptsEarlierName = false
  ): PartId | undefined {
    for (const part of partsLinkedTo(parent)) {
      const origin = paneState(part)?.origin;
      if (origin === undefined) continue;
      if (
        origin.sourceRange[0] === plan.source[0] &&
        origin.sourceRange[1] === plan.source[1] &&
        sameLayout(origin.layout, plan.layout) &&
        origin.codec.constructor === plan.codec.constructor &&
        (origin.partName === plan.name ||
          (acceptsEarlierName && origin.partName === earlierDefaultName(plan.source)))
      ) {
        return part;
      }
    }
    return undefined;
  }

  /** @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.reuse */
  private reuse(part: PartId, answer: { [key: string]: Json }): Json {
    raisePart(part);
    const slot = paneState(part);
    return {
      ...answer,
      reused: true,
      document: slot === undefined ? null : this.desk.id(slot.document),
      name: slot?.name ?? null,
      ...this.toolPanel(part),
    };
  }

  /**
   * Which tool panel the part's panel shows, and, when none, how to open one on the part — not on
   * the parent, whose tree numbers the same nodes otherwise and whose bytes may be the encoded
   * ones.
   *
   * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.toolPanel
   */
  private toolPanel(part: PartId): { [key: string]: Json } {
    const slot = paneState(part);
    const active = sessionOn(toolController.getSnapshot(), surfaceOf(part)).activeIdentifier;
    if (active === undefined) {
      const named = slot === undefined ? "the part's id" : `"${this.desk.id(slot.document)}"`;
      return {
        tool_panel: null,
        next:
          `No tool panel on the part yet: \`open_panel\` with \`document\` ${named} opens one on it ` +
          '(module "uefi-structure" for its tree), and `uefi_select` then chooses the part\'s own nodes.',
      };
    }
    return { tool_panel: active.split(".").at(-1) ?? active };
  }

  /**
   * As the UEFI panel's Open Decompressed Body: the buffer a compressed section opens to, linked
   * to the section and compressed again on the way back.
   *
   * The section is decompressed first, where the tree is, as upstream's `UEFIAgentNodeData.bytes`
   * does before anything opens: a section that will not decompress is the agent's refusal, in
   * the tree's words, rather than an alert put in front of the person by the opening and a part
   * that "could not be opened". The buffer it leaves is the one the opening then reads, and its
   * length is the part's `size` — known before the part is open, and so in a reused part's answer
   * too.
   *
   * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.decompressedPart
   * @upstream-differs the tree is the worker's: the decompression is asked of it as
   * `uefi_node_data`'s, whose `size` is the buffer's length
   */
  private async decompressedPart(
    node: WireNode,
    roots: readonly WireNode[],
    nodeText: string,
    parent: PaneId,
    asking: { readonly answerBound: number; readonly contentVersion: number }
  ): Promise<PartPlan> {
    const body = decompressedBody(node, roots);
    const source = body === undefined ? undefined : fileSourceOf(node, roots);
    if (body === undefined || source === undefined) {
      throw new AgentToolError(
        `Node ${nodeText} is not a compressed section; part "decompressed" is a compressed section's.`
      );
    }
    const expanded = await askUefiAgent(parent, {
      query: "uefi_node_data",
      values: { node: nodeText, part: "decompressed", length: 1 },
      answerBound: asking.answerBound,
      contentVersion: asking.contentVersion,
    });
    if (expanded.error !== undefined) throw new AgentToolError(expanded.error);
    const size = parseOffset(String(member(expanded.answer, "size")));
    if (size === undefined || size === 0) {
      throw new AgentToolError(`Section ${nodeText} could not be decompressed.`);
    }
    return {
      name: body.partName,
      source,
      layout: body.layout,
      codec: new UEFIPartCodec({
        pane: parent,
        target: { space: body.space },
        compression: compressionName(body.space, roots),
      }),
      size,
    };
  }

  /**
   * As Open Decoded Block: a LENV block, or the one an entry is in, with its XOR encoding
   * removed; Update in Parent encodes it again and writes the checksum.
   *
   * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.decodedPart
   */
  private async decodedPart(node: WireNode, nodeText: string, parent: PaneId): Promise<PartPlan> {
    const found = node.decodableBlock;
    const stored =
      found === undefined ? undefined : await readSpaceBytes(parent, [], [...found.range]);
    if (found === undefined || stored === undefined) {
      throw new AgentToolError(
        `Node ${nodeText} is not a LENV block, or in one, that has anything to decode.`
      );
    }
    // The panel's name is the block's, as the panel the person opens on the same block is
    // named: the pill's badge says it is decoded.
    return {
      name: found.name,
      source: [found.range[0], found.range[1]],
      layout: IMAGE_LAYOUT,
      codec: new LenovoDMIBlockCodec(new LENVBlock(found.range[0], stored)),
      size: found.range[1] - found.range[0],
    };
  }

  /** @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.finishOpening */
  private finishOpening(opened: PartId | undefined, answer: { [key: string]: Json }): Json {
    const slot = opened === undefined ? undefined : paneState(opened);
    if (opened === undefined || slot === undefined) {
      throw new AgentToolError("The part could not be opened.");
    }
    return {
      ...answer,
      ...(answer.size === undefined ? { size: hexNumber(slot.document.size) } : {}),
      document: this.desk.id(slot.document),
      name: slot.name,
      ...this.toolPanel(opened),
    };
  }
}

/**
 * What a part is opened as, before it is: its name, the bytes of the parent it is linked to, how
 * the panel lays it out and the codec that decodes it and puts it back.
 *
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.PartPlan
 */
interface PartPlan {
  readonly name: string;
  readonly source: readonly [number, number];
  readonly layout: UEFIRootLayout;
  readonly codec: PartCodec;
  readonly size: number;
}

const PART_KINDS = ["all", "body", "decompressed", "decoded"] as const;

/**
 * The name a part opened by address got before builds wrote a range first to last:
 * `0x100-0x140`, the end exclusive. A workspace may still hold a part under it, and asking for
 * the same bytes by address again finds that panel rather than opening a second one over them.
 * Only by address: a node asked for is never taken for a part opened by address.
 *
 * @upstream ByteRipperApp/Agent/AgentFindTools.swift#AgentFindTools.earlierDefaultName
 */
const earlierDefaultName = (source: readonly [number, number]): string =>
  `${hexNumber(source[0])}-${hexNumber(source[1])}`;
