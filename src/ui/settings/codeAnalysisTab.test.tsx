import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { CodeAnalysisState } from "@/core/codeAnalysis/codeAnalysisLocation";
import type {
  CodeAnalysisShownSettings,
  CodeAnalysisStatus,
} from "@/core/codeAnalysis/codeAnalysisShell";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import {
  type CodeAnalysisBridge,
  installCodeAnalysisBridgeForTesting,
  plainInvokeError,
  withPlainErrors,
} from "@/platform/desktop/codeAnalysisBridge";
import { codeAnalysisStore, stopFollowingCodeAnalysis } from "@/state/codeAnalysisStore";
import {
  CodeAnalysisTab,
  chooseNoServer,
  codeAnalysisConnection,
  codeAnalysisStatusText,
  codeAnalysisTabDraft,
  connectCodeAnalysis,
  connectFromTab,
  pickServer,
  resetCodeAnalysisTabDraft,
} from "@/ui/settings/CodeAnalysisTab";
import { SettingsDialog } from "@/ui/settings/SettingsDialog";
import { codeServerToolbarState } from "@/ui/shell/codeServerIndicator";

const ADDRESS = "http://100.64.0.7:8765";

/** The page told this by the shell's client. */
function shellSays(
  state: CodeAnalysisState,
  settings: Partial<CodeAnalysisShownSettings> = {},
  status: Partial<CodeAnalysisStatus> = {}
): void {
  codeAnalysisStore.update(() => ({
    available: true,
    status: { state, doubtful: false, serverHasNoHeartbeat: false, hasMirror: true, ...status },
    settings: {
      mode: state.kind === "off" ? "off" : "server",
      serverAddress: ADDRESS,
      tokenKept: true,
      tokenCanBeKept: true,
      ...settings,
    },
    changes: 0,
    changedModules: undefined,
  }));
}

/** The tab's status line, its class and its words. */
function statusLine(html: string): { readonly bad: boolean; readonly text: string } | undefined {
  const found = html.match(/<p class="([^"]*)" role="status">([^<]*)<\/p>/);
  if (found === null) return undefined;
  return { bad: (found[1] ?? "").includes("settings-bad"), text: found[2] ?? "" };
}

/** An attribute of the element whose id is `id`. */
function attribute(html: string, id: string, name: string): string | undefined {
  const element = html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))?.[0];
  return element?.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
}

const unescaped = (text: string): string =>
  text.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

afterEach(() => {
  stopFollowingCodeAnalysis();
  installCodeAnalysisBridgeForTesting();
  resetCodeAnalysisTabDraft();
  forgetCatalogues();
});

/** A shell's bridge that answers each choice with the next of `answers`, and keeps the requests. */
function standIn(...answers: unknown[]): { readonly asked: unknown[] } {
  const asked: unknown[] = [];
  const bridge = {
    request: (request: unknown) => {
      asked.push(request);
      return Promise.resolve(answers.shift() ?? { ok: true });
    },
    onStatus: () => () => undefined,
    onSettings: () => () => undefined,
    onChanged: () => () => undefined,
  } as unknown as CodeAnalysisBridge;
  installCodeAnalysisBridgeForTesting(bridge);
  return { asked };
}

/** Whether the tab shows the server's choice selected. */
const serverSelected = (html: string): boolean =>
  /<input type="radio"[^>]*checked=""[^>]*\/>On an analysis server/.test(html);

