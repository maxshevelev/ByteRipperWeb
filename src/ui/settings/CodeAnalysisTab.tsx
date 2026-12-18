import { useState } from "react";
import type { CodeAnalysisMode, CodeAnalysisState } from "@/core/codeAnalysis/codeAnalysisLocation";
import type { CodeAnalysisChoiceAnswer } from "@/core/codeAnalysis/codeAnalysisShell";
import { TOPIC, topicLink } from "@/core/help/helpIds";
import { L } from "@/core/localization/localization";
import { chooseCodeAnalysis, codeAnalysisStore } from "@/state/codeAnalysisStore";
import { createStore } from "@/state/store";
import { useStore } from "@/state/useStore";
import { HelpButton } from "@/ui/help/HelpButton";

/**
 * One line on where the analyses are read from now.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.statusText
 * @upstream-differs "off" where upstream has `local`, in words of the web's own: the shell keeps no
 * store of its own, so without a server there is nothing to read; "this PC" for "this Mac"
 */
export function codeAnalysisStatusText(state: CodeAnalysisState): string {
  switch (state.kind) {
    case "off":
      return L("No analysis server is chosen: there are no code analyses to read.");
    case "connecting":
      return L("Connecting to the analysis server…");
    case "connected":
      return L("Connected. Analyses are read from the server and follow it.");
    case "refused":
      // The reason is the whole story — no token kept, a token the server does not know, a right
      // it lacks — so it leads the line.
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
 * The choice Connect makes: the server at the address typed, with the token typed — and with none
 * when the field is left empty, so the token already kept stays. The token is never read back, so
 * an empty field is the only way to keep it.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.connect
 * @upstream-differs an empty token is left out of the request rather than sent as an empty string,
 * so the page sends no token it has not been given
 */
export function codeAnalysisConnection(
  serverAddress: string,
  tokenField: string
): { readonly mode: "server"; readonly serverAddress: string; readonly token?: string } {
  return tokenField === ""
    ? { mode: "server", serverAddress }
    : { mode: "server", serverAddress, token: tokenField };
}

/** Connect's request, made through the shell's client. @web-only the IPC half of `connect` */
export function connectCodeAnalysis(
  serverAddress: string,
  tokenField: string
): Promise<CodeAnalysisChoiceAnswer> {
  const choice = codeAnalysisConnection(serverAddress, tokenField);
  return chooseCodeAnalysis(choice.mode, choice.serverAddress, choice.token);
}

/** A failure the bridge threw, in the words it carried. */
const refusalOf = (error: unknown): CodeAnalysisChoiceAnswer => ({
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
 * upstream's view controller keeps it while Settings is closed and opened again: the choice being
 * made before Connect, the address typed (undefined while it is the kept one), and a choice the
 * client refused, said until the connection's state changes or the person acts again.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.pendingMode
 * @upstream-differs a page store, the dialog's tab being made again each time it is shown
 */
export interface CodeAnalysisTabDraft {
  readonly pending: CodeAnalysisMode | undefined;
  readonly address: string | undefined;
  readonly failure: { readonly message: string; readonly under: string } | undefined;
}

const NO_DRAFT: CodeAnalysisTabDraft = {
  pending: undefined,
  address: undefined,
  failure: undefined,
};

export const codeAnalysisTabDraft = createStore<CodeAnalysisTabDraft>(NO_DRAFT);

/** Forgets what the tab held: a test's clean slate. */
export function resetCodeAnalysisTabDraft(): void {
  codeAnalysisTabDraft.update(() => NO_DRAFT);
}

// A pending choice ends once the shell's settings say it is the one in force — never on the
// reply alone, which may come before the settings do — whether or not the tab is on screen.
codeAnalysisStore.subscribe(() => {
  const mode = codeAnalysisStore.getSnapshot().settings?.mode;
  const { pending } = codeAnalysisTabDraft.getSnapshot();
  if (pending !== undefined && pending === mode) {
    codeAnalysisTabDraft.update((now) => ({ ...now, pending: undefined }));
  }
});

/** The choice the radio buttons show: the one being made, else the one in force. */
export function codeAnalysisShownMode(
  draft: CodeAnalysisTabDraft,
  kept: CodeAnalysisMode | undefined
): CodeAnalysisMode {
  return draft.pending ?? kept ?? "off";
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

/** Records how a choice was answered: a refusal is said under the state it was made in. */
function answered(answer: CodeAnalysisChoiceAnswer): CodeAnalysisChoiceAnswer {
  const under = stateKey(codeAnalysisStore.getSnapshot().status?.state);
  codeAnalysisTabDraft.update((now) => ({
    ...now,
    failure: answer.ok ? undefined : { message: answer.message, under },
  }));
  return answer;
}

const asked = (request: Promise<CodeAnalysisChoiceAnswer>): Promise<CodeAnalysisChoiceAnswer> =>
  request.then(answered, (error: unknown) => answered(refusalOf(error)));

/**
 * **Nowhere**, clicked: applied at once, as upstream's **On this Mac** is.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.modeChanged
 */
export function chooseNoServer(address: string): Promise<CodeAnalysisChoiceAnswer> {
  codeAnalysisTabDraft.update((now) => ({ ...now, pending: "off", failure: undefined }));
  return asked(chooseCodeAnalysis("off", address));
}

/** **On an analysis server**, clicked: only shown until Connect applies it. */
export function pickServer(): void {
  codeAnalysisTabDraft.update((now) => ({ ...now, pending: "server", failure: undefined }));
}

/** **Connect**, clicked. The pending choice stays until the settings say the server is in force. */
export function connectFromTab(
  address: string,
  tokenField: string
): Promise<CodeAnalysisChoiceAnswer> {
  codeAnalysisTabDraft.update((now) => ({ ...now, failure: undefined }));
  return asked(connectCodeAnalysis(address, tokenField));
}

/**
 * The Code Analysis tab of the Settings window, the desktop shell's only: whether the analyses are
 * read from an analysis server, its address and token, and whether it is reached. Without a server
 * there are none — the shell keeps no store of its own (Design/CODE_ANALYSIS_CLIENT.md).
 *
 * The two switches of upstream's Display group wait for what they change — the readiness circle
 * (G138) and the New marks (G141) — and the review agents' block for the agent's tools (G143).
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.location
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.viewWillAppear
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.refresh
 * @upstream-differs a React tab over the page's view of the shell's client; "Nowhere" where
 * upstream has "On this Mac", and the token's caption says so where the system cannot encrypt it
 */
export function CodeAnalysisTab() {
  const snapshot = useStore(codeAnalysisStore);
  const draft = useStore(codeAnalysisTabDraft);
  const { settings, status } = snapshot;
  // The token typed stays in the field alone, never in a store; it goes once it is kept.
  const [token, setToken] = useState("");

  if (!snapshot.available) return null;
  const address = draft.address ?? settings?.serverAddress ?? "";
  const server = codeAnalysisShownMode(draft, settings?.mode) === "server";
  const tokenCanBeKept = settings?.tokenCanBeKept !== false;
  const failure = codeAnalysisShownFailure(draft, status?.state);
  const statusLine = failure ?? (status === undefined ? "" : codeAnalysisStatusText(status.state));
  const bad =
    failure !== undefined || (status !== undefined && codeAnalysisStatusIsBad(status.state));

  const chooseNowhere = (): void => {
    void chooseNoServer(address);
  };
  const connect = (): void => {
    void connectFromTab(address, token).then((answer) => {
      if (answer.ok) setToken("");
    });
  };

  return (
    <section className="settings-code-analysis">
      {/* help: settings.code-analysis */}
      <div className="settings-first-row">
        <span id="settings-code-analysis-kept">{L("Code analyses are kept:")}</span>
        <HelpButton link={topicLink(TOPIC.codeAnalyses)} />
      </div>
      <div className="settings-code-analysis-body">
        <div
          className="settings-code-analysis-modes"
          role="radiogroup"
          aria-labelledby="settings-code-analysis-kept"
        >
          <label className="settings-check">
            <input
              type="radio"
              name="settings-code-analysis-mode"
              checked={!server}
              onChange={chooseNowhere}
            />
            {L("Nowhere")}
          </label>
          <label className="settings-check">
            <input
              type="radio"
              name="settings-code-analysis-mode"
              checked={server}
              onChange={pickServer}
            />
            {L("On an analysis server")}
          </label>
        </div>
        <p className="settings-caption">
          {L("A server is shared: every PC that names it reads the same analyses.")}
        </p>

        {/* help: settings.code-analysis.server */}
        <div className="settings-grid settings-code-analysis-server">
          <label htmlFor="settings-code-analysis-address">{L("Server:")}</label>
          <input
            id="settings-code-analysis-address"
            type="text"
            className="settings-code-analysis-field"
            placeholder="http://100.64.0.7:8765"
            title={L("The analysis server's address, as http://host:port")}
            spellCheck={false}
            autoComplete="off"
            value={address}
            disabled={!server}
            onChange={(event) => {
              const typed = event.target.value;
              codeAnalysisTabDraft.update((now) => ({ ...now, address: typed }));
            }}
          />
          <label htmlFor="settings-code-analysis-token">{L("Token:")}</label>
          <div className="settings-row">
            <input
              id="settings-code-analysis-token"
              type="password"
              className="settings-code-analysis-field"
              placeholder={settings?.tokenKept === true ? L("Kept on this PC") : L("None")}
              title={L("The token made on the server by byteripper-server token add")}
              autoComplete="off"
              value={token}
              disabled={!server}
              onChange={(event) => setToken(event.target.value)}
            />
            <button
              type="button"
              title={L("Keep the analyses on this server and read them from it")}
              disabled={!server}
              onClick={connect}
            >
              {L("Connect")}
            </button>
          </div>
        </div>
        <p className="settings-caption">
          {tokenCanBeKept
            ? L("An empty token field keeps the token already stored.")
            : L("The system offers no encryption to keep the token with.")}
        </p>
        <p className={bad ? "settings-caption settings-bad" : "settings-caption"} role="status">
          {statusLine}
        </p>
      </div>
    </section>
  );
}
