import { describe, expect, it } from "vitest";
import { CatalogBook } from "@/core/codeAnalysis/catalog";
import {
  CatalogClient,
  CatalogOtherVersion,
  CatalogSamePageAgain,
  catalogFirmwareTitle,
  catalogTotal,
  isECModule,
} from "@/core/codeAnalysis/catalogClient";
import { ReviewProgress, SHA256Digest } from "@/core/codeAnalysis/models";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * The catalogue client reads the server's real `code_catalog` answers: the fixtures are the JSON
 * the server's `GhidraHost.catalog` writes — `nodeObject`, `firmwareObject`, `moduleObject`,
 * `countsObject` — written by hand from that code, not the client's own decoding.
 *
 * @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests
 */

/** The error a fake throws in place of a `stale_page` refusal. */
class StalePage extends Error {}

type Json = Record<string, unknown>;

const digest = (text: string): SHA256Digest => SHA256Digest.of(text);

const counts = (mechanical = 0, partial = 0, complete = 0): Json => ({
  mechanical,
  partial,
  complete,
});

/** `moduleObject`: `kind` and `revision` null where absent. `hex` overrides the SHA-256. */
const moduleRow = (
  name: string,
  given: { readiness?: string; kind?: string; revision?: number; hex?: string } = {}
): Json => ({
  module: given.hex ?? digest(name).hex,
  name,
  readiness: given.readiness ?? "complete",
  kind: given.kind ?? null,
  revision: given.revision ?? null,
});

/** `firmwareObject`: `devices` written empty; the client does not read it. */
const firmware = (id: string, given: Json = {}): Json => ({
  id,
  profile: "uefi",
  devices: [],
  counts: counts(),
  version: null,
  chip: null,
  ...given,
});

/** `nodeObject`; `devices` "none" leaves the key out, as an older server does. */
const board = (id: string, title: string, rows: Json[], devices?: Json[] | "none"): Json => ({
  id,
  board: title,
  title,
  model: null,
  firmware: rows,
  ...(devices === "none" ? {} : { devices: devices ?? [] }),
});

const named = (id: string): Json => ({ id, devices: [], version: null });
const link = (id: string): Json => ({
  firmware: named(id),
  by: null,
  account: null,
  at: null,
  quote: null,
});
const source = (id: string): Json => ({
  dump: null,
  file: null,
  firmware: named(id),
  by: "bench-1",
});

const page = (object: Json, given: { version?: number; next?: string } = {}): Uint8Array =>
  encodeUtf8(
    JSON.stringify({
      catalogue_version: given.version ?? CatalogBook.currentSchema,
      next: given.next ?? null,
      ...object,
    })
  );

const overview = (
  boards: Json[],
  unknown: Json = counts(),
  given: { version?: number; next?: string } = {}
): Uint8Array => page({ boards, unknown }, given);

const linked = (
  links: string[],
  given: { version?: number; next?: string; sources?: string[] } = {}
): Uint8Array =>
  page({ links: links.map(link), sources: (given.sources ?? []).map(source) }, given);

/** A fake `code_catalog`: each step in turn, a page or a stale refusal, every request kept. */
class FakeCatalog {
  readonly requests: Json[] = [];
  private readonly steps: readonly (Uint8Array | "stale")[];

  constructor(steps: readonly (Uint8Array | "stale")[]) {
    this.steps = steps;
  }

  call = async (data: Uint8Array): Promise<Uint8Array> => {
    this.requests.push(JSON.parse(decodeUtf8(data)) as Json);
    const step = this.steps[Math.min(this.requests.length, this.steps.length) - 1];
    if (step === undefined || step === "stale") throw new StalePage();
    return step;
  };
}

const client = (fake: FakeCatalog, restarts = false): CatalogClient =>
  restarts
    ? new CatalogClient(fake.call, (error) => error instanceof StalePage)
    : new CatalogClient(fake.call);

const over = (answer: Uint8Array): CatalogClient => client(new FakeCatalog([answer]));

const one = overview([board("b1", "Board One", [])], counts(), { next: "gen.1" });
const two = overview([board("b2", "Board Two", [])]);

const refusal = async (read: Promise<unknown>): Promise<unknown> =>
  read.then(
    () => undefined,
    (error: unknown) => error
  );

