import type { ReactNode } from "react";
import type { OwnWindowKind } from "@/platform/desktop/desktopWindows";

/**
 * A tab with a dock and no files of its own, for `AppShell` to show: one of the app's own kinds,
 * whose content stands where a dump's tab has its panes. What is about files, the shell leaves out
 * of such a tab; its panels, their questions and the dialogs are any tab's.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab.swift#PanelDockTab
 * @upstream-differs upstream's protocol is a tab answering for its files, which one without files
 *   answers with none; here the shell is the tab, told what stands in their place
 */
export interface PanelTab {
  /** Which of the app's own kinds it is; its toolbar and menus are that kind's. */
  readonly kind: Exclude<OwnWindowKind, "help">;
  /** The tab's title, in the language the app is in. */
  title(): string;
  /** What stands in the panes' place. */
  content(shell: { readonly onSettings: () => void }): ReactNode;
  /**
   * The keyboard back to the content once the last panel folds.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab.swift#PanelDockTab.takeKeyboardBack
   */
  takeKeyboardBack(): void;
  /**
   * Tells the shell what the workspace keeps of this tab, as it stands now; settles once it has it.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.snapshot
   */
  record?(): Promise<void>;
  /** Runs while the tab is up; answers how to stop. */
  start(): () => void;
}
