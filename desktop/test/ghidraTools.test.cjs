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
const leftovers = require("./leftovers.cjs");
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
  const server = leftovers.server(
    http.createServer((request, response) => {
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
    })
  );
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

/**
 * A client of the service through the real relay: lines out, answers in by id. The relay is
 * started at the first line, not before: a relay whose first look finds no endpoint stands in for
 * the app and answers a tool call that the app is not running until its next look, so a client
 * started before the service was switched on lost its first call to that race.
 */
function client() {
  let relay;
  const answers = new Map();
  let held = "";
  const start = () => {
    if (relay !== undefined) return;
    relay = leftovers.child(
      spawn(process.execPath, [path.join(__dirname, "..", "relay.cjs")], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["pipe", "pipe", "inherit"],
      })
    );
    relay.stdin.on("error", () => undefined);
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
    write({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } },
    });
    write({ jsonrpc: "2.0", method: "notifications/initialized" });
  };
  const write = (message) => relay.stdin.write(`${JSON.stringify(message)}\n`);
  const send = (message) => {
    start();
    write(message);
  };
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
        if (relay === undefined || relay.exitCode !== null) return resolve();
        relay.once("exit", resolve);
        relay.kill("SIGKILL");
      }),
    async end() {
      if (relay === undefined || relay.exitCode !== null || relay.signalCode !== null) return;
      relay.stdin.end();
      await leftovers.exited(relay);
    },
  };
}

/**
 * The shell's two registrations as main.cjs makes them: the client first, the service over it,
 * `ghidra_create` by a node asking a window for its image. `page` is the window, when there is one.
 */
function shell(page = undefined) {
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
    byteRipperServer: null,
    log: (line) => logged.push(line),
    transport: async () => {
      throw new Error("Could not connect to the server.");
    },
    ghidraTransport: codeAnalysis.httpTransport(),
  });
  agent.register(ipc, () => true, app, {
    catalogue: { read: () => undefined, write: () => undefined },
    ownTools: (windows) => analysis.agentTools(windows),
  });
  const sender =
    page ??
    Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: () => undefined,
    });
  const invoke = (channel, ...args) => handlers.get(channel)({ sender }, ...args);
  const post = (channel, ...args) => ipc.emit(channel, { sender }, ...args);
  return {
    app,
    logged,
    invoke,
    post,
    /** Posts as another window of the app would. */
    postFrom: (other, channel, ...args) => ipc.emit(channel, { sender: other }, ...args),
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
      "Modules are reviewed on an analysis server, and this PC is connected to none: choose the " +
        "server and enter its token in Settings ▸ Code Analysis."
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

/** The body of a request the local server took, read whole. */
const bodyOf = (request) =>
  new Promise((resolve) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => resolve(text));
  });

/** Answers `response` with `status` and the JSON text `body`. */
const reply = (response, status, body) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(body);
};

