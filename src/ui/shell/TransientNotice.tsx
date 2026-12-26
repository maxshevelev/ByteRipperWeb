import { L, localized } from "@/core/localization/localization";
import { type Notice, type NoticeGlyph, noticeStore } from "@/state/noticeStore";
import { useStore } from "@/state/useStore";
import { LinkShapes } from "@/ui/pane/linkGlyphs";
import {
  CameraShapes,
  CopyDocumentShapes,
  EraserShapes,
  OpenLockShapes,
} from "@/ui/shell/copyGlyphs";

/**
 * The glyph on a plate that has something to read: the sign over the lines.
 * Larger than an icon beside a label would be, because it is the half of the
 * plate the eye lands on first — it reads as a sign over the words, not as a
 * bullet beside them.
 *
 * @upstream ByteRipperApp/Window/TransientNoticeView.swift#TransientNoticeView.symbolPointSize
 */
const SYMBOL_SIZE = 72;

/**
 * The glyph on a plate that is nothing but the glyph — big enough to read as a
 * sign rather than as an icon beside missing text.
 *
 * @upstream ByteRipperApp/Window/TransientNoticeView.swift#TransientNoticeView.glyphPointSize
 */
const GLYPH_SIZE = 76;

/** What a plate that is only its glyph says to a reader who cannot see it. */
const GLYPH_LABEL: () => Record<NoticeGlyph, string> = localized(() => ({
  wrapForward: L("The search came round the end of the file"),
  wrapBackward: L("The search came round the start of the file"),
  smartSearch: L("Smart Search"),
  addedToFavorites: L("Added to Favorites"),
  copySummary: L("Summary Copied"),
  copyScreenshot: L("Screenshot Copied"),
  cleaned: L("ME Region Cleaned"),
  unlocked: L("Flash Descriptor Unlocked"),
  linkCopied: L("Link Copied"),
  warning: L("Selection too long to search for"),
}));

/**
 * Where the notices are drawn: over the whole window, never in the way.
 *
 * The plate sits centred, a third of the way up from the bottom — out of the
 * way of the bytes being read at the top and of the find bar above them, and
 * still inside the window, so it reads as the app's own answer rather than as
 * a system alert. It is not interactive: a click over it goes to the dump
 * underneath.
 *
 * @upstream ByteRipperApp/Window/TransientNoticeView.swift#TransientNoticePresenter.verticalFraction
 * @upstream ByteRipperApp/Window/TransientNoticeView.swift#TransientNoticePresenter.horizontalInset
 * @upstream-differs placed by CSS; upstream also pushes the plate down when the
 * lower third would hang off a short window's bottom edge, which CSS placement
 * has no constraint to express
 */
export function TransientNotice() {
  const { current, leaving } = useStore(noticeStore);
  return (
    <div className="transient-notice-host">
      {leaving === undefined ? null : <Plate key={leaving.id} notice={leaving} leaving />}
      {current === undefined ? null : <Plate key={current.id} notice={current} leaving={false} />}
    </div>
  );
}

/**
 * One plate: a glyph and its lines, or a glyph alone.
 *
 * A square, with the glyph above the lines and the whole thing centred, so a
 * confirmation and a report are the same object seen twice rather than two
 * things to be learned separately. The side is whatever the content asked for,
 * so the lines are never squeezed into a column narrower than they were written
 * for. The rules are the stylesheet's (`.transient-notice`): the square, the
 * padding that is one number on all four sides, the radius and the gap are
 * upstream's `heightAnchor == widthAnchor`, `inset`, `cornerRadius` and
 * `glyphToTextSpacing`.
 *
 * The plate's grey is the stylesheet's (`--notice-icon`, the palette's
 * `NoticeIcon`), and it tints the glyph and every line alike through
 * `currentColor`: upstream sets the same `NoticeColors.icon` on the symbol and
 * on each label for the same reason — a plate is one object, and a sign louder
 * than its own text would read as two.
 *
 * @upstream ByteRipperApp/Window/TransientNoticeView.swift#TransientNoticeView
 * @upstream ByteRipperApp/Window/TransientNoticeView.swift#TransientNoticeView.cornerRadius
 * @upstream ByteRipperApp/Window/TransientNoticeView.swift#TransientNoticeView.init
 * @upstream ByteRipperApp/Window/TransientNoticeView.swift#TransientNoticeView.hitTest
 * @upstream Packages/AppPalette/Sources/AppPalette/SemanticColors.swift#NoticeColors
 * @upstream Packages/AppPalette/Sources/AppPalette/SemanticColors.swift#NoticeColors.icon
 * @upstream-differs a frosted element with pointer-events: none, rather than an NSVisualEffectView whose hitTest returns nil
 */
