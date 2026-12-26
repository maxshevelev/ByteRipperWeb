import { describe, expect, it, vi } from "vitest";
import { toolListing } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { fixtureBytes } from "@/core/testing/fixtureFile";
import { decodeUtf8 } from "@/core/text/utf";
import { tagBytes, u32 } from "@/firmware/me/bytes";
import { put32 } from "@/firmware/me/cleaning/mfsBuilder";
import { concat } from "@/firmware/me/testing/efsVolumes";
import { factoryRegion, file, INTEL, usedRegion } from "@/firmware/me/testing/meCleaningRegions";
import { readyFirmware } from "@/state/firmwareReady";
import {
  applyPaneDescriptorUnlock,
  closeFirmware,
  paneUnlockAvailability,
  parsePaneFirmware,
  planPaneDescriptorUnlock,
} from "@/state/firmwareStore";
import type { PaneId } from "@/state/paneId";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import { paneState } from "@/state/workspaceStore";

/**
 * `me_unlock_descriptor`, the panel's Unlock FD for an agent, over the real ME worker: the rights of
 * every copy of the descriptor and the order for End of Manufacturing written as one undo step, only
 * when the person allows it, and nothing written on a refusal.
 */
const analysis = vi.hoisted(() => ({
  family: "csme",
  version: { major: 12 },
  uepSettings: [{ name: "FdvEnabled", value: 15 }],
}));
vi.mock("@/state/meAgentReading", () => ({
  meAgentReading: async (pane: PaneId) => {
    await readyFirmware(pane);
    return { analysis };
  },
}));

const agent = setUpFirmwareAgent();
const MASTERS = 0x80;
const REGION = 0x4000;

/** File 7 with one record by name, `/home/mca/eom`. */
function eomRecord(value: number): Uint8Array {
  const rows = ["home", "mca", "eom", "..", ".."];
  const end = 4 + 0x1c * rows.length;
  const out = new Uint8Array(end + 1);
  put32(out, 0, rows.length);
  rows.forEach((name, row) => {
    const at = 4 + 0x1c * row;
    out.set(tagBytes(name), at);
    if (name === "eom") out[at + 0x12] = 1;
    else out[at + 0x0f] = 0x10;
    put32(out, at + 0x18, end);
  });
  out[end] = value;
  return out;
}

/** A whole image: the descriptor in two copies, then the ME region of CSME 12. */
function image(rights: number, eom: number, isUsed = false): Uint8Array {
  const files = [file(6, INTEL), file(7, eomRecord(eom))];
  const factory = factoryRegion(12, 0, { files });
  const region = isUsed ? usedRegion(factory, 12, 0, files) : factory;
  const page = new Uint8Array(0x1000).fill(0xff);
  page.set([0x5a, 0xa5, 0xf0, 0x0f, 3, 0, 4, 0, 8, 0, 0x10, 70, 0x30, 0, 0, 0], 0x10);
  page.set([0, 0, 1, 0], 0x40);
  page.set([REGION / 0x1000, 0, (REGION + region.length) / 0x1000 - 1, 0], 0x48);
  for (const master of [0, 1, 2, 4]) put32(page, MASTERS + 4 * master, rights);
  for (const master of [3, 5]) put32(page, MASTERS + 4 * master, 0);
  return concat(page, page, new Uint8Array(REGION - 0x2000).fill(0xff), region);
}
const LOCKED = 0x0040_0d00;
const OPEN = 0xffff_ffff;

const bytesNow = async (): Promise<Uint8Array> => {
  const document = paneState("a")?.document;
  if (document === undefined) throw new Error("no file is open");
  return document.read(0, document.size);
};
const same = (one: Uint8Array, two: Uint8Array) =>
  one.length === two.length && one.every((byte, at) => byte === two[at]);

const locked = image(LOCKED, 1, true);