// The lease and the publish (10g-2) through the real relay: what each call sends, and each answer
// an agent acts on given in the server's words — `publish_running` and its phase, `kept`,
// `kept_in_work`, `unpublished_writes`, `writes_lost` with its places, a done refused after its
// revision was stored, a lease another holds, `other_board`, `set_aside`, `types_came_along` —
// compact as upstream's are, none asked again by the app.
test("the lease and the publish go as upstream's do, and the server's answers come through whole", {
  timeout: 30_000,
}, async () => {
  const OTHER = "cd".repeat(32);
  const identity = `"module":"${MODULE}","project":"p","program":"M.efi","language":"x86:LE:64:default","image_base":"0x0"`;
  // How many of its own reports wait to be confirmed: asked after a take and a done.
  const counted = "/ghidra/v1/issues/mine?brief=1&limit=1&status=awaiting_confirmation";
  const bodies = [];
  const server = await localServer(async (request, response) => {
    const body = await bodyOf(request);
    bodies.push([request.method, request.url, body]);
    const url = request.url;
    const m = `/ghidra/v1/modules/${MODULE}`;
    if (url === `${m}/hello`) {
      return reply(
        response,
        200,
        `{${identity},"functions":12,"writes_lost":{"count":2,"at":["2026-12-25T08:00:00Z"],"next":"ghidra_take"}}`
      );
    }
    if (url === counted) return reply(response, 200, '{"awaiting_confirmation":3}');
    if (url === `${m}/library`) return reply(response, 200, '{"entries":0}');
    if (url === "/ghidra/v1/tickets") return reply(response, 200, '{"state":"none"}');
    if (url === "/ghidra/v1/catalog") return reply(response, 200, '{"links":[],"sources":[]}');
    if (url === `${m}/lease`) {
      return reply(
        response,
        200,
        `{${identity},"holder":"token bench","since":"2026-12-25T08:00:00Z","writes_lost":[{"place":"FUN_0010 0x10","kind":"rename","holder":"token bench"}]}`
      );
    }
    if (url === `/ghidra/v1/modules/${OTHER}/lease`) {
      return reply(
        response,
        409,
        '{"error":"The module is in work: token other has it since 2026-12-24T10:00:00Z.","code":"leased"}'
      );
    }
    if (url === `${m}/publish?by=agent`) {
      return reply(
        response,
        200,
        `{${identity},"revision":5,"unpublished_writes":2,"types_came_along":["EC_RAM"],` +
          '"type_conflicts":[{"name":"FAN_TABLE","origin":"other_board NM-D562 FAN"}],' +
          '"types_refresh":{"set_aside":[{"name":"POINT.conflict","uses":3}]},' +
          '"kept":{"planned":"2026-12-25T08:01:00Z","ended":"2026-12-25T08:02:00Z","note":"the answer of your earlier publish, which nobody was there to receive; the same call again plans anew"},' +
          '"library":{"unchanged":[{"id":"a"},{"id":"b"}],"updated":[]}}'
      );
    }
    if (url === `${m}/publish?dry_run=1`) {
      return reply(
        response,
        503,
        '{"error":"busy: the publish by token bench still runs, 41 s so far (exporting). It goes on, and nothing was refused. Whoever asked for it repeats the same call at once: the repeat waits for it and starts no second one.","code":"publish_running"}'
      );
    }
    if (url === `${m}/release?by=agent`) {
      return reply(
        response,
        200,
        `{${identity},"released":false,"kept_in_work":true,"revision":6}`
      );
    }
    if (url === `${m}/release?by=agent&discard=1`) {
      return reply(
        response,
        409,
        '{"error":"The last writes were lost with a Ghidra that ended without a save; revision 6 was stored before. Read their places and write them again.","code":"writes_lost"}'
      );
    }
    if (request.method === "DELETE" && url === m) {
      return reply(response, 200, '{"trashed":"/srv/Trash/M","store_copy_trashed":null}');
    }
    return reply(response, 404, '{"error":"no such route"}');
  });
  const { invoke, connect, close, logged } = shell();
  const agentClient = client();
  const said = async (id, name, args) => {
    agentClient.call(id, name, args);
    const { result } = await agentClient.answer(id);
    return [result.isError === true, result.content[0].text];
  };
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    // The app's `ghidra_create` (`GhidraNodeOpen`) answers as the owner does: upstream's
    // compacts the tools of `GhidraTools.tools`, and the app's replaces its own after.
    assert.deepEqual(await said(1, "ghidra_create", { module: MODULE }), [
      false,
      `{"catalog":null,"functions":12,"image_base":"0x0","language":"x86:LE:64:default","module":"${MODULE}","program":"M.efi","project":"p","writes_lost":{"at":["2026-12-25T08:00:00Z"],"count":2,"next":"ghidra_take"}}`,
    ]);
    assert.deepEqual(await said(2, "ghidra_take", { module: MODULE, agent: "Reviewer · bench" }), [
      false,
      '{"holder":"token bench","reports_to_confirm":3,"since":"2026-12-25T08:00:00Z","writes_lost":[{"holder":"token bench","kind":"rename","place":"FUN_0010 0x10"}]}',
    ]);
    assert.deepEqual(await said(3, "ghidra_take", { module: OTHER }), [
      true,
      "`leased`: The module is in work: token other has it since 2026-12-24T10:00:00Z.",
    ]);
    assert.deepEqual(
      await said(4, "ghidra_publish", {
        module: MODULE,
        entry_reasons: { "edk2-1": "adds the plate" },
      }),
      [
        false,
        '{"kept":{"ended":"2026-12-25T08:02:00Z","note":"the answer of your earlier publish, which nobody was there to receive; the same call again plans anew","planned":"2026-12-25T08:01:00Z"},' +
          '"library":{"unchanged_count":2,"updated":[]},"revision":5,' +
          '"type_conflicts":[{"name":"FAN_TABLE","origin":"other_board NM-D562 FAN"}],' +
          '"types_came_along":["EC_RAM"],"types_refresh":{"set_aside":[{"name":"POINT.conflict","uses":3}]},"unpublished_writes":2}',
      ]
    );
    assert.deepEqual(await said(5, "ghidra_publish", { module: MODULE, dry_run: true }), [
      true,
      "`publish_running`: busy: the publish by token bench still runs, 41 s so far (exporting). It goes on, and nothing was refused. Whoever asked for it repeats the same call at once: the repeat waits for it and starts no second one.",
    ]);
    assert.deepEqual(await said(6, "ghidra_done", { module: MODULE }), [
      false,
      '{"kept_in_work":true,"released":false,"reports_to_confirm":3,"revision":6}',
    ]);
    assert.deepEqual(await said(7, "ghidra_done", { module: MODULE, discard: true }), [
      true,
      "`writes_lost`: The last writes were lost with a Ghidra that ended without a save; revision 6 was stored before. Read their places and write them again.",
    ]);
    assert.deepEqual(await said(8, "ghidra_forget", { module: MODULE }), [
      false,
      '{"store_copy_trashed":null,"trashed":"/srv/Trash/M"}',
    ]);
    // What went out: each call once, as upstream sends it, and nothing of this PC or the person.
    assert.deepEqual(bodies, [
      ["GET", `/ghidra/v1/modules/${MODULE}/hello`, ""],
      ["POST", `/ghidra/v1/modules/${MODULE}/library`, '{"action":"apply"}'],
      ["POST", "/ghidra/v1/tickets", `{"action":"read","module":"${MODULE}"}`],
      ["POST", "/ghidra/v1/catalog", `{"module":"${MODULE}"}`],
      ["POST", `/ghidra/v1/modules/${MODULE}/lease`, ""],
      ["GET", counted, ""],
      [
        "POST",
        "/ghidra/v1/tickets",
        `{"action":"reviewer","agent":"Reviewer · bench","module":"${MODULE}"}`,
      ],
      ["POST", `/ghidra/v1/modules/${OTHER}/lease`, ""],
      [
        "POST",
        `/ghidra/v1/modules/${MODULE}/publish?by=agent`,
        '{"entry_reasons":{"edk2-1":"adds the plate"}}',
      ],
      ["POST", `/ghidra/v1/modules/${MODULE}/publish?dry_run=1`, ""],
      ["POST", `/ghidra/v1/modules/${MODULE}/release?by=agent`, ""],
      ["GET", counted, ""],
      ["POST", `/ghidra/v1/modules/${MODULE}/release?by=agent&discard=1`, ""],
      ["DELETE", `/ghidra/v1/modules/${MODULE}`, ""],
    ]);
    for (const asked of server.seen) {
      assert.deepEqual(
        Object.keys(asked.headers).sort(),
        asked.method === "GET" || asked.method === "DELETE"
          ? ["authorization", "connection", "host"]
          : ["authorization", "connection", "content-length", "host"],
        asked.url
      );
      assert.equal(asked.headers.authorization, `Bearer ${TOKEN}`);
    }
    // The log holds each call's arguments and how it ended — a refusal with its words, as
    // upstream's does — never an answer or the token.
    const log = await invoke("agent:log");
    assert.deepEqual(
      log.log.map((one) => [one.tool, one.outcome.kind]),
      [
        ["ghidra_create", "answered"],
        ["ghidra_take", "answered"],
        ["ghidra_take", "toolError"],
        ["ghidra_publish", "answered"],
        ["ghidra_publish", "toolError"],
        ["ghidra_done", "answered"],
        ["ghidra_done", "toolError"],
        ["ghidra_forget", "answered"],
      ]
    );
    const everything = JSON.stringify([log, logged]);
    for (const secret of [TOKEN, "FUN_0010", "EC_RAM", "/srv/Trash", "2026-12-25T08:00:00Z"]) {
      assert.ok(!everything.includes(secret), secret);
    }
  } finally {
    await agentClient.end();
    await close();
    await server.close();
  }
});

