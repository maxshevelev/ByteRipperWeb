import { beforeEach, describe, expect, it } from "vitest";
import { applyTransaction, contentStamp } from "@/state/toolEdits";
import { openInPane, paneState } from "@/state/workspaceStore";

/**
 * A tool's write — a panel's, an agent's — into a pane where a byte is half typed: the half byte is
 * a step of its own before it, and the write one after it, under its name.
 *
 * @web-only upstream's `applyToolWrites` breaks the typing series; here the keystrokes have a queue
 */
const slot = () => {
  const held = paneState("a");
  if (held === undefined) throw new Error("the pane did not open");
  return held;
};
const bytes = async () => [...(await slot().document.read(0, slot().document.size))];
const patch = { name: "Patch", writes: [{ offset: 2, bytes: Uint8Array.of(9) }] };

describe("a tool's write while a byte is half typed", () => {
  beforeEach(async () => {
    openInPane("a", {
      name: "bios.rom",
      size: 4,
      lastModified: 0,
      source: new Blob([Uint8Array.of(0x11, 0x22, 0x33, 0x44)]),
    });
    await slot().typing.moveCaretTo(1);
  });

  it("is a step of its own, after the half byte's", async () => {
    const { document, typing } = slot();
    await typing.typeHexDigit(0xa);
    const stamp = contentStamp("a");
    // Closing the half byte moves no count: a plan made over it is written.
    expect(await applyTransaction("a", patch, stamp)).toBeUndefined();
    expect(await bytes()).toEqual([0x11, 0xa2, 9, 0x44]);
    expect(document.undoLabel).toBe("Patch");
    expect(typing.nibble).toBe(0);

    await typing.undo();
    expect(await bytes()).toEqual([0x11, 0xa2, 0x33, 0x44]);
    expect(document.undoLabel).toBeUndefined();
    expect(document.canUndo).toBe(true);
    await typing.undo();
    expect(await bytes()).toEqual([0x11, 0x22, 0x33, 0x44]);
    expect(document.canUndo).toBe(false);
  });

  it("closes the half byte before a write the host refuses, too", async () => {
    const { document, typing } = slot();
    await typing.typeHexDigit(0xa);
    const past = { name: "Patch", writes: [{ offset: 4, bytes: Uint8Array.of(9) }] };
    expect(await applyTransaction("a", past)).toBe(
      "That change would write past the end of this file."
    );
    expect(typing.nibble).toBe(0);
    expect(document.canUndo, "the half byte is a step").toBe(true);
    await typing.undo();
    expect(await bytes()).toEqual([0x11, 0x22, 0x33, 0x44]);
  });

  it("starts a byte afresh after it, one step for its two halves", async () => {
    const { document, typing } = slot();
    await typing.typeHexDigit(0xa);
    await applyTransaction("a", patch);
    await typing.typeHexDigit(0xb);
    await typing.typeHexDigit(0xc);
    expect(await bytes()).toEqual([0x11, 0xbc, 9, 0x44]);
    await typing.undo();
    expect(await bytes()).toEqual([0x11, 0xa2, 9, 0x44]);
    expect(document.undoLabel).toBe("Patch");
  });

  it("is not taken back by Backspace over a byte half inserted", async () => {
    const { document, typing } = slot();
    await typing.setInsertMode(true);
    await typing.typeHexDigit(0xa);
    expect(typing.hasPendingInsert).toBe(true);
    await applyTransaction("a", { ...patch, writes: [{ offset: 4, bytes: Uint8Array.of(9) }] });
    expect(typing.hasPendingInsert).toBe(false);
    await typing.deleteBackward();
    // An ordinary Backspace now, as upstream's is: the byte before the caret.
    expect(await bytes()).toEqual([0xa0, 0x22, 0x33, 9]);
    await typing.undo();
    expect(document.undoLabel).toBe("Patch");
    expect(await bytes()).toEqual([0x11, 0xa0, 0x22, 0x33, 9]);
  });

  it("waits for the digits typed before it, and those typed after it wait for it", async () => {
    const { document, typing } = slot();
    const typed = [typing.typeHexDigit(0xa), typing.typeHexDigit(0xb)];
    const applied = applyTransaction("a", patch);
    typed.push(typing.typeHexDigit(0xc), typing.typeHexDigit(0xd));
    await Promise.all([...typed, applied]);
    expect(await bytes()).toEqual([0x11, 0xab, 0xcd, 0x44]);
    await typing.undo();
    expect(await bytes()).toEqual([0x11, 0xab, 9, 0x44]);
    expect(document.undoLabel).toBe("Patch");
  });

  it("leaves the hex column and no anchor when it lands", async () => {
    const { document, typing } = slot();
    await typing.moveCaretTo(1);
    await typing.moveCaretTo(3, true);
    await typing.setInputRegion("text");
    await applyTransaction("a", patch);
    expect(typing.inputRegion).toBe("hex");
    // Nothing is anchored: extending backward starts from the selection's far end.
    await typing.moveCaretTo(0, true);
    expect(document.selection).toMatchObject({ start: 0, end: 3 });
  });
});
