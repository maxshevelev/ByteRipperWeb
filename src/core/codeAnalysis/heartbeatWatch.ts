/**
 * What the silence of a server's heartbeat means.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.Verdict
 */
export type HeartbeatVerdict = "alive" | "doubtful" | "lost";

/**
 * What the silence of a server's heartbeat means (`GET /cas/v1/heartbeat`).
 *
 * A connection that dies without a word — a tunnel, a machine gone to sleep — shows in nothing a
 * client is waiting for until that wait times out. A server that pushes every few seconds shows
 * it in the time since the last beat: one beat late is a doubt, several are a lost connection. A
 * server that has no heartbeat at all stays a doubt: its connection cannot be seen, and it has
 * not been seen to fail.
 *
 * The clock is the caller's: every moment is passed in.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.init
 * @upstream-differs a class whose calls change it in place, where upstream's struct is mutated
 */
export class HeartbeatWatch {
  /**
   * How often a server beats, in seconds.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.interval
   */
  static readonly interval = 5;
  /**
   * One beat missed, with room for a slow network; seconds.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.doubtfulAfter
   */
  static readonly doubtfulAfter = 8;
  /**
   * Long enough that a late beat is not taken for a lost connection; seconds.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.lostAfter
   */
  static readonly lostAfter = 20;

  /**
   * The last beat, or the moment the connection was made; undefined before it was.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.heard
   */
  private heard: Date | undefined;
  private hasNone = false;

  /**
   * The server refused to send a heartbeat: one from before it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.serverHasNone
   */
  get serverHasNone(): boolean {
    return this.hasNone;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.beat */
  beat(now: Date): void {
    this.heard = now;
    this.hasNone = false;
  }

  /**
   * The connection was just made: the silence is counted from here.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.connected
   */
  connected(now: Date): void {
    this.heard = now;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.serverHasNoHeartbeat */
  serverHasNoHeartbeat(): void {
    this.hasNone = true;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatWatch.swift#HeartbeatWatch.verdict */
  verdict(now: Date): HeartbeatVerdict {
    if (this.hasNone) return "doubtful";
    if (this.heard === undefined) return "alive";
    const silence = (now.getTime() - this.heard.getTime()) / 1000;
    if (silence >= HeartbeatWatch.lostAfter) return "lost";
    return silence >= HeartbeatWatch.doubtfulAfter ? "doubtful" : "alive";
  }
}
