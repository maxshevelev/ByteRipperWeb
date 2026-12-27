/** The book open, closed with something written in it, and closed with nothing in it. */
export type BookSymbol = "book" | "text.book.closed" | "book.closed";

/**
 * The book of a module's description: 18 pixels drawn one to one, a line 1.3 wide with round ends,
 * as the signs under the navigator are (`NavigatorBarGlyph`).
 *
 * @upstream-differs drawings of this edition's own, where upstream names the system's symbols,
 *   which are licensed for Apple's platforms alone
 */
export function BookGlyph({ symbol }: { readonly symbol: BookSymbol }) {
  return (
    <svg
      viewBox="0 0 18 18"
      width="18"
      height="18"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {symbol === "book" ? (
        <>
          {/* Two pages falling away from the fold, and the lines written on them. */}
          <path d="M9 5C7.6 3.8 5.6 3.2 2.8 3.2A1.3 1.3 0 0 0 1.5 4.5V12.7A1.3 1.3 0 0 0 2.8 14C5.6 14 7.6 14.5 9 15.7C10.4 14.5 12.4 14 15.2 14A1.3 1.3 0 0 0 16.5 12.7V4.5A1.3 1.3 0 0 0 15.2 3.2C12.4 3.2 10.4 3.8 9 5z" />
          <path d="M9 5V15.7" />
          <path
            d="M4.2 6.6C5.1 6.7 5.9 6.9 6.6 7.2M4.2 9.6C5.1 9.7 5.9 9.9 6.6 10.2M13.8 6.6C12.9 6.7 12.1 6.9 11.4 7.2M13.8 9.6C12.9 9.7 12.1 9.9 11.4 10.2"
            strokeWidth="1.1"
          />
        </>
      ) : (
        <>
          {/* The cover from the front, the block of pages under it. */}
          <path d="M3.5 14V4A2.2 2.2 0 0 1 5.7 1.8H13.2A1.3 1.3 0 0 1 14.5 3.1V11.8H5.7A2.2 2.2 0 0 0 5.7 16.2H14.5" />
          <path d="M13.5 11.8V16.2" />
          {symbol === "text.book.closed" ? <path d="M7 5.2H11M7 8H9.5" /> : null}
        </>
      )}
    </svg>
  );
}
