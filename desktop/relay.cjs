// byteripper-mcp — what an agent's client launches to reach ByteRipper.
// Upstream: ByteRipperRelay/main.swift.
//
// The client speaks MCP over this process's stdin and stdout. The app speaks it on a named
// pipe (Windows) or a socket (`agent-endpoint.cjs`). This passes whole lines between the two, as
// they are (upstream 1d24671e). It reads a message only for its `id`: to answer for the app when there is
// no app to pass it to, and to know which requests the app had not answered yet when it went
// (Design/PORT_AGENT.md). While the app is away it answers the handshake and the lists itself —
// tools, prompts and resources, all empty — and tells the client they changed when the app comes
// (`relayStandIn.cjs`).
//
// **It outlives the app.** A client starts this process once and keeps it for the whole
// conversation, and the app may be quit and opened again in the middle of one. So when the app
// goes the relay does not: it answers the client with the reason, waits, and attaches to the
// app again when it comes back. A client that does not restart a server which exited inside a
// session — Claude Code does not — then never loses it, and the person never registers the
// server a second time.
//
// It is run by the app's own executable as Node — `ELECTRON_RUN_AS_NODE=1 ByteRipper.exe
// relay.cjs` — so it is always the relay of the app beside it: the same build, the same
// endpoint. That is why the shell keeps no installed copy of it beside the endpoint, as
// upstream does (`AgentRelayInstall`): what a client runs is the app's whole runtime, and the
// path of an installed build stays the same across its updates.
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const {
  endpoint,
  launchesApp,
  NOT_STARTED_MESSAGE,
  UNAVAILABLE_MESSAGE,
} = require("./agent-endpoint.cjs");
const standIn = require("./relayStandIn.cjs");

/** How long to wait for the app's endpoint after launching the app. */
const LAUNCH_WAIT_MS = 10_000;
/** How often to look for an endpoint that is not there yet. */
const LOOK_EVERY_MS = 250;
/**
 * The longest answer passed on, as upstream's (1d24671e) and the server's relay's: a longer one is
 * dropped, said on stderr, and its call answered with `DROPPED_ANSWER_MESSAGE` when its `id` can be
 * read from its start.
 */
const MAX_ANSWER_BYTES = 256 << 20;
/** How much of a dropped answer's start is kept, to read its `id` from. */
const DROPPED_PREFIX_BYTES = 4096;
/** JSON-RPC's internal error, which upstream answers with too (`MCPProtocol.ErrorCode.internalError`). */
const INTERNAL_ERROR = -32603;

const address = endpoint();

/**
 * What a tool call the app took and never answered is told: it may have been carried out — a write
 * on the analysis server, a publish — and is not to be sent again blind.
 *
 * @web-only upstream's relay answers it as one that never reached the app (`unavailableMessage`)
 */
const CLOSED_DURING_CALL_MESSAGE =
  "ByteRipper closed before it answered this call. Whether the call was carried out is not known: " +
  "read the state it would have changed before calling it again.";

/** What the relay says on stderr of an answer it dropped, upstream's words. */
const DROPPED_ANSWER_NOTE = "ByteRipper's answer was longer than 256 MiB and was dropped.";

/**
 * What a call whose answer was dropped is told.
 *
 * @web-only upstream's relay cannot know whose answer it dropped, and leaves that call waiting
 * until the app goes; here the `id` is read from the answer's start, which the app writes first
 */
const DROPPED_ANSWER_MESSAGE =
  "ByteRipper answered this call, but the answer was longer than 256 MiB, more than the relay " +
  "passes on, and was dropped. Whether the call succeeded is not known: read the state it would " +
  "have changed before calling it again, and ask for less at a time.";

/** The app's own executable, when this relay was shipped with one: the app in its folder, or what the client was told. */
function appExecutable() {
  if (process.env.BYTERIPPER_APP) return process.env.BYTERIPPER_APP;
  return /^byteripper/i.test(path.basename(process.execPath)) ? process.execPath : undefined;
}

/**
 * Whether this relay runs from a folder that goes when the app does: the portable `.exe` unpacks
 * the app into the temporary folder and removes it when the app quits. A relay still running from
 * there would hold the executable open, so the folder could not be removed — and the portable
 * `.exe` could not unpack itself over it the next time it is opened. Such a relay ends with the
 * app, as every relay did before upstream's 5efe8b1f.
 */
