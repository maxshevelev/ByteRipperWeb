// The agent service in the main process, through a real endpoint and the real relay: a fake
// service answers each line it is handed where only the transport is tested, and the service built
// from the app's TypeScript (`agent/agent-host.cjs`, `npm run build:agent`) where a call goes
// through to the window that runs it.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const leftovers = require("./leftovers.cjs");
const { register } = require("../agent.cjs");
const { endpoint, isPipe, launchesApp } = require("../agent-endpoint.cjs");

/** A service that answers every line with an echo of it: the transport's test. */
function echoService() {
  return (_transport, _changed) => {
    const sends = new Map();
    const host = {
      adopt: (id, send) => sends.set(id, send),
      receive: (id, bytes) =>
        sends.get(id)?.(new Uint8Array(Buffer.from(`echo:${Buffer.from(bytes).toString()}`))),
      release: (id) => sends.delete(id),
      setEndpoint: () => undefined,
      status: () => ({}),
      logState: () => ({ log: [], toolStats: {} }),
      clearLog: () => undefined,
      resetToolStats: () => undefined,
    };
    return { host, router: { gone: () => undefined }, offer: () => undefined };
  };
}

/** An `ipcMain` that is an emitter with `handle`, and a page whose `send` is recorded. */
function harness(service = echoService()) {
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const sent = new EventEmitter();
  const page = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: (channel, ...args) => sent.emit(channel, ...args),
  });
  const app = Object.assign(new EventEmitter(), { isPackaged: false });
  register(ipc, () => true, app, { service });
  const event = { sender: page };
  return {
    sent,
    app,
    invoke: (channel, ...args) => handlers.get(channel)(event, ...args),
    post: (channel, ...args) => ipc.emit(channel, event, ...args),
  };
}

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-agent-"));
const addressIn = (folder) =>
  process.platform === "win32"
    ? `\\\\.\\pipe\\ByteRipper-test-${path.basename(folder)}`
    : path.join(folder, "agent.sock");

test("the endpoint is a named pipe on Windows and a socket elsewhere", () => {
  assert.equal(isPipe(endpoint({}, "win32")), true);
  assert.match(endpoint({ USERNAME: "bench" }, "win32"), /^\\\\\.\\pipe\\ByteRipper-agent-/);
  assert.equal(endpoint({ BYTERIPPER_AGENT_SOCKET: "/tmp/x.sock" }, "darwin"), "/tmp/x.sock");
  assert.match(
    endpoint({}, "darwin"),
    /Library[\\/]Application Support[\\/]ByteRipper[\\/]agent\.sock$/
  );
});

// Upstream: UnixSocketTests.testTheRelayStartsTheAppOnlyWhenToldTo.
test("the relay starts the app only when its client's configuration says so", () => {
  assert.equal(launchesApp({}), false);
  assert.equal(launchesApp({ BYTERIPPER_LAUNCH: "" }), false);
  assert.equal(launchesApp({ BYTERIPPER_LAUNCH: "0" }), false);
  assert.equal(launchesApp({ BYTERIPPER_LAUNCH: " False " }), false);
  assert.equal(launchesApp({ BYTERIPPER_LAUNCH: "1" }), true);
  assert.equal(launchesApp({ BYTERIPPER_LAUNCH: "yes" }), true);
});

