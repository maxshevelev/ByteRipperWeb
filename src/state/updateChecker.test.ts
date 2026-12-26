import { describe, expect, it, vi } from "vitest";
import { type AppVersion, parseAppVersion } from "@/core/updates/appVersion";
import type { Release, ReleaseSource } from "@/core/updates/releases";
import { ANSWER_LIMIT_MS, UpdateChecker, type UpdateCheckerOptions } from "@/state/updateChecker";

/**
 * The update offer: asked at launch and once a day, put off until the next check or
 * skipped for good, and Check for Update… answering either way.
 *
 * @web-only upstream's checks are Sparkle's, and tested there
 */

class Offline extends Error {}

/** A release source a test drives: what it answers, and whether it answers yet. */
class Source implements ReleaseSource {
  release: Release | undefined;
  offline = false;
  asked = 0;
  /** When set, an answer waits until the test opens it. */
  holds = false;
  private opened: (() => void) | undefined;

  get waiting(): boolean {
    return this.opened !== undefined;
  }

  open(): void {
    this.opened?.();
    this.opened = undefined;
  }

  async latestRelease(): Promise<Release | undefined> {
    this.asked += 1;
    if (this.holds) {
      await new Promise<void>((resolve) => {
        this.opened = resolve;
      });
    }
    if (this.offline) throw new Offline();
    return this.release;
  }
}

/** Storage as `localStorage` answers it, kept in a map. */
const memoryStorage = (): Pick<Storage, "getItem" | "setItem" | "removeItem"> => {
  const kept = new Map<string, string>();
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      kept.set(key, value);
    },
    removeItem: (key) => {
      kept.delete(key);
    },
  };
};

const version = (text: string): AppVersion => {
  const parsed = parseAppVersion(text);
  if (parsed === undefined) throw new Error(text);
  return parsed;
};

const release = (text: string, body = "Bookmarks travel with the file.\n\n### More"): Release => ({
  version: version(text),
  page: `https://github.com/x/y/releases/tag/v${text}`,
  assets: [],
  body,
});

/** Lets the promises already settled run their continuations. */
const flush = async (): Promise<void> => {
  for (let index = 0; index < 20; index++) await Promise.resolve();
};

const checker = (
  source: Source,
  options: Partial<Omit<UpdateCheckerOptions, "source">> = {}
): UpdateChecker => {
  const kept = memoryStorage();
  return new UpdateChecker({
    source: () => source,
    storage: () => kept,
    running: () => version("0.9"),
    runningName: () => "ByteRipper 0.9",
    isActive: () => true,
    isBusy: () => false,
    present: () => {},
    inform: () => {},
    ...options,
  });
};

