import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { documentsFrontToBack, windowToRun } from "@/core/agent/agentHost";
import { jsonAnswer } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import type { AgentBridge } from "@/platform/desktop/agentBridge";
import {
  installDesktopOwnWindowsForTesting,
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
} from "@/platform/desktop/desktopWindows";
import { AgentService } from "@/state/agent/agentService";
import { agentShell } from "@/state/agent/agentShell";
import { holdsReader } from "@/state/agent/agentWindows";
import { showsCode } from "@/state/codeScreen";
import { openCatalogueCode } from "@/state/openLinkedPart";
import { partPane } from "@/state/paneId";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import { foldParts, isSlot, paneState, raisePart, workspaceStore } from "@/state/workspaceStore";

/**
 * The agent and the Analysis Server's tab (11h): the modules opened there from the catalogue are
 * documents to it, read and raised as a dump's parts are; with no panel up, the tab is passed
 * over for the window behind it.
 *
 * @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests
 * @upstream-differs the tab is a page of its own, which runs the calls on its panels: what upstream
 * asks of one desk over every tab is asked here of that page's desk, and of the router that picks
 * the window
 */

const agent = setUpFirmwareAgent({ readsCode: true });

/**
 * A module's analysis and bytes, as the catalogue hands them to the tab.
 *
 * @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.store
 */
