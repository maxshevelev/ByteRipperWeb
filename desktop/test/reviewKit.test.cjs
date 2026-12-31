// The review kit as the desktop shell offers it (10k): the analysis server's roles and rules as
// the agent service's prompts and resources, fetched by the code-analysis client from a server of
// this test's own on 127.0.0.1, kept under `userData`, and asked through the real endpoint and the
// real relay. The kit's behaviour is the app's TypeScript, tested by vitest
// (`src/core/codeAnalysis/reviewKit.test.ts`); here it is the build of it (`npm run build:agent`):
// the way a request goes, the copy on disk, the computer's name kept to the kit's text, a cancel
// and the app's quit breaking a read off.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const leftovers = require("./leftovers.cjs");
const agent = require("../agent.cjs");
const codeAnalysis = require("../codeAnalysis.cjs");

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-review-kit-"));
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const TOKEN = "canary-token-5d1e88b2";
const MACHINE = "Bench-7f2a";

/** A `safeStorage` that seals by a reversible scramble. */
const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => "keychain",
  encryptString: (plain) => Buffer.concat([Buffer.from("S:"), Buffer.from(plain).reverse()]),
  decryptString: (sealed) => Buffer.from(Buffer.from(sealed).subarray(2)).reverse().toString(),
};

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

/** The kit's files, as upstream's tests have them. */
const KIT = {
  "review-roles/roles/review.md": "Review · {{mac}} reads byteripper://kit/ghidra-review/SKILL.md",
  "review-roles/roles/reviewer.md": "Reviewer · {{mac}}",
  "review-roles/roles/verifier.md": "Verifier · {{mac}}",
  "ghidra-review/SKILL.md": "# Common",
  "ghidra-uefi/SKILL.md": "# Rules",
};

/** The manifest the server sends, made as upstream's `ReviewKit.Manifest` makes it. */
function manifestOf(texts) {
  const files = Object.keys(texts)
    .sort()
    .map((file) => ({
      path: file,
      sha256: sha(texts[file]),
      size: Buffer.byteLength(texts[file]),
    }));
  const lines = files.map((file) => `${file.path} ${file.sha256}\n`).join("");
  return JSON.stringify({ version: sha(lines).slice(0, 16), files });
}

/** The server's kit routes, on 127.0.0.1: each request recorded, answered by `route`. */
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

/** The kit's routes, as the server's: the manifest, and each file under `kit/`. */
const kitRoutes = (texts) => (request, response) => {
  const route = decodeURIComponent(request.url.split("?")[0]);
  if (route === "/ghidra/v1/kit") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(manifestOf(texts));
    return;
  }
  const file = route.startsWith("/ghidra/v1/kit/") ? route.slice("/ghidra/v1/kit/".length) : "";
  if (Object.hasOwn(texts, file)) {
    response.writeHead(200, { "content-type": "text/markdown" });
    response.end(texts[file]);
    return;
  }
  response.writeHead(404, { "content-type": "application/json" });
  response.end('{"error":"this server has no review kit"}');
};

/**
 * A client of the service through the real relay: lines out, answers in by id, notifications kept
 * apart. Started at the first line (see `ghidraTools.test.cjs`, `client`).
 */
function client(legacy = true) {
  let relay;
  const answers = new Map();
  const notifications = [];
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
        else notifications.push(message);
        newline = held.indexOf("\n");
      }
    });
    if (legacy) {
      write({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } },
      });
      write({ jsonrpc: "2.0", method: "notifications/initialized" });
    }
  };
  const write = (message) => relay.stdin.write(`${JSON.stringify(message)}\n`);
  const send = (message) => {
    start();
    write(message);
  };
  return {
    send,
    ask: (id, method, params = {}) => send({ jsonrpc: "2.0", id, method, params }),
    cancel: (id) =>
      send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } }),
    async answer(id, timeout = 10_000) {
      const until = Date.now() + timeout;
      while (!answers.has(id) && Date.now() < until) await settle(10);
      return answers.get(id);
    },
    has: (id) => answers.has(id),
    notifications,
    async end() {
      if (relay === undefined || relay.exitCode !== null || relay.signalCode !== null) return;
      relay.stdin.end();
      await leftovers.exited(relay);
    },
  };
}

