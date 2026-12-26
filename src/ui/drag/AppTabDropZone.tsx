import { useEffect, useState } from "react";
import { L } from "@/core/localization/localization";
import { appTabZoneHandlers } from "@/ui/drag/appTabDrop";
import { DropTargetView } from "@/ui/drag/DropTargetView";

/**
 * The one drop zone of a tab that holds no dump — Agent, Annotations, Intel CPUID Lookup, Analysis
 * Server — and of any tab while a dock panel is up: while a file is over the tab the zone covers
 * all of it, and the drop opens the file in a new tab, which becomes the active one. Two files open
 * side by side, as on every New Tab zone (`openInNewTab`, §4.3).
 *
 * The dock's own is there only while a panel is up (`dockZoneTakesFiles`): the panes under the
 * panel are out of reach, so a file has nowhere else to go.
 *
 * It lies over the tab's whole content and takes files alone: a pane being dragged goes past it,
 * and so does the mouse, always.
 *
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.install
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.init
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.onDropFiles
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.setShown
 * @upstream ByteRipperApp/DragDrop/AppTabDropZone.swift#AppTabDropZone.hitTest
 * @upstream-differs the window's listeners, heard before anything under them, rather than a view
 *   laid over the content: a page's drag is heard by the element under the pointer, so the zone
 *   hears it first as upstream's does by lying on top; shown by being mounted
 */
// help: window.file-drop
export function AppTabDropZone() {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const { over, leave, ended, drop } = appTabZoneHandlers(setShown);
    const listeners = [
      ["dragenter", over],
      ["dragover", over],
      ["dragleave", leave],
      ["dragend", ended],
      ["drop", drop],
    ] as const;
    for (const [name, listener] of listeners) window.addEventListener(name, listener, true);
    return () => {
      for (const [name, listener] of listeners) window.removeEventListener(name, listener, true);
    };
  }, []);

  if (!shown) return null;
  return (
    <div className="app-tab-drop-zone" aria-hidden="true">
      <DropTargetView title={L("Open in New Tab")} highlighted inset={{}} />
    </div>
  );
}