describe("me_unlock_descriptor", () => {
  // @upstream ByteRipperTests/AgentToolListTests.swift#AgentToolListTests.testTheAppServesTheToolListItsAgentsPlanAgainst
  it("is listed as upstream lists it", () => {
    const golden = JSON.parse(
      decodeUtf8(fixtureBytes("src/state/agent/fixtures/upstreamMeUnlockDescriptor.json"))
    ) as Json;
    const tool = agent.service.allTools().find((one) => one.name === "me_unlock_descriptor");
    expect(tool === undefined ? undefined : toolListing(tool)).toEqual(golden);
  });

  it("opens the rights and takes the order out as one undo step, and tells what to warn of", async () => {
    agent.open(locked);
    agent.service.setEditsAllowed(true);
    const { json } = await agent.call("me_unlock_descriptor");
    const now = await bytesNow();
    for (const copy of [0, 0x1000]) {
      const rights = [0, 1, 2, 3, 4, 5].map((master) => u32(now, copy + MASTERS + 4 * master));
      expect(rights).toEqual([OPEN, OPEN, OPEN, 0, OPEN, 0]);
    }
    // The setting is inside the region: its writes are moved to where the region begins.
    expect(same(now.subarray(REGION), locked.subarray(REGION))).toBe(false);
    expect(same(now.subarray(0x2000, REGION), locked.subarray(0x2000, REGION))).toBe(true);
    expect(member(json, "rights")).toBe(true);
    expect(member(json, "eom")).toBe("cleared");
    expect(member(json, "warnings")).toEqual([
      "The ME region holds a board's data with its own copy of the EOM setting. For a new PCH, use Clear ME as well.",
      "Flash descriptor verification is on: the board may not accept a changed descriptor.",
    ]);
    expect(member(json, "saved")).toBe(false);
    expect(await paneUnlockAvailability("a")).toBe("alreadyUnlocked");

    const again = await agent.call("me_unlock_descriptor");
    expect(again.isError).toBe(true);
    expect(again.text).toBe(
      "Access to all flash regions is already open, and the ME configuration does not set EOM on First Boot. Nothing was written."
    );

    await paneState("a")?.document.undo();
    expect(same(await bytesNow(), locked)).toBe(true);
    expect(await paneUnlockAvailability("a")).toBe("available");
  });

  it("writes nothing without the person's permission", async () => {
    agent.open(locked);
    const refused = await agent.call("me_unlock_descriptor");
    expect(refused.isError).toBe(true);
    expect(refused.text.startsWith("Editing is switched off.")).toBe(true);
    expect(same(await bytesNow(), locked)).toBe(true);
  });

  it("says why a file without a descriptor is left as it is", async () => {
    const bare = locked.slice(REGION);
    agent.open(bare);
    agent.service.setEditsAllowed(true);
    const refused = await agent.call("me_unlock_descriptor");
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe(
      "The file does not begin with a flash descriptor. Nothing was written."
    );
    expect(same(await bytesNow(), bare)).toBe(true);
    expect(await paneUnlockAvailability("a")).toBe("none");
  });

  it.each([
    ["the panel closes", "was closed", () => closeFirmware("a")],
    ["an edit replaces the tree", "changed", () => void parsePaneFirmware("a")],
  ])("ends with a reason, and writes nothing, when %s under it", async (_, what, act) => {
    agent.open(locked);
    agent.service.setEditsAllowed(true);
    agent.answerInstead((request) => {
      if (request.kind === "meUnlock") act();
      return undefined;
    });
    const refused = await agent.call("me_unlock_descriptor");
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe(
      `The file ${what} while the change was being worked out. Nothing was written.`
    );
    expect(same(await bytesNow(), locked)).toBe(true);
  });

  it("ends with the worker's reason when the worker could not answer", async () => {
    agent.open(locked);
    agent.service.setEditsAllowed(true);
    agent.answerInstead((request) =>
      request.kind === "meUnlock"
        ? { kind: "meFailed", id: request.id, problem: "It broke." }
        : undefined
    );
    const refused = await agent.call("me_unlock_descriptor");
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("It broke.");
    expect(await paneUnlockAvailability("a")).toBe("none");
  });
});

describe("the plan of an unlocking", () => {
  const planned = async () => {
    const plan = await planPaneDescriptorUnlock("a");
    if (plan?.outcome === undefined) throw new Error("no plan was made");
    return { writes: plan.outcome.writes, over: plan.over };
  };

  it("is not written into another file opened in the pane, nor over an edit", async () => {
    agent.open(locked);
    await readyFirmware("a");
    const plan = await planned();
    agent.open(locked);
    const changed = "The file was changed in the meantime. Try again.";
    expect(await applyPaneDescriptorUnlock("a", plan)).toBe(changed);
    expect(same(await bytesNow(), locked)).toBe(true);
    await readyFirmware("a");
    const later = await planned();
    await paneState("a")?.document.overwrite(0x3000, Uint8Array.of(1));
    expect(await applyPaneDescriptorUnlock("a", later)).toBe(changed);
    expect(await applyPaneDescriptorUnlock("a", await planned())).toBeUndefined();
    expect(u32(await bytesNow(), MASTERS)).toBe(OPEN);
  });

  it("is none when the file changed or the panel closed while it was worked out", async () => {
    agent.open(locked);
    await readyFirmware("a");
    const overtaken = planPaneDescriptorUnlock("a");
    void paneState("a")?.document.overwrite(0, Uint8Array.of(1));
    expect(await overtaken).toBeUndefined();

    agent.open(locked);
    await readyFirmware("a");
    const plan = planPaneDescriptorUnlock("a");
    setTimeout(() => closeFirmware("a"), 0);
    expect(await plan).toBeUndefined();
  });

  it("changes the rights alone where nothing orders End of Manufacturing", async () => {
    agent.open(image(LOCKED, 0));
    await readyFirmware("a");
    const { outcome } = (await planPaneDescriptorUnlock("a")) ?? {};
    expect(outcome).toMatchObject({ opensRights: true, eom: "alreadyOff", isInitialized: false });
    expect(outcome?.writes.every(({ offset }) => offset < REGION)).toBe(true);
  });
});
