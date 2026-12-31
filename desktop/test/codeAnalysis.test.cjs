// The code-analysis client in the main process (`codeAnalysis.cjs`): the disk a mirror lies on,
// the way to the server over `fetch` against a server on 127.0.0.1 — local, not the network —, the
// token sealed by the system and never handed to a page, and a page that is not the app's refused.
// The client's own behaviour is the app's TypeScript, tested by vitest; here it is the build of it
// (`agent/code-analysis-host.cjs`, `npm run build:agent`).
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const leftovers = require("./leftovers.cjs");
const zlib = require("node:zlib");
const {
  register,
  buildMark,
  nodeStoreFiles,
  fetchTransport,
  httpTransport,
  safeTokenStore,
  fileSettings,
  removeStaleTemporaries,
  nodeStoreCodec,
  TEMPORARY,
} = require("../codeAnalysis.cjs");

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-code-analysis-"));
const text = (bytes) => Buffer.from(bytes).toString("utf8");
const SECRET = "the-secret-token-1234";

/** A `safeStorage` that seals by a reversible scramble, and says whether it can. */
function fakeSafeStorage({ available = true, backend = "keychain" } = {}) {
  return {
    available,
    isEncryptionAvailable() {
      return this.available;
    },
    getSelectedStorageBackend: () => backend,
    encryptString: (plain) =>
      Buffer.concat([Buffer.from("SEALED:"), Buffer.from(plain, "utf8").reverse()]),
    decryptString(sealed) {
      const body = Buffer.from(sealed);
      if (!body.subarray(0, 7).equals(Buffer.from("SEALED:"))) throw new Error("not sealed");
      return Buffer.from(body.subarray(7)).reverse().toString("utf8");
    },
  };
}

/** A server on 127.0.0.1 answering each request with `handler`, closed by the returned function. */
async function localServer(handler) {
  const sockets = new Set();
  const server = leftovers.server(http.createServer(handler));
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    server,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(resolve);
      }),
  };
}

// MARK: - The disk

test("a write lands whole, makes its folders and leaves nothing beside it", async () => {
  const root = temporary();
  const files = nodeStoreFiles();
  const file = `${root}/store/analyses/ab/manifest.json`;
  await files.write(file, new TextEncoder().encode("first"));
  await files.write(file, new TextEncoder().encode("second, longer"));
  assert.equal(text(await files.read(file)), "second, longer");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["manifest.json"]);
  assert.equal(await files.kind(file), "file");
  assert.equal(await files.kind(`${root}/store/analyses`), "directory");
  assert.equal(await files.kind(`${root}/nothing`), undefined);
  assert.equal(await files.read(`${root}/nothing`), undefined);
  assert.equal(await files.read(`${root}/store`), undefined, "a folder is no file");
  assert.deepEqual(await files.list(`${root}/nothing`), []);
  assert.deepEqual(await files.list(file), [], "a file is no folder");
});

test("a write in progress is never listed, and many at once each land whole", async () => {
  const root = temporary();
  const files = nodeStoreFiles();
  const folder = `${root}/objects/ab`;
  // A file being written is what a crash would leave: never one of the store's names.
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, ".byteripper-write-1-abc"), "half");
  const big = new Uint8Array(1 << 20).fill(7);
  await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      files.write(
        `${folder}/same`,
        big.map(() => index)
      )
    )
  );
  const read = await files.read(`${folder}/same`);
  assert.equal(read.length, big.length);
  assert.ok(
    read.every((byte) => byte === read[0]),
    "one write's bytes, not a mixture"
  );
  assert.deepEqual(await files.list(folder), ["same"]);
});

test("a write is on the disk before its name is", async () => {
  const root = temporary();
  const files = nodeStoreFiles();
  const events = [];
  const open = fs.promises.open;
  const rename = fs.promises.rename;
  fs.promises.open = async (...args) => {
    const handle = await open(...args);
    const sync = handle.sync.bind(handle);
    handle.sync = async () => {
      events.push("sync");
      return sync();
    };
    return handle;
  };
  fs.promises.rename = async (...args) => {
    events.push("rename");
    return rename(...args);
  };
  try {
    await files.write(`${root}/objects/ab`, new TextEncoder().encode("whole"));
  } finally {
    fs.promises.open = open;
    fs.promises.rename = rename;
  }
  assert.deepEqual(events, ["sync", "rename"]);
  assert.equal(text(await files.read(`${root}/objects/ab`)), "whole");
});

test("what a crash left half-written is removed at launch, a write under way is not", async () => {
  const root = temporary();
  const deep = path.join(root, "store-one", "analyses", "ab", "code-v4");
  fs.mkdirSync(deep, { recursive: true });
  const old = path.join(deep, `${TEMPORARY}1-aaaa`);
  const young = path.join(root, "store-one", `${TEMPORARY}2-bbbb`);
  const kept = path.join(deep, "manifest.json");
  for (const file of [old, young, kept]) fs.writeFileSync(file, "x");
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(old, hourAgo, hourAgo);
  fs.utimesSync(kept, hourAgo, hourAgo);
  await removeStaleTemporaries(root);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(young), true, "a write under way stays");
  assert.equal(fs.existsSync(kept), true, "a store's own file stays");
  await removeStaleTemporaries(path.join(root, "nothing"));
});

