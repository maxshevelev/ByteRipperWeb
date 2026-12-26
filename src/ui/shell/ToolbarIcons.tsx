/**
 * The toolbar's glyphs, drawn here: SF Symbols do not ship to a browser. Each
 * is named for the symbol upstream uses, and drawn in the current colour so a
 * disabled or pressed button colours it.
 *
 * @upstream-differs inline SVG shaped after the named SF Symbols
 */

import { ScopeShapes } from "@/ui/shell/scopeGlyph";

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.4,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/**
 * The mark cut out of a filled glyph, in the ground's colour.
 *
 * An SF Symbol's `.fill` variant draws its mark as a hole in the shape, so what
 * stands in the hole is whatever the glyph sits on. `--knockout` is that
 * ground: white where the light theme's panels are white, and the panel itself
 * in the dark theme, where a white mark over a light-filled shape would not be
 * there at all.
 *
 * A declaration in `style` rather than a `stroke` attribute: a presentation
 * attribute holding a `var()` is SVG2's reading of it, and an engine that has
 * not caught up drops it outright — a mark that vanishes being worse than a
 * mark in the wrong colour.
 */
const knockout = { stroke: "var(--knockout)" } as const;

function Glyph({ children }: { readonly children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {children}
    </svg>
  );
}

/** `wrench.and.screwdriver`, drawn as the wrench the tool panel's header carries. */
export function ToolsGlyph() {
  return (
    <Glyph>
      <path
        fill="currentColor"
        d="M10.5 1.5a4 4 0 0 0-3.8 5.2L1.9 11.5a1.4 1.4 0 0 0 2 2l4.8-4.8a4 4 0 0 0 5.2-3.8l-2.2 2.2-2.1-.6-.6-2.1z"
      />
    </Glyph>
  );
}

/** `dot.scope`, drawn once for this button and the UEFI panel's reveal. */
export function GoToGlyph() {
  return (
    <Glyph>
      <g {...stroke}>
        <ScopeShapes />
      </g>
    </Glyph>
  );
}

/** `magnifyingglass`. */
export function FindGlyph() {
  return (
    <Glyph>
      <circle cx="7" cy="7" r="4.5" {...stroke} />
      <path d="M10.4 10.4 14 14" {...stroke} />
    </Glyph>
  );
}

/** `square.stack.3d.up`. */
export function SegmentsGlyph() {
  return (
    <Glyph>
      <path d="M8 2 14 5 8 8 2 5z" {...stroke} />
      <path d="M2 8.2 8 11.2l6-3" {...stroke} />
      <path d="M2 11.2 8 14.2l6-3" {...stroke} />
    </Glyph>
  );
}

/** `chevron.left`: Back through the navigation history. */
export function ChevronLeftGlyph() {
  return (
    <Glyph>
      <path
        d="M10 3 5 8l5 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Glyph>
  );
}

/** `chevron.right`: Forward through it. */
export function ChevronRightGlyph() {
  return (
    <Glyph>
      <path
        d="M6 3l5 5-5 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Glyph>
  );
}

/** `backward`. */
export function BackwardGlyph() {
  return (
    <Glyph>
      <path fill="currentColor" d="M8 4 3 8l5 4zM14 4 9 8l5 4z" />
    </Glyph>
  );
}

/** `forward`. */
export function ForwardGlyph() {
  return (
    <Glyph>
      <path fill="currentColor" d="M8 4l5 4-5 4zM2 4l5 4-5 4z" />
    </Glyph>
  );
}

/** `checkmark.circle.fill`. */
export function IdenticalGlyph() {
  return (
    <Glyph>
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <path
        d="M4.8 8.2 7 10.4l4.2-4.6"
        fill="none"
        style={knockout}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Glyph>
  );
}

