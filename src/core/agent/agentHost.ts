import { type AgentAccess, accessRefusal, accessTools } from "@/core/agent/agentAccess";
import { AgentArguments } from "@/core/agent/agentArguments";
import { AgentConnection } from "@/core/agent/agentConnection";
import type { AgentContent } from "@/core/agent/agentContent";
import {
  type AgentCallRecord,
  type AgentConnectionTag,
  AgentServer,
} from "@/core/agent/agentServer";
import {
  type AgentAnswer,
  type AgentCall,
  AgentCancelled,
  type AgentTool,
  type AgentToolAnnotations,
  AgentToolError,
  type CancelSignal,
  jsonAnswer,
  refuseMalformedValues,
  refuseUnknownArguments,
} from "@/core/agent/agentTool";
import { type AgentToolStats, addToStats } from "@/core/agent/agentToolCatalogue";
import type { Json } from "@/core/agent/json";
import type { AgentServerInfo } from "@/core/agent/mcpProtocol";
import { type AgentClient, agentClient } from "@/core/analytics/analyticsEvent";

// The timers the service keeps time with, which the core's ES2023 lib does not declare: they exist
// in every place it runs — a page, and the shell's main process.
declare const setTimeout: (callback: () => void, ms?: number) => unknown;
declare const clearTimeout: (timer: unknown) => void;
declare const setInterval: (callback: () => void, ms?: number) => unknown;
declare const clearInterval: (timer: unknown) => void;

/**
 * The agent service itself, apart from any page (the owner's decision, 2026-12-09: the service is
 * the app's, and a window or a tab only shows it). It holds the connections an agent's relay
 * makes, answers them through the protocol, and keeps the log, the tools' statistics and whether
 * an agent is at work. It runs where the app's logic runs: the desktop shell's main process
 * (`desktop/agent.cjs`), or a page that is the whole app — a test's.
 *
 * Its tools are handed in. In the shell each one's `run` goes to the window that holds the
 * documents ({@link AgentRouter}); a page that is the whole app hands its own tools.
 *
 * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService
 * @upstream-differs only the service's half: its tools run in the windows of the workspace
 */

/**
 * What a tool call that arrives after the shell's quit has begun is answered: it is not run.
 *
 * @web-only upstream's quit tears the connections at once
 */
export const CLOSING_MESSAGE =
  "ByteRipper is closing: this call was not carried out, and nothing it would have changed was changed.";

/** How many calls the log keeps. @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.logLimit */
export const AGENT_LOG_LIMIT = 500;

/**
 * How long the service stays active after the last running call has ended, in milliseconds.
 *
 * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.activityHold
 */
export const AGENT_ACTIVITY_HOLD = 2000;

/** What the toolbar's mark, the settings and the Agent tab's title say of the service. */
export interface AgentHostStatus {
  /** Whether the endpoint is open. @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.isRunning */
  readonly running: boolean;
  /** Why the endpoint could not be opened. @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.failure */
  readonly failure: string | undefined;
  /** Where the endpoint is, while it is open. */
  readonly endpoint: string | undefined;
  /** @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.connectionCount */
  readonly connections: number;
  /** @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.isActive */
  readonly active: boolean;
}

/** What the Agent tab lists: the calls made, and how each tool has been used. */
export interface AgentHostLog {
  /** The calls made, oldest first, at most {@link AGENT_LOG_LIMIT} of them. */
  readonly log: readonly AgentCallRecord[];
  /** @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.toolStats */
  readonly toolStats: Readonly<Record<string, AgentToolStats>>;
}

/** A tool as the protocol lists it: everything but the code that runs it. */
export interface AgentToolDescriptor {
  readonly name: string;
  readonly title?: string | undefined;
  readonly description: string;
  readonly inputSchema: Json;
  readonly annotations: AgentToolAnnotations;
}

/** What the service answers `initialize` and `tools/list` with, as the app's pages describe it. */
export interface AgentCatalogueOffer {
  readonly info: AgentServerInfo;
  readonly instructions: string;
  readonly tools: readonly AgentToolDescriptor[];
}

/** A tool's description alone, as it crosses to the service. */
export function describeTool(tool: AgentToolDescriptor): AgentToolDescriptor {
  return {
    name: tool.name,
    ...(tool.title === undefined ? {} : { title: tool.title }),
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: { ...tool.annotations },
  };
}

/** The timers the service keeps time with; a test's own. */
export interface AgentClock {
  setTimeout(run: () => void, milliseconds: number): unknown;
  clearTimeout(timer: unknown): void;
}

const SYSTEM_CLOCK: AgentClock = {
  setTimeout: (run, milliseconds) => setTimeout(run, milliseconds),
  clearTimeout: (timer) => clearTimeout(timer),
};

/**
 * The app's answer bound: a page of a list, or a large read, is one answer, where the library's
 * 24 KiB cut it short.
 *
 * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.server
 */
export const APP_ANSWER_BOUND = 96 << 10;

