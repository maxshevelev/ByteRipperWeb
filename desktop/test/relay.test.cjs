// What the relay promises a client, and the reason the promise is worth a test: **it outlives the
// app it talks to** (upstream's `ByteRipperTests/AgentRelayTests.swift`, 5efe8b1f, d2461188,
// eb35f9ef). A client starts the relay once and keeps it for the whole conversation, and the app
// may be quit and opened again in the middle of one. So: the process stays, it answers with the
// reason while there is no app, it attaches to an app that appears, and it attaches again after
// that app goes and comes back. Driven against a stand-in app over an endpoint of the test's own.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const leftovers = require("./leftovers.cjs");
const { NOT_STARTED_MESSAGE } = require("../agent-endpoint.cjs");
const { leadingID, lineReader, runsFromTemporaryFolder } = require("../relay.cjs");

const RELAY = path.join(__dirname, "..", "relay.cjs");

const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), "byteripper-relay-"));
const addressIn = (folder) =>
  process.platform === "win32"
    ? `\\\\.\\pipe\\ByteRipper-test-${path.basename(folder)}`
    : path.join(folder, "agent.sock");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for something the relay brings about, and says what did not happen when it does not. */
async function waitUntil(why, condition, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (!condition() && Date.now() < deadline) await sleep(20);
  assert.ok(condition(), why);
}

/** The relay, run as a client runs it, with the client's side of its stdin and stdout. */
function startRelay(where, environment = {}) {
  const relay = leftovers.child(
    spawn(process.execPath, [RELAY], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        BYTERIPPER_AGENT_SOCKET: where,
        // Never the launch switch unless a test asks: the relay must not open an app.
        BYTERIPPER_LAUNCH: "0",
        ...environment,
      },
      stdio: ["pipe", "pipe", "ignore"],
    })
  );
  relay.stdin.on("error", () => undefined);
  let exited = false;
  relay.once("exit", () => {
    exited = true;
  });
  const lines = [];
  let held = "";
  relay.stdout.setEncoding("utf8");
  relay.stdout.on("data", (chunk) => {
    held += chunk;
    let newline = held.indexOf("\n");
    while (newline >= 0) {
      // A line that is not JSON is kept as one, for the test to say so, not thrown here.
      const text = held.slice(0, newline);
      try {
        lines.push(JSON.parse(text));
      } catch {
        lines.push({ notJSON: text });
      }
      held = held.slice(newline + 1);
      newline = held.indexOf("\n");
    }
  });
  return {
    send: (id) =>
      relay.stdin.write(
        `{"jsonrpc":"2.0","id":${id},"method":"tools/call","params":{"name":"documents"}}\n`
      ),
    write: (line) => relay.stdin.write(`${line}\n`),
    /** Bytes as they are, a newline or none. */
    writeRaw: (text) => relay.stdin.write(text),
    /**
     * The next answer the relay writes — or, with `notifications`, the next line of any kind — or
     * undefined when it writes none in time. The relay's `list_changed` when an app comes is passed
     * over otherwise.
     */
    async answer(timeout = 10_000, notifications = false) {
      const wanted = () => {
        while (lines.length > 0 && !notifications && lines[0].method !== undefined) lines.shift();
        return lines.length > 0;
      };
      await waitUntil("the relay answers", wanted, timeout).catch(() => undefined);
      return lines.shift();
    },
    get isRunning() {
      return !exited;
    },
    async stop() {
      relay.stdin.end();
      await leftovers.exited(relay);
    },
  };
}

const reason = (answer) => answer?.error?.message;

/**
 * A stand-in for the app: it listens where the app would, collects what arrives, answers when
 * told to, and can quit — which closes the connection the relay is attached to, as the app's exit
 * closes its own. It stops listening before it hangs up, as `agent.cjs`'s `stop()` does, and
 * closes at once a connection taken after it quit (eb35f9ef).
 */