describe("the update offer", () => {
  // Put off, the same version is offered at the next check: the next launch, the next day.
  it("offers a version again after Remind Me Later", async () => {
    const source = new Source();
    source.release = release("0.9.1");
    const kept = memoryStorage();
    const offered: [string, string][] = [];
    const make = () =>
      checker(source, {
        storage: () => kept,
        running: () => version("0.9.0"),
        present: (found, running) => {
          offered.push([found.version.text, running.text]);
        },
      });
    await make().check();
    await make().check(); // the next launch
    expect(offered).toEqual([
      ["0.9.1", "0.9.0"],
      ["0.9.1", "0.9.0"],
    ]);
  });

  it("offers a skipped version no more, and the next one again", async () => {
    const source = new Source();
    const kept = memoryStorage();
    const offered: string[] = [];
    const make = () => {
      const updates: UpdateChecker = checker(source, {
        storage: () => kept,
        present: (found) => {
          offered.push(found.version.text);
          if (found.version.text === "1.0") updates.skip(found);
        },
      });
      return updates;
    };
    source.release = release("1.0");
    await make().check();
    await make().check(); // the next launch
    expect(offered).toEqual(["1.0"]);

    source.release = release("1.1");
    await make().check();
    expect(offered).toEqual(["1.0", "1.1"]);
  });

  // Between two checks nothing is offered: one answer is enough for a day.
  it("does not offer it again before the next check", async () => {
    const source = new Source();
    source.release = release("1.0");
    let offered = 0;
    const updates = checker(source, {
      now: () => 0,
      present: () => {
        offered += 1;
      },
    });
    await updates.check();
    updates.appBecameActive();
    updates.checkIfDue();
    await flush();
    expect(offered).toBe(1);
  });

  // Found while the window was behind another, the offer waits for it to come forward.
  it("waits for the window to come forward", async () => {
    const source = new Source();
    source.release = release("1.0");
    let active = false;
    let offered = 0;
    const updates = checker(source, {
      isActive: () => active,
      present: () => {
        offered += 1;
      },
    });
    await updates.check();
    expect(offered).toBe(0);
    expect(updates.pending).toBeDefined();

    active = true;
    updates.appBecameActive();
    await flush();
    expect(offered).toBe(1);
    expect(updates.pending).toBeUndefined();
  });

  // The daily check runs once a day has passed, whether or not the window is in front: a
  // window left running for days is still asked. What it finds waits for the focus.
  it("checks daily, in front or not", async () => {
    const source = new Source();
    const hour = 60 * 60 * 1000;
    let clock = 0;
    const updates = checker(source, { now: () => clock, isActive: () => false });
    await updates.check(); // launch
    expect(source.asked).toBe(1);

    clock += 12 * hour;
    updates.checkIfDue();
    await flush();
    expect(source.asked).toBe(1); // half a day: not due

    clock += 13 * hour;
    updates.checkIfDue();
    await flush();
    expect(source.asked).toBe(2); // due, though the window is behind another
  });

  // A check that could not be made does not start the day: the next tick asks again.
  it("retries a failed check on the next tick", async () => {
    const source = new Source();
    source.offline = true;
    let clock = 0;
    const updates = checker(source, { now: () => clock });
    await updates.check(); // launch, offline
    expect(updates.lastCheck).toBeUndefined();

    source.offline = false;
    clock += 60 * 60 * 1000;
    updates.checkIfDue();
    await flush();
    expect(source.asked).toBe(2); // an hour later it asks again
  });

  // The offer is not stacked over an open dialog; it waits for the next tick.
  it("waits while a dialog is up", async () => {
    const source = new Source();
    source.release = release("1.0");
    let busy = true;
    let offered = 0;
    const updates = checker(source, {
      isBusy: () => busy,
      present: () => {
        offered += 1;
      },
    });
    await updates.check();
    expect(offered).toBe(0);
    expect(updates.pending).toBeDefined();

    busy = false;
    updates.checkIfDue();
    await flush();
    expect(offered).toBe(1);
    expect(updates.pending).toBeUndefined();
  });
});