/**
 * The shell's two registrations as main.cjs makes them, the service handed the kit with this
 * test's name for the computer. `folder` is `userData`: a second shell on the same folder is the
 * app started again.
 */
function shell(
  folder = temporary(),
  { withContent = true, kept = undefined, away = false, level = {} } = {}
) {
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
    // The store greets, and says nothing of the account's level, as a server before the levels:
    // with no greeting the level is not known, and no kit is offered. It serves nothing else.
    transport: async (request) => {
      if (away || !request.url.endsWith("/hello")) {
        throw new Error("Could not connect to the server.");
      }
      const hello = { protocol: 1, store: "store-one", epoch: "one", seq: 0, ...level };
      const body = new TextEncoder().encode(JSON.stringify(hello));
      return {
        status: 200,
        bytes: async () => body,
        async *chunks() {
          yield body;
        },
      };
    },
    ghidraTransport: codeAnalysis.httpTransport(),
  });
  const kitContent = withContent ? analysis.agentContent(() => MACHINE) : undefined;
  agent.register(ipc, () => true, app, {
    catalogue: { read: () => kept, write: () => undefined },
    ownTools: (windows) => [
      ...analysis.agentTools(windows),
      ...(kitContent === undefined ? [] : [kitContent.rulesTool()]),
    ],
    content: kitContent,
  });
  const sender = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: () => undefined,
  });
  const invoke = (channel, ...args) => handlers.get(channel)({ sender }, ...args);
  let closed = false;
  return {
    folder,
    app,
    logged,
    invoke,
    /** Connects, and waits for the greeting: the kit follows what it says of the account. */
    async connect(serverAddress, token = TOKEN) {
      const answer = await invoke("codeAnalysis:request", { op: "connect", serverAddress, token });
      for (let turn = 0; turn < 200 && analysis.agentAccess().kind === "unknown"; turn++) {
        await settle(10);
      }
      return answer;
    },
    async quit() {
      if (closed) return;
      closed = true;
      await invoke("agent:enable", false);
      app.emit("will-quit", { preventDefault: () => undefined });
      delete process.env.BYTERIPPER_AGENT_SOCKET;
    },
  };
}

/** Every file under `folder`, by its path from it. */
function filesUnder(folder) {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath ?? entry.path, entry.name)));
}

test("with no server named the kit's lists are declared and empty, and a read says why", {
  timeout: 30_000,
}, async () => {
  const app = shell();
  const agentClient = client();
  try {
    await app.invoke("agent:enable", true);
    agentClient.ask(1, "prompts/list");
    agentClient.ask(2, "resources/list");
    agentClient.ask(3, "prompts/get", { name: "review" });
    agentClient.ask(4, "tools/list");
    const opened = await agentClient.answer(0);
    assert.deepEqual(opened.result.capabilities, {
      tools: { listChanged: true },
      prompts: { listChanged: true },
      resources: { subscribe: false, listChanged: true },
    });
    assert.deepEqual((await agentClient.answer(1)).result, { prompts: [] });
    assert.deepEqual((await agentClient.answer(2)).result, { resources: [] });
    const refused = await agentClient.answer(3);
    assert.equal(refused.error.code, -32602);
    assert.equal(
      refused.error.message,
      "The review kit comes from the analysis server, and Settings ▸ Code Analysis names none, " +
        "or it has not been reached yet, or the account's level there gives no review."
    );
    assert.ok((await agentClient.answer(4)).result.tools.length > 0, "the tools as before");
  } finally {
    await agentClient.end();
    await app.quit();
    fs.rmSync(app.folder, { recursive: true, force: true });
  }
});

