import type { CodeIndexRecord as CodeIndexRecordValue } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { ECRegisterChipSummary, ECRegisterFile } from "@/core/codeAnalysis/ecRegisterRegistry";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { type Read, readArray, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { LibraryHistory, LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import {
  AnalysisManifest,
  AnalysisRef,
  ReviewHistory,
  type SHA256Digest,
  SHA256Digest as SHA256Digests,
} from "@/core/codeAnalysis/models";
import { Gzip, PART_INFLATED_LIMIT } from "@/core/codeAnalysis/partedObject";
import {
  type Changes,
  type Hello,
  ServedModule,
  ServedStoreProtocol,
} from "@/core/codeAnalysis/servedStoreProtocol";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * What a call is cancelled through: an `AbortSignal` is one. A structural type of its own, since
 * `AbortSignal` is a DOM global that `src/core` may not name (D1); the transport links it to
 * whatever it cancels.
 *
 * @web-only upstream cancels through Swift's task cancellation
 */
export interface StoreSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

/**
 * One request to a served store, as the transport sends it.
 *
 * @web-only upstream builds a `URLRequest`
 */
export interface StoreRequest {
  readonly method: string;
  /** The whole address, the store's prefix and the query already in it. */
  readonly url: string;
  /** `Authorization: Bearer …` when the client holds a token, and the tag a list is asked by. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Uint8Array | undefined;
  /**
   * Seconds the transport waits for the next bytes before it gives up and throws — the
   * semantics of `URLRequest.timeoutInterval`, an idle time, not a total: a heartbeat stream
   * lives as long as it keeps beating.
   */
  readonly timeout: number;
  readonly signal?: StoreSignal | undefined;
  /**
   * The largest body the call takes, below the transport's own bound: `bytes()` throws
   * `ANSWER_TOO_LARGE` past it.
   *
   * @web-only the Ghidra role's answers are bounded tighter than the mirror's objects
   */
  readonly maxBytes?: number | undefined;
}

/**
 * The server's answer, its head already read.
 *
 * @web-only upstream reads an `HTTPURLResponse` and its data
 */
export interface StoreResponse {
  readonly status: number;
  /**
   * The whole body. A body larger than the transport takes throws an error named
   * `ANSWER_TOO_LARGE`.
   */
  bytes(): Promise<Uint8Array>;
  /** The body as it arrives: for the heartbeat, which never ends while the server lives. */
  chunks(): AsyncIterable<Uint8Array>;
  /**
   * Where a redirect (3xx) points, as the server's `Location` says it, for a transport that
   * follows none.
   *
   * @web-only the Ghidra role's transport follows no redirect
   */
  readonly redirect?: string | undefined;
  /** The answer's `Retry-After`, as the server says it. */
  readonly retryAfter?: string | undefined;
  /** The answer's `ETag`, as the server says it. */
  readonly etag?: string | undefined;
}

/**
 * The name of the error a transport's `bytes()` throws for a body larger than it takes: the server
 * answered, so the call fails as `unexpected`, not as a server out of reach.
 *
 * @web-only upstream's `URLSession` takes any body
 */
export const ANSWER_TOO_LARGE = "AnswerTooLarge";

/**
 * How the client reaches the network: `fetch` in the shell's main process, a stand-in in tests.
 * It throws when nothing answers — refused, unresolved, timed out, cancelled — and resolves with
 * any answer, a refusal included.
 *
 * @web-only upstream's `URLSession`; injected so that `src/core` reaches no network itself
 */
export type StoreTransport = (request: StoreRequest) => Promise<StoreResponse>;

/**
 * Why a call to the served store failed.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.Failure
 */
export type RemoteStoreFailureCase =
  /** The server could not be reached, or did not answer in time: its address and the system's words for why. */
  | { readonly kind: "unreachable"; readonly text: string }
  /** The server answered with a refusal. `rights` are the rights a 403 names as lacking; empty when it names none. */
  | {
      readonly kind: "refused";
      readonly status: number;
      readonly message: string;
      readonly rights: readonly string[];
      /**
       * Where a redirect to another origin points, without credentials or token; undefined for
       * any other refusal, or a redirect that names nowhere readable.
       *
       * @web-only
       */
      readonly redirect?: string | undefined;
    }
  /** The answer is not what this protocol version expects. */
  | { readonly kind: "unexpected"; readonly text: string };

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.Failure */
export class RemoteStoreFailure extends Error {
  readonly reason: RemoteStoreFailureCase;

  constructor(reason: RemoteStoreFailureCase) {
    super(RemoteStoreFailure.description(reason));
    this.reason = reason;
    this.name = "RemoteStoreFailure";
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.Failure.description */
  static description(reason: RemoteStoreFailureCase): string {
    switch (reason.kind) {
      case "unreachable":
        return `no byteripper-server answers at ${reason.text} — is it running, and listening on that address?`;
      case "refused":
        return reason.message;
      case "unexpected":
        return `the analysis server answered unexpectedly: ${reason.text}`;
    }
  }

  /** Whether `error` is a refusal with this status. */
  static isRefused(error: unknown, status: number): boolean {
    return (
      error instanceof RemoteStoreFailure &&
      error.reason.kind === "refused" &&
      error.reason.status === status
    );
  }
}

declare const setTimeout: (callback: () => void, ms?: number) => unknown;
declare const clearTimeout: (timer: unknown) => void;

/** Whether the call was withdrawn; a function, so that a check does not narrow the next. */
const aborted = (signal: StoreSignal | undefined): signal is StoreSignal =>
  signal?.aborted === true;

/** Thrown by a call whose signal was aborted: the signal's reason when it has one. */
function cancellation(signal: StoreSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error("The call was cancelled.");
  error.name = "AbortError";
  return error;
}

/**
 * What a call does when the server asks it to come back later: a 429 or a 503 that says when. The
 * server sends that only for a call it has not begun, so any call may be repeated.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#ServerPatience
 */
export const ServerPatience = {
  /**
   * A longer wait, in seconds — a day's share is used up — is the person's to hear of.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#ServerPatience.longest
   */
  longest: 60,
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#ServerPatience.tries */
  tries: 3,

  /**
   * Seconds to wait before the call is made again; undefined when the answer stands.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#ServerPatience.pause
   * @upstream-differs one longest wait: no call here holds a thread the heartbeat needs, so
   * upstream's shorter one (`longestBlocking`) has nothing to guard
   */
  pause(response: StoreResponse, tried: number): number | undefined {
    if (tried >= ServerPatience.tries) return undefined;
    if (response.status !== 429 && response.status !== 503) return undefined;
    // `Int(_:)` takes digits alone, with a sign: a date is no number of seconds.
    if (!/^[+-]?\d+$/u.test(response.retryAfter ?? "")) return undefined;
    const seconds = Number(response.retryAfter);
    if (!(seconds >= 0 && seconds <= ServerPatience.longest)) return undefined;
    // Calls refused together do not all come back together.
    return seconds * (1 + Math.random() / 4);
  },

  /**
   * The answer to `request`, asked again while the server says when to come back.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#ServerPatience.data
   * @upstream-differs over the injected transport; a call withdrawn during the wait throws
   * `CallNotBegun`, for the caller to say that nothing was done
   */
  async answer(request: StoreRequest, transport: StoreTransport): Promise<StoreResponse> {
    for (let tried = 1; ; tried++) {
      const response = await transport(request);
      const pause = ServerPatience.pause(response, tried);
      if (pause === undefined) return response;
      // Read to its end, which gives the connection back.
      await response.bytes().catch(() => undefined);
      await waited(pause, request.signal);
    }
  },
};

/**
 * Thrown for a call withdrawn while it waited to be made again: the server had not begun it.
 *
 * @web-only upstream's `Task.sleep` throws its `CancellationError`
 */
export class CallNotBegun extends Error {}

function waited(seconds: number, signal: StoreSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new CallNotBegun());
      return;
    }
    const withdrawn = (): void => {
      clearTimeout(timer);
      reject(new CallNotBegun());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", withdrawn);
      resolve();
    }, seconds * 1000);
    signal?.addEventListener("abort", withdrawn, { once: true });
  });
}

