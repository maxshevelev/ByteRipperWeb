import { describe, expect, it } from "vitest";
import type { CatalogBoard, CatalogModule } from "@/core/codeAnalysis/catalogClient";
import type { CatalogRead } from "@/core/codeAnalysis/codeAnalysisShell";
import { ReviewProgress } from "@/core/codeAnalysis/models";
import type { CodeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import type { CodeAnalysisSnapshot } from "@/state/codeAnalysisStore";
import { createStore } from "@/state/store";
import { AnalysisServerController } from "@/ui/analysisServer/analysisServerController";

/**
 * The Analysis Server tab's tree while the catalogue changes under it: a branch that is open shows
 * its modules after every read, whatever happened to the reads before.
 *
 * @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests
 */

type Asked = {
  op: string;
  ask?: "overview" | "unknown" | "firmware";
  id?: string;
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
  unknown = 0;
  /** How many of the next reads of a firmware's modules fail. */
  failures = 0;
  /** What the next questions about the boards are answered instead. */
  refusal: CatalogRead<never> | undefined;
  boards: CatalogBoard[] | undefined;
  readonly asked: Asked[] = [];
  readonly cancelled: string[] = [];
  /** While set, a question about a firmware waits until `release`. */
  held = false;
  private waiting: (() => void)[] = [];

  release(): void {
    this.held = false;
    for (const go of this.waiting.splice(0)) go();
  }

  request = (async (given: Asked): Promise<unknown> => {
    if (given.op === "cancel") {
      this.cancelled.push(given.call);
      return undefined;
    }
    this.asked.push(given);
    const { modules, unknown } = this;
    const rows = (count: number) => Array.from({ length: count }, (_, at) => moduleRow(at));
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
    status: { state, doubtful: false, serverHasNoHeartbeat: false, hasMirror: true },
    settings: { serverAddress: "http://stand-in:1", tokenKept: true, tokenCanBeKept: true },
    changes: 0,
    changedModules: undefined,
  });
  const pauses: { seconds: number; run: () => void; stopped: boolean }[] = [];
  const tab = new AnalysisServerController({
    bridge: () => ({ request: server.request }),
    location,
    after: (seconds, run) => {
      const pause = { seconds, run, stopped: false };
      pauses.push(pause);
      return () => {
        pause.stopped = true;
      };
    },
  });
  const connection = (next: State, doubtful = false) =>
    location.update((now) => ({
      ...now,
      status: { state: next, doubtful, serverHasNoHeartbeat: false, hasMirror: true },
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
  return { server, location, tab, pauses, connection, names, row, chosen, message };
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
  it("puts the connection's state in the tree's place, and reads again once it is back", async () => {
    const { server, tab, connection, names, message, row } = await opened();
    tab.choose(row("M0").key);
    server.modules = 2;
    connection({ kind: "connecting" });
    expect(message()).toEqual({ kind: "connection" });
    // The pointer brings the tab forward meanwhile: nothing is asked of a server out of reach.
    const before = server.asked.length;
    tab.refresh();
    expect(server.asked.length).toBe(before);
    connection({ kind: "unreachable", reason: "no answer" });
    expect(message()).toEqual({ kind: "connection" });
    connection({ kind: "connected", store: "s" });
    // The tree is back at once, and is the server's a moment later, the choice kept.
    expect(message()).toBeUndefined();
    await settle();
    expect(names()).toEqual(["NM-D711", "H1CN56WW", "M0", "M1"]);
    expect(tab.store.getSnapshot().chosen).toBe(row("M0").key);
    // A heartbeat late over a tree on screen reads nothing; nor does a change of the mirror.
    const read = server.asked.length;
    connection({ kind: "connected", store: "s" }, true);
    expect(server.asked.length).toBe(read);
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
    expect(message()).toEqual({ kind: "connection" });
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
