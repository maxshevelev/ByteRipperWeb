import { L, localized } from "@/core/localization/localization";
import { type Notice, type NoticeGlyph, noticeStore } from "@/state/noticeStore";
import { useStore } from "@/state/useStore";
import { SystemSymbol, type SystemSymbolName } from "@/ui/shell/SystemSymbol";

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
      <SystemSymbol
        className="transient-notice-glyph"
        name={NOTICE_SYMBOLS[notice.glyph]}
        pointSize={glyphOnly ? GLYPH_SIZE : SYMBOL_SIZE}
      />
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
 * The system symbol of each sign: what upstream passes as a plate's `symbol:`.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.copySummaryGlyph
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.copyScreenshotGlyph
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.cleanGlyph
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.unlockGlyph
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/SearchWrapSigns.swift#SearchWrapSigns.forward
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/SearchWrapSigns.swift#SearchWrapSigns.backward
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.useSelectionForFind
 * @upstream-differs drawn (`SystemSymbol`), so there is no fallback to choose
 */
export const NOTICE_SYMBOLS: Record<NoticeGlyph, SystemSymbolName> = {
  wrapForward: "arrow.trianglehead.topright.capsulepath.clockwise",
  wrapBackward: "arrow.trianglehead.bottomleft.capsulepath.clockwise",
  smartSearch: "wand.and.sparkles",
  addedToFavorites: "star.fill",
  copySummary: "doc.on.doc",
  copyScreenshot: "camera",
  cleaned: "eraser",
  unlocked: "lock.open",
  linkCopied: "link",
  warning: "exclamationmark.triangle",
};
