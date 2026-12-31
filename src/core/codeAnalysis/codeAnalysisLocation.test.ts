import { describe, expect, it } from "vitest";
import type { KeptAgentTools } from "@/core/codeAnalysis/codeAnalysisLocation";
import {
  type CodeAnalysisChoice,
  type CodeAnalysisClock,
  CodeAnalysisLocation,
  type CodeAnalysisNetwork,
  type CodeAnalysisSettings,
  type CodeAnalysisState,
  type CodeAnalysisTokenStore,
} from "@/core/codeAnalysis/codeAnalysisLocation";
import { ContentStore } from "@/core/codeAnalysis/contentStore";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { CallSignal } from "@/core/codeAnalysis/ghidraBackend";
import { HeartbeatWatch } from "@/core/codeAnalysis/heartbeatWatch";
import type { AnalysisRecipe, ModuleIdentity } from "@/core/codeAnalysis/models";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import {
  RemoteStoreFailure,
  type StoreRequest,
  type StoreResponse,
  type StoreSignal,
} from "@/core/codeAnalysis/remoteStore";
import { MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import { StoreMirror } from "@/core/codeAnalysis/storeMirror";
import { answer, StandInServer, sortedJSON, writeAnalysis } from "@/core/codeAnalysis/storeTesting";
import { L } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The shell reading its code analyses from a served store: a token connects and points the root at
 * a mirror, the mirror follows the server, the heartbeat and the network say when the connection is
 * gone, and without a token the copy already made is read and no server is asked. On a stand-in
 * server, a clock the test holds and a disk in memory: nothing reaches the network, nothing waits
 * for real.
 */

const ADDRESS = "http://stub:8080";
const FOR_ANOTHER =
  "The token on this PC was given for another address. Enter the token for this server.";

function artifact(functions: number): Uint8Array {
  return sortedJSON({
    script_version: 4,
    ghidra: "12.1.2",
    functions: Array.from({ length: functions }, (_, index) => ({
      entry: `0x${index.toString(16).toUpperCase()}`,
      name: `FUN_${index}`,
      instructions: [{ address: `0x${index.toString(16).toUpperCase()}`, text: "RET" }],
    })),
    strings: [],
    post_codes: [],
    status_code_calls: [],
  });
}

function module(label: string): ModuleIdentity {
  const data = encodeUtf8(label);
  return {
    sha256: SHA256Digest.of(data),
    size: data.length,
    name: label,
    kind: "TE",
    language: "x86:LE:32:default",
    imageBase: "0x0",
  };
}

const recipe: AnalysisRecipe = {
  id: "code-v4-ghidra-12.1.2",
  exporter: 4,
  ghidra: "12.1.2",
  script: "ExportCode.java",
};

/** A clock that moves when the test moves it, firing the timers that fall due on the way. */
class FakeClock implements CodeAnalysisClock {
  private time = 1_800_000_000_000;
  private next = 0;
  private readonly timers = new Map<number, { at: number; fire: () => void }>();

  now(): Date {
    return new Date(this.time);
  }

  after(seconds: number, fire: () => void): () => void {
    const id = this.next++;
    this.timers.set(id, { at: this.time + seconds * 1000, fire });
    return () => this.timers.delete(id);
  }

  later(seconds: number): Date {
    return new Date(this.time + seconds * 1000);
  }

  advance(seconds: number): void {
    const end = this.time + seconds * 1000;
    for (;;) {
      let first: [number, { at: number; fire: () => void }] | undefined;
      for (const entry of this.timers) {
        if (entry[1].at <= end && (first === undefined || entry[1].at < first[1].at)) first = entry;
      }
      if (first === undefined) break;
      this.timers.delete(first[0]);
      this.time = Math.max(this.time, first[1].at);
      first[1].fire();
    }
    this.time = end;
  }
}

class MemorySettings implements CodeAnalysisSettings {
  server = "";
  store: string | undefined;
  serverAddress(): string {
    return this.server;
  }
  byteRipperStore: string | undefined;
  storeID(choice: CodeAnalysisChoice): string | undefined {
    return choice === "byteripper" ? this.byteRipperStore : this.store;
  }
  choice: CodeAnalysisChoice | undefined;
  serverChoice(): CodeAnalysisChoice | undefined {
    return this.choice;
  }
  setServerChoice(choice: CodeAnalysisChoice): void {
    this.choice = choice;
  }
  setServerAddress(serverAddress: string): void {
    this.server = serverAddress;
  }
  setStoreID(storeID: string, choice: CodeAnalysisChoice): void {
    if (choice === "byteripper") this.byteRipperStore = storeID;
    else this.store = storeID;
  }
  access: KeptAgentTools | undefined;
  agentTools(): KeptAgentTools | undefined {
    return this.access;
  }
  setAgentTools(kept: KeptAgentTools | undefined): void {
    this.access = kept;
  }
}

class MemoryToken implements CodeAnalysisTokenStore {
  kept: string | undefined;
  async read(): Promise<string | undefined> {
    return this.kept;
  }
  async write(token: string): Promise<void> {
    this.kept = token;
  }
  async remove(): Promise<void> {
    this.kept = undefined;
  }
}

class FakeNetwork implements CodeAnalysisNetwork {
  private readonly watchers = new Set<(satisfied: boolean) => void>();
  watch(changed: (satisfied: boolean) => void): () => void {
    this.watchers.add(changed);
    changed(true);
    return () => this.watchers.delete(changed);
  }
  set(satisfied: boolean): void {
    for (const watcher of [...this.watchers]) watcher(satisfied);
  }
}

const cancelled = (): Error => Object.assign(new Error("cancelled"), { name: "AbortError" });

/** Waits until `signal` is aborted, or for ever: what a call nobody answers does. */
function untilAborted(signal: StoreSignal | undefined): Promise<never> {
  return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(cancelled())));
}

/**
 * The change feed's long poll: each call waits until the test answers it, fails it, or the
 * location withdraws it.
 */
class Feed {
  private waiting: { answer: () => void; fail: (error: Error) => void }[] = [];

  get polls(): number {
    return this.waiting.length;
  }

  answer(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const each of waiting) each.answer();
  }

  fail(error: Error): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const each of waiting) each.fail(error);
  }

  wait(signal: StoreSignal | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      const entry = { answer: resolve, fail: reject };
      this.waiting.push(entry);
      signal?.addEventListener("abort", () => {
        this.waiting = this.waiting.filter((each) => each !== entry);
        reject(cancelled());
      });
    });
  }
}

/** The heartbeat streams open now: a beat is a `data:` line on each, a stop ends them. */
class Heart {
  private streams: { push: (line: Uint8Array | undefined) => void }[] = [];

  get listeners(): number {
    return this.streams.length;
  }

