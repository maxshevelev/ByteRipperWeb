import { L } from "@/core/localization/localization";
import { type CodeAnalysisSnapshot, codeAnalysisServerName } from "@/state/codeAnalysisStore";
import type { ToolbarState } from "@/ui/shell/toolbarState";

/**
 * What the toolbar's analysis-server item shows: a cloud while the server answers, a brown one
 * with an exclamation mark while its heartbeat is late, a red one with a cross when the connection
 * is lost or the server refuses the token — and nothing at all without a token, or in a
 * browser, which has no client. A click opens Settings ▸ Code Analysis, where the server is chosen.
 *
 * @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator
 * @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.init
 * @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.isPulsing
 * @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.pointSize
 * @upstream-differs the look worked out as data from the page's view of the shell's client, which
 * the toolbar crosses to the shell with (`ToolbarState`); upstream's is an image view hearing the
 * location; one glyph size for the whole bar, so the size is the bar's
 */
// help: toolbar.server
export function codeServerToolbarState(
  snapshot: Pick<CodeAnalysisSnapshot, "available" | "status" | "settings">
): ToolbarState["server"] {
  const { status } = snapshot;
  if (!snapshot.available || status === undefined) return undefined;
  // The address once the settings have said it: the state may come first, and a tooltip ending in
  // a colon with nothing after it says less than the same words without one.
  const address = codeAnalysisServerName(snapshot.settings);
  const state = status.state;
  switch (state.kind) {
    case "local":
      return undefined;
    case "connecting":
      // Not yet known either way, and under way: the cloud pulses.
      return {
        symbol: "icloud",
        tone: "quiet",
        pulsing: true,
        title: L("Connecting to the analysis server…"),
      };
    case "connected":
      if (status.doubtful) {
        return {
          symbol: "exclamationmark.icloud",
          tone: "caution",
          pulsing: false,
          title: status.serverHasNoHeartbeat
            ? address === ""
              ? L("This analysis server sends no heartbeat, so a lost connection shows late.")
              : L(
                  "This analysis server sends no heartbeat, so a lost connection shows late: %1$@",
                  address
                )
            : address === ""
              ? L("The analysis server's heartbeat is late.")
              : L("The analysis server's heartbeat is late: %1$@", address),
        };
      }
      return {
        symbol: "icloud",
        tone: "quiet",
        pulsing: false,
        title:
          address === ""
            ? L("The analysis server is available.")
            : L("The analysis server is available: %1$@", address),
      };
    case "refused":
    case "unreachable":
      return {
        symbol: "xmark.icloud.fill",
        tone: "bad",
        pulsing: false,
        title: L("The analysis server is not available. %1$@", state.reason),
      };
  }
}