test("Node's codec deflates, inflates under a limit, and hashes as the store's own", () => {
  const codec = nodeStoreCodec();
  const data = new TextEncoder().encode("the same bytes, ".repeat(100));
  const deflated = codec.deflateRaw(data);
  assert.ok(deflated instanceof Uint8Array);
  assert.deepEqual(Buffer.from(codec.inflateRaw(deflated, data.length)), Buffer.from(data));
  assert.throws(() => codec.inflateRaw(deflated, data.length - 1));
  // A stream deflated another way — the store's own codec writes raw DEFLATE too — reads the same.
  const other = new Uint8Array(
    zlib.deflateRawSync(data, { level: 1, strategy: zlib.constants.Z_FIXED })
  );
  assert.deepEqual(Buffer.from(codec.inflateRaw(other, 1 << 20)), Buffer.from(data));
  assert.equal(
    Buffer.from(codec.sha256(new TextEncoder().encode("abc"))).toString("hex"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );
  if (codec.crc32 !== undefined) {
    assert.equal(codec.crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  }
});

test("a removal takes a folder and all it holds; nothing there is no error", async () => {
  const root = temporary();
  const files = nodeStoreFiles();
  await files.write(`${root}/a/b/c`, new Uint8Array([1]));
  await files.makeDirectory(`${root}/a/d/e`);
  await files.makeDirectory(`${root}/a/d/e`);
  assert.deepEqual((await files.list(`${root}/a`)).sort(), ["b", "d"]);
  await files.remove(`${root}/a`);
  assert.equal(await files.kind(`${root}/a`), undefined);
  await files.remove(`${root}/a`);
});

// MARK: - The way to the server

test("a request carries its method, headers and body, and any answer resolves", async () => {
  let seen;
  const server = await localServer((request, response) => {
    const body = [];
    request.on("data", (chunk) => body.push(chunk));
    request.on("end", () => {
      seen = {
        method: request.method,
        url: request.url,
        authorization: request.headers.authorization,
        body: Buffer.concat(body).toString(),
      };
      response.writeHead(request.url.includes("missing") ? 404 : 200);
      response.end(request.url.includes("missing") ? '{"error":"no such thing"}' : "answer");
    });
  });
  try {
    const transport = fetchTransport();
    const answer = await transport({
      method: "POST",
      url: `${server.url}/cas/v1/objects/parts`,
      headers: { Authorization: "Bearer abc" },
      body: new TextEncoder().encode("asked"),
      timeout: 5,
    });
    assert.equal(answer.status, 200);
    assert.equal(text(await answer.bytes()), "answer");
    assert.deepEqual(seen, {
      method: "POST",
      url: "/cas/v1/objects/parts",
      authorization: "Bearer abc",
      body: "asked",
    });
    const refused = await transport({
      method: "GET",
      url: `${server.url}/cas/v1/missing`,
      headers: {},
      timeout: 5,
    });
    assert.equal(refused.status, 404);
    assert.equal(text(await refused.bytes()), '{"error":"no such thing"}');
  } finally {
    await server.close();
  }
});

test("a stream lives as long as it keeps sending, longer than the idle time", async () => {
  const server = await localServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    let sent = 0;
    const beat = setInterval(() => {
      response.write(`data: beat ${sent}\n\n`);
      sent += 1;
      if (sent === 6) {
        clearInterval(beat);
        response.end();
      }
    }, 150);
  });
  try {
    const answer = await fetchTransport()({
      method: "GET",
      url: `${server.url}/cas/v1/heartbeat`,
      headers: {},
      timeout: 0.4,
    });
    const beats = [];
    for await (const chunk of answer.chunks()) beats.push(text(chunk));
    assert.equal(beats.join(""), [0, 1, 2, 3, 4, 5].map((n) => `data: beat ${n}\n\n`).join(""));
  } finally {
    await server.close();
  }
});

test("silence longer than the idle time gives up, before the head and after it", async () => {
  const server = await localServer((request, response) => {
    if (request.url.endsWith("stalls")) {
      response.writeHead(200);
      response.write("first");
      return; // and nothing more
    }
    // No head at all.
  });
  try {
    const transport = fetchTransport();
    await assert.rejects(
      transport({ method: "GET", url: `${server.url}/silent`, headers: {}, timeout: 0.3 }),
      { name: "TimeoutError" }
    );
    const answer = await transport({
      method: "GET",
      url: `${server.url}/stalls`,
      headers: {},
      timeout: 0.3,
    });
    const chunks = [];
    await assert.rejects(
      (async () => {
        for await (const chunk of answer.chunks()) chunks.push(text(chunk));
      })(),
      { name: "TimeoutError" }
    );
    assert.deepEqual(chunks, ["first"]);
  } finally {
    await server.close();
  }
});

