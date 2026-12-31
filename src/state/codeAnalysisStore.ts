import type { CodeAnalysisChoice } from "@/core/codeAnalysis/codeAnalysisLocation";
import type {
  CodeAnalysisSettingsAnswer,
  CodeAnalysisShownSettings,
  CodeAnalysisStatus,
} from "@/core/codeAnalysis/codeAnalysisShell";
import { appLanguage, L } from "@/core/localization/localization";
import { type CodeAnalysisBridge, codeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import { languageStore } from "@/state/settingsStore";
import { createStore } from "@/state/store";

/**
 * What the page knows of the code-analysis client, which runs in the desktop shell's main process
 * (`desktop/codeAnalysis.cjs`): the connection's state, the settings as a page is shown them, and
 * a count that goes up each time the mirror changes, with the modules it named. In a browser the
 * client does not exist, and this stays empty: `available` false, nothing asked.
 *
 * Settings ▸ Code Analysis (G137) and the code badge (G138) read it.
 *
 * @web-only the page's view of the shell's one client; upstream's views read
 * `CodeAnalysisLocation.shared` and hear its `didChange`
 */
export interface CodeAnalysisSnapshot {
  /** Whether the page runs in the shell, which has a client. */
  readonly available: boolean;
  readonly status: CodeAnalysisStatus | undefined;
  readonly settings: CodeAnalysisShownSettings | undefined;
  /** Goes up on every change of the mirror: what a reader of it re-reads on. */
  readonly changes: number;
  /** The modules the last change named (hex), or undefined when it may be any of them. */
  readonly changedModules: readonly string[] | undefined;
}

const EMPTY: CodeAnalysisSnapshot = {
  available: false,
  status: undefined,
  settings: undefined,
  changes: 0,
  changedModules: undefined,
};

export const codeAnalysisStore = createStore<CodeAnalysisSnapshot>(EMPTY);

/**
 * Whether there is a server to show: a token is kept for the one chosen. Without one there is no
 * Analysis Server tab, no command for it and no cloud.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.offersAnalysisServer
 * @upstream-differs false until the shell has said how the server stands
 */
export function offersAnalysisServer(): boolean {
  const { available, status } = codeAnalysisStore.getSnapshot();
  return available && status !== undefined && status.state.kind !== "local";
}

let following: (() => void) | undefined;
let followed: CodeAnalysisBridge | undefined;

/**
 * Starts hearing the shell's client: tells it the page's language, now and whenever it changes,
 * so that the reasons it gives are in it; asks its state and settings once, and follows them from
 * then on. Nothing in a browser. Called again, it does nothing.
 */
export function followCodeAnalysis(bridge = codeAnalysisBridge()): void {
  if (bridge === undefined || followed === bridge) return;
  following?.();
  followed = bridge;
  codeAnalysisStore.update(() => ({ ...EMPTY, available: true }));
  const stops = [
    bridge.onStatus((status) => codeAnalysisStore.update((now) => ({ ...now, status }))),
    bridge.onSettings((settings) => codeAnalysisStore.update((now) => ({ ...now, settings }))),
    bridge.onChanged((modules) =>
      codeAnalysisStore.update((now) => ({
        ...now,
        changes: now.changes + 1,
        changedModules: modules ?? undefined,
      }))
    ),
  ];
  const tellLanguage = (): void => {
    void bridge.request({ op: "language", language: appLanguage() }).catch(() => undefined);
  };
  stops.push(languageStore.subscribe(tellLanguage));
  following = () => {
    for (const stop of stops) stop();
  };
  // Told before the state is asked: the state comes back in the page's words.
  tellLanguage();
  // Asking is what makes the shell tell this page its changes; the answers are only taken while
  // nothing newer has been heard.
  void bridge.request({ op: "status" }).then(
    (status) =>
      codeAnalysisStore.update((now) => (now.status === undefined ? { ...now, status } : now)),
    () => undefined
  );
  void bridge.request({ op: "settings" }).then(
    (settings) =>
      codeAnalysisStore.update((now) => (now.settings === undefined ? { ...now, settings } : now)),
    () => undefined
  );
}

/** Stops hearing the shell's client, and forgets what it said: a test's clean slate. */
export function stopFollowingCodeAnalysis(): void {
  following?.();
  following = undefined;
  followed = undefined;
  codeAnalysisStore.update(() => EMPTY);
}

/** The answer where there is no shell to ask. */
const NO_CLIENT: CodeAnalysisSettingsAnswer = {
  ok: false,
  refusal: "other",
  message: "No code-analysis client in a browser.",
};

/**
 * Connects to the server at `serverAddress` with `token`, kept by the shell from then on, or,
 * left out, with the token already kept. The token goes to the shell and is never read back.
 */
export async function connectCodeAnalysis(
  serverAddress: string,
  token?: string
): Promise<CodeAnalysisSettingsAnswer> {
  const bridge = followed ?? codeAnalysisBridge();
  if (bridge === undefined) return NO_CLIENT;
  return bridge.request(
    token === undefined ? { op: "connect", serverAddress } : { op: "connect", serverAddress, token }
  );
}

/** Connects to the ByteRipper server with `token`, or, left out, the one the shell keeps for it. */
export async function connectToByteRipperServer(
  token?: string
): Promise<CodeAnalysisSettingsAnswer> {
  const bridge = followed ?? codeAnalysisBridge();
  if (bridge === undefined) return NO_CLIENT;
  return bridge.request(
    token === undefined ? { op: "connectToByteRipper" } : { op: "connectToByteRipper", token }
  );
}

/** Reads the other server: the ByteRipper server, or the person's own. */
export async function chooseCodeAnalysisServer(
  choice: CodeAnalysisChoice
): Promise<CodeAnalysisSettingsAnswer> {
  const bridge = followed ?? codeAnalysisBridge();
  if (bridge === undefined) return NO_CLIENT;
  return bridge.request({ op: "choose", choice });
}

/** Opens the ByteRipper server's site, where a token is made, in the browser. */
export async function openByteRipperServerSite(): Promise<void> {
  await (followed ?? codeAnalysisBridge())?.request({ op: "getToken" });
}

/**
 * What the app calls the server read: a person's own by its address; "" until the settings are
 * known.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.serverName
 */
export function codeAnalysisServerName(settings: CodeAnalysisShownSettings | undefined): string {
  if (settings === undefined) return "";
  return settings.choice === "byteripper" ? L("ByteRipper server") : settings.serverAddress;
}

/** Deletes the token the shell keeps, which disconnects; the address and the copy stay. */
export async function removeCodeAnalysisToken(): Promise<CodeAnalysisSettingsAnswer> {
  const bridge = followed ?? codeAnalysisBridge();
  if (bridge === undefined) return NO_CLIENT;
  return bridge.request({ op: "removeToken" });
}

/** The review agents' questions asked so far: each one's name for `cancel`. */
let reviewAgentCalls = 0;

/**
 * Asks the shell whether Settings ▸ Code Analysis shows how to start the review agents: the shell
 * asks the server for its kit again and answers with that alone — no kit, no address, no token.
 * `cancel` ends the question there too; its answer is then never told. False in a browser.
 */
export function askReviewAgents(): { readonly answer: Promise<boolean>; cancel(): void } {
  const bridge = followed ?? codeAnalysisBridge();
  if (bridge === undefined) return { answer: Promise.resolve(false), cancel: () => {} };
  reviewAgentCalls += 1;
  const call = `review-agents-${reviewAgentCalls}`;
  let settled = false;
  const answer = bridge.request({ op: "reviewAgents", call }).then((shown) => {
    if (typeof shown !== "boolean") throw new Error("Not an answer about the review agents.");
    return shown;
  });
  const settle = (): void => {
    settled = true;
  };
  answer.then(settle, settle);
  return {
    answer,
    cancel: () => {
      if (!settled) void bridge.request({ op: "cancel", call }).catch(() => undefined);
    },
  };
}
