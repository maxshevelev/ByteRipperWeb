import { CatalogComposition, type CatalogOrigin } from "@/core/codeAnalysis/catalog";
import { FormQuery } from "@/core/codeAnalysis/formQuery";
import {
  type GuidAddRequest,
  guidAddRequestBody,
  type IssueQuery,
  type IssueReport,
  issueQueryItems,
  issueReportBody,
  type LibraryRequest,
  libraryRequestBody,
  type TicketRequest,
  type TranslationRequest,
  type TypeLibraryRequest,
  type TypeProposalRequest,
  ticketRequestBody,
  translationRequestBody,
  typeLibraryRequestBody,
  typeProposalRequestBody,
} from "@/core/codeAnalysis/ghidraRequests";
import { type Read, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import {
  ANSWER_TOO_LARGE,
  CallNotBegun,
  dotSegment,
  escapedPath,
  isRedirect,
  REDIRECTED,
  ServerPatience,
  type StoreResponse,
  type StoreSignal,
  type StoreTransport,
  statusText,
  withoutCredentials,
  withoutSecret,
} from "@/core/codeAnalysis/remoteStore";
import type { ReviewKitSource } from "@/core/codeAnalysis/reviewKit";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The client of an analysis server's Ghidra role (`/ghidra/v1`), as the desktop shell's main
 * process runs it (`Design/CODE_ANALYSIS_CLIENT.md`, stage 10e): what the agent's `ghidra_*` tools
 * relay to, and what `code_query`'s `live` asks. The host's own work — owners, projects, leases,
 * publishing — is the server's; nothing of it is here.
 */

/**
 * What the Ghidra role refuses, in the words the client shows.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.description
 */
export class GhidraHostError extends Error {
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.kind */
  readonly kind: GhidraHostErrorKind;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.status */
  readonly status: number;
  /**
   * The rights a server's 403 names as lacking, by name — `ghidra.use` — so a client can say which
   * without reading the sentence.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.rights
   */
  readonly rights: readonly string[];
  /**
   * The refusal by name, from the call's own list — `overlap`, `busy`'s `publish_running` — for
   * code to read instead of the sentence.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.code
   */
  readonly code: string | undefined;
  /**
   * The call was stopped by the client (`GhidraCallStopped`), not refused by the server: a tool's
   * run it was part of ends with it.
   *
   * @web-only upstream's calls end with Swift's task cancellation
   */
  readonly stopped: boolean;
  /**
   * A stopped call that never went out (`stopped`): nothing of it reached the server.
   *
   * @web-only
   */
  readonly notSent: boolean;

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.init */
  constructor(
    kind: GhidraHostErrorKind,
    message: string,
    options: {
      readonly status?: number;
      readonly rights?: readonly string[];
      readonly code?: string | undefined;
      readonly stopped?: boolean;
      readonly notSent?: boolean;
    } = {}
  ) {
    super(message);
    this.name = "GhidraHostError";
    this.kind = kind;
    this.status = options.status ?? 0;
    this.rights = options.rights ?? [];
    this.code = options.code;
    this.stopped = options.stopped ?? false;
    this.notSent = options.notSent ?? false;
  }
}

/**
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.Kind
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.Kind.install
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.Kind.project
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.Kind.owner
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.Kind.refused
 */
export type GhidraHostErrorKind =
  /** No Ghidra to ask: here, no analysis server named. */
  | "install"
  /** No project, or the module's bytes do not match. */
  | "project"
  /** The owner did not start, or does not answer: here, the server could not be reached. */
  | "owner"
  /** The server refused a call; `status` is its HTTP status. */
  | "refused";

/**
 * A call stopped by the client, not by the server: the server or its token changed in Settings ▸
 * Code Analysis, or the client closed, while it waited. Its words go to the caller.
 *
 * @web-only upstream's calls end with the task that waits for them; here a change of the setting
 * ends the calls under way to the server it named
 */
export class GhidraCallStopped extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GhidraCallStopped";
  }
}

/**
 * What a call that may have changed something on the server says when its answer never came: the
 * request may have been carried out. Nothing is sent again by itself.
 *
 * @web-only upstream says only that the server cannot be reached
 */
export const OUTCOME_UNKNOWN =
  "Whether the server carried the call out is not known: read what it holds before calling it again.";

/** The words a redirect is refused with: the mirror's and the role's are the same. */
export { REDIRECTED };

/**
 * What a call that changes something says when it never went out: the connection was not made, or
 * the request could not be put together.
 *
 * @web-only
 */
export const NOT_SENT = "The call was not sent: nothing on the server changed.";

/**
 * The largest answer of the Ghidra role this client takes. The role answers JSON a tool pages or
 * cuts — the largest a listing of every module, or a catalogue's page — far below it; the
 * mirror's transport takes 512 MiB for a module's bytes.
 *
 * @web-only upstream's `URLSession` takes any body
 */
export const GHIDRA_ANSWER_BYTES = 64 * 1024 * 1024;

/**
 * The largest answer of a read of a module the tools ask for. None of the role's reads rightly
 * answers more — the largest is a listing the tool pages, or a large function's C, which
 * `ghidra_function` cuts after it has come — and one past it is refused by the service's bound
 * anyway, after it has held the process while it was read.
 *
 * @web-only upstream's `URLSession` takes any body
 */
export const GHIDRA_READ_BYTES = 16 * 1024 * 1024;

/**
 * The bounds on the review kit's answers: its manifest, and one of its files. The checkout's kit
 * is 14 files, the largest 48 KB, its manifest under 2 KB.
 *
 * @web-only upstream's `URLSession` takes any body
 */
