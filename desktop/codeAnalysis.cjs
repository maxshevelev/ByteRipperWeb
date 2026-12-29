// The code-analysis client, the app's (Design/CODE_ANALYSIS_CLIENT.md): one connection to an
// analysis server and one mirror of its store, here in the main process, apart from every window
// and tab, whatever is open. A page asks it a few questions over IPC and is told when the
// connection or the mirror changes; it never holds the token or a path.
//
// The client's code is the app's own TypeScript (`src/core/codeAnalysis/codeAnalysisShell.ts`),
// built for this process into `agent/code-analysis-host.cjs` (`vite.codeAnalysis.config.ts`). What
// is here is the platform it runs on: the disk, `fetch`, the token's encryption, the settings
// file, the network's comings and goings and the clock.
//
// Electron is reached only inside `register` and the token store, so a test — the app's vitest
// suite reading a real store through `nodeStoreFiles` among them — requires this file in plain Node.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

/** The prefix of a file being written: never listed, and never a store's own name. */
const TEMPORARY = ".byteripper-write-";

/**
 * How old a file being written must be before it is taken for one a crash left behind: no write
 * of a mirror takes minutes, so one this old is no write under way.
 */
const STALE_TEMPORARY_MS = 10 * 60 * 1000;

/**
 * The largest answer the client takes from the server. The largest it asks for is an object that
 * is not cut — a module's bytes, or an artifact the server keeps whole —, which the store refuses
 * past a gigabyte inflated, and a real one is tens of megabytes at most. Half a gigabyte is far
 * above any of them and still keeps one answer from running the main process, which every window
 * shares, out of memory.
 */
const MAX_ANSWER_BYTES = 512 * 1024 * 1024;

/** A path the core's `/`-separated way, whatever the system's separator. */
const slashed = (given) => String(given).split(path.sep).join("/");

const missing = (error) =>
  error !== null &&
  typeof error === "object" &&
  (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "EISDIR");

/** Windows refuses a rename over a file another process holds open for a moment; asked again. */
async function renameOver(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (error) {
      const busy = error?.code === "EPERM" || error?.code === "EACCES" || error?.code === "EBUSY";
      if (!busy || attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
    }
  }
}

/**
 * The disk a mirror lies on (`StoreFiles`): a write goes to a file beside its target and is
 * renamed over it, so a reader sees the old file or the new one, never part of either.
 *
 * @web-only upstream's `Data.write(to:options: .atomic)` behind the core's `StoreFiles`: a
 * temporary file in the same folder and a rename
 */
function nodeStoreFiles() {
  return {
    async read(file) {
      try {
        return new Uint8Array(await fs.promises.readFile(file));
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async write(file, data) {
      const folder = path.dirname(file);
      await fs.promises.mkdir(folder, { recursive: true });
      const temporary = path.join(
        folder,
        `${TEMPORARY}${process.pid}-${crypto.randomBytes(6).toString("hex")}`
      );
      try {
        // On the disk before the rename: a power loss after it leaves the new file whole, never a
        // name over a file that was not yet written.
        const handle = await fs.promises.open(temporary, "w");
        try {
          await handle.writeFile(data);
          await handle.sync();
        } finally {
          await handle.close();
        }
        await renameOver(temporary, file);
      } catch (error) {
        await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
    },
    async list(folder) {
      try {
        const names = await fs.promises.readdir(folder);
        return names.filter((name) => !name.startsWith(TEMPORARY));
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
    },
    async kind(file) {
      try {
        const stat = await fs.promises.stat(file);
        return stat.isFile() ? "file" : stat.isDirectory() ? "directory" : undefined;
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async remove(file) {
      await fs.promises.rm(file, { recursive: true, force: true });
    },
    async makeDirectory(folder) {
      await fs.promises.mkdir(folder, { recursive: true });
    },
  };
}

/**
 * Removes the files being written that a crash left under `root`, at any depth: those older than
 * `olderThan` milliseconds. A write under way is younger, and stays. Nothing there is no error, nor
 * is a file that cannot be removed.
 *
 * @web-only upstream's atomic write leaves its temporary files where the system collects them
 */
async function removeStaleTemporaries(root, olderThan = STALE_TEMPORARY_MS, now = Date.now()) {
  let entries;
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      await removeStaleTemporaries(full, olderThan, now);
    } else if (entry.name.startsWith(TEMPORARY)) {
      try {
        const stat = await fs.promises.stat(full);
        if (now - stat.mtimeMs >= olderThan) await fs.promises.rm(full, { force: true });
      } catch {
        // Gone meanwhile, or held: the next launch tries again.
      }
    }
  }
}

/**
 * Node's DEFLATE, CRC-32 and SHA-256 for the store (`StoreCodec`): native, where the core's own
 * are pure TypeScript run on the main process every window shares.
 *
 * @web-only upstream calls the platform's zlib and CryptoKit
 */
function nodeStoreCodec() {
  const view = (buffer) => new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length);
  const codec = {
    inflateRaw: (data, limit) =>
      view(zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, limit) })),
    deflateRaw: (data) => view(zlib.deflateRawSync(data)),
    sha256: (data) => new Uint8Array(crypto.createHash("sha256").update(data).digest()),
  };
  if (typeof zlib.crc32 === "function") codec.crc32 = (data) => zlib.crc32(data) >>> 0;
  return codec;
}