function runsFromTemporaryFolder(execPath = process.execPath, temporary = os.tmpdir()) {
  // The long, resolved form of both — a temporary folder is often named through a link or in
  // its short 8.3 form — taken from the nearest folder that is there.
  const real = (where) => {
    const absolute = path.resolve(where);
    const parent = path.dirname(absolute);
    try {
      return fs.realpathSync.native(absolute);
    } catch {
      return parent === absolute ? absolute : path.join(real(parent), path.basename(absolute));
    }
  };
  const folder = real(path.dirname(execPath));
  const temp = real(temporary);
  const relative = path.relative(
    process.platform === "win32" ? temp.toLowerCase() : temp,
    process.platform === "win32" ? folder.toLowerCase() : folder
  );
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * Starts the app in the background, so a client launched before the app still finds it. Whether
 * its agent service is switched on is the app's setting; if it is off, the endpoint never appears
 * and the client is told. Only under `BYTERIPPER_LAUNCH` (`LAUNCH_KEY`), which the person asks
 * for in Settings ▸ Agent: a client restarts its server as soon as the app quits, and the person
 * who quit it saw it come straight back.
 */
function launchApp(executable) {
  const env = { ...process.env };
  // This process is the app run as Node; the app it starts must not be.
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    spawn(executable, [], { detached: true, stdio: "ignore", env }).unref();
  } catch {
    // Nothing started: the client is told there is no app, as it is when there is none to start.
  }
}

function tryConnect() {
  return new Promise((resolve) => {
    const socket = net.connect(address);
    socket.once("connect", () => {
      socket.removeAllListeners("error");
      resolve(socket);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(undefined);
    });
  });
}

const launches = launchesApp();

/** Why there is nothing to talk to: the service is off — or, from a relay that does not start the app, the app may simply not be open. */
const unavailableMessage = launches ? UNAVAILABLE_MESSAGE : NOT_STARTED_MESSAGE;

/**
 * The app's instructions from the last handshake this relay passed on, kept on disk: the session a
 * stand-in opens keeps them.
 */
const kept = standIn.instructionsCache(standIn.instructionsFile(address));

/**
 * Whether the client has said anything yet. When it has, and the app then comes, the client's list
 * is the stand-in's empty one — or the app's from before it went: it is told to ask again.
 */
let clientSpoke = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The app's end of the conversation, undefined while there is no app to talk to. */
let upstream;

/**
 * Whether the next look is the relay's first. The app is started **once** in the relay's life, on
 * its first look: the promise the launch switch makes is "open ByteRipper when an agent connects",
 * and a person who quits ByteRipper does not want the server that is still running to open it
 * again a moment later. Upstream's `hasLaunched` is set only when it launches, so a relay whose
 * first look found the app open starts it again once the person quits it; here the first look
 * is the only one, whatever it found, as upstream's commit and design say it is.
 */
let firstLook = true;

/**
 * Looks for the app's endpoint and attaches to it; undefined when it is not there. The first look
 * is the one that may start the app, and the only one that waits for it to come up.
 */
async function attach() {
  const mayLaunch = firstLook;
  firstLook = false;
  const socket = await tryConnect();
  if (socket !== undefined) return socket;
  const executable = appExecutable();
  if (!launches || !mayLaunch || executable === undefined) return undefined;
  launchApp(executable);
  const deadline = Date.now() + LAUNCH_WAIT_MS;
  while (Date.now() < deadline) {
    await sleep(LOOK_EVERY_MS);
    const later = await tryConnect();
    if (later !== undefined) return later;
  }
  return undefined;
}

/**
 * The requests passed to the app and not answered yet, by their `id` as JSON, each with whether it
 * is a tool call (`isToolCall`). When the app goes, each is answered with the reason: the app will
 * never answer it, and a client would otherwise wait out its own timeout.
 */
const pending = new Map();

/** A line's message, or undefined for a line that is not a JSON object. */
function messageOf(line) {
  try {
    const message = JSON.parse(line);
    return message !== null && typeof message === "object" && !Array.isArray(message)
      ? message
      : undefined;
  } catch {
    return undefined;
  }
}