describe("Check for Update…", () => {
  // Answers either way, and offers a version even if it was skipped.
  it("answers either way", async () => {
    const source = new Source();
    const offered: string[] = [];
    const told: string[] = [];
    const updates = checker(source, {
      present: (found) => {
        offered.push(found.version.text);
      },
      inform: (title) => {
        told.push(title);
      },
    });
    source.release = release("0.9");
    await updates.checkNow();
    expect(told).toEqual(["No Update Available"]);

    source.release = release("1.0");
    updates.skip(source.release);
    await updates.check();
    expect(offered).toEqual([]);
    await updates.checkNow();
    // Asked for, it is offered, and the skip is forgotten.
    expect(offered).toEqual(["1.0"]);
    expect(updates.skippedVersion).toBeUndefined();

    source.offline = true;
    await updates.checkNow();
    expect(told.at(-1)).toBe("Could Not Check for Updates");
  });

  // A scheduled check and Check for Update… waiting on the same answer show it once.
  it("shares one request with a scheduled check, and shows one dialog", async () => {
    const source = new Source();
    source.release = release("1.0");
    source.holds = true;
    let depth = 0;
    let deepest = 0;
    let shown = 0;
    // A dialog that stays up a while, as a reader's does.
    const dialog = async () => {
      shown += 1;
      depth += 1;
      deepest = Math.max(deepest, depth);
      await flush();
      depth -= 1;
    };
    const updates = checker(source, { present: dialog, inform: dialog });
    const scheduled = updates.check();
    await flush();
    expect(source.waiting).toBe(true);
    const byHand = updates.checkNow();
    await flush();
    source.open();
    await scheduled;
    await byHand;
    expect(shown).toBe(1);
    expect(deepest).toBe(1);
    // One request for both.
    expect(source.asked).toBe(1);
  });

  // While a dialog is up the checker says so — what keeps the offer and Check for Update… from
  // putting a second one over it.
  it("knows a dialog is up", async () => {
    const source = new Source();
    source.release = release("1.0");
    const seen: boolean[] = [];
    const updates: UpdateChecker = checker(source, {
      present: () => {
        seen.push(updates.presenting);
      },
      inform: () => {
        seen.push(updates.presenting);
      },
    });
    await updates.check();
    await updates.checkNow();
    expect(seen).toEqual([true, true]);
    expect(updates.presenting).toBe(false);
  });

  it("does nothing over its own dialog", async () => {
    const source = new Source();
    source.release = release("1.0");
    let answer: (() => void) | undefined;
    let shown = 0;
    const updates = checker(source, {
      present: () =>
        new Promise<void>((resolve) => {
          shown += 1;
          answer = resolve;
        }),
    });
    const first = updates.checkNow();
    await flush();
    expect(updates.presenting).toBe(true);
    await updates.checkNow();
    expect(shown).toBe(1);
    answer?.();
    await first;
    expect(updates.presenting).toBe(false);
  });

  it("answers a build with no version to compare, rather than nothing", async () => {
    const source = new Source();
    const told: string[] = [];
    const updates = checker(source, {
      running: () => undefined,
      inform: (title) => {
        told.push(title);
      },
    });
    await updates.checkNow();
    expect(told).toEqual(["No Update Available"]);
    expect(source.asked).toBe(0);
  });
});