/** Thrown when nothing answered in `seconds` (`URLRequest.timeoutInterval`'s idle time). */
function timedOut(seconds) {
  const error = new Error(`The request timed out after ${seconds} s without an answer.`);
  error.name = "TimeoutError";
  return error;
}

/**
 * The client's way to the server (`StoreTransport`) over `fetch`: `request.signal` aborts it, and
 * it gives up when no bytes come for `request.timeout` seconds — an idle time, reset by every
 * chunk, so the heartbeat's stream lives as long as it beats. Any HTTP answer resolves; nothing
 * answering throws.
 *
 * A body is taken whole only up to `maxBytes`: past it the call fails, and nothing more is read.
 *
 * A redirect is followed within the server's origin alone (`followedWithinOrigin`); one to another
 * origin answers as it is, with where it points (`redirect`), and nothing goes there.
 *
 * @web-only upstream's `URLSession`
 * @param fetchImpl the `fetch` to use; the global one by default
 * @param options.maxBytes the largest body `bytes()` takes; `MAX_ANSWER_BYTES` by default
 */
function fetchTransport(fetchImpl = globalThis.fetch, { maxBytes = MAX_ANSWER_BYTES } = {}) {
  return async (request) => {
    const limit = answerLimit(maxBytes, request);
    const controller = new AbortController();
    const outer = request.signal;
    const seconds = Number(request.timeout) > 0 ? Number(request.timeout) : 60;
    let timer;
    let expired = false;
    const cancel = () => controller.abort(outer?.reason);
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        expired = true;
        controller.abort(timedOut(seconds));
      }, seconds * 1000);
    };
    const done = () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", cancel);
    };
    if (outer?.aborted) throw outer.reason ?? new Error("The call was cancelled.");
    outer?.addEventListener("abort", cancel, { once: true });
    arm();
    let response;
    let redirect;
    try {
      ({ response, redirect } = await followedWithinOrigin(
        fetchImpl,
        request,
        controller.signal,
        arm
      ));
    } catch (error) {
      done();
      throw expired ? timedOut(seconds) : error;
    }
    arm();
    let taken = false;
    async function* chunks() {
      if (taken) throw new Error("The body was read already.");
      taken = true;
      if (response.body === null) {
        done();
        return;
      }
      const reader = response.body.getReader();
      try {
        for (;;) {
          let next;
          try {
            next = await reader.read();
          } catch (error) {
            throw expired ? timedOut(seconds) : error;
          }
          if (next.done) return;
          arm();
          yield next.value;
        }
      } finally {
        done();
        reader.cancel().catch(() => undefined);
      }
    }
    return {
      status: response.status,
      redirect,
      retryAfter: response.headers.get("retry-after") ?? undefined,
      etag: response.headers.get("etag") ?? undefined,
      async bytes() {
        const parts = [];
        let length = 0;
        for await (const chunk of chunks()) {
          length += chunk.length;
          if (length > limit) throw tooLarge(limit);
          parts.push(chunk);
        }
        return joined(parts, length);
      },
      chunks,
    };
  };
}

/** The most redirects within the origin a call follows: `fetch`'s own bound. */
const MAX_REDIRECTS = 20;

