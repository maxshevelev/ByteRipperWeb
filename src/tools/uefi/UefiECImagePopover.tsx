import { L } from "@/core/localization/localization";
import type { UEFIECFact } from "@/tools/uefi/uefiECFacts";
import { HelpPopover } from "@/ui/help/HelpPopover";
import { HelpPopoverLayout } from "@/ui/help/HelpPopoverLayout";

/**
 * What an EC image's (i) shows: the image's version as the title — the node's name
 * where it states none — and its facts (`uefiECFacts`) as label and value lines,
 * the label quiet, the value monospaced. Every word is selectable, the title too.
 * The shape is every information popover's (`HelpPopoverLayout`).
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.titleText
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.rows
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.init
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.show
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.close
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIECImagePopover.swift#UEFIECImagePopover.loadView
 * @upstream-differs a React component over the shared `HelpPopover`, rendered by its owner while
 * it is open; and no **Open with Code**: that button opens a module's stored analysis, and the
 * web has no code-analysis service (the owner's decision, 2026-12-10)
 */
// help: panel.uefi.ec-image
export function UefiECImagePopover({
  title,
  rows,
  anchor,
  onClose,
}: {
  readonly title: string;
  readonly rows: readonly UEFIECFact[];
  /** The (i) the reader pressed. */
  readonly anchor: HTMLElement | null;
  readonly onClose: () => void;
}) {
  return (
    <HelpPopover anchor={anchor} label={title} onClose={onClose}>
      <HelpPopoverLayout title={title}>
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
      </HelpPopoverLayout>
    </HelpPopover>
  );
}

/**
 * The (i) after an EC image's name in the tree: a real button, so a click on it is the
 * button's and never the row's; in a link's colour, because it opens something. A tab
 * stop of its own, as the detail's (i)s are, and Return or Space on it presses it
 * rather than reaching the tree's keys.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.showModuleInfo
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onECImageInfo
 * @upstream-differs ToolModuleKit's `ToolPanelModuleInfoButton` with `isECImage` set: the web's
 * row wears it for an EC image only, a module's summary being the code-analysis service's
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
    <button
      type="button"
      className="uefi-info-mark"
      tabIndex={inert ? -1 : 0}
      aria-label={L("EC image facts")}
      title={L("Shows what was read from the EC firmware image")}
      onClick={(event) => {
        // The mark is the image's, not the row's: it chooses nothing.
        event.stopPropagation();
        onOpen(event.currentTarget);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // The tree takes Space for the large view and the arrows for the rows; on the
        // mark, Return and Space press it.
        if (event.key === " " || event.key === "Enter") event.stopPropagation();
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" />
        <path d="M8 7.2v4M8 4.8v.02" />
      </svg>
    </button>
  );
}
