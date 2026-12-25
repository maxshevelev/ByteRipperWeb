// The agent's Ghidra tools as the desktop shell runs them (10g): the agent service's own tools in
// the main process, over the code-analysis client's connection to a server of this test's own on
// 127.0.0.1, asked through the real endpoint and the real relay. The tools' behaviour is the app's
// TypeScript, tested by vitest; here it is the build of it (`npm run build:agent`): the way a call
// goes, the token kept to the header, a cancel and a client gone breaking the request off.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const agent = require("../agent.cjs");
const codeAnalysis = require("../codeAnalysis.cjs");

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-ghidra-tools-"));
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const TOKEN = "canary-token-0f3c7a91";
const MODULE = "ab".repeat(32);

/** A `safeStorage` that seals by a reversible scramble. */
const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => "keychain",
  encryptString: (plain) => Buffer.concat([Buffer.from("S:"), Buffer.from(plain).reverse()]),
  decryptString: (sealed) => Buffer.from(Buffer.from(sealed).subarray(2)).reverse().toString(),
};

/** The server's Ghidra role, on 127.0.0.1: each request recorded, answered by `route`. */
async function localServer(route) {
  const seen = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    const entry = {
      method: request.method,
      url: request.url,
      headers: request.headers,
      closed: false,
    };
    seen.push(entry);
    response.on("close", () => {
      entry.closed = !response.writableEnded;
    });
    route(request, response);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(resolve);
      }),
  };
}

/** A client of the service through the real relay: lines out, answers in by id. */
function client() {
  const relay = spawn(process.execPath, [path.join(__dirname, "..", "relay.cjs")], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["pipe", "pipe", "inherit"],
  });
  relay.stdin.on("error", () => undefined);
  const answers = new Map();
  let held = "";
  relay.stdout.on("data", (chunk) => {
    held += chunk.toString();
    let newline = held.indexOf("\n");
    while (newline >= 0) {
      const message = JSON.parse(held.slice(0, newline));
      held = held.slice(newline + 1);
      if (message.id !== undefined) answers.set(message.id, message);
      newline = held.indexOf("\n");
    }
  });
  const send = (message) => relay.stdin.write(`${JSON.stringify(message)}\n`);
  send({
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } },
  });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return {
    send,
    call: (id, name, args) =>
      send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
    cancel: (id) =>
      send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } }),
    async answer(id, timeout = 10_000) {
      const until = Date.now() + timeout;
      while (!answers.has(id) && Date.now() < until) await settle(10);
      return answers.get(id);
    },
    has: (id) => answers.has(id),
    kill: () =>
      new Promise((resolve) => {
        relay.once("exit", resolve);
        relay.kill("SIGKILL");
      }),
    async end() {
      relay.stdin.end();
      await new Promise((resolve) => relay.once("exit", resolve));
    },
  };
}

/** The shell's two registrations as main.cjs makes them: the client first, the service over it. */
function shell() {
  const folder = temporary();
  const where = path.join(folder, "agent.sock");
  process.env.BYTERIPPER_AGENT_SOCKET = where;
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false,
    getPath: () => folder,
    quit: () => undefined,
  });
  const logged = [];
  const analysis = codeAnalysis.register(ipc, () => true, app, {
    safeStorage,
    network: null,
    log: (line) => logged.push(line),
    transport: async () => {
      throw new Error("Could not connect to the server.");
    },
    ghidraTransport: codeAnalysis.httpTransport(),
  });
  agent.register(ipc, () => true, app, {
    catalogue: { read: () => undefined, write: () => undefined },
    ownTools: analysis.agentTools(),
  });
  const page = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: () => undefined,
  });
  const invoke = (channel, ...args) => handlers.get(channel)({ sender: page }, ...args);
  return {
    app,
    logged,
    invoke,
    connect: (serverAddress) =>
      invoke("codeAnalysis:request", { op: "connect", serverAddress, token: TOKEN }),
    async close() {
      await invoke("agent:enable", false);
      app.emit("will-quit", { preventDefault: () => undefined });
      delete process.env.BYTERIPPER_AGENT_SOCKET;
      fs.rmSync(folder, { recursive: true, force: true });
    },
  };
}

test("with no server named the Ghidra tools are listed, and a call says so", {
  timeout: 30_000,
}, async () => {
  const { invoke, close } = shell();
  const agentClient = client();
  try {
    await invoke("agent:enable", true);
    agentClient.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = (await agentClient.answer(1)).result.tools.map((one) => one.name);
    assert.ok(names.includes("ghidra_modules") && names.includes("ghidra_types"), names.join());
    agentClient.call(2, "ghidra_profile", { module: MODULE });
    const refused = (await agentClient.answer(2)).result;
    assert.equal(refused.isError, true);
    assert.equal(
      refused.content[0].text,
      "Modules are reviewed on an analysis server, and this PC is connected to none: enter the " +
        "server's address and token in Settings ▸ Code Analysis."
    );
  } finally {
    await agentClient.end();
    await close();
  }
});

