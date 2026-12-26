// The agent service, the app's (Design/PORT_AGENT.md; the owner's decision, 2026-12-09): it runs
// here, in the main process, apart from every window and tab, whatever is open. The endpoint an
// agent's relay connects to, the protocol, the log and the tools' statistics are here; the tools
// run in the windows of the workspace, where the documents and the parsers are, each call sent to
// the window holding the document it names (`AgentRouter`). A page only shows what the service
// says — the toolbar's mark, the settings, the Agent tab — and turns its switch.
//
// The service's code is the app's own TypeScript (`src/core/agent/agentHost.ts`), built for this
// process into `agent/agent-host.cjs` (`vite.agent.config.ts`).
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { endpoint, isPipe } = require("./agent-endpoint.cjs");

/** The most one read of a file by path returns. */
const MAX_READ = 16 * 1024 * 1024;
/** The most entries one listing returns. */
const MAX_ENTRIES = 5000;

/** `~/` is the home folder. */
const expand = (given) => {
  const text = String(given);
  return text === "~" || text.startsWith("~/") || text.startsWith("~\\")
    ? path.join(os.homedir(), text.slice(1))
    : text;
};

/** The relay the clients are told to launch: next to this file, outside the archive in a packaged build. */
function relayScript(app) {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app.asar.unpacked", "relay.cjs")
    : path.join(__dirname, "relay.cjs");
}

/**
 * How long the quit waits for the calls under way to answer.
 *
 * @web-only upstream's service ends with the app's process
 */
const QUIT_WAIT_MS = 1000;

/** The service's code, built from the app's TypeScript; a test hands its own. */
function builtService() {
  return require("./agent/agent-host.cjs").shellService;
}

/** A tool's description as a page offers it, checked; nothing for anything else. */
function checkedCatalogue(given) {
  if (given === null || typeof given !== "object") return undefined;
  const { info, instructions, tools } = given;
  if (info === null || typeof info !== "object" || typeof info.name !== "string") return undefined;
  if (typeof info.version !== "string" || typeof instructions !== "string") return undefined;
  if (!Array.isArray(tools) || tools.length > 1000) return undefined;
  for (const tool of tools) {
    if (tool === null || typeof tool !== "object") return undefined;
    if (typeof tool.name !== "string" || typeof tool.description !== "string") return undefined;
    if (tool.annotations === null || typeof tool.annotations !== "object") return undefined;
  }
  try {
    return JSON.parse(JSON.stringify({ info, instructions, tools }));
  } catch {
    return undefined;
  }
}

/**
 * @param ipcMain Electron's
 * @param fromApp whether an IPC message came from the app's own page
 * @param app Electron's
 * @param options.service makes the service (`shellService`), handed how to reach the windows and
 *   told when it changes; the built one by default
 * @param options.catalogue reads and writes the tools the pages last described (`read()`,
 *   `write(value)`), so the service answers before any window has
 * @param options.ownTools the tools the service runs itself, here, with no window: never sent to
 *   a page (`serviceTools`). A function is handed how such a tool asks the window holding a
 *   document for a part of its work (`AgentRouter.internal`), and gives the tools.
 * @param options.content the prompts and resources the service offers (`AgentServer.content`):
 *   the review kit of the analysis server (`ReviewKitContent`); none when left out.
 * @param options.access which of the tools of the code the account on the analysis server lets an
 *   agent have (`AgentAccess`): `now()`, and `changed(listener)` told of each change; every one
 *   when left out
 * @param options.openWindow makes a dump's tab for a call no window is there to run
 *   (`RunnerTransport.open`): with the dumps' tabs closed, beside the app tab in front
 * @param options.closeWindow closes such a tab, given its page, once a call has left it with no
 *   document (`RunnerTransport.close`); whether it goes
 * @param options.pagesComing whether a dump's tab is open whose page may not have said itself yet
 *   (`RunnerTransport.coming`)
 */