/** The `id` of a request — a message with a method and an id — or undefined for a notification, an answer, or a line that is not JSON. */
function requestID(line) {
  const message = messageOf(line);
  if (message === undefined || message.method === undefined) return undefined;
  return message.id === undefined || message.id === null ? undefined : message.id;
}

/** Whether a line is a call of a tool, which the app may have carried out before it went. */
function isToolCall(line) {
  return messageOf(line)?.method === "tools/call";
}

/** The `id` an answer from the app carries: a message with an id and no method. */
function answeredID(line) {
  const message = messageOf(line);
  if (message === undefined || message.method !== undefined) return undefined;
  return message.id === undefined || message.id === null ? undefined : message.id;
}

/** Writes to the client; a client that has gone ends the relay, since the conversation is over. */
function writeToClient(data) {
  try {
    process.stdout.write(data);
  } catch {
    process.exit(0);
  }
}

/**
 * Answers `line` for the app while it is away: the handshake and the lists the relay gives itself
 * (`relayStandIn.cjs`), anything else with the reason.
 */
function answerWhileAway(line, id) {
  const instructions = standIn.instructions(kept.load(), unavailableMessage);
  const answer = standIn.answer(line, standIn.STAND_IN_INFO, instructions, standIn.LISTS.all);
  if (answer !== undefined) writeToClient(answer);
  else if (id !== undefined) answerUnavailable(id);
}

/** The answer to one request when there is no app to pass it to: the reason, so the client shows the person something they can act on instead of a timeout. */
function answerUnavailable(id, message = unavailableMessage) {
  writeToClient(
    `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: INTERNAL_ERROR, message } })}\n`
  );
}

/**
 * Splits a stream into its lines, as bytes, holding the unfinished one until its newline comes: a
 * line is only ever handed on whole, and the unfinished one of a stream that ends is never handed
 * on. One longer than `limit` is dropped up to its newline, only its first `DROPPED_PREFIX_BYTES`
 * held, and those are handed to `onDropped` when it ends.
 *
 * The pieces of the unfinished line are held as they came and joined once, at its newline: a long
 * line is copied once, not once a chunk.
 *
 * @upstream ByteRipperRelay/main.swift#LineFramer
 */
function lineReader(onLine, limit = Infinity, onDropped = undefined) {
  let pieces = [];
  let size = 0;
  /** The start of the line being dropped; undefined while none is. */
  let dropping;
  return (chunk) => {
    let start = 0;
    for (;;) {
      const newline = chunk.indexOf(0x0a, start);
      const piece = chunk.subarray(start, newline < 0 ? chunk.length : newline);
      if (dropping === undefined && size + piece.length > limit) {
        dropping = Buffer.concat(
          [...pieces, piece],
          Math.min(DROPPED_PREFIX_BYTES, size + piece.length)
        );
        pieces = [];
        size = 0;
      } else if (dropping === undefined && piece.length > 0) {
        pieces.push(piece);
        size += piece.length;
      } else if (dropping !== undefined && dropping.length < DROPPED_PREFIX_BYTES) {
        dropping = Buffer.concat(
          [dropping, piece],
          Math.min(DROPPED_PREFIX_BYTES, dropping.length + piece.length)
        );
      }
      if (newline < 0) return;
      if (dropping !== undefined) {
        const prefix = dropping;
        dropping = undefined;
        onDropped?.(prefix);
      } else {
        const line = pieces.length === 1 ? pieces[0] : Buffer.concat(pieces, size);
        pieces = [];
        size = 0;
        onLine(line);
      }
      start = newline + 1;
    }
  };
}

/**
 * The `id` at the start of an answer, before any member that holds an object or an array: what a
 * dropped answer can still say of its call. The app writes `jsonrpc` and `id` first.
 *
 * @web-only see `DROPPED_ANSWER_MESSAGE`
 */