// Two publishes of one module at once both go to the server, which runs one and answers the
// other `publish_running`; the app holds neither back and repeats neither.
test("two publishes of one module at once both go, each answered in the server's words", {
  timeout: 30_000,
}, async () => {
  let first;
  const server = await localServer((_request, response) => {
    if (first === undefined) {
      first = response;
      return;
    }
    reply(
      response,
      503,
      '{"error":"busy: the publish by token bench still runs, 2 s so far (reading). It goes on, and nothing was refused.","code":"publish_running"}'
    );
    reply(first, 200, '{"revision":7}');
  });
  const { invoke, connect, close } = shell();
  const one = client();
  const other = client();
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    one.call(1, "ghidra_publish", { module: MODULE });
    for (let turn = 0; turn < 200 && server.seen.length < 1; turn++) await settle();
    other.call(1, "ghidra_publish", { module: MODULE });
    const [a, b] = [(await one.answer(1)).result, (await other.answer(1)).result];
    assert.equal(a.content[0].text, '{"revision":7}');
    assert.equal(b.isError, true);
    assert.equal(
      b.content[0].text,
      "`publish_running`: busy: the publish by token bench still runs, 2 s so far (reading). It goes on, and nothing was refused."
    );
    await settle(200);
    assert.equal(server.seen.length, 2, "each sent once");
  } finally {
    await one.end();
    await other.end();
    await close();
    await server.close();
  }
});

// A publish whose client goes before the server answers: the request is broken off, the server's
// late answer reaches nobody, and the app sends nothing again.
test("a publish whose client goes is broken off and not sent again", {
  timeout: 30_000,
}, async () => {
  let held;
  const server = await localServer((_request, response) => {
    held = response;
  });
  const { invoke, connect, close } = shell();
  const gone = client();
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    gone.call(1, "ghidra_publish", { module: MODULE });
    for (let turn = 0; turn < 200 && held === undefined; turn++) await settle();
    await gone.kill();
    for (let turn = 0; turn < 200 && !server.seen[0].closed; turn++) await settle();
    assert.equal(server.seen[0].closed, true, "the request is broken off");
    held.end('{"revision":8}');
    await settle(300);
    assert.equal(server.seen.length, 1, "and not sent again");
    let log;
    for (let turn = 0; turn < 100; turn++) {
      log = await invoke("agent:log");
      if (log.log.length === 1 && log.log[0].outcome.kind !== "running") break;
      await settle();
    }
    assert.deepEqual(
      log.log.map((entry) => [entry.tool, entry.outcome.kind]),
      [["ghidra_publish", "cancelled"]]
    );
  } finally {
    await close();
    await server.close();
  }
});

