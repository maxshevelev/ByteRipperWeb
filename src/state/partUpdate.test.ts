import { afterEach, describe, expect, it } from "vitest";
import { LocalizedText } from "@/core/localization/localization";
import {
  CopyPartCodec,
  type PartParent,
  PartRefusal,
  type PartUpdate,
} from "@/core/parts/partCodec";
import { agentShell } from "@/state/agent/agentShell";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { aDialogIsOpen, updateInParent, updateInParentQuietly } from "@/state/partUpdate";
import { openGivenPart } from "@/state/testing/givenParts";
import {
  closePart,
  dismissAlert,
  openEmptyInPane,
  type PartId,
  paneState,
  reportAlert,
  workspaceStore,
} from "@/state/workspaceStore";

/**
 * Update in Parent asked by a caller that does not wait for one update before asking the next —
 * the agent — and the parent changing while an update is worked out.
 *
 * Upstream's update runs on the main actor, where nothing lands between its check that the parent
 * is as it was and its write; here both sides of that check are waits, and these cases are what
 * the queue and the second look in front of the write are for.
 *
 * @web-only upstream's main actor makes these cases impossible rather than handled
 */

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    alert: undefined,
  }));
  agentShell.busy = undefined;
});

/** A copy that goes back only once the test opens its gate: an encode that takes its time. */
class GatedCopy extends CopyPartCodec {
  private open: () => void = () => undefined;
  private readonly gate = new Promise<void>((resolve) => {
    this.open = resolve;
  });
  /** How many encodes have been asked for. */
  asked = 0;
  /** Whether one has been worked out. */
  done = false;

  release(): void {
    this.open();
  }

  override async encode(part: Uint8Array, parent: PartParent): Promise<PartUpdate> {
    this.asked += 1;
    await this.gate;
    const update = await super.encode(part, parent);
    this.done = true;
    return update;
  }
}

/** A 0x40-byte file in A, each byte its offset, and `[0x10, 0x20)` of it a part going back through `codec`, edited. */
async function editedPart(codec: CopyPartCodec): Promise<PartId> {
  openEmptyInPane("a", "bios.bin");
  const parent = paneState("a")?.document;
  if (parent === undefined) throw new Error("pane A should be open");
  await parent.insert(
    0,
    Uint8Array.from({ length: 0x40 }, (_, index) => index)
  );
  const part = await openGivenPart({
    parent: "a",
    bytes: await parent.read(0x10, 0x10),
    name: "zone",
    source: [0x10, 0x20],
    back: codec,
  });
  await paneState(part)?.document.overwrite(0, Uint8Array.of(0xaa, 0xbb));
  return part;
}

const parentBytes = async (start: number, end: number): Promise<number[]> => [
  ...((await paneState("a")?.document.read(start, end - start)) ?? []),
];

/** Lets every wait that can settle, settle. */
/** A few rounds of tasks: a pane's bytes are read from the session host, a message each way. */
const settle = async () => {
  for (let round = 0; round < 8; round++) await new Promise<void>((r) => setTimeout(r, 0));
};

describe("two updates of the same part asked at once", () => {
  it("write once: the second is worked out over what the first left, and has nothing to put back", async () => {
    const codec = new GatedCopy();
    const part = await editedPart(codec);
    const parent = paneState("a")?.document;
    const generation = parent?.contentGeneration;
    const stepBefore = parent?.undoLabel;

    const first = updateInParentQuietly(part, false);
    const second = updateInParentQuietly(part, false);
    await settle();
    // The second waits behind the first rather than encoding over the same bytes beside it.
    expect(codec.asked).toBe(1);
    codec.release();

    expect((await first).kind).toBe("updated");
    expect((await second).kind).toBe("unchanged");
    expect(codec.asked).toBe(1);
    expect(await parentBytes(0x10, 0x12)).toEqual([0xaa, 0xbb]);
    // One write, one undo step.
    expect(parent?.contentGeneration).toBe((generation ?? 0) + 1);
    expect(parent?.undoLabel).toBe("Update from zone");
    await parent?.undo();
    expect(await parentBytes(0x10, 0x12)).toEqual([0x10, 0x11]);
    expect(parent?.undoLabel).toBe(stepBefore);
  });
});

describe("a parent open read-only", () => {
  // @upstream ByteRipperTests/AgentEditToolsTests.swift#AgentEditToolsTests.testAReadOnlyParentIsRefused
  it("is not written into: the update says it is read-only", async () => {
    const codec = new GatedCopy();
    codec.release();
    const part = await editedPart(codec);
    workspaceStore.update((state) =>
      state.panes.a === undefined
        ? state
        : { ...state, panes: { ...state.panes, a: { ...state.panes.a, readOnly: true } } }
    );
    const outcome = await updateInParentQuietly(part, false);
    if (outcome.kind !== "refused") throw new Error(outcome.kind);
    expect(outcome.refusal.title.text).toBe("“bios.bin” is read-only");
    expect(outcome.refusal.messageText.text).toBe(
      "Its bytes cannot be changed, so “zone” cannot be put back into it."
    );
    expect(codec.asked).toBe(0);
    expect(await parentBytes(0x10, 0x12)).toEqual([0x10, 0x11]);
  });

  it("is refused as well where another window shows it", async () => {
    const codec = new GatedCopy();
    codec.release();
    const part = await editedPart(codec);
    const origin = paneState(part)?.origin;
    const child = paneState(part)?.document;
    if (origin === undefined || child === undefined) throw new Error("no part");
    expect((await origin.planUpdate(child, true)).kind).toBe("refused");
    expect((await origin.planUpdate(child, false)).kind).not.toBe("refused");
  });
});

