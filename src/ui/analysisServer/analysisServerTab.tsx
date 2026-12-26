import { L } from "@/core/localization/localization";
import { languageStore } from "@/state/settingsStore";
import { AnalysisServerView } from "@/ui/analysisServer/AnalysisServerView";
import {
  analysisServerController,
  recordServerPanels,
  startAnalysisServerWindow,
} from "@/ui/analysisServer/analysisServerController";
import type { PanelTab } from "@/ui/shell/panelTab";

/**
 * The Analysis Server tab, as a tab with a dock: the catalogue where a dump's tab has its panes.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController
 */
export const ANALYSIS_SERVER_TAB: PanelTab = {
  kind: "analysisServer",
  title: () => L("Analysis Server"),
  content: ({ onSettings }) => (
    <AnalysisServerView
      // Built from words, so a language changed in any window rebuilds it.
      key={languageStore.getSnapshot()}
      controller={analysisServerController()}
      onSettings={onSettings}
    />
  ),
  takeKeyboardBack: takeKeyboardToCatalogue,
  record: recordServerPanels,
  start: startAnalysisServerWindow,
};

/**
 * The tree takes the keyboard; nothing does while a message stands in its place.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.takeKeyboardBack
 */
export function takeKeyboardToCatalogue(): void {
  document
    .querySelector<HTMLElement>('.analysis-server-split:not([data-hidden]) [role="tree"]')
    ?.focus({ preventScroll: true });
}