test("the caller's signal cancels a call, waiting or streaming", async () => {
  const server = await localServer((request, response) => {
    if (request.url.endsWith("stream")) {
      response.writeHead(200);
      response.write("first");
    }
  });
  try {
    const transport = fetchTransport();
    const early = new AbortController();
    early.abort(new Error("withdrawn early"));
    await assert.rejects(
      transport({ method: "GET", url: server.url, headers: {}, timeout: 5, signal: early.signal }),
      /withdrawn early/
    );

    const waiting = new AbortController();
    const asked = transport({
      method: "GET",
      url: `${server.url}/waits`,
      headers: {},
      timeout: 5,
      signal: waiting.signal,
    });
    setTimeout(() => waiting.abort(new Error("withdrawn")), 50);
    await assert.rejects(asked, /withdrawn/);

    const streaming = new AbortController();
    const answer = await transport({
      method: "GET",
      url: `${server.url}/stream`,
      headers: {},
      timeout: 5,
      signal: streaming.signal,
    });
    await assert.rejects(
      (async () => {
        for await (const _chunk of answer.chunks()) streaming.abort(new Error("stopped"));
      })(),
      /stopped/
    );
  } finally {
    await server.close();
  }
});

test("an answer larger than the client takes fails, and is not read on", async () => {
  let written = 0;
  const server = await localServer((_request, response) => {
    response.writeHead(200);
    const chunk = Buffer.alloc(1024, 0x61);
    written = 0;
    const send = () => {
      while (written < 64 * 1024) {
        written += chunk.length;
        if (!response.write(chunk)) {
          response.once("drain", send);
          return;
        }
      }
      response.end();
    };
    send();
  });
  try {
    const transport = fetchTransport(globalThis.fetch, { maxBytes: 4096 });
    const answer = await transport({
      method: "GET",
      url: `${server.url}/big`,
      headers: {},
      timeout: 5,
    });
    await assert.rejects(answer.bytes(), {
      name: "AnswerTooLarge",
      message: /larger than 4096 bytes/,
    });
    const small = await fetchTransport(globalThis.fetch, { maxBytes: 64 * 1024 })({
      method: "GET",
      url: `${server.url}/big`,
      headers: {},
      timeout: 5,
    });
    assert.equal((await small.bytes()).length, 64 * 1024, "up to the limit, the answer is whole");
  } finally {
    await server.close();
  }
});

test("the mirror's way follows no redirect, the server's own neither", async () => {
  const strangerSaw = [];
  const stranger = await localServer((request, response) => {
    strangerSaw.push(request.url);
    response.end("{}");
  });
  let strangerConnections = 0;
  stranger.server.on("connection", () => {
    strangerConnections += 1;
  });
  const seen = [];
  const server = await localServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      seen.push({
        method: request.method,
        url: request.url,
        body,
        auth: request.headers.authorization,
      });
      if (request.url === "/own") response.writeHead(307, { location: "/b" });
      else if (request.url === "/port") {
        response.writeHead(307, { location: `${stranger.url}/taken` });
      }
      response.end("moved");
    });
  });
  const ask = (url, method = "GET", body) =>
    fetchTransport()({
      method,
      url: `${server.url}${url}`,
      headers: { Authorization: `Bearer ${SECRET}` },
      body: body === undefined ? undefined : new TextEncoder().encode(body),
      timeout: 5,
    });
  try {
    for (const from of ["/own", "/port"]) {
      const moved = await ask(from, "POST", "secret body");
      assert.equal(moved.status, 307);
    }
    assert.deepEqual(
      seen.map((one) => one.url),
      ["/own", "/port"],
      "asked once each"
    );
    assert.deepEqual(strangerSaw, []);
    assert.equal(strangerConnections, 0, "the stranger is not even connected to");
  } finally {
    await server.close();
    await stranger.close();
  }
});

test("nothing answering throws", async () => {
  const server = await localServer(() => undefined);
  const { url } = server;
  await server.close();
  await assert.rejects(fetchTransport()({ method: "GET", url, headers: {}, timeout: 2 }));
});

// MARK: - The token and the settings

test("the token is kept sealed, never in clear, and only where the system can seal it", async () => {
  const folder = temporary();
  const file = path.join(folder, "Analysis Server", "token.sealed");
  const storage = fakeSafeStorage();
  const store = safeTokenStore(file, storage);
  assert.equal(await store.read(), undefined);
  await store.write(SECRET);
  assert.equal(await store.read(), SECRET);
  assert.ok(!fs.readFileSync(file).includes(Buffer.from(SECRET)), "not in clear");

  storage.available = false;
  assert.equal(store.canKeep(), false);
  assert.equal(await store.read(), undefined);
  await assert.rejects(store.write("another"));
  storage.available = true;
  assert.equal(await store.read(), SECRET, "a refused write leaves the kept token");

  const fixedKey = safeTokenStore(file, fakeSafeStorage({ backend: "basic_text" }));
  assert.equal(fixedKey.canKeep(), false, "Linux's fallback key is no encryption");
  await assert.rejects(fixedKey.write(SECRET));

  // Remove Token… deletes the sealed file; nothing kept is no error.
  await store.remove();
  assert.equal(fs.existsSync(file), false);
  assert.equal(await store.read(), undefined);
  await store.remove();
});

test("the settings are kept between launches", () => {
  const file = path.join(temporary(), "code-analysis.json");
  const first = fileSettings(file);
  assert.equal(first.serverAddress(), "");
  assert.equal(first.storeID(), undefined);
  first.setServerAddress("http://bench:8080");
  assert.equal(first.serverChoice(), undefined);
  first.setServerChoice("byteripper");
  first.setStoreID("store-one", "own");
  first.setStoreID("store-two", "byteripper");
  assert.equal(first.agentTools(), undefined);
  first.setAgentTools({ owner: "a hash", word: "reading" });
  const next = fileSettings(file);
  assert.equal(next.serverAddress(), "http://bench:8080");
  assert.equal(next.serverChoice(), "byteripper");
  assert.equal(next.storeID("own"), "store-one");
  assert.equal(next.storeID("byteripper"), "store-two");
  assert.deepEqual(next.agentTools(), { owner: "a hash", word: "reading" });
  next.setAgentTools(undefined);
  assert.equal(fileSettings(file).agentTools(), undefined);
  assert.equal(fileSettings(file).storeID(), "store-one");
});

