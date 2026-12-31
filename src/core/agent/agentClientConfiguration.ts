import { AGENT_LAUNCH_KEY } from "@/core/agent/agentEndpoint";
import { prettyText } from "@/core/agent/json";
import { L } from "@/core/localization/localization";

/**
 * What an agent's client is configured with to reach this copy of the app: the app's own
 * executable, run as Node over the relay script, by their real paths — so a copy of the app moved
 * to another folder hands out its own.
 *
 * Every client is told the same things — a name, the stdio transport, the command, its argument and
 * its environment — and each wants them in its own form: a command, a JSON block for a file, or
 * fields in a settings screen.
 *
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration
 * @upstream-differs the command is the executable with the relay script as its argument and
 * `ELECTRON_RUN_AS_NODE` in its environment, where upstream's is a helper inside the bundle
 */

/** The name the server is registered under in every client. @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.serverName */
export const AGENT_SERVER_NAME = "byteripper";

/** What the shell says of the relay a client launches (`desktop/agent.cjs`). */
export interface RelayCommand {
  readonly command: string;
  readonly script: string;
  readonly environment: { readonly [key: string]: string };
  readonly platform: string;
}

/**
 * The kinds of client, in the order the menu lists them.
 *
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.Client
 * @upstream-differs without Gemini CLI: it drops `ELECTRON_RUN_AS_NODE` from a server's environment
 * (its `BLOCKED_EXECUTION_ENVS`), so the app itself would start in the relay's place (Design/GAPS.md,
 * G178)
 */
export const AGENT_CLIENTS = [
  "claudeCode",
  "claudeDesktop",
  "codex",
  "cursor",
  "deepSeek",
  "antigravity",
  "openCode",
  /** GitHub Copilot in VS Code, and Copilot's own command line: one file. */
  "vsCode",
  /** Any other MCP client: the parameters as a list, for a settings screen that asks for them one by one. */
  "other",
] as const;
export type AgentClient = (typeof AGENT_CLIENTS)[number];

/** The name in the client menu. Product names, except the last. @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.Client.title */
export function clientTitle(client: AgentClient): string {
  switch (client) {
    case "claudeCode":
      return "Claude Code";
    case "claudeDesktop":
      return "Claude Desktop";
    case "codex":
      return "Codex";
    case "cursor":
      return "Cursor";
    case "deepSeek":
      return "DeepSeek Harness";
    case "antigravity":
      return "Antigravity";
    case "openCode":
      return "OpenCode";
    case "vsCode":
      return "VS Code (GitHub Copilot)";
    case "other":
      return L("Other Client");
  }
}

const onWindows = (relay: RelayCommand) => relay.platform === "win32";

/**
 * Where the text goes, said above the preview.
 *
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.Client.destination
 */
export function clientDestination(client: AgentClient, relay: RelayCommand): string {
  switch (client) {
    case "claudeCode":
    case "codex":
      return L(
        "Run this command once in a terminal. It adds ByteRipper to %1$@ for every folder.",
        clientTitle(client)
      );
    case "claudeDesktop":
      return L(
        "Add this to Claude Desktop's configuration file, %1$@, and restart Claude Desktop.",
        onWindows(relay)
          ? "%APPDATA%\\Claude\\claude_desktop_config.json"
          : "~/Library/Application Support/Claude/claude_desktop_config.json"
      );
    case "cursor":
      return L(
        "Add this to Cursor's configuration file, %1$@, for every project — or to %2$@ in one project.",
        onWindows(relay) ? "%USERPROFILE%\\.cursor\\mcp.json" : "~/.cursor/mcp.json",
        ".cursor/mcp.json"
      );
    case "openCode":
      // Version 1 has no such option: a named server always goes into its global configuration.
      return L(
        "Run this command once in a terminal. It adds ByteRipper to OpenCode 2 for every folder. For OpenCode 1, leave out %1$@.",
        "--global"
      );
    case "deepSeek":
      return L(
        "In DeepSeek Harness, open Plugins and switch on Connectors there. Then add an MCP server of the local command kind with these parameters."
      );
    case "antigravity":
      return L(
        "Add this to %1$@'s configuration file, %2$@.",
        clientTitle(client),
        onWindows(relay)
          ? "%USERPROFILE%\\.gemini\\config\\mcp_config.json"
          : "~/.gemini/config/mcp_config.json"
      );
    case "vsCode":
      return L(
        "Add this to %1$@'s configuration file, %2$@.",
        "GitHub Copilot",
        onWindows(relay) ? "%USERPROFILE%\\.copilot\\mcp-config.json" : "~/.copilot/mcp-config.json"
      );
    case "other":
      return L("Enter these parameters in the client's MCP server settings.");
  }
}

