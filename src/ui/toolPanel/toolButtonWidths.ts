/**
 * The widths of the buttons at the right end of a tool panel's top bar (`ToolButtonRow.tsx`): badges
 * with words shrink in proportion, glyphs do not, and when even that is not enough buttons leave
 * from the right end. Pure, so the rule is tested without a browser laying anything out.
 */

/**
 * A badge's frame with a letter or two and the ellipsis: no narrower in a row.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolBadgeButton.swift#ToolBadgeButton.minimumWidth
 */
export const TOOL_BADGE_MINIMUM_WIDTH = 32;

/**
 * A glyph button's width in the row.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.glyphWidth
 * @upstream-differs 22 px where upstream's is 18 pt: the web's glyph buttons of a panel's top bar are
 *   22 px squares (`.uefi-reveal` and the others in app.css)
 */
export const TOOL_GLYPH_WIDTH = 22;

/**
 * A button of the row as the widths see it.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.Item
 */
export interface ToolButtonItem {
  /** @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.Item.natural */
  readonly natural: number;
  /**
   * Equal to `natural` for a button that does not shrink.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.Item.minimum
   */
  readonly minimum: number;
}

/**
 * A button as the row takes it: a glyph keeps its width; a badge, measured at `natural`, may shrink
 * to its minimum.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.item
 */
export function toolButtonItem(badgeWidth: number | undefined): ToolButtonItem {
  if (badgeWidth === undefined) return { natural: TOOL_GLYPH_WIDTH, minimum: TOOL_GLYPH_WIDTH };
  return { natural: badgeWidth, minimum: Math.min(badgeWidth, TOOL_BADGE_MINIMUM_WIDTH) };
}

/**
 * The row's own width with room for every button: their natural widths and the spaces between.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.intrinsicContentSize
 */
export function toolButtonRowWidth(items: readonly ToolButtonItem[], spacing: number): number {
  return (
    items.reduce((sum, item) => sum + item.natural, 0) + spacing * Math.max(0, items.length - 1)
  );
}

/**
 * The widths of the buttons that fit in `width`, from the left; the ones past the end of the answer
 * have no room.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.widths
 */
export function toolButtonWidths(
  given: readonly ToolButtonItem[],
  spacing: number,
  width: number
): number[] {
  // Each item by its place: the same item given twice is two buttons.
  const items = given.map((item) => ({ ...item }));
  const room = () => width - spacing * Math.max(0, items.length - 1);
  // Half a point forgives a bar's fractional width.
  while (items.length > 0 && items.reduce((sum, item) => sum + item.minimum, 0) > room() + 0.5) {
    items.pop();
  }

  // One factor for every button that shrinks; one it would take below its minimum stays there,
  // and the others share what is left.
  const fixed = new Set(items.filter((item) => item.minimum >= item.natural));
  for (;;) {
    const free = items.filter((item) => !fixed.has(item));
    const taken = [...fixed].reduce((sum, item) => sum + item.minimum, 0);
    const natural = free.reduce((sum, item) => sum + item.natural, 0);
    const factor = natural > 0 ? Math.min(1, Math.max(0, room() - taken) / natural) : 1;
    const short = free.filter((item) => item.natural * factor < item.minimum);
    if (short.length > 0) {
      for (const item of short) fixed.add(item);
      continue;
    }
    return items.map((item) => (fixed.has(item) ? item.minimum : item.natural * factor));
  }
}

/** What the row places of one of its buttons: an element it sizes and hides. */
export interface ToolButtonSlot {
  hidden: boolean | "until-found";
  readonly style: { width: string };
}

/**
 * The buttons placed in a row `width` wide: each that fits at its width, against the trailing edge;
 * each without room hidden — out of the layout and out of the keyboard's way — until there is room
 * again.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolButtonRow.swift#ToolButtonRow.layout
 */
export function layOutToolButtons(
  slots: readonly ToolButtonSlot[],
  items: readonly ToolButtonItem[],
  spacing: number,
  width: number
): void {
  const widths = toolButtonWidths(items, spacing, width);
  for (const [index, slot] of slots.entries()) {
    const fits = index < widths.length;
    if (slot.hidden === fits) slot.hidden = !fits;
    slot.style.width = fits ? `${widths[index] ?? 0}px` : "";
  }
}