test("an earlier build's mode is read past, and goes with the next address", () => {
  const file = path.join(temporary(), "code-analysis.json");
  fs.writeFileSync(file, JSON.stringify({ mode: "off", server: "http://bench:8080", store: "s" }));
  const settings = fileSettings(file);
  assert.equal(settings.serverAddress(), "http://bench:8080");
  assert.equal(settings.storeID(), "s");
  settings.setServerAddress("http://bench:9090");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
    server: "http://bench:9090",
    store: "s",
  });
});

// MARK: - The IPC surface

/** An `ipcMain` with `handle`, an app whose `userData` is a temporary folder, and pages. */
function harness({
  fromApp = () => true,
  storage = fakeSafeStorage(),
  transport,
  ghidraTransport,
  host,
  log = () => undefined,
  sweep,
  before,
  builtInServer = false,
} = {}) {
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, handler) => handlers.set(channel, handler);
  const userData = temporary();
  before?.(userData);
  const app = Object.assign(new EventEmitter(), { getPath: () => userData });
  const sent = [];
  const page = (name) =>
    Object.assign(new EventEmitter(), {
      name,
      isDestroyed: () => false,
      send: (channel, value) => sent.push({ page: name, channel, value }),
    });
  const shell = register(ipc, fromApp, app, {
    safeStorage: storage,
    network: null,
    ...(builtInServer ? {} : { byteRipperServer: null }),
    host,
    log,
    sweep,
    ghidraTransport,
    transport:
      transport ??
      (async () => {
        throw new Error("Could not connect to the server.");
      }),
  });
  return {
    app,
    shell,
    sent,
    userData,
    page,
    ask: (sender, request) => handlers.get("codeAnalysis:request")({ sender }, request),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

// @web-only upstream's app has no test of its default address
test("a new installation offers ByteRipper's server and asks it nothing without a token", async () => {
  const asked = [];
  const { app, page, ask } = harness({
    builtInServer: true,
    transport: async (request) => {
      asked.push(request.url);
      throw new Error("Could not connect to the server.");
    },
  });
  try {
    const settings = await ask(page("one"), { op: "settings" });
    assert.equal(settings.offersByteRipper, true);
    assert.equal(settings.choice, "byteripper");
    await settle();
    assert.deepEqual(asked, []);
  } finally {
    app.emit("will-quit");
  }
});

test("a page asks, connects, and is told the changes; the token never reaches it", async () => {
  const { app, sent, userData, page, ask } = harness();
  const one = page("one");
  const other = page("other");
  try {
    assert.deepEqual(await ask(one, { op: "status" }), {
      state: { kind: "local" },
      doubtful: false,
      serverHasNoHeartbeat: false,
      hasMirror: false,
      agentAccess: { kind: "local" },
    });
    await ask(other, { op: "settings" });
    assert.deepEqual(
      await ask(one, {
        op: "connect",
        serverAddress: "http://127.0.0.1:9",
        token: SECRET,
      }),
      { ok: true }
    );
    await settle();
    // Both pages hear the new settings and the connection's state.
    for (const name of ["one", "other"]) {
      const settings = sent.filter(
        (one) => one.page === name && one.channel === "codeAnalysis:settings"
      );
      assert.deepEqual(settings.at(-1)?.value, {
        serverAddress: "http://127.0.0.1:9",
        choice: "own",
        offersByteRipper: false,
        byteRipperTokenKept: false,
        tokenKept: true,
        tokenAddress: "http://127.0.0.1:9",
        tokenCanBeKept: true,
      });
      const states = sent.filter(
        (one) => one.page === name && one.channel === "codeAnalysis:status"
      );
      assert.equal(states.at(-1)?.value.state.kind, "unreachable");
    }
    assert.deepEqual(await ask(one, { op: "modules" }), []);
    // The index in one answer: the mirror's usable manifests, none yet, as a JSON array.
    assert.equal(Buffer.from(await ask(one, { op: "index" })).toString("utf8"), "[]");
    // Nothing sent or answered holds the token, nor where the shell keeps its files.
    const everything = JSON.stringify([
      sent,
      await ask(one, { op: "settings" }),
      await ask(one, { op: "status" }),
    ]);
    assert.ok(!everything.includes(SECRET));
    assert.ok(!everything.includes(userData));
    // The token is sealed on disk, the address kept beside it.
    const tokenFile = path.join(userData, "Analysis Server", "token.sealed");
    assert.ok(!fs.readFileSync(tokenFile).includes(Buffer.from(SECRET)));
    const kept = JSON.parse(fs.readFileSync(path.join(userData, "code-analysis.json"), "utf8"));
    assert.deepEqual(kept, { server: "http://127.0.0.1:9" });
    await assert.rejects(ask(one, { op: "token" }), /Not a request/);

    // Remove Token… deletes the sealed file and disconnects; the address stays.
    assert.deepEqual(await ask(one, { op: "removeToken" }), { ok: true });
    await settle();
    assert.equal(fs.existsSync(tokenFile), false);
    assert.deepEqual(await ask(other, { op: "settings" }), {
      serverAddress: "http://127.0.0.1:9",
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: false,
      tokenAddress: undefined,
      tokenCanBeKept: true,
    });
    assert.equal((await ask(other, { op: "status" })).state.kind, "local");
    const told = sent.filter(
      (one) => one.page === "other" && one.channel === "codeAnalysis:settings"
    );
    assert.equal(told.at(-1)?.value.tokenKept, false, "every page hears the token go");
  } finally {
    app.emit("will-quit");
  }
});

test("a page hears that the server's catalogue may have changed", async () => {
  const answers = {
    hello: { protocol: 1, store: "s1", epoch: "e1", seq: 0 },
    analyses: { modules: [] },
    registers: [],
  };
  let polls = 0;
  const { app, sent, page, ask } = harness({
    transport: async ({ url, signal }) => {
      const route = url.replace(/^.*\/cas\/v1\//, "").split("?")[0];
      let value = answers[route];
      if (route === "changes") {
        polls += 1;
        if (polls > 1) await new Promise((_, stop) => signal?.addEventListener("abort", stop));
        value = { ...answers.hello, seq: 1, modules: [], resync: false, catalogue: true };
        delete value.protocol;
      }
      const bytes = Buffer.from(JSON.stringify(value ?? { error: "none" }));
      return {
        status: value === undefined ? 404 : 200,
        bytes: async () => new Uint8Array(bytes),
        chunks: async function* () {},
      };
    },
  });
  try {
    await ask(page("one"), {
      op: "connect",
      serverAddress: "http://127.0.0.1:9",
      token: SECRET,
    });
    for (let turn = 0; turn < 50 && polls < 2; turn++) await settle();
    const told = sent.filter((one) => one.channel === "codeAnalysis:catalogue");
    assert.deepEqual(told, [{ page: "one", channel: "codeAnalysis:catalogue", value: undefined }]);
  } finally {
    app.emit("will-quit");
  }
});

test("without the system's encryption the token is refused, and the page is told why", async () => {
  const { app, userData, page, ask } = harness({ storage: fakeSafeStorage({ available: false }) });
  try {
    const answer = await ask(page("one"), {
      op: "connect",
      serverAddress: "http://127.0.0.1:9",
      token: SECRET,
    });
    assert.equal(answer.ok, false);
    assert.equal(answer.refusal, "tokenNotKept");
    assert.equal(answer.message, "The system offers no encryption to keep the token with.");
    assert.deepEqual(await ask(page("one"), { op: "settings" }), {
      serverAddress: "",
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: false,
      tokenAddress: undefined,
      tokenCanBeKept: false,
    });
    assert.equal(fs.existsSync(path.join(userData, "Analysis Server")), false);
  } finally {
    app.emit("will-quit");
  }
});

test("a page that is not the app's is refused before anything is read", async () => {
  const { app, sent, page, ask } = harness({ fromApp: () => false });
  try {
    await assert.rejects(ask(page("stranger"), { op: "status" }), /Not the app's page/);
    await assert.rejects(ask(page("stranger"), { op: "removeToken" }), /Not the app's page/);
    assert.deepEqual(sent, []);
  } finally {
    app.emit("will-quit");
  }
});

test("no failure a page is told names a folder of the disk", async () => {
  const logged = [];
  const built = require("../agent/code-analysis-host.cjs");
  let failing = false;
  let userDataSeen;
  const host = {
    ...built,
    codeAnalysisShell: (options) => {
      const shell = built.codeAnalysisShell(options);
      return {
        ...shell,
        request: async (request) => {
          if (failing) throw new Error(`EACCES: permission denied, open '${userDataSeen}/x'`);
          return shell.request(request);
        },
      };
    },
  };
  const { app, userData, page, ask } = harness({ host, log: (line) => logged.push(line) });
  userDataSeen = userData;
  try {
    // The token's folder cannot be made: the token is refused without its path.
    fs.writeFileSync(path.join(userData, "Analysis Server"), "a file where the folder goes");
    const answer = await ask(page("one"), {
      op: "connect",
      serverAddress: "http://127.0.0.1:9",
      token: SECRET,
    });
    assert.equal(answer.ok, false);
    assert.ok(!answer.message.includes(userData), answer.message);
    // A question that fails for a reason of the disk is refused in general words.
    failing = true;
    const refused = await ask(page("one"), { op: "status" }).catch((error) => error);
    assert.ok(refused instanceof Error);
    assert.ok(!refused.message.includes(userData), refused.message);
    assert.match(refused.message, /could not be read or written/);
    // The whole text is in the log.
    assert.ok(logged.some((line) => line.includes(userData)));
  } finally {
    app.emit("will-quit");
  }
});

test("the client is told which build writes its mirrors, by the content of its code", () => {
  const file = path.join(temporary(), "client.cjs");
  fs.writeFileSync(file, "one");
  const one = buildMark(file);
  fs.utimesSync(file, 1, 1);
  assert.equal(buildMark(file), one);
  fs.writeFileSync(file, "two");
  assert.notEqual(buildMark(file), one);
  assert.equal(buildMark(path.join(path.dirname(file), "none.cjs")), undefined);
  assert.match(buildMark(), /^[0-9a-f]{64}$/);
});

test("the kept address and token are applied at once, whatever the sweep of half-written files takes", async () => {
  let swept = false;
  const storage = fakeSafeStorage();
  const { app, shell } = harness({
    storage,
    before: (userData) => {
      fs.writeFileSync(
        path.join(userData, "code-analysis.json"),
        JSON.stringify({ server: "http://127.0.0.1:9" })
      );
      fs.mkdirSync(path.join(userData, "Analysis Server"));
      fs.writeFileSync(
        path.join(userData, "Analysis Server", "token.sealed"),
        storage.encryptString(SECRET)
      );
    },
    // A sweep that never ends: a mirror of very many folders.
    sweep: () =>
      new Promise(() => {
        swept = true;
      }),
  });
  try {
    // Until it is connected to, however busy the machine is.
    for (let i = 0; i < 100 && shell.status().state.kind === "local"; i++) await settle();
    assert.equal(swept, true);
    assert.notEqual(shell.status().state.kind, "local", "the server was connected to");
  } finally {
    app.emit("will-quit");
  }
});

// MARK: - The server's Ghidra (stage 10e)

const CANARY = "canary-token-5c1e9a7d";
const hex = (seed) => require("node:crypto").createHash("sha256").update(seed).digest("hex");

test("the server's Ghidra is asked with the token in its header alone; nothing else ever holds it", async () => {
  const strangerSaw = [];
  const stranger = await localServer((request, response) => {
    strangerSaw.push({ url: request.url, authorization: request.headers.authorization });
    response.end("{}");
  });
  const live = hex("live");
  const moved = hex("moved");
  const lacking = hex("lacking");
  const hanging = hex("hanging");
  const seen = [];
  const closed = [];
  const server = await localServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body });
      const at = request.url;
      if (at === `/ghidra/v1/live/${live}`) {
        response.setHeader("content-type", "application/json");
        response.end('{"live":true,"unpublished_writes":true}');
      } else if (at === `/ghidra/v1/live/${moved}`) {
        response.writeHead(307, { location: `${stranger.url}/ghidra/v1/live/${moved}` });
        response.end();
      } else if (at === `/ghidra/v1/modules/${moved}/lease`) {
        response.writeHead(302, { location: `${stranger.url}/ghidra/v1/modules/${moved}/lease` });
        response.end();
      } else if (at === `/ghidra/v1/live/${lacking}`) {
        response.writeHead(403, { "content-type": "application/json" });
        response.end('{"error":"the token lacks ghidra.use","rights":["ghidra.use"]}');
      } else if (at === `/ghidra/v1/live/${hanging}`) {
        response.on("close", () => closed.push(at));
      } else if (at.endsWith("/lease")) {
        // The connection breaks after the server took the call: its outcome is not known.
        request.socket.destroy();
      } else {
        response.writeHead(404, { "content-type": "application/json" });
        response.end('{"error":"no such route"}');
      }
    });
  });
  const logged = [];
  const { app, shell, sent, page, ask } = harness({
    transport: fetchTransport(),
    ghidraTransport: httpTransport(),
    log: (line) => logged.push(line),
  });
  const told = [];
  const asked = (sender, request) =>
    ask(sender, request).then(
      (value) => {
        told.push(value);
        return value;
      },
      (error) => {
        told.push(error.message);
        throw error;
      }
    );
  const one = page("one");
  try {
    assert.deepEqual(
      await asked(one, { op: "connect", serverAddress: server.url, token: CANARY }),
      { ok: true }
    );
    await settle();
    assert.equal(await asked(one, { op: "ghidraLive", module: live }), true);
    // The token went to the server's own origin, in the header and nowhere else.
    const liveRequest = seen.find((one) => one.url === `/ghidra/v1/live/${live}`);
    assert.equal(liveRequest.headers.authorization, `Bearer ${CANARY}`);
    for (const each of seen) {
      assert.ok(!each.url.includes(CANARY));
      assert.ok(!each.body.includes(CANARY));
    }
    // No redirect is followed, a read's or a write's.
    const redirects = /the server redirects to another address, and the token is not sent there/;
    await assert.rejects(asked(one, { op: "ghidraLive", module: moved }), redirects);
    await assert.rejects(shell.ghidra.takeModule({ hex: moved }), (error) => {
      told.push(error.message);
      assert.match(error.message, redirects);
      return true;
    });
    assert.deepEqual(strangerSaw, []);
    assert.equal(seen.filter((one) => one.url.endsWith(`${moved}/lease`)).length, 1);
    // A refusal is the server's words.
    await assert.rejects(asked(one, { op: "ghidraLive", module: lacking }), /lacks ghidra\.use/);
    // A window that closes ends its question that waits.
    const closing = page("closing");
    const waiting = asked(closing, { op: "ghidraLive", module: hanging, call: "c1" });
    for (let turn = 0; turn < 100 && !seen.some((one) => one.url.endsWith(hanging)); turn++) {
      await settle();
    }
    closing.emit("destroyed");
    await assert.rejects(waiting);
    for (let turn = 0; turn < 100 && closed.length === 0; turn++) await settle();
    assert.deepEqual(closed, [`/ghidra/v1/live/${hanging}`]);
    // A call that changes something is sent once, and says its outcome is not known.
    await assert.rejects(shell.ghidra.takeModule({ hex: hanging }), (error) => {
      told.push(error.message);
      assert.match(error.message, /is not known/);
      return true;
    });
    assert.equal(seen.filter((one) => one.url.endsWith(`${hanging}/lease`)).length, 1);

    // An address with a user and a password, which fetch never sends to, is refused.
    const port = new URL(server.url).port;
    for (const serverAddress of [
      `http://ann:pw-77@127.0.0.1:${port}`,
      `http://ann:pw-77/w@127.0.0.1:${port}`,
    ]) {
      assert.deepEqual(await asked(one, { op: "connect", serverAddress }), {
        ok: false,
        refusal: "address",
        message: "The server's address is not of the form http://host:port.",
      });
    }
    await asked(one, { op: "status" });

    const everything = JSON.stringify([
      told,
      logged,
      sent.filter((one) => one.channel !== "codeAnalysis:settings"),
    ]);
    assert.ok(
      !everything.includes(CANARY),
      "the token is in no answer, refusal, message or log line"
    );
    assert.ok(!everything.includes("ann:pw-77"), everything);
    assert.ok(!everything.includes(os.hostname()), "the machine's name is in none either");
    assert.ok(!JSON.stringify(sent).includes(CANARY));
    // The machine's name goes to no server in this step.
    assert.ok(!JSON.stringify(seen).includes(os.hostname()));
  } finally {
    app.emit("will-quit");
    await server.close();
    await stranger.close();
  }
});

