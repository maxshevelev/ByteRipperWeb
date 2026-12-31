import type React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { installDesktopOwnWindowsForTesting } from "@/platform/desktop/desktopWindows";
import { agentService } from "@/state/agent/agentService";
import { codeAnalysisStore, stopFollowingCodeAnalysis } from "@/state/codeAnalysisStore";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { closePart, openPart, workspaceStore } from "@/state/workspaceStore";
import { analysisServerItem, Toolbar } from "@/ui/shell/Toolbar";
import { TOOLBAR_COMMANDS } from "@/ui/shell/toolbarState";

/**
 * The bar as it is drawn, not only as its model answers: a button that the model
 * greys out has to be handed that answer, and a test of the model alone cannot
 * see a button that is not.
 */

type ToolbarProps = React.ComponentProps<typeof Toolbar>;

/** Every command a no-op: what is asked here is what the bar draws. */
const props = new Proxy(
  { navigation: { previousDifference: false, nextDifference: false } },
  { get: (target, key) => (key in target ? target[key as keyof typeof target] : () => undefined) }
) as unknown as ToolbarProps;

describe("the toolbar on an empty window", () => {
  // @upstream ByteRipperTests/MinimapTests.swift#MinimapTests.testViewMenuCarriesTheMinimapToggle
  it("draws the minimap toggle greyed out", () => {
    const html = renderToStaticMarkup(<Toolbar {...props} />);
    const button = html.match(/<button[^>]*aria-label="Toggle Minimap"[^>]*>/)?.[0];
    expect(button).toBeDefined();
    expect(button).toContain("disabled");
  });
});

describe("the toolbar with a panel up over a window with no file", () => {
  /**
   * The panel has a map of its own, so the toggle is live: it shows and hides the panel's map.
   *
   * @upstream ByteRipperTests/FragmentMinimapTests.swift#FragmentMinimapTests.testTheToggleShowsTheStateOfTheMapInFront
   */
  it("draws the minimap toggle live", () => {
    const part = openPart(new Uint8Array(0x40), "part.bin");
    try {
      const state = workspaceStore.getSnapshot();
      expect(state.panes.a ?? state.panes.b).toBeUndefined();
      const html = renderToStaticMarkup(<Toolbar {...props} />);
      const button = html.match(/<button[^>]*aria-label="Toggle Minimap"[^>]*>/)?.[0];
      expect(button).toBeDefined();
      expect(button).not.toContain("disabled");
    } finally {
      closePart(part);
      workspaceStore.update((state) => ({ ...state, parts: {}, dock: EMPTY_DOCK }));
    }
  });
});

describe("the Agent button", () => {
  // The dot sits on the Agent button while the service is active, and is gone otherwise.
  // @upstream ByteRipperTests/AgentUITests.swift#AgentUITests.testTheActivityBadgeBlinksOnTheAgentButton
  it("wears the red dot while an agent is at work", () => {
    const before = agentService.store.getSnapshot();
    try {
      agentService.store.update((state) => ({ ...state, enabled: true, running: true }));
      const agentButton = () =>
        renderToStaticMarkup(<Toolbar {...props} />).match(
          /<button[^>]*aria-label="Agent"[^>]*>.*?<\/button>/
        )?.[0];
      expect(agentButton()).toBeDefined();
      expect(agentButton()).not.toContain("agent-activity-badge");
      agentService.store.update((state) => ({ ...state, active: true }));
      expect(agentButton()).toContain('class="agent-activity-badge"');
    } finally {
      agentService.store.update(() => before);
    }
  });
});

describe("the analysis server's cloud", () => {
  /** The cloud's button, as the bar draws it. */
  const cloudButton = () =>
    renderToStaticMarkup(<Toolbar {...props} />).match(
      /<button[^>]*class="toolbar-icon toolbar-server[^"]*"[^>]*>/
    )?.[0];

  // A button named by its tooltip, whose click the shell relays to the page as a command.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheCloudOpensTheAnalysisServerTab
  // @upstream-differs a page rendered to markup is not clicked: the button, its name and the
  // command it sends are checked here, what opens in `analysisServerView.test.tsx`
  it("is a button, drawn while a server is chosen and gone in a browser", () => {
    try {
      expect(cloudButton()).toBeUndefined();
      codeAnalysisStore.update(() => ({
        available: true,
        status: {
          state: { kind: "connected", store: "s1" },
          doubtful: true,
          serverHasNoHeartbeat: false,
          hasMirror: true,
          agentAccess: { kind: "earlier" },
        },
        settings: {
          serverAddress: "http://127.0.0.1:8765",
          choice: "own",
          offersByteRipper: false,
          byteRipperTokenKept: false,
          tokenKept: true,
          tokenCanBeKept: true,
        },
        changes: 0,
        changedModules: undefined,
      }));
      const button = cloudButton();
      expect(button).toContain("is-caution");
      expect(button).toContain('data-symbol="exclamationmark.icloud"');
      const label = button?.match(/aria-label="([^"]*)"/)?.[1];
      expect(label).toBe("The analysis server&#x27;s heartbeat is late: http://127.0.0.1:8765");
      expect(button).toContain(`title="${label}"`);
      expect(TOOLBAR_COMMANDS).toContain("analysisServer");

      codeAnalysisStore.update((now) => ({
        ...now,
        status: { ...(now.status as NonNullable<typeof now.status>), state: { kind: "local" } },
      }));
      expect(cloudButton()).toBeUndefined();
    } finally {
      stopFollowingCodeAnalysis();
    }
  });
});

describe("Window ▸ Analysis Server", () => {
  // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.build
  // @upstream-differs the shell's alone: a browser reads no server
  it("stands in the shell's menu and opens the tab, and is not in a browser's", () => {
    const asked: string[] = [];
    try {
      installDesktopOwnWindowsForTesting({
        open: (kind: string) => asked.push(kind),
        onShow: () => () => undefined,
        close: () => undefined,
      } as never);
      expect(analysisServerItem(), "no token, no command").toEqual([]);
      codeAnalysisStore.update((now) => ({
        ...now,
        available: true,
        status: {
          state: { kind: "connecting" },
          doubtful: false,
          serverHasNoHeartbeat: false,
          hasMirror: false,
          agentAccess: { kind: "earlier" },
        },
      }));
      const [item, ...more] = analysisServerItem();
      expect(more).toEqual([]);
      expect(item).toMatchObject({
        label: "Analysis Server",
        command: "menu.window.analysis-server",
      });
      (item as { onSelect: () => void }).onSelect();
      expect(asked).toEqual(["analysisServer"]);
      installDesktopOwnWindowsForTesting(null);
      expect(analysisServerItem()).toEqual([]);
    } finally {
      stopFollowingCodeAnalysis();
      installDesktopOwnWindowsForTesting();
    }
  });
});