/** The answers that redirect, as `fetch` follows them. */
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * `request` asked with `fetch`, its redirects followed by hand as `fetch` follows them — a 303, and
 * a 301 or 302 to a POST, go on as a GET without a body; the others keep the method, the body and
 * the headers — but within the request's origin alone: scheme, host and port the same, and no user
 * and password. A redirect anywhere else is the answer, `redirect` saying where it points, and no
 * byte of the request goes there. Past `MAX_REDIRECTS` the call fails, as `fetch`'s does.
 *
 * @param arm restarts the idle time at each step
 */
async function followedWithinOrigin(fetchImpl, request, signal, arm) {
  let url = request.url;
  let method = request.method;
  let body = request.body;
  for (let step = 0; ; step++) {
    const response = await fetchImpl(url, {
      method,
      headers: request.headers,
      body,
      signal,
      cache: "no-store",
      redirect: "manual",
    });
    const location = REDIRECTS.has(response.status) ? response.headers.get("location") : null;
    if (location === null) return { response, redirect: undefined };
    let target;
    try {
      target = new URL(location, url);
    } catch {
      return { response, redirect: location };
    }
    const from = new URL(url);
    if (target.origin !== from.origin || target.username !== "" || target.password !== "") {
      return { response, redirect: target.href };
    }
    await response.body?.cancel().catch(() => undefined);
    if (step >= MAX_REDIRECTS) {
      throw new Error(`the server redirected the call more than ${MAX_REDIRECTS} times`);
    }
    const status = response.status;
    if (
      (status === 303 && method !== "GET" && method !== "HEAD") ||
      ((status === 301 || status === 302) && method === "POST")
    ) {
      method = "GET";
      body = undefined;
    }
    url = target.href;
    arm();
  }
}

/** The most a call's body may hold: the transport's bound, or the request's own below it. */
function answerLimit(maxBytes, request) {
  const asked = Number(request.maxBytes);
  return Number.isFinite(asked) && asked > 0 ? Math.min(maxBytes, asked) : maxBytes;
}

/** `ANSWER_TOO_LARGE` in remoteStore.ts: the client reads it as an unexpected answer. */
function tooLarge(limit) {
  const error = new Error(`the answer is larger than ${limit} bytes, the most this client takes`);
  error.name = "AnswerTooLarge";
  return error;
}

