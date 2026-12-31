import { HeartbeatWatch } from "@/core/codeAnalysis/heartbeatWatch";

/** One stream of the server's heartbeat, by its number. */
interface Stream {
  readonly id: number;
  /** The last beat on it, or the moment it was opened. */
  quietSince: Date;
}

const secondsBetween = (from: Date, to: Date): number => (to.getTime() - from.getTime()) / 1000;

/**
 * The one or two heartbeat streams a client listens on, and which of them to open or let go. Pure:
 * the caller opens the streams and tells what they did.
 *
 * A way through a relay can die without a word. Waiting on such a stream until its request times
 * out would find the server lost again and again while it answers everything else, so a second one
 * is opened beside a stream on which a beat is late. The first is let go only once the second is
 * heard: a relay that holds beats back holds the new stream's back too, and restarting the stream
 * would then never hear one.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.init
 * @upstream-differs a class whose calls change it in place, where upstream's struct is mutated
 */
export class HeartbeatStreams {
  /**
   * The pause after a second stream that brought nothing, longer each time, in seconds: a server
   * counts the streams of an account.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.firstPause
   */
  static readonly firstPause = 8;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.longestPause */
  static readonly longestPause = 60;
  /**
   * A little before the late beat is a doubt (`HeartbeatWatch.doubtfulAfter`), so that a stream
   * replaced in time shows nothing.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.secondAfter
   */
  static readonly secondAfter = 7;

  private first: Stream | undefined;
  private second: Stream | undefined;
  private lastID = 0;
  private lastBeat: Date | undefined;
  private noSecondBefore: Date | undefined;
  private pause = HeartbeatStreams.firstPause;

  /**
   * The caller opens a stream where there is none; its number.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.open
   */
  open(now: Date): number {
    this.lastID += 1;
    this.first = { id: this.lastID, quietSince: now };
    return this.lastID;
  }

  /**
   * The caller gives every stream up. The numbers go on.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.closeAll
   */
  closeAll(): void {
    this.first = undefined;
    this.second = undefined;
    this.lastBeat = undefined;
    this.connected();
  }

  /**
   * The server was just reached: what the silence before it made of the pause is over, and a second
   * stream may be opened at once.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.connected
   */
  connected(): void {
    this.noSecondBefore = undefined;
    this.pause = HeartbeatStreams.firstPause;
  }

  /**
   * Each second: the number of a second stream to open now, and that of one to cancel.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.tick
   */
  tick(now: Date): { readonly open?: number; readonly cancel?: number } {
    const { first, second } = this;
    if (second !== undefined) {
      if (secondsBetween(second.quietSince, now) < HeartbeatWatch.lostAfter) return {};
      this.dropSecond(now);
      return { cancel: second.id };
    }
    if (
      first === undefined ||
      secondsBetween(first.quietSince, now) < HeartbeatStreams.secondAfter ||
      (this.noSecondBefore !== undefined && now < this.noSecondBefore)
    ) {
      return {};
    }
    this.lastID += 1;
    this.second = { id: this.lastID, quietSince: now };
    return { open: this.lastID };
  }

  /**
   * A beat on stream `id`: whether it counts — one of a stream let go does not — and the number of
   * the stream to cancel, now that this one is heard.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.beat
   */
  beat(id: number, now: Date): { readonly counts: boolean; readonly cancel?: number | undefined } {
    const { first, second } = this;
    if (second !== undefined && id === second.id) {
      this.first = { id, quietSince: now };
      this.second = undefined;
      this.lastBeat = now;
      this.pause = HeartbeatStreams.firstPause;
      return { counts: true, cancel: first?.id };
    }
    if (first === undefined || id !== first.id) return { counts: false };
    first.quietSince = now;
    this.lastBeat = now;
    // Only late: a relay may hold beats back and hand them over together.
    if (second !== undefined) this.dropSecond(now);
    return { counts: true, cancel: second?.id };
  }

  /**
   * Stream `id` ended by itself: whether none is left, and the caller opens another.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.ended
   */
  ended(id: number, now: Date): boolean {
    if (id === this.second?.id) {
      this.dropSecond(now);
      return false;
    }
    if (id !== this.first?.id) return false;
    this.first = this.second;
    this.second = undefined;
    return this.first === undefined;
  }

  /**
   * Whether the server was heard just now, whatever became of the stream since: a relay may cut
   * that and a poll together.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/HeartbeatStreams.swift#HeartbeatStreams.isHeard
   */
  isHeard(now: Date): boolean {
    return (
      this.lastBeat !== undefined &&
      secondsBetween(this.lastBeat, now) < HeartbeatWatch.doubtfulAfter
    );
  }

  private dropSecond(now: Date): void {
    this.second = undefined;
    this.noSecondBefore = new Date(now.getTime() + this.pause * 1000);
    this.pause = Math.min(this.pause * 2, HeartbeatStreams.longestPause);
  }
}
