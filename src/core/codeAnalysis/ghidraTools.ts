import { AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import { AgentPage } from "@/core/agent/agentPage";
import {
  type AgentAnswer,
  type AgentCall,
  type AgentTool,
  type AgentToolAnnotations,
  AgentToolError,
  type CancelSignal,
  agentTool as checkedTool,
  EDIT,
  READ_ONLY,
  VIEW,
} from "@/core/agent/agentTool";
import { isObject, type Json, utf8Length } from "@/core/agent/json";
import {
  type GhidraBackend,
  GhidraCallCancelled,
  GhidraHostError,
} from "@/core/codeAnalysis/ghidraBackend";
import {
  type GuidAddRequest,
  ISSUE_STATUSES,
  type IssueReport,
  type IssueStatus,
  type LibraryCandidate,
  type LibraryChange,
  type LibraryRequest,
  type NewRemark,
  TICKET_SEVERITIES,
  TICKET_STATUSES,
  type TicketRequest,
  type TicketSeverity,
  type TicketStatus,
  type TypeLibraryRequest,
  type TypeProposalRequest,
} from "@/core/codeAnalysis/ghidraRequests";
import { translationTools } from "@/core/codeAnalysis/ghidraTranslationTools";
import { GUID_KINDS, type GuidKind } from "@/core/codeAnalysis/guidRegistry";
import { JSONNumber, readJSON } from "@/core/codeAnalysis/json";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { optionalRecordID, recordID } from "@/core/codeAnalysis/recordId";
import type { StoreSignal } from "@/core/codeAnalysis/remoteStore";
import {
  characters,
  prefixCharacters,
  trimWhitespacesAndNewlines,
} from "@/core/codeAnalysis/swiftStrings";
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

export const isRecord = (value: GhidraValue | undefined): value is { [key: string]: GhidraValue } =>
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
 * A text read as the JSON it spells, its numbers whole; undefined when it spells none. Upstream's
 * `JSONDecoder().decode(JSONValue.self, …)`, as `ghidra_set_record` and `ghidra_sibling_transfer`
 * read an object a client sent as its JSON text. A key an object repeats keeps its last value
 * here (`JSON.parse`) and its first in Swift's: left so, since `readJSON` is every reader's and
 * `JSON.parse` tells no repeated key.
 */
function jsonOfText(text: string): GhidraValue | undefined {
  return parsed(encodeUtf8(text));
}

/**
 * The call's signal as the backend takes it: a withdrawn call breaks its request off.
 *
 * @web-only upstream's calls end with Swift's task cancellation
 */
export function storeSignal(signal: CancelSignal): StoreSignal | undefined {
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
 * What `ghidra_create` says it carried out when a stop ends it after the registry's apply: what
 * came after was not done when the request it stopped never went out, and may not have been when
 * it may have.
 *
 * @web-only upstream's calls are not stopped by a change of the setting
 */
const APPLIED_BEFORE_THE_END = (notSent: boolean): string =>
  `The module was opened and the library registry's matches were applied to it before the call ended; what came after ${notSent ? "was not done" : "may not have been done"}:`;

/**
 * What `ghidra_take` says it carried out when a stop ends it after the lease: the reviewer was not
 * named when the board's request never went out, and may not have been when it may have.
 *
 * @web-only upstream's calls are not stopped by a change of the setting
 */
const TAKEN_BEFORE_THE_END = (notSent: boolean): string =>
  `The module was taken into work before the call ended, and its reviewer ${notSent ? "was not named" : "may not have been named"} on the review board:`;

/** A value as Swift's `as? Int` reads a number of `JSONSerialization`: one that is whole. */
function integerValue(value: GhidraValue | undefined): number | undefined {
  if (value instanceof JSONNumber) {
    const number = value.double;
    return Number.isInteger(number) ? number : undefined;
  }
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

/**
 * The statuses these words name; a word that is none is refused.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/IssueBook.swift#IssueBook.Query.statuses
 */
export function issueStatuses(names: readonly string[]): IssueStatus[] {
  return names.map((name) => {
    const status = ISSUE_STATUSES.find((each) => each === name);
    if (status === undefined) {
      throw new GhidraHostError(
        "refused",
        `\`status\` is one of ${ISSUE_STATUSES.join(", ")}: ${name}`,
        { status: 400 }
      );
    }
    return status;
  });
}

/** Upstream's `String(format: "0x%llX", value)`. */
const hex = (value: bigint): string => `0x${value.toString(16).toUpperCase()}`;

export const GhidraTools = {
  /**
   * The tools this step serves, compact by default and `verbose` for the owner's answer as it is,
   * each answering the service in text.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.tools
   * @upstream-differs no `includeOpenByImage`: `ghidra_create` is by `module` alone (`openTool`),
   * which the app's by a node replaces (`GhidraNodeOpen.tools`); "PC" where upstream's texts say
   * "Mac" (`ghidra_issues`, `ghidra_type_vote`), the owner's decision of 2026-12-18
   */
  tools(backend: GhidraBackend): AgentTool[] {
    const built = (on: GhidraBackend): GhidraTool[] =>
      [
        GhidraTools.modulesTool(on),
        GhidraTools.openTool(on),
        ...GhidraTools.readTools(on),
        ...GhidraTools.writeTools(on),
        ...GhidraTools.libraryTools(on),
        GhidraTools.publishTool(on),
        GhidraTools.takeTool(on),
        GhidraTools.doneTool(on),
        GhidraTools.forgetTool(on),
        GhidraTools.reportIssueTool(on),
        GhidraTools.issuesTool(on),
        GhidraTools.confirmIssueTool(on),
        ...GhidraTools.ticketTools(on),
        ...translationTools(on),
        ...GhidraTools.typeProposalTools(on),
        GhidraTools.guidAddTool(on),
        ...GhidraTools.catalogTools(on),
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
   * `tool` as the service runs it: its answer as text, and its arguments held to its schema before
   * it runs (`agentTool`), as upstream's `AgentTool` holds every tool — a key an item does not
   * take, or one it lacks, is refused with nothing sent.
   *
   * @web-only the service's code knows nothing of `JSONNumber` (`GhidraAnswer`)
   */
  agentTool(tool: GhidraTool): AgentTool {
    return checkedTool({
      ...tool,
      run: async (call): Promise<AgentAnswer> => {
        GhidraTools.refuseInexactIntegers(tool.name, call.arguments.values);
        const answer = await tool.run(call);
        return {
          kind: "text",
          text: answer.kind === "json" ? encodedGhidraValue(answer.value) : answer.text,
        };
      },
    });
  },

  /**
   * Throws, before anything is sent, when an argument holds an integer this app cannot carry
   * exactly: the service reads a call's arguments as JavaScript numbers, which keep an integer
   * exactly only up to 2^53 − 1, where upstream's `JSONValue` keeps every `Int64` — and the owner
   * would write the changed value without a word. The number is not quoted: what is held is not
   * what was given. A field the tool takes as its JSON text is read with its numbers whole, and
   * is not looked at here.
   *
   * @web-only the arguments come through `JSON.parse`; upstream's through `JSONDecoder`
   */
  refuseInexactIntegers(tool: string, values: { readonly [key: string]: Json }): void {
    const inexact = (value: Json, path: string): string | undefined => {
      if (typeof value === "number") {
        return Number.isInteger(value) && !Number.isSafeInteger(value) ? path : undefined;
      }
      if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) {
          const found = inexact(item, `${path}[${index}]`);
          if (found !== undefined) return found;
        }
        return undefined;
      }
      if (isObject(value)) {
        for (const key of Object.keys(value).sort()) {
          const found = inexact(value[key] as Json, `${path}.${key}`);
          if (found !== undefined) return found;
        }
      }
      return undefined;
    };
    for (const name of Object.keys(values).sort()) {
      const path = inexact(values[name] as Json, name);
      if (path === undefined) continue;
      let words =
        `\`${tool}\`: \`${path}\` is an integer past ±9007199254740991, which this app cannot ` +
        "carry exactly. Nothing was sent.";
      if (tool === "ghidra_set_record" && ["rows", "upsert", "patch", "delete"].includes(name)) {
        words +=
          ' Give the column as hex text ("0x…", up to 0x7FFFFFFFFFFFFFFF), or send ' +
          `\`${name}\` as its JSON text.`;
      } else if (tool === "ghidra_type" && name === "display" && /\.none\[\d+\]$/u.test(path)) {
        // A raw value of `none` past the signed range is the owner's as hex text (§16 T8).
        words += ' Give the raw value as hex text ("0x…", up to 0xFFFFFFFFFFFFFFFF).';
      } else if (tool === "ghidra_sibling_transfer" && name === "pairs") {
        words += " Send `pairs` as its JSON text.";
      }
      throw new AgentToolError(words);
    }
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
   * `ghidra_create` by a node (`GhidraNodeOpen`) takes its place in the list the service serves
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
        ? new GhidraHostError(
            "owner",
            `${APPLIED_BEFORE_THE_END(error.notSent)} ${error.message}`,
            {
              status: error.status,
              rights: error.rights,
              code: error.code,
              stopped: true,
            }
          )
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
      const said = object.warnings;
      object.warnings = [
        ...(Array.isArray(said) && said.every(isRecord) ? said : []),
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
          "NDS32 modules only (between two 8051 modules `ghidra_sibling_transfer` carries by `pairs`). Two builds of one EC firmware, function by function: `source` is the build whose review was published, `module` the other. The shift between them is read from the bytes — `shifts` (`start`, `end` half-open, `delta`), and `unsettled`, where the bytes do not say exactly where it changes. Each of the source's functions, compared at its own instructions with branches and image addresses taken through the shift, is `identical`, `relocated` (only what the shift moves moved), `changed` (`differences`: the source addresses that differ for real) or `unpaired`; `counts` counts them. `missing_in_target` lists the places of paired functions the target's analysis has no function at, `target_only` the target's functions nothing was paired with. `data`: the words outside every function that are pointers the shift moved, and those that changed. Reads the source's last published revision and both programs; writes nothing. What `ghidra_sibling_transfer` carries stands on this.",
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
          "NDS32 modules only (between two 8051 modules `ghidra_sibling_transfer` carries by `pairs`). Two EC firmwares for one chip that are not builds of one another (two boards, two compilers): which of `source`'s functions and data are which of `module`'s. Found from what the code does — the registers and RAM a function touches, its constants, its place among calls and in tables of function pointers — never from a name. Both sides are read from their last published revisions — a `module` nobody has reviewed from what its first `ghidra_publish` stored, with `target_revision` null; the `source` needs a published review. Nothing is written. The answer is the pair list `ghidra_sibling_transfer` takes: `functions` (`source_entry`, `target_entry`, `level`, with `score` 0–1, `found_by` and `evidence`, each feature's likeness), `data` (`source_address`, `target_address`, `votes`: the paired functions that use the two alike; 0 for a datum placed between two neighbours that moved alike), and `counts`, `source_unpaired`, `target_unpaired`; `confirmed_ignored` lists a confirmed pair that could not be taken, and why. `same_instructions` pairs are `exact` or `ram`; every other pair is `similar` and is a proposal: read both functions before carrying more than its name. `found_by`: `same_instructions`, `features` (the best both ways, clear of the next), `callee`, `caller`, `table`, `table_rows` (twin bodies told apart by the table rows they point at), `confirmed`.",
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
          'The module\'s functions as Ghidra holds them now: entry, name, name_source, size, signature and `tags`. `name_contains` and `name_source` (a Ghidra source such as USER_DEFINED) narrow the list, `address_from`/`address_to` narrow it by entry. `filter: "unfinished"` keeps what a review has not passed — a parameter or a local Ghidra still names itself, or one still typed `undefined`, or no plate comment — each with `leftovers`, and `summary` says how many of how many; that filter decompiles every function, so it is slow on a large module. `leftovers.local_list` names each local `leftovers.locals` counts — `name`, `type`, `storage`, `first_use` to rename or retype it by, and `why`: `unnamed`, or `untyped` for a named one still typed `undefined`. A stack variable under any name of Ghidra\'s own (`local_88`, `uStack_c4`, `local_res10`) is unnamed; one it named after a callee\'s parameter (`Buffer_00`) is `named: false` and not counted. `leftovers.fragments` counts the register and `unique:` pieces the decompiler splits off while a review types a function — its own artefacts, which do not make a function unfinished, though a name like `uVar1` among them still prints in the C — and `fragment_names` names them; `filter: "fragments"` lists every function that has them. Paged by `offset` and `limit`; `next` says where the next page starts. `library_entry` is the entry a function links to (`state`: linked, or edited when it is dirty: written on since it was bound). While the registry reads through, a row at its entry has the entry\'s name and signature and `text: "registry"`, or `text_unavailable` saying why not; `leftovers`, and so `filter: "unfinished"`, stay the project\'s, and can list a function that reads as its entry.',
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
   * The description's sections, in order, as the skill's `reference/description.md` sets them; a
   * model reads this.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.descriptionFormat
   */
  descriptionFormat:
    "It is an article for a service technician who does not program: plain prose, narrow abbreviations (a vendor's or this technology's own, and the firmware phases DXE, PEI, SMM) expanded in parentheses at their first mention, common ones (ADC, PWM, SMBus, GPIO, USB) left bare, routines by what they do rather than by address; no function inventories, decompiler artefacts, revision history or review status — the app and the store hold those. Its sections, in this order, headed exactly so: `# <ModuleName>` and a short summary; `## What it is` (two to four short bullets: the origin in one line, what is unusual about the module itself, not its behaviour, which goes to `What it does`, and one line `Reviewed in: <machine>, board <board>`; no flash addresses, no dump file); `## What it does`; `## Execution flow` (the main chains as short ordered walks; the events it registers for, when each fires, what it does; each chain and event links its main function or two, helpers left out); `## Interactions`; `## Inside the module`; `## Failures` (codes, messages, what the bench sees); `## Known problems` (with their practical effect); `## Terms` (only the narrow terms specific to this module that the article uses, in full: what each is, where it sits, why it matters here; common terms a technician knows, such as BIOS, USB, CMOS, UEFI, Variable, stay out). A section with nothing to say yet is left out. Only what the module's own bytes prove is stated as a fact; what depends on the firmware around it — a file present or absent, who calls it, NVRAM — is written as a condition. A link `[Name](0xADDRESS)` is optional outside `Execution flow`; a sentence must read without it. Say what is not proven. Markdown: headings, paragraphs, `-` and `1.` lists, tables, fenced code, `code`, **bold**, *italic*, links.",

  /**
   * Of the calls that can change bodies of functions they do not name.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.othersText
   */
  othersText:
    "A change to the body of a library function under whose link the project holds a review's text (`own_text` in `ghidra_library`) is refused whole, also where the call did not name that function: the answer names it and the two ways to decide that text.",

  /**
   * `ghidra_type`'s `display`, apart.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.displayWords
   */
  displayWords:
    "How the app shows a structure field's value read from bytes (an EC flash log's record, for one), by field name; null removes one. Each is {kind: number|enum|hex|text, unit: text shown after the value, scale and offset: shown = raw * scale + offset, signed: two's complement, base: 10 or 16, none: raw values that mean no value, shown as nothing — whole numbers, one past 2^53 as hex text}. Only these keys, each of its type; kind is required. The answer gives the type's `display`. Without one a value shows in hex.",

  /**
   * The tools that write into the module's program. Each call is a request of the module's owner:
   * the body is what the tool read of its arguments, and the server's answer is the tool's.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.writeTools
   */
  writeTools(backend: GhidraBackend): GhidraTool[] {
    const write = (
      name: string,
      callName: string,
      title: string,
      description: string,
      properties: { [key: string]: Json },
      required: string[],
      body: (args: AgentArguments) => { [key: string]: GhidraValue }
    ): GhidraTool => {
      const all: { [key: string]: Json } = { ...properties, module: GhidraTools.moduleProperty };
      // The calls that name a thing put it in its group in the same write.
      const grouping = [
        "ghidra_rename",
        "ghidra_set_data",
        "ghidra_type",
        "ghidra_equate",
      ].includes(name);
      if (grouping) {
        all.group = AgentSchema.string(
          "The review's group the named thing joins — the subsystem it belongs to, as a source file " +
            "would hold it (`ghidra_group`); it leaves the group it was in. A function, a global " +
            "variable, a type or an enum each joins by this."
        );
      }
      return {
        name,
        title,
        description,
        inputSchema: AgentSchema.object(all, ["module", ...required]),
        annotations: EDIT,
        run: async (call) => {
          const args = call.arguments;
          const digest = GhidraTools.module(args);
          const fields = body(args);
          // A question about a write is no write: it takes no lease, so a later `ghidra_done` has
          // nothing to give back for it.
          if (callName === "set/equate" && fields.dry_run === true) {
            const payload = encodeUtf8(encodedGhidraValue(fields));
            return GhidraTools.answer(() =>
              backend.previewCall(digest, "preview/equate", payload, storeSignal(call.signal))
            );
          }
          if (grouping) {
            const group = args.optionalString("group");
            if (group !== undefined) fields.group = group;
          }
          const payload = encodeUtf8(encodedGhidraValue(fields));
          return GhidraTools.answer(() =>
            backend.writeCall(digest, callName, payload, storeSignal(call.signal))
          );
        },
      };
    };
    const optional = (args: AgentArguments, names: string[]): { [key: string]: GhidraValue } => {
      const found: { [key: string]: GhidraValue } = {};
      for (const name of names) {
        const value = args.optionalString(name);
        if (value !== undefined) found[name] = value;
      }
      return found;
    };
    return [
      write(
        "ghidra_rename",
        "rename/function",
        "Name a function",
        'Names the function at `address`. Any address inside a function names that function, and the answer says which it matched (`matched: "entry"` or `"containing"`); an address that carries a label is refused — a label is named with `ghidra_label`, which is not this call. A name Ghidra would make unique (`Foo_1`) is refused: choose another. `reason` says why, as the app shows it. `stub` marks the function a stub, or not one, over the exporter\'s rule (a body of only the prologue and the epilogue, or one call of another stub): the app lists stubs in a group of their own, and they do not count as left to review. With `stub` the name may be left out.',
        {
          address: AgentSchema.string("The function's entry address, or any address inside it."),
          name: AgentSchema.string("The new name."),
          reason: AgentSchema.string("Why this name, in a few words."),
          stub: AgentSchema.string("`stub`, `not_stub`, or `auto` to leave it to the rule."),
        },
        ["address"],
        (args) => {
          if (args.get("name") === undefined && args.get("stub") === undefined) {
            throw new AgentToolError("`name` or `stub` is required.");
          }
          const body = optional(args, ["address", "name", "reason", "stub"]);
          body.by = "agent";
          return body;
        }
      ),
      write(
        "ghidra_label",
        "rename/label",
        "Name a branch label",
        "Names the label at `address` — a jump target the C prints as `LAB_<address>`, which is a step of the flow: an error exit, a loop's head, the place a structure starts being read. `ghidra_rename` names functions only: given an address inside one it renames the function, so a label needs this call. A function's entry, and an address no instruction starts at, are refused. An empty `name` deletes the label there.",
        {
          address: AgentSchema.string('The label\'s address, e.g. "0x9A05373".'),
          name: AgentSchema.string('The new name, e.g. "ErrorHeaderDoesNotFit".'),
          reason: AgentSchema.string("Why this name, in a few words."),
        },
        ["address", "name"],
        (args) => {
          const body = optional(args, ["address", "name", "reason"]);
          body.by = "agent";
          return body;
        }
      ),
      write(
        "ghidra_function_create",
        "create/function",
        "Make a function where Ghidra made none",
        "Makes a function at `address`: code only a table points at — a slot of a services table, a member of a PPI or a protocol — which no call names, so Ghidra left it outside any function and `ghidra_rename` finds nothing there. Disassembles it first if needed. With `name`, names it as `ghidra_rename` would. A function already there is answered as it is. An address inside another function's body is refused, naming that function: a function made there splits the body it belongs to. Undo a split with `ghidra_function_delete` or `ghidra_function_merge` first. On a row of an 8051 image's far-call table it makes the thunk of the row's target, also of an unnamed function already there (`thunk_of`; `row_left_plain` says why not). A function made where another function ends by jumping (`JMP` to this entry) makes that jump a tail call, so the other function's C calls this one instead of holding its body; `tail_calls` lists each jump marked. A neighbour whose body lost bytes to the new function is listed in `bodies_shrunk` with its size before and now. The cases of a switch in it join its body (`switches`); ask it again for a function already there whose C lacks them. One it could not join is in `switches_not_recovered` with the reason: a case in another function, or a flow override on the jump. An entry marked `reviewed` had a name, a plate or comments written without these cases: read the body again and correct them.",
        {
          address: AgentSchema.string("The entry address, e.g. the value in the table's slot."),
          name: AgentSchema.string("A name for it, optional."),
          reason: AgentSchema.string("Why this name, in a few words."),
        },
        ["address"],
        (args) => {
          const body = optional(args, ["address", "name", "reason"]);
          body.by = "agent";
          return body;
        }
      ),
      write(
        "ghidra_function_delete",
        "delete/function",
        "Remove a function",
        "Removes the function at `address` — its entry or any address inside it. The bytes stay disassembled; what the function said about them is gone, and the next publish drops it from the analysis. This is how a split is undone: `ghidra_function_create` refuses to make a function inside another function's body, and a body the analysis split on a conditional jump is removed here and the right one made again. Ghidra removes the thunks that point at the function with it; `thunks_removed` names them.",
        { address: AgentSchema.string("The function's entry, or any address inside it.") },
        ["address"],
        (args) => {
          return optional(args, ["address"]);
        }
      ),
      write(
        "ghidra_flow_override",
        "set/flow",
        "Read a jump as a tail call",
        "Sets how the jump at `address` is read: `call_return` makes an unconditional jump a tail call — a call of its target that returns for the function — and `none` gives the instruction its own flow back. The correction for a function that ends by jumping to another function's entry while its C holds that function's whole body, often with \"Exceeded maximum restarts\" and broken locals: Ghidra still reads the jump as flow inside the body. `ghidra_function_create` marks such jumps itself when it makes the target; this is for a target made before, and for taking a mark back. Read the C again after it.",
        {
          address: AgentSchema.string('The jump instruction\'s address, e.g. "0x9A16DC1".'),
          override: AgentSchema.string("`call_return` or `none`."),
        },
        ["address", "override"],
        (args) => {
          return optional(args, ["address", "override"]);
        }
      ),
      write(
        "ghidra_function_locals_reset",
        "clear/locals",
        "Let a function's locals go",
        "Removes the local variables of the function at `address` — the decompiler's and the review's, or with `names` only those; a name that is not there is refused and nothing goes. A thunk's are its target's and are refused. It decompiles the function again and answers what was cleared (`locals_removed`: each one's name, storage, first use and type, to give back what matters with `ghidra_rename_variable`) and whether the C now decompiles (`decompiles`), with the error when it does not. The candidate for a function the decompiler refuses, such as two symbols assigned to one variable, where names it kept stand in the way: name the two its error names before clearing everything. It is not a guarantee, and what is cleared goes: read the function again and name what matters. While the C still fails, the answer names `suspects` — the parameters, locals and referenced data typed as a pointer to something that is not a structure, which is where such a failure comes from.",
        {
          address: AgentSchema.string("The function's entry address, or any address inside it."),
          names: AgentSchema.strings("Only these locals. Default: every one."),
        },
        ["address"],
        (args) => {
          const body = optional(args, ["address"]);
          const names = args.get("names");
          if (names !== undefined) body.names = names;
          return body;
        }
      ),
      write(
        "ghidra_function_merge",
        "merge/functions",
        "Make two functions one",
        "Gives the body of `from` to `into` and removes `from`: the way back from a split the analysis made, where a conditional jump inside a body it took for a function left half of it as a function of its own. Both are named by entry or any address inside them, as `ghidra_function` lists them; the answer gives the survivor's entry, name and size. Merging a function into itself, or one that is already part of the other, is refused, and so is a target's body into its own thunk: Ghidra removes a thunk with its target. The thunks that pointed at `from` go with it; `thunks_removed` names them.",
        {
          from: AgentSchema.string("The function that becomes part of it."),
          into: AgentSchema.string("The function that keeps its entry and name."),
        },
        ["into", "from"],
        (args) => {
          return optional(args, ["into", "from"]);
        }
      ),
      {
        name: "ghidra_rename_variable",
        title: "Name or type a parameter or a local",
        description:
          "Names, and perhaps types, a local by its `storage` and, for a register, `first_use` — as `ghidra_function` lists them — or a parameter by its `ordinal`. Never by Ghidra's own name for it (`iVar4`): those renumber. Two locals that share a storage and a first use cannot be told apart — a function holds one variable per storage — and naming either is refused; say what each is in the plate comment, and name the slot itself with `shared`: the whole storage takes one name, every use of it reads by that name, and the plate says which meaning each use carries. Use a neutral name there (`PcieSizeTooSmall`), never one of the meanings. A slot whose storage a parameter also holds is refused: name the parameter by ordinal. A slot that cannot be named whole — one use stays under another name — is refused too, and nothing is changed, rather than answered as applied. With `shared`, a `HASH:…` or `unique:…` storage is refused: it is the decompiler's own temporary, made afresh by each decompile, not a slot the module holds. Without `shared`, such a local is named and typed by its storage as any other. `type` alone types it and keeps the name. After any call, read the function again: a local's `storage` can change, and a type alone gives it a `HASH:` storage. `items` does several in one call, each in a transaction of its own: the answer lists what applied and why an entry did not. A name already held is answered with the holder — its kind, address, `storage` and `first_use` — and those rename the holder, even one the decompiler no longer shows (the answer then says `shown: false`); freeing the name is what lets the local take it. A thunk — `thunk_of` in `ghidra_function` — has no variables of its own: Ghidra keeps its target's, so naming one of its locals or parameters is refused; name them in the target. A `first_use` that is no longer the variable's is refused with what the storage holds now, since a retype can merge locals: list them again. A type the decompiler does not take is refused and nothing is changed — and so is one it records but cannot use, which the C marks `WARNING: Unable to use type for symbol` (a zero-hash temporary's, typically) — the refusal then says what to type instead: the call whose return it is, the pointer it is read through, the variable it is copied or cut from, or that it is computed and only a comment can say what it is; such a type already on the local is refused too, not answered `unchanged`. A wider type on a stack slot takes in the locals that lie wholly inside it: they are its fields now. `locals_removed` lists each local that went, with its storage, whether a review had named it (`named`) and `why`; `locals_hidden` lists a review's locals the function still has and the C printed before this call and prints no more. A named local it would cover only in part is refused. The answer says what `place` was named (parameter, slot, register, value, storage, leftover) and whether the C prints it (`shown`); a leftover is a variable of the function's table the C no longer uses. The answer gives the `type` the local holds after the call. A type it holds already, by the same name, is not written again; a call that changes nothing answers `unchanged` — while a typedef over the same base (`UINT64` for `ulonglong`) is applied, since the C prints its name.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
            first_use: AgentSchema.string("For a register local: the address of its first use."),
            function: AgentSchema.string(
              "The function's entry address; with `items`, the function they all belong to."
            ),
            items: {
              description: "Several variables of the function in one call.",
              items: AgentSchema.object(
                {
                  first_use: AgentSchema.string(
                    "For a register local: the address of its first use."
                  ),
                  name: AgentSchema.string("The new name; leave it out to type only."),
                  ordinal: AgentSchema.integer("Or a parameter by its position, from 0."),
                  storage: AgentSchema.string("The local's storage."),
                  type: AgentSchema.string("A C type for it."),
                },
                []
              ),
              type: "array",
            },
            name: AgentSchema.string("The new name; leave it out to type only."),
            ordinal: AgentSchema.integer("Or a parameter by its position, from 0."),
            shared: AgentSchema.boolean(
              "Name the whole storage once, for a slot the decompiler shows as several variables; with this, `storage` alone names it and `first_use` is not given."
            ),
            storage: AgentSchema.string('The local\'s storage, e.g. "EAX:4" or "Stack[-0x18]:4".'),
            type: AgentSchema.string(
              'A C type for it, e.g. "EFI_PEI_SERVICES **"; on an 8051 `BYTE xdata *` says which memory a pointer points into (`xdata`, `idata`, `code`).'
            ),
          },
          ["module", "function"]
        ),
        annotations: EDIT,
        run: async (call) => {
          const args = call.arguments;
          const digest = GhidraTools.module(args);
          const fn = args.string("function");
          const items = args.get("items");
          if (items !== undefined) {
            if (!Array.isArray(items)) throw new AgentToolError("`items` is a list of variables.");
            const requests: GhidraValue[] = [];
            const taken = ["name", "storage", "first_use", "ordinal", "type", "shared"];
            items.forEach((item, index) => {
              if (!isObject(item)) throw new AgentToolError("An item of `items` is an object.");
              // A key the call does not take would be dropped without a word — the name sent never
              // written, and an ok answer.
              const unknown = Object.keys(item)
                .filter((key) => !taken.includes(key))
                .sort();
              if (unknown.length > 0) {
                throw new AgentToolError(
                  `Item ${index} of \`items\` has ${unknown.map((key) => `\`${key}\``).join(", ")}, which this tool does not take; an item takes ${taken.map((key) => `\`${key}\``).join(", ")}. Nothing was written.`
                );
              }
              requests.push({ ...item, function: fn });
            });
            const payload = encodeUtf8(encodedGhidraValue({ items: requests }));
            return GhidraTools.answer(() =>
              backend.writeCall(digest, "rename/variables", payload, storeSignal(call.signal))
            );
          }
          if (args.optionalString("name") === undefined && !args.has("type")) {
            throw new AgentToolError(
              "Give `name`, `type`, or both — or `items` for several variables."
            );
          }
          const body = optional(args, ["function", "name", "storage", "first_use", "type"]);
          if (args.has("ordinal")) body.ordinal = args.integer("ordinal");
          if (args.bool("shared", false)) body.shared = true;
          const payload = encodeUtf8(encodedGhidraValue(body));
          return GhidraTools.answer(() =>
            backend.writeCall(digest, "rename/variable", payload, storeSignal(call.signal))
          );
        },
      },
      write(
        "ghidra_signature",
        "set/signature",
        "Set a function's signature",
        "Sets the C prototype of the function at `address`, the EDK2 way if wanted (`EFI_STATUS EFIAPI Foo (IN CONST EFI_PEI_SERVICES **PeiServices)`). Types the module lacks come from the EDK2 archive or from types a review defined. The name, the result and the parameters are what the text says; everything the call does not say stays as it was: the convention, places given by hand, the registers kept, `no_return`. The answer has the whole prototype twice, `before` and `after`, and `unchanged` where nothing had to be written. A convention is set by its word in the text; `EFIAPI` in a 32-bit module is `__cdecl`, as EDK2 defines it there. A function analysis left at `unknown` moves to the first convention that agrees with what its own RET takes off the stack, `convention_stays_unknown` says why none does, and `convention_disagrees` that the one it has does not. Places: without `storage` the parameters are where the module's compiler puts them. A 32-bit stack has no hole before a UINT64. In an 8051 module they are Keil C51's: the first three parameters by position, a byte in R7, R5, R3, two bytes in R6R7, R4R5, R2R3, a generic pointer in R1R2R3, four bytes in R4R5R6R7; the result in R7, R6R7, R1R2R3 or R4R5R6R7. What Keil passes in memory is refused with `storage_needed`, which names the parameter: read its place in the function's code and give `storage`, where a place in XDATA is its address and size (`0xF00787:1`). For a function no rule fits (a linker's clone that takes an argument in EDX, or returns through a pointer in ECX) give `storage`, one place per parameter as `ghidra_function` lists them (`[\"ECX:4\", \"Stack[0x4]:4\"]`), and `return_storage` (`EDX:4,EAX:4` for 64 bits, high part first, `void`); no dummy parameter is needed for a register the function does not read. Places given by hand stay at the next signature while the number and the sizes of the parameters are the same; otherwise the rule gives them again, and `storage_reset` says so. A convention that does not give such places is dropped (`convention_dropped` names one the text asked for), so the C prints none against them. `unaffected` names registers the function leaves as they were beyond what its convention keeps (`[\"EDX\"]` for a helper that never writes EDX): every caller's C then reads the value across the call. Claim it only from the function's instructions, every path, and the helpers it calls; `[]` takes it back. A function that never returns (a reset, a halt, a loop that waits for the watchdog) says so in the text (`__noreturn`, `_Noreturn`, `__attribute__((noreturn))`) or with `no_return`; its callers' C then stops at the call, and `callers_running_on` lists those whose body goes on. A thunk, one jump to another function, has its target's prototype: signing it signs the target, which `thunk_of` names; the name in the text is the thunk's own. A named local that lay where a parameter now is goes, and is in `locals_removed`. Refusals, after which nothing is changed: `invalid` (the text does not parse; the unknown type is named), `wrong_storage` (not one place per parameter, a size that is not its type's, one place twice), `storage_needed`, `name_taken` (a local or another function holds the name), `not_kept` (read back, the program does not hold what was asked).",
        {
          address: AgentSchema.string("The function's entry address."),
          no_return: AgentSchema.boolean(
            "The function never returns to its caller; false takes it back."
          ),
          reason: AgentSchema.string(
            "Why the signature is this one. Kept as `signature_reason`, apart from the name's reason."
          ),
          return_storage: AgentSchema.string(
            'Where the result is: "EAX:4", "EDX:4,EAX:4", "void".'
          ),
          signature: AgentSchema.string(
            "The C prototype. On an 8051 Keil's word before the `*` says which memory a pointer points into: `BYTE xdata *Index` (`xdata`, `idata`, `data`, `code`); without one it is code, and `points_into` in the answer says so."
          ),
          storage: AgentSchema.strings(
            'Where each parameter is, in order: "EDX:4", "Stack[0x4]:4".'
          ),
          unaffected: AgentSchema.strings(
            'Registers the function leaves unchanged beyond its convention: ["EDX"]; [] for none.'
          ),
        },
        ["address", "signature"],
        (args) => {
          const body = optional(args, ["address", "signature", "return_storage", "reason"]);
          if (args.has("storage")) {
            const places = args.get("storage");
            if (!Array.isArray(places) || !places.every((place) => typeof place === "string")) {
              throw new AgentToolError("`storage` is a list of places, one string per parameter.");
            }
            body.storage = places;
          }
          if (args.has("unaffected")) {
            const registers = args.get("unaffected");
            if (
              !Array.isArray(registers) ||
              !registers.every((register) => typeof register === "string")
            ) {
              throw new AgentToolError('`unaffected` is a list of register names, e.g. ["EDX"].');
            }
            body.unaffected = registers;
          }
          if (args.has("no_return")) body.no_return = args.bool("no_return", false);
          body.by = "agent";
          return body;
        }
      ),
      {
        name: "ghidra_comment",
        title: "Write a comment",
        description:
          "Sets the comment of `kind` at `address`, replacing the one there; empty `text` clears it. A plate comment heads a function in the C; pre and eol comments show in the C too. A comment is printed where the decompiler prints the instruction it sits on: a step folded into one expression (`&&`, a nested call) may show at the start of that block, or not at all — so a step is safest at the first instruction of its block, and the plate carries what the body cannot show. `items` writes several in one call, each in a transaction of its own.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
            address: AgentSchema.string("The address."),
            items: {
              description: "Several comments in one call.",
              items: AgentSchema.object(
                {
                  address: AgentSchema.string("The address."),
                  kind: AgentSchema.choice(
                    ["pre", "post", "eol", "plate", "repeatable"],
                    'Default "pre".'
                  ),
                  text: AgentSchema.string("The comment; empty clears it."),
                },
                ["address", "text"]
              ),
              type: "array",
            },
            kind: AgentSchema.choice(
              ["pre", "post", "eol", "plate", "repeatable"],
              'Default "pre".'
            ),
            text: AgentSchema.string("The comment; empty clears it."),
          },
          ["module"]
        ),
        annotations: EDIT,
        run: async (call) => {
          const args = call.arguments;
          const digest = GhidraTools.module(args);
          const items = args.get("items");
          if (items !== undefined) {
            if (!Array.isArray(items)) throw new AgentToolError("`items` is a list of comments.");
            for (const item of items) {
              if (!isObject(item)) throw new AgentToolError("An item of `items` is an object.");
            }
            const payload = encodeUtf8(encodedGhidraValue({ items }));
            return GhidraTools.answer(() =>
              backend.writeCall(digest, "set/comments", payload, storeSignal(call.signal))
            );
          }
          if (!(args.has("address") && args.has("text"))) {
            throw new AgentToolError(
              "Give `address` and `text` — or `items` for several comments."
            );
          }
          const body = optional(args, ["address", "text", "kind"]);
          const payload = encodeUtf8(encodedGhidraValue(body));
          return GhidraTools.answer(() =>
            backend.writeCall(digest, "set/comment", payload, storeSignal(call.signal))
          );
        },
      },
      write(
        "ghidra_function_extend",
        "function/extend",
        "Extend a body cut short",
        "Extends the body of `function` to `end` (exclusive), for a body the analysis ended at an instruction it took for the end of the flow, such as INT1: the last instruction is set to fall through and the following instructions join the body. Refused when a function holds part of the range or the range is not whole decoded instructions.",
        {
          end: AgentSchema.string("The first address past the new body."),
          function: AgentSchema.string("The function, by entry or any address inside it."),
        },
        ["function", "end"],
        (args) => {
          return optional(args, ["function", "end"]);
        }
      ),
      write(
        "ghidra_redecode",
        "redecode",
        "Decode a range of code again",
        "Decodes the instructions in [`start`, `end`) again from `start`, in the mode already there: the correction for a boundary the analysis got wrong, where it decoded from a byte inside an instruction. An instruction reaching into the range goes too. The answer lists the `instructions` now there and the `functions` whose bodies were fixed. A function whose entry now falls inside an instruction was cut at a false boundary: one Ghidra named is removed (`functions_removed`), one a review named stays and is reported (`entries_inside_instructions`) for `ghidra_function_delete` or `ghidra_function_merge`. Defined data in the range is refused: clear it first. The equates and the flow and fall-through overrides on the instructions there are put back on each instruction decoded again at the same address with the same mnemonic; `marks_lost` lists what had no such instruction to go back on. For 16-bit code in a 32-bit module use `ghidra_code_mode`. " +
          GhidraTools.othersText,
        {
          end: AgentSchema.string("The first address past the range: [start, end)."),
          reason: AgentSchema.string("What shows the boundary was wrong."),
          start: AgentSchema.string("The address the true instruction starts at."),
        },
        ["start", "end"],
        (args) => {
          return optional(args, ["start", "end", "reason"]);
        }
      ),
      write(
        "ghidra_code_mode",
        "set/code-mode",
        "Read a range as 16-, 32- or 64-bit code",
        "Reads the code in [`start`, `end`) as 16-bit, 32-bit or (in an X64 module) 64-bit x86. A 32-bit module holds 16-bit code at its reset vector (real mode, before the switch to protected mode), which Ghidra decodes as 32-bit and so gets wrong: overlapping instructions, nonsense C. An X64 module holds 16- and 32-bit code where a processor starts or resumes (an AP's startup, S3 resume) and decodes it in long mode; 64 reads a range as long mode again. The instructions in the range are cleared and decoded again from `start` in the given size, without leaving the range; functions there get their bodies fixed, and the bytes an instruction reaching past `end` held are decoded again in the mode there. Equates and flow overrides come back as with `ghidra_redecode`; `marks_lost` lists what could not. Addresses stay offsets: real-mode segments are not modelled, so a `cs:[F490h]` operand names F490h, not where it lands. `ghidra_disassembly` marks an instruction decoded in another size than the module's with `bits`. Defined data in the range is refused: clear it first. " +
          GhidraTools.othersText,
        {
          bits: {
            description: "The operand and address size; 64 only in an X64 module.",
            enum: [16, 32, 64],
            type: "integer",
          },
          end: AgentSchema.string("The first address past it: the range is [start, end)."),
          reason: AgentSchema.string("Why, in a few words: what shows the code is 16-bit."),
          start: AgentSchema.string('The first address of the code, e.g. "0x9DFE6E0".'),
        },
        ["start", "end", "bits"],
        (args) => {
          const body = optional(args, ["start", "end", "reason"]);
          const bits = args.integer("bits");
          if (bits !== 16 && bits !== 32 && bits !== 64) {
            throw new AgentToolError("`bits` is 16, 32 or 64.");
          }
          body.bits = bits;
          body.by = "agent";
          return body;
        }
      ),
      write(
        "ghidra_equate",
        "set/equate",
        "Name a constant in an instruction",
        "Names a constant an instruction holds — an I/O port (`PCI_CONFIG_ADDRESS` for 0xCF8), an MSR or register index, a magic value — as a Ghidra equate on that operand; the disassembly and the C show the name instead of the number, also where the number reaches an `out()` through a register. `value` picks the immediate operand that holds it, never a displacement in `[reg+1]`; `operand` picks one by index instead, and is how a displacement is named. Empty `name` removes it. One name stands for one value: a name already used for another is refused. A number the code computes (`ADD DL,4` to reach 0xCFC) is in no operand and gets a comment instead. Give every name an `enum` that groups it (`FCH_IO_PORT`, `AMD_MSR`, `LPC_DECODE_BITS`) and a `comment`: what the name stands for and where that is known from (a spec and its section, a coreboot or EDK2 header, the PPR, or `not confirmed`). The app shows the comment when the reader clicks the name, and the enum is shared with the next module reviewed, so a name given once brings its comment along: later, `name` and `enum` are enough. One value has one name in an enum. Instead of `address`, `functions` with `value` names that value wherever those functions hold it as an immediate operand; the answer lists `applied`, each address with its instruction, `skipped` operands, which keep another name they already have, `not_immediate`, where those functions hold the value as an address, and `stack_adjust`, where an immediate only sizes the stack frame (`push25 s0,0x0`, `sub esp,0x20`); neither is named. A small value is held by unrelated instructions too: `dry_run: true` answers the same and writes nothing, so read the instructions first and name by `address` where only some are meant. `items` takes several operands in one call, each `address` with its own `operand`, `value` or `name` over the call's own, all or none; that is the way to name a displacement in many places. `in_c` says whether the function's C now prints the name, `not_in_c` lists the names of `items` it does not: an equate stands on the instruction, and the C can print something else, such as an enum member the operand's type chose. A constant the decompiler made of several operands — a UINT64 compared as two 32-bit halves, which the C prints as one 64-bit number — is held by no operand: give its whole `value` at either instruction and the name goes on the C's constant itself, the answer saying `in_c_only: true`; an empty `name` with that `value` takes it off.",
        {
          address: AgentSchema.string("The instruction's address."),
          comment: AgentSchema.string(
            "What the name stands for and its source; replaces the member's comment."
          ),
          dry_run: AgentSchema.boolean(
            "With `functions`: answer what would be named and write nothing."
          ),
          enum: AgentSchema.string("The enum the name is a member of; made when missing."),
          enum_comment: AgentSchema.string('What the enum groups, e.g. "FCH legacy I/O ports".'),
          functions: AgentSchema.strings(
            "Functions by entry address, instead of `address`; needs `value`."
          ),
          items: {
            description:
              "Several operands, each {address, operand or value, and optionally name, enum, comment}.",
            items: AgentSchema.object(
              {
                address: AgentSchema.string("The instruction's address."),
                comment: AgentSchema.string("Its comment over the call's `comment`."),
                enum: AgentSchema.string("Its enum over the call's `enum`."),
                enum_comment: AgentSchema.string("Its enum's comment over the call's."),
                name: AgentSchema.string("Its name over the call's `name`."),
                operand: AgentSchema.integer("The operand by its index, from 0."),
                value: AgentSchema.string("Or the constant, to pick the operand that holds it."),
              },
              ["address"]
            ),
            type: "array",
          },
          name: AgentSchema.string("A C identifier, in the module's convention; empty removes it."),
          operand: AgentSchema.integer("Or the operand by its index, from 0."),
          value: AgentSchema.string(
            'The constant, e.g. "0xCF8", to pick the operand that holds it.'
          ),
        },
        ["name"],
        (args) => {
          const body = optional(args, [
            "address",
            "name",
            "value",
            "enum",
            "comment",
            "enum_comment",
          ]);
          if (args.has("functions") && args.has("items")) {
            throw new AgentToolError(
              "Give `functions` or `items`, not both: one call names by one of them."
            );
          }
          const functions = args.get("functions");
          if (functions !== undefined) body.functions = functions;
          const items = args.get("items");
          if (items !== undefined) body.items = items;
          if (args.bool("dry_run", false)) body.dry_run = true;
          if (args.has("operand")) body.operand = args.integer("operand");
          return body;
        }
      ),
      write(
        "ghidra_set_data",
        "set/data",
        "Name or type a datum",
        "Names and/or types the datum at `address`, e.g. a GUID or a table. A name on an `EFI_GUID` datum is the GUID registry's name for its bytes (`guid_registry`): any other is refused with the registry's, and a GUID it does not hold is added first with `ghidra_guid_add`. An empty `name` removes the label there, a leftover under a type that now names the place. An empty `type` removes the datum at `address`, or the one it sits inside, and lists it in `data_cleared`: its bytes are left undefined, free for `ghidra_redecode` or `ghidra_function_create` (`undefined1` is a datum of its own). A type laid over decoded instructions is refused, naming them, unless `clear_code: true`: they go, the function holding them gives those bytes up, and `code_cleared` says so. An address outside the image, such as an MMIO register, takes a name without `type` (there are no bytes to type, and a type is refused) and `outside_memory` says so: the C prints it where the code uses that address, and `ghidra_data` and the artifact's symbols do not list it. Data the new datum overlaps, or sits inside, is cleared and listed in `data_cleared`; a datum it replaces at the same address is `replaced_type`. A name at a function's entry is refused: that is `ghidra_rename`'s. `prints_as_constant`: Ghidra's decompiler takes an address with under three bit transitions (0x1000, 0x3000, 0x3800) for a mask and prints `(EFI_GUID *)0x3000` whatever the datum is called — name it in an end-of-line comment where the code uses it. " +
          GhidraTools.othersText,
        {
          address: AgentSchema.string("The address."),
          clear_code: AgentSchema.boolean(
            "Remove instructions the type covers and shorten the body."
          ),
          name: AgentSchema.string("Its name; empty removes the label."),
          type: AgentSchema.string(
            'Its C type, e.g. "EFI_GUID" or "UINT32[4]", on an 8051 also `BYTE xdata *`; empty removes the datum.'
          ),
        },
        ["address"],
        (args) => {
          const body = optional(args, ["address", "name", "type"]);
          // A boolean, as the schema says: read as a string it was refused every time.
          if (args.has("clear_code")) body.clear_code = args.bool("clear_code", false);
          return body;
        }
      ),
      write(
        "ghidra_describe",
        "set/description",
        "Write the module's description",
        "Writes the module's description — Markdown, what the module is for, how it works and how it is built — kept in the project and published with the review as an object of its own, which the app shows beside the code. With `section`, `text` replaces the body of that `## ` section only (added at the end if missing, or beside the section `before` or `after` names; either alone moves the section); without it, `text` is the whole description. Empty `text` is refused; `delete: true`, without `text`, removes the section named, or the whole description, and the answer says which in `removed`. With `section`, `old_text` and `new_text` change one string inside that section without sending the rest; refused unless `old_text` occurs there exactly once. Up to 256 KiB. The answer names the sections and the size, not the text: `ghidra_description` reads it. `origin` says whose code the module is — the category the app shows beside the module's name: `edk2` (the code matches EDK2), `edk2_modified` (an EDK2 base with the vendor's changes, its FILE_GUID kept or not), `amd` (AGESA), `intel` (FSP or reference code), `vendor` (the firmware vendor's or the board maker's own; `vendor` names it), `unknown`; `confidence` is `established` when the code was compared with the source or the origin is named in the module's own bytes, `inferred` otherwise, and `unknown` takes none. A FILE_GUID alone does not establish it. Given alone it changes nothing else; null removes it. It is published with the review, and agrees with the origin line in `What it is`. " +
          GhidraTools.descriptionFormat,
        {
          after: AgentSchema.string("The section this `section` goes just after."),
          before: AgentSchema.string("The section this `section` goes just before."),
          delete: AgentSchema.boolean(
            "Removes the section named, or the whole description. Takes no `text`."
          ),
          new_text: AgentSchema.string("What `old_text` becomes; may be empty."),
          old_text: AgentSchema.string(
            "A string in `section` to change; it must occur there exactly once. Goes with `new_text`, takes no `text`."
          ),
          origin: {
            additionalProperties: false,
            description:
              "Whose code the module is: `category`, `confidence`, and `vendor` for a `vendor` or `edk2_modified` module. Null removes it.",
            properties: {
              category: AgentSchema.choice(
                ["edk2", "edk2_modified", "amd", "intel", "vendor", "unknown"],
                "Whose code the module is."
              ),
              confidence: AgentSchema.choice(
                ["established", "inferred"],
                "established: compared with the source, or named in the module's own bytes; inferred: concluded from strings, interfaces or linked libraries. Not for `unknown`."
              ),
              vendor: AgentSchema.string(
                'The vendor\'s name, e.g. "Insyde", for `vendor` and `edk2_modified`.'
              ),
            },
            required: ["category"],
            type: ["object", "null"],
          },
          section: AgentSchema.string(
            'The `## ` heading whose body `text` replaces, e.g. "Execution flow".'
          ),
          text: AgentSchema.string(
            "The Markdown: the whole description, or one section's body without its heading."
          ),
        },
        [],
        (args) => {
          const body: { [key: string]: GhidraValue } = {};
          const origin = args.values.origin;
          if (origin !== undefined) body.origin = origin;
          const text = args.optionalString("text");
          if (text !== undefined) body.text = text;
          const old = args.optionalString("old_text");
          if (old !== undefined) body.old_text = old;
          const replacement = args.optionalString("new_text");
          if (replacement !== undefined) body.new_text = replacement;
          const before = args.optionalString("before");
          if (before !== undefined) body.before = before;
          const after = args.optionalString("after");
          if (after !== undefined) body.after = after;
          if (args.bool("delete", false)) body.delete = true;
          const section = args.optionalString("section");
          if (section !== undefined) body.section = section;
          return body;
        }
      ),
      write(
        "ghidra_sibling_transfer",
        "sibling/transfer",
        "Carry a review to another build",
        "Carries the last published review of `source`, another build of the same EC firmware, into this module at the places `ghidra_sibling_match` pairs: it creates the functions this module's analysis lacks, then writes the review's types, function names, signatures, parameters and locals, data and labels, equates, comments, groups, records (their address columns placed, each row's confidence kept, computed columns left out), interfaces, origin and description (its links placed); with `pairs` less, see below. A changed function gets only its name, its signature and a plate saying it changed: check it. Nothing this module already holds is overwritten — it is listed in `conflicts`; what it holds as the source has it counts in `already_there`. Between two EC modules the catalogue ties to one board, the shared types the source holds and a carried item names are taken into this module first; a copy an earlier carry wrote gives way, one changed since is a conflict. `unplaced` lists what has no single place here (inside a changed function, where the shift is unsettled). An address a carried comment or a name's reason names, and the review knows as one, is written as its place here (`comments_with_placed_addresses`: each change); `comments_naming_moved_addresses` lists the comments still naming the source's — one with no single place here, or a number in the image's range the review does not know as an address. The module remembers which revision it carried: a later run carries only what the source changed since. Functions only this module has are listed by ghidra_sibling_match, never deleted. `dry_run` answers what would be written and writes nothing. Nothing is published: publish when it reads right. Between two firmwares of one chip that are not builds of one another, and between any two 8051 modules, `pairs` places everything in place of the shift: `functions` rows {source_entry, target_entry, level: exact|ram|similar}, `data` rows {source_address, target_address} (RAM and image alike; the chip's registers stay where they are), and `instructions` by source entry, a list of [source, target] instruction addresses; a pair not among the instructions its two functions hold (the target's as last published) is left out (`instruction_pairs_left_out`; `target_bodies_unchecked` when the target has no published bodies, `target_bodies_from` when it holds writes not yet published). Inside an exact or ram pair only the stretch from the entry is placed by its distance; a later piece of a body in pieces is placed by `instructions`. An equate carries only where the target's operand holds the same number (`unplaced`: value_differs); one whose name is no C identifier is the source's defect (source_invalid). A function whose name is a conflict keeps it in its carried signature (`signatures_keeping_the_target_name`). exact and ram pairs carry whole — one whose bodies differ in length, or whose RAM `data` does not map, carries as similar (`downgraded`); a similar pair carries its name, signature and plate with a line saying to check it, and its comments only where `instructions` places them; with `similar: \"names\"` it carries its name, signature, parameters with their types and, by name alone, the locals this module holds in the same storage, and no plate, comment, equate or reason for its name; a datum carries its name and type and no comment, and no record row carries (`unplaced`: names_only, storage_differs, ambiguous_local, locals_unread; `left_by_names` tallies them). A plate an earlier full carry wrote stays until a reviewer replaces it. A local the target's function refuses is listed in `unplaced` as not_taken, with the owner's answer. Only the types the carried items name come with them; a datum's field or element is placed at the same distance from its datum's place, unless the two data differ in size (`data_size_mismatches`). A record carries row by row, each row an inference, its code lists without the items that have no place (`row_items_left_out`), an EC RAM offset placed through `data`; between boards gpio and smbus_peers are the board's wiring and do not carry; nor do a type named for the source's board (…_NM_D562) or holding one — a datum so typed carries its name — and the type and comments of a GPIO port register (`unplaced`: board_type, board_wiring). In any transfer a shared type whose library is another board's than this module's stays behind too, listed as other_board; what named it carries without it (board_type). The description and origin stay the module's own. A source address the pairs give no place is written with the source's board after it (\"0x23644 (NM-D562)\"). With `pairs` the source's description, groups, interfaces, origin and its records' status and notes are not carried (`not_carried` names those it has): write them here. Between two 8051 modules a bare number in a text that may name XDATA or the flash data area stays as the source has it, unless the text says CODE right before it (\"CODE 0xF239\"), or it is a link's address or stands in brackets after the name of the function there; `numbers_left_as_written` lists, by place, those the pairs give another place, as code or as XDATA, and names like FUN_CODE_a92c: read each. The answer adds `planned` (each write: what, place, its value), `levels`, `downgraded`, `not_in_pairs` (the source's items no pair reaches) and `comments_naming_unmapped_addresses`. A re-run with a grown list carries what is new; a pair given another target leaves what an earlier run wrote at the old one, and a pair whose level changed finds its earlier plate a conflict.",
        {
          dry_run: AgentSchema.boolean("Answer what would be written, and write nothing."),
          pairs: {
            description: "Between two firmwares: functions, data and instructions, as above.",
            type: "object",
          },
          pairs_file: AgentSchema.string(
            "In place of `pairs`, for a list too long to send: the name of a .json file holding it in the server's SiblingPairs folder, beside GhidraProjects. A name, no folder. Only an agent on the server's machine can put a file there; a remote client sends `pairs`. The whole answer is written beside it as <name>.result.json (<name>.dry-run.result.json for a dry run), and the call answers its counts: each list as its length, the reasons tallied."
          ),
          similar: AgentSchema.string(
            "Between firmwares, what a similar pair carries: `full` (the default) its name, signature, plate and the comments `instructions` places; `names` its name, signature, parameters and the locals this module holds in the same storage, and nothing of the source's words: no datum's comment and no record row either. exact and ram pairs carry whole either way."
          ),
          source: AgentSchema.string("The SHA-256 of the build whose published review is carried."),
          summary: AgentSchema.boolean(
            "Answer the counts only: each list as its length, the reasons tallied."
          ),
        },
        ["source"],
        (args) => {
          const body: { [key: string]: GhidraValue } = { source: args.string("source") };
          const similar = args.optionalString("similar");
          if (similar !== undefined) body.similar = similar;
          if (args.bool("dry_run", false)) body.dry_run = true;
          const file = args.values.pairs_file;
          if (file !== undefined) body.pairs_file = file;
          if (args.bool("summary", false)) body.summary = true;
          const pairs = args.values.pairs;
          if (pairs !== undefined) {
            // An object a client sent as its JSON text is the object it spells.
            const spelled = typeof pairs === "string" ? jsonOfText(pairs) : undefined;
            body.pairs = isRecord(spelled) ? spelled : pairs;
          }
          return body;
        }
      ),
      write(
        "ghidra_ec_reapply",
        "ec/reapply",
        "Bring an older EC module up to the EC pass",
        "EC only: adds to a module created before these were part of creation the flash references past the image extent, their FlashRef_ labels and plates, the eflash_data block over the flash data area, and refs_past_extent in the facts; makes a shorter eflash_data block grow to the last flash address the code uses (block: grown, was_end), counting only a reference from an instruction the program holds (references_undecoded lists the others: once that code is decoded, call this again); removes a FlashRef_ label, its reference and plate an earlier rule made from a value the code never uses as an address, unless a review renamed it; on a Ghidra with nds32-standby-1 also disassembles the code after each standby and gives the functions it cut their whole body (standby_* in the answer); brings the register labels and the plates of single-interrupt ISRs the EC pass placed to the register and IRQ maps as they are now (IT8227E names from the firmware, IT8320 names marked unverified): a label is the pass's while it is IMPORTED and carries a name the map gives or gave that address (its # replaced: lines), a plate or a register's comment while it is word for word one the pass wrote; a label, plate or comment a review changed is kept and listed in `kept` (registers_renamed, registers_added, register_notes_refreshed, isr_plates_refreshed count the rest); on an 8051 module (ite-8051, ene-8051) only reads every Keil switch: the table after each call of ?C?CCASE/?C?ICASE made data, its targets decoded and the call a switch in its function (keil_case_* in the answer); where gp has one value, moves the references the analysis made to the bare displacement of a gp-relative instruction, or of an access through a pointer an addi.gp made, to the address reached, and adds the missing ones (gp_references; what a review made or cannot be settled stays, gp_references_kept with why; gp_loops lists the accesses whose pointer steps in a loop); gives each switch that lacks cases of its table those cases, and lists them as `ghidra_function_create` does (`switches`, `switches_not_recovered`); touches nothing else; safe to repeat.",
        {},
        [],
        () => ({})
      ),
      {
        name: "ghidra_set_interfaces",
        title: "Record the module's interfaces",
        description:
          "Records what the module installs, locates and is notified of, read from its code — the record the app shows in the module's popover and a dependency graph is built from, without reading the description. Each list given replaces that list; null takes the answer back; a list not given stays. An empty list is an answer: the module does none of that. A list left unanswered keeps the review short of complete. `installs`: InstallPpi, ReInstallPpi, a list handed over at entry; InstallProtocolInterface, InstallMultipleProtocolInterfaces, ReinstallProtocolInterface. `locates`: LocatePpi, LocateProtocol, HandleProtocol on a known GUID, outside the dependency expression. `notifies`: NotifyPpi, RegisterProtocolNotify, a protocol notify event. One call that installs a descriptor list gives one entry per GUID, all with the call's address. The dependency expression is not written here: the UEFI parser reads it from the FFS file. Each entry carries its `purpose`: why the module needs it and what it gives. Every entry is checked — the GUID's form, its name the GUID registry's (a GUID the registry does not hold is added first with `ghidra_guid_add`), the address a call in a function or a typed datum, a callback a function's entry — and one wrong entry refuses the whole call. Read back, each entry carries the registry's name, and `recorded_name` where an older record wrote another. The answer is the record, as `ghidra_interfaces` reads it.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
            installs: {
              items: AgentSchema.object(
                {
                  address: AgentSchema.string(
                    "Where the module supplies the GUID: the call, in the function that passes the GUID or its descriptor (to the service, or to a wrapper it calls), or the typed descriptor or list itself where no call of the module's holds it."
                  ),
                  condition: AgentSchema.string(
                    '`always`, or when it happens: "only on S3 resume", "only in recovery".'
                  ),
                  guid: AgentSchema.string(
                    'The GUID, 8-4-4-4-12: "0AE8CE5D-E448-4437-A8D7-EBF5F194F731".'
                  ),
                  kind: AgentSchema.choice(["ppi", "protocol"], "A PPI or a protocol."),
                  method: AgentSchema.choice(
                    ["install", "reinstall", "handoff"],
                    "install (InstallPpi, InstallProtocolInterface, InstallMultipleProtocolInterfaces; the default), reinstall (ReInstallPpi, ReinstallProtocolInterface), handoff (a list handed over without a service call: SecCore's to PeiCore, PeiCore's own)."
                  ),
                  name: AgentSchema.string(
                    'The GUID registry\'s name for it (`guid_registry`): "gEfiPeiMemoryDiscoveredPpiGuid".'
                  ),
                  purpose: AgentSchema.string(
                    "One or two sentences: why the module needs this and what it gives — what the interface is used for here, and anything particular about its use (a field it reads, a second install, what a failed lookup leads to)."
                  ),
                },
                ["guid", "name", "kind", "address", "condition", "purpose"]
              ),
              type: "array",
            },
            locates: {
              items: AgentSchema.object(
                {
                  address: AgentSchema.string(
                    "Where the module supplies the GUID: the call, in the function that passes the GUID or its descriptor (to the service, or to a wrapper it calls), or the typed descriptor or list itself where no call of the module's holds it."
                  ),
                  condition: AgentSchema.string(
                    '`always`, or when it happens: "only on S3 resume", "only in recovery".'
                  ),
                  guid: AgentSchema.string(
                    'The GUID, 8-4-4-4-12: "0AE8CE5D-E448-4437-A8D7-EBF5F194F731".'
                  ),
                  kind: AgentSchema.choice(["ppi", "protocol"], "A PPI or a protocol."),
                  name: AgentSchema.string(
                    'The GUID registry\'s name for it (`guid_registry`): "gEfiPeiMemoryDiscoveredPpiGuid".'
                  ),
                  purpose: AgentSchema.string(
                    "One or two sentences: why the module needs this and what it gives — what the interface is used for here, and anything particular about its use (a field it reads, a second install, what a failed lookup leads to)."
                  ),
                  required: AgentSchema.boolean(
                    "true when the module stops or fails without it, false when it goes on."
                  ),
                },
                ["guid", "name", "kind", "address", "condition", "purpose", "required"]
              ),
              type: "array",
            },
            notifies: {
              items: AgentSchema.object(
                {
                  address: AgentSchema.string(
                    "Where the module supplies the GUID: the call, in the function that passes the GUID or its descriptor (to the service, or to a wrapper it calls), or the typed descriptor or list itself where no call of the module's holds it."
                  ),
                  callback: AgentSchema.string("The entry of the function called."),
                  condition: AgentSchema.string(
                    '`always`, or when it happens: "only on S3 resume", "only in recovery".'
                  ),
                  guid: AgentSchema.string(
                    'The GUID, 8-4-4-4-12: "0AE8CE5D-E448-4437-A8D7-EBF5F194F731".'
                  ),
                  kind: AgentSchema.choice(["ppi", "protocol"], "A PPI or a protocol."),
                  name: AgentSchema.string(
                    'The GUID registry\'s name for it (`guid_registry`): "gEfiPeiMemoryDiscoveredPpiGuid".'
                  ),
                  purpose: AgentSchema.string(
                    "One or two sentences: why the module needs this and what it gives — what the interface is used for here, and anything particular about its use (a field it reads, a second install, what a failed lookup leads to)."
                  ),
                },
                ["guid", "name", "kind", "address", "condition", "purpose", "callback"]
              ),
              type: "array",
            },
          },
          ["module"]
        ),
        annotations: EDIT,
        run: async (call) => {
          const digest = GhidraTools.module(call.arguments);
          const fields: { [key: string]: GhidraValue } = {};
          for (const list of ["installs", "locates", "notifies"]) {
            const given = call.arguments.values[list];
            if (given !== undefined) fields[list] = given;
          }
          if (Object.keys(fields).length === 0) {
            throw new AgentToolError(
              "Give installs, locates or notifies; an empty list is an answer, null takes one back."
            );
          }
          const payload = encodeUtf8(encodedGhidraValue(fields));
          return GhidraTools.answer(() =>
            backend.writeCall(digest, "set/interfaces", payload, storeSignal(call.signal))
          );
        },
      },
      {
        name: "ghidra_group",
        title: "Group the module's code",
        description:
          "Makes, changes or deletes one group — the functions, global variables, types and enums of one subsystem (a power sequence, the flash data area, one device's driver), as a source file would hold them; the Code tab lists each group with its members. A thing usually joins its group as it is named: `group` in `ghidra_rename`, `ghidra_set_data`, `ghidra_type` or `ghidra_equate`. This call gives a group its `description` — what the subsystem does (null takes it out) — and moves members: `functions`, `variables` and `types` set a kind's members (entries, addresses, type names); `add` and `remove`, each an object of the same three lists, change them; `delete: true` deletes the group, its members then in no group. `name` is one line of at most 64 characters. A function must exist (an address inside it stands for it), a variable be a named global (`ghidra_set_data`), a type be the module's; a thing in both `add` and `remove` is refused. Functions and variables are kept by address, types by name: a type renamed leaves its group (`stale`) and joins again under its new name. A thing is in one group: one added here leaves the group it was in, and a group left empty is deleted. The answer is the group written, as `ghidra_groups` reads it (none once deleted), and by name the groups the write changed: `changed`, those a member left, `deleted`, those left empty or deleted. `ghidra_groups` reads them all.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
            add: {
              description: "Members to add: `functions`, `variables`, `types`, each a list.",
              type: "object",
            },
            delete: AgentSchema.boolean("true deletes the group; give only `name` with it."),
            description: {
              description: "What the subsystem does; null takes it out.",
              type: ["string", "null"],
            },
            functions: AgentSchema.strings(
              'The group\'s functions, replacing them: entries, "0x1E596".'
            ),
            name: AgentSchema.string('The group\'s name, one line: "FlashDataArea".'),
            remove: {
              description: "Members to take out: `functions`, `variables`, `types`, each a list.",
              type: "object",
            },
            types: AgentSchema.strings("The group's types and enums, replacing them: names."),
            variables: AgentSchema.strings(
              'The group\'s variables, replacing them: addresses, "0x80100".'
            ),
          },
          ["module", "name"]
        ),
        annotations: EDIT,
        run: async (call) => {
          const digest = GhidraTools.module(call.arguments);
          const fields: { [key: string]: GhidraValue } = {};
          for (const key of [
            "name",
            "description",
            "functions",
            "variables",
            "types",
            "add",
            "remove",
            "delete",
          ]) {
            const given = call.arguments.values[key];
            if (given !== undefined) fields[key] = given;
          }
          const payload = encodeUtf8(encodedGhidraValue(fields));
          return GhidraTools.answer(() =>
            backend.writeCall(digest, "set/group", payload, storeSignal(call.signal))
          );
        },
      },
      {
        name: "ghidra_set_record",
        title: "Write one of the module's records",
        description:
          "Writes one record of the module's analysis profile (`ghidra_records` with `record` gives its columns), read from the code. `rows` replaces the whole table; `upsert` puts rows by key (a row whose key is recorded replaces it); `patch` changes recorded rows by key, only the columns given (null takes one out), the rest kept; `delete` takes rows by key, each an object of the key's columns. Every row carries `confidence` — `established` (the code shows it) or `inference` — and may carry a `note`. A code column takes an address inside a function, a data column an address in the module's memory; a ref names a row of another record by its key (a value, or an object of the key's columns), and one that names no row is a warning in the answer, not a refusal. A computed column is never written. `status`: `partial` (with a `note` saying what is left), `complete` (at least one row), `none` (no rows, with a `note` saying why); null takes the record back to unanswered and empty. Rows written to an unanswered record without a status make it partial, noted \"review continues\". In a record whose list groups its rows into branches (host commands by port pair), `branch_notes` gives a branch its own note — what the review covered and left out there — shown with that branch. `note` says what the record's rows cover, in a sentence; `not_checked` what the review has not checked yet, so the reader does not take the rows as whole there (a partial record needs one of the two). Every value is checked first and one wrong value refuses the whole call, naming it as `record[row i].column: expected …`.",
        inputSchema: AgentSchema.object(
          {
            module: GhidraTools.moduleProperty,
            branch_notes: {
              additionalProperties: { type: ["string", "null"] },
              description:
                'A note per branch, by its value ("62/66"); merged into the stored ones, null removes one.',
              type: "object",
            },
            delete: {
              description: "Keys of rows to take out, each an object of the key's columns.",
              items: { type: "object" },
              type: "array",
            },
            not_checked: AgentSchema.string(
              "What the review has not checked yet in this record; null or empty clears it."
            ),
            note: AgentSchema.string(
              "The record's note: what is left (partial), why there are none (none), what the rows leave out."
            ),
            patch: {
              description:
                "Recorded rows by key, each the key's columns and only those to change; null takes a column out.",
              items: { type: "object" },
              type: "array",
            },
            record: AgentSchema.string('The record\'s id: "irq_map", "ec_ram".'),
            rows: {
              description:
                "The whole table: each row its columns, `confidence` and an optional `note`.",
              items: { type: "object" },
              type: "array",
            },
            status: {
              description: "partial, complete or none; null takes the record back to unanswered.",
              enum: ["partial", "complete", "none", null],
              type: ["string", "null"],
            },
            upsert: {
              description: "Rows to put by key, replacing a row of the same key.",
              items: { type: "object" },
              type: "array",
            },
          },
          ["module", "record"]
        ),
        annotations: EDIT,
        run: async (call) => {
          const digest = GhidraTools.module(call.arguments);
          const fields: { [key: string]: GhidraValue } = {
            record: call.arguments.string("record"),
          };
          for (const field of [
            "status",
            "note",
            "not_checked",
            "branch_notes",
            "rows",
            "upsert",
            "patch",
            "delete",
          ]) {
            const given = call.arguments.values[field];
            if (given !== undefined) fields[field] = given;
          }
          // A client holding the tool's schema from before a field was added sends an object it does
          // not know as its JSON text: taken as the object it spells (issue 9b5f357e).
          for (const field of ["branch_notes", "rows", "upsert", "patch", "delete"]) {
            const given = fields[field];
            if (typeof given !== "string") continue;
            const spelled = jsonOfText(given);
            if (isRecord(spelled) || Array.isArray(spelled)) fields[field] = spelled;
          }
          if (Object.keys(fields).length <= 1) {
            throw new AgentToolError(
              "Give status, note, not_checked, branch_notes, rows, or upsert/patch/delete."
            );
          }
          const payload = encodeUtf8(encodedGhidraValue(fields));
          return GhidraTools.answer(() =>
            backend.writeCall(digest, "set/record", payload, storeSignal(call.signal))
          );
        },
      },
      write(
        "ghidra_type",
        "type",
        "Define a type",
        "Defines structures, unions, enums and typedefs from C in the module, shared with modules opened after the next publish. The text is read whole before anything is written: one that does not parse, or names a type nobody holds (`unknown_type`), changes nothing. It changes the types it defines and no other; a type it only names is the program's, else the shared one, else EDK2's. A type that came from EDK2 and is defined here becomes this module's own, in the same place, and every use of it follows (`edk2_replaced`): do it only where the code shows another layout. `definitions` tells of each type of the text whether it is `new`, `changed` or `unchanged`, and `unchanged: true` beside them that nothing was written. Write the tag: `typedef struct _NAME { … } NAME;`. Without `c`, `name` picks a type the module or its archives hold. `description` says what the type is and where its layout is known from; `comments` gives fields or enum members theirs — what each holds and its source. The app shows them when the reader clicks the type or a field; an empty comment removes one. A type defined again keeps its members' comments (`comments_kept` counts them, `not_kept` lists those of members that are gone), its description, its category (a shared type stays under /ByteRipper; `path` says where), an enum's width, and the equates of the members that stay (`equates_orphaned` lists the others). When its size changes, `resized` lists what holds it: data, laid out again; the structures around it; locals, whose storage stays until they are typed again. A datum with no room for the new size is refused (`overlap`) with what stands there. In an 8051 module a pointer names its memory as in a signature (`BYTE xdata *Buffer`), and bit fields are laid out from the least significant bit, as Keil C51 does — the first declared is bit 0 — and `bit_fields_from_lsb` names the structures so laid out. A comment written in the C beside a member — after it on its line, or on the lines before it — becomes that member's comment (`comments_from_c`), over a kept one; one no member takes is listed in `comments_not_placed`; `comments` is set last and wins. A type written inside another — a function pointer, a nested structure — is named `STRUCT_Field`, one with no field name `STRUCT_Part<offset>`; when the program already holds that function type with another prototype, the C's prototype replaces it, and the answer names it in `member_types_replaced`. A structure is laid out by the compiler spec unless the C says otherwise: `#pragma pack(1)` … `#pragma pack()` is how a packed record is written, and `size` beside the field offsets is how a wrong layout shows. `delete: true` with `name` removes a type the program holds — a probe or a mistake — so a publish cannot carry it; a type an archive holds is refused, and so is one still used by another type, a datum or a function's signature or locals, naming where. With `shared: true` and a `reason` it takes a type out of the shared review archive instead: a name that turned out false. The typedef and its tag go together, and it is refused while another archive type uses them, naming those. `names` in place of `name` withdraws several as one set — types that point at each other, which one at a time each refuse — refused only while a type outside the set uses a member. Who and why are recorded and shown by `ghidra_type_definition` (`withdrawn`). Modules that took the type keep their copy, but no module opened after it gets it, and a publish cannot bring it back — it reads as a `type_conflicts` entry whose origin says `withdrawn`, and no proposal overrides that. Owners already running hold their copy of the archive until they restart. `ghidra_type_uses` lists what still names it, to walk and correct. A program that holds a type keeps its own copy: `name` alone answers that one, never the shared one. A shared type is a library's, not a module's: `library` names it — the specification or reference code (edk2, amd, intel, toolchain), a published standard (standard:i8042, standard:smbus), the firmware vendor (insyde, ami, phoenix, byosoft), the laptop maker (lenovo, dell, hp, asus, acer, msi, getac, …), the ODM (compal, quanta, wistron, …), the chip or core vendor (ite, nuvoton, ene, andes, …), or board:<board> for what only one board's images share — beside the `c` that defines it, or with `name`. A publish shares no type without one (`type_library`); name only what you know. `take_shared: true` with `name` takes the shared type into the module — in place of the program's own copy wherever it is used (`taken_from_shared`) — as the library's: it is not this module's to offer back, each publish first brings it to the archive's version (`types_refreshed`), and in a UEFI module an edit of it here is refused (`taken_type`): change it with `ghidra_type_propose`. In an EC module the edit is kept and the type is the module's own from then on (`no_longer_shared`). What came with it is in `came_along`. A type of another board, or made of one, is refused (`other_board`), each named with its board and the way out. A type taken by its name is the same. Take a type another module wrote instead of defining it again; after an applied proposal, said on the ticket, nothing is to do.",
        {
          c: AgentSchema.string("The C text."),
          comments: {
            additionalProperties: { type: "string" },
            description: "A comment per field or enum member, by its name.",
            type: "object",
          },
          delete: AgentSchema.boolean("Remove the type `name` from the program. No `c` with it."),
          description: AgentSchema.string("What the type is, and its source."),
          display: { description: GhidraTools.displayWords, type: "object" },
          is: AgentSchema.string(
            "With `shared`: the library's type the withdrawn name was invented for (`PEI_CORE_FV_HANDLE`). The name never enters the archive again, and a module holding it keeps it as unfinished work until what uses it is retyped."
          ),
          library: AgentSchema.string(
            "The library the type belongs to, with `c` or `name`: edk2, amd, intel, toolchain, standard:<name>, insyde, ami, phoenix, a laptop maker, an ODM, a chip or core vendor (ite, andes, …), or board:<board>. Required before a new type is shared."
          ),
          name: AgentSchema.string("Without `c`: the type to describe, comment or delete."),
          names: AgentSchema.strings(
            "With `delete` and `shared`, in place of `name`: types withdrawn together as one set."
          ),
          reason: AgentSchema.string(
            "With `shared`: why the name is withdrawn. Required, and recorded."
          ),
          revision: AgentSchema.string(
            "With `c` and `library`: the library's older revision this type is as the module has it — the first release tag whose source has that layout (`edk2-stable202005`), or the difference where no tag is found (`before DllCharacteristics`); kept beside the current type under the same name, never found by the name alone. With `take_shared` and `name`: that revision, as `ghidra_type_definition` lists it in `revisions`."
          ),
          shared: AgentSchema.boolean(
            "With `delete`: from the shared review archive, not the program."
          ),
          size: AgentSchema.integer(
            "With `c` defining enums: the width in bytes of each, 1 to 8 — 3 for a 24-bit value passed in three byte registers, which C cannot say. Without it a redefinition keeps the enum's width."
          ),
          take_shared: AgentSchema.boolean(
            "With `name` alone: the shared review types' copy replaces the program's own wherever it is used."
          ),
        },
        [],
        (args) => {
          const body = optional(args, ["c", "name", "description", "library", "revision"]);
          if (args.bool("take_shared", false)) {
            if (
              body.c !== undefined ||
              body.name === undefined ||
              args.bool("delete", false) ||
              args.bool("shared", false)
            ) {
              throw new AgentToolError(
                "`take_shared` takes `name` alone: no `c`, `delete` or `shared`."
              );
            }
            body.take_shared = true;
          }
          const names = args.strings("names");
          if (names.length > 0) {
            if (
              !(args.bool("delete", false) && args.bool("shared", false) && body.name === undefined)
            ) {
              throw new AgentToolError(
                "`names` goes with `delete` and `shared`, in place of `name`."
              );
            }
            body.name = names[0] as string;
            body.names = names;
          }
          if (args.bool("delete", false)) {
            if (body.c !== undefined || body.name === undefined) {
              throw new AgentToolError("`delete` takes `name` and no `c`.");
            }
            body.delete = true;
          }
          if (args.bool("shared", false)) {
            if (!args.bool("delete", false))
              throw new AgentToolError("`shared` goes with `delete`.");
            const reason = args.optionalString("reason");
            if (reason === undefined || trimWhitespacesAndNewlines(reason) === "") {
              throw new AgentToolError("Taking a type out of the shared archive needs a `reason`.");
            }
            body.shared = true;
            body.reason = reason;
            const given = args.optionalString("is");
            const what = given === undefined ? undefined : trimWhitespacesAndNewlines(given);
            if (what !== undefined && what !== "") body.is = what;
          } else if (args.get("is") !== undefined) {
            throw new AgentToolError(
              "`is` goes with `delete` and `shared`: the library's type a withdrawn name is."
            );
          }
          if (body.c === undefined && body.name === undefined) {
            throw new AgentToolError("Give the type's `c`, or the `name` of one the module holds.");
          }
          if (args.get("size") !== undefined) {
            const size = args.integer("size");
            if (body.c === undefined || size < 1 || size > 8) {
              throw new AgentToolError(
                "`size` goes with `c` defining an enum, and is 1 to 8 bytes."
              );
            }
            body.size = size;
          }
          const comments = args.get("comments");
          if (comments !== undefined) {
            if (
              !isObject(comments) ||
              !Object.values(comments).every((one) => typeof one === "string")
            ) {
              throw new AgentToolError("Argument `comments`: expected an object of strings.");
            }
            body.comments = comments;
          }
          // Passed as given: the owner checks it strictly.
          const display = args.get("display");
          if (display !== undefined) {
            if (!isObject(display)) {
              throw new AgentToolError("Argument `display`: expected an object of field displays.");
            }
            body.display = display;
          }
          return body;
        }
      ),
    ];
  },

  /**
   * A citation of a body's constant, sent as the registry's change.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.change
   */
  async change(
    call: AgentCall,
    backend: GhidraBackend,
    change: LibraryChange
  ): Promise<GhidraAnswer> {
    const digest = GhidraTools.module(call.arguments);
    const request: LibraryRequest = {
      action: "cite",
      dryRun: call.arguments.bool("dry_run", false),
      change,
    };
    return GhidraTools.answer(() => backend.library(digest, request, storeSignal(call.signal)));
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.libraryTools */
  libraryTools(backend: GhidraBackend): GhidraTool[] {
    return [
      {
        name: "ghidra_library",
        title: "Match a module against the library registry",
        description:
          "The module's functions against the shared registry of reviewed library functions, matched by body (Ghidra's Function ID: the code with relocated addresses masked, and its constants). `applied`: functions carrying the current version of their entry. `to_apply`: matches that link by themselves — `ghidra_create` links them, and `ghidra_library_apply` without `address` does: the function takes the entry's number, name and signature, and what the project wrote on it stays. A body that differs from an entry only in the codes an assert routine is called with links as a variant of it. `edited`: linked and dirty, written on since: the next publish offers it to the entry. `short_candidate`: a body under four instructions with the same bytes as an entry, the bytes that encode a reference aside: nothing links by itself, and a review binds it with `ghidra_library_apply` from how it is called, or names it and proposes it as a new entry. `several`: several entries fit the body and nothing it calls or reads tells them apart: link the one it is by `id`. `waits_for`: the entry fits, and the function links by itself once the callee `why` names is bound; one linked already is stored as the module's own until then. `calls_unknown`: the registry does not know what the entry calls: link it if its calls show it is that function. `candidates`: bodies of an entry's shape with other constants, each difference listed (`value`, `entry_value`, `assert`): other functions unless a review says why the values make no difference; `state: callee_differs`, a body that calls another function where the entry's calls its callee — the body's hash leaves call targets out, so a ZeroMem wrapper has SetMem's — or whose other constant is in a call (another EFI_PEI_SERVICES slot, another service) is another function: no apply links it, and `why` names the call. `state: global`: the entry reads a global of a shared type where this function's global is untyped or of another type: `why` names both; type the global and the function links. `refuted`: linked in the project, while its calls, data or body say it is another function: a publish stores it as the module's own. `duplicates`: a further copy of a routine the module holds twice: it keeps a name of its own and needs no link. `declined`: entries a review refused for the function. With `id`: one entry — its index row, its review, its history and `gaps`, what its review lacks, read from the review itself; `library_registry` reads the `function_parts` left out of the review. A match's `gaps` are the function's own missing parts as the last published analysis recorded them, and `entry_gaps` the entry's, so a decision to link or take can be made without opening either — and the two are read in the same words.",
        inputSchema: AgentSchema.object(
          {
            id: AgentSchema.string(
              "An entry's id, as `library_registry` or a match lists it: read that entry."
            ),
            module: GhidraTools.moduleProperty,
          },
          ["module"]
        ),
        annotations: READ_ONLY,
        run: async (call) => {
          const digest = GhidraTools.module(call.arguments);
          const id = call.arguments.optionalString("id");
          if (id !== undefined) {
            return GhidraTools.answer(() =>
              backend.library(digest, { action: "entry", id }, storeSignal(call.signal))
            );
          }
          return GhidraTools.answer(() =>
            backend.library(digest, { action: "status" }, storeSignal(call.signal))
          );
        },
      },
      {
        name: "ghidra_library_cite",
        title: "Cite the source of a body's constant",
        description:
          "A body that refers to data enters the registry only if the data is a constant defined in its own library's source. Cite the file and line after comparing the bytes with that source; the registry cannot check it and keeps who said so. Give `id` for an entry's bodies, or `body` for one, also before its first publish: a publish's `library.not_library` names the key. A GUID never qualifies. A string an `amd`, `intel`, `ite` or `toolchain` body reads needs no citation: its bytes enter the entry and are compared byte for byte; an `edk2` body's string does. A body with two constants has two citations: another file or line adds one, the same file and line replaces it, `remove: true` takes it away. `citations` says which, with what was replaced; the registry keeps that. `dry_run: true` answers the same and writes nothing.",
        inputSchema: AgentSchema.object(
          {
            body: AgentSchema.string("One body key."),
            dry_run: AgentSchema.boolean("Answer what would be done and write nothing."),
            file: AgentSchema.string("The source file, by its path in its tree."),
            id: AgentSchema.string("The entry; omit when naming a `body`."),
            line: AgentSchema.integer("The line that defines the constant."),
            module: GhidraTools.moduleProperty,
            note: AgentSchema.string("What was compared."),
            remove: AgentSchema.boolean("Take this file and line away."),
          },
          ["module", "file", "line"]
        ),
        annotations: EDIT,
        run: async (call) => {
          const args = call.arguments;
          const change: LibraryChange = {
            action: "cite",
            id: args.optionalString("id"),
            body: args.optionalString("body"),
            reason: args.optionalString("note"),
            file: args.string("file"),
            line: args.integer("line"),
            remove: args.bool("remove", false) ? true : undefined,
          };
          return GhidraTools.change(call, backend, change);
        },
      },
      {
        name: "ghidra_library_apply",
        title: "Link or decline a library registry entry",
        description:
          "Links functions to the registry's entries, each in a transaction of its own, and answers each in `results`: `renamed` (from, to), `filled`, `leftovers`, and `marked`. A linked function holds the entry's number, and its name and signature for its callers to print; what the project wrote on it stays in the project, and a reader is shown the entry. Without `address`: every match `ghidra_library` lists in `to_apply`. With `address`: that function — a candidate only with `reason` (why its other constants make no difference: it becomes a variant of the entry), several entries may fit, and `id` says which. A function holding text of a review — a dirty one, or one with `own_text` — is refused without `take_text`. With `take_text: true` the entry's text replaces what the project holds on the function: do this before adding to a function of the registry, so that an addition stands on the entry's text. `dry_run: true` answers the same, with `dry_run: true` at its top, and writes nothing: its `renamed` and `marked` are what an apply would do. `decline: true` refuses the entry for the function (`id`, or the one matched), and it is not offered again; a function linked to that entry is unlinked (`unmarked`) and publishes as the module's own, its names and text as the review wrote them. A caller linked to an entry that calls the declined one is no longer that entry's: it is unlinked in the same step, and its callers after it, each listed in `unlinked`: all of them or none, so one that cannot be unlinked refuses the decline. With `dry_run` they are listed and nothing is written.",
        inputSchema: AgentSchema.object(
          {
            address: AgentSchema.string(
              "The function's entry. Leave out to apply every match that applies by itself."
            ),
            decline: AgentSchema.boolean("Refuse the entry for the function at `address`."),
            dry_run: AgentSchema.boolean("Answer what the apply would do, and write nothing."),
            full: AgentSchema.boolean(
              "Answer with the functions already carrying their entry before this call (`applied`); by default only their count, `already_applied`. What this call applied is `results`."
            ),
            id: AgentSchema.string("The entry, where several match the function."),
            module: GhidraTools.moduleProperty,
            reason: AgentSchema.string(
              "Why a candidate's other constants make no difference, or why an entry is declined."
            ),
            take_text: AgentSchema.boolean(
              "Replace what the project holds on the function at `address` with the entry's text."
            ),
          },
          ["module"]
        ),
        annotations: EDIT,
        run: async (call) => {
          const args = call.arguments;
          const digest = GhidraTools.module(args);
          const address = args.optionalString("address");
          const request: LibraryRequest = {
            action: args.bool("decline", false) ? "decline" : "apply",
            address,
            id: args.optionalString("id"),
            reason: args.optionalString("reason"),
            dryRun: args.bool("dry_run", false),
            takeText: args.bool("take_text", false),
          };
          if (request.action === "apply" && request.takeText === true && address === undefined) {
            throw new AgentToolError("`take_text` names the function by `address`.");
          }
          if (request.action === "decline" && address === undefined) {
            throw new AgentToolError("`decline` names the function by `address`.");
          }
          // Without `address` an apply links every match: an `id` or a `reason` meant for one
          // would be dropped while all were linked.
          if (address === undefined && (request.id !== undefined || request.reason !== undefined)) {
            throw new AgentToolError(
              "`id` and `reason` are for one function: name it by `address`. " +
                "Without `address` every match in `to_apply` is linked."
            );
          }
          const full = args.bool("full", false);
          const reply = await GhidraTools.answer(() =>
            backend.library(digest, request, storeSignal(call.signal))
          );
          return full ? reply : GhidraTools.compactPlan(reply);
        },
      },
      {
        name: "ghidra_library_candidate",
        title: "Propose functions for the library registry",
        description:
          "Proposes reviewed functions for the shared registry: code the module statically links in, and whose — `edk2` (EDK2's MdePkg libraries: `CopyMem`, HobLib, PeiServicesLib, BaseLib's math), `amd` (AGESA's own libraries: LibAmd I/O, assert, IDS debug print) or `intel` (FSP and Reference Code libraries), or for an EC module `ite` (ITE's chip support code) or `toolchain` (the NDS32 compiler's runtime: memcpy, division helpers), by the criteria in the skill's \"Library functions\". This decides nothing and is kept in the project only. `ghidra_publish` decides, for all of them at once: either the registry takes every one, and the publish stores the module with links to the new entries, one revision; or it is refused whole, naming each function and why — short of the bar of a finished function, no body (a thunk or an external), data or a callee the registry does not hold, a name another entry holds, a change to what an entry says, a global not of the type the entry reads there — and nothing is stored. A module global a review named and typed with a type of the EDK2 or the shared archive (`gBS` as `EFI_BOOT_SERVICES *`) is no data: the entry keeps its type, and binds another module's body only where that module's global has the same; type and name such a global first. So is a global typed `EFI_GUID` under the GUID registry's name for its value (`gEfiPcdProtocolGuid`): the entry keeps that name and value, and binds another module's body only where its global has both. A `data` refusal names each datum by address, name and type, and the offset of the instruction that reads it. `ghidra_publish` with `dry_run: true` asks the registry without publishing. A refusal is resolved by bringing the function to the bar, renaming, or `remove`: a function the registry cannot hold is the module's. A function the registry already holds takes no candidate mark: if the project holds a review's text of it (`own_text` in `ghidra_library`), that text is offered as the entry's next version and the function is dirty; with no such text the call is refused. A change made from then on offers itself at a publish. A new function under a name the registry holds takes another name; renaming an entry is a proposal's. A body under four instructions is told by how it is called, not by its bytes: read `short_candidate` in `ghidra_library` first and bind an entry that fits with `ghidra_library_apply`; propose it only when none does. Answers `candidates`, the module's list now.",
        inputSchema: AgentSchema.object(
          {
            functions: {
              description: "The functions to propose.",
              items: AgentSchema.object(
                {
                  address: AgentSchema.string("The function's entry."),
                  assert_routine: AgentSchema.boolean(
                    "An assert routine: the codes it is called with make variants of the entries that call it."
                  ),
                  kind: AgentSchema.string(
                    "Whose library: edk2, amd or intel; for an EC module ite or toolchain."
                  ),
                },
                ["address", "kind"]
              ),
              type: "array",
            },
            module: GhidraTools.moduleProperty,
            remove: {
              description: "The entries of functions that are candidates no longer.",
              items: AgentSchema.string("The function's entry."),
              type: "array",
            },
          },
          ["module"]
        ),
        annotations: EDIT,
        run: async (call) => {
          const args = call.arguments;
          const digest = GhidraTools.module(args);
          const functions = args.get("functions");
          const candidates = (Array.isArray(functions) ? functions : []).map(
            (row): LibraryCandidate => {
              const address = isObject(row) ? row.address : undefined;
              const kind = isObject(row) ? row.kind : undefined;
              if (typeof address !== "string" || typeof kind !== "string") {
                throw new AgentToolError("Argument `functions`: each takes `address` and `kind`.");
              }
              const assertRoutine = isObject(row) ? row.assert_routine : undefined;
              return {
                address,
                kind,
                assertRoutine: typeof assertRoutine === "boolean" ? assertRoutine : undefined,
              };
            }
          );
          const removed = args.get("remove");
          const remove = (Array.isArray(removed) ? removed : []).filter(
            (one): one is string => typeof one === "string"
          );
          const request: LibraryRequest = { action: "candidate", candidates, remove };
          return GhidraTools.answer(() =>
            backend.library(digest, request, storeSignal(call.signal))
          );
        },
      },
    ];
  },

  /**
   * A registry answer without the list of what was already current: the entries applied from
   * before are noise beside what this call did. `full: true` asks for the list too. The count is
   * `already_applied`, as an open's summary says it: it is the module's functions carrying their
   * entry before this call, never what this call applied — that is `results`, one item per
   * function, so an apply at one `address` answers one result beside however many were current
   * already.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.compactPlan
   */
  compactPlan(answer: GhidraAnswer): GhidraAnswer {
    if (answer.kind !== "json" || !isRecord(answer.value)) return answer;
    const plan: { [key: string]: GhidraValue } = { ...answer.value };
    if ("applied" in plan) {
      const applied = plan.applied;
      delete plan.applied;
      if (Array.isArray(applied)) {
        plan.already_applied = applied.length;
        // Those still ask something of the review.
        const over = applied.filter((one) => isRecord(one) && one.own_text === true);
        if (over.length > 0) plan.linked_over_text = over;
      }
    }
    return { kind: "json", value: plan };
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
      if (Array.isArray(unchanged)) {
        compact.unchanged_count = unchanged.length;
        // A reason the registry did not take is told, not only counted.
        const told = unchanged.filter((one) => isRecord(one) && one.dropped !== undefined);
        if (told.length > 0) compact.unchanged = told;
      }
    }
    return { kind: "json", value: { ...answer.value, library: compact } };
  },

  /**
   * The reasons a review gives for what it adds to the entries it moves.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.entryReasons
   */
  entryReasons(args: AgentArguments): Record<string, string> {
    if (!args.has("entry_reasons")) return {};
    const given = args.get("entry_reasons");
    if (typeof given !== "object" || given === null || Array.isArray(given)) {
      throw new AgentToolError("Argument `entry_reasons`: an object of entry id to reason.");
    }
    const entryReasons: [string, string][] = [];
    for (const [id, text] of Object.entries(given)) {
      if (typeof text !== "string") {
        throw new AgentToolError("Argument `entry_reasons`: an object of entry id to reason.");
      }
      entryReasons.push([id, text]);
    }
    // Built from its entries, so an id named `__proto__` is a key like any other.
    return Object.fromEntries(entryReasons);
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.publishTool */
  publishTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_publish",
      title: "Publish the review",
      description:
        "Saves the module's program and stores its artifact and review document as the next revision: every ByteRipper reading this store shows the new names. Publishing an unchanged program is the same revision. `stale_links` lists links in comments and the description whose text is a default name (`FUN_…`) while the target now has a real one: `at` and `kind` say where, `name` is what the text should read; they are reported, not rewritten. `evidence` lists the `edk2` library functions offered whose plate's `Evidence: <Function>, <path>:<line>` is not the function's definition at edk2-stable202608: `no_evidence`, `unparseable`, `file_not_at_tag`, `not_in_checkout`, or `not_definition` with `defined_at` where the file defines it; a warning, the revision is stored. `evidence_checked` counts the functions checked: with no `evidence`, every citation held. For a profile with records, `gates` reports `records_answered`: `passed`, `unanswered` and `partial` (the gated records not yet complete or none); a report, the revision is stored. The review's types are shared by the registry's rule, and the store keeps the shared archive in versions: a type new to it is added; the same type is nothing; an addition — an enum member, a real name where the shared copy has a placeholder (`Unknown…`, `field_0x…`, `param_N`, a member type Ghidra made up as `_func_N`), a placeholder over untyped bytes (`UINT8 Unknown04[24]`) cut into fields inside it while every named field keeps its place and size — makes the next version, `types_version`. Comments and descriptions are the last publish's: this module's text for a type, a field or an enum member replaces the shared one, and that is a version too. A type the archive holds differently in any other way refuses the whole publish before anything is stored, naming each type and the module that wrote the shared copy: `ghidra_type_definition` shows both; bring the module's type in line with the shared one. Avoid changing what another review wrote unless the code proves it wrong; when it does, propose the replacement with `ghidra_type_propose`: two other agents agreeing apply it at the next publish, and the person can decide it in the console. A type this module wrote into the archive itself, which no other module of its size holds — no published review, no running program, no project with unpublished writes — is corrected without a vote: the publish takes it and says so in `types_taken_as_origin`; with another holder the refusal names it. A name withdrawn from the archive does not refuse: it is listed in `type_conflicts`, its `type_conflict_origins` saying `withdrawn`, and stays in this module only. So does an own type under a name the archive holds as another board's, and a type made of it (`other_board <board> <the type it is for>`): give it this board's suffix, or correct the library. An EC module's types describe its board, so none of them refuses: one that says anything else than the shared type of its name — another value, field, comment or description — or holds such a type stays in this module only and is listed in `type_conflicts`; only a new or an identical type is shared. A function of the registry that became dirty — written on since it was bound — offers itself to the registry, and needs no candidate mark. The publish decides for all at once. New: `library.added`. The same review: `unchanged`; a new reason for the name or the signature with nothing else changed is no new version and is not stored, and its row names it in `dropped`. A review that only adds to the entry — a comment or a plate where it had none, a name or a type in place of a Ghidra placeholder, an equate or a label it did not name — is the entry's next version, `updated`, whichever version it was made on. A review that changes the function's name, its signature or any text the entry holds replaces it: the whole publish is refused, nothing is stored, the function stays dirty, and `conflicts` names the entry, its version, what would change and the module that wrote it. Take the entry's text with `ghidra_library_apply` and `take_text`, make the addition over it, and publish again — or, if the code proves the entry wrong, propose this module's review with `ghidra_type_propose`, as for a shared type. An entry whose current version this module wrote, which no other module of its size holds — no published review linking it, no module one of its bodies came from, no project with unpublished writes — is corrected without a vote, as a shared type is: the publish takes it and says so in `library_taken_as_origin`; with another holder the refusal names it. A name or type on a decompiler temporary, which only the C shows, is taken so only from a sole holder; with other holders it stays in the module and never refuses the publish, named in `library_kept_in_module` (the dry run too). A function whose body the registry holds is linked to its entry first, as `ghidra_create` does, unless the review declined it: it and its callers take the entry's name, and `library_linked` lists each with the name it had; `own_text: true` says the project still holds a review's text of it, which readers no longer see: offer it with `ghidra_library_candidate` or drop it with `take_text`. A function linked to an entry the facts now refute — its body, what it calls or the data it reads is no longer that entry's, or the entry was taken out — becomes the module's own, with the entry's text where the project held none: `library_unlinked` names each, the entry's `version`, who wrote it (`by`) and `why`. A dry run lists both and changes neither. A dirty function short of the bar of a finished function is refused the same way. Each version names its `module` and `reason` in the entry's history; `entry_reasons`, an object of entry id to why, says it in the review's words, and an addition without one says what was added. A success takes the candidate and dirty marks off what the registry took; nothing else in the project changes, and what the project wrote on a function stays there. What the revision stores of such a function is a link from the module to its registry entry. By default the answer carries only what the publish changed; `full: true` adds the list of entries it left as they were. `dry_run: true` answers the same without storing: the artifact's counts, the revision it would become, the description's size, the type conflicts with `types_refused` when they would refuse the publish (or `types_agreed`, the agreed proposals the publish would apply instead; a change of a held type is made the module's own first, and the merge after it still decides), `types_version` when the publish would make a new version of the shared types, `types_refresh` — what the publish does first to the types: held types whose name ended in `.conflict` given their own name back (`renamed`: `name`, `was`, how many `uses`) or left with it because the program has another type of that name (`set_aside`, with the uses of each: rename or delete the other), taken types the archive changed (`updated`, both texts) or no longer holds (`returned`), own copies the archive holds as another module's that it takes (`adopted`) or keeps as a migration proposal first (`diverged`, both texts); none for an EC module (`migration`) — with `before_type_steps: true` where there is any such step: the digests, `changed` and the revision number are then from before it, and the publish can store a revision where this says `changed: false` — and `library`, what the registry would do — with an agreed proposal's entries taken, named in `library_agreed`, or the author's own corrections in `library_taken_as_origin` — with the refusal in `library_refused`. `snapshot_held: false`: another holder could write while this was read. `warnings`: what could not be done of the publish, each with its `code`; the revision is stored. `unfinished`: the revision is stored, and the project has still to follow from that step; the module's next call does it, and writes are refused until it has, unless only `project` (the store's copy of the project) is left. The export is done, so it costs what a publish costs. Publishing is the point another host sees the work; the owner also writes the program out when it idles out, is stopped or gets a signal — not after every change — so only an owner killed outright or crashed loses what came after the last publish. A long publish or dry run answers `publish_running` after 40 s and goes on: repeat the same call at once, and it waits for the one that runs. `kept` marks the answer of an earlier call that nobody received. `unpublished_writes` counts writes that came after the publish read the program.",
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
        "Takes the module into work: from now on only you write and publish it, through any number of `ghidra_publish`, until you give it back with `ghidra_done` or an administrator closes the lease. There is no term. Take it before the first write — a write without it is refused — and reading needs nothing. A module another holder has in work is refused, with the holder and since when. A lease an administrator closed is said at your next call on the module: its unpublished changes are gone, the project is the last published revision again, and taking the module again goes on from there. A refusal `writes_lost` says that the last writes were lost with a Ghidra that ended without a save: the session that holds the lease, never its subagent, takes the module again, `writes_lost` of the answer lists each lost write with its place, kind and holder, and what was there is read and written again. Answers `holder` and `since`, and `review`: the module's ticket on the review board, when it has one — its state and the remarks still to be dealt with. `proposals_waiting` names the agreed proposals of the module that its next `ghidra_publish` settles. `reports_to_confirm` counts the reports of this token that wait for `ghidra_issue_confirm`. Give `agent`, your own name: the board notes you as the module's reviewer, and another agent closes its ticket.",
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
          const taken = await GhidraTools.withReportsToConfirm(
            await backend.takeModule(module, signal),
            backend,
            signal
          );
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
            throw new GhidraHostError(
              "owner",
              `${TAKEN_BEFORE_THE_END(error.notSent)} ${error.message}`,
              {
                status: error.status,
                rights: error.rights,
                code: error.code,
                stopped: true,
              }
            );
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
        "Publishes what the project holds and the store has not got, this session's changes or an earlier session's, and gives the module back: it is no longer in work, and another holder can take it. With nothing changed it publishes nothing. A publish the registry refuses stores nothing and the module stays in work: `ghidra_publish` says what to do about it. It publishes nothing for an agreed proposal alone: `proposals_waiting` names those that wait, and `ghidra_publish`, with the module taken again, settles them. With `discard`, nothing is published: the unpublished changes go, and the project is the last published revision again. A long one answers `publish_running` after 40 s and goes on: repeat the same call at once. `kept_in_work` says that writes came after it read the program: its revision is stored, and the module stays in work. The module's owner stays up until it has been idle for a while, so a read costs no start. `reports_to_confirm` counts the reports of this token that wait for `ghidra_issue_confirm`.",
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
        const signal = storeSignal(call.signal);
        return GhidraTools.answer(async () =>
          GhidraTools.withReportsToConfirm(
            await backend.releaseModule(module, "agent", discard, signal),
            backend,
            signal
          )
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
        "Lets go the kept Ghidra project of a module never published, held by you or by nobody: its owner stops, and the project goes to the Trash with every change in it. The module opens again from its bytes and is analysed afresh. For a program that cannot be put right.\n\nA module with a published revision is refused (`administrator_only`): its names, types and comments would have to be written again, so ask an administrator, who does it in the server's console. To drop unpublished changes only, call `ghidra_done` with `discard`: the module goes back to its last published revision.",
      inputSchema: AgentSchema.object({ module: GhidraTools.moduleProperty }, ["module"]),
      annotations: EDIT,
      run: async (call) => {
        const module = GhidraTools.module(call.arguments);
        return GhidraTools.answer(() => backend.forgetModule(module, storeSignal(call.signal)));
      },
    };
  },

  /**
   * A report about a tool, for whoever maintains them: kept on the analysis server, listed on its
   * console.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.reportIssueTool
   */
  reportIssueTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_report_issue",
      title: "Report a problem with a tool",
      description:
        "Reports a problem with one of these tools to the people who maintain them: a call that answered wrong, refused what it should take, or failed. The analysis server keeps the report with who sent it, and its console lists it; nothing is changed in any module, and nobody answers here. Give the `tool`, the `arguments` as you sent them (JSON text), the `answer` that came back (cut to what shows the problem), and what you `expected` instead; `module` when the call was about one, and a `note` for what you tried around it. Report once per problem, not per call, and go on with the review: a report does not wait for a fix. Leave out serial numbers, keys and personal paths. Answers the kept report, with its `id`; `ghidra_issues` reads where it stands and the answer.",
      inputSchema: AgentSchema.object(
        {
          answer: AgentSchema.string("What came back, or the part of it that shows the problem."),
          arguments: AgentSchema.string("The arguments as sent, as JSON text."),
          expected: AgentSchema.string("What should have happened instead."),
          module: GhidraTools.moduleProperty,
          note: AgentSchema.string("What else was tried, or how the problem shows."),
          tool: AgentSchema.string(
            'The tool that showed the problem, e.g. "ghidra_rename_variable".'
          ),
        },
        ["tool", "expected"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        const report: IssueReport = {
          tool: args.string("tool"),
          arguments: args.optionalString("arguments"),
          answer: args.optionalString("answer"),
          expected: args.string("expected"),
          module: args.optionalString("module"),
          note: args.optionalString("note"),
        };
        return GhidraTools.answer(() => backend.reportIssue(report, storeSignal(call.signal)));
      },
    };
  },

  /**
   * The reporter's own reports and their answers.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.issuesTool
   */
  issuesTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_issues",
      title: "Read your reports and their answers",
      description:
        'The reports this connection\'s token sent with `ghidra_report_issue` — on the app, every session of this PC shares one — newest first, open and closed. Each has its `status` and its `history`, every step with who took it, when, a note and, for an install, the build: `new`, `investigating`, `waiting_for_data` (the maintainers need more from you: the note says what — send it with a new `ghidra_report_issue` naming this id), `fixing`, `testing`, `awaiting_go`, `awaiting_window`, `deployed`, `awaiting_confirmation`, `resolved`, `no_change`. An answered one carries `resolved`: who answered, when, and in `note` what was fixed and in which build, or why nothing changes and what to do instead. Read it before reporting a problem again: a problem already reported, or already answered, is not reported twice. At `awaiting_confirmation`, do what the answer says — call again on the fixed build, read the field the answer names — and say with `ghidra_issue_confirm` whether it works; tell the person. `status: ["awaiting_confirmation"]` lists what waits for you, and `awaiting_confirmation` in every answer counts it. A page is cut by its size too: pass `next` back as `after` until it is null. `texts_left_out` marks a report too large for an answer: the texts you sent are not repeated, its status and history are whole.',
      inputSchema: AgentSchema.object(
        {
          status: AgentSchema.strings("Only the reports at these statuses."),
          id: AgentSchema.string("One report, whatever its status."),
          brief: AgentSchema.boolean(
            "Without the reports' texts: id, time, tool, module, status and the last note."
          ),
          after: AgentSchema.string("The `next` of the page before."),
          limit: AgentSchema.integer(
            "How many reports a page has, newest first. Default 50, at most 200."
          ),
        },
        []
      ),
      annotations: READ_ONLY,
      run: async (call) => {
        const args = call.arguments;
        const limit = args.get("limit") === undefined ? 50 : args.integer("limit");
        const names = args.get("status") === undefined ? [] : args.strings("status");
        const id = optionalRecordID(args, "id");
        const after = optionalRecordID(args, "after");
        const brief = args.bool("brief", false);
        return GhidraTools.answer(async () =>
          backend.myIssues(
            { statuses: issueStatuses(names), id, after, limit, brief },
            storeSignal(call.signal)
          )
        );
      },
    };
  },

  /**
   * `data` with `reports_to_confirm`, how many of the caller's reports wait for its answer. As it
   * is where none does, or where the number does not come: an older server answers a bare list.
   * What was done stands whatever becomes of the count, a call stopped meanwhile included.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.withReportsToConfirm
   */
  async withReportsToConfirm(
    data: Uint8Array,
    backend: GhidraBackend,
    signal: StoreSignal | undefined
  ): Promise<Uint8Array> {
    const object = parsed(data);
    if (!isRecord(object)) return data;
    try {
      const mine = parsed(
        await backend.myIssues(
          { statuses: ["awaiting_confirmation"], limit: 1, brief: true },
          signal
        )
      );
      const count = isRecord(mine) ? integerValue(mine.awaiting_confirmation) : undefined;
      if (count === undefined || count <= 0) return data;
      return encodeUtf8(encodedGhidraValue({ ...object, reports_to_confirm: count }));
    } catch {
      return data;
    }
  },

  /**
   * The reporter's answer to a fix: it works, or it does not and why.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools.swift#GhidraTools.confirmIssueTool
   */
  confirmIssueTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_issue_confirm",
      title: "Confirm a fix of your report",
      description:
        "Says whether the fix of one of your reports works, once `ghidra_issues` lists it as `awaiting_confirmation`. Try first what failed — the same call on the same module, on the build the answer names — then `works: true` resolves the report; `works: false` sends it back to the maintainers, with a `note` saying what still goes wrong: the call, its arguments and what came back. Only the token that reported it confirms it. Answers the report with its new `status`.",
      inputSchema: AgentSchema.object(
        {
          id: AgentSchema.string("The report's id, as `ghidra_issues` lists it."),
          note: AgentSchema.string("What was tried; required when it does not work."),
          works: AgentSchema.boolean("Whether what failed now works."),
        },
        ["id", "works"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        const id = recordID(args, "id");
        if (args.get("works") === undefined) {
          throw new AgentToolError(
            "say `works`: true when what failed now works, false when it does not"
          );
        }
        const works = args.bool("works", false);
        const note = args.optionalString("note");
        return GhidraTools.answer(() =>
          backend.confirmIssue(id, works, note, storeSignal(call.signal))
        );
      },
    };
  },

  /**
   * A review's name for a GUID, offered to the shared GUID registry.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Guids.swift#GhidraTools.guidAddTool
   */
  guidAddTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_guid_add",
      title: "Name a GUID in the GUID registry",
      description:
        "Gives a GUID the registry does not hold its name, read from a module's code: a vendor PPI or protocol, a HOB, a variable's vendor GUID, an event group, a configuration table. `guid_registry` reads what the registry holds; a GUID it names is named so in every review — in `ghidra_set_interfaces`, in a label on its bytes, in a comment. The name is in EDK2's variable form, `g`, the name, `Guid` (`gAmdFabricTopologyPpiGuid`); a PPI's says `Ppi` and a protocol's `Protocol`. `module` and `address` are where the code shows what the GUID is — the install with its descriptor, the call that uses the interface, the HOB's creation — not merely where its bytes lie; a name with no such place is a placeholder, `gUnknownPpi9C98130AGuid`. The answer's `outcome`: `added`; `same` (the registry already names it so: the place is cited); `addition` (a placeholder named properly, or a plain GUID given its kind); `conflict` — the registry names it otherwise and that name stands, `entry` and `why` say which and from where. A conflict you believe is the registry's mistake goes to the person, with the place that shows it: only an administrator renames. `dry_run` answers and writes nothing.",
      inputSchema: AgentSchema.object(
        {
          address: AgentSchema.string("Where in the module the code shows what the GUID is."),
          dry_run: AgentSchema.boolean("Answer what it would do and write nothing."),
          guid: AgentSchema.string('The GUID, 8-4-4-4-12: "9C98130A-8921-45EB-86F3-16041C6BB7AD".'),
          kind: AgentSchema.choice(
            ["ppi", "protocol", "hob", "variable", "event", "table", "guid"],
            "What it identifies; `guid` when none of the rest."
          ),
          module: GhidraTools.moduleProperty,
          name: AgentSchema.string('Its name: "gAmdFactoryResetPpiGuid".'),
          note: AgentSchema.string(
            "A sentence on what it is, for the next reader, when the name alone does not say."
          ),
        },
        ["guid", "name", "kind", "module", "address"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        const kindText = args.string("kind");
        if (!(GUID_KINDS as readonly string[]).includes(kindText)) {
          throw new AgentToolError(`\`kind\` is one of ${GUID_KINDS.join(", ")}.`);
        }
        const request: GuidAddRequest = {
          guid: args.string("guid"),
          name: args.string("name"),
          kind: kindText as GuidKind,
          module: GhidraTools.module(args),
          address: args.string("address"),
          note: args.optionalString("note"),
          dryRun: args.bool("dry_run", false) ? true : undefined,
        };
        return GhidraTools.answer(() => backend.addGuid(request, storeSignal(call.signal)));
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.ticketTools */
  ticketTools(backend: GhidraBackend): GhidraTool[] {
    return [
      GhidraTools.ticketsTool(backend),
      GhidraTools.remarkTool(backend),
      GhidraTools.replyTool(backend),
      GhidraTools.closeTicketTool(backend),
    ];
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.ticketsTool */
  ticketsTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_tickets",
      title: "Read the review board",
      description:
        "The review board: one ticket per module, holding the remarks verifying agents made on its review, each with its author, severity (`wrong`, `misleading`, `cosmetic`), status (`open`, `answered`, `fixed`, `wont_fix`, `verified`) and thread of replies. With `module`, that module's ticket (`state: \"none\"` when it has none): each remark's id, severity, status, author, place and revision, its text cut at 200 characters, and `replies`, how many its thread has. Without, the tickets under `tickets`, newest activity first, each as its module, name, state, reviewer, `remarks` and `open_remarks` counts and, when closed, `closed` (at, by, note); paged by `limit` and `after`, with `total`. They are narrowed by `state` — `open` (a remark is still to be dealt with), `settled` (none is, not yet closed), `closed` — and by `author`, an agent's name: a reviewer reads `author` = its own name to find the remarks on its work, and `state: \"open\"` for what waits. A ticket's `reviewer` is the agent that took the module into work last. `verbose: true` gives the tickets whole: every remark's full text and thread.",
      inputSchema: AgentSchema.object(
        {
          after: AgentSchema.string("The `next` of the page before."),
          author: AgentSchema.string(
            "Only tickets where this agent wrote, replied or is the reviewer."
          ),
          limit: {
            description:
              'The most items one page holds — a ceiling: a page stops sooner when the answer would pass the size bound, and says so with `truncated: "size"`. Default 50, at most 500.',
            maximum: 500,
            minimum: 1,
            type: "integer",
          },
          module: GhidraTools.moduleProperty,
          state: AgentSchema.choice(["open", "settled", "closed"], "Only tickets in this state."),
          verbose: AgentSchema.boolean(
            "The tickets whole: every remark's full text and its thread."
          ),
        },
        []
      ),
      annotations: READ_ONLY,
      run: async (call) => {
        const args = call.arguments;
        const module = args.optionalString("module");
        const request: TicketRequest = {
          action: module === undefined ? "list" : "read",
          module,
          state: args.optionalString("state"),
          author: args.optionalString("author"),
        };
        const verbose = args.bool("verbose", false);
        const answered = await GhidraTools.answer(() =>
          backend.tickets(request, storeSignal(call.signal))
        );
        if (answered.kind !== "json") return answered;
        return {
          kind: "json",
          value: GhidraTools.ticketsAnswer(answered.value, module !== undefined, verbose, args),
        };
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.remarkTool */
  remarkTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_ticket_remark",
      title: "Write a remark on a module's review",
      description:
        "Writes a remark on the module's ticket — made if the module has none, opened again if it was closed: a closed module is open again until a verifier closes it once more. One remark per finding: what the review says, what the code does, where (`function`, `address`), and `severity`: `wrong` (the review says what the code does not do), `misleading` (true, but a reader gets a wrong idea), `cosmetic` (wording, a name's style). The remark is raised against the module's published revision unless `revision` names another. It stays open across revisions until a verifier marks it `verified`. Answers with the new remark and the ticket's state and counts; `ghidra_tickets` with `module` and `verbose: true` reads the whole ticket.",
      inputSchema: AgentSchema.object(
        {
          address: AgentSchema.string("The address it is about, hex."),
          agent: GhidraTools.agentProperty,
          function: AgentSchema.string("The function it is in, by name or entry."),
          module: GhidraTools.moduleProperty,
          revision: AgentSchema.integer("The revision read, when not the last published."),
          severity: AgentSchema.choice(["wrong", "misleading", "cosmetic"], "How much it matters."),
          text: AgentSchema.string(
            "The finding: what the review says, what the code does, what it should say."
          ),
        },
        ["agent", "module", "severity", "text"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        const severity = args.string("severity");
        if (!(TICKET_SEVERITIES as readonly string[]).includes(severity)) {
          throw new AgentToolError("`severity` is wrong, misleading or cosmetic.");
        }
        const remark: NewRemark = {
          severity: severity as TicketSeverity,
          text: args.string("text"),
          function: args.optionalString("function"),
          address: args.optionalString("address"),
          revision: args.get("revision") === undefined ? undefined : args.integer("revision"),
        };
        const request: TicketRequest = {
          action: "add",
          agent: args.string("agent"),
          module: args.string("module"),
          remark,
        };
        return GhidraTools.answer(async () =>
          GhidraTools.ticketWrite(await backend.tickets(request, storeSignal(call.signal)), {
            last: true,
          })
        );
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.replyTool */
  replyTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_ticket_reply",
      title: "Reply to a remark",
      description:
        "Replies in a remark's thread and, with `status`, moves it on. The reviewer sets `answered` (a reply, the review unchanged — say why), `fixed` (with the `revision` the fix is published in) or `wont_fix` (say why). Another agent — not the one that took the module into work — sets `verified` after reading the fix or accepting the answer, or `open` when it is not right yet; the reviewer setting either is refused. A reply with no `status` is part of the conversation. Answers with that remark (its last reply) and the ticket's state and counts.",
      inputSchema: AgentSchema.object(
        {
          agent: GhidraTools.agentProperty,
          id: AgentSchema.string("The remark's `id`, as `ghidra_tickets` lists it."),
          module: GhidraTools.moduleProperty,
          revision: AgentSchema.integer("For `fixed`: the revision the fix is published in."),
          status: AgentSchema.choice(
            ["open", "answered", "fixed", "wont_fix", "verified"],
            "The remark's new status."
          ),
          text: AgentSchema.string("The reply."),
        },
        ["agent", "module", "id"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        let status: TicketStatus | undefined;
        const text = args.optionalString("status");
        if (text !== undefined) {
          if (!(TICKET_STATUSES as readonly string[]).includes(text)) {
            throw new AgentToolError(`\`status\` is one of: ${TICKET_STATUSES.join(", ")}.`);
          }
          status = text as TicketStatus;
        }
        const request: TicketRequest = {
          action: "reply",
          agent: args.string("agent"),
          module: args.string("module"),
          id: recordID(args, "id"),
          text: args.optionalString("text"),
          status,
          revision: args.get("revision") === undefined ? undefined : args.integer("revision"),
        };
        const id = recordID(args, "id");
        return GhidraTools.answer(async () =>
          GhidraTools.ticketWrite(await backend.tickets(request, storeSignal(call.signal)), { id })
        );
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.closeTicketTool */
  closeTicketTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_ticket_close",
      title: "Close a module's review",
      description:
        "Closes the module's ticket: its review is checked and stands. Refused while a remark is `open`, `answered` or `fixed` and not yet `verified`, naming them, and refused to the agent that took the module into work — another verifier closes it. A module with no remarks is closed with none: checked and found right. A later remark opens it again. Answers with the ticket's state, counts and closing.",
      inputSchema: AgentSchema.object(
        {
          agent: GhidraTools.agentProperty,
          module: GhidraTools.moduleProperty,
          note: AgentSchema.string("What was checked, in a line."),
        },
        ["agent", "module"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        const request: TicketRequest = {
          action: "close",
          agent: args.string("agent"),
          module: args.string("module"),
          note: args.optionalString("note"),
        };
        return GhidraTools.answer(async () =>
          GhidraTools.ticketWrite(
            await backend.tickets(request, storeSignal(call.signal)),
            undefined
          )
        );
      },
    };
  },

  /**
   * What `ghidra_tickets` answers. With a module, its ticket — each remark in a line unless
   * `verbose`. Without, a page of the list: each ticket in a row (`ticketRow`) unless `verbose`, so
   * the board stays readable when it holds many closed tickets with long threads.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.ticketsAnswer
   */
  ticketsAnswer(
    value: GhidraValue,
    module: boolean,
    verbose: boolean,
    args: AgentArguments
  ): GhidraValue {
    if (module) {
      if (verbose) return value;
      return GhidraTools.ticketSummary(value) ?? value;
    }
    if (!Array.isArray(value)) return value;
    const rows = verbose ? value : value.map((ticket) => GhidraTools.ticketRow(ticket));
    const limit = args.limit(50, 500);
    const page = new AgentPage(
      args,
      AgentPage.fingerprint([
        encodedGhidraValue(value),
        args.optionalString("state"),
        args.optionalString("author"),
        verbose,
      ]),
      "The board changed since that page, or the question did; ask again without `after`."
    );
    const envelope: { [key: string]: GhidraValue } = { total: rows.length };
    if (!verbose) {
      envelope.read =
        "ghidra_tickets with a module reads its remarks; verbose: true gives the tickets whole";
    }
    return page.answer<GhidraValue>(
      envelope,
      "tickets",
      rows.slice(page.first, page.first + limit),
      rows.length,
      args.answerBound,
      undefined,
      (item) => utf8Length(encodedGhidraValue(item as GhidraValue))
    );
  },

  /**
   * One ticket of the list: who and where it stands, without its remarks.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.ticketRow
   */
  ticketRow(ticket: GhidraValue): GhidraValue {
    if (!isRecord(ticket)) return ticket;
    const row: { [key: string]: GhidraValue } = {};
    for (const key of ["module", "name", "state", "reviewer", "open_remarks"]) {
      const value = ticket[key];
      if (value !== undefined) row[key] = value;
    }
    row.remarks = Array.isArray(ticket.remarks) ? ticket.remarks.length : 0;
    const closed = ticket.closed;
    if (isRecord(closed)) {
      const kept: { [key: string]: GhidraValue } = {};
      for (const [key, value] of Object.entries(closed)) {
        if (["at", "by", "note", "forced"].includes(key)) kept[key] = value;
      }
      row.closed = kept;
    }
    return row;
  },

  /**
   * What `ghidra_tickets` with `module` answers by default: the ticket's state and counts and
   * every remark in a line — its text cut at 200 characters and its thread counted, not sent.
   * `verbose` is the ticket whole. Undefined where upstream answers the data as it came: a ticket
   * that is no object, or remarks that are not objects.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.ticketSummary
   */
  ticketSummary(value: GhidraValue): GhidraValue | undefined {
    if (!isRecord(value)) return undefined;
    const remarks = value.remarks;
    if (!Array.isArray(remarks) || !remarks.every(isRecord)) return undefined;
    return {
      ...value,
      remarks: remarks.map((remark) => {
        const line: { [key: string]: GhidraValue } = {};
        for (const key of [
          "id",
          "severity",
          "status",
          "author",
          "function",
          "address",
          "revision",
        ]) {
          const kept = remark[key];
          if (kept !== undefined) line[key] = kept;
        }
        const text = typeof remark.text === "string" ? remark.text : "";
        line.text = characters(text).length > 200 ? `${prefixCharacters(text, 199)}…` : text;
        line.replies = Array.isArray(remark.thread) ? remark.thread.length : 0;
        return line;
      }),
      read: "ghidra_tickets with this module and verbose: true gives the full texts and the threads",
    };
  },

  /**
   * What a write on the board answers: the ticket's state and counts and the remark the call wrote
   * or moved — not every remark's text, which a run of remarks would send again and again. The
   * ticket itself is `ghidra_tickets` with `module`.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.ticketWrite
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.WrittenRemark
   */
  ticketWrite(
    data: Uint8Array,
    which: { readonly last: true } | { readonly id: string } | undefined
  ): GhidraAnswer | Uint8Array {
    const ticket = parsed(data);
    if (!isRecord(ticket)) return data;
    const remarks =
      Array.isArray(ticket.remarks) && ticket.remarks.every(isRecord) ? ticket.remarks : [];
    const answer: { [key: string]: GhidraValue } = { remarks: remarks.length };
    for (const key of ["module", "name", "reviewer", "state", "open_remarks", "closed"]) {
      const value = ticket[key];
      if (value !== undefined) answer[key] = value;
    }
    const written =
      which === undefined
        ? undefined
        : "last" in which
          ? remarks.at(-1)
          : remarks.find((remark) => remark.id === which.id);
    if (written !== undefined) {
      const remark: { [key: string]: GhidraValue } = { ...written };
      const thread =
        Array.isArray(remark.thread) && remark.thread.every(isRecord) ? remark.thread : [];
      delete remark.thread;
      const text = remark.text;
      if (typeof text === "string" && characters(text).length > 240) {
        remark.text = `${prefixCharacters(text, 239)}…`;
      }
      remark.replies = thread.length;
      const last = thread.at(-1);
      if (last !== undefined) remark.last_reply = last;
      answer.remark = remark;
    }
    answer.read = "ghidra_tickets with this module and verbose: true reads the whole ticket";
    return { kind: "json", value: answer };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+TypeProposals.swift#GhidraTools.typeProposalTools */
  typeProposalTools(backend: GhidraBackend): GhidraTool[] {
    return [
      GhidraTools.typeProposalsTool(backend),
      GhidraTools.typeProposeTool(backend),
      GhidraTools.typeVoteTool(backend),
      GhidraTools.typeLibraryTool(backend),
    ];
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+TypeProposals.swift#GhidraTools.typeLibraryTool */
  typeLibraryTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_type_library",
      title: "Name a shared type's library",
      description:
        "A shared type belongs to one library, as a library function does: the specification or reference code (edk2, amd, intel), the firmware vendor (insyde, ami, phoenix, byosoft), the laptop maker, the ODM, the chip vendor (ite, nuvoton, ene, …), or board:<board> for what only one board's images share. With `bits` alone: the types of that shared archive — Ia32, X64, Nds32 or I8051 — that have no library yet (`without_library`). With `names` and `library`: their library named, as the archive's next version; the typedef and its structure go together, and a library named before is replaced and recorded. No module is taken. Name only a library the type's source or its uses show; a type you cannot place stays without one. A module's own new type gets its library from `ghidra_type`, beside its `c`.",
      inputSchema: AgentSchema.object(
        {
          bits: AgentSchema.choice(
            ["Ia32", "X64", "Nds32", "I8051"],
            "The shared archive: Ia32, X64, Nds32 or I8051."
          ),
          library: AgentSchema.string("Their library."),
          names: AgentSchema.strings("The types to name the library of."),
          reason: AgentSchema.string("What shows it: a header, a GUID, the modules that use it."),
        },
        ["bits"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        const names = args.strings("names");
        const library = args.optionalString("library");
        if ((names.length === 0) !== (library === undefined)) {
          throw new AgentToolError(
            "`names` and `library` go together; `bits` alone lists the types with no library."
          );
        }
        const request: TypeLibraryRequest = {
          bits: args.string("bits"),
          names,
          library,
          reason: args.optionalString("reason"),
        };
        return GhidraTools.answer(() => backend.typeLibrary(request, storeSignal(call.signal)));
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+TypeProposals.swift#GhidraTools.typeProposalsTool */
  typeProposalsTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_type_proposals",
      title: "Read the shared-definition proposals",
      description:
        "Proposals to replace shared types and library registry entries, newest first. Each has the module that proposes; the types, each as the module defines it (`module_c`) and as the shared types hold it (`shared_c`), with the module that wrote the shared copy (`origins`); the registry entries by id (`entries`), each with every field the module's review changes, as the entry holds it (`held`) and as the module offers it (`offered`), and the module whose review the entry is (`held_by`); the author's `reason`, the votes, and its `state`: `open` (waiting, or held by an objection), `agreed` (2 agents other than the author agree and none objects: the module's next publish applies it), `applied`, `rejected` (by the person), `withdrawn`. Without `id`: the proposals narrowed by `state` and `module`, each with its types by name and its entries by id — the `fields` each changes and their size in `bytes` — but no texts. With `id`: that proposal, the types' C included, the entries as in the list. With `id` and `entry`: that entry's fields in full, `held` and `offered` — read each before you vote. A verifier reads `state: \"open\"` for what waits for its vote.",
      inputSchema: AgentSchema.object(
        {
          entry: AgentSchema.string(
            "With `id`: one registry entry's id, as the proposal lists it, for its fields in full."
          ),
          id: AgentSchema.string("One proposal's `id`."),
          module: GhidraTools.moduleProperty,
          state: AgentSchema.choice(
            ["open", "agreed", "applied", "rejected", "withdrawn"],
            "Only proposals in this state."
          ),
        },
        []
      ),
      annotations: READ_ONLY,
      run: async (call) => {
        const args = call.arguments;
        const id = optionalRecordID(args, "id");
        const entry = args.optionalString("entry");
        if (entry !== undefined && id === undefined) {
          throw new AgentToolError("`entry` reads one entry of the proposal `id` names.");
        }
        const request: TypeProposalRequest = {
          action: id === undefined ? "list" : "read",
          module: args.optionalString("module"),
          id,
          state: args.optionalString("state"),
          view: id === undefined ? "summary" : "proposal",
          entry,
        };
        return GhidraTools.answer(() => backend.typeProposals(request, storeSignal(call.signal)));
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+TypeProposals.swift#GhidraTools.typeProposeTool */
  typeProposeTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_type_propose",
      title: "Propose replacing shared types or registry entries",
      description:
        "When this module's publish is refused because it would replace shared types or library registry entries (`library.conflicts`, or a link to an entry whose review differs), and the shared definitions are the wrong ones: proposes this module's as the shared ones — every type and every entry the publish would replace, in one proposal. Only the module's holder proposes, with the module in work. The proposal keeps each type as the module defines it now and as the shared types hold it, each entry's changed fields as the entry holds them and as this module offers them, and `reason` — the evidence: the instructions, offsets and callers that prove the module's layout and disprove the shared one. Other agents vote with `ghidra_type_vote`. Once 2 agents other than you agree and none objects, this module's next publish (`ghidra_publish`; a `ghidra_done` only when there are changes to publish) replaces them — the types as the shared types' next version, each entry as its next version with the reason and the voters in its history — provided the module still defines them as proposed and nobody changed the shared ones meanwhile; otherwise it is refused as before, and you propose again. With `c`, the proposal is a change of types this module took from the shared types instead — the way a taken type is changed, since its copy cannot be edited: write it from the archive's current C. An enum member it leaves out is refused; a comment or description it leaves out stays, named in `kept`; `fields_gone` names the fields it drops. The modules that wrote the replaced definitions, and every other module whose review uses them, then get a remark on their tickets. One live proposal per module, and per type: a refusal names the one in the way. The person can agree or reject any proposal in the server's console. With `change`, the proposal is a change of the registry itself instead, the only way one is made: `take_out` takes the entry `id` out of the registry (or only its `body`) — its functions are each module's own again; `restore` puts a taken-out `body` back, as `module`'s function where `module` holds it — under `name`, the name its function has now, when another entry took the old one since; `split` makes the `body` an entry of its own under `name`. `module` is where the review found it; no lease is needed. What the registry would refuse is refused before it is proposed. It is voted the same way, and the server applies it the moment it is agreed — no publish waits for it; one the registry no longer takes by then is closed as rejected, saying why. Answers with the proposal's `id` and `state`, its types by name, its entries by id and its `change`, as `ghidra_type_proposals` lists it. The whole rule is the review skill's \"Changing a shared type\".",
      inputSchema: AgentSchema.object(
        {
          agent: GhidraTools.agentProperty,
          body: AgentSchema.string(
            "With `change`: one body key — the one taken out, restored or split off."
          ),
          c: AgentSchema.string(
            "Instead of what a publish would replace: the C of types this module took from the shared types (`take_shared`), as they should be — EDK2's field names, a corrected layout. Checked like a `ghidra_type` definition and kept as the owner prints it, nothing written; agreed, this module's next publish makes it the shared types' next version."
          ),
          change: AgentSchema.choice(
            ["take_out", "restore", "split"],
            "A change of the registry itself, instead of this module's definitions."
          ),
          description: {
            additionalProperties: { type: "string" },
            description:
              "What a type is and its source file, as it should read: one text for the one type `c` defines, or an object, type name to text, for several. A type whose description alone changes is named in the object and need not be in `c`; `c` may then be left out. This module's own copy shows an agreed description from its next publish after the one that applied it.",
            type: ["string", "object"],
          },
          id: AgentSchema.string("With `change`: the entry, for `take_out` and `split`."),
          module: GhidraTools.moduleProperty,
          name: AgentSchema.string(
            "With `split`: the new entry's name. With `restore`: the name the entry comes back under, when its old one is taken."
          ),
          reason: AgentSchema.string(
            "Why the shared definitions are wrong and this module's right: the evidence, with addresses."
          ),
        },
        ["agent", "module", "reason"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        let change: LibraryChange | undefined;
        const action = args.optionalString("change");
        if (action !== undefined) {
          if (!["take_out", "restore", "split"].includes(action)) {
            throw new AgentToolError("`change` is take_out, restore or split.");
          }
          change = {
            action: action as LibraryChange["action"],
            id: args.optionalString("id"),
            body: args.optionalString("body"),
            name: args.optionalString("name"),
          };
        } else if (args.has("id") || args.has("body") || args.has("name")) {
          throw new AgentToolError("`id`, `body` and `name` go with `change`.");
        }
        const c = args.optionalString("c");
        if (c !== undefined && change !== undefined) {
          throw new AgentToolError("`c` and `change` are two kinds of proposal: give one.");
        }
        let request: TypeProposalRequest = {
          action: "propose",
          agent: args.string("agent"),
          module: args.string("module"),
          reason: args.string("reason"),
          view: "summary",
          change,
          c,
        };
        const said = args.get("description");
        if (said !== undefined) {
          const object = GhidraTools.descriptions(said);
          if (object !== undefined) {
            const named: [string, string][] = [];
            for (const [name, value] of Object.entries(object)) {
              if (typeof value !== "string") {
                throw new AgentToolError(`\`description\` of ${name} is a text.`);
              }
              named.push([name, value]);
            }
            // Built from its entries, so a type named `__proto__` is a key like any other.
            const texts: Record<string, string> = Object.fromEntries(named);
            if (Object.keys(texts).length === 0) {
              throw new AgentToolError("`description` names no type.");
            }
            request = { ...request, descriptions: texts };
          } else {
            request = { ...request, description: args.string("description") };
          }
          if (change !== undefined) {
            throw new AgentToolError("`description` goes with types, not with `change`.");
          }
        }
        const sent = request;
        return GhidraTools.answer(() => backend.typeProposals(sent, storeSignal(call.signal)));
      },
    };
  },

  /**
   * The object form of `description`, also as the JSON text some clients send.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+TypeProposals.swift#GhidraTools.descriptions
   */
  descriptions(said: Json): { readonly [name: string]: Json } | undefined {
    if (isObject(said)) return said;
    if (typeof said !== "string" || !said.trim().startsWith("{")) return undefined;
    try {
      const read = JSON.parse(said) as Json;
      return isObject(read) ? read : undefined;
    } catch {
      return undefined;
    }
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+TypeProposals.swift#GhidraTools.typeVoteTool */
  typeVoteTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "ghidra_type_vote",
      title: "Vote on a shared-definition proposal",
      description:
        "Votes on a proposal to replace shared types or library registry entries (`ghidra_type_proposals`). Read both definitions and check the author's evidence against the code first — the module's instructions and those of the modules that use the shared type (`ghidra_type_uses`) or link to the entry (`library_registry`). `agree` when the module's layout is right; `object` with `text` saying what is wrong, with evidence: an objection holds the proposal until you vote again. Object only to wrong evidence, never to hold a proposal back; if the code does not settle it, do not vote. Every agent's vote counts the same, on the server or through ByteRipper on any PC; agents are told apart by `agent` alone, so vote under one name. Your later vote replaces your earlier one. The author does not vote. `withdraw` is the author's: it takes the proposal back. The whole rule is the review skill's \"Changing a shared type\". Answers with the proposal as `ghidra_type_proposals` lists it: its `state`, `agrees` and `objections`.",
      inputSchema: AgentSchema.object(
        {
          agent: GhidraTools.agentProperty,
          choice: AgentSchema.choice(
            ["agree", "object", "withdraw"],
            "Your vote, or the author's withdrawal."
          ),
          id: AgentSchema.string("The proposal's `id`."),
          text: AgentSchema.string("Why: required to object; a note otherwise."),
        },
        ["agent", "id", "choice"]
      ),
      annotations: EDIT,
      run: async (call) => {
        const args = call.arguments;
        const choice = args.string("choice");
        let request: TypeProposalRequest = {
          action: "vote",
          agent: args.string("agent"),
          id: recordID(args, "id"),
          text: args.optionalString("text"),
          view: "summary",
        };
        if (choice === "withdraw") {
          request = { ...request, action: "withdraw" };
        } else {
          if (choice !== "agree" && choice !== "object") {
            throw new AgentToolError("`choice` is agree, object or withdraw.");
          }
          request = { ...request, choice };
        }
        const sent = request;
        return GhidraTools.answer(() => backend.typeProposals(sent, storeSignal(call.signal)));
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Catalog.swift#GhidraTools.catalogTools */
  catalogTools(backend: GhidraBackend): GhidraTool[] {
    return [GhidraTools.catalogTool(backend), GhidraTools.catalogLinkTool(backend)];
  },

  /**
   * The call's arguments as JSON, as the catalogue's routes read them: what the agent gave, and
   * nothing of the app's.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Catalog.swift#GhidraTools.arguments
   */
  arguments(call: AgentCall): Uint8Array {
    return encodeUtf8(encodedGhidraValue(call.arguments.values as GhidraValue));
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Catalog.swift#GhidraTools.catalogTool */
  catalogTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "code_catalog",
      title: "Read the catalogue of reviewed firmware",
      description:
        "What firmware this server has reviewed, by board. With no argument: every board, each with its firmware and their modules' counts by readiness, and `unknown`, the count of published modules not yet tied to a board. A board's node is named by the board (`LA-L181P`), or by the board and a model (`LA-L181P (Acer Nitro 5)`) where the board's firmware differ between models. A firmware is named by its `version`, or, with none known, by `instance` (\"BIOS dump\", \"EC dump\", or \"Not identified\": a dump whose modules differ from the board's other firmware and that nothing named yet tells apart). `board` lists one board node's firmware with their modules; `firmware` one firmware's modules; `module` (a SHA-256, or a prefix only one module has) the firmware it stands under and the dumps it was made from; `unknown: true` the published modules with no board. Each module has its `readiness`: `mechanical` (Ghidra's analysis only), `partial` (a review begun) or `complete`. Give at most one of `board`, `firmware`, `module`, `unknown`. A list comes in pages: pass `next` back as `after` until it is null. It writes nothing.",
      inputSchema: AgentSchema.object(
        {
          after: AgentSchema.string("The `next` of the page before."),
          board: AgentSchema.string("A board node's `id`, as a list gave it."),
          firmware: AgentSchema.string("A firmware's `id`, as a list gave it."),
          limit: AgentSchema.integer("How many in a page: 1 to 200, default 50."),
          module: AgentSchema.string("A module's SHA-256, or a prefix only one module has."),
          unknown: AgentSchema.boolean("True: the published modules not yet tied to a board."),
        },
        []
      ),
      annotations: READ_ONLY,
      run: async (call) => {
        return GhidraTools.answer(() =>
          backend.catalog(GhidraTools.arguments(call), storeSignal(call.signal))
        );
      },
    };
  },

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Catalog.swift#GhidraTools.catalogLinkTool */
  catalogLinkTool(backend: GhidraBackend): GhidraTool {
    return {
      name: "code_catalog_link",
      title: "Name a module's board and firmware",
      description:
        "Names the board and firmware of the dump a module was made from, so the module stands in the catalogue under its board (`code_catalog`). Call it when `ghidra_create`'s `catalog` has a null `source.firmware` — the dump is not described — or carries `identify: true`. Give `module`, and `device`: `board` always, and `vendor`, `model`, `version`, `chip` where they are shown; or `firmware`, the id of a firmware already listed. `board` is required: where nothing names it, do not call — ask the person (a subagent says so in its report). With `identify: true` the dump's modules differ from the board's other firmware: name what tells it apart, its `version` (the BIOS version string; for an EC build, what the person gives: the date of the read, the BIOS version it came with, a label of theirs) or its `model`, or both. `word` says where it comes from: `dump` (the dump's own bytes: an SMBIOS/DMI product name, a board id, a version string; DMI names a model, seldom a board), `person` (the person said it in this session) or `context` (the session's context: a note the person wrote to the document, the person's words a brief passes on); a file's name and a sibling module are no evidence. `quote` is the evidence, at most 200 characters, with the node or address for `dump`. A dump the administrator described is corrected in the console (`described`); an agent's description is replaced only with `word: person`. `withdraw: true` with `firmware` takes that link away, only on the person's word. `dump` picks the module's source when it has several with no firmware known.",
      inputSchema: AgentSchema.object(
        {
          device: AgentSchema.object(
            {
              board: AgentSchema.string(
                "The board, as its maker names it (NM-D562, LA-L181P). Required."
              ),
              chip: AgentSchema.string("The chip, where it matters (IT8227E)."),
              model: AgentSchema.string("The model as it is sold."),
              vendor: AgentSchema.string("The maker (Lenovo, Acer)."),
              version: AgentSchema.string("The firmware's version; none makes an instance."),
            },
            ["board"]
          ),
          dump: AgentSchema.string(
            "Which source, by its dump's SHA-256; needed when several have no firmware."
          ),
          firmware: AgentSchema.string("A listed firmware's id; or give `device`."),
          module: AgentSchema.string("The module's SHA-256, or a prefix only one module has."),
          quote: AgentSchema.string("The evidence, at most 200 characters."),
          withdraw: AgentSchema.boolean(
            "True: the link to `firmware` is withdrawn, on the person's word."
          ),
          word: AgentSchema.string("`dump`, `person` or `context`."),
        },
        ["module", "word", "quote"]
      ),
      annotations: VIEW,
      run: async (call) => {
        return GhidraTools.answer(() =>
          backend.catalogLink(GhidraTools.arguments(call), storeSignal(call.signal))
        );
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
  return Object.fromEntries(
    Object.entries(object).map(([key, value]) => [key, transform(value)] as const)
  );
}
