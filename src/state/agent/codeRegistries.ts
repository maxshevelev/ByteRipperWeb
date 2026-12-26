import { type AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import { AgentPage } from "@/core/agent/agentPage";
import {
  type AgentTool,
  AgentToolError,
  agentTool,
  type CancelSignal,
  jsonAnswer,
  throwIfCancelled,
} from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { LibraryKind } from "@/core/codeAnalysis/codeArtifact";
import {
  EC_REGISTER_KINDS,
  EC_REGISTER_STATUSES,
  ECRegisterChip,
  ECRegisterEntry,
  ECRegisterFile,
  type ECRegisterKind,
} from "@/core/codeAnalysis/ecRegisterRegistry";
import {
  GUID_KINDS,
  GuidEntry,
  GuidName,
  type GuidRegistry,
  GuidSource,
} from "@/core/codeAnalysis/guidRegistry";
import { type Encoded, readJSON } from "@/core/codeAnalysis/json";
import { LibraryCode } from "@/core/codeAnalysis/libraryCode";
import { LibraryEntryParts } from "@/core/codeAnalysis/libraryEntryParts";
import {
  LibraryBody,
  LibraryCitation,
  LibraryIndex,
  type LibrarySource,
  type LibraryTakenOut,
  type LibraryVariant,
} from "@/core/codeAnalysis/libraryIndex";
import type { SHA256Digest } from "@/core/codeAnalysis/models";
import { compareStrings, swiftInt } from "@/core/codeAnalysis/swiftStrings";
import { type CodeAnalyses, type CodeRegistries, codeAnalyses } from "@/tools/codeAnalysisSource";

/**
 * The shared registries an agent reads beside a module's code: the library functions, the GUID
 * names and an EC chip's register names (`library_registry`, `guid_registry`,
 * `register_registry`). Each reads the store the app reads, as it is when the call comes.
 *
 * @web-only the registry tools of upstream's `CodeReadings`, on a file of their own: the class's
 * file holds `code_query` and `code_modules`
 */

/** An encoded value as an answer holds it: a member left undefined is left out. */
function jsonOf(value: Encoded | undefined): Json {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map((item: Encoded) => jsonOf(item));
  if (typeof value === "object") {
    const object: { [key: string]: Json } = {};
    for (const [key, member] of Object.entries(value)) {
      if (member !== undefined) object[key] = jsonOf(member);
    }
    return object;
  }
  return value;
}

/**
 * A key as `JSONEncoder.KeyEncodingStrategy.convertToSnakeCase` writes it: each word that starts
 * with a capital, or a run of capitals before one, lowered and joined by `_`.
 *
 * @web-only Foundation's strategy, which upstream's encoder is given
 */
export function snakeCased(key: string): string {
  if (key === "") return key;
  const isUpper = (character: string | undefined) =>
    character !== undefined && /\p{Lu}/u.test(character);
  const isLower = (character: string | undefined) =>
    character !== undefined && /\p{Ll}/u.test(character);
  const characters = Array.from(key);
  const words: string[][] = [];
  let wordStart = 0;
  let search = 1;
  while (true) {
    let upper = search;
    while (upper < characters.length && !isUpper(characters[upper])) upper += 1;
    if (upper >= characters.length) break;
    words.push(characters.slice(wordStart, upper));
    let lower = upper;
    while (lower < characters.length && !isLower(characters[lower])) lower += 1;
    if (lower >= characters.length) {
      wordStart = upper;
      search = characters.length;
      break;
    }
    if (lower === upper + 1) {
      wordStart = upper;
    } else {
      words.push(characters.slice(upper, lower - 1));
      wordStart = lower - 1;
    }
    search = lower + 1;
  }
  words.push(characters.slice(wordStart));
  return words.map((word) => word.join("").toLowerCase()).join("_");
}

/** `value` with every key snake-cased, as `convertToSnakeCase` encodes a value's keys. */
function snakeCasedJSON(value: Json): Json {
  if (Array.isArray(value)) return value.map(snakeCasedJSON);
  if (value !== null && typeof value === "object") {
    const object: { [key: string]: Json } = {};
    for (const [key, member] of Object.entries(value))
      object[snakeCased(key)] = snakeCasedJSON(member);
    return object;
  }
  return value;
}

/** Swift's `<` over the members of two tuples of strings. */
function byStrings(left: readonly string[], right: readonly string[]): number {
  for (let at = 0; at < left.length; at++) {
    const order = compareStrings(left[at] ?? "", right[at] ?? "");
    if (order !== 0) return order;
  }
  return 0;
}

/** The entry of id `id`; undefined for one the index does not hold. */
const entryOf = (index: LibraryIndex, id: string) =>
  Object.hasOwn(index.entries, id) ? index.entries[id] : undefined;

/** The registries of the store the app reads; undefined where it reads none. */
const registriesOf = (analyses: CodeAnalyses): CodeRegistries | undefined => analyses.registries;

/** What a list says when there is no store to read. */
const NO_STORE: Json = { entries: [], total: 0 };

// MARK: - The library registry

/**
 * The shared registry of library functions (`Design/LIBRARY_REGISTRY_PLAN.md`): its entries, or
 * one entry with its review and its versions.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.libraryTool
 */
export function libraryTool(): AgentTool {
  return agentTool({
    name: "library_registry",
    title: "Read the library function registry",
    description:
      "The shared registry of library functions: one entry per function body (its Function ID " +
      "hashes), holding the review of an EDK2, AGESA (`amd`) or Intel FSP/RC (`intel`) library " +
      "routine as one module published it, for every module whose function has the same body. " +
      "Without `id`: the entries — `id`, `name`, `kind`, `version`, where the current version came " +
      "from (`source`: module, address, revision) and how many bodies it covers (`variants`, which is not how many modules hold it) — " +
      "narrowed by `search` (a part of the name) and `kind`, sorted by name. `show` lists instead " +
      "`taken_out`, the bodies given back to their modules and why, or `sources`, the citations by " +
      "body, narrowed the same way. Every list is paged by `limit` and `after`, and every answer " +
      "says `total`, `taken_out_total` and `sources_total`. With `id`: that entry, or a taken-out one, with its " +
      "`review`'s header (signature, calling convention, parameters, plate) and its `history` of " +
      "versions, each with the module that published it and, for a version taken over another " +
      "module's, the reason. The rest of the review is read apart: `function_parts` says how large " +
      "each part is, and `part` reads one — `c`, the recorded function's C, whole; `comments` (step " +
      "comments by offset from the entry), `locals` (by storage), `constants`, `c_sites`, " +
      "`instructions`, `c_spans` and `c_fields` paged. `verbose: true` answers " +
      "the review with everything but `instructions`, `c_spans` and `c_fields`. `review.body.size`, in hex at the head of the `id`, is Function ID's count of code " +
      "units, not bytes: in practice the instructions without the calls. A name on a decompiler " +
      "temporary (`HASH:`, `unique:` storage) stays the module's and does not reach `review.locals`. " +
      "`libraries` says which library depends on which; a function calls only functions of its own library or of one it depends on. " +
      "A publish takes a review's `ghidra_library_candidate` functions here, and a module then holds a link.",
    inputSchema: AgentSchema.object({
      id: AgentSchema.string("An entry's id, as the list gives it, for the entry itself."),
      search: AgentSchema.string("Only entries whose name holds this text, any case."),
      kind: AgentSchema.choice(LibraryKind.allCases, "Only entries of this kind."),
      show: AgentSchema.choice(
        ["entries", "taken_out", "sources"],
        "Which list. Default: entries."
      ),
      part: AgentSchema.choice(
        LibraryEntryParts.allNames,
        "With `id`: one part of the entry's review. `instructions` is the registry's code: each at its offset in the function, what it calls by the name that function has now."
      ),
      verbose: AgentSchema.boolean(
        "With `id`: the review with its C, constants, locals and comments, as before parts."
      ),
      body: AgentSchema.string(
        "With `part: instructions`: which of the entry's bodies. The first when not given."
      ),
      limit: AgentSchema.limit(200, 1000),
      after: AgentSchema.string("The `next` of the page before."),
    }),
    run: async (call) => jsonAnswer(await library(call.arguments, call.signal)),
  });
}

/** A version's source, as every list names it. */
function sourceItem(source: LibrarySource): Json {
  return {
    module: source.module.hex,
    address: source.address,
    rev: source.rev ?? null,
    by: source.by ?? null,
  };
}

function citationItem(cited: LibraryCitation): Json {
  return {
    file: cited.file,
    line: cited.line,
    note: cited.note ?? null,
    by: cited.by ?? null,
    at: cited.at,
  };
}

function takenOutItem(body: string, out: LibraryTakenOut): Json {
  return {
    body,
    id: out.id,
    name: out.name,
    kind: out.kind,
    version: out.version,
    reason: out.reason,
    by: out.by ?? null,
    at: out.at,
  };
}

/**
 * The registry's answer: the list asked for, or one entry.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.library
 * @upstream-differs the store is read through the app (`codeAnalyses().registries`), its objects
 * one request each
 */
async function library(args: AgentArguments, signal: CancelSignal): Promise<Json> {
  const analyses = codeAnalyses();
  const id = args.optionalString("id");
  const search = args.optionalString("search")?.toLowerCase();
  const kind = args.optionalString("kind");
  const limit = args.limit(200, 1000);
  const show = args.choice("show", ["entries", "taken_out", "sources"], "entries");
  const part = args.optionalString("part");
  if (part !== undefined && !LibraryEntryParts.allNames.includes(part)) {
    throw new AgentToolError(`\`part\` is one of ${LibraryEntryParts.allNames.join(", ")}.`);
  }
  const verbose = args.bool("verbose", false);
  if (part !== undefined && id === undefined) {
    throw new AgentToolError("`part` reads one entry: give its `id`.");
  }
  const store = registriesOf(analyses);
  if (store === undefined) return NO_STORE;
  const index = await store.library();
  throwIfCancelled(signal);
  if (index === undefined) return NO_STORE;
  // Read through the registries, which refuse in English whatever the interface's language.
  const object = (digest: SHA256Digest) => store.object(digest);

  /** A body's citations, and those later calls replaced or removed. */
  const citations = (body: string): { [key: string]: Json } => {
    const held = index.sources?.[body];
    const row: { [key: string]: Json } = {
      citations: (held === undefined ? [] : LibraryCitation.all(held)).map(citationItem),
    };
    const changes = index.sourceChanges?.[body];
    if (changes !== undefined) {
      row.citation_changes = changes.map((change) => ({
        action: change.action,
        old: citationItem(change.old),
        by: change.by ?? null,
        at: change.at,
      }));
    }
    return row;
  };

  /** The entry's versions; undefined where the store keeps no history of it. */
  const history = async (entry: string): Promise<Json | undefined> => {
    // A mirror copies the index only: the history is the server's.
    const read = await store.libraryHistory(entry);
    throwIfCancelled(signal);
    return read?.versions.map((version) => {
      const row: { [key: string]: Json } = {
        version: version.version,
        source: sourceItem(version.source),
        reason: version.reason ?? null,
        recorded_at: version.recordedAt,
      };
      if (version.changedFrom !== undefined) row.changed_from = version.changedFrom.hex;
      return row;
    });
  };

  /** One page of a part of the recorded function. */
  const pageOf = async (
    asked: string,
    entry: string,
    version: number,
    review: SHA256Digest,
    variants: readonly LibraryVariant[]
  ): Promise<Json> => {
    let items: Json[] | undefined;
    // The code a body has in the registry: by place in the function, and what it calls by the
    // name it has now.
    const wanted = args.optionalString("body");
    if (
      wanted !== undefined &&
      !variants.some((variant) => LibraryBody.key(variant.body) === wanted)
    ) {
      throw new AgentToolError(`The entry ${entry} has no body ${wanted}.`);
    }
    const digest =
      asked === "instructions"
        ? variants.find(
            (variant) => wanted === undefined || LibraryBody.key(variant.body) === wanted
          )?.code
        : undefined;
    if (digest !== undefined) {
      const listing = LibraryCode.listing(
        await object(digest),
        (callee) => entryOf(index, callee)?.name
      );
      if (listing !== undefined) items = listing as Json[];
    }
    if (items === undefined) {
      const data = await object(review);
      const text = LibraryEntryParts.part(asked, data);
      if (text === undefined) throw new AgentToolError(`The entry ${entry} has no \`${asked}\`.`);
      const value = readJSON(text) as Json;
      // C, comments: one piece, answered whole.
      if (!Array.isArray(value)) return { id: entry, version, part: asked, value };
      items = value;
    }
    throwIfCancelled(signal);
    const page = new AgentPage(
      args,
      AgentPage.fingerprint([entry, version, asked]),
      "The entry changed since that page; ask again without `after`."
    );
    return page.answer(
      { id: entry, version, part: asked, total: items.length },
      "items",
      items.slice(page.first, page.first + limit),
      items.length,
      args.answerBound
    );
  };

  /** The review for an entry's answer, and what was left out of it. */
  const put = async (digest: SHA256Digest, answer: { [key: string]: Json }): Promise<void> => {
    let data: Uint8Array;
    try {
      data = await object(digest);
    } catch {
      return;
    }
    throwIfCancelled(signal);
    const { review, parts } = verbose
      ? LibraryEntryParts.lighter(data)
      : LibraryEntryParts.header(data);
    try {
      answer.review = readJSON(review) as Json;
    } catch {
      // Left out, as upstream's `try?` leaves it.
    }
    const sizes = Object.entries(parts);
    if (sizes.length > 0) {
      answer.function_parts = Object.fromEntries(
        sizes.map(([name, size]) => [name, { items: size.items, bytes: size.bytes }])
      );
    }
  };

  const allTakenOut = Object.entries(index.takenOut ?? {}).sort(([left], [right]) =>
    compareStrings(left, right)
  );
  if (id !== undefined && entryOf(index, id) === undefined) {
    const bodies = allTakenOut.filter(([, out]) => out.id === id);
    const last = bodies[0]?.[1];
    if (last === undefined) {
      throw new AgentToolError(
        `The registry has no entry ${id}: \`library_registry\` without \`id\` lists them.`
      );
    }
    if (part !== undefined) {
      return pageOf(
        part,
        id,
        last.version,
        last.entry,
        bodies.map(([, out]) => out.variant)
      );
    }
    const answer: { [key: string]: Json } = {
      id,
      name: last.name,
      kind: last.kind,
      version: last.version,
      taken_out: bodies.map(([body, out]) => takenOutItem(body, out)),
    };
    await put(last.entry, answer);
    const versions = await history(id);
    if (versions !== undefined) answer.history = versions;
    return answer;
  }
  if (id !== undefined) {
    const entry = entryOf(index, id);
    if (entry === undefined) {
      throw new AgentToolError(
        `The registry has no entry ${id}: \`library_registry\` without \`id\` lists them.`
      );
    }
    if (part !== undefined) {
      return pageOf(part, id, entry.version, entry.entry, entry.variants);
    }
    const answer: { [key: string]: Json } = {
      id,
      name: entry.name,
      kind: entry.kind,
      version: entry.version,
      source: sourceItem(entry.source),
      variants: entry.variants.map((variant) => ({
        ...citations(LibraryBody.key(variant.body)),
        body: LibraryBody.key(variant.body),
        module: variant.module.hex,
      })),
    };
    await put(entry.entry, answer);
    const versions = await history(id);
    if (versions !== undefined) answer.history = versions;
    return answer;
  }
  const matches = (name: string, held: string): boolean =>
    (kind === undefined || held === kind) &&
    (search === undefined || name.toLowerCase().includes(search));
  const matching = Object.entries(index.entries)
    .filter(([, entry]) => matches(entry.name, entry.kind))
    .sort(([leftID, left], [rightID, right]) =>
      byStrings([left.name, leftID], [right.name, rightID])
    );
  const takenOutRows = allTakenOut.filter(([, out]) => matches(out.name, out.kind));
  // Narrowed, a citation goes with the body it is for; one for a body the registry has not met
  // yet has no name to match.
  const narrowed = search !== undefined || kind !== undefined;
  const bodies = new Set([
    ...matching.flatMap(([, entry]) =>
      entry.variants.map((variant) => LibraryBody.key(variant.body))
    ),
    ...takenOutRows.map(([body]) => body),
  ]);
  const citationRows = Object.keys(index.sources ?? {})
    .sort(compareStrings)
    .filter((body) => !narrowed || bodies.has(body));
  const count =
    show === "taken_out"
      ? takenOutRows.length
      : show === "sources"
        ? citationRows.length
        : matching.length;
  // Only the page's rows are made: a registry of thousands lists a page of them.
  const rowsOf = (first: number, end: number): Json[] => {
    switch (show) {
      case "taken_out":
        return takenOutRows.slice(first, end).map(([body, out]) => takenOutItem(body, out));
      case "sources":
        return citationRows.slice(first, end).map((body) => ({ ...citations(body), body }));
      default:
        return matching.slice(first, end).map(([entryID, entry]) => ({
          id: entryID,
          name: entry.name,
          kind: entry.kind,
          version: entry.version,
          source: sourceItem(entry.source),
          variants: entry.variants.length,
        }));
    }
  };
  const page = new AgentPage(
    args,
    AgentPage.fingerprint([show, search, kind, String(count)]),
    "The registry changed since that page, or the question did; ask again without `after`."
  );
  const libraries = Object.fromEntries(
    Object.entries(LibraryIndex.declaredLibraries(index)).map(([name, definition]) => [
      name,
      { depends_on: [...definition.dependsOn].sort(compareStrings) },
    ])
  );
  return page.answer(
    {
      libraries,
      total: matching.length,
      taken_out_total: takenOutRows.length,
      sources_total: citationRows.length,
    },
    show,
    rowsOf(page.first, page.first + limit),
    count,
    args.answerBound
  );
}

// MARK: - The GUID registry

/**
 * The shared registry of GUID names (`GuidRegistry`): its entries, or one entry with its versions
 * and the places reviews cite it.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Guids.swift#CodeReadings.guidTool
 */
export function guidTool(): AgentTool {
  return agentTool({
    name: "guid_registry",
    title: "Read the GUID name registry",
    description:
      "The shared registry of GUID names: one name for each GUID a review names in a module's " +
      "code — a PPI, a protocol, a HOB, a variable's vendor GUID, an event group, a configuration " +
      "table — in EDK2's variable form, `gEfiPeiMemoryDiscoveredPpiGuid`. Each entry says where " +
      "its name comes from (`source`): `edk2`, a `.dec` file of the pinned tag with its line, or " +
      "`review`, the module and the address where the code shows what the GUID is. A name " +
      "`gUnknown…` is a placeholder: the GUID's role is known, its name is not. Without `guid`: " +
      "the entries — `guid`, `name`, `kind`, `source`, `version` — narrowed by `search` (a part " +
      "of the name, or the start of the GUID), `kind` and `source`, sorted by name, paged by " +
      "`limit` and `after`. With `guid`: that entry, with its `note`, the `citations` (every " +
      "module and address a review named it with this name) and its `history`, each earlier " +
      "version with who replaced it and why. Name a GUID in a review as the registry does; a " +
      "GUID it does not hold is added with `ghidra_guid_add` where the server offers it.",
    inputSchema: AgentSchema.object({
      guid: AgentSchema.string("A GUID, 8-4-4-4-12, for its entry."),
      search: AgentSchema.string(
        "Only entries whose name holds this text, any case, or whose GUID starts with it."
      ),
      kind: AgentSchema.choice(GUID_KINDS, "Only entries of this kind."),
      source: AgentSchema.choice(["edk2", "review"], "Only entries whose name comes from here."),
      limit: AgentSchema.limit(200, 1000),
      after: AgentSchema.string("The `next` of the page before."),
    }),
    run: async (call) => jsonAnswer(await guids(call.arguments, call.signal)),
  });
}

/** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Guids.swift#CodeReadings.guids */
async function guids(args: AgentArguments, signal: CancelSignal): Promise<Json> {
  const guid = args.optionalString("guid");
  const search = args.optionalString("search")?.toLowerCase();
  const kind = args.optionalString("kind");
  const source = args.optionalString("source");
  const limit = args.limit(200, 1000);
  if (kind !== undefined && !(GUID_KINDS as readonly string[]).includes(kind)) {
    throw new AgentToolError(`\`kind\` is one of ${GUID_KINDS.join(", ")}.`);
  }
  const store = registriesOf(codeAnalyses());
  if (store === undefined) return NO_STORE;
  const registry: GuidRegistry | undefined = await store.guids();
  throwIfCancelled(signal);
  if (registry === undefined) return NO_STORE;
  if (guid !== undefined) {
    const key = GuidName.canonicalGUID(guid);
    if (key === undefined) throw new AgentToolError("`guid` is 8-4-4-4-12 hex digits.");
    const entry = Object.hasOwn(registry.entries, key) ? registry.entries[key] : undefined;
    if (entry === undefined) {
      throw new AgentToolError(
        `The registry has no ${key}: \`guid_registry\` without \`guid\` lists what it holds.`
      );
    }
    const answer = jsonOf(GuidEntry.encode(entry)) as { [key: string]: Json };
    return { ...answer, guid: key };
  }
  const matching = Object.entries(registry.entries)
    .filter(
      ([key, entry]) =>
        (kind === undefined || entry.kind === kind) &&
        (source === undefined || entry.source.kind === source) &&
        (search === undefined ||
          entry.name.toLowerCase().includes(search) ||
          key.toLowerCase().startsWith(search))
    )
    .sort(([leftKey, left], [rightKey, right]) =>
      byStrings([left.name, leftKey], [right.name, rightKey])
    );
  const page = new AgentPage(
    args,
    AgentPage.fingerprint([search, kind, source, String(matching.length)]),
    "The registry changed since that page, or the question did; ask again without `after`."
  );
  // Only the page's rows are made.
  const rows: Json[] = matching.slice(page.first, page.first + limit).map(([key, entry]) => ({
    guid: key,
    name: entry.name,
    kind: entry.kind,
    source: jsonOf(GuidSource.encode(entry.source)),
    version: entry.version,
  }));
  return page.answer(
    { total: matching.length, registry_total: Object.keys(registry.entries).length },
    "entries",
    rows,
    matching.length,
    args.answerBound
  );
}

// MARK: - The register registry

/**
 * The shared registry of an EC chip's register and interrupt names (`ECRegisterFile`): its
 * entries, or one entry with its history.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Registers.swift#CodeReadings.registerTool
 */
export function registerTool(): AgentTool {
  return agentTool({
    name: "register_registry",
    title: "Read the EC register registry",
    description:
      "The shared registry of an EC chip model's register and interrupt names: one name for each " +
      "register address and each interrupt number, kept once for every review of that chip's " +
      "firmware. The file has a `version` that rises with every change; cite it as `stamp` " +
      "(`it8227e@12`). Each entry's `status` says how far its name is known: `published` (the " +
      "chip's published headers, confirmed for this model), `firmware` (shown by this model's " +
      "firmware: module and code addresses in `evidence`), `guess` (a review's reading, with its " +
      "evidence) or `unverified` (a related chip's published name, not checked for this model). " +
      "Without `address` or `irq`: the entries — `kind`, `key`, `name`, `aliases`, `width`, " +
      "`block`, `status`, `changed_in` — narrowed by `kind`, `search` (a part of a name, any case), " +
      "`status`, `block` and `since_version` (changed in that version or later), sorted by key, " +
      "paged by `limit` and `after`. With `address` or `irq`: that entry whole — its `current` " +
      "state with description, bits and evidence, and its `history`, each earlier state stamped " +
      "with the version it took effect in and the one it was replaced in.",
    inputSchema: AgentSchema.object({
      chip: AgentSchema.string('The chip model. Default "it8227e".'),
      address: AgentSchema.string('A register\'s address in hex, "0xF01C00", for its entry.'),
      irq: AgentSchema.integer("An interrupt's number, for its entry."),
      kind: AgentSchema.choice(EC_REGISTER_KINDS, "Only registers, or only interrupts."),
      search: AgentSchema.string(
        "Only entries with a name or alias that holds this text, any case."
      ),
      status: AgentSchema.choice(EC_REGISTER_STATUSES, "Only entries of this status."),
      block: AgentSchema.string('Only registers of this block, "SMB".'),
      since_version: AgentSchema.integer("Only entries changed in this version or later."),
      limit: AgentSchema.limit(200, 1000),
      after: AgentSchema.string("The `next` of the page before."),
    }),
    run: async (call) => jsonAnswer(await registers(call.arguments, call.signal)),
  });
}

/** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Registers.swift#CodeReadings.registers */
async function registers(args: AgentArguments, signal: CancelSignal): Promise<Json> {
  const chip = args.optionalString("chip") ?? ECRegisterChip.it8227e.id;
  if (ECRegisterChip.named(chip) === undefined) {
    throw new AgentToolError(
      `No register registry for chip ${chip}: known are ` +
        `${ECRegisterChip.all.map((each) => each.id).join(", ")}.`
    );
  }
  const address = args.optionalString("address");
  const irq = args.has("irq") ? args.integer("irq") : undefined;
  const kindText = args.optionalString("kind");
  const search = args.optionalString("search")?.toLowerCase();
  const statusText = args.optionalString("status");
  const block = args.optionalString("block");
  const since = args.has("since_version") ? args.integer("since_version") : undefined;
  const limit = args.limit(200, 1000);
  if (address !== undefined && irq !== undefined) {
    throw new AgentToolError("Name an `address` or an `irq`, not both.");
  }
  if (kindText !== undefined && !(EC_REGISTER_KINDS as readonly string[]).includes(kindText)) {
    throw new AgentToolError(`\`kind\` is one of ${EC_REGISTER_KINDS.join(", ")}.`);
  }
  if (
    statusText !== undefined &&
    !(EC_REGISTER_STATUSES as readonly string[]).includes(statusText)
  ) {
    throw new AgentToolError(`\`status\` is one of ${EC_REGISTER_STATUSES.join(", ")}.`);
  }
  let file: ECRegisterFile | undefined;
  try {
    file = await registriesOf(codeAnalyses())?.registerFile(chip);
  } catch {
    file = undefined;
  }
  throwIfCancelled(signal);
  const read = file ?? ECRegisterFile.make(chip);
  const head: { [key: string]: Json } = {
    chip: read.chip,
    version: read.version,
    stamp: ECRegisterFile.stamp(read),
  };
  if (address !== undefined || irq !== undefined) {
    const kind: ECRegisterKind = address !== undefined ? "register" : "irq";
    // An address that does not parse is refused, never passed over for the irq.
    const named =
      address !== undefined
        ? ECRegisterFile.keyParsing("register", address)
        : irq !== undefined && irq >= 0
          ? ECRegisterFile.key("irq", BigInt(irq))
          : undefined;
    if (named === undefined) {
      throw new AgentToolError(
        address !== undefined ? "`address` is a hex address." : "`irq` is a number from 0."
      );
    }
    const entries = ECRegisterFile.entries(read, kind);
    const entry = Object.hasOwn(entries, named) ? entries[named] : undefined;
    if (entry === undefined) {
      throw new AgentToolError(
        `The ${read.chip} registry has no ${kind} ${named}: ` +
          "`register_registry` without `address` or `irq` lists what it holds."
      );
    }
    const fields = snakeCasedJSON(jsonOf(ECRegisterEntry.encode(entry))) as {
      [key: string]: Json;
    };
    return { ...head, kind, key: named, ...fields };
  }
  const kinds: readonly ECRegisterKind[] =
    kindText === undefined ? EC_REGISTER_KINDS : [kindText as ECRegisterKind];
  const rows: [ECRegisterKind, string, ECRegisterEntry][] = [];
  for (const kind of kinds) {
    const matching = Object.entries(ECRegisterFile.standing(read, kind)).filter(([, entry]) => {
      const state = entry.current;
      return (
        (statusText === undefined || state.status === statusText) &&
        (block === undefined ||
          (state.block !== undefined && state.block.toLowerCase() === block.toLowerCase())) &&
        (since === undefined || state.changedIn >= since) &&
        (search === undefined ||
          [state.name, ...(state.aliases ?? [])].some((name) =>
            name.toLowerCase().includes(search)
          ))
      );
    });
    const sorted = matching.sort(([left], [right]) =>
      kind === "irq" ? (swiftInt(left) ?? 0) - (swiftInt(right) ?? 0) : compareStrings(left, right)
    );
    for (const [key, entry] of sorted) rows.push([kind, key, entry]);
  }
  const page = new AgentPage(
    args,
    AgentPage.fingerprint([
      chip,
      kindText,
      search,
      statusText,
      block,
      since === undefined ? undefined : String(since),
      String(read.version),
    ]),
    "The registry changed since that page, or the question did; ask again without `after`."
  );
  // Only the page's rows are made.
  const items: Json[] = rows.slice(page.first, page.first + limit).map(([kind, key, entry]) => {
    const state = entry.current;
    const row: { [key: string]: Json } = {
      kind,
      key,
      name: state.name,
      status: state.status,
      changed_in: state.changedIn,
    };
    if (state.aliases !== undefined) row.aliases = [...state.aliases];
    if (state.width !== undefined) row.width = state.width;
    if (state.block !== undefined) row.block = state.block;
    return row;
  });
  return page.answer(
    { ...head, total: rows.length },
    "entries",
    items,
    rows.length,
    args.answerBound
  );
}
