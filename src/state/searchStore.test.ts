/**
 * The Smart Search pass, as the store runs it.
 *
 * `smartSearch.test.ts` already proves the order of the attempts. What it
 * cannot see is the pass that *asks* them one at a time across a worker, and
 * that is where the order was lost: a miss on the first attempt was reported
 * as "not found" and took the pass down with it, so a UTF-16 string in a file
 * was never found — its ASCII attempt always misses first.
 *
 * The worker is faked. The point here is which questions get asked and what is
 * concluded from the answers, not the scanning, which `searchEngine.test.ts`
 * covers against upstream's own cases.
 */

import { beforeEach, expect, test, vi } from "vitest";

interface Posted {
  readonly kind: string;
  readonly id: number;
  readonly query?: { readonly pattern: { readonly encoding: string } };
  readonly from?: number;
  readonly direction?: "forward" | "backward";
}

/** Every request the store has sent, in order. */
let posted: Posted[] = [];
/** The encoding the file is pretending to contain; undefined means nothing does. */
let answerFor: string | undefined;

/**
 * A worker over a file that holds the pattern once, at 16, in `answerFor`'s
 * encoding: a scan from before it finds it, as does the wrap from the start, and
 * the index of it is that one match.
 *
 * It replies asynchronously, as a real one does — the pass awaits each reply,
 * and a synchronous answer would hide a bug that only appears when the store's
 * own listener has already run.
 */
class FakeWorker implements Pick<Worker, "addEventListener" | "removeEventListener"> {
  private listeners: ((event: MessageEvent) => void)[] = [];

  addEventListener(_type: string, listener: unknown): void {
    this.listeners.push(listener as (event: MessageEvent) => void);
  }

  removeEventListener(_type: string, listener: unknown): void {
    this.listeners = this.listeners.filter((entry) => entry !== listener);
  }

  postMessage(request: Posted): void {
    posted.push(request);
    const here = request.query?.pattern.encoding === answerFor;
    let replies: unknown[] = [];
    if (request.kind === "firstMatch") {
      const ahead =
        request.direction === "backward" ? (request.from ?? 0) >= 20 : (request.from ?? 0) <= 16;
      const match = here && ahead ? { start: 16, end: 20 } : undefined;
      replies = [{ kind: "first", id: request.id, ...(match ? { match } : {}) }];
    } else if (request.kind === "matchStarts") {
      replies = [
        {
          kind: "batch",
          id: request.id,
          starts: here ? Float64Array.of(16) : new Float64Array(0),
          scannedUpTo: 64,
        },
        { kind: "scanned", id: request.id },
      ];
    }
    queueMicrotask(() => {
      for (const data of replies) {
        for (const listener of [...this.listeners]) listener({ data } as MessageEvent);
      }
    });
  }
}

// Installed before the store is imported, because `ensureWorker` constructs one
// the first time a search runs and keeps it for the life of the module.
(globalThis as { Worker?: unknown }).Worker = FakeWorker;

const {
  barFor,
  closeSearch,
  editQuery,
  hideSearchResults,
  noteSearchEdit,
  openSearch,
  plateMatch,
  resultsFor,
  searchAnchor,
  searchStore,
  selectMatch,
  setSearchEncoding,
  setSmartSearch,
  startSearch,
  stepSearch,
  toggleSearchResults,
} = await import("@/state/searchStore");

/** The pane under test; every assertion here is about pane A's results. */
const paneResults = () => resultsFor(searchStore.getSnapshot(), "a");
/** The tab's own bar: no panel is up, so it is the bar in front. */
const bar = () => barFor(searchStore.getSnapshot());
/**
 * The encodings the pass asked about, in turn: a candidate is a scan from the
 * caret and, failing that, one round the end, so each counts once.
 */
const asked = () =>
  posted
    .filter((request) => request.kind === "firstMatch")
    .map((request) => request.query?.pattern.encoding)
    .filter((encoding, i, all) => i === 0 || all[i - 1] !== encoding);
const { openInPane, workspaceStore } = await import("@/state/workspaceStore");

