import type { ModuleOrigin } from "@/core/codeAnalysis/models";
import { L } from "@/core/localization/localization";

/**
 * The word on the badge; nothing for `unknown`, which draws none. Names of code bases are the same
 * in every language; only "Vendor", for a vendor the review did not name, is translated.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelOriginBadge.swift#ModuleOrigin.badgeWord
 */
export function originBadgeWord(origin: ModuleOrigin): string | undefined {
  switch (origin.category) {
    case "edk2":
      return "EDK2";
    case "edk2_modified":
      return "EDK2*";
    case "amd":
      return "AMD";
    case "intel":
      return "Intel";
    case "vendor":
      return origin.vendor ?? L("Vendor");
    case "unknown":
      return undefined;
  }
}

/**
 * What the pointer reads: whose code, and how sure.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelOriginBadge.swift#ModuleOrigin.badgeToolTip
 */
export function originBadgeToolTip(origin: ModuleOrigin): string {
  const whose = originWhose(origin);
  switch (origin.confidence) {
    case "established":
      return `${whose}\n${L("Established: compared with the source, or named in the module's own bytes")}`;
    case "inferred":
      return `${whose}\n${L("Inferred: concluded from strings, interfaces or linked libraries")}`;
    default:
      return whose;
  }
}

function originWhose(origin: ModuleOrigin): string {
  switch (origin.category) {
    case "edk2":
      return L("EDK2: the code matches EDK2");
    case "edk2_modified":
      return origin.vendor === undefined
        ? L("EDK2 with changes: an EDK2 module changed by the firmware vendor")
        : L("EDK2 with changes: an EDK2 module changed by %1$@", origin.vendor);
    case "amd":
      return L("AMD: AGESA code");
    case "intel":
      return L("Intel: FSP or reference code");
    case "vendor":
      return origin.vendor === undefined
        ? L("The firmware vendor's own code")
        : L("%1$@: the firmware vendor's own code", origin.vendor);
    case "unknown":
      return L("Origin unknown");
  }
}

// help: panel.uefi.module-origin
/**
 * A module's origin beside its name: a short word in a frame of the category's colour — `EDK2`,
 * `EDK2*`, `AMD`, `Intel`, the vendor's name. A solid frame on a light wash is an origin the review
 * established; a dashed one, with fainter text, an origin it inferred — the frame's form says it,
 * not only its colour. `unknown` draws nothing: a word saying "unknown" beside every module nobody
 * placed would say nothing the absence does not.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelOriginBadge.swift#ToolPanelOriginBadge
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelOriginBadge.swift#ToolPanelOriginBadge.show
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelOriginBadge.swift#ToolPanelOriginBadge.word
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelOriginBadge.swift#ToolPanelOriginBadge.isDashed
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelOriginBadge.swift#ModuleOrigin.Category.badgeColor
 * @upstream-differs a component; its frame, wash and colours are the stylesheet's
 * (`.tool-origin-badge[data-category]`), and the selected row's rule gives it the selection's ink
 */
export function ToolPanelOriginBadge({ origin }: { readonly origin: ModuleOrigin | undefined }) {
  if (origin === undefined) return null;
  const word = originBadgeWord(origin);
  if (word === undefined) return null;
  const tooltip = originBadgeToolTip(origin);
  return (
    <span
      className="tool-origin-badge"
      data-category={origin.category}
      data-inferred={origin.confidence === "inferred" ? "" : undefined}
      role="img"
      aria-label={tooltip}
      title={tooltip}
    >
      {word}
    </span>
  );
}
