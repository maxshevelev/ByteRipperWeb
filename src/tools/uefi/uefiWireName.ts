import type { DellSetupCatalogue } from "@/firmware/uefi/dellSetupForms";
import { guidFromText } from "@/firmware/uefi/efiGuid";
import type { GuidsCatalogue } from "@/firmware/uefi/guidsCatalogue";
import type { TopSwapCopy } from "@/firmware/uefi/topSwap";
import { wireTopSwapRole } from "@/tools/uefi/uefiTopSwap";
import { nodeName, wireLength } from "@/tools/uefi/uefiTreeDisplay";
import type { FirmwareProtectedRangesResponse, WireNode } from "@/workers/protocol";

/**
 * The Top Swap copy of the boot block as the worker's protected ranges answer it: the rows of the
 * copy say so in their name.
 *
 * @upstream-differs upstream reads it from the image it holds; the page holds the ranges' answer
 */
export function topSwapCopyOf(
  ranges: FirmwareProtectedRangesResponse | undefined
): TopSwapCopy | undefined {
  const found = ranges?.topSwap;
  return found === undefined
    ? undefined
    : {
        top: { start: found.top[0], end: found.top[1] },
        backup: { start: found.backup[0], end: found.backup[1] },
      };
}

/**
 * The name a row shows for a node as the page holds it: the panel's rows, its search, and an
 * agent's label all read it.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.name
 */
export function wireNodeName(
  node: WireNode,
  roots: readonly WireNode[],
  catalogue: GuidsCatalogue,
  context: {
    readonly topSwapCopy?: TopSwapCopy | undefined;
    readonly dvarSettings?: DellSetupCatalogue | undefined;
  }
): string {
  return nodeName(
    {
      kind: node.kind,
      subtype: node.subtype,
      name: node.name,
      nameText: node.nameText,
      guid: node.guid === undefined ? undefined : guidFromText(node.guid),
      children: node.children,
      length: wireLength(node),
      namedImageLength: node.namedImageLength,
      topSwap: wireTopSwapRole(node, context.topSwapCopy, roots)?.kind,
      dvarValue:
        node.dvarValue === undefined
          ? undefined
          : {
              length: node.dvarValue.length,
              number:
                node.dvarValue.number === undefined ? undefined : BigInt(node.dvarValue.number),
            },
      valueRow: node.valueRow,
      isHPDMIArea: node.isHPDMIArea,
      dvarSettings: context.dvarSettings,
    },
    catalogue
  );
}