beforeEach(() => {
  posted = [];
  answerFor = undefined;
  const bytes = new Uint8Array(64);
  openInPane("a", {
    name: "dump.bin",
    size: bytes.length,
    lastModified: 0,
    source: new Blob([bytes]),
  });
});

/** Waits for the pass to settle: each attempt costs a microtask and a turn. */
async function settle(): Promise<void> {
  // A pane's bytes are read from the session host, a message there and one back, each a task of
  // its own: a few rounds of tasks, not one.
  for (let round = 0; round < 8; round++) {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test("a miss on an early encoding does not end the pass", async () => {
  // The bug: ASCII and UTF-8 miss, and the pass stopped before UTF-16 was
  // asked, so a UTF-16 string in the file was reported as absent.
  answerFor = "utf16LE";
  startSearch({ query: "FirmwareVolume", smart: true, encoding: "ascii" });
  await settle();

  // Two scans, not three: "FirmwareVolume" is ASCII, so its UTF-8 encoding is
  // the same bytes and `attemptsFor` folds the two into one attempt. The pass
  // reaching UTF-16 at all is what this test is about.
  expect(asked()).toEqual(["ascii", "utf16LE"]);

  const results = paneResults();
  expect(results.status).toBe("found");
  expect(results.foundEncoding).toBe("utf16LE");
  expect(results.current).toEqual({ start: 16, end: 20 });
});

test("the pass stops at the first encoding that finds anything", async () => {
  answerFor = "ascii";
  startSearch({ query: "FirmwareVolume", smart: true, encoding: "ascii" });
  await settle();

  expect(asked()).toEqual(["ascii"]);
  expect(paneResults().foundEncoding).toBe("ascii");
});

test("not found is reported once every encoding has missed", async () => {
  answerFor = undefined;
  startSearch({ query: "FirmwareVolume", smart: true, encoding: "ascii" });
  await settle();

  // ASCII (standing in for UTF-8 too), then UTF-16 LE, then UTF-16 BE.
  expect(asked().length).toBe(3);
  const results = paneResults();
  expect(results.status).toBe("notFound");
  expect(results.current).toBeUndefined();
});

test("a chosen encoding asks once and does not fall back", async () => {
  answerFor = "utf16LE";
  startSearch({ query: "FirmwareVolume", smart: false, encoding: "ascii" });
  await settle();

  expect(asked()).toEqual(["ascii"]);
  expect(paneResults().status).toBe("notFound");
});

test("an edited document is searched as it reads, not as the file does", async () => {
  // The fake worker never finds anything, so a hit here can only have come from
  // the local scan against the document — which is the point: the worker holds
  // the file, and the file does not have these bytes in it.
  answerFor = undefined;
  const slot = workspaceStore.getSnapshot().panes.a;
  if (slot === undefined) throw new Error("the pane did not open");
  await slot.document.overwrite(8, new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
  expect(slot.document.isDirty).toBe(true);

  startSearch({ query: "DEADBEEF", encoding: "hex", from: 0 });
  await settle();

  expect(posted.filter((request) => request.kind === "firstMatch")).toEqual([]);
  const results = paneResults();
  expect(results.status).toBe("found");
  expect(results.current).toEqual({ start: 8, end: 12 });
});

// Every offset in the set is a guess once the bytes move: the matches go, and
// nothing is searched again until the user asks.
// @upstream ByteRipperTests/FindFlowTests.swift#FindFlowTests.testAnEditEndsTheSession
test("an edit ends the search rather than running it again", async () => {
  vi.useFakeTimers();
  try {
    const slot = workspaceStore.getSnapshot().panes.a;
    if (slot === undefined) throw new Error("the pane did not open");
    await slot.document.overwrite(8, new Uint8Array([0xde, 0xad, 0xbe, 0xef]));

    startSearch({ query: "DEADBEEF", encoding: "hex", from: 0 });
    // The search reads the pane's bytes from the session host, whose answers are not timers.
    await vi.waitFor(() => expect(paneResults().current).toEqual({ start: 8, end: 12 }));

    await slot.document.overwrite(10, new Uint8Array([0x00, 0x00]));
    noteSearchEdit("a", { kind: "overwrite", start: 10, end: 12 });
    await vi.advanceTimersByTimeAsync(500);

    expect(paneResults().status).toBe("idle");
    expect(paneResults().current).toBeUndefined();
    expect(paneResults().matches).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

test("emptying the query leaves the find bar up", () => {
  // Deleting the last character is editing a search, not dismissing one. The
  // bar used to be derived from the query, so it vanished out from under the
  // cursor that was still deleting.
  openSearch();
  startSearch({ query: "DEADBEEF", encoding: "hex" });
  expect(bar().open).toBe(true);

  startSearch({ query: "", encoding: "hex" });
  expect(bar().open).toBe(true);
  expect(paneResults().status).toBe("idle");
  expect(paneResults().matches).toBeUndefined();
});

test("only closing closes it", () => {
  openSearch();
  expect(bar().open).toBe(true);
  closeSearch();
  expect(bar().open).toBe(false);
});

test("opening an already-open bar says so, so the shortcut can start over", () => {
  closeSearch();
  expect(openSearch()).toBe(false);
  expect(openSearch()).toBe(true);
});

test("clicking a result makes it the current match", async () => {
  // Without this the list moved the panes but left the ordinal and the grid
  // pointing at whichever match was current before.
  answerFor = "hex";
  const slot = workspaceStore.getSnapshot().panes.a;
  if (slot === undefined) throw new Error("the pane did not open");
  await slot.document.overwrite(0, new Uint8Array([0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa]));

  startSearch({ query: "AA", encoding: "hex", from: 0 });
  await settle();

  const matches = paneResults().matches;
  if (matches === undefined) throw new Error("the index did not arrive");
  const third = matches.rangeAt(2);
  if (third === undefined) throw new Error("there should be a third match");

  selectMatch("a", third.start);
  expect(paneResults().current).toEqual(third);
  expect(paneResults().status).toBe("found");
});

test("a result that is not a match start is ignored", () => {
  const before = paneResults().current;
  selectMatch("a", 999_999);
  expect(paneResults().current).toEqual(before);
});

test("each pane keeps its own results when the other becomes active", async () => {
  // The list under a dump is a claim about *that* file. Clicking into the other
  // pane does not make it untrue, so it does not clear — which is what the
  // single shared result set used to do.
  const { openInPane, workspaceStore: workspace } = await import("@/state/workspaceStore");
  const bytes = new Uint8Array(64);
  bytes.set([0xde, 0xad], 8);
  openInPane("b", {
    name: "b.bin",
    size: bytes.length,
    lastModified: 0,
    source: new Blob([bytes]),
  });

  answerFor = "hex";
  startSearch({ query: "DEAD", encoding: "hex", pane: "a", from: 0 });
  await settle();
  expect(resultsFor(searchStore.getSnapshot(), "a").status).toBe("found");

  // The user clicks the other pane, and searches it for something else.
  startSearch({ query: "BEEF", encoding: "hex", pane: "b", from: 0 });
  await settle();

  const state = searchStore.getSnapshot();
  expect(resultsFor(state, "b").status).toBe("found");
  // Pane A's results are exactly where they were.
  expect(resultsFor(state, "a").status).toBe("found");
  expect(resultsFor(state, "a").current).toEqual({ start: 16, end: 20 });
  expect(workspace.getSnapshot().panes.b).toBeDefined();
});

test("closing the bar clears every pane's results", () => {
  closeSearch();
  const state = searchStore.getSnapshot();
  for (const pane of ["a", "b"] as const) {
    expect(resultsFor(state, pane).matches).toBeUndefined();
    expect(resultsFor(state, pane).status).toBe("idle");
  }
});

test("what worked replaces what was asked for", async () => {
  // Upstream's reason, and it is about the *next* press: leaving the asked-for
  // encoding standing meant the following search started another pass from it,
  // trying the others again before landing on the one already settled on.
  answerFor = "utf16LE";
  setSmartSearch(true);
  startSearch({ query: "FirmwareVolume", smart: true, encoding: "ascii" });
  await settle();

  expect(paneResults().foundEncoding).toBe("utf16LE");
  expect(bar().encoding).toBe("utf16LE");
});

test("the first attempt is the encoding the bar is showing", async () => {
  // Which, after an adoption, is the answer to the last question — so a repeat
  // press asks that one first instead of hunting from the top again.
  answerFor = "utf16LE";
  setSmartSearch(true);
  startSearch({ query: "FirmwareVolume", smart: true, encoding: "utf16LE" });
  await settle();

  expect(asked()[0]).toBe("utf16LE");
  expect(asked()).toHaveLength(1);
});

test("with Smart Search off the encoding is an instruction, not a guess", async () => {
  answerFor = "utf16LE";
  setSmartSearch(false);
  startSearch({ query: "FirmwareVolume", smart: false, encoding: "ascii" });
  await settle();

  expect(asked()).toEqual(["ascii"]);
  // And nothing rewrites what the user chose.
  expect(bar().encoding).toBe("ascii");
  expect(paneResults().status).toBe("notFound");
  setSmartSearch(true);
});

/** Pane A holding DEADBEEF at 8, unsaved, so the scan runs here against it. */
async function deadBeefAtEight(): Promise<void> {
  closeSearch();
  const slot = workspaceStore.getSnapshot().panes.a;
  if (slot === undefined) throw new Error("the pane did not open");
  await slot.document.overwrite(8, new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
  setSearchEncoding("hex");
}

test("a search does not open the results panel on its own", async () => {
  await deadBeefAtEight();
  startSearch({ query: "DEADBEEF", from: 0 });
  await settle();
  expect(paneResults().status).toBe("found");
  expect(paneResults().resultsShown).toBe(false);
});

test("the results button searches a pattern nothing has looked for, and leaves the caret", async () => {
  await deadBeefAtEight();
  toggleSearchResults("DEADBEEF");
  expect(paneResults().resultsShown).toBe(true);
  await settle();

  const results = paneResults();
  expect(results.status).toBe("found");
  // Not a Find Next: nothing became the current match, so nothing moved.
  expect(results.current).toBeUndefined();
  expect(results.matches?.rangeAt(0)).toEqual({ start: 8, end: 12 });
});

test("with the search in hand the button only opens the panel", async () => {
  await deadBeefAtEight();
  startSearch({ query: "DEADBEEF", from: 0 });
  await settle();
  const before = paneResults();

  toggleSearchResults("DEADBEEF");
  const after = paneResults();
  expect(after.resultsShown).toBe(true);
  expect(after.current).toEqual(before.current);
  expect(after.matches).toBe(before.matches);
});

test("pressing it again, or the ×, puts the panel away and keeps the search", async () => {
  await deadBeefAtEight();
  toggleSearchResults("DEADBEEF");
  await settle();
  toggleSearchResults("DEADBEEF");
  expect(paneResults().resultsShown).toBe(false);
  expect(paneResults().matches).toBeDefined();

  toggleSearchResults("DEADBEEF");
  expect(paneResults().resultsShown).toBe(true);
  hideSearchResults("a");
  expect(paneResults().resultsShown).toBe(false);
  expect(paneResults().status).toBe("found");
});

// @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.hide
// @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.init
test("a new pattern typed, and Done, end the showing and leave the panel its list", async () => {
  await deadBeefAtEight();
  toggleSearchResults("DEADBEEF");
  await settle();
  editQuery("DEADBEE");
  expect(paneResults().resultsShown).toBe(true);
  expect(paneResults().matches).toBeUndefined();
  expect(paneResults().listed?.rangeAt(0)).toEqual({ start: 8, end: 12 });

  closeSearch();
  expect(paneResults().resultsShown).toBe(true);
  expect(paneResults().matches).toBeUndefined();
  expect(paneResults().listed?.rangeAt(0)).toEqual({ start: 8, end: 12 });
});

test("an edit of the bytes takes the set and the panel away", async () => {
  await deadBeefAtEight();
  toggleSearchResults("DEADBEEF");
  await settle();
  expect(paneResults().resultsShown).toBe(true);
  noteSearchEdit("a", { kind: "overwrite", start: 8, end: 9 });
  expect(paneResults().resultsShown).toBe(false);
  expect(paneResults().listed).toBeUndefined();
});

test("another file opened into the pane takes its search away", async () => {
  await deadBeefAtEight();
  toggleSearchResults("DEADBEEF");
  await settle();
  closeSearch();
  expect(paneResults().listed).toBeDefined();
  const bytes = new Uint8Array(16);
  openInPane("a", { name: "other.bin", size: 16, lastModified: 0, source: new Blob([bytes]) });
  expect(paneResults().resultsShown).toBe(false);
  expect(paneResults().listed).toBeUndefined();
});

test("a search that finds nothing still opens the panel the button asked for", async () => {
  await deadBeefAtEight();
  setSmartSearch(false);
  toggleSearchResults("CAFEBABE");
  await settle();
  expect(paneResults().status).toBe("notFound");
  expect(paneResults().resultsShown).toBe(true);
  setSmartSearch(true);
});

// A hex pattern is shown back the way a dump prints it — `deadbeef` goes in,
// `DE AD BE EF` stands in the field and in the recents (upstream's
// HexPatternFormattingTests).

const query = () => bar().query;
const mostRecent = () => searchStore.getSnapshot().history[0];

test("a hex search leaves the field in the dump's form", () => {
  startSearch({ query: "deadbeef", smart: false, encoding: "hex" });
  expect(query()).toBe("DE AD BE EF");
});

test("the recents keep the dump's form", async () => {
  answerFor = "hex";
  startSearch({ query: "0xde 0xad", smart: false, encoding: "hex" });
  await settle();
  expect(mostRecent()).toMatchObject({ pattern: "DE AD", encoding: "hex" });
});

test("a smart pass that lands on hex formats the field, and records that", async () => {
  answerFor = "hex";
  startSearch({ query: "deadbeef", smart: true, encoding: "ascii" });
  // Nothing is decided about the text until the pass lands.
  expect(query()).toBe("deadbeef");
  await settle();
  expect(paneResults().foundEncoding).toBe("hex");
  expect(query()).toBe("DE AD BE EF");
  expect(mostRecent()?.pattern).toBe("DE AD BE EF");
});

test("a pass that lands on a text encoding leaves the field alone", async () => {
  answerFor = "ascii";
  startSearch({ query: "root", smart: true, encoding: "ascii" });
  await settle();
  expect(query()).toBe("root");
  expect(mostRecent()?.pattern).toBe("root");
});

test("a hole in a hex pattern is written back as the dump writes bytes", () => {
  startSearch({ query: "24??4d49", smart: false, encoding: "hex" });
  expect(query()).toBe("24 ?? 4D 49");
  expect(bar().problem).toBeUndefined();
});

// Half a byte cannot be masked, and the field says so rather than reading `2?` as something else.
// @upstream ByteRipperTests/FindFlowTests.swift#FindFlowTests.testHalfAByteIsRefusedWithItsOwnReason
test("half a byte is refused with its own reason", () => {
  startSearch({ query: "24 4? 4D", smart: false, encoding: "hex" });
  expect(bar().problem).toBe("?? stands for a whole byte — half a byte cannot be masked.");
  expect(paneResults().status).toBe("failed");
  startSearch({ query: "?? ??", smart: false, encoding: "hex" });
  expect(bar().problem).toBe("A pattern of ?? alone matches everywhere — give at least one byte.");
});

// A selection longer than a match is a stretch the reader marked, not a match stood on: Find Next
// goes on after it, not one byte into it. One no longer than a match is passed by one byte, as
// matches overlap (#33).
// @upstream ByteRipperTests/FindFlowTests.swift#FindFlowTests.testFindNextFromALongSelectionStartsAfterIt
test("Find Next from a long selection starts after it, from a match one byte in", () => {
  expect(searchAnchor({ start: 2, end: 32 }, 2, "forward", 2)).toBe(32);
  expect(searchAnchor({ start: 4, end: 6 }, 4, "forward", 2)).toBe(5);
  expect(searchAnchor({ start: 2, end: 32 }, 2, "backward", 2)).toBe(2);
  expect(searchAnchor({ start: 7, end: 7 }, 7, "forward", 2)).toBe(7);
});

test("typing is not reformatted", () => {
  setSearchEncoding("hex");
  editQuery("deadbe");
  expect(query()).toBe("deadbe");
});

test("Find All formats the field and records the same way", async () => {
  hideSearchResults("a");
  setSmartSearch(false);
  setSearchEncoding("hex");
  answerFor = "hex";
  toggleSearchResults("5aa5f00f");
  await settle();
  expect(query()).toBe("5A A5 F0 0F");
  expect(mostRecent()?.pattern).toBe("5A A5 F0 0F");
  hideSearchResults("a");
  setSmartSearch(true);
});

/** Pane A holding `bytes` from 0, unsaved, so the scan runs here against it. */
async function holding(bytes: readonly number[]): Promise<void> {
  closeSearch();
  const slot = workspaceStore.getSnapshot().panes.a;
  if (slot === undefined) throw new Error("the pane did not open");
  await slot.document.overwrite(0, Uint8Array.from(bytes));
  setSearchEncoding("hex");
}

const standingOn = () => paneResults().current?.start;
/** Where the pane puts the caret on a landing: the start of the match, nothing selected. */
function caretTo(offset: number): void {
  const document = workspaceStore.getSnapshot().panes.a?.document;
  document?.setSelection({ start: offset, end: offset, fileSize: document.size });
}

/** A step, and the landing the pane makes of it: the caret goes to the match. */
async function landed(): Promise<number | undefined> {
  await settle();
  const at = standingOn();
  if (at !== undefined) caretTo(at);
  return at;
}

// Matches overlap: `FF FF` over a run of five 0xFF is four matches, and the steps walk the run a
// byte at a time both ways — on with the bar closed too, from the match the caret stands on.
// @upstream ByteRipperTests/FindFlowTests.swift#FindFlowTests.testOverlappingMatchesAreCountedAndSteppedAByteAtATime
test("overlapping matches are counted and stepped a byte at a time", async () => {
  await holding([0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00]);
  startSearch({ query: "FF FF", from: 0, smart: false, encoding: "hex" });
  expect(await landed()).toBe(1);
  expect(paneResults().matches?.total).toBe(4);

  stepSearch("forward");
  expect(await landed()).toBe(2);
  stepSearch("forward");
  expect(await landed()).toBe(3);
  stepSearch("backward");
  expect(await landed()).toBe(2);

  // A click elsewhere leaves the match: the search steps from the click, not from the match.
  caretTo(0);
  stepSearch("forward");
  expect(await landed()).toBe(1);
  stepSearch("forward");
  expect(await landed()).toBe(2);

  // Done, and Find Next again from the caret the landing left: the match stood on is passed,
  // not found a second time.
  closeSearch();
  stepSearch("forward");
  expect(await landed()).toBe(3);
});

// @upstream ByteRipperTests/FindFlowTests.swift#FindFlowTests.testAHoleInAHexPatternMatchesAnyByte
test("a hole in a hex pattern matches any byte", async () => {
  const bytes = new Array<number>(32).fill(0);
  const put = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
  };
  put(5, "$DMI");
  put(20, "$BMI");
  put(26, "$DMX");
  await holding(bytes);
  startSearch({ query: "24??4d49", from: 0, smart: false, encoding: "hex" });
  await settle();
  expect(query()).toBe("24 ?? 4D 49");
  expect(paneResults().current).toEqual({ start: 5, end: 9 });
  expect(paneResults().matches?.total).toBe(2);
  caretTo(5);
  stepSearch("forward");
  await settle();
  expect(paneResults().current).toEqual({ start: 20, end: 24 });
});

// The bytes a name in the C stands for wear the plate while they are the selection.
test("the plate stands on the bytes pointed at until the selection moves, then on the match", () => {
  const pointed = { start: 0x78, end: 0x7a };
  const match = { start: 0x10, end: 0x14 };
  expect(plateMatch(pointed, { start: 0x78, end: 0x7a }, match)).toBe(pointed);
  expect(plateMatch(pointed, { start: 0x78, end: 0x78 }, match)).toBe(match);
  expect(plateMatch(pointed, { start: 0, end: 0 }, undefined)).toBeUndefined();
  expect(plateMatch(undefined, { start: 0x10, end: 0x14 }, match)).toBe(match);
});
