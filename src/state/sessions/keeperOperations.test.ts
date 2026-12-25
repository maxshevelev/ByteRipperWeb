import { describe, expect, it } from "vitest";
import type { KeptFile, KeptFolder } from "@/core/workspace/keptFolder";
import { makeSessionHost } from "@/state/sessions/hostSetup";
import type { KeptFolderRef } from "@/state/sessions/keeperOperations";

/** A kept folder in memory: its files by name. */
function folder(id: string, files: Map<string, Uint8Array>): KeptFolder {
  return {
    id,
    file: (name): KeptFile => ({
      write: async (at, bytes) => {
        const was = files.get(name) ?? new Uint8Array(0);
        const next = new Uint8Array(Math.max(was.length, at + bytes.length));
        next.set(was);
        next.set(bytes, at);
        files.set(name, next);
      },
      read: async (at, count) => (files.get(name) ?? new Uint8Array(0)).slice(at, at + count),
      truncate: async (length) => {
        files.set(name, (files.get(name) ?? new Uint8Array(0)).slice(0, length));
      },
      synchronize: async () => undefined,
      size: async () => files.get(name)?.length,
      close: () => undefined,
    }),
    removeExcept: async () => undefined,
  };
}

describe("kept files copied into another folder", () => {
  const from = new Map([["a.log", Uint8Array.of(1, 2)]]);
  const to = new Map<string, Uint8Array>();
  const host = makeSessionHost({
    folderOf: (ref: KeptFolderRef) =>
      ref.kind === "session" ? folder("from", from) : folder("to", to),
    removeAllKept: async () => undefined,
  });
  const copy = (args: unknown) =>
    (
      host as unknown as { hostOperations: Map<string, (args: unknown) => Promise<unknown>> }
    ).hostOperations.get("keeper.copyFiles")?.(args);
  const refs = {
    from: { kind: "session", workspace: "w-1" },
    to: { kind: "project", project: "/bench/B.brw" },
  };

  it("pass over a file that is not there", async () => {
    await copy({ ...refs, files: ["a.log", "gone.log"] });
    expect([...to.keys()]).toEqual(["a.log"]);
  });

  it("copy none of them when every one is required, and name the ones not there", async () => {
    to.clear();
    expect(await copy({ ...refs, files: ["a.log", "gone.log"], required: true })).toEqual([
      "gone.log",
    ]);
    expect([...to.keys()]).toEqual([]);
    expect(await copy({ ...refs, files: ["a.log"], required: true })).toEqual([]);
    expect([...to.keys()]).toEqual(["a.log"]);
  });
});
