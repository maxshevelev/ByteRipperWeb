import { describe, expect, it, vi } from "vitest";
import { toolListing } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { fixtureBytes } from "@/core/testing/fixtureFile";
import { decodeUtf8 } from "@/core/text/utf";
import { factoryRegion, file, INTEL, usedRegion } from "@/firmware/me/testing/meCleaningRegions";
import { readyFirmware } from "@/state/firmwareReady";
import {
  analyzePaneMe,
  applyPaneMeCleaning,
  closeFirmware,
  isPaneMeClean,
  parsePaneFirmware,
  planPaneMeCleaning,
} from "@/state/firmwareStore";
import type { PaneId } from "@/state/paneId";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import { contentStamp } from "@/state/toolEdits";
import { paneState } from "@/state/workspaceStore";

/**
 * `me_clear`, the panel's Clear ME for an agent, over the real ME worker: the region's factory
 * bytes written as one undo step, only when the person allows it, and nothing written on a refusal.
 *
 * What the analysis says of the firmware is given here: a family is told by the manifest's key,
 * which no region built for a test has.
 */
const analysis = vi.hoisted(() => ({
  family: "csme",
  version: { major: 12 },
  manufacturingState: "willClose",
}));
/** What happens to the pane while the agent's call reads it. */
const meanwhile = vi.hoisted(() => ({ act: undefined as (() => Promise<void>) | undefined }));
vi.mock("@/state/meAgentReading", () => ({
  meAgentReading: async (pane: PaneId) => {
    await readyFirmware(pane);
    const act = meanwhile.act;
    meanwhile.act = undefined;
    await act?.();
    return { analysis };
  },
}));

const agent = setUpFirmwareAgent();
const factory = factoryRegion(12, 0);
const used = usedRegion(factory, 12, 0);

const bytesNow = async (): Promise<Uint8Array> => {
  const document = paneState("a")?.document;
  if (document === undefined) throw new Error("no file is open");
  return document.read(0, document.size);
};
const same = (one: Uint8Array, two: Uint8Array) =>
  one.length === two.length && one.every((byte, at) => byte === two[at]);

describe("me_clear", () => {
  // @upstream ByteRipperTests/AgentToolListTests.swift#AgentToolListTests.testTheAppServesTheToolListItsAgentsPlanAgainst
  it("is listed as upstream lists it", () => {
    const golden = JSON.parse(
      decodeUtf8(fixtureBytes("src/state/agent/fixtures/upstreamMeClear.json"))
    ) as Json;
    const tool = agent.service.allTools().find((one) => one.name === "me_clear");
    expect(tool === undefined ? undefined : toolListing(tool)).toEqual(golden);
  });

  it("writes the factory's bytes as one undo step, and tells what to warn of", async () => {
    agent.open(used);
    agent.service.setEditsAllowed(true);
    const { json } = await agent.call("me_clear");
    expect(same(await bytesNow(), factory)).toBe(true);
    expect(member(json, "areas")).toEqual(["MFS", "FLOG", "IVBP", "PSVN", "UEP"]);
    expect(member(json, "warnings")).toEqual([
      "The fTPM keys are lost: BitLocker will ask for its recovery key.",
      "The first boot closes End of Manufacturing. This cannot be undone.",
      "Keep the original dump.",
    ]);
    expect(member(json, "saved")).toBe(false);
    expect(await isPaneMeClean("a")).toBe(true);
    await paneState("a")?.document.undo();
    expect(same(await bytesNow(), used)).toBe(true);
    expect(await isPaneMeClean("a")).toBe(false);
  });

  it("writes nothing without the person's permission", async () => {
    agent.open(used);
    const refused = await agent.call("me_clear");
    expect(refused.isError).toBe(true);
    expect(refused.text.startsWith("Editing is switched off.")).toBe(true);
    expect(same(await bytesNow(), used)).toBe(true);
  });

  it("says why a region is left as it is", async () => {
    const lost = usedRegion(factory, 12, 0, [file(6, INTEL), file(9, [1])]);
    agent.open(lost);
    agent.service.setEditsAllowed(true);
    const refused = await agent.call("me_clear");
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("The MFS has no file with the OEM settings (fitc.cfg).");
    expect(refused.text).toContain("they cannot be read. The settings can be taken from the");
    expect(refused.text.endsWith("Nothing was written.")).toBe(true);
    expect(same(await bytesNow(), lost)).toBe(true);
  });

  it("writes nothing into a file opened in the pane while the change was worked out", async () => {
    agent.open(used);
    agent.service.setEditsAllowed(true);
    meanwhile.act = async () => {
      agent.open(used);
      await readyFirmware("a");
    };
    const refused = await agent.call("me_clear");
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("nothing was written");
    expect(same(await bytesNow(), used)).toBe(true);
  });

  it.each([
    ["the panel closes", "was closed", () => closeFirmware("a")],
    ["an edit replaces the tree", "changed", () => void parsePaneFirmware("a")],
  ])("ends with a reason, and writes nothing, when %s under it", async (_, what, act) => {
    agent.open(used);
    agent.service.setEditsAllowed(true);
    agent.answerInstead((request) => {
      if (request.kind === "meClean") act();
      return undefined;
    });
    const refused = await agent.call("me_clear");
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe(
      `The file ${what} while the change was being worked out. Nothing was written.`
    );
    expect(same(await bytesNow(), used)).toBe(true);
  });

  it("ends with the worker's reason when the worker could not answer", async () => {
    agent.open(used);
    agent.service.setEditsAllowed(true);
    agent.answerInstead((request) =>
      request.kind === "meClean"
        ? { kind: "meFailed", id: request.id, problem: "It broke." }
        : undefined
    );
    const refused = await agent.call("me_clear");
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("It broke.");
  });

  // The worker catches nothing of an analysis itself: what it throws is answered, with its reason.
  it("answers an analysis that threw in the worker, and the ask after it", async () => {
    agent.open(used);
    await readyFirmware("a");
    const broken = 5 as unknown as string;
    const response = await analyzePaneMe("a", broken, undefined, undefined);
    expect(response?.analysis).toBeUndefined();
    expect(response?.problem).toEqual(expect.any(String));
    expect(await isPaneMeClean("a")).toBe(false);
  });
});

