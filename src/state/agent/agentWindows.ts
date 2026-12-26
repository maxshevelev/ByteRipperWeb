import { AgentArguments } from "@/core/agent/agentArguments";
import type { RunnerCall, Runner as ServiceRunner } from "@/core/agent/agentHost";
import { AgentCancelled, AgentToolError, CancelSource } from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { type AgentServiceBridge, agentBridge } from "@/platform/desktop/agentBridge";
import { tabHoldsFiles } from "@/platform/desktop/desktopWindows";
import { fileIdentityOf } from "@/state/agent/agentAnnotationStore";
import {
  type AgentPlace,
  type ElsewhereDocument,
  noSuchDocument,
  type OtherWindows,
} from "@/state/agent/agentDesk";
import { decodes } from "@/state/agent/agentNodeLinks";
import { agentService } from "@/state/agent/agentService";
import { withSitesNamed } from "@/state/agent/annotationSites";
import { ghidraNodeImageHere, INTERNAL_CALLS } from "@/state/agent/ghidraNodeImageHere";
import { readyFirmware } from "@/state/firmwareReady";
import { askUefiAgent } from "@/state/firmwareStore";
import { workspaceStore } from "@/state/workspaceStore";
import type { AgentUefiRequest } from "@/workers/protocol";

/**
 * The agent's desk over every window of the desktop shell (`Design/DESKTOP_WINDOWS.md`, D7d).
 *
 * The service — the endpoint, the connections, the log — is the app's, run by the shell's main
 * process (`desktop/agent.cjs`), which holds no documents. Each call it is asked is run by a window
 * of the workspace: the one holding the document the call names, or, for a call naming none, the
 * one in front (`AgentRouter`). `documents` asks every window and lists them front to back, each
 * window a `tab` of its own. A document's id is the app's (`AgentDesk.mint`), so it says which
 * window holds it. The windows tell each other what they hold, and answer each other's questions
 * about their trees, over a channel of their own.
 *
 * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.places
 * @upstream-differs upstream's desk walks every window's documents in one process; here each
 * window's page answers for its own, and the service sends a call to the one it needs
 */

const CHANNEL = "byteripper-agent";

const me =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `w${Math.random().toString(36).slice(2)}`;

/** What a window of the workspace says of itself to the others. */
export interface Runner extends ServiceRunner {
  /** Its documents as the other windows' desks need them: to name, and to follow a part out. */
  readonly documents?: readonly ElsewhereDocument[] | undefined;
}

type Message =
  | { readonly type: "hello" }
  | { readonly type: "runner"; readonly from: string; readonly runner: Runner }
  | { readonly type: "gone"; readonly from: string }
  | {
      readonly type: "ask";
      readonly to: string;
      readonly id: string;
      readonly document: string;
      readonly query: AgentUefiRequest["query"];
      readonly values: { readonly [key: string]: Json };
    }
  | {
      readonly type: "asked";
      readonly id: string;
      readonly answer: Json;
      readonly error: string | undefined;
    };

let channel: BroadcastChannel | undefined;
const post = (message: Message) => channel?.postMessage(message);

function open(receive: (message: Message) => void): boolean {
  if (channel !== undefined || typeof BroadcastChannel === "undefined") return false;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<Message>) => receive(event.data);
  return true;
}

// MARK: - A window of the workspace

const running = new Map<number, CancelSource>();
let focusedAt = 0;
let lastRunner = "";
/** How many of this window's restores are running (`restoringHere`). */
let restores = 0;

/**
 * This window's restore of its workspace, from its start: until it settles, the service holds a
 * call that may be about what it brings back (`Runner.restoring`), as upstream serves no call
 * while its launch restores. One waiting for the person — a file to be allowed — has settled.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreWorkspace
 * @upstream-differs the restore and the endpoint run apart, where upstream's launch restores in
 *   the one turn of its main thread the endpoint's calls wait behind
 */
export function restoringHere(done: Promise<void>): void {
  restores += 1;
  // Said at once by a window that has said itself already.
  if (lastRunner !== "") sendRunner(false);
  void done
    .catch(() => undefined)
    .then(() => {
      restores -= 1;
      if (lastRunner !== "") sendRunner(false);
    });
}

/**
 * Whether the reader can be in this window: a dump's window always; the Analysis Server's tab,
 * whose panels lie over the catalogue, only while one of them is up.
 *
 * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.focused
 */
export function holdsReader(): boolean {
  return tabHoldsFiles() || agentService.desk.focused() !== undefined;
}

