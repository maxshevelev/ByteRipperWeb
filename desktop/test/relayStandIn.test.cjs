// What the relay answers for the app while the app is away: a session opened with no tools whose
// list may change, never a refused handshake. Ported from upstream's
// `Packages/AgentKit/Tests/AgentKitTests/RelayStandInTests.swift`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { ENVIRONMENT_KEY, endpoint } = require("../agent-endpoint.cjs");
const standIn = require("../relayStandIn.cjs");

const info = { name: "byteripper", version: "relay" };
const answer = (text, lists = standIn.LISTS.all) => {
  const line = standIn.answer(text, info, "Not running.", lists);
  return line === undefined ? undefined : JSON.parse(line);
};
const META = '"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}';

// @upstream Packages/AgentKit/Tests/AgentKitTests/RelayStandInTests.swift#RelayStandInTests.testALegacyHandshakeIsAnsweredWithListsThatCanChange
test("a legacy handshake is answered with a list that can change", () => {
  const opened = answer(
    '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'
  );
  assert.equal(opened.id, 0);
  assert.equal(opened.result.protocolVersion, "2025-06-18");
  assert.equal(opened.result.capabilities.tools.listChanged, true);
  assert.equal(opened.result.instructions, "Not running.");
});

// @upstream Packages/AgentKit/Tests/AgentKitTests/RelayStandInTests.swift#RelayStandInTests.testAModernDiscoveryAndListCarryWhatTheSpecificationRequires
test("a modern discovery and list carry what the specification requires", () => {
  const discover = answer(
    `{"jsonrpc":"2.0","id":"d","method":"server/discover","params":{${META}}}`
  );
  assert.equal(discover.result.resultType, "complete");
  assert.equal(discover.result.ttlMs, 0);
  assert.equal(discover.result.cacheScope, "public");
  const list = answer(`{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{${META}}}`);
  assert.deepEqual(list.result.tools, []);
  assert.equal(list.result.ttlMs, 0, "kept by nobody: the next ask may find the app");
});

// @upstream Packages/AgentKit/Tests/AgentKitTests/RelayStandInTests.swift#RelayStandInTests.testACallANotificationAndAnUnknownMethodAreLeftToTheRelay
test("a call, a notification and an unknown method are left to the relay", () => {
  assert.equal(
    answer('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"documents"}}'),
    undefined
  );
  assert.equal(answer('{"jsonrpc":"2.0","method":"notifications/initialized"}'), undefined);
  assert.equal(answer('{"jsonrpc":"2.0","id":3,"method":"subscriptions/listen"}'), undefined);
});

// @upstream Packages/AgentKit/Tests/AgentKitTests/RelayStandInTests.swift#RelayStandInTests.testTheListsChangedLinesAreOnePerList
test("the list-changed lines are one per list", () => {
  const lines = standIn
    .listsChanged(standIn.LISTS.all)
    .split("\n")
    .filter((line) => line !== "");
  assert.deepEqual(
    lines.map((line) => JSON.parse(line).method),
    [
      "notifications/tools/list_changed",
      "notifications/prompts/list_changed",
      "notifications/resources/list_changed",
    ]
  );
  assert.equal(
    standIn.listsChanged(standIn.LISTS.tools),
    '{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n'
  );
  assert.equal(standIn.listsChanged(), standIn.listsChanged(standIn.LISTS.all), "the app's relay");
});

// A server with tools only: the stand-in declares no other list and answers none, so a client
// never asks the server for one it lacks.
// @upstream Packages/AgentKit/Tests/AgentKitTests/RelayStandInTests.swift#RelayStandInTests.testAServerWithToolsOnlyIsStoodInForWithToolsOnly
test("a server with tools only is stood in for with tools only", () => {
  const opened = answer(
    '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
    standIn.LISTS.tools
  );
  assert.deepEqual(opened.result.capabilities, { tools: { listChanged: true } });
  assert.equal(
    answer('{"jsonrpc":"2.0","id":1,"method":"prompts/list"}', standIn.LISTS.tools),
    undefined
  );
});

