import { describe, expect, it, vi } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import {
  AgentRouter,
  documentsFrontToBack,
  type Runner,
  type RunnerCall,
  windowToRun,
} from "@/core/agent/agentHost";
import { AgentCancelled, AgentToolError, jsonAnswer } from "@/core/agent/agentTool";
import type { AgentServiceBridge } from "@/platform/desktop/agentBridge";
import { AgentDesk } from "@/state/agent/agentDesk";
import { runCall } from "@/state/agent/agentWindows";
import { openEmptyInPane, workspaceStore } from "@/state/workspaceStore";

const windows: [string, Runner][] = [
  ["front", { ids: ["d1", "d3"], focusedAt: 20 }],
  ["behind", { ids: ["d2"], focusedAt: 10 }],
];

describe("the window a call is run in (D7d)", () => {
  it("is the one holding the document named", () => {
    expect(windowToRun(windows, new AgentArguments({ document: "d2" }))).toBe("behind");
    expect(windowToRun(windows, new AgentArguments({ document: "d3", against: "d1" }))).toBe(
      "front"
    );
  });

  it("is the one in front for a call naming no document, or one no window holds", () => {
    expect(windowToRun(windows, new AgentArguments({}))).toBe("front");
    expect(windowToRun(windows, new AgentArguments({ document: "d9" }))).toBe("front");
  });

  it("refuses two documents held by two windows", () => {
    expect(() =>
      windowToRun(windows, new AgentArguments({ document: "d1", against: "d2" }))
    ).toThrow(AgentToolError);
  });

  it("refuses when no window of the workspace is open", () => {
    expect(() => windowToRun([], new AgentArguments({}))).toThrow(AgentToolError);
  });
});

describe("every window's documents put together", () => {
  it("numbers the windows' tabs from the front, and keeps the front one's focus alone", () => {
    const listed = documentsFrontToBack([
      jsonAnswer({
        documents: [
          { id: "d1", tab: 1, focused: true },
          { id: "d4", slot: "background" },
        ],
      }),
      undefined,
      jsonAnswer({ documents: [{ id: "d2", tab: 1, focused: true }] }),
    ]);
    expect(listed).toEqual([
      { id: "d1", tab: 1, focused: true },
      { id: "d4", slot: "background" },
      { id: "d2", tab: 3 },
    ]);
  });
});

describe("documents of the same name in two windows (D7d)", () => {
  // @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.labelled
  it("are told apart by their window", () => {
    openEmptyInPane("a", "bios.bin");
    const desk = new AgentDesk();
    desk.others = {
      documents: () => [{ document: { id: "d9", name: "bios.bin", slot: "A" }, tab: 1 }],
      tab: () => 2,
      ask: async () => null,
    };
    expect(desk.placeOf("a")?.label).toBe("bios.bin, tab 2");
    desk.others = undefined;
    expect(desk.placeOf("a")?.label).toBe("bios.bin");
    workspaceStore.update((state) => ({ ...state, panes: { a: undefined, b: undefined } }));
  });
});

