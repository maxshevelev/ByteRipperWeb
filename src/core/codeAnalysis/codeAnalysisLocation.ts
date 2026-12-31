import { type AgentAccess, accessForWord, sameAccess } from "@/core/agent/agentAccess";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { HeartbeatWatch } from "@/core/codeAnalysis/heartbeatWatch";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import {
  isRedirect,
  RemoteStore,
  RemoteStoreFailure,
  type StoreSignal,
  type StoreTransport,
  withoutCredentials,
  withoutSecret,
} from "@/core/codeAnalysis/remoteStore";
import { lastPathComponent, type StoreFiles } from "@/core/codeAnalysis/storeFiles";
import { StoreMirror } from "@/core/codeAnalysis/storeMirror";
import { serverAddressOf, TokenTransport } from "@/core/codeAnalysis/tokenTransport";
import { L } from "@/core/localization/localization";

/**
 * The connection's state.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.State
 */
export type CodeAnalysisState =
  /**
   * No token: the copy on this machine, and no server asked. The shell keeps no store of its own,
   * so on a machine that never had a server there is nothing to read.
   */
  | { readonly kind: "local" }
  /** Reaching the server; the mirror it last copied, if any, is read. */
  | { readonly kind: "connecting" }
  /**
   * The server has taken the token, and the mirror follows it; while `isCopyingList`, the mirror
   * is still being brought up to it.
   */
  | { readonly kind: "connected"; readonly store: string }
  /**
   * The server answered and will not serve this machine's token: it does not know it, or the
   * token lacks a right. The reason names which.
   */
  | { readonly kind: "refused"; readonly reason: string }
  /** The server is out of reach; the mirror is read as it is. */
  | { readonly kind: "unreachable"; readonly reason: string };

/**
 * Which server this machine reads: the one ByteRipper comes with, or one of the person's own.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.Choice
 */
export type CodeAnalysisChoice = "byteripper" | "own";

/**
 * The server ByteRipper comes with: the public entrance (upstream's `Design/SERVER_ACCOUNTS.md` §9).
 * A token is bound to the address it was entered for, so another address here asks everybody for a
 * token anew.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.builtInServer
 */
export const BUILT_IN_SERVER: string | undefined = "https://bserver.taila1bfc9.ts.net";

/**
 * The server's address and the store last copied, as the shell keeps them in its settings.
 *
 * @web-only upstream reads and writes `AppDefaults` under the keys `CodeAnalysisServer` and
 * `CodeAnalysisServerStore`; the shell's settings are its own, so they are injected
 */
export interface CodeAnalysisSettings {
  /** The person's own server, `http://host:port`, as they typed it; empty when none. */
  serverAddress(): string;
  /**
   * The store this machine last copied of the server `choice` names; undefined before the first
   * connection to it. Another server's copy is not shown as this one's.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.storeKey
   */
  storeID(choice: CodeAnalysisChoice): string | undefined;
  /** The person's choice of the server; undefined before one is made. */
  serverChoice(): CodeAnalysisChoice | undefined;
  /** Keeps that choice. */
  setServerChoice(choice: CodeAnalysisChoice): void;
  /** Keeps the server's address. */
  setServerAddress(serverAddress: string): void;
  /** Keeps the served store just connected to, of the server `choice` names. */
  setStoreID(storeID: string, choice: CodeAnalysisChoice): void;
  /** The server's last word on what an agent may be given; undefined when none is kept. */
  agentTools(): KeptAgentTools | undefined;
  /** Keeps that word, or with undefined forgets it. */
  setAgentTools(kept: KeptAgentTools | undefined): void;
}

/**
 * The server's last word on `agentAccess`, for when it is away: whose it is — the server and the
 * token, as a hash alone — and the word, absent where the server is one that does not say.
 *
 * @web-only a record of its own, where upstream keeps a dictionary in the defaults
 */
export interface KeptAgentTools {
  readonly owner: string;
  readonly word?: string | undefined;
}

/**
 * Where the token is kept: through `safeStorage` in the shell, in memory in tests. What is kept is
 * the token with the address it was given for (`CodeAnalysisLocation.keptText`), one value, so that
 * a crash between keeping the token and keeping the address never sends the token to the server
 * of before; a token an earlier build kept alone is still read.
 *
 * @web-only upstream keeps the token in a file beside its store (`Server/token`, mode 0600), the
 * one its command-line tools read too; the shell keeps it encrypted by the system
 * (Design/CODE_ANALYSIS_CLIENT.md)
 */
export interface CodeAnalysisTokenStore {
  /** The token as kept; undefined when there is none. */
  read(): Promise<string | undefined>;
  /** Keeps `token`, replacing the one kept. */
  write(token: string): Promise<void>;
  /** Deletes the token kept; nothing kept is no error. */
  remove(): Promise<void>;
}

/**
 * The time, and a timer: the location's only ways to wait.
 *
 * @web-only upstream reads `Date()` and sleeps through `Task.sleep` and a `Timer`; injected so
 * that tests hold the clock and never wait for real
 */
export interface CodeAnalysisClock {
  now(): Date;
  /** Calls `fire` once, `seconds` from now; the function returned withdraws it. */
  after(seconds: number, fire: () => void): () => void;
}

/**
 * The machine's own network: told at once when it goes or comes back.
 *
 * @web-only upstream runs an `NWPathMonitor`; the shell's main process has its own way to know
 */
export interface CodeAnalysisNetwork {
  /** Calls `changed` with whether the network is satisfied, now and on every change. */
  watch(changed: (satisfied: boolean) => void): () => void;
}

/** What the first half of `apply` read: the choice it made, and the pair it read as one. */
interface Applying {
  readonly generation: number;
  readonly choice: CodeAnalysisChoice;
  /** Why the token kept is not sent, when one is kept and is not. */
  readonly withheld: (() => string) | undefined;
  readonly lastStore: string | undefined;
  readonly server: { readonly url: string; readonly token: string } | undefined;
}

/**
 * What the location tells those who listen.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.didChange
 * @upstream-differs one listener with three calls, where upstream posts `didChange`, and
 * `UEFIToolModule.codeAnalysisRoot` posts `CodeAnalysisPaths.rootDidChange` and a
 * `CodeStoreWatcher` on the mirror's folder says when its analyses may have changed: here the
 * mirror is written by this process alone, so its writes are told rather than watched
 */
export interface CodeAnalysisLocationListener {
  /** The state, or whether the server is doubtful, changed. */
  readonly stateChanged?: () => void;
  /** The root of the store the readers read changed; undefined when there is none. */
  readonly rootChanged?: (root: string | undefined) => void;
  /**
   * The mirror changed: these modules, or anything when undefined — a connection copied it whole,
   * or the feed started over. A hint, as upstream's watcher is: the reader reads its index again.
   */
  readonly storeChanged?: (modules: readonly SHA256Digest[] | undefined) => void;
  /**
   * The server's feed said its catalogue may have changed — a link, a device, a module published —
   * for the Analysis Server tab, which reads the catalogue again at once.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.catalogueMayHaveChanged
   */
  readonly catalogueMayHaveChanged?: () => void;
  /**
   * The feed told of the descriptions' translations, or all was copied again.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.translationsMayHaveChanged
   */
  readonly translationsMayHaveChanged?: () => void;
  /**
   * The server or its token is about to change — another address, a new token, the token removed —
   * before anything is changed: what still waits on the pair of before ends now.
   *
   * @web-only the shell's Ghidra calls, which upstream ends with the task that waits for them
   */
  readonly serverChanging?: () => void;
  /**
   * The server answered 401: it does not take the token at all. A 403 — a right lacking for the
   * store — says nothing of the token's other rights.
   *
   * @web-only the shell's Ghidra calls, which end with it
   */
  readonly tokenRefused?: () => void;
  /**
   * `agentAccess` changed: the tools an agent is given follow it.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.agentAccessDidChange
   */
  readonly agentAccessChanged?: () => void;
}

