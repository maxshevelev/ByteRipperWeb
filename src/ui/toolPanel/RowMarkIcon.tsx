import { rowMarkSymbol } from "@/tools/toolRowMarkStyle";
import type { ToolRowMark } from "@/tools/toolRowMarks";

/**
 * One mark's glyph, drawn in the palette entry the catalogue gives it
 * (`Design/ROW_MARKS.md` §3, §4).
 *
 * Every firmware panel draws its marks here, so a row of the UEFI tree and a
 * row of the FIT table wearing the same mark wear the same picture in the same
 * colour — which is the whole point of the marks being a shared vocabulary.
 *
 * The symbol is named by `toolRowMarkStyle`, the same table the legend reads,
 * so a mark and its legend line cannot drift apart. The colour comes from
 * `.tool-row-mark[data-mark]` in the stylesheet, one rule per mark.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark.symbol
 * @upstream-differs inline SVG shaped after the named SF Symbols: SF Symbols do
 * not ship to a browser
 */

/**
 * What an SF Symbol leaves out of a filled shape: the mark is a hole in it, and
 * what stands in the hole is the ground the mark is drawn on. A browser draws
 * the shape and the mark over it instead, so the hole is a colour — `--knockout`,
 * the same name `ToolbarIcons` punches its own marks through with. In the light
 * theme that is the white the mark used to be fixed at; in the dark theme it is
 * the panel, which is the point: a mark whose shape goes light takes its hole
 * with it, or the mark inside it is a white shape on a pale fill.
 *
 * Two objects rather than one, because a path takes either the stroke or the
 * fill and a mark that got both would be painted where it should be cut.
 *
 * They are `style`, not attributes: `stroke="var(--knockout)"` is a
 * presentation attribute, which SVG2 reads as a declaration and an engine that
 * has not caught up simply drops — and a mark that vanishes is worse than a
 * mark in the wrong colour. A declaration in `style` is read everywhere.
 */
const KNOCKOUT_STROKE = { stroke: "var(--knockout)" } as const;
const KNOCKOUT_FILL = { fill: "var(--knockout)" } as const;

/**
 * `size` is in pixels, because every panel here sizes its marks in pixels: the
 * UEFI tree at 13, the FIT table at 12.
 *
 * `label` and `title` are what a reader gets told about the mark: the name a
 * screen reader reads, and the lines the pointer shows. A mark drawn in a row
 * carries both — a mark drawn in the legend carries neither, being explained by
 * the line beside it.
 */
export function RowMarkIcon({
  mark,
  size = 13,
  label,
  title,
}: {
  readonly mark: ToolRowMark;
  readonly size?: number | undefined;
  readonly label?: string | undefined;
  readonly title?: string | undefined;
}) {
  if (rowMarkSymbol(mark) === undefined) return null;
  return (
    <span
      className="tool-row-mark"
      data-mark={mark}
      role="img"
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      title={title}
    >
      <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
        <Glyph mark={mark} />
      </svg>
    </span>
  );
}

