import { createStore } from "@/state/store";
import { type PaneId, paneState } from "@/state/workspaceStore";
import { EMPTY_ZONES, normalizedZones, type ZoneMap, zoneStart } from "@/tools/zone";

/**
 * The ranges the open tool wants drawn, per pane.
 *
 * Published by the tool and read by the shell — the minimap's gutter, the
 * dump's right-click menu — which is the whole of what a tool asks the
 * application to draw. The shell never sees a node.
 *
 * Cleared when the panel closes: a gutter still marking a tool nobody has open
 * is a promise about bytes nothing is watching any more.
 */

export interface ZoneState {
  readonly panes: Readonly<Record<PaneId, ZoneMap>>;
}

export const zoneStore = createStore<ZoneState>({
  panes: { a: EMPTY_ZONES, b: EMPTY_ZONES },
});

/**
 * What the shell does when a tool puts a zone in focus.
 *
 * A zone a tool has just focused is a range the user is being shown, so the
 * dump goes to it — the scroll only, and only when it is not on screen
 * already, since moving the rows under a reader who can already see them is
 * worse than no scroll at all. Every tool gets this rather than each remembering
 * to ask, and a republish that focuses the same zone scrolls nothing.
 *
 * Set once by the app; absent under tests.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.showZoneStartForTool
 * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.revealOffsetIfOffScreen
 */
export const zoneHooks: {
  onZoneFocused?: ((pane: PaneId, offset: number) => void) | undefined;
} = {};

/**
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolHost.swift#ToolHost.publish
 *
 * `leavesDump` for a zone the reader did not just ask to see: it is drawn, and the dump stays.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.toolZonesChanged
 * @upstream ByteRipperApp/Minimap/SurfaceMinimapController.swift#SurfaceMinimapController.syncZones
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.setZones
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.publish
 * @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.publish
 */
export function publishZones(pane: PaneId, zones: ZoneMap, leavesDump = false): void {
  // Repaired against the file as it is now: the map is a re-read behind an
  // edit that may have shortened it.
  const size = paneState(pane)?.document.size;
  const drawable = size === undefined ? zones : normalizedZones(zones, size);
  const previousFocus = zonesFor(pane).focus;
  zoneStore.update((state) => ({ panes: { ...state.panes, [pane]: drawable } }));

  // What the user is being shown, which is what the dump should be looking at.
  // A focus naming nothing that survived the repair above is not one — nothing
  // can be pointed at that the file no longer contains.
  const focus = drawable.focus;
  if (focus === undefined || focus === previousFocus || leavesDump) return;
  const zone = drawable.zones.find((one) => one.id === focus);
  if (zone === undefined) return;
  // A scattered zone begins at its first stretch in the owner's order.
  zoneHooks.onZoneFocused?.(pane, zoneStart(zone));
}

export function clearZones(pane: PaneId): void {
  publishZones(pane, EMPTY_ZONES);
}

/**
 * The zone a code screen puts over the function it is showing. It is not a tool-module's zone:
 * the code screen has no tool, and this one only marks where the code on screen lies.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.codeRangeZoneID
 */
export const CODE_RANGE_ZONE = "code-screen.function";

/**
 * Takes the code screen's zone away when the screen is no longer showing these bytes. A
 * tool-module's map is left alone.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.clearCodeRange
 */
export function clearCodeRange(pane: PaneId): void {
  if (zonesFor(pane).focus !== CODE_RANGE_ZONE) return;
  clearZones(pane);
}

/**
 * The two slots' files changed places: a code screen's zones go with its file, as upstream's live
 * in the file's `PaneViewModel`. A tool's zones stay with the slot, whose tool publishes and
 * clears them by its own slot. Where a code screen's zones arrive, they take the slot's map; where
 * they left, the slot keeps no code zone of a file no longer in it.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.zones
 * @upstream-differs the zones are the slot's in a store keyed by pane, so the code screen's are
 * carried across by hand
 */
export function swapCodeZones(): void {
  const a = zonesFor("a");
  const b = zonesFor("b");
  const isCode = (map: ZoneMap) => map.focus === CODE_RANGE_ZONE;
  const nextA = isCode(b) ? b : isCode(a) ? EMPTY_ZONES : a;
  const nextB = isCode(a) ? a : isCode(b) ? EMPTY_ZONES : b;
  if (nextA === a && nextB === b) return;
  zoneStore.update((state) => ({ panes: { ...state.panes, a: nextA, b: nextB } }));
}

/**
 * @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.zones
 * @upstream-differs the zones live in a store keyed by pane, not on the controller
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.zones
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexZoneSpans
 */
export function zonesFor(pane: PaneId): ZoneMap {
  // A pane no tool has published zones for — a part opened over a file, before
  // a tool is opened on it — has none, which is what the map says.
  return zoneStore.getSnapshot().panes[pane] ?? EMPTY_ZONES;
}