export class AgentHost {
  private server: AgentServer;
  private offered = "";
  private readonly connections = new Map<number, AgentConnection>();
  /** Whether the shell's quit has begun: a connection made now refuses its calls too. */
  private closing = false;
  /**
   * The connections whose client has sent a message. A socket alone is not an agent: Claude
   * Desktop, starting its servers, launches the relay, abandons it a second later for a fresh one,
   * and leaves the first running with its pipes open. That relay connects and never speaks, and
   * counting it showed two agents where there was one.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.clients
   */
  private readonly clients = new Set<number>();
  private statusNow: AgentHostStatus = {
    running: false,
    failure: undefined,
    endpoint: undefined,
    connections: 0,
    active: false,
  };
  private logNow: AgentHostLog = { log: [], toolStats: {} };
  private activityEnd: unknown;
  private readonly callListeners = new Set<(record: AgentCallRecord) => void>();
  /** Finished calls not yet taken for the usage statistics, by tool and client (`usageCalls`). */
  private usageCallsNow = new Map<string, { tool: string; client: AgentClient; calls: number }>();

  /**
   * @param changed told whenever the status or the log has changed, with which
   * @param clock the timers the activity is held with
   */
  private readonly changed: (what: "status" | "log") => void;
  private readonly clock: AgentClock;

  constructor(
    changed: (what: "status" | "log") => void = () => undefined,
    clock: AgentClock = SYSTEM_CLOCK
  ) {
    this.changed = changed;
    this.clock = clock;
    this.server = new AgentServer({
      info: { name: "byteripper", version: "" },
      tools: [],
      limits: { maxAnswerBytes: APP_ANSWER_BOUND },
    });
  }

  /**
   * The server the connections answer through. The same tools offered again change nothing; new
   * ones reach the connections already open too, each of whose clients is told the list changed —
   * a relay attaches as soon as the endpoint listens, which on a first launch, or after an update,
   * is before any window has described the tools. The account's level on the analysis server
   * changing (`access`) is told the same way: the tools appear and go in the sessions that are
   * open.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.makeServer
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.server
   * @upstream-differs the tools come from the app's pages and can arrive after a client has asked
   */
  serve(options: {
    readonly info: AgentServerInfo;
    readonly instructions?: string | undefined;
    readonly tools: readonly AgentTool[];
    /** The prompts and resources (`AgentServer.content`): the service's own, the same each time. */
    readonly content?: AgentContent | undefined;
    /** Which of the tools of the code the account may use; every one when left out. */
    readonly access?: AgentAccess | undefined;
  }): void {
    const access: AgentAccess = options.access ?? { kind: "earlier" };
    const known = new Set(options.tools.map((tool) => tool.name));
    const key = JSON.stringify({
      access,
      info: options.info,
      instructions: options.instructions,
      tools: options.tools.map(describeTool),
    });
    if (key === this.offered && options.content === this.server.content) return;
    this.offered = key;
    const server = new AgentServer({
      ...options,
      tools: accessTools(access, options.tools),
      limits: { maxAnswerBytes: APP_ANSWER_BOUND },
      leftOut: (name) => accessRefusal(access, name, known),
    });
    this.server = server;
    for (const connection of this.connections.values()) connection.serve(server);
  }

  /** Whether any tools have been handed in. */
  get serves(): boolean {
    return this.server.tools.length > 0;
  }

  status(): AgentHostStatus {
    return this.statusNow;
  }

  logState(): AgentHostLog {
    return this.logNow;
  }

  /** The endpoint opened, closed, or could not be opened. */
  setEndpoint(endpoint: {
    readonly running: boolean;
    readonly endpoint?: string | undefined;
    readonly failure?: string | undefined;
  }): void {
    if (!endpoint.running) this.closeAll();
    this.setStatus({
      running: endpoint.running,
      endpoint: endpoint.running ? endpoint.endpoint : undefined,
      failure: endpoint.failure,
      ...(endpoint.running ? {} : { connections: 0, active: false }),
    });
    if (!endpoint.running) {
      this.clock.clearTimeout(this.activityEnd);
      this.activityEnd = undefined;
    }
  }

  // MARK: - Connections

  /**
   * A connection to the service over whatever carries the bytes — the shell's endpoint, or a
   * test's own.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.connect
   */
  connect(
    send: (line: Uint8Array) => void,
    onFirstMessage?: () => void,
    connection?: AgentConnectionTag
  ): AgentConnection {
    const made = new AgentConnection(
      this.server,
      send,
      (record) => this.record(record),
      onFirstMessage,
      (record) => this.record(record),
      connection
    );
    if (this.closing) made.refuseCalls(CLOSING_MESSAGE);
    return made;
  }

  /**
   * A connection taken by the endpoint, under the id it was given there. The id is the log's
   * number for the connection, counted from 1 since the shell started. What is behind it is not
   * said: a pipe or a socket in Node does not name its peer process, which upstream reads through
   * `LOCAL_PEERPID`.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.adopt
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.nextConnectionNumber
   * @upstream-differs counted by the shell's endpoint (`nextId` in `desktop/agent.cjs`), which hands the number in as `id`
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.connectionAbout
   * @upstream-differs the peer process is not known, so `about` is always absent
   */
  adopt(id: number, send: (line: Uint8Array) => void): void {
    this.connections.set(
      id,
      this.connect(
        send,
        () => {
          if (!this.connections.has(id)) return;
          this.clients.add(id);
          this.setStatus({ connections: this.clients.size });
        },
        { number: id, about: undefined }
      )
    );
  }

  receive(id: number, bytes: Uint8Array): void {
    this.connections.get(id)?.receive(bytes);
  }

  release(id: number): void {
    this.connections.get(id)?.close();
    if (!this.connections.delete(id)) return;
    this.clients.delete(id);
    this.setStatus({ connections: this.clients.size });
  }

