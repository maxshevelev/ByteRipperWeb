import { recordJump } from "@/state/navigationStore";
import { wishItemDetailsAt } from "@/state/opensTopLevelRows";
import type { PaneId } from "@/state/paneId";
import { activate } from "@/state/toolController";
import { surfaceOf } from "@/state/workspaceStore";

const UEFI_STRUCTURE = "dev.maxik.tool.uefi-structure";

/**
 * Leaves the panel that reads `pane` for the UEFI Structure on the same file, with the item that
 * holds the byte at `offset` chosen in it and its details in the large view. A step of the
 * navigation history: Back opens that panel again, and Forward the UEFI Structure, unless the reader
 * has changed or closed the panel since.
 *
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.showInStructure
 */
export function showInStructure(pane: PaneId, offset: number): void {
  recordJump(pane, { byTool: true, opening: UEFI_STRUCTURE });
  activate(UEFI_STRUCTURE, surfaceOf(pane), pane);
  wishItemDetailsAt(pane, offset);
}
