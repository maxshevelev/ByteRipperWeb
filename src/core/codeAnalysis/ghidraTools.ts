import { AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import {
  type AgentAnswer,
  type AgentCall,
  type AgentTool,
  type AgentToolAnnotations,
  AgentToolError,
  type CancelSignal,
  EDIT,
  READ_ONLY,
} from "@/core/agent/agentTool";
import { type Json, utf8Length } from "@/core/agent/json";
import {
  type GhidraBackend,
  GhidraCallCancelled,
  GhidraHostError,
} from "@/core/codeAnalysis/ghidraBackend";
import { JSONNumber, readJSON } from "@/core/codeAnalysis/json";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import type { StoreSignal } from "@/core/codeAnalysis/remoteStore";
import { characters, prefixCharacters } from "@/core/codeAnalysis/swiftStrings";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * The agent's tools for a review in Ghidra (`Design/SERVER_PLAN.md` §6.4): the same list as on the
 * server's `/mcp`, over the analysis server's `GhidraBackend`. An agent takes a module into work
 * with `ghidra_take` and gives it back with `ghidra_done`; the owner's own lease token stays inside
 * the host.
 *
 * Names, descriptions and schemas are read by a model and stay in English.
 *
 * They run in the desktop shell's main process, the agent service's own tools (10f): a call goes
 * to the server Settings ▸ Code Analysis names at that moment, and none goes through a page.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools
 */

/**
 * A value of the server's JSON as the tools read it: a number keeps its text (`JSONNumber`), as
 * upstream's `JSONValue` keeps an integer an integer.
 *
 * @web-only upstream's `JSONValue`; `JSON.parse` keeps no 64-bit integer
 */
export type GhidraValue =
  | null
  | boolean
  | string
  | number
  | JSONNumber
  | GhidraValue[]
  | { [key: string]: GhidraValue };

/**
 * What a Ghidra tool answers before it goes to the service: the server's JSON as it read it, or
 * its text when it is none.
 *
 * @web-only upstream's `AgentAnswer` holds the `JSONValue`; here the answer goes to the service as
 * its text (`GhidraTools.agentTool`), the service's code knowing nothing of `JSONNumber`
 */
export type GhidraAnswer =
  | { readonly kind: "json"; readonly value: GhidraValue }
  | { readonly kind: "text"; readonly text: string };

/** A Ghidra tool: an agent's tool answering `GhidraAnswer`. */
export interface GhidraTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Json;
  readonly annotations: AgentToolAnnotations;
  readonly run: (call: AgentCall) => Promise<GhidraAnswer>;
}

const isRecord = (value: GhidraValue | undefined): value is { [key: string]: GhidraValue } =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof JSONNumber);

/**
 * `value` as compact JSON, as upstream's `JSONValue.encoded` writes it — an integer as its digits,
 * whole, a number with a fraction as a double, no `/` escaped — with its keys sorted by their
 * UTF-16 code units. That order is ours: Foundation's `.sortedKeys` orders `a2` before `a10` and
 * `B` after `a`; the agent reads a member by its name.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/JSONValue.swift#JSONValue.encoded
 */
export function encodedGhidraValue(value: GhidraValue | undefined): string {
  const out: string[] = [];
  const write = (item: GhidraValue | undefined): void => {
    if (item === undefined || item === null) out.push("null");
    else if (typeof item === "boolean") out.push(item ? "true" : "false");
    else if (item instanceof JSONNumber) out.push(numberText(item));
    else if (typeof item === "number") out.push(Number.isFinite(item) ? String(item) : "null");
    else if (typeof item === "string") out.push(JSON.stringify(item));
    else if (Array.isArray(item)) {
      out.push("[");
      item.forEach((one, index) => {
        if (index > 0) out.push(",");
        write(one);
      });
      out.push("]");
    } else {
      const keys = Object.keys(item)
        .filter((key) => item[key] !== undefined)
        .sort();
      out.push("{");
      keys.forEach((key, index) => {
        if (index > 0) out.push(",");
        out.push(JSON.stringify(key), ":");
        write(item[key]);
      });
      out.push("}");
    }
  };
  write(value);
  return out.join("");
}

/**
 * A number as `JSONValue` holds it: an integer `Int64` holds as its digits, anything else as the
 * double it is.
 */
function numberText(number: JSONNumber): string {
  const integer = !number.isFloatingPoint && BigInt(number.source) === number.int64;
  if (integer) return number.int64.toString();
  return Number.isFinite(number.double) ? String(number.double) : "null";
}

/** The server's answer read as JSON, or undefined when it is none. */
function parsed(data: Uint8Array): GhidraValue | undefined {
  try {
    return readJSON(data, { exactNumbers: true }) as GhidraValue;
  } catch {
    return undefined;
  }
}

/**
 * The call's signal as the backend takes it: a withdrawn call breaks its request off.
 *
 * @web-only upstream's calls end with Swift's task cancellation
 */
function storeSignal(signal: CancelSignal): StoreSignal | undefined {
  const { addEventListener, removeEventListener } = signal;
  if (addEventListener === undefined || removeEventListener === undefined) return undefined;
  return signal as StoreSignal;
}

/**
 * The registry's warning that the open could not apply its matches.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost.swift#GhidraHost.PublishWarning.Code.librarySettle
 */
const LIBRARY_SETTLE = "library_settle";

/**
 * What `ghidra_create` says it carried out when a stop ends it after the registry's apply.
 *
 * @web-only upstream's calls are not stopped by a change of the setting
 */
const APPLIED_BEFORE_THE_END =
  "The module was opened and the library registry's matches were applied to it before the call ended; what came after was not done:";

/**
 * What `ghidra_take` says it carried out when a stop ends it after the lease.
 *
 * @web-only upstream's calls are not stopped by a change of the setting
 */
const TAKEN_BEFORE_THE_END =
  "The module was taken into work before the call ended, and its reviewer was not named on the review board:";