  /**
   * Whether a tool call is running on any connection.
   *
   * @web-only for the shell's quit (`desktop/agent.cjs`)
   */
  get isRunning(): boolean {
    return [...this.connections.values()].some((connection) => connection.isRunning);
  }

  /**
   * From now on every tool call is answered with `CLOSING_MESSAGE` and not run, on every
   * connection; the calls under way go on.
   *
   * @web-only for the shell's quit (`desktop/agent.cjs`), which lets them finish and starts none
   */
  refuseCalls(): void {
    this.closing = true;
    for (const connection of this.connections.values()) connection.refuseCalls(CLOSING_MESSAGE);
  }

  /**
   * Returns once no tool call is running on any connection, its answer written.
   *
   * @web-only for the shell's quit, which ends the calls before it closes the connections
   */
  async waitUntilIdle(): Promise<void> {
    await Promise.all(
      [...this.connections.values()].map((connection) => connection.waitUntilIdle())
    );
  }

  /** Every connection closed: the endpoint has stopped. @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.stop */
  closeAll(): void {
    for (const connection of this.connections.values()) connection.close();
    this.connections.clear();
    this.clients.clear();
    if (this.statusNow.connections !== 0) this.setStatus({ connections: 0 });
  }

  // MARK: - The log

  /** Hears every call once it is over; returns the way to stop. */
  onCall(listener: (record: AgentCallRecord) => void): () => void {
    this.callListeners.add(listener);
    return () => this.callListeners.delete(listener);
  }

  /**
   * A call into the log: a running one at the bottom, and a finished one in the place of its
   * running record, so a request the tool is still working on is in the log from the moment it
   * arrives and its row does not move when it ends. A running record that arrives after its call
   * has finished is dropped.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.record
   */
  record(record: AgentCallRecord): void {
    const running = record.outcome.kind === "running";
    const state = this.logNow;
    const index = state.log.findIndex((one) => one.id === record.id);
    let log: readonly AgentCallRecord[];
    if (index >= 0) {
      if (running) return;
      log = state.log.map((one, at) => (at === index ? record : one));
    } else {
      log = [...state.log, record];
    }
    if (log.length > AGENT_LOG_LIMIT) log = log.slice(log.length - AGENT_LOG_LIMIT);
    this.logNow = {
      toolStats: running
        ? state.toolStats
        : { ...state.toolStats, [record.tool]: addToStats(state.toolStats[record.tool], record) },
      log,
    };
    this.changed("log");
    if (!running) {
      this.countUsageCall(record);
      for (const listener of this.callListeners) listener(record);
    }
    this.noteActivity();
  }

  /**
   * A finished call, counted for the usage statistics' summary: the tool's name and the client's
   * kind, nothing the call read or answered.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.record
   * @upstream-differs counted here and taken by a page (`usageCalls`): the service runs in the
   * shell's main process, and the statistics are sent from the pages
   */
  private countUsageCall(record: AgentCallRecord): void {
    const client = agentClient(record.client);
    const key = `${record.tool} ${client}`;
    const held = this.usageCallsNow.get(key);
    if (held !== undefined) held.calls += 1;
    else if (this.usageCallsNow.size < 1000) {
      this.usageCallsNow.set(key, { tool: record.tool, client, calls: 1 });
    }
  }

  /**
   * The calls counted since a page last asked, by tool and client, and the count starts again —
   * for the page that sends the summary (`mcp_tool_calls`).
   *
   * @web-only the service and the statistics live in different processes in the desktop shell
   */
  usageCalls(): { tool: string; client: AgentClient; calls: number }[] {
    const calls = [...this.usageCallsNow.values()];
    this.usageCallsNow = new Map();
    return calls;
  }

  /** @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.clearLog */
  clearLog(): void {
    this.logNow = { ...this.logNow, log: [] };
    this.changed("log");
  }

  /** @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.resetToolStats */
  resetToolStats(): void {
    this.logNow = { ...this.logNow, toolStats: {} };
    this.changed("log");
  }

  /**
   * Active from now, and until {@link AGENT_ACTIVITY_HOLD} after the last running call has ended.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.noteActivity
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.activityEnd
   */
  private noteActivity(): void {
    this.clock.clearTimeout(this.activityEnd);
    this.activityEnd = undefined;
    if (!this.statusNow.active) this.setStatus({ active: true });
    if (this.logNow.log.some(isStillRunning)) return;
    this.activityEnd = this.clock.setTimeout(() => {
      this.activityEnd = undefined;
      this.setStatus({ active: false });
    }, AGENT_ACTIVITY_HOLD);
  }

  private setStatus(change: Partial<AgentHostStatus>): void {
    const next = { ...this.statusNow, ...change };
    if (
      next.running === this.statusNow.running &&
      next.failure === this.statusNow.failure &&
      next.endpoint === this.statusNow.endpoint &&
      next.connections === this.statusNow.connections &&
      next.active === this.statusNow.active
    ) {
      return;
    }
    this.statusNow = next;
    this.changed("status");
  }
}

const isStillRunning = (record: AgentCallRecord): boolean => record.outcome.kind === "running";

// MARK: - The windows that run the calls

