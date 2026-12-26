import { beforeEach, describe, expect, it } from "vitest";
import type { BIOSGuardUpdate } from "@/firmware/uefi/biosGuardUpdate";
import { openInPane, paneState } from "@/state/workspaceStore";
import type { UEFIUpdateComparison } from "@/tools/uefi/uefiUpdateComparison";
import { readForUpdate, writeUpdate } from "@/tools/uefi/uefiUpdateWriting";

/**
 * Write from an update file: over the dump the update was compared with, and no other.
 *
 * @web-only upstream reads and writes in one turn of the main thread
 */
const CHANGED = "The file was changed in the meantime. Try again.";

const open = () => {
  openInPane("a", {
    name: "bios.rom",
    size: 8,
    lastModified: 0,
    source: new Blob([new Uint8Array(8)]),
  });
  return document();
};
const document = () => {
  const held = paneState("a")?.document;
  if (held === undefined) throw new Error("the pane did not open");
  return held;
};
const bytes = async () => [...(await document().read(0, 8))];

/** The region `[2, 6)` with one part differing in `[3, 5)`. */
const comparison = {
  region: { start: 2, end: 6 },
  rows: [{ differences: [{ start: 3, end: 5 }], differingBytes: 2 }],
} as unknown as UEFIUpdateComparison;
const update = { region: Uint8Array.of(1, 2, 3, 4) } as unknown as BIOSGuardUpdate;

const compared = async () => {
  const read = await readForUpdate("a", document(), 2, 6);
  if (typeof read === "string") throw new Error(read);
  return { comparison, update, over: read.over };
};

describe("write from an update file", () => {
  beforeEach(() => {
    open();
  });

  it("writes the parts chosen over the dump compared", async () => {
    expect(await writeUpdate("a", await compared(), new Set([0]))).toEqual({
      bytes: 2,
      problem: undefined,
    });
    expect(await bytes()).toEqual([0, 0, 0, 2, 3, 0, 0, 0]);
    expect(await writeUpdate("a", await compared(), new Set())).toBeUndefined();
  });

  it("writes nothing over another file, or over an edit made since", async () => {
    const first = await compared();
    open();
    expect((await writeUpdate("a", first, new Set([0])))?.problem).toBe(CHANGED);
    const second = await compared();
    await document().overwrite(7, Uint8Array.of(9));
    expect((await writeUpdate("a", second, new Set([0])))?.problem).toBe(CHANGED);
    expect(await bytes()).toEqual([0, 0, 0, 0, 0, 0, 0, 9]);
  });

  it("reads no other file than the one it was asked for", async () => {
    const asked = document();
    open();
    expect(await readForUpdate("a", asked, 2, 6)).toBe(CHANGED);
    expect(await readForUpdate("a", document(), 2, 20)).toBe("Could not read the file.");
  });
});
