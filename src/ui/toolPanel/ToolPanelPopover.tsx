/**
 * The one layout of an information popover: one that says what something is — a CPUID's
 * processors in the FIT table, what was read from an EC image in the UEFI tree. A help
 * popover answers another question (what a term or a setting means) and keeps its own shape
 * (`HelpPopoverLayout`).
 *
 * Every size is in `em` of the panels' type (`--hex-font-size`), so the popover follows the
 * panels' size as upstream's follows the Zoom; the stylesheet holds them once
 * (`.tool-panel-popover`), and a popover asks for its parts rather than spelling sizes.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.size
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.width
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.margin
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.spacing
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.inner
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.titleFont
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.proseFont
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.headerFont
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.noteFont
 * @upstream-differs the sizes are rules of app.css in `em` of the panels' type, where upstream
 * works out points from the zoom when the popover is made
 */

import type { KeyboardEvent, ReactNode } from "react";
import { HelpPopover } from "@/ui/help/HelpPopover";

/**
 * An information popover off `anchor`: `title` over the parts, in a column inside the margins,
 * beside the button — a row's (i) — so the rows under it stay in sight. Transient as the help
 * popovers are (`HelpPopover`): a press outside, Escape or the button again closes it.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.show
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.content
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.stack
 * @upstream-differs a component over the shared popover shell, rendered by its owner while it is
 * open; the margins are the box's padding, which the browser keeps round wrapping text
 */
export function ToolPanelPopover({
  anchor,
  title,
  titleMark,
  onClose,
  keepsOn,
  children,
}: {
  /** The (i) the reader pressed. */
  readonly anchor: HTMLElement | null;
  /** A press outside that leaves it open (`HelpPopover.keepsOn`). */
  readonly keepsOn?: ((event: Event) => boolean) | undefined;
  /** What the popover is about: one line, bold, and selectable, as every word in it is. */
  readonly title: string;
  /** A mark before the title, in one line with it: a called function's review mark. */
  readonly titleMark?: ReactNode;
  readonly onClose: () => void;
  /** The parts under the title, top to bottom. */
  readonly children: ReactNode;
}) {
  return (
    <HelpPopover
      anchor={anchor}
      label={title}
      onClose={onClose}
      edge="beside"
      keepsOn={keepsOn}
      onKey={pressDefault}
    >
      <div className="tool-panel-popover">
        {titleMark === undefined ? (
          <ToolPanelPopoverTitle text={title} />
        ) : (
          <div className="tool-panel-popover-title-row">
            {titleMark}
            <ToolPanelPopoverTitle text={title} />
          </div>
        )}
        {children}
      </div>
    </HelpPopover>
  );
}

/**
 * The one action the popover leads to: a regular button, and the default one — the popover is for
 * it, so Return does it, wherever the focus is in the popover, and it wears the accent colour.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.action
 */
export function ToolPanelPopoverAction({
  title,
  tooltip,
  disabled = false,
  onClick,
}: {
  readonly title: string;
  readonly tooltip?: string | undefined;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="tool-panel-popover-action"
      data-default=""
      title={tooltip}
      aria-label={tooltip === undefined ? undefined : title}
      disabled={disabled}
      onClick={onClick}
    >
      {title}
    </button>
  );
}

/**
 * Return anywhere in a popover presses its default action, as a sheet's default button answers
 * Return: the key reaches the button the popover is for, unless the focus is on another control
 * that answers Return itself.
 */
export function pressDefault(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "Enter" || event.defaultPrevented) return;
  const target = event.target as HTMLElement;
  if (target.closest("button, a, input, textarea, select") !== null) return;
  const action = event.currentTarget.querySelector<HTMLButtonElement>(
    ".tool-panel-popover-action[data-default]:not(:disabled)"
  );
  if (action === null) return;
  event.preventDefault();
  action.click();
}

/**
 * The title: bold, at 1.2 times the words, cut where it is longer than the popover is wide.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.title
 * @upstream-differs cut at its end, where upstream cuts it in the middle: a browser has no
 * middle truncation
 */
function ToolPanelPopoverTitle({ text }: { readonly text: string }) {
  return <h4 className="tool-panel-popover-title">{text}</h4>;
}

/**
 * Prose, wrapped to the popover's width, keeping its line breaks; in the secondary colour where
 * it says that there is nothing to say yet, or is a note beside the main words (`said` false).
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.prose
 */
export function ToolPanelPopoverProse({
  text,
  said = true,
}: {
  readonly text: string;
  readonly said?: boolean;
}) {
  return (
    <p className="tool-panel-popover-prose" data-quiet={said ? undefined : ""}>
      {text}
    </p>
  );
}

/**
 * A part as tall as it is up to the tallest prose a popover shows, past which it scrolls inside
 * the popover: a long list or a long text keeps the popover on the screen.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.scrolling
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.tallestProse
 * @upstream-differs always a box with a cap, which scrolls only past it, where upstream measures
 * the part and wraps it in a scroll view only when it is taller
 */
export function ToolPanelPopoverScrolling({ children }: { readonly children: ReactNode }) {
  return <div className="tool-panel-popover-scrolling">{children}</div>;
}