/**
 * How a review is started in a session of the client: with a command, where the client makes one
 * of a server's prompt; with a message, where it has no commands for prompts, or does not document
 * their form, and its agent reads MCP resources: the role is one.
 *
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.Client.ReviewStart
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.Client.ReviewStart.text
 */
export interface ReviewStart {
  readonly kind: "command" | "message";
  readonly text: string;
}

/**
 * The lead's role, which the app's MCP gives from the server's kit (`ReviewKit`) as a prompt and
 * as a resource; the text is the same.
 *
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.Client.roleURI
 */
export const REVIEW_ROLE_URI = "byteripper://kit/review-roles/roles/review.md";

/**
 * Undefined for a client whose agents, a subagent included, are not known to read MCP resources:
 * the rules of a review are resources. Checked by upstream in the clients' documentation and
 * sources, 2026-12-31.
 *
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.Client.reviewStart
 */
export function clientReviewStart(client: AgentClient): ReviewStart | undefined {
  switch (client) {
    case "claudeCode":
      return { kind: "command", text: `/mcp__${AGENT_SERVER_NAME}__review` };
    case "openCode":
      return { kind: "command", text: `/${AGENT_SERVER_NAME}:review` };
    case "codex":
    case "deepSeek":
    case "other":
      // Read by the agent, so in English in every language of the app.
      return {
        kind: "message",
        text: `Read the resource ${REVIEW_ROLE_URI} of the MCP server ${AGENT_SERVER_NAME}. It is your role in this session: work by it.`,
      };
    case "claudeDesktop":
    case "cursor":
    case "antigravity":
    case "vsCode":
      return undefined;
  }
}

/** A path quoted for the shell: double quotes on Windows, single elsewhere. */
function quoted(path: string, relay: RelayCommand): string {
  return onWindows(relay)
    ? `"${path.replaceAll('"', '\\"')}"`
    : `'${path.replaceAll("'", "'\\''")}'`;
}

/** The relay's own variables, and with `launches` on the one that lets it start the app, sorted by name. */
function environmentOf(relay: RelayCommand, launches: boolean): { [key: string]: string } {
  const all: { [key: string]: string } = { ...relay.environment };
  if (launches) all[AGENT_LAUNCH_KEY] = "1";
  return Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

const pairs = (environment: { [key: string]: string }): string[] =>
  Object.entries(environment).map(([key, value]) => `${key}=${value}`);

/**
 * The text for `client`, naming the relay; with `launches` on, the variable that lets the relay
 * start the app goes with it.
 *
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentClientConfiguration.text
 */
export function clientText(client: AgentClient, relay: RelayCommand, launches = false): string {
  const environment = environmentOf(relay, launches);
  const variables = pairs(environment)
    .map((pair) => ` --env ${pair}`)
    .join("");
  const command = `${quoted(relay.command, relay)} ${quoted(relay.script, relay)}`;
  switch (client) {
    case "claudeCode":
      // User scope: a technician talks to the app from whatever folder they are in.
      // `--env` after the name: it takes every word up to the next option, and put first it
      // would take the name too.
      return `claude mcp add --scope user ${AGENT_SERVER_NAME}${variables} -- ${command}`;
    case "codex":
      return `codex mcp add ${AGENT_SERVER_NAME}${variables} -- ${command}`;
    case "openCode":
      return `opencode mcp add ${AGENT_SERVER_NAME} --global${variables} -- ${command}`;
    case "claudeDesktop":
    case "cursor":
    case "antigravity":
    case "vsCode":
      // They read the same block; Copilot wants two members more. A file that already lists
      // servers takes the inner entry beside them.
      return prettyText({
        mcpServers: {
          [AGENT_SERVER_NAME]: {
            command: relay.command,
            args: [relay.script],
            env: environment,
            ...(client === "vsCode" ? { type: "stdio", tools: ["*"] } : {}),
          },
        },
      });
    case "deepSeek":
    case "other": {
      const rows: [string, string][] = [
        [L("Name"), AGENT_SERVER_NAME],
        [L("Transport"), "stdio"],
        [L("Command"), relay.command],
        [L("Arguments"), relay.script],
        [L("Environment"), pairs(environment).join(" ") || L("none")],
      ];
      const width = Math.max(...rows.map(([label]) => label.length));
      return rows.map(([label, value]) => `${label.padEnd(width, " ")}  ${value}`).join("\n");
    }
  }
}