test("a token kept that no header can carry is worded nowhere, by fetch or by http", async () => {
  const ODD = "CANARY-TOKEN\nX";
  // Kept with the address it was given for (G151), a control character in it.
  const KEPT = "CANARY-TOKEN\u0007X";
  const server = await localServer((_request, response) => {
    response.writeHead(404);
    response.end();
  });
  const logged = [];
  const { app, sent, page, ask, shell } = harness({
    transport: fetchTransport(),
    ghidraTransport: httpTransport(),
    log: (line) => logged.push(line),
    before: (userData) => {
      fs.mkdirSync(path.join(userData, "Analysis Server"), { recursive: true });
      fs.writeFileSync(
        path.join(userData, "Analysis Server", "token.sealed"),
        fakeSafeStorage().encryptString(`${server.url}\n${KEPT}`)
      );
      fs.writeFileSync(
        path.join(userData, "code-analysis.json"),
        JSON.stringify({ server: server.url })
      );
    },
  });
  const one = page("one");
  const told = [];
  try {
    for (let turn = 0; turn < 100 && shell.status().state.kind !== "unreachable"; turn++) {
      await settle();
    }
    told.push(await ask(one, { op: "status" }));
    await ask(one, { op: "ghidraLive", module: hex("live") }).then(
      (value) => told.push(value),
      (error) => told.push(error.message)
    );
    await shell.ghidra.takeModule({ hex: hex("live") }).catch((error) => told.push(error.message));
    // A token no header can carry is refused when it is entered.
    told.push(await ask(one, { op: "connect", serverAddress: server.url, token: ODD }));
    assert.deepEqual(told.at(-1), {
      ok: false,
      refusal: "token",
      message: "The token holds characters a request cannot carry.",
    });
    const everything = JSON.stringify([told, logged, sent]);
    assert.equal(shell.status().state.kind, "unreachable");
    assert.ok(!everything.includes("CANARY-TOKEN"), everything);
    assert.match(JSON.stringify(told), /was not sent: nothing on the server changed/);
  } finally {
    app.emit("will-quit");
    await server.close();
  }
});

