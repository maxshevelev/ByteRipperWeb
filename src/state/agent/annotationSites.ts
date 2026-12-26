import type { AnnotationSite } from "@/core/agent/agentAnnotation";
import { isObject, type Json } from "@/core/agent/json";
import { withEnglish } from "@/core/localization/localization";
import { firmwareFor, reachFirmwarePaths } from "@/state/firmwareStore";
import type { PaneId } from "@/state/workspaceStore";
import { agentCatalogue } from "@/tools/uefi/agent/uefiAgentModule";
import { topSwapCopyOf, wireNodeName } from "@/tools/uefi/uefiWireName";
import { nameAfterParent } from "@/tools/uefi/useContentSearch";

/**
 * What an annotation's place is called on screen, named where the file's tree is: this window's
 * questions of its own trees, and another window's of them (`agentWindows`). Apart from the
 * annotation tools, which the agent service makes, so that a window's answers need nothing of it.
 *
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools
 */

/** A site as the worker or another window gives it. */
export const siteFrom = (json: Json): AnnotationSite | undefined => {
  if (json === null || typeof json !== "object" || Array.isArray(json)) return undefined;
  const value = json as { [key: string]: Json };
  return typeof value.label === "string" && typeof value.node === "string"
    ? {
        label: value.label,
        ...(typeof value.agentLabel === "string" ? { agentLabel: value.agentLabel } : {}),
        node: value.node,
      }
    : undefined;
};

/** A node's id as its text names it, `0.2.5`; nothing for anything else. */
export const pathOfText = (text: string | undefined): readonly number[] | undefined =>
  text === undefined || !/^[0-9]+(\.[0-9]+)*$/.test(text) ? undefined : text.split(".").map(Number);

/**
 * What the place is called on screen, in both its labels: node `site` of `pane`'s tree after its
 * parent, as the UEFI Structure panel's rows name it — the GUID catalogue's names over the parser's
 * — in the app's language for the card and in English for an agent. Where the page's tree does
 * not hold the node, the worker's name.
 *
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.site
 * @upstream-differs the worker finds the node, which the page names: the catalogue is the page's
 */
async function namedSite(pane: PaneId, site: Json): Promise<Json> {
  const found = siteFrom(site);
  const path = pathOfText(found?.node);
  if (found === undefined || path === undefined) return null;
  // Where the page cannot name it — its branch not read, the tree changed since the worker
  // answered — the worker's name stands, for the card and for an agent alike.
  const kept = { label: found.label, node: found.node };
  await reachFirmwarePaths(pane, [path]).catch(() => undefined);
  const firmware = firmwareFor(pane);
  if (firmware === undefined) return kept;
  const catalogue = await agentCatalogue();
  const context = {
    topSwapCopy: topSwapCopyOf(firmware.protectedRanges),
    dvarSettings: firmware.dvarSettings,
  };
  const name = () =>
    nameAfterParent(path, firmware.roots, (node, roots) =>
      wireNodeName(node, roots, catalogue, context)
    );
  const label = name();
  const agentLabel = withEnglish(name);
  if (label === undefined || agentLabel === undefined) return kept;
  return { label, agentLabel, node: found.node };
}

/**
 * The answer of `pane`'s tree to an annotation's question `values`, the sites in it named as the
 * panel names them: what this window asks of its own tree, and what another window asks of it.
 */
export async function withSitesNamed(
  pane: PaneId,
  values: { readonly [key: string]: Json },
  answer: Json
): Promise<Json> {
  if (values.ask === "site") return namedSite(pane, answer);
  if (values.ask === "nodePlace" && isObject(answer)) {
    return { ...answer, site: await namedSite(pane, answer.site ?? null) };
  }
  return answer;
}