async function fakeApp(where) {
  let connection;
  let received = "";
  let hasQuit = false;
  const server = leftovers.server(
    net.createServer((socket) => {
      if (hasQuit) {
        socket.destroy();
        return;
      }
      connection = socket;
      socket.setEncoding("utf8");
      socket.on("data", (chunk) => {
        received += chunk;
      });
      socket.on("error", () => undefined);
    })
  );
  await new Promise((resolve) => server.listen(where, resolve));
  return {
    get isConnected() {
      return connection !== undefined;
    },
    get received() {
      return received;
    },
    answer: (text) => connection?.write(text),
    async quit() {
      hasQuit = true;
      await new Promise((resolve) => {
        server.close(resolve);
        connection?.destroy();
      });
      connection = undefined;
    },
  };
}

// @upstream ByteRipperTests/AgentRelayTests.swift#AgentRelayTests.testWithNoAppEveryRequestIsAnsweredWithTheReason
test("with no app every request is answered with the reason, and the relay stays", async () => {
  const folder = temporary();
  const relay = startRelay(addressIn(folder));
  try {
    relay.send(1);
    assert.equal(reason(await relay.answer()), NOT_STARTED_MESSAGE);
    relay.send(2);
    assert.equal(reason(await relay.answer()), NOT_STARTED_MESSAGE);
    assert.equal(relay.isRunning, true, "the relay stays for the client");
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// @upstream ByteRipperTests/AgentRelayTests.swift#AgentRelayTests.testTheRelayAttachesToAnAppThatComesAndGoes
test("the relay attaches to an app that comes and goes", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const relay = startRelay(where);
  try {
    relay.send(1);
    assert.equal(reason(await relay.answer()), NOT_STARTED_MESSAGE);

    const app = await fakeApp(where);
    await waitUntil("the relay attaches to the app that appeared", () => app.isConnected);
    relay.send(2);
    await waitUntil("the request reached the app the relay attached to", () =>
      app.received.includes('"id":2')
    );
    app.answer('{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n');
    assert.deepEqual(
      (await relay.answer())?.result,
      { tools: [] },
      "the app's answer reached the client"
    );

    // The app quits, and the client is told — not left waiting.
    await app.quit();
    let told;
    const gone = Date.now() + 10_000;
    while (told !== NOT_STARTED_MESSAGE && Date.now() < gone) {
      relay.send(3);
      told = reason(await relay.answer(2_000));
    }
    assert.equal(
      told,
      NOT_STARTED_MESSAGE,
      "with the app gone the client is told, not left waiting"
    );
    assert.equal(relay.isRunning, true, "the relay is still the client's server");

    // It comes back, and so does the conversation.
    const again = await fakeApp(where);
    await waitUntil("the relay attaches to the app that came back", () => again.isConnected);
    relay.send(4);
    await waitUntil("and the request reaches it", () => again.received.includes('"id":4'));
    await again.quit();
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// @upstream ByteRipperTests/AgentRelayTests.swift#AgentRelayTests.testARequestInFlightWhenTheAppQuitsIsAnswered
// @upstream-differs a tool call the app took is told it may have been carried out (`relay.cjs`,
// CLOSED_DURING_CALL_MESSAGE), where upstream answers it as one that never reached the app
test("a request in flight when the app quits is answered with the reason", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const app = await fakeApp(where);
  const relay = startRelay(where);
  try {
    await waitUntil("the relay attaches to the app", () => app.isConnected);
    relay.send(7);
    relay.write('{"jsonrpc":"2.0","id":8,"method":"tools/list"}');
    await waitUntil("the requests reached the app", () => app.received.includes('"id":8'));

    await app.quit();
    const answers = [await relay.answer(), await relay.answer()].sort((a, b) => a.id - b.id);
    assert.deepEqual(
      answers.map((one) => one?.id),
      [7, 8],
      "the requests the app took are the ones answered"
    );
    assert.equal(
      reason(answers[0]),
      "ByteRipper closed before it answered this call. Whether the call was carried out is not " +
        "known: read the state it would have changed before calling it again.",
      "a tool call may have been carried out, and is not to be sent again blind"
    );
    assert.equal(reason(answers[1]), NOT_STARTED_MESSAGE, "a list was carried out by nobody");
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// A tool call sent as the app goes is handed to it or not, as the two happen to meet: handed, it
// may have been carried out; not handed, the app is not running. It is answered one way or the
// other, and never left unanswered.
test("a tool call sent as the app quits is answered as handed over or as not sent", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const app = await fakeApp(where);
  const relay = startRelay(where);
  try {
    await waitUntil("the relay attaches to the app", () => app.isConnected);
    relay.send(9);
    await app.quit();
    const answer = await relay.answer();
    assert.equal(answer?.id, 9);
    const said = reason(answer) ?? "";
    assert.ok(
      said.startsWith("ByteRipper closed before it answered this call.") ||
        said === NOT_STARTED_MESSAGE,
      said
    );
    assert.equal(relay.isRunning, true, "the relay stays for the app to come back");
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

/** An "app" that records each start in a file, for a relay told to start it (`BYTERIPPER_APP`). */
function recordingLauncher(folder) {
  const record = path.join(folder, "launches");
  const launcher = path.join(folder, "launch-app");
  fs.writeFileSync(launcher, `#!/bin/sh\necho launched >> "${record}"\n`, { mode: 0o755 });
  return {
    launcher,
    get launches() {
      return fs.existsSync(record)
        ? fs.readFileSync(record, "utf8").split("\n").filter(Boolean).length
        : 0;
    },
  };
}

// 5efe8b1f: "The app is still launched at most once, on the relay's first look". The first look
// starts the app, and the relay attaches when it comes up.
test("the relay's first look starts the app, and the relay attaches when it comes up", {
  skip: process.platform === "win32" && "a shell script stands in for the app",
}, async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const started = recordingLauncher(folder);
  const relay = startRelay(where, { BYTERIPPER_LAUNCH: "1", BYTERIPPER_APP: started.launcher });
  let app;
  try {
    await waitUntil("the relay starts the app", () => started.launches === 1);
    app = await fakeApp(where);
    await waitUntil("the relay attaches to the app it started", () => app.isConnected);
    relay.send(1);
    await waitUntil("the request reaches it", () => app.received.includes('"id":1'));
    assert.equal(started.launches, 1);
  } finally {
    await app?.quit();
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// @upstream-differs upstream's relay sets `hasLaunched` only when it starts the app, so one whose
// first look found the app open starts it again once the person quits it; the first look is the
// only one here, whatever it found.
test("an app the person quits is not started again by the relay", {
  skip: process.platform === "win32" && "a shell script stands in for the app",
}, async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const started = recordingLauncher(folder);
  const app = await fakeApp(where);
  const relay = startRelay(where, { BYTERIPPER_LAUNCH: "1", BYTERIPPER_APP: started.launcher });
  try {
    await waitUntil("the relay attaches to the open app", () => app.isConnected);
    await app.quit();
    // A request that is no tool call is answered with the reason whether the relay sent it on
    // before it heard the app go or not: once it is answered, the relay has heard.
    relay.write('{"jsonrpc":"2.0","id":50,"method":"ping"}');
    assert.equal((await relay.answer())?.id, 50);
    relay.send(1);
    assert.equal(reason(await relay.answer())?.includes("not running"), true);
    await sleep(1_000);
    assert.equal(started.launches, 0, "the person quit it; the relay does not open it again");
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// The portable `.exe` unpacks the app into the temporary folder and removes it when the app quits;
// a relay running from there ends with the app instead of holding the folder open.
test("a relay running from the temporary folder is known as one", () => {
  const temp = os.tmpdir();
  assert.equal(runsFromTemporaryFolder(path.join(temp, "2kq9x", "ByteRipper.exe"), temp), true);
  assert.equal(
    runsFromTemporaryFolder(path.join(temp, "ByteRipper.exe"), path.join(temp, "x")),
    false
  );
  assert.equal(runsFromTemporaryFolder(process.execPath, path.join(temp, "elsewhere")), false);
});

test("a relay running from the temporary folder ends with the app", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const app = await fakeApp(where);
  // The relay's runtime seen as a portable build's: its folder inside the temporary folder.
  const above = path.dirname(path.dirname(process.execPath));
  const relay = startRelay(where, { TMPDIR: above, TEMP: above, TMP: above });
  try {
    await waitUntil("the relay attaches to the app", () => app.isConnected);
    await app.quit();
    await waitUntil("the relay ends with the app", () => !relay.isRunning);
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a relay running from the temporary folder that finds no app answers with the reason and ends", async () => {
  const folder = temporary();
  const above = path.dirname(path.dirname(process.execPath));
  const relay = startRelay(addressIn(folder), { TMPDIR: above, TEMP: above, TMP: above });
  try {
    relay.send(1);
    assert.equal(reason(await relay.answer()), NOT_STARTED_MESSAGE);
    await waitUntil("the relay ends instead of waiting for an app", () => !relay.isRunning);
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// No app: the relay opens the session itself, with no tools, rather than answer the handshake with
// an error a client would never come back from; when the app comes, the client is told its list
// changed.
// @upstream ByteRipperTests/AgentRelayTests.swift#AgentRelayTests.testWithNoAppTheRelayOpensTheSessionAndSaysWhenTheAppComes
test("with no app the relay opens the session, and says when the app comes", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const relay = startRelay(where);
  try {
    relay.write(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
    );
    const opened = await relay.answer();
    assert.equal(opened?.result?.capabilities?.tools?.listChanged, true, JSON.stringify(opened));
    relay.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}');
    assert.deepEqual((await relay.answer())?.result?.tools, []);
    // The review kit's lists too, empty while the app is away (web: upstream's test asks the
    // tools list alone, its relay standing in for all three).
    assert.equal(opened?.result?.capabilities?.prompts?.listChanged, true);
    relay.write('{"jsonrpc":"2.0","id":3,"method":"prompts/list"}');
    assert.deepEqual((await relay.answer())?.result?.prompts, []);
    relay.write('{"jsonrpc":"2.0","id":4,"method":"resources/list"}');
    assert.deepEqual((await relay.answer())?.result?.resources, []);

    const app = await fakeApp(where);
    await waitUntil("the relay attaches to the app that appeared", () => app.isConnected);
    assert.equal(
      (await relay.answer(10_000, true))?.method,
      "notifications/tools/list_changed",
      "the client is told to ask for its lists again"
    );
    assert.equal((await relay.answer(10_000, true))?.method, "notifications/prompts/list_changed");
    assert.equal(
      (await relay.answer(10_000, true))?.method,
      "notifications/resources/list_changed"
    );
    await app.quit();
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// @upstream ByteRipperTests/AgentRelayTests.swift#AgentRelayTests.testAnAnswerCutOffByTheAppsEndIsAnsweredWhole
// @upstream-differs the call is a tool call, told it may have been carried out
// (CLOSED_DURING_CALL_MESSAGE), where upstream's answers it as the app's being away; and a 49 KB
// answer cut off, the size the fault was found at
test("an answer cut off by the app's end is answered whole", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const app = await fakeApp(where);
  const relay = startRelay(where);
  try {
    await waitUntil("the relay attaches to the app", () => app.isConnected);
    relay.send(8);
    await waitUntil("the request reached the app", () => app.received.includes('"id":8'));
    app.answer(`{"jsonrpc":"2.0","id":8,"result":{"text":"${"a".repeat(49_000)}`);
    await sleep(300);
    await app.quit();
    const answer = await relay.answer();
    assert.equal(answer?.notJSON, undefined, "no half line reaches the client");
    assert.equal(answer?.id, 8);
    assert.equal(
      reason(answer),
      "ByteRipper closed before it answered this call. Whether the call was carried out is not " +
        "known: read the state it would have changed before calling it again."
    );
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// An answer that comes in pieces goes on as the one line it is, its bytes as the app wrote them,
// a character of two bytes split between two pieces among them.
test("an answer in pieces reaches the client whole, its bytes as they were", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const app = await fakeApp(where);
  const relay = startRelay(where);
  try {
    await waitUntil("the relay attaches to the app", () => app.isConnected);
    relay.send(9);
    await waitUntil("the request reached the app", () => app.received.includes('"id":9'));
    const text = `${"b".repeat(100_000)}é${"c".repeat(100_000)}`;
    const bytes = Buffer.from(`{"jsonrpc":"2.0","id":9,"result":{"text":"${text}"}}\n`);
    const split = bytes.indexOf(Buffer.from("é")) + 1;
    app.answer(bytes.subarray(0, split));
    await sleep(100);
    app.answer(bytes.subarray(split));
    const answer = await relay.answer();
    assert.equal(answer?.id, 9);
    assert.equal(answer?.result?.text, text);
    await app.quit();
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// An answer over the bound is dropped, as upstream's relay drops it (1d24671e), and the call it
// answered is told so rather than left waiting.
// @web-only upstream's call waits until the app goes (DROPPED_ANSWER_MESSAGE)
test("an answer over the bound is dropped, and its call answered in the relay's words", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const app = await fakeApp(where);
  const relay = startRelay(where);
  try {
    await waitUntil("the relay attaches to the app", () => app.isConnected);
    relay.send(13);
    await waitUntil("the request reached the app", () => app.received.includes('"id":13'));
    const head = Buffer.from('{"jsonrpc":"2.0","id":13,"result":{"text":"');
    const body = Buffer.alloc((256 << 20) + 1, 0x61);
    app.answer(head);
    app.answer(body);
    app.answer('"}}\n');
    relay.send(14);
    await waitUntil("the next request reached the app", () => app.received.includes('"id":14'));
    app.answer('{"jsonrpc":"2.0","id":14,"result":{}}\n');
    const told = await relay.answer(60_000);
    assert.equal(told?.id, 13);
    assert.match(reason(told) ?? "", /longer than 256 MiB/u);
    const next = await relay.answer();
    assert.deepEqual(next, { jsonrpc: "2.0", id: 14, result: {} }, "the next answer goes on whole");
    await app.quit();
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// A client cut off in the middle of a line: the app never gets the half of it.
test("a request cut off by the client's end does not reach the app", async () => {
  const folder = temporary();
  const where = addressIn(folder);
  const app = await fakeApp(where);
  const relay = startRelay(where);
  try {
    await waitUntil("the relay attaches to the app", () => app.isConnected);
    relay.send(10);
    await waitUntil("the request reached the app", () => app.received.includes('"id":10'));
    relay.writeRaw(
      '{"jsonrpc":"2.0","id":11,"method":"tools/call"}\n{"jsonrpc":"2.0","id":12,"meth'
    );
    await waitUntil("the whole line went on", () => app.received.includes('"id":11'));
    await sleep(200);
    await relay.stop();
    await sleep(100);
    assert.ok(!app.received.includes('"id":12'), "the half line did not");
    await app.quit();
  } finally {
    await relay.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// The reader hands on whole lines alone, one copy each however many pieces it came in; a line
// over the bound is dropped up to its newline, its start handed over for its id.
// @upstream ByteRipperRelay/main.swift#LineFramer
test("the line reader hands on whole lines, and drops one over the bound", () => {
  const lines = [];
  const dropped = [];
  const read = lineReader(
    (line) => lines.push(line.toString("utf8")),
    8,
    (start) => dropped.push(start.toString("utf8"))
  );
  read(Buffer.from("ab\nabcdefghi"));
  read(Buffer.from("jk\nxy"));
  assert.deepEqual(lines, ["ab"], "nothing of an unfinished line");
  read(Buffer.from("z\n\n"));
  assert.deepEqual(lines, ["ab", "xyz", ""]);
  assert.deepEqual(dropped, ["abcdefghijk"], "the dropped line's start");
  // A character of two bytes split between pieces stays the two bytes it was.
  const split = [];
  const bytes = lineReader((line) => split.push(line));
  const e = Buffer.from("é\n");
  bytes(e.subarray(0, 1));
  bytes(e.subarray(1));
  assert.deepEqual(split, [Buffer.from("é")]);
});

// @web-only a dropped answer's call is answered by the relay (DROPPED_ANSWER_MESSAGE): its id is
// read from the answer's start, which the app writes first
test("the id is read from a dropped answer's start", () => {
  assert.equal(leadingID('{"jsonrpc":"2.0","id":8,"result":{"text":"aaa'), 8);
  assert.equal(leadingID('{"jsonrpc":"2.0","id":"a\\"b","result":'), 'a"b');
  assert.equal(leadingID('{"result":{"id":3},"id":4'), undefined, "never an id inside the result");
  assert.equal(leadingID('{"jsonrpc":"2.0","result":"x"'), undefined);
  assert.equal(leadingID("not JSON"), undefined);
});
