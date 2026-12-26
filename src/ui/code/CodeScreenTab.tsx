import { type ReactNode, useMemo, useState } from "react";
import { PaneHeaderHostContext } from "@/ui/pane/paneHeaderHost";

/**
 * The tab as a module's code screen: the pane's title bar across the top, then the functions,
 * the code and the bytes. The file name belongs to the whole tab, not to the strip over the
 * bytes, so the bar is taken out of the dump and laid across the top, as a fragment panel lays
 * it; the tab closes the tab, so the bar carries no ✕ of its own.
 *
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codeScreenContent
 * @upstream-differs a portal into the screen's strip, where upstream moves the header view itself
 */
export function CodeScreenTab({ children }: { readonly children: ReactNode }) {
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const host = useMemo(() => ({ element: strip }), [strip]);
  return (
    <div className="code-screen-tab">
      <div ref={setStrip} className="code-screen-tab-head" />
      <PaneHeaderHostContext.Provider value={host}>{children}</PaneHeaderHostContext.Provider>
    </div>
  );
}