/** What a window of the workspace says of itself: its documents' ids, and when it was in front. */
export interface Runner {
  readonly ids: readonly string[];
  readonly focusedAt: number;
  /**
   * Whether the window is one the reader can be in: a dump's window always, the Analysis Server's
   * tab only while one of its panels is up. One that is not is passed over for the window behind
   * it, as the one in front; absent, it is one.
   *
   * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.focused
   */
  readonly holdsReader?: boolean | undefined;
  /**
   * The window's restore of its workspace is running: the documents it brings back are not all
   * there yet. A call waits for it, bounded, unless it names a document already open; past the
   * bound it is answered with what there is.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreWorkspace
   * @upstream-differs upstream serves no call until its launch's restore has opened the windows'
   *   files, the two being one turn of its main thread; here they run apart, and the window says
   */
  readonly restoring?: boolean | undefined;
}

/** Whether `runner` may be the window in front (`Runner.holdsReader`). */
const holdsReader = (runner: Runner): boolean => runner.holdsReader !== false;

/** A call sent to the window that is to run it. */
export interface RunnerCall {
  readonly id: number;
  readonly tool: string;
  readonly values: { readonly [key: string]: Json };
  readonly answerBound: number;
  /**
   * A part of a tool the service runs itself, asked of the window holding the document: no tool of
   * the catalogue, never listed, and never asked by an agent or a page — the service alone sends
   * one, and the window answers it with `RunnerInternalAnswer`.
   *
   * @web-only upstream's tools reach the documents in their own process
   */
  readonly internal?: true | undefined;
}

/**
 * What a window answers an internal call with: its part's value as it is, bytes included, which
 * no `AgentAnswer` carries.
 *
 * @web-only
 */
export interface RunnerInternalAnswer {
  readonly kind: "internal";
  readonly value: unknown;
}

/** How a call fails where it ran: refused by the tool, withdrawn, or anything else. */
export type RunnerFailure = "tool" | "cancelled" | "other";

/** How the router reaches the windows. */
export interface RunnerTransport {
  call(runner: string, call: RunnerCall): void;
  cancel(runner: string, id: number): void;
  /**
   * No window runs calls — only an app tab is open, the dumps' tabs closed: a dump's tab is to be
   * made beside it, which says itself (`said`) once its page is up. Nothing while one is coming
   * up already. Left out, a call with no window is refused.
   *
   * @upstream ByteRipperApp/Agent/AgentDumpTools.swift#AgentDumpTools.openInNewTab
   */
  open?(): void;
  /**
   * The dump's tab made for a call (`open`) holds no document once a call has run in it — the
   * call failed, or what it opened was shown in a tab of its own: it goes, rather than stay empty.
   * Whether it goes: the shell keeps one the person has taken, or the last tab of all, which then
   * runs calls again.
   */
  close?(runner: string): boolean;
  /**
   * Whether a dump's tab is open whose page has not said itself yet — at a launch, a restore, a
   * reload: a call with no window waits for it rather than be told nothing is open.
   */
  coming?(): boolean;
}

/** How long a call with no window waits for the one made for it (`RunnerTransport.open`). */
export const WINDOW_ARRIVAL_MS = 30_000;

/**
 * How long after a call the tab made for it is looked at: what the call opened or closed there is
 * said after its answer (`sendRunner` in `agentWindows.ts`).
 */
export const LEFT_EMPTY_MS = 1_500;

/**
 * The tools that do something with no file open, which a window is made for when there is none
 * (`RunnerTransport.open`): those that open a file or read files by path, the annotations — the
 * app's, whatever is open — and the code store's and catalogues' reading tools that run in a page.
 * Any other call, and one of these naming a `document`, needs an open document, and with no window
 * is answered at once, as upstream's desk with nothing open answers it.
 *
 * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.focused
 */
export const TOOLS_WITHOUT_A_FILE: ReadonlySet<string> = new Set([
  "open_dump",
  "survey",
  "annotate",
  "annotations",
  "remove_annotations",
  "code_query",
  "code_modules",
  "library_registry",
  "guid_registry",
  "register_registry",
  "microcode_catalogue",
]);

/** Those of them that read a registry alone, whatever file is open: no restore is waited for. */
const REGISTRY_TOOLS: ReadonlySet<string> = new Set([
  "library_registry",
  "guid_registry",
  "register_registry",
]);

/** What a call that needs an open document is told with no window open: upstream's words. */
export const NO_FILE_OPEN = "No file is open in ByteRipper.";

/**
 * Where the service's calls run (`Design/DESKTOP_WINDOWS.md`, D7d): in the window of the workspace
 * that holds the document a call names, or the one in front; `documents` in every window, put
 * together front to back. Each window says what it holds, and runs what it is sent against its own
 * documents.
 *
 * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.place
 * @upstream-differs a call is sent to the window that holds its document, which looks it up
 */
export class AgentRouter {
  private readonly runners = new Map<string, Runner>();
  private readonly pending = new Map<
    number,
    {
      readonly runner: string;
      readonly call: AgentCall;
      readonly internal: boolean;
      readonly resolve: (answer: unknown) => void;
      readonly reject: (error: Error) => void;
      readonly watch: unknown;
    }
  >();
  private nextCall = 1;
  /**
   * The windows whose pages are going: what each said last, and what it answered since, which is
   * told only if it stays — an edit it made would go with it, answered as made.
   */
  private readonly leaving = new Map<string, { said: Runner | undefined; told: (() => void)[] }>();

