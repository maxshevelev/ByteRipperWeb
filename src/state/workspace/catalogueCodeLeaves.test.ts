import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { CopyPartCodec } from "@/core/parts/partCodec";
import { encodeUtf8 } from "@/core/text/utf";
import {
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
} from "@/platform/desktop/desktopWindows";
import { AgentDesk } from "@/state/agent/agentDesk";
import { AgentEditTools } from "@/state/agent/agentEditTools";
import { AgentHostTools } from "@/state/agent/agentHostTools";
import { bookmarksStore, marksFor, seedBookmarks } from "@/state/bookmarksStore";
import { openCatalogueCode, openLinkedPart } from "@/state/openLinkedPart";
import { updateInParentQuietly } from "@/state/partUpdate";
import { KeptContentClient } from "@/state/sessions/keptContent";
import { releaseSession } from "@/state/sessions/pageSessions";
import { settingsStore } from "@/state/settingsStore";
import * as transfer from "@/state/workspace/paneTransfer";
import {
  installPanePeerForTesting,
  type PaneChannel,
  paneTransferPeer,
  thisWindow,
} from "@/state/workspace/paneTransfer";
import { describedElsewhere } from "@/state/workspace/parentLinks";
import { startShellTab, startShellWorkspace } from "@/state/workspace/shellWorkspace";
import {
  isLeftOutOfWorkspace,
  keepWaitingWorkspace,
  recordWorkspace,
} from "@/state/workspace/workspaceRecorder";
import {
  closePane,
  closePart,
  isCatalogueCode,
  openInPane,
  type PartId,
  paneState,
  workspaceStore,
} from "@/state/workspaceStore";

/**
 * A module's code let go from the analysis server's catalogue into a tab of its own: the tab is
 * the module's, read-only, and written nowhere (`Design/CODE_ANALYSIS_CLIENT.md`, stage 11).
 *
 * @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests
 * @upstream-differs the tab let go from and the tab made are one page here: the pane crosses
 *   between two ends of the windows' channel, over one store
 */

function opening(fill = 0x90, name = "CpuPei") {
  const bytes = new Uint8Array(0x100).fill(fill);
  const manifest: AnalysisManifest = {
    schema: CodeAnalysisSchema.current,
    module: { sha256: SHA256Digest.of(bytes), size: bytes.length, name, kind: "TE" },
    recipe: { id: "code-v2-ghidra-12.1.2", exporter: 2, ghidra: "12.1.2", script: "E.java" },
    artifact: {
      sha256: SHA256Digest.of(encodeUtf8("artifact")),
      size: 8,
      mediaType: "application/json",
    },
    source: {},
    analyzedAt: "2026-10-25T15:00:00+00:00",
    stats: AnalysisStats.make(),
  };
  const artifact = CodeArtifact.fromData(
    encodeUtf8(`{"script_version":2,"ghidra":"12.1.2","functions":[
      {"entry":"0x0","name":"entry","c":"return Status;","instructions":[
        {"address":"0x0","bytes":"90","mnemonic":"NOP","text":"NOP"}]}]}`)
  );
  return { ok: true as const, manifest, artifact, bytes };
}

