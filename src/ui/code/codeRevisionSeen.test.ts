import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import { CodeRevisionSeen, type SeenRecord, storageChanged } from "./codeRevisionSeen";

/**
 * How the records sit in the page's storage, which several pages of the app share.
 *
 * @web-only the storage is the page's `localStorage`, a key a reading, shared by tabs and windows;
 * upstream keeps one blob in its one process's defaults
 */
describe("CodeRevisionSeen in the page's storage", () => {
  let held: Map<string, string>;
  let refuse: boolean;
  const module = SHA256Digest.of(encodeUtf8("module"));
  const other = SHA256Digest.of(encodeUtf8("another module"));
  const key = (digest: SHA256Digest, recipe: string) =>
    `byteripper.codeRevisionSeen/${digest.hex}/${recipe}`;
  const seen = (revision: number, fingerprint = "f"): SeenRecord => ({ revision, fingerprint });
  const stored = (digest: SHA256Digest, recipe: string) =>
    JSON.parse(held.get(key(digest, recipe)) ?? "null");

  beforeEach(() => {
    held = new Map();
    refuse = false;
    vi.stubGlobal("localStorage", {
      getItem: (name: string) => held.get(name) ?? null,
      setItem: (name: string, value: string) => {
        if (refuse) throw new DOMException("full", "QuotaExceededError");
        held.set(name, value);
      },
      removeItem: (name: string) => void held.delete(name),
      key: (index: number) => [...held.keys()][index] ?? null,
      get length() {
        return held.size;
      },
    });
  });
  afterEach(() => {
    CodeRevisionSeen.dropPending();
    vi.unstubAllGlobals();
  });

  it("keeps each reading under a key of its own and writes only the readings saved", () => {
    held.set(key(other, "code-v2"), JSON.stringify({ "0x100": seen(3) }));
    CodeRevisionSeen.save(new Map([["0x220", seen(54)]]), module, "code-v2");
    CodeRevisionSeen.write();
    expect(stored(module, "code-v2")).toEqual({ "0x220": seen(54) });
    expect(stored(other, "code-v2")).toEqual({ "0x100": seen(3) });
    expect(CodeRevisionSeen.records(other, "code-v2")).toEqual(new Map([["0x100", seen(3)]]));
  });

  it("takes a reading with no records out of the storage", () => {
    CodeRevisionSeen.records(module, "code-v2");
    CodeRevisionSeen.save(new Map([["0x220", seen(54)]]), module, "code-v2");
    CodeRevisionSeen.write();
    CodeRevisionSeen.save(new Map(), module, "code-v2");
    CodeRevisionSeen.write();
    expect(held.has(key(module, "code-v2"))).toBe(false);
  });

  it("lays this page's changes over what another page wrote meanwhile", () => {
    held.set(key(module, "code-v2"), JSON.stringify({ "0x220": seen(53), "0x260": seen(53) }));
    const mine = CodeRevisionSeen.records(module, "code-v2");
    // Another page reads 0x260 at 54 and adds 0x300.
    held.set(
      key(module, "code-v2"),
      JSON.stringify({ "0x220": seen(53), "0x260": seen(54), "0x300": seen(54) })
    );
    mine.set("0x220", seen(54));
    CodeRevisionSeen.save(mine, module, "code-v2");
    CodeRevisionSeen.write();
    expect(stored(module, "code-v2")).toEqual({
      "0x220": seen(54),
      "0x260": seen(54),
      "0x300": seen(54),
    });
  });

  it("keeps a reading the storage refuses for the next write", () => {
    refuse = true;
    CodeRevisionSeen.save(new Map([["0x220", seen(54)]]), module, "code-v2");
    CodeRevisionSeen.write();
    expect(held.size).toBe(0);
    expect(CodeRevisionSeen.records(module, "code-v2")).toEqual(new Map([["0x220", seen(54)]]));
    refuse = false;
    CodeRevisionSeen.write();
    expect(stored(module, "code-v2")).toEqual({ "0x220": seen(54) });
  });

  it("reads a reading with one damaged record as none, as a decoder that fails does", () => {
    held.set(
      key(module, "code-v2"),
      JSON.stringify({ "0x220": seen(54), "0x260": { revision: "54", fingerprint: "f" } })
    );
    expect(CodeRevisionSeen.records(module, "code-v2").size).toBe(0);
    held.set(key(module, "code-v2"), "not JSON");
    expect(CodeRevisionSeen.records(module, "code-v2").size).toBe(0);
  });

  it("takes out the one key earlier builds kept every reading under", () => {
    held.set("byteripper.codeRevisionSeen", JSON.stringify({}));
    CodeRevisionSeen.clear();
    expect(held.has("byteripper.codeRevisionSeen")).toBe(false);
  });

  it("forgets every reading when cleared, and leaves the app's other settings", () => {
    held.set(key(module, "code-v2"), JSON.stringify({ "0x220": seen(54) }));
    held.set(key(other, "code-v3"), JSON.stringify({ "0x100": seen(3) }));
    held.set("byteripper.tracksNewCodeMarks", "true");
    CodeRevisionSeen.clear();
    expect([...held.keys()]).toEqual(["byteripper.tracksNewCodeMarks"]);
  });

  it("does not write what it saved before another page switched the marks off", () => {
    CodeRevisionSeen.save(new Map([["0x220", seen(53)]]), module, "code-v2");
    // The other page clears the records and switches off; this page hears of it.
    held.set("byteripper.tracksNewCodeMarks", "false");
    const told = vi.fn();
    const stop = CodeRevisionSeen.observeTracking(told);
    try {
      storageChanged("byteripper.tracksNewCodeMarks", "false");
    } finally {
      stop();
    }
    expect(told).toHaveBeenCalledTimes(1);
    CodeRevisionSeen.write();
    expect(held.has(key(module, "code-v2"))).toBe(false);
    // What its panes record after hearing of it is written.
    CodeRevisionSeen.save(new Map([["0x220", seen(54)]]), module, "code-v2");
    CodeRevisionSeen.write();
    expect(stored(module, "code-v2")).toEqual({ "0x220": seen(54) });
  });
});