  private readonly transport: RunnerTransport;
  /** The calls waiting for a window to run them (`RunnerTransport.open`), told when one says. */
  private readonly arrivals = new Set<() => void>();
  /** The windows made for a call (`RunnerTransport.open`), which go when a call leaves them empty. */
  private readonly made = new Set<string>();
  /**
   * A window was asked for (`RunnerTransport.open`) and its calls gave up before it came: each
   * window saying itself from then on is looked at as one made for a call, until one goes — the
   * shell closes only the one it made (`close`).
   */
  private late = false;
  /** When each window first said its restore runs: it is waited for no longer than the bound. */
  private readonly restoringSince = new Map<string, number>();
  /** The windows the shell would not close when asked (`close`): not asked about again. */
  private readonly kept = new Set<string>();

  constructor(transport: RunnerTransport) {
    this.transport = transport;
  }

  /** A window said what it holds. */
  said(runner: string, said: Runner): void {
    const leaving = this.leaving.get(runner);
    if (leaving !== undefined) {
      leaving.said = said;
      return;
    }
    if (!this.runners.has(runner) && this.late && !this.kept.has(runner)) {
      this.made.add(runner);
      this.lookAtMade(runner);
    }
    this.runners.set(runner, {
      ids: [...said.ids],
      focusedAt: said.focusedAt,
      ...(said.holdsReader === undefined ? {} : { holdsReader: said.holdsReader === true }),
      ...(said.restoring === true ? { restoring: true } : {}),
    });
    if (said.restoring !== true) this.restoringSince.delete(runner);
    else if (!this.restoringSince.has(runner)) this.restoringSince.set(runner, Date.now());
    for (const arrived of [...this.arrivals]) arrived();
  }

  /**
   * A window's page is going: no call is sent to it any more. The ones it runs fail as it goes.
   *
   * @web-only upstream's documents close in the turn that agreed to it, with no call in between
   */
  leaves(runner: string): void {
    if (this.leaving.has(runner)) return;
    this.leaving.set(runner, { said: this.runners.get(runner), told: [] });
    this.runners.delete(runner);
  }

  /** It stays after all: it is sent calls again, and what it answered meanwhile is told. */
  stays(runner: string): void {
    const leaving = this.leaving.get(runner);
    this.leaving.delete(runner);
    if (leaving?.said !== undefined) this.said(runner, leaving.said);
    for (const tell of leaving?.told ?? []) tell();
  }

  /** A window has gone: the calls it was running fail. */
  gone(runner: string): void {
    this.runners.delete(runner);
    this.made.delete(runner);
    this.kept.delete(runner);
    this.restoringSince.delete(runner);
    this.leaving.delete(runner);
    // A call waiting for its restore waits no more.
    for (const over of [...this.arrivals]) over();
    for (const [id, one] of this.pending) {
      if (one.runner !== runner) continue;
      this.settle(id);
      one.reject(new AgentToolError("The window the call ran in was closed while it ran."));
    }
  }

  /**
   * The windows of the workspace, the one in front first: the order an agent is told about them
   * in. The Analysis Server's tab is among them while it is open; closed, its page is gone, and
   * its runner with it (`gone`).
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.tabsFrontmostFirst
   * @upstream-differs each window says when it was last in front, where upstream reads the windows'
   * order on screen
   */
  frontToBack(): [string, Runner][] {
    return [...this.runners.entries()].sort(
      ([, one], [, other]) => other.focusedAt - one.focusedAt
    );
  }

  async route(tool: string, call: AgentCall): Promise<AgentAnswer> {
    // One bound for all a call waits for, a page coming up and its restore after it.
    const by = Date.now() + WINDOW_ARRIVAL_MS;
    let windows = this.frontToBack();
    if (windows.length === 0) {
      // Only an app tab open: nothing is open to list, as upstream's desk with no tab lists none,
      // and a call that needs an open document is told so; one that does something with no file
      // open is run in a dump's tab made beside the app tab, as upstream's `show` opens one.
      // @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.places
      // @upstream-differs a tab for `open_dump`, the annotations' and the code store's tools too,
      //   where upstream runs them with none: its background documents and its tools are the
      //   app's, here they are a page's, and a page is a tab
      // A dump's tab whose page is not up yet is waited for, as one made is: it may hold
      // what the call is about.
      if (this.transport.coming?.() === true) {
        // None in time: refused below as with no window (`windowToRun`).
        windows = await this.windowArrived(call, false);
      } else {
        if (tool === "documents") return jsonAnswer({ documents: [] });
        const named = ["document", "against"].some(
          (name) => call.arguments.get(name) !== undefined
        );
        if (!TOOLS_WITHOUT_A_FILE.has(tool) || named) throw new AgentToolError(NO_FILE_OPEN);
        windows = await this.windowArrived(call, true);
        const arrived = windows[0]?.[0];
        if (arrived !== undefined) this.made.add(arrived);
      }
    }
    if (this.holdsFor(tool, call)) windows = await this.restoresOver(call, by);
    if (tool === "documents" && windows.length > 0) {
      const answers = await Promise.all(
        windows.map(([runner]) => this.runIn(runner, "documents", call).catch(() => undefined))
      );
      return jsonAnswer({
        documents: documentsFrontToBack(
          answers,
          windows.map(([, runner]) => holdsReader(runner))
        ),
      });
    }
    const runner = windowToRun(windows, call.arguments);
    if (!this.made.has(runner)) return this.runIn(runner, tool, call);
    try {
      return await this.runIn(runner, tool, call);
    } finally {
      this.lookAtMade(runner);
    }
  }