describe("several windows", () => {
  // Each window and tab has its own checker, and they share one storage.
  it("offer what one check found once between them", async () => {
    const source = new Source();
    source.release = release("1.0");
    const kept = memoryStorage();
    let offered = 0;
    let frontIsFirst = true;
    const window = (first: boolean) =>
      checker(source, {
        storage: () => kept,
        isActive: () => frontIsFirst === first,
        present: () => {
          offered += 1;
        },
      });
    const first = window(true);
    const second = window(false);
    await second.check(); // found behind the first, so it waits
    expect(second.pending).toBeDefined();
    await first.check(); // the window in front offers it
    expect(offered).toBe(1);

    frontIsFirst = false;
    second.appBecameActive();
    await flush();
    expect(offered).toBe(1);
    expect(second.pending).toBeUndefined();
  });

  // @web-only upstream's one app comes forward as one; here the window that checked from behind
  // may not be the one brought forward
  it("offer what one found from behind in whichever comes forward first", async () => {
    const source = new Source();
    source.release = release("1.0", "One paragraph.");
    const kept = memoryStorage();
    const offered: string[] = [];
    let front: "none" | "first" | "second" = "none";
    const window = (name: "first" | "second") =>
      checker(source, {
        storage: () => kept,
        isActive: () => front === name,
        present: (found) => {
          offered.push(`${name} ${found.version.text} ${found.body}`);
        },
      });
    const first = window("first");
    const second = window("second");
    await first.check(); // the daily check, with every window behind another app
    expect(offered).toEqual([]);
    front = "second";
    second.appBecameActive();
    await flush();
    expect(offered).toEqual(["second 1.0 One paragraph."]);
    front = "first";
    first.appBecameActive();
    await flush();
    expect(offered.length).toBe(1);
  });

  // The app's pages share a lock (`updateStore.inTurnInApp`): two that are due at once ask once.
  /** @upstream ByteRipperApp/Updates/UpdateController.swift#UpdateController.start */
  it("ask one at a time", async () => {
    const source = new Source();
    source.release = release("1.0");
    source.holds = true;
    const kept = memoryStorage();
    const offered: string[] = [];
    let last = Promise.resolve();
    const inTurn = (check: () => Promise<void>) => {
      last = last.then(check);
      return last;
    };
    const make = (name: string) =>
      checker(source, {
        storage: () => kept,
        now: () => 5,
        inTurn,
        present: () => {
          offered.push(name);
        },
      });
    const [first, second] = [make("first"), make("second")];
    first.checkIfDue();
    second.checkIfDue();
    await flush();
    expect(source.asked).toBe(1);
    source.open();
    await flush();
    expect(offered).toEqual(["first"]);
    second.checkIfDue();
    await flush();
    expect(source.asked).toBe(1);
  });

  it("go on asking after one whose question is never answered", async () => {
    vi.useFakeTimers();
    try {
      const silent = new Source();
      silent.holds = true;
      const source = new Source();
      const kept = memoryStorage();
      let now = 5;
      let last = Promise.resolve();
      const inTurn = (check: () => Promise<void>) => {
        last = last.then(check);
        return last;
      };
      const options = { storage: () => kept, now: () => now, inTurn };
      const first = checker(silent, options);
      const second = checker(source, options);
      first.checkIfDue();
      second.checkIfDue();
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1);
      expect(silent.asked).toBe(1);
      expect(first.lastFailure).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      // The failure is every page's: the next question is asked once its wait is over.
      expect(first.lastFailure).toBe(now);
      expect(source.asked).toBe(0);
      now += 48 * 60 * 60 * 1000;
      second.checkIfDue();
      await vi.advanceTimersByTimeAsync(0);
      expect(source.asked).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("do not ask again what another was answered while they waited", async () => {
    const source = new Source();
    let now = 1000;
    let release = () => {};
    const kept = memoryStorage();
    const inTurn = async (check: () => Promise<void>) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await check();
    };
    const launch = checker(source, { storage: () => kept, now: () => now, inTurn });
    const asked = launch.check();
    now = 1200;
    await checker(source, { storage: () => kept, now: () => now }).check();
    release();
    await asked;
    expect(source.asked).toBe(1);
    // The next launch asks, however short the while since.
    now = 1300;
    const again = launch.check();
    release();
    await again;
    expect(source.asked).toBe(2);
    // Nor a daily one that came to its turn after another was answered.
    now += 48 * 60 * 60 * 1000;
    launch.checkIfDue();
    await checker(source, { storage: () => kept, now: () => now }).check();
    release();
    await flush();
    expect(source.asked).toBe(3);
  });

  it("share one day: a window that comes forward does not ask again", async () => {
    const source = new Source();
    const kept = memoryStorage();
    const window = () => checker(source, { storage: () => kept, now: () => 0 });
    await window().check();
    window().checkIfDue();
    await flush();
    expect(source.asked).toBe(1);
  });
});

describe("a storage that keeps nothing", () => {
  it("still offers what was found from behind", async () => {
    const source = new Source();
    source.release = release("1.0");
    let active = false;
    let offered = 0;
    const updates = checker(source, {
      storage: () => undefined,
      isActive: () => active,
      present: () => {
        offered += 1;
      },
    });
    await updates.check();
    expect(updates.pending).toBeDefined();
    active = true;
    updates.appBecameActive();
    await flush();
    expect(offered).toBe(1);
    expect(updates.pending).toBeUndefined();
  });
});

describe("a check that could not be made", () => {
  it("holds the next one back for a quarter of an hour", async () => {
    const source = new Source();
    source.offline = true;
    const minute = 60 * 1000;
    let clock = 0;
    const updates = checker(source, { now: () => clock });
    await updates.check();
    expect(updates.lastFailure).toBe(0);

    clock += 5 * minute;
    updates.checkIfDue();
    await flush();
    expect(source.asked).toBe(1);

    source.offline = false;
    clock += 11 * minute;
    updates.checkIfDue();
    await flush();
    expect(source.asked).toBe(2);
    // An answer clears the failure.
    expect(updates.lastFailure).toBeUndefined();
    expect(updates.lastCheck).toBe(clock);
  });
});