function leadingID(start) {
  const scalar = String.raw`(?:"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)`;
  const found = new RegExp(
    String.raw`^\s*\{\s*(?:"(?:[^"\\]|\\.)*"\s*:\s*${scalar}\s*,\s*)*?"id"\s*:\s*(${scalar})`
  ).exec(start);
  if (found === null) return undefined;
  try {
    const id = JSON.parse(found[1]);
    return typeof id === "string" || typeof id === "number" ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a relay that lost its app keeps waiting for it to come back, or ends with it. */
const outlivesTheApp = !runsFromTemporaryFolder();

/** Takes a socket as the app's end: its answers go to the client, and when it goes, the relay waits for the app again. */
function adopt(socket) {
  upstream = socket;
  // The app came under a client that has been talking to the stand-in, or to the app before it
  // went: its lists are to be asked for again. Node runs one callback at a time, so no stand-in
  // answer comes after this word.
  if (clientSpoke) writeToClient(standIn.listsChanged(standIn.LISTS.all));
  // The answers go on as whole lines, each the bytes it came in (upstream 1d24671e): an app that
  // goes in the middle of one leaves the client no half line for the relay's own answer to that
  // call to run into, and the tail is dropped with the connection. The lines are read for their
  // ids, to strike them off `pending`, and a handshake's for the instructions it carries.
  const answers = lineReader(
    (line) => {
      const text = line.toString("utf8");
      const id = answeredID(text);
      if (id !== undefined) {
        pending.delete(JSON.stringify(id));
        kept.remember(text);
      }
      writeToClient(line);
      writeToClient("\n");
    },
    MAX_ANSWER_BYTES,
    (start) => {
      process.stderr.write(`${DROPPED_ANSWER_NOTE}\n`);
      // Upstream's call waits until the app goes; here it is told, when its answer says whose.
      const id = leadingID(start.toString("utf8"));
      if (id === undefined || !pending.delete(JSON.stringify(id))) return;
      answerUnavailable(id, DROPPED_ANSWER_MESSAGE);
    }
  );
  socket.on("data", answers);
  socket.on("error", () => socket.destroy());
  socket.once("close", () => {
    // The app quit, or was switched off. The client is still there, and so are the requests the
    // app took and will now never answer.
    if (upstream === socket) upstream = undefined;
    // A tool call the app took may have been carried out; anything else never was.
    const unanswered = [...pending.values()];
    pending.clear();
    for (const { id, call } of unanswered) {
      answerUnavailable(id, call ? CLOSED_DURING_CALL_MESSAGE : unavailableMessage);
    }
    if (!outlivesTheApp) {
      process.stdout.end(() => process.exit(0));
      return;
    }
    follow();
  });
}

/** Waits for the app to come back — for as long as the client keeps this relay. */
async function follow() {
  while (upstream === undefined) {
    const socket = await attach();
    if (socket !== undefined) {
      adopt(socket);
      return;
    }
    await sleep(LOOK_EVERY_MS);
  }
}

/** The client's requests. Attached, they go to the app as they are; detached, the client is told why. */
function serveClient() {
  const requests = lineReader((bytes) => {
    const line = bytes.toString("utf8");
    if (line.trim().length === 0) return;
    const id = requestID(line);
    clientSpoke = true;
    if (upstream === undefined) {
      // A relay that ends with the app does not stand in for it: told why, the client is done
      // with it, and the folder it runs from is not held open.
      if (!outlivesTheApp) {
        if (id === undefined) return;
        answerUnavailable(id);
        process.stdout.end(() => process.exit(0));
        return;
      }
      answerWhileAway(line, id);
      return;
    }
    // On the list before it is written: if the app goes now, the socket's close answers it.
    if (id !== undefined) pending.set(JSON.stringify(id), { id, call: isToolCall(line) });
    upstream.write(Buffer.concat([bytes, Buffer.from("\n")]));
  });
  process.stdin.on("data", requests);
  // The client is done with this server, and so is the relay.
  process.stdin.on("end", () => {
    upstream?.end();
    process.exit(0);
  });
}

if (require.main === module) {
  // The first look happens before the client's first request is read: an `initialize` answered
  // with an error is a server a client may not come back to, and an app that is merely starting
  // is worth the wait. stdin holds the client's lines until it is read.
  process.stdout.on("error", () => process.exit(0));
  attach().then((socket) => {
    if (socket === undefined) {
      process.stderr.write(`${unavailableMessage}\n`);
      if (outlivesTheApp) follow();
    } else {
      adopt(socket);
    }
    serveClient();
  });
}

module.exports = { runsFromTemporaryFolder, lineReader, leadingID };