/** Channels joined into one bus. */
function bus(): () => PaneChannel {
  const members = new Set<(event: { data: unknown }) => void>();
  return () => {
    const mine = new Set<(event: { data: unknown }) => void>();
    return {
      postMessage(data) {
        for (const other of members) if (!mine.has(other)) queueMicrotask(() => other({ data }));
      },
      addEventListener: (_type, listener) => {
        mine.add(listener);
        members.add(listener);
      },
      removeEventListener: (_type, listener) => {
        members.delete(listener);
      },
      close: () => {},
    };
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const panels = () => workspaceStore.getSnapshot().dock.panels.length;

function dump(slot: "a" | "b", name = "bios.bin"): void {
  openInPane(slot, {
    name,
    size: 0x100,
    lastModified: 0,
    source: new Blob([new Uint8Array(0x100)]),
  });
}

describe("a parent another window shows read-only", () => {
  it("is not written into: the update says it is read-only", async () => {
    dump("b");
    const part = (await openLinkedPart({
      parent: "b",
      name: "part",
      source: [1, 5],
      codec: new CopyPartCodec(),
    })) as PartId;
    await paneState(part)?.document.insert(0, Uint8Array.of(1));
    const parent = paneState("b")?.document;
    if (parent === undefined) throw new Error("no parent");
    // Its window took it: the session goes on, and that window says what it is.
    releaseSession(parent);
    closePane("b");
    const describe = (readOnly?: true) =>
      describedElsewhere.update(() => new Map([["other", [{ session: parent.id, readOnly }]]]));
    describe(true);
    const outcome = await updateInParentQuietly(part, false);
    describedElsewhere.update(() => new Map());
    if (outcome.kind !== "refused") throw new Error(outcome.kind);
    expect(outcome.refusal.title.text).toBe("“bios.bin” is read-only");
  });
});

/** This page is both tabs: the one the panel is in, and the one made for it. */
function tabs(): string {
  const join = bus();
  const from = paneTransferPeer(join(), thisWindow);
  installPanePeerForTesting(paneTransferPeer(join(), thisWindow));
  return from.me;
}

beforeEach(() => {
  seedBookmarks([]);
  resetWindowLaunchForTesting();
  installDesktopWorkspaceForTesting({ launch: () => ({ adopt: false }), hold: () => {} });
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => setTimeout(call, 0));
});

afterEach(() => {
  installPanePeerForTesting();
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  for (const slot of ["a", "b"] as const) if (paneState(slot) !== undefined) closePane(slot);
  installDesktopWorkspaceForTesting();
  resetWindowLaunchForTesting();
  settingsStore.update((state) => ({ ...state, restoresWorkspace: false }));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a panel of the catalogue let go into a tab of its own", () => {
  // @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testAPanelLeavesForATabThatIsNotKeptInTheSession
  it("leaves for a tab that is its code, read-only, and not kept in the session", async () => {
    const part = openCatalogueCode(opening());
    const taken = await transfer.bringPane(tabs(), part, "a", false);
    await settle();
    expect(taken.kind).toBe("pane");
    expect(panels()).toBe(0);
    const pane = paneState("a");
    expect(pane?.name).toBe("CpuPei");
    expect(pane?.readOnly).toBe(true);
    expect(pane?.code).toBeDefined();
    expect(isCatalogueCode(workspaceStore.getSnapshot())).toBe(true);
    expect(isLeftOutOfWorkspace()).toBe(true);
  });

  // @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testADragToTheNewTabStripMovesAndOptionCopies
  // @upstream-differs the strip coming up and going again is the drag's (`newWindowStripStore`)
  it("stays when it is copied, and the copy is from the catalogue too", async () => {
    const part = openCatalogueCode(opening());
    await transfer.bringPane(tabs(), part, "a", true);
    await settle();
    expect(panels()).toBe(1);
    expect(isCatalogueCode(workspaceStore.getSnapshot())).toBe(false);
    closePart(part);
    expect(paneState("a")?.name).toBe("CpuPei copy");
    expect(isCatalogueCode(workspaceStore.getSnapshot())).toBe(true);
  });

  // @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testADumpsPanelCanBeLetGoOnThisTabsStrip
  it.each([false, true])("is here when what came after it failed (copied: %s)", async (copy) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const part = openCatalogueCode(opening());
    const join = bus();
    const from = paneTransferPeer(join(), {
      ...thisWindow,
      offer: async (pane, copied) => {
        const offer = await thisWindow.offer(pane, copied);
        // Read only for the code screen, once the pane is in its place.
        const taken = Object.defineProperty({ ...offer.taken }, "marks", {
          get: () => {
            throw new Error("no marks");
          },
        });
        return { ...offer, taken };
      },
    });
    installPanePeerForTesting(paneTransferPeer(join(), thisWindow));
    const taken = await transfer.bringPane(from.me, part, "a", copy);
    await settle();
    expect(taken.kind).toBe(copy ? "copy" : "pane");
    expect(paneState("a")).toBeDefined();
    expect(panels()).toBe(copy ? 1 : 0);
  });

  it("is refused when its session ended on the way", async () => {
    const part = openCatalogueCode(opening());
    const join = bus();
    const from = paneTransferPeer(join(), {
      ...thisWindow,
      offer: async (pane, copied) => {
        const offer = await thisWindow.offer(pane, copied);
        return { ...offer, taken: { ...offer.taken, session: "gone" } as never };
      },
    });
    installPanePeerForTesting(paneTransferPeer(join(), thisWindow));
    dump("a", "old.bin");
    const taken = await transfer.bringPane(from.me, part, "a", false);
    expect(taken).toEqual({ kind: "refused", reason: "gone" });
    expect(paneState("a")?.name).toBe("old.bin");
    expect(panels()).toBe(1);
  });

  it("is no tab of the catalogue's when the panel was a dump's", async () => {
    dump("b");
    const part = (await openLinkedPart({
      parent: "b",
      name: "part",
      source: [1, 5],
      codec: new CopyPartCodec(),
    })) as PartId;
    await transfer.bringPane(tabs(), part, "a", false);
    await settle();
    closePane("b");
    expect(panels()).toBe(0);
    expect(paneState("a")?.name).toBe("part");
    expect(isCatalogueCode(workspaceStore.getSnapshot())).toBe(false);
    expect(isLeftOutOfWorkspace()).toBe(false);
  });

  it("brings its own marks with it, and none of the tab it came to", async () => {
    installDesktopWorkspaceForTesting({
      launch: () => ({ adopt: false, own: "analysisServer", tab: true }),
      hold: () => {},
    });
    resetWindowLaunchForTesting();
    const part = openCatalogueCode(opening());
    marksFor(part)?.store.toggle(0x40);
    bookmarksStore.update((state) => ({ ...state, bookmarks: [{ row: 0x20, name: "other" }] }));
    await transfer.bringPane(tabs(), part, "a", false);
    await settle();
    expect(bookmarksStore.getSnapshot().bookmarks).toEqual([{ row: 0x40, name: "" }]);
  });

  it("lets go of nothing that came to its place meanwhile, and says whether it is still here", async () => {
    dump("a", "old.bin");
    const gone = await thisWindow.offer("a", false);
    dump("a", "new.bin");
    expect(gone.letGo()).toBe(true);
    expect(paneState("a")?.name).toBe("new.bin");
  });

  it("brings the marks of a dump's part too, to a tab with nothing in it", async () => {
    dump("b");
    const part = (await openLinkedPart({
      parent: "b",
      name: "part",
      source: [0x10, 0x60],
      codec: new CopyPartCodec(),
    })) as PartId;
    marksFor(part)?.store.toggle(0x40);
    // The window it comes from goes on showing the dump, which is out of this one's way here.
    const join = bus();
    const from = paneTransferPeer(join(), {
      ...thisWindow,
      offer: async (pane, copy) => {
        const offer = await thisWindow.offer(pane, copy);
        closePane("b");
        return offer;
      },
    });
    installPanePeerForTesting(paneTransferPeer(join(), thisWindow));
    await transfer.bringPane(from.me, part, "a", false);
    await settle();
    expect(paneState("a")?.name).toBe("part");
    expect(bookmarksStore.getSnapshot().bookmarks).toEqual([{ row: 0x30, name: "" }]);
  });

  it("stands beside a file as an ordinary comparison, which is kept", async () => {
    const part = openCatalogueCode(opening());
    await transfer.bringPane(tabs(), part, "a", false);
    await settle();
    dump("b");
    expect(isCatalogueCode(workspaceStore.getSnapshot())).toBe(false);
    closePane("b");
    expect(isCatalogueCode(workspaceStore.getSnapshot())).toBe(true);
    closePane("a");
    expect(isCatalogueCode(workspaceStore.getSnapshot())).toBe(false);
  });
});