test("the writes go as upstream's do: done, done in part, refused by the lease, lost, answer lost", {
  timeout: 30_000,
}, async () => {
  const identity = `"module":"${MODULE}","project":"p","program":"M.efi","language":"x86:LE:64:default","image_base":"0x0"`;
  const OTHER = "cd".repeat(32);
  const LOST = "ef".repeat(32);
  const GONE = "01".repeat(32);
  const bodies = [];
  const server = await localServer(async (request, response) => {
    const body = await bodyOf(request);
    bodies.push([request.method, request.url, body]);
    const url = request.url;
    if (url === `/ghidra/v1/modules/${MODULE}/write/rename/function`) {
      return reply(response, 200, `{${identity},"matched":"entry","name":"ReadЖ"}`);
    }
    if (url === `/ghidra/v1/modules/${MODULE}/write/rename/variables`) {
      return reply(
        response,
        200,
        `{${identity},"results":[{${identity},"storage":"EAX:4","applied":true},` +
          '{"storage":"ECX:4","applied":false,"error":"the name is taken","holder":{"kind":"local","storage":"EDX:4"}}]}'
      );
    }
    if (url === `/ghidra/v1/modules/${OTHER}/write/set/comment`) {
      return reply(
        response,
        409,
        '{"error":"the module is in work by token other since 2026-12-24T10:00:00Z: only its holder writes and publishes. Reading needs no lease; an administrator can close the lease. Its last revision is 4, of 2026-12-20T09:00:00Z."}'
      );
    }
    if (url === `/ghidra/v1/modules/${LOST}/write/set/data`) {
      return reply(
        response,
        409,
        '{"error":"2 write(s) of this module were lost: the Ghidra that held it ended before it had saved them (2026-12-25T08:00:00Z). Places: 0x10 (rename/function); 0x20 (set/comment). What you have read of them is newer than the program, so nothing was done. Take the module again (`ghidra_take`): it answers every lost write. The session that holds the lease does this, not its subagent; then read those places and write them again","code":"writes_lost"}'
      );
    }
    if (url === `/ghidra/v1/modules/${GONE}/write/set/comment`) {
      request.socket.destroy();
      return undefined;
    }
    return reply(response, 404, '{"error":"no such route"}');
  });
  const { invoke, connect, close } = shell();
  const agentClient = client();
  const said = async (id, name, args) => {
    agentClient.call(id, name, args);
    const { result } = await agentClient.answer(id);
    return [result.isError === true, result.content[0].text];
  };
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    assert.deepEqual(
      await said(1, "ghidra_rename", {
        module: MODULE,
        address: "0x10",
        name: 'ReadЖ"\n\u2028',
        group: "Flash",
      }),
      [false, '{"matched":"entry","name":"ReadЖ"}']
    );
    assert.deepEqual(
      await said(2, "ghidra_rename_variable", {
        module: MODULE,
        function: "0x10",
        items: [
          { storage: "EAX:4", name: "A" },
          { storage: "ECX:4", name: "B" },
        ],
      }),
      [
        false,
        '{"results":[{"applied":true,"storage":"EAX:4"},{"applied":false,"error":"the name is taken","holder":{"kind":"local","storage":"EDX:4"},"storage":"ECX:4"}]}',
      ]
    );
    assert.deepEqual(
      await said(3, "ghidra_comment", { module: OTHER, address: "0x10", text: "x" }),
      [
        true,
        "the module is in work by token other since 2026-12-24T10:00:00Z: only its holder writes and publishes. Reading needs no lease; an administrator can close the lease. Its last revision is 4, of 2026-12-20T09:00:00Z.",
      ]
    );
    assert.deepEqual(
      await said(4, "ghidra_set_data", { module: LOST, address: "0x10", name: "A" }),
      [
        true,
        "`writes_lost`: 2 write(s) of this module were lost: the Ghidra that held it ended before it had saved them (2026-12-25T08:00:00Z). Places: 0x10 (rename/function); 0x20 (set/comment). What you have read of them is newer than the program, so nothing was done. Take the module again (`ghidra_take`): it answers every lost write. The session that holds the lease does this, not its subagent; then read those places and write them again",
      ]
    );
    const [refused, words] = await said(5, "ghidra_comment", {
      module: GONE,
      address: "0x10",
      text: "x",
    });
    assert.equal(refused, true);
    assert.match(
      words,
      /^the analysis server cannot be reached: .+ Whether the server carried the call out is not known: read what it holds before calling it again\.$/
    );
    // Each write went once, its body as upstream builds it.
    assert.deepEqual(bodies, [
      [
        "POST",
        `/ghidra/v1/modules/${MODULE}/write/rename/function`,
        '{"address":"0x10","by":"agent","group":"Flash","name":"ReadЖ\\"\\n\u2028"}',
      ],
      [
        "POST",
        `/ghidra/v1/modules/${MODULE}/write/rename/variables`,
        '{"items":[{"function":"0x10","name":"A","storage":"EAX:4"},{"function":"0x10","name":"B","storage":"ECX:4"}]}',
      ],
      ["POST", `/ghidra/v1/modules/${OTHER}/write/set/comment`, '{"address":"0x10","text":"x"}'],
      ["POST", `/ghidra/v1/modules/${LOST}/write/set/data`, '{"address":"0x10","name":"A"}'],
      ["POST", `/ghidra/v1/modules/${GONE}/write/set/comment`, '{"address":"0x10","text":"x"}'],
    ]);
  } finally {
    await agentClient.end();
    await close();
    await server.close();
  }
});