/**
 * What the location is built on.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.init
 * @upstream-differs no local store and no token file; the platform is injected
 */
export interface CodeAnalysisLocationOptions {
  readonly settings: CodeAnalysisSettings;
  /**
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.tokenFile
   * @upstream-differs a store the shell keeps the token in, not a file
   */
  readonly token: CodeAnalysisTokenStore;
  /**
   * The server ByteRipper comes with, and where its token is kept, beside the other: each choice
   * keeps its own, so going from one to the other and back asks for none again. Left out in a
   * build that has none, and only an address of the person's own is offered then. The address is
   * shown nowhere: the server goes by its name (`serverName`).
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.byteRipperServer
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.byteRipperTokenFile
   */
  readonly byteRipper?:
    | { readonly server: string; readonly token: CodeAnalysisTokenStore }
    | undefined;
  /** The disk the mirrors are kept on. */
  readonly files: StoreFiles;
  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.mirrorsRoot */
  readonly mirrorsRoot: string;
  readonly transport: StoreTransport;
  readonly clock: CodeAnalysisClock;
  readonly network?: CodeAnalysisNetwork | undefined;
  /**
   * This build, for the mirror's tags: another build of the same version is another writer. Left
   * out, no tags are kept for the next run.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.buildMark
   * @upstream-differs given by the shell, which marks its built client by its content: in a
   * packed app a file has no date that stays from one run to the next
   */
  readonly writer?: string | undefined;
  /**
   * Where the whole text of a failure goes that a page is told only in general words: the
   * main process's log.
   *
   * @web-only upstream shows the error's own words; here they can name the mirror's folder,
   * which no page is told
   */
  readonly log?: ((text: string) => void) | undefined;
}

/** A token, and the address it was given for: none where an earlier build kept it alone. */
interface KeptToken {
  readonly address?: string;
  readonly token: string;
}

const refusal = (text: string): RemoteStoreFailure =>
  new RemoteStoreFailure({ kind: "unexpected", text });

/** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.tokenInTheClear */
const tokenInTheClear = (): string =>
  L(
    "Over http:// the token is sent only to a local network's address, to a Tailscale address (100.x.y.z) or to a short name such as bserver, not to a name with a dot. Enter the address with https://, the short name or the IP address, and the token again."
  );

/**
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.tokenIsForAnother
 * @upstream-differs "this PC" for "this Mac" (the owner's decision, 2026-12-18)
 */
const tokenIsForAnother = (): string =>
  L("The token on this PC was given for another address. Enter the token for this server.");

/** A signal the location aborts: what cancels one of its loops and every call it is making. */
class Cancellation implements StoreSignal {
  aborted = false;
  private readonly listeners = new Set<() => void>();

  addEventListener(_type: "abort", listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "abort", listener: () => void): void {
    this.listeners.delete(listener);
  }

  cancel(): void {
    if (this.aborted) return;
    this.aborted = true;
    for (const listener of [...this.listeners]) listener();
    this.listeners.clear();
  }
}

/** The folders of a store a change of its content is written to: not the objects, fetched on read. */
const UNCHANGING = new Set(["objects", "tmp", "indexes"]);

/**
 * The disk, telling the location when the mirror's content is written: the counterpart of the
 * folder watch upstream keeps on a store.
 */
class WatchedFiles implements StoreFiles {
  /** Writes and removals of the mirror's content so far. */
  changes = 0;

  private readonly inner: StoreFiles;
  private readonly mirrorsRoot: string;

  constructor(inner: StoreFiles, mirrorsRoot: string) {
    this.inner = inner;
    this.mirrorsRoot = mirrorsRoot;
  }

  private note(path: string): void {
    const prefix = this.mirrorsRoot.endsWith("/") ? this.mirrorsRoot : `${this.mirrorsRoot}/`;
    if (!path.startsWith(prefix)) return;
    const [, folder] = path.slice(prefix.length).split("/");
    if (folder !== undefined && !UNCHANGING.has(folder)) this.changes += 1;
  }

  read(path: string): Promise<Uint8Array | undefined> {
    return this.inner.read(path);
  }

  async write(path: string, data: Uint8Array): Promise<void> {
    await this.inner.write(path, data);
    this.note(path);
  }

  list(path: string): Promise<string[]> {
    return this.inner.list(path);
  }

  kind(path: string): Promise<"file" | "directory" | undefined> {
    return this.inner.kind(path);
  }

  async remove(path: string): Promise<void> {
    // The mirror removes what the server no longer has without asking whether it was there.
    if ((await this.inner.kind(path)) === undefined) return;
    await this.inner.remove(path);
    this.note(path);
  }

  makeDirectory(path: string): Promise<void> {
    return this.inner.makeDirectory(path);
  }
}

const sameState = (left: CodeAnalysisState, right: CodeAnalysisState): boolean =>
  left.kind === right.kind &&
  (left.kind === "connected"
    ? left.store === (right as typeof left).store
    : left.kind === "refused" || left.kind === "unreachable"
      ? left.reason === (right as typeof left).reason
      : true);

/** The whitespace `CharacterSet.whitespaces` holds: spaces and tabs, not line ends. */
const trimWhitespace = (text: string): string => text.replace(/^[ \t]+|[ \t]+$/gu, "");

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** How long the feed's long poll waits for a change, in seconds. */
const FEED_WAIT = 25;

/** How often in a row the feed's poll may fail while the server is heard, before it is a lost connection. */
const FEED_HICCUPS = 3;

/** A failure of the way to the server, or a server too busy to answer; not its word on anything. */
const isPassing = (error: unknown): boolean =>
  error instanceof RemoteStoreFailure &&
  (error.reason.kind === "unreachable" ||
    (error.reason.kind === "refused" && [429, 502, 503, 504].includes(error.reason.status)));

/** How long to go without another stream after one opened beside a quiet one brought nothing, in seconds. */
const SPARE_PAUSE = { first: 8, longest: 60 };

/** One stream of the server's heartbeat. */
interface HeartbeatStream {
  readonly signal: Cancellation;
  /** When it was last heard, or opened if not heard yet. */
  quietSince: Date;
  /** Whether a beat came of it. */
  heard: boolean;
  /** Its end: refused, cut, or let go. */
  ended: Promise<void>;
}

