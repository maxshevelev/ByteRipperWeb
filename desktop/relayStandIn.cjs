// What the relay answers for the app while the app is not there.
// Upstream: Packages/AgentKit/Sources/AgentKit/RelayStandIn.swift.
//
// A client opens its session once. If the handshake (`initialize`, or a modern `server/discover`)
// is answered with an error, the client keeps the server without tools for the whole session;
// Claude Code does. So the relay answers the handshake itself: a server with no tools yet, whose
// lists may change. When the app comes, the relay sends `notifications/*/list_changed` and the
// client asks for the lists again — Claude Code does, in the same session. A tool call meanwhile
// is still answered with the reason.
//
// The handshake is not asked again: the instructions the stand-in gives stay the session's. So the
// relay keeps the app's own instructions from the last handshake it passed on (`instructionsCache`),
// and the stand-in gives those.
const fs = require("node:fs");
const path = require("node:path");
const { ENVIRONMENT_KEY, endpoint } = require("./agent-endpoint.cjs");

/** The handshake's versions, as `src/core/agent/mcpProtocol.ts` lists them. */
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MODERN_VERSIONS = ["2026-07-28"];
const PROTOCOL_VERSION_META = "io.modelcontextprotocol/protocolVersion";
const SERVER_INFO_META = "io.modelcontextprotocol/serverInfo";

/** Who answers for the app while it is away. */
const STAND_IN_INFO = { name: "byteripper", version: "relay", title: "ByteRipper" };

/**
 * The lists a server offers, and so the ones a stand-in declares and says have changed: a client
 * told of a list the server does not have would ask for it and be refused. The app offers all
 * three — its tools, and the review kit as prompts and resources (`AgentServer.content`) — and its
 * relay stands in for all three, as upstream's does.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/RelayStandIn.swift#RelayStandIn.Lists
 */
const LISTS = {
  tools: { tools: true, prompts: false, resources: false },
  all: { tools: true, prompts: true, resources: true },
};

/**
 * The capabilities a relay and the app declare alike: the lists can change, because the relay says
 * so when the app comes back.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/RelayStandIn.swift#RelayStandIn.capabilities
 */
function capabilities(legacy, lists = LISTS.all) {
  const members = { tools: { listChanged: true } };
  if (lists.prompts) members.prompts = { listChanged: true };
  if (lists.resources) {
    members.resources = legacy ? { subscribe: false, listChanged: true } : { listChanged: true };
  }
  return members;
}

