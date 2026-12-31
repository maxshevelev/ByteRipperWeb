import { describe, expect, it } from "vitest";
import type { CatalogBoard, CatalogModule } from "@/core/codeAnalysis/catalogClient";
import type { CatalogModuleState } from "@/core/codeAnalysis/catalogModuleOpening";
import type { CatalogRead } from "@/core/codeAnalysis/codeAnalysisShell";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { ReviewProgress } from "@/core/codeAnalysis/models";
import type { CodeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import type { CodeAnalysisSnapshot } from "@/state/codeAnalysisStore";
import { createStore } from "@/state/store";
import { AnalysisServerController } from "@/ui/analysisServer/analysisServerController";
import { foundIn } from "@/ui/analysisServer/catalogTree";

/**
 * The Analysis Server tab's tree while the catalogue changes under it: a branch that is open shows
 * its modules after every read, whatever happened to the reads before.
 *
 * @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests
 */

type Asked = {
  op: string;
  ask?: "overview" | "unknown" | "firmware" | "module";
  id?: string;
  module?: string;
  call: string;
};

/** Every microtask there is: the fake answers without a timer. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 50; turn++) await Promise.resolve();
};

const moduleRow = (at: number): CatalogModule => ({
  module: at.toString(16).padStart(64, "0"),
  name: `M${at}`,
  readiness: ReviewProgress.partial,
  revision: 1,
});

/** The server as the shell answers for it: one board, one firmware, its modules. */
class Server {
  modules = 1;
  /** The revision every module is at. */
  revision = 1;
  unknown = 0;
  /** How many of the next reads of a firmware's modules fail. */
  failures = 0;
  /** What the next questions about the boards are answered instead. */
  refusal: CatalogRead<never> | undefined;
  boards: CatalogBoard[] | undefined;
  readonly asked: Asked[] = [];
  /** The questions of the card: where a module is listed, and whether it opens. */
  readonly cardAsked: Asked[] = [];
  /** The firmware every module is listed under; undefined, the question fails. */
  listed: string[] | undefined = ["fw9"];
  /** The description with the translations asked for; undefined, the question fails. */
  described: DescriptionTexts | undefined;
  readonly describedAsked: string[] = [];
  opening: CatalogModuleState = {
    opens: "ready",
    description: DescriptionTexts.make("# What it is"),
  };
  /** The shell refuses the question about a module. */
  refusesCard = false;
  /** While set, the card's questions wait until `release`. */
  cardHeld = false;
  readonly cancelled: string[] = [];
  /** While set, a question about a firmware waits until `release`. */
  held = false;
  private waiting: (() => void)[] = [];

  release(): void {
    this.held = false;
    this.cardHeld = false;
    for (const go of this.waiting.splice(0)) go();
  }

  request = (async (given: Asked): Promise<unknown> => {
    if (given.op === "cancel") {
      this.cancelled.push(given.call);
      return undefined;
    }
    if (given.op === "catalogDescription") {
      this.describedAsked.push(given.module ?? "");
      if (this.described === undefined) throw new Error("down");
      return this.described;
    }
    if (given.op === "catalogModule" || given.ask === "module") {
      this.cardAsked.push(given);
      const { listed, opening } = this;
      if (this.cardHeld) await new Promise<void>((go) => this.waiting.push(go));
      if (given.op === "catalogModule") {
        if (this.refusesCard) throw new Error("refused");
        return opening;
      }
      return listed === undefined
        ? { ok: false, failure: { kind: "other", message: "down" } }
        : { ok: true, value: listed };
    }
    this.asked.push(given);
    const { modules, unknown, revision } = this;
    const rows = (count: number) =>
      Array.from({ length: count }, (_, at) => ({ ...moduleRow(at), revision }));
    if (given.ask === "overview") {
      if (this.refusal !== undefined) return this.refusal;
      return {
        ok: true,
        value: {
          boards: this.boards ?? [
            {
              id: "b",
              board: "NM-D711",
              title: "NM-D711",
              firmware: [
                {
                  id: "fw9",
                  profile: "uefi",
                  version: "H1CN56WW",
                  counts: { mechanical: 0, partial: modules, complete: 0 },
                },
              ],
            },
          ],
          unknown: { mechanical: unknown, partial: 0, complete: 0 },
        },
      };
    }
    if (this.held) await new Promise<void>((go) => this.waiting.push(go));
    if (given.ask === "unknown") return { ok: true, value: rows(unknown) };
    if (this.failures > 0) {
      this.failures -= 1;
      return { ok: false, failure: { kind: "other", message: "down" } };
    }
    return { ok: true, value: rows(modules) };
  }) as unknown as CodeAnalysisBridge["request"];
}

type State = NonNullable<CodeAnalysisSnapshot["status"]>["state"];

function setUp(state: State = { kind: "connected", store: "s" }) {
  const server = new Server();
  const location = createStore<CodeAnalysisSnapshot>({
    available: true,
    status: {
      state,
      doubtful: false,
      serverHasNoHeartbeat: false,
      hasMirror: true,
      agentAccess: { kind: "earlier" },
    },
    settings: {
      serverAddress: "http://stand-in:1",
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: true,
      tokenCanBeKept: true,
    },
    changes: 0,
    changedModules: undefined,
  });
  type Pause = { seconds: number; run: () => void; stopped: boolean };
  const pauses: Pause[] = [];
  /** The pauses before a card's reads, apart from the tree's. */
  const cardPauses: Pause[] = [];
  const heard = new Set<() => void>();
  const translationsHeard = new Set<() => void>();
  /** The modules of the session's panels read again. */
  const panelsAsked: string[] = [];
  const tab = new AnalysisServerController({
    bridge: () => ({
      request: server.request,
      onCatalogue: (callback) => {
        heard.add(callback);
        return () => heard.delete(callback);
      },
      onTranslations: (callback) => {
        translationsHeard.add(callback);
        return () => translationsHeard.delete(callback);
      },
    }),
    location,
    read: async () => ({ ok: false, failure: { kind: "noAnalysis" } }),
    readPanel: async (state) => {
      panelsAsked.push(state.module);
      return { atHand: false };
    },
    after: (seconds, run) => {
      const pause = { seconds, run, stopped: false };
      (seconds < 1 ? cardPauses : pauses).push(pause);
      return () => {
        pause.stopped = true;
      };
    },
  });
  const connection = (next: State, doubtful = false) =>
    location.update((now) => ({
      ...now,
      status: {
        state: next,
        doubtful,
        serverHasNoHeartbeat: false,
        hasMirror: true,
        agentAccess: { kind: "earlier" },
      },
    }));
  const names = () => tab.store.getSnapshot().rows.map((row) => row.node.name);
  const row = (name: string) => {
    const found = tab.store.getSnapshot().rows.find((one) => one.node.name === name);
    if (found === undefined) throw new Error(`no row ${name}`);
    return found;
  };
  const chosen = () =>
    tab.store.getSnapshot().rows.find((one) => one.key === tab.store.getSnapshot().chosen)?.node
      .name;
  const message = () => tab.store.getSnapshot().message;
  /** The server's feed says its catalogue may have changed. */
  const feed = () => {
    for (const hear of heard) hear();
  };
  const card = () => tab.store.getSnapshot().card;
  /** What the card says of where its module is listed. */
  const listedUnder = () => {
    const listed = card()?.listed;
    return listed === undefined ? undefined : foundIn(listed.ids, listed.roots);
  };
  /** The moment before a card's reads passes, unless it was cut short. */
  const cardPause = async () => {
    const pause = cardPauses.at(-1);
    if (pause !== undefined && !pause.stopped) pause.run();
    await settle();
  };
  return {
    server,
    panelsAsked,
    location,
    tab,
    pauses,
    cardPauses,
    cardPause,
    card,
    listedUnder,
    heard,
    translationsHeard,
    feed,
    connection,
    names,
    row,
    chosen,
    message,
  };
}

/** A tab with its one firmware open. */
async function opened() {
  const set = setUp();
  set.tab.refresh();
  await settle();
  set.tab.toggle(set.row("NM-D711"));
  set.tab.toggle(set.row("H1CN56WW"));
  await settle();
  expect(set.names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
  return set;
}

describe("the analysis server's tree while the catalogue changes", () => {
  // @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testAPublishShowsInAnOpenBranch
  it("shows a publish in an open branch, with no word of reading", async () => {
    const { server, tab, names } = await opened();
    const seen: string[][] = [];
    tab.store.subscribe(() => seen.push(names()));
    server.modules = 3;
    tab.loadCatalogue();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1", "M2"]);
    expect(seen.flat()).not.toContain("Reading the modules…");
  });

  // @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testABranchWhoseReadFailedIsReadAsItOpensAgain
  it("reads a branch as it opens again, its read with the catalogue failed", async () => {
    const { server, tab, names } = await opened();
    server.modules = 2;
    server.failures = 1;
    tab.loadCatalogue();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1"]);
  });

  // @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testABranchOpenedDuringAReadOpens
  it("opens a branch opened while the catalogue is read", async () => {
    const { server, tab, names, row } = await opened();
    tab.toggle(row("H1CN56WW"));
    expect(names()).toEqual(["NM-D711", "H1CN56WW"]);
    server.modules = 2;
    tab.loadCatalogue();
    tab.toggle(row("H1CN56WW"));
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1"]);
  });

  // @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testReadsThatReplaceEachOtherLeaveNoBranchReading
  it("lets the last of several reads draw the tree, the ones before ended", async () => {
    const { server, tab, names } = await opened();
    server.held = true;
    const before = server.asked.length;
    for (let count = 2; count <= 6; count++) {
      server.modules = count;
      tab.loadCatalogue();
      await settle();
    }
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
    const calls = [...new Set(server.asked.slice(before).map((one) => one.call))];
    expect(calls.length).toBe(5);
    expect(server.cancelled).toEqual(calls.slice(0, 4));
    server.release();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1", "M2", "M3", "M4", "M5"]);
  });

  // @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testATreeReplacedWhileABranchIsReadShowsItsModules
  it("shows the modules when the tree is replaced while a branch is read", async () => {
    const { server, tab, names } = await opened();
    server.modules = 2;
    server.failures = 1;
    tab.loadCatalogue();
    await Promise.resolve();
    server.held = true;
    await settle();
    server.modules = 3;
    server.failures = 0;
    tab.loadCatalogue();
    server.release();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1", "M2"]);
  });
});

// @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.catalogueMayHaveChanged
describe("the analysis server's tree as the server's feed speaks", () => {
  it("reads the catalogue again a moment later, once for a run of changes, in place", async () => {
    const { server, tab, feed, pauses, names, row, chosen } = await opened();
    tab.choose(row("M0").key);
    const before = server.asked.length;
    server.modules = 3;
    feed();
    feed();
    await settle();
    expect(server.asked.length).toBe(before);
    // The second change puts nothing off: the read already on its way shows it.
    expect(pauses.map(({ seconds, stopped }) => [seconds, stopped])).toEqual([[1, false]]);
    pauses.at(-1)?.run();
    await settle();
    expect(server.asked.slice(before).map((one) => one.ask)).toEqual(["overview", "firmware"]);
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1", "M2"]);
    expect(chosen()).toBe("M0");
    // Nothing is brought on screen: the scroll stays where the person left it.
    expect(tab.store.getSnapshot().reveal).toBeUndefined();
  });

  it("lets a read under way end, then reads again; tries a failed read again", async () => {
    const { server, tab, feed, pauses, names, message } = setUp();
    server.refusal = { ok: false, failure: { kind: "other", message: "down" } };
    tab.refresh();
    feed();
    expect(pauses.map((pause) => pause.seconds)).toEqual([1]);
    pauses.at(-1)?.run();
    // Not cut short, and nothing asked again before it ends.
    expect(server.cancelled).toEqual([]);
    expect(server.asked.length).toBe(1);
    await settle();
    expect(server.asked.map((one) => one.ask)).toEqual(["overview", "overview"]);
    expect(message()).toMatchObject({ kind: "failure" });
    server.refusal = undefined;
    feed();
    expect(pauses.at(-1)?.seconds).toBe(1);
    pauses.at(-1)?.run();
    await settle();
    expect(names()).toEqual(["NM-D711"]);
  });

  // Changes that come faster than the tab waits before a read do not put the read off for as
  // long as they last: a change every 0.4 s, the wait a second.
  // @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testAFeedThatDoesNotRestIsStillRead
  it("is still read under a feed that does not rest", async () => {
    const { server, feed, pauses, names } = await opened();
    server.modules = 2;
    const due = new Map<(typeof pauses)[number], number>();
    const ran = new Set<(typeof pauses)[number]>();
    let now = 0;
    for (let turn = 0; turn < 8 && names().length < 4; turn++) {
      feed();
      for (const pause of pauses) if (!due.has(pause)) due.set(pause, now + pause.seconds);
      now += 0.4;
      for (const [pause, at] of due) {
        if (at > now || pause.stopped || ran.has(pause)) continue;
        ran.add(pause);
        pause.run();
      }
      await settle();
    }
    expect(names(), "read while the changes still came").toEqual([
      "NM-D711",
      "H1CN56WW",
      "M0",
      "M1",
    ]);
  });

  it("reads nothing again once the tab is closed while a read it waits for is under way", async () => {
    const { server, tab, feed, pauses } = await opened();
    server.held = true;
    tab.loadCatalogue();
    feed();
    pauses.at(-1)?.run();
    await settle();
    const before = server.asked.length;
    tab.close();
    server.release();
    await settle();
    expect(server.asked.length).toBe(before);
  });

  it("reads nothing out of reach of the server, nor once the tab is closed", async () => {
    const { server, tab, feed, pauses, heard, connection } = await opened();
    feed();
    const before = server.asked.length;
    connection({ kind: "unreachable", reason: "down" });
    pauses.at(-1)?.run();
    await settle();
    feed();
    expect(pauses.length).toBe(1);
    connection({ kind: "connected", store: "s" });
    await settle();
    expect(server.asked.length).toBeGreaterThan(before);
    feed();
    tab.close();
    expect(pauses.at(-1)?.stopped).toBe(true);
    expect(heard.size).toBe(0);
  });
});

describe("the analysis server's tree", () => {
  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.refresh
  it("reads the boards alone at first, and a firmware's modules when it is opened", async () => {
    const { server, tab, names, row, message } = setUp();
    tab.refresh();
    expect(message()).toEqual({ kind: "reading" });
    // Asked for again while it is read, and once it is shown: read once.
    tab.refresh();
    await settle();
    tab.refresh();
    await settle();
    expect(server.asked.map((one) => one.ask)).toEqual(["overview"]);
    expect(message()).toBeUndefined();
    expect(names()).toEqual(["NM-D711"]);
    server.held = true;
    tab.toggle(row("NM-D711"));
    tab.toggle(row("H1CN56WW"));
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "Reading the modules…"]);
    server.release();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
    expect(server.asked.at(-1)).toMatchObject({ ask: "firmware", id: "fw9" });
    // Shut and opened again, nothing is read again.
    tab.toggle(row("H1CN56WW"));
    tab.toggle(row("H1CN56WW"));
    expect(server.asked.length).toBe(2);
  });

  it("shows Unknown last, only while it holds a module", async () => {
    const { server, tab, names, row } = setUp();
    server.unknown = 2;
    tab.refresh();
    await settle();
    expect(names()).toEqual(["NM-D711", "Unknown"]);
    tab.toggle(row("Unknown"));
    await settle();
    expect(names()).toEqual(["NM-D711", "Unknown", "M0", "M1"]);
    server.unknown = 0;
    tab.loadCatalogue();
    await settle();
    expect(names()).toEqual(["NM-D711"]);
  });

  it("shows an empty catalogue as an empty tree", async () => {
    const { server, tab, names, message } = setUp();
    server.boards = [];
    tab.refresh();
    await settle();
    expect(names()).toEqual([]);
    expect(message()).toBeUndefined();
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.locationChanged
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheTreeStaysWhileTheServerIsAway
  it("keeps the tree while the server is away, and reads it again in place once it is back", async () => {
    const { server, tab, connection, names, message, row } = await opened();
    tab.choose(row("M0").key);
    server.modules = 2;
    connection({ kind: "connecting" });
    expect(message()).toBeUndefined();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
    // The pointer brings the tab forward meanwhile: nothing is asked of a server out of reach.
    const before = server.asked.length;
    tab.refresh();
    expect(server.asked.length).toBe(before);
    connection({ kind: "unreachable", reason: "no answer" });
    expect(message()).toBeUndefined();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
    connection({ kind: "connected", store: "s" });
    // The tree is the server's a moment later, never gone meanwhile, the choice kept.
    expect(message()).toBeUndefined();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1"]);
    expect(tab.store.getSnapshot().chosen).toBe(row("M0").key);
    // A heartbeat late over a tree on screen reads nothing; nor does a change of the mirror.
    const read = server.asked.length;
    connection({ kind: "connected", store: "s" }, true);
    expect(server.asked.length).toBe(read);
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showState
  it("shows no tree to a server that refuses the token, nor with none set", async () => {
    for (const state of [{ kind: "refused", reason: "no" }, { kind: "local" }] as const) {
      const { tab, connection, message } = await opened();
      connection({ kind: "unreachable", reason: "no answer" });
      expect(message()).toBeUndefined();
      connection(state);
      expect(message()).toEqual({ kind: "connection" });
      tab.close();
    }
  });

  it("says that a branch opened while the server is away waits to be read", async () => {
    const { server, tab, connection, row, names } = setUp();
    tab.refresh();
    await settle();
    connection({ kind: "unreachable", reason: "no answer" });
    const asked = server.asked.length;
    tab.toggle(row("NM-D711"));
    tab.toggle(row("H1CN56WW"));
    expect(server.asked.length).toBe(asked);
    expect(tab.store.getSnapshot().rows.at(-1)?.node.kind.kind).toBe("placeholder");
    connection({ kind: "connected", store: "s" });
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.loadCatalogue
  it("shows no kept tree once the catalogue is refused to the token, or is none", async () => {
    for (const failure of [
      { kind: "other", message: "no right", refusesToken: true },
      { kind: "noCatalogue" },
    ] as const) {
      const { server, tab, connection, message } = await opened();
      connection({ kind: "unreachable", reason: "no answer" });
      server.refusal = { ok: false, failure };
      connection({ kind: "connected", store: "s" });
      await settle();
      expect(message()).toEqual({ kind: "failure", failure });
      tab.close();
    }
  });

  // The way back may fail too: the place in the tree is kept.
  it("keeps the tree when the read after a lost connection fails", async () => {
    const { server, connection, names, message, pauses } = await opened();
    connection({ kind: "unreachable", reason: "no answer" });
    server.refusal = { ok: false, failure: { kind: "other", message: "down" } };
    connection({ kind: "connected", store: "s" });
    await settle();
    expect(message()).toBeUndefined();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
    server.refusal = undefined;
    server.modules = 2;
    pauses.at(-1)?.run();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1"]);
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.locationChanged
  it("reads the catalogue once while the server's list is copied behind the connection", async () => {
    const { server, tab, location, names } = setUp({ kind: "connecting" });
    const copying = (copyingList: true | undefined) =>
      location.update(
        ({ status, ...rest }) =>
          ({
            ...rest,
            status: { ...status, state: { kind: "connected", store: "s" }, copyingList },
          }) as never
      );
    copying(true);
    expect(server.asked).toHaveLength(1);
    // The end of the copying is told of while the read goes on: it is not begun again.
    copying(undefined);
    expect(server.asked).toHaveLength(1);
    expect(server.cancelled).toEqual([]);
    await settle();
    expect(names()).toEqual(["NM-D711"]);
    expect(server.asked).toHaveLength(1);
    tab.close();
  });

  it("does not take a change of the mirror for one of the connection", async () => {
    const { server, tab, location } = setUp();
    server.refusal = { ok: false, failure: { kind: "noCatalogue" } };
    tab.refresh();
    await settle();
    location.update((now) => ({ ...now, changes: now.changes + 1 }));
    await settle();
    expect(server.asked.length).toBe(1);
  });

  it("ends the read under way when the connection goes", async () => {
    const { server, tab, connection, names, message } = setUp();
    tab.refresh();
    const [asked] = server.asked;
    connection({ kind: "refused", reason: "no" });
    expect(server.cancelled).toEqual([asked?.call]);
    await settle();
    expect(names()).toEqual([]);
    expect(message()).toEqual({ kind: "connection" });
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.retryLater
  it("tries a failed read again by itself, later each time up to a minute", async () => {
    const { server, tab, pauses, names, message, connection } = setUp();
    server.refusal = { ok: false, failure: { kind: "other", message: "no right" } };
    tab.refresh();
    await settle();
    expect(message()).toEqual({
      kind: "failure",
      failure: { kind: "other", message: "no right" },
    });
    for (let turn = 0; turn < 6; turn++) {
      pauses.at(-1)?.run();
      await settle();
    }
    expect(pauses.map((pause) => pause.seconds)).toEqual([2, 4, 8, 16, 32, 60, 60]);
    // Not while the connection is gone.
    connection({ kind: "connecting" });
    const before = server.asked.length;
    pauses.at(-1)?.run();
    expect(server.asked.length).toBe(before);
    server.refusal = undefined;
    connection({ kind: "connected", store: "s" });
    await settle();
    expect(names()).toEqual(["NM-D711"]);
    // Read: the pause that is left asks nothing.
    const read = server.asked.length;
    pauses.at(-1)?.run();
    expect(server.asked.length).toBe(read);
  });

  it("keeps the tree on screen when a later read fails", async () => {
    const { server, tab, names, message, pauses } = await opened();
    server.refusal = { ok: false, failure: { kind: "other", message: "down" } };
    tab.loadCatalogue();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
    expect(message()).toBeUndefined();
    expect(pauses.length).toBe(1);
  });

  it("says a branch's failure in the branch, and reads it with the catalogue", async () => {
    const { server, tab, names, row, pauses } = setUp();
    tab.refresh();
    await settle();
    tab.toggle(row("NM-D711"));
    server.failures = 1;
    tab.toggle(row("H1CN56WW"));
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "The catalogue could not be read: down"]);
    pauses.at(-1)?.run();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
  });

  it("shows no tree of another version, and asks no more by itself", async () => {
    const { server, tab, names, message, pauses } = await opened();
    server.refusal = { ok: false, failure: { kind: "otherVersion", serverIsNewer: true } };
    tab.loadCatalogue();
    await settle();
    expect(names()).toEqual([]);
    expect(message()).toMatchObject({ kind: "failure", failure: { kind: "otherVersion" } });
    expect(pauses).toEqual([]);
  });

  it("reads an id of half a surrogate pair, and takes an answer it cannot draw for a failed read", async () => {
    const { server, tab, row } = setUp();
    server.boards = [{ id: "b\ud800", board: "B", title: "B", firmware: [] }];
    tab.loadCatalogue();
    await settle();
    expect(row("B").key).toBe("board:b\ud800");

    const other = setUp();
    other.server.refusal = { ok: true, value: {} } as unknown as CatalogRead<never>;
    other.tab.loadCatalogue();
    await settle();
    expect(other.tab.store.getSnapshot().message?.kind).toBe("failure");
  });

  it("takes a question the shell refuses for a failed read", async () => {
    const { tab, message } = (() => {
      const set = setUp();
      set.server.request = (() => Promise.reject(new Error("no such op"))) as never;
      return set;
    })();
    tab.refresh();
    await settle();
    expect(message()).toEqual({
      kind: "failure",
      failure: { kind: "other", message: "no such op" },
    });
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.chooseAgain
  it("chooses the row again after a reload, waiting for its branch, and lets one gone go", async () => {
    const { server, tab, row, chosen, names } = await opened();
    server.modules = 3;
    tab.loadCatalogue();
    await settle();
    tab.choose(row("M2").key);
    expect(tab.store.getSnapshot().reveal).toBe(4);
    // The branch's read with the catalogue fails: the choice waits for the branch's own.
    server.failures = 1;
    tab.loadCatalogue();
    await settle();
    expect(names().length).toBe(5);
    expect(chosen()).toBe("M2");
    server.modules = 1;
    tab.loadCatalogue();
    await settle();
    expect(chosen()).toBeUndefined();
    // A reload brings nothing on screen by itself: the scroll stays.
    expect(tab.store.getSnapshot().reveal).toBeUndefined();
    server.modules = 3;
    tab.loadCatalogue();
    await settle();
    expect(chosen()).toBeUndefined();
  });

  it("walks by the arrows, opening and shutting branches", async () => {
    const { tab, chosen, names } = await opened();
    tab.walk(1);
    expect(chosen()).toBe("NM-D711");
    tab.walk(-1);
    expect(chosen()).toBe("NM-D711");
    tab.walk(1);
    tab.walk(1);
    tab.walk(1);
    expect(chosen()).toBe("M0");
    // ← goes up from a module, then shuts the branch, then goes up again.
    tab.side(false);
    expect(chosen()).toBe("H1CN56WW");
    tab.side(false);
    expect(names()).toEqual(["NM-D711", "H1CN56WW"]);
    tab.side(true);
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
    tab.side(true);
    expect(chosen()).toBe("H1CN56WW");
    tab.side(false);
    tab.side(false);
    expect(chosen()).toBe("NM-D711");
  });

  it("chooses nothing in a branch shut, and opens it as it was left", async () => {
    const { tab, row, chosen, names } = await opened();
    tab.choose(row("M0").key);
    tab.toggle(row("NM-D711"));
    expect(names()).toEqual(["NM-D711"]);
    expect(chosen()).toBeUndefined();
    tab.toggle(row("NM-D711"));
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
  });

  it("lists a firmware under each of its boards, each opened by itself", async () => {
    const { server, tab, names, row } = setUp();
    const firmware = {
      id: "fw",
      profile: "uefi",
      version: "V",
      counts: { mechanical: 0, partial: 1, complete: 0 },
    };
    server.boards = [
      { id: "b1", board: "One", title: "One", firmware: [firmware] },
      { id: "b2", board: "Two", title: "Two", firmware: [firmware] },
    ];
    tab.refresh();
    await settle();
    tab.toggle(row("One"));
    tab.toggle(row("Two"));
    tab.toggle(row("V"));
    await settle();
    expect(names()).toEqual(["One", "V", "M0", "Two", "V"]);
    const keys = tab.store.getSnapshot().rows.map((one) => one.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("ends its reads and its pause with the tab", async () => {
    const { server, tab, row, pauses, connection } = setUp();
    tab.refresh();
    await settle();
    tab.toggle(row("NM-D711"));
    server.failures = 1;
    tab.toggle(row("H1CN56WW"));
    await settle();
    tab.toggle(row("H1CN56WW"));
    server.held = true;
    tab.toggle(row("H1CN56WW"));
    tab.loadCatalogue();
    const calls = server.asked.slice(-2).map((one) => one.call);
    tab.close();
    expect(new Set(server.cancelled)).toEqual(new Set(calls));
    expect(pauses.every((pause) => pause.stopped)).toBe(true);
    connection({ kind: "connecting" });
    connection({ kind: "connected", store: "s" });
    await settle();
    expect(server.asked.length).toBe(4);
  });

  it("does not draw a tree whose branches were read when the connection went", async () => {
    const { server, tab, connection, names, message } = await opened();
    server.modules = 2;
    server.held = true;
    tab.loadCatalogue();
    await settle();
    connection({ kind: "unreachable", reason: "gone" });
    server.release();
    await settle();
    expect(message()).toBeUndefined();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0"]);
  });

  it("opens again a branch opened while another branch's modules were read", async () => {
    const { server, tab, names, row } = setUp();
    server.unknown = 2;
    tab.refresh();
    await settle();
    tab.toggle(row("NM-D711"));
    tab.toggle(row("H1CN56WW"));
    await settle();
    server.held = true;
    tab.loadCatalogue();
    await settle();
    tab.toggle(row("Unknown"));
    server.release();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "Unknown", "M0", "M1"]);
  });

  it("keeps the row a person chooses while the one before waits for its branch", async () => {
    const { server, tab, row, chosen } = await opened();
    tab.choose(row("M0").key);
    server.failures = 1;
    tab.loadCatalogue();
    // Held once the catalogue's own read of the branch has failed: the branch is read again.
    while (server.failures > 0) await Promise.resolve();
    server.held = true;
    await settle();
    expect(chosen()).toBeUndefined();
    tab.choose(row("NM-D711").key);
    server.release();
    await settle();
    expect(chosen()).toBe("NM-D711");
  });

  it("asks nothing more for a branch whose read failed as the tab closed", async () => {
    const { server, tab, row, pauses } = setUp();
    tab.refresh();
    await settle();
    tab.toggle(row("NM-D711"));
    server.failures = 1;
    server.held = true;
    tab.toggle(row("H1CN56WW"));
    tab.close();
    server.release();
    await settle();
    expect(pauses).toEqual([]);
  });
});

/**
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showCard
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.swap
 */
describe("the card of the node chosen", () => {
  it("shows a node at once, the node it stands under with it, and reads nothing for a branch", async () => {
    const { server, tab, row, card, cardPauses } = await opened();
    expect(card()).toBeUndefined();
    tab.choose(row("NM-D711").key);
    expect(card()?.node.name).toBe("NM-D711");
    expect(card()?.parent).toBeUndefined();
    tab.choose(row("H1CN56WW").key);
    expect(card()?.node.name).toBe("H1CN56WW");
    expect(card()?.parent?.name).toBe("NM-D711");
    expect(cardPauses).toEqual([]);
    expect(server.cardAsked).toEqual([]);
  });

  it("reads a module after a moment, both answers shown together", async () => {
    const { server, tab, row, card, cardPauses, cardPause, listedUnder } = await opened();
    server.cardHeld = true;
    tab.choose(row("M0").key);
    expect(card()?.node.name).toBe("M0");
    expect(card()?.read).toBeUndefined();
    expect(server.cardAsked).toEqual([]);
    expect(cardPauses.map((pause) => pause.seconds)).toEqual([0.15]);
    await cardPause();
    const hex = moduleRow(0).module;
    expect(server.cardAsked).toEqual([
      { op: "catalogModule", module: hex, call: expect.any(String) },
      { op: "catalog", ask: "module", id: hex, call: expect.any(String) },
    ]);
    // A question ends the one before it under the same name.
    expect(new Set(server.cardAsked.map((one) => one.call)).size).toBe(2);
    expect(card()?.read).toBeUndefined();
    server.release();
    await settle();
    expect(card()?.read).toEqual({
      opens: "ready",
      description: DescriptionTexts.make("# What it is"),
    });
    expect(listedUnder()).toBe("NM-D711 · H1CN56WW");
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.reloadCardDescription
  it("shows the translations once the server gave them, and those it has later", async () => {
    const { server, tab, row, card, cardPause, translationsHeard } = await opened();
    const inRussian = (text: string): DescriptionTexts => ({
      english: "# What it is",
      translations: { ru: { sections: [{ name: "summary", text }], isStale: false } },
    });
    server.described = inRussian("Первый.");
    tab.choose(row("M0").key);
    await cardPause();
    await settle();
    expect(card()?.read).toEqual({ opens: "ready", description: inRussian("Первый.") });
    server.described = inRussian("Второй.");
    for (const hear of translationsHeard) hear();
    await settle();
    expect(card()?.read?.description).toEqual(inRussian("Второй."));
    // A failure leaves what is shown.
    server.described = undefined;
    for (const hear of translationsHeard) hear();
    await settle();
    expect(card()?.read?.description).toEqual(inRussian("Второй."));
    expect(server.describedAsked).toHaveLength(3);
  });

  it("reads only the module a run of arrows stops at, and ends the reads of one left", async () => {
    const { server, tab, row, card, cardPauses, cardPause } = await opened();
    server.modules = 3;
    tab.loadCatalogue();
    await settle();
    tab.choose(row("M0").key);
    tab.walk(1);
    tab.walk(1);
    expect(cardPauses.map((pause) => pause.stopped)).toEqual([true, true, false]);
    server.cardHeld = true;
    await cardPause();
    const calls = server.cardAsked.map((one) => one.call);
    expect(server.cardAsked[0]?.module).toBe(moduleRow(2).module);
    // The same row again is no other choice.
    tab.choose(row("M2").key);
    expect(server.cancelled).toEqual([]);
    tab.choose(row("H1CN56WW").key);
    expect(server.cancelled).toEqual(calls);
    server.release();
    await settle();
    expect(card()).toEqual({ node: row("H1CN56WW").node, parent: row("NM-D711").node });
  });

  it("says nothing of where a module is listed when that cannot be read", async () => {
    const { server, tab, row, card, cardPause } = await opened();
    server.listed = undefined;
    server.opening = { opens: "noBytes" };
    tab.choose(row("M0").key);
    await cardPause();
    expect(card()?.read).toEqual({ opens: "noBytes" });
    expect(card()?.listed).toBeUndefined();
  });

  // @web-only upstream has it untested, in `AnalysisServerViewController.showState`
  it("is read again when the server's word on its modules' bytes changes", async () => {
    const { server, tab, row, card, cardPause, location } = await opened();
    server.opening = { ...server.opening, opens: "noBytes" };
    tab.choose(row("M0").key);
    await cardPause();
    expect(card()?.read?.opens).toBe("noBytes");
    server.opening = { ...server.opening, opens: "ready" };
    const says = (word: object) =>
      location.update(
        ({ status, ...rest }) => ({ ...rest, status: { ...status, ...word } }) as never
      );
    says({ withholdsModules: true });
    await cardPause();
    expect(card()?.read?.opens).toBe("ready");
    expect(server.cardAsked.filter((one) => one.op === "catalogModule")).toHaveLength(2);
    // The same word again reads nothing.
    says({ withholdsModules: true });
    expect(card()?.read?.opens).toBe("ready");
    tab.close();
  });

  it("asks only what this PC holds while the server is away", async () => {
    const { server, tab, row, card, cardPause, connection } = await opened();
    tab.choose(row("M0").key);
    connection({ kind: "unreachable", reason: "no answer" });
    await cardPause();
    expect(server.cardAsked.map((one) => one.op)).toEqual(["catalogModule"]);
    expect(card()?.read?.opens).toBe("ready");
  });

  it("takes a question the shell refused for no word against the code", async () => {
    const { server, tab, row, card, cardPause } = await opened();
    server.refusesCard = true;
    tab.choose(row("M0").key);
    await cardPause();
    expect(card()?.read).toEqual({ opens: "ready" });
  });

  it("shows no card while the branch its row stands in is read again", async () => {
    const { server, tab, row, card, chosen, cardPause } = await opened();
    tab.choose(row("M0").key);
    await cardPause();
    server.failures = 1;
    server.held = true;
    tab.loadCatalogue();
    await settle();
    // The read with the catalogue fails; the branch, open again, is read by itself.
    server.release();
    server.held = true;
    await settle();
    expect(chosen()).toBeUndefined();
    expect(card()).toBeUndefined();
    server.release();
    await settle();
    expect(chosen()).toBe("M0");
    expect(card()?.node.name).toBe("M0");
  });

  it("shows no card once the row chosen is shut away", async () => {
    const { server, tab, row, card, cardPause } = await opened();
    tab.choose(row("M0").key);
    await cardPause();
    tab.toggle(row("H1CN56WW"));
    expect(card()).toBeUndefined();
    expect(server.cardAsked.length).toBe(2);
  });

  it("stays through a swap that changes nothing of its module, where it is listed read again", async () => {
    const { server, tab, row, card, cardPause, cardPauses, listedUnder } = await opened();
    tab.choose(row("M0").key);
    await cardPause();
    const seen: unknown[] = [];
    tab.store.subscribe(() => seen.push(card()?.read));
    server.modules = 2;
    server.listed = [];
    tab.loadCatalogue();
    await settle();
    expect(seen.every((read) => read !== undefined)).toBe(true);
    expect(cardPauses.length).toBe(1);
    expect(server.cardAsked.map((one) => one.op)).toEqual(["catalogModule", "catalog", "catalog"]);
    expect(listedUnder()).toBe("No board yet");
  });

  it("leaves the card's own reads running through such a swap", async () => {
    const { server, tab, row, card, cardPause } = await opened();
    server.cardHeld = true;
    tab.choose(row("M0").key);
    await cardPause();
    tab.loadCatalogue();
    await settle();
    expect(server.cancelled).toEqual([]);
    server.release();
    await settle();
    expect(card()?.read?.description?.english).toBe("# What it is");
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showListed
  it("keeps the later word on where the module is listed, the first answer coming last", async () => {
    const { server, tab, row, card, cardPause, listedUnder } = await opened();
    server.cardHeld = true;
    tab.choose(row("M0").key);
    await cardPause();
    server.cardHeld = false;
    server.listed = [];
    tab.loadCatalogue();
    await settle();
    expect(listedUnder()).toBe("No board yet");
    server.release();
    await settle();
    expect(card()?.read?.description?.english).toBe("# What it is");
    expect(listedUnder()).toBe("No board yet");
  });

  it("is drawn and read again when a swap changes what its node says", async () => {
    const { server, tab, row, card, cardPause, cardPauses } = await opened();
    tab.choose(row("H1CN56WW").key);
    server.modules = 2;
    tab.loadCatalogue();
    await settle();
    expect(card()?.node.title).toBe("H1CN56WW (2)");
    tab.choose(row("M1").key);
    await cardPause();
    expect(card()?.read).toBeDefined();
    server.revision = 2;
    tab.loadCatalogue();
    await settle();
    expect(card()?.node.kind).toMatchObject({ module: { revision: 2 } });
    expect(card()?.read).toBeUndefined();
    expect(cardPauses.length).toBe(2);
    await cardPause();
    expect(card()?.read).toBeDefined();
    // The module gone from the catalogue: the card with it.
    server.modules = 1;
    tab.loadCatalogue();
    await settle();
    expect(card()).toBeUndefined();
  });

  it("ends its reads and its pause with the tab", async () => {
    const { server, tab, row, cardPause, cardPauses } = await opened();
    tab.choose(row("M0").key);
    tab.close();
    expect(cardPauses.at(-1)?.stopped).toBe(true);
    const again = await opened();
    again.server.cardHeld = true;
    again.tab.choose(again.row("M0").key);
    await again.cardPause();
    again.tab.close();
    expect(again.server.cancelled).toEqual(again.server.cardAsked.map((one) => one.call));
    await cardPause();
    expect(server.cardAsked).toEqual([]);
  });
});

describe("the session's panels still waiting", () => {
  const state = {
    module: "ab".repeat(32),
    code: { manifest: "{}", showsC: true },
    bookmarks: [],
    isRaised: true,
  };

  it("are read once the shell has said how the connection stands", async () => {
    const { tab, location, connection, panelsAsked } = setUp();
    location.update((now) => ({ ...now, status: undefined }));
    tab.session.restorePanels([state]);
    await settle();
    expect(panelsAsked).toEqual([]);
    expect(tab.session.sessionPanels()).toEqual([state]);
    location.update((now) => ({ ...now, changes: 1 }));
    await settle();
    expect(panelsAsked).toEqual([]);
    connection({ kind: "local" });
    await settle();
    expect(panelsAsked).toHaveLength(1);
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.openWaitingPanels
  it("are asked for again once the server answers, and as its catalogue changes", async () => {
    const { tab, connection, location, panelsAsked, heard } = setUp({ kind: "connecting" });
    tab.session.restorePanels([state]);
    await settle();
    expect(panelsAsked).toHaveLength(1);
    connection({ kind: "unreachable", reason: "away" });
    await settle();
    expect(panelsAsked, "nobody answers yet").toHaveLength(1);
    location.update(
      ({ status, ...rest }) =>
        ({
          ...rest,
          status: { ...status, state: { kind: "connected", store: "s" }, copyingList: true },
        }) as never
    );
    await settle();
    expect(panelsAsked, "its list is not here yet").toHaveLength(1);
    location.update(
      ({ status, ...rest }) => ({ ...rest, status: { ...status, copyingList: undefined } }) as never
    );
    await settle();
    expect(panelsAsked).toHaveLength(2);
    for (const one of heard) one();
    await settle();
    expect(panelsAsked).toHaveLength(3);
    expect(tab.session.sessionPanels()).toEqual([state]);
    tab.close();
    expect(tab.session.sessionPanels()).toBeUndefined();
  });
});
