import { useState, useSyncExternalStore } from "react";
import type { CodeAnalysisState } from "@/core/codeAnalysis/codeAnalysisLocation";
import type {
  CodeAnalysisSettingsAnswer,
  CodeAnalysisShownSettings,
} from "@/core/codeAnalysis/codeAnalysisShell";
import { TOPIC, topicLink } from "@/core/help/helpIds";
import { L } from "@/core/localization/localization";
import {
  codeAnalysisStore,
  connectCodeAnalysis,
  removeCodeAnalysisToken,
} from "@/state/codeAnalysisStore";
import { askConfirm } from "@/state/confirmStore";
import { createStore } from "@/state/store";
import { useStore } from "@/state/useStore";
import { CodeReadinessDisplay, useShowsCodeReadiness } from "@/tools/codeReadinessDisplay";
import { CodeRevisionSeen } from "@/ui/code/codeRevisionSeen";
import { HelpButton } from "@/ui/help/HelpButton";
import { IdenticalGlyph } from "@/ui/shell/ToolbarIcons";

/**
 * One line on where the analyses are read from now.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.statusText
 * @upstream-differs "this PC" for "this Mac" (the owner's decision, 2026-12-18)
 */
export function codeAnalysisStatusText(state: CodeAnalysisState): string {
  switch (state.kind) {
    case "local":
      return L("No token: only the analyses copied to this PC are shown.");
    case "connecting":
      return L("Connecting to the analysis server…");
    case "connected":
      return L("Connected. Analyses are read from the server and follow it.");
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
export const codeAnalysisShowsKeptToken = (
  settings: Pick<CodeAnalysisShownSettings, "tokenKept"> | undefined
): boolean => settings?.tokenKept === true;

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
 * The Code Analysis tab of the Settings window, the desktop shell's only: the analysis server's
 * address and token, and whether it is reached. A token the shell keeps is shown as kept, never
 * its text, and can be removed: the tab then says that only the copy on this machine is read.
 *
 * Under it the Display group's two switches — the readiness circle and the New marks; the review
 * agents' block waits for the agent's tools (G143).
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
  const { settings, status } = snapshot;
  // The token typed stays in the field alone, never in a store; it goes once it is kept.
  const [token, setToken] = useState("");

  if (!snapshot.available) return null;
  const address = draft.address ?? settings?.serverAddress ?? "";
  const keptToken = codeAnalysisShowsKeptToken(settings);
  const tokenCanBeKept = settings?.tokenCanBeKept !== false;
  const failure = codeAnalysisShownFailure(draft, status?.state);
  const statusLine = failure ?? (status === undefined ? "" : codeAnalysisStatusText(status.state));
  const bad =
    failure !== undefined || (status !== undefined && codeAnalysisStatusIsBad(status.state));

  const connect = (): void => {
    void connectFromTab(address, token).then((answer) => {
      if (answer.ok) setToken("");
    });
  };

  return (
    <section className="settings-code-analysis">
      {/* help: settings.code-analysis */}
      <div className="settings-first-row">
        <p className="settings-group-label">{L("Analysis server")}</p>
        <HelpButton link={topicLink(TOPIC.codeAnalyses)} />
      </div>
      {/* help: settings.code-analysis.server */}
      <div className="settings-row settings-code-analysis-server">
        <div className="settings-grid">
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
            onChange={(event) => {
              const typed = event.target.value;
              codeAnalysisTabDraft.update((now) => ({ ...now, address: typed }));
            }}
          />
          {keptToken ? (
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
        </div>
        <button type="button" title={L("Read the analyses from this server")} onClick={connect}>
          {L("Connect")}
        </button>
      </div>
      {tokenCanBeKept ? null : (
        <p className="settings-caption">
          {L("The system offers no encryption to keep the token with.")}
        </p>
      )}
      <p className={bad ? "settings-caption settings-bad" : "settings-caption"} role="status">
        {statusLine}
      </p>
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
