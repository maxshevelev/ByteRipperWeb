import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AGENT_CLIENTS,
  type AgentClient,
  clientReviewStart,
  clientTitle,
} from "@/core/agent/agentClientConfiguration";
import type {
  CodeAnalysisChoice,
  CodeAnalysisState,
} from "@/core/codeAnalysis/codeAnalysisLocation";
import type {
  CodeAnalysisSettingsAnswer,
  CodeAnalysisShownSettings,
} from "@/core/codeAnalysis/codeAnalysisShell";
import { serverAddressOf } from "@/core/codeAnalysis/tokenTransport";
import { TOPIC, topicLink } from "@/core/help/helpIds";
import { L } from "@/core/localization/localization";
import {
  askReviewAgents,
  chooseCodeAnalysisServer,
  codeAnalysisStore,
  connectCodeAnalysis,
  connectToByteRipperServer,
  openByteRipperServerSite,
  removeCodeAnalysisToken,
} from "@/state/codeAnalysisStore";
import { askConfirm } from "@/state/confirmStore";
import { createStore } from "@/state/store";
import { useStore } from "@/state/useStore";
import { CodeReadinessDisplay, useShowsCodeReadiness } from "@/tools/codeReadinessDisplay";
import { CodeRevisionSeen } from "@/ui/code/codeRevisionSeen";
import { HelpButton } from "@/ui/help/HelpButton";
import { CopyableText } from "@/ui/settings/CopyableText";
import { IdenticalGlyph } from "@/ui/shell/ToolbarIcons";
import { DisclosureChevron } from "@/ui/toolPanel/DisclosureChevron";

/**
 * One line on where the analyses are read from now.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.statusText
 * @upstream-differs "this PC" for "this Mac" (the owner's decision, 2026-12-18)
 */
export function codeAnalysisStatusText(state: CodeAnalysisState, copyingList = false): string {
  switch (state.kind) {
    case "local":
      return L("No token: only the analyses copied to this PC are shown.");
    case "connecting":
      return L("Connecting to the analysis server…");
    case "connected":
      return copyingList
        ? L("Connected. The list of analyses is being loaded…")
        : L("Connected. Analyses are read from the server and follow it.");
    case "refused":
      // The reason is the whole story — a token the server does not know, a right it lacks — so
      // it leads the line.
      return L("%1$@ What this PC has read is shown.", state.reason);
    case "unreachable":
      return L("The server cannot be reached; what this PC has read is shown. %1$@", state.reason);
  }
}

/**
 * Whether the line says something went wrong, and is drawn in the colour of a problem.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.refresh
 */
export const codeAnalysisStatusIsBad = (state: CodeAnalysisState): boolean =>
  state.kind === "refused" || state.kind === "unreachable";

/**
 * What the tab shows of the token: that one is kept, never its text — in the token field's place,
 * with **Remove Token…** beside it.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.showsKeptToken
 * @upstream-differs read from the settings the shell tells the page, not from the view
 */
export function codeAnalysisShowsKeptToken(
  settings: CodeAnalysisShownSettings | undefined,
  address: string
): boolean {
  if (settings === undefined) return false;
  if (settings.choice === "byteripper") return settings.byteRipperTokenKept;
  // For text that is no address yet, whether there is a token.
  // @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.hasToken
  const typed = serverAddressOf(address);
  return settings.tokenKept && (typed === undefined || typed === settings.tokenAddress);
}

/**
 * What the tab's server rows show: the kept token where the tab names the server it is for;
 * another server's has to be entered. Connect stands where there is something to connect: a token
 * typed, an address whose token is kept, or a server that is not reached, to be tried at once.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.showToken
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.canConnect
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.controlTextDidChange
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.showsAddress
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.showsChoice
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.showsGetToken
 */
export function codeAnalysisServerRows(
  settings: CodeAnalysisShownSettings | undefined,
  state: CodeAnalysisState | undefined,
  address: string,
  token: string
): {
  readonly choice: boolean;
  readonly address: boolean;
  readonly keptToken: boolean;
  readonly getToken: boolean;
  readonly connect: "hidden" | "disabled" | "enabled";
} {
  const builtIn = settings?.choice === "byteripper";
  const keptToken = codeAnalysisShowsKeptToken(settings, address);
  const reached = state?.kind === "connected";
  return {
    choice: settings?.offersByteRipper === true,
    address: !builtIn,
    keptToken,
    getToken: builtIn && !keptToken,
    connect:
      keptToken && reached && (builtIn || address.trim() === settings?.serverAddress)
        ? "hidden"
        : keptToken || token.trim() !== ""
          ? "enabled"
          : "disabled",
  };
}

