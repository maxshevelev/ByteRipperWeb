import type { FunctionOrder } from "@/ui/code/codeReaderState";

/**
 * What the Code panel keeps for the next one, in the page's storage where upstream keeps it in
 * the user defaults: the Functions list's width, its order, and the call tree's form.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorWidthKey
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorOrderKey
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onlyOpenWayKey
 * @upstream-differs `localStorage`, as a table's column widths are kept (`columnWidths`)
 */
const WIDTH_KEY = "CodeNavigatorWidth";
const ORDER_KEY = "CodeNavigatorFunctionOrder";
const ONLY_OPEN_WAY_KEY = "CodeNavigatorCallTreeOnlyOpenWay";

/** The list's width when none was kept, and the bounds a drag keeps to. */
export const DEFAULT_NAVIGATOR_WIDTH = 340;
export const NAVIGATOR_WIDTH_RANGE = { lower: 180, upper: 900 } as const;
/** The code keeps at least this much beside the list. */
export const LEAST_CODE_WIDTH = 320;

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const store = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A page without storage keeps the choice for this panel alone.
  }
};

/** A width the list can take: within its bounds, and leaving the code its least. */
export function clampNavigatorWidth(width: number, paneWidth?: number): number {
  const most =
    paneWidth === undefined
      ? NAVIGATOR_WIDTH_RANGE.upper
      : Math.min(NAVIGATOR_WIDTH_RANGE.upper, paneWidth - LEAST_CODE_WIDTH);
  return Math.round(Math.max(NAVIGATOR_WIDTH_RANGE.lower, Math.min(most, width)));
}

export function keptNavigatorWidth(): number {
  const width = Number(stored(WIDTH_KEY));
  return Number.isFinite(width) && width > 0 ? clampNavigatorWidth(width) : DEFAULT_NAVIGATOR_WIDTH;
}

export function keepNavigatorWidth(width: number): void {
  store(WIDTH_KEY, String(width));
}

/** The order the last code panel was read in; by address before any. */
export function keptFunctionOrder(): FunctionOrder {
  const order = stored(ORDER_KEY);
  return order === "calls" || order === "groups" ? order : "address";
}

export function keepFunctionOrder(order: FunctionOrder): void {
  store(ORDER_KEY, order);
}

export function keptOnlyOpenWay(): boolean {
  return stored(ONLY_OPEN_WAY_KEY) === "true";
}

export function keepOnlyOpenWay(only: boolean): void {
  store(ONLY_OPEN_WAY_KEY, String(only));
}