test("the kit of the server named is served, kept on disk, and still offered while the server is away", {
  timeout: 30_000,
}, async () => {
  const server = await localServer(kitRoutes(KIT));
  const first = shell();
  const agentClient = client();
  let second;
  let later;
  try {
    assert.deepEqual(await first.connect(server.url), { ok: true });
    await first.invoke("agent:enable", true);
    agentClient.ask(1, "prompts/list");
    const prompts = (await agentClient.answer(1)).result.prompts;
    assert.deepEqual(
      prompts.map((one) => [one.name, one.title]),
      [["review", "Review"]]
    );
    agentClient.ask(2, "prompts/get", { name: "review" });
    const [lead, ...others] = (await agentClient.answer(2)).result.messages;
    assert.deepEqual([lead.role, lead.content.type, others.length], ["user", "text", 0]);
    assert.ok(
      lead.content.text.startsWith(
        `Review · ${MACHINE} reads byteripper://kit/ghidra-review/SKILL.md\n\n## Subagents`
      ),
      lead.content.text
    );
    agentClient.ask(3, "resources/list");
    const resources = (await agentClient.answer(3)).result.resources;
    assert.deepEqual(
      resources.map((one) => one.uri),
      Object.keys(KIT)
        .sort()
        .map((file) => `byteripper://kit/${file}`)
    );
    agentClient.ask(4, "resources/read", {
      uri: "byteripper://kit/review-roles/roles/reviewer.md",
    });
    assert.deepEqual((await agentClient.answer(4)).result.contents, [
      {
        uri: "byteripper://kit/review-roles/roles/reviewer.md",
        mimeType: "text/markdown",
        text: `Reviewer · ${MACHINE}`,
      },
    ]);
    // The same text through the tool, for an agent that reads no resources.
    agentClient.ask(5, "tools/list");
    const names = (await agentClient.answer(5)).result.tools.map((one) => one.name);
    assert.ok(names.includes("ghidra_review_rules"), names.join());
    agentClient.ask(6, "tools/call", {
      name: "ghidra_review_rules",
      arguments: { path: "review-roles/roles/reviewer.md" },
    });
    const page = JSON.parse((await agentClient.answer(6)).result.content[0].text);
    assert.equal(page.text, `Reviewer · ${MACHINE}`);
    assert.equal(page.next, null);

    // What went to the server: the manifest and each file once, the token in the header alone,
    // the computer's name nowhere.
    const kitRequests = server.seen.filter((one) => one.url.startsWith("/ghidra/v1/kit"));
    assert.deepEqual(
      kitRequests.map((one) => one.url).sort(),
      ["/ghidra/v1/kit", ...Object.keys(KIT).map((file) => `/ghidra/v1/kit/${file}`)].sort()
    );
    for (const one of server.seen) {
      assert.equal(one.headers.authorization, `Bearer ${TOKEN}`);
      assert.ok(!JSON.stringify(one).includes(MACHINE), one.url);
    }
    // The copy: one folder per server under `userData`, the kit's files and its manifest alone.
    const kept = path.join(first.folder, "Review Kit");
    const folders = fs.readdirSync(kept);
    assert.equal(folders.length, 1, folders.join());
    assert.match(folders[0], /^[0-9a-f]{16}$/u);
    assert.deepEqual(
      filesUnder(path.join(kept, folders[0]))
        .map((file) => file.split(path.sep).join("/"))
        .sort(),
      [...Object.keys(KIT), "manifest.json"].sort()
    );
    for (const file of filesUnder(kept)) {
      const text = fs.readFileSync(path.join(kept, file), "utf8");
      assert.ok(!text.includes(TOKEN) && !text.includes(MACHINE), file);
    }
    await agentClient.end();
    // The name is told to no log and no page's statistics.
    const log = await first.invoke("agent:log");
    assert.ok(!JSON.stringify(log).includes(MACHINE));
    assert.ok(!first.logged.join("\n").includes(MACHINE), first.logged.join("\n"));
    await first.quit();

    // The app started again with the server away: the copy is offered.
    await server.close();
    second = shell(first.folder, { away: true });
    await second.invoke("agent:enable", true);
    later = client();
    later.ask(1, "prompts/get", { name: "review" });
    const again = await later.answer(1);
    assert.equal(
      again.result?.messages?.[0]?.content?.text.split("\n")[0],
      `Review · ${MACHINE} reads byteripper://kit/ghidra-review/SKILL.md`,
      JSON.stringify(again)
    );
  } finally {
    await agentClient.end();
    await later?.end();
    await second?.quit();
    await first.quit();
    await server.close();
    fs.rmSync(first.folder, { recursive: true, force: true });
  }
});

