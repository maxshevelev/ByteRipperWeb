import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { HeartbeatWatch } from "@/core/codeAnalysis/heartbeatWatch";
import type { SHA256Digest } from "@/core/codeAnalysis/models";
import {
  RemoteStore,
  RemoteStoreFailure,
  type StoreSignal,
  type StoreTransport,
} from "@/core/codeAnalysis/remoteStore";
import { lastPathComponent, type StoreFiles } from "@/core/codeAnalysis/storeFiles";
import { StoreMirror } from "@/core/codeAnalysis/storeMirror";
import { L } from "@/core/localization/localization";

/**
 * Where the analyses are kept: nowhere, or on a server.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.Mode
 * @upstream-differs "off" where upstream has `thisMac`: the shell keeps no store of its own, so
 * without a server there are no analyses (Design/CODE_ANALYSIS_CLIENT.md, "off or a server")
 */
export type CodeAnalysisMode = "off" | "server";

/**
 * The connection's state.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.State
 * @upstream-differs "off" where upstream has `local`: no server is chosen, and nothing is read
 */
export type CodeAnalysisState =
  /** No server is chosen: there are no analyses to read. */
  | { readonly kind: "off" }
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
 * The choice of where the analyses are kept, as the shell keeps it in its settings.
 *
 * @web-only upstream reads and writes `AppDefaults` under the keys `CodeAnalysisLocation`,
 * `CodeAnalysisServer` and `CodeAnalysisServerStore`; the shell's settings are its own, so they are
 * injected
 */
export interface CodeAnalysisSettings {
  /** The stored mode; "off" when nothing is stored. */
  mode(): CodeAnalysisMode;
  /** The server, `http://host:port`, as the person typed it; empty when none. */
  serverAddress(): string;
  /** The served store this machine last copied; undefined before the first connection. */
  storeID(): string | undefined;
  /** Keeps a choice. */
  setChoice(mode: CodeAnalysisMode, serverAddress: string): void;
  /** Keeps the served store just connected to. */
  setStoreID(storeID: string): void;
}

