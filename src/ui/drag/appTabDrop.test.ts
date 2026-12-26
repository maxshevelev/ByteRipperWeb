import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import { beginFileDrag, beginPaneDrag, endDrag, paneDragStore } from "@/state/paneDragStore";
import {
  closePart,
  foldParts,
  openEmptyInPane,
  openPart,
  paneState,
  raisePart,
  workspaceStore,
} from "@/state/workspaceStore";
import {
  appTabZoneHandlers,
  dockZoneTakesFiles,
  droppedFilePaths,
  openDroppedFiles,
  zoneTakesOverFileDrag,
} from "@/ui/drag/appTabDrop";
import { PANE_DRAG_TYPE } from "@/ui/drag/dragDrop";

/**
 * A file over a tab that holds no dump: one zone over the whole tab, and the drop goes to a new tab.
 *
 * @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests
 */

type Item = { readonly name: string; readonly folder?: boolean };

/** A drag as a page hears it: files by name, a folder among them, or a pane. */
function transfer(items: readonly Item[], types = ["Files"]): DataTransfer {
  return {
    types,
    dropEffect: "none",
    items: items.map((item) => ({
      kind: "file",
      getAsFile: () => ({ name: item.name }) as File,
      webkitGetAsEntry: () => ({ isDirectory: item.folder === true }),
    })),
  } as unknown as DataTransfer;
}

function drag(data: DataTransfer, relatedTarget: EventTarget | null = null) {
  const event = {
    dataTransfer: data,
    relatedTarget,
    prevented: false,
    stopped: false,
    preventDefault: () => {
      event.prevented = true;
    },
    stopPropagation: () => {
      event.stopped = true;
    },
  };
  return event;
}

function zone(held = () => false) {
  const shown: boolean[] = [];
  const opened: (readonly string[])[] = [];
  let focused = 0;
  const handlers = appTabZoneHandlers((on) => shown.push(on), {
    open: (paths) => opened.push(paths),
    focus: () => focused++,
    pathOf: (file) => `/bench/${file.name}`,
    held,
  });
  return { handlers, shown: () => shown.at(-1) === true, opened, focused: () => focused };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the drop zone of a tab that holds no dump", () => {
  // @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testTheZoneIsUpWhileAFileIsOverItAndHandsTheFilesOver
  it("is up while a file is over it, and hands the files over", () => {
    const { handlers, shown, opened, focused } = zone();
    const files = transfer([{ name: "first.bin" }, { name: "second.bin" }]);
    const entered = drag(files);
    handlers.over(entered);
    expect(shown()).toBe(true);
    expect(entered.prevented && entered.stopped, "the zone's, over anything under it").toBe(true);
    expect(files.dropEffect).toBe("copy");
    handlers.leave(drag(files));
    expect(shown(), "gone with the file").toBe(false);
    handlers.over(drag(files));
    // Over an element inside the tab, it is still over the tab.
    handlers.leave(drag(files, {} as EventTarget));
    expect(shown()).toBe(true);
    const dropped = drag(files);
    handlers.drop(dropped);
    expect(dropped.prevented).toBe(true);
    expect(shown()).toBe(false);
    expect(opened).toEqual([["/bench/first.bin", "/bench/second.bin"]]);
    expect(focused()).toBe(1);
    handlers.over(drag(files));
    handlers.ended();
    expect(shown()).toBe(false);
  });

  // @web-only a dialog is modal to the tab here, and the shell opens nothing from a tab it holds
  it("is not up while a dialog is, and opens nothing then", () => {
    const { handlers, shown, opened } = zone(() => true);
    const files = transfer([{ name: "a.bin" }]);
    const over = drag(files);
    handlers.over(over);
    expect(shown()).toBe(false);
    expect(files.dropEffect).toBe("none");
    expect(over.prevented, "refused here, not left to the page").toBe(true);
    handlers.drop(drag(files));
    expect(opened).toEqual([]);
  });

  // @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testAPaneAndAFolderShowNoZone
  it("shows nothing for a pane, and opens nothing for a folder", () => {
    const { handlers, shown, opened } = zone();
    // A pane, whatever else its drag carries.
    const pane = drag(transfer([{ name: "a.bin" }], [PANE_DRAG_TYPE, "text/plain", "Files"]));
    handlers.over(pane);
    handlers.drop(pane);
    expect(shown()).toBe(false);
    expect(pane.prevented || pane.stopped, "a pane goes past it").toBe(false);
    // A page is not told a folder from a file until the drop: there it opens nothing.
    const folder = drag(transfer([{ name: "dumps", folder: true }]));
    handlers.drop(folder);
    expect(opened).toEqual([]);
    expect(
      droppedFilePaths(
        transfer([{ name: "dumps", folder: true }, { name: "a.bin" }]),
        (file) => file.name
      )
    ).toEqual(["a.bin"]);
  });

  it("names no file the shell cannot give a path of", () => {
    expect(droppedFilePaths(transfer([{ name: "a.bin" }]), () => undefined)).toEqual([]);
  });

  // @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testDroppedFilesOpenInOneNewTabInFront
  it("asks the shell for one new tab of the files, as dropped", () => {
    const handed: unknown[] = [];
    vi.stubGlobal("byteripperDesktop", { newWindow: (handover: unknown) => handed.push(handover) });
    openDroppedFiles(["/bench/a.bin", "/bench/b.bin"]);
    expect(handed).toEqual([
      { kind: "paths", from: "", paths: ["/bench/a.bin", "/bench/b.bin"], dropped: true },
    ]);
  });
});