describe("the catalogue client", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testOverviewReadsBoardsFirmwareCountsAndTheUnknown
  it("reads the boards, their firmware and counts, and the unknown", async () => {
    const node = board("board-1", "NM-D562", [
      firmware("fw-versioned", { version: "HHCN31WW", counts: counts(0, 1, 2) }),
      firmware("fw-instance", { instance: "BIOS dump" }),
    ]);
    const { boards, unknown } = await over(overview([node], counts(1, 2, 3))).overview();
    expect(boards.length).toBe(1);
    const parsed = boards[0];
    expect(parsed).toMatchObject({ id: "board-1", board: "NM-D562", title: "NM-D562" });
    expect(parsed?.model).toBeUndefined();
    const [versioned, instance] = parsed?.firmware ?? [];
    if (versioned === undefined || instance === undefined) throw new Error("two firmware");
    expect(catalogFirmwareTitle(versioned)).toBe("HHCN31WW");
    expect(versioned.counts).toEqual(counts(0, 1, 2));
    expect(catalogFirmwareTitle(instance)).toBe("BIOS dump");
    expect(unknown).toEqual(counts(1, 2, 3));
    expect(catalogTotal(unknown)).toBe(6);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testPagingReadsEveryPageOnceInTheOrder
  it("reads every page once, in order", async () => {
    const fake = new FakeCatalog([one, two]);
    const { boards } = await client(fake).overview();
    expect(boards.map((each) => each.id)).toEqual(["b1", "b2"]);
    expect(fake.requests).toEqual([{ limit: 200 }, { limit: 200, after: "gen.1" }]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testModulesAndUnknownSendTheirArgumentsAndReadRows
  it("sends each question's arguments and reads the rows", async () => {
    const rows = [
      moduleRow("Mech", { readiness: "mechanical" }),
      moduleRow("Part", { readiness: "partial", revision: 4 }),
      moduleRow("Comp"),
      moduleRow("ECImage", { kind: "EC" }),
    ];
    const asked = new FakeCatalog([page({ firmware: firmware("fw-1", { modules: rows }) })]);
    const parsed = await client(asked).modules("fw-1");
    expect(parsed.map((each) => each.name)).toEqual(["Mech", "Part", "Comp", "ECImage"]);
    expect(parsed.map((each) => each.readiness)).toEqual([
      ReviewProgress.mechanical,
      ReviewProgress.partial,
      ReviewProgress.complete,
      ReviewProgress.complete,
    ]);
    expect(parsed[1]?.revision).toBe(4);
    expect(parsed.map(isECModule)).toEqual([false, false, false, true]);
    expect(asked.requests).toEqual([{ firmware: "fw-1", limit: 200 }]);

    const orphans = new FakeCatalog([
      page({ modules: [moduleRow("Orphan", { readiness: "mechanical" })] }),
    ]);
    const unknown = await client(orphans).unknownModules();
    expect(unknown.map((each) => each.name)).toEqual(["Orphan"]);
    expect(unknown[0]?.revision).toBeUndefined();
    expect(orphans.requests).toEqual([{ unknown: true, limit: 200 }]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testAnotherCatalogueVersionThrowsOtherVersion
  it("refuses a catalogue of another version, saying which side is newer", async () => {
    for (const step of [1, -1]) {
      const version = CatalogBook.currentSchema + step;
      const error = await refusal(over(overview([], counts(), { version })).overview());
      expect(error).toBeInstanceOf(CatalogOtherVersion);
      expect(error).toMatchObject({ server: version, reader: CatalogBook.currentSchema });
      expect((error as CatalogOtherVersion).serverIsNewer).toBe(step > 0);
    }
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testAMalformedModuleOrReadinessThrows
  it("refuses a module that is no SHA-256 and a readiness it does not know", async () => {
    for (const row of [
      moduleRow("Bad", { hex: "not-a-sha-256" }),
      moduleRow("Bad", { readiness: "almost" }),
      // A word every object answers to is no readiness either.
      moduleRow("Bad", { readiness: "toString" }),
    ]) {
      expect(await refusal(over(page({ modules: [row] })).unknownModules())).toBeInstanceOf(Error);
    }
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testAStalePageRestartsTheReadAndEachItemArrivesOnce
  it("starts again from the first page on a stale one", async () => {
    const fake = new FakeCatalog([one, "stale", one, two]);
    const { boards } = await client(fake, true).overview();
    expect(boards.map((each) => each.id)).toEqual(["b1", "b2"]);
    expect(fake.requests.map((each) => each.after)).toEqual([
      undefined,
      "gen.1",
      undefined,
      "gen.1",
    ]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testASecondStalePageReachesTheCaller
  it("lets a second stale page reach the caller", async () => {
    const fake = new FakeCatalog([one, "stale", one, "stale"]);
    expect(await refusal(client(fake, true).overview())).toBeInstanceOf(StalePage);
    expect(fake.requests.length).toBe(4);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testWithoutIsStalePageTheErrorReachesTheCallerAtOnce
  it("restarts nothing when nobody tells a stale page", async () => {
    const fake = new FakeCatalog([one, "stale"]);
    expect(await refusal(client(fake).overview())).toBeInstanceOf(StalePage);
    expect(fake.requests.length).toBe(2);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testOverviewReadsTheDevicesOfABoard
  it("reads a board's devices", async () => {
    const node = board(
      "board-1",
      "NM-D562",
      [firmware("fw-1")],
      [
        { id: "dev-1", vendor: "Lenovo", model: "ThinkPad X1", note: null },
        { id: "dev-2", vendor: null, model: null, note: null },
      ]
    );
    const { boards } = await over(overview([node])).overview();
    expect(boards[0]?.devices).toEqual([
      { id: "dev-1", vendor: "Lenovo", model: "ThinkPad X1" },
      { id: "dev-2" },
    ]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testABoardFromAnOlderServerHasNoDevices
  it("reads a board with no word of its devices", async () => {
    const { boards } = await over(overview([board("board-1", "NM-D562", [], "none")])).overview();
    expect(boards.length).toBe(1);
    expect(boards[0]?.devices).toBeUndefined();
  });

  const inTwo = digest("module-in-two");

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testFirmwareIDsCollectsFromLinks
  it("collects a module's firmware from its links", async () => {
    const fake = new FakeCatalog([linked(["fw-one", "fw-two"])]);
    expect(await client(fake).firmwareIDs(inTwo)).toEqual(new Set(["fw-one", "fw-two"]));
    expect(fake.requests).toEqual([{ module: inTwo.hex, limit: 200 }]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testASourceAloneDoesNotNameAFirmware
  it("takes no firmware from a source alone", async () => {
    const answer = linked(["fw-linked"], { sources: ["fw-source-only"] });
    expect(await over(answer).firmwareIDs(inTwo)).toEqual(new Set(["fw-linked"]));
  });

  // An answer that names its own page as the next one ends the read — and two pages that name
  // each other — in the overview and in a module's firmware alike.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testAPageThatNamesItselfAsTheNextIsAnError
  it("takes a page that leads back to one already read for an error of the answer", async () => {
    const page = (next: string) => ({
      catalogue_version: 1,
      boards: [],
      unknown: counts(),
      next,
    });
    for (const loop of [["gen.1"], ["gen.1", "gen.2"]]) {
      for (const [answer, ask] of [
        [page, (client: CatalogClient) => client.overview()],
        [
          (next: string) => ({ catalogue_version: 1, links: [], next }),
          (client: CatalogClient) => client.firmwareIDs(inTwo),
        ],
      ] as const) {
        let calls = 0;
        const client = new CatalogClient(async () => {
          if (calls > 9) throw new Error("read for ever");
          calls += 1;
          return encodeUtf8(JSON.stringify(answer(loop[(calls - 1) % loop.length] ?? "")));
        });
        const failure = await ask(client).then(
          () => undefined,
          (error: unknown) => error
        );
        expect(failure).toBeInstanceOf(CatalogSamePageAgain);
        expect((failure as Error).message).toBe("catalogue.next: a page already read");
        expect(calls).toBe(loop.length + 1);
      }
    }
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testFirmwareIDSPagesWithAfter
  it("pages a module's links", async () => {
    const fake = new FakeCatalog([linked(["fw-1"], { next: "gen.1" }), linked(["fw-2"])]);
    expect(await client(fake).firmwareIDs(inTwo)).toEqual(new Set(["fw-1", "fw-2"]));
    expect(fake.requests).toEqual([
      { module: inTwo.hex, limit: 200 },
      { module: inTwo.hex, limit: 200, after: "gen.1" },
    ]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testAModuleNoBoardHoldsHasNoFirmwareIDs
  it("answers an empty set for a module no board holds", async () => {
    const fake = new FakeCatalog([linked([])]);
    expect((await client(fake).firmwareIDs(inTwo)).size).toBe(0);
    expect(fake.requests).toEqual([{ module: inTwo.hex, limit: 200 }]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testFirmwareIDsOfAnotherCatalogueVersionThrows
  it("checks the version of a module's answer too", async () => {
    const answer = linked([], { version: CatalogBook.currentSchema + 1 });
    const error = await refusal(over(answer).firmwareIDs(inTwo));
    expect(error).toBeInstanceOf(CatalogOtherVersion);
    expect((error as CatalogOtherVersion).serverIsNewer).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CatalogClientTests.swift#CatalogClientTests.testAFirmwareIDsStalePageRestartsTheRead
  it("starts a module's links again on a stale page", async () => {
    const first = linked(["fw-1"], { next: "gen.1" });
    const fake = new FakeCatalog([first, "stale", first, linked(["fw-2"])]);
    expect(await client(fake, true).firmwareIDs(inTwo)).toEqual(new Set(["fw-1", "fw-2"]));
    expect(fake.requests.map((each) => each.after)).toEqual([
      undefined,
      "gen.1",
      undefined,
      "gen.1",
    ]);
  });
});