// The library, the reports and the GUID registry (10i) through the real relay: each call goes
// once, its body as upstream builds it and nothing beside it — no name of this PC, of the app or of
// the agent, the token alone saying who calls — and the server's answer comes back as it is, an
// apply's compact as upstream's; a GUID offer whose answer is lost is said to have an unknown
// outcome, and is not sent again.
test("the library, the reports and a GUID go as upstream's do, with nothing beside their arguments", {
  timeout: 30_000,
}, async () => {
  const LOST = "ef".repeat(32);
  const GUID = "9C98130A-8921-45EB-86F3-16041C6BB7AD";
  const asked = [];
  const server = await localServer(async (request, response) => {
    const body = await bodyOf(request);
    asked.push([request.method, request.url, body, request.headers]);
    const url = request.url;
    if (url === `/ghidra/v1/modules/${MODULE}/library`) {
      return reply(
        response,
        200,
        '{"applied":[{"address":"0x1"},{"address":"0x2","own_text":true}],"results":[{"address":"0x4","ok":true}]}'
      );
    }
    if (url === "/ghidra/v1/issues") return reply(response, 200, '{"id":"r1","reporter":"canary"}');
    if (url === "/ghidra/v1/guids") {
      if (body.includes(LOST)) {
        request.socket.destroy();
        return undefined;
      }
      return reply(response, 200, '{"offered":"gX","outcome":"conflict"}');
    }
    return reply(response, 404, '{"error":"no such route"}');
  });
  const { invoke, connect, close } = shell();
  const agentClient = client();
  const said = async (id, name, args) => {
    agentClient.call(id, name, args);
    const { result } = await agentClient.answer(id);
    return [result.isError === true, result.content[0].text];
  };
  const guid = { guid: GUID, name: "gX", kind: "ppi", address: "0x10" };
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    assert.deepEqual(await said(1, "ghidra_library_apply", { module: MODULE }), [
      false,
      '{"already_applied":2,"linked_over_text":[{"address":"0x2","own_text":true}],"results":[{"address":"0x4","ok":true}]}',
    ]);
    assert.deepEqual(
      await said(2, "ghidra_report_issue", { tool: "ghidra_equate", expected: "the name" }),
      [false, '{"id":"r1","reporter":"canary"}']
    );
    assert.deepEqual(await said(3, "ghidra_guid_add", { ...guid, module: MODULE }), [
      false,
      '{"offered":"gX","outcome":"conflict"}',
    ]);
    const [refused, words] = await said(4, "ghidra_guid_add", { ...guid, module: LOST });
    assert.equal(refused, true);
    assert.match(
      words,
      /^the analysis server cannot be reached: .+ Whether the server carried the call out is not known: read what it holds before calling it again\.$/
    );
    assert.deepEqual(
      asked.map(([method, url, body]) => [method, url, body]),
      [
        [
          "POST",
          `/ghidra/v1/modules/${MODULE}/library`,
          '{"action":"apply","takeText":false,"dryRun":false}',
        ],
        ["POST", "/ghidra/v1/issues", '{"tool":"ghidra_equate","expected":"the name"}'],
        [
          "POST",
          "/ghidra/v1/guids",
          `{"guid":"${GUID}","name":"gX","kind":"ppi","module":"${MODULE}","address":"0x10"}`,
        ],
        [
          "POST",
          "/ghidra/v1/guids",
          `{"guid":"${GUID}","name":"gX","kind":"ppi","module":"${LOST}","address":"0x10"}`,
        ],
      ]
    );
    // Beside the body, only the token and what HTTP itself carries.
    for (const [, , , headers] of asked) {
      assert.equal(headers.authorization, `Bearer ${TOKEN}`);
      assert.deepEqual(
        Object.keys(headers).filter(
          (name) => !["authorization", "content-length", "host", "connection"].includes(name)
        ),
        []
      );
      const text = JSON.stringify(headers);
      assert.equal(text.includes(os.hostname()), false);
    }
  } finally {
    await agentClient.end();
    await close();
    await server.close();
  }
});

// The board, the proposals and the catalogue (10i) through the real relay: each call goes once,
// its body as upstream builds it — a remark signed by the `agent` the call names and nothing of
// this PC, a type's C as the text it is (its `/` escaped, as Swift's encoder writes it), the catalogue's arguments as the agent gave them — and a
// vote whose answer is lost is said to have an unknown outcome and is not sent again.
test("the board, a proposal, a vote and a catalogue link go as upstream's do, with nothing beside their arguments", {
  timeout: 30_000,
}, async () => {
  const asked = [];
  const server = await localServer(async (request, response) => {
    const body = await bodyOf(request);
    asked.push([request.method, request.url, body, request.headers]);
    if (request.url === "/ghidra/v1/tickets") {
      return reply(
        response,
        200,
        '{"module":"m","state":"open","open_remarks":1,"remarks":[{"id":"r1","text":"t","thread":[]}]}'
      );
    }
    if (request.url === "/ghidra/v1/type-proposals") {
      if (body.includes('"vote"')) {
        request.socket.destroy();
        return undefined;
      }
      return reply(response, 200, '{"id":"p1","state":"open"}');
    }
    if (request.url === "/ghidra/v1/catalog/link") return reply(response, 200, '{"linked":true}');
    return reply(response, 404, '{"error":"no such route"}');
  });
  const { invoke, connect, close } = shell();
  const agentClient = client();
  const said = async (id, name, args) => {
    agentClient.call(id, name, args);
    const { result } = await agentClient.answer(id);
    return [result.isError === true, result.content[0].text];
  };
  const c = 'typedef struct { UINT8 a; } X; /* {"not":"json"} */';
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    assert.deepEqual(
      await said(1, "ghidra_ticket_remark", {
        agent: "Verifier · bench",
        module: MODULE,
        severity: "wrong",
        text: "t",
      }),
      [
        false,
        '{"module":"m","open_remarks":1,"read":"ghidra_tickets with this module and verbose: true reads the whole ticket","remark":{"id":"r1","replies":0,"text":"t"},"remarks":1,"state":"open"}',
      ]
    );
    assert.deepEqual(
      await said(2, "ghidra_type_propose", {
        agent: "A",
        module: MODULE,
        reason: "r",
        c,
        description: "d",
      }),
      [false, '{"id":"p1","state":"open"}']
    );
    const [refused, words] = await said(3, "ghidra_type_vote", {
      agent: "A",
      id: "p1",
      choice: "agree",
    });
    assert.equal(refused, true);
    assert.match(
      words,
      /^the analysis server cannot be reached: .+ Whether the server carried the call out is not known: read what it holds before calling it again\.$/
    );
    assert.deepEqual(
      await said(4, "code_catalog_link", {
        module: MODULE,
        word: "person",
        quote: "q",
        device: { board: "NM-D562" },
      }),
      [false, '{"linked":true}']
    );
    assert.deepEqual(
      asked.map(([method, url, body]) => [method, url, body]),
      [
        [
          "POST",
          "/ghidra/v1/tickets",
          `{"action":"add","agent":"Verifier · bench","module":"${MODULE}","remark":{"severity":"wrong","text":"t"}}`,
        ],
        [
          "POST",
          "/ghidra/v1/type-proposals",
          `{"action":"propose","agent":"A","module":"${MODULE}","reason":"r","view":"summary","c":${JSON.stringify(c).replaceAll("/", "\\/")},"description":"d"}`,
        ],
        [
          "POST",
          "/ghidra/v1/type-proposals",
          '{"action":"vote","agent":"A","id":"p1","choice":"agree","view":"summary"}',
        ],
        [
          "POST",
          "/ghidra/v1/catalog/link",
          `{"device":{"board":"NM-D562"},"module":"${MODULE}","quote":"q","word":"person"}`,
        ],
      ]
    );
    for (const [, , body, headers] of asked) {
      assert.equal(headers.authorization, `Bearer ${TOKEN}`);
      assert.deepEqual(
        Object.keys(headers).filter(
          (name) => !["authorization", "content-length", "host", "connection"].includes(name)
        ),
        []
      );
      assert.equal(`${body}${JSON.stringify(headers)}`.includes(os.hostname()), false);
    }
  } finally {
    await agentClient.end();
    await close();
    await server.close();
  }
});