describe("the zone of a dump's tab", () => {
  afterEach(() => {
    foldParts();
    workspaceStore.update((state) => ({
      ...state,
      panes: { a: undefined, b: undefined },
      parts: {},
      dock: EMPTY_DOCK,
    }));
  });

  it("takes the panes' zones down when it comes up under a file already over them", () => {
    beginFileDrag();
    expect(zoneTakesOverFileDrag()).toBe(true);
    expect(paneDragStore.getSnapshot().inFlight).toBeUndefined();

    beginPaneDrag("a");
    expect(zoneTakesOverFileDrag(), "a pane's drag goes on").toBe(false);
    expect(paneDragStore.getSnapshot().inFlight).toBe("pane");
    endDrag();
  });

  /**
   * Over a dump the zone is there only while a panel is up, over all of the tab, and the panes'
   * own zones have the file again once it folds.
   *
   * @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testADumpTabHasTheZoneWhileAPanelIsUp
   */
  it("is there only while a panel is up, and hands the file to a new tab", () => {
    openEmptyInPane("a", "dump.bin");
    const dump = paneState("a");
    const dock = () => workspaceStore.getSnapshot().dock;
    expect(dockZoneTakesFiles(dock())).toBe(false);

    const id = openPart(Uint8Array.from([1, 2, 3]), "part");
    expect(dockZoneTakesFiles(dock())).toBe(true);
    const { handlers, shown, opened } = zone();
    const pane = drag(transfer([], [PANE_DRAG_TYPE, "Files"]));
    handlers.over(pane);
    expect(pane.prevented, "a pane goes to its own zones").toBe(false);
    const file = drag(transfer([{ name: "dropped.bin" }]));
    handlers.over(file);
    expect(file.dataTransfer.dropEffect).toBe("copy");
    expect(shown()).toBe(true);
    handlers.drop(drag(transfer([{ name: "dropped.bin" }])));
    expect(opened).toEqual([["/bench/dropped.bin"]]);
    expect(paneState("a"), "the tab is left as it was").toBe(dump);

    foldParts();
    expect(dockZoneTakesFiles(dock())).toBe(false);
    raisePart(id);
    expect(dockZoneTakesFiles(dock())).toBe(true);
    closePart(id);
    expect(dockZoneTakesFiles(dock())).toBe(false);
  });
});
