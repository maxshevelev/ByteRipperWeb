import { AgentToolError } from "@/core/agent/agentTool";
import {
  ensurePaneFirmware,
  firmwareDeliveryFailed,
  firmwareFor,
  firmwareStore,
  settleFirmwareChanges,
} from "@/state/firmwareStore";
import type { PaneId } from "@/state/paneId";

/**
 * Waits until the pane's image has been read — the parse a tool starts from — and gives it back as
 * the pane, or refuses in words an agent can act on when it could not be read.
 *
 * What a tool-module's agent query needs before it asks anything of the tree: with its panel open
 * or not, the pane's one shared parse is what answers.
 *
 * @upstream Modules/FITTool/Sources/FITTool/FITAgentQueries.swift#FITAgentQueries.readyTree
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentQueries.swift#UEFIAgentQueries.readyTree
 * @upstream-differs the parse is in a worker, so this waits for the store to say it is ready
 */
export async function readyFirmware(pane: PaneId): Promise<void> {
  await ensurePaneFirmware(pane);
  // What the agent wrote a moment ago is in the tree it is about to ask.
  await settleFirmwareChanges(pane);
  if (firmwareDeliveryFailed(pane)) {
    throw new AgentToolError("The document's latest changes could not be read. Try again.");
  }
  await new Promise<void>((resolve) => {
    // No state at all is an end too: the tree was closed while it was waited for.
    const settled = () => firmwareFor(pane)?.status !== "parsing";
    if (settled()) {
      resolve();
      return;
    }
    const stop = firmwareStore.subscribe(() => {
      if (!settled()) return;
      stop();
      resolve();
    });
  });
  const held = firmwareFor(pane);
  if (held === undefined) {
    throw new AgentToolError("The document was closed before the tree answered.");
  }
  if (held.status !== "ready") {
    throw new AgentToolError(
      held.problem === undefined
        ? "This document's firmware structure could not be read."
        : `This document's firmware structure could not be read: ${held.problem}`
    );
  }
}
