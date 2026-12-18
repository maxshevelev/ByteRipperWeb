import type React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { agentService } from "@/state/agent/agentService";
import { codeAnalysisStore, stopFollowingCodeAnalysis } from "@/state/codeAnalysisStore";
import { Toolbar } from "@/ui/shell/Toolbar";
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
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheCloudOpensTheCodeAnalysisSettings
  // @upstream-differs a page rendered to markup is not clicked: the button, its name and the
  // command it sends are checked, and the tab it opens is Settings' test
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
        },
        settings: {
          mode: "server",
          serverAddress: "http://127.0.0.1:8765",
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
      expect(TOOLBAR_COMMANDS).toContain("codeAnalysisSettings");

      codeAnalysisStore.update((now) => ({
        ...now,
        status: { ...(now.status as NonNullable<typeof now.status>), state: { kind: "off" } },
      }));
      expect(cloudButton()).toBeUndefined();
    } finally {
      stopFollowingCodeAnalysis();
    }
  });
});