function joined(parts, length) {
  const whole = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

/** A failure before any byte of the request went out, marked so: the caller may say nothing was sent. */
function notSent(error) {
  // A new error: the one given may be another's — a caller's reason for a cancel, shared by
  // its other calls — and is never changed.
  const failure = new Error(error instanceof Error ? error.message : String(error), {
    cause: error,
  });
  failure.notSent = true;
  if (typeof error?.code === "string") failure.code = error.code;
  return failure;
}

/**
 * The Ghidra role's way to the server (`StoreTransport`) over `node:http` and `node:https`, where
 * the mirror's goes over `fetch`: a call may wait an hour for its answer, and `fetch` gives up on
 * an answer's headers after 300 s of its own; and no redirect is followed, a 3xx answering as it
 * is with its `Location` (`redirect`), its body not read. The deadline is the idle time of
 * `fetchTransport`, reset by every chunk; `request.signal` aborts. Certificates are checked as
 * `node:https` checks them by default — the same store and the same rules as `fetch`'s.
 *
 * A failure before the request went out — an address the request cannot be made to, a header it
 * cannot carry, a connection never made — is marked `notSent`.
 *
 * @web-only upstream's `URLSession`
 * @param options.maxBytes the largest body `bytes()` takes; `MAX_ANSWER_BYTES` by default
 */
function httpTransport({ maxBytes = MAX_ANSWER_BYTES } = {}) {
  return (request) =>
    new Promise((resolve, reject) => {
      const outer = request.signal;
      if (outer?.aborted) {
        reject(outer.reason ?? new Error("The call was cancelled."));
        return;
      }
      const limit = answerLimit(maxBytes, request);
      const seconds = Number(request.timeout) > 0 ? Number(request.timeout) : 60;
      let url;
      try {
        url = new URL(request.url);
      } catch {
        reject(notSent(new Error("The address cannot be asked.")));
        return;
      }
      if (url.username !== "" || url.password !== "") {
        reject(notSent(new Error("The address holds a user and a password.")));
        return;
      }
      const way = url.protocol === "https:" ? https : url.protocol === "http:" ? http : undefined;
      if (way === undefined) {
        reject(notSent(new Error(`The address's scheme ${url.protocol} cannot be asked.`)));
        return;
      }
      let timer;
      let expired = false;
      let answered = false;
      let sent = false;
      let call;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          expired = true;
          call.destroy(timedOut(seconds));
        }, seconds * 1000);
      };
      const cancel = () => call.destroy(outer?.reason ?? new Error("The call was cancelled."));
      const done = () => {
        clearTimeout(timer);
        outer?.removeEventListener("abort", cancel);
      };
      const body = request.body === undefined ? undefined : Buffer.from(request.body);
      const headers = { ...request.headers };
      if (body !== undefined) headers["Content-Length"] = String(body.length);
      try {
        call = way.request(url, { method: request.method, headers });
      } catch (error) {
        // A header the request cannot carry: refused before anything went out.
        reject(notSent(error));
        return;
      }
      call.on("socket", (socket) => {
        const connected = () => {
          sent = true;
        };
        if (socket.connecting === false && !socket.pending) sent = true;
        else socket.once(url.protocol === "https:" ? "secureConnect" : "connect", connected);
      });
      call.on("error", (error) => {
        done();
        if (answered) return;
        if (expired) reject(timedOut(seconds));
        else reject(sent ? error : notSent(error));
      });
      call.on("response", (response) => {
        answered = true;
        arm();
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          done();
          response.destroy();
          resolve({
            status,
            redirect:
              typeof response.headers.location === "string" ? response.headers.location : undefined,
            async bytes() {
              return new Uint8Array();
            },
            async *chunks() {},
          });
          return;
        }
        let taken = false;
        async function* chunks() {
          if (taken) throw new Error("The body was read already.");
          taken = true;
          try {
            for await (const chunk of response) {
              arm();
              yield new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length);
            }
            if (!response.complete) throw new Error("The connection ended before the answer did.");
          } catch (error) {
            throw expired ? timedOut(seconds) : outer?.aborted ? (outer.reason ?? error) : error;
          } finally {
            done();
            response.destroy();
          }
        }
        resolve({
          status,
          retryAfter: response.headers["retry-after"],
          async bytes() {
            const parts = [];
            let length = 0;
            for await (const chunk of chunks()) {
              length += chunk.length;
              if (length > limit) throw tooLarge(limit);
              parts.push(chunk);
            }
            return joined(parts, length);
          },
          chunks,
        });
      });
      outer?.addEventListener("abort", cancel, { once: true });
      arm();
      call.end(body);
    });
}

/**
 * The token, encrypted by the system (`safeStorage`) in a file of the shell's own. Where the
 * system has no encryption to offer — Linux with no keyring, whose fallback is a fixed key — none
 * is kept: the token is refused rather than written in clear.
 *
 * @web-only upstream keeps it in a file of mode 0600 that its command-line tools read too
 *
 * @param file where the encrypted token is kept
 * @param safeStorage Electron's, or a test's
 */
function safeTokenStore(file, safeStorage, TokenNotKept = Error) {
  const canKeep = () => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      // Electron's fallback on Linux encrypts with a key every copy of it knows.
      return safeStorage.getSelectedStorageBackend?.() !== "basic_text";
    } catch {
      return false;
    }
  };
  return {
    canKeep,
    async read() {
      if (!canKeep()) return undefined;
      let sealed;
      try {
        sealed = await fs.promises.readFile(file);
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
      try {
        return safeStorage.decryptString(sealed);
      } catch {
        // Sealed by another account or machine: as good as none.
        return undefined;
      }
    },
    async write(token) {
      if (!canKeep()) throw new TokenNotKept();
      if (token === "") {
        await this.remove();
        return;
      }
      const sealed = safeStorage.encryptString(token);
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      await fs.promises.writeFile(temporary, sealed, { mode: 0o600 });
      await renameOver(temporary, file);
    },
    /** Deletes the sealed file: **Remove Token…**. Nothing kept is no error. */
    async remove() {
      await fs.promises.rm(file, { force: true });
    },
  };
}

/**
 * The server's address as typed and the store last copied, in a JSON file of the shell's own.
 * Read once; written whole on every change. A `mode` an earlier build kept is read past: the token
 * decides now whether the server is connected.
 *
 * @web-only upstream's `AppDefaults` keys `CodeAnalysisServer` and `CodeAnalysisServerStore`
 */