function sendRunner(always: boolean): void {
  const places = agentService.desk.places();
  const runner: Runner = {
    ids: places.map((place) => place.id),
    focusedAt,
    holdsReader: holdsReader(),
    ...(restores > 0 ? { restoring: true } : {}),
    documents: places.map(describe),
  };
  const text = JSON.stringify(runner);
  if (!always && text === lastRunner) return;
  lastRunner = text;
  post({ type: "runner", from: me, runner });
  // The service hears which documents are here, when the window was in front, and whether the
  // reader can be in it: what it sends a call here by.
  agentBridge()?.service?.runner({
    ids: runner.ids,
    focusedAt,
    holdsReader: runner.holdsReader,
    ...(restores > 0 ? { restoring: true } : {}),
  });
}

/** A call the service sent this window, run against its documents, and answered. */
export async function runCall(service: AgentServiceBridge, message: RunnerCall): Promise<void> {
  const source = new CancelSource();
  running.set(message.id, source);
  try {
    // A part of a tool the service runs itself: answered here, outside the catalogue, and only
    // when the service asks for it as one.
    if (message.internal === true) {
      if (!INTERNAL_CALLS.has(message.tool)) throw new Error(`Unknown call: ${message.tool}`);
      const value = await ghidraNodeImageHere(
        agentService.desk,
        new AgentArguments(message.values, message.answerBound),
        source.signal
      );
      service.answer(message.id, { kind: "internal", value });
      return;
    }
    const answer = await agentService.runHere(message.tool, {
      tool: message.tool,
      arguments: new AgentArguments(message.values, message.answerBound),
      progress: (progress, total, text) => service.progress(message.id, progress, total, text),
      signal: source.signal,
    });
    service.answer(message.id, answer);
  } catch (error) {
    service.failed(
      message.id,
      error instanceof AgentToolError
        ? "tool"
        : error instanceof AgentCancelled
          ? "cancelled"
          : "other",
      error instanceof Error ? error.message : String(error)
    );
  } finally {
    running.delete(message.id);
    // A call may have opened or closed a document.
    sendRunner(false);
  }
}

function receiveAsRunner(message: Message): void {
  switch (message.type) {
    case "hello":
      sendRunner(true);
      return;
    case "runner": {
      // A window this one has not heard from yet has not heard from this one either.
      const known = others.has(message.from);
      others.set(message.from, message.runner);
      if (!known) sendRunner(true);
      othersChanged();
      return;
    }
    case "gone":
      others.delete(message.from);
      othersChanged();
      for (const [id, one] of asking) {
        if (one.runner !== message.from) continue;
        asking.delete(id);
        one.reject(new AgentToolError("The window holding that document was closed."));
      }
      return;
    case "ask":
      if (message.to === me) void answerAsk(message);
      return;
    case "asked": {
      const one = asking.get(message.id);
      asking.delete(message.id);
      if (message.error !== undefined) one?.reject(new AgentToolError(message.error));
      else one?.resolve(message.answer);
      return;
    }
    default:
      return;
  }
}

/**
 * A window of the workspace runs the agent's calls on its documents for the service, and tells it
 * which documents it holds and when it comes to the front — and describes the tools, which the
 * service lists as they are described here.
 */
export function runAgentCallsForHost(): void {
  if (!open(receiveAsRunner)) return;
  agentService.desk.others = otherWindows;
  const service = agentBridge()?.service;
  if (service !== undefined) {
    service.catalogue(agentService.catalogueOffer());
    service.onCall((call) => void runCall(service, call));
    service.onCancel((id) => running.get(id)?.cancel());
  }
  let scheduled = false;
  workspaceStore.subscribe(() => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      sendRunner(false);
    });
  });
  if (typeof window !== "undefined") {
    if (document.hasFocus()) focusedAt = Date.now();
    window.addEventListener("focus", () => {
      focusedAt = Date.now();
      sendRunner(false);
    });
    window.addEventListener("pagehide", () => post({ type: "gone", from: me }));
  }
  sendRunner(true);
}

// MARK: - The other windows of the workspace

/** The other windows of the workspace, as each last said what it holds. */
const others = new Map<string, Runner>();
/** Who hears another window say what it holds, or go. */
const othersListeners = new Set<() => void>();
const othersChanged = () => {
  for (const listener of othersListeners) listener();
};
/** The questions this window asked of another, by their id. */
const asking = new Map<
  string,
  { readonly runner: string; resolve: (answer: Json) => void; reject: (error: Error) => void }