test("a server that refuses the kit, or has none, offers nothing and no error", {
  timeout: 30_000,
}, async () => {
  const server = await localServer((request, response) => {
    if (request.url.startsWith("/ghidra/v1/kit")) {
      response.writeHead(403, { "content-type": "application/json" });
      response.end('{"error":"This token has not the right ghidra.use.","code":"forbidden"}');
    } else {
      response.writeHead(404, { "content-type": "application/json" });
      response.end('{"error":"no such route"}');
    }
  });
  const app = shell();
  const agentClient = client(false);
  const meta = {
    _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  };
  try {
    assert.deepEqual(await app.connect(server.url), { ok: true });
    await app.invoke("agent:enable", true);
    agentClient.ask("d", "server/discover", meta);
    agentClient.ask("p", "prompts/list", meta);
    agentClient.ask("r", "resources/list", meta);
    const discovered = await agentClient.answer("d");
    assert.deepEqual(discovered.result.capabilities.resources, { listChanged: true });
    const listed = await agentClient.answer("p");
    assert.deepEqual(listed.result.prompts, []);
    assert.equal(listed.result.ttlMs, 300_000);
    assert.deepEqual((await agentClient.answer("r")).result.resources, []);
    assert.ok(
      server.seen.some((one) => one.url === "/ghidra/v1/kit"),
      "the kit was asked for"
    );
    assert.deepEqual(
      fs.readdirSync(app.folder).includes("Review Kit")
        ? filesUnder(path.join(app.folder, "Review Kit"))
        : [],
      []
    );
  } finally {
    await agentClient.end();
    await app.quit();
    await server.close();
    fs.rmSync(app.folder, { recursive: true, force: true });
  }
});

