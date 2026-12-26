import { afterEach, describe, expect, it, vi } from "vitest";
import {
  holdForThisPage,
  OpfsScratchStore,
  sweepOrphanedScratch,
} from "@/platform/files/opfsScratchStore";

describe("whether the page has private storage", () => {
  afterEach(() => vi.unstubAllGlobals());

  const withCall = () =>
    vi.stubGlobal("navigator", { storage: { getDirectory: () => Promise.resolve({}) } });

  it("is yes where the browser has the call and the page an origin", () => {
    withCall();
    vi.stubGlobal("origin", "http://admins-imac:5173");
    expect(OpfsScratchStore.isAvailable()).toBe(true);
  });

  // The single-file build opened from disk: the call is there, and refused.
  it("is no for a page with no origin of its own, though the call is there", () => {
    withCall();
    vi.stubGlobal("origin", "null");
    expect(OpfsScratchStore.isAvailable()).toBe(false);
  });

  it("is no without the call", () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("origin", "http://admins-imac:5173");
    expect(OpfsScratchStore.isAvailable()).toBe(false);
  });
});

/**
 * A page's scratch files go when it does: what a page that ended left is swept at the next start,
 * what a live page holds stays.
 *
 * @upstream Packages/ByteRipperCore/Tests/ByteRipperCoreTests/TemporarySessionTests.swift#TemporarySessionTests
 */
describe("the scratch files left behind", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** An origin's private folder holding `names`, and the locks the live pages hold. */
  const origin = (names: string[]) => {
    const files = new Set(names);
    const held: string[] = [];
    vi.stubGlobal("origin", "http://admins-imac:5173");
    vi.stubGlobal("navigator", {
      storage: {
        getDirectory: async () => ({
          keys: async function* () {
            yield* [...files];
          },
          removeEntry: async (name: string) => void files.delete(name),
        }),
      },
      locks: {
        request: (name: string) => {
          held.push(name);
          return new Promise(() => undefined);
        },
        query: async () => ({ held: held.map((name) => ({ name })), pending: [] }),
      },
    });
    return files;
  };

  // @upstream Packages/ByteRipperCore/Tests/ByteRipperCoreTests/TemporarySessionTests.swift#TemporarySessionTests.testAFolderInUseIsKeptAndOneLeftBehindIsRemoved
  it("are removed, and those of a store in use are kept", async () => {
    const files = origin(["scratch-aa-11-0.bin", "scratch-bb-22-0.bin", "scratch-bb-22-1.bin"]);
    holdForThisPage("scratch-aa-11");
    await sweepOrphanedScratch();
    expect([...files]).toEqual(["scratch-aa-11-0.bin"]);
  });

  // @upstream Packages/ByteRipperCore/Tests/ByteRipperCoreTests/TemporarySessionTests.swift#TemporarySessionTests.testAFolderWithNoLockIsNotTouched
  // @upstream-differs what nothing says is a store's is left; a store's file no page holds is not,
  //   every store's lock being held from the moment it is made
  it("are only the store's: a file of another name is not touched", async () => {
    const files = origin(["Kept", "notes.json", "scratch-cc-33-0.bin"]);
    await sweepOrphanedScratch();
    expect([...files]).toEqual(["Kept", "notes.json"]);
  });
});