/**
 * Where the token is kept: through `safeStorage` in the shell, in memory in tests.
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
 * Where the app reads its code analyses from: a `byteripper-server` in the person's network, read
 * through a mirror on this machine, or nowhere.
 *
 * Everything that reads the store reads `root`; this points it at the mirror and keeps the mirror
 * current by following the server's change feed. The mirror is readable while the server is out
 * of reach — what it fetched stays — so a lost connection costs the new analyses, never the ones
 * already seen.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation
 * @upstream-differs runs in the shell's main process, one for the whole app, with the platform
 * injected; there is no store of this machine's own, so the mode "this Mac" is "off". `apply` and
 * `choose` are asynchronous, the token being read through a promise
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
  private currentState: CodeAnalysisState = { kind: "off" };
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
  /** Counts the choices applied: an `apply` that awaited the token gives way to a later one. */
  private generation = 0;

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
   * The root of the store everything reads: the mirror of the served store; undefined while no
   * server is chosen, or before a mirror is known.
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

  /** @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.mode */
  get mode(): CodeAnalysisMode {
    return this.settings.mode() === "server" ? "server" : "off";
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
   * Applies the stored choice; at launch, and after the settings change it.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.apply
   * @upstream-differs the shell runs on Windows and Linux too; upstream's words name the Mac (the
   * owner's decision, 2026-12-18)
   */
  async apply(): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    this.following?.cancel();
    this.following = undefined;
    this.stopWatchingTheConnection();
    this.currentRemote = undefined;
    this.currentMirror = undefined;
    const base = CodeAnalysisLocation.serverURL(this.serverAddress);
    if (this.mode !== "server" || base === undefined) {
      this.setState({ kind: "off" });
      this.setRoot(undefined);
      return;
    }
    const token = await this.readToken().catch(() => undefined);
    if (generation !== this.generation) return;
    const remote = new RemoteStore(base, token, this.transport);
    const mirror = new StoreMirror(remote, this.files, this.mirrorsRoot);
    this.currentRemote = remote;
    this.currentMirror = mirror;
    this.setState({ kind: "connecting" });
    // The mirror of the store this machine last copied is read at once, so the badges do not wait
    // on the network — or on a server that is off. It is registered first: a panel restored at
    // launch reads it before the connection, and must find a mirror.
    const storeID = this.settings.storeID();
    if (storeID !== undefined) {
      try {
        this.setRoot(mirror.register(storeID));
      } catch {
        // A stored name that is not a store's: nothing to read until the server names one.
      }
    }
    // Every address asks for a token, loopback included: without one there is nothing to try,
    // and "the server does not accept the token" would send the reader looking for a wrong one.
    if (token === undefined || token === "") {
      this.setReasoned("refused", () =>
        L(
          "This PC keeps no token for the server: enter the one made on the server by byteripper-server token add."
        )
      );
      return;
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
   * Stays on the heartbeat, connecting again whenever it ends. A refusal — a server from before
   * the heartbeat — is asked again only now and then: that server may be updated.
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
          this.heartbeatWatch.serverHasNoHeartbeat();
          this.checkHeartbeat(this.clock.now());
          await this.sleep(60, signal);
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
   * Choose where the analyses are kept, and keep the choice.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.choose
   */
  async choose(mode: CodeAnalysisMode, server: string, token?: string): Promise<void> {
    if (mode === "server") {
      if (CodeAnalysisLocation.serverURL(server) === undefined) {
        throw new RemoteStoreFailure({
          kind: "unexpected",
          text: L("The server's address is not of the form http://host:port."),
        });
      }
      if (token !== undefined && token !== "") await this.writeToken(token);
    }
    this.settings.setChoice(mode, trimWhitespace(server));
    await this.apply();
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
        }
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof RemoteStoreFailure)) {
          this.log?.(`the mirror could not be kept: ${errorText(error)}`);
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
   */
  static stateFor(error: unknown): CodeAnalysisState {
    if (
      error instanceof RemoteStoreFailure &&
      error.reason.kind === "refused" &&
      (error.reason.status === 401 || error.reason.status === 403)
    ) {
      return { kind: "refused", reason: CodeAnalysisLocation.describe(error) };
    }
    return { kind: "unreachable", reason: CodeAnalysisLocation.describe(error) };
  }

  /**
   * What the dump bar says about a revision that was asked for and did not come. Undefined for a
   * connection that failed: the server indicator shows that, and no answer came to report.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.revisionProblem
   * @upstream-differs no `onServer`: the shell keeps no analysis store of its own — a server, or no
   * analyses at all (the owner's decision, 2026-12-18) — so the code always comes from a server,
   * and the words for a store on this machine are not here
   */
  static revisionProblem(revision: number, error: unknown): string | undefined {
    const name = String(revision);
    const remote = error instanceof RemoteStoreFailure ? error.reason : undefined;
    const missing = error instanceof CodeAnalysisError && error.reason.kind === "objectMissing";
    if (remote?.kind === "unreachable") return undefined;
    if ((remote?.kind === "refused" && remote.status === 404) || missing) {
      return L("The server does not hold the code of revision r%1$@.", name);
    }
    if (remote?.kind === "refused") {
      return L("The server refused the code of revision r%1$@: %2$@", name, remote.message);
    }
    return L("The code of revision r%1$@ on the server is damaged.", name);
  }

  /**
   * The same about an analysis chosen in the panel's header.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.analysisProblem
   * @upstream-differs no `onServer`, as `revisionProblem` has none: the shell keeps no analysis
   * store of its own (the owner's decision, 2026-12-18)
   */
  static analysisProblem(error: unknown): string | undefined {
    const remote = error instanceof RemoteStoreFailure ? error.reason : undefined;
    const missing = error instanceof CodeAnalysisError && error.reason.kind === "objectMissing";
    if (remote?.kind === "unreachable") return undefined;
    if ((remote?.kind === "refused" && remote.status === 404) || missing) {
      return L("The server does not hold the code of this analysis.");
    }
    if (remote?.kind === "refused") {
      return L("The server refused the code of this analysis: %1$@", remote.message);
    }
    return L("The code of this analysis on the server is damaged.");
  }

  /**
   * Why the server did not serve this machine, in the words of the settings.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.describe
   * @upstream-differs a failure of the disk the mirror lies on, which upstream describes in the
   * error's own words, is said in general words: those words name the mirror's folder, and every
   * page is told the reason. The whole text goes to the log. The store's other refusals (a name
   * it will not use, a damaged object) name no file and are told as they are
   */
  static describe(error: unknown): string {
    if (error instanceof CodeAnalysisError && error.reason.kind !== "io") {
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
   * The token kept, trimmed; undefined when none is.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.readToken
   */
  async readToken(): Promise<string | undefined> {
    return (await this.token.read())?.trim();
  }

  /**
   * Keeps the token, trimmed.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.writeToken
   * @upstream-differs through the injected store, which keeps it encrypted, where upstream
   * writes a file of mode 0600 with a line end
   */
  async writeToken(token: string): Promise<void> {
    await this.token.write(token.trim());
  }
}
