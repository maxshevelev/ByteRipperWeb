import { describe, expect, it, vi } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import {
  AgentRouter,
  documentsFrontToBack,
  LEFT_EMPTY_MS,
  type Runner,
  type RunnerCall,
  type RunnerTransport,
  TOOLS_WITHOUT_A_FILE,
  WINDOW_ARRIVAL_MS,
  windowToRun,
} from "@/core/agent/agentHost";
import { AgentCancelled, AgentToolError, jsonAnswer } from "@/core/agent/agentTool";
import type { AgentServiceBridge } from "@/platform/desktop/agentBridge";
import { AgentDesk } from "@/state/agent/agentDesk";
import { restoringHere, runCall, windowTabs } from "@/state/agent/agentWindows";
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

  // 11h: the Analysis Server's tab with no panel up holds no document the reader is in.
  it("passes over a window the reader is not in, as the one in front", () => {
    const behindServer: [string, Runner][] = [
      ["server", { ids: [], focusedAt: 30, holdsReader: false }],
      ...windows,
    ];
    expect(windowToRun(behindServer, new AgentArguments({}))).toBe("front");
    expect(windowToRun(behindServer, new AgentArguments({ document: "d2" }))).toBe("behind");
    // With no other, it is asked, and answers that nothing is open.
    expect(windowToRun(behindServer.slice(0, 1), new AgentArguments({}))).toBe("server");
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
    // A window that answered nothing is no tab: the tabs are counted as upstream counts them.
    expect(listed).toEqual([
      { id: "d1", tab: 1, focused: true },
      { id: "d4", slot: "background" },
      { id: "d2", tab: 2 },
    ]);
  });

  // 11h: with no panel up the Analysis Server's tab holds no document; the dump is tab 1, and the
  // reader is in it.
  it("numbers no tab with nothing on screen, and takes the focus of the first the reader can be in", () => {
    const listed = documentsFrontToBack(
      [
        jsonAnswer({ documents: [] }),
        jsonAnswer({ documents: [{ id: "d4", slot: "background" }] }),
        jsonAnswer({ documents: [{ id: "d1", slot: "A", tab: 1, focused: true }] }),
        jsonAnswer({ documents: [{ id: "d2", slot: "A", tab: 1, focused: true }] }),
      ],
      [false, true, true, true]
    );
    expect(listed).toEqual([
      { id: "d4", slot: "background" },
      { id: "d1", slot: "A", tab: 1 },
      { id: "d2", slot: "A", tab: 2 },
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

  // 11h: a window with nothing on screen — the Analysis Server's tab with no panel, a window
  // holding background files alone — is no tab, and the tabs behind it count on without it.
  it("count only the windows with a document on screen", () => {
    const others: [
      string,
      Runner & { documents: { id: string; name: string; slot: "A" | "part" | "background" }[] },
    ][] = [
      ["server", { ids: [], focusedAt: 40, documents: [] }],
      [
        "background",
        {
          ids: ["d7"],
          focusedAt: 30,
          documents: [{ id: "d7", name: "x.bin", slot: "background" }],
        },
      ],
      [
        "dump",
        { ids: ["d9"], focusedAt: 20, documents: [{ id: "d9", name: "bios.bin", slot: "A" }] },
      ],
      [
        "panels",
        { ids: ["d8"], focusedAt: 5, documents: [{ id: "d8", name: "CpuPei", slot: "part" }] },
      ],
    ];
    const order = windowTabs({ id: "me", focusedAt: 10 }, others);
    expect(order).toEqual(["dump", "me", "panels"]);
    openEmptyInPane("a", "bios.bin");
    const desk = new AgentDesk();
    desk.others = {
      documents: () => [{ document: { id: "d9", name: "bios.bin", slot: "A" }, tab: 1 }],
      tab: () => order.indexOf("me") + 1,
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

// 11h over 11f's going: the Analysis Server's tab told to go, which then stays, is what it last
// said — the reader not in it while no panel is up, in it once one is.
describe("a window told to go that stays (11h)", () => {
  const unnamed = (router: AgentRouter) =>
    void router
      .route("bytes", {
        tool: "bytes",
        arguments: new AgentArguments({}),
        progress: () => undefined,
        signal: { aborted: false },
      })
      .catch(() => undefined);

  it("keeps whether the reader can be in it", () => {
    const sent: string[] = [];
    const router = new AgentRouter({
      call: (runner) => sent.push(runner),
      cancel: () => undefined,
    });
    router.said("dump", { ids: ["d1"], focusedAt: 10 });
    router.said("server", { ids: ["d2"], focusedAt: 30, holdsReader: true });
    router.leaves("server");
    // What it says while going is kept for when it stays: its panel folded meanwhile.
    router.said("server", { ids: ["d2"], focusedAt: 30, holdsReader: false });
    router.stays("server");
    unnamed(router);
    expect(sent).toEqual(["dump"]);
    router.said("server", { ids: ["d2"], focusedAt: 30, holdsReader: true });
    unnamed(router);
    expect(sent).toEqual(["dump", "server"]);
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

// A page says itself before its restore has brought its documents back — after a reload, at a
// launch: its word says so, and a call waits for it (`Runner.restoring`).
// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreWorkspace
describe("a window whose restore is running", () => {
  const call = (
    tool: string,
    values: { [key: string]: string } = {},
    signal = { aborted: false }
  ) => ({
    tool,
    arguments: new AgentArguments(values),
    progress: () => undefined,
    signal,
  });
  const routerWith = (more: Partial<RunnerTransport> = {}) => {
    const sent: [string, string, number][] = [];
    const router = new AgentRouter({
      call: (runner, one) => sent.push([runner, one.tool, one.id]),
      cancel: () => undefined,
      ...more,
    });
    return { router, sent };
  };

  it("says so in its word to the service, and says it no more once the restore is over", async () => {
    const heard: unknown[] = [];
    const service = {
      answer: () => undefined,
      failed: () => undefined,
      progress: () => undefined,
      runner: (runner: unknown) => heard.push(runner),
    } as unknown as AgentServiceBridge;
    const host = globalThis as { window?: unknown; byteripperDesktop?: unknown };
    const hadWindow = "window" in host;
    if (!hadWindow) host.window = host;
    host.byteripperDesktop = { agent: { service } };
    try {
      let over = () => {};
      restoringHere(new Promise<void>((resolve) => (over = resolve)));
      await runCall(service, { id: 1, tool: "documents", values: {}, answerBound: 1000 });
      expect(heard.at(-1)).toMatchObject({ restoring: true });
      over();
      await vi.waitFor(() => expect(heard.at(-1)).not.toHaveProperty("restoring"));
      // A second restore once the window has said itself — the server tab's panels coming back
      // beside a workspace's: said at once, and over only when both are.
      let first = () => {};
      let second = () => {};
      const before = heard.length;
      restoringHere(new Promise<void>((resolve) => (first = resolve)));
      expect(heard.length, "said at once").toBe(before + 1);
      expect(heard.at(-1)).toMatchObject({ restoring: true });
      restoringHere(new Promise<void>((resolve) => (second = resolve)));
      first();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(heard.at(-1)).toMatchObject({ restoring: true });
      second();
      await vi.waitFor(() => expect(heard.at(-1)).not.toHaveProperty("restoring"));
    } finally {
      delete host.byteripperDesktop;
      if (!hadWindow) delete host.window;
    }
  });

  it("holds `documents` and `focus` until it is over, and runs them on what it brought back", async () => {
    vi.useFakeTimers();
    try {
      const { router, sent } = routerWith();
      router.said("restoring", { ids: [], focusedAt: 5, restoring: true });
      router.said("other", { ids: ["d9"], focusedAt: 1 });
      const listed = router.route("documents", call("documents"));
      const focused = router.route("focus", call("focus"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent).toEqual([]);
      router.said("restoring", { ids: ["d1"], focusedAt: 5 });
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.map(([to, tool]) => [to, tool])).toEqual([
        ["restoring", "documents"],
        ["other", "documents"],
        ["restoring", "focus"],
      ]);
      for (const [to, tool, id] of sent) {
        router.answered(to, id, jsonAnswer(tool === "documents" ? { documents: [] } : {}));
      }
      await listed;
      await focused;
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not hold a call naming a document already open", async () => {
    vi.useFakeTimers();
    try {
      const { router, sent } = routerWith();
      router.said("restoring", { ids: [], focusedAt: 5, restoring: true });
      router.said("other", { ids: ["d9"], focusedAt: 1 });
      const read = router.route("read", call("read", { document: "d9" }));
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.map(([to, tool]) => [to, tool])).toEqual([["other", "read"]]);
      router.answered("other", sent[0]?.[2] ?? 0, jsonAnswer({}));
      await read;
      // One not open yet may be one the restore brings back.
      void router.route("read", call("read", { document: "d1" }));
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a registry, and a module read from the store, wait for no restore", async () => {
    const { router, sent } = routerWith();
    router.said("restoring", { ids: [], focusedAt: 5, restoring: true });
    const read = [
      router.route("guid_registry", call("guid_registry")),
      router.route("code_query", call("code_query", { module: "ab" })),
    ];
    await vi.waitFor(() =>
      expect(sent.map(([, tool]) => tool)).toEqual(["guid_registry", "code_query"])
    );
    for (const [to, , id] of sent) router.answered(to, id, jsonAnswer({}));
    await Promise.all(read);
  });

  it("a page slow to come up and its restore share one bound", async () => {
    vi.useFakeTimers();
    try {
      const { router, sent } = routerWith({ coming: () => true });
      const listed = router.route("documents", call("documents"));
      await vi.advanceTimersByTimeAsync(WINDOW_ARRIVAL_MS - 1000);
      router.said("restoring", { ids: [], focusedAt: 5, restoring: true });
      await vi.advanceTimersByTimeAsync(500);
      expect(sent).toEqual([]);
      await vi.advanceTimersByTimeAsync(600);
      expect(sent.map(([to, tool]) => [to, tool])).toEqual([["restoring", "documents"]]);
      router.answered("restoring", sent[0]?.[2] ?? 0, jsonAnswer({ documents: [] }));
      await listed;
    } finally {
      vi.useRealTimers();
    }
  });

  it("past the bound, answers with what there is; withdrawn, is over", async () => {
    vi.useFakeTimers();
    try {
      const { router, sent } = routerWith();
      router.said("restoring", { ids: [], focusedAt: 5, restoring: true });
      const listed = router.route("documents", call("documents"));
      await vi.advanceTimersByTimeAsync(WINDOW_ARRIVAL_MS);
      expect(sent.map(([to, tool]) => [to, tool])).toEqual([["restoring", "documents"]]);
      router.answered("restoring", sent[0]?.[2] ?? 0, jsonAnswer({ documents: [] }));
      await listed;
      // The restore has had its time: the next call is not held for it again.
      const next = router.route("focus", call("focus"));
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.at(-1)?.slice(0, 2)).toEqual(["restoring", "focus"]);
      router.answered("restoring", sent.at(-1)?.[2] ?? 0, jsonAnswer({}));
      await next;

      const other = routerWith();
      other.router.said("restoring", { ids: [], focusedAt: 5, restoring: true });
      const signal = { aborted: false };
      const withdrawn = expect(
        other.router.route("focus", call("focus", {}, signal))
      ).rejects.toBeInstanceOf(AgentCancelled);
      signal.aborted = true;
      await vi.advanceTimersByTimeAsync(400);
      await withdrawn;
      // Gone while restoring: the call waits no more, and is refused as with no window.
      const gone = routerWith();
      gone.router.said("restoring", { ids: [], focusedAt: 5, restoring: true });
      const after = gone.router.route("focus", call("focus"));
      const refused = expect(after).rejects.toThrow("No window of ByteRipper is open.");
      await vi.advanceTimersByTimeAsync(10);
      gone.router.gone("restoring");
      await vi.advanceTimersByTimeAsync(10);
      await refused;
    } finally {
      vi.useRealTimers();
    }
  });
});

// Every dump's tab closed and an app tab open: the app runs on (upstream's
// `AppTabWindow.shouldClose`), and an agent's calls have no window to run in.
// @upstream ByteRipperApp/Agent/AgentDumpTools.swift#AgentDumpTools.openInNewTab
// @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.focused
describe("a call with no window to run it", () => {
  const call = (
    tool: string,
    values: { [key: string]: string } = {},
    signal = { aborted: false }
  ) => ({
    tool,
    arguments: new AgentArguments(values),
    progress: () => undefined,
    signal,
  });
  const routerWith = (more: Partial<RunnerTransport> = {}) => {
    const sent: [string, string, number][] = [];
    const seen = { opened: 0, closed: [] as string[], keeps: false };
    const router = new AgentRouter({
      call: (runner, one) => sent.push([runner, one.tool, one.id]),
      cancel: () => undefined,
      open: () => {
        seen.opened++;
      },
      close: (runner) => {
        if (seen.keeps) return false;
        seen.closed.push(runner);
        return true;
      },
      ...more,
    });
    return { router, sent, seen };
  };
  /** A call routed with no window, run in the tab made for it ("made"), and answered. */
  const intoMade = async (
    router: AgentRouter,
    sent: [string, string, number][],
    tool: string,
    values: { [key: string]: string } = {}
  ) => {
    const routed = router.route(tool, call(tool, values));
    await vi.advanceTimersByTimeAsync(10);
    router.said("made", { ids: [], focusedAt: 5 });
    await vi.advanceTimersByTimeAsync(10);
    return { routed, id: sent.at(-1)?.[2] ?? 0 };
  };

  it("lists no document, and makes no window for it", async () => {
    const { router, seen } = routerWith();
    expect(await router.route("documents", call("documents"))).toEqual(
      jsonAnswer({ documents: [] })
    );
    expect(seen.opened).toBe(0);
  });

  it("needing an open document, is told there is none at once, and no tab is made", async () => {
    const { router, seen } = routerWith();
    for (const tool of ["focus", "read", "show", "write", "uefi_tree"]) {
      await expect(router.route(tool, call(tool))).rejects.toThrow(
        "No file is open in ByteRipper."
      );
    }
    await expect(router.route("annotate", call("annotate", { document: "d1" }))).rejects.toThrow(
      "No file is open in ByteRipper."
    );
    expect(seen.opened).toBe(0);
    expect([...TOOLS_WITHOUT_A_FILE].sort()).toEqual([
      "annotate",
      "annotations",
      "code_modules",
      "code_query",
      "guid_registry",
      "library_registry",
      "microcode_catalogue",
      "open_dump",
      "register_registry",
      "remove_annotations",
      "survey",
    ]);
  });

  it("runs in the dump's tab the shell makes for it, once that tab says itself", async () => {
    const { router, sent, seen } = routerWith();
    const routed = router.route("open_dump", call("open_dump", { path: "/bench/a.bin" }));
    await Promise.resolve();
    expect(seen.opened).toBe(1);
    expect(sent).toEqual([]);
    router.said("made", { ids: [], focusedAt: 5 });
    await vi.waitFor(() =>
      expect(sent.map(([to, tool]) => [to, tool])).toEqual([["made", "open_dump"]])
    );
    router.answered("made", 1, jsonAnswer({ document: "d1" }));
    expect(await routed).toEqual(jsonAnswer({ document: "d1" }));
  });

  it("the tab made for it goes once a call leaves it empty, and stays while it holds one", async () => {
    vi.useFakeTimers();
    try {
      const { router, seen } = routerWith();
      const opened = router.route("open_dump", call("open_dump", { path: "/bench/a.bin" }));
      await vi.advanceTimersByTimeAsync(10);
      router.said("made", { ids: [], focusedAt: 5 });
      await vi.advanceTimersByTimeAsync(10);
      router.answered("made", 1, jsonAnswer({ document: "d1" }));
      await opened;
      router.said("made", { ids: ["d1"], focusedAt: 5 });
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS);
      expect(seen.closed, "it holds what it opened").toEqual([]);
      // `show` puts it on screen in a tab of its own: the one made for it is left empty.
      const shown = router.route("show", call("show", { document: "d1" }));
      await vi.advanceTimersByTimeAsync(10);
      router.answered("made", 2, jsonAnswer({ document: "d2" }));
      await shown;
      router.said("made", { ids: [], focusedAt: 5 });
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS);
      expect(seen.closed).toEqual(["made"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the tab made for a call that failed goes", async () => {
    vi.useFakeTimers();
    try {
      const { router, seen } = routerWith();
      const failed = router.route("open_dump", call("open_dump", { path: "/bench/none.bin" }));
      const refused = expect(failed).rejects.toThrow("not there");
      await vi.advanceTimersByTimeAsync(10);
      router.said("made", { ids: [], focusedAt: 5 });
      await vi.advanceTimersByTimeAsync(10);
      router.failed("made", 1, "tool", "not there");
      await refused;
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS);
      expect(seen.closed).toEqual(["made"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the tab made for it stays while another call runs there, and goes at that one's end", async () => {
    vi.useFakeTimers();
    try {
      const { router, sent, seen } = routerWith();
      const first = await intoMade(router, sent, "annotations");
      const second = router.route("open_dump", call("open_dump", { path: "/bench/big.bin" }));
      await vi.advanceTimersByTimeAsync(10);
      const secondId = sent.at(-1)?.[2] ?? 0;
      router.answered("made", first.id, jsonAnswer({ annotations: [] }));
      await first.routed;
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS * 2);
      expect(seen.closed, "open_dump still runs there").toEqual([]);
      router.failed("made", secondId, "tool", "not there");
      await expect(second).rejects.toThrow("not there");
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS);
      expect(seen.closed).toEqual(["made"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a call coming while the made tab closes is not sent there: a tab is made for it", async () => {
    vi.useFakeTimers();
    try {
      const { router, sent, seen } = routerWith();
      const first = await intoMade(router, sent, "annotations");
      router.answered("made", first.id, jsonAnswer({ annotations: [] }));
      await first.routed;
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS);
      expect(seen.closed).toEqual(["made"]);
      // Closed, not gone yet.
      const later = router.route("survey", call("survey"));
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.length, "nothing sent into the tab going").toBe(1);
      expect(seen.opened).toBe(2);
      router.gone("made");
      router.said("again", { ids: [], focusedAt: 6 });
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.at(-1)?.slice(0, 2)).toEqual(["again", "survey"]);
      router.answered("again", sent.at(-1)?.[2] ?? 0, jsonAnswer({ groups: [] }));
      await later;
    } finally {
      vi.useRealTimers();
    }
  });

  it("a made tab the shell keeps runs calls again", async () => {
    vi.useFakeTimers();
    try {
      const { router, sent, seen } = routerWith();
      seen.keeps = true;
      const first = await intoMade(router, sent, "annotations");
      router.answered("made", first.id, jsonAnswer({ annotations: [] }));
      await first.routed;
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS);
      expect(seen.closed).toEqual([]);
      const next = router.route("annotations", call("annotations"));
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.at(-1)?.slice(0, 2)).toEqual(["made", "annotations"]);
      expect(seen.opened).toBe(1);
      router.answered("made", sent.at(-1)?.[2] ?? 0, jsonAnswer({ annotations: [] }));
      await next;
    } finally {
      vi.useRealTimers();
    }
  });

  it("a tab that comes after its call gave up is looked at as the others, and goes empty", async () => {
    vi.useFakeTimers();
    try {
      const { router, seen } = routerWith();
      const routed = router.route("survey", call("survey"));
      const refused = expect(routed).rejects.toThrow("No window of ByteRipper is open.");
      await vi.advanceTimersByTimeAsync(WINDOW_ARRIVAL_MS);
      await refused;
      router.said("made", { ids: [], focusedAt: 5 });
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS);
      expect(seen.closed).toEqual(["made"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a tab that comes after its call was withdrawn goes; one the shell keeps is asked about once", async () => {
    vi.useFakeTimers();
    try {
      const { router, seen } = routerWith();
      const withdrawn = new AbortController();
      const routed = router.route("survey", { ...call("survey"), signal: withdrawn.signal });
      const refused = expect(routed).rejects.toThrow();
      withdrawn.abort();
      await vi.advanceTimersByTimeAsync(300);
      await refused;
      const asked = vi.spyOn(router, "leaves");
      seen.keeps = true;
      router.said("person", { ids: [], focusedAt: 5 });
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS * 10);
      expect(asked).toHaveBeenCalledTimes(1);
      seen.keeps = false;
      router.said("made", { ids: [], focusedAt: 6 });
      await vi.advanceTimersByTimeAsync(LEFT_EMPTY_MS);
      expect(seen.closed).toEqual(["made"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("with a dump's tab whose page is not up yet, waits for it, and past that is refused", async () => {
    vi.useFakeTimers();
    try {
      const { router, sent, seen } = routerWith({ coming: () => true });
      const listed = router.route("documents", call("documents"));
      const focused = router.route("focus", call("focus"));
      await vi.advanceTimersByTimeAsync(10);
      expect(sent).toEqual([]);
      router.said("restored", { ids: ["d1"], focusedAt: 5 });
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.map(([to, tool]) => [to, tool])).toEqual([
        ["restored", "documents"],
        ["restored", "focus"],
      ]);
      for (const [, tool, id] of sent) {
        router.answered("restored", id, jsonAnswer(tool === "documents" ? { documents: [] } : {}));
      }
      await listed;
      await focused;
      expect(seen.opened, "no tab made for these").toBe(0);

      const none = routerWith({ coming: () => true });
      const late = none.router.route("documents", call("documents"));
      const refused = expect(late).rejects.toThrow("No window of ByteRipper is open.");
      await vi.advanceTimersByTimeAsync(WINDOW_ARRIVAL_MS);
      await refused;
      expect(none.seen.opened).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is refused as before when the shell makes none, or none comes in time", async () => {
    const none = new AgentRouter({ call: () => undefined, cancel: () => undefined });
    await expect(none.route("open_dump", call("open_dump"))).rejects.toThrow(
      "No window of ByteRipper is open."
    );
    vi.useFakeTimers();
    try {
      const { router } = routerWith({ open: () => undefined });
      const routed = router.route("survey", call("survey"));
      const refused = expect(routed).rejects.toThrow("No window of ByteRipper is open.");
      await vi.advanceTimersByTimeAsync(WINDOW_ARRIVAL_MS);
      await refused;
    } finally {
      vi.useRealTimers();
    }
  });

  it("is withdrawn while it waits", async () => {
    vi.useFakeTimers();
    try {
      const { router } = routerWith({ open: () => undefined });
      const signal = { aborted: false };
      const routed = router.route("annotations", call("annotations", {}, signal));
      const withdrawn = expect(routed).rejects.toBeInstanceOf(AgentCancelled);
      signal.aborted = true;
      await vi.advanceTimersByTimeAsync(400);
      await withdrawn;
    } finally {
      vi.useRealTimers();
    }
  });
});