  beat(): void {
    for (const stream of this.streams) stream.push(encodeUtf8("data: beat\n\n"));
  }

  /** On the stream opened last alone, the ones before it dead. */
  beatOnNewest(): void {
    this.streams.at(-1)?.push(encodeUtf8("data: beat\n\n"));
  }

  /** On the stream opened first alone. */
  beatOnOldest(): void {
    this.streams[0]?.push(encodeUtf8("data: beat\n\n"));
  }

  stop(): void {
    const streams = this.streams;
    this.streams = [];
    for (const stream of streams) stream.push(undefined);
  }

  answer(signal: StoreSignal | undefined): StoreResponse {
    const queue: (Uint8Array | undefined)[] = [];
    let wake: (() => void) | undefined;
    let failed: Error | undefined;
    const stream = {
      push: (line: Uint8Array | undefined) => {
        queue.push(line);
        wake?.();
      },
    };
    this.streams.push(stream);
    signal?.addEventListener("abort", () => {
      this.streams = this.streams.filter((each) => each !== stream);
      failed = cancelled();
      wake?.();
    });
    return {
      status: 200,
      bytes: async () => new Uint8Array(),
      chunks: async function* () {
        for (;;) {
          while (queue.length === 0 && failed === undefined) {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
          if (failed !== undefined) throw failed;
          const line = queue.shift();
          if (line === undefined) return;
          yield line;
        }
      },
    };
  }
}

const pathOf = (request: StoreRequest): string =>
  request.url.replace(/^.*\/cas\/v1\//u, "").split("?")[0] ?? "";

/** Lets the location's own work run, up to the point where it waits on the test. */
async function until(what: string, condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 20_000; turn++) {
    if (condition()) return;
    await Promise.resolve();
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A disk whose `kind` waits, while `held`, until the test lets it go. */
class HeldFiles extends MemoryStoreFiles {
  held = false;
  private waiting: (() => void)[] = [];
  get waits(): number {
    return this.waiting.length;
  }
  override async kind(path: string): Promise<"file" | "directory" | undefined> {
    if (this.held) await new Promise<void>((resolve) => this.waiting.push(resolve));
    return super.kind(path);
  }
  release(): void {
    this.held = false;
    for (const resume of this.waiting.splice(0)) resume();
  }
}

async function setUp(options: { heartbeat?: boolean; files?: MemoryStoreFiles } = {}) {
  const server = await StandInServer.make();
  server.token = "secret";
  const feed = new Feed();
  const heart = new Heart();
  /** Every request fails, as to a server that is gone. */
  let down = false;
  server.override = (request) => {
    if (down) throw new Error("Could not connect to the server.");
    if (request.headers.Authorization !== `Bearer ${server.token}`) return undefined;
    const path = pathOf(request);
    if (path === "changes") {
      const signal = request.signal;
      return {
        status: 200,
        bytes: async () => {
          await feed.wait(signal);
          const changes = server.changes ?? {
            store: server.storeID,
            epoch: server.epoch,
            seq: server.seq,
            modules: [],
            resync: false,
          };
          server.changes = undefined;
          return sortedJSON(changes);
        },
        chunks: async function* () {},
      };
    }
    // Without a heartbeat the route falls through to the stand-in's 404: a server from before it.
    if (path === "heartbeat" && options.heartbeat !== false) return heart.answer(request.signal);
    return undefined;
  };
  const files = options.files ?? new MemoryStoreFiles();
  const settings = new MemorySettings();
  const token = new MemoryToken();
  const clock = new FakeClock();
  const network = new FakeNetwork();
  const location = new CodeAnalysisLocation({
    settings,
    token,
    files,
    mirrorsRoot: "/mirrors",
    transport: server.transport,
    clock,
    network,
  });
  const states: CodeAnalysisState[] = [];
  const roots: (string | undefined)[] = [];
  const changes: (readonly string[] | undefined)[] = [];
  location.subscribe({
    stateChanged: () => states.push(location.state),
    rootChanged: (root) => roots.push(root),
    storeChanged: (modules) => changes.push(modules?.map((each) => each.hex)),
  });
  return {
    server,
    feed,
    heart,
    files,
    settings,
    token,
    clock,
    network,
    location,
    states,
    roots,
    changes,
    goDown: () => {
      down = true;
    },
    comeBack: () => {
      down = false;
    },
  };
}

const connected = (location: CodeAnalysisLocation) => () =>
  location.state.kind === "connected" && !location.isCopyingList;

// @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests
describe("CodeAnalysisLocation", () => {
  // What an agent is given follows the account's level on the server; the last word is kept
  // without the token, and goes with it.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheAgentsToolsFollowTheAccountsLevel
  // @upstream-differs the word alone: the lists of an open session are `agentHost.test.ts`'s, the
  // texts `agentAccess.test.ts`'s
  it("keeps what the account's level gives an agent, as the server says it", async () => {
    const { server, feed, settings, location, goDown } = await setUp();
    let told = 0;
    location.subscribe({ agentAccessChanged: () => (told += 1) });
    expect(location.agentAccess).toEqual({ kind: "local" });
    server.agentTools = "review";
    await location.connect(ADDRESS, "secret");
    expect(location.agentAccess).toEqual({ kind: "unknown" }); // never told
    await until("the word", () => location.agentAccess.kind === "told");
    expect(location.agentAccess).toEqual({ kind: "told", tools: "review" });
    expect(told).toBe(2);
    expect(settings.access?.word).toBe("review");
    expect(JSON.stringify(settings.access)).not.toContain("secret");

    // Lowered: the feed's next answer says so; one that does not say changes nothing.
    const answer = async (word?: string) => {
      await until("the poll", () => feed.polls === 1);
      server.changes = {
        store: server.storeID,
        epoch: server.epoch,
        seq: server.seq,
        modules: [],
        resync: false,
        ...(word === undefined ? {} : { agent_tools: word }),
      };
      feed.answer();
      await until("the next poll", () => feed.polls === 1);
    };
    await answer("reading");
    expect(location.agentAccess).toEqual({ kind: "told", tools: "reading" });
    await answer();
    expect(location.agentAccess).toEqual({ kind: "told", tools: "reading" });

    // The server away: the last word stands, for this token alone.
    goDown();
    await location.apply();
    expect(location.agentAccess).toEqual({ kind: "told", tools: "reading" });
    await location.connect(ADDRESS, "another");
    expect(location.agentAccess).toEqual({ kind: "unknown" });
    expect(settings.access).toBeUndefined();
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testWhetherModulesAreGivenIsTheServersWord
  it("takes the server's word that it gives no modules, and only that", async () => {
    const { server, location } = await setUp();
    const says = async (word: boolean | undefined) => {
      server.givesModules = word;
      await location.connect(ADDRESS, "secret");
      await until("the connection", connected(location));
      return location.givesModules;
    };
    expect(location.givesModules).toBe(true);
    expect(await says(false)).toBe(false);
    expect(await says(true)).toBe(true);
    expect(await says(false)).toBe(false);
    expect(await says(undefined)).toBe(true);
    // Another server's word is not this one's, and is let go under no "connected".
    expect(await says(false)).toBe(false);
    const heard: [string, boolean][] = [];
    location.subscribe({
      stateChanged: () => heard.push([location.state.kind, location.givesModules]),
    });
    await location.apply();
    expect(heard).toContainEqual(["connecting", true]);
    expect(heard).not.toContainEqual(["connected", true]);
    location.close();
  });

  // @upstream Packages/CASService/Tests/CASServiceTests/CASServiceTests.swift#CASServiceTests.testAMirrorTellsWhetherModulesAreGiven
  it("asks a server started again between two polls whether it gives modules, and says so", async () => {
    const { server, feed, location } = await setUp();
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    const heard: boolean[] = [];
    location.subscribe({ stateChanged: () => heard.push(location.givesModules) });
    const restart = async (epoch: string) => {
      await until("the poll", () => feed.polls === 1);
      server.epoch = epoch;
      feed.answer();
    };
    server.givesModules = false;
    await restart("epoch-two");
    await until("the word", () => heard.length === 1);
    // The same word again is no news.
    await restart("epoch-three");
    await until("the next poll", () => feed.polls === 1);
    server.givesModules = true;
    await restart("epoch-four");
    await until("the other word", () => heard.length === 2);
    expect(heard).toEqual([false, true]);
    expect(location.state.kind).toBe("connected");
    location.close();
  });

  // Connected as soon as the server has taken the token; its list is copied behind that, and
  // whoever asked for a module of it waits for the end.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheConnectionDoesNotWaitForTheList
  it("is connected before the list is copied, and says when it has been", async () => {
    const { server, location } = await setUp();
    let go: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      go = resolve;
    });
    const others = server.override;
    let asked = false;
    server.override = (request) => {
      if (!request.url.endsWith("/analyses")) return others?.(request);
      return {
        status: 200,
        bytes: async () => {
          asked = true;
          await held;
          return encodeUtf8('{"modules":[]}');
        },
        chunks: async function* () {},
      };
    };
    const told: boolean[] = [];
    location.subscribe({
      stateChanged: () => {
        if (location.state.kind === "connected") told.push(location.isCopyingList);
      },
    });
    await location.connect(ADDRESS, "secret");
    await until("the list asked for", () => asked);
    expect(location.state.kind).toBe("connected");
    const ends: string[] = [];
    void location.listCopied().then(() => ends.push("copied"));
    const left = new CallSignal();
    void location.listCopied(left).then(() => ends.push("let go"));
    left.cancel();
    await until("the question let go", () => ends.length === 1);
    expect(ends).toEqual(["let go"]);
    go();
    await until("the copy", connected(location));
    await until("the answer", () => ends.length === 2);
    expect(told).toEqual([true, false]);
    // Nothing is being copied: no wait.
    await location.listCopied();
    location.close();
  });

  // @web-only a failure between the two: connected is taken back, and nobody waits on
  it("is copying nothing once the copy fails, or the token goes", async () => {
    const { server, location } = await setUp();
    const others = server.override;
    let fail: (error: Error) => void = () => {};
    server.override = (request) =>
      request.url.endsWith("/analyses")
        ? {
            status: 200,
            bytes: () =>
              new Promise((_, reject) => {
                fail = reject;
              }),
            chunks: async function* () {},
          }
        : others?.(request);
    await location.connect(ADDRESS, "secret");
    await until("the copying", () => location.isCopyingList);
    await until("the list asked for", () => fail.length === 1);
    const waited = location.listCopied();
    fail(new Error("cut"));
    await waited;
    expect(location.state.kind).toBe("unreachable");
    expect(location.isCopyingList).toBe(false);
    await location.connect(ADDRESS, "secret");
    await until("the copying", () => location.isCopyingList);
    await location.removeToken();
    expect(location.isCopyingList).toBe(false);
    await location.connect(ADDRESS, "secret");
    await until("the copying", () => location.isCopyingList);
    const left = location.listCopied();
    location.close();
    await left;
    await location.listCopied();
  });

  it("gives an agent nothing of the code once the server does not know the token", async () => {
    const { server, settings, location } = await setUp();
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    expect(location.agentAccess).toEqual({ kind: "earlier" }); // a server that does not say
    expect(settings.access).toBeDefined();
    // Not away: the token is refused.
    server.token = "its own";
    await location.connect(ADDRESS, "another");
    await until("the refusal", () => location.state.kind === "refused");
    expect(location.agentAccess).toEqual({ kind: "told", tools: "none" });
    expect(settings.access).toBeUndefined();
    await location.removeToken();
    expect(location.agentAccess).toEqual({ kind: "local" });
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testOnAServerTheAppReadsTheMirrorAndFollowsTheServer
  it("reads the mirror of a server and follows the server", async () => {
    const { server, feed, files, token, location, roots, changes } = await setUp();
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));

    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    expect(location.state).toEqual({ kind: "connected", store: server.storeID });
    const mirrorRoot = StoreMirror.root(server.storeID, "/mirrors");
    expect(location.root).toBe(mirrorRoot);
    expect(roots).toEqual([mirrorRoot]);
    expect(await location.readToken()).toBe("secret");
    expect(token.kept).toBe(`${ADDRESS}\nsecret`); // kept with the address it was given for
    expect(changes).toEqual([undefined]); // the connection copied everything

    // What any reader opens by the root fetches the objects it lacks.
    const store = await ContentStore.open(files, mirrorRoot, { create: false });
    const first = await store.analysis(module("first").sha256, recipe.id);
    expect(first).toBeDefined();
    if (first === undefined) return;
    expect((await store.artifact(first)).functions).toHaveLength(1);

    // A module stored on the server later reaches the mirror by itself.
    await until("the feed's long poll", () => feed.polls === 1);
    await writeAnalysis(server.store, module("second"), recipe, artifact(2));
    server.seq = 1;
    server.changes = {
      store: server.storeID,
      epoch: server.epoch,
      seq: 1,
      modules: [module("second").sha256.hex],
      resync: false,
    };
    feed.answer();
    await until("the second module", () => changes.length === 2);
    expect(changes[1]).toEqual([module("second").sha256.hex]);
    expect(await store.analysis(module("second").sha256, recipe.id)).toBeDefined();

    await location.removeToken();
    expect(location.state).toEqual({ kind: "local" });
    expect(await location.hasToken()).toBe(false);
    expect(await location.server()).toBeUndefined();
    expect(location.serverAddress).toBe(ADDRESS); // the address stays, to connect again
    expect(location.root).toBe(mirrorRoot); // what was read stays readable
    expect(roots).toEqual([mirrorRoot]);
    expect(feed.polls).toBe(0); // the long poll was withdrawn
    const copied = await ContentStore.open(files, mirrorRoot, { create: false });
    expect(copied.partSource).toBeDefined(); // a copy makes nothing of its own
    expect(await copied.analysis(module("second").sha256, recipe.id)).toBeDefined();
    // What the copy lacks stays missing: no server is asked.
    const asked = server.requests.length;
    await expect(copied.object(SHA256Digest.of(encodeUtf8("never fetched")))).rejects.toThrow(
      CodeAnalysisError
    );
    expect(server.requests.length).toBe(asked);
  });

  // @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.follow
  it("tells those who listen that the server's catalogue may have changed", async () => {
    const { server, feed, location, changes } = await setUp();
    let told = 0;
    location.subscribe({
      catalogueMayHaveChanged: () => {
        told += 1;
      },
    });
    await location.connect(ADDRESS, "secret");
    await until("the feed's long poll", () => feed.polls === 1);
    expect(told).toBe(0);
    const answer = async (catalogue: boolean | undefined, seq: number) => {
      server.seq = seq;
      server.changes = {
        store: server.storeID,
        epoch: server.epoch,
        seq,
        modules: [],
        resync: false,
        ...(catalogue === undefined ? {} : { catalogue }),
      };
      const asked = server.requests.length;
      feed.answer();
      await until("the next long poll", () => server.requests.length > asked);
    };
    await answer(true, 1);
    expect(told).toBe(1);
    // A feed with nothing of the catalogue's, as an older server's.
    await answer(undefined, 2);
    expect(told).toBe(1);
    // The mirror's own copy did not change: no reader of it is told.
    expect(changes).toEqual([undefined]);
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheMirrorIsAMirrorBeforeTheServerIsConnected
  it("makes the mirror a mirror before the server is connected", async () => {
    const { server, files, settings, location } = await setUp();
    settings.store = server.storeID;
    // A server that is off: nothing answers, and nothing says so yet.
    server.override = (request): StoreResponse => ({
      status: 200,
      bytes: () => untilAborted(request.signal),
      chunks: async function* () {
        yield await untilAborted(request.signal);
      },
    });
    await location.connect(ADDRESS, "secret");
    expect(location.state).toEqual({ kind: "connecting" });
    const root = StoreMirror.root(server.storeID, "/mirrors");
    expect(location.root).toBe(root);
    const store = await ContentStore.open(files, root, { create: false });
    expect(store.objectSource).toBeDefined();
    expect(store.partSource).toBeDefined();
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAWrongTokenSaysSoAndKeepsTrying
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAWrongTokenStrikesTheCloudThrough
  it("says a wrong token is refused, and keeps trying", async () => {
    const { server, clock, location } = await setUp();
    await location.connect(ADDRESS, "wrong");
    await until("the refusal", () => location.state.kind === "refused");
    expect(location.state).toEqual({
      kind: "refused",
      reason: L("The server does not accept the token."),
    });
    const hellos = (): number =>
      server.requests.filter((request) => pathOf(request) === "hello").length;
    expect(hellos()).toBe(1);
    clock.advance(2);
    await until("asking again", () => hellos() === 2);
    expect(location.state.kind).toBe("refused");

    await expect(location.connect("not an address")).rejects.toBeInstanceOf(RemoteStoreFailure);
    await expect(location.connect("not an address")).rejects.toThrow(
      L("The server's address is not of the form http://host:port.")
    );
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testWithoutATokenNoServerIsAsked
  // @upstream-differs a machine that never had a server reads nothing, the shell keeping no store
  // of its own; the token connecting is seen on the wire, to a loopback address as to any other
  it("asks no server without a token, and uses the token kept", async () => {
    const { server, location } = await setUp();
    await location.apply();
    expect(location.state).toEqual({ kind: "local" });
    expect(location.root).toBeUndefined();
    await expect(location.connect("http://127.0.0.1:8080", "")).rejects.toThrow(
      L("Enter the server's token.")
    );
    await expect(location.connect("http://127.0.0.1:8080", " \n")).rejects.toThrow(
      L("Enter the server's token.")
    );
    expect(location.state).toEqual({ kind: "local" });
    expect(server.requests).toHaveLength(0);

    await location.connect("http://127.0.0.1:8080", "secret");
    await until("the connection", connected(location));
    expect(server.requests[0]?.headers.Authorization).toBe("Bearer secret");
    await location.connect("http://127.0.0.1:8080", "");
    expect((await location.server())?.token).toBe("secret"); // the kept token is used
    location.close();
  });

  // @web-only the token kept with its address (G151): a crash between the two writes never sends
  // the new token to the server of before
  it("sends a token only to the address it was kept with", async () => {
    const { server, settings, token, location } = await setUp();
    settings.server = "http://old:8080";
    token.kept = "http://old:8080/\nold-token"; // as an earlier build kept it: the address as typed
    expect(await location.server()).toEqual({ url: "http://old:8080", token: "old-token" });

    // The new token is kept with its address, and the process ends before the address is.
    const crash = new Error("the process ended");
    settings.setServerAddress = () => {
      throw crash;
    };
    await expect(location.connect(ADDRESS, "new-token")).rejects.toBe(crash);
    expect(token.kept).toBe(`${ADDRESS}\nnew-token`);
    expect(settings.server).toBe("http://old:8080");

    // After the restart: neither token goes to the old server, and nothing is asked of it.
    location.close();
    const after = new CodeAnalysisLocation({
      settings,
      token,
      files: new MemoryStoreFiles(),
      mirrorsRoot: "/mirrors",
      transport: server.transport,
      clock: new FakeClock(),
      network: new FakeNetwork(),
    });
    expect(await after.server()).toBeUndefined();
    // A token is kept all the same — Remove Token… removes it — but not the server's of the
    // settings.
    expect(await after.hasToken()).toBe(true);
    await after.apply();
    expect(after.state).toEqual({ kind: "refused", reason: FOR_ANOTHER });
    expect(server.requests).toHaveLength(0);
    // Nor is the token kept for another server taken for the old one's when nothing is given.
    await expect(after.connect("http://old:8080")).rejects.toThrow(FOR_ANOTHER);
    expect(server.requests).toHaveLength(0);
    // Connect with nothing typed to the address it was given for uses the token kept for it.
    settings.setServerAddress = MemorySettings.prototype.setServerAddress;
    await after.connect(ADDRESS);
    expect(settings.server).toBe(ADDRESS);
    expect(token.kept).toBe(`${ADDRESS}\nnew-token`);
    expect(await after.server()).toEqual({ url: ADDRESS, token: "new-token" });
    await after.removeToken();
    expect(await after.hasToken()).toBe(false);
    after.close();
  });

  // @web-only the reading of what is kept (G151)
  it("reads back what it keeps, an earlier build's token alone too", () => {
    expect(CodeAnalysisLocation.keptPair(`${ADDRESS}\nsecret`)).toEqual({
      address: ADDRESS,
      token: "secret",
    });
    expect(CodeAnalysisLocation.keptPair(" secret ")).toEqual({ token: "secret" });
    expect(CodeAnalysisLocation.keptPair("secret\n")).toEqual({ token: "secret" });
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheTokenGoesToItsOwnServerAlone
  // @upstream-differs the tab's half is the tab's test
  it("sends the kept token to its own server alone", async () => {
    const { server, settings, location } = await setUp();
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    await expect(location.connect("http://elsewhere:1", "")).rejects.toThrow(FOR_ANOTHER);
    expect(settings.server).toBe(ADDRESS); // a refusal changes nothing
    expect(location.state.kind).toBe("connected");
    // The same server written another way is the same server.
    await location.connect(`${ADDRESS.toUpperCase().replace("HTTP", "http")}/`);
    expect((await location.server())?.token).toBe("secret");

    // The address changed behind the app's back.
    const asked = server.requests.length;
    settings.server = "http://elsewhere:1";
    await location.apply();
    expect(await location.server()).toBeUndefined();
    expect(location.state).toEqual({ kind: "refused", reason: FOR_ANOTHER });
    expect(server.requests.slice(asked)).toHaveLength(0);
    await location.connect("http://elsewhere:1", "its own");
    await until("the other server", () => server.requests.length > asked);
    for (const request of server.requests.slice(asked)) {
      expect(request.headers.Authorization).toBe("Bearer its own");
    }
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testNoTokenGoesInTheClearToAPublicName
  it("sends no token in the clear to a public name", async () => {
    const { server, settings, token, location } = await setUp();
    await location.connect(ADDRESS, "secret");
    const kept = token.kept;
    for (const name of ["http://example.invalid:8780", "http://bserver.local"]) {
      await expect(location.connect(name, "another")).rejects.toThrow("https://");
      expect(token.kept).toBe(kept);
      expect(settings.server).toBe(ADDRESS);
    }
    const asked = server.requests.length;
    token.kept = CodeAnalysisLocation.keptText("http://example.invalid", "secret");
    settings.server = "http://example.invalid";
    await location.apply();
    expect(await location.server()).toBeUndefined();
    expect(location.remote).toBeUndefined();
    expect(location.state).toMatchObject({
      kind: "refused",
      reason: expect.stringContaining("https://"),
    });
    expect(server.requests.slice(asked)).toHaveLength(0);
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAnEarlierBuildsTokenStaysConnected
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/KeptServerTokenTests.swift#KeptServerTokenTests.testAnEarlierBuildsTokenTakesTheAddressItWasUsedWith
  it("goes on with a token an earlier build kept without an address", async () => {
    const { settings, token, location } = await setUp();
    settings.server = ADDRESS;
    token.kept = "secret";
    await location.apply();
    await until("the connection", connected(location));
    expect(token.kept).toBe(`${ADDRESS}\nsecret`);
    settings.server = "http://elsewhere:1";
    await location.apply();
    expect(token.kept).toBe(`${ADDRESS}\nsecret`); // only once
    expect(location.state.kind).toBe("refused");
    location.close();
  });

  describe("the ByteRipper server and the person's own", () => {
    const BUILT_IN = "http://built-in:8080";

    /** A build that comes with a server, on the files and settings of `set`. */
    async function withByteRipper(server = BUILT_IN) {
      const set = await setUp();
      const byteRipperToken = new MemoryToken();
      const location = new CodeAnalysisLocation({
        settings: set.settings,
        token: set.token,
        byteRipper: { server, token: byteRipperToken },
        files: set.files,
        mirrorsRoot: "/mirrors",
        transport: set.server.transport,
        clock: set.clock,
        network: set.network,
      });
      return { ...set, first: set.location, location, byteRipperToken };
    }

    // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAnUpdateKeepsTheAddressAndTheToken
    it("keeps an earlier build's address and token over an update", async () => {
      const { first, location } = await withByteRipper();
      await first.connect(ADDRESS, "secret");
      first.close();
      expect(location.choice).toBe("own");
      expect((await location.server())?.url).toBe(ADDRESS);
      await location.apply();
      await until("the connection", connected(location));
      expect(location.serverName).toBe(ADDRESS);
      location.close();
    });

    // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testANewInstallationHasTheByteRipperServerAndDoesNotShowItsAddress
    it("has the ByteRipper server chosen when new, asks it nothing, and never shows its address", async () => {
      const { server, goDown, location } = await withByteRipper();
      await location.apply();
      expect(location.choice).toBe("byteripper");
      expect(await location.server()).toBeUndefined();
      expect(location.state).toEqual({ kind: "local" });
      expect(server.requests).toHaveLength(0);
      await location.connectToByteRipper("secret");
      await until("the connection", connected(location));
      expect(await location.hasByteRipperToken()).toBe(true);
      expect(location.serverName).not.toContain("built-in");
      goDown();
      await location.apply();
      await until("the failure", () => location.state.kind === "unreachable");
      expect(JSON.stringify(location.state)).not.toContain("built-in");
      location.close();
    });

    // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testEachServerKeepsItsOwnToken
    it("keeps each server's own token", async () => {
      const { first, server, location } = await withByteRipper();
      await first.connect(ADDRESS, "secret");
      first.close();
      const asked = server.requests.length;
      await location.choose("byteripper");
      expect(location.choice).toBe("byteripper");
      expect(await location.server()).toBeUndefined(); // the own server's token is not this one's
      await expect(location.connectToByteRipper("")).rejects.toThrow(
        L("Enter the server's token.")
      );
      await location.connectToByteRipper("the built-in's");
      expect(await location.server()).toEqual({
        url: BUILT_IN,
        token: "the built-in's",
        hidesAddress: true,
      });
      await location.choose("own");
      expect(await location.server()).toEqual({ url: ADDRESS, token: "secret" });
      await until("the connection", connected(location));
      await location.choose("byteripper");
      expect((await location.server())?.token).toBe("the built-in's");
      await location.removeToken();
      expect(await location.server()).toBeUndefined();
      await location.choose("own");
      expect((await location.server())?.token).toBe("secret");
      for (const request of server.requests.slice(asked)) {
        expect(request.headers.Authorization).toBe(
          request.url.startsWith(BUILT_IN) ? "Bearer the built-in's" : "Bearer secret"
        );
      }
      location.close();
    });

    // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAByteRipperTokenWithoutItsAddressIsNotUsed
    it("uses no ByteRipper token without its address", async () => {
      const { byteRipperToken, location } = await withByteRipper();
      byteRipperToken.kept = "secret";
      await location.apply();
      expect(await location.server()).toBeUndefined();
      expect(await location.hasByteRipperToken()).toBe(false);
      expect(byteRipperToken.kept).toBe("secret");
      location.close();
    });

    // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheOtherServersCopyIsNotShown
    it("does not show the other server's copy", async () => {
      const { first, goDown, location } = await withByteRipper();
      await first.connect(ADDRESS, "secret");
      await until("the connection", connected(first));
      first.close();
      goDown();
      await location.choose("byteripper");
      expect(location.root).toBeUndefined();
      await location.choose("own");
      expect(location.root).toBeDefined();
      // Nor where it has a token and has never answered.
      await location.connectToByteRipper("the built-in's");
      expect(location.root).toBeUndefined();
      location.close();
    });

    it("tells a redirect of the ByteRipper server without asking for an address", async () => {
      const moved = new RemoteStoreFailure({
        kind: "refused",
        status: 302,
        message: "",
        rights: [],
      });
      expect(CodeAnalysisLocation.stateFor(moved, "byteripper")).toEqual({
        kind: "refused",
        reason: L("The server redirects to another address, and the token is not sent there."),
      });
      expect(CodeAnalysisLocation.stateFor(moved)).toMatchObject({
        reason: expect.stringContaining("Enter the server's own address."),
      });
    });

    // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testWithoutAByteRipperServerThereIsNoChoice
    it("has no choice in a build without one", async () => {
      const { location, settings } = await setUp();
      await location.choose("byteripper");
      expect(location.choice).toBe("own");
      expect(settings.choice).toBeUndefined();
    });
  });

  // @web-only `apply` awaits the disk where upstream's does not: a choice made meanwhile wins
  it("lets a later connection keep its mirror when an earlier apply without a token resumes", async () => {
    const files = new HeldFiles();
    const { server, settings, token, location } = await setUp({ files });
    await writeAnalysis(server.store, module("first"), recipe, artifact(1));
    const root = StoreMirror.root(server.storeID, "/mirrors");
    await files.makeDirectory(root);
    settings.store = server.storeID;
    settings.server = ADDRESS;

    // Without a token: the apply waits on the disk, looking for the copy.
    files.held = true;
    const stale = location.apply();
    await until("the look for the copy", () => files.waits === 1);
    // A token arrives meanwhile: the mirror is registered at the same root.
    token.kept = "secret";
    files.held = false;
    const fresh = location.apply();
    await until("the mirror's root", () => location.root === root);
    files.release();
    await stale;
    await fresh;

    // The stale apply registered nothing: what the mirror lacks is still asked of the server.
    const store = await ContentStore.open(files, root, { create: false });
    const asked = server.requests.length;
    const manifest = await server.store.analysis(module("first").sha256, recipe.id);
    expect(manifest).toBeDefined();
    if (manifest === undefined) return;
    expect(await store.object(manifest.artifact.sha256)).toBeInstanceOf(Uint8Array);
    expect(server.requests.length).toBeGreaterThan(asked);
    expect(location.state.kind).not.toBe("local");
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheCloudFollowsTheServer
  it("follows the server going", async () => {
    const { feed, goDown, location, states } = await setUp();
    expect(location.state).toEqual({ kind: "local" }); // no server to speak of

    await location.connect(ADDRESS, "secret");
    expect(states[0]).toEqual({ kind: "connecting" });
    await until("the connection", connected(location));
    await until("the feed's long poll", () => feed.polls === 1);

    goDown();
    feed.fail(new Error("The network connection was lost."));
    await until("the loss", () => location.state.kind === "unreachable");
    expect(location.state).toEqual({
      kind: "unreachable",
      reason: L("The server does not answer: %1$@", `${ADDRESS}: The network connection was lost.`),
    });

    await location.removeToken();
    expect(location.state).toEqual({ kind: "local" });
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testALateHeartbeatIsADoubtThenALostConnection
  // @upstream-differs a second stream is opened beside the quiet one, and the next beat comes on both
  it("takes a late heartbeat for a doubt, then for a lost connection", async () => {
    const { heart, clock, location, states } = await setUp();
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    await until("the heartbeat", () => heart.listeners === 1);
    heart.beat();
    await Promise.resolve();

    // Checked each second: nothing says so but what silence then means.
    clock.advance(HeartbeatWatch.doubtfulAfter + 1);
    expect(location.isServerDoubtful).toBe(true);
    expect(states.at(-1)).toEqual({ kind: "connected", store: "store-one" });

    await until("a second stream", () => heart.listeners === 2);
    heart.beat();
    await until("the next beat", () => !location.isServerDoubtful);

    clock.advance(HeartbeatWatch.lostAfter + 1);
    expect(location.state).toEqual({
      kind: "unreachable",
      reason: L("The server's heartbeat has stopped."),
    });
    expect(location.isServerDoubtful).toBe(false);
    // The feed connects again at once: the server is up, and the heartbeat said otherwise.
    await until("connecting again", connected(location));
    location.close();
  });

  // @web-only a stream through a relay may die without a word, all else going on
  it("opens a new stream for one gone quiet, and does not lose the connection for it", async () => {
    const { server, heart, clock, location, states } = await setUp();
    const heartbeats = (): number =>
      server.requests.filter((request) => pathOf(request) === "heartbeat").length;
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    await until("the heartbeat", () => heart.listeners === 1);
    heart.beat();
    await until("a turn", () => true);
    // Each stream beats once, as the server does when asked, and is dead from then on.
    for (let stream = 2; stream <= 6; stream++) {
      clock.advance(HeartbeatWatch.doubtfulAfter);
      await until("a second stream", () => heartbeats() === stream && heart.listeners === 2);
      heart.beatOnNewest();
      await until("the first let go", () => heart.listeners === 1);
      expect(location.isServerDoubtful).toBe(false);
    }
    expect(location.state.kind).toBe("connected");
    expect(states.filter((state) => state.kind === "unreachable")).toEqual([]);
    location.close();
    expect(heart.listeners).toBe(0);
  });

  // @web-only a relay that holds the beats back hands them over late on any stream
  it("keeps a stream whose beats come late together, and opens others ever more seldom", async () => {
    const { server, heart, clock, location, states } = await setUp();
    const heartbeats = (): number =>
      server.requests.filter((request) => pathOf(request) === "heartbeat").length;
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    await until("the heartbeat", () => heart.listeners === 1);
    const settled = async () => {
      for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    };
    for (let second = 1; second <= 240; second++) {
      clock.advance(1);
      await settled();
      expect(heart.listeners).toBeLessThanOrEqual(2);
      if (second % 12 === 0) heart.beatOnOldest();
      await settled();
    }
    expect(states.filter((state) => state.kind === "unreachable")).toEqual([]);
    expect(heart.listeners).toBe(1);
    expect(heartbeats()).toBeLessThanOrEqual(8);
    location.close();
  });

  // @web-only the poll asked again may bring nothing: what the one cut had copied is news all the same
  it("tells of what a poll copied before it was cut", async () => {
    const { server, feed, heart, clock, location, changes } = await setUp();
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    await until("the heartbeat", () => heart.listeners === 1);
    await until("the feed's long poll", () => feed.polls === 1);
    heart.beat();
    const usual = server.override;
    let cut = false;
    server.override = (request) => {
      if (pathOf(request) !== "library" || cut) return usual?.(request);
      cut = true;
      return answer(502);
    };
    await writeAnalysis(server.store, module("new"), recipe, artifact(1));
    const told = changes.length;
    server.changes = {
      store: server.storeID,
      epoch: "another",
      seq: server.seq,
      modules: [],
      resync: true,
    };
    feed.answer();
    await until("the cut", () => cut);
    for (let turn = 0; turn < 200; turn++) await Promise.resolve();
    expect(location.state.kind).toBe("connected");
    expect(changes.length).toBe(told);
    clock.advance(2);
    await until("the poll asked again", () => feed.polls === 1);
    feed.answer();
    await until("the word of it", () => changes.length > told);
    expect(changes.at(-1)).toBeUndefined();
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAPollThatFailsInPassingIsNoLostServer
  it("asks the feed again when a poll is cut while the server is heard, a few times", async () => {
    const { server, feed, heart, clock, location } = await setUp();
    const hellos = (): number =>
      server.requests.filter((request) => pathOf(request) === "hello").length;
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    await until("the heartbeat", () => heart.listeners === 1);
    await until("the feed's long poll", () => feed.polls === 1);
    const before = hellos();
    const settled = async () => {
      for (let turn = 0; turn < 200; turn++) await Promise.resolve();
    };
    for (let cut = 1; cut <= 3; cut++) {
      heart.beat();
      await settled();
      feed.fail(new Error("The network connection was lost."));
      await settled();
      expect(location.state.kind).toBe("connected");
      clock.advance(2);
      await until("the next poll", () => feed.polls === 1);
    }
    expect(hellos()).toBe(before);
    // Cut every time, it is a lost connection whatever beats.
    heart.beat();
    await settled();
    feed.fail(new Error("The network connection was lost."));
    await until("the loss", () => location.state.kind === "unreachable");
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheMacsNetworkGoingIsALostConnection
  it("takes the machine's network going for a lost connection, and reconnects when it returns", async () => {
    const { network, goDown, comeBack, server, location } = await setUp();
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));

    goDown();
    network.set(false);
    expect(location.state).toEqual({
      kind: "unreachable",
      reason: L("This PC has no network connection."),
    });
    const hellos = (): number =>
      server.requests.filter((request) => pathOf(request) === "hello").length;
    await until("the failed attempt", () =>
      location.state.kind === "unreachable"
        ? location.state.reason !== L("This PC has no network connection.")
        : false
    );

    // Back before the pause is over: the feed connects now, the clock not moved.
    comeBack();
    const before = hellos();
    network.set(true);
    await until("connecting again", connected(location));
    expect(hellos()).toBe(before + 1);
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAServerWithNoHeartbeatKeepsTheCloudBrown
  it("keeps a server with no heartbeat doubtful, and never calls it lost for that", async () => {
    const { server, clock, location } = await setUp({ heartbeat: false });
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    await until("the refusal of the heartbeat", () => location.serverHasNoHeartbeat);
    clock.advance(1);
    expect(location.isServerDoubtful).toBe(true);
    location.checkHeartbeat(clock.later(HeartbeatWatch.lostAfter * 10));
    expect(location.state.kind).toBe("connected");
    expect(location.isServerDoubtful).toBe(true);

    // Asked again a minute later: that server may have been updated.
    const heartbeats = (): number =>
      server.requests.filter((request) => pathOf(request) === "heartbeat").length;
    const asked = heartbeats();
    clock.advance(58); // a second has gone already
    await until("a turn", () => true);
    expect(heartbeats()).toBe(asked);
    clock.advance(1);
    await until("asking again", () => heartbeats() === asked + 1);
    location.close();
  });

  // @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.listen
  it.each([429, 502, 503, 504])(
    "asks for the heartbeat again soon after a %i, and does not call the server an older one",
    async (status) => {
      const { server, clock, location } = await setUp();
      const usual = server.override;
      let busy = true;
      server.override = (request) =>
        busy && pathOf(request) === "heartbeat" ? answer(status) : usual?.(request);
      const heartbeats = (): number =>
        server.requests.filter((request) => pathOf(request) === "heartbeat").length;
      await location.connect(ADDRESS, "secret");
      await until("the connection", connected(location));
      await until("the refusal", () => heartbeats() === 1);
      await until("a turn", () => true);
      expect(location.serverHasNoHeartbeat).toBe(false);
      busy = false;
      clock.advance(5);
      await until("asking again", () => heartbeats() === 2);
      location.close();
    }
  );

  // @web-only upstream's backoff, which no upstream test measures: 2 s, doubled after each failure, up to a minute
  it("waits longer after each failure, up to a minute", async () => {
    const { server, goDown, clock, location } = await setUp();
    goDown();
    await location.connect(ADDRESS, "secret");
    const hellos = (): number =>
      server.requests.filter((request) => pathOf(request) === "hello").length;
    await until("the first attempt", () => location.state.kind === "unreachable");
    const pauses: number[] = [];
    for (let attempt = 0; attempt < 7; attempt++) {
      const before = hellos();
      let waited = 0;
      while (hellos() === before) {
        clock.advance(1);
        waited += 1;
        await until("a turn", () => true);
        for (let turn = 0; turn < 50; turn++) await Promise.resolve();
      }
      pauses.push(waited);
    }
    expect(pauses).toEqual([2, 4, 8, 16, 32, 60, 60]);
    location.close();
  });

  // @web-only the collection at connecting, which upstream's follow runs and no upstream test measures
  it("drops the objects nothing names once it has connected", async () => {
    const { server, files, settings, location } = await setUp();
    settings.store = server.storeID;
    const mirrorRoot = StoreMirror.root(server.storeID, "/mirrors");
    const stray = await (await ContentStore.open(files, mirrorRoot)).putObject(
      encodeUtf8("named by nothing")
    );
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    const reader = await ContentStore.open(files, mirrorRoot, { create: false });
    await until("the collection", () => true);
    for (let turn = 0; turn < 200; turn++) await Promise.resolve();
    expect(await files.kind(reader.objectsURL)).toBe("directory");
    reader.objectSource = undefined;
    expect(await reader.hasObject(stray)).toBe(false);
    location.close();
  });

  // @web-only a feed that starts over copies everything, and tells the readers that anything may have changed
  it("says anything may have changed when the feed starts over", async () => {
    const { server, feed, location, changes } = await setUp();
    await location.connect(ADDRESS, "secret");
    await until("the connection", connected(location));
    await until("the feed's long poll", () => feed.polls === 1);
    await writeAnalysis(server.store, module("new"), recipe, artifact(1));
    server.epoch = "epoch-two";
    server.changes = {
      store: server.storeID,
      epoch: "epoch-two",
      seq: 0,
      modules: [],
      resync: true,
    };
    feed.answer();
    await until("the copy", () => changes.length === 2);
    expect(changes).toEqual([undefined, undefined]);

    // A long poll that ends with nothing new says nothing.
    await until("the next long poll", () => feed.polls === 1);
    feed.answer();
    await until("the one after", () => feed.polls === 1);
    expect(changes).toHaveLength(2);
    location.close();
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testWhatTheDumpBarSaysOfCodeThatDidNotCome
  // @upstream-differs "this PC" for "this Mac" (the owner's decision, 2026-12-18)
  it("says what the dump bar says of code that did not come", () => {
    const gone = new RemoteStoreFailure({ kind: "unreachable", text: "gone" });
    const refused = new RemoteStoreFailure({
      kind: "refused",
      status: 500,
      message: "no",
      rights: [],
    });
    const absent = new RemoteStoreFailure({
      kind: "refused",
      status: 404,
      message: "",
      rights: [],
    });
    const corrupt = new CodeAnalysisError({ kind: "objectCorrupt", text: "ab" });
    const missing = new CodeAnalysisError({ kind: "objectMissing", text: "ab" });
    const revision = (error: unknown, onServer = true) =>
      CodeAnalysisLocation.revisionProblem(54, error, onServer);
    expect(revision(gone)).toBeUndefined();
    expect(revision(corrupt)).toBe(L("The code of revision r%1$@ on the server is damaged.", "54"));
    expect(revision(absent)).toBe(L("The server does not hold the code of revision r%1$@.", "54"));
    expect(revision(missing)).toBe(L("The server does not hold the code of revision r%1$@.", "54"));
    expect(revision(refused)).toBe(
      L("The server refused the code of revision r%1$@: %2$@", "54", "no")
    );
    expect(revision(corrupt, false)).toBe(
      L("The code of revision r%1$@ in the analysis store on this PC is damaged.", "54")
    );
    expect(revision(missing, false)).toBe(
      L("The analysis store on this PC does not hold the code of revision r%1$@.", "54")
    );

    const analysis = (error: unknown, onServer = true) =>
      CodeAnalysisLocation.analysisProblem(error, onServer);
    expect(analysis(gone)).toBeUndefined();
    expect(analysis(corrupt)).toBe(L("The code of this analysis on the server is damaged."));
    expect(analysis(absent)).toBe(L("The server does not hold the code of this analysis."));
    expect(analysis(refused)).toBe(L("The server refused the code of this analysis: %1$@", "no"));
    expect(analysis(missing)).toBe(L("The server does not hold the code of this analysis."));
    expect(analysis(corrupt, false)).toBe(
      L("The code of this analysis in the analysis store on this PC is damaged.")
    );
    expect(analysis(missing, false)).toBe(
      L("The analysis store on this PC does not hold the code of this analysis.")
    );
  });

  // @web-only the disk's failures are told in general words, the store's other refusals as they are
  it("tells a refusal of the store apart from a failure of the disk", () => {
    const name = new CodeAnalysisError({ kind: "invalidName", text: "NUL" });
    expect(CodeAnalysisLocation.stateFor(name)).toEqual({
      kind: "unreachable",
      reason: "The analyses could not be copied: NUL is not a store name",
    });
    const disk = new CodeAnalysisError({ kind: "io", text: "/mirrors/x: EACCES" });
    expect(CodeAnalysisLocation.describe(disk)).toBe(
      "The copy of the analyses on this PC could not be read or written."
    );
    expect(CodeAnalysisLocation.describe(new Error("EIO: read '/mirrors/x'"))).toBe(
      "The copy of the analyses on this PC could not be read or written."
    );
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAMissingRightIsNamed
  it("names a missing right", () => {
    const refusal = new RemoteStoreFailure({
      kind: "refused",
      status: 403,
      message: "this token has no cas.write right",
      rights: ["cas.write"],
    });
    expect(CodeAnalysisLocation.describe(refusal)).toBe(
      L("The token lacks the %1$@ right.", "cas.write")
    );
    expect(CodeAnalysisLocation.stateFor(refusal)).toEqual({
      kind: "refused",
      reason: L("The token lacks the %1$@ right.", "cas.write"),
    });
    expect(
      CodeAnalysisLocation.describe(
        new RemoteStoreFailure({
          kind: "refused",
          status: 403,
          message: "this token has none of the rights cas.write, ghidra.use",
          rights: ["cas.write", "ghidra.use"],
        })
      )
    ).toBe(L("The token lacks the rights %1$@.", "cas.write, ghidra.use"));
    expect(
      CodeAnalysisLocation.describe(
        new RemoteStoreFailure({
          kind: "refused",
          status: 401,
          message: "a bearer token is required",
          rights: [],
        })
      )
    ).toBe(L("The server does not accept the token."));
    const nothing = new RemoteStoreFailure({ kind: "unreachable", text: "nothing listens" });
    expect(CodeAnalysisLocation.stateFor(nothing)).toEqual({
      kind: "unreachable",
      reason: CodeAnalysisLocation.describe(nothing),
    });
  });

  // @web-only the address as text: what upstream's URL(string:) and its scheme and host checks accept
  it("takes an http or https address with a host", () => {
    expect(CodeAnalysisLocation.serverURL("  http://host:8080 ")).toBe("http://host:8080");
    expect(CodeAnalysisLocation.serverURL("HTTPS://[::1]:443/")).toBe("HTTPS://[::1]:443/");
    expect(CodeAnalysisLocation.serverURL("http://user@host")).toBe("http://user@host");
    for (const refused of [
      "",
      "host:8080",
      "ftp://host",
      "http://",
      "http://:8080",
      "not an address",
    ]) {
      expect(CodeAnalysisLocation.serverURL(refused)).toBeUndefined();
    }
  });
});