/**
 * Connect's request: the server at the address typed, with the token typed — and with none when
 * the field is left empty, so that the token already kept is used.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.connect
 * @upstream-differs an empty token is left out of the request rather than sent as an empty string,
 * so the page sends no token it has not been given
 */
export function codeAnalysisConnection(
  serverAddress: string,
  tokenField: string
): { readonly serverAddress: string; readonly token?: string } {
  return tokenField === "" ? { serverAddress } : { serverAddress, token: tokenField };
}

/** A failure the bridge threw, in the words it carried. */
const refusalOf = (error: unknown): CodeAnalysisSettingsAnswer => ({
  ok: false,
  refusal: "other",
  message: error instanceof Error ? error.message : String(error),
});

/** The connection's state as words go: a broadcast of the same state again is not a change. */
const stateKey = (state: CodeAnalysisState | undefined): string =>
  state === undefined
    ? ""
    : state.kind === "refused" || state.kind === "unreachable"
      ? `${state.kind}:${state.reason}`
      : state.kind === "connected"
        ? `connected:${state.store}`
        : state.kind;

/**
 * What the tab holds that the shell does not, for the window's life rather than the tab's, as
 * upstream's view controller keeps its fields while Settings is closed and opened again: the
 * address typed (undefined while it is the kept one), and a change the client refused, said until
 * the connection's state changes or the person acts again.
 *
 * @web-only a page store, the dialog's tab being made again each time it is shown
 */
export interface CodeAnalysisTabDraft {
  readonly address: string | undefined;
  readonly failure: { readonly message: string; readonly under: string } | undefined;
}

const NO_DRAFT: CodeAnalysisTabDraft = { address: undefined, failure: undefined };

export const codeAnalysisTabDraft = createStore<CodeAnalysisTabDraft>(NO_DRAFT);

/** Forgets what the tab held: a test's clean slate. */
export function resetCodeAnalysisTabDraft(): void {
  codeAnalysisTabDraft.update(() => NO_DRAFT);
}

/** The refusal to show now: none once the connection has said something new since. */
export function codeAnalysisShownFailure(
  draft: CodeAnalysisTabDraft,
  state: CodeAnalysisState | undefined
): string | undefined {
  return draft.failure !== undefined && draft.failure.under === stateKey(state)
    ? draft.failure.message
    : undefined;
}

/**
 * Records how a change was answered: a refusal is said under the state it was made in.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.say
 * @upstream-differs the words come from the shell, which put a failure of its own in words a page
 * may see (`codeAnalysisPublicError`); upstream's `words` is the shell's half
 */
function answered(answer: CodeAnalysisSettingsAnswer): CodeAnalysisSettingsAnswer {
  const under = stateKey(codeAnalysisStore.getSnapshot().status?.state);
  codeAnalysisTabDraft.update((now) => ({
    ...now,
    failure: answer.ok ? undefined : { message: answer.message, under },
  }));
  return answer;
}

const asked = (request: Promise<CodeAnalysisSettingsAnswer>): Promise<CodeAnalysisSettingsAnswer> =>
  request.then(answered, (error: unknown) => answered(refusalOf(error)));

/** **Connect**, clicked. */
export function connectFromTab(
  address: string,
  tokenField: string
): Promise<CodeAnalysisSettingsAnswer> {
  codeAnalysisTabDraft.update((now) => ({ ...now, failure: undefined }));
  const connection = codeAnalysisConnection(address, tokenField);
  return asked(connectCodeAnalysis(connection.serverAddress, connection.token));
}

/** **Connect**, clicked while the ByteRipper server is chosen. */
export function connectToByteRipperFromTab(
  tokenField: string
): Promise<CodeAnalysisSettingsAnswer> {
  codeAnalysisTabDraft.update((now) => ({ ...now, failure: undefined }));
  return asked(connectToByteRipperServer(tokenField === "" ? undefined : tokenField));
}

/**
 * The other server, chosen.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.choiceChanged
 */
export function chooseServerFromTab(
  choice: CodeAnalysisChoice
): Promise<CodeAnalysisSettingsAnswer> {
  codeAnalysisTabDraft.update((now) => ({ ...now, failure: undefined }));
  return asked(chooseCodeAnalysisServer(choice));
}