describe("a parent that changes while the update is worked out", () => {
  it("is not written over: the update says so, and nothing lands", async () => {
    const codec = new GatedCopy();
    const part = await editedPart(codec);
    const parent = paneState("a")?.document;

    const asked = updateInParentQuietly(part, false);
    await settle();
    expect(codec.asked).toBe(1);
    // The person types into the parent while the codec works.
    await parent?.overwrite(0x30, Uint8Array.of(0x99));
    codec.release();

    expect((await asked).kind).toBe("parentChanged");
    expect(await parentBytes(0x10, 0x12)).toEqual([0x10, 0x11]);
    expect(await parentBytes(0x30, 0x31)).toEqual([0x99]);
    // Asked again, it is worked out over the parent as it is now, and goes back.
    expect((await updateInParentQuietly(part, false)).kind).toBe("updated");
    expect(await parentBytes(0x10, 0x12)).toEqual([0xaa, 0xbb]);
  });

  // The last look is this window's, and an edit on its way to the host is not in its count yet:
  // the host compares it. The same where another window shows the parent.
  it.each([true, false])(
    "is not written over by an edit on its way (shown here: %s)",
    async (here) => {
      const codec = new GatedCopy();
      codec.release();
      const part = await editedPart(codec);
      const parent = paneState("a")?.document;
      if (parent === undefined) throw new Error("pane A should be open");
      const origin = paneState(part)?.origin;
      // Shown in another window alone: no pane of this one has it, and its session goes on.
      if (!here && origin !== undefined)
        Object.defineProperty(origin, "parent", { value: undefined });
      const read = parent.read.bind(parent);
      let typed: Promise<void> | undefined;
      parent.read = async (at, length) => {
        const bytes = await read(at, length);
        // Once the update is worked out: the read of the source, right before the write.
        if (codec.asked === 1 && codec.done) typed ??= parent.overwrite(0x30, Uint8Array.of(0x99));
        return bytes;
      };
      expect((await updateInParentQuietly(part, false)).kind).toBe("parentChanged");
      expect(typed).toBeDefined();
      await typed;
      expect([...(await read(0x10, 2))]).toEqual([0x10, 0x11]);
      expect([...(await read(0x30, 1))]).toEqual([0x99]);
    }
  );
});

describe("a dialog in the way", () => {
  // Upstream's `update_in_parent` refuses while any sheet hangs on the window, alerts included.
  it("is an alert waiting for its button, or a modal the shell has up", () => {
    expect(aDialogIsOpen()).toBe(false);
    reportAlert("Updated", "The change can be undone.", "success");
    expect(aDialogIsOpen()).toBe(true);
    dismissAlert();
    expect(aDialogIsOpen()).toBe(false);
    agentShell.busy = () => "A dialog is open.";
    expect(aDialogIsOpen()).toBe(true);
  });
});

/** A copy that goes back only past its caution: refused with the choice to go on, until chosen. */
class CautiousCopy extends CopyPartCodec {
  override async encode(part: Uint8Array, parent: PartParent): Promise<PartUpdate> {
    if (parent.overrides?.has("risk") !== true) {
      throw new PartRefusal(
        LocalizedText.verbatim("Risky"),
        LocalizedText.verbatim("It may not be accepted."),
        { button: LocalizedText.verbatim("Go On"), token: "risk" }
      );
    }
    return super.encode(part, parent);
  }
}

describe("a codec's caution", () => {
  // The quiet update goes past a caution only when told to, as the agent's `update_anyway` does.
  // @upstream ByteRipperApp/Window/SurfaceHost+UpdateInParent.swift#SurfaceHost.updateInParentQuietly
  it("is a refusal that offers to go on, and is gone past when the caller says so", async () => {
    const part = await editedPart(new CautiousCopy());
    const refused = await updateInParentQuietly(part, false);
    expect(refused.kind).toBe("refused");
    if (refused.kind === "refused") expect(refused.refusal.override?.token).toBe("risk");
    expect(await parentBytes(0x10, 0x12)).toEqual([0x10, 0x11]);

    expect((await updateInParentQuietly(part, false, true)).kind).toBe("updated");
    expect(await parentBytes(0x10, 0x12)).toEqual([0xaa, 0xbb]);
  });

  // The command asks with Cancel and the codec's button; Cancel writes nothing, the button runs the
  // update again past the caution.
  // @upstream ByteRipperApp/Window/SurfaceHost+UpdateInParent.swift#SurfaceHost.presentRefusal
  it("asks, and writes only after its button", async () => {
    const part = await editedPart(new CautiousCopy());
    const cancelled = updateInParent(part);
    await settle();
    expect(workspaceStore.getSnapshot().alert?.choice?.button).toBe("Go On");
    dismissAlert();
    expect((await cancelled).kind).toBe("cancelled");
    expect(await parentBytes(0x10, 0x12)).toEqual([0x10, 0x11]);

    const chosen = updateInParent(part);
    await settle();
    workspaceStore.getSnapshot().alert?.choice?.answer(true);
    expect((await chosen).kind).toBe("updated");
    expect(await parentBytes(0x10, 0x12)).toEqual([0xaa, 0xbb]);
  });
});
