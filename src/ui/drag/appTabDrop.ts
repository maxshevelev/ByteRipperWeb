import { pathOfFile } from "@/platform/desktop/desktopFiles";
import { takeDropFocus } from "@/platform/desktop/desktopWindows";
import { dragCarriesFiles } from "@/platform/files/dragDrop";
import type { FragmentDock } from "@/state/fragmentDock";
import { endDrag, paneDragStore } from "@/state/paneDragStore";
import type { Handover } from "@/state/workspace/paneTransfer";
import { dragCarriesPane } from "@/ui/drag/dragDrop";
import { desktopBridge } from "@/ui/shell/desktopMenu";

/**
 * Whether a drag over a tab that holds no dump brings its one zone up: files, and no pane — a pane
 * being dragged goes past it, to the strip and the panels below.
 *
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.draggingEntered
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.draggingUpdated
 * @upstream-differs a page is not told before the drop whether what is carried is a file or a
 *   folder: a folder on its own brings the zone up too, and opens nothing
 */
export function appTabZoneTakes(transfer: DataTransfer | null): boolean {
  return transfer !== null && !dragCarriesPane(transfer) && dragCarriesFiles(transfer);
}

/**
 * Whether a dump's tab has the zone: only while a dock panel is up, over all of the tab. The panes
 * under the panel are out of reach, so a file has nowhere else to go; with every panel folded the
 * panes' own zones have it again, and so does the panel folding, which refuses it until it has
 * landed (`FragmentPanelHost`).
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.fileZone
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.takesFiles
 * @upstream-differs mounted or not, rather than registered for files or not: a zone that is not
 *   there hears no drag
 */
export function dockZoneTakesFiles(dock: Pick<FragmentDock, "expanded">): boolean {
  return dock.expanded !== undefined;
}

/**
 * A panel came up with a file already over the panes: the zone hears the drag from now on, and its
 * end too, so the panes' own zones go down at once. Whether a file was over them.
 *
 * @web-only upstream's panes are told of the end by the window's own drag watcher; here the zone
 *   keeps the drop from the window's listener
 */
export function zoneTakesOverFileDrag(): boolean {
  if (paneDragStore.getSnapshot().inFlight !== "file") return false;
  endDrag();
  return true;
}

/**
 * The paths of the files let go on the zone, in their order, a folder left out: what a tab opens.
 * Read at once, as a drop's `DataTransfer` is emptied once its event returns.
 *
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.takes
 * @upstream-differs a project's folder is left out as any folder is: no drop opens a project here
 */
export function droppedFilePaths(
  transfer: DataTransfer,
  pathOf: (file: File) => string | undefined = pathOfFile
): string[] {
  const paths: string[] = [];
  for (const item of Array.from(transfer.items)) {
    if (item.kind !== "file") continue;
    if (item.webkitGetAsEntry?.()?.isDirectory === true) continue;
    const file = item.getAsFile();
    const path = file === null ? undefined : pathOf(file);
    if (path !== undefined) paths.push(path);
  }
  return paths;
}

/**
 * Files dropped on a tab that holds no dump: one new tab beside it, in front, which opens them
 * together, as every New Tab zone does — the first two side by side, the rest not opened. That tab
 * goes again if nothing came of them (`AppShell`'s `takeUpHanded`, `newTabLeftEmpty`).
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openDroppedFiles
 * @upstream-differs a tab is a page of its own: this one hands the paths on, and the tab made of
 *   them opens them and says when it is left empty; a project among them is not opened, as no
 *   drop opens one here
 */
export function openDroppedFiles(paths: readonly string[]): void {
  // Paths name no window to take them from.
  const handover: Handover = { kind: "paths", from: "", paths: [...paths], dropped: true };
  desktopBridge()?.newWindow(handover);
}

/** What the zone hears of a drag: a window's drag event, as much of it as it reads. */
export interface AppTabZoneEvent {
  readonly dataTransfer: DataTransfer | null;
  readonly relatedTarget?: EventTarget | null | undefined;
  preventDefault(): void;
  stopPropagation(): void;
}

/** What the zone's drop goes on to: the paths' new tab, the window's focus, a file's path. */
export interface AppTabZoneActions {
  readonly open: (paths: readonly string[]) => void;
  readonly focus: () => void;
  readonly pathOf: (file: File) => string | undefined;
  /** Whether a dialog holds the tab: nothing new opens from it meanwhile. */
  readonly held: () => boolean;
}

const dialogIsUp = () => document.querySelector("dialog[open]") !== null;

/**
 * The zone's answers to a drag over the tab, which `setShown` puts up and takes down: heard before
 * anything under it, so a file is the zone's wherever it is over the tab — its panels too.
 */
export function appTabZoneHandlers(
  setShown: (shown: boolean) => void,
  actions: AppTabZoneActions = {
    open: openDroppedFiles,
    focus: takeDropFocus,
    pathOf: pathOfFile,
    held: dialogIsUp,
  }
) {
  return {
    /**
     * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.draggingEntered
     * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.draggingUpdated
     */
    over(event: AppTabZoneEvent): void {
      if (!appTabZoneTakes(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      const held = actions.held();
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = held ? "none" : "copy";
      setShown(!held);
    },
    /**
     * Leaving for an element inside the tab is not leaving it.
     *
     * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.draggingExited
     */
    leave(event: AppTabZoneEvent): void {
      if (event.relatedTarget == null) setShown(false);
    },
    /** @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.draggingEnded */
    ended(): void {
      setShown(false);
    },
    /**
     * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.prepareForDragOperation
     * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.performDragOperation
     */
    drop(event: AppTabZoneEvent): void {
      const transfer = event.dataTransfer;
      if (transfer === null || !appTabZoneTakes(transfer)) return;
      event.preventDefault();
      event.stopPropagation();
      setShown(false);
      if (actions.held()) return;
      const paths = droppedFilePaths(transfer, actions.pathOf);
      if (paths.length === 0) return;
      actions.focus();
      actions.open(paths);
    },
  };
}