  /**
   * The window made for a call goes once a call has left it with no document (`close`) — not
   * while a call runs there: that one's end looks again. It is sent no
   * call from the moment it is closed; kept by the shell, it runs them again.
   */
  private lookAtMade(runner: string): void {
    setTimeout(() => {
      if (!this.made.has(runner) || this.runners.get(runner)?.ids.length !== 0) return;
      if ([...this.pending.values()].some((one) => one.runner === runner)) return;
      this.leaves(runner);
      if (this.transport.close?.(runner) === true) {
        this.made.delete(runner);
        this.late = false;
        return;
      }
      this.made.delete(runner);
      this.kept.add(runner);
      this.stays(runner);
    }, LEFT_EMPTY_MS);
  }

  /**
   * Whether a window's restore is running and still waited for: one that has taken the bound
   * already — a file on a drive that does not answer — holds no further call.
   */
  private restoring(): boolean {
    const from = Date.now() - WINDOW_ARRIVAL_MS;
    return [...this.runners].some(
      ([id, one]) => one.restoring === true && (this.restoringSince.get(id) ?? from) > from
    );
  }

  /**
   * Whether `call` waits for a window's restore (`Runner.restoring`): one is running, and the call
   * names no document, or one no window holds yet. What asks for no open file does not wait.
   */
  private holdsFor(tool: string, call: AgentCall): boolean {
    if (!this.restoring() || REGISTRY_TOOLS.has(tool)) return false;
    if (tool === "code_query" && call.arguments.get("module") !== undefined) return false;
    const windows = [...this.runners.values()];
    const named = ["document", "against"].flatMap((name) => {
      const value = call.arguments.get(name);
      return typeof value === "string" ? [value] : [];
    });
    const open = (id: string) => windows.some((one) => one.ids.includes(id));
    return named.length === 0 || !named.every(open);
  }

  /**
   * The windows once no restore is waited for (`restoring`), or the call's own bound, `by`, has
   * passed — then as they are.
   */
  private restoresOver(call: AgentCall, by: number): Promise<[string, Runner][]> {
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(late);
        clearInterval(watch);
        this.arrivals.delete(over);
      };
      const over = () => {
        if (this.restoring()) return;
        done();
        resolve(this.frontToBack());
      };
      const late = setTimeout(() => {
        done();
        resolve(this.frontToBack());
      }, by - Date.now());
      const watch = setInterval(() => {
        if (!call.signal.aborted) return over();
        done();
        reject(new AgentCancelled());
      }, 200);
      this.arrivals.add(over);
    });
  }

  /**
   * The windows once one has come for `call` (`RunnerTransport.open`): none, when the shell makes
   * none, or none comes within `WINDOW_ARRIVAL_MS` — the call is then refused as before — or the
   * call is withdrawn meanwhile.
   */
  private windowArrived(call: AgentCall, ask: boolean): Promise<[string, Runner][]> {
    if (ask && this.transport.open === undefined) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(late);
        clearInterval(watch);
        this.arrivals.delete(arrived);
      };
      const arrived = () => {
        if (this.runners.size === 0) return;
        done();
        resolve(this.frontToBack());
      };
      const late = setTimeout(() => {
        done();
        // The tab asked for comes after all, and is to go if it stays empty (`said`).
        if (ask) this.late = true;
        resolve([]);
      }, WINDOW_ARRIVAL_MS);
      const watch = setInterval(() => {
        if (!call.signal.aborted) return;
        done();
        if (ask) this.late = true;
        reject(new AgentCancelled());
      }, 200);
      this.arrivals.add(arrived);
      if (ask) this.transport.open?.();
    });
  }

  /**
   * The internal call `tool` with `values`, run in the window holding the document they name, or
   * the one in front: the value its part answered.
   *
   * @web-only see `RunnerCall.internal`
   */
  internal(
    tool: string,
    values: { readonly [key: string]: Json },
    signal: { readonly aborted: boolean }
  ): Promise<unknown> {
    const args = new AgentArguments(values, Number.MAX_SAFE_INTEGER);
    const runner = windowToRun(this.frontToBack(), args);
    const call: AgentCall = { tool, arguments: args, progress: () => undefined, signal };
    return this.runIn(runner, tool, call, true);
  }

  /**
   * Window `from` answered call `id`. An answer from a window the call was not sent to is none:
   * it is dropped, and the call goes on waiting for its own.
   */
  answered(from: string, id: number, answer: AgentAnswer | RunnerInternalAnswer): void {
    if (this.pending.get(id)?.runner !== from) return;
    const leaving = this.leaving.get(from);
    if (leaving !== undefined) {
      leaving.told.push(() => this.answered(from, id, answer));
      return;
    }
    const one = this.settle(id);
    if (one === undefined) return;
    // An answer of the other kind than the call's is none: a call of the catalogue is never
    // answered with an internal value, nor an internal call with an agent's answer.
    // It comes from a page, which may send anything.
    const internal =
      typeof answer === "object" &&
      answer !== null &&
      (answer as { kind?: unknown }).kind === "internal";
    if (internal !== one.internal) {
      one.reject(new Error("The window answered the call with something else."));
      return;
    }
    one.resolve(internal ? (answer as RunnerInternalAnswer).value : answer);
  }

  /** Window `from` says call `id` failed; dropped, as an answer is, from another window. */
  failed(from: string, id: number, how: RunnerFailure, message: string): void {
    if (this.pending.get(id)?.runner !== from) return;
    const one = this.settle(id);
    one?.reject(
      how === "tool"
        ? new AgentToolError(message)
        : how === "cancelled"
          ? new AgentCancelled()
          : new Error(message)
    );
  }

  /** Window `from` says how far call `id` has come; dropped from another window. */
  progressed(from: string, id: number, progress: number, total?: number, message?: string): void {
    const one = this.pending.get(id);
    if (one?.runner !== from) return;
    one.call.progress(progress, total, message);
  }

  /** Has window `runner` run `call`, and waits for its answer. */
  private runIn(runner: string, tool: string, call: AgentCall): Promise<AgentAnswer>;
  private runIn(runner: string, tool: string, call: AgentCall, internal: true): Promise<unknown>;
  private runIn(runner: string, tool: string, call: AgentCall, internal = false): Promise<unknown> {
    const id = this.nextCall++;
    return new Promise<unknown>((resolve, reject) => {
      // A call the client withdraws is withdrawn where it runs, and is over here at once: a
      // window that can no longer answer (its page gone without closing) does not hold it.
      const watch = setInterval(() => {
        if (!call.signal.aborted) return;
        const one = this.settle(id);
        if (one === undefined) return;
        this.transport.cancel(runner, id);
        one.reject(new AgentCancelled());
      }, 200);
      this.pending.set(id, { runner, call, internal, resolve, reject, watch });
      this.transport.call(runner, {
        id,
        tool,
        values: call.arguments.values,
        answerBound: call.arguments.answerBound,
        ...(internal ? { internal: true as const } : {}),
      });
    });
  }

  private settle(id: number) {
    const one = this.pending.get(id);
    if (one === undefined) return undefined;
    this.pending.delete(id);
    clearInterval(one.watch);
    return one;
  }
}

