import type { ReactNode } from "react";
import type { FunctionOrder } from "@/ui/code/codeReaderState";

/** What a button of the bar under the navigator does: an order of the functions, the call tree's
    second form, or New marks counted as seen. */
export type NavigatorBarSign = FunctionOrder | "openWay" | "seen";

/**
 * The signs of the bar under the navigator, one hand for all: 16 pixels drawn one to one, so a line
 * lies on the screen's own rows, the line 1.3 wide with round ends, and the ink inside 1.5 of the
 * edge.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.orderSymbol
 * @upstream-differs drawings of this edition's own, where upstream names the system's symbols,
 *   which are licensed for Apple's platforms alone
 */
export function NavigatorBarGlyph({ sign }: { readonly sign: NavigatorBarSign }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {SHAPES[sign]}
    </svg>
  );
}

/** A function of the call tree. */
const node = (x: number, y: number) => (
  <circle cx={x} cy={y} r="1.75" fill="currentColor" stroke="none" />
);

const SHAPES: Record<NavigatorBarSign, ReactNode> = {
  /** From the first address down. */
  address: (
    <>
      <path d="M3.5 2.5V13.5M1.5 11.5 3.5 13.5 5.5 11.5" />
      <path d="M8.5 3.5H14.5M8.5 8H14.5M8.5 12.5H14.5" />
    </>
  ),
  /** One function and every way down from it. */
  calls: (
    <>
      <path d="M3.5 3V11.5A1.5 1.5 0 0 0 5 13H12.5M3.5 7.5H12.5" />
      {node(3.5, 3)}
      {node(12.5, 7.5)}
      {node(12.5, 13)}
    </>
  ),
  /** One way down, a step at a time. */
  openWay: (
    <>
      <path d="M3.5 3V6.5A1.5 1.5 0 0 0 5 8H8V11.5A1.5 1.5 0 0 0 9.5 13H12.5" />
      {node(3.5, 3)}
      {node(8, 8)}
      {node(12.5, 13)}
    </>
  ),
  /** The folder a group's heading wears. */
  groups: (
    <>
      <path d="M1.5 11.5V4.5A1.5 1.5 0 0 1 3 3H5.6A1.5 1.5 0 0 1 6.7 3.5L7.6 4.5H13A1.5 1.5 0 0 1 14.5 6V11.5A1.5 1.5 0 0 1 13 13H3A1.5 1.5 0 0 1 1.5 11.5z" />
      <path d="M1.5 7.5H14.5" />
    </>
  ),
  /** An open eye. */
  seen: (
    <>
      <path d="M1.5 8C3 5.2 5.3 3.5 8 3.5S13 5.2 14.5 8C13 10.8 10.7 12.5 8 12.5S3 10.8 1.5 8z" />
      <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
    </>
  ),
};