export const KIT_MANIFEST_BYTES = 1 << 20;
/** @web-only see `KIT_MANIFEST_BYTES` */
export const KIT_FILE_BYTES = 4 << 20;

/**
 * A call that changes something, withdrawn by its caller after it may have gone out: its words
 * say that its outcome is not known.
 *
 * @web-only upstream's task cancellation says nothing of the server's side
 */
export class GhidraCallCancelled extends Error {
  readonly reason: unknown;
  constructor(reason: unknown) {
    super(`The call was cancelled. ${OUTCOME_UNKNOWN}`);
    this.name = "GhidraCallCancelled";
    this.reason = reason;
  }
}

/**
 * The most of a server's own words a refusal carries, in UTF-8 bytes: a refusal that names every
 * conflict of a publish goes whole, and one past this still fits an agent's answer (96 KiB). The
 * service checks no tool error's size, so this is what holds it.
 *
 * @web-only upstream passes the server's words on as they are
 */
export const REFUSAL_BYTES = 64 * 1024;

/**
 * `text`, cut at `REFUSAL_BYTES` at a whole character, saying that it was cut and how long it
 * was. Given the words with the token already taken out, so that no piece of it is left at the
 * cut.
 */
function bounded(text: string): string {
  const total = encodeUtf8(text).length;
  if (total <= REFUSAL_BYTES) return text;
  let kept = 0;
  let end = 0;
  for (const character of text) {
    const size = encodeUtf8(character).length;
    if (kept + size > REFUSAL_BYTES) break;
    kept += size;
    end += character.length;
  }
  return `${text.slice(0, end)}… (The server's words were cut here: they ran to ${total} bytes.)`;
}

/**
 * What a document or a dump is named to the server by: the last part of `text` after any `/` or
 * backslash, a file's name and never a folder's; nothing for an empty one, which is left out rather
 * than sent empty.
 *
 * @web-only the server's catalogue is read by others, and a folder's name on this PC says nothing
 * about the dump
 */
export function bareFileName(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const name = text.split(/[\\/]/u).at(-1) ?? "";
  return name === "" ? undefined : name;
}

/**
 * Whether a write's body may change something: one that asks `dry_run: true` answers what it would
 * do and writes nothing. A body that does not read as an object counts as a change.
 *
 * @web-only the words of a call that got no answer (`OUTCOME_UNKNOWN`, `NOT_SENT`) are the web's
 */
export function writeChanges(body: Uint8Array): boolean {
  try {
    const value = readJSON(body);
    return !(
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      (value as { dry_run?: unknown }).dry_run === true
    );
  } catch {
    return true;
  }
}

/**
 * Whether a request about a module's library functions may change something: the status of its
 * matches, an entry's text and a dry run change nothing.
 *
 * @web-only the words of a call that got no answer (`OUTCOME_UNKNOWN`, `NOT_SENT`) are the web's
 */
export function libraryRequestChanges(request: LibraryRequest): boolean {
  if (request.action === "status" || request.action === "entry") return false;
  return request.dryRun !== true;
}

/**
 * Whether a request to the review board may change it: a list and a read change nothing, and
 * may simply be sent again after a break; any other action may.
 *
 * @web-only the words of a call that got no answer (`OUTCOME_UNKNOWN`, `NOT_SENT`) are the web's
 */
export function ticketRequestChanges(request: TicketRequest): boolean {
  return request.action !== "list" && request.action !== "read";
}

/**
 * Whether a request on the translations may change them: a list, a read and a check only do not.
 *
 * @web-only as `ticketRequestChanges`
 */
export function translationRequestChanges(request: TranslationRequest): boolean {
  return request.action !== "list" && request.action !== "read" && request.dryRun !== true;
}

/**
 * Whether a request about type proposals may change them: a list and a read change nothing.
 *
 * @web-only the words of a call that got no answer (`OUTCOME_UNKNOWN`, `NOT_SENT`) are the web's
 */
export function typeProposalRequestChanges(request: TypeProposalRequest): boolean {
  return request.action !== "list" && request.action !== "read";
}

/**
 * Whether a request to the shared archive's libraries may change it: `bits` alone lists the types
 * with no library and changes nothing.
 *
 * @web-only the words of a call that got no answer (`OUTCOME_UNKNOWN`, `NOT_SENT`) are the web's
 */
export function typeLibraryRequestChanges(request: TypeLibraryRequest): boolean {
  return request.names.length > 0 || request.library !== undefined;
}

/**
 * A call ended before anything of it went out: stopped by the client, a `GhidraHostError` saying
 * so — and, for one that changes something, that nothing changed —; withdrawn by its caller, the
 * caller's own reason.
 */
function stoppedBeforeSending(reason: unknown, changes: boolean): unknown {
  if (!(reason instanceof GhidraCallStopped)) return reason;
  const words = reason.message.endsWith(".") ? reason.message : `${reason.message}.`;
  return new GhidraHostError("owner", changes ? `${words} ${NOT_SENT}` : reason.message, {
    stopped: true,
    notSent: true,
  });
}

/** The system's codes of a connection that was never made: nothing of the request went out. */
const NOT_CONNECTED = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_FAIL",
  "EAI_NONAME",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EHOSTDOWN",
  "ENETDOWN",
  "EADDRNOTAVAIL",
  "ERR_INVALID_URL",
  "ERR_INVALID_CHAR",
  "ERR_INVALID_HTTP_TOKEN",
]);

