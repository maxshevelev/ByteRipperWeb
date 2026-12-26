import { tabHoldsFiles } from "@/platform/desktop/desktopWindows";
import { ANALYSIS_SERVER_TAB } from "@/ui/analysisServer/analysisServerTab";
import { AppShell } from "@/ui/shell/AppShell";

/**
 * The workspace. One per browser tab, by decision D11 — there are no in-app
 * tabs and no window management, so this component is the whole application
 * and it is never mounted twice. In the desktop shell the Analysis Server's tab
 * is the same shell with the server's catalogue in the panes' place.
 *
 * @upstream ByteRipperApp/App/AppMain.swift#ByteRipperMain
 * @upstream ByteRipperApp/App/AppMain.swift#ByteRipperMain.main
 * @upstream-differs main.tsx mounts the App
 */
export function App() {
  return <AppShell tab={tabHoldsFiles() ? undefined : ANALYSIS_SERVER_TAB} />;
}