describe("a call the router has sent (D7d)", () => {
  // A window that can no longer answer — its page crashed, the tab still there — must not hold
  // a withdrawn call: the client's cancel is over at once, and the window is told too.
  it("is over at once when the client withdraws it", async () => {
    vi.useFakeTimers();
    try {
      const cancelled: [string, number][] = [];
      const router = new AgentRouter({
        call: () => undefined,
        cancel: (runner, id) => cancelled.push([runner, id]),
      });
      router.said("front", { ids: ["d1"], focusedAt: 1 });
      const signal = { aborted: false };
      const answer = router.route("bytes", {
        tool: "bytes",
        arguments: new AgentArguments({}),
        progress: () => undefined,
        signal,
      });
      const settled = expect(answer).rejects.toBeInstanceOf(AgentCancelled);
      signal.aborted = true;
      await vi.advanceTimersByTimeAsync(250);
      await settled;
      expect(cancelled).toEqual([["front", 1]]);
      // An answer arriving afterwards finds nothing to settle.
      router.answered("front", 1, jsonAnswer({}));
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails when its window goes", async () => {
    const router = new AgentRouter({ call: () => undefined, cancel: () => undefined });
    router.said("front", { ids: ["d1"], focusedAt: 1 });
    const answer = router.route("bytes", {
      tool: "bytes",
      arguments: new AgentArguments({}),
      progress: () => undefined,
      signal: { aborted: false },
    });
    router.gone("front");
    await expect(answer).rejects.toBeInstanceOf(AgentToolError);
  });
});

// 10j-2: a part of a tool the service runs itself, asked of the window holding the document.
describe("an internal call the router sends (10j-2)", () => {
  it("goes to the window holding the document, marked as one", async () => {
    const sent: [string, RunnerCall][] = [];
    const router = new AgentRouter({
      call: (runner, call) => sent.push([runner, call]),
      cancel: () => undefined,
    });
    router.said("front", { ids: ["d1"], focusedAt: 20 });
    router.said("behind", { ids: ["d2"], focusedAt: 10 });
    const bytes = new Uint8Array([0x56, 0x5a]);
    const answer = router.internal(
      "ghidra_node_image",
      { node: "0.1", document: "d2" },
      {
        aborted: false,
      }
    );
    expect(sent).toEqual([
      [
        "behind",
        {
          id: 1,
          tool: "ghidra_node_image",
          values: { node: "0.1", document: "d2" },
          answerBound: Number.MAX_SAFE_INTEGER,
          internal: true,
        },
      ],
    ]);
    // Another window's answer to it is none: dropped, and the call goes on waiting.
    router.answered("front", 1, { kind: "internal", value: { image: new Uint8Array([1]) } });
    router.failed("front", 1, "other", "not mine");
    router.answered("behind", 1, { kind: "internal", value: { image: bytes } });
    expect(await answer).toEqual({ image: bytes });
  });

  it("takes progress, a failure and an answer from the window the call went to alone", async () => {
    const router = new AgentRouter({ call: () => undefined, cancel: () => undefined });
    router.said("front", { ids: ["d1"], focusedAt: 20 });
    router.said("behind", { ids: ["d2"], focusedAt: 10 });
    const progress: number[] = [];
    const routed = router.route("bytes", {
      tool: "bytes",
      arguments: new AgentArguments({ document: "d2" }),
      progress: (done) => progress.push(done),
      signal: { aborted: false },
    });
    router.progressed("front", 1, 5);
    router.failed("front", 1, "tool", "not mine");
    router.answered("front", 1, jsonAnswer({ from: "front" }));
    router.progressed("behind", 1, 7);
    router.answered("behind", 1, jsonAnswer({ from: "behind" }));
    expect(await routed).toEqual(jsonAnswer({ from: "behind" }));
    expect(progress).toEqual([7]);
  });

  it("takes no agent's answer for an internal call, and no internal value for an agent's", async () => {
    const router = new AgentRouter({ call: () => undefined, cancel: () => undefined });
    router.said("front", { ids: ["d1"], focusedAt: 1 });
    const internal = router.internal("ghidra_node_image", { node: "0.1" }, { aborted: false });
    router.answered("front", 1, jsonAnswer({ image: [] }));
    await expect(internal).rejects.toThrow("The window answered the call with something else.");
    const routed = router.route("bytes", {
      tool: "bytes",
      arguments: new AgentArguments({}),
      progress: () => undefined,
      signal: { aborted: false },
    });
    router.answered("front", 2, { kind: "internal", value: 1 });
    await expect(routed).rejects.toThrow("The window answered the call with something else.");
  });

  it("is refused with no window open, and fails when its window goes", async () => {
    const router = new AgentRouter({ call: () => undefined, cancel: () => undefined });
    expect(() => router.internal("ghidra_node_image", {}, { aborted: false })).toThrow(
      "No window of ByteRipper is open."
    );
    router.said("front", { ids: ["d1"], focusedAt: 1 });
    const answer = router.internal("ghidra_node_image", { node: "0.1" }, { aborted: false });
    router.gone("front");
    await expect(answer).rejects.toThrow("The window the call ran in was closed while it ran.");
  });
});

describe("a window running what the service sends (10j-2)", () => {
  /** The service's end, recording what the window answers. */
  function serviceEnd() {
    const said: unknown[][] = [];
    const service = {
      answer: (...args: unknown[]) => said.push(["answer", ...args]),
      failed: (...args: unknown[]) => said.push(["failed", ...args]),
      progress: () => undefined,
      runner: () => undefined,
    } as unknown as AgentServiceBridge;
    return { said, service };
  }
  const message = (tool: string, internal: boolean): RunnerCall => ({
    id: 4,
    tool,
    values: { node: "0.1" },
    answerBound: 1000,
    ...(internal ? { internal: true as const } : {}),
  });

  it("answers the internal call only when the service asks it as one", async () => {
    const { said, service } = serviceEnd();
    await runCall(service, message("ghidra_node_image", false));
    expect(said).toEqual([["failed", 4, "tool", "Unknown tool: ghidra_node_image"]]);
    said.length = 0;
    // Asked as one, it looks for the document among this window's: none is open here.
    await runCall(service, message("ghidra_node_image", true));
    expect(said).toEqual([["failed", 4, "tool", "No file is open in ByteRipper."]]);
    said.length = 0;
    await runCall(service, message("documents", true));
    expect(said).toEqual([["failed", 4, "other", "Unknown call: documents"]]);
  });
});
