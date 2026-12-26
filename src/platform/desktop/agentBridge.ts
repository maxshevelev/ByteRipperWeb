/**
 * The agent service's end of the Electron shell's bridge (`desktop/preload.cjs`,
 * `Design/PORT_AGENT.md`): the connections an agent's relay makes, as bytes in and out, and the
 * machine's files by path. A browser has none, and then there is no agent.
 *
 * @web-only the desktop shell's; upstream has Foundation's sockets and files
 */

import type {
  AgentCatalogueOffer,
  AgentHostLog,
  AgentHostStatus,
  Runner,
  RunnerCall,
  RunnerFailure,
  RunnerInternalAnswer,
} from "@/core/agent/agentHost";
import type { AgentAnswer } from "@/core/agent/agentTool";
import type { AgentClient } from "@/core/analytics/analyticsEvent";

/** What a client is configured with: the app's own executable run as Node over the relay. */
export interface AgentRelayInfo {
  /** Where the app listens. */
  readonly endpoint: string;
  /** The executable the client launches. */
  readonly command: string;
  /** The relay script, its argument. */
  readonly script: string;
  /** The environment the client sets for it. */
  readonly environment: { readonly [key: string]: string };
  readonly platform: string;
  /**
   * The computer's memory in bytes (`os.totalmem()`), which the bound on the memory of the files an
   * agent opened by path is offered as a share of. Missing from a shell that predates it.
   */
  readonly memory?: number;
}

export type AgentFileRequest =
  | { readonly op: "stat"; readonly path: string }
  | { readonly op: "list"; readonly path: string; readonly recursive?: boolean }
  | {
      readonly op: "read";
      readonly path: string;
      readonly offset: number;
      readonly length: number;
    };

export interface AgentFileStat {
  readonly path: string;
  readonly size: number;
  /** Milliseconds since the epoch. */
  readonly modified: number;
  readonly isDirectory: boolean;
}

export interface AgentBridge {
  /** Opens or closes the endpoint; says whether it opened, and why not. */
  setEnabled(on: boolean): Promise<{
    readonly ok: boolean;
    readonly endpoint?: string;
    readonly error?: string;
  }>;
  info(): Promise<AgentRelayInfo | undefined>;
  /**
   * The endpoint's connections as bytes in and out, for a page that is the whole service — a
   * test's. The desktop shell's service runs in its main process, and has none of these.
   */
  onConnection?(callback: (id: number) => void): () => void;
  onData?(callback: (id: number, bytes: Uint8Array) => void): () => void;
  onClose?(callback: (id: number) => void): () => void;
  send?(id: number, bytes: Uint8Array): void;
  end?(id: number): void;
  /** The service the desktop shell runs, the app's, apart from any page. */
  readonly service?: AgentServiceBridge;
  file(request: { readonly op: "stat"; readonly path: string }): Promise<AgentFileStat>;
  file(request: {
    readonly op: "list";
    readonly path: string;
    readonly recursive?: boolean;
  }): Promise<{ readonly files: readonly string[]; readonly truncated: boolean }>;
  file(request: {
    readonly op: "read";
    readonly path: string;
    readonly offset: number;
    readonly length: number;
  }): Promise<Uint8Array>;
  /**
   * The next number of a document's id, from one counter for every window of the app
   * (`Design/DESKTOP_WINDOWS.md`, D7d); an older shell has none, and the page counts on its own.
   */
  mint?(): number;
}

/**
 * The agent service as the desktop shell runs it, in its main process (`desktop/agent.cjs`): a page
 * hears what it is doing, describes the tools, and runs the calls it is sent.
 */
export interface AgentServiceBridge {
  status(): Promise<AgentHostStatus | undefined>;
  onStatus(callback: (status: AgentHostStatus) => void): () => void;
  log(): Promise<AgentHostLog | undefined>;
  onLog(callback: (log: AgentHostLog) => void): () => void;
  clearLog(): void;
  resetToolStats(): void;
  /**
   * The calls since a page last asked, by tool and client, for the usage statistics; an older
   * shell has none.
   */
  usageCalls?(): readonly { tool: string; client: AgentClient; calls: number }[];
  catalogue(offer: AgentCatalogueOffer): void;
  runner(runner: Runner): void;
  onCall(callback: (call: RunnerCall) => void): () => void;
  onCancel(callback: (id: number) => void): () => void;
  answer(id: number, answer: AgentAnswer | RunnerInternalAnswer): void;
  failed(id: number, how: RunnerFailure, message: string): void;
  progress(
    id: number,
    progress: number,
    total: number | undefined,
    message: string | undefined
  ): void;
}

/** The bridge, where the page runs in the desktop shell; nothing in a browser. */
export function agentBridge(): AgentBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as { byteripperDesktop?: { agent?: AgentBridge } }).byteripperDesktop?.agent;
}