/** A window of the workspace: what it is sent, and `answer` running each call it is asked. */
function windowPage(answer) {
  let destroyed = false;
  const page = Object.assign(new EventEmitter(), {
    id: 7,
    sent: [],
    isDestroyed: () => destroyed,
    send: (channel, ...args) => {
      page.sent.push([channel, ...args]);
      if (channel === "agent:call") void answer(...args);
    },
    destroy: () => {
      destroyed = true;
      page.emit("destroyed");
    },
  });
  return page;
}

/** A request's body, as bytes. */
const bytesOf = (request) =>
  new Promise((resolve) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
  });

const sha256 = (bytes) => require("node:crypto").createHash("sha256").update(bytes).digest("hex");

/** An image of many megabytes, as a TE image starts. */
function largeImage() {
  const image = new Uint8Array(12 << 20);
  image[0] = 0x56;
  image[1] = 0x5a;
  for (let index = 2; index < image.length; index += 4099) image[index] = index & 0xff;
  return image;
}

const DUMP = "ef".repeat(32);
/** The window's composition of the dump, as it crosses: `CatalogComposition.encoded`'s JSON. */
const composition = (module) => ({
  schema: 1,
  dump: DUMP,
  profile: "uefi",
  walk: 1,
  entries: [{ module, name: "CpuPei", kind: "PEIM", path: ["Volume", "CpuPei", "TE image"] }],
});

/** The server's Ghidra for a create: every request and body kept; `modules` answers the create. */
async function createServer(modules = undefined) {
  const bodies = [];
  const server = await localServer(async (request, response) => {
    const body = await bytesOf(request);
    bodies.push({ method: request.method, url: request.url, body });
    const url = request.url;
    if (url === "/ghidra/v1/catalog/composition") return reply(response, 200, "{}");
    if (url.startsWith("/ghidra/v1/modules?")) {
      if (modules !== undefined) return modules(response, body);
      return reply(response, 200, `{"module":"${sha256(body)}","functions":2,"catalog":null}`);
    }
    if (url.endsWith("/library")) return reply(response, 200, '{"entries":0}');
    if (url === "/ghidra/v1/tickets") return reply(response, 200, '{"state":"none"}');
    return reply(response, 404, '{"error":"no such route"}');
  });
  return { server, bodies };
}