/**
 * `HTTPURLResponse.localizedString(forStatusCode:)`: what a refusal without a body of its own says.
 *
 * @upstream-differs swift-corelibs-foundation's table, copied: the platform's, which upstream
 * calls, is localised by the system and says the same in English
 */
export function statusText(status: number): string {
  const known: Record<number, string> = {
    400: "bad request",
    401: "unauthorized",
    402: "payment required",
    403: "forbidden",
    404: "not found",
    405: "method not allowed",
    406: "unacceptable",
    407: "proxy authentication required",
    408: "request timed out",
    409: "conflict",
    410: "no longer exists",
    411: "length required",
    412: "precondition failed",
    413: "request too large",
    414: "requested URL too long",
    415: "unsupported media type",
    416: "requested range not satisfiable",
    417: "expectation failed",
    422: "unprocessable entity",
    424: "failed dependency",
    500: "internal server error",
    501: "unimplemented",
    502: "bad gateway",
    503: "service unavailable",
    504: "gateway timed out",
    505: "unsupported version",
  };
  const text = known[status];
  if (text !== undefined) return text;
  if (status >= 100 && status < 200) return "informational";
  if (status >= 200 && status < 300) return "success";
  if (status >= 300 && status < 400) return "redirected";
  if (status >= 400 && status < 500) return "client error";
  return "server error";
}