test("both ways tell when a busy server says to come back, and the mirror's tells a list's tag", async () => {
  const server = await localServer((request, response) => {
    if (request.headers["if-none-match"] === '"t1"') {
      response.writeHead(304, { etag: '"t1"' });
      response.end();
      return;
    }
    response.writeHead(503, { "retry-after": "7", etag: '"t1"' });
    response.end("busy");
  });
  try {
    const asked = { method: "GET", url: `${server.url}/cas/v1/library`, headers: {}, timeout: 5 };
    for (const transport of [fetchTransport(), httpTransport()]) {
      const busy = await transport(asked);
      assert.equal(busy.retryAfter, "7");
      assert.equal(text(await busy.bytes()), "busy");
    }
    const held = await fetchTransport()({ ...asked, headers: { "If-None-Match": '"t1"' } });
    assert.equal(held.status, 304);
    assert.equal(held.etag, '"t1"');
    assert.equal((await held.bytes()).length, 0);
  } finally {
    await server.close();
  }
});

test("the Ghidra role's way follows no redirect, has no time limit but its idle one, and bounds an answer", async () => {
  const strangerSaw = [];
  const stranger = await localServer((request, response) => {
    strangerSaw.push(request.url);
    response.end("{}");
  });
  const server = await localServer((request, response) => {
    if (request.url === "/moved") {
      response.writeHead(301, { location: `${stranger.url}/taken` });
      response.end("moved");
    } else if (request.url === "/slow") {
      // Headers after 0.6 s, the body after 0.6 s more: longer than the 1 s idle time in all.
      setTimeout(() => {
        response.writeHead(200);
        response.write("a");
        setTimeout(() => response.end("b"), 600);
      }, 600);
    } else if (request.url === "/silent") {
      // Nothing for longer than the idle time.
    } else if (request.url === "/cut") {
      response.writeHead(403, { "content-length": "100" });
      response.write('{"error":');
      setTimeout(() => response.socket.destroy(), 20);
    } else {
      response.end("x".repeat(100));
    }
  });
  const recorded = [];
  const request = http.request;
  http.request = (...given) => {
    recorded.push(given[1]);
    return request(...given);
  };
  try {
    const transport = httpTransport();
    const ask = (at, extra = {}) =>
      transport({ method: "POST", url: `${server.url}${at}`, headers: {}, timeout: 1, ...extra });
    const moved = await ask("/moved", { body: new TextEncoder().encode("{}") });
    assert.equal(moved.status, 301);
    assert.deepEqual(await moved.bytes(), new Uint8Array());
    assert.deepEqual(strangerSaw, []);
    assert.equal(text(await (await ask("/slow")).bytes()), "ab");
    await assert.rejects(ask("/silent"), { name: "TimeoutError" });
    const cut = await ask("/cut");
    assert.equal(cut.status, 403);
    await assert.rejects(cut.bytes());
    await assert.rejects((await ask("/big", { maxBytes: 10 })).bytes(), {
      name: "AnswerTooLarge",
      message: /larger than 10 bytes/,
    });
    assert.equal((await (await ask("/big")).bytes()).length, 100);
    await assert.rejects(
      (
        await fetchTransport()({
          method: "GET",
          url: `${server.url}/big`,
          headers: {},
          timeout: 1,
          maxBytes: 10,
        })
      ).bytes(),
      { name: "AnswerTooLarge" }
    );
    // Only the method and the headers: no time-out of its own, no agent, no certificate rule
    // other than the default one.
    for (const options of recorded)
      assert.deepEqual(Object.keys(options).sort(), ["headers", "method"]);
    // A header no request can carry, and a connection never made: nothing was sent.
    await assert.rejects(
      ask("/big", { headers: { Authorization: "Bearer CANARY-TOKEN\nX" } }),
      (error) => error.notSent === true && !String(error.message).includes("CANARY")
    );
    const gone = await localServer(() => undefined);
    await gone.close();
    await assert.rejects(
      transport({ method: "POST", url: `${gone.url}/x`, headers: {}, timeout: 2 }),
      (error) => error.notSent === true && error.code === "ECONNREFUSED"
    );
    await assert.rejects(
      transport({ method: "GET", url: "http://ann:pw@127.0.0.1:9/x", headers: {}, timeout: 2 }),
      (error) => error.notSent === true && !error.message.includes("pw")
    );
  } finally {
    http.request = request;
    await server.close();
    await stranger.close();
  }
});