/**
 * Whether the transport's failure says nothing went out: marked so (`notSent`), or a code — its
 * own or its cause's — of a connection never made.
 */
function wasNotSent(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const record = error as { notSent?: unknown; code?: unknown; cause?: unknown };
  if (record.notSent === true) return true;
  if (typeof record.code === "string" && NOT_CONNECTED.has(record.code)) return true;
  const cause = record.cause as { code?: unknown } | undefined;
  return typeof cause?.code === "string" && NOT_CONNECTED.has(cause.code);
}

/**
 * What the agent's tools need of an analysis server's Ghidra: the answers are the server's JSON
 * as it sent it.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend
 * @upstream-differs only a server (the shell has no Ghidra of its own); every call takes a signal
 * that ends it; the calls whose bodies are the request types of the tools that build them come
 * with those tools (stages 10g–10j)
 */
export interface GhidraBackend {
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.listModules */
  listModules(signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * Make the module's project if it has none, and start its owner; with `origin`, where the bytes
   * came from, for the catalogue (TOOL_CONTRACTS §20.2): the answer carries `catalog`.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.openImage
   * @upstream-differs one call for upstream's two, `origin` optional
   */
  openImage(
    image: Uint8Array,
    name: string,
    document: string | undefined,
    node: string | undefined,
    origin?: CatalogOrigin | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array>;
  /**
   * Start the owner of a module that already has a project.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.openModule
   */
  openModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array>;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.readCall */
  readCall(
    module: SHA256Digest,
    call: string,
    query: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array>;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.writeCall */
  writeCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array>;
  /**
   * Asks what a write would do: the owner runs, no lease is taken.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.previewCall
   */
  previewCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array>;
  /**
   * The review published; `entryReasons` are the reasons the history keeps for the registry
   * entries it adds to.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.publishModule
   * @upstream-differs `GhidraHost.PublishOptions` is its one field, `entryReasons`
   */
  publishModule(
    module: SHA256Digest,
    by: string,
    entryReasons: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array>;
  /**
   * What a publish would store, exported, and nothing written anywhere.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.publishPreview
   */
  publishPreview(
    module: SHA256Digest,
    entryReasons: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array>;
  /**
   * The module taken into work: only its holder writes and publishes it, until it gives it back
   * or an administrator closes the lease.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.takeModule
   */
  takeModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * The module given back: what the lease changed published first, or with `discard` nothing
   * published and the unpublished changes dropped.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.releaseModule
   */
  releaseModule(
    module: SHA256Digest,
    by: string,
    discard: boolean,
    signal?: StoreSignal
  ): Promise<Uint8Array>;
  /**
   * The module's matches with the library registry, as `request` asks.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.library
   */
  library(module: SHA256Digest, request: LibraryRequest, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * The review board, as `request` asks.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.tickets
   */
  tickets(request: TicketRequest, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * A call on the translated module descriptions.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.translations
   */
  translations(request: TranslationRequest, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * A report about a tool, kept where the tools' maintainers read it.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.reportIssue
   */
  reportIssue(report: IssueReport, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * A review's name for a GUID, offered to the GUID registry.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.addGuid
   */
  addGuid(request: GuidAddRequest, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * The shared-definition proposals, as `request` asks.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.typeProposals
   */
  typeProposals(request: TypeProposalRequest, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * The library of shared types named, or the types with none listed.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.typeLibrary
   */
  typeLibrary(request: TypeLibraryRequest, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * Whether the module's owner runs and holds a program the store has not got; undefined when no
   * owner runs for it.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.ownerHasUnpublishedWrites
   */
  ownerHasUnpublishedWrites(
    module: SHA256Digest,
    signal?: StoreSignal
  ): Promise<boolean | undefined>;
  /**
   * The module's kept project let go: its owner stopped and the folder moved to the Trash. Nothing
   * of the analysis store is touched.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.forgetModule
   */
  forgetModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * Where each module's last published analysis names a type.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.typeUses
   */
  typeUses(name: string, limit: number, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * This reporter's reports, a page of them, with the answers of the resolved ones.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.myIssues
   */
  myIssues(query: IssueQuery, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * The reporter's answer to a fix of its report: it works, or not and why.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.confirmIssue
   */
  confirmIssue(
    id: string,
    works: boolean,
    note: string | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array>;
  /**
   * Whether a create's origin is kept: a server keeps a catalogue.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.keepsCatalog
   */
  readonly keepsCatalog: boolean;
  /**
   * A backend for one tool's run: every request of the run goes to the one server it began with,
   * and a stop of the calls (`stopCalls`) ends the whole run — no later request of it is sent.
   * `end` when the run is over. Absent where there is one server for good.
   *
   * @web-only upstream reads the setting at each call; here a change of it ends the calls under
   * way, and a run must not go on with half of its calls on another server
   */
  session?(): GhidraSession;
  /**
   * Settles, before a tool asks a window for anything, that there is a server to send to: throws
   * what a request would — the install refusal with no server named, the stop of a run that was
   * ended. Absent where there is one server for good.
   *
   * @web-only upstream reads the node's bytes first, in the same process; here they are a window's,
   * and a window is not asked for a dump that cannot go anywhere
   */
  ready?(signal?: StoreSignal): Promise<void>;
  /**
   * `code_catalog`: its arguments as the tool took them, as JSON.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.catalog
   */
  catalog(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array>;
  /**
   * `code_catalog_link`: its arguments as the tool took them, as JSON.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.catalogLink
   */
  catalogLink(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array>;
}

/**
 * `GET /ghidra/v1/live/:module`: whether an owner has the module open, and whether its program
 * holds writes the store has not got.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraLive
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraLive.live
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraLive.unpublishedWrites
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraLive.CodingKeys
 */
export interface GhidraLive {
  readonly live: boolean;
  readonly unpublishedWrites: boolean | undefined;
}

export const GhidraLive = {
  /**
   * The server's answer read as `JSONDecoder` reads it: `live` a boolean, `unpublished_writes` a
   * boolean, null or absent; anything else is refused.
   */
  decode: ((value, path) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`${path}: not an object`);
    }
    const record = value as Record<string, unknown>;
    if (typeof record.live !== "boolean") throw new Error(`${path}.live: not a boolean`);
    const unpublished = record.unpublished_writes;
    if (unpublished !== undefined && unpublished !== null && typeof unpublished !== "boolean") {
      throw new Error(`${path}.unpublished_writes: not a boolean`);
    }
    return {
      live: record.live,
      unpublishedWrites: typeof unpublished === "boolean" ? unpublished : undefined,
    };
  }) satisfies Read<GhidraLive>,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What a connection that failed says; by its code alone where the address is not to be told. */
const failureText = (error: unknown, hidesAddress: boolean): string => {
  if (!hidesAddress) return error instanceof Error ? error.message : String(error);
  const cause = error instanceof Error ? error.cause : undefined;
  for (const each of [error, cause]) {
    if (isRecord(each) && typeof each.code === "string") return each.code;
  }
  return "no connection";
};

/** Whether the call was withdrawn; a function, so that a check does not narrow the next. */
const aborted = (signal: StoreSignal | undefined): signal is StoreSignal =>
  signal?.aborted === true;

/** Thrown by a call its caller withdrew: the signal's reason when it has one. */
function cancellation(signal: StoreSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error("The call was cancelled.");
  error.name = "AbortError";
  return error;
}

/**
 * A `byteripper-server`'s Ghidra role, over `/ghidra/v1`: what the app's tools relay to when the
 * analyses are kept on a server.
 *
 * The token goes in the `Authorization` header of a request to the server's own address and
 * nowhere else; the transport follows no redirect.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote
 * @upstream-differs an injected transport, not a `URLSession`; every call takes a signal
 */
export class GhidraRemote implements GhidraBackend {
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.base */
  readonly base: string;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.token */
  private readonly token: string | undefined;
  /**
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.session
   * @upstream-differs an injected transport, not a `URLSession`
   */
  private readonly transport: StoreTransport;
  /**
   * The address is ByteRipper's own server's, which the person is not told: a failure is told by
   * its code, the system's words naming the host.
   *
   * @web-only `URLSession`'s words name none
   */
  private readonly hidesAddress: boolean;

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.init */
  constructor(
    base: string,
    token: string | undefined,
    transport: StoreTransport,
    hidesAddress = false
  ) {
    this.hidesAddress = hidesAddress;
    this.base = base;
    this.token = token === "" ? undefined : token;
    this.transport = transport;
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.listModules */
  listModules(signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", "modules", { signal });
  }

  /**
   * The dumps whose composition went to which server, at which walk version: sent once per server
   * and process.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.compositionsSent
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#CompositionsSent
   * @upstream-differs a set: the main process runs it on its one thread, where upstream's tasks
   * share an actor
   */
  private static readonly compositionsSent = new Set<string>();

  /**
   * The create's body is the image, always: a server that does not know the catalogue ignores the
   * query's `dump_sha256`, `dump_file` and `dump_cut`. The dump's composition goes before the first
   * create from it, in a request of its own (`catalog/composition`), which such a server answers
   * 404 (§20.2 `dump_modules`).
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.openImage
   * @upstream-differs `document` and `dump_file` are the file's name alone (`bareFileName`), and
   * an empty one is left out: the server's catalogue is read by others, and a folder's name on this
   * PC says nothing about the dump
   */
  async openImage(
    image: Uint8Array,
    name: string,
    document: string | undefined,
    node: string | undefined,
    origin?: CatalogOrigin | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    const query: Record<string, string> = { name };
    // A name, never a path: what a window says of its file is checked once more on the way out.
    const named = bareFileName(document);
    if (named !== undefined) query.document = named;
    if (node !== undefined) query.node = node;
    if (origin !== undefined) {
      const composition = origin.composition;
      if (composition !== undefined) {
        const key = `${this.base}|${composition.dump.hex}|${composition.walk}`;
        if (!GhidraRemote.compositionsSent.has(key)) {
          try {
            await this.call("POST", "catalog/composition", {
              body: CatalogComposition.encoded(composition),
              timeout: 120,
              signal,
            });
            GhidraRemote.compositionsSent.add(key);
          } catch (error) {
            // A server before the catalogue: the create is as it was. Anything else: not kept
            // this time; asked again at the next create.
            if (error instanceof GhidraHostError && error.status === 404) {
              GhidraRemote.compositionsSent.add(key);
            }
          }
        }
      }
      query.dump_sha256 = origin.dump.hex;
      const file = bareFileName(origin.file);
      if (file !== undefined) query.dump_file = file;
      if (origin.cut === true) query.dump_cut = "1";
    }
    return this.call("POST", "modules", { query, body: image, timeout: 1800, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.keepsCatalog */
  get keepsCatalog(): boolean {
    return true;
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.catalog */
  catalog(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "catalog", { body: arguments_, signal, changes: false });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.catalogLink */
  catalogLink(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "catalog/link", { body: arguments_, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.openModule */
  openModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", `modules/${module.hex}/hello`, { signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.readCall */
  readCall(
    module: SHA256Digest,
    call: string,
    query: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.call("GET", `modules/${module.hex}/${call}`, {
      query,
      signal,
      maxBytes: GHIDRA_READ_BYTES,
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.writeCall */
  writeCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.call("POST", `modules/${module.hex}/write/${call}`, {
      body,
      signal,
      changes: writeChanges(body),
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.previewCall */
  previewCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.call("POST", `modules/${module.hex}/preview/${call}`, {
      body,
      signal,
      changes: false,
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.forgetModule */
  forgetModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("DELETE", `modules/${module.hex}`, { signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.typeUses */
  typeUses(name: string, limit: number, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", "type-uses", {
      query: { name, limit: String(limit) },
      signal,
      maxBytes: GHIDRA_READ_BYTES,
    });
  }

  /**
   * A publish answers within 40 s — `publish_running` while it goes on — so the hour is a ceiling,
   * not the wait.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.publishModule
   */
  publishModule(
    module: SHA256Digest,
    by: string,
    entryReasons: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.call("POST", `modules/${module.hex}/publish`, {
      query: { by },
      body: GhidraRemote.publishBody(entryReasons),
      timeout: 3600,
      signal,
    });
  }

  /**
   * A publish's body: the reasons for the entries it adds to, or nothing. The entries come in the
   * order of their ids' UTF-16 code units (`B`, `a10`, `a2`, `b/2`, `é`), which is ours:
   * Foundation's `.sortedKeys` gives `a2`, `a10`, `B`, `b/2`, `é`, and the server reads the
   * reasons by id, so the order means nothing to it.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.publishBody
   */
  private static publishBody(entryReasons: Readonly<Record<string, string>>): Uint8Array {
    if (Object.keys(entryReasons).length === 0) return new Uint8Array();
    return encodeUtf8(
      swiftJSONString({ entry_reasons: { ...entryReasons } }, { sortedKeys: true })
    );
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.publishPreview */
  publishPreview(
    module: SHA256Digest,
    entryReasons: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.call("POST", `modules/${module.hex}/publish`, {
      query: { dry_run: "1" },
      body: GhidraRemote.publishBody(entryReasons),
      timeout: 3600,
      signal,
      changes: false,
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.takeModule */
  takeModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", `modules/${module.hex}/lease`, { signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.releaseModule */
  releaseModule(
    module: SHA256Digest,
    by: string,
    discard: boolean,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    const query: Record<string, string> = { by };
    if (discard) query.discard = "1";
    return this.call("POST", `modules/${module.hex}/release`, { query, timeout: 3600, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.library */
  library(
    module: SHA256Digest,
    request: LibraryRequest,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.call("POST", `modules/${module.hex}/library`, {
      changes: libraryRequestChanges(request),
      body: libraryRequestBody(request),
      timeout: 1800,
      signal,
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.reportIssue */
  reportIssue(report: IssueReport, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "issues", { body: issueReportBody(report), timeout: 30, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.addGuid */
  addGuid(request: GuidAddRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "guids", {
      body: guidAddRequestBody(request),
      timeout: 30,
      signal,
      changes: request.dryRun !== true,
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.typeProposals */
  typeProposals(request: TypeProposalRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "type-proposals", {
      body: typeProposalRequestBody(request),
      timeout: 3600,
      signal,
      changes: typeProposalRequestChanges(request),
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.typeLibrary */
  typeLibrary(request: TypeLibraryRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "type-library", {
      body: typeLibraryRequestBody(request),
      timeout: 120,
      signal,
      changes: typeLibraryRequestChanges(request),
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.tickets */
  tickets(request: TicketRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "tickets", {
      body: ticketRequestBody(request),
      timeout: 30,
      signal,
      changes: ticketRequestChanges(request),
    });
  }

  /**
   * The first list after a server's start reads every description.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.translations
   */
  translations(request: TranslationRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "translations", {
      body: translationRequestBody(request),
      timeout: 60,
      signal,
      changes: translationRequestChanges(request),
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.myIssues */
  myIssues(query: IssueQuery, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", "issues/mine", {
      query: issueQueryItems(query),
      timeout: 20,
      signal,
    });
  }

  /**
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.confirmIssue
   * @upstream Packages/GhidraHost/Sources/GhidraHost/IssueBook.swift#IssueBook.Confirmation
   */
  confirmIssue(
    id: string,
    works: boolean,
    note: string | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    const confirmation = note === undefined ? { works } : { works, note };
    return this.call("POST", `issues/${id}/confirm`, {
      body: encodeUtf8(swiftJSONString(confirmation)),
      timeout: 20,
      signal,
    });
  }

  /**
   * The server's answer: undefined when no owner has the module open. A server older than the
   * route answers 404, which is thrown: unknown, not "not open".
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.ownerHasUnpublishedWrites
   */
  async ownerHasUnpublishedWrites(
    module: SHA256Digest,
    signal?: StoreSignal
  ): Promise<boolean | undefined> {
    const data = await this.call("GET", `live/${module.hex}`, { timeout: 20, signal });
    const live = GhidraLive.decode(readJSON(data), "$");
    return live.live ? (live.unpublishedWrites ?? false) : undefined;
  }

  /**
   * The review kit's manifest, and one of its files.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.kitManifest
   */
  kitManifest(signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", "kit", { timeout: 20, signal, maxBytes: KIT_MANIFEST_BYTES });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.kitFile */
  kitFile(path: string, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", `kit/${path}`, { timeout: 20, signal, maxBytes: KIT_FILE_BYTES });
  }

  /**
   * One request to the role, and its answer's body; a refusal thrown as the server words it, with
   * the rights it names and its code. A call is repeated only when the server says when
   * to come back, not having begun it (`ServerPatience`), never after a broken connection or a
   * timeout, and one that may have changed something says whether it was sent
   * and, if it was, that its outcome is not known. No redirect is followed. The server's words
   * reach the caller as text, never read as anything else.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.call
   * @upstream-differs the address in a failure's words has no user and password
   * (`withoutCredentials`), nor the token (`withoutSecret`); a call that changes something and got
   * no answer says its outcome is not known (`OUTCOME_UNKNOWN`), or that it was not sent
   * (`NOT_SENT`); a call the client stops, or its caller withdraws, says so; an answer is
   * bounded (`GHIDRA_ANSWER_BYTES`, a read of a module `GHIDRA_READ_BYTES`); a path holding `.` or
   * `..` is not sent
   */
  private async call(
    method: string,
    path: string,
    options: {
      readonly query?: Readonly<Record<string, string>>;
      readonly body?: Uint8Array;
      readonly timeout?: number;
      readonly signal?: StoreSignal | undefined;
      readonly maxBytes?: number;
      /** Whether the call may change something; by default every call but a `GET` may. */
      readonly changes?: boolean;
    } = {}
  ): Promise<Uint8Array> {
    const signal = options.signal;
    const changes = options.changes ?? method !== "GET";
    const ended = (words: string): string => (words.endsWith(".") ? words : `${words}.`);
    const unknown = (words: string): string =>
      changes ? `${ended(words)} ${OUTCOME_UNKNOWN}` : words;
    const said = (text: string): string => withoutSecret(withoutCredentials(text), this.token);
    /** The call ended by the client or its caller after it may have gone out. */
    const withdrawn = (reason: unknown): unknown => {
      if (reason instanceof GhidraCallStopped) {
        return new GhidraHostError("owner", unknown(reason.message), { stopped: true });
      }
      return changes ? new GhidraCallCancelled(reason) : reason;
    };
    if (aborted(signal)) throw stoppedBeforeSending(cancellation(signal), changes);
    const dot = dotSegment(path);
    if (dot !== undefined) {
      throw new GhidraHostError("refused", `"${dot}" cannot be a part of a call's path: ${path}`);
    }
    const cut = this.base.search(/[?#]/u);
    let base = cut < 0 ? this.base : this.base.slice(0, cut);
    if (base.endsWith("/")) base = base.slice(0, -1);
    let url = `${base}${escapedPath(`/ghidra/v1/${path}`)}`;
    const query = options.query ?? {};
    if (Object.keys(query).length > 0) url += `?${FormQuery.encode(query)}`;
    const headers: Record<string, string> = {};
    if (this.token !== undefined) headers.Authorization = `Bearer ${this.token}`;
    const body = options.body ?? (method === "POST" ? new Uint8Array() : undefined);
    let response: StoreResponse;
    try {
      response = await ServerPatience.answer(
        {
          method,
          url,
          headers,
          body,
          timeout: options.timeout ?? 600,
          signal,
          maxBytes: options.maxBytes ?? GHIDRA_ANSWER_BYTES,
        },
        this.transport
      );
    } catch (error) {
      if (error instanceof CallNotBegun && aborted(signal)) {
        throw stoppedBeforeSending(cancellation(signal), changes);
      }
      if (wasNotSent(error)) {
        if (aborted(signal)) throw stoppedBeforeSending(cancellation(signal), changes);
        const words = `the analysis server cannot be reached: ${said(failureText(error, this.hidesAddress))}`;
        throw new GhidraHostError("owner", changes ? `${ended(words)} ${NOT_SENT}` : words);
      }
      if (aborted(signal)) throw withdrawn(cancellation(signal));
      throw new GhidraHostError(
        "owner",
        unknown(
          `the analysis server cannot be reached: ${said(failureText(error, this.hidesAddress))}`
        )
      );
    }
    const status = response.status;
    let data: Uint8Array;
    try {
      data = await response.bytes();
    } catch (error) {
      if (aborted(signal)) throw withdrawn(cancellation(signal));
      // A refusal whose words did not come is a refusal still: nothing was done.
      if (status < 200 || status >= 300) {
        throw new GhidraHostError("refused", statusText(status), { status });
      }
      if (error instanceof Error && error.name === ANSWER_TOO_LARGE) {
        throw new GhidraHostError(
          "owner",
          unknown(`the analysis server answered unexpectedly: ${method} ${path}: ${error.message}`)
        );
      }
      throw new GhidraHostError(
        "owner",
        unknown(
          `the analysis server cannot be reached: ${said(failureText(error, this.hidesAddress))}`
        )
      );
    }
    if (status >= 200 && status < 300) return data;
    let failure: Record<string, unknown> | undefined;
    try {
      const read = readJSON(data);
      failure = isRecord(read) ? read : undefined;
    } catch {
      failure = undefined;
    }
    const message =
      typeof failure?.error === "string"
        ? bounded(said(failure.error))
        : isRedirect(status)
          ? REDIRECTED
          : statusText(status);
    const rights = Array.isArray(failure?.rights)
      ? failure.rights.filter((right): right is string => typeof right === "string")
      : [];
    const code = typeof failure?.code === "string" ? failure.code : undefined;
    throw new GhidraHostError("refused", message, { status, rights, code });
  }
}

/** A server and its token; `hidesAddress` as `GhidraRemote`'s. */
interface NamedServer {
  readonly url: string;
  readonly token: string;
  readonly hidesAddress?: boolean;
}

/**
 * The `byteripper-server` Settings ▸ Code Analysis names, at the moment of each call: a change of
 * the setting needs no restart, and ends the calls that wait on the server it named before.
 *
 * @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend
 * @upstream-differs in the shell's main process, over the one location the shell holds; the
 * calls under way end when the server or its token changes (`stopCalls`), and a tool's run keeps
 * to the server it began with (`session`)
 */
export class CurrentGhidraBackend implements GhidraBackend {
  private readonly server: () => Promise<NamedServer | undefined>;
  private readonly transport: StoreTransport;
  /** The calls waiting now, each by the signal that ends it; a session's own signal among them. */
  private readonly waiting: Set<CallSignal>;
  /** A session's: the server it resolved at its start, and the signal a stop of the calls ends. */
  private readonly pinned:
    | { readonly backend: Promise<GhidraBackend>; readonly stop: CallSignal }
    | undefined;

  constructor(
    server: () => Promise<NamedServer | undefined>,
    transport: StoreTransport,
    shared?: {
      readonly waiting: Set<CallSignal>;
      readonly pinned: { readonly backend: Promise<GhidraBackend>; readonly stop: CallSignal };
    }
  ) {
    this.server = server;
    this.transport = transport;
    this.waiting = shared?.waiting ?? new Set();
    this.pinned = shared?.pinned;
  }

  /**
   * A backend for one tool's run: the server named now, resolved once, and every request of the
   * run sent to it. A stop of the calls while the run lasts ends each request still to come
   * before it is sent, as it ends one under way.
   *
   * @web-only
   */
  session(): CurrentGhidraBackend & GhidraSession {
    const stop = new CallSignal();
    this.waiting.add(stop);
    const backend = this.resolve();
    backend.catch(() => undefined);
    const session = new CurrentGhidraBackend(this.server, this.transport, {
      waiting: this.waiting,
      pinned: { backend, stop },
    });
    return Object.assign(session, {
      end: () => {
        this.waiting.delete(stop);
      },
    });
  }

  /**
   * The review kit's source of the server the setting names now, each of its reads sent there and
   * ended by `stopCalls` as a call is, until `end`; undefined while no server is named. The source
   * is named by a digest of the server's address without its user and password: what keeps one
   * server's copy apart from another's, holding no token.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.reviewKit
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.kitSource
   * @upstream-differs the source names its server, each read takes the caller's signal, and a
   * change of the server or the app's close ends a read under way
   */
  async kitSource(): Promise<ReviewKitSource | undefined> {
    const server = await this.server();
    if (server === undefined) return undefined;
    const remote = new GhidraRemote(server.url, server.token, this.transport, server.hidesAddress);
    const stop = new CallSignal();
    this.waiting.add(stop);
    const read = async (
      call: (signal: StoreSignal) => Promise<Uint8Array>,
      signal: StoreSignal | undefined
    ): Promise<Uint8Array> => {
      const linked = new CallSignal(signal);
      const stopped = (): void => linked.cancel(stop.reason);
      if (stop.aborted) stopped();
      else stop.addEventListener("abort", stopped);
      try {
        return await call(linked);
      } finally {
        stop.removeEventListener("abort", stopped);
        linked.release();
      }
    };
    return {
      server: SHA256Digest.of(encodeUtf8(withoutCredentials(server.url))).hex.slice(0, 16),
      manifest: (signal) => read((linked) => remote.kitManifest(linked), signal),
      file: (path, signal) => read((linked) => remote.kitFile(path, linked), signal),
      end: () => {
        this.waiting.delete(stop);
      },
    };
  }

  /**
   * Ends every call waiting now, each told why; a call made after goes to the server the setting
   * names then.
   *
   * @web-only
   */
  stopCalls(why: string): void {
    for (const call of [...this.waiting]) call.cancel(new GhidraCallStopped(why));
  }

  /**
   * @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.resolve
   * @upstream-differs "this PC" for upstream's "this Mac" (Design/CODE_ANALYSIS_CLIENT.md, the
   * owner's decisions of 2026-12-18)
   */
  private async resolve(): Promise<GhidraBackend> {
    const server = await this.server();
    if (server === undefined) {
      throw new GhidraHostError(
        "install",
        "Modules are reviewed on an analysis server, and this PC is connected to none: " +
          "choose the server and enter its token in Settings ▸ Code Analysis."
      );
    }
    return new GhidraRemote(server.url, server.token, this.transport, server.hidesAddress);
  }

  /**
   * `resolved`, or what ends the call before it is sent: the server and its token are read
   * behind every change of them, which may wait on the system's store of the token.
   */
  private static unlessEnded<T>(
    resolved: Promise<T>,
    signal: CallSignal,
    changes: boolean
  ): Promise<T> {
    if (signal.aborted) {
      resolved.catch(() => undefined);
      return Promise.reject(stoppedBeforeSending(signal.reason, changes));
    }
    return new Promise<T>((resolve, reject) => {
      const ended = (): void => {
        resolved.catch(() => undefined);
        reject(stoppedBeforeSending(signal.reason, changes));
      };
      signal.addEventListener("abort", ended);
      resolved.then(
        (value) => {
          signal.removeEventListener("abort", ended);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener("abort", ended);
          reject(error);
        }
      );
    });
  }

  /** Runs `call` on the server named now, ended by the caller's signal or by `stopCalls`. */
  private async run<T>(
    signal: StoreSignal | undefined,
    call: (backend: GhidraBackend, signal: StoreSignal) => Promise<T>,
    changes = true
  ): Promise<T> {
    const linked = new CallSignal(signal);
    const pinned = this.pinned;
    const stopped = (): void => linked.cancel(pinned?.stop.reason);
    if (pinned !== undefined) {
      if (pinned.stop.aborted) stopped();
      else pinned.stop.addEventListener("abort", stopped);
    }
    this.waiting.add(linked);
    try {
      const backend = await CurrentGhidraBackend.unlessEnded(
        pinned?.backend ?? this.resolve(),
        linked,
        changes
      );
      return await call(backend, linked);
    } finally {
      pinned?.stop.removeEventListener("abort", stopped);
      linked.release();
      this.waiting.delete(linked);
    }
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.keepsCatalog */
  get keepsCatalog(): boolean {
    return true;
  }

  /** @web-only see `GhidraBackend.ready` */
  ready(signal?: StoreSignal): Promise<void> {
    return this.run(signal, async () => undefined, false);
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.listModules */
  listModules(signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.listModules(linked), false);
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.openImage */
  openImage(
    image: Uint8Array,
    name: string,
    document: string | undefined,
    node: string | undefined,
    origin?: CatalogOrigin | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) =>
      backend.openImage(image, name, document, node, origin, linked)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.catalog */
  catalog(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.catalog(arguments_, linked), false);
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.catalogLink */
  catalogLink(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.catalogLink(arguments_, linked));
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.openModule */
  openModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.openModule(module, linked), false);
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.readCall */
  readCall(
    module: SHA256Digest,
    call: string,
    query: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.readCall(module, call, query, linked),
      false
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.writeCall */
  writeCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.writeCall(module, call, body, linked),
      writeChanges(body)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.previewCall */
  previewCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.previewCall(module, call, body, linked),
      false
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.publishModule */
  publishModule(
    module: SHA256Digest,
    by: string,
    entryReasons: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) =>
      backend.publishModule(module, by, entryReasons, linked)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.publishPreview */
  publishPreview(
    module: SHA256Digest,
    entryReasons: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.publishPreview(module, entryReasons, linked),
      false
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.ownerHasUnpublishedWrites */
  ownerHasUnpublishedWrites(
    module: SHA256Digest,
    signal?: StoreSignal
  ): Promise<boolean | undefined> {
    return this.run(
      signal,
      (backend, linked) => backend.ownerHasUnpublishedWrites(module, linked),
      false
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.forgetModule */
  forgetModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.forgetModule(module, linked));
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.typeUses */
  typeUses(name: string, limit: number, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.typeUses(name, limit, linked), false);
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.takeModule */
  takeModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.takeModule(module, linked));
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.releaseModule */
  releaseModule(
    module: SHA256Digest,
    by: string,
    discard: boolean,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) =>
      backend.releaseModule(module, by, discard, linked)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.library */
  library(
    module: SHA256Digest,
    request: LibraryRequest,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.library(module, request, linked),
      libraryRequestChanges(request)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.tickets */
  tickets(request: TicketRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.tickets(request, linked),
      ticketRequestChanges(request)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.translations */
  translations(request: TranslationRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.translations(request, linked),
      translationRequestChanges(request)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.reportIssue */
  reportIssue(report: IssueReport, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.reportIssue(report, linked));
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.addGuid */
  addGuid(request: GuidAddRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.addGuid(request, linked),
      request.dryRun !== true
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.typeProposals */
  typeProposals(request: TypeProposalRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.typeProposals(request, linked),
      typeProposalRequestChanges(request)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.typeLibrary */
  typeLibrary(request: TypeLibraryRequest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(
      signal,
      (backend, linked) => backend.typeLibrary(request, linked),
      typeLibraryRequestChanges(request)
    );
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.myIssues */
  myIssues(query: IssueQuery, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.myIssues(query, linked), false);
  }

  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.confirmIssue */
  confirmIssue(
    id: string,
    works: boolean,
    note: string | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.confirmIssue(id, works, note, linked));
  }
}

/** `GhidraBackend.session`'s answer. @web-only */
export interface GhidraSession extends GhidraBackend {
  /** The run is over: a stop of the calls no longer concerns it. */
  end(): void;
}

/**
 * A call's signal: aborted when the caller's is, or when the backend stops its calls.
 *
 * @web-only upstream's calls end with Swift's task cancellation
 */
export class CallSignal implements StoreSignal {
  aborted = false;
  reason: unknown;
  private readonly listeners = new Set<() => void>();
  private readonly outer: StoreSignal | undefined;
  private readonly follow = (): void => this.cancel(this.outer?.reason);

  constructor(outer?: StoreSignal) {
    this.outer = outer;
    if (outer?.aborted === true) {
      this.aborted = true;
      this.reason = outer.reason;
    } else {
      outer?.addEventListener("abort", this.follow, { once: true });
    }
  }

  addEventListener(_type: "abort", listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "abort", listener: () => void): void {
    this.listeners.delete(listener);
  }

  cancel(reason?: unknown): void {
    if (this.aborted) return;
    this.aborted = true;
    this.reason = reason;
    for (const listener of [...this.listeners]) listener();
    this.listeners.clear();
    this.release();
  }

  /** Stops following the caller's signal: the call has ended. */
  release(): void {
    this.outer?.removeEventListener("abort", this.follow);
  }
}