function Plate({ notice, leaving }: { readonly notice: Notice; readonly leaving: boolean }) {
  const glyphOnly = notice.lines.length === 0;
  return (
    <div
      className="transient-notice"
      data-leaving={leaving ? "" : undefined}
      role="status"
      aria-label={glyphOnly ? GLYPH_LABEL()[notice.glyph] : notice.lines.join(" ")}
    >
      <Glyph glyph={notice.glyph} size={glyphOnly ? GLYPH_SIZE : SYMBOL_SIZE} />
      {glyphOnly ? null : (
        <div className="transient-notice-lines">
          {notice.lines.map((line, index) => (
            <span
              key={line}
              className={index === 0 ? "transient-notice-heading" : "transient-notice-line"}
            >
              {line}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The plate's glyphs, drawn here: SF Symbols do not ship to a browser.
 *
 * A wrap is an arrow round a capsule whose head says which end the search came
 * round — top right for one that ran off the end, bottom left for one that ran
 * off the start. A Smart Search that found nothing is a wand, and a query saved
 * to Favorites is a star. A refusal is `exclamationmark.triangle`: a warning
 * triangle
 * with the mark in it. A copy wears the sign of the button that made it, drawn
 * from the same shapes the button is, in their own 16-unit box.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/SearchWrapSigns.swift#SearchWrapSigns.forward
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/SearchWrapSigns.swift#SearchWrapSigns.backward
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.useSelectionForFind
 * @upstream-differs inline SVG in place of named system symbols, so there is no fallback to choose
 */
function Glyph({ glyph, size }: { readonly glyph: NoticeGlyph; readonly size: number }) {
  const copy =
    glyph === "copySummary" ||
    glyph === "copyScreenshot" ||
    glyph === "cleaned" ||
    glyph === "unlocked";
  if (glyph === "linkCopied") {
    // The chain the part's link wears, on its own 12-unit box.
    return (
      <svg
        className="transient-notice-glyph"
        width={size}
        height={size}
        viewBox="0 0 12 12"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth={0.85}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <LinkShapes />
      </svg>
    );
  }
  return (
    <svg
      className="transient-notice-glyph"
      width={size}
      height={size}
      viewBox={copy ? "0 0 16 16" : "0 0 24 24"}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      // The same line at the plate's size, whichever box the shapes are in.
      strokeWidth={copy ? 1.1 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {glyph === "copySummary" ? (
        <CopyDocumentShapes />
      ) : glyph === "copyScreenshot" ? (
        <CameraShapes />
      ) : glyph === "cleaned" ? (
        <EraserShapes />
      ) : glyph === "unlocked" ? (
        <OpenLockShapes />
      ) : glyph === "addedToFavorites" ? (
        <path
          d="M12 3.2l2.7 5.5 6 .9-4.35 4.25 1.03 6-5.38-2.83-5.38 2.83 1.03-6L3.3 9.6l6-.9z"
          fill="currentColor"
        />
      ) : glyph === "warning" ? (
        // The symbol is drawn in the plate's own grey, like every other: a
        // refusal is a statement about the operation, not a red alert on it.
        <>
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
        </>
      ) : glyph === "smartSearch" ? (
        <>
          <path d="M4 20 15 9" />
          <path d="m13.5 7.5 3 3" />
          <path d="M18 3v3M16.5 4.5h3" />
          <path d="M20 10v2M19 11h2" />
          <path d="M9 3v2M8 4h2" />
        </>
      ) : (
        <g transform={glyph === "wrapBackward" ? "rotate(180 12 12)" : undefined}>
          <path d="M16.5 5.5H8a5 5 0 0 0-5 5v3a5 5 0 0 0 5 5h8a5 5 0 0 0 5-5v-3a5 5 0 0 0-2-4" />
          <path d="m13.5 2.5 3 3-3 3" />
        </g>
      )}
    </svg>
  );
}