/**
 * Where the app reads its code analyses: a `byteripper-server`, through a mirror on this machine.
 * There is no mode to choose: with the server's address and a token the app is connected; without
 * a token it shows the copy this machine has. Both are the Code Analysis tab's.
 *
 * Everything that reads the store reads `root`; this points it at the mirror and keeps the mirror
 * current by following the server's change feed. The mirror is readable while the server is out
 * of reach — what it fetched stays — so a lost connection costs the new analyses, never the ones
 * already seen.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation
 * @upstream-differs runs in the shell's main process, one for the whole app, with the platform
 * injected; there is no store of this machine's own, so without a token and without a copy there
 * is nothing to read. `apply`, `connect`, `removeToken`, `server` and `hasToken` are asynchronous,
 * the token being read through a promise
 */
export class CodeAnalysisLocation {
  private readonly settings: CodeAnalysisSettings;
  private readonly token: CodeAnalysisTokenStore;
  private readonly byteRipper: CodeAnalysisLocationOptions["byteRipper"];
  private readonly files: WatchedFiles;
  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.mirrorsRoot */
  readonly mirrorsRoot: string;
  private readonly transport: StoreTransport;
  private readonly clock: CodeAnalysisClock;
  private readonly network: CodeAnalysisNetwork | undefined;
  private readonly log: ((text: string) => void) | undefined;

  private readonly listeners = new Set<CodeAnalysisLocationListener>();
  private currentState: CodeAnalysisState = { kind: "local" };
  /** Says the current state's reason again, in the language now in force. */
  private reasonOf: (() => string) | undefined;
  private currentRoot: string | undefined;
  private doubtful = false;
  private currentRemote: RemoteStore | undefined;
  private currentMirror: StoreMirror | undefined;
  private following: Cancellation | undefined;
  /** The choice whose server is followed. */
  private followingChoice: CodeAnalysisChoice = "own";
  private listening: Cancellation | undefined;
  private heartbeatWatch = new HeartbeatWatch();
  private stopHeartbeatTimer: (() => void) | undefined;
  /** The heartbeat's stream, and the one opened beside it once it went quiet. */
  private stream: HeartbeatStream | undefined;
  private spare: HeartbeatStream | undefined;
  /** No other spare before this moment, and how long after the next one that brings nothing. */
  private noSpareBefore: Date | undefined;
  private sparePause = SPARE_PAUSE.first;
  private stopNetworkWatch: (() => void) | undefined;
  private hasNetwork = true;
  private readonly writer: string | undefined;
  private copyingList = false;
  /** Those waiting for the list's copy to end (`listCopied`). */
  private readonly copyWaiters = new Set<() => void>();
  /**
   * Counts the choices applied: an `apply` that awaited the token gives way to a later one.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.timesApplied
   */
  private generation = 0;
  /**
   * The changes of the server and its token, and the reads of the two, one after another: the
   * address and the token are changed and read as one, so no call takes one of before with one
   * of after.
   */
  private changes: Promise<unknown> = Promise.resolve();
  /** Every token this process has read or kept: cut out of whatever is worded. */
  private readonly secrets = new Set<string>();
  private currentAccess: AgentAccess;

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.init */
  constructor(options: CodeAnalysisLocationOptions) {
    this.settings = options.settings;
    this.token = options.token;
    this.byteRipper = options.byteRipper;
    this.mirrorsRoot = options.mirrorsRoot;
    this.files = new WatchedFiles(options.files, options.mirrorsRoot);
    this.transport = options.transport;
    this.clock = options.clock;
    this.network = options.network;
    this.writer = options.writer;
    this.log = options.log;
    // Until `apply` has read the token: with a server named, not that none is.
    this.currentAccess = this.chosenURL === undefined ? { kind: "local" } : { kind: "unknown" };
  }

  /**
   * Which of the tools of the code an agent is given through the app, by the account on the server
   * (upstream's `Design/SERVER_ACCOUNTS.md` §8).
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.agentAccess
   * @upstream-differs with a server named it is `unknown` until `apply` has read the token, which
   * upstream reads at once
   */
  get agentAccess(): AgentAccess {
    return this.currentAccess;
  }

  private setAccess(access: AgentAccess): void {
    if (sameAccess(access, this.currentAccess)) return;
    this.currentAccess = access;
    this.tell((listener) => listener.agentAccessChanged?.());
  }

  /**
   * Whose the kept word is: the server and the token, as a hash alone.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.accessOwner
   */
  private static accessOwner(server: { readonly url: string; readonly token: string }): string {
    return SHA256Digest.of(`${server.url}\n${server.token}`).hex;
  }

  /**
   * The access before the server has answered: its last word to this token, or none, and another
   * server's or token's word goes.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.restoreAccess
   */
  private restoreAccess(
    server: { readonly url: string; readonly token: string } | undefined
  ): void {
    const kept = this.settings.agentTools();
    if (
      server === undefined ||
      kept === undefined ||
      kept.owner !== CodeAnalysisLocation.accessOwner(server)
    ) {
      this.settings.setAgentTools(undefined);
      this.setAccess({ kind: server === undefined ? "local" : "unknown" });
      return;
    }
    this.setAccess(accessForWord(kept.word));
  }

  /**
   * The server's word, from the mirror that follows it.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.told
   */
  private told(
    word: string | undefined,
    asked: number,
    server: { readonly url: string; readonly token: string }
  ): void {
    // An answer to the server or the token before this one says nothing.
    if (asked !== this.generation) return;
    this.settings.setAgentTools({ owner: CodeAnalysisLocation.accessOwner(server), word });
    this.setAccess(accessForWord(word));
  }