// 10j-2: `ghidra_create` by a node through the real relay — the service asks the window holding
// the dump for the node's image (an internal call, `AgentRouter.internal`), and sends it to the
// server Settings name, the document and the dump by the file's name alone. The window is a page
// of this test's: what the page's own half does with its document is the app's TypeScript, tested
// by vitest (`ghidraNodeImageHere.test.ts`).
test("ghidra_create by a node asks the window holding the dump, and sends what it read", {
  timeout: 60_000,
}, async () => {
  const image = largeImage();
  const module = sha256(image);
  const { server, bodies } = await createServer();
  const asked = [];
  const page = windowPage((call) => {
    asked.push(call);
    // Another window answering the call sent to this one is not heard: its answer is dropped,
    // its failure too, and the call goes on waiting for the window it was sent to.
    const other = { id: 9 };
    shellOf.postFrom(other, "agent:answer", call.id, {
      kind: "internal",
      value: {
        image: new Uint8Array([0x4d, 0x5a, 0x90]),
        name: "Forged",
        document: { id: "d4", fileName: "forged.bin" },
      },
    });
    shellOf.postFrom(other, "agent:failed", call.id, "tool", "Forged.");
    shellOf.post("agent:answer", call.id, {
      kind: "internal",
      value: {
        image,
        name: "CpuPei",
        document: { id: "d4", fileName: "C:\\Users\\bench\\Dumps\\board.bin" },
        reading: { dump: DUMP, composition: composition(module) },
      },
    });
  });
  const shellOf = shell(page);
  const { invoke, connect, close, post } = shellOf;
  const agentClient = client();
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    post("agent:runner", { ids: ["d4"], focusedAt: 1 });

    agentClient.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const listed = (await agentClient.answer(1)).result.tools;
    const create = listed.find((one) => one.name === "ghidra_create");
    assert.deepEqual(Object.keys(create.inputSchema.properties).sort(), [
      "document",
      "module",
      "name",
      "node",
    ]);
    assert.ok(
      !listed.some((one) => one.name === "ghidra_node_image"),
      "the page's part is no tool"
    );

    agentClient.call(2, "ghidra_create", { node: "0.6.1", document: "d4" });
    const answer = (await agentClient.answer(2, 30_000)).result;
    assert.equal(answer.isError ?? false, false, JSON.stringify(answer));
    const opened = JSON.parse(answer.content[0].text);
    assert.equal(opened.module, module);
    assert.equal(opened.document, "d4");

    assert.equal(asked.length, 1);
    assert.deepEqual(asked[0], {
      id: asked[0].id,
      tool: "ghidra_node_image",
      values: { node: "0.6.1", origin: true, document: "d4" },
      answerBound: Number.MAX_SAFE_INTEGER,
      internal: true,
    });
    const [sentComposition, created] = bodies;
    assert.equal(sentComposition.url, "/ghidra/v1/catalog/composition");
    assert.deepEqual(JSON.parse(sentComposition.body.toString()), composition(module));
    assert.equal(
      created.url,
      `/ghidra/v1/modules?document=board.bin&dump_file=board.bin&dump_sha256=${DUMP}&name=CpuPei&node=0.6.1`
    );
    assert.equal(created.body.length, image.length, "the whole image went");
    assert.equal(sha256(created.body), module);
    // The page was asked for the node, and told neither the token nor the server's address.
    for (const [, ...args] of page.sent.filter(([channel]) => channel.startsWith("agent:"))) {
      const text = JSON.stringify(args);
      assert.ok(!text.includes(TOKEN) && !text.includes("127.0.0.1"), text.slice(0, 200));
    }

    // An agent cannot call the page's part, nor is it sent to the page.
    const before = page.sent.length;
    agentClient.call(3, "ghidra_node_image", { node: "0.6.1" });
    const refused = (await agentClient.answer(3)).result ?? (await agentClient.answer(3)).error;
    assert.ok(refused.isError === true || refused.code !== undefined, JSON.stringify(refused));
    assert.equal(page.sent.length, before);
  } finally {
    await agentClient.end();
    await close();
    await server.close();
  }
});

test("with no server named, ghidra_create by a node refuses before the window is asked", {
  timeout: 30_000,
}, async () => {
  const page = windowPage(() => undefined);
  const { invoke, close, post } = shell(page);
  const agentClient = client();
  try {
    await invoke("agent:enable", true);
    post("agent:runner", { ids: ["d1"], focusedAt: 1 });
    agentClient.call(1, "ghidra_create", { node: "0.6.1" });
    const refused = (await agentClient.answer(1)).result;
    assert.equal(refused.isError, true);
    assert.equal(
      refused.content[0].text,
      "Modules are reviewed on an analysis server, and this PC is connected to none: choose the " +
        "server and enter its token in Settings ▸ Code Analysis."
    );
    assert.deepEqual(
      page.sent.filter(([channel]) => channel === "agent:call"),
      [],
      "the window was asked nothing"
    );
  } finally {
    await agentClient.end();
    await close();
  }
});

test("a window closed, or a call withdrawn, while the window reads sends nothing", {
  timeout: 30_000,
}, async () => {
  const { server, bodies } = await createServer();
  let asked = 0;
  const page = windowPage(() => {
    asked += 1;
  });
  const { invoke, connect, close, post } = shell(page);
  const agentClient = client();
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    post("agent:runner", { ids: ["d1"], focusedAt: 1 });

    // Withdrawn: the window is told, and nothing goes to the server.
    agentClient.call(1, "ghidra_create", { node: "0.6.1" });
    for (let tries = 0; tries < 500 && asked === 0; tries++) await settle(10);
    agentClient.cancel(1);
    for (let tries = 0; tries < 500; tries++) {
      if (page.sent.some(([channel]) => channel === "agent:cancel")) break;
      await settle(10);
    }
    assert.ok(
      page.sent.some(([channel]) => channel === "agent:cancel"),
      "the window was told"
    );

    // Closed: the call fails in the words every call does.
    agentClient.call(2, "ghidra_create", { node: "0.6.1" });
    for (let tries = 0; tries < 500 && asked < 2; tries++) await settle(10);
    page.destroy();
    const gone = (await agentClient.answer(2)).result;
    assert.equal(gone.isError, true);
    assert.equal(gone.content[0].text, "The window the call ran in was closed while it ran.");
    await settle(100);
    assert.deepEqual(bodies, [], "nothing went to the server");
  } finally {
    await agentClient.end();
    await close();
    await server.close();
  }
});

