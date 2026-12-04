import { L } from "@/core/localization/localization";
import { formatHexASCII, parseHex } from "@/core/text/hexText";

/**
 * Bytes on the clipboard.
 *
 * Hex text is the format that always works and always travels — into a forum
 * post, a bug report, a terminal, and back here. But it is lossy in one
 * direction that matters: a megabyte of bytes is three megabytes of text, and
 * pasting it back costs a parse.
 *
 * Chromium lets a page put an arbitrary type on the clipboard as long as the
 * name is prefixed `web `, so where that exists the bytes go across *as bytes*
 * alongside the text. A paste prefers them and falls back to parsing the text,
 * so a copy from this application pastes losslessly into it and legibly into
 * everything else.
 */

/**
 * The custom type. The `web ` prefix is required: it is what marks the entry as
 * written by a web page rather than by a native application, and a browser
 * refuses any other unrecognised name.
 */
const RAW_TYPE = "web application/octet-stream";

interface ClipboardItemConstructor {
  supports?: (type: string) => boolean;
}

function supportsRawBytes(): boolean {
  if (typeof ClipboardItem === "undefined") return false;
  const itemType = ClipboardItem as unknown as ClipboardItemConstructor;
  // `supports` is itself recent; without it, assume the type would be refused
  // rather than throwing inside a copy the user is waiting on.
  return typeof itemType.supports === "function" && itemType.supports(RAW_TYPE);
}

/**
 * `formatHex`'s text, for the clipboard: decoded from its ASCII at once, which for a whole dump's
 * selection — tens of megabytes of text — is a fraction of the time the portable `formatHex` takes.
 *
 * @web-only the clipboard's own spelling of upstream's `ClipboardCodec.hexText`, through a DOM global
 */
export function hexClipboardText(bytes: Uint8Array): string {
  return new TextDecoder().decode(formatHexASCII(bytes));
}

/**
 * Puts bytes on the clipboard as raw bytes and as hex text.
 *
 * The bytes may still be on their way: the clipboard entry is made at once, its contents promised,
 * so a write asked for while a key or a menu row is handled keeps that gesture however long the
 * read takes — Safari refuses a write made after it, and Firefox one made seconds later.
 *
 * Returns false when the asynchronous route is unavailable or refused, or the bytes could not be
 * read, so the caller can fall back to text.
 */
export async function writeBytes(bytes: Uint8Array | Promise<Uint8Array>): Promise<boolean> {
  return (await writeItem(bytes)) === "written";
}

/**
 * `writeBytes`, saying how it failed: the browser has no clipboard item to write, it denied the
 * page the clipboard — which it will deny the text as well — or the write failed otherwise.
 */
