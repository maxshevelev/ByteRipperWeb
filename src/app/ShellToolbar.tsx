import { useEffect, useRef, useState } from "react";
import { languageStore } from "@/state/settingsStore";
import { useStore } from "@/state/useStore";
import { ToolbarView } from "@/ui/shell/ToolbarView";
import type { RunToolbar, ToolbarState } from "@/ui/shell/toolbarState";

/** What the shell's preload gives the toolbar's view (`desktop/toolbar-preload.cjs`). */
export interface ShellToolbarBridge {
  /** The selected tab's toolbar, now and whenever it changes or another tab is chosen. */
  onState(callback: (state: ToolbarState) => void): void;
  /** A control's command, run in the selected tab. */
  run(command: string, arg?: string): void;
  /** The toolbar's height in CSS pixels: the shell lays the strip of tabs under it. */
  height(css: number): void;
  /** A list dropped down, or folded: the view over the window, or back to the toolbar. */
  cover(covering: boolean): void;
}

/** The bridge, where this page is the shell's toolbar; nothing anywhere else. */
export function shellToolbarBridge(): ShellToolbarBridge | undefined {
  return (globalThis as { byteripperToolbar?: ShellToolbarBridge }).byteripperToolbar;
}

/**
 * The desktop shell's one toolbar for the window (`Design/DESKTOP_TABS.md`, T8): a view of its own
 * between the title bar and the strip of tabs, there from the window's first frame, drawn from the
 * selected tab's state with the browser's own `ToolbarView`. Its commands run in that tab.
 *
 * @web-only upstream's toolbar is each window's NSToolbar, which AppKit keeps over the tab bar
 */
export function ShellToolbar({ bridge }: { readonly bridge: ShellToolbarBridge }) {
  // Its words follow the app's language, which a setting changed in any tab changes here too.
  const language = useStore(languageStore);
  const [state, setState] = useState<ToolbarState | undefined>(undefined);
  const host = useRef<HTMLDivElement>(null);
  const drawn = useRef(false);
  drawn.current = state !== undefined;

  useEffect(() => bridge.onState(setState), [bridge]);

  // The height, as the toolbar grows with the zoom and its wrapping controls.
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    let told: number | undefined;
    const tell = () => {
      const toolbar = element.querySelector(".toolbar");
      // The empty band before a state is shorter than any toolbar: the shell keeps its own
      // guess until there is one to measure.
      if (toolbar === null || !drawn.current) return;
      const height = toolbar.getBoundingClientRect().height;
      if (height === told) return;
      told = height;
      bridge.height(height);
    };
    const sizes = new ResizeObserver(tell);
    const watch = new MutationObserver(() => {
      const toolbar = element.querySelector(".toolbar");
      if (toolbar !== null) sizes.observe(toolbar);
      tell();
    });
    watch.observe(element, { childList: true, subtree: true });
    tell();
    return () => {
      sizes.disconnect();
      watch.disconnect();
    };
  }, [bridge]);

  // A pull-down open — Tools, the help — has its list hang over the strip and the page: the view
  // covers the window while it is, as the title bar's does for the menu.
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    let covering = false;
    const check = () => {
      const open = element.querySelector('[aria-expanded="true"]') !== null;
      if (open === covering) return;
      covering = open;
      document.documentElement.toggleAttribute("data-covering", open);
      bridge.cover(open);
    };
    const watch = new MutationObserver(check);
    watch.observe(element, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-expanded"],
    });
    return () => watch.disconnect();
  }, [bridge]);

  const run: RunToolbar = (command, arg) => bridge.run(command, arg);
  return (
    <div ref={host} key={language}>
      {/* The band before any tab has said its toolbar: the window has one from its first frame. */}
      {state === undefined ? (
        <header className="toolbar" />
      ) : (
        <ToolbarView state={state} run={run} />
      )}
    </div>
  );
}