function register(
  ipcMain,
  fromApp,
  app,
  {
    service = undefined,
    catalogue = undefined,
    ownTools = [],
    content = undefined,
    access = undefined,
    openWindow = undefined,
    closeWindow = undefined,
    pagesComing = undefined,
  } = {}
) {
  let server;
  let address;
  let enabled = false;
  const sockets = new Map();
  /** The number the next connection gets, in the log too, from 1 each launch (upstream's `AgentService.nextConnectionNumber`; the anchor is on `AgentHost.adopt`). */
  let nextId = 1;

  /** The pages that run calls, by the id the router knows them by. */
  const runners = new Map();
  /** The pages told what the service is doing, and those shown its log too. */
  const statusWatchers = new Set();
  const logWatchers = new Set();

  let told;
  const changed = () => {
    if (told !== undefined) return;
    // A run of changes — a call's running record, then its end — is told once.
    told = setImmediate(() => {
      told = undefined;
      const status = core.host.status();
      for (const page of statusWatchers) {
        if (!page.isDestroyed()) page.send("agent:status", status);
      }
      const log = core.host.logState();
      for (const page of logWatchers) {
        if (!page.isDestroyed()) page.send("agent:log", log);
      }
    });
  };
  const core = (service ?? builtService())(
    {
      call: (runner, call) => {
        const page = runners.get(runner);
        if (page === undefined || page.isDestroyed()) {
          core.router.gone(runner);
          return;
        }
        page.send("agent:call", call);
      },
      cancel: (runner, id) => {
        const page = runners.get(runner);
        if (page !== undefined && !page.isDestroyed()) page.send("agent:cancel", id);
      },
      // No window runs calls, the dumps' tabs closed and an app tab open: the shell makes one.
      ...(openWindow === undefined ? {} : { open: () => openWindow() }),
      // That tab left with nothing in it after a call goes again.
      ...(closeWindow === undefined
        ? {}
        : {
            close: (runner) => {
              const page = runners.get(runner);
              return page !== undefined && !page.isDestroyed() && closeWindow(page) === true;
            },
          }),
      // A dump's tab whose page is not up yet: a call waits for it.
      ...(pagesComing === undefined ? {} : { coming: () => pagesComing() }),
    },
    changed,
    typeof ownTools === "function"
      ? ownTools((tool, values, signal) => core.router.internal(tool, values, signal))
      : ownTools,
    { name: "byteripper", version: String(app?.getVersion?.() ?? ""), title: "ByteRipper" },
    content,
    access?.now()
  );
  access?.changed((now) => core.setAccess(now));
  try {
    const kept = checkedCatalogue(catalogue?.read());
    if (kept !== undefined) core.offer(kept);
  } catch {
    // Nothing kept: the first window to come up describes the tools.
  }

  /** Hears `page` until it goes. */
  function watch(set, page) {
    if (set.has(page)) return;
    set.add(page);
    page.once("destroyed", () => set.delete(page));
  }

  /**
   * The endpoint stops listening before its connections are closed, as upstream's
   * `AgentService.stop()` does: a relay attaches again the moment its connection closes, and one
   * taken by a listener still open would sit on a connection nothing answers.
   */
  function stop(failure = undefined) {
    enabled = false;
    if (server !== undefined) {
      server.close();
      server = undefined;
    }
    for (const socket of sockets.values()) socket.destroy();
    sockets.clear();
    if (address !== undefined && !isPipe(address)) {
      try {
        fs.unlinkSync(address);
      } catch {
        // Gone already, or never made.
      }
    }
    address = undefined;
    core.host.setEndpoint({ running: false, failure });
  }

  /** A connection taken once the service is stopped is closed at once, as upstream's `AgentService.adopt` does. */
  function adopt(socket) {
    if (!enabled) {
      socket.destroy();
      return;
    }
    const id = nextId++;
    sockets.set(id, socket);
    core.host.adopt(id, (bytes) => {
      if (!socket.destroyed) socket.write(Buffer.from(bytes));
    });
    socket.on("data", (chunk) => core.host.receive(id, new Uint8Array(chunk)));
    const gone = () => {
      if (sockets.delete(id)) core.host.release(id);
    };
    socket.on("close", gone);
    socket.on("error", gone);
  }

  /** Whether something already answers at a socket's path — another copy of the app. */
  function answers(where) {
    return new Promise((resolve) => {
      const probe = net.connect(where);
      probe.once("connect", () => {
        probe.destroy();
        resolve(true);
      });
      probe.once("error", () => resolve(false));
    });
  }

  async function start() {
    if (server !== undefined) return { ok: true, endpoint: address };
    const where = endpoint();
    const refused = (error) => {
      core.host.setEndpoint({ running: false, failure: error });
      return { ok: false, error };
    };
    if (!isPipe(where)) {
      fs.mkdirSync(path.dirname(where), { recursive: true, mode: 0o700 });
      if (fs.existsSync(where)) {
        if (await answers(where)) {
          return refused("Another copy of ByteRipper holds the agent endpoint.");
        }
        // A socket nobody answers on is a copy that went without cleaning up.
        fs.unlinkSync(where);
      }
    }
    return new Promise((resolve) => {
      const listening = net.createServer(adopt);
      listening.once("error", (error) => resolve(refused(String(error.message ?? error))));
      listening.listen(where, () => {
        if (!isPipe(where)) {
          try {
            fs.chmodSync(where, 0o600);
          } catch {
            // The folder is the account's own already (0700).
          }
        }
        server = listening;
        address = where;
        enabled = true;
        listening.on("error", () => undefined);
        core.host.setEndpoint({ running: true, endpoint: where });
        resolve({ ok: true, endpoint: where });
      });
    });
  }

  // The switch: a page says whether the service is on, and is told whether the endpoint opened.
  // The service is the app's: it goes on whatever window or tab closes, until the switch is
  // turned off or the app quits.
  let switching = Promise.resolve();
  ipcMain.handle("agent:enable", (event, on) => {
    if (!fromApp(event)) return { ok: false, error: "Not the app's page." };
    // One at a time: two windows coming up with the switch on open the endpoint once.
    const turn = switching.then(() => {
      if (on === true) return start();
      stop();
      return { ok: true };
    });
    switching = turn.then(
      () => undefined,
      () => undefined
    );
    return turn;
  });

  // What the service is doing, for the page that asks and from then on whenever it changes.
  ipcMain.handle("agent:status", (event) => {
    if (!fromApp(event)) return undefined;
    watch(statusWatchers, event.sender);
    return core.host.status();
  });
  // The log and the tools' statistics, for the Agent tab, and from then on as they change.
  ipcMain.handle("agent:log", (event) => {
    if (!fromApp(event)) return undefined;
    watch(logWatchers, event.sender);
    return core.host.logState();
  });
  ipcMain.on("agent:clearLog", (event) => {
    if (fromApp(event)) core.host.clearLog();
  });
  ipcMain.on("agent:resetToolStats", (event) => {
    if (fromApp(event)) core.host.resetToolStats();
  });
  // The calls since a page last asked, by tool and client, for the usage statistics' summary
  // (`mcp_tool_calls`): asked every few minutes and as a page goes, so synchronous.
  ipcMain.on("agent:usageCalls", (event) => {
    event.returnValue = fromApp(event) ? core.host.usageCalls() : [];
  });

  // The tools, as a window of the workspace describes them: what `tools/list` answers. Kept, so
  // the service answers with them before any window has come up.
  ipcMain.on("agent:catalogue", (event, given) => {
    if (!fromApp(event)) return;
    const checked = checkedCatalogue(given);
    if (checked === undefined) return;
    core.offer(checked);
    try {
      catalogue?.write(checked);
    } catch {
      // Not kept: the next start waits for a window to describe them again.
    }
  });

  // A window of the workspace says what it holds; it runs the calls sent to it, and goes.
  ipcMain.on("agent:runner", (event, runner) => {
    if (!fromApp(event) || runner === null || typeof runner !== "object") return;
    if (!Array.isArray(runner.ids) || typeof runner.focusedAt !== "number") return;
    const page = event.sender;
    const key = String(page.id);
    if (!runners.has(key)) {
      runners.set(key, page);
      // A page that can no longer answer is gone for the service, closed or not: its renderer
      // crashed (the tab stays, blank), or it loaded again and forgot the calls it was sent. The
      // calls sent to it fail, and the next ones go elsewhere; a page loaded again says itself
      // again. A load is heard once it is made (`did-navigate`, the main frame's alone), not when
      // it starts: one the shell refuses (`will-navigate`) leaves the page as it was.
      const forget = () => {
        if (runners.get(key) !== page) return;
        runners.delete(key);
        page.off("destroyed", forget);
        page.off("render-process-gone", forget);
        page.off("did-navigate", forget);
        core.router.gone(key);
      };
      page.once("destroyed", forget);
      page.on("render-process-gone", forget);
      page.on("did-navigate", forget);
    }
    core.router.said(key, {
      ids: runner.ids.map(String),
      focusedAt: runner.focusedAt,
      // The Analysis Server's tab with no panel up is no window the reader is in (`Runner`).
      ...(typeof runner.holdsReader === "boolean" ? { holdsReader: runner.holdsReader } : {}),
      // Its restore is running: a call that may be about what it brings back waits.
      ...(runner.restoring === true ? { restoring: true } : {}),
    });
  });
  ipcMain.on("agent:answer", (event, id, answer) => {
    // The window's own id: an answer is taken from the window the call was sent to alone.
    if (fromApp(event)) core.router.answered(String(event.sender.id), Number(id), answer);
  });
  ipcMain.on("agent:failed", (event, id, how, message) => {
    if (!fromApp(event)) return;
    const kind = how === "tool" || how === "cancelled" ? how : "other";
    core.router.failed(String(event.sender.id), Number(id), kind, String(message));
  });
  ipcMain.on("agent:progress", (event, id, progress, total, message) => {
    if (!fromApp(event)) return;
    core.router.progressed(
      String(event.sender.id),
      Number(id),
      Number(progress),
      total === undefined || total === null ? undefined : Number(total),
      typeof message === "string" ? message : undefined
    );
  });

  // A document's id for the agent, one counter for every window: `d1`, `d2`… named once in the
  // app, so an id says which window holds it.
  let nextDocument = 1;
  ipcMain.on("agent:mint", (event) => {
    event.returnValue = fromApp(event) ? nextDocument++ : 0;
  });

  // What a client is configured with: the app's own executable run as Node, over the relay.
  ipcMain.handle("agent:info", (event) => {
    if (!fromApp(event)) return undefined;
    return {
      endpoint: endpoint(),
      command: process.execPath,
      script: relayScript(app),
      environment: { ELECTRON_RUN_AS_NODE: "1" },
      platform: process.platform,
      memory: os.totalmem(),
    };
  });

  // Files by path: what `open_dump`, `show` and `survey` read. Only while the service is on, and
  // only for the page: a switched-off service reads nothing of the machine's.
  ipcMain.handle("agent:file", async (event, request) => {
    if (!fromApp(event)) throw new Error("Not the app's page.");
    if (!enabled) throw new Error("The agent service is off.");
    return fileRequest(request, true);
  });

  // The page's own way back to a file it opened: the path the shell gave it for a file the person
  // chose, read again to go to an annotation on it. Not the agent's, so not behind its switch —
  // the person opening their own file again is what Open Recent does — and no listing.
  ipcMain.handle("file:read", async (event, request) => {
    if (!fromApp(event)) throw new Error("Not the app's page.");
    return fileRequest(request, false);
  });

  async function fileRequest(request, listing) {
    const file = expand(request.path);
    if (!path.isAbsolute(file)) throw new Error("A path must be absolute, or start with ~/.");
    switch (request.op) {
      case "stat": {
        const stat = await fs.promises.stat(file);
        return {
          path: file,
          size: stat.size,
          modified: stat.mtimeMs,
          isDirectory: stat.isDirectory(),
        };
      }
      case "list": {
        if (!listing) throw new Error(`Unknown file request: ${request.op}`);
        const found = [];
        const walk = async (folder) => {
          for (const entry of await fs.promises.readdir(folder, { withFileTypes: true })) {
            if (found.length >= MAX_ENTRIES) return;
            const full = path.join(folder, entry.name);
            if (entry.isDirectory()) {
              if (request.recursive === true) await walk(full);
              continue;
            }
            if (entry.isFile()) found.push(full);
          }
        };
        await walk(file);
        return { files: found, truncated: found.length >= MAX_ENTRIES };
      }
      case "read": {
        const length = Math.min(Number(request.length), MAX_READ);
        const handle = await fs.promises.open(file, "r");
        try {
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buffer, 0, length, Number(request.offset));
          return new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead);
        } finally {
          await handle.close();
        }
      }
      case "hash": {
        // The SHA-256 of the whole file, read here rather than carried to the page: what a kept
        // history checks the file it was laid over by (P7 of the persistent-undo port).
        // @upstream Packages/ByteRipperCore/Sources/ByteRipperCore/FileDigest.swift#FileDigest.sha256
        const hash = crypto.createHash("sha256");
        for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
        return hash.digest("hex");
      }
      default:
        throw new Error(`Unknown file request: ${request.op}`);
    }
  }

  // The quit lets the calls under way end first — the code-analysis client, closed before this,
  // ends its own with what is known of them, a write's outcome not known among them — and their
  // answers out, for at most `QUIT_WAIT_MS`; then it closes. A call that arrives meanwhile is
  // refused with the words that it was not carried out (`refuseCalls`). A connection torn at once
  // would leave its client to guess whether a write was carried out, so each is ended (`end`) and
  // given what is left of the second to write out what it holds — a named pipe drops an unwritten
  // tail when it is destroyed — before `stop` destroys what is still open.
  //
  // A quit asked again while the first waits — a second Exit, the system's own quit — is held
  // (`preventDefault`) and the first goes on: torn there, its connections would lose the answers
  // it waits to write out. Only the first one's `finally` stops without waiting and quits again,
  // and that quit is let through, whatever came between: an error in the wait, an update waiting
  // for the quit (`update.cjs` runs it on `quit`), a third quit or a fourth.
  let quitting = false;
  let quitDone = false;
  app.on("will-quit", (event) => {
    if (quitDone) return;
    if (quitting) {
      event.preventDefault();
      return;
    }
    if (sockets.size === 0) {
      quitDone = true;
      stop();
      return;
    }
    quitting = true;
    event.preventDefault();
    const deadline = Date.now() + QUIT_WAIT_MS;
    const timer = (resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now()));
    const timers = [];
    const until = () =>
      new Promise((resolve) => {
        timers.push(timer(resolve));
      });
    void (async () => {
      try {
        // No new connection meanwhile, and no new call. Inside the `try`, as all that could throw
        // is: a quit held without its `finally` would hold every quit after it.
        enabled = false;
        server?.close();
        core.host.refuseCalls();
        await Promise.race([core.host.waitUntilIdle(), until()]);
        const open = [...sockets.values()].filter((socket) => !socket.destroyed);
        await Promise.race([
          Promise.all(
            open.map(
              (socket) =>
                new Promise((resolve) => {
                  socket.once("close", resolve);
                  socket.end();
                })
            )
          ),
          until(),
        ]);
      } finally {
        for (const one of timers) clearTimeout(one);
        quitDone = true;
        stop();
        app.quit();
      }
    })().catch((error) => console.error("The agent service's end:", error));
  });
  return {
    ...core,
    /** `page` is going, or stays after all: calls are sent to it no more, or again. */
    leaves(page, going) {
      if (going) core.router.leaves(String(page.id));
      else core.router.stays(String(page.id));
    },
  };
}

module.exports = { register, expand, checkedCatalogue };
