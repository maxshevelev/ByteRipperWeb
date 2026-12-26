/**
 * A word in a capsule: what a part's codec says its bytes are (`PartCodec.badge`) — in a fragment
 * panel's header, on its pill in the dock, on an annotation's card and in the UEFI panel's search
 * results. One component, because one badge drawn by two pieces of code is two badges that drift
 * apart.
 *
 * A conversion the bytes went through — `LZMA`, `XOR 77` — carries ⇄ before the word;
 * `Read-only`, `Structure` and `Plain` do not. The word is in the text's colour; a pill that is up
 * inks it with its own (`.fragment-pill[data-up] .part-badge`).
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/PartBadgeView.swift#PartBadgeView
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/PartBadgeView.swift#PartBadgeView.text
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/PartBadgeView.swift#PartBadgeView.isTransform
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/PartBadgeView.swift#PartBadgeView.init
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/PartBadgeView.swift#PartBadgeView.placeSymbol
 * @upstream-differs a styled span the theme's tokens colour, where upstream draws its capsule so the
 * fill follows the appearance
 */
export function PartBadge({
  text,
  isTransform = false,
  symbolName,
  title,
  className,
}: {
  readonly text: string;
  readonly isTransform?: boolean | undefined;
  /**
   * A symbol before the word, for a badge that is a kind rather than a conversion — the code glyph
   * on a `Code` badge. Ignored while `isTransform` draws its own ⇄.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/PartBadgeView.swift#PartBadgeView.symbolName
   */
  readonly symbolName?: string | undefined;
  /** What the pointer is told: the codec's sentence. */
  readonly title?: string | undefined;
  readonly className?: string | undefined;
}) {
  return (
    <span
      className={className === undefined ? "part-badge" : `part-badge ${className}`}
      title={title}
    >
      {isTransform ? <TransformGlyph /> : symbolName === CODE_SYMBOL ? <CodeGlyph /> : null}
      {text}
    </span>
  );
}

/** Upstream's `arrow.left.arrow.right`: the bytes went through a conversion. */
function TransformGlyph() {
  return (
    <svg
      className="part-badge-glyph"
      viewBox="0 0 12 12"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M1.5 4h9M8 1.5 10.5 4 8 6.5" />
      <path d="M10.5 8h-9M4 5.5 1.5 8 4 10.5" />
    </svg>
  );
}

/** The SF Symbol a `Code` badge names (`CodeBadge`), drawn by `CodeGlyph`. */
const CODE_SYMBOL = "ellipsis.curlybraces";

/** Upstream's `ellipsis.curlybraces`: the panel reads code. */
function CodeGlyph() {
  return (
    <svg
      className="part-badge-glyph"
      viewBox="0 0 12 12"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3.5 1.5C2.4 1.5 2.2 2.1 2.2 3v1.6c0 .8-.4 1.2-1.2 1.4.8.2 1.2.6 1.2 1.4V9c0 .9.2 1.5 1.3 1.5" />
      <path d="M8.5 1.5c1.1 0 1.3.6 1.3 1.5v1.6c0 .8.4 1.2 1.2 1.4-.8.2-1.2.6-1.2 1.4V9c0 .9-.2 1.5-1.3 1.5" />
      <circle cx="4.4" cy="6" r=".45" fill="currentColor" stroke="none" />
      <circle cx="6" cy="6" r=".45" fill="currentColor" stroke="none" />
      <circle cx="7.6" cy="6" r=".45" fill="currentColor" stroke="none" />
    </svg>
  );
}