/** A value as Swift's `as? Int` reads a number of `JSONSerialization`: one that is whole. */
function integerValue(value: GhidraValue | undefined): number | undefined {
  if (value instanceof JSONNumber) {
    const number = value.double;
    return Number.isInteger(number) ? number : undefined;
  }
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

/** Upstream's `String(format: "0x%llX", value)`. */
const hex = (value: bigint): string => `0x${value.toString(16).toUpperCase()}`;

export const GhidraTools = {
  /**
   * The tools this step serves, compact by default and `verbose` for the owner's answer as it is,
   * each answering the service in text.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.tools
   * @upstream-differs the reads, the lease and the publish, until the writes (10h) and the rest
   * (10i, 10j) are ported; `ghidra_create` by `module` alone (`openTool`), until the app's own by a
   * node takes its place (10j)
   */
  tools(backend: GhidraBackend): AgentTool[] {
    const built = (on: GhidraBackend): GhidraTool[] =>
      [
        GhidraTools.modulesTool(on),
        GhidraTools.openTool(on),
        ...GhidraTools.readTools(on),
        GhidraTools.publishTool(on),
        GhidraTools.takeTool(on),
        GhidraTools.doneTool(on),
        GhidraTools.forgetTool(on),
      ].map((tool) => GhidraTools.compacted(tool));
    return built(backend).map((tool, index) =>
      GhidraTools.agentTool({ ...tool, run: GhidraTools.inOneSession(backend, built, index) })
    );
  },

  /**
   * The run of the tool at `index` of `built`, every request of it made through one session of
   * `backend` (`GhidraBackend.session`): all of it to the server it began with, and a stop of the
   * calls ending the whole of it. Every tool of the list runs so, its own code knowing nothing of
   * it.
   *
   * @web-only upstream reads the setting at each call and stops none
   */
  inOneSession(
    backend: GhidraBackend,
    built: (on: GhidraBackend) => GhidraTool[],
    index: number
  ): (call: AgentCall) => Promise<GhidraAnswer> {
    return async (call) => {
      const session = backend.session?.();
      const tool = built(session ?? backend)[index];
      if (tool === undefined) throw new Error("no such tool");
      try {
        return await tool.run(call);
      } finally {
        session?.end();
      }
    };
  },

  /**
   * Whether `error` ends a tool's whole run: the call was stopped by the client — the server
   * changed, the token was refused, the app is closing — or withdrawn by its caller. A step of a
   * run that goes on past a failed request (`opened`, `ghidra_take`) does not go on past this.
   *
   * @web-only
   */
  endsTheRun(error: unknown, signal: { readonly aborted: boolean } | undefined): boolean {
    return (
      signal?.aborted === true ||
      error instanceof GhidraCallCancelled ||
      (error instanceof GhidraHostError && error.stopped)
    );
  },

  /**
   * `tool` as the service runs it: its answer as text.
   *
   * @web-only the service's code knows nothing of `JSONNumber` (`GhidraAnswer`)
   */
  agentTool(tool: GhidraTool): AgentTool {
    return {
      ...tool,
      run: async (call): Promise<AgentAnswer> => {
        const answer = await tool.run(call);
        return {
          kind: "text",
          text: answer.kind === "json" ? encodedGhidraValue(answer.value) : answer.text,
        };
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.moduleProperty */
  moduleProperty: AgentSchema.string(
    "The module: the SHA-256 of its bytes, as `ghidra_modules` lists it."
  ),

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.modulesTool */
  modulesTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_modules",
      title: "List the modules kept in Ghidra",
      description:
        "The modules that have a kept Ghidra project: `module` (SHA-256), `name`, whether an owner is `running`, whether the project holds a review of its own (`reviewed`; entries it only links are none), and its last publish (`published`: artifact, recipe, revision, and `at`, when what is stored last changed). `writes` under `published` counts this project's writes up to that publish, for telling what is still unpublished: it moves at a publish that stores nothing new, and is no figure of the publish itself. `leased` says whether the module is in work, `holder` by whom and `since` since when; `closed` is a lease an administrator closed, until its holder takes the module again. `busy: true` answers only the modules that are leased or have an owner running, under `busy`, with `modules`, how many there are in all, and `all_free: true` when none is. Otherwise the rows come in pages under `modules`, with `total`, how many match, and `next`: pass it back as `after` until it is null. `module` answers that module's row alone, `search` the modules whose name holds the text.",
      inputSchema: AgentSchema.object(
        {
          after: AgentSchema.string("The `next` of the page before."),
          busy: AgentSchema.boolean("Only the modules in work or with an owner running."),
          limit: AgentSchema.integer(
            'The most rows one page holds — a ceiling: a page stops sooner when the answer would pass the size bound, and says so with `truncated: "size"`. Default 100, at most 500.'
          ),
          module: AgentSchema.string(
            "Only this module: the SHA-256 of its bytes, or its first characters."
          ),
          search: AgentSchema.string("Only the modules whose name holds this text, any case."),
        },
        []
      ),
      annotations: READ_ONLY,
      run: async (call) => {
        const busy = call.arguments.bool("busy", false);
        const module = call.arguments.optionalString("module");
        const search = call.arguments.optionalString("search");
        const limit = call.arguments.limit(100, 500);
        const after = call.arguments.optionalString("after");
        return GhidraTools.answer(async () => {
          const data = await backend.listModules(storeSignal(call.signal));
          return busy
            ? GhidraTools.busyModules(data)
            : GhidraTools.pagedModules(data, module, search, limit, after);
        });
      },
    };
  },

  /**
   * The modules a deploy has to wait for — leased, or with an owner running — and how many there
   * are in all: before a restart only that fact is wanted, not every module's row.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.busyModules
   */
  busyModules(data: Uint8Array): GhidraAnswer | Uint8Array {
    const rows = parsed(data);
    if (!Array.isArray(rows) || !rows.every(isRecord)) return data;
    const busy = rows.filter((row) => row.leased === true || row.running === true);
    const answer: { [key: string]: GhidraValue } = {
      all_free: busy.length === 0,
      modules: rows.length,
    };
    if (busy.length > 0) answer.busy = busy;
    return { kind: "json", value: answer };
  },

  /**
   * The bound a page of `ghidra_modules` stays under: below what one answer may carry (96 KiB),
   * with room for what is around the rows.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.modulesPageBound
   */
  modulesPageBound: 80_000,

  /**
   * The rows of `ghidra_modules` that match, one page of them. Every module's row in one answer
   * outgrew the bound at about 170 modules.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.pagedModules
   */
  pagedModules(
    data: Uint8Array,
    module: string | undefined,
    search: string | undefined,
    limit: number,
    after: string | undefined
  ): GhidraAnswer | Uint8Array {
    const rows = parsed(data);
    if (!Array.isArray(rows) || !rows.every(isRecord)) return data;
    const prefix = module?.toLowerCase();
    const text = search?.toLowerCase();
    const matching = rows.filter((row) => {
      if (prefix !== undefined) {
        const id = row.module;
        if (!(typeof id === "string" && id.toLowerCase().startsWith(prefix))) return false;
      }
      if (text !== undefined) {
        const name = row.name;
        if (!(typeof name === "string" && name.toLowerCase().includes(text))) return false;
      }
      return true;
    });
    let start: number;
    if (after !== undefined) {
      const value = /^[+-]?\d+$/u.test(after) ? Number(after) : Number.NaN;
      if (!(Number.isSafeInteger(value) && value >= 0)) {
        throw new GhidraHostError(
          "refused",
          `\`after\` is the \`next\` of the page before: ${after}`,
          {
            status: 400,
          }
        );
      }
      start = Math.min(value, matching.length);
    } else {
      start = 0;
    }
    const page: GhidraValue[] = [];
    let size = 0;
    let bySize = false;
    for (const row of matching.slice(start)) {
      if (page.length >= limit) break;
      // `JSONSerialization` writes a `/` as `\\/`: one byte more for each.
      const text = encodedGhidraValue(row);
      const rowSize = utf8Length(text) + (text.match(/\//gu)?.length ?? 0);
      if (page.length > 0 && size + rowSize > GhidraTools.modulesPageBound) {
        bySize = true;
        break;
      }
      page.push(row);
      size += rowSize + 1;
    }
    const end = start + page.length;
    const answer: { [key: string]: GhidraValue } = {
      modules: page,
      total: matching.length,
      next: end < matching.length ? String(end) : null,
    };
    if (bySize) answer.truncated = "size";
    return { kind: "json", value: answer };
  },

  /**
   * `ghidra_create` by `module`, for a module that has a project already: the by-image half is
   * the server's own.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.openTool
   * @upstream-differs `byImage` is always false here, as the app's list has it; the app's own
   * `ghidra_create` by a node (`GhidraNodeOpen`) takes its place with 10j
   */
  openTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_create",
      title: "Create a module in Ghidra",
      description:
        "Creates the module's project if it has none, and goes on with the one it has otherwise. Starts the module's owner — Ghidra holding its project open — and answers its `hello`: program, functions, whether there are unpublished changes. The owner saves the program when it idles out, is stopped or gets a signal, so work between publishes survives a server restart. While it runs a write is saved within ten seconds as a rule: an owner killed outright or crashed loses at most those, and `writes_lost` says so (`ghidra_take` names each). `language_patch` names the patches of the languages (x86, NDS32) this Ghidra was compiled with, `decompiler_patch` the patch of its decompiler; a stock Ghidra answers neither. A module seen before is opened by `module`.",
      inputSchema: AgentSchema.object({ module: GhidraTools.moduleProperty }),
      annotations: { readOnly: false, destructive: false, idempotent: true },
      run: async (call) => {
        const module = GhidraTools.module(call.arguments);
        const signal = storeSignal(call.signal);
        return GhidraTools.answer(async () =>
          GhidraTools.opened(await backend.openModule(module, signal), module, backend, signal)
        );
      },
    };
  },

  /**
   * `ghidra_create`'s answer: the owner's `hello`, and what the library registry applied to the
   * module as it opened (`library`) — or why it could not (`warnings`): the open stands either way.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.opened
   */
  async opened(
    hello: Uint8Array,
    module: SHA256Digest,
    backend: GhidraBackend,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    const read = parsed(hello);
    if (!isRecord(read)) return hello;
    const object: { [key: string]: GhidraValue } = { ...read };
    // What the open has carried out when a stop ends it after the registry's apply.
    let applied = false;
    const ended = (error: unknown): unknown =>
      applied && error instanceof GhidraHostError
        ? new GhidraHostError("owner", `${APPLIED_BEFORE_THE_END} ${error.message}`, {
            status: error.status,
            rights: error.rights,
            code: error.code,
            stopped: true,
          })
        : error;
    try {
      const data = await backend.library(module, { action: "apply" }, signal);
      applied = true;
      const plan = readJSON(data, { exactNumbers: true }) as GhidraValue;
      if (isRecord(plan) && (integerValue(plan.entries) ?? 0) > 0) {
        object.library = GhidraTools.openSummary(plan);
      }
    } catch (error) {
      if (GhidraTools.endsTheRun(error, signal)) throw error;
      object.warnings = [
        { code: LIBRARY_SETTLE, text: error instanceof Error ? error.message : String(error) },
      ];
    }
    try {
      const review = GhidraTools.reviewSummary(
        await backend.tickets({ action: "read", module: module.hex }, signal)
      );
      if (review !== undefined) object.review = review;
    } catch (error) {
      // No board, or none reached: the open stands without it — unless the run was stopped.
      if (GhidraTools.endsTheRun(error, signal)) throw ended(error);
    }
    // A module opened with no dump known, or by `module`: `catalog` says what it already has, a
    // `walk` source's firmware too (§20.2); null only with no source and no link.
    if (backend.keepsCatalog && object.catalog === undefined) {
      let catalog: GhidraValue = null;
      try {
        const asked = await backend.catalog(encodeUtf8(`{"module":"${module.hex}"}`), signal);
        catalog = GhidraTools.openedCatalog(asked) ?? null;
      } catch (error) {
        if (GhidraTools.endsTheRun(error, signal)) throw ended(error);
        catalog = null;
      }
      object.catalog = catalog;
    }
    return encodeUtf8(encodedGhidraValue(object));
  },

  /**
   * The registry's part of an open's answer: what was applied in full, what changed and what was
   * left, without the functions already current.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.openSummary
   */
  openSummary(plan: { readonly [key: string]: GhidraValue }): { [key: string]: GhidraValue } {
    const summary: { [key: string]: GhidraValue } = {
      entries: plan.entries !== undefined ? plan.entries : 0,
      already_applied: Array.isArray(plan.applied) ? plan.applied.length : 0,
    };
    for (const key of ["results", "edited", "candidates", "released"]) {
      const list = plan[key];
      if (Array.isArray(list) && list.length > 0) summary[key] = list;
    }
    const declined = plan.declined;
    if (Array.isArray(declined) && declined.length > 0) summary.declined = declined.length;
    return summary;
  },

  /**
   * `catalog` for a module opened by `module` (§20.2): what it already has, from `code_catalog`'s
   * answer for it; undefined with no source and no link, or when the catalogue does not know it.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Catalog.swift#GhidraHost.openedCatalog
   */
  openedCatalog(answer: Uint8Array): { [key: string]: GhidraValue } | undefined {
    const read = parsed(answer);
    if (!isRecord(read)) return undefined;
    const object: { [key: string]: GhidraValue } = { ...read };
    const links = Array.isArray(object.links) ? object.links : [];
    const sources = Array.isArray(object.sources) ? object.sources : [];
    if (links.length === 0 && sources.length === 0) return undefined;
    object.firmware = GhidraTools.anyFirmware(object);
    object.source = null;
    delete object.next;
    delete object.catalogue_version;
    return object;
  },

  /**
   * The firmware of any source of a module as the create answers it, the one just recorded first
   * (§20.2).
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Catalog.swift#GhidraHost.anyFirmware
   * @upstream-differs without `first`, which upstream's callers here pass as nil
   */
  anyFirmware(object: { readonly [key: string]: GhidraValue }): GhidraValue {
    const source = object.source;
    if (isRecord(source) && source.firmware !== undefined && source.firmware !== null) {
      return source.firmware;
    }
    const sources = object.sources;
    if (Array.isArray(sources) && sources.every(isRecord)) {
      for (const one of sources) {
        if (one.firmware !== undefined && one.firmware !== null) return one.firmware;
      }
    }
    return null;
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.readTools */
  readTools(backend: GhidraBackend): GhidraTool[] {
    const module = (args: AgentArguments) => GhidraTools.module(args);
    const read = (
      call: AgentCall,
      digest: SHA256Digest,
      path: string,
      query: Record<string, string>
    ) => GhidraTools.answer(() => backend.readCall(digest, path, query, storeSignal(call.signal)));
    const paging = {
      module: GhidraTools.moduleProperty,
      offset: AgentSchema.integer("How many to skip. Default 0."),
      limit: AgentSchema.limit(200, 1000),
    };
    const paged = (name: string, path: string, title: string, description: string): GhidraTool => ({
      name,
      title,
      description,
      inputSchema: AgentSchema.object(paging, ["module"]),
      annotations: READ_ONLY,
      run: async (call) => {
        const args = call.arguments;
        const digest = module(args);
        const query: Record<string, string> = { limit: String(args.limit(200, 1000)) };
        if (args.has("offset")) query.offset = String(args.integer("offset"));
        return read(call, digest, path, query);
      },
    });
    return [
      {
        name: "ghidra_sibling_match",
        title: "Pair two builds of a firmware",
        description:
          "Two builds of one EC firmware, function by function: `source` is the build whose review was published, `module` the other. The shift between them is read from the bytes — `shifts` (`start`, `end` half-open, `delta`), and `unsettled`, where the bytes do not say exactly where it changes. Each of the source's functions, compared at its own instructions with branches and image addresses taken through the shift, is `identical`, `relocated` (only what the shift moves moved), `changed` (`differences`: the source addresses that differ for real) or `unpaired`; `counts` counts them. `missing_in_target` lists the places of paired functions the target's analysis has no function at, `target_only` the target's functions nothing was paired with. `data`: the words outside every function that are pointers the shift moved, and those that changed. Reads the source's last published revision and both programs; writes nothing. What `ghidra_sibling_transfer` carries stands on this.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
            source: AgentSchema.string(
              "The SHA-256 of the build whose published review is compared."
            ),
          },
          ["module", "source"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const source = args.string("source");
          return read(call, digest, "sibling/match", { source });
        },
      },
      {
        name: "ghidra_similar_match",
        title: "Match two firmwares for one chip",
        description:
          "Two EC firmwares for one chip that are not builds of one another (two boards, two compilers): which of `source`'s functions and data are which of `module`'s. Found from what the code does — the registers and RAM a function touches, its constants, its place among calls and in tables of function pointers — never from a name. Both sides are read from their last published revisions — a `module` nobody has reviewed from what its first `ghidra_publish` stored, with `target_revision` null; the `source` needs a published review. Nothing is written. The answer is the pair list `ghidra_sibling_transfer` takes: `functions` (`source_entry`, `target_entry`, `level`, with `score` 0–1, `found_by` and `evidence`, each feature's likeness), `data` (`source_address`, `target_address`, `votes`: the paired functions that use the two alike; 0 for a datum placed between two neighbours that moved alike), and `counts`, `source_unpaired`, `target_unpaired`; `confirmed_ignored` lists a confirmed pair that could not be taken, and why. `same_instructions` pairs are `exact` or `ram`; every other pair is `similar` and is a proposal: read both functions before carrying more than its name. `found_by`: `same_instructions`, `features` (the best both ways, clear of the next), `callee`, `caller`, `table`, `table_rows` (twin bodies told apart by the table rows they point at), `confirmed`.",
        inputSchema: AgentSchema.object(
          {
            confirmed: AgentSchema.strings(
              'Pairs a reviewer confirmed, as "source:target" entries ("0x2C00:0x2C00"): fixed before anything is matched, and the matching grows from them.'
            ),
            current: AgentSchema.boolean(
              "With `pairs_file`: make that list the one `ghidra_sibling_hint` reads for `module`."
            ),
            module: GhidraTools.moduleProperty,
            pairs_file: AgentSchema.string(
              "Also keep the list as this .json file in the server's SiblingPairs folder, for `ghidra_sibling_transfer`'s `pairs_file`. A name, no folder; a name already there is refused. The answer is then the counts and the 20 weakest proposals, not the list."
            ),
            rejected: AgentSchema.strings(
              'Pairs a reviewer rejected, as "source:target": never proposed.'
            ),
            source: AgentSchema.string(
              "The SHA-256 of the firmware whose functions are looked for in `module`."
            ),
            summary: AgentSchema.boolean(
              "Answer the counts and the 20 weakest proposals, not the list: the list of two whole firmwares runs past what one answer carries."
            ),
          },
          ["module", "source"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = { source: args.string("source") };
          for (const name of ["confirmed", "rejected"]) {
            if (args.has(name)) query[name] = args.strings(name).join(",");
          }
          const file = args.optionalString("pairs_file");
          if (file !== undefined) query.pairs_file = file;
          if (args.bool("summary", false)) query.summary = "true";
          if (args.bool("current", false)) query.current = "true";
          return read(call, digest, "similar/match", query);
        },
      },
      {
        name: "ghidra_sibling_hint",
        title: "A function's partner in another firmware",
        description:
          "The function of another firmware a match paired with this one, to read beside it:                     from the pairs file `ghidra_similar_match` kept and marked `current` for `module` (or                     the one named), the partner's `source_entry`, `level`, `score` and `found_by`, and                     from the source's last published revision its name, signature and plate — with `c`,                     its decompiled C. `address` is the function's entry or any address in it. A function                     no pair names answers `sibling: null`. Reads only; the partner's words describe the                     other board.",
        inputSchema: AgentSchema.object(
          {
            address: AgentSchema.string('The function\'s entry, or an address in it ("0xA95E").'),
            c: AgentSchema.boolean("Also answer the partner's decompiled C."),
            module: GhidraTools.moduleProperty,
            pairs_file: AgentSchema.string(
              "A list in the server's SiblingPairs folder to read in place of the current one."
            ),
          },
          ["module", "address"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = { address: args.string("address") };
          const file = args.optionalString("pairs_file");
          if (file !== undefined) query.pairs_file = file;
          if (args.bool("c", false)) query.c = "true";
          return read(call, digest, "sibling/hint", query);
        },
      },
      {
        name: "ghidra_type_uses",
        title: "Find where the modules name a type",
        description:
          "Where every module's last published analysis names a type, whole identifiers only, by its name and its tag together: `modules`, each with `module`, `name`, `revision` and `uses` — `functions` (`entry`, `name`, `in_signature`, `line_count` and the first `lines` of C, comments included), `data` typed with it or whose comment names it, the module's other `types` that name it, and `holds_the_type`. For correcting a name across the modules, before or after `ghidra_type` withdraws it. It reads the store: a module with no project here is found, and writes not yet published are not seen. `modules` is every module that names it; analyses are opened until `limit` functions are listed or 30 s have passed, and the rest have `opened: false` and no `uses`, `not_opened` of them. `functions` counts those of the opened ones, and `truncated` says some were left out. `unreadable` lists modules whose analysis could not be read: whether they name it is not known. The server answers one such question at a time: `busy` means send it again.",
        inputSchema: AgentSchema.object(
          {
            limit: AgentSchema.limit(200, 1000),
            name: AgentSchema.string("The type's name or its tag."),
          },
          ["name"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const name = args.string("name");
          const limit = args.limit(200, 1000);
          return GhidraTools.answer(() => backend.typeUses(name, limit, storeSignal(call.signal)));
        },
      },
      {
        name: "ghidra_functions",
        title: "List a module's functions",
        description:
          'The module\'s functions as Ghidra holds them now: entry, name, name_source, size, signature and `tags`. `name_contains` and `name_source` (a Ghidra source such as USER_DEFINED) narrow the list, `address_from`/`address_to` narrow it by entry. `filter: "unfinished"` keeps what a review has not passed — a parameter or a local Ghidra still names itself, or one still typed `undefined`, or no plate comment — each with `leftovers`, and `summary` says how many of how many; that filter decompiles every function, so it is slow on a large module. `leftovers.local_list` names each local `leftovers.locals` counts — `name`, `type`, `storage`, `first_use` to rename or retype it by, and `why`: `unnamed`, or `untyped` for a named one still typed `undefined`. `leftovers.fragments` counts the register and `unique:` pieces the decompiler splits off while a review types a function — its own artefacts, which do not make a function unfinished, though a name like `uVar1` among them still prints in the C — and `fragment_names` names them; `filter: "fragments"` lists every function that has them. Paged by `offset` and `limit`; `next` says where the next page starts. `library_entry` is the entry a function links to (`state`: linked, or edited when it is dirty: written on since it was bound). While the registry reads through, a row at its entry has the entry\'s name and signature and `text: "registry"`, or `text_unavailable` saying why not; `leftovers`, and so `filter: "unfinished"`, stay the project\'s, and can list a function that reads as its entry.',
        inputSchema: AgentSchema.object(
          {
            address_from: AgentSchema.offset(
              "Only functions whose entry is at or after this address."
            ),
            address_to: AgentSchema.offset(
              "Only functions whose entry is at or before this address."
            ),
            filter: AgentSchema.choice(
              ["unfinished", "fragments"],
              "Only the functions a review has not passed: a placeholder parameter or stored local, or no plate. A decompiler's temporary (`uVar1`) does not count, since some cannot be named; `summary.fragments_only` counts the functions it leaves out with only those left."
            ),
            limit: AgentSchema.limit(200, 1000),
            module: GhidraTools.moduleProperty,
            name_contains: AgentSchema.string("Only functions whose name holds this text."),
            name_source: AgentSchema.string(
              "Only functions from this Ghidra source: DEFAULT, ANALYSIS, IMPORTED, USER_DEFINED."
            ),
            offset: AgentSchema.integer("How many to skip. Default 0."),
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = { limit: String(args.limit(200, 1000)) };
          if (args.has("offset")) query.offset = String(args.integer("offset"));
          const filter = args.optionalString("filter");
          if (filter !== undefined) query.filter = filter;
          const contains = args.optionalString("name_contains");
          if (contains !== undefined) query.name_contains = contains;
          const source = args.optionalString("name_source");
          if (source !== undefined) query.name_source = source;
          const from = args.exactOffset("address_from");
          if (from !== undefined) query.address_from = hex(from);
          const to = args.exactOffset("address_to");
          if (to !== undefined) query.address_to = hex(to);
          return read(call, digest, "functions", query);
        },
      },
      paged(
        "ghidra_gaps",
        "gaps",
        "List the gaps between function bodies",
        "The spans of executable memory between neighbouring function bodies that hold anything but padding (0x00 and 0xFF; on x86 also int3 and nop) — the code the analysis never made a function of, because it cuts a function where a reference points and a body registered in a table, or reached by nothing at all, has none. Each gap says `start`, `end` (half-open: the byte after the gap, `start` + `size`), `size` and `first_bytes` (16); whether its first byte is already an `instruction` or `defined_data`; the `references` into it from outside — `all`, `data`, `code` — with up to eight `reference_targets` and, when something points in with data, `body_at`; whether a body `preceded_by_body` runs into it; and a `verdict`: `data` — what refers in reads a datum that already has its type; `body` — a data reference lands in the gap outside any datum, so something registered it (a callback, a table slot) and `ghidra_function_create` at that target makes it a function, whatever its first bytes look like; `tail` — nothing refers to it and the body before it runs into it, so it is that body's tail and belongs with it, not a function of its own; `unclaimed` — nothing refers to it and no body runs into it; `referenced` — code refers into it, which a function ought to have taken. `count` is how many gaps the module has; paged by `offset` and `limit`."
      ),
      {
        name: "ghidra_function",
        title: "Read one function",
        description:
          "One function as Ghidra holds it now: its signature, its `tags`; its parameters and locals with their `storage` and `first_use` (what `ghidra_rename_variable` names a local by), its plate comment, its `comments` — every comment in the body with its `address`, `kind` (plate, pre, eol, post, repeatable) and `text`, to check against a re-read of the C — what is left to name or type — a name Ghidra made up, or an `undefined` type — (`leftovers`, whose `fragments` are the decompiler's register pieces rather than missing names), and its decompiled C — fresh after every write, ahead of what the app shows until a publish. While the registry reads through, a function at its entry answers the entry's name, signature, plate, comments and C with `text: \"registry\"`, as the store reads it, and `publisher_addresses` lists any name that still carries the address of the module the entry came from; `locals` are the entry's and `parameters` the project's; `project_c_differs: true` says the project's own decompile reads otherwise than that text — a temporary named or typed there before the function was bound again — and a write that changes something makes it `edited`, so the project's C answers and a publish can offer it. Any write in it makes it `edited` (`library_entry.state`): it then answers as Ghidra holds it. A publish that changes its review makes that the entry's next version, for every module that holds it, from any holder. A name or type on a decompiler temporary shows only in the C: from the module the entry's C came from it is the entry's next version when no other module holds the entry, and otherwise stays in this module's project (`library_kept_in_module` in the publish). From any other module it changes nothing. A publish binds the function to the entry again as it then reads, so an edit published before it took effect needs a fresh write to be offered. `text_unavailable` says why a marked function has no `text`: the entry could not be read, or this store has no reading of the function. `summary: true` leaves the C and the equates out, for walking a module without its text. A function the decompiler refuses answers `decompile_error` and `suspects`: the parameters, locals and referenced data whose applied type is a pointer to something that is not a structure — where `PTRSUB off of non structured pointer type` comes from — so the offending symbol is named rather than bisected for. A large function reads within the answer bound in parts: `c_from` and `c_limit` give lines of the C (`c_lines` says which, of how many, and the `next` line to ask for), and `omit` leaves out lists not needed this time.",
        inputSchema: AgentSchema.object(
          {
            address: AgentSchema.string('The function\'s entry address, e.g. "0x68A".'),
            c_from: AgentSchema.integer("The first line of the C to answer, from 1. Default: 1."),
            c_limit: AgentSchema.integer("How many lines of the C to answer. Default: all."),
            explain: AgentSchema.boolean(
              "When the C does not come out, bisect the data the body references: each datum is let go in turn inside a transaction that is rolled back, and the ones after which the C decompiles are named under `explained`. Nothing is kept; a rollback that did not take says so and stops."
            ),
            module: GhidraTools.moduleProperty,
            omit: AgentSchema.strings(
              'Lists to leave out of the answer — locals, leftovers, comments, equates, parameters, data_comments — e.g. ["locals", "leftovers"] for a body with hundreds of temporaries.'
            ),
            summary: AgentSchema.boolean(
              "Leave out the decompiled C and the equates: signature, parameters, locals, plate, leftovers."
            ),
          },
          ["module", "address"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const address = args.string("address");
          const query: Record<string, string> = {};
          if (args.bool("summary", false)) query.summary = "1";
          if (args.bool("explain", false)) query.explain = "1";
          const from = args.has("c_from") ? args.integer("c_from") : undefined;
          const limit = args.has("c_limit") ? args.integer("c_limit") : undefined;
          const omit = new Set(args.has("omit") ? args.strings("omit") : []);
          const unknown = [...omit].filter((one) => !GhidraTools.functionOmittable.has(one)).sort();
          if (unknown.length > 0) {
            throw new AgentToolError(
              `\`omit\` takes ${[...GhidraTools.functionOmittable].sort().join(", ")}; not ${unknown.join(", ")}.`
            );
          }
          const answer = await read(call, digest, `function/${address}`, query);
          if (answer.kind !== "json") return answer;
          return { kind: "json", value: GhidraTools.functionPart(answer.value, from, limit, omit) };
        },
      },
      {
        name: "ghidra_disassembly",
        title: "Read a function's instructions",
        description:
          "The instructions of the function at `address`, with their bytes, references and the names of their constants (`equates`). At an instruction no function holds, as `ghidra_gaps` lists them, the code from there to the next function, and `gap` in place of `entry`. At bytes nothing has decoded, a reading of them as code with the program left as it was, `undecoded: true`, 64 rows unless `limit` says otherwise, and `stopped_by` for what ended it: not a claim that they are code. A large function comes in pages: `limit` instructions from `from`; `next` is the address to pass as `from` for the rest.",
        inputSchema: AgentSchema.object(
          {
            address: AgentSchema.string("An address in the function."),
            from: AgentSchema.string(
              "The first instruction of the page. Default: the function's first."
            ),
            limit: AgentSchema.integer("The most instructions in the page. Default: all."),
            module: GhidraTools.moduleProperty,
          },
          ["module", "address"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const address = args.string("address");
          const query: Record<string, string> = {};
          const from = args.optionalString("from");
          if (from !== undefined) query.from = from;
          if (args.has("limit")) query.limit = String(args.integer("limit"));
          return read(call, digest, `disassembly/${address}`, query);
        },
      },
      {
        name: "ghidra_xrefs",
        title: "Find references",
        description:
          'The references `to` an address (who calls a function, reads a global) or `from` one. `to` also answers `held_by`: instructions that hold the address as a constant and have no reference to it, such as `MOV EAX,addr` before `CALL EAX`; in an image based at zero it is empty, a small constant being no address. `function` answers `calls`: every call it makes and every jump that leaves it, in order, each with `at`, `text` and `kind`, "direct" or "indirect", and `target` and `name` where known; an indirect one traced to its `MOV` gives `held_at`, one with no `target` is not known from here. An empty list means no calls.',
        inputSchema: AgentSchema.object(
          {
            from: AgentSchema.string("Or references from this address."),
            function: AgentSchema.string("Or the calls this function makes."),
            module: GhidraTools.moduleProperty,
            to: AgentSchema.string("References to this address."),
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = {};
          for (const name of ["to", "from", "function"]) {
            const value = args.optionalString(name);
            if (value !== undefined) query[name] = value;
          }
          if (Object.keys(query).length !== 1) {
            throw new AgentToolError("Give `to`, `from` or `function`, one of them.");
          }
          return read(call, digest, "xrefs", query);
        },
      },
      {
        name: "ghidra_bytes",
        title: "Read a module's bytes",
        description:
          "The program's bytes from `address`, at most 4096, as `hex`; with `unit` 2, 4 or 8 also `values` in the program's byte order, and `symbols`: the name at each value that is an address in the program. Initialized memory only; a read past its block's end stops there with `truncated`.",
        inputSchema: AgentSchema.object(
          {
            address: AgentSchema.string("The first byte."),
            length: AgentSchema.integer("How many bytes, 1 to 4096."),
            module: GhidraTools.moduleProperty,
            unit: AgentSchema.integer(
              "1, 2, 4 or 8: the size of each value. Default 1, bytes only."
            ),
          },
          ["module", "address", "length"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = {
            address: args.string("address"),
            length: String(args.integer("length")),
          };
          if (args.has("unit")) query.unit = String(args.integer("unit"));
          return read(call, digest, "bytes", query);
        },
      },
      paged(
        "ghidra_data",
        "data",
        "List a module's defined data",
        "The defined data — named globals, GUIDs, tables — with address, name and type. Paged."
      ),
      paged(
        "ghidra_strings",
        "strings",
        "List a module's strings",
        "The strings Ghidra found, with address and value. Paged."
      ),
      {
        name: "ghidra_description",
        title: "Read the module's description",
        description:
          "The module's description as the project holds it now: `text` (Markdown, null while there is none), its `sections` (the `## ` headings, in order), its size in `bytes`, and its `origin` (`category`, `confidence`, `vendor`; null while unset). `section` answers that section's body alone as `text`; `outline: true` leaves `text` out. Read what `ghidra_describe` is about to change: one section need not cost the whole description.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
            outline: AgentSchema.boolean("Only the headings and the size."),
            section: AgentSchema.string("The `## ` heading to read alone."),
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = {};
          const section = args.optionalString("section");
          if (section !== undefined) query.section = section;
          if (args.bool("outline", false)) query.outline = "1";
          return read(call, digest, "description", query);
        },
      },
      {
        name: "ghidra_interfaces",
        title: "Read the module's interfaces",
        description:
          "What the module installs, locates and is notified of, as the review recorded it with `ghidra_set_interfaces`: `installs`, `locates` and `notifies`, each a list — left out while the review has not answered it — and `unanswered`, the lists not answered yet. A module's review is not complete while any is unanswered.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => read(call, module(call.arguments), "interfaces", {}),
      },
      {
        name: "ghidra_groups",
        title: "Read the module's groups",
        description:
          "The groups the review made — what a source file would hold: the functions, global variables, types and enums of one subsystem. `groups`, each with its `name`, `description` (what the subsystem does), `functions` (entries), `variables` (addresses) and `types` (names, enums included), and `stale`, the members that are no longer there — the group's next write drops them. The Code tab lists each group with its members; what no group holds is listed by kind. The server groups nothing by itself.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => read(call, module(call.arguments), "groups", {}),
      },
      {
        name: "ghidra_records",
        title: "Read the module's records",
        description:
          "The records the module's analysis profile asks a review to fill (`ghidra_profile`'s `records`; an EC module's are irq_map, host_commands, ec_ram, smbus_peers, gpio and eflash_area), as written with `ghidra_set_record`: `records`, each with `status` (`unanswered` until written, `partial`, `complete`, or `none`), `note`, `rows` in key order (each with its `confidence` and an optional `note`) and `gate`; `unanswered`, the gated records neither complete nor none — the review is not complete while any is; `warnings`, refs that name no row of their record. Without `record` a record's rows are not listed, only `row_count` (all six would not fit in one answer). With `record`, only that one, its rows in full, with its `key`, `columns` (each `id`, `kind`, `required`, and its `values`, `min`, `max`, `pattern`, `of`, `columns`, `ref`, `compute`) and `parameters`. A long record is read in parts: `branch` keeps the rows of one branch (a value of the column the list groups by), `limit` and `after` page the rows; `row_count` is how many rows match, and `next`, when not null, goes back as `after`.",
        inputSchema: AgentSchema.object(
          {
            after: AgentSchema.string("With `record`: the `next` of the previous page."),
            branch: AgentSchema.string("With `record`: only the rows of this branch."),
            limit: AgentSchema.integer(
              "With `record`: at most this many rows (all when not given)."
            ),
            module: GhidraTools.moduleProperty,
            record: AgentSchema.string("One record's id: only it, with its columns."),
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = {};
          for (const name of ["record", "branch", "after"]) {
            const value = args.optionalString(name);
            if (value !== undefined) query[name] = value;
          }
          if (args.has("limit")) query.limit = String(args.integer("limit"));
          return read(call, digest, "records", query);
        },
      },
      {
        name: "ghidra_unpublished",
        title: "List the writes since the last publish",
        description:
          "The writes the module's program took since its last publish, by where they went: `groups`, each a function (`entry` and its current `name`), an `address` outside any function, or `module: true` for writes of no address (a type, the description, registry calls); each with `writes`, the kinds of write and how many (`rename_function`, `rename_label`, `rename_variable`, `set_signature`, `set_comment`, `set_data`, `set_equate`, `create_function`, `set_code_mode`, `set_description`, `type`, …). A write counts under the places its call named. `total` adds them up. Survives an owner restart; a publish empties it. Check before a publish that every write is where it was meant to go. `publish` says of a publish or done that runs its `phase`, or how the last one ended: its `revision` and `warnings`, or the refusal's `reason`. `function` or `addresses` keeps only those places' groups (`module` names the module group).",
        inputSchema: AgentSchema.object(
          {
            addresses: AgentSchema.string(
              "Comma-separated addresses (or `module`): only their groups."
            ),
            function: AgentSchema.string("An address in one function: only its group."),
            module: GhidraTools.moduleProperty,
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = {};
          for (const name of ["function", "addresses"]) {
            const value = args.optionalString(name);
            if (value !== undefined) query[name] = value;
          }
          return read(call, digest, "unpublished", query);
        },
      },
      {
        name: "ghidra_profile",
        title: "Read the module's analysis profile",
        description:
          "The first call for a new module: which tools, records and gates apply depends on the module's analysis profile, derived from its kind. Answers `profile` (`id`, `version`, `skill`, `type_groups`, `library_kinds`, `references`, `records`, `gates`, `inapplicable_tools` each with a `hint`), `stamp` (`<id>@<version>`), `type_group`, and `latest_revision_profile`, the profile the latest revision was made under (null when unknown). `profile` is null, with a `note`, for a kind no profile covers.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => read(call, module(call.arguments), "profile", {}),
      },
      {
        name: "ghidra_type_definition",
        title: "Read a type's definition",
        description:
          "The type `name` three ways: as the module's program holds it (`program`), as the shared review archive holds it now (`shared`, what another review published), and as the EDK2 archive holds it (`edk2`); each is null where that place has no such type. Each has its C, `size`, and for a structure or union every field's `offset`, `size`, `name`, `type` and `comment`, with `packing` and `packing_value`; for a function type, or a pointer typedef of one, its calling `convention` (`__cdecl` is EFIAPI on IA32; `unknown` reads as the program's default). `same` says whether the program's and the shared one agree. A name and its tag find each other — `NAME` finds `_NAME` and the other way round; `resolved` gives the name that answered. `found` says whether any of the three has the type, and `near` lists close names when none does. For an EC module `shared_from` names the module whose board the shared one describes, and `shared_note` says to check it against this board. Read the types `ghidra_publish` reports in `type_conflicts` with it, and bring yours in line with `ghidra_type`. A shared type names the module that wrote the archive's version (`shared_writer`, `shared_writer_name`; `unknown` when not recorded) and whether this program holds it (`held`); `holders: true` also lists the other modules of its width that hold it, or says in `holders_unknown` why they are not known, which is not \"nobody\".",
        inputSchema: AgentSchema.object(
          {
            holders: AgentSchema.boolean(
              "List the other modules that hold the shared type (`holders`)."
            ),
            module: GhidraTools.moduleProperty,
            name: AgentSchema.string(
              'The type\'s name, e.g. "EFI_PEI_SERVICES" or "AMD_APOB_HEADER".'
            ),
          },
          ["module", "name"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = { name: args.string("name") };
          // Upstream reads `holders` with `try?`: a value of the wrong kind is no.
          let holders = false;
          try {
            holders = args.bool("holders", false);
          } catch {
            holders = false;
          }
          if (holders) query.holders = "true";
          return read(call, digest, "type", query);
        },
      },
      {
        name: "ghidra_types",
        title: "List the module's types",
        description:
          "The types the program holds — what a review defined and what the module used — with `kind` (struct, union, enum, typedef, function, pointer, array), `size` and `source` (the program, or the archive the type came from). `contains` narrows by name, `kind` by what a type is — one kind, or several separated by commas — `source` by origin, and `builtin` adds Ghidra's own types, left out by default. `sources` lists every origin the program's types hold — the reviews' archive included — so `source` is named rather than guessed. Paged by `offset` and `limit`; `total` is how many match. With `contains`, `in_archives` lists what the review archive and EDK2 hold under that name and the program does not yet: it needs no definition, and is taken in when first used. One with `other_board` does not come by its name: in an EC module read it with `ghidra_type_definition` and take it with `ghidra_type` and `take_shared`; in a UEFI module, and where the take is refused, it is another board's or made of one.",
        inputSchema: AgentSchema.object(
          {
            builtin: AgentSchema.boolean("Add Ghidra's own types. Default false."),
            contains: AgentSchema.string("Only types whose name holds this text."),
            kind: AgentSchema.string(
              "Only types of this kind — struct, union, enum, typedef, function, pointer, array — or of several, separated by commas."
            ),
            limit: AgentSchema.limit(200, 1000),
            module: GhidraTools.moduleProperty,
            offset: AgentSchema.integer("How many to skip. Default 0."),
            source: AgentSchema.string(
              'Only types from this origin: "program", or an archive\'s name.'
            ),
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const args = call.arguments;
          const digest = module(args);
          const query: Record<string, string> = { limit: String(args.limit(200, 1000)) };
          if (args.has("offset")) query.offset = String(args.integer("offset"));
          for (const name of ["contains", "kind", "source"]) {
            const value = args.optionalString(name);
            if (value !== undefined) query[name] = value;
          }
          if (args.bool("builtin", false)) query.builtin = "1";
          return read(call, digest, "types", query);
        },
      },
    ];
  },

  /**
   * A publish's registry part without its unchanged list, which on a reviewed module is every
   * entry the publish did not touch. `full: true` asks for it.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.compactPublish
   */
  compactPublish(answer: GhidraAnswer): GhidraAnswer {
    if (answer.kind !== "json" || !isRecord(answer.value)) return answer;
    const library = answer.value.library;
    if (!isRecord(library)) return answer;
    const compact: { [key: string]: GhidraValue } = { ...library };
    const unchanged = compact.unchanged;
    if (unchanged !== undefined) {
      delete compact.unchanged;
      if (Array.isArray(unchanged)) compact.unchanged_count = unchanged.length;
    }
    return { kind: "json", value: { ...answer.value, library: compact } };
  },

  /**
   * The reasons a review gives for what it adds to the entries it moves.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.entryReasons
   */
  entryReasons(args: AgentArguments): Record<string, string> {
    const entryReasons: Record<string, string> = {};
    if (!args.has("entry_reasons")) return entryReasons;
    const given = args.get("entry_reasons");
    if (typeof given !== "object" || given === null || Array.isArray(given)) {
      throw new AgentToolError("Argument `entry_reasons`: an object of entry id to reason.");
    }
    for (const [id, text] of Object.entries(given)) {
      if (typeof text !== "string") {
        throw new AgentToolError("Argument `entry_reasons`: an object of entry id to reason.");
      }
      entryReasons[id] = text;
    }
    return entryReasons;
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.publishTool */
  publishTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_publish",
      title: "Publish the review",
      description:
        "Saves the module's program and stores its artifact and review document as the next revision: every ByteRipper reading this store shows the new names. Publishing an unchanged program is the same revision. `stale_links` lists links in comments and the description whose text is a default name (`FUN_…`) while the target now has a real one: `at` and `kind` say where, `name` is what the text should read; they are reported, not rewritten. `evidence` lists the `edk2` library functions offered whose plate's `Evidence: <Function>, <path>:<line>` is not the function's definition at edk2-stable202608: `no_evidence`, `unparseable`, `file_not_at_tag`, `not_in_checkout`, or `not_definition` with `defined_at` where the file defines it; a warning, the revision is stored. `evidence_checked` counts the functions checked: with no `evidence`, every citation held. For a profile with records, `gates` reports `records_answered`: `passed`, `unanswered` and `partial` (the gated records not yet complete or none); a report, the revision is stored. The review's types are shared by the registry's rule, and the store keeps the shared archive in versions: a type new to it is added; the same type is nothing; an addition — an enum member, a real name where the shared copy has a placeholder (`Unknown…`, `field_0x…`, `param_N`, a member type Ghidra made up as `_func_N`), a placeholder over untyped bytes (`UINT8 Unknown04[24]`) cut into fields inside it while every named field keeps its place and size — makes the next version, `types_version`. Comments and descriptions are the last publish's: this module's text for a type, a field or an enum member replaces the shared one, and that is a version too. A type the archive holds differently in any other way refuses the whole publish before anything is stored, naming each type and the module that wrote the shared copy: `ghidra_type_definition` shows both; bring the module's type in line with the shared one. Avoid changing what another review wrote unless the code proves it wrong; when it does, propose the replacement with `ghidra_type_propose`: two other agents agreeing apply it at the next publish, and the person can decide it in the console. A type this module wrote into the archive itself, which no other module of its size holds — no published review, no running program, no project with unpublished writes — is corrected without a vote: the publish takes it and says so in `types_taken_as_origin`; with another holder the refusal names it. A name withdrawn from the archive does not refuse: it is listed in `type_conflicts`, its `type_conflict_origins` saying `withdrawn`, and stays in this module only. So does an own type under a name the archive holds as another board's, and a type made of it (`other_board <board> <the type it is for>`): give it this board's suffix, or correct the library. An EC module's types describe its board, so none of them refuses: one that says anything else than the shared type of its name — another value, field, comment or description — or holds such a type stays in this module only and is listed in `type_conflicts`; only a new or an identical type is shared. A function of the registry that became dirty — written on since it was bound — offers itself to the registry, and needs no candidate mark. The publish decides for all at once. New: `library.added`. The same review: `unchanged`. A review that only adds to the entry — a comment or a plate where it had none, a name or a type in place of a Ghidra placeholder, an equate or a label it did not name — is the entry's next version, `updated`, whichever version it was made on. A review that changes the function's name, its signature or any text the entry holds replaces it: the whole publish is refused, nothing is stored, the function stays dirty, and `conflicts` names the entry, its version, what would change and the module that wrote it. Take the entry's text with `ghidra_library_apply` and `take_text`, make the addition over it, and publish again — or, if the code proves the entry wrong, propose this module's review with `ghidra_type_propose`, as for a shared type. An entry whose current version this module wrote, which no other module of its size holds — no published review linking it, no module one of its bodies came from, no project with unpublished writes — is corrected without a vote, as a shared type is: the publish takes it and says so in `library_taken_as_origin`; with another holder the refusal names it. A name or type on a decompiler temporary, which only the C shows, is taken so only from a sole holder; with other holders it stays in the module and never refuses the publish, named in `library_kept_in_module` (the dry run too). A function whose body the registry holds is linked to its entry first, as `ghidra_create` does, unless the review declined it: it and its callers take the entry's name, and `library_linked` lists each with the name it had; `own_text: true` says the project still holds a review's text of it, which readers no longer see: offer it with `ghidra_library_candidate` or drop it with `take_text`. A function linked to an entry the facts now refute — its body, what it calls or the data it reads is no longer that entry's, or the entry was taken out — becomes the module's own, with the entry's text where the project held none: `library_unlinked` names each, the entry's `version`, who wrote it (`by`) and `why`. A dry run lists both and changes neither. A dirty function short of the bar of a finished function is refused the same way. Each version names its `module` and `reason` in the entry's history; `entry_reasons`, an object of entry id to why, says it in the review's words, and an addition without one says what was added. A success takes the candidate and dirty marks off what the registry took; nothing else in the project changes, and what the project wrote on a function stays there. What the revision stores of such a function is a link from the module to its registry entry. By default the answer carries only what the publish changed; `full: true` adds the list of entries it left as they were. `dry_run: true` answers the same without storing: the artifact's counts, the revision it would become, the description's size, the type conflicts with `types_refused` when they would refuse the publish (or `types_agreed`, the agreed proposals the publish would apply instead), `types_version` when the publish would make a new version of the shared types, `types_refresh` — what the publish does first to the types: held types whose name ended in `.conflict` given their own name back (`renamed`: `name`, `was`, how many `uses`) or left with it because the program has another type of that name (`set_aside`, with the uses of each: rename or delete the other), taken types the archive changed (`updated`, both texts) or no longer holds (`returned`), own copies the archive holds as another module's that it takes (`adopted`) or keeps as a migration proposal first (`diverged`, both texts); none for an EC module (`migration`) — and `library`, what the registry would do — with an agreed proposal's entries taken, named in `library_agreed`, or the author's own corrections in `library_taken_as_origin` — with the refusal in `library_refused`. `snapshot_held: false`: another holder could write while this was read. `warnings`: what could not be done of the publish, each with its `code`; the revision is stored. `unfinished`: the revision is stored, and the project has still to follow from that step; the module's next call does it, and writes are refused until it has, unless only `project` (the store's copy of the project) is left. The export is done, so it costs what a publish costs. Publishing is the point another host sees the work; the owner also writes the program out when it idles out, is stopped or gets a signal — not after every change — so only an owner killed outright or crashed loses what came after the last publish. A long publish or dry run answers `publish_running` after 40 s and goes on: repeat the same call at once, and it waits for the one that runs. `kept` marks the answer of an earlier call that nobody received. `unpublished_writes` counts writes that came after the publish read the program.",
      inputSchema: AgentSchema.object(
        {
          module: GhidraTools.moduleProperty,
          dry_run: AgentSchema.boolean(
            "Answer what a publish would store — counts, the revision, the conflicts — and store nothing."
          ),
          entry_reasons: {
            type: "object",
            additionalProperties: { type: "string" },
            description:
              "Why this module adds to each entry this publish moves: an object of entry id to reason, kept in the entry's history. Optional.",
          },
          full: AgentSchema.boolean(
            "Answer with every entry the publish left as it was; by default only what changed."
          ),
        },
        ["module"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const module = GhidraTools.module(call.arguments);
        const entryReasons = GhidraTools.entryReasons(call.arguments);
        const full = call.arguments.bool("full", false);
        const signal = storeSignal(call.signal);
        if (call.arguments.bool("dry_run", false)) {
          const reply = await GhidraTools.answer(() =>
            backend.publishPreview(module, entryReasons, signal)
          );
          return full ? reply : GhidraTools.compactPublish(reply);
        }
        const reply = await GhidraTools.answer(() =>
          backend.publishModule(module, "agent", entryReasons, signal)
        );
        return full ? reply : GhidraTools.compactPublish(reply);
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.takeTool */
  takeTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_take",
      title: "Take a module into work",
      description:
        "Takes the module into work: from now on only you write and publish it, through any number of `ghidra_publish`, until you give it back with `ghidra_done` or an administrator closes the lease. There is no term. Take it before the first write — a write without it is refused — and reading needs nothing. A module another holder has in work is refused, with the holder and since when. A lease an administrator closed is said at your next call on the module: its unpublished changes are gone, the project is the last published revision again, and taking the module again goes on from there. A refusal `writes_lost` says that the last writes were lost with a Ghidra that ended without a save: the session that holds the lease, never its subagent, takes the module again, `writes_lost` of the answer lists each lost write with its place, kind and holder, and what was there is read and written again. Answers `holder` and `since`, and `review`: the module's ticket on the review board, when it has one — its state and the remarks still to be dealt with. Give `agent`, your own name: the board notes you as the module's reviewer, and another agent closes its ticket.",
      inputSchema: AgentSchema.object(
        { module: GhidraTools.moduleProperty, agent: GhidraTools.agentProperty },
        ["module"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const module = GhidraTools.module(call.arguments);
        const agent = call.arguments.optionalString("agent");
        const signal = storeSignal(call.signal);
        return GhidraTools.answer(async () => {
          const taken = await backend.takeModule(module, signal);
          const read = parsed(taken);
          if (!isRecord(read)) return taken;
          let ticket: Uint8Array;
          try {
            ticket = await backend.tickets(
              { action: "reviewer", agent, module: module.hex },
              signal
            );
          } catch (error) {
            // The lease stands without the board — unless the run was stopped: then the agent is
            // told that the module is in its hands, and that the board was not told.
            if (!GhidraTools.endsTheRun(error, signal)) return taken;
            if (!(error instanceof GhidraHostError)) throw error;
            throw new GhidraHostError("owner", `${TAKEN_BEFORE_THE_END} ${error.message}`, {
              status: error.status,
              rights: error.rights,
              code: error.code,
              stopped: true,
            });
          }
          const object: { [key: string]: GhidraValue } = { ...read };
          const review = GhidraTools.reviewSummary(ticket);
          if (review !== undefined) object.review = review;
          return encodeUtf8(encodedGhidraValue(object));
        });
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.doneTool */
  doneTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_done",
      title: "Give the module back",
      description:
        "Publishes what the project holds and the store has not got, this session's changes or an earlier session's, and gives the module back: it is no longer in work, and another holder can take it. With nothing changed it publishes nothing. A publish the registry refuses stores nothing and the module stays in work: `ghidra_publish` says what to do about it. With `discard`, nothing is published: the unpublished changes go, and the project is the last published revision again. A long one answers `publish_running` after 40 s and goes on: repeat the same call at once. `kept_in_work` says that writes came after it read the program: its revision is stored, and the module stays in work. The module's owner stays up until it has been idle for a while, so a read costs no start.",
      inputSchema: AgentSchema.object(
        {
          module: GhidraTools.moduleProperty,
          discard: AgentSchema.boolean(
            "Give the module back without publishing: its unpublished changes are dropped."
          ),
        },
        ["module"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const module = GhidraTools.module(call.arguments);
        const discard = call.arguments.bool("discard", false);
        return GhidraTools.answer(() =>
          backend.releaseModule(module, "agent", discard, storeSignal(call.signal))
        );
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.forgetTool */
  forgetTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_forget",
      title: "Let a module's kept project go",
      description:
        "Stops the module's owner and moves its kept Ghidra project to the Trash — the working folder (`trashed`) and the store's copy of the project, which would otherwise bring the same program back (`store_copy_trashed`, when the store kept one) — and answers where they went. The module's revisions, their artifacts and the shared review types stay, and the module opens again from its bytes and is analysed afresh. This is for a project whose program cannot be put right — an analysis gone wrong that a re-run should replace. Publish what is worth keeping first: the store is the only part that survives.",
      inputSchema: AgentSchema.object({ module: GhidraTools.moduleProperty }, ["module"]),
      annotations: EDIT,
      run: async (call) => {
        const module = GhidraTools.module(call.arguments);
        return GhidraTools.answer(() => backend.forgetModule(module, storeSignal(call.signal)));
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.agentProperty */
  agentProperty: AgentSchema.string(
    'Your own name as an agent, e.g. "Review Manager" or "Verifier · devex-macbook": several agents share one token, and the board tells them apart by it. Use the same name every time.'
  ),

  /**
   * What `ghidra_create` and `ghidra_take` add of the module's ticket: its state and the remarks
   * still to be dealt with, each in a line. Nothing when the module has no ticket or the backend
   * keeps no board.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.reviewSummary
   */
  reviewSummary(data: Uint8Array): { [key: string]: GhidraValue } | undefined {
    const ticket = parsed(data);
    if (!isRecord(ticket)) return undefined;
    const state = ticket.state;
    if (typeof state !== "string" || state === "none") return undefined;
    const summary: { [key: string]: GhidraValue } = {
      state,
      open_remarks: ticket.open_remarks !== undefined ? ticket.open_remarks : 0,
    };
    const all =
      Array.isArray(ticket.remarks) && ticket.remarks.every(isRecord) ? ticket.remarks : [];
    const remarks = all.filter((remark) => {
      const status = typeof remark.status === "string" ? remark.status : "";
      return ["open", "answered", "fixed"].includes(status);
    });
    if (remarks.length > 0) {
      summary.remarks = remarks.slice(0, 20).map((remark) => {
        const line: { [key: string]: GhidraValue } = {};
        for (const key of ["id", "severity", "status", "author", "function", "address"]) {
          const value = remark[key];
          if (value !== undefined) line[key] = value;
        }
        const text = typeof remark.text === "string" ? remark.text : "";
        line.text = characters(text).length > 240 ? `${prefixCharacters(text, 239)}…` : text;
        return line;
      });
      summary.read = "ghidra_tickets with this module and verbose: true reads the threads";
    }
    return summary;
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.module */
  module(args: AgentArguments): SHA256Digest {
    const text = args.string("module");
    const digest = SHA256Digest.fromHex(text.trim());
    if (digest === undefined) {
      throw new AgentToolError("`module` is the SHA-256 of the module's bytes: 64 hex digits.");
    }
    return digest;
  },

  /**
   * The lists `ghidra_function`'s `omit` may leave out.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.functionOmittable
   */
  functionOmittable: new Set([
    "locals",
    "leftovers",
    "comments",
    "equates",
    "parameters",
    "data_comments",
  ]),

  /**
   * A function's answer cut to what was asked (issue e52b0972): lines of its C, and without the
   * lists in `omit`, so a body with hundreds of temporaries reads within the answer bound.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.functionPart
   */
  functionPart(
    value: GhidraValue,
    cFrom: number | undefined,
    cLimit: number | undefined,
    omit: ReadonlySet<string>
  ): GhidraValue {
    if (!isRecord(value)) return value;
    const body: { [key: string]: GhidraValue } = { ...value };
    for (const key of omit) delete body[key];
    const c = body.c;
    if ((cFrom !== undefined || cLimit !== undefined) && typeof c === "string") {
      const lines = c.split("\n");
      const first = Math.max(1, cFrom ?? 1);
      const start = Math.min(lines.length, first - 1);
      const end = Math.min(lines.length, start + Math.max(1, cLimit ?? lines.length));
      body.c = lines.slice(start, end).join("\n");
      body.c_lines = {
        from: start + 1,
        count: end - start,
        total: lines.length,
        next: end < lines.length ? end + 1 : null,
      };
    }
    return body;
  },

  /**
   * The backend's JSON as the tool's answer; its refusal as a tool error the model reads.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.answer
   */
  async answer(body: () => Promise<Uint8Array | GhidraAnswer>): Promise<GhidraAnswer> {
    try {
      const data = await body();
      if (!(data instanceof Uint8Array)) return data;
      const value = parsed(data);
      if (value === undefined) return { kind: "text", text: decodeUtf8(data) };
      return { kind: "json", value };
    } catch (error) {
      if (error instanceof GhidraHostError) {
        throw new AgentToolError(
          error.code === undefined ? error.message : `\`${error.code}\`: ${error.message}`
        );
      }
      throw error;
    }
  },

  // What the tools answer an agent by default: what it has not already got. A review reads
  // thousands of answers, and each repeated what the call named (the module, its project and
  // program), the plate the C already opens with, a `references: []` on every instruction, and
  // every settled proposal with its whole reason. Every tool takes `verbose: true` for the answer
  // as the owner gives it; the owner's own HTTP answers, which the app reads, are not touched.

  /**
   * The owner's identity on every answer: what the call itself named.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.identityKeys
   */
  identityKeys: ["module", "project", "program", "language", "image_base"],
  /**
   * The tools whose answer is where a client learns the program's language.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.languageTools
   */
  languageTools: new Set(["ghidra_open", "ghidra_create"]),
  /**
   * Proposal states nobody votes on any more.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.settledProposalStates
   */
  settledProposalStates: new Set(["applied", "withdrawn", "rejected"]),
  /**
   * The write tools whose answer nests the owner's answer per change (an item of a batch, the
   * equate set at each address): the identity there is the call's own again, once per item.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.nestedIdentityTools
   */
  nestedIdentityTools: new Set(["ghidra_rename_variable", "ghidra_comment", "ghidra_equate"]),

  /**
   * `tool` taking `verbose`, and answering compactly without it.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.compacted
   */
  compacted(tool: GhidraTool): GhidraTool {
    const schema = tool.inputSchema;
    if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return tool;
    const properties = schema.properties;
    if (typeof properties !== "object" || properties === null || Array.isArray(properties)) {
      return tool;
    }
    if (properties.verbose !== undefined) return tool;
    const name = tool.name;
    return {
      ...tool,
      description: tool.description + GhidraTools.compactNote(name),
      inputSchema: {
        ...schema,
        properties: {
          ...properties,
          verbose: AgentSchema.boolean(
            "The answer in full, as the server holds it: the identity of the module on every answer, and what " +
              "the compact answer leaves out."
          ),
        },
      },
      run: async (call) => {
        const values: { [key: string]: Json } = { ...call.arguments.values };
        const said = values.verbose;
        delete values.verbose;
        const verbose = said === true;
        const args = new AgentArguments(values, call.arguments.answerBound);
        const answer = await tool.run({ ...call, arguments: args });
        if (verbose || answer.kind !== "json") return answer;
        return { kind: "json", value: GhidraTools.compact(answer.value, name, values) };
      },
    };
  },

  /**
   * What a tool's description says of its compact answer.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.compactNote
   */
  compactNote(tool: string): string {
    let note =
      " Without `verbose`, the answer leaves out the module's identity (module, project, program";
    note += GhidraTools.languageTools.has(tool) ? ")" : ", language, image base)";
    switch (tool) {
      case "ghidra_type_proposals":
        note +=
          "; without `state` or `id` it lists only the live proposals (open, agreed), and a settled one " +
          "(applied, withdrawn, rejected) comes as `id`, `state`, `names`, `author` and `decided`";
        break;
      case "ghidra_function":
        note +=
          "; `comments` lists only those the C does not print: the plate is in `plate`, and a comment " +
          "printed in the C is read there";
        break;
      case "ghidra_type_definition":
        note +=
          "; each definition gives its `kind`, `size`, `fields` (`name`, `offset`, `type`, `size`, and " +
          "`bits` and `bit_offset` for a bit-field), an enum's `values`, a typedef's `base` and a function's " +
          "`convention`; `verbose` adds the C, the path, packing and alignment, and the comments";
        break;
      case "ghidra_disassembly":
        note +=
          "; an instruction with no references has no `references`, and a reference gives `to` and " +
          "`type`, with `function` only when it is another function";
        break;
      case "ghidra_set_record":
        note +=
          "; the record comes as its `status`, `row_count` and the rows this call wrote, without its " +
          "columns and the rest of the table (`rows_left_out` counts those), and `ghidra_records` reads them";
        break;
      default:
        break;
    }
    return `${note}.`;
  },

  /**
   * The compact form of one tool's answer.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.compact
   */
  compact(value: GhidraValue, tool: string, args: { readonly [key: string]: Json }): GhidraValue {
    let compacted = value;
    switch (tool) {
      case "ghidra_type_proposals":
        compacted = GhidraTools.compactProposals(
          compacted,
          args.state !== undefined || args.id !== undefined
        );
        break;
      case "ghidra_function":
        compacted = GhidraTools.compactFunction(compacted);
        break;
      case "ghidra_disassembly":
        compacted = GhidraTools.compactDisassembly(compacted);
        break;
      case "ghidra_set_record":
        compacted = GhidraTools.compactRecordWrite(compacted, args);
        break;
      case "ghidra_type_definition": {
        // `program` here is the type as the program holds it, not the program's name: identity
        // is taken off first, the type kept.
        if (!isRecord(compacted)) break;
        const object = compacted;
        const definitions = ["program", "shared", "edk2"].map((key) => [key, object[key]] as const);
        const stripped = GhidraTools.withoutIdentity(object, false);
        const result: { [key: string]: GhidraValue } = isRecord(stripped)
          ? { ...stripped }
          : { ...object };
        for (const [key, definition] of definitions) {
          if (definition !== undefined)
            result[key] = GhidraTools.compactTypeDescription(definition);
        }
        return result;
      }
      default:
        break;
    }
    if (GhidraTools.nestedIdentityTools.has(tool)) {
      compacted = GhidraTools.withoutNestedIdentity(compacted);
    }
    return GhidraTools.withoutIdentity(compacted, GhidraTools.languageTools.has(tool));
  },

  /**
   * Every object below the top without the identity it repeats: the top level is where the
   * verbose answer keeps it, once.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.withoutNestedIdentity
   */
  withoutNestedIdentity(value: GhidraValue): GhidraValue {
    const strip = (item: GhidraValue): GhidraValue => {
      if (Array.isArray(item)) return item.map(strip);
      if (!isRecord(item)) return item;
      return GhidraTools.withoutIdentity(mapValues(item, strip), false);
    };
    if (!isRecord(value)) return strip(value);
    return mapValues(value, strip);
  },

  /**
   * An owner's answer without its identity: only an object that carries it (`project` and
   * `program` beside each other), so a `module` that means something else — the module a
   * proposal is from — stays.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.withoutIdentity
   */
  withoutIdentity(value: GhidraValue, keepLanguage: boolean): GhidraValue {
    if (!isRecord(value) || value.project === undefined || value.program === undefined)
      return value;
    const object = { ...value };
    for (const key of GhidraTools.identityKeys) {
      if (!(keepLanguage && key === "language")) delete object[key];
    }
    return object;
  },

  /**
   * A record as a write answers it: where it stands and the rows the call gave, by their key. One
   * patched row was answered with the whole table, 40 KB on a large one (issue cb9dd8dd).
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.compactRecordWrite
   */
  compactRecordWrite(value: GhidraValue, args: { readonly [key: string]: Json }): GhidraValue {
    if (!isRecord(value)) return value;
    const records = value.records;
    if (!Array.isArray(records)) return value;
    // Rows may come as the JSON text of a list, as the tool takes them.
    const given = (field: string): { [key: string]: GhidraValue }[] => {
      let list: GhidraValue | undefined = args[field] as GhidraValue | undefined;
      if (typeof list === "string") {
        try {
          list = readJSON(list, { exactNumbers: true }) as GhidraValue;
        } catch {
          list = undefined;
        }
      }
      return Array.isArray(list) ? list.filter(isRecord) : [];
    };
    // A number is one value as `69`, `0x45` and `"0x45"`.
    const plain = (item: GhidraValue | undefined): string => {
      if (item === undefined || item === null) return "";
      if (typeof item !== "string") return encodedGhidraValue(item);
      // Foundation's `whitespaces`: the space separators and tab.
      const text = item.replace(/^[\p{Zs}\t]+|[\p{Zs}\t]+$/gu, "").toLowerCase();
      if (text.startsWith("0x") && /^[0-9a-f]+$/u.test(text.slice(2))) {
        const number = BigInt(text);
        if (number < 1n << 64n) return number.toString();
      }
      return text;
    };
    const written = [...given("rows"), ...given("upsert"), ...given("patch")];
    return {
      ...value,
      records: records.map((record) => {
        if (!isRecord(record) || !Array.isArray(record.rows)) return record;
        const object: { [key: string]: GhidraValue } = { ...record };
        const rows = record.rows;
        const key = Array.isArray(record.key)
          ? record.key.filter((one): one is string => typeof one === "string")
          : [];
        const keys = new Set(
          written.map((row) => JSON.stringify(key.map((one) => plain(row[one]))))
        );
        const kept = rows.filter((row) =>
          keys.has(JSON.stringify(key.map((one) => plain(isRecord(row) ? row[one] : undefined))))
        );
        object.rows = kept;
        if (kept.length < rows.length) object.rows_left_out = rows.length - kept.length;
        for (const field of ["columns", "key", "parameters"]) delete object[field];
        for (const field of ["note", "not_checked", "branch_notes"]) {
          if (args[field] === undefined) delete object[field];
        }
        return object;
      }),
    };
  },

  /**
   * The live proposals in full; a settled one as what it was and how it ended. Without a
   * `state` or an `id`, only the live ones.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.compactProposals
   */
  compactProposals(value: GhidraValue, listAll: boolean): GhidraValue {
    const rows = (list: GhidraValue[]): GhidraValue[] =>
      list.flatMap((row): GhidraValue[] => {
        if (!isRecord(row)) return [row];
        const state = row.state;
        if (typeof state !== "string" || !GhidraTools.settledProposalStates.has(state))
          return [row];
        if (!listAll) return [];
        const kept: { [key: string]: GhidraValue } = {};
        for (const [key, one] of Object.entries(row)) {
          if (["id", "state", "names", "author", "decided"].includes(key)) kept[key] = one;
        }
        return [kept];
      });
    if (Array.isArray(value)) return rows(value);
    if (isRecord(value) && Array.isArray(value.proposals)) {
      return { ...value, proposals: rows(value.proposals) };
    }
    return value;
  },

  /**
   * The function without the comments its C already prints.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.compactFunction
   */
  compactFunction(value: GhidraValue): GhidraValue {
    if (!isRecord(value) || !Array.isArray(value.comments)) return value;
    const object: { [key: string]: GhidraValue } = { ...value };
    const c = typeof object.c === "string" ? GhidraTools.squeezed(object.c) : undefined;
    const kept = value.comments.filter((row) => {
      if (!isRecord(row)) return true;
      if (row.kind === "plate" && object.plate !== undefined) return false;
      if (c === undefined || typeof row.text !== "string") return true;
      const words = GhidraTools.squeezed(row.text);
      return words === "" || !c.includes(words);
    });
    if (kept.length === 0) delete object.comments;
    else object.comments = kept;
    return object;
  },

  /**
   * Text as the C prints a comment, whatever its line breaks: the decompiler wraps a long comment
   * and indents the rest, so the words are compared without the spaces and the comment marks.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.squeezed
   */
  squeezed(text: string): string {
    // Foundation's `whitespacesAndNewlines`: the separators, the controls tab to return, and NEL.
    return text
      .replaceAll("/*", "")
      .replaceAll("*/", "")
      .replace(/[\p{Z}\t\n\v\f\r\u0085]/gu, "");
  },

  /**
   * A type's definition as the fields a review reads: no C, path, packing, alignment or comments
   * (those are `verbose`'s).
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.compactTypeDescription
   */
  compactTypeDescription(value: GhidraValue): GhidraValue {
    if (!isRecord(value)) return value;
    const object: { [key: string]: GhidraValue } = { ...value };
    for (const key of [
      "c",
      "path",
      "packing",
      "packing_value",
      "alignment",
      "comments",
      "format",
    ]) {
      delete object[key];
    }
    if (Array.isArray(object.fields)) {
      object.fields = object.fields.map((field) => {
        if (!isRecord(field)) return field;
        const copy = { ...field };
        delete copy.comment;
        return copy;
      });
    }
    return object;
  },

  /**
   * The instructions without what each reference repeats of its row.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Compact.swift#GhidraTools.compactDisassembly
   */
  compactDisassembly(value: GhidraValue): GhidraValue {
    if (!isRecord(value) || !Array.isArray(value.instructions)) return value;
    const function_ = typeof value.entry === "string" ? value.entry : undefined;
    return {
      ...value,
      instructions: value.instructions.map((row) => {
        if (!isRecord(row) || !Array.isArray(row.references)) return row;
        const instruction: { [key: string]: GhidraValue } = { ...row };
        const references = row.references;
        if (references.length === 0) {
          delete instruction.references;
          return instruction;
        }
        const address = typeof row.address === "string" ? row.address : undefined;
        instruction.references = references.map((reference) => {
          if (!isRecord(reference)) return reference;
          const copy = { ...reference };
          if (typeof copy.from === "string" && copy.from === address) delete copy.from;
          if (typeof copy.function === "string" && copy.function === function_)
            delete copy.function;
          return copy;
        });
        return instruction;
      }),
    };
  },
};

/** `object` with `transform` applied to each of its values. */
function mapValues(
  object: { readonly [key: string]: GhidraValue },
  transform: (value: GhidraValue) => GhidraValue
): { [key: string]: GhidraValue } {
  const mapped: { [key: string]: GhidraValue } = {};
  for (const [key, value] of Object.entries(object)) mapped[key] = transform(value);
  return mapped;
}
