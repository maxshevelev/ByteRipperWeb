import { afterEach, describe, expect, it, vi } from "vitest";
import {
  openTreeSearch,
  parseSearchState,
  SEARCH_KEY,
  searchScopeRef,
  searchStateForPart,
  searchStateForWindow,
} from "@/state/uefiSearchSettings";

/** A `localStorage` of its own for a test, so what a panel stores can be read back. */
function stubStorage(): Map<string, string> {
  const held = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  });
  return held;
}

/** An element as far as Edit ▸ Find asks of it: the scope it sits in is itself. */
const scopeElement = (): Element =>
  ({
    closest: function (this: Element) {
      return this;
    },
  }) as unknown as Element;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the stored search", () => {
  /** @web-only localStorage holds the panel defaults */
  it("reads what was stored, as codes and text", () => {
    const state = parseSearchState('{"text":"Setup","type":66,"subtype":7,"isOpen":true}');
    expect(state).toEqual({
      query: { text: "Setup", type: 66, subtype: 7 },
      mode: "names",
      content: { text: "", wholeTree: true },
      isOpen: true,
      focusToken: 0,
    });
  });

  /** @web-only */
  it("drops a subtype the type has none for, and anything of another shape", () => {
    expect(parseSearchState('{"text":"a","type":65,"subtype":7}').query.subtype).toBeUndefined();
    expect(parseSearchState('{"text":3,"type":"x"}')).toEqual({
      query: { text: "", type: undefined, subtype: undefined },
      mode: "names",
      content: { text: "", wholeTree: true },
      isOpen: false,
      focusToken: 0,
    });
    expect(parseSearchState("not json").query.text).toBe("");
    expect(parseSearchState(null).isOpen).toBe(false);
  });

  // What the Contents search asks for is kept as text and a flag, "from the selection" stored so
  // that a bench that never touched the box searches the whole tree.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.content
  it("reads the Contents search's mode, text and scope", () => {
    const state = parseSearchState(
      '{"mode":"contents","contentText":"GH51G","contentFromSelection":true}'
    );
    expect(state.mode).toBe("contents");
    expect(state.content).toEqual({ text: "GH51G", wholeTree: false });
    expect(parseSearchState('{"mode":"other"}').mode).toBe("names");
  });
});

describe("each panel's own search", () => {
  // A part's panel opens with its bar shut, whatever a pane's panel shows, and what is opened,
  // shut, asked for or scoped in either stays in it: no panel follows another's search.
  // @upstream ByteRipperTests/UEFITreeSearchFlowTests.swift#UEFITreeSearchFlowTests.testAPartsSearchStartsShutAndIsItsOwn
  it("starts a part's search shut, and keeps every panel's to itself", () => {
    const pane = searchStateForWindow();
    pane.setQuery({ text: "mydriver", type: undefined, subtype: undefined });
    pane.setContent({ text: "GH51G", wholeTree: true });
    pane.setOpen(true);

    const part = searchStateForPart();
    expect(part.isStored).toBe(false);
    expect(part.getSnapshot().isOpen).toBe(false);
    part.setOpen(true);
    part.setOpen(false);
    expect(pane.getSnapshot().isOpen).toBe(true);

    part.setQuery({ text: "elsewhere", type: 0x0b, subtype: undefined });
    part.setMode("contents");
    part.setContent({ text: "OTHER", wholeTree: false });
    expect(pane.getSnapshot().query.text).toBe("mydriver");
    expect(pane.getSnapshot().mode).toBe("names");
    expect(pane.getSnapshot().content).toEqual({ text: "GH51G", wholeTree: true });

    pane.setQuery({ text: "again", type: undefined, subtype: undefined });
    expect(part.getSnapshot().query.text).toBe("elsewhere");
  });
});

describe("the panel defaults", () => {
  // Two panes' panels share the defaults, and each change writes back only what it changed: the
  // query typed in one does not take back the mode, the scope or the open bar the other stored.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFISearchSettings.swift#UEFISearchState.set
  it("stores only the field a change touched", () => {
    const held = stubStorage();
    const first = searchStateForWindow();
    const second = searchStateForWindow();
    second.setMode("contents");
    second.setContent({ text: "GH51G", wholeTree: false });
    second.setOpen(true);
    first.setQuery({ text: "mydriver", type: undefined, subtype: undefined });

    const stored = parseSearchState(held.get(SEARCH_KEY) ?? null);
    expect(stored.query.text).toBe("mydriver");
    expect(stored.mode).toBe("contents");
    expect(stored.content).toEqual({ text: "GH51G", wholeTree: false });
    expect(stored.isOpen).toBe(true);

    first.setOpen(true);
    first.setOpen(false);
    expect(parseSearchState(held.get(SEARCH_KEY) ?? null).isOpen).toBe(false);
    expect(parseSearchState(held.get(SEARCH_KEY) ?? null).mode).toBe("contents");
  });

  /** @web-only a part's panel stores nothing */
  it("leaves the defaults alone from a part's panel", () => {
    const held = stubStorage();
    searchStateForPart().setQuery({ text: "elsewhere", type: undefined, subtype: undefined });
    expect(held.has(SEARCH_KEY)).toBe(false);
  });
});

describe("Edit ▸ Find in the tree", () => {
  // The tree's element is not there while the image is read, and is another after it is read
  // again: ⌘F finds the panel's search in whichever is mounted.
  /** @web-only upstream's menu reaches the panel through the responder chain */
  it("finds the panel's search in a tree mounted after the first render, and after a re-parse", () => {
    const search = searchStateForPart();
    const ref = searchScopeRef(search);
    ref(null);

    const tree = scopeElement();
    ref(tree);
    openTreeSearch(tree);
    expect(search.getSnapshot().isOpen).toBe(true);
    expect(search.getSnapshot().focusToken).toBe(1);

    ref(null);
    search.setOpen(false);
    openTreeSearch(tree);
    expect(search.getSnapshot().isOpen).toBe(false);

    const reparsed = scopeElement();
    ref(reparsed);
    openTreeSearch(reparsed);
    expect(search.getSnapshot().isOpen).toBe(true);
    expect(search.getSnapshot().focusToken).toBe(2);
  });
});