// The app's relay stands in for its prompts and resources too, with empty lists, in both
// generations, as upstream's relay does (`lists: .all`): a client told of them asks the app
// itself once it is told they changed.
// @web-only upstream's relay passes `.all` in its `main.swift`, whose test is the session's
test("the app's prompts and resources are stood in for with empty lists", () => {
  const legacy = answer(
    '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'
  );
  assert.deepEqual(legacy.result.capabilities, {
    tools: { listChanged: true },
    prompts: { listChanged: true },
    resources: { subscribe: false, listChanged: true },
  });
  const discover = answer(
    `{"jsonrpc":"2.0","id":"d","method":"server/discover","params":{${META}}}`
  );
  assert.deepEqual(discover.result.capabilities.resources, { listChanged: true });
  assert.deepEqual(answer('{"jsonrpc":"2.0","id":1,"method":"prompts/list"}').result, {
    prompts: [],
  });
  assert.deepEqual(answer('{"jsonrpc":"2.0","id":2,"method":"resources/list"}').result, {
    resources: [],
  });
  const templates = answer(
    `{"jsonrpc":"2.0","id":3,"method":"resources/templates/list","params":{${META}}}`
  );
  assert.deepEqual(templates.result.resourceTemplates, []);
  assert.equal(templates.result.ttlMs, 0);
  assert.equal(
    answer('{"jsonrpc":"2.0","id":4,"method":"prompts/get","params":{"name":"review"}}'),
    undefined
  );
  assert.equal(
    answer(
      '{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"byteripper://kit/x.md"}}'
    ),
    undefined
  );
});

// @upstream Packages/AgentKit/Tests/AgentKitTests/RelayStandInTests.swift#RelayStandInTests.testTheInstructionsAreTheServersWhenTheRelayKeptThem
test("the instructions are the app's when the relay kept them", () => {
  const kept = standIn.instructions("Use documents first.", "Not running.");
  assert.ok(kept.startsWith("Use documents first.\n\nNot running."), kept);
  const none = standIn.instructions(undefined, "Not running.");
  assert.ok(none.startsWith("Not running."), none);
  assert.ok(none.includes("next conversation"), none);
});

// Kept from a handshake's answer only, and read back by a relay started later.
// @upstream Packages/AgentKit/Tests/AgentKitTests/RelayStandInTests.swift#RelayStandInTests.testTheCacheKeepsAHandshakesInstructionsAcrossRelays
test("the cache keeps a handshake's instructions across relays", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-instructions-"));
  try {
    const file = path.join(folder, "byteripper-mcp.instructions");
    const cache = standIn.instructionsCache(file);
    cache.remember(
      '{"jsonrpc":"2.0","id":5,"result":{"content":[],"instructions":"not a handshake"}}'
    );
    assert.equal(cache.load(), undefined);
    cache.remember(
      '{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":"2025-06-18","instructions":"Real guidance."}}'
    );
    assert.equal(standIn.instructionsCache(file).load(), "Real guidance.");
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a named pipe keeps its instructions in the account's application data", () => {
  const env = { APPDATA: "C:\\Users\\max\\AppData\\Roaming" };
  const own = endpoint({ ...env, [ENVIRONMENT_KEY]: "" }, "win32");
  assert.equal(
    standIn.instructionsFile(own, env),
    path.join("C:\\Users\\max\\AppData\\Roaming", "ByteRipper", "byteripper-mcp.instructions")
  );
  assert.equal(
    standIn.instructionsFile("/tmp/x/agent.sock", {}),
    path.join("/tmp/x", "byteripper-mcp.instructions")
  );
});

// Upstream keeps the file beside the socket, so each endpoint has its own; a pipe moved by
// BYTERIPPER_AGENT_SOCKET has one of its own too, its name in the file's.
test("another named pipe keeps its instructions apart from the account's own", () => {
  const env = { APPDATA: "C:\\Users\\max\\AppData\\Roaming" };
  const own = standIn.instructionsFile(endpoint({ ...env, [ENVIRONMENT_KEY]: "" }, "win32"), env);
  const other = standIn.instructionsFile("\\\\.\\pipe\\Bench:Test/2", env);
  const third = standIn.instructionsFile("\\\\.\\pipe\\Bench-other", env);
  assert.notEqual(other, own);
  assert.notEqual(other, third);
  assert.equal(
    other,
    path.join(
      "C:\\Users\\max\\AppData\\Roaming",
      "ByteRipper",
      "byteripper-mcp-Bench_Test_2.instructions"
    )
  );
});

// A copy that could not be put in place is not left beside the file.
test("a failed write leaves no temporary file behind", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-instructions-"));
  try {
    // A folder where the file should be: the rename fails.
    const file = path.join(folder, "byteripper-mcp.instructions");
    fs.mkdirSync(path.join(file, "occupied"), { recursive: true });
    const cache = standIn.instructionsCache(file);
    cache.remember(
      '{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":"2025-06-18","instructions":"Kept."}}'
    );
    assert.equal(cache.load(), "Kept.");
    assert.deepEqual(fs.readdirSync(folder).sort(), ["byteripper-mcp.instructions"]);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