/** A path as `URLComponents.path` keeps it: what a path may not hold, escaped. */
export function escapedPath(path: string): string {
  return encodeURI(path).replaceAll("?", "%3F").replaceAll("#", "%23");
}

/**
 * What a redirect is refused with: the calls go to the address Settings ▸ Code Analysis names,
 * and to no other origin. The Ghidra role refuses any redirect; the mirror's transport follows one
 * within the server's origin, and answers one to another origin as it is. The words do not take
 * the address for the server's: a captive portal redirects too, and it is not to be handed the
 * token.
 *
 * @web-only upstream's `URLSession` follows a redirect
 */
export const REDIRECTED =
  "The analysis server redirects this call to another address: if that address is your server's, enter it in Settings ▸ Code Analysis.";

/**
 * Whether `status` redirects, as `fetch` follows it: 301, 302, 303, 307 and 308. Another 3xx — a
 * 304 from a proxy — is an ordinary refusal.
 *
 * @web-only
 */
export function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * The server's address a redirect names, to be entered in Settings: the target without the path
 * asked after `base` — `/cas/v1/…` or `/ghidra/v1/…` — and without its query, when its path ends
 * with that path; else the target as it is. Undefined when the target cannot be read.
 *
 * @web-only
 * @param from the address asked, `base` and the path after it
 */
