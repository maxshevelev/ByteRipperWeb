import { describe, expect, it } from "vitest";
import { type AppVersion, parseAppVersion } from "@/core/updates/appVersion";
import type { Release, ReleaseSource } from "@/core/updates/releases";
import { UpdateChecker, type UpdateCheckerOptions } from "@/state/updateChecker";

/**
 * The update offer: asked at launch and once a day while the window is in
 * front, each version offered once, and Check for Update… answering either way.
 *
 * @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests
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
  // The same version is offered once, across checks and across launches.
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testAVersionIsOfferedOnce
  it("offers a version once", async () => {
    const source = new Source();
    source.release = release("0.9.1");
    const kept = memoryStorage();
    const storage = () => kept;
    const offered: [string, string][] = [];
    const make = () =>
      checker(source, {
        storage,
        running: () => version("0.9.0"),
        present: (found, running) => {
          offered.push([found.version.text, running.text]);
        },
      });
    const first = make();
    await first.check();
    await first.check();
    await make().check(); // the next launch
    expect(offered.map(([found]) => found)).toEqual(["0.9.1"]);
    expect(offered[0]?.[1]).toBe("0.9.0");

    source.release = release("0.9.2");
    await first.check();
    expect(offered.map(([found]) => found)).toEqual(["0.9.1", "0.9.2"]);
  });

  // Found while the window was behind another, the offer waits for it to come forward.
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testTheOfferWaitsForTheAppToBeActive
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
    // Not offered yet, so not recorded.
    expect(updates.offeredVersion).toBeUndefined();

    active = true;
    updates.appBecameActive();
    await flush();
    expect(offered).toBe(1);
    expect(updates.offeredVersion?.text).toBe("1.0");
  });

  // The daily check runs once a day has passed, whether or not the window is in front: a
  // window left running for days is still asked. What it finds waits for the focus.
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testTheDailyCheckNeedsADayButNotTheFocus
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
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testAFailedCheckIsRetriedOnTheNextTick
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
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testTheOfferWaitsWhileSomethingModalIsUp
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
  // Answers either way, and offers a version again even if it was offered before.
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testCheckNowAnswersEitherWay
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
    await updates.check();
    await updates.checkNow();
    // Asked for, it is offered again.
    expect(offered).toEqual(["1.0", "1.0"]);

    source.offline = true;
    await updates.checkNow();
    expect(told.at(-1)).toBe("Could Not Check for Updates");
  });

  // A scheduled check and Check for Update… waiting on the same answer show it once.
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testAScheduledCheckAndCheckNowShowOneDialog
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
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testTheCheckerKnowsADialogIsUp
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
  it("offer a version once between them", async () => {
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
