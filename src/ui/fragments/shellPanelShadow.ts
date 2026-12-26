import { useLayoutEffect } from "react";
import { desktopBridge } from "@/ui/shell/desktopMenu";

/**
 * A raised panel lies over the whole window, the shell's strip of tabs with it: the strip is a
 * page of the shell's own, which this page cannot draw on, so it is told where the panel stands
 * and carries the panel's shadow on over its tabs itself (`#panelshadow`, desktop/tabstrip.html).
 * Without it the shadow stops at the top of this page, and draws an edge where the page meets the
 * selected tab.
 *
 * @web-only upstream's panels lie under AppKit's own tab bar, which no shadow crosses
 */

/** The edges this page last told the shell, as their JSON, so an unchanged frame says nothing. */
let told: string | undefined;
/** The panel whose shadow the strip draws: the one raised last. */
let owner: HTMLElement | undefined;

function tell(edges: { left: number; right: number; top: number } | null): void {
  const text = JSON.stringify(edges);
  if (text === told) return;
  told = text;
  desktopBridge()?.setPanelShadow?.(edges);
}

/** How many frames in a row with nothing moving it follows the panel for, after a wake. */
const SETTLE_FRAMES = 3;

/**
 * Keeps the shell's strip told where `panel` stands while it is up and not folding: on every
 * frame while it moves — it rises, is pulled, folds back after a pull let go — and after the
 * window or the panel is resized; nothing between, so an idle page runs no frames for it.
 */
export function useShellPanelShadow(
  panel: { readonly current: HTMLElement | null },
  folding: boolean
): void {
  useLayoutEffect(() => {
    const element = panel.current;
    if (element === null || desktopBridge()?.setPanelShadow === undefined) return;
    if (folding) {
      if (owner === element) {
        owner = undefined;
        tell(null);
      }
      return;
    }
    owner = element;
    let frame = 0;
    let still = 0;
    const measure = () => {
      if (owner !== element) return;
      const rect = element.getBoundingClientRect();
      tell({
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
      });
    };
    const follow = () => {
      frame = 0;
      measure();
      const moving = element.getAnimations().length > 0 || element.style.transform !== "";
      still = moving ? 0 : still + 1;
      if (still < SETTLE_FRAMES) frame = requestAnimationFrame(follow);
    };
    const wake = () => {
      still = 0;
      if (frame === 0) frame = requestAnimationFrame(follow);
    };
    // A pull moves the panel under a held button.
    const onMove = (event: PointerEvent) => {
      if (event.buttons !== 0) wake();
    };
    const resized = new ResizeObserver(wake);
    resized.observe(element);
    window.addEventListener("resize", wake);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", wake, true);
    wake();
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      resized.disconnect();
      window.removeEventListener("resize", wake);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", wake, true);
      if (owner === element) {
        owner = undefined;
        tell(null);
      }
    };
  }, [panel, folding]);
}