/** The shape of one symbol, drawn to fill the 16-point box it is given. */
function Glyph({ mark }: { readonly mark: ToolRowMark }) {
  switch (mark) {
    // `exclamationmark.octagon.fill`.
    case "error":
      return (
        <>
          <path fill="currentColor" d="M5.4 1h5.2L15 5.4v5.2L10.6 15H5.4L1 10.6V5.4z" />
          <path
            d="M8 4.1v5.3"
            fill="none"
            style={KNOCKOUT_STROKE}
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <circle cx="8" cy="12" r="1.05" style={KNOCKOUT_FILL} />
        </>
      );

    // `exclamationmark.circle.fill`.
    case "caution":
      return (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path
            d="M8 3.8v4.9"
            fill="none"
            style={KNOCKOUT_STROKE}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="8" cy="11.7" r="1" style={KNOCKOUT_FILL} />
        </>
      );

    // `checkmark.seal.fill`: the seal, with a tick cut out of it.
    //
    // The outline is SF Symbols' own, measured rather than drawn by eye: the
    // symbol was rendered by AppKit at 900 points, its silhouette walked along
    // 1440 rays from the centre, and that walk folded onto one eighth and
    // averaged. The folding is what makes it a seal — the eight lobes are one
    // measured lobe repeated, where twenty hand-written vertices could only
    // lean.
    //
    // Measured, it is a wave and not a scallop: the radius falls from 7.5 to
    // 6.22 and back as a cosine of eight times the angle, with no corner
    // anywhere on the outline. Sixteen cubics — one shape and its mirror, eight
    // times over — follow it to within 0.7% of the radius, which is four
    // hundredths of a pixel at the 13 the panels draw it at. Arcs meeting in
    // points, which is what stood here, read as a flower and a little square.
    //
    // It reaches 7.5 where the circles reach 7, because cutting eight bays out
    // of a disc costs it more than it costs them: the octagon above takes the
    // same licence at its corners, which are 7.47 out on the diagonals. At 7.5
    // the bays land at 6.22 and the mean reach is 6.9, so the seal reads the
    // same size as the circle beside it, which is what it is judged against.
    //
    // The tick is the hole SF Symbols leaves, measured from the same render, and
    // scaled with the seal: its box spans 0.29 to 0.70 of the seal's width, and
    // the stroke below is what those numbers come to — 1.04 wide, round caps,
    // round join.
    case "newest":
      return (
        <>
          <path
            fill="currentColor"
            d="M15.5 8C15.5 6.82 14.07 6.36 13.76 5.61C13.45 4.87 14.14 3.53 13.3 2.7C12.47 1.86 11.13 2.55 10.39 2.24C9.64 1.93 9.18 0.5 8 0.5C6.82 0.5 6.36 1.93 5.61 2.24C4.87 2.55 3.53 1.86 2.7 2.7C1.86 3.53 2.55 4.87 2.24 5.61C1.93 6.36 0.5 6.82 0.5 8C0.5 9.18 1.93 9.64 2.24 10.39C2.55 11.13 1.86 12.47 2.7 13.3C3.53 14.14 4.87 13.45 5.61 13.76C6.36 14.07 6.82 15.5 8 15.5C9.18 15.5 9.64 14.07 10.39 13.76C11.13 13.45 12.47 14.14 13.3 13.3C14.14 12.47 13.45 11.13 13.76 10.39C14.07 9.64 15.5 9.18 15.5 8z"
          />
          <path
            d="M5.38 8.38 7.23 10.68l3.28-5.07"
            fill="none"
            style={KNOCKOUT_STROKE}
            strokeWidth="1.04"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    // `arrow.down.circle`: a newer revision, there to be brought down into the
    // image.
    case "newerListed":
      return (
        <>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M8 4.2v6.4M5.4 8 8 10.6 10.6 8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    // `questionmark.circle`.
    case "newerMaybe":
      return (
        <>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M6.1 6.3a2 2 0 0 1 3.9.6c0 1.3-2 1.6-2 2.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="8.1" cy="12" r="1" fill="currentColor" />
        </>
      );

    // `zipper.page`: a page whose leading edge is the zip, the teeth the teeth.
    case "compressed":
    case "compressedUndecoded":
      return (
        <>
          <path fill="currentColor" d="M2.6 1.5h10.8v13H2.6z" />
          <path
            d="M5.2 3.4h1.8M5.2 5.6h1.8M5.2 7.8h1.8M5.2 10h1.8M5.2 12.2h1.8"
            fill="none"
            style={KNOCKOUT_STROKE}
            strokeWidth="1.2"
            strokeLinecap="butt"
          />
        </>
      );

    // `lock.shield`: a shield with a keyhole punched through it.
    case "holdsChecks":
      return (
        <>
          <path
            fill="currentColor"
            d="M8 1.2 14 3.4v4.4c0 3.3-2.4 5.9-6 7-3.6-1.1-6-3.7-6-7V3.4z"
          />
          <path
            d="M8 5.3a1.8 1.8 0 0 0-.9 3.3v2.1h1.8V8.6A1.8 1.8 0 0 0 8 5.3"
            style={KNOCKOUT_FILL}
          />
        </>
      );

    // `shield.lefthalf.filled`.
    case "partlyProtected":
      return (
        <>
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
            d="M8 1.2 14 3.4v4.4c0 3.3-2.4 5.9-6 7-3.6-1.1-6-3.7-6-7V3.4z"
          />
          <path fill="currentColor" d="M8 1.2 14 3.4v4.4c0 3.3-2.4 5.9-6 7z" />
        </>
      );

    // `lock`: a shackle over a body, the keyhole punched through it.
    case "encoded":
      return (
        <>
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            d="M5 7.2V5a3 3 0 0 1 6 0v2.2"
          />
          <path fill="currentColor" d="M3.4 7.2h9.2v7.3H3.4z" />
          <path d="M8 9.1a1 1 0 0 0-.5 1.9v1.4h1V11A1 1 0 0 0 8 9.1" style={KNOCKOUT_FILL} />
        </>
      );

    // `lock.open`: the same body, the shackle swung clear of it.
    case "decoded":
      return (
        <>
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            d="M8.6 7.2V4.6a2.9 2.9 0 0 1 5.8 0v1.2"
          />
          <path fill="currentColor" d="M1.6 7.2h9.2v7.3H1.6z" />
          <path d="M6.2 9.1a1 1 0 0 0-.5 1.9v1.4h1V11a1 1 0 0 0-.5-1.9" style={KNOCKOUT_FILL} />
        </>
      );

    // `circle.lefthalf.filled`: the code badge in the legend shows the middle of the three.
    case "codeAnalysis":
      return <CodeSymbolShape symbol="circle.lefthalf.filled" />;

    default:
      return null;
  }
}

/**
 * The shape of a code badge's symbol (`codeBadgeSymbol`): the readiness circle — an outline, its
 * left half filled, or filled — or the curly braces the badge is without it. The three circles
 * differ in what is filled, not only in colour, so the review's grade survives a theme and a
 * reader who does not tell the colours apart.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.CodeReadiness.symbol
 * @upstream-differs inline SVG shaped after the named SF Symbols
 */
function CodeSymbolShape({ symbol }: { readonly symbol: string }) {
  switch (symbol) {
    case "circle":
      return <circle cx="8" cy="8" r="6.1" fill="none" stroke="currentColor" strokeWidth="1.5" />;
    case "circle.lefthalf.filled":
      return (
        <>
          <circle cx="8" cy="8" r="6.1" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path fill="currentColor" d="M8 1.9a6.1 6.1 0 0 0 0 12.2z" />
        </>
      );
    case "circle.fill":
      return <circle cx="8" cy="8" r="6.85" fill="currentColor" />;
    // `ellipsis.curlybraces`: two braces round three dots.
    default:
      return (
        <>
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M4.6 2.2c-1.4 0-2 .6-2 1.8v1.9c0 .9-.5 1.6-1.4 2.1.9.5 1.4 1.2 1.4 2.1V12c0 1.2.6 1.8 2 1.8M11.4 2.2c1.4 0 2 .6 2 1.8v1.9c0 .9.5 1.6 1.4 2.1-.9.5-1.4 1.2-1.4 2.1V12c0 1.2-.6 1.8-2 1.8"
          />
          <circle cx="5.6" cy="8" r="0.9" fill="currentColor" />
          <circle cx="8" cy="8" r="0.9" fill="currentColor" />
          <circle cx="10.4" cy="8" r="0.9" fill="currentColor" />
        </>
      );
  }
}

/**
 * The code badge after a module's name: the readiness circle, or the plain code mark, in the
 * reviewed code's colour (`.tool-row-mark[data-mark="codeAnalysis"]`), a little smaller than the
 * name beside it. Its words are the badge's own, for the pointer and for a screen reader.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.Role.codeBadgeSymbol
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.CodeReadiness.image
 * @upstream-differs a component over the symbol's name, where upstream makes a template image
 */
export function CodeBadgeIcon({
  symbol,
  size = "0.846em",
  label,
}: {
  readonly symbol: string;
  /** 11 pixels at the panels' 13, following their type (`ToolPanelTable.codeBadgePointSize`). */
  readonly size?: number | string | undefined;
  readonly label: string;
}) {
  return (
    <span
      className="tool-row-mark tool-row-code-badge"
      data-mark="codeAnalysis"
      data-symbol={symbol}
      role="img"
      aria-label={label}
      title={label}
    >
      <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
        <CodeSymbolShape symbol={symbol} />
      </svg>
    </span>
  );
}
