import { FormQuery } from "@/core/codeAnalysis/formQuery";
import { type Read, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import type { SHA256Digest } from "@/core/codeAnalysis/models";
import {
  ANSWER_TOO_LARGE,
  dotSegment,
  escapedPath,
  type StoreResponse,
  type StoreSignal,
  type StoreTransport,
  statusText,
  withoutCredentials,
  withoutSecret,
} from "@/core/codeAnalysis/remoteStore";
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

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraInstall.swift#GhidraHostError.init */
  constructor(
    kind: GhidraHostErrorKind,
    message: string,
    options: {
      readonly status?: number;
      readonly rights?: readonly string[];
      readonly code?: string | undefined;
    } = {}
  ) {
    super(message);
    this.name = "GhidraHostError";
    this.kind = kind;
    this.status = options.status ?? 0;
    this.rights = options.rights ?? [];
    this.code = options.code;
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

/**
 * What a call that changes something says when it never went out: the connection was not made, or
 * the request could not be put together.
 *
 * @web-only
 */
export const NOT_SENT = "The call was not sent: nothing on the server changed.";

/**
 * What a redirect is refused with: the role's calls go to the address Settings ▸ Code Analysis
 * names, and to no other.
 *
 * @web-only upstream's `URLSession` follows a redirect
 */
export const REDIRECTED =
  "The analysis server redirects this call: enter the address it redirects to in Settings ▸ Code Analysis.";

/**
 * The largest answer of the Ghidra role this client takes. The role answers JSON a tool pages or
 * cuts — the largest a listing of every module, or a catalogue's page — far below it; the
 * mirror's transport takes 512 MiB for a module's bytes.
 *
 * @web-only upstream's `URLSession` takes any body
 */
export const GHIDRA_ANSWER_BYTES = 64 * 1024 * 1024;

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

/** The most of a server's own words a refusal carries. */
const REFUSAL_CHARACTERS = 4096;

/** `text`, cut at `REFUSAL_CHARACTERS`. */
function bounded(text: string): string {
  return text.length <= REFUSAL_CHARACTERS ? text : `${text.slice(0, REFUSAL_CHARACTERS)}…`;
}

/**
 * A call ended before anything of it went out: stopped by the client, a `GhidraHostError` saying
 * so — and, for one that changes something, that nothing changed —; withdrawn by its caller, the
 * caller's own reason.
 */
function stoppedBeforeSending(reason: unknown, changes: boolean): unknown {
  if (!(reason instanceof GhidraCallStopped)) return reason;
  const words = reason.message.endsWith(".") ? reason.message : `${reason.message}.`;
  return new GhidraHostError("owner", changes ? `${words} ${NOT_SENT}` : reason.message);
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

/** Where a redirect points, read against the address it came from; undefined when unreadable. */
function redirectTarget(from: string, location: string): string | undefined {
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/u.exec(location);
  if (scheme !== null) return location;
  const origin = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*/u.exec(from)?.[0];
  if (origin === undefined) return undefined;
  if (location.startsWith("//")) return `${from.slice(0, from.indexOf(":") + 1)}${location}`;
  if (location.startsWith("/")) return `${origin}${location}`;
  return undefined;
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
   * Make the module's project if it has none, and start its owner.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.openImage
   */
  openImage(
    image: Uint8Array,
    name: string,
    document: string | undefined,
    node: string | undefined,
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
   * This reporter's reports, with the answers of the resolved ones.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraBackend.myIssues
   */
  myIssues(limit: number, signal?: StoreSignal): Promise<Uint8Array>;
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

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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
 * nowhere else; the transport does not carry it across a redirect to another origin.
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

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.init */
  constructor(base: string, token: string | undefined, transport: StoreTransport) {
    this.base = base;
    this.token = token === "" ? undefined : token;
    this.transport = transport;
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.listModules */
  listModules(signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", "modules", { signal });
  }

  /**
   * The create's body is the image, always.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.openImage
   * @upstream-differs without the catalogue's origin, which comes with `ghidra_create` by node
   * (stage 10j)
   */
  openImage(
    image: Uint8Array,
    name: string,
    document: string | undefined,
    node: string | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    const query: Record<string, string> = { name };
    if (document !== undefined) query.document = document;
    if (node !== undefined) query.node = node;
    return this.call("POST", "modules", { query, body: image, timeout: 1800, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.keepsCatalog */
  get keepsCatalog(): boolean {
    return true;
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.catalog */
  catalog(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("POST", "catalog", { body: arguments_, signal });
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
    return this.call("GET", `modules/${module.hex}/${call}`, { query, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.writeCall */
  writeCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.call("POST", `modules/${module.hex}/write/${call}`, { body, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.previewCall */
  previewCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.call("POST", `modules/${module.hex}/preview/${call}`, { body, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.forgetModule */
  forgetModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("DELETE", `modules/${module.hex}`, { signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.typeUses */
  typeUses(name: string, limit: number, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", "type-uses", { query: { name, limit: String(limit) }, signal });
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
   * A publish's body: the reasons for the entries it adds to, or nothing.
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

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.myIssues */
  myIssues(limit: number, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", "issues/mine", {
      query: { limit: String(limit) },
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
    return this.call("GET", "kit", { timeout: 20, signal });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.kitFile */
  kitFile(path: string, signal?: StoreSignal): Promise<Uint8Array> {
    return this.call("GET", `kit/${path}`, { timeout: 20, signal });
  }

  /**
   * One request to the role, and its answer's body; a refusal thrown as the server words it, with
   * the rights it names and its code. A call is sent once: none is repeated after a broken
   * connection or a timeout, and one that may have changed something says whether it was sent
   * and, if it was, that its outcome is not known. No redirect is followed. The server's words
   * reach the caller as text, never read as anything else.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraBackend.swift#GhidraRemote.call
   * @upstream-differs the address in a failure's words has no user and password
   * (`withoutCredentials`), nor the token (`withoutSecret`); a call that changes something and got
   * no answer says its outcome is not known (`OUTCOME_UNKNOWN`), or that it was not sent
   * (`NOT_SENT`); a call the client stops, or its caller withdraws, says so; a redirect is a
   * refusal (`REDIRECTED`); an answer is bounded (`GHIDRA_ANSWER_BYTES`); a path holding `.` or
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
    } = {}
  ): Promise<Uint8Array> {
    const signal = options.signal;
    const changes = method !== "GET";
    const ended = (words: string): string => (words.endsWith(".") ? words : `${words}.`);
    const unknown = (words: string): string =>
      changes ? `${ended(words)} ${OUTCOME_UNKNOWN}` : words;
    const said = (text: string): string => withoutSecret(withoutCredentials(text), this.token);
    /** The call ended by the client or its caller after it may have gone out. */
    const withdrawn = (reason: unknown): unknown => {
      if (reason instanceof GhidraCallStopped) {
        return new GhidraHostError("owner", unknown(reason.message));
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
      response = await this.transport({
        method,
        url,
        headers,
        body,
        timeout: options.timeout ?? 600,
        signal,
        maxBytes: GHIDRA_ANSWER_BYTES,
      });
    } catch (error) {
      if (wasNotSent(error)) {
        if (aborted(signal)) throw stoppedBeforeSending(cancellation(signal), changes);
        const words = `the analysis server cannot be reached: ${said(errorText(error))}`;
        throw new GhidraHostError("owner", changes ? `${ended(words)} ${NOT_SENT}` : words);
      }
      if (aborted(signal)) throw withdrawn(cancellation(signal));
      throw new GhidraHostError(
        "owner",
        unknown(`the analysis server cannot be reached: ${said(errorText(error))}`)
      );
    }
    const status = response.status;
    if (status >= 300 && status < 400) {
      const target =
        response.redirect === undefined ? undefined : redirectTarget(url, response.redirect);
      throw new GhidraHostError(
        "refused",
        target === undefined ? REDIRECTED : `${REDIRECTED} It points to ${said(target)}.`,
        { status }
      );
    }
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
        unknown(`the analysis server cannot be reached: ${said(errorText(error))}`)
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
      typeof failure?.error === "string" ? said(bounded(failure.error)) : statusText(status);
    const rights = Array.isArray(failure?.rights)
      ? failure.rights.filter((right): right is string => typeof right === "string")
      : [];
    const code = typeof failure?.code === "string" ? failure.code : undefined;
    throw new GhidraHostError("refused", message, { status, rights, code });
  }
}

/**
 * The `byteripper-server` Settings ▸ Code Analysis names, at the moment of each call: a change of
 * the setting needs no restart, and ends the calls that wait on the server it named before.
 *
 * @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend
 * @upstream-differs in the shell's main process, over the one location the shell holds; the
 * calls under way end when the server or its token changes (`stopCalls`)
 */
export class CurrentGhidraBackend implements GhidraBackend {
  private readonly server: () => Promise<
    { readonly url: string; readonly token: string } | undefined
  >;
  private readonly transport: StoreTransport;
  /** The calls waiting now, each by the signal that ends it. */
  private readonly waiting = new Set<CallSignal>();

  constructor(
    server: () => Promise<{ readonly url: string; readonly token: string } | undefined>,
    transport: StoreTransport
  ) {
    this.server = server;
    this.transport = transport;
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
          "enter the server's address and token in Settings ▸ Code Analysis."
      );
    }
    return new GhidraRemote(server.url, server.token, this.transport);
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
    this.waiting.add(linked);
    try {
      const backend = await CurrentGhidraBackend.unlessEnded(this.resolve(), linked, changes);
      return await call(backend, linked);
    } finally {
      linked.release();
      this.waiting.delete(linked);
    }
  }

  get keepsCatalog(): boolean {
    return true;
  }

  listModules(signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.listModules(linked), false);
  }

  openImage(
    image: Uint8Array,
    name: string,
    document: string | undefined,
    node: string | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) =>
      backend.openImage(image, name, document, node, linked)
    );
  }

  catalog(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.catalog(arguments_, linked));
  }

  catalogLink(arguments_: Uint8Array, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.catalogLink(arguments_, linked));
  }

  openModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.openModule(module, linked), false);
  }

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

  writeCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.writeCall(module, call, body, linked));
  }

  previewCall(
    module: SHA256Digest,
    call: string,
    body: Uint8Array,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.previewCall(module, call, body, linked));
  }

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

  publishPreview(
    module: SHA256Digest,
    entryReasons: Readonly<Record<string, string>>,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) =>
      backend.publishPreview(module, entryReasons, linked)
    );
  }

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

  forgetModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.forgetModule(module, linked));
  }

  typeUses(name: string, limit: number, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.typeUses(name, limit, linked), false);
  }

  takeModule(module: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.takeModule(module, linked));
  }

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

  myIssues(limit: number, signal?: StoreSignal): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.myIssues(limit, linked), false);
  }

  confirmIssue(
    id: string,
    works: boolean,
    note: string | undefined,
    signal?: StoreSignal
  ): Promise<Uint8Array> {
    return this.run(signal, (backend, linked) => backend.confirmIssue(id, works, note, linked));
  }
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