function fileSettings(file) {
  let kept = {};
  try {
    const read = JSON.parse(fs.readFileSync(file, "utf8"));
    if (read !== null && typeof read === "object") kept = read;
  } catch {
    // Nothing kept yet, or unreadable: no address.
  }
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(kept));
      fs.renameSync(temporary, file);
    } catch {
      // Not kept: the next launch starts from what was.
    }
  };
  return {
    serverAddress: () => (typeof kept.server === "string" ? kept.server : ""),
    storeID: () => (typeof kept.store === "string" ? kept.store : undefined),
    setServerAddress(serverAddress) {
      const { mode: _earlier, ...rest } = kept;
      kept = { ...rest, server: serverAddress };
      save();
    },
    setStoreID(storeID) {
      if (kept.store === storeID) return;
      kept = { ...kept, store: storeID };
      save();
    },
    // The server's last word on what an agent may be given: a hash of whose it is, and the word.
    agentTools() {
      const told = kept.agentTools;
      if (told === null || typeof told !== "object" || typeof told.owner !== "string") {
        return undefined;
      }
      return { owner: told.owner, ...(typeof told.word === "string" ? { word: told.word } : {}) };
    },
    setAgentTools(told) {
      if (JSON.stringify(told) === JSON.stringify(kept.agentTools)) return;
      const { agentTools: _before, ...rest } = kept;
      kept = told === undefined ? rest : { ...rest, agentTools: told };
      save();
    },
  };
}

/** The time and a timer, real. */
const realClock = {
  now: () => new Date(),
  after(seconds, fire) {
    const timer = setTimeout(fire, seconds * 1000);
    return () => clearTimeout(timer);
  },
};

/**
 * The machine's network (`CodeAnalysisNetwork`): `net.isOnline()` asked every few seconds, gone as
 * the machine sleeps and asked again as it wakes, the connections of before the sleep being dead.
 *
 * @web-only upstream's `NWPathMonitor`, which the system tells; Electron has no event for it
 */
function electronNetwork(net, powerMonitor, every = 5000) {
  return {
    watch(changed) {
      let online = net.isOnline();
      changed(online);
      const check = () => {
        const now = net.isOnline();
        if (now === online) return;
        online = now;
        changed(now);
      };
      const timer = setInterval(check, every);
      const asleep = () => {
        online = false;
        changed(false);
      };
      powerMonitor?.on("suspend", asleep);
      powerMonitor?.on("resume", check);
      return () => {
        clearInterval(timer);
        powerMonitor?.off("suspend", asleep);
        powerMonitor?.off("resume", check);
      };
    },
  };
}

/**
 * This computer's name, which the review kit's roles put in the name their agents sign with on
 * the analysis server (`{{mac}}`), so the agents of different computers are told apart on its
 * console. The one place the name is made: another word takes its place here, in one line. It goes
 * into the kit's text alone — never into the log, the statistics, a page, nor a request's header
 * or address.
 *
 * The system's host name up to its first dot: `bench-7` of `bench-7.local` or of
 * `bench-7.corp.example`; the whole name when it starts with one, or when it is an address
 * (`192.168.1.5`), which has no name before a domain.
 *
 * Upstream: ByteRipperApp/Agent/AgentService.swift, `AgentService.macName` — the name the person
 * gave the Mac (`Host.current().localizedName`, "Max's MacBook Pro"), or else the host name whole
 * (`ProcessInfo.hostName`). Differs: Node has no localized name of the computer, so the host name
 * is the first choice, and its domain is not this computer's name.
 */
function reviewKitMachineName(hostname = os.hostname) {
  const whole = String(hostname());
  if (net.isIP(whole) !== 0) return whole;
  const name = whole.split(".")[0];
  return name === "" ? whole : name;
}

/**
 * The review kit's copies on disk (`ReviewKitDisk`): a folder per server under `root`, named by
 * the digest the source gives (`CurrentGhidraBackend.kitSource`), each replaced whole as upstream's
 * `ReviewKitCache.save` replaces its one — written to a folder aside, the old copy moved away, the
 * new one moved into its place, the old one removed. When the new one cannot be moved into
 * place, the old one is moved back. What a replace cut short leaves of a server — a folder
 * written aside, an old copy not yet removed — is taken away by that server's next replace that
 * succeeds; only folders of the names this code makes, `.<server>-<uuid>` and its `.old`. No path reaches out of its server's folder, whatever the
 * manifest names: the cache refuses such a path before (`ReviewKitCache.safe`), and this refuses
 * it again.
 *
 * @param options.rename the move of the new copy into its place; `fs.promises.rename` by default
 *   (a test's fails it)
 */
