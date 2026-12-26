import { L } from "@/core/localization/localization";
import { ToolPanelInfoButton } from "@/ui/toolPanel/ToolPanelInfoButton";
import {
  ToolPanelPopover,
  ToolPanelPopoverAction,
  ToolPanelPopoverProse,
} from "@/ui/toolPanel/ToolPanelPopover";

/**
 * The module's code as the popover loads it beside the summary: loading, loaded — **Open with
 * Code** opens it — or not to be loaded, and why. `none` where the app opens no code at all.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.codeReady
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.codeFailed
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.isLoadingCode
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.canOpenCode
 * @upstream-differs a value the owner renders, where upstream's popover is told in turn; `none`
 * is the web's, for the edition that opens no code
 */
export type ModuleSummaryCode =
  | { readonly kind: "none" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly open: () => void }
  | { readonly kind: "failed"; readonly message: string };

// help: panel.uefi.module-summary
/**
 * What a module file's (i) shows: the module's name as the title and the summary of its
 * description under it, a spinner in the summary's place until the description is read; under
 * them **Open with Code**, dimmed beside a spinner until the module's code is loaded, or beside
 * the reason it could not be. The shape is every information popover's (`ToolPanelPopover`),
 * beside the (i).
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.show
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.close
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.showSummary
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.loadView
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelModuleSummaryPopover.clickOpen
 * @upstream-differs a React component over the shared `ToolPanelPopover`, rendered by its owner
 * while it is open
 */
export function ToolPanelModuleSummaryPopover({
  name,
  summary,
  code = { kind: "none" },
  anchor,
  onClose,
}: {
  /** The module's name as its analysis has it; the file's where it has none. */
  readonly name: string;
  /** The summary, once the description is read; undefined while it is being read. */
  readonly summary: string | undefined;
  /** The module's code as it loads. */
  readonly code?: ModuleSummaryCode | undefined;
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
      {code.kind === "none" ? null : (
        <div className="tool-panel-popover-action-row">
          {/* help: panel.uefi.open-with-code */}
          <ToolPanelPopoverAction
            title={L("Open with Code")}
            tooltip={L("Opens the module's bytes and its code")}
            disabled={code.kind !== "ready"}
            onClick={() => {
              if (code.kind !== "ready") return;
              onClose();
              code.open();
            }}
          />
          {code.kind === "loading" ? (
            <span
              className="microcode-spinner"
              role="progressbar"
              aria-label={L("Loading the module's code")}
              title={L("Loading the module's code")}
            />
          ) : code.kind === "failed" ? (
            <ToolPanelPopoverProse text={code.message} said={false} />
          ) : null}
        </div>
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