test("a read goes to the server named, its answer compact and its numbers whole", {
  timeout: 30_000,
}, async () => {
  const server = await localServer((request, response) => {
    if (request.url.startsWith(`/ghidra/v1/modules/${MODULE}/functions`)) {
      response.setHeader("content-type", "application/json");
      response.end(
        `{"module":"${MODULE}","project":"p","program":"M.efi","language":"x86","image_base":"0x0",` +
          `"functions":[{"entry":"0x100","size":9007199254740993}],"next":null}`
      );
    } else if (request.url.startsWith(`/ghidra/v1/modules/${MODULE}/profile`)) {
      response.writeHead(409, { "content-type": "application/json" });
      response.end('{"error":"A publish is running.","code":"publish_running"}');
    } else {
      response.writeHead(404, { "content-type": "application/json" });
      response.end('{"error":"no such route"}');
    }
  });
  const { invoke, connect, close, logged } = shell();
  const agentClient = client();
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    agentClient.call(1, "ghidra_functions", { module: MODULE, address_from: "0x1f0" });
    const answer = (await agentClient.answer(1)).result;
    assert.equal(answer.isError ?? false, false, JSON.stringify(answer));
    assert.equal(
      answer.content[0].text,
      '{"functions":[{"entry":"0x100","size":9007199254740993}],"next":null}'
    );
    const asked = server.seen.find((one) => one.url.includes("/functions"));
    assert.equal(asked.method, "GET");
    assert.equal(asked.url, `/ghidra/v1/modules/${MODULE}/functions?address_from=0x1F0&limit=200`);
    assert.equal(asked.headers.authorization, `Bearer ${TOKEN}`);

    agentClient.call(2, "ghidra_profile", { module: MODULE, verbose: true });
    const refused = (await agentClient.answer(2)).result;
    assert.equal(refused.isError, true);
    assert.equal(refused.content[0].text, "`publish_running`: A publish is running.");

    const log = await invoke("agent:log");
    assert.deepEqual(
      log.log.map((one) => [one.tool, one.outcome.kind]),
      [
        ["ghidra_functions", "answered"],
        ["ghidra_profile", "toolError"],
      ]
    );
    assert.deepEqual(Object.keys(log.toolStats).sort(), ["ghidra_functions", "ghidra_profile"]);
    const everything = JSON.stringify([log, logged]);
    assert.ok(!everything.includes(TOKEN), "the token is in no log");
    assert.ok(!everything.includes("9007199254740993"), "nor the answer");
  } finally {
    await agentClient.end();
    await close();
    await server.close();
  }
});

test("a call its client cancels, or a client that goes, breaks its request to the server off", {
  timeout: 30_000,
}, async () => {
  const server = await localServer(() => {
    // Held: nothing is answered until the request is broken off.
  });
  const { invoke, connect, close } = shell();
  const first = client();
  const second = client();
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    first.call(1, "ghidra_groups", { module: MODULE });
    for (let turn = 0; turn < 200 && server.seen.length < 1; turn++) await settle();
    assert.equal(server.seen.length, 1);
    first.cancel(1);
    for (let turn = 0; turn < 200 && !server.seen[0].closed; turn++) await settle();
    assert.equal(server.seen[0].closed, true, "the cancelled call's request is broken off");

    second.call(1, "ghidra_interfaces", { module: MODULE });
    for (let turn = 0; turn < 200 && server.seen.length < 2; turn++) await settle();
    assert.equal(server.seen.length, 2);
    await second.kill();
    for (let turn = 0; turn < 200 && !server.seen[1].closed; turn++) await settle();
    assert.equal(server.seen[1].closed, true, "the request of a client that went is broken off");

    for (let turn = 0; turn < 100; turn++) {
      const log = await invoke("agent:log");
      if (log.log.filter((one) => one.outcome.kind === "cancelled").length === 2) break;
      await settle();
    }
    const log = await invoke("agent:log");
    assert.deepEqual(
      log.log.map((one) => [one.tool, one.outcome.kind]),
      [
        ["ghidra_groups", "cancelled"],
        ["ghidra_interfaces", "cancelled"],
      ]
    );
    assert.equal(first.has(1), false, "a cancelled call is not answered");
  } finally {
    await first.end();
    await close();
    await server.close();
  }
});