>();
let nextAsk = 1;

/**
 * One of this window's documents as another window needs it: its name, the file it is, and —
 * for a part — the document it was taken out of, by the id that names it in every window.
 */
function describe(place: AgentPlace): ElsewhereDocument {
  const desk = agentService.desk;
  const pane = place.pane;
  const origin = place.state?.origin;
  const parent = origin === undefined ? undefined : desk.parentIdOf(origin);
  const file = pane === undefined ? undefined : fileIdentityOf(pane);
  return {
    id: place.id,
    name: place.name,
    slot: place.slot,
    ...(place.path === undefined ? {} : { path: place.path }),
    ...(file === undefined ? {} : { file }),
    ...(origin === undefined || parent === undefined
      ? {}
      : {
          part: {
            parent,
            source: [origin.sourceRange[0], origin.sourceRange[1]],
            keepsOffsets: origin.codec.keepsOffsets,
            decodes: decodes(origin.codec),
          },
        }),
  };
}

/**
 * The windows of the workspace that hold a document on screen, this one (`own`) among them, the
 * one in front first: the tabs a document's `tab` counts, as upstream counts only the tabs with a
 * document. This one is asked only for a document of its own on screen, and is always among them.
 *
 * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.labelled
 */
export function windowTabs(
  own: { readonly id: string; readonly focusedAt: number },
  others: Iterable<readonly [string, Runner]>
): string[] {
  const onScreen = (one: Runner) =>
    (one.documents ?? []).some((document) => document.slot !== "background");
  return [
    [own.id, own.focusedAt] as const,
    ...[...others]
      .filter(([, one]) => onScreen(one))
      .map(([id, one]) => [id, one.focusedAt] as const),
  ]
    .sort(([, one], [, other]) => other - one)
    .map(([id]) => id);
}

const tabs = (): string[] => windowTabs({ id: me, focusedAt }, others);

/**
 * The other windows, as this window's desk asks them (D7d).
 *
 * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.places
 * @upstream-differs each window says what it holds over a channel, and is asked about its trees
 * there, where upstream's desk walks every window in one process
 */
const otherWindows: OtherWindows = {
  documents() {
    const order = tabs();
    return [...others].flatMap(([id, one]) =>
      (one.documents ?? []).map((document) => ({ document, tab: order.indexOf(id) + 1 }))
    );
  },
  tab: () => tabs().indexOf(me) + 1,
  ask(document, query, values) {
    const runner = [...others].find(([, one]) => one.ids.includes(document))?.[0];
    if (runner === undefined) return Promise.reject(new AgentToolError(noSuchDocument(document)));
    const id = `${me}:${nextAsk++}`;
    return new Promise<Json>((resolve, reject) => {
      asking.set(id, { runner, resolve, reject });
      post({
        type: "ask",
        to: runner,
        id,
        document,
        query: query as AgentUefiRequest["query"],
        values,
      });
    });
  },
  changes(listener) {
    othersListeners.add(listener);
    return () => othersListeners.delete(listener);
  },
};

/** A question of one of this window's trees, from another window: answered from its worker. */
async function answerAsk(message: Extract<Message, { type: "ask" }>): Promise<void> {
  const { answer, error } = await answeredAsk(message, agentService.desk.places());
  post({ type: "asked", id: message.id, answer, error });
}

/**
 * What this window answers another's question `message` of the tree of one of `places`: the
 * worker's answer, the sites an annotation's question finds named where the tree is, or the
 * reason it could not.
 */
export async function answeredAsk(
  message: {
    readonly document: string;
    readonly query: AgentUefiRequest["query"];
    readonly values: { readonly [key: string]: Json };
  },
  places: readonly AgentPlace[]
): Promise<{ readonly answer: Json; readonly error: string | undefined }> {
  try {
    const place = places.find((one) => one.id === message.document);
    if (place === undefined) throw new AgentToolError(noSuchDocument(message.document));
    const pane = place.onScreenOrBackground();
    await readyFirmware(pane);
    const response = await askUefiAgent(pane, {
      query: message.query,
      values: message.values,
      answerBound: 1 << 20,
      contentVersion: place.document.contentGeneration,
    });
    const answer = (response.answer ?? null) as Json;
    return {
      answer:
        message.query === "uefi_annotation" && response.error === undefined
          ? await withSitesNamed(pane, message.values, answer)
          : answer,
      error: response.error,
    };
  } catch (error) {
    return { answer: null, error: error instanceof Error ? error.message : String(error) };
  }
}