export function redirectedServer(base: string, from: string, location: string): string | undefined {
  const target = redirectTarget(from, location);
  if (target === undefined) return undefined;
  const withoutQuery = (address: string): string => {
    const cut = address.search(/[?#]/u);
    return cut < 0 ? address : address.slice(0, cut);
  };
  let root = withoutQuery(base);
  if (root.endsWith("/")) root = root.slice(0, -1);
  const asked = withoutQuery(from);
  const path = asked.startsWith(root) ? asked.slice(root.length) : "";
  const pointed = withoutQuery(target);
  if (path.length > 1 && pointed.endsWith(path)) return pointed.slice(0, -path.length);
  return target;
}

/**
 * Where a redirect points, read against the address it came from; undefined when unreadable.
 *
 * @web-only
 */
export function redirectTarget(from: string, location: string): string | undefined {
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/u.exec(location);
  if (scheme !== null) return location;
  const origin = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*/u.exec(from)?.[0];
  if (origin === undefined) return undefined;
  if (location.startsWith("//")) return `${from.slice(0, from.indexOf(":") + 1)}${location}`;
  if (location.startsWith("/")) return `${origin}${location}`;
  return undefined;
}

/**
 * The first segment of `path` that names a folder rather than a thing — `.` or `..`, written with
 * `%2e` too — which a server or a proxy would read as a step up or a step nowhere; undefined when
 * there is none.
 *
 * @web-only an id an agent gives goes into a path here
 */
export function dotSegment(path: string): string | undefined {
  return path.split("/").find((segment) => /^(?:\.|%2e){1,2}$/iu.test(segment));
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * `text` with the user and password taken out of every address in it (`http://user:pass@host` to
 * `http://host`): what names an address to an agent, a page or the log never carries them. The
 * address `serverURL` takes may hold them, and the system's words for a failure quote it.
 *
 * @web-only upstream words the address as it was typed
 */
export function withoutCredentials(text: string): string {
  if (!text.includes("@")) return text;
  // Piece by piece, a piece running to a space, a quote or an angle bracket: in each, from the
  // first "://" after a scheme up to its last "@" — a password may hold "/" or "#", which end the
  // authority early. What it takes past an address's own end is the price of never leaving a
  // password. Linear: a server's own words of any length pass through it.
  return text
    .split(/([\s"'<>]+)/u)
    .map((piece) => (piece.includes("@") ? pieceWithoutCredentials(piece) : piece))
    .join("");
}

const isSchemeCharacter = (code: number): boolean =>
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x61 && code <= 0x7a) ||
  (code >= 0x30 && code <= 0x39) ||
  code === 0x2b ||
  code === 0x2e ||
  code === 0x2d;
const isLetter = (code: number): boolean =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
const isWordCharacter = (code: number): boolean =>
  isLetter(code) || (code >= 0x30 && code <= 0x39) || code === 0x5f;

/** `withoutCredentials` of one piece with no space, quote or angle bracket in it. */
function pieceWithoutCredentials(piece: string): string {
  const at = piece.lastIndexOf("@");
  for (
    let mark = piece.indexOf("://");
    mark >= 0 && mark < at;
    mark = piece.indexOf("://", mark + 1)
  ) {
    // A scheme before it: a letter at a word's start, then letters, digits, "+", "." or "-".
    let start = mark;
    while (start > 0 && isSchemeCharacter(piece.charCodeAt(start - 1))) start -= 1;
    let scheme = false;
    for (let next = start; next < mark && !scheme; next++) {
      scheme =
        isLetter(piece.charCodeAt(next)) &&
        (next === 0 || !isWordCharacter(piece.charCodeAt(next - 1)));
    }
    if (scheme) return piece.slice(0, mark + 3) + piece.slice(at + 1);
  }
  return piece;
}

/**
 * `text` with `secret` cut out wherever it stands — as it is, as JSON writes it, and each of its
 * lines on its own, so a token a header refused, quoted in the refusal, is never worded.
 *
 * @web-only
 */
export function withoutSecret(text: string, secret: string | undefined): string {
  if (secret === undefined || secret === "") return text;
  // Each form from 4 characters on: a shorter one would be cut out of ordinary words.
  const forms = new Set(
    [secret, JSON.stringify(secret).slice(1, -1)].filter((form) => form.length >= 4)
  );
  let line = "";
  for (const character of `${secret}\n`) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      if (line.length >= 4) forms.add(line);
      line = "";
    } else {
      line += character;
    }
  }
  let said = text;
  for (const form of [...forms].sort((a, b) => b.length - a.length)) {
    said = said.split(form).join("[token]");
  }
  return said;
}

/**
 * The longest line the heartbeat's stream may send. A beat is `data: <a date>`; a line that runs
 * on without an end is not a heartbeat, and holding it would grow without bound.
 *
 * @web-only upstream reads the stream's lines through `URLSession.AsyncBytes.lines`, unbounded;
 * here they are held in the shell's main process, which every window shares
 */
export const HEARTBEAT_LINE_LIMIT = 64 * 1024;

/** A body as upstream's encoder writes it: `JSONEncoder` with `.sortedKeys`. */
const sortedBody = (value: Parameters<typeof swiftJSONString>[0]): Uint8Array =>
  encodeUtf8(swiftJSONString(value, { sortedKeys: true }));

/**
 * The client of a served store (`byteripper-server --cas`, `/cas/v1`).
 *
 * It asks the store's questions, never reads its files: the server runs `ContentStore` on its own
 * directory and is its only writer, so a refusal — an older revision, another project's
 * reading — is the server's `ContentStore` refusing, in the words `byteripper-cas` would use.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore
 * @upstream-differs reads only: the app never writes a store (Design/CODE_ANALYSIS_CLIENT.md), so
 * the write calls are not here. Every call is asynchronous and takes a signal, so the blocking
 * twins upstream keeps for its synchronous store are the same calls
 */
export class RemoteStore {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.base */
  readonly base: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.token */
  private readonly token: string | undefined;
  /**
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.session
   * @upstream-differs an injected transport, not a `URLSession`
   */
  private readonly transport: StoreTransport;

  /**
   * @param base the server, `http://host:port`; the store's prefix is added here.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.init
   */
  constructor(base: string, token: string | undefined, transport: StoreTransport) {
    this.base = base;
    this.token = token === "" ? undefined : token;
    this.transport = transport;
  }

  // MARK: - Calls

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.hello */
  async hello(signal?: StoreSignal): Promise<Hello> {
    const hello = await this.json("GET", "hello", ServedStoreProtocol.hello.decode, { signal });
    if (hello.protocolVersion !== ServedStoreProtocol.version) {
      throw new RemoteStoreFailure({
        kind: "unexpected",
        text: `protocol ${hello.protocolVersion}, not ${ServedStoreProtocol.version}`,
      });
    }
    return hello;
  }

  /**
   * An object's bytes, checked against its name.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.object
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.objectBlocking
   * @upstream-differs one asynchronous call for both: the store's sources are asynchronous here
   */
  async object(digest: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array> {
    const data = await this.call("GET", `objects/${digest.hex}`, { signal });
    if (!SHA256Digests.of(data).equals(digest)) {
      throw new CodeAnalysisError({ kind: "objectCorrupt", text: digest.hex });
    }
    return data;
  }

  /**
   * A cut object's root (`ContentStore.objectRoot`); undefined when the object is not cut, is not
   * there, or the server is older than the call: all three are read whole, or found missing, by
   * `object`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.objectRoot
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.objectRootBlocking
   * @upstream-differs one asynchronous call for both
   */
  async objectRoot(digest: SHA256Digest, signal?: StoreSignal): Promise<Uint8Array | undefined> {
    try {
      return await this.call("GET", `objects/${digest.hex}/root`, { signal });
    } catch (error) {
      if (RemoteStoreFailure.isRefused(error, 404)) return undefined;
      throw error;
    }
  }

  /**
   * Objects as gzip files, each checked against its name, keyed by its hex: as many requests as
   * it takes, and no entry for an object the server does not have. A server older than the call
   * refuses it with 404.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.gzippedObjects
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.gzippedObjectsBlocking
   * @upstream-differs one asynchronous call for both; the files come as a `Map` keyed by hex, as
   * `PartSource.files` takes them
   */
  async gzippedObjects(
    digests: readonly SHA256Digest[],
    signal?: StoreSignal
  ): Promise<Map<string, Uint8Array>> {
    const files = new Map<string, Uint8Array>();
    let start = 0;
    while (start < digests.length) {
      const names = digests.slice(start, start + ServedStoreProtocol.partsLimit);
      start += names.length;
      const answer = await this.call("POST", "objects/parts", {
        body: sortedBody(ServedStoreProtocol.parts.encode({ sha256: names })),
        timeout: 300,
        signal,
      });
      RemoteStore.readFrames(answer, names, files);
    }
    return files;
  }

  /**
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.read
   * @upstream-differs a frame that inflates past `PART_INFLATED_LIMIT` is corrupt: the frames are
   * parts, and the main process that inflates them serves every window
   */
  private static readFrames(
    answer: Uint8Array,
    names: readonly SHA256Digest[],
    files: Map<string, Uint8Array>
  ): void {
    let at = 0;
    for (const name of names) {
      if (answer.length - at < 72 || decodeUtf8(answer.subarray(at, at + 64)) !== name.hex) {
        throw new RemoteStoreFailure({
          kind: "unexpected",
          text: `the answer does not name ${name.hex} where it should`,
        });
      }
      let length = 0n;
      for (let index = at + 64; index < at + 72; index++) {
        length = (length << 8n) | BigInt(answer[index] ?? 0);
      }
      at += 72;
      if (length > BigInt(answer.length - at)) {
        throw new RemoteStoreFailure({
          kind: "unexpected",
          text: `the answer ends inside ${name.hex}`,
        });
      }
      const end = at + Number(length);
      if (length > 0n) {
        const file = answer.slice(at, end);
        const bytes = Gzip.decompress(file, PART_INFLATED_LIMIT);
        if (bytes === undefined || !SHA256Digests.of(bytes).equals(name)) {
          throw new CodeAnalysisError({ kind: "objectCorrupt", text: name.hex });
        }
        files.set(name.hex, file);
      }
      at = end;
    }
    if (at !== answer.length) {
      throw new RemoteStoreFailure({
        kind: "unexpected",
        text: "the answer holds more than was asked",
      });
    }
  }

  /**
   * An artifact's code index record (`ContentStore.codeIndex`), made by the server when it has
   * none; undefined from a server older than the call.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.codeIndexData
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.codeIndexBlocking
   * @upstream-differs one asynchronous call for both
   */
  async codeIndexData(
    artifact: SHA256Digest,
    module: SHA256Digest,
    signal?: StoreSignal
  ): Promise<Uint8Array | undefined> {
    try {
      return await this.call("GET", `objects/${artifact.hex}/index`, {
        query: { module: module.hex },
        timeout: 300,
        signal,
      });
    } catch (error) {
      if (RemoteStoreFailure.isRefused(error, 404)) return undefined;
      throw error;
    }
  }

  /**
   * The same, decoded.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.codeIndex
   */
  async codeIndex(
    artifact: SHA256Digest,
    module: SHA256Digest,
    signal?: StoreSignal
  ): Promise<CodeIndexRecordValue | undefined> {
    const data = await this.codeIndexData(artifact, module, signal);
    if (data === undefined) return undefined;
    return CodeIndexRecord.decode(readJSON(data), "$");
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.hasObject */
  async hasObject(digest: SHA256Digest, signal?: StoreSignal): Promise<boolean> {
    try {
      await this.call("HEAD", `objects/${digest.hex}`, { signal });
      return true;
    } catch (error) {
      if (RemoteStoreFailure.isRefused(error, 404)) return false;
      throw error;
    }
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.modules */
  async modules(signal?: StoreSignal): Promise<readonly ServedModule[]> {
    const answer = await this.json("GET", "analyses", ServedStoreProtocol.modules.decode, {
      signal,
    });
    return answer.modules;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.module */
  async module(module: SHA256Digest, signal?: StoreSignal): Promise<ServedModule> {
    return this.json("GET", `analyses/${module.hex}`, ServedModule.decode, { signal });
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.reviewHistory */
  async reviewHistory(
    module: SHA256Digest,
    signal?: StoreSignal
  ): Promise<ReviewHistory | undefined> {
    try {
      return await this.json("GET", `reviews/${module.hex}`, ReviewHistory.decode, { signal });
    } catch (error) {
      if (RemoteStoreFailure.isRefused(error, 404)) return undefined;
      throw error;
    }
  }

  /**
   * The GUID registry on the server.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.guidRegistry
   */
  async guidRegistry(signal?: StoreSignal): Promise<GuidRegistry> {
    return this.json("GET", "guids", GuidRegistry.decode, { signal });
  }

  /**
   * The chips whose register registry the server holds, with versions and counts.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.registerChips
   */
  async registerChips(signal?: StoreSignal): Promise<ECRegisterChipSummary[]> {
    return this.json("GET", "registers", readArray(ECRegisterChipSummary.decode), { signal });
  }

  /**
   * One chip's register registry on the server.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.registerFile
   */
  async registerFile(chip: string, signal?: StoreSignal): Promise<ECRegisterFile> {
    return this.json("GET", `registers/${chip}`, ECRegisterFile.decode, { signal });
  }

  /**
   * The library registry's index on the server.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.libraryIndex
   */
  async libraryIndex(signal?: StoreSignal): Promise<LibraryIndex> {
    return this.json("GET", "library", LibraryIndex.decode, { signal });
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.libraryHistory */
  async libraryHistory(id: string, signal?: StoreSignal): Promise<LibraryHistory | undefined> {
    try {
      return await this.json("GET", `library/history/${id}`, LibraryHistory.decode, { signal });
    } catch (error) {
      if (RemoteStoreFailure.isRefused(error, 404)) return undefined;
      throw error;
    }
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.conflicts */
  async conflicts(signal?: StoreSignal): Promise<AnalysisManifest[]> {
    return this.json("GET", "conflicts", readArray(AnalysisManifest.decode), { signal });
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.refs */
  async refs(signal?: StoreSignal): Promise<AnalysisRef[]> {
    return this.json("GET", "refs", readArray(AnalysisRef.decode), { signal });
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.verify */
  async verify(signal?: StoreSignal): Promise<readonly string[]> {
    // The server unpacks and hashes every object before it answers.
    const answer = await this.json("GET", "verify", ServedStoreProtocol.problems.decode, {
      timeout: 3600,
      signal,
    });
    return answer.problems;
  }

  /**
   * Waits up to `wait` seconds for a change after `since` in `epoch`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.changes
   */
  async changes(
    since: number,
    epoch: string,
    wait: number,
    signal?: StoreSignal
  ): Promise<Changes> {
    return this.json("GET", "changes", ServedStoreProtocol.changes.decode, {
      query: { since: String(since), epoch, wait: String(wait) },
      timeout: wait + 30,
      signal,
    });
  }

  /**
   * Listens to the server's heartbeat, calling `beat` at each `data:` line, until the connection
   * ends. Throws `refused` with 404 for a server from before it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.listenToHeartbeat
   * @upstream-differs a line longer than `HEARTBEAT_LINE_LIMIT` ends the stream as `unexpected`
   */
  async listenToHeartbeat(beat: () => void | Promise<void>, signal?: StoreSignal): Promise<void> {
    const request = this.request("GET", "heartbeat", {}, undefined, 60, signal);
    try {
      const response = await this.transport(request);
      if (response.status < 200 || response.status >= 300) {
        this.checked(await response.bytes(), response.status, request.url, response.redirect);
        return;
      }
      let pending: number[] = [];
      const line = async (bytes: number[]): Promise<void> => {
        let text = decodeUtf8(Uint8Array.from(bytes));
        if (text.endsWith("\r")) text = text.slice(0, -1);
        if (text.startsWith("data:")) await beat();
      };
      for await (const chunk of response.chunks()) {
        if (aborted(signal)) throw cancellation(signal);
        for (const byte of chunk) {
          if (byte === 0x0a) {
            await line(pending);
            pending = [];
          } else if (pending.length >= HEARTBEAT_LINE_LIMIT) {
            throw new RemoteStoreFailure({
              kind: "unexpected",
              text: `a heartbeat line longer than ${HEARTBEAT_LINE_LIMIT} bytes`,
            });
          } else pending.push(byte);
        }
      }
      if (pending.length > 0) await line(pending);
    } catch (error) {
      if (aborted(signal)) throw cancellation(signal);
      if (error instanceof RemoteStoreFailure) throw error;
      throw this.unreachable(error);
    }
  }

  // MARK: - Transport

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.json */
  private async json<T>(
    method: string,
    path: string,
    read: Read<T>,
    options: CallOptions = {}
  ): Promise<T> {
    const data = await this.call(method, path, options);
    try {
      return read(readJSON(data), "$");
    } catch (error) {
      throw new RemoteStoreFailure({
        kind: "unexpected",
        text: `${method} ${path}: ${errorText(error)}`,
      });
    }
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.call */
  private async call(method: string, path: string, options: CallOptions = {}): Promise<Uint8Array> {
    const { data, status, url, redirect } = await this.answer(method, path, options);
    return this.checked(data, status, url, redirect);
  }

  /**
   * One of the lists the server gives a tag to, unless it is still the one `tag` names: then
   * `value` is undefined. A server older than the tags gives none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.list
   */
  async list<T>(
    path: string,
    read: Read<T>,
    tag: string | undefined,
    signal?: StoreSignal
  ): Promise<{ readonly value: T | undefined; readonly tag: string | undefined }> {
    const answer = await this.answer("GET", path, { signal, tag });
    if (tag !== undefined && answer.status === 304) return { value: undefined, tag };
    const data = this.checked(answer.data, answer.status, answer.url, answer.redirect);
    try {
      return { value: read(readJSON(data), "$"), tag: answer.etag };
    } catch (error) {
      throw new RemoteStoreFailure({
        kind: "unexpected",
        text: `GET ${path}: ${errorText(error)}`,
      });
    }
  }

  /**
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.answer
   * @upstream-differs a body larger than the transport takes is `unexpected`
   */
  private async answer(
    method: string,
    path: string,
    options: CallOptions
  ): Promise<{
    readonly data: Uint8Array;
    readonly status: number;
    readonly url: string;
    readonly redirect: string | undefined;
    readonly etag: string | undefined;
  }> {
    const signal = options.signal;
    if (aborted(signal)) throw cancellation(signal);
    const request = this.request(
      method,
      path,
      options.query ?? {},
      options.body,
      options.timeout ?? 20,
      signal,
      options.tag
    );
    try {
      const response = await ServerPatience.answer(request, this.transport);
      return {
        data: await response.bytes(),
        status: response.status,
        url: request.url,
        redirect: response.redirect,
        etag: response.etag,
      };
    } catch (error) {
      if (aborted(signal)) throw cancellation(signal);
      // The server answered, with more than the client takes: not a server out of reach.
      if (error instanceof Error && error.name === ANSWER_TOO_LARGE) {
        throw new RemoteStoreFailure({
          kind: "unexpected",
          text: `${method} ${path}: ${error.message}`,
        });
      }
      throw this.unreachable(error);
    }
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.request */
  private request(
    method: string,
    path: string,
    query: Readonly<Record<string, string>>,
    body: Uint8Array | undefined,
    timeout: number,
    signal: StoreSignal | undefined,
    tag?: string
  ): StoreRequest {
    const cut = this.base.search(/[?#]/u);
    let base = cut < 0 ? this.base : this.base.slice(0, cut);
    if (base.endsWith("/")) base = base.slice(0, -1);
    const dot = dotSegment(path);
    if (dot !== undefined) {
      throw new RemoteStoreFailure({
        kind: "unexpected",
        text: `"${dot}" cannot be a part of a path the client asks for: ${path}`,
      });
    }
    let url = `${base}${escapedPath(`${ServedStoreProtocol.prefix}/${path}`)}`;
    const names = Object.keys(query).sort();
    if (names.length > 0) {
      url += `?${names.map((name) => `${encodeURIComponent(name)}=${encodeURIComponent(query[name] ?? "")}`).join("&")}`;
    }
    const headers: Record<string, string> = {};
    if (this.token !== undefined) headers.Authorization = `Bearer ${this.token}`;
    if (tag !== undefined) headers["If-None-Match"] = tag;
    return { method, url, headers, body, timeout, signal };
  }

  /**
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.unreachable
   * @upstream-differs the address and the system's words without the address's user and password
   * (`withoutCredentials`) and without the token (`withoutSecret`)
   */
  private unreachable(error: unknown): RemoteStoreFailure {
    return new RemoteStoreFailure({
      kind: "unreachable",
      text: withoutSecret(withoutCredentials(`${this.base}: ${errorText(error)}`), this.token),
    });
  }

  /**
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#RemoteStore.checked
   * @upstream-differs a redirect is a refusal naming where it points (`REDIRECTED`): the
   * transport follows none to another origin
   */
  private checked(
    data: Uint8Array,
    status: number,
    url: string,
    redirect: string | undefined
  ): Uint8Array {
    if (status >= 200 && status < 300) return data;
    if (isRedirect(status)) {
      // Not followed by the transport: to another origin, which is not the server's.
      const named = redirect === undefined ? undefined : redirectedServer(this.base, url, redirect);
      const target =
        named === undefined ? undefined : withoutSecret(withoutCredentials(named), this.token);
      throw new RemoteStoreFailure({
        kind: "refused",
        status,
        message: target === undefined ? REDIRECTED : `${REDIRECTED} It points to ${target}.`,
        rights: [],
        redirect: target,
      });
    }
    let failure: { error: string; rights?: readonly string[] | undefined } | undefined;
    try {
      failure = ServedStoreProtocol.failure.decode(readJSON(data), "$");
    } catch {
      failure = undefined;
    }
    throw new RemoteStoreFailure({
      kind: "refused",
      status,
      message: failure?.error ?? statusText(status),
      rights: failure?.rights ?? [],
    });
  }
}

interface CallOptions {
  readonly query?: Readonly<Record<string, string>>;
  readonly body?: Uint8Array;
  readonly timeout?: number;
  readonly signal?: StoreSignal | undefined;
  /** The tag of the list already held. */
  readonly tag?: string | undefined;
}