test("a cancel shared by a call still connecting and one sent marks only the first as not sent", async () => {
  // A listener that takes the connection and says nothing: an https call to it never finishes
  // its handshake, so it is still connecting.
  const sockets = new Set();
  const silent = leftovers.server(
    require("node:net").createServer((socket) => sockets.add(socket))
  );
  await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const heard = [];
  const server = await localServer((request) => heard.push(request.url));
  try {
    const transport = httpTransport();
    const controller = new AbortController();
    const reason = new Error("withdrawn by its caller");
    const connecting = transport({
      method: "POST",
      url: `https://127.0.0.1:${silent.address().port}/ghidra/v1/modules/x/lease`,
      headers: {},
      body: new Uint8Array(),
      timeout: 5,
      signal: controller.signal,
    }).catch((error) => error);
    const sent = transport({
      method: "POST",
      url: `${server.url}/ghidra/v1/modules/x/lease`,
      headers: {},
      body: new Uint8Array(),
      timeout: 5,
      signal: controller.signal,
    }).catch((error) => error);
    for (let turn = 0; turn < 100 && (heard.length === 0 || sockets.size === 0); turn++) {
      await settle();
    }
    controller.abort(reason);
    const [first, second] = await Promise.all([connecting, sent]);
    assert.equal(first.notSent, true);
    assert.equal(first.cause, reason);
    assert.equal(second, reason);
    assert.equal(reason.notSent, undefined, "the caller's reason is not changed");
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => silent.close(resolve));
    await server.close();
  }
});

test("a server that redirects the mirror to another origin is refused in Settings' words; the stranger hears nothing", async () => {
  let strangerConnections = 0;
  const stranger = await localServer((_request, response) => response.end("{}"));
  stranger.server.on("connection", () => {
    strangerConnections += 1;
  });
  const server = await localServer((request, response) => {
    response.writeHead(307, { location: `http://ann:pw@127.0.0.1:${stranger.port}${request.url}` });
    response.end();
  });
  const { app, page, ask, shell } = harness({ transport: fetchTransport() });
  const one = page("one");
  try {
    await ask(one, { op: "connect", serverAddress: server.url, token: SECRET });
    for (let turn = 0; turn < 100 && shell.status().state.kind !== "refused"; turn++)
      await settle();
    const { state } = await ask(one, { op: "status" });
    assert.equal(state.kind, "refused");
    assert.equal(
      state.reason,
      "The server redirects to another address, and the token is not sent there. Enter the server's own address."
    );
    assert.equal(strangerConnections, 0);
  } finally {
    app.emit("will-quit");
    await server.close();
    await stranger.close();
  }
});