async function writeItem(
  bytes: Uint8Array | Promise<Uint8Array>
): Promise<"written" | "unavailable" | "denied" | "failed"> {
  if (
    typeof navigator === "undefined" ||
    navigator.clipboard?.write === undefined ||
    typeof ClipboardItem === "undefined"
  ) {
    return "unavailable";
  }

  const pending = Promise.resolve(bytes);
  const items: Record<string, Promise<Blob>> = {
    // Text built as a blob, never a string: a string has a length limit a blob does not.
    "text/plain": pending.then((read) => new Blob([formatHexASCII(read)], { type: "text/plain" })),
  };
  if (supportsRawBytes()) {
    items[RAW_TYPE] = pending.then(
      // The blob copies the view's own bytes: a slice first would be one more copy of them.
      (read) => new Blob([read as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" })
    );
  }
  for (const item of Object.values(items)) item.catch(() => undefined);

  try {
    await navigator.clipboard.write([new ClipboardItem(items)]);
    return "written";
  } catch (error) {
    // A denied permission or a lost user gesture; otherwise a read that failed, or a browser that
    // refused the custom type after saying it supported it, where the text alone may still go.
    return error instanceof Error && error.name === "NotAllowedError" ? "denied" : "failed";
  }
}

/**
 * The most one copy takes. Upstream copies a selection whatever its length; a page cannot, since
 * the copy holds the bytes and their hex text, three times as much, at once — and past a point a
 * tab has not the memory. A larger selection is refused with that said, never cut short.
 *
 * @web-only a tab's memory is a fraction of a Mac's, and it fails by losing the tab
 */
export const CLIPBOARD_BYTE_LIMIT = 256 * 1024 * 1024;

/** The longest string a JavaScript engine builds, in characters (V8's). */
const STRING_LIMIT = 2 ** 29 - 24;

/** How a copy ended. */
export type ClipboardCopyOutcome = "copied" | "tooLarge" | "unreadable" | "refused";

/**
 * Copies `count` bytes, which `read` reads, to the clipboard: as bytes and hex text, or as text
 * alone where the browser takes only that. Called while the gesture that asked for the copy is
 * handled, which the clipboard write is made inside.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.copySelectionBytes
 * @upstream-differs the clipboard is a promise a browser may refuse, and a copy has a ceiling
 */
export async function copyBytesToClipboard(
  count: number,
  read: () => Promise<Uint8Array>
): Promise<ClipboardCopyOutcome> {
  if (count > CLIPBOARD_BYTE_LIMIT) return "tooLarge";
  const bytes = read();
  let unreadable = false;
  bytes.catch(() => {
    unreadable = true;
  });
  const written = await writeItem(bytes);
  if (written === "written") return "copied";
  // The write fails with the read under it: that is the bytes', not the browser's.
  if (unreadable) return "unreadable";
  // Denied the item, the page is denied the text too: asking again only waits on a refusal.
  if (written === "denied") return "refused";
  if (navigator.clipboard?.writeText === undefined || count * 3 - 1 > STRING_LIMIT) {
    return "refused";
  }
  let text: string;
  try {
    text = hexClipboardText(await bytes);
  } catch {
    return "unreadable";
  }
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "refused";
  }
}

/**
 * What a failed copy says, by how it failed.
 *
 * @web-only see {@link copyBytesToClipboard}
 */
export function clipboardCopyProblem(outcome: Exclude<ClipboardCopyOutcome, "copied">): string {
  switch (outcome) {
    case "tooLarge":
      return L(
        "The selection is too large to put on the clipboard: at most 256 MB is copied at once."
      );
    case "unreadable":
      return L("Those bytes could not be read.");
    case "refused":
      return L("This browser would not let the page write to the clipboard.");
  }
}

/**
 * Reads bytes from the clipboard, preferring the raw type.
 *
 * `undefined` when there is nothing that unambiguously reads as bytes — which
 * is not a failure, only a paste of something that was not bytes.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#pasteboardBytes
 * @upstream ByteRipperApp/Window/MainViewController.swift#PasteError
 * @upstream ByteRipperApp/Window/MainViewController.swift#PasteError.noClipboardData
 * @upstream ByteRipperApp/Window/MainViewController.swift#PasteError.errorDescription
 * @upstream ByteRipperApp/Window/MainViewController.swift#NSPasteboard.PasteboardType
 * @upstream ByteRipperApp/Window/MainViewController.swift#NSPasteboard.PasteboardType.rawBytes
 */
export async function readBytes(): Promise<Uint8Array | undefined> {
  if (typeof navigator === "undefined" || navigator.clipboard?.read === undefined) return undefined;

  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes(RAW_TYPE)) {
        return new Uint8Array(await (await item.getType(RAW_TYPE)).arrayBuffer());
      }
    }
  } catch {
    // Reading the clipboard needs a permission the user may not have given.
    return undefined;
  }
  return undefined;
}

/** What a paste event carries, when it carries bytes. */
export function bytesFromClipboardData(data: DataTransfer): Uint8Array | undefined {
  return parseHex(data.getData("text/plain"));
}

/**
 * Reads bytes from the clipboard for a paste no paste event carries — a menu command, or a key
 * the profile gave Paste that is not the browser's own: the raw type first, then the text when it
 * unambiguously reads as hex.
 *
 * `undefined` when there is nothing that reads as bytes, or the browser refused to let the page
 * read the clipboard.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#pasteboardBytes
 * @upstream-differs a browser asks before a page reads the clipboard, so this is a promise
 */
export async function readPastedBytes(): Promise<Uint8Array | undefined> {
  if (typeof navigator === "undefined" || navigator.clipboard === undefined) return undefined;
  // One read, and both types taken from what it gave: a second read is a second question in
  // Firefox and Safari, and in Safari it comes after the gesture that allowed the first is spent.
  if (navigator.clipboard.read !== undefined) {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        if (item.types.includes(RAW_TYPE)) {
          return new Uint8Array(await (await item.getType(RAW_TYPE)).arrayBuffer());
        }
      }
      for (const item of items) {
        if (item.types.includes("text/plain")) {
          return parseHex(await (await item.getType("text/plain")).text());
        }
      }
      return undefined;
    } catch {
      return undefined;
    }
  }
  if (navigator.clipboard.readText === undefined) return undefined;
  try {
    return parseHex(await navigator.clipboard.readText());
  } catch {
    return undefined;
  }
}