describe("the plan of a cleaning", () => {
  const planned = async () => {
    const plan = await planPaneMeCleaning("a", 12, () => {});
    if (plan?.outcome === undefined) throw new Error("no plan was made");
    return { writes: plan.outcome.writes, over: plan.over };
  };

  // Two documents both count from zero: the file is told by the document, not the count.
  it("is not written into another file opened in the pane", async () => {
    agent.open(used);
    await readyFirmware("a");
    const plan = await planned();
    agent.open(used);
    expect(await applyPaneMeCleaning("a", plan)).toBe(
      "The file was changed in the meantime. Try again."
    );
    expect(same(await bytesNow(), used)).toBe(true);
    await readyFirmware("a");
    expect(await applyPaneMeCleaning("a", await planned())).toBeUndefined();
    expect(same(await bytesNow(), factory)).toBe(true);
  });

  it("says the plain sentence too when an edit was on its way to the host", async () => {
    agent.open(used);
    await readyFirmware("a");
    const plan = await planned();
    const typed = paneState("a")?.document.overwrite(0, Uint8Array.of(1));
    expect(await applyPaneMeCleaning("a", plan)).toBe(
      "The file was changed in the meantime. Try again."
    );
    await typed;
  });

  it("is none when another file was opened while it was worked out", async () => {
    agent.open(used);
    await readyFirmware("a");
    // At the last step the worker's answer is on its way: only the check can refuse it.
    const plan = planPaneMeCleaning("a", 12, (step) => {
      if (step === "comparing") agent.open(used);
    });
    expect(await plan).toBeUndefined();
  });

  it("answers with nothing when the panel closes on it, and so does whether it is clean", async () => {
    agent.open(used);
    await readyFirmware("a");
    const plan = planPaneMeCleaning("a", 12, (step) => {
      if (step === "checking") closeFirmware("a");
    });
    expect(await plan).toBeUndefined();

    agent.open(used);
    await readyFirmware("a");
    const isClean = isPaneMeClean("a");
    setTimeout(() => closeFirmware("a"), 0);
    expect(await isClean).toBeUndefined();
  });

  // @web-only upstream's sheet works over the one snapshot it was opened with
  it("is none over other content than the dialog was opened over", async () => {
    agent.open(used);
    await readyFirmware("a");
    const from = contentStamp("a");
    expect((await planPaneMeCleaning("a", 12, () => {}, { from }))?.outcome).toBeDefined();
    await paneState("a")?.document.overwrite(0x3000, Uint8Array.of(1, 2, 3));
    expect(await planPaneMeCleaning("a", 12, () => {}, { from })).toBeUndefined();
    expect((await planPaneMeCleaning("a", 12, () => {}))?.outcome).toBeDefined();
  });

  it("tells its steps in order, and is of the bytes as they are now", async () => {
    agent.open(used);
    await readyFirmware("a");
    // A change not handed to the worker yet: the plan is worked out over it.
    await paneState("a")?.document.overwrite(0x3000, Uint8Array.of(1, 2, 3));
    const steps: string[] = [];
    const plan = await planPaneMeCleaning("a", 12, (step) => steps.push(step));
    expect(steps).toEqual(["reading", "checking", "erasing", "buildingMFS", "comparing"]);
    expect(plan?.outcome?.areas).toEqual(["MFS", "FLOG", "IVBP", "PSVN", "UEP"]);
  });

  it("is none when the file changed while it was worked out", async () => {
    agent.open(used);
    await readyFirmware("a");
    const plan = planPaneMeCleaning("a", 12, (step) => {
      if (step === "reading") void paneState("a")?.document.overwrite(0, Uint8Array.of(1));
    });
    expect(await plan).toBeUndefined();
  });
});
