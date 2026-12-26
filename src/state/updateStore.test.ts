import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppVersion, parseAppVersion } from "@/core/updates/appVersion";
import { PENDING_RELEASE_KEY } from "@/state/updateChecker";
import { updatesOffered } from "@/state/updateStore";

describe("where a newer release is offered", () => {
  afterEach(() => vi.unstubAllGlobals());

  // The site serves the newest release: its next load is the update.
  it("is nowhere on a hosted page", () => {
    vi.stubGlobal("location", { protocol: "https:" });
    expect(updatesOffered()).toBe(false);
    vi.stubGlobal("location", { protocol: "http:" });
    expect(updatesOffered()).toBe(false);
  });

  it("is on a page kept on disk, which is replaced by downloading the next", () => {
    vi.stubGlobal("location", { protocol: "file:" });
    expect(updatesOffered()).toBe(true);
  });

  it("is in the desktop build, which installs it", () => {
    vi.stubGlobal("location", { protocol: "app:" });
    vi.stubGlobal("byteripperDesktop", {});
    expect(updatesOffered()).toBe(true);
  });

  // @upstream ByteRipperApp/Updates/UpdateController.swift#UpdateController.isAvailable
  it("is not in the shell run from the source tree", () => {
    vi.stubGlobal("location", { protocol: "app:" });
    vi.stubGlobal("byteripperDesktop", { development: true });
    expect(updatesOffered()).toBe(false);
  });
});

// Every tab of the desktop app runs the schedule, a dump's and the app's own: one asks at a time,
// and the tab in front offers what any of them has found.
/** @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.startUpdateChecks */
describe("the update checks of the app's tabs", () => {
  let asked = 0;
  let answer = (_fails = false) => {};
  let launched = false;
  let inFront = true;
  let page = new EventTarget();
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    asked = 0;
    launched = false;
    inFront = true;
    page = new EventTarget();
    const kept = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    };
    // The page's own name for it too: Node 24 has none, and a store hearing `storage` asks for it.
    vi.stubGlobal("localStorage", localStorage);
    vi.stubGlobal(
      "window",
      Object.assign(page, { localStorage, setInterval: () => 0, clearInterval: () => {} })
    );
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), {
        visibilityState: "visible",
        hasFocus: () => inFront,
        querySelector: () => null,
      })
    );
    let held = Promise.resolve();
    const request = (_name: string, run: () => Promise<void>) => {
      held = held.then(run);
      return held;
    };
    vi.stubGlobal("navigator", { locks: { request } });
    vi.stubGlobal("byteripperDesktop", {
      firstOfLaunch: () => {
        const first = !launched;
        launched = true;
        return first;
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /** A tab: a copy of the modules of its own, over the storage and the lock all share. */
  async function tab() {
    vi.resetModules();
    const updates = await import("@/state/updateStore");
    updates.setReleaseSource({
      latestRelease: async () => {
        asked++;
        await new Promise<void>((resolve, reject) => {
          answer = (fails) => (fails ? reject(new Error("offline")) : resolve());
        });
        return { version: parseAppVersion("99.0") as AppVersion, page: "https://x/", assets: [] };
      },
    });
    return updates;
  }

  it("ask once between them at a launch, and once for the offer", async () => {
    const [one, two] = [await tab(), await tab()];
    const stops = [one, two].map((each) => each.startUpdateChecks(Promise.resolve()));
    await settled();
    expect(asked).toBe(1);
    answer();
    await settled();
    expect(asked).toBe(1);
    const offers = [one, two].map((each) => each.updateStore.getSnapshot().ask?.phase);
    expect(offers).toEqual(["available", undefined]);
    for (const stop of stops) stop();
  });

  it("ask in turn: a launch's after one that could not ask, and no daily one so soon after", async () => {
    launched = true;
    const stops = [(await tab()).startUpdateChecks(Promise.resolve())];
    await settled();
    launched = false;
    stops.push((await tab()).startUpdateChecks(Promise.resolve()));
    stops.push((await tab()).startUpdateChecks(Promise.resolve()));
    await settled();
    expect(asked).toBe(1);
    answer(true);
    await settled();
    expect(asked).toBe(2);
    answer(true);
    await settled();
    expect(asked).toBe(2);
    for (const stop of stops) stop();
  });

  // Its page has no tabs beside it, and no lock is to be had there.
  it("ask at once in a copy of the page kept on disk", async () => {
    vi.stubGlobal("byteripperDesktop", undefined);
    vi.stubGlobal("location", { protocol: "file:" });
    vi.stubGlobal("navigator", {
      locks: {
        request: async () => {
          throw new Error("SecurityError");
        },
      },
    });
    const stop = (await tab()).startUpdateChecks(Promise.resolve());
    await settled();
    expect(asked).toBe(1);
    stop();
  });

  it("offer in the tab in front what one behind it found", async () => {
    launched = true;
    window.localStorage.setItem("UpdateLastCheck", String(Date.now()));
    const front = await tab();
    const stop = front.startUpdateChecks(Promise.resolve());
    await settled();
    const found = JSON.stringify({ version: "99.0", page: "https://x/", assets: [] });
    const tell = (key: string, newValue: string | null) =>
      page.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
    window.localStorage.setItem(PENDING_RELEASE_KEY, found);
    tell("UpdateLastCheck", "1");
    expect(front.updateStore.getSnapshot().ask).toBeUndefined();
    inFront = false;
    tell(PENDING_RELEASE_KEY, found);
    expect(front.updateStore.getSnapshot().ask).toBeUndefined();
    inFront = true;
    tell(PENDING_RELEASE_KEY, found);
    expect(front.updateStore.getSnapshot().ask?.phase).toBe("available");
    expect(asked).toBe(0);
    stop();
  });
});
