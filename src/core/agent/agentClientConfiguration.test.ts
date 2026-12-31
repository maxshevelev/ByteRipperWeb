import { describe, expect, it } from "vitest";
import {
  AGENT_CLIENTS,
  clientDestination,
  clientReviewStart,
  clientText,
  clientTitle,
  type RelayCommand,
} from "@/core/agent/agentClientConfiguration";
import { parseJson } from "@/core/agent/json";

const windows: RelayCommand = {
  command: "C:\\Users\\bench\\AppData\\Local\\Programs\\ByteRipper\\ByteRipper.exe",
  script:
    "C:\\Users\\bench\\AppData\\Local\\Programs\\ByteRipper\\resources\\app.asar.unpacked\\relay.cjs",
  environment: { ELECTRON_RUN_AS_NODE: "1" },
  platform: "win32",
};
const mac: RelayCommand = {
  command: "/Applications/My Tools/ByteRipper.app/Contents/MacOS/ByteRipper",
  script: "/Applications/My Tools/ByteRipper.app/Contents/Resources/relay.cjs",
  environment: { ELECTRON_RUN_AS_NODE: "1" },
  platform: "darwin",
};

describe("a client's configuration", () => {
  // Every client is told the same things in its own form.
  // @upstream ByteRipperTests/AgentUITests.swift#AgentUITests.testTheTabPreviewsEachClientsConfiguration
  it("names the executable and the relay for every client", () => {
    for (const client of AGENT_CLIENTS) {
      const text = clientText(client, windows);
      const json = ["claudeDesktop", "cursor", "antigravity", "vsCode"].includes(client);
      expect(text).toContain(json ? windows.command.replaceAll("\\", "\\\\") : windows.command);
      expect(text).toContain("byteripper");
      expect(text).toContain("ELECTRON_RUN_AS_NODE");
    }
  });

  // @upstream ByteRipperTests/AgentUITests.swift#AgentUITests.testTheClaudeCodeCommandNamesTheRelayQuotedForTheShell
  it("quotes the Claude Code command for the shell of the platform", () => {
    expect(clientText("claudeCode", windows)).toBe(
      `claude mcp add --scope user byteripper --env ELECTRON_RUN_AS_NODE=1 -- "${windows.command}" "${windows.script}"`
    );
    expect(clientText("claudeCode", mac)).toBe(
      `claude mcp add --scope user byteripper --env ELECTRON_RUN_AS_NODE=1 -- '${mac.command}' '${mac.script}'`
    );
  });

  // @upstream ByteRipperTests/AgentUITests.swift#AgentUITests.testClaudeDesktopAndCursorGetTheSameJSONBlockOneMemberPerLine
  it("writes the block Claude Desktop and Cursor read as JSON with the entry under mcpServers", () => {
    for (const client of ["claudeDesktop", "cursor"] as const) {
      expect(parseJson(clientText(client, windows))).toEqual({
        mcpServers: {
          byteripper: {
            command: windows.command,
            args: [windows.script],
            env: { ELECTRON_RUN_AS_NODE: "1" },
          },
        },
      });
    }
  });

  // @upstream ByteRipperTests/AgentUITests.swift#AgentUITests.testAnOtherClientIsGivenTheParametersOneByOne
  it("lists the parameters one by one for another client", () => {
    const rows = clientText("other", windows).split("\n");
    expect(rows.map((row) => row.split("  ")[0]?.trim())).toEqual([
      "Name",
      "Transport",
      "Command",
      "Arguments",
      "Environment",
    ]);
    expect(rows[1]).toMatch(/stdio$/);
  });

  // The command of each client that has one, with the launch variable where that client takes it.
  // @upstream ByteRipperTests/AgentUITests.swift#AgentUITests.testEachClientsCommand
  // @upstream-differs the relay is a script run by the app's executable, with a variable of its own;
  // no Gemini CLI
  it("writes each client's own command", () => {
    const run = `'${mac.command}' '${mac.script}'`;
    const node = "ELECTRON_RUN_AS_NODE=1";
    const launch = "BYTERIPPER_LAUNCH=1";
    expect(clientText("codex", mac)).toBe(`codex mcp add byteripper --env ${node} -- ${run}`);
    expect(clientText("codex", mac, true)).toBe(
      `codex mcp add byteripper --env ${launch} --env ${node} -- ${run}`
    );
    expect(clientText("openCode", mac, true)).toBe(
      `opencode mcp add byteripper --global --env ${launch} --env ${node} -- ${run}`
    );
    expect(parseJson(clientText("vsCode", mac))).toEqual({
      mcpServers: {
        byteripper: {
          type: "stdio",
          command: mac.command,
          args: [mac.script],
          env: { ELECTRON_RUN_AS_NODE: "1" },
          tools: ["*"],
        },
      },
    });
  });

  // Every client offered says what to type, and those whose agents cannot read the rules are not
  // offered.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheReviewIsStartedInEachClientsOwnWay
  // @upstream-differs no Gemini CLI
  it("starts a review in each client's own way", () => {
    const command = (text: string) => ({ kind: "command", text });
    expect(clientReviewStart("claudeCode")).toEqual(command("/mcp__byteripper__review"));
    expect(clientReviewStart("openCode")).toEqual(command("/byteripper:review"));
    expect(AGENT_CLIENTS.filter((client) => clientReviewStart(client) !== undefined)).toEqual([
      "claudeCode",
      "codex",
      "deepSeek",
      "openCode",
      "other",
    ]);
  });

  it("says where the file is on the platform it runs on", () => {
    expect(clientDestination("antigravity", windows)).toContain(
      "%USERPROFILE%\\.gemini\\config\\mcp_config.json"
    );
    expect(clientDestination("vsCode", windows)).toContain(
      "%USERPROFILE%\\.copilot\\mcp-config.json"
    );
    expect(clientDestination("vsCode", mac)).toContain("~/.copilot/mcp-config.json");
    expect(clientDestination("claudeDesktop", windows)).toContain(
      "%APPDATA%\\Claude\\claude_desktop_config.json"
    );
    expect(clientDestination("claudeDesktop", mac)).toContain(
      "~/Library/Application Support/Claude"
    );
    expect(clientDestination("cursor", windows)).toContain("%USERPROFILE%\\.cursor\\mcp.json");
    expect(AGENT_CLIENTS.map(clientTitle)).toEqual([
      "Claude Code",
      "Claude Desktop",
      "Codex",
      "Cursor",
      "DeepSeek Harness",
      "Antigravity",
      "OpenCode",
      "VS Code (GitHub Copilot)",
      "Other Client",
    ]);
  });

  // The relay starts the app only when the client's configuration says so: off by default, the
  // switch puts the variable in every form.
  // @upstream ByteRipperTests/AgentUITests.swift#AgentUITests.testTheLaunchSwitchPutsTheLaunchVariableInEveryConfiguration
  it("puts the launch variable in every form only when the switch is on", () => {
    expect(clientText("claudeCode", mac, true)).toBe(
      `claude mcp add --scope user byteripper --env BYTERIPPER_LAUNCH=1 --env ELECTRON_RUN_AS_NODE=1 -- '${mac.command}' '${mac.script}'`
    );
    expect(clientText("claudeCode", mac)).not.toContain("BYTERIPPER_LAUNCH");
    for (const client of ["claudeDesktop", "cursor"] as const) {
      const on = parseJson(clientText(client, windows, true)) as {
        mcpServers: { byteripper: { env: Record<string, string> } };
      };
      expect(on.mcpServers.byteripper.env).toEqual({
        BYTERIPPER_LAUNCH: "1",
        ELECTRON_RUN_AS_NODE: "1",
      });
      const off = parseJson(clientText(client, windows, false)) as {
        mcpServers: { byteripper: { env: Record<string, string> } };
      };
      expect(off.mcpServers.byteripper.env).toEqual({ ELECTRON_RUN_AS_NODE: "1" });
    }
    expect(clientText("other", windows, true)).toContain(
      "BYTERIPPER_LAUNCH=1 ELECTRON_RUN_AS_NODE=1"
    );
  });
});