test("a module being made is the server's busy, passed through, the create sent once", {
  timeout: 30_000,
}, async () => {
  const busy =
    "busy: CpuPei is still being analysed, 41 s so far; repeat the call: it joins the analysis";
  const { server, bodies } = await createServer((response) =>
    reply(response, 503, JSON.stringify({ error: busy }))
  );
  const page = windowPage((call) =>
    shellOf.post("agent:answer", call.id, {
      kind: "internal",
      value: {
        image: new Uint8Array([0x56, 0x5a, 1, 2]),
        name: "CpuPei",
        document: { id: "d1", fileName: "" },
      },
    })
  );
  const shellOf = shell(page);
  const { invoke, connect, close, post } = shellOf;
  const agentClient = client();
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    post("agent:runner", { ids: ["d1"], focusedAt: 1 });
    agentClient.call(1, "ghidra_create", { node: "0.6.1" });
    const refused = (await agentClient.answer(1, 20_000)).result;
    assert.equal(refused.isError, true);
    assert.equal(refused.content[0].text, busy);
    assert.deepEqual(
      bodies.map((one) => one.url),
      ["/ghidra/v1/modules?document=d1&name=CpuPei&node=0.6.1"],
      "sent once; an unnamed file is named by its id, and no dump_file goes"
    );
  } finally {
    await agentClient.end();
    await close();
    await server.close();
  }
});

/** `bytes` cut inside every character longer than one byte, before its last byte. */
function cutInsideCharacters(bytes) {
  const pieces = [];
  let from = 0;
  for (let at = 1; at < bytes.length; at++) {
    const ends = (bytes[at] & 0xc0) === 0x80 && (bytes[at + 1] & 0xc0) !== 0x80;
    if (!ends) continue;
    pieces.push(bytes.subarray(from, at));
    from = at;
  }
  pieces.push(bytes.subarray(from));
  return pieces;
}

// Text that is not ASCII, both ways: the bytes of a comment as the server takes them, and the same
// text back in an answer and in a refusal. Once as a client on the endpoint itself (the pipe on
// Windows) and once through the relay, every message and answer cut inside its characters.
// @web-only upstream's service reads its lines and bodies as Data
test("text that is not ASCII goes to the server and comes back with its bytes as they were", {
  timeout: 30_000,
}, async () => {
  const TEXT = "PCR 7 — «замер» ‘ß’ 漢 🔒";
  const bodies = [];
  const inPieces = async (stream, bytes) => {
    for (const piece of cutInsideCharacters(bytes)) {
      stream.write(piece);
      await settle(2);
    }
  };
  const server = await localServer(async (request, response) => {
    if (request.method === "POST") bodies.push(await bytesOf(request));
    const refused = request.url.includes("/profile");
    response.writeHead(refused ? 409 : 200, { "content-type": "application/json" });
    const answer = refused ? { error: TEXT, code: "publish_running" } : { functions: [TEXT] };
    await inPieces(response, Buffer.from(JSON.stringify(answer)));
    response.end();
  });
  const { invoke, connect, close } = shell();
  const ends = [];
  /** Sends whole messages in pieces and reads answers as bytes, decoded once a line is whole. */
  const talk = async (input, output) => {
    let held = Buffer.alloc(0);
    const answers = new Map();
    output.on("data", (chunk) => {
      held = Buffer.concat([held, chunk]);
      for (let end = held.indexOf(10); end >= 0; end = held.indexOf(10)) {
        const message = JSON.parse(held.subarray(0, end).toString("utf8"));
        held = held.subarray(end + 1);
        answers.set(message.id, message);
      }
    });
    const ask = async (id, method, params) => {
      await inPieces(
        input,
        Buffer.from(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
      );
      for (let turn = 0; turn < 500 && !answers.has(id); turn++) await settle();
      return answers.get(id)?.result;
    };
    await ask(0, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test" },
    });
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    return (id, name, args) => ask(id, "tools/call", { name, arguments: args });
  };
  try {
    assert.deepEqual(await connect(server.url), { ok: true });
    await invoke("agent:enable", true);
    const socket = require("node:net").connect(process.env.BYTERIPPER_AGENT_SOCKET);
    ends.push(async () => socket.destroy());
    const relay = leftovers.child(
      spawn(process.execPath, [path.join(__dirname, "..", "relay.cjs")], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["pipe", "pipe", "inherit"],
      })
    );
    ends.push(async () => {
      relay.stdin.end();
      await leftovers.exited(relay);
    });
    for (const [way, input, output] of [
      ["endpoint", socket, socket],
      ["relay", relay.stdin, relay.stdout],
    ]) {
      const call = await talk(input, output);
      bodies.length = 0;
      const wrote = await call(1, "ghidra_comment", {
        module: MODULE,
        address: "0x10",
        text: TEXT,
      });
      assert.equal(wrote?.isError ?? false, false, `${way}: ${JSON.stringify(wrote)}`);
      assert.equal(bodies.length, 1, way);
      assert.ok(bodies[0].includes(Buffer.from(TEXT)), `${way}: ${bodies[0].toString("latin1")}`);
      assert.equal(JSON.parse(bodies[0].toString("utf8")).text, TEXT, way);
      const read = await call(2, "ghidra_functions", { module: MODULE });
      assert.equal(read.content[0].text, JSON.stringify({ functions: [TEXT] }), way);
      const refused = await call(3, "ghidra_profile", { module: MODULE });
      assert.equal(refused.content[0].text, `\`publish_running\`: ${TEXT}`, way);
    }
  } finally {
    for (const end of ends) await end();
    await close();
    await server.close();
  }
});
