import { afterEach, describe, expect, it, vi } from "vitest";
import { formatHex } from "@/core/text/hexText";
import {
  CLIPBOARD_BYTE_LIMIT,
  copyBytesToClipboard,
  hexClipboardText,
} from "@/platform/clipboard/byteClipboard";

describe("the clipboard's hex text", () => {
  it("is formatHex's text, to the character", () => {
    for (const length of [0, 1, 15, 16, 17, 40_000]) {
      const bytes = new Uint8Array(length).map((_, i) => (i * 37) & 0xff);
      expect(hexClipboardText(bytes)).toBe(formatHex(bytes));
    }
  });
});

/** A clipboard item as the browser's: its types, each a value or a promise of one. */
class FakeClipboardItem {
  readonly items: Record<string, unknown>;
  constructor(items: Record<string, unknown>) {
    this.items = items;
  }
}

function clipboard(
  write: (items: FakeClipboardItem[]) => Promise<void>,
  writeText?: (text: string) => Promise<void>
) {
  vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  vi.stubGlobal("navigator", { clipboard: { write, writeText } });
}

describe("a copy to the clipboard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks for the write before the bytes are read, so the gesture is still there", async () => {
    let written: FakeClipboardItem | undefined;
    let deliver: (bytes: Uint8Array) => void = () => undefined;
    clipboard(async ([item]) => {
      written = item;
      await (item?.items["text/plain"] as Promise<Blob>);
    });
    const copying = copyBytesToClipboard(3, () => new Promise((resolve) => (deliver = resolve)));
    await Promise.resolve();
    expect(written).toBeDefined();
    deliver(new Uint8Array([0x00, 0x0f, 0xff]));
    expect(await copying).toBe("copied");
    const text = (await (written as FakeClipboardItem).items["text/plain"]) as Blob;
    expect(await text.text()).toBe("00 0F FF");
  });

  it("refuses a selection past the ceiling, and reads nothing of it", async () => {
    const read = vi.fn(async () => new Uint8Array(0));
    clipboard(async () => undefined);
    expect(await copyBytesToClipboard(CLIPBOARD_BYTE_LIMIT + 1, read)).toBe("tooLarge");
    expect(read).not.toHaveBeenCalled();
  });

  it("falls back to the text alone when the browser cannot write the item", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    clipboard(async () => Promise.reject(new TypeError("type not supported")), writeText);
    expect(await copyBytesToClipboard(2, async () => new Uint8Array([0xde, 0xad]))).toBe("copied");
    expect(writeText).toHaveBeenCalledWith("DE AD");
  });

  it("does not ask for the text when the page was denied the clipboard", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    clipboard(async () => Promise.reject(new DOMException("denied", "NotAllowedError")), writeText);
    expect(await copyBytesToClipboard(1, async () => new Uint8Array([1]))).toBe("refused");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("says it was refused when neither write is let through, or the read fails", async () => {
    clipboard(
      async () => Promise.reject(new Error("refused")),
      async () => Promise.reject(new Error("refused"))
    );
    expect(await copyBytesToClipboard(1, async () => new Uint8Array([1]))).toBe("refused");
  });

  it("says the bytes could not be read when the read fails, under either write", async () => {
    const gone = async () => Promise.reject(new Error("gone"));
    clipboard(async ([item]) => {
      await (item?.items["text/plain"] as Promise<Blob>);
    });
    expect(await copyBytesToClipboard(1, gone)).toBe("unreadable");
    clipboard(
      async () => Promise.reject(new TypeError("type not supported")),
      async () => undefined
    );
    expect(await copyBytesToClipboard(1, gone)).toBe("unreadable");
  });
});