/** `square.split.1x2` when stacking is offered, `square.split.2x1` when side by side is. */
export function PaneLayoutGlyph({ stacked }: { readonly stacked: boolean }) {
  return (
    <Glyph>
      <rect x="2" y="2" width="12" height="12" rx="2" {...stroke} />
      <path d={stacked ? "M2 8h12" : "M8 2v12"} {...stroke} />
    </Glyph>
  );
}

/**
 * `rectangle.righthalf.inset.filled` while the map in front is shown,
 * `sidebar.right` while it is hidden: the icon says the state of the map the
 * click toggles.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.validateToolbarItem
 */
export function MinimapGlyph({ shown }: { readonly shown: boolean }) {
  return (
    <Glyph>
      <rect x="1.5" y="2.5" width="13" height="11" rx="2" {...stroke} />
      {shown ? (
        <rect x="9" y="4.5" width="3.5" height="7" rx="1" fill="currentColor" />
      ) : (
        <path d="M10.5 2.5v11" {...stroke} />
      )}
    </Glyph>
  );
}

/**
 * `questionmark.circle` — the same sign the `?` buttons and the dock's help
 * pill wear, so a reader meets one mark for the help and not three.
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeHelpItem
 */
export function HelpGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="15"
      height="15"
      aria-hidden="true"
      className="help-glyph"
      {...stroke}
    >
      <circle cx="8" cy="8" r="6.2" />
      <path d="M6.1 6.1a1.9 1.9 0 1 1 2.5 1.8c-.5.2-.8.6-.8 1.1v.4" />
      <circle cx="7.8" cy="11.6" r="0.75" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * `powerplug.portrait`, and `powerplug.portrait.fill` while a client is connected: a plug upright,
 * two prongs over its body and the cord below — hollow until something is plugged in.
 *
 * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.symbolName
 * @upstream-differs drawn by hand, as SF Symbols are not here; the toolbar button takes it from the service's connection count
 */
export function AgentGlyph({ connected }: { readonly connected: boolean }) {
  return (
    <Glyph>
      <path d="M5.8 1.6 V4.6 M10.2 1.6 V4.6" {...stroke} />
      <path
        d="M4 4.6 H12 V7.4 A4 4 0 0 1 4 7.4 Z"
        {...stroke}
        fill={connected ? "currentColor" : "none"}
      />
      <path d="M8 11.4 V14.4" {...stroke} />
    </Glyph>
  );
}

/** The cloud the analysis server's glyphs share, its base on the line under it. */
const CLOUD = "M4.5 12.5 A2.5 2.5 0 0 1 4.2 7.52 A4 4 0 0 1 11.8 6.62 A3 3 0 0 1 12 12.5 Z";

/**
 * The analysis server's state: `icloud` while it answers, `exclamationmark.icloud` in heavier
 * lines while its heartbeat is late, `xmark.icloud.fill` once it is lost or refuses the token.
 *
 * @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.symbolName
 * @upstream-differs the three SF Symbols drawn as inline SVG
 */
export function CloudGlyph({
  symbol,
}: {
  readonly symbol: "icloud" | "exclamationmark.icloud" | "xmark.icloud.fill";
}) {
  if (symbol === "xmark.icloud.fill") {
    return (
      <Glyph>
        <path d={CLOUD} fill="currentColor" stroke="currentColor" strokeWidth={1.4} />
        <path
          d="M6.5 8.2 9.5 11.2M9.5 8.2 6.5 11.2"
          fill="none"
          style={knockout}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </Glyph>
    );
  }
  if (symbol === "exclamationmark.icloud") {
    // The warning's lines are heavier: a thin mark on a thin cloud reads as the ordinary one.
    return (
      <Glyph>
        <path d={CLOUD} {...stroke} strokeWidth={2} />
        <path d="M8 7.4 V9.4" {...stroke} strokeWidth={2} />
        <circle cx="8" cy="11" r="0.9" fill="currentColor" />
      </Glyph>
    );
  }
  return (
    <Glyph>
      <path d={CLOUD} {...stroke} />
    </Glyph>
  );
}
