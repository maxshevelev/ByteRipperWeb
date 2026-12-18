import { useSyncExternalStore } from "react";

/**
 * Whether the readiness circle (empty, half filled, filled: how far the module's review has got)
 * is drawn on a tree row with a stored code analysis. Switched off, an image row wears the plain
 * code-analysis mark it wore before the review was graded, and a module's row wears no code mark
 * at all.
 *
 * The switch is in Settings ▸ Code Analysis. A tool-module never links the app, so the key is
 * spelled here and the settings tab writes through `set`. The value is read live, as a row is
 * drawn: a panel only has to draw its rows again when it is told the switch moved — in this page
 * by `set`, in another of the app's pages by the browser's `storage` event.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/CodeReadinessDisplay.swift#CodeReadinessDisplay
 * @upstream-differs no Code panel title yet (G140): the tree is all it changes
 */
export const CodeReadinessDisplay = {
  /**
   * The key the Settings switch writes, in the page's `localStorage`, which every page of the app
   * shares.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/CodeReadinessDisplay.swift#CodeReadinessDisplay.showsReadinessKey
   */
  showsReadinessKey: "byteripper.showsCodeReadiness",

  /**
   * The plain mark an image row wears with the circle switched off: the curly braces the badge was
   * before the review had a grade.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/CodeReadinessDisplay.swift#CodeReadinessDisplay.plainSymbol
   */
  plainSymbol: "ellipsis.curlybraces",

  /**
   * Whether the circle is drawn. On with nothing stored.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/CodeReadinessDisplay.swift#CodeReadinessDisplay.showsReadiness
   */
  showsReadiness(): boolean {
    try {
      return globalThis.localStorage?.getItem(CodeReadinessDisplay.showsReadinessKey) !== "false";
    } catch {
      return true;
    }
  },

  /** @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/CodeReadinessDisplay.swift#CodeReadinessDisplay.set */
  set(showsReadiness: boolean): void {
    try {
      globalThis.localStorage?.setItem(
        CodeReadinessDisplay.showsReadinessKey,
        showsReadiness ? "true" : "false"
      );
    } catch {
      // A page whose storage is refused keeps the switch for its own life only.
    }
    told();
  },

  /**
   * Calls `handler` whenever the switch moves, in this page or another of the app's; the caller
   * keeps what it returns, which stops it.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/CodeReadinessDisplay.swift#CodeReadinessDisplay.observe
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/CodeReadinessDisplay.swift#CodeReadinessDisplay.didChange
   */
  observe(handler: () => void): () => void {
    listeners.add(handler);
    return () => listeners.delete(handler);
  },
};

const listeners = new Set<() => void>();

function told(): void {
  for (const listener of [...listeners]) listener();
}

// Another page of the app moved the switch: the key changed under this one.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === CodeReadinessDisplay.showsReadinessKey || event.key === null) told();
  });
}

/** Whether the circle is drawn, followed by a component: it draws again when the switch moves. */
export function useShowsCodeReadiness(): boolean {
  return useSyncExternalStore(
    CodeReadinessDisplay.observe,
    CodeReadinessDisplay.showsReadiness,
    CodeReadinessDisplay.showsReadiness
  );
}