describe("a tab of the catalogue's code", () => {
  it("is said to the shell to be left out, and to be back in once a file stands beside it", async () => {
    vi.stubGlobal("window", {});
    const told: boolean[] = [];
    installDesktopWorkspaceForTesting({
      launch: () => ({ adopt: false }),
      hold: (_id, _restores, leftOut) => told.push(leftOut === true),
    });
    const stop = startShellWorkspace();
    try {
      const part = openCatalogueCode(opening());
      await transfer.bringPane(tabs(), part, "a", false);
      await settle();
      dump("b");
      expect(told).toEqual([false, true, false]);
    } finally {
      stop();
    }
  });

  it("does not go while a pane is still on its way", async () => {
    vi.stubGlobal("window", {});
    const from = tabs();
    const stop = startShellTab();
    try {
      const part = openCatalogueCode(opening());
      transfer.panePeer()?.expect(transfer.panePeer()?.me ?? "", part);
      const shell = (window as unknown as { __byteripperShell: { unsaved(): Promise<number> } })
        .__byteripperShell;
      let answered = false;
      const asked = shell.unsaved().then(() => {
        answered = true;
      });
      await settle();
      expect(answered).toBe(false);
      // Taken and shown: what it waited for has landed.
      await transfer.bringPane(from, part, "a", false);
      await transfer.panePeer()?.settled(0);
      await asked;
    } finally {
      stop();
    }
  });

  it("does not wait for a pane that never lands past the time the shell gives an answer", async () => {
    vi.stubGlobal("window", {});
    tabs();
    const stop = startShellTab();
    vi.useFakeTimers();
    try {
      transfer.panePeer()?.expect(transfer.panePeer()?.me ?? "", "a");
      const shell = (window as unknown as { __byteripperShell: { unsaved(): Promise<number> } })
        .__byteripperShell;
      const answered = vi.fn();
      void shell.unsaved().then(answered);
      await vi.advanceTimersByTimeAsync(2_400);
      expect(answered).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(answered).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      stop();
    }
  });

  // @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.snapshot
  it("is written nowhere, and its record is said to be up to date", async () => {
    settingsStore.update((state) => ({ ...state, restoresWorkspace: true }));
    const begun = vi
      .spyOn(KeptContentClient.prototype, "beginSnapshot")
      .mockResolvedValue(undefined);
    const part = openCatalogueCode(opening());
    await transfer.bringPane(tabs(), part, "a", false);
    await settle();
    expect(await recordWorkspace(true)).toBe(true);
    expect(begun).not.toHaveBeenCalled();
  });

  it("is written nowhere, but not while what waits for its files is this tab's", async () => {
    const part = openCatalogueCode(opening());
    await transfer.bringPane(tabs(), part, "a", false);
    await settle();
    keepWaitingWorkspace(true);
    expect(isLeftOutOfWorkspace()).toBe(false);
    keepWaitingWorkspace(false);
    expect(isLeftOutOfWorkspace()).toBe(true);
  });

  // @upstream ByteRipperTests/AgentEditToolsTests.swift#AgentEditToolsTests.testAFileOpenedReadOnlyIsNeverChanged
  it("is never changed by an agent, which is told why", async () => {
    const part = openCatalogueCode(opening());
    await transfer.bringPane(tabs(), part, "a", false);
    await settle();
    const tools = new AgentEditTools(new AgentDesk());
    tools.isAllowed = () => true;
    const write = tools.write(new AgentArguments({ offset: 0, bytes: "AA", label: "X" }));
    await expect(write).rejects.toThrow(/is open read-only; nothing in it can be changed\.$/);
    const documents = new AgentHostTools(new AgentDesk()).documents();
    expect(JSON.stringify(documents)).toContain('"read_only":true');
    expect(paneState("a")?.document.isDirty).toBe(false);
  });
});