test("a line goes from the relay to the service and the answer comes back", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const { invoke } = harness();
  try {
    assert.deepEqual(await invoke("agent:enable", true), { ok: true, endpoint: where });

    const relay = leftovers.child(
      spawn(process.execPath, [path.join(__dirname, "..", "relay.cjs")], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["pipe", "pipe", "inherit"],
      })
    );
    // The line and its newline may come in two pieces.
    const answer = new Promise((resolve) => {
      let text = "";
      relay.stdout.on("data", (chunk) => {
        text += chunk;
        if (text.endsWith("\n")) resolve(text);
      });
    });
    relay.stdin.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    assert.equal(await answer, 'echo:{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    relay.stdin.end();
    await leftovers.exited(relay);
  } finally {
    await invoke("agent:enable", false);
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// Upstream's `AgentUITests.testASocketAnotherCopyHoldsIsReportedNotTaken`, the shell's half: the page
// is told why the service could not start (`agentService.test.ts`), and the endpoint stays the
// other copy's.
test("an endpoint another copy holds is reported, not taken", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const other = leftovers.server(net.createServer());
  await new Promise((resolve) => other.listen(where, resolve));
  const { invoke } = harness();
  try {
    const outcome = await invoke("agent:enable", true);
    assert.equal(outcome.ok, false);
    if (!isPipe(where)) {
      assert.equal(outcome.error, "Another copy of ByteRipper holds the agent endpoint.");
      assert.equal(fs.existsSync(where), true, "the other copy's socket is left where it is");
    }
    // The other copy still answers there.
    await new Promise((resolve, reject) => {
      const probe = net.connect(where, () => {
        probe.destroy();
        resolve();
      });
      probe.once("error", reject);
    });
  } finally {
    await invoke("agent:enable", false);
    await new Promise((resolve) => other.close(resolve));
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// The stand-in answers the handshake and the lists while the app is away (upstream bf864892);
// a call is what it cannot answer, and that answer says where the switch is.
test("with the service off, the relay answers a call with where the switch is", async () => {
  const folder = temporary();
  process.env.BYTERIPPER_AGENT_SOCKET = addressIn(folder);
  try {
    const relay = leftovers.child(
      spawn(process.execPath, [path.join(__dirname, "..", "relay.cjs")], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["pipe", "pipe", "ignore"],
      })
    );
    const answer = new Promise((resolve) =>
      relay.stdout.once("data", (chunk) => resolve(chunk.toString()))
    );
    relay.stdin.write(
      '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"documents","arguments":{}}}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n'
    );
    const reply = JSON.parse(await answer);
    assert.equal(reply.id, 7);
    assert.equal(reply.error.code, -32603);
    assert.match(reply.error.message, /Settings ▸ Agent/);
    assert.match(reply.error.message, /Start ByteRipper when an agent connects/);
    relay.stdin.end();
    await leftovers.exited(relay);
  } finally {
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("files by path are read only while the service is on", async () => {
  const folder = temporary();
  process.env.BYTERIPPER_AGENT_SOCKET = addressIn(folder);
  const { invoke } = harness();
  const file = path.join(folder, "dump.bin");
  fs.writeFileSync(file, Buffer.from([1, 2, 3, 4, 5, 6]));
  try {
    await assert.rejects(invoke("agent:file", { op: "stat", path: file }), /off/);
    await invoke("agent:enable", true);
    const stat = await invoke("agent:file", { op: "stat", path: file });
    assert.equal(stat.size, 6);
    assert.deepEqual(
      [...(await invoke("agent:file", { op: "read", path: file, offset: 2, length: 3 }))],
      [3, 4, 5]
    );
    const listing = await invoke("agent:file", { op: "list", path: folder, recursive: true });
    assert.deepEqual(listing.files, [file]);
    await assert.rejects(invoke("agent:file", { op: "stat", path: "relative.bin" }), /absolute/);
  } finally {
    await invoke("agent:enable", false);
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("the page reads a file it opened by path with the service off, and lists nothing", async () => {
  const folder = temporary();
  const { invoke } = harness();
  const file = path.join(folder, "dump.bin");
  fs.writeFileSync(file, Buffer.from([1, 2, 3, 4, 5, 6]));
  try {
    await assert.rejects(invoke("agent:file", { op: "stat", path: file }), /off/);
    const stat = await invoke("file:read", { op: "stat", path: file });
    assert.equal(stat.size, 6);
    assert.deepEqual(
      [...(await invoke("file:read", { op: "read", path: file, offset: 1, length: 2 }))],
      [2, 3]
    );
    await assert.rejects(invoke("file:read", { op: "list", path: folder }), /Unknown/);
    await assert.rejects(
      invoke("file:read", { op: "stat", path: path.join(folder, "gone.bin") }),
      /ENOENT/
    );
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

/** A page of the app: an emitter whose `send` is recorded, and which can be closed. */
function fakePage(id) {
  let destroyed = false;
  const one = Object.assign(new EventEmitter(), {
    id,
    sent: [],
    isDestroyed: () => destroyed,
    send: (channel, ...args) => {
      one.sent.push(channel);
      one.emit(`sent:${channel}`, ...args);
    },
    destroy: () => {
      destroyed = true;
      one.emit("destroyed");
    },
  });
  return one;
}

/** Asks `request` of the service through the real relay, and waits for the answer with `id`. */
async function throughRelay(lines, id) {
  const relay = leftovers.child(
    spawn(process.execPath, [path.join(__dirname, "..", "relay.cjs")], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["pipe", "pipe", "inherit"],
    })
  );
  let text = "";
  const answer = new Promise((resolve) => {
    relay.stdout.on("data", (chunk) => {
      text += chunk.toString();
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        const message = JSON.parse(line);
        if (message.id === id) resolve(message);
      }
    });
  });
  for (const line of lines) relay.stdin.write(`${JSON.stringify(line)}\n`);
  const reply = await answer;
  relay.stdin.end();
  await leftovers.exited(relay);
  return reply;
}

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } },
};
const INITIALIZED = { jsonrpc: "2.0", method: "notifications/initialized" };

// The owner's decision, 2026-12-09: the service is the app's, run in the main process, and goes
// on whatever window closes — the one that turned it on among them.
test("the service goes on when the window that turned it on closes", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  register(ipc, () => true, Object.assign(new EventEmitter(), { isPackaged: false }), {
    service: echoService(),
  });
  const first = fakePage(1);
  const enable = (sender, on) => handlers.get("agent:enable")({ sender }, on);
  const answers = () =>
    new Promise((resolve) => {
      const probe = net.connect(where);
      probe.once("connect", () => {
        probe.destroy();
        resolve(true);
      });
      probe.once("error", () => resolve(false));
    });
  try {
    assert.deepEqual(await enable(first, true), { ok: true, endpoint: where });
    first.destroy();
    assert.equal(await answers(), true, "the endpoint stays open");
    await enable(fakePage(2), false);
    assert.equal(await answers(), false, "the switch turned off closes it");
  } finally {
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// D7d: a call goes to the window that holds the document it names; the tools are those the
// windows described, and the log is the service's, told to the page that shows it.
test("a call is run by the window holding its document, and logged by the service", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const kept = [];
  register(ipc, () => true, Object.assign(new EventEmitter(), { isPackaged: false }), {
    catalogue: { read: () => undefined, write: (value) => kept.push(value) },
  });
  const front = fakePage(1);
  const behind = fakePage(2);
  const viewer = fakePage(3);
  const post = (sender, channel, ...args) => ipc.emit(channel, { sender }, ...args);
  try {
    post(front, "agent:catalogue", {
      info: { name: "byteripper", version: "test" },
      instructions: "Test.",
      tools: [
        {
          name: "bytes",
          description: "Reads bytes.",
          inputSchema: { type: "object" },
          annotations: { readOnly: true, destructive: false, idempotent: true },
        },
      ],
    });
    assert.equal(kept.length, 1, "the tools are kept for the next start");
    post(front, "agent:runner", { ids: ["d1"], focusedAt: 20 });
    post(behind, "agent:runner", { ids: ["d2"], focusedAt: 10 });
    // The window behind runs what it is sent, and answers.
    behind.on("sent:agent:call", (call) => {
      post(behind, "agent:answer", call.id, {
        kind: "json",
        value: { ran: call.tool, document: call.values.document },
      });
    });
    front.on("sent:agent:call", (call) => post(front, "agent:failed", call.id, "tool", "wrong"));
    assert.deepEqual(await handlers.get("agent:log")({ sender: viewer }), {
      log: [],
      toolStats: {},
    });
    assert.deepEqual(await handlers.get("agent:enable")({ sender: front }, true), {
      ok: true,
      endpoint: where,
    });

    const listed = await throughRelay(
      [INITIALIZE, INITIALIZED, { jsonrpc: "2.0", id: 2, method: "tools/list" }],
      2
    );
    assert.deepEqual(
      listed.result.tools.map((one) => one.name),
      ["bytes"]
    );
    const called = await throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "bytes", arguments: { document: "d2" } },
        },
      ],
      3
    );
    assert.equal(called.result.isError ?? false, false);
    assert.deepEqual(JSON.parse(called.result.content[0].text), { ran: "bytes", document: "d2" });
    // 11h: the Analysis Server's tab, in front with no panel up, is passed over for the window
    // behind it: a call naming no document is the dump window's.
    const server = fakePage(4);
    server.on("sent:agent:call", (call) =>
      post(server, "agent:answer", call.id, { kind: "json", value: { ran: "server" } })
    );
    post(server, "agent:runner", { ids: [], focusedAt: 30, holdsReader: false });
    const unnamed = await throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "bytes", arguments: {} } },
      ],
      4
    );
    assert.equal(unnamed.result.isError, true, "the dump window in front of the others ran it");
    assert.equal(server.sent.includes("agent:call"), false);
    for (let tries = 0; tries < 50 && !viewer.sent.includes("agent:log"); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(viewer.sent.includes("agent:log"), true, "the page showing the log is told");
  } finally {
    await handlers.get("agent:enable")({ sender: front }, false);
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// Every dump's tab closed and an app tab open, the app runs on: a call is run in a dump's tab the
// shell makes for it beside the app tab, once that tab's page says itself; `documents` lists none.
// @upstream ByteRipperApp/Agent/AgentDumpTools.swift#AgentDumpTools.openInNewTab
test("with no window of the workspace a call runs in the dump's tab made for it", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const post = (sender, channel, ...args) => ipc.emit(channel, { sender }, ...args);
  const appTab = fakePage(1);
  const made = fakePage(2);
  let opened = 0;
  const closed = [];
  register(ipc, () => true, Object.assign(new EventEmitter(), { isPackaged: false }), {
    catalogue: { read: () => undefined, write: () => undefined },
    closeWindow: (page) => {
      closed.push(page);
      return true;
    },
    openWindow: () => {
      opened++;
      // Its page comes up, says itself, and runs what it is sent.
      setTimeout(() => post(made, "agent:runner", { ids: [], focusedAt: 40 }), 20);
    },
  });
  made.on("sent:agent:call", (call) =>
    post(made, "agent:answer", call.id, { kind: "json", value: { ran: call.tool } })
  );
  try {
    post(appTab, "agent:catalogue", {
      info: { name: "byteripper", version: "test" },
      instructions: "Test.",
      tools: ["documents", "focus", "open_dump"].map((name) => ({
        name,
        description: "A tool.",
        inputSchema: { type: "object" },
        annotations: { readOnly: true, destructive: false, idempotent: true },
      })),
    });
    await handlers.get("agent:enable")({ sender: appTab }, true);
    const listed = await throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "documents", arguments: {} },
        },
      ],
      2
    );
    assert.deepEqual(JSON.parse(listed.result.content[0].text), { documents: [] });
    assert.equal(opened, 0, "nothing to list makes no tab");
    const focused = await throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "focus", arguments: {} } },
      ],
      4
    );
    assert.equal(focused.result.isError, true);
    assert.equal(focused.result.content[0].text, "No file is open in ByteRipper.");
    assert.equal(opened, 0, "a call that needs a file makes no tab");
    const called = await throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "open_dump", arguments: {} },
        },
      ],
      3
    );
    assert.equal(opened, 1);
    assert.deepEqual(JSON.parse(called.result.content[0].text), { ran: "open_dump" });
    // What it opened is in the background: the tab holds nothing, and goes.
    await new Promise((resolve) => setTimeout(resolve, 1_800));
    assert.deepEqual(closed, [made]);
  } finally {
    await handlers.get("agent:enable")({ sender: appTab }, false);
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// 10f: the service's own tools — the code-analysis client's — are listed and run with no window
// open, never sent to a page; the pages' tools join them in one list, no name twice.
test("the service's own tools run here with no window, and join the pages' in one list", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const own = {
    name: "ghidra_modules",
    description: "Lists modules.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnly: true, destructive: false, idempotent: true },
    run: async () => {
      // Built by another file: its refusal is known by its name.
      const error = new Error("Connected to none.");
      error.name = "AgentToolError";
      throw error;
    },
  };
  register(ipc, () => true, Object.assign(new EventEmitter(), { isPackaged: false }), {
    catalogue: { read: () => undefined, write: () => undefined },
    ownTools: [own],
  });
  const page = fakePage(1);
  const post = (sender, channel, ...args) => ipc.emit(channel, { sender }, ...args);
  const sentCalls = [];
  page.on("sent:agent:call", (call) => sentCalls.push(call.tool));
  const list = async () =>
    (
      await throughRelay(
        [INITIALIZE, INITIALIZED, { jsonrpc: "2.0", id: 2, method: "tools/list" }],
        2
      )
    ).result.tools.map((one) => one.name);
  try {
    assert.deepEqual(await handlers.get("agent:enable")({ sender: page }, true), {
      ok: true,
      endpoint: where,
    });
    assert.deepEqual(await list(), ["ghidra_modules"], "listed before any window has described");
    const called = await throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ghidra_modules" } },
      ],
      3
    );
    assert.equal(called.result.isError, true);
    assert.equal(called.result.content[0].text, "Connected to none.");

    const described = (name) => ({
      name,
      description: `The page's ${name}.`,
      inputSchema: { type: "object" },
      annotations: { readOnly: true, destructive: false, idempotent: true },
    });
    post(page, "agent:catalogue", {
      info: { name: "byteripper", version: "test" },
      instructions: "Test.",
      tools: [described("documents"), described("ghidra_modules")],
    });
    post(page, "agent:runner", { ids: ["d1"], focusedAt: 1 });
    assert.deepEqual(await list(), ["documents", "ghidra_modules"]);
    await throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "ghidra_modules" } },
      ],
      4
    );
    assert.deepEqual(sentCalls, [], "the service's own tool never travels to a page");
    const log = await handlers.get("agent:log")({ sender: page });
    assert.deepEqual(
      log.log.map((one) => [one.tool, one.outcome.kind]),
      [
        ["ghidra_modules", "toolError"],
        ["ghidra_modules", "toolError"],
      ]
    );
    assert.deepEqual(Object.keys(log.toolStats), ["ghidra_modules"]);
  } finally {
    await handlers.get("agent:enable")({ sender: page }, false);
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// 10f's review: a call under way when the app quits answers what is known of it — the
// code-analysis client, closed first, ending it — before the connection closes.
test("the quit lets a call under way answer before the connection closes", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const app = Object.assign(new EventEmitter(), { isPackaged: false, quits: 0 });
  app.quit = () => {
    app.quits += 1;
  };
  let closed = false;
  let started = false;
  // The code-analysis client's close, heard before the agent's (registered first, as in main.cjs).
  app.on("will-quit", () => {
    closed = true;
  });
  const own = {
    name: "ghidra_publish",
    description: "Publishes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnly: false, destructive: false, idempotent: false },
    run: async () => {
      started = true;
      while (!closed) await new Promise((resolve) => setTimeout(resolve, 5));
      const error = new Error(
        "The call was stopped: the app is closing. Whether the server carried the call out is not known: read what it holds before calling it again."
      );
      error.name = "GhidraHostError";
      throw error;
    },
  };
  register(ipc, () => true, app, {
    catalogue: { read: () => undefined, write: () => undefined },
    ownTools: [own],
  });
  const page = fakePage(1);
  try {
    assert.deepEqual(await handlers.get("agent:enable")({ sender: page }, true), {
      ok: true,
      endpoint: where,
    });
    const answered = throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ghidra_publish" } },
      ],
      3
    );
    for (let tries = 0; tries < 200 && !started; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(started, true);
    let prevented = false;
    app.emit("will-quit", { preventDefault: () => (prevented = true) });
    assert.equal(prevented, true, "the quit waits for the call");
    const answer = await answered;
    assert.equal(answer.result?.isError, true);
    assert.match(
      answer.result.content[0].text,
      /Whether the server carried the call out is not known/
    );
    for (let tries = 0; tries < 200 && app.quits === 0; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(app.quits, 1, "and then quits");
  } finally {
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

/**
 * The real relay, held open: lines are written to it one at a time, and answers waited for by id.
 * It starts at the first line, after the service is on: a relay whose first look finds no endpoint
 * stands in for the app and answers a call itself until its next look.
 */
function openRelay() {
  let relay;
  const answers = new Map();
  const waiting = new Map();
  let held = "";
  const start = () => {
    if (relay !== undefined) return;
    relay = leftovers.child(
      spawn(process.execPath, [path.join(__dirname, "..", "relay.cjs")], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["pipe", "pipe", "inherit"],
      })
    );
    relay.stdout.on("data", (chunk) => {
      held += chunk.toString();
      let newline = held.indexOf("\n");
      while (newline >= 0) {
        const message = JSON.parse(held.slice(0, newline));
        held = held.slice(newline + 1);
        newline = held.indexOf("\n");
        if (message.id === undefined) continue;
        answers.set(message.id, message);
        waiting.get(message.id)?.(message);
      }
    });
  };
  return {
    write: (line) => {
      start();
      relay.stdin.write(`${JSON.stringify(line)}\n`);
    },
    /** The answer with `id`, or undefined when none comes within ten seconds. */
    answer: (id) =>
      answers.has(id)
        ? Promise.resolve(answers.get(id))
        : new Promise((resolve) => {
            const bound = setTimeout(() => resolve(undefined), 10_000);
            waiting.set(id, (message) => {
              clearTimeout(bound);
              resolve(message);
            });
          }),
    async stop() {
      if (relay === undefined) return;
      relay.stdin.end();
      await leftovers.exited(relay);
    },
  };
}

// Once the quit has begun no call is started: one that arrives while a call under way finishes is
// answered that it was not carried out, and never reaches its tool — so a publish is not sent to
// the server only to be cut off.
test("a call that arrives once the quit has begun is refused, and its tool not run", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const app = Object.assign(new EventEmitter(), { isPackaged: false, quits: 0 });
  app.quit = () => {
    app.quits += 1;
  };
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  const runs = [];
  const tool = (name, run) => ({
    name,
    description: "A tool.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnly: false, destructive: false, idempotent: false },
    run,
  });
  register(ipc, () => true, app, {
    catalogue: { read: () => undefined, write: () => undefined },
    ownTools: [
      tool("ghidra_take", async () => {
        runs.push("ghidra_take");
        await released;
        return { kind: "text", text: "taken" };
      }),
      tool("ghidra_publish", async () => {
        runs.push("ghidra_publish");
        return { kind: "text", text: "published" };
      }),
    ],
  });
  const page = fakePage(1);
  const relay = openRelay();
  try {
    await handlers.get("agent:enable")({ sender: page }, true);
    relay.write(INITIALIZE);
    relay.write(INITIALIZED);
    relay.write({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ghidra_take" } });
    for (let tries = 0; tries < 200 && runs.length === 0; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(runs, ["ghidra_take"]);
    app.emit("will-quit", { preventDefault: () => undefined });
    relay.write({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "ghidra_publish" },
    });
    const refused = await relay.answer(4);
    assert.equal(refused.result?.isError, true);
    assert.equal(
      refused.result.content[0].text,
      "ByteRipper is closing: this call was not carried out, and nothing it would have changed was changed."
    );
    // A request that runs no tool is answered as before.
    relay.write({ jsonrpc: "2.0", id: 5, method: "tools/list" });
    assert.ok(Array.isArray((await relay.answer(5)).result?.tools));
    release();
    assert.equal((await relay.answer(3)).result?.content[0].text, "taken");
    for (let tries = 0; tries < 200 && app.quits === 0; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(app.quits, 1);
    assert.deepEqual(runs, ["ghidra_take"], "the refused call's tool never ran");
  } finally {
    release();
    // A test that failed before the quit closes the endpoint all the same.
    app.emit("will-quit", { preventDefault: () => undefined });
    app.emit("will-quit", { preventDefault: () => undefined });
    await relay.stop();
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// The quit ends each connection and lets it write out what it holds before it is destroyed: ten
// answers near the bound, finished as the quit begins, reach the client whole.
test("the quit lets every answer written out reach the client whole", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const app = Object.assign(new EventEmitter(), { isPackaged: false, quits: 0 });
  app.quit = () => {
    app.quits += 1;
  };
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  let running = 0;
  const text = "x".repeat(90_000);
  register(ipc, () => true, app, {
    catalogue: { read: () => undefined, write: () => undefined },
    ownTools: [
      {
        name: "ghidra_bytes",
        description: "Reads.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnly: true, destructive: false, idempotent: true },
        run: async () => {
          running += 1;
          await released;
          return { kind: "text", text };
        },
      },
    ],
  });
  const page = fakePage(1);
  const relay = openRelay();
  try {
    await handlers.get("agent:enable")({ sender: page }, true);
    relay.write(INITIALIZE);
    relay.write(INITIALIZED);
    const ids = Array.from({ length: 10 }, (_, index) => 10 + index);
    for (const id of ids) {
      relay.write({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "ghidra_bytes" } });
    }
    for (let tries = 0; tries < 300 && running < ids.length; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(running, ids.length);
    app.emit("will-quit", { preventDefault: () => undefined });
    release();
    for (const id of ids) {
      assert.equal((await relay.answer(id)).result?.content[0].text, text, `answer ${id}`);
    }
  } finally {
    release();
    // A test that failed before the quit closes the endpoint all the same.
    app.emit("will-quit", { preventDefault: () => undefined });
    app.emit("will-quit", { preventDefault: () => undefined });
    await relay.stop();
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

/**
 * The service over a stand-in app whose one tool waits for `released`: what a quit is tried on.
 * `quits` counts the app's own `quit`, and `quit(n)` asks for one as the system does, saying
 * whether it was held.
 */
function quittingApp(released, text) {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const app = Object.assign(new EventEmitter(), { isPackaged: false, quits: 0 });
  app.quit = () => {
    app.quits += 1;
  };
  const state = { running: 0 };
  const core = register(ipc, () => true, app, {
    catalogue: { read: () => undefined, write: () => undefined },
    ownTools: [
      {
        name: "ghidra_bytes",
        description: "Reads.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnly: true, destructive: false, idempotent: true },
        run: async () => {
          state.running += 1;
          await released;
          return { kind: "text", text };
        },
      },
    ],
  });
  const quit = () => {
    let held = false;
    app.emit("will-quit", {
      preventDefault: () => {
        held = true;
      },
    });
    return held;
  };
  return { folder, app, handlers, state, quit, core };
}

// A quit asked again while the first waits — a second Exit, the system's quit — is held, and the
// first goes on: the answers it waits for still reach the client whole. The app then quits once,
// and that quit is let through, as is any after it.
test("a second quit while the first waits is held, and every answer still reaches the client whole", async () => {
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  const text = "x".repeat(90_000);
  const { folder, app, handlers, state, quit } = quittingApp(released, text);
  const page = fakePage(1);
  const relay = openRelay();
  try {
    await handlers.get("agent:enable")({ sender: page }, true);
    relay.write(INITIALIZE);
    relay.write(INITIALIZED);
    const ids = Array.from({ length: 10 }, (_, index) => 30 + index);
    for (const id of ids) {
      relay.write({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "ghidra_bytes" } });
    }
    for (let tries = 0; tries < 300 && state.running < ids.length; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(state.running, ids.length);
    assert.equal(quit(), true, "the first quit waits");
    assert.equal(quit(), true, "a second is held");
    assert.equal(quit(), true, "and a third");
    release();
    for (const id of ids) {
      assert.equal((await relay.answer(id)).result?.content[0].text, text, `answer ${id}`);
    }
    for (let tries = 0; tries < 300 && app.quits === 0; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(app.quits, 1, "the first quit quits again, once");
    assert.equal(quit(), false, "that quit is let through");
    assert.equal(quit(), false, "and any after it");
  } finally {
    release();
    quit();
    await relay.stop();
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// Calls that never end hold no quit for ever: four quits asked, the app still quits within the wait.
test("a quit asked four times while calls never end still quits", async () => {
  const { folder, app, handlers, state, quit } = quittingApp(new Promise(() => undefined), "x");
  const page = fakePage(1);
  const relay = openRelay();
  try {
    await handlers.get("agent:enable")({ sender: page }, true);
    relay.write(INITIALIZE);
    relay.write(INITIALIZED);
    relay.write({ jsonrpc: "2.0", id: 50, method: "tools/call", params: { name: "ghidra_bytes" } });
    for (let tries = 0; tries < 300 && state.running < 1; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const asked = Date.now();
    assert.deepEqual([quit(), quit(), quit(), quit()], [true, true, true, true]);
    for (let tries = 0; tries < 500 && app.quits === 0; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(app.quits, 1);
    assert.ok(Date.now() - asked < 4000, "within the wait");
    assert.equal(quit(), false);
  } finally {
    quit();
    await relay.stop();
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// Whatever throws as a quit begins to wait, the app still ends: a quit held without the end of the
// wait would hold every quit after it.
test("a quit whose wait throws at its start still quits", async () => {
  const { folder, app, handlers, quit, core } = quittingApp(Promise.resolve(), "x");
  const relay = openRelay();
  core.host.refuseCalls = () => {
    throw new Error("refused to refuse");
  };
  try {
    await handlers.get("agent:enable")({ sender: fakePage(1) }, true);
    relay.write(INITIALIZE);
    assert.ok((await relay.answer(1)).result, "a client is attached");
    assert.equal(quit(), true, "the quit waits");
    for (let tries = 0; tries < 300 && app.quits === 0; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(app.quits, 1);
    assert.equal(quit(), false, "and the next is let through");
  } finally {
    quit();
    await relay.stop();
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// A tab whose renderer crashed stays on its strip, blank, and can answer nothing: the call it was
// running fails rather than waits for ever, and the next goes to a window that can answer.
test("a call sent to a window whose page crashed fails, and the next goes elsewhere", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  register(ipc, () => true, Object.assign(new EventEmitter(), { isPackaged: false }), {
    catalogue: { read: () => undefined, write: () => undefined },
  });
  const crashing = fakePage(1);
  const behind = fakePage(2);
  const post = (sender, channel, ...args) => ipc.emit(channel, { sender }, ...args);
  const call = (id) =>
    throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        { jsonrpc: "2.0", id, method: "tools/call", params: { name: "bytes", arguments: {} } },
      ],
      id
    );
  try {
    post(crashing, "agent:catalogue", {
      info: { name: "byteripper", version: "test" },
      instructions: "Test.",
      tools: [
        {
          name: "bytes",
          description: "Reads bytes.",
          inputSchema: { type: "object" },
          annotations: { readOnly: true, destructive: false, idempotent: true },
        },
      ],
    });
    post(crashing, "agent:runner", { ids: ["d1"], focusedAt: 20 });
    post(behind, "agent:runner", { ids: ["d2"], focusedAt: 10 });
    // The page in front hears the call and dies before it answers; the webContents stays.
    crashing.on("sent:agent:call", () => crashing.emit("render-process-gone", {}, {}));
    behind.on("sent:agent:call", (sent) =>
      post(behind, "agent:answer", sent.id, { kind: "json", value: { ran: "behind" } })
    );
    await handlers.get("agent:enable")({ sender: behind }, true);

    const failed = await call(2);
    assert.equal(failed.result.isError, true);
    assert.match(failed.result.content[0].text, /closed while it ran/);
    const next = await call(3);
    assert.equal(next.result.isError ?? false, false);
    assert.deepEqual(JSON.parse(next.result.content[0].text), { ran: "behind" });
  } finally {
    await handlers.get("agent:enable")({ sender: behind }, false);
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// A page told that it goes still runs what it is sent, for up to a second: a write it answered as
// made would go with it.
test("a page that is going is sent no call, and what it answers counts only if it stays", async () => {
  const folder = temporary();
  process.env.BYTERIPPER_AGENT_SOCKET = addressIn(folder);
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const service = register(
    ipc,
    () => true,
    Object.assign(new EventEmitter(), { isPackaged: false }),
    {
      catalogue: { read: () => undefined, write: () => undefined },
    }
  );
  const going = fakePage(1);
  const behind = fakePage(2);
  const post = (sender, channel, ...args) => ipc.emit(channel, { sender }, ...args);
  const answers = (page, ran) => (sent) =>
    post(page, "agent:answer", sent.id, { kind: "json", value: { ran } });
  const call = (id) =>
    throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        { jsonrpc: "2.0", id, method: "tools/call", params: { name: "bytes", arguments: {} } },
      ],
      id
    );
  const ran = (answer) => JSON.parse(answer.result.content[0].text).ran;
  try {
    post(going, "agent:catalogue", {
      info: { name: "byteripper", version: "test" },
      instructions: "Test.",
      tools: [
        {
          name: "bytes",
          description: "Writes bytes.",
          inputSchema: { type: "object" },
          annotations: { readOnly: false, destructive: false, idempotent: true },
        },
      ],
    });
    post(going, "agent:runner", { ids: ["d1"], focusedAt: 20 });
    post(behind, "agent:runner", { ids: ["d2"], focusedAt: 10 });
    going.on("sent:agent:call", answers(going, "going"));
    behind.on("sent:agent:call", answers(behind, "behind"));
    await handlers.get("agent:enable")({ sender: behind }, true);
    assert.equal(ran(await call(2)), "going");

    service.leaves(going, true);
    // What it says of itself meanwhile does not bring it back.
    post(going, "agent:runner", { ids: ["d1", "d3"], focusedAt: 30 });
    assert.equal(ran(await call(3)), "behind");
    service.leaves(going, false);
    assert.equal(ran(await call(4)), "going", "it stays: sent to again");

    // A call it was running as it began to go: told once it stays, and failed when it went.
    const meanwhile = (then) =>
      going.once("sent:agent:call", () => setImmediate(() => setImmediate(then)));
    going.removeAllListeners("sent:agent:call");
    going.on("sent:agent:call", (sent) => {
      service.leaves(going, true);
      answers(going, "going")(sent);
    });
    meanwhile(() => service.leaves(going, false));
    assert.equal(ran(await call(5)), "going");
    meanwhile(() => going.emit("destroyed"));
    const lost = await call(6);
    assert.equal(lost.result.isError, true);
    assert.match(lost.result.content[0].text, /closed while it ran/);
  } finally {
    await handlers.get("agent:enable")({ sender: behind }, false);
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// Upstream's `AgentUITests.testTheRelayHandedOutIsTheInstalledCopyOfThisBuildsHelper`, the shell's
// half: what a client is told to run is this build's relay — not an installed copy beside the
// endpoint (upstream's `AgentRelayInstall`), but the script beside the app's own executable, run
// by it as Node, which is this build's by construction.
test("the relay handed out is this build's own, run by this build's executable", async () => {
  const { invoke } = harness();
  const info = await invoke("agent:info");
  assert.equal(info.command, process.execPath);
  assert.equal(info.script, path.join(__dirname, "..", "relay.cjs"));
  assert.equal(fs.existsSync(info.script), true, "the relay is there to run");
  assert.deepEqual(info.environment, { ELECTRON_RUN_AS_NODE: "1" });
});

test("a document's id comes from one counter for every window", () => {
  const minted = [];
  const ipc = new EventEmitter();
  ipc.handle = () => undefined;
  register(ipc, () => true, Object.assign(new EventEmitter(), { isPackaged: false }), {
    service: echoService(),
  });
  for (let i = 0; i < 3; i++) {
    const event = { sender: {} };
    ipc.emit("agent:mint", event);
    minted.push(event.returnValue);
  }
  assert.deepEqual(minted, [1, 2, 3]);
});

// A page reloaded, or read at a launch, says itself before its restore is over: its word says so,
// and a call waits for it rather than hear nothing is open (`Runner.restoring`).
// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreWorkspace
test("a call waits for a window whose restore is running, and runs once it is over", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const post = (sender, channel, ...args) => ipc.emit(channel, { sender }, ...args);
  const page = fakePage(1);
  const sent = [];
  let restored = false;
  register(ipc, () => true, Object.assign(new EventEmitter(), { isPackaged: false }), {
    catalogue: { read: () => undefined, write: () => undefined },
  });
  page.on("sent:agent:call", (call) => {
    sent.push(restored ? "after the restore" : "during it");
    post(page, "agent:answer", call.id, { kind: "json", value: { documents: [{ id: "d1" }] } });
  });
  try {
    post(page, "agent:catalogue", {
      info: { name: "byteripper", version: "test" },
      instructions: "Test.",
      tools: [
        {
          name: "documents",
          description: "A tool.",
          inputSchema: { type: "object" },
          annotations: { readOnly: true, destructive: false, idempotent: true },
        },
      ],
    });
    await handlers.get("agent:enable")({ sender: page }, true);
    post(page, "agent:runner", { ids: [], focusedAt: 5, restoring: true });
    // Its restore is over a moment later, with what it brought back.
    setTimeout(() => {
      restored = true;
      post(page, "agent:runner", { ids: ["d1"], focusedAt: 5 });
    }, 300);
    const listed = await throughRelay(
      [
        INITIALIZE,
        INITIALIZED,
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "documents", arguments: {} },
        },
      ],
      2
    );
    assert.deepEqual(sent, ["after the restore"]);
    assert.equal(JSON.parse(listed.result.content[0].text).documents.length, 1);
  } finally {
    await handlers.get("agent:enable")({ sender: page }, false);
    delete process.env.BYTERIPPER_AGENT_SOCKET;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
