import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { forgetShortcutBindings, shortcutPlatform } from "@/state/keyboardShortcuts";
import { settingsStore } from "@/state/settingsStore";
import { installClipboardKeys } from "@/ui/shell/clipboardCommands";
import { dispatchShortcutKey, publishMenuCommands } from "@/ui/shell/shortcutDispatcher";

const pasted = vi.hoisted(() => ({ bytes: [] as Uint8Array[], reads: 0 }));

vi.mock("@/platform/clipboard/byteClipboard", () => ({
  readPastedBytes: async () => {
    pasted.reads += 1;
    return new Uint8Array([0xaa]);
  },
}));

vi.mock("@/state/workspaceStore", async (original) => ({
  ...(await original<typeof import("@/state/workspaceStore")>()),
  paneInFront: () => "a",
  paneState: () => ({
    typing: {
      pasteBytes: async (bytes: Uint8Array) => {
        pasted.bytes.push(bytes);
      },
    },
  }),
}));

/**
 * HxD's Paste (overwrite) is Ctrl+B, a key no browser pastes on: from a text field it pastes into
 * the field, and never into the dump behind it.
 *
 * @web-only the key action that reads the clipboard for a key that is not the browser's paste chord
 */
class StandIn {
  readonly kind: "dump" | "field";
  constructor(kind: "dump" | "field") {
    this.kind = kind;
  }
  readonly isConnected = false;
  closest(selector: string): StandIn | null {
    const wanted = this.kind === "dump" ? ".hex-scroller" : "input";
    return selector.split(",").some((one) => one.trim() === wanted) ? this : null;
  }
}

const mac = shortcutPlatform() === "mac";
let uninstall: () => void = () => {};
let textReads = 0;

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.Element ??= StandIn;
  g.HTMLElement ??= class {};
  // On Node's own navigator, which says which keyboard the platform has.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      readText: async () => {
        textReads += 1;
        return "text";
      },
    },
  });
  uninstall = installClipboardKeys();
});

afterAll(() => {
  uninstall();
  Reflect.deleteProperty(navigator, "clipboard");
});

afterEach(() => {
  settingsStore.update((state) => ({ ...state, shortcutChoice: "default" }));
  forgetShortcutBindings();
});

function pressB(target: StandIn): boolean {
  const event = {
    key: "b",
    code: "KeyB",
    target,
    metaKey: mac,
    ctrlKey: !mac,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {},
  };
  dispatchShortcutKey(event as unknown as KeyboardEvent);
  return event.defaultPrevented;
}

describe("Paste on a key that is not the browser's", () => {
  it("pastes text into a text field, and nothing into the dump", async () => {
    settingsStore.update((state) => ({ ...state, shortcutChoice: "hxd" }));
    forgetShortcutBindings();
    const ran: string[] = [];
    publishMenuCommands("test", [
      { label: "Paste", command: MenuCommandID.paste, onSelect: () => void ran.push("paste") },
    ]);

    expect(pressB(new StandIn("field"))).toBe(true);
    await new Promise((settle) => setTimeout(settle, 0));
    expect(textReads).toBe(1);
    expect(pasted.reads).toBe(0);
    expect(pasted.bytes).toEqual([]);
    expect(ran).toEqual([]);

    expect(pressB(new StandIn("dump"))).toBe(true);
    await new Promise((settle) => setTimeout(settle, 0));
    expect(pasted.bytes).toEqual([new Uint8Array([0xaa])]);
  });
});