function opening(fill: number, name: string) {
  const bytes = new Uint8Array(0x100).fill(fill);
  const manifest: AnalysisManifest = {
    schema: CodeAnalysisSchema.current,
    module: {
      sha256: SHA256Digest.of(bytes),
      size: bytes.length,
      name,
      kind: "TE",
      language: "x86:LE:32:default",
      imageBase: "0x0",
    },
    recipe: {
      id: "code-v2-ghidra-12.1.2",
      exporter: 2,
      ghidra: "12.1.2",
      script: "ExportCode.java",
    },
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
      {"entry":"0x0","name":"entry","c":"return ${name};","instructions":[
        {"address":"0x0","bytes":"90","mnemonic":"NOP","text":"NOP"}]},
      {"entry":"0x10","name":"Second","c":"return 1;","instructions":[
        {"address":"0x10","bytes":"90","mnemonic":"NOP","text":"NOP"}]}]}`)
  );
  return { manifest, artifact, bytes };
}

const listed = async (): Promise<{ [key: string]: Json }[]> => {
  const answer = await agent.call("documents");
  return member(answer.json, "documents") as { [key: string]: Json }[];
};

const expanded = () => {
  const up = workspaceStore.getSnapshot().dock.expanded;
  return up === undefined ? undefined : partPane(up);
};

beforeEach(() => {
  resetWindowLaunchForTesting();
  installDesktopWorkspaceForTesting({
    launch: () => ({ adopt: false, own: "analysisServer", tab: true }),
    hold: () => {},
  });
  installDesktopOwnWindowsForTesting({ open: () => {}, onShow: () => () => {}, close: () => {} });
  // As the shell brings a place forward: a part's panel is raised.
  agentShell.bringForward = (pane) => {
    if (!isSlot(pane)) raisePart(pane);
  };
});

afterEach(() => {
  agentShell.bringForward = undefined;
  installDesktopWorkspaceForTesting();
  installDesktopOwnWindowsForTesting();
  resetWindowLaunchForTesting();
});

describe("the Analysis Server's tab, to an agent (DK12)", () => {
  /** @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testAnAgentSeesAndRaisesAPanelOfThisTab */
  it("lists the modules opened from the catalogue, reads their code, and raises their panels", async () => {
    const a = openCatalogueCode(opening(0x90, "CpuPei"));
    const b = openCatalogueCode(opening(0x91, "PeiCore"));
    const documents = await listed();
    expect(documents.map((one) => one.name)).toEqual(["CpuPei", "PeiCore"]);
    expect(documents.map((one) => one.slot)).toEqual(["part", "part"]);
    expect(documents[0]?.part_of).toBeUndefined();
    expect(member((await agent.call("focus")).json, "name")).toBe("PeiCore");

    const first = documents[0]?.id as string;
    expect(showsCode(paneState(a)?.code), "open_code and code_query read its analysis").toBe(true);
    const opened = await agent.call("open_code", { document: first });
    expect(opened.isError).toBe(false);
    expect(member(opened.json, "document")).toBe(first);
    expect(expanded()).toBe(a);
    expect(a).not.toBe(b);
  });

  /** @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testTheTabWithNoPanelUpIsPassedOverForTheDump */
  it("is passed over for the dump behind it while no panel is up", async () => {
    openCatalogueCode(opening(0x90, "CpuPei"));
    expect(holdsReader()).toBe(true);
    foldParts();
    // Its panels are still its documents; the reader is in none of them.
    expect((await listed()).map((one) => one.slot)).toEqual(["part"]);
    expect(holdsReader()).toBe(false);
    expect((await agent.call("focus")).isError).toBe(true);

    // The router, over this tab in front and a dump's window behind it.
    const windows = [
      ["server", { ids: ["d1"], focusedAt: 20, holdsReader: false }],
      ["dump", { ids: ["d2"], focusedAt: 10 }],
    ] as const;
    expect(windowToRun(windows, new AgentArguments({}))).toBe("dump");
    expect(windowToRun(windows, new AgentArguments({ document: "d1" }))).toBe("server");
    const together = documentsFrontToBack(
      [
        jsonAnswer({ documents: [{ id: "d1", slot: "part", tab: 1 }] }),
        jsonAnswer({ documents: [{ id: "d2", slot: "A", tab: 1, focused: true }] }),
      ],
      [false, true]
    );
    expect(together).toEqual([
      { id: "d1", slot: "part", tab: 1 },
      { id: "d2", slot: "A", tab: 2, focused: true },
    ]);
  });

  it("sets no pair side by side in panes it never shows", async () => {
    openCatalogueCode(opening(0x90, "CpuPei"));
    openCatalogueCode(opening(0x91, "PeiCore"));
    const [first, second] = (await listed()).map((one) => one.id as string);
    const compared = await agent.call("compare", {
      document: first ?? null,
      against: second ?? null,
    });
    expect(compared.isError).toBe(true);
    expect(compared.text).toContain("There is no window to open the pair in");
    expect(workspaceStore.getSnapshot().panes.a).toBeUndefined();
  });

  // @upstream ByteRipperTests/AgentEditToolsTests.swift#AgentEditToolsTests.testAFileOpenedReadOnlyIsNeverChanged
  // @upstream ByteRipperTests/AgentEditToolsTests.swift#AgentEditToolsTests.testAReadOnlyParentIsRefused
  it("changes nothing of a module opened read-only, and says it is read-only", async () => {
    const module = openCatalogueCode(opening(0x90, "CpuPei"));
    agent.service.store.update((state) => ({ ...state, editsAllowed: true }));
    const [listedModule] = await listed();
    expect(listedModule?.read_only).toBe(true);
    const id = listedModule?.id as string;
    const named = `CpuPei (${id})`;
    const readOnly = `${named} is open read-only; nothing in it can be changed.`;

    const written = await agent.call("write", {
      document: id,
      offset: "0x0",
      bytes: "AA",
      label: "Patch",
    });
    expect(written.text).toBe(readOnly);
    // The module edits go through the same refusal before the module is asked.
    for (const [repair, args] of [
      ["uefi_fix_checksum", { document: id, node: "0" }],
      ["fit_fix_checksum", { document: id }],
    ] as const) {
      const repaired = await agent.call(repair, args);
      expect(repaired.isError, repair).toBe(true);
      expect(repaired.text, repair).toBe(readOnly);
    }
    const pane = paneState(module);
    expect([...((await pane?.document.read(0, 2)) ?? [])]).toEqual([0x90, 0x90]);
    expect(pane?.document.isDirty).toBe(false);

    // A part of it may be edited, and is not put back.
    const opened = await agent.call("open_part", {
      document: id,
      offset: "0x10",
      length: "0x10",
      name: "Zone",
    });
    const part = member(opened.json, "document") as string;
    expect((await listed()).find((one) => one.id === part)?.read_only).toBe(false);
    const edited = await agent.call("write", {
      document: part,
      offset: "0x0",
      bytes: "AA",
      label: "Patch",
    });
    expect(edited.isError).toBe(false);
    const put = await agent.call("update_in_parent", { document: part });
    expect(put.isError).toBe(true);
    expect(put.text).toContain("“CpuPei” is read-only");
    expect(put.text).toContain(
      "Its bytes cannot be changed, so “Zone” cannot be put back into it."
    );
    expect([...((await pane?.document.read(0x10, 1)) ?? [])]).toEqual([0x90]);
  });

  it("runs the calls on its panels, as a window of the workspace runs them on its files", () => {
    const shell = { service: {} } as unknown as AgentBridge;
    expect(new AgentService(shell, undefined, false).role).toBe("runner");
    resetWindowLaunchForTesting();
    installDesktopWorkspaceForTesting({
      launch: () => ({ adopt: false, own: "agent", tab: true }),
      hold: () => {},
    });
    expect(new AgentService(shell, undefined, false).role).toBe("view");
  });
});
