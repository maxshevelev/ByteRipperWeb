import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REVIEW_ROLE_URI } from "@/core/agent/agentClientConfiguration";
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
import {
  codeAnalysisStore,
  connectCodeAnalysis,
  stopFollowingCodeAnalysis,
} from "@/state/codeAnalysisStore";
import { confirmStore } from "@/state/confirmStore";
import { CodeReadinessDisplay } from "@/tools/codeReadinessDisplay";
import { CodeRevisionSeen } from "@/ui/code/codeRevisionSeen";
import {
  askToRemoveToken,
  CodeAnalysisTab,
  checkReviewAgents,
  chooseReviewClient,
  chooseServerFromTab,
  codeAnalysisConnection,
  codeAnalysisServerRows,
  codeAnalysisShowsKeptToken,
  codeAnalysisStatusText,
  codeAnalysisTabDraft,
  connectFromTab,
  connectToByteRipperFromTab,
  REVIEW_AGENTS_EXPANDED_KEY,
  REVIEW_CLIENT_KEY,
  removeTokenFromTab,
  resetCodeAnalysisTabDraft,
  resetReviewAgentsForTesting,
  reviewAgentsExpanded,
  reviewAgentsShown,
  toggleReviewAgents,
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
    status: {
      state,
      doubtful: false,
      serverHasNoHeartbeat: false,
      hasMirror: true,
      agentAccess: { kind: "earlier" },
      ...status,
    },
    settings: {
      serverAddress: ADDRESS,
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: true,
      tokenAddress: ADDRESS,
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
    onCatalogue: () => () => undefined,
    onTranslations: () => () => undefined,
  } as unknown as CodeAnalysisBridge;
  installCodeAnalysisBridgeForTesting(bridge);
  return { asked };
}

/** Whether the tab shows the token as kept, with Remove Token…, in the token field's place. */
const showsKeptToken = (html: string): boolean =>
  html.includes("Kept on this PC") &&
  /<button[^>]*>Remove Token…<\/button>/.test(html) &&
  !html.includes('id="settings-code-analysis-token"');