/**
 * What the confirmation's button does: the token is deleted and the server left; the address and
 * the copy stay.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.removeToken
 */
export function removeTokenFromTab(): Promise<CodeAnalysisSettingsAnswer> {
  codeAnalysisTabDraft.update((now) => ({ ...now, failure: undefined }));
  return asked(removeCodeAnalysisToken());
}

/**
 * **Remove Token…**, clicked. The server shows a token's text once, so one removed by a slip is
 * gone: asked first.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.askToRemoveToken
 * @upstream-differs the app's own confirmation dialog for upstream's sheet; "this PC" for "this
 * Mac" (the owner's decision, 2026-12-18)
 */
export async function askToRemoveToken(): Promise<void> {
  const yes = await askConfirm({
    title: L("Remove the token from this PC?"),
    message: L(
      "ByteRipper disconnects from the server and shows only the analyses copied to this PC. To connect again, a token has to be entered."
    ),
    confirmLabel: L("Remove Token"),
    destructive: true,
  });
  if (yes) await removeTokenFromTab();
}

/**
 * The clients a review can be started in.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewClients
 */
export const REVIEW_CLIENTS: readonly AgentClient[] = AGENT_CLIENTS.filter(
  (client) => clientReviewStart(client) !== undefined
);

/**
 * Where the chosen client is kept between launches.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewClientKey
 * @upstream-differs the page's `localStorage`, as the disclosure's state
 */
export const REVIEW_CLIENT_KEY = "CodeAnalysisReviewClient";

/** The client chosen in this page; undefined until one is, the kept choice standing for it. */
const reviewClientChoice = createStore<AgentClient | undefined>(undefined);

/** The client kept, or the first of them. */
function keptReviewClient(): AgentClient {
  let kept: string | null | undefined;
  try {
    kept = globalThis.localStorage?.getItem(REVIEW_CLIENT_KEY);
  } catch {
    // A page without storage starts from the first.
  }
  return REVIEW_CLIENTS.find((client) => client === kept) ?? "claudeCode";
}

/**
 * Chooses a client, as the menu does, and keeps the choice.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewClientChanged
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.chooseReviewClientForTesting
 */
export function chooseReviewClient(client: AgentClient): void {
  try {
    globalThis.localStorage?.setItem(REVIEW_CLIENT_KEY, client);
  } catch {
    // A page without storage keeps the choice for this page alone.
  }
  reviewClientChoice.update(() => client);
}

/**
 * Where the disclosure's state is kept between launches.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewAgentsExpandedKey
 * @upstream-differs the page's `localStorage`, which every window of the shell shares, for
 * upstream's user defaults
 */
export const REVIEW_AGENTS_EXPANDED_KEY = "CodeAnalysisReviewAgentsExpanded";

/**
 * Whether the commands are shown under the block's title: folded away unless the person opened
 * it before.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewAgentsExpanded
 */
