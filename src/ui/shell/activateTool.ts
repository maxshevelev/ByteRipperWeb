import { activate, sessionOn, toolController } from "@/state/toolController";
import { focusToolChoice } from "@/state/toolNavigation";
import { recordUsage, toolRoute } from "@/state/usageStatistics";
import { frontSurface, type PaneId } from "@/state/workspaceStore";

/**
 * Picks a tool panel — from the Tools list, the toolbar or its key — and moves the keyboard with
 * the choice: to the panel's table when one opens, so the arrow keys walk its rows at once, and
 * back to the dump the panel read when None closes it.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.activateTool
 * @upstream-differs the panel mounts after the choice is made, so its table is asked for the
 * keyboard on the frames that follow, until it is there
 */
export function activateTool(identifier: string | undefined): void {
  // The reader's choice, by the module's identifier; None closes the panel and is no tool.
  if (identifier !== undefined)
    recordUsage({ kind: "toolOpened", tool: identifier, via: toolRoute() });
  const surface = frontSurface();
  const reading = sessionOn(toolController.getSnapshot(), surface).boundPane;
  activate(identifier, surface);
  const bound = sessionOn(toolController.getSnapshot(), surface).boundPane;
  if (bound !== undefined) {
    giveToPanel(bound, performance.now(), document.activeElement);
  } else if (reading !== undefined) {
    giveToDump(reading, 0);
  }
}

/** How many frames to wait for a dump to come back. */
const FRAMES = 20;

/**
 * How long a panel's table is waited for: a panel reads its image before it has a table, and
 * a large image is read in seconds, not frames — waited for too briefly, the keyboard stayed
 * where it was, sometimes, as the reading was quick or not.
 */
const PANEL_MS = 10_000;

function giveToPanel(pane: PaneId, since: number, was: Element | null): void {
  // The reader has put the keyboard somewhere meanwhile: it stays there.
  if (document.activeElement !== was && document.activeElement !== document.body) return;
  if (focusToolChoice(pane) || performance.now() - since > PANEL_MS) return;
  requestAnimationFrame(() => giveToPanel(pane, since, document.activeElement));
}

function giveToDump(pane: PaneId, tried: number): void {
  const dump = document.querySelector(`.hex-pane[data-pane="${pane}"] .hex-scroller`);
  if (dump instanceof HTMLElement) {
    dump.focus();
    return;
  }
  if (tried < FRAMES) requestAnimationFrame(() => giveToDump(pane, tried + 1));
}
