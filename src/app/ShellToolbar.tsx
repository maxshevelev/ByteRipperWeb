import { useEffect, useRef, useState } from "react";
import { languageStore } from "@/state/settingsStore";
import { useStore } from "@/state/useStore";
import { ToolbarView } from "@/ui/shell/ToolbarView";
import type { RunToolbar, ToolbarState } from "@/ui/shell/toolbarState";

/** What the shell's preload gives the toolbar's view (`desktop/toolbar-preload.cjs`). */
export interface ShellToolbarBridge {
  /** The selected tab's toolbar, now and whenever it changes or another tab is chosen. */
  onState(callback: (state: ToolbarState) => void): () => void;
  /** A control's command, run in the selected tab. */
  run(command: string, arg?: string): void;
  /** A list dropped down, or folded: the view over the window, or back to the toolbar. */
  cover(covering: boolean): void;
  /**
   * Where the panel raised in the selected tab stands, in this view's CSS pixels from its top
   * left, or `null` when none is. Absent from a shell built before.
   */
  onShadow?(callback: (edges: PanelEdges | null) => void): () => void;
}

/** A raised panel's left, right and top edges. */
interface PanelEdges {
  readonly left: number;
  readonly right: number;
  readonly top: number;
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
  // A dialog up in the selected tab is modal to the whole window, this toolbar too.
  const modal = state?.modal === true;

  useEffect(() => bridge.onState(setState), [bridge]);
  // A panel raised in the selected tab lies over the whole window: its shadow goes on over the
  // toolbar from a box standing where the panel does, below the view (as the strip's does,
  // desktop/tabstrip.html).
  const [shadow, setShadow] = useState<PanelEdges | null>(null);
  useEffect(() => bridge.onShadow?.(setShadow), [bridge]);

  // A pull-down open — Tools, the help — has its list hang over the strip and the page: the view
  // covers the window while it is, as the title bar's does for the menu. The host is made again
  // when the language changes (its `key`), so the watch follows it; a list open as it went is
  // closed with it, and the cover goes too. So it is when a dialog comes up: a list left down
  // would hang over the dialog, and the toolbar under its shade offers nothing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `language` and `modal` replace the host watched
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
    return () => {
      watch.disconnect();
      if (!covering) return;
      document.documentElement.toggleAttribute("data-covering", false);
      bridge.cover(false);
    };
  }, [bridge, language, modal]);

  const run: RunToolbar = (command, arg) => bridge.run(command, arg);
  return (
    <>
      {shadow === null ? null : (
        <div
          className="shell-panel-shadow"
          aria-hidden="true"
          style={{
            left: shadow.left,
            width: shadow.right - shadow.left,
            top: shadow.top,
          }}
        />
      )}
      <div
        ref={host}
        key={`${language}${modal ? ":modal" : ""}`}
        className={modal ? "shell-toolbar-held" : undefined}
        inert={modal}
      >
        {/* The band before any tab has said its toolbar: the window has one from its first frame. */}
        {state === undefined ? (
          <header className="toolbar" />
        ) : (
          <ToolbarView state={state} run={run} />
        )}
      </div>
    </>
  );
}
