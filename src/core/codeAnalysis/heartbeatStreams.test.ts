import { describe, expect, it } from "vitest";
import { HeartbeatStreams } from "@/core/codeAnalysis/heartbeatStreams";
import { HeartbeatWatch } from "@/core/codeAnalysis/heartbeatWatch";
import { RemoteStoreFailure } from "@/core/codeAnalysis/remoteStore";

const START = new Date(0);
const at = (second: number): Date => new Date(START.getTime() + second * 1000);

/** The streams against a simulated relay, a second at a time. */
describe("the heartbeat's streams", () => {
  /**
   * Runs `seconds` of a connection and counts how often the server is found lost. `hears` says
   * whether a stream `age` seconds old brings a beat at `now`.
   */
  function run(seconds: number, hears: (age: number, now: number) => boolean) {
    const streams = new HeartbeatStreams();
    const watch = new HeartbeatWatch();
    watch.connected(START);
    const born = new Map([[streams.open(START), 0]]);
    let lost = 0;
    let most = 0;
    for (let second = 0; second < seconds; second++) {
      const now = at(second);
      for (const [id, birth] of [...born].sort(([a], [b]) => a - b)) {
        if (!born.has(id) || !hears(second - birth, second)) continue;
        const beat = streams.beat(id, now);
        if (beat.counts) watch.beat(now);
        if (beat.cancel !== undefined) born.delete(beat.cancel);
      }
      const step = streams.tick(now);
      if (step.open !== undefined) born.set(step.open, second);
      if (step.cancel !== undefined) born.delete(step.cancel);
      most = Math.max(most, born.size);
      if (watch.verdict(now) === "lost") {
        lost += 1;
        watch.connected(now);
      }
    }
    return { lost, most };
  }

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testAStreamThatDiesWithoutAWordIsReplacedBeforeTheServerIsLost
  it("replaces a stream that dies without a word before the server is lost", () => {
    // Three beats, then silence, on every stream.
    expect(run(600, (age) => [0, 5, 10].includes(age))).toEqual({ lost: 0, most: 2 });
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testARelayThatHoldsBeatsBackLosesNothing
  it("loses nothing to a relay that holds beats back", () => {
    // A stream's beats come together, every 12 s.
    expect(run(600, (age) => age > 0 && age % 12 === 0)).toEqual({ lost: 0, most: 2 });
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testASilentServerIsStillLost
  it("still finds a silent server lost", () => {
    const { lost, most } = run(120, (_, now) => now <= 20 && now % 5 === 0);
    expect(lost).toBeGreaterThan(0);
    expect(most).toBe(2);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testASecondStreamInVainIsTriedLaterEachTime
  it("lets a second stream that brings nothing go, the next waiting longer each time", () => {
    const streams = new HeartbeatStreams();
    streams.open(START);
    const opened: number[] = [];
    const cancelled: number[] = [];
    for (let second = 0; second < 260; second++) {
      const step = streams.tick(at(second));
      if (step.open !== undefined) opened.push(second);
      if (step.cancel !== undefined) cancelled.push(second);
    }
    expect(opened).toEqual([7, 35, 71, 123, 203]);
    expect(cancelled).toEqual([27, 55, 91, 143, 223]);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testABeatOfAStreamLetGoDoesNotCount
  it("does not count a beat of a stream let go", () => {
    const streams = new HeartbeatStreams();
    const first = streams.open(START);
    const late = at(HeartbeatWatch.doubtfulAfter);
    expect(streams.isHeard(late)).toBe(false);
    const second = streams.tick(late).open as number;
    expect(streams.beat(second, late)).toEqual({ counts: true, cancel: first });
    expect(streams.isHeard(late)).toBe(true);
    expect(streams.beat(first, late).counts).toBe(false);
    // Another stands in its place.
    expect(streams.ended(first, late)).toBe(false);
    expect(streams.ended(second, late)).toBe(true);
    // It was heard just now, though no stream is open.
    expect(streams.isHeard(late)).toBe(true);
    expect(streams.isHeard(at(2 * HeartbeatWatch.doubtfulAfter))).toBe(false);
  });

  // The server is back after a long silence, and the stream opened into it stays dead: a second is
  // opened at once, not after the pause of before.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testAServerBackAfterALongSilenceIsNotLostAgain
  it("does not lose a server again that is back after a long silence", () => {
    const losses = (tells: boolean): number => {
      const streams = new HeartbeatStreams();
      const watch = new HeartbeatWatch();
      const old = streams.open(START);
      const born = new Map<number, number>();
      let lost = 0;
      for (let second = 0; second < 200; second++) {
        const now = at(second);
        if (second === 95) {
          watch.connected(now);
          if (tells) streams.connected();
        }
        // Only streams opened since the server is back bring beats.
        for (const [id, birth] of born) {
          if (id === old || birth < 95 || (second - birth) % 5 !== 0) continue;
          if (streams.beat(id, now).counts) watch.beat(now);
        }
        const step = streams.tick(now);
        if (step.open !== undefined) born.set(step.open, second);
        if (step.cancel !== undefined) born.delete(step.cancel);
        if (second >= 95 && watch.verdict(now) === "lost") {
          lost += 1;
          watch.connected(now);
        }
      }
      return lost;
    };
    expect(losses(true)).toBe(0);
    // The case needs what it tests.
    expect(losses(false)).toBeGreaterThan(0);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testAReplacedStreamIsNoDoubt
  it("replaces a stream that dies before the silence is a doubt", () => {
    const streams = new HeartbeatStreams();
    streams.open(START);
    expect(streams.tick(at(HeartbeatWatch.doubtfulAfter - 1)).open).toBeDefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testTheSecondStandsInForAFirstThatEnds
  it("puts the second in the place of a first that ends", () => {
    const streams = new HeartbeatStreams();
    const first = streams.open(START);
    const late = at(HeartbeatWatch.doubtfulAfter);
    const second = streams.tick(late).open as number;
    expect(streams.ended(first, late)).toBe(false);
    expect(streams.beat(second, late).counts).toBe(true);
    expect(streams.ended(second, late)).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/HeartbeatStreamsTests.swift#HeartbeatStreamsTests.testWhatPassesByItself
  it("knows which failures pass by themselves", () => {
    const refused = (status: number) =>
      new RemoteStoreFailure({ kind: "refused", status, message: "", rights: [] });
    for (const status of [429, 502, 503, 504]) expect(refused(status).isPassing).toBe(true);
    expect(new RemoteStoreFailure({ kind: "unreachable", text: "" }).isPassing).toBe(true);
    for (const status of [401, 403, 404, 500]) expect(refused(status).isPassing).toBe(false);
    expect(new RemoteStoreFailure({ kind: "unexpected", text: "" }).isPassing).toBe(false);
  });
});