/** A message, or undefined for a line that is not a JSON object. */
function messageOf(line) {
  try {
    const message = JSON.parse(typeof line === "string" ? line : line.toString("utf8"));
    return message !== null && typeof message === "object" && !Array.isArray(message)
      ? message
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A modern answer's own fields; a list is kept by nobody — the next request may find the app.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/RelayStandIn.swift#RelayStandIn.wrap
 */
function wrap(result, info, modern, list) {
  if (!modern) return result;
  return {
    ...result,
    resultType: "complete",
    _meta: { [SERVER_INFO_META]: info },
    ...(list ? { ttlMs: 0, cacheScope: "public" } : {}),
  };
}

const encodedLine = (value) => `${JSON.stringify(value)}\n`;

/**
 * The answer to `line` when the relay can give one itself: the handshake, a list (empty), a ping.
 * Undefined for a notification, for a line that is not a request, and for a request only the app
 * can answer — the caller answers that one with why it cannot.
 *
 * @param lists the lists the app offers (`LISTS`)
 * @upstream Packages/AgentKit/Sources/AgentKit/RelayStandIn.swift#RelayStandIn.answer
 */
function answer(line, info, instructions, lists = LISTS.all) {
  const message = messageOf(line);
  if (message === undefined || typeof message.method !== "string") return undefined;
  const id = message.id;
  if (id === undefined || id === null) return undefined;
  const params =
    message.params !== null && typeof message.params === "object" ? message.params : {};
  const meta = params._meta !== null && typeof params._meta === "object" ? params._meta : {};
  const modern = meta[PROTOCOL_VERSION_META] !== undefined;
  let result;
  switch (message.method) {
    case "initialize": {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const agreed = LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0];
      result = {
        protocolVersion: agreed,
        capabilities: capabilities(true, lists),
        serverInfo: info,
        instructions,
      };
      break;
    }
    case "server/discover":
      result = wrap(
        {
          supportedVersions: [...MODERN_VERSIONS, ...LEGACY_VERSIONS],
          capabilities: capabilities(false, lists),
          instructions,
        },
        info,
        true,
        true
      );
      break;
    case "tools/list":
      result = wrap({ tools: [] }, info, modern, true);
      break;
    case "prompts/list":
      if (!lists.prompts) return undefined;
      result = wrap({ prompts: [] }, info, modern, true);
      break;
    case "resources/list":
      if (!lists.resources) return undefined;
      result = wrap({ resources: [] }, info, modern, true);
      break;
    case "resources/templates/list":
      if (!lists.resources) return undefined;
      result = wrap({ resourceTemplates: [] }, info, modern, true);
      break;
    case "ping":
      result = wrap({}, info, modern, false);
      break;
    default:
      return undefined;
  }
  return encodedLine({ jsonrpc: "2.0", id, result });
}

/**
 * The notifications that tell a client to ask for `lists` again, one line each: sent when the app
 * comes.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/RelayStandIn.swift#RelayStandIn.listsChanged
 */
function listsChanged(lists = LISTS.all) {
  return ["tools", "prompts", "resources"]
    .filter((name) => lists[name])
    .map((name) => encodedLine({ jsonrpc: "2.0", method: `notifications/${name}/list_changed` }))
    .join("");
}

/**
 * The instructions a stand-in gives: the app's own from its last handshake, with a word that it is
 * not answering yet; without them, what is wrong and that the full guidance comes with a new
 * conversation.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/RelayStandIn.swift#RelayStandIn.instructions
 */
function instructions(kept, away) {
  if (typeof kept === "string" && kept.length > 0) {
    return `${kept}\n\n${away} Its tools appear in this session by themselves once it answers.`;
  }
  return (
    `${away} Its tools appear in this session by themselves once it answers;` +
    " its guidance for them comes with the next conversation started while it runs."
  );
}

/**
 * The app's instructions from the last handshake a relay passed on, kept in a file so that a relay
 * started while the app is away can give them. Written only when they change.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/RelayStandIn.swift#RelayStandIn.InstructionsCache
 */
function instructionsCache(file) {
  let known;
  return {
    /** What the file holds; undefined when there is none. */
    load() {
      if (known === undefined) {
        try {
          known = fs.readFileSync(file, "utf8");
        } catch {
          known = undefined;
        }
      }
      return known;
    },
    /**
     * Keeps the instructions of `line` when it is the answer to a handshake — it says
     * `protocolVersion` or `supportedVersions` — and carries some.
     */
    remember(line) {
      const text = typeof line === "string" ? line : line.toString("utf8");
      if (!text.includes('"instructions"')) return;
      const result = messageOf(text)?.result;
      if (result === null || typeof result !== "object") return;
      if (result.protocolVersion === undefined && result.supportedVersions === undefined) return;
      const said = result.instructions;
      if (typeof said !== "string" || said.length === 0 || said === known) return;
      known = said;
      const temporary = `${file}.${process.pid}.tmp`;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(temporary, said);
        fs.renameSync(temporary, file);
      } catch {
        // Kept in memory for this relay; the next one gives the reason alone. A half-made copy is
        // not left behind.
        try {
          fs.rmSync(temporary, { force: true });
        } catch {
          // Nothing more to do.
        }
      }
    },
  };
}

/**
 * Where the instructions are kept: beside the socket, as upstream keeps them, so each endpoint has
 * its own — or, for a named pipe, which is in no folder, in the account's application data under
 * the app's name: the account's own pipe under the plain name, and any other pipe
 * (`BYTERIPPER_AGENT_SOCKET`) under a name that carries the pipe's, so two endpoints never share
 * one file.
 *
 * @web-only upstream's endpoint is always a file in a folder
 */
function instructionsFile(address, env = process.env, home = require("node:os").homedir()) {
  const name = "byteripper-mcp.instructions";
  const pipe = "\\\\.\\pipe\\";
  if (!address.startsWith(pipe)) return path.join(path.dirname(address), name);
  const roaming = env.APPDATA || path.join(home, "AppData", "Roaming");
  const own = endpoint({ ...env, [ENVIRONMENT_KEY]: "" }, "win32");
  if (address.toLowerCase() === own.toLowerCase()) return path.join(roaming, "ByteRipper", name);
  const pipeName = address.slice(pipe.length).replace(/[^A-Za-z0-9._-]/g, "_") || "pipe";
  return path.join(roaming, "ByteRipper", `byteripper-mcp-${pipeName}.instructions`);
}

module.exports = {
  LISTS,
  STAND_IN_INFO,
  answer,
  capabilities,
  instructions,
  instructionsCache,
  instructionsFile,
  listsChanged,
};
