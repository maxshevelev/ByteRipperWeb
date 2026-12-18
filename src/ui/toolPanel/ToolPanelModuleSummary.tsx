import { L } from "@/core/localization/localization";
import { ToolPanelInfoButton } from "@/ui/toolPanel/ToolPanelInfoButton";
import { ToolPanelPopover, ToolPanelPopoverProse } from "@/ui/toolPanel/ToolPanelPopover";

// help: panel.uefi.module-summary
/**
 * What a module file's (i) shows: the module's name as the title and the summary of its
 * description under it, a spinner in the summary's place until the description is read. The
 * shape is every information popover's (`ToolPanelPopover`), beside the (i).
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.show
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.close
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.showSummary
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.loadView
 * @upstream-differs a React component over the shared `ToolPanelPopover`, rendered by its owner
 * while it is open; no **Open with Code** yet — it opens the module in the Code panel, which comes
 * with G139
 */
export function ToolPanelModuleSummaryPopover({
  name,
  summary,
  anchor,
  onClose,
}: {
  /** The module's name as its analysis has it; the file's where it has none. */
  readonly name: string;
  /** The summary, once the description is read; undefined while it is being read. */
  readonly summary: string | undefined;
  /** The (i) the reader pressed. */
  readonly anchor: HTMLElement | null;
  readonly onClose: () => void;
}) {
  return (
    <ToolPanelPopover anchor={anchor} title={name} onClose={onClose}>
      {summary === undefined ? (
        <span
          className="microcode-spinner"
          role="progressbar"
          aria-label={L("Reading the module's description")}
          title={L("Reading the module's description")}
        />
      ) : (
        <ToolPanelPopoverProse text={summary} />
      )}
    </ToolPanelPopover>
  );
}

// help: panel.uefi.module-summary
/**
 * The (i) after the name of a module's file whose description has a summary: the panel's own (i)
 * (`ToolPanelInfoButton`), a tab stop of its own.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleInfoButton
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleInfoButton.describe
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showModuleSummary
 * @upstream-differs a component of its own beside the EC image's (`ECImageInfoMark`), where
 * upstream's one button tells the two apart by `isECImage`
 */
export function ModuleSummaryInfoMark({
  onOpen,
  inert = false,
}: {
  readonly onOpen: (anchor: HTMLElement) => void;
  /** A row fading out: drawn, but no stop for the keyboard. */
  readonly inert?: boolean;
}) {
  return (
    <ToolPanelInfoButton
      name={L("Module summary")}
      tooltip={L("Shows the module's summary from its description")}
      onOpen={onOpen}
      inert={inert}
    />
  );
}