function nodeReviewKitDisk(root, options = {}) {
  const base = path.resolve(root);
  const folderOf = (server) => {
    if (typeof server !== "string" || !/^[0-9a-f]{16}$/u.test(server)) {
      throw new Error("Not a server's copy of the review kit.");
    }
    return path.join(base, server);
  };
  const inside = (folder, relative) => {
    const parts = String(relative).split("/");
    if (
      /[\\:\0]/u.test(String(relative)) ||
      parts.some((part) => part === "" || part === "." || part === "..")
    ) {
      throw new Error(`${relative}: not a path of the kit`);
    }
    const target = path.resolve(folder, ...parts);
    const within = path.relative(folder, target);
    if (within === "" || within.startsWith("..") || path.isAbsolute(within)) {
      throw new Error(`${relative}: not a path of the kit`);
    }
    return target;
  };
  return {
    async read(server, relative) {
      try {
        return new Uint8Array(await fs.promises.readFile(inside(folderOf(server), relative)));
      } catch (error) {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return undefined;
        throw error;
      }
    },
    async replace(server, files) {
      const folder = folderOf(server);
      const staged = path.join(base, `.${server}-${crypto.randomUUID()}`);
      const old = `${staged}.old`;
      try {
        await fs.promises.mkdir(staged, { recursive: true });
        for (const [relative, bytes] of files) {
          const target = inside(staged, relative);
          await fs.promises.mkdir(path.dirname(target), { recursive: true });
          await fs.promises.writeFile(target, bytes);
        }
        let moved = false;
        try {
          await fs.promises.rename(folder, old);
          moved = true;
        } catch (error) {
          if (error?.code !== "ENOENT") throw error;
        }
        try {
          await (options.rename ?? fs.promises.rename)(staged, folder);
        } catch (error) {
          if (moved) await fs.promises.rename(old, folder).catch(() => {});
          throw error;
        }
        if (moved) await fs.promises.rm(old, { recursive: true, force: true }).catch(() => {});
        // What a replace of this server cut short left, and nothing else.
        const leftover = new RegExp(
          `^\\.${server}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\\.old)?$`,
          "u"
        );
        for (const name of await fs.promises.readdir(base).catch(() => [])) {
          if (leftover.test(name)) {
            await fs.promises
              .rm(path.join(base, name), { recursive: true, force: true })
              .catch(() => {});
          }
        }
      } catch (error) {
        await fs.promises.rm(staged, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    },
  };
}

/** The client's code, built from the app's TypeScript; a test hands its own. */
function builtShell() {
  return require("./agent/code-analysis-host.cjs");
}

/**
 * @param ipcMain Electron's
 * @param fromApp whether an IPC message came from the app's own page
 * @param app Electron's: `getPath("userData")`, and `will-quit`
 * @param options.safeStorage, options.net, options.powerMonitor Electron's by default
 * @param options.transport the way to the server; `fetch` by default
 * @param options.ghidraTransport the way to the server's Ghidra role; `options.transport` when
 *   given, else `httpTransport`
 * @param options.host the built client's module (`codeAnalysisShell`, `TokenNotKept`)
 * @param options.clock the time and a timer; real by default
 * @param options.sweep removes what a crash left half-written under the mirrors;
 *   `removeStaleTemporaries` by default
 * @param options.log where a failure's whole text goes that a page is told in general words;
 *   the console by default
 * @param options.reviewKit where the review kit's copies are kept (`ReviewKitDisk`);
 *   `nodeReviewKitDisk` under `userData` by default
 */
function register(ipcMain, fromApp, app, options = {}) {
  const electron = () => require("electron");
  const host = options.host ?? builtShell();
  const writeLog = options.log ?? ((text) => console.error(`code analysis: ${text}`));
  // No address in the log carries its user and password, and no line the token.
  let shell;
  const log = (text) =>
    writeLog(
      shell === undefined ? host.withoutCredentials(String(text)) : shell.redact(String(text))
    );
  const paths = host.codeAnalysisPaths(slashed(app.getPath("userData")));
  const network =
    options.network === null
      ? undefined
      : (options.network ??
        electronNetwork(
          options.net ?? electron().net,
          options.powerMonitor ?? electron().powerMonitor
        ));
  /** Each restore's `ServerSilence`, by the restore (`windows.cjs`, `restoreEpisode`). */
  const silences = new WeakMap();
  shell = host.codeAnalysisShell({
    settings: fileSettings(paths.settingsFile),
    token: safeTokenStore(
      paths.tokenFile,
      options.safeStorage ?? electron().safeStorage,
      host.TokenNotKept
    ),
    files: nodeStoreFiles(),
    mirrorsRoot: paths.mirrorsRoot,
    transport: options.transport ?? fetchTransport(),
    ghidraTransport: options.ghidraTransport ?? options.transport ?? httpTransport(),
    clock: options.clock ?? realClock,
    network,
    codec: nodeStoreCodec(),
    log,
    reviewKit: options.reviewKit ?? nodeReviewKitDisk(paths.reviewKitRoot),
    // One for each restore, over all its windows: a server that did not answer is asked once.
    restoreSilence: () => {
      const episode = options.restoreEpisode?.();
      if (episode === undefined) return undefined;
      let silence = silences.get(episode);
      if (silence === undefined) {
        silence = new host.ServerSilence();
        silences.set(episode, silence);
      }
      return silence;
    },
  });

  /** The pages told what the client is doing. */
  const watchers = new Set();
  /** Each page's name for the client: its questions that wait end when it goes. */
  const callers = new WeakMap();
  let nextCaller = 0;
  const callerOf = (page) => {
    let caller = callers.get(page);
    if (caller === undefined) {
      nextCaller += 1;
      caller = `page-${nextCaller}`;
      callers.set(page, caller);
    }
    return caller;
  };
  const watch = (page) => {
    if (watchers.has(page)) return;
    watchers.add(page);
    page.once("destroyed", () => {
      watchers.delete(page);
      shell.callerGone(callerOf(page));
    });
  };
  const broadcast = (channel, value) => {
    for (const page of watchers) {
      if (!page.isDestroyed()) page.send(channel, value);
    }
  };
  shell.subscribe({
    status: (status) => broadcast("codeAnalysis:status", status),
    settings: (settings) => broadcast("codeAnalysis:settings", settings),
    changed: (modules) => broadcast("codeAnalysis:changed", modules ?? null),
    catalogue: () => broadcast("codeAnalysis:catalogue"),
  });

  // Every question goes through one handler, the client's own whitelist; a page that is not the
  // app's is refused before anything is read. The page that asks hears the changes from then on.
  ipcMain.handle("codeAnalysis:request", async (event, request) => {
    if (!fromApp(event)) throw new Error("Not the app's page.");
    watch(event.sender);
    try {
      return await shell.request(request, callerOf(event.sender));
    } catch (error) {
      // The client answers in words a page may see; anything else is told in general words, its
      // whole text kept in the log, since it can name a folder of the disk.
      const told = host.codeAnalysisPublicError(error);
      if (told !== error?.message) {
        log(`a page's question failed: ${String(error?.stack ?? error)}`);
      }
      throw new Error(shell.redact(told));
    }
  });

  // The kept address and token are applied at once. What a crash left half-written in the mirrors goes
  // meanwhile, behind it: only files older than any write under way are taken, so the two do not
  // meet, and a mirror of thousands of folders does not hold up the connection.
  void shell.start().catch((error) => log(`the client did not start: ${error?.stack ?? error}`));
  void (options.sweep ?? removeStaleTemporaries)(path.normalize(paths.mirrorsRoot)).catch((error) =>
    log(`the half-written files were not removed: ${error?.stack ?? error}`)
  );
  app.on("will-quit", () => shell.close());
  return shell;
}

module.exports = {
  register,
  nodeStoreFiles,
  fetchTransport,
  httpTransport,
  safeTokenStore,
  fileSettings,
  electronNetwork,
  realClock,
  removeStaleTemporaries,
  nodeStoreCodec,
  nodeReviewKitDisk,
  reviewKitMachineName,
  TEMPORARY,
};