describe("Settings ▸ Code Analysis", () => {
  // Every state of the connection, in the line under the fields: a refusal and an unreachable
  // server in the colour of a problem, with the reason leading or closing the line.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheStatusLineWrapsRatherThanCuttingOff
  // @upstream-differs the words of each state; that the line wraps is CSS's, which a page rendered
  // to markup cannot measure
  it("says every state of the connection", () => {
    const cases: readonly [CodeAnalysisState, string, boolean][] = [
      [{ kind: "local" }, "No token: only the analyses copied to this PC are shown.", false],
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

  it("says that the list is being loaded while it is copied", () => {
    const state: CodeAnalysisState = { kind: "connected", store: "s1" };
    expect(codeAnalysisStatusText(state, true)).toBe(
      "Connected. The list of analyses is being loaded…"
    );
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheTabShowsTheKeptTokenAndRemovesIt
  // @upstream-differs the tab's half, read off the markup: what it shows of a kept token, and that
  // Remove Token… is asked first and then sends the removal; the shell's half — the token deleted,
  // the copy read — is in codeAnalysisShell.test.ts and desktop/test/codeAnalysis.test.cjs
  it("shows the kept token as kept, never its text, and removes it when asked", async () => {
    shellSays({ kind: "local" }, { tokenKept: false });
    let html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(codeAnalysisShowsKeptToken(codeAnalysisStore.getSnapshot().settings, ADDRESS)).toBe(
      false
    );
    expect(showsKeptToken(html)).toBe(false);
    expect(attribute(html, "settings-code-analysis-token", "value")).toBe("");
    expect(attribute(html, "settings-code-analysis-token", "title")).toBe(
      "The token made for this PC in the server&#x27;s console"
    );
    expect(html).toMatch(/<button[^>]*>Connect<\/button>/);
    expect(html).not.toContain('type="radio"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Connect<\/button>/);

    shellSays({ kind: "connected", store: "s1" });
    html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(codeAnalysisShowsKeptToken(codeAnalysisStore.getSnapshot().settings, ADDRESS)).toBe(
      true
    );
    expect(showsKeptToken(html)).toBe(true);
    expect(attribute(html, "settings-code-analysis-address", "value")).toBe(ADDRESS);
    expect(html).not.toContain("secret");

    // Asked first: Cancel sends nothing, Remove Token sends the removal.
    const { asked } = standIn();
    const question = () => confirmStore.getSnapshot().asked[0];
    const cancelled = askToRemoveToken();
    expect(question()).toMatchObject({
      title: "Remove the token from this PC?",
      message:
        "ByteRipper disconnects from the server and shows only the analyses copied to this PC. To connect again, a token has to be entered.",
      confirmLabel: "Remove Token",
      destructive: true,
    });
    question()?.answer(false);
    await cancelled;
    expect(asked).toEqual([]);
    const confirmed = askToRemoveToken();
    question()?.answer(true);
    await confirmed;
    expect(asked).toEqual([{ op: "removeToken" }]);

    // The shell says the token is gone: the field again, the address still in its own.
    shellSays({ kind: "local" }, { tokenKept: false });
    html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(showsKeptToken(html)).toBe(false);
    expect(attribute(html, "settings-code-analysis-address", "value")).toBe(ADDRESS);
    expect(statusLine(html)?.text).toBe("No token: only the analyses copied to this PC are shown.");
  });

  it("says so where the system cannot keep a token", () => {
    shellSays(
      { kind: "local" },
      {
        choice: "own",
        offersByteRipper: false,
        byteRipperTokenKept: false,
        tokenKept: false,
        tokenCanBeKept: false,
      }
    );
    expect(renderToStaticMarkup(<CodeAnalysisTab />)).toContain(
      "The system offers no encryption to keep the token with."
    );
    shellSays({ kind: "local" }, { tokenKept: false });
    expect(renderToStaticMarkup(<CodeAnalysisTab />)).not.toContain(
      "The system offers no encryption to keep the token with."
    );
  });

  // Connect connects to the server at the address typed; an empty token field uses the token kept,
  // and no token goes to the shell at all.
  it("connects with the token typed, and with the kept one for an empty field", async () => {
    expect(codeAnalysisConnection(ADDRESS, "")).toEqual({ serverAddress: ADDRESS });
    expect(codeAnalysisConnection(ADDRESS, "secret")).toEqual({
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
      onCatalogue: () => () => undefined,
      onTranslations: () => () => undefined,
    } as unknown as CodeAnalysisBridge;
    installCodeAnalysisBridgeForTesting(bridge);

    expect(await connectFromTab(ADDRESS, "")).toEqual({ ok: true });
    expect(await connectCodeAnalysis("host", "secret")).toEqual({
      ok: false,
      refusal: "address",
      message: "The server's address is not of the form http://host:port.",
    });
    expect(asked).toEqual([
      { op: "connect", serverAddress: ADDRESS },
      { op: "connect", serverAddress: "host", token: "secret" },
    ]);
    expect(Object.hasOwn(asked[0] as object, "token")).toBe(false);
  });

  const SHOWN: CodeAnalysisShownSettings = {
    serverAddress: ADDRESS,
    choice: "own",
    offersByteRipper: true,
    tokenKept: true,
    tokenAddress: ADDRESS,
    byteRipperTokenKept: false,
    tokenCanBeKept: true,
  };

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheTokenGoesToItsOwnServerAlone
  it("shows the kept token for its own address alone, and asks for another server's", () => {
    const state: CodeAnalysisState = { kind: "connected", store: "s1" };
    expect(codeAnalysisServerRows(SHOWN, state, ADDRESS, "")).toEqual({
      choice: true,
      address: true,
      keptToken: true,
      getToken: false,
      connect: "hidden",
    });
    expect(codeAnalysisServerRows(SHOWN, state, `${ADDRESS}/`, "")).toMatchObject({
      keptToken: true,
      connect: "enabled",
    });
    const elsewhere = "http://100.64.0.8:8765";
    expect(codeAnalysisServerRows(SHOWN, state, elsewhere, "")).toMatchObject({
      keptToken: false,
      connect: "disabled",
    });
    expect(codeAnalysisServerRows(SHOWN, state, elsewhere, "its own")).toMatchObject({
      connect: "enabled",
    });
    // Not an address yet: there is a token.
    expect(codeAnalysisServerRows(SHOWN, state, "http:/", "")).toMatchObject({ keptToken: true });
    // A server out of reach can be tried at once.
    const away: CodeAnalysisState = { kind: "unreachable", reason: "" };
    expect(codeAnalysisServerRows(SHOWN, away, ADDRESS, "").connect).toBe("enabled");
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testANewInstallationHasTheByteRipperServerAndDoesNotShowItsAddress
  // @upstream-differs the tab's half
  it("offers the ByteRipper server, a token to get, and no address", async () => {
    const settings: Partial<CodeAnalysisShownSettings> = {
      ...SHOWN,
      serverAddress: "",
      choice: "byteripper",
      tokenKept: false,
      tokenAddress: undefined,
    };
    shellSays({ kind: "local" }, settings);
    const html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(html).toContain("Get Token…");
    expect(html).toContain("Your own server");
    expect(html).not.toContain("settings-code-analysis-address");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Connect<\/button>/);

    shellSays({ kind: "connected", store: "s1" }, { ...settings, byteRipperTokenKept: true });
    const reached = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(showsKeptToken(reached)).toBe(true);
    expect(reached).not.toContain("Get Token…");
    expect(reached).not.toContain(">Connect<");
    expect(codeServerToolbarState(codeAnalysisStore.getSnapshot())?.title).toBe(
      "The analysis server is available: ByteRipper server"
    );

    const { asked } = standIn();
    await chooseServerFromTab("own");
    await connectToByteRipperFromTab("");
    await connectToByteRipperFromTab("secret");
    expect(asked).toEqual([
      { op: "choose", choice: "own" },
      { op: "connectToByteRipper" },
      { op: "connectToByteRipper", token: "secret" },
    ]);
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testWithoutAByteRipperServerThereIsNoChoice
  it("shows no choice in a build without a server of its own", () => {
    shellSays({ kind: "connected", store: "s1" });
    const html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(html).not.toContain('type="radio"');
    expect(html).not.toContain("Get Token…");
    expect(html).toContain("settings-code-analysis-address");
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

  // The tab opener names opens on it: **Settings…** of the Analysis Server tab lands
  // where the server is chosen.
  // @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.showCodeAnalysis
  it("opens on the Code Analysis tab when asked for it, in the shell", () => {
    shellSays({ kind: "connected", store: "s1" });
    const html = renderToStaticMarkup(
      <SettingsDialog open tab="codeAnalysis" onClose={() => undefined} />
    );
    expect(html).toMatch(
      /<button[^>]*aria-selected="true"[^>]*>(?:(?!<\/button>).)*Code Analysis<\/span><\/button>/
    );
    expect(html).toContain("settings-code-analysis");
  });

  // Remove Token…, confirmed, goes to the shell at once, and a refusal of it is said.
  it("removes the token at once, and says a refusal", async () => {
    const message = "The token could not be removed from this PC.";
    const { asked } = standIn({ ok: false, refusal: "other", message });
    shellSays({ kind: "connected", store: "s1" });
    expect(await removeTokenFromTab()).toEqual({ ok: false, refusal: "other", message });
    expect(asked).toEqual([{ op: "removeToken" }]);
    expect(statusLine(renderToStaticMarkup(<CodeAnalysisTab />))).toEqual({
      bad: true,
      text: message,
    });
  });

  // A refused change is said in red until the connection says something new, or the person acts
  // again — not cleared by the same state told once more.
  it("says a refused change until the state changes or the person acts", async () => {
    const message = "The server's address is not of the form http://host:port.";
    standIn({ ok: false, refusal: "address", message });
    shellSays({ kind: "local" });
    await connectFromTab("host", "");
    const line = () => statusLine(renderToStaticMarkup(<CodeAnalysisTab />));
    expect(line()).toEqual({ bad: true, text: message.replaceAll("'", "&#x27;") });

    shellSays({ kind: "local" });
    expect(line()?.text).toBe(message.replaceAll("'", "&#x27;"));

    shellSays({ kind: "connecting" });
    expect(line()?.text).toBe("Connecting to the analysis server…");

    shellSays({ kind: "local" });
    standIn({ ok: false, refusal: "address", message });
    await connectFromTab("host", "");
    expect(line()?.bad).toBe(true);
    standIn({ ok: true });
    void connectFromTab(ADDRESS, "");
    expect(line()).toEqual({
      bad: false,
      text: "No token: only the analyses copied to this PC are shown.",
    });
  });

  // The address typed outlasts the tab, as upstream's field does while Settings is closed and
  // opened again.
  it("keeps a typed address when Settings is opened again", () => {
    shellSays({ kind: "local" });
    codeAnalysisTabDraft.update((now) => ({ ...now, address: "http://10.0.0.2:8765" }));
    // Each render is a tab made anew, as the dialog makes it each time it is opened.
    const html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(attribute(html, "settings-code-analysis-address", "value")).toBe("http://10.0.0.2:8765");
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
      onCatalogue: () => () => undefined,
      onTranslations: () => () => undefined,
    } as unknown as CodeAnalysisBridge);
    installCodeAnalysisBridgeForTesting(throwing);
    shellSays({ kind: "local" });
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
    expect(html).toContain("Подключить");
    expect(html).toContain("Удалить токен…");
    expect(html).toContain("Сохранён на этом ПК");
    shellSays({ kind: "local" });
    expect(statusLine(renderToStaticMarkup(<CodeAnalysisTab />))?.text).toBe(
      "Токена нет: показаны только разборы, скопированные на этот ПК."
    );
    expect(
      codeServerToolbarState({
        available: true,
        status: {
          state: { kind: "connected", store: "s1" },
          doubtful: true,
          serverHasNoHeartbeat: false,
          hasMirror: true,
          agentAccess: { kind: "earlier" },
        },
        settings: {
          serverAddress: ADDRESS,
          choice: "own",
          offersByteRipper: false,
          byteRipperTokenKept: false,
          tokenKept: true,
          tokenCanBeKept: true,
        },
      })?.title
    ).toBe(`Сигнал сервера разборов запаздывает: ${ADDRESS}`);
  });

  // The Display group's switches start on, write the settings the tree's badge and the Code panel
  // read, and say so to the panels on screen.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheDisplaySwitchesWriteTheSettingsThePanelsRead
  // @upstream-differs the checkboxes read off the markup and moved through the settings they write
  it("switches the readiness circle and the New marks where they are read", () => {
    const held = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
      removeItem: (key: string) => void held.delete(key),
    });
    try {
      shellSays({ kind: "connected", store: "s1" });
      const checked = (id: string) =>
        attribute(renderToStaticMarkup(<CodeAnalysisTab />), id, "checked");
      const readiness = () => checked("settings-code-analysis-readiness");
      const marks = () => checked("settings-code-analysis-new-marks");
      expect(readiness()).toBe("");
      expect(marks()).toBe("");
      const markup = renderToStaticMarkup(<CodeAnalysisTab />);
      expect(markup).toContain("Show how far a module&#x27;s review has got");
      expect(markup).toContain("Mark what a new revision changed as New");

      let readinessTold = 0;
      let marksTold = 0;
      const stopReadiness = CodeReadinessDisplay.observe(() => {
        readinessTold += 1;
      });
      const stopMarks = CodeRevisionSeen.observeTracking(() => {
        marksTold += 1;
      });
      CodeReadinessDisplay.set(false);
      CodeRevisionSeen.set(false);
      expect(CodeReadinessDisplay.showsReadiness()).toBe(false);
      expect(CodeRevisionSeen.tracksNewMarks()).toBe(false);
      expect(held.get(CodeReadinessDisplay.showsReadinessKey)).toBe("false");
      expect(held.get(CodeRevisionSeen.tracksNewMarksKey)).toBe("false");
      expect(readinessTold).toBe(1);
      expect(marksTold).toBe(1);
      expect(readiness()).toBeUndefined();
      expect(marks()).toBeUndefined();

      CodeReadinessDisplay.set(true);
      CodeRevisionSeen.set(true);
      expect(CodeReadinessDisplay.showsReadiness()).toBe(true);
      expect(CodeRevisionSeen.tracksNewMarks()).toBe(true);
      expect(readiness()).toBe("");
      expect(marks()).toBe("");
      stopReadiness();
      stopMarks();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Settings ▸ Code Analysis ▸ Review agents", () => {
  const held = new Map<string, string>();
  const stubStorage = (): void => {
    held.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
      removeItem: (key: string) => void held.delete(key),
    });
    resetReviewAgentsForTesting();
  };

  afterEach(() => {
    resetReviewAgentsForTesting();
    vi.unstubAllGlobals();
  });

  /** A shell's bridge whose answers to `reviewAgents` are `answers`' next, and that keeps the requests. */
  function shellAnswering(answers: (Promise<boolean> | boolean)[]): { readonly asked: unknown[] } {
    const asked: unknown[] = [];
    installCodeAnalysisBridgeForTesting({
      request: (request: { readonly op: string }) => {
        asked.push(request);
        if (request.op !== "reviewAgents") return Promise.resolve(undefined);
        return Promise.resolve(answers.shift() ?? false);
      },
      onStatus: () => () => undefined,
      onSettings: () => () => undefined,
      onChanged: () => () => undefined,
      onCatalogue: () => () => undefined,
      onTranslations: () => () => undefined,
    } as unknown as CodeAnalysisBridge);
    return { asked };
  }

  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };

  /** The texts of the copyable boxes. */
  const commands = (html: string): string[] =>
    [...html.matchAll(/<code class="copyable-text-body"[^>]*>([^<]*)<\/code>/g)].map((found) =>
      unescaped(found[1] ?? "")
    );

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheReviewAgentsShowWhenTheServerGivesTheirRoles
  // @upstream-differs the page's half, read off the markup: the block follows what the shell
  // answers; the shell's half — the kit fetched again, refused, without the role, the token
  // removed — is in codeAnalysisShell.test.ts
  it("shows how to start the review agents while the shell says a review can be started", async () => {
    stubStorage();
    const connected: CodeAnalysisState = { kind: "connected", store: "s1" };
    shellSays(connected);
    const { asked } = shellAnswering([true, false, true]);
    expect(renderToStaticMarkup(<CodeAnalysisTab />)).not.toContain("Review agents");

    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(true);
    if (!reviewAgentsExpanded()) toggleReviewAgents();
    const html = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(html).toContain("Review agents");
    expect(html).toContain("Type this command in the session, then say which module to review:");
    expect(html).toContain(
      "The session gives each module to an agent of its own and checks the result."
    );
    expect(commands(html)).toEqual(["/mcp__byteripper__review"]);
    // A prompt is typed in the session, never given to claude at the start.
    expect(commands(html).some((text) => text.startsWith('claude "/'))).toBe(false);
    // Codex makes no commands of prompts: it is sent a message that names the role's resource.
    chooseReviewClient("codex");
    const codex = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(codex).toContain("Send this message in the session, then say which module to review:");
    expect(commands(codex)).toEqual([expect.stringContaining(REVIEW_ROLE_URI)]);
    expect(commands(codex)[0]?.startsWith("/")).toBe(false);
    // The choice is kept for a new tab.
    expect(held.get(REVIEW_CLIENT_KEY)).toBe("codex");
    // The status line, then the block, then the Display group.
    const at = (text: string): number => html.indexOf(text);
    expect(at('role="status"')).toBeLessThan(at("Review agents"));
    expect(at("Review agents")).toBeLessThan(at(">Display<"));

    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(false);
    expect(renderToStaticMarkup(<CodeAnalysisTab />)).not.toContain("Review agents");

    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(true);

    // No review with the analyses on this PC: hidden at once, nothing asked.
    const before = asked.length;
    checkReviewAgents({ kind: "local" });
    expect(reviewAgentsShown.getSnapshot()).toBe(false);
    checkReviewAgents({ kind: "unreachable", reason: "x" });
    expect(asked.length).toBe(before);
    // The page is asked for the answer alone: no address, no token.
    expect(asked.filter((one) => JSON.stringify(one).includes("reviewAgents"))).toEqual([
      { op: "reviewAgents", call: expect.any(String) },
      { op: "reviewAgents", call: expect.any(String) },
      { op: "reviewAgents", call: expect.any(String) },
    ]);
  });

  it("stays as it is while the shell is asked, and drops a question a newer one replaced", async () => {
    stubStorage();
    const connected: CodeAnalysisState = { kind: "connected", store: "s1" };
    let release: (shown: boolean) => void = () => undefined;
    const waits = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    const { asked } = shellAnswering([true, waits, false]);
    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(true);

    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(true);
    // A newer question ends the one that waits, in the shell too; its answer is never told.
    checkReviewAgents(connected);
    const first = asked[1] as { readonly call: string };
    expect(asked[2]).toEqual({ op: "cancel", call: first.call });
    release(true);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(false);
  });

  it("hides the block when the shell cannot answer, and in a browser asks nothing", async () => {
    stubStorage();
    const connected: CodeAnalysisState = { kind: "connected", store: "s1" };
    shellAnswering([true]);
    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(true);
    installCodeAnalysisBridgeForTesting({
      request: () => Promise.reject(plainInvokeError("The analysis server is away.")),
      onStatus: () => () => undefined,
      onSettings: () => () => undefined,
      onChanged: () => () => undefined,
      onCatalogue: () => () => undefined,
      onTranslations: () => () => undefined,
    } as unknown as CodeAnalysisBridge);
    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(false);

    installCodeAnalysisBridgeForTesting();
    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsShown.getSnapshot()).toBe(false);
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheTabFitsTheScreenWithTheReviewAgentsUnfolded
  // @upstream-differs the folding and the choice kept, read off the markup; the tab's height is
  // the dialog's to take, which a page rendered to markup cannot measure
  it("starts folded, keeps the choice, and opens a new tab as the last one was left", async () => {
    stubStorage();
    const connected: CodeAnalysisState = { kind: "connected", store: "s1" };
    shellSays(connected);
    shellAnswering([true]);
    checkReviewAgents(connected);
    await settle();
    expect(reviewAgentsExpanded()).toBe(false);
    const folded = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(folded).toContain("Review agents");
    expect(folded).toContain('aria-expanded="false"');
    // One button folds it, over the triangle and the title alike.
    expect(folded.match(/aria-expanded=/g)?.length).toBe(1);
    expect(folded).toMatch(
      /<button[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Review agents/s
    );
    expect(commands(folded)).toEqual([]);
    expect(unescaped(folded)).toContain('title="Show or hide how to start the review agents"');

    toggleReviewAgents();
    expect(reviewAgentsExpanded()).toBe(true);
    // The choice is kept.
    expect(held.get(REVIEW_AGENTS_EXPANDED_KEY)).toBe("true");
    const full = renderToStaticMarkup(<CodeAnalysisTab />);
    expect(full).toContain('aria-expanded="true"');
    expect(commands(full)).toEqual(["/mcp__byteripper__review"]);

    // A new tab opens as the last one was left.
    resetReviewAgentsForTesting();
    reviewAgentsShown.update(() => true);
    expect(commands(renderToStaticMarkup(<CodeAnalysisTab />))).toEqual([
      "/mcp__byteripper__review",
    ]);
    toggleReviewAgents();
    expect(reviewAgentsExpanded()).toBe(false);
    expect(held.get(REVIEW_AGENTS_EXPANDED_KEY)).toBe("false");
  });
});