  /**
   * Hears the location's changes until the function returned is called.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.didChange
   */
  subscribe(listener: CodeAnalysisLocationListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private tell(call: (listener: CodeAnalysisLocationListener) => void): void {
    for (const listener of [...this.listeners]) call(listener);
  }

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.state */
  get state(): CodeAnalysisState {
    return this.currentState;
  }

  private setState(state: CodeAnalysisState): void {
    if (state.kind !== "refused" && state.kind !== "unreachable") this.reasonOf = undefined;
    if (sameState(state, this.currentState)) return;
    this.currentState = state;
    if (state.kind !== "connected" && this.copyingList) {
      this.copyingList = false;
      this.endCopyWaits();
    }
    this.tell((listener) => listener.stateChanged?.());
  }

  /**
   * The server is connected, and its list of analyses is being copied: what is read from the
   * mirror may be older than what the server has, or not there yet. Its end is told of by
   * `stateChanged`.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.isCopyingList
   */
  get isCopyingList(): boolean {
    return this.copyingList;
  }

  private setCopyingList(copying: boolean): void {
    if (copying === this.copyingList) return;
    this.copyingList = copying;
    if (!copying) this.endCopyWaits();
    this.tell((listener) => listener.stateChanged?.());
  }

  private endCopyWaits(): void {
    for (const done of [...this.copyWaiters]) done();
  }

  /**
   * Returns when no list is being copied, or the question is let go.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.listCopied
   * @upstream-differs told of the end rather than asking every 50 ms
   */
  async listCopied(signal?: StoreSignal): Promise<void> {
    if (!this.copyingList || signal?.aborted === true) return;
    await new Promise<void>((resolve) => {
      const done = (): void => {
        this.copyWaiters.delete(done);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      this.copyWaiters.add(done);
      signal?.addEventListener("abort", done);
    });
  }

  /** A state with a reason, kept as a way to say it so that another language says it again. */
  private setReasoned(kind: "refused" | "unreachable", reason: () => string): void {
    this.setState({ kind, reason: reason() });
    this.reasonOf = reason;
  }

  /**
   * Says the state's reason again in the language now in force, telling the listeners when the
   * words changed.
   *
   * @web-only upstream's reasons are said in the language the app was launched in; here the main
   * process is told the page's language, which can change while it runs
   */
  relocalize(): void {
    const state = this.currentState;
    const reasonOf = this.reasonOf;
    if ((state.kind !== "refused" && state.kind !== "unreachable") || reasonOf === undefined) {
      return;
    }
    this.setState({ kind: state.kind, reason: reasonOf() });
    this.reasonOf = reasonOf;
  }

  /**
   * The root of the store everything reads: the mirror of the served store, or without a token the
   * copy of the one last read; undefined before a mirror is known.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.root
   * @upstream-differs undefined rather than this machine's own store, which the shell has not
   */
  get root(): string | undefined {
    return this.currentRoot;
  }

  private setRoot(root: string | undefined): void {
    if (root === this.currentRoot) return;
    this.currentRoot = root;
    this.tell((listener) => listener.rootChanged?.(root));
  }

  private storeChanged(modules: readonly SHA256Digest[] | undefined): void {
    this.tell((listener) => listener.storeChanged?.(modules));
  }

  /** Whether this build comes with a server, and the choice is offered. */
  get offersByteRipper(): boolean {
    return this.byteRipper !== undefined;
  }

  /**
   * The person's choice. Before one is made, an address in the settings, one an earlier build kept
   * above all, stays the server; without one it is the ByteRipper server.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.choice
   */
  get choice(): CodeAnalysisChoice {
    if (this.byteRipper === undefined) return "own";
    return this.settings.serverChoice() ?? (this.serverAddress === "" ? "byteripper" : "own");
  }

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.chosenURL */
  private get chosenURL(): string | undefined {
    return this.choice === "byteripper"
      ? this.byteRipper?.server
      : CodeAnalysisLocation.serverURL(this.serverAddress);
  }

  /**
   * What the app calls the server: a person's own by its address.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.serverName
   */
  get serverName(): string {
    return this.choice === "byteripper" ? L("ByteRipper server") : this.serverAddress;
  }

  /**
   * Whether the server gives out modules' own bytes, by its word in `hello`: where it does not, a
   * module's code opens only from a dump that holds it, and nothing offers to open it without one.
   * True until a server says otherwise.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.givesModules
   */
  get givesModules(): boolean {
    return this.currentGivesModules;
  }

  private currentGivesModules = true;

  private setGivesModules(gives: boolean): void {
    if (gives === this.currentGivesModules) return;
    this.currentGivesModules = gives;
    this.tell((listener) => listener.stateChanged?.());
  }

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.kept */
  private kept(choice: CodeAnalysisChoice): CodeAnalysisTokenStore {
    return choice === "byteripper" && this.byteRipper !== undefined
      ? this.byteRipper.token
      : this.token;
  }

  /**
   * The server this machine connects to and its token; undefined without either, where the token
   * was given for another server, and where it would travel in the clear (`TokenTransport`).
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.server
   * @upstream-differs asynchronous, the token being read through a promise
   */
  async server(): Promise<
    { readonly url: string; readonly token: string; readonly hidesAddress?: boolean } | undefined
  > {
    return this.serially(async () => {
      const server = await this.currentServer();
      return server !== undefined && this.choice === "byteripper"
        ? { ...server, hidesAddress: true }
        : server;
    });
  }

  /**
   * Runs `change` after every change and read of the server before it.
   *
   * @web-only the address and the token are kept apart and read asynchronously here
   */
  private serially<T>(change: () => Promise<T>): Promise<T> {
    const next = this.changes.then(change, change);
    this.changes = next.catch(() => undefined);
    return next;
  }

  /** `server`, read inside a change. */
  private async currentServer(): Promise<
    { readonly url: string; readonly token: string } | undefined
  > {
    const url = this.chosenURL;
    if (url === undefined || !TokenTransport.allows(url)) return undefined;
    const pair = await this.keptToken(this.choice);
    return pair === undefined || !CodeAnalysisLocation.isFor(pair, url)
      ? undefined
      : { url, token: pair.token };
  }

  /**
   * The person's own server, `http://host:port`, as they typed it.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.serverAddress
   */
  get serverAddress(): string {
    return this.settings.serverAddress();
  }

  /**
   * The client of the server, while the analyses are kept there.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.remote
   */
  get remote(): RemoteStore | undefined {
    return this.currentRemote;
  }

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.mirror */
  get mirror(): StoreMirror | undefined {
    return this.currentMirror;
  }

  /**
   * The server is connected, and a heartbeat is late or never comes: nothing is known to have
   * failed.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.isServerDoubtful
   */
  get isServerDoubtful(): boolean {
    return this.doubtful;
  }

  private setDoubtful(doubtful: boolean): void {
    if (doubtful === this.doubtful) return;
    this.doubtful = doubtful;
    this.tell((listener) => listener.stateChanged?.());
  }

  /**
   * The server refuses to send a heartbeat, being older than it.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.serverHasNoHeartbeat
   */
  get serverHasNoHeartbeat(): boolean {
    return this.heartbeatWatch.serverHasNone;
  }

  /**
   * Connects, or reads the copy; at launch, and after the tab changes the address or the token.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.apply
   * @upstream-differs without a token and without a copy, no root: the shell keeps no store of its
   * own to fall back on
   */
  async apply(): Promise<void> {
    await this.applied(await this.serially(() => this.applying()));
  }

  /**
   * The first half of `apply`, inside a change: what was followed stops, and the server and its
   * token are read as one. The second half, `applied`, waits on the disk outside the changes.
   */
  private async applying(): Promise<Applying> {
    this.generation += 1;
    const generation = this.generation;
    this.following?.cancel();
    this.following = undefined;
    this.stopWatchingTheConnection();
    this.currentRemote = undefined;
    this.currentMirror = undefined;
    const choice = this.choice;
    const lastStore = this.settings.storeID(choice);
    const url = this.chosenURL;
    // A token an earlier build kept has no address yet: it has been used with this one. The
    // ByteRipper server's always has one, and without it is entered anew.
    if (choice === "own" && url !== undefined) await this.adopt(url).catch(() => undefined);
    const server = await this.currentServer();
    const withheld =
      server !== undefined || url === undefined || (await this.keptToken(choice)) === undefined
        ? undefined
        : TokenTransport.allows(url)
          ? tokenIsForAnother
          : tokenInTheClear;
    if (generation === this.generation) this.restoreAccess(server);
    return { generation, choice, lastStore, server, withheld };
  }

  /** The second half of `apply`. */
  private async applied(applying: Applying): Promise<void> {
    const { generation, choice, lastStore, server, withheld } = applying;
    if (generation !== this.generation) return;
    if (server === undefined) {
      const copy =
        lastStore === undefined
          ? undefined
          : await StoreMirror.copy(lastStore, this.mirrorsRoot, this.files).catch(() => undefined);
      // Registered only now: a later choice may have made the same root a mirror meanwhile.
      if (generation !== this.generation) return;
      if (copy !== undefined) StoreMirror.readAsCopy(copy);
      this.setRoot(copy);
      if (withheld === undefined) this.setState({ kind: "local" });
      else this.setReasoned("refused", withheld);
      this.setGivesModules(true);
      return;
    }
    const remote = new RemoteStore(server.url, server.token, this.transport, this.serverName);
    const mirror = new StoreMirror(
      remote,
      this.files,
      this.mirrorsRoot,
      this.writer,
      (word) => this.told(word, generation, server),
      (word) => {
        if (generation === this.generation) this.setGivesModules(word ?? true);
      }
    );
    this.currentRemote = remote;
    this.currentMirror = mirror;
    this.setState({ kind: "connecting" });
    // After the state of this server is set: its change is told of, and under the last one's it
    // would pass for a connection.
    this.setGivesModules(true);
    // The mirror of the store this machine last copied is read at once, so the badges do not wait
    // on the network — or on a server that is off. It is registered first: a panel restored at
    // launch reads it before the connection, and must find a mirror. With none copied yet nothing is
    // read, not the copy of the server used before: that one would go on asking that server.
    let root: string | undefined;
    try {
      root = lastStore === undefined ? undefined : mirror.register(lastStore);
    } catch {
      // A stored name that is not a store's: nothing to read until the server names one.
    }
    this.setRoot(root);
    this.followingChoice = choice;
    this.startFollowing(mirror);
    this.watchTheConnection(remote);
  }

  /**
   * Stops every loop and timer; the state is left as it was. For the shell's quit and a test's end.
   *
   * @web-only upstream's location lives as long as the app and has nothing to stop
   */
  close(): void {
    this.generation += 1;
    this.following?.cancel();
    this.following = undefined;
    this.stopWatchingTheConnection();
    // Whoever asks after this waits for nothing either.
    this.copyingList = false;
    this.endCopyWaits();
  }

  // MARK: - The connection

  private startFollowing(mirror: StoreMirror): void {
    const signal = new Cancellation();
    this.following = signal;
    void this.follow(mirror, signal, this.followingChoice);
  }

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.watchTheConnection */
  private watchTheConnection(remote: RemoteStore): void {
    this.heartbeatWatch = new HeartbeatWatch();
    this.hasNetwork = true;
    const listening = new Cancellation();
    this.listening = listening;
    void this.listen(remote, listening);
    const tick = (): void => {
      this.stopHeartbeatTimer = this.clock.after(1, () => {
        if (listening.aborted) return;
        this.replaceQuietStream(remote, listening);
        this.checkHeartbeat(this.clock.now());
        tick();
      });
    };
    tick();
    // The machine's own side: known at once, where a heartbeat takes seconds. A tunnel keeps its
    // path satisfied when what is behind it goes, so this does not replace the heartbeat.
    this.stopNetworkWatch = this.network?.watch((satisfied) => {
      if (!listening.aborted) this.networkChanged(satisfied);
    });
  }

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.stopWatchingTheConnection */
  private stopWatchingTheConnection(): void {
    this.listening?.cancel();
    this.listening = undefined;
    this.stream?.signal.cancel();
    this.stream = undefined;
    this.spare?.signal.cancel();
    this.spare = undefined;
    this.noSpareBefore = undefined;
    this.sparePause = SPARE_PAUSE.first;
    this.stopHeartbeatTimer?.();
    this.stopHeartbeatTimer = undefined;
    this.stopNetworkWatch?.();
    this.stopNetworkWatch = undefined;
    this.setDoubtful(false);
  }

  /** Waits `seconds` on the clock, or until `signal` is cancelled. */
  private sleep(seconds: number, signal: Cancellation): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const done = (): void => {
        withdraw();
        signal.removeEventListener("abort", done);
        resolve();
      };
      const withdraw = this.clock.after(seconds, done);
      signal.addEventListener("abort", done);
    });
  }

  /**
   * Stays on the heartbeat, connecting again whenever it ends. A server from before the heartbeat
   * answers 404 and is asked again only now and then: it may be updated. So is one that refuses
   * the token; a busy one sooner.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.listen
   * @upstream-differs a stream gone quiet is replaced by a new one (`replaceQuietStream`), and a relay's
   * 502 or 504 is asked again as soon as a busy server's 503
   */
  private async listen(remote: RemoteStore, signal: Cancellation): Promise<void> {
    while (!signal.aborted) {
      this.stream ??= this.openStream(remote, signal);
      const { stream } = this;
      let failure: unknown;
      try {
        await stream.ended;
      } catch (error) {
        failure = error;
      }
      if (signal.aborted) return;
      // The one beside it was heard, and stands in its place.
      if (this.stream !== stream) continue;
      this.stream = this.spare;
      this.spare = undefined;
      if (this.stream !== undefined) continue;
      if (failure instanceof RemoteStoreFailure && failure.reason.kind === "refused") {
        if (failure.reason.status === 404) {
          this.heartbeatWatch.serverHasNoHeartbeat();
          this.checkHeartbeat(this.clock.now());
        }
        await this.sleep(isPassing(failure) ? 5 : 60, signal);
        continue;
      }
      await this.sleep(2, signal);
    }
  }

  /** @web-only a beat counts whichever of the two streams brings it */
  private openStream(remote: RemoteStore, listening: Cancellation): HeartbeatStream {
    const stream: HeartbeatStream = {
      signal: new Cancellation(),
      quietSince: this.clock.now(),
      heard: false,
      ended: Promise.resolve(),
    };
    stream.ended = remote.listenToHeartbeat(() => {
      if (listening.aborted || stream.signal.aborted) return;
      stream.quietSince = this.clock.now();
      stream.heard = true;
      if (this.spare === stream) {
        const quiet = this.stream;
        this.stream = stream;
        this.spare = undefined;
        this.sparePause = SPARE_PAUSE.first;
        quiet?.signal.cancel();
      } else if (this.spare !== undefined) {
        // Only late: a relay may hold beats back and hand them over together.
        this.dropSpare();
      }
      this.heartbeatHeard();
    }, stream.signal);
    return stream;
  }

  /**
   * Opens a second stream beside one on which a beat is late, and lets the first go once the second
   * is heard: a way through a relay can die without a word, and waiting on it would find the server
   * lost again and again while it answers everything else. The first is kept until then, since a
   * relay that holds beats back would hold back the new stream's too. A second one that brings
   * nothing is let go, the next one tried later each time: the server counts them.
   *
   * @web-only upstream waits on the same stream until its request times out, a minute later
   */
  private replaceQuietStream(remote: RemoteStore, listening: Cancellation): void {
    if (this.stream === undefined) return;
    const now = this.clock.now();
    const quiet = (stream: HeartbeatStream): number =>
      (now.getTime() - stream.quietSince.getTime()) / 1000;
    if (this.spare !== undefined) {
      if (quiet(this.spare) >= HeartbeatWatch.lostAfter) this.dropSpare();
      return;
    }
    if (quiet(this.stream) < HeartbeatWatch.doubtfulAfter) return;
    if (this.noSpareBefore !== undefined && now < this.noSpareBefore) return;
    const spare = this.openStream(remote, listening);
    this.spare = spare;
    const over = (): void => {
      if (this.spare === spare) this.dropSpare();
    };
    spare.ended.then(over, over);
  }

  private dropSpare(): void {
    this.spare?.signal.cancel();
    this.spare = undefined;
    this.noSpareBefore = new Date(this.clock.now().getTime() + this.sparePause * 1000);
    this.sparePause = Math.min(this.sparePause * 2, SPARE_PAUSE.longest);
  }

  /** Whether the server beats now, on a stream that is open. */
  private get isHeard(): boolean {
    const { stream } = this;
    if (stream === undefined || !stream.heard) return false;
    const quiet = (this.clock.now().getTime() - stream.quietSince.getTime()) / 1000;
    return quiet < HeartbeatWatch.doubtfulAfter;
  }

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.heartbeatHeard */
  private heartbeatHeard(): void {
    this.heartbeatWatch.beat(this.clock.now());
    this.setDoubtful(false);
  }

  /**
   * What the time since the last beat says about a server taken to be connected. Each second, and
   * a test's own `now`.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.checkHeartbeat
   */
  checkHeartbeat(now: Date): void {
    if (this.currentState.kind !== "connected") return;
    switch (this.heartbeatWatch.verdict(now)) {
      case "alive":
        this.setDoubtful(false);
        break;
      case "doubtful":
        this.setDoubtful(true);
        break;
      case "lost":
        this.connectionLost(() => L("The server's heartbeat has stopped."));
        break;
    }
  }

  /**
   * The machine gained or lost its network. Regained, the feed connects now rather than at the end
   * of its pause.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.networkChanged
   * @upstream-differs the shell runs on Windows and Linux too; upstream's words name the Mac (the
   * owner's decision, 2026-12-18)
   */
  networkChanged(satisfied: boolean): void {
    if (satisfied === this.hasNetwork) return;
    this.hasNetwork = satisfied;
    if (!satisfied) {
      this.connectionLost(() => L("This PC has no network connection."));
    } else if (this.currentMirror !== undefined) {
      this.following?.cancel();
      this.startFollowing(this.currentMirror);
    }
  }

  /**
   * The feed's long poll would go on waiting on the dead connection, so it starts over; connecting
   * again is what says the server is back.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.connectionLost
   * @upstream-differs the reason is a way to say it, so that another language says it again
   */
  private connectionLost(reason: () => string): void {
    const mirror = this.currentMirror;
    if (mirror === undefined) return;
    this.following?.cancel();
    this.setDoubtful(false);
    this.setReasoned("unreachable", reason);
    this.startFollowing(mirror);
  }

  /**
   * Reads the other server, with the token kept for it. With none, only what this machine has
   * copied from it is shown, and it is not asked.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.choose
   */
  async choose(choice: CodeAnalysisChoice): Promise<void> {
    const applying = await this.serially(async () => {
      if (this.byteRipper === undefined || choice === this.choice) return undefined;
      this.tell((listener) => listener.serverChanging?.());
      this.settings.setServerChoice(choice);
      return this.applying();
    });
    if (applying !== undefined) await this.applied(applying);
  }

  /**
   * Connects to the ByteRipper server with `token`, or with the one kept.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.connectToByteRipper
   */
  async connectToByteRipper(token?: string): Promise<void> {
    const server = this.byteRipper?.server;
    if (server !== undefined) await this.connectTo("byteripper", server, token);
  }

  /**
   * Connects to the person's own `server` with `token`, or with the one already kept for it. The
   * address and the token change as one, after every call that waits on the pair of before was told
   * (`serverChanging`); an address or a token refused changes nothing.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.connect
   * @upstream-differs refuses an address that holds a user and a password, or a port that is no
   * number, which the platform's `fetch` refuses to send to, and a token a request's header cannot
   * carry; the change is one step of the changes of the server (`serially`); a token that could not
   * be kept leaves the earlier one, the file being replaced whole
   */
  async connect(server: string, token?: string): Promise<void> {
    if (
      CodeAnalysisLocation.serverURL(server) === undefined ||
      !CodeAnalysisLocation.isSendableAddress(server)
    ) {
      throw refusal(L("The server's address is not of the form http://host:port."));
    }
    await this.connectTo("own", trimWhitespace(server), token);
  }

  private async connectTo(
    choice: CodeAnalysisChoice,
    url: string,
    token: string | undefined
  ): Promise<void> {
    const applying = await this.serially(async () => {
      if (!TokenTransport.allows(url)) throw refusal(tokenInTheClear());
      const given = token === undefined || token.trim() === "" ? undefined : token.trim();
      if (given !== undefined && !CodeAnalysisLocation.isSendableToken(given)) {
        throw refusal(L("The token holds characters a request cannot carry."));
      }
      const kept = await this.keptToken(choice);
      if (given === undefined) {
        if (kept === undefined) throw refusal(L("Enter the server's token."));
        if (!CodeAnalysisLocation.isFor(kept, url)) throw refusal(tokenIsForAnother());
      }
      if (
        choice !== this.choice ||
        (choice === "own" && url !== this.serverAddress) ||
        (given !== undefined && given !== kept?.token)
      ) {
        this.tell((listener) => listener.serverChanging?.());
      }
      // The token is kept with its address before the address: a crash between the two leaves a
      // token no longer the server's of the settings, which is then sent nowhere.
      if (given !== undefined) await this.writeToken(given, url, choice);
      if ((await this.keptToken(choice)) === undefined) {
        throw refusal(L("Enter the server's token."));
      }
      if (choice === "own") this.settings.setServerAddress(url);
      if (this.byteRipper !== undefined) this.settings.setServerChoice(choice);
      return this.applying();
    });
    await this.applied(applying);
  }

  /**
   * Whether `fetch` sends to the address: no "@" in it — no user and password — and a port that
   * is a number. `serverURL` takes both, as upstream's `URL(string:)` does.
   *
   * @web-only the platform's `fetch` refuses an address with credentials before it sends
   */
  static isSendableAddress(text: string): boolean {
    const trimmed = trimWhitespace(text);
    // A user and a password, or a password with a "/" or "#" in it that ends the authority early:
    // an "@" anywhere is refused, no server's address needs one.
    if (trimmed.includes("@")) return false;
    const match = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/u.exec(trimmed);
    if (match === null) return false;
    const authority = match[1] ?? "";
    const port = authority.startsWith("[")
      ? authority.slice(authority.indexOf("]") + 1)
      : authority.slice(authority.includes(":") ? authority.indexOf(":") : authority.length);
    if (port === "") return true;
    return /^:[0-9]{1,5}$/u.test(port) && Number(port.slice(1)) <= 65535;
  }

  /**
   * Whether a request's header can carry `token` after `Bearer `: tabs, spaces and the visible
   * characters of Latin-1, nothing that ends a line.
   *
   * @web-only the platform's `fetch` refuses such a header, quoting it whole
   */
  static isSendableToken(token: string): boolean {
    for (const character of token) {
      const code = character.codePointAt(0) ?? 0;
      if (code !== 0x09 && (code < 0x20 || code === 0x7f || code > 0xff)) return false;
    }
    return true;
  }

  /**
   * `text` with every token this process has read or kept cut out, and the user and password of
   * every address in it: what is worded never carries them.
   *
   * @web-only
   */
  redact(text: string): string {
    let said = withoutCredentials(text);
    for (const secret of this.secrets) said = withoutSecret(said, secret);
    return said;
  }

  /**
   * Connect, then follow the feed; on a failure wait, longer each time up to a minute, and connect
   * again.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.follow
   * @upstream-differs also tells the listeners what the mirror's copy changed, which upstream's
   * folder watch finds by itself; a failure that is not the server's goes whole to the log; and a
   * poll that fails while the server beats is asked again, the connection not lost for it
   */
  private async follow(
    mirror: StoreMirror,
    signal: Cancellation,
    choice: CodeAnalysisChoice
  ): Promise<void> {
    let pause = 2;
    while (!signal.aborted) {
      try {
        const store = await mirror.connect(signal, (storeID) => this.answered(storeID, signal));
        if (signal.aborted) return;
        const storeID = lastPathComponent(store.root);
        this.settings.setStoreID(storeID, choice);
        this.setRoot(store.root);
        this.setCopyingList(false);
        this.storeChanged(undefined);
        this.tell((listener) => listener.translationsMayHaveChanged?.());
        await mirror.collectGarbage().catch((error: unknown) => {
          this.log?.(`collecting the mirror's garbage failed: ${errorText(error)}`);
        });
        pause = 2;
        let hiccups = 0;
        // Not taken anew for a poll asked again: what the one cut had copied is told of too.
        let before = this.files.changes;
        while (!signal.aborted) {
          let modules: readonly SHA256Digest[];
          try {
            modules = await mirror.follow(FEED_WAIT, signal);
          } catch (error) {
            if (signal.aborted) return;
            // A long poll cut on its way is no lost connection while the server is heard. The mirror
            // stands where it stood, so the next poll brings what this one would have.
            hiccups += 1;
            // Another store served from here on is connected to, not polled.
            const moved = mirror.servedStoreID !== storeID;
            if (moved || hiccups > FEED_HICCUPS || !isPassing(error) || !this.isHeard) throw error;
            await this.sleep(2, signal);
            continue;
          }
          hiccups = 0;
          if (signal.aborted) return;
          if (modules.length > 0) this.storeChanged(modules);
          // The feed started over, or brought a registry: the copy changed, and no list says what.
          else if (this.files.changes !== before) this.storeChanged(undefined);
          before = this.files.changes;
          if (mirror.translationsMayHaveChanged) {
            this.tell((listener) => listener.translationsMayHaveChanged?.());
          }
          if (mirror.catalogueMayHaveChanged) {
            this.tell((listener) => listener.catalogueMayHaveChanged?.());
          }
        }
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof RemoteStoreFailure)) {
          this.log?.(`the mirror could not be kept: ${errorText(error)}`);
        }
        if (RemoteStoreFailure.isRefused(error, 401)) {
          this.tell((listener) => listener.tokenRefused?.());
          // Not away: the token is revoked, or its account disabled. A 403 is a right the token
          // lacks, and says nothing of the level.
          this.settings.setAgentTools(undefined);
          this.setAccess({ kind: "told", tools: "none" });
        }
        const reason = (): string => {
          const state = CodeAnalysisLocation.stateFor(error, choice);
          return state.kind === "refused" || state.kind === "unreachable" ? state.reason : "";
        };
        const { kind } = CodeAnalysisLocation.stateFor(error, choice);
        if (kind === "refused" || kind === "unreachable") this.setReasoned(kind, reason);
        await this.sleep(pause, signal);
        pause = Math.min(pause * 2, 60);
      }
    }
  }

  /**
   * The server has taken the token: connected, from here on, whatever the copying of its list
   * still takes.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.answered
   */
  private answered(storeID: string, signal: Cancellation): void {
    if (signal.aborted) return;
    this.heartbeatWatch.connected(this.clock.now());
    this.setCopyingList(true);
    this.setState({ kind: "connected", store: storeID });
  }

  /**
   * What the settings say about a failed connection: a token the server refuses is not a server
   * out of reach, and a 403 names the right the token lacks.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.state
   */
  static stateFor(error: unknown, choice: CodeAnalysisChoice = "own"): CodeAnalysisState {
    if (
      error instanceof RemoteStoreFailure &&
      error.reason.kind === "refused" &&
      (error.reason.status === 401 ||
        error.reason.status === 403 ||
        isRedirect(error.reason.status))
    ) {
      // The person can enter the right address only for a server of their own.
      if (choice === "byteripper" && isRedirect(error.reason.status)) {
        return {
          kind: "refused",
          reason: L("The server redirects to another address, and the token is not sent there."),
        };
      }
      return { kind: "refused", reason: CodeAnalysisLocation.describe(error) };
    }
    return { kind: "unreachable", reason: CodeAnalysisLocation.describe(error) };
  }

  /**
   * What the dump bar says about a revision that was asked for and did not come. Undefined for a
   * connection that failed: the server indicator shows that, and no answer came to report.
   * `onServer` is whether a server is connected (`remote` is set); without a token the copy on
   * this machine is read, and its words say so.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.revisionProblem
   * @upstream-differs "this PC" for "this Mac" (the owner's decision, 2026-12-18): the store on
   * this machine is the copy of a server's, the shell keeping none of its own
   */
  static revisionProblem(revision: number, error: unknown, onServer: boolean): string | undefined {
    const name = String(revision);
    const remote = error instanceof RemoteStoreFailure ? error.reason : undefined;
    const missing = error instanceof CodeAnalysisError && error.reason.kind === "objectMissing";
    if (remote?.kind === "unreachable") return undefined;
    if ((remote?.kind === "refused" && remote.status === 404) || (missing && onServer)) {
      return L("The server does not hold the code of revision r%1$@.", name);
    }
    if (remote?.kind === "refused") {
      return L("The server refused the code of revision r%1$@: %2$@", name, remote.message);
    }
    if (missing) {
      return L("The analysis store on this PC does not hold the code of revision r%1$@.", name);
    }
    return onServer
      ? L("The code of revision r%1$@ on the server is damaged.", name)
      : L("The code of revision r%1$@ in the analysis store on this PC is damaged.", name);
  }

  /**
   * The same about an analysis chosen in the panel's header.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.analysisProblem
   * @upstream-differs "this PC" for "this Mac" (the owner's decision, 2026-12-18), as
   * `revisionProblem` says it
   */
  static analysisProblem(error: unknown, onServer: boolean): string | undefined {
    const remote = error instanceof RemoteStoreFailure ? error.reason : undefined;
    const missing = error instanceof CodeAnalysisError && error.reason.kind === "objectMissing";
    if (remote?.kind === "unreachable") return undefined;
    if ((remote?.kind === "refused" && remote.status === 404) || (missing && onServer)) {
      return L("The server does not hold the code of this analysis.");
    }
    if (remote?.kind === "refused") {
      return L("The server refused the code of this analysis: %1$@", remote.message);
    }
    if (missing) return L("The analysis store on this PC does not hold the code of this analysis.");
    return onServer
      ? L("The code of this analysis on the server is damaged.")
      : L("The code of this analysis in the analysis store on this PC is damaged.");
  }

  /**
   * Why the server did not serve this machine, in the words of the settings.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.describe
   * @upstream-differs a failure of the disk the mirror lies on, or a file of the store that cannot
   * be read (`storeUnreadable`), which upstream describes in the error's own words, is said in
   * general words: those words name the mirror's folder, and every page is told the reason. The
   * whole text goes to the log. The store's other refusals (a name it will not use, a damaged
   * object) name no file and are told as they are
   */
  static describe(error: unknown): string {
    if (
      error instanceof CodeAnalysisError &&
      error.reason.kind !== "io" &&
      error.reason.kind !== "storeUnreadable"
    ) {
      // The store's refusals name a name, a digest or a version — never a file.
      return L("The analyses could not be copied: %1$@", error.message);
    }
    if (!(error instanceof RemoteStoreFailure)) {
      return L("The copy of the analyses on this PC could not be read or written.");
    }
    const reason = error.reason;
    switch (reason.kind) {
      case "refused":
        if (reason.status === 401) return L("The server does not accept the token.");
        if (isRedirect(reason.status)) {
          return L(
            "The server redirects to another address, and the token is not sent there. Enter the server's own address."
          );
        }
        if (reason.status === 403 && reason.rights.length === 1) {
          return L("The token lacks the %1$@ right.", reason.rights[0] ?? "");
        }
        if (reason.status === 403 && reason.rights.length > 1) {
          return L("The token lacks the rights %1$@.", reason.rights.join(", "));
        }
        return reason.message;
      case "unreachable":
        // The system's own words say which: the name did not resolve, nothing listens there, or
        // the connection timed out.
        return L("The server does not answer: %1$@", reason.text);
      case "unexpected":
        return L("The server is not an analysis server of this version.");
    }
  }

  // MARK: - The address and the token

  /**
   * The server's address, trimmed, when it is an `http` or `https` address with a host; undefined
   * otherwise.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.serverURL
   * @upstream-differs the address as text, read by a pattern: `src/core` has no `URL`, and the
   * client takes its base as text
   */
  static serverURL(text: string): string | undefined {
    const trimmed = trimWhitespace(text);
    // What `URL(string:)` refuses outright: a space or a control character anywhere.
    if (
      /\s/u.test(trimmed) ||
      [...trimmed].some((each) => (each.codePointAt(0) ?? 0) < 0x20 || each === "\u007f")
    ) {
      return undefined;
    }
    const match = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)/u.exec(trimmed);
    if (match === null) return undefined;
    const scheme = (match[1] ?? "").toLowerCase();
    if (scheme !== "http" && scheme !== "https") return undefined;
    const whole = match[2] ?? "";
    const authority = whole.slice(whole.lastIndexOf("@") + 1);
    // A bracketed IPv6 literal is its own host; otherwise the host ends at the port's colon.
    const host = authority.startsWith("[")
      ? authority.slice(1, Math.max(authority.indexOf("]"), 1))
      : authority.replace(/:[^:]*$/u, "");
    return host === "" ? undefined : trimmed;
  }

  /**
   * Whether this machine keeps a token for the server chosen — for whichever address: what
   * **Remove Token…** removes. The one sent is for the server's own (`isFor`).
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.hasToken
   * @upstream-differs asynchronous, the token being read through a promise
   */
  async hasToken(choice: CodeAnalysisChoice = this.choice): Promise<boolean> {
    return (await this.keptToken(choice)) !== undefined;
  }

  /**
   * Whether this machine keeps a token for the ByteRipper server.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.hasByteRipperToken
   */
  async hasByteRipperToken(): Promise<boolean> {
    if (this.byteRipper === undefined) return false;
    const pair = await this.keptToken("byteripper");
    return pair !== undefined && CodeAnalysisLocation.isFor(pair, this.byteRipper.server);
  }

  /**
   * The address the token of the person's own server was given for (`serverAddressOf`), for the tab
   * to tell whether the address typed has one; undefined when none is kept, or none is known.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.hasToken
   * @upstream-differs the address itself, for the page to compare what is typed with
   */
  async tokenAddress(): Promise<string | undefined> {
    const address = (await this.keptToken("own"))?.address;
    return address === undefined ? undefined : serverAddressOf(address);
  }

  /**
   * Deletes the token and leaves the server: what was read from it stays, and so does its address.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.removeToken
   * @upstream-differs through the injected store, which deletes the sealed file, where upstream
   * removes its token file
   */
  async removeToken(): Promise<void> {
    const applying = await this.serially(async () => {
      const choice = this.choice;
      if (await this.hasToken(choice)) this.tell((listener) => listener.serverChanging?.());
      await this.kept(choice).remove();
      return this.applying();
    });
    await this.applied(applying);
  }

  /**
   * The token kept for the server chosen, whatever address it was given for.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.readToken
   */
  async readToken(): Promise<string | undefined> {
    return (await this.keptToken(this.choice))?.token;
  }

  /**
   * What is kept for `choice`: the token and the address it was given for; undefined when there is
   * none, or it cannot be read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/KeptServerToken.swift#KeptServerToken
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/KeptServerToken.swift#KeptServerToken.read
   * @upstream-differs one sealed value holds the two, where upstream keeps two files side by side
   */
  private async keptToken(choice: CodeAnalysisChoice): Promise<KeptToken | undefined> {
    const text = await this.kept(choice)
      .read()
      .catch(() => undefined);
    if (text === undefined) return undefined;
    const pair = CodeAnalysisLocation.keptPair(text);
    if (pair.token === "") return undefined;
    // The token kept is cut out of every text, the server's or not.
    this.secrets.add(pair.token);
    return pair;
  }

  /**
   * Whether the token may be sent to `url`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/KeptServerToken.swift#KeptServerToken.isFor
   */
  private static isFor(kept: KeptToken, url: string): boolean {
    return (
      kept.address !== undefined &&
      serverAddressOf(kept.address) !== undefined &&
      serverAddressOf(kept.address) === serverAddressOf(url)
    );
  }

  /**
   * Gives a token without an address the one the app has been using it with.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/KeptServerToken.swift#KeptServerToken.adopt
   */
  private async adopt(url: string): Promise<void> {
    const kept = await this.keptToken("own");
    if (kept === undefined || kept.address !== undefined) return;
    await this.writeToken(kept.token, url, "own");
  }

  /**
   * Keeps the token, trimmed, with the address it is given for.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/KeptServerToken.swift#KeptServerToken.write
   * @upstream-differs through the injected store, which keeps it encrypted, where upstream
   * writes two files of mode 0600; the two as one value (`keptText`)
   */
  private async writeToken(token: string, url: string, choice: CodeAnalysisChoice): Promise<void> {
    const address = serverAddressOf(url);
    if (address === undefined) throw refusal(`${url}: no address of a server`);
    if (token.trim() !== "") this.secrets.add(token.trim());
    await this.kept(choice).write(CodeAnalysisLocation.keptText(address, token.trim()));
  }

  /**
   * What is kept for a token: the address it was given for, a line end, the token. Neither can
   * hold a line end — an address of the form `http://host:port`, a token a header carries
   * (`isSendableToken`) — so the one value reads back as the two.
   *
   * @web-only a token and its address kept as one, for a crash between two writes (G151)
   */
  static keptText(address: string, token: string): string {
    return `${address}\n${token}`;
  }

  /**
   * `keptText` read back. A token an earlier build kept alone has no line end in it, and no
   * address: `adopt` gives it the settings' server's.
   *
   * @web-only the reading of `keptText`, the earlier form included
   */
  static keptPair(text: string): KeptToken {
    const end = text.indexOf("\n");
    const token = end < 0 ? "" : text.slice(end + 1).trim();
    if (end < 0 || token === "") return { token: text.trim() };
    return { address: text.slice(0, end).trim(), token };
  }
}
