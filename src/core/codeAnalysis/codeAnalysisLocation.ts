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
  /** The mirror follows the server. */
  | { readonly kind: "connected"; readonly store: string }
  /**
   * The server answered and will not serve this machine's token: it does not know it, or the
   * token lacks a right. The reason names which.
   */
  | { readonly kind: "refused"; readonly reason: string }
  /** The server is out of reach; the mirror is read as it is. */
  | { readonly kind: "unreachable"; readonly reason: string };

/**
 * The server's address and the store last copied, as the shell keeps them in its settings.
 *
 * @web-only upstream reads and writes `AppDefaults` under the keys `CodeAnalysisServer` and
 * `CodeAnalysisServerStore`; the shell's settings are its own, so they are injected
 */
export interface CodeAnalysisSettings {
  /** The server, `http://host:port`, as the person typed it; empty when none. */
  serverAddress(): string;
  /** The served store this machine last copied; undefined before the first connection. */
  storeID(): string | undefined;
  /** Keeps the server's address. */
  setServerAddress(serverAddress: string): void;
  /** Keeps the served store just connected to. */
  setStoreID(storeID: string): void;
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
  /** The disk the mirrors are kept on. */
  readonly files: StoreFiles;
  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.mirrorsRoot */
  readonly mirrorsRoot: string;
  readonly transport: StoreTransport;
  readonly clock: CodeAnalysisClock;
  readonly network?: CodeAnalysisNetwork | undefined;
  /**
   * Where the whole text of a failure goes that a page is told only in general words: the
   * main process's log.
   *
   * @web-only upstream shows the error's own words; here they can name the mirror's folder,
   * which no page is told
   */
  readonly log?: ((text: string) => void) | undefined;
}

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
  private listening: Cancellation | undefined;
  private heartbeatWatch = new HeartbeatWatch();
  private stopHeartbeatTimer: (() => void) | undefined;
  private stopNetworkWatch: (() => void) | undefined;
  private hasNetwork = true;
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
    this.mirrorsRoot = options.mirrorsRoot;
    this.files = new WatchedFiles(options.files, options.mirrorsRoot);
    this.transport = options.transport;
    this.clock = options.clock;
    this.network = options.network;
    this.log = options.log;
    // Until `apply` has read the token: with a server named, not that none is.
    this.currentAccess =
      CodeAnalysisLocation.serverURL(this.settings.serverAddress()) === undefined
        ? { kind: "local" }
        : { kind: "unknown" };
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
    this.tell((listener) => listener.stateChanged?.());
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

  /**
   * The server this machine connects to and its token; undefined without either.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.server
   * @upstream-differs asynchronous, the token being read through a promise
   */
  async server(): Promise<{ readonly url: string; readonly token: string } | undefined> {
    return this.serially(() => this.currentServer());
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
    const url = CodeAnalysisLocation.serverURL(this.serverAddress);
    if (url === undefined) return undefined;
    const token = await this.readToken().catch(() => undefined);
    return token === undefined || token === "" ? undefined : { url, token };
  }

  /**
   * The server, `http://host:port`, as the person typed it.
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
    const lastStore = this.settings.storeID();
    const server = await this.currentServer();
    if (generation === this.generation) this.restoreAccess(server);
    return { generation, lastStore, server };
  }

  /** The second half of `apply`. */
  private async applied({ generation, lastStore, server }: Applying): Promise<void> {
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
      this.setState({ kind: "local" });
      return;
    }
    const remote = new RemoteStore(server.url, server.token, this.transport);
    const mirror = new StoreMirror(remote, this.files, this.mirrorsRoot, (word) =>
      this.told(word, generation, server)
    );
    this.currentRemote = remote;
    this.currentMirror = mirror;
    this.setState({ kind: "connecting" });
    // The mirror of the store this machine last copied is read at once, so the badges do not wait
    // on the network — or on a server that is off. It is registered first: a panel restored at
    // launch reads it before the connection, and must find a mirror.
    if (lastStore !== undefined) {
      try {
        this.setRoot(mirror.register(lastStore));
      } catch {
        // A stored name that is not a store's: nothing to read until the server names one.
      }
    }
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
  }

  // MARK: - The connection

  private startFollowing(mirror: StoreMirror): void {
    const signal = new Cancellation();
    this.following = signal;
    void this.follow(mirror, signal);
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
   */
  private async listen(remote: RemoteStore, signal: Cancellation): Promise<void> {
    while (!signal.aborted) {
      try {
        await remote.listenToHeartbeat(() => {
          if (!signal.aborted) this.heartbeatHeard();
        }, signal);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof RemoteStoreFailure && error.reason.kind === "refused") {
          const status = error.reason.status;
          if (status === 404) {
            this.heartbeatWatch.serverHasNoHeartbeat();
            this.checkHeartbeat(this.clock.now());
          }
          await this.sleep(status === 429 || status === 503 ? 5 : 60, signal);
          continue;
        }
      }
      await this.sleep(2, signal);
    }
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
   * Connects to `server` with `token`, or with the one already kept. The address and the token
   * change as one, after every call that waits on the pair of before was told
   * (`serverChanging`); an address or a token refused changes nothing.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.connect
   * @upstream-differs refuses an address that holds a user and a password, or a port that is no
   * number, which the platform's `fetch` refuses to send to, and a token a request's header cannot
   * carry; the change is one step of the changes of the server (`serially`)
   */
  async connect(server: string, token?: string): Promise<void> {
    const applying = await this.serially(async () => {
      if (
        CodeAnalysisLocation.serverURL(server) === undefined ||
        !CodeAnalysisLocation.isSendableAddress(server)
      ) {
        throw new RemoteStoreFailure({
          kind: "unexpected",
          text: L("The server's address is not of the form http://host:port."),
        });
      }
      const given = token === undefined || token.trim() === "" ? undefined : token.trim();
      if (given !== undefined && !CodeAnalysisLocation.isSendableToken(given)) {
        throw new RemoteStoreFailure({
          kind: "unexpected",
          text: L("The token holds characters a request cannot carry."),
        });
      }
      const address = trimWhitespace(server);
      // The token the settings' server has — or, none, the one kept for the address typed: what a
      // crash between the two writes left kept is the token of the server it was given for.
      const kept =
        (await this.readToken().catch(() => undefined)) ??
        (await this.readToken(address).catch(() => undefined));
      if (given === undefined && (kept === undefined || kept === "")) {
        throw new RemoteStoreFailure({ kind: "unexpected", text: L("Enter the server's token.") });
      }
      if (address !== this.serverAddress || (given !== undefined && given !== kept)) {
        this.tell((listener) => listener.serverChanging?.());
      }
      // The token is kept with the address it is now for, before the address: a crash between
      // the two leaves a token no longer the server's of the settings, which is then sent nowhere.
      const keeping = given ?? kept;
      if (keeping !== undefined) await this.writeToken(keeping, address);
      const sent = await this.readToken(address).catch(() => undefined);
      if (sent === undefined || sent === "") {
        throw new RemoteStoreFailure({ kind: "unexpected", text: L("Enter the server's token.") });
      }
      this.settings.setServerAddress(address);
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
   * folder watch finds by itself; a failure that is not the server's goes whole to the log
   */
  private async follow(mirror: StoreMirror, signal: Cancellation): Promise<void> {
    let pause = 2;
    while (!signal.aborted) {
      try {
        const store = await mirror.connect(signal);
        if (signal.aborted) return;
        const storeID = lastPathComponent(store.root);
        this.settings.setStoreID(storeID);
        this.setRoot(store.root);
        this.heartbeatWatch.connected(this.clock.now());
        this.setState({ kind: "connected", store: storeID });
        this.storeChanged(undefined);
        await mirror.collectGarbage().catch((error: unknown) => {
          this.log?.(`collecting the mirror's garbage failed: ${errorText(error)}`);
        });
        pause = 2;
        while (!signal.aborted) {
          const before = this.files.changes;
          const modules = await mirror.follow(FEED_WAIT, signal);
          if (signal.aborted) return;
          if (modules.length > 0) this.storeChanged(modules);
          // The feed started over, or brought a registry: the copy changed, and no list says what.
          else if (this.files.changes !== before) this.storeChanged(undefined);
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
        const state = CodeAnalysisLocation.stateFor(error);
        if (state.kind === "refused" || state.kind === "unreachable") {
          this.setReasoned(state.kind, () => CodeAnalysisLocation.describe(error));
        } else this.setState(state);
        await this.sleep(pause, signal);
        pause = Math.min(pause * 2, 60);
      }
    }
  }

  /**
   * What the settings say about a failed connection: a token the server refuses is not a server
   * out of reach, and a 403 names the right the token lacks.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.state
   * @upstream-differs a redirect to another origin is a refusal too: the server answered, and
   * not as the server named in Settings — `follow` asks it again after its pause, as after any
   * refusal
   */
  static stateFor(error: unknown): CodeAnalysisState {
    if (
      error instanceof RemoteStoreFailure &&
      error.reason.kind === "refused" &&
      (error.reason.status === 401 ||
        error.reason.status === 403 ||
        isRedirect(error.reason.status))
    ) {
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
   * object) name no file and are told as they are; a redirect to another origin is told with
   * where it points (`REDIRECTED`)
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
          return reason.redirect === undefined
            ? L(
                "The analysis server redirects this call to another address: if that address is your server's, enter it in Settings ▸ Code Analysis."
              )
            : L(
                "The analysis server redirects this call to another address: if that address is your server's, enter it in Settings ▸ Code Analysis. It points to %1$@.",
                reason.redirect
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
   * Whether this machine keeps a token — for whichever address: what **Remove Token…** removes.
   * The one sent is the token kept for the settings' server (`readToken`).
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.hasToken
   * @upstream-differs asynchronous, the token being read through a promise
   */
  async hasToken(): Promise<boolean> {
    const text = await this.token.read().catch(() => undefined);
    if (text === undefined) return false;
    const { token } = CodeAnalysisLocation.keptPair(text);
    if (token !== "") this.secrets.add(token);
    return token !== "";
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
      if (await this.hasToken()) this.tell((listener) => listener.serverChanging?.());
      await this.token.remove();
      return this.applying();
    });
    await this.applied(applying);
  }

  /**
   * The token kept for `address` — the server's of the settings unless told — trimmed; undefined
   * when none is, or when the one kept was given for another address.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.readToken
   * @upstream-differs read with the address it was kept for, and only for that address
   */
  async readToken(address: string = this.serverAddress): Promise<string | undefined> {
    const text = await this.token.read();
    if (text === undefined) return undefined;
    const kept = CodeAnalysisLocation.keptPair(text);
    // The token kept is cut out of every text, the server's or not.
    if (kept.token !== "") this.secrets.add(kept.token);
    if (kept.address !== undefined && kept.address !== trimWhitespace(address)) return undefined;
    return kept.token;
  }

  /**
   * Keeps the token, trimmed, with the address it is given for.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.writeToken
   * @upstream-differs through the injected store, which keeps it encrypted, where upstream
   * writes a file of mode 0600 with a line end; and the address with it (`keptText`)
   */
  async writeToken(token: string, address: string): Promise<void> {
    if (token.trim() !== "") this.secrets.add(token.trim());
    await this.token.write(CodeAnalysisLocation.keptText(trimWhitespace(address), token.trim()));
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
   * address: it is the server's of the settings, as it was.
   *
   * @web-only the reading of `keptText`, the earlier form included
   */
  static keptPair(text: string): { readonly address?: string; readonly token: string } {
    const end = text.indexOf("\n");
    const token = end < 0 ? "" : text.slice(end + 1).trim();
    if (end < 0 || token === "") return { token: text.trim() };
    return { address: text.slice(0, end).trim(), token };
  }
}
