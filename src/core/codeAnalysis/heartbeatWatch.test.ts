import { describe, expect, it } from "vitest";
import { HeartbeatWatch } from "@/core/codeAnalysis/heartbeatWatch";

/** What the silence of a server's heartbeat means, on a clock the test holds. */

const later = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1000);

describe("HeartbeatWatch", () => {
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testWhatSilenceMeans
  it("says what silence means", () => {
    const watch = new HeartbeatWatch();
    const now = new Date(1_800_000_000_000);
    expect(watch.verdict(later(now, 1000))).toBe("alive"); // nothing is connected yet
    watch.connected(now);
    // no beat since connecting
    expect(watch.verdict(later(now, HeartbeatWatch.doubtfulAfter))).toBe("doubtful");
    watch.beat(now);
    expect(watch.verdict(later(now, HeartbeatWatch.interval))).toBe("alive");
    expect(watch.verdict(later(now, HeartbeatWatch.doubtfulAfter))).toBe("doubtful");
    expect(watch.verdict(later(now, HeartbeatWatch.lostAfter))).toBe("lost");
    watch.serverHasNoHeartbeat();
    expect(watch.serverHasNone).toBe(true);
    expect(watch.verdict(now)).toBe("doubtful");
    expect(watch.verdict(later(now, 1000))).toBe("doubtful");
    watch.beat(now);
    expect(watch.verdict(now)).toBe("alive"); // the server was updated
    expect(watch.serverHasNone).toBe(false);
  });

  // @web-only a late beat is a doubt, then a lost connection, and a beat heard again clears both
  it("doubts a late beat, loses a silent server and recovers on the next beat", () => {
    const watch = new HeartbeatWatch();
    const start = new Date(1_800_000_000_000);
    watch.connected(start);
    watch.beat(later(start, 5));
    expect(watch.verdict(later(start, 5 + HeartbeatWatch.doubtfulAfter - 0.001))).toBe("alive");
    expect(watch.verdict(later(start, 5 + HeartbeatWatch.doubtfulAfter + 1))).toBe("doubtful");
    expect(watch.verdict(later(start, 5 + HeartbeatWatch.lostAfter - 0.001))).toBe("doubtful");
    expect(watch.verdict(later(start, 5 + HeartbeatWatch.lostAfter + 1))).toBe("lost");
    watch.beat(later(start, 60));
    expect(watch.verdict(later(start, 61))).toBe("alive");
  });
});
