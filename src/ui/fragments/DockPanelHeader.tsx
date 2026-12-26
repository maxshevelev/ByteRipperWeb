import { type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { L } from "@/core/localization/localization";
import { ownWindowKind } from "@/platform/desktop/desktopWindows";
import { foldParts } from "@/state/workspaceStore";
import { PaneHeaderHostContext } from "@/ui/pane/paneHeaderHost";
import { CloseButton } from "@/ui/shell/CloseButton";
import { ChevronShapes } from "@/ui/shell/chevronGlyph";
import { titleWhenCut } from "@/ui/shell/titleWhenCut";

/**
 * The chrome every panel of the fragment dock wears, whatever it holds — a part of a dump, the
 * help book, the Agent window (`CLAUDE.md`: every additional window opens as a panel in the dock).
 *
 * One header across the top of the panel, in the strip the panel keeps for it, so the panel is
 * pulled down by it as by a part's (`FragmentPanel`, `PULL_HANDLES`), and at its trailing edge the
 * same two marks: **⌄** folds the panel into its pill, **✕** closes it.
 */

/**
 * The header's trailing marks: the fold and the close, pushed to the trailing edge.
 *
 * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.collapseButton
 * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.collapseTapped
 * @web-only one pair for every kind of panel; upstream's help and Agent are windows with a title bar
 */
export function DockPanelControls({
  closeLabel,
  onClose,
  onCollapse,
  onOpenInTab,
  accessory,
}: {
  /** What the ✕ closes, for the tooltip and a screen reader. */
  readonly closeLabel: string;
  /** Closes the panel; a panel that folds and never closes — the Annotations — has none. */
  readonly onClose: (() => void) | undefined;
  /** Folds the panel into its pill. A pane of the workspace has none, and passes nothing. */
  readonly onCollapse?: (() => void) | undefined;
  /**
   * The pill's Open in New Tab, on the panel that is up. Only a part's panel, and only where a
   * tab can be made beside this one, passes it.
   *
   * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.onOpenInTab
   */
  readonly onOpenInTab?: (() => void) | undefined;
  /**
   * What stands before the panel's own buttons — a code screen's help — or nothing.
   *
   * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.headerAccessory
   * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.headerAccessoryGap
   * @upstream-differs the header's own gap stands between it and the buttons, where upstream sets
   * one of eight points only while there is something there
   */
  readonly accessory?: ReactNode;
}) {
  return (
    <>
      {/* The chrome's marks sit at the trailing edge; what the header says stays at the
          leading one. */}
      <span className="pane-header-gap" aria-hidden="true" />
      {accessory === undefined || accessory === null ? null : (
        <span className="pane-header-accessory">{accessory}</span>
      )}
      {onOpenInTab === undefined ? null : (
        /*
         * A window whose top third is filled: the panel goes on as a tab of its own.
         * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.tabButton
         * @upstream ByteRipperApp/Pane/FilePaneView.swift#FilePaneView.tabTapped
         */
        // help: shell.fragment-dock
        <button
          type="button"
          className="pane-collapse pane-open-tab"
          title={L("Open this panel in a tab of its own")}
          aria-label={L("Open in New Tab")}
          onClick={onOpenInTab}
        >
          <svg viewBox="0 0 14 12" width="14" height="12" aria-hidden="true">
            <rect
              x="0.75"
              y="0.75"
              width="12.5"
              height="10.5"
              rx="2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
            />
            <path d="M2.75 2.75h8.5v1.6h-8.5z" fill="currentColor" />
          </svg>
        </button>
      )}
      {onCollapse === undefined ? null : (
        /*
         * Upstream's own note on this button says why it is here rather than only on the
         * gesture: "a gesture is not discoverable and, in the web edition, not there at all".
         */
        <button
          type="button"
          className="pane-collapse"
          title={L("Collapse into the dock")}
          aria-label={L("Collapse panel")}
          onClick={onCollapse}
        >
          {/* Drawn, not typed: a "⌄" character sits wherever the platform's font puts it. */}
          <svg
            viewBox="0 0 8 5"
            width="9"
            height="6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <ChevronShapes />
          </svg>
        </button>
      )}
      {onClose === undefined ? null : <CloseButton label={closeLabel} onClick={onClose} />}
    </>
  );
}

/**
 * The header of a dock panel that is not a pane: its glyph — the one its pill wears — its name,
 * what it puts between them and the marks, and the marks. Laid in the panel's header strip, where
 * a part's pane puts its own bar, so the two are one row of one height in one place.
 *
 * @web-only upstream's help and Agent are windows; here they are panels of the dock, and wear a
 * part's header
 */
export function DockPanelHeader({
  glyph,
  title,
  titleHint,
  children,
  closeLabel,
  onClose,
}: {
  /** The pill's glyph, so the panel and the pill it rose from are recognisably one thing. */
  readonly glyph: ReactNode;
  readonly title: string;
  /** The title whole, under the pointer, where it is cut short. */
  readonly titleHint?: string | undefined;
  /** The panel's own controls, between the name and the marks. */
  readonly children?: ReactNode;
  readonly closeLabel: string;
  readonly onClose: (() => void) | undefined;
}) {
  const host = useContext(PaneHeaderHostContext);
  const header = (
    <header className="pane-header dock-panel-header">
      <span className="dock-panel-glyph">{glyph}</span>
      <h2
        className="pane-name dock-panel-title"
        // A hint that says more than the title (a part's origin) always; the title itself only
        // where it is cut short.
        {...(titleHint !== undefined && titleHint !== title
          ? { title: titleHint }
          : typeof title === "string"
            ? { ref: titleWhenCut(titleHint ?? title) }
            : {})}
      >
        {title}
      </h2>
      {children}
      {/* In a window of its own the window's title bar closes it, and there is no dock to fold
          into (`Design/DESKTOP_WINDOWS.md`, D7). */}
      {ownWindowKind() === undefined ? (
        <DockPanelControls closeLabel={closeLabel} onClose={onClose} onCollapse={foldParts} />
      ) : null}
    </header>
  );
  // Outside a panel — a test, or a page that renders it on its own — it stands where it is.
  if (host === undefined) return header;
  return host.element === null ? null : createPortal(header, host.element);
}

/**
 * A question mark in a circle: the sign the `?` buttons wear, so the pill the book waits in, and
 * the panel's header, are recognisably the same thing they open.
 */
export function HelpGlyph({ className }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" />
      <path d="M6.1 6.1a1.9 1.9 0 1 1 2.5 1.8c-.5.2-.8.6-.8 1.1v.4" />
      <circle cx="7.8" cy="11.6" r="0.75" />
    </svg>
  );
}
