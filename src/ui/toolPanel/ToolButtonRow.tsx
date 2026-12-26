import { type ReactNode, useLayoutEffect, useRef } from "react";
import {
  layOutToolButtons,
  type ToolButtonItem,
  toolButtonItem,
  toolButtonRowWidth,
} from "@/ui/toolPanel/toolButtonWidths";

/** One button of the row: a badge with a word (`ToolBadge` inside it) or a glyph. */
export interface ToolButtonRowEntry {
  readonly key: string;
  /** A badge with a word shrinks, its word cut with an ellipsis; a glyph keeps its width. */
  readonly badge?: boolean | undefined;
  readonly node: ReactNode;
}

/**
 * The buttons at the right end of a tool panel's top bar: badges with words and glyphs. As the bar
 * narrows the badges shrink in proportion, their words cut with an ellipsis; when even that is not
 * enough, buttons leave from the right end — out of the layout and of the keyboard's order — and
 * come back with the room.
 *
 * A panel puts the row after its title in a flex line and lists the buttons it has a use for now,
 * left to right: a button it has no use for is left out of `entries`, the React form of upstream's
 * `setShown`. The title gives way first, down to a few letters, then the row.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.init
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.setShown
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.wanted
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.setFrameSize
 * @upstream-differs measured and placed after each render and each change of the row's size
 *   (`ResizeObserver`), where AppKit asks the view for its size and lays it out; the row's flex
 *   basis is its width with room for every button, so what it does to its buttons never changes it
 */
export function ToolButtonRow({
  entries,
  spacing,
}: {
  readonly entries: readonly ToolButtonRowEntry[];
  readonly spacing: number;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (row === null) return;
    const lay = () => {
      const slots = [...row.children].filter(
        (child): child is HTMLElement => child instanceof HTMLElement
      );
      // Measured with every button in the layout: a hidden one has no width to read.
      for (const slot of slots) {
        slot.hidden = false;
        slot.style.width = "";
      }
      const items: ToolButtonItem[] = slots.map((slot) => {
        if (slot.dataset.badge === undefined) return toolButtonItem(undefined);
        // The slot is as wide as its word needs, to a fraction of a pixel, and rounded up as
        // upstream's: a slot short by the fraction cuts the word with room to spare.
        return toolButtonItem(Math.ceil(slot.getBoundingClientRect().width));
      });
      row.style.flexBasis = `${toolButtonRowWidth(items, spacing)}px`;
      layOutToolButtons(slots, items, spacing, row.getBoundingClientRect().width);
    };
    lay();
    const watch = new ResizeObserver(lay);
    watch.observe(row);
    return () => watch.disconnect();
  });

  return (
    <div className="tool-button-row" ref={rowRef} style={{ gap: `${spacing}px` }}>
      {entries.map((entry) => (
        <span
          key={entry.key}
          className="tool-button-row-item"
          data-badge={entry.badge === true ? "" : undefined}
        >
          {entry.node}
        </span>
      ))}
    </div>
  );
}
