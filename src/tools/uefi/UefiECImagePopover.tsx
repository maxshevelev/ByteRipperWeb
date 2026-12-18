import { L } from "@/core/localization/localization";
import type { UEFIECFact } from "@/tools/uefi/uefiECFacts";
import { ToolPanelInfoButton } from "@/ui/toolPanel/ToolPanelInfoButton";
import { ToolPanelPopover, ToolPanelPopoverAction } from "@/ui/toolPanel/ToolPanelPopover";

/**
 * What an EC image's (i) shows: the image's version as the title — the node's name
 * where it states none — and its facts (`uefiECFacts`) as label and value lines,
 * the label quiet, the value monospaced. Every word is selectable, the title too.
 * The shape is every information popover's (`ToolPanelPopover`), beside the (i).
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.titleText
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.rows
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.init
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.show
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.close
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.loadView
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.offersCode
 * @upstream-differs a React component over the shared `ToolPanelPopover`, rendered by its owner while
 * it is open
 */
// help: panel.uefi.ec-image
export function UefiECImagePopover({
  title,
  rows,
  openCode,
  anchor,
  onClose,
}: {
  readonly title: string;
  readonly rows: readonly UEFIECFact[];
  /**
   * **Open with Code** under the list, when the image's module has a stored analysis; nothing
   * offers none.
   */
  readonly openCode?: (() => void) | undefined;
  /** The (i) the reader pressed. */
  readonly anchor: HTMLElement | null;
  readonly onClose: () => void;
}) {
  return (
    <ToolPanelPopover anchor={anchor} title={title} onClose={onClose}>
      <div className="uefi-ec-facts">
        {rows.map((row, index) => (
          // The rows are the image's, read again whole each time: their place is their identity.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          <div key={index} className="uefi-ec-fact">
            {/* Two spaces after the label, as upstream's line, kept by the label's `pre`. */}
            <span className="uefi-ec-fact-label">
              {row.label}
              {"  "}
            </span>
            <span className="uefi-ec-fact-value">{row.value}</span>
          </div>
        ))}
      </div>
      {openCode === undefined ? null : (
        // help: panel.uefi.open-with-code
        <ToolPanelPopoverAction
          title={L("Open with Code")}
          onClick={() => {
            onClose();
            openCode();
          }}
        />
      )}
    </ToolPanelPopover>
  );
}

/**
 * The (i) after an EC image's name in the tree: the panel's own (i)
 * (`ToolPanelInfoButton`), a tab stop of its own, as the detail's (i)s are, and Return or
 * Space on it presses it rather than reaching the tree's keys.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showModuleInfo
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onECImageInfo
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleInfoButton
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleInfoButton.isECImage
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleInfoButton.describe
 * @upstream-differs upstream's one button is the module summary's or, with `isECImage` set, the
 * EC image's; the web has a component for each, this one and `ModuleSummaryInfoMark`
 */
// help: panel.uefi.ec-image
export function ECImageInfoMark({
  onOpen,
  inert = false,
}: {
  readonly onOpen: (anchor: HTMLElement) => void;
  /** A row fading out: drawn, but no stop for the keyboard. */
  readonly inert?: boolean;
}) {
  return (
    <ToolPanelInfoButton
      name={L("EC image facts")}
      tooltip={L("Shows what was read from the EC firmware image")}
      onOpen={onOpen}
      inert={inert}
    />
  );
}