/**
 * The window a call is run in: the one holding the documents it names, or the one in front — the
 * first the reader can be in: the Analysis Server's tab with no panel up holds no document to be
 * in, and is passed over for the window behind it (`Runner.holdsReader`). Two documents in two
 * windows are refused: a comparison is made within one window.
 *
 * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.focused
 * @upstream-differs the window, not the document: the window found runs the call and finds the
 * document there
 */
export function windowToRun(
  windows: readonly (readonly [string, Runner])[],
  args: AgentArguments
): string {
  // None the reader can be in: the first is asked, and answers that nothing is open.
  const front = windows.find(([, runner]) => holdsReader(runner)) ?? windows[0];
  if (front === undefined) throw new AgentToolError("No window of ByteRipper is open.");
  const named = ["document", "against"].flatMap((name) => {
    const id = args.get(name);
    return typeof id === "string" ? [id] : [];
  });
  const holders = named.map((id) => windows.find(([, runner]) => runner.ids.includes(id))?.[0]);
  const [first, second] = holders;
  if (first !== undefined && second !== undefined && first !== second) {
    throw new AgentToolError(
      `${named[0]} and ${named[1]} are open in different windows of ByteRipper, and a ` +
        "comparison is made within one window. Ask the person to bring them into one window."
    );
  }
  return first ?? second ?? front[0];
}

/**
 * Every window's `documents`, front to back: each window holding a document on screen a tab of
 * its own, numbered from the front, and the focus that of the first window the reader can be in
 * (`holdsReader`, by the same index; absent, every window is one).
 *
 * @upstream ByteRipperApp/Agent/AgentHostTools.swift#AgentHostTools.documents
 * @upstream-differs each window answers for its own documents, and the answers are put together
 */
export function documentsFrontToBack(
  answers: readonly (AgentAnswer | undefined)[],
  holdsReader: readonly boolean[] = []
): Json[] {
  const documents: Json[] = [];
  const reader = answers.findIndex((_, index) => holdsReader[index] !== false);
  let tabs = 0;
  answers.forEach((answer, index) => {
    if (answer?.kind !== "json") return;
    const listed = (answer.value as { documents?: unknown }).documents;
    if (!Array.isArray(listed)) return;
    const entries = listed as { [key: string]: Json }[];
    // A tab is counted as it is first met: one that lists nothing on screen has no number.
    const tab = entries.some((entry) => entry.tab !== undefined) ? ++tabs : undefined;
    for (const entry of entries) {
      const one: { [key: string]: Json } = { ...entry };
      if (one.tab !== undefined && tab !== undefined) one.tab = tab;
      if (index !== reader) delete one.focused;
      documents.push(one);
    }
  });
  return documents;
}

/**
 * A tool the service runs itself, in the main process: its run, with the checks every tool's way
 * in meets — an argument the schema does not name, a value of the wrong form — and its refusals
 * made the service's own. Such a tool may be built by another of the shell's files (the
 * code-analysis client's, `desktop/agent/code-analysis-host.cjs`), whose copies of
 * `AgentToolError` and `AgentCancelled` are other classes than this file's: one is known by its
 * name, so the connection tells a refusal as the tool's words and a cancel as a cancel. A call
 * ends as cancelled only when its client withdrew it: a cancel the tool or the server made is a
 * refusal, in its whole words — a write's `GhidraCallCancelled` saying its outcome is not known
 * among them. The analysis server's refusal (`GhidraHostError`) is the tool's words, as
 * upstream's `GhidraTools.answer` makes it one.
 *
 * @web-only upstream's tools and service are one program
 */