export function reviewAgentsExpanded(): boolean {
  try {
    return globalThis.localStorage?.getItem(REVIEW_AGENTS_EXPANDED_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * The disclosure's state as the tab draws it, told to the tab on screen when it moves; undefined
 * until it first moves, the kept choice standing for it.
 */
const reviewAgentsExpansion = createStore<boolean | undefined>(undefined);

/**
 * Opens or folds the commands, as a click on the triangle or on the title does, and keeps the
 * choice for the next tab.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.toggleReviewAgentsForTesting
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewAgentsTitleClicked
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewAgentsToggled
 * @upstream-differs the dialog takes the block's height by itself, where upstream's window is
 * fitted to the tab (`fitToCurrentTab`)
 */
export function toggleReviewAgents(): void {
  const expanded = !(reviewAgentsExpansion.getSnapshot() ?? reviewAgentsExpanded());
  try {
    globalThis.localStorage?.setItem(REVIEW_AGENTS_EXPANDED_KEY, expanded ? "true" : "false");
  } catch {
    // A page without storage keeps the choice for this tab alone.
  }
  reviewAgentsExpansion.update(() => expanded);
}

/**
 * Whether the block shows: hidden until the shell says a review can be started. For the window's
 * life, as upstream's view controller keeps it while Settings is closed and opened again.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewAgents
 */
export const reviewAgentsShown = createStore<boolean>(false);

/** The question under way, which a newer one, or the tab's end, cancels. */
let reviewCheck: { cancel(): void } | undefined;

/**
 * Asks the server for its kit again and shows or hides the commands. Not connected, they are
 * hidden at once and nothing is asked; while the question waits, the block stays as it is.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.checkReviewAgents
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewCheck
 * @upstream-differs the page's half: the shell fetches the kit and answers whether the block
 * shows (`reviewAgents`); a question the shell could not answer hides it
 */
export function checkReviewAgents(state: CodeAnalysisState | undefined): void {
  stopCheckingReviewAgents();
  if (state?.kind !== "connected") {
    if (reviewAgentsShown.getSnapshot()) reviewAgentsShown.update(() => false);
    return;
  }
  let cancelled = false;
  const asked = askReviewAgents();
  reviewCheck = {
    cancel: () => {
      cancelled = true;
      asked.cancel();
    },
  };
  const show = (shown: boolean): void => {
    if (cancelled) return;
    reviewCheck = undefined;
    if (reviewAgentsShown.getSnapshot() !== shown) reviewAgentsShown.update(() => shown);
  };
  asked.answer.then(show, () => show(false));
}

/** Ends the question under way, as upstream's `deinit` cancels its task. */
export function stopCheckingReviewAgents(): void {
  reviewCheck?.cancel();
  reviewCheck = undefined;
}

/** Forgets what the block showed: a test's clean slate. */
export function resetReviewAgentsForTesting(): void {
  stopCheckingReviewAgents();
  reviewAgentsShown.update(() => false);
  reviewAgentsExpansion.update(() => undefined);
  reviewClientChoice.update(() => undefined);
}

/**
 * How to start the session that runs this PC's reviews, under a disclosure triangle. What it
 * does and what it needs is the help page's to say. A prompt's command is never given to a client
 * as it starts: Claude Code knows a server's prompts only after connecting to it, and answers
 * "Unknown command".
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.buildReviewAgents
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewAgentsBody
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewAgentsDisclosure
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewClient
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewClientMenu
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewStartLabel
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewStartText
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.showReviewClient
 */
function ReviewAgents({ expanded }: { readonly expanded: boolean }) {
  const client = useStore(reviewClientChoice) ?? keptReviewClient();
  const start = clientReviewStart(client);
  return (
    // help: settings.code-analysis.review-agents
    <div className="settings-review-agents">
      {/* One button over the triangle and the title: a click on either opens or folds. */}
      <button
        type="button"
        className="settings-review-agents-header"
        aria-expanded={expanded}
        title={L("Show or hide how to start the review agents")}
        onClick={toggleReviewAgents}
      >
        <span className="settings-review-agents-disclosure" aria-hidden="true">
          <DisclosureChevron open={expanded} />
        </span>
        <span className="settings-review-agents-title">{L("Review agents")}</span>
      </button>
      {expanded ? (
        <div className="settings-review-agents-body">
          <div className="settings-row">
            <label htmlFor="settings-review-client">{L("Client:")}</label>
            <select
              id="settings-review-client"
              className="settings-select"
              value={client}
              title={L("The program the review agents run in")}
              onChange={(event) => chooseReviewClient(event.target.value as AgentClient)}
            >
              {REVIEW_CLIENTS.map((one) => (
                <option key={one} value={one}>
                  {clientTitle(one)}
                </option>
              ))}
            </select>
          </div>
          {start === undefined ? null : (
            <>
              <p className="settings-review-agents-text">
                {start.kind === "command"
                  ? L("Type this command in the session, then say which module to review:")
                  : L("Send this message in the session, then say which module to review:")}
              </p>
              <CopyableText text={start.text} copyHelp={L("Copy to the clipboard")} />
            </>
          )}
          <p className="settings-review-agents-text">
            {L("The session gives each module to an agent of its own and checks the result.")}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The Code Analysis tab of the Settings window, the desktop shell's only: the analysis server's
 * address and token, and whether it is reached. A token the shell keeps is shown as kept, never
 * its text, and can be removed: the tab then says that only the copy on this machine is read.
 *
 * Under the status line, while a review can be started, how to start the review agents; under it
 * the Display group's two switches — the readiness circle and the New marks.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.location
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.viewWillAppear
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.refresh
 * @upstream-differs without upstream's caption under the heading; the token's caption says where
 * the system cannot encrypt a token; "PC" for "Mac" (the owner's decision, 2026-12-18)
 */
export function CodeAnalysisTab() {
  const snapshot = useStore(codeAnalysisStore);
  const draft = useStore(codeAnalysisTabDraft);
  const showsReadiness = useShowsCodeReadiness();
  const tracksNewMarks = useSyncExternalStore(
    CodeRevisionSeen.observeTracking,
    CodeRevisionSeen.tracksNewMarks,
    CodeRevisionSeen.tracksNewMarks
  );
  const showsReviewAgents = useStore(reviewAgentsShown);
  const expanded = useStore(reviewAgentsExpansion) ?? reviewAgentsExpanded();
  const { settings, status } = snapshot;
  // The token typed stays in the field alone, never in a store; it goes once it is kept.
  const [token, setToken] = useState("");
  // Asked again when the tab is shown and whenever the connection's state changes, as upstream's
  // `refresh` runs on `viewWillAppear` and on `CodeAnalysisLocation.didChange`. Its runs after
  // Connect and after the token's removal are these too: here the state they lead to comes from
  // the shell after them, not at once.
  // And when the account's level changes: it can while the connection stays.
  // @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.accessObserver
  const refreshKey = `${stateKey(status?.state)}|${status?.doubtful === true}|${JSON.stringify(status?.agentAccess)}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the state
  useEffect(() => {
    checkReviewAgents(codeAnalysisStore.getSnapshot().status?.state);
  }, [refreshKey]);
  useEffect(() => stopCheckingReviewAgents, []);
  // The server changed in another window: what was typed here was for the one before it. The
  // address this tab connects to is no such change.
  // @web-only upstream has one settings window
  const typedFor = useRef<
    { choice?: CodeAnalysisChoice | undefined; address?: string | undefined } | undefined
  >(undefined);
  const choiceNow = settings?.choice;
  const addressNow = settings?.serverAddress;
  useEffect(() => {
    if (choiceNow === undefined && addressNow === undefined) return;
    const before = typedFor.current;
    typedFor.current = { choice: choiceNow, address: addressNow };
    if (before === undefined) return;
    if (before.choice !== choiceNow || before.address !== addressNow) setToken("");
  }, [choiceNow, addressNow]);

  if (!snapshot.available) return null;
  const address = draft.address ?? settings?.serverAddress ?? "";
  const rows = codeAnalysisServerRows(settings, status?.state, address, token);
  const tokenCanBeKept = settings?.tokenCanBeKept !== false;
  const failure = codeAnalysisShownFailure(draft, status?.state);
  const statusLine =
    failure ??
    (status === undefined ? "" : codeAnalysisStatusText(status.state, status.copyingList));
  const bad =
    failure !== undefined || (status !== undefined && codeAnalysisStatusIsBad(status.state));

  const connect = (): void => {
    // What was typed while another address stood there is not for this one.
    const typed = rows.keptToken ? "" : token;
    if (rows.address) typedFor.current = { ...typedFor.current, address: address.trim() };
    const answered = rows.address
      ? connectFromTab(address, typed)
      : connectToByteRipperFromTab(typed);
    void answered.then((answer) => {
      if (answer.ok) setToken("");
    });
  };

  const choose = (choice: CodeAnalysisChoice): void => {
    // What was typed for one server is not for the other.
    setToken("");
    void chooseServerFromTab(choice);
  };

  return (
    <section className="settings-code-analysis">
      {/* help: settings.code-analysis */}
      <div className="settings-first-row">
        <p className="settings-group-label">{L("Analysis server")}</p>
        <HelpButton link={topicLink(TOPIC.codeAnalyses)} />
      </div>
      {/* help: settings.code-analysis.server */}
      {rows.choice ? (
        <div className="settings-code-analysis-choice" role="radiogroup">
          <label
            className="settings-check"
            title={L("Read the analyses from the server ByteRipper comes with")}
          >
            <input
              type="radio"
              name="settings-code-analysis-choice"
              checked={!rows.address}
              onChange={() => choose("byteripper")}
            />
            {L("ByteRipper server")}
          </label>
          <label
            className="settings-check"
            title={L("Read the analyses from a server whose address you enter")}
          >
            <input
              type="radio"
              name="settings-code-analysis-choice"
              checked={rows.address}
              onChange={() => choose("own")}
            />
            {L("Your own server")}
          </label>
        </div>
      ) : null}
      <div className="settings-grid settings-code-analysis-server">
        {rows.address ? (
          <>
            <label htmlFor="settings-code-analysis-address">{L("Address:")}</label>
            <input
              id="settings-code-analysis-address"
              type="text"
              className="settings-code-analysis-field"
              placeholder="http://100.64.0.7:8765"
              title={L("The analysis server's address, as http://host:port")}
              spellCheck={false}
              autoComplete="off"
              value={address}
              onChange={(event) => {
                const typed = event.target.value;
                codeAnalysisTabDraft.update((now) => ({ ...now, address: typed }));
              }}
            />
          </>
        ) : null}
        {rows.keptToken ? (
          <>
            <span className="settings-grid-label">{L("Token:")}</span>
            <div className="settings-code-analysis-field settings-code-analysis-kept">
              <span className="settings-code-analysis-kept-mark" aria-hidden="true">
                <IdenticalGlyph />
              </span>
              <span>{L("Kept on this PC")}</span>
              <button
                type="button"
                title={L("Delete the token from this PC and disconnect from the server")}
                onClick={() => void askToRemoveToken()}
              >
                {L("Remove Token…")}
              </button>
            </div>
          </>
        ) : (
          <>
            <label htmlFor="settings-code-analysis-token">{L("Token:")}</label>
            <input
              id="settings-code-analysis-token"
              type="password"
              className="settings-code-analysis-field"
              title={L("The token made for this PC in the server's console")}
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
          </>
        )}
        {rows.connect === "hidden" ? null : (
          <button
            type="button"
            className="settings-code-analysis-connect"
            title={L("Read the analyses from this server")}
            disabled={rows.connect === "disabled"}
            onClick={connect}
          >
            {L("Connect")}
          </button>
        )}
        {rows.getToken ? (
          <button
            type="button"
            className="settings-code-analysis-get-token"
            title={L(
              "Open the server's site in the browser: a token is made there, in your account"
            )}
            onClick={() => void openByteRipperServerSite()}
          >
            {L("Get Token…")}
          </button>
        ) : null}
      </div>
      {tokenCanBeKept ? null : (
        <p className="settings-caption">
          {L("The system offers no encryption to keep the token with.")}
        </p>
      )}
      <p className={bad ? "settings-caption settings-bad" : "settings-caption"} role="status">
        {statusLine}
      </p>
      {showsReviewAgents ? <ReviewAgents expanded={expanded} /> : null}
      <CodeAnalysisDisplay showsReadiness={showsReadiness} tracksNewMarks={tracksNewMarks} />
    </section>
  );
}

/**
 * The Display group: whether the UEFI tree draws the readiness circle after an analysed module,
 * and whether the Code panel marks what a new revision changed as New. Each written where it is
 * read (`CodeReadinessDisplay`, `CodeRevisionSeen`), and told to the panels on screen.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.readinessChanged
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.newMarksChanged
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.showsReadinessShown
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.tracksNewMarksShown
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.toggleReadinessForTesting
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.toggleNewMarksForTesting
 * @upstream-differs a component, read by its markup in a test rather than through a checkbox
 * property
 */
function CodeAnalysisDisplay({
  showsReadiness,
  tracksNewMarks,
}: {
  readonly showsReadiness: boolean;
  readonly tracksNewMarks: boolean;
}) {
  return (
    <div className="settings-code-analysis-display">
      <p className="settings-group-label">{L("Display")}</p>
      {/* help: settings.code-analysis.readiness */}
      <label
        className="settings-check"
        title={L(
          "In the UEFI tree, a circle after an analysed module: empty, half filled or filled as its review progresses"
        )}
      >
        <input
          id="settings-code-analysis-readiness"
          type="checkbox"
          checked={showsReadiness}
          onChange={(event) => CodeReadinessDisplay.set(event.target.checked)}
        />
        {L("Show how far a module's review has got")}
      </label>
      {/* help: settings.code-analysis.new-marks */}
      <label
        className="settings-check"
        title={L(
          "The Code panel marks the functions and descriptions a newer revision changed until they are opened"
        )}
      >
        <input
          id="settings-code-analysis-new-marks"
          type="checkbox"
          checked={tracksNewMarks}
          onChange={(event) => CodeRevisionSeen.set(event.target.checked)}
        />
        {L("Mark what a new revision changed as New")}
      </label>
    </div>
  );
}
