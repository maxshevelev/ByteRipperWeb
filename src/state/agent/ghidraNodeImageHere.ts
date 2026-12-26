import type { AgentArguments } from "@/core/agent/agentArguments";
import { AgentCancelled, AgentToolError, type CancelSignal } from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { GHIDRA_NODE_IMAGE } from "@/core/codeAnalysis/ghidraNodeOpen";
import type { AgentDesk } from "@/state/agent/agentDesk";
import { readyFirmware } from "@/state/firmwareReady";
import { askUefiAgent } from "@/state/firmwareStore";

/**
 * What this window answers the main process's part of `ghidra_create` by a node with: the node's
 * image and its module's name, read from this window's own document, and the dump's reading when
 * asked for. Only an internal call reaches it (`RunnerCall.internal`): it is no tool of the
 * catalogue, so no agent calls it, and no other window's document is found here.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraNodeOpen.swift#GhidraNodeOpen.image
 * @upstream-differs the window's half of it: the document is resolved here, among this window's
 * documents, the tree read in the pane's firmware worker (`ghidraNodeImage`), and the create made
 * by the main process
 */
export async function ghidraNodeImageHere(
  desk: AgentDesk,
  args: AgentArguments,
  signal: CancelSignal
): Promise<unknown> {
  const node = args.string("node");
  const id = args.optionalString("document");
  // One let go to stay inside the bounds is read again under its id, as for any tool.
  if (id !== undefined) await desk.revive(id);
  const place = desk.placeNamed(id);
  const pane = place.onScreenOrBackground();
  await readyFirmware(pane);
  if (signal.aborted) throw new AgentCancelled();
  const values: { [key: string]: Json } = { node, origin: args.get("origin") === true };
  const response = await askUefiAgent(pane, {
    query: "ghidra_node_image",
    values,
    answerBound: args.answerBound,
    contentVersion: place.document.contentGeneration,
  });
  if (response.error !== undefined) throw new AgentToolError(response.error);
  if (signal.aborted) throw new AgentCancelled();
  const found = response.image;
  if (found === undefined) throw new AgentToolError(`The bytes of node ${node} could not be read.`);
  return {
    image: found.image,
    name: found.name,
    // The file's name, which the main process checks again; never its path. A part's name is the
    // tree's, which may hold a "/" of its own.
    document: { id: place.id, fileName: place.name, ...(place.isPart ? { part: true } : {}) },
    reading: found.reading,
  };
}

/** The internal calls a window answers, by name. */
export const INTERNAL_CALLS: ReadonlySet<string> = new Set([GHIDRA_NODE_IMAGE]);