export function serviceTool(tool: AgentTool): AgentTool {
  return {
    ...describeTool(tool),
    run: async (call) => {
      refuseUnknownArguments(call.arguments, tool.name, tool.inputSchema);
      refuseMalformedValues(call.arguments, tool.name, tool.inputSchema);
      try {
        return await tool.run(call);
      } catch (error) {
        throw serviceError(error, call.signal.aborted);
      }
    },
  };
}

/**
 * The service's own prompts and resources, made in another file of the shell: a refusal or a
 * cancel of that file's classes made this file's, by its name, as a tool's are (`serviceError`).
 *
 * @web-only the shell builds the kit's code and the service's apart
 */
export function serviceContent(content: AgentContent): AgentContent {
  const run = async <T>(signal: CancelSignal | undefined, ask: () => Promise<T>): Promise<T> => {
    try {
      return await ask();
    } catch (error) {
      throw serviceError(error, signal?.aborted === true);
    }
  };
  return {
    prompts: (signal) => run(signal, () => content.prompts(signal)),
    prompt: (name, args, signal) => run(signal, () => content.prompt(name, args, signal)),
    resources: (signal) => run(signal, () => content.resources(signal)),
    resource: (uri, signal) => run(signal, () => content.resource(uri, signal)),
  };
}

/** The names of the cancels a tool of another file may end with. */
const CANCELS = new Set(["AgentCancelled", "GhidraCallCancelled"]);

/**
 * `error` as this file's own `AgentToolError` or `AgentCancelled` when it is one by its name; a
 * cancel the client did not ask for (`withdrawn` false) a refusal in its words.
 */
function serviceError(error: unknown, withdrawn: boolean): unknown {
  if (error instanceof AgentToolError) return error;
  if (error instanceof AgentCancelled && withdrawn) return error;
  if (!(error instanceof Error)) return error;
  if (CANCELS.has(error.name) || error instanceof AgentCancelled) {
    return withdrawn ? new AgentCancelled() : new AgentToolError(error.message);
  }
  if (error.name === "AgentToolError") return new AgentToolError(error.message);
  if (error.name === "GhidraHostError") {
    const code = (error as { code?: unknown }).code;
    return new AgentToolError(
      typeof code === "string" ? `\`${code}\`: ${error.message}` : error.message
    );
  }
  return error;
}

/**
 * The one list the service gives an agent: the tools the app's pages describe, in their order,
 * each run in a window by the router — but one the service runs itself (`own`) in its place,
 * never sent to a page — and then the service's own the pages do not name. No name twice: the
 * first describing a name keeps it.
 *
 * @web-only upstream's catalogue is built in one process
 */
export function serviceTools(
  described: readonly AgentToolDescriptor[],
  own: readonly AgentTool[],
  route: (tool: string, call: AgentCall) => Promise<AgentAnswer>
): AgentTool[] {
  const owned = new Map(own.map((tool) => [tool.name, tool]));
  const named = new Set<string>();
  const tools: AgentTool[] = [];
  for (const tool of described) {
    if (named.has(tool.name)) continue;
    named.add(tool.name);
    tools.push(
      owned.get(tool.name) ?? {
        ...describeTool(tool),
        run: (call: AgentCall) => route(tool.name, call),
      }
    );
  }
  for (const tool of owned.values()) {
    if (named.has(tool.name)) continue;
    named.add(tool.name);
    tools.push(tool);
  }
  return tools;
}

/**
 * The service as the desktop shell's main process runs it: the host, its router, the tools the
 * app's pages describe, each run by the router in a window, and the service's own (`own`), run
 * here whatever window is open (`serviceTools`).
 *
 * @web-only the shell's; upstream's service and windows share one process
 */
export function shellService(
  transport: RunnerTransport,
  changed: (what: "status" | "log") => void,
  own: readonly AgentTool[] = [],
  info: AgentServerInfo = { name: "byteripper", version: "" },
  content?: AgentContent,
  initialAccess: AgentAccess = { kind: "earlier" }
): {
  readonly host: AgentHost;
  readonly router: AgentRouter;
  readonly offer: (catalogue: AgentCatalogueOffer) => void;
  /**
   * The account's level, the token or the server changed.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.accessMayHaveChanged
   */
  readonly setAccess: (access: AgentAccess) => void;
} {
  const host = new AgentHost(changed);
  const router = new AgentRouter(transport);
  const ownTools = own.map(serviceTool);
  const ownContent = content === undefined ? undefined : serviceContent(content);
  let access = initialAccess;
  let offered: AgentCatalogueOffer | undefined;
  const serve = (): void => {
    if (offered !== undefined) {
      host.serve({
        info: offered.info,
        instructions: offered.instructions,
        tools: serviceTools(offered.tools, ownTools, (tool, call) => router.route(tool, call)),
        content: ownContent,
        access,
      });
    } else if (ownTools.length > 0 || ownContent !== undefined) {
      // No words for how the tools go together until a page gives them.
      host.serve({ info, tools: ownTools, content: ownContent, access });
    }
  };
  const offer = (catalogue: AgentCatalogueOffer) => {
    offered = catalogue;
    serve();
  };
  const setAccess = (now: AgentAccess): void => {
    access = now;
    serve();
  };
  // The service's own tools answer before any page has described the others, a window open or
  // not: the pages' list, with their words for how the tools go together, joins them when it comes.
  serve();
  return { host, router, offer, setAccess };
}