// @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.noKit
test("an account whose level gives no review is offered no kit, and none is asked for", {
  timeout: 30_000,
}, async () => {
  const server = await localServer(kitRoutes(KIT));
  const app = shell(temporary(), { level: { agent_tools: "reading" } });
  const agentClient = client();
  try {
    assert.deepEqual(await app.connect(server.url), { ok: true });
    await app.invoke("agent:enable", true);
    agentClient.ask(1, "prompts/list");
    agentClient.ask(2, "prompts/get", { name: "review" });
    assert.deepEqual((await agentClient.answer(1)).result, { prompts: [] });
    const refused = await agentClient.answer(2);
    assert.match(refused.error.message, /the account's level there gives no review\.$/u);
    assert.deepEqual(
      server.seen.map((one) => one.url),
      []
    );
  } finally {
    await agentClient.end();
    await app.quit();
    await server.close();
    fs.rmSync(app.folder, { recursive: true, force: true });
  }
});

test("a read its client cancels, and a read under way when the app quits, are broken off", {
  timeout: 30_000,
}, async () => {
  const server = await localServer(() => {
    // Held: nothing is answered until the request is broken off.
  });
  const app = shell();
  const first = client();
  const second = client();
  try {
    assert.deepEqual(await app.connect(server.url), { ok: true });
    await app.invoke("agent:enable", true);
    first.ask(1, "resources/list");
    for (let turn = 0; turn < 200 && server.seen.length < 1; turn++) await settle();
    assert.equal(server.seen.length, 1);
    first.cancel(1);
    for (let turn = 0; turn < 200 && !server.seen[0].closed; turn++) await settle();
    assert.equal(server.seen[0].closed, true, "the cancelled read's request is broken off");
    await settle(100);
    assert.equal(first.has(1), false, "a cancelled read is not answered");

    second.ask(1, "prompts/list");
    for (let turn = 0; turn < 200 && server.seen.length < 2; turn++) await settle();
    assert.equal(server.seen.length, 2);
    await app.quit();
    for (let turn = 0; turn < 200 && !server.seen[1].closed; turn++) await settle();
    assert.equal(server.seen[1].closed, true, "the app's quit breaks the read off");
  } finally {
    await first.end();
    await second.end();
    await app.quit();
    await server.close();
    fs.rmSync(app.folder, { recursive: true, force: true });
  }
});

// The tools the pages last described are kept and offered at once, before any window: the list
// they make is offered with the kit too, as the service's own tools are.
test("with the tools the pages described the kit is still offered", {
  timeout: 30_000,
}, async () => {
  const app = shell(temporary(), {
    kept: {
      info: { name: "byteripper", version: "1" },
      instructions: "Use documents first.",
      tools: [{ name: "documents", description: "What is open.", annotations: {} }],
    },
  });
  const agentClient = client();
  try {
    await app.invoke("agent:enable", true);
    agentClient.ask(1, "prompts/list");
    agentClient.ask(2, "tools/list");
    const opened = await agentClient.answer(0);
    assert.equal(opened.result.instructions, "Use documents first.", "the pages' list is served");
    assert.deepEqual(opened.result.capabilities.prompts, { listChanged: true });
    assert.deepEqual((await agentClient.answer(1)).result, { prompts: [] });
    const names = (await agentClient.answer(2)).result.tools.map((one) => one.name);
    assert.ok(names.includes("documents") && names.includes("ghidra_modules"), names.join());
  } finally {
    await agentClient.end();
    await app.quit();
    fs.rmSync(app.folder, { recursive: true, force: true });
  }
});

test("a service without the kit declares no prompts and no resources", {
  timeout: 30_000,
}, async () => {
  const app = shell(temporary(), { withContent: false });
  const agentClient = client();
  try {
    await app.invoke("agent:enable", true);
    agentClient.ask(1, "prompts/list");
    const opened = await agentClient.answer(0);
    assert.deepEqual(opened.result.capabilities, { tools: { listChanged: true } });
    assert.equal((await agentClient.answer(1)).error.code, -32601);
  } finally {
    await agentClient.end();
    await app.quit();
    fs.rmSync(app.folder, { recursive: true, force: true });
  }
});

// The name the kit's roles sign with: the host name up to its first dot.
test("this computer's name is its host name without the domain", () => {
  assert.equal(
    codeAnalysis.reviewKitMachineName(() => "bench-7.local"),
    "bench-7"
  );
  assert.equal(
    codeAnalysis.reviewKitMachineName(() => "bench-7.corp.example"),
    "bench-7"
  );
  assert.equal(
    codeAnalysis.reviewKitMachineName(() => "BENCH-7"),
    "BENCH-7"
  );
  assert.equal(
    codeAnalysis.reviewKitMachineName(() => ".hidden"),
    ".hidden"
  );
  // An address has no name before a domain: it stays whole.
  assert.equal(
    codeAnalysis.reviewKitMachineName(() => "192.168.1.5"),
    "192.168.1.5"
  );
  assert.equal(
    codeAnalysis.reviewKitMachineName(() => "fe80::1"),
    "fe80::1"
  );
  assert.equal(codeAnalysis.reviewKitMachineName(), os.hostname().split(".")[0] || os.hostname());
});

// The disk the copies are kept on: each replaced whole, nothing left aside, no path out of its
// server's folder.
test("the kit's copy on disk is replaced whole and keeps to its folder", async () => {
  const root = temporary();
  try {
    const disk = codeAnalysis.nodeReviewKitDisk(path.join(root, "Review Kit"));
    const server = "0123456789abcdef";
    const bytes = (text) => new TextEncoder().encode(text);
    await disk.replace(
      server,
      new Map([
        ["a/b.md", bytes("one")],
        ["manifest.json", bytes("{}")],
      ])
    );
    assert.equal(Buffer.from(await disk.read(server, "a/b.md")).toString(), "one");
    await disk.replace(server, new Map([["c.md", bytes("two")]]));
    assert.equal(await disk.read(server, "a/b.md"), undefined, "the old copy is gone whole");
    assert.equal(Buffer.from(await disk.read(server, "c.md")).toString(), "two");
    assert.deepEqual(fs.readdirSync(path.join(root, "Review Kit")), [server], "nothing left aside");
    for (const bad of ["../x.md", "a/../../x.md", "/etc/x.md", ""]) {
      await assert.rejects(disk.read(server, bad), /not a path of the kit/u, bad);
      await assert.rejects(
        disk.replace(server, new Map([[bad, bytes("x")]])),
        /not a path of the kit/u
      );
    }
    for (const bad of ["../escape", "ABCDEF0123456789", "0123"]) {
      await assert.rejects(disk.read(bad, "c.md"), /Not a server's copy/u, bad);
    }
    assert.deepEqual(
      fs.readdirSync(path.join(root, "Review Kit")),
      [server],
      "a refused copy leaves nothing"
    );
    assert.equal(
      Buffer.from(await disk.read(server, "c.md")).toString(),
      "two",
      "and the copy stays"
    );
    assert.deepEqual(fs.readdirSync(root), ["Review Kit"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A copy that cannot be moved into its place leaves the one there was; what a replace cut short
// left of a server is taken away by its next replace that succeeds, and nothing else is.
test("a replace that fails keeps the copy there was, and the next one clears what was left", async () => {
  const root = temporary();
  try {
    const kept = path.join(root, "Review Kit");
    const server = "0123456789abcdef";
    const bytes = (text) => new TextEncoder().encode(text);
    const good = codeAnalysis.nodeReviewKitDisk(kept);
    await good.replace(server, new Map([["a.md", bytes("one")]]));
    const failing = codeAnalysis.nodeReviewKitDisk(kept, {
      rename: async () => {
        throw Object.assign(new Error("the disk refused"), { code: "EIO" });
      },
    });
    await assert.rejects(failing.replace(server, new Map([["a.md", bytes("two")]])), /refused/u);
    assert.equal(
      Buffer.from(await good.read(server, "a.md")).toString(),
      "one",
      "the copy there was"
    );
    assert.deepEqual(fs.readdirSync(kept), [server]);

    // Left by replaces cut short: this server's, another's, and folders this code never makes.
    const uuid = "5b8e2c1a-0f3d-4e6b-9a7c-2d4f6e8a0b1c";
    const mine = [`.${server}-${uuid}`, `.${server}-${uuid}.old`];
    const others = [`.fedcba9876543210-${uuid}`, `.${server}-not-a-uuid`, "notes"];
    for (const name of [...mine, ...others])
      fs.mkdirSync(path.join(kept, name, "x"), { recursive: true });
    await good.replace(server, new Map([["a.md", bytes("three")]]));
    assert.deepEqual(fs.readdirSync(kept).sort(), [server, ...others].sort());
    assert.equal(Buffer.from(await good.read(server, "a.md")).toString(), "three");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A wrong token: the kit is refused and the list is empty; the right token entered at once, the
// kit is offered at the next question, not a minute later.
test("the right token entered after a wrong one offers the kit at once", {
  timeout: 30_000,
}, async () => {
  const server = await localServer((request, response) => {
    if (request.headers.authorization !== `Bearer ${TOKEN}`) {
      response.writeHead(403, { "content-type": "application/json" });
      response.end('{"error":"This token has not the right ghidra.use.","code":"forbidden"}');
      return;
    }
    kitRoutes(KIT)(request, response);
  });
  const app = shell();
  const agentClient = client();
  try {
    assert.deepEqual(await app.connect(server.url, "wrong-token-1"), { ok: true });
    await app.invoke("agent:enable", true);
    agentClient.ask(1, "prompts/list");
    assert.deepEqual((await agentClient.answer(1)).result, { prompts: [] });
    assert.deepEqual(await app.connect(server.url, TOKEN), { ok: true });
    agentClient.ask(2, "prompts/list");
    const listed = (await agentClient.answer(2)).result.prompts;
    assert.deepEqual(
      listed.map((one) => one.name),
      ["review"],
      JSON.stringify(listed)
    );
  } finally {
    await agentClient.end();
    await app.quit();
    await server.close();
    fs.rmSync(app.folder, { recursive: true, force: true });
  }
});