describe("Settings ▸ Code Analysis", () => {
  // Every state of the connection, in the line under the fields: a refusal and an unreachable
  // server in the colour of a problem, with the reason leading or closing the line.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheStatusLineWrapsRatherThanCuttingOff
  // @upstream-differs the words of each state; that the line wraps is CSS's, which a page rendered
  // to markup cannot measure
  it("says every state of the connection", () => {
    const cases: readonly [CodeAnalysisState, string, boolean][] = [
      [{ kind: "off" }, "No analysis server is chosen: there are no code analyses to read.", false],
      [{ kind: "connecting" }, "Connecting to the analysis server…", false],
      [
        { kind: "connected", store: "s1" },
        "Connected. Analyses are read from the server and follow it.",
        false,
      ],
      [
        { kind: "refused", reason: "The token lacks the cas.read right." },
        "The token lacks the cas.read right. What this PC has read is shown.",
        true,
      ],
      [
        { kind: "unreachable", reason: "The server does not answer: refused." },
        "The server cannot be reached; what this PC has read is shown. The server does not answer: refused.",
        true,
      ],
    ];
    for (const [state, text, bad] of cases) {
      expect(codeAnalysisStatusText(state)).toBe(text);
      shellSays(state);
      const line = statusLine(renderToStaticMarkup(<CodeAnalysisTab />));
      expect(line && { text: unescaped(line.text), bad: line.bad }).toEqual({ text, bad });
    }
  });

  it("shows the kept address, and whether a token is kept, never the token", () => {
    shellSays({ kind: "connected", store: "s1" });
    let html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(attribute(html, "settings-code-analysis-address", "value")).toBe(ADDRESS);
    expect(attribute(html, "settings-code-analysis-token", "placeholder")).toBe("Kept on this PC");
    expect(attribute(html, "settings-code-analysis-token", "value")).toBe("");
    expect(html).toContain("An empty token field keeps the token already stored.");

    shellSays({ kind: "connected", store: "s1" }, { tokenKept: false });
    html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(attribute(html, "settings-code-analysis-token", "placeholder")).toBe("None");
  });

  // With no server chosen the fields are greyed out, as upstream's are on this Mac.
  it("offers the server's fields only while a server is chosen", () => {
    shellSays({ kind: "off" });
    let html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(html).toMatch(/<input type="radio"[^>]*checked=""[^>]*\/>Nowhere/);
    expect(html).toMatch(/<input[^>]*id="settings-code-analysis-address"[^>]*disabled=""/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Connect<\/button>/);

    shellSays({ kind: "connecting" });
    html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(html).toMatch(/<input type="radio"[^>]*checked=""[^>]*\/>On an analysis server/);
    expect(html).not.toMatch(/<input[^>]*id="settings-code-analysis-address"[^>]*disabled=""/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Connect<\/button>/);
  });

  it("says so where the system cannot keep a token", () => {
    shellSays({ kind: "off" }, { tokenKept: false, tokenCanBeKept: false });
    const html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(html).toContain("The system offers no encryption to keep the token with.");
    expect(html).not.toContain("An empty token field keeps the token already stored.");
  });

  // Connect chooses the server at the address typed; an empty token field keeps the token kept,
  // and no token goes to the shell at all.
  it("connects with the token typed, and keeps the kept one for an empty field", async () => {
    expect(codeAnalysisConnection(ADDRESS, "")).toEqual({ mode: "server", serverAddress: ADDRESS });
    expect(codeAnalysisConnection(ADDRESS, "secret")).toEqual({
      mode: "server",
      serverAddress: ADDRESS,
      token: "secret",
    });

    const asked: unknown[] = [];
    const bridge = {
      request: (request: unknown) => {
        asked.push(request);
        return Promise.resolve(
          asked.length === 1
            ? { ok: true }
            : {
                ok: false,
                refusal: "address",
                message: "The server's address is not of the form http://host:port.",
              }
        );
      },
      onStatus: () => () => undefined,
      onSettings: () => () => undefined,
      onChanged: () => () => undefined,
    } as unknown as CodeAnalysisBridge;
    installCodeAnalysisBridgeForTesting(bridge);

    expect(await connectCodeAnalysis(ADDRESS, "")).toEqual({ ok: true });
    expect(await connectCodeAnalysis("host", "secret")).toEqual({
      ok: false,
      refusal: "address",
      message: "The server's address is not of the form http://host:port.",
    });
    expect(asked).toEqual([
      { op: "choose", mode: "server", serverAddress: ADDRESS },
      { op: "choose", mode: "server", serverAddress: "host", token: "secret" },
    ]);
    expect(Object.hasOwn(asked[0] as object, "token")).toBe(false);
  });

  // The browser has no code-analysis client: no tab, and nothing of it drawn.
  it("is not there in a browser", () => {
    stopFollowingCodeAnalysis();
    expect(renderToStaticMarkup(<CodeAnalysisTab />)).toBe("");
    const html = renderToStaticMarkup(
      <SettingsDialog open tab="codeAnalysis" onClose={() => undefined} />
    );
    expect(html).not.toContain("Code Analysis");
    expect(html).not.toContain("settings-code-analysis");
  });

  // The tab opener names opens on it: the cloud's click lands where the server is chosen.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheCloudOpensTheCodeAnalysisSettings
  // @upstream-differs the window opened on the tab; the click's half is the toolbar's test
  it("opens on the Code Analysis tab when asked for it, in the shell", () => {
    shellSays({ kind: "connected", store: "s1" });
    const html = renderToStaticMarkup(
      <SettingsDialog open tab="codeAnalysis" onClose={() => undefined} />
    );
    expect(html).toMatch(/<button[^>]*aria-selected="true"[^>]*>Code Analysis<\/button>/);
    expect(html).toContain("settings-code-analysis");
  });

  // Nowhere is applied as it is clicked, and shown chosen before the settings say so.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheCloudFollowsTheServer
  // @upstream-differs the tab's half: the choice the radio button sends
  it("sends Nowhere at once", async () => {
    const { asked } = standIn();
    shellSays({ kind: "connected", store: "s1" });
    const answer = chooseNoServer(ADDRESS);
    expect(serverSelected(renderToStaticMarkup(<CodeAnalysisTab />))).toBe(false);
    await answer;
    expect(asked).toEqual([{ op: "choose", mode: "off", serverAddress: ADDRESS }]);
  });

  // A refused choice is said in red until the connection says something new, or the person acts
  // again — not cleared by the same state told once more.
  it("says a refused choice until the state changes or the person acts", async () => {
    const message = "The server's address is not of the form http://host:port.";
    standIn({ ok: false, refusal: "address", message });
    shellSays({ kind: "off" });
    pickServer();
    await connectFromTab("host", "");
    const line = () => statusLine(renderToStaticMarkup(<CodeAnalysisTab />));
    expect(line()).toEqual({ bad: true, text: message.replaceAll("'", "&#x27;") });

    shellSays({ kind: "off" });
    expect(line()?.text).toBe(message.replaceAll("'", "&#x27;"));

    shellSays({ kind: "connecting" });
    expect(line()?.text).toBe("Connecting to the analysis server…");

    shellSays({ kind: "off" });
    standIn({ ok: false, refusal: "address", message });
    await connectFromTab("host", "");
    expect(line()?.bad).toBe(true);
    pickServer();
    expect(line()).toEqual({
      bad: false,
      text: "No analysis server is chosen: there are no code analyses to read.",
    });
  });

  // The choice being made and the address typed outlast the tab, as upstream's do while
  // Settings is closed and opened again.
  it("keeps a pending choice and a typed address when Settings is opened again", () => {
    shellSays({ kind: "off" });
    pickServer();
    codeAnalysisTabDraft.update((now) => ({ ...now, address: "http://10.0.0.2:8765" }));
    // Each render is a tab made anew, as the dialog makes it each time it is opened.
    const html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(serverSelected(html)).toBe(true);
    expect(attribute(html, "settings-code-analysis-address", "value")).toBe("http://10.0.0.2:8765");
  });

  // Connect's reply may come before the settings: the server stays chosen on screen until the
  // settings say it is the one in force, and the pending choice ends then.
  it("keeps the server chosen when the reply comes before the settings", async () => {
    standIn({ ok: true });
    shellSays({ kind: "off" });
    pickServer();
    await connectFromTab(ADDRESS, "secret");
    expect(codeAnalysisTabDraft.getSnapshot().pending).toBe("server");
    expect(serverSelected(renderToStaticMarkup(<CodeAnalysisTab />))).toBe(true);

    shellSays({ kind: "connecting" });
    expect(codeAnalysisTabDraft.getSnapshot().pending).toBeUndefined();
    expect(serverSelected(renderToStaticMarkup(<CodeAnalysisTab />))).toBe(true);
  });

  // A refusal thrown across Electron's IPC carries Electron's words before the shell's.
  it("says the shell's words, not Electron's, for a refusal thrown across the bridge", async () => {
    const words = "Not a choice.";
    expect(
      plainInvokeError(
        new Error(`Error invoking remote method 'codeAnalysis:request': Error: ${words}`)
      ).message
    ).toBe(words);
    expect(plainInvokeError(new Error(words)).message).toBe(words);
    const throwing = withPlainErrors({
      request: () =>
        Promise.reject(
          new Error(`Error invoking remote method 'codeAnalysis:request': Error: ${words}`)
        ),
      onStatus: () => () => undefined,
      onSettings: () => () => undefined,
      onChanged: () => () => undefined,
    } as unknown as CodeAnalysisBridge);
    installCodeAnalysisBridgeForTesting(throwing);
    shellSays({ kind: "off" });
    expect(await connectFromTab(ADDRESS, "")).toEqual({
      ok: false,
      refusal: "other",
      message: words,
    });
    expect(statusLine(renderToStaticMarkup(<CodeAnalysisTab />))?.text).toBe(words);
  });

  // The states in another language: the tab and the cloud say them in Russian.
  it("says the states in the page's language", async () => {
    installCatalogue(await loadCatalogue("ru"));
    shellSays({ kind: "refused", reason: "В токене нет права cas.read." });
    const html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(statusLine(html)).toEqual({
      bad: true,
      text: "В токене нет права cas.read. Показано то, что этот ПК уже прочитал.",
    });
    expect(html).toContain("Нигде");
    expect(html).toContain("На сервере разборов");
    expect(html).toContain("Подключить");
    shellSays({ kind: "off" });
    expect(statusLine(renderToStaticMarkup(<CodeAnalysisTab />))?.text).toBe(
      "Сервер разборов не выбран, поэтому разборы кода недоступны."
    );
    expect(
      codeServerToolbarState({
        available: true,
        status: {
          state: { kind: "connected", store: "s1" },
          doubtful: true,
          serverHasNoHeartbeat: false,
          hasMirror: true,
        },
        settings: { mode: "server", serverAddress: ADDRESS, tokenKept: true, tokenCanBeKept: true },
      })?.title
    ).toBe(`Сигнал сервера разборов запаздывает: ${ADDRESS}`);
  });
});
