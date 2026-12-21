import { useEffect, useMemo, useState } from "react";
import { hexFontStack } from "@/render/hexGrid/fontMetrics";
import { type SettingsState, settingsStore } from "@/state/settingsStore";
import { useStore } from "@/state/useStore";

/**
 * The code's type: the C's, the listing's and the diff's — the monospaced family Settings names
 * for the dump, at the dump's size — the comments' font, and the line all three are drawn at.
 */
export interface CodeFonts {
  /** The code font, as a CSS font. */
  readonly code: string;
  readonly codeSize: number;
  /** The comments' family stack, as CSS writes it. */
  readonly commentFamily: string;
  readonly commentSize: number;
  /** The comments' font, as a CSS font. */
  readonly comment: string;
  /** One line of the code, in pixels. */
  readonly line: number;
  /** A column of the code font. */
  readonly column: number;
}

/** The family the comments are set in when Settings names none: the system's own. */
const SYSTEM_TEXT_STACK = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/**
 * The comments' family: the one Settings names, or the system font when none is named or it is
 * not installed.
 *
 * @upstream ByteRipperApp/Settings/AppearanceSettings.swift#AppearanceSettings.commentFontFamily
 */
export function commentFontStack(family: string): string {
  return family === ""
    ? SYSTEM_TEXT_STACK
    : `"${family.replaceAll('"', "")}", ${SYSTEM_TEXT_STACK}`;
}

/**
 * The comments' size for a code font of `codeSize`: the size Settings counts from the code's, and
 * never under 6.
 *
 * @upstream ByteRipperApp/Settings/AppearanceSettings.swift#AppearanceSettings.commentSizeOffset
 */
export function commentFontSize(codeSize: number, offset: number): number {
  return Math.max(codeSize + offset, 6);
}

/**
 * One line of the code — a row of the listing, a line of the C: the code font's own line times
 * the spacing Settings has for the code. At 13 pixels and the default 1.3 that is 21; the font's
 * line alone is 16, and read cramped beside the listing.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.codeLineHeight
 */
export function codeLineHeight(fontLine: number, spacing: number): number {
  return Math.round(fontLine * spacing);
}

/** A canvas to measure the code's fonts with, made once. */
let measurer: CanvasRenderingContext2D | null | undefined;

function context(): CanvasRenderingContext2D | null {
  if (measurer === undefined) {
    measurer =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  }
  return measurer;
}

/**
 * The font's own line: its ascent and descent, as a text view's layout manager gives a line of it;
 * a guess from its size where nothing can measure.
 */
function fontLine(font: string, size: number): number {
  const canvas = context();
  if (canvas !== null) {
    canvas.font = font;
    const metrics = canvas.measureText("M");
    const tall = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
    if (Number.isFinite(tall) && tall > 0) return Math.ceil(tall);
  }
  return Math.round(size * (16 / 13));
}

/** How wide `text` is in `font`; a guess from its length where nothing can measure. */
export function measureText(text: string, font: string, size: number): number {
  const canvas = context();
  if (canvas === null) return text.length * size * 0.6;
  canvas.font = font;
  return canvas.measureText(text).width;
}

/**
 * The code's fonts for the settings in force.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.codeFont
 * @upstream-differs CSS fonts, measured on a canvas, in place of `NSFont`s
 */
export function codeFontsFor(
  settings: Pick<
    SettingsState,
    "fontFamily" | "fontSize" | "codeLineSpacing" | "commentFontFamily" | "commentSizeOffset"
  >
): CodeFonts {
  const codeSize = settings.fontSize;
  const code = `${codeSize}px ${hexFontStack(settings.fontFamily)}`;
  const commentSize = commentFontSize(codeSize, settings.commentSizeOffset);
  const commentFamily = commentFontStack(settings.commentFontFamily);
  return {
    code,
    codeSize,
    commentFamily,
    commentSize,
    comment: `${commentSize}px ${commentFamily}`,
    line: codeLineHeight(fontLine(code, codeSize), settings.codeLineSpacing),
    column: measureText("M", code, codeSize),
  };
}

/**
 * The code's fonts, drawn again as Settings changes them.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.zoomChanged
 * @upstream-differs a hook over the settings store, in place of the zoom's notification
 */
export function useCodeFonts(): CodeFonts {
  const settings = useStore(settingsStore);
  const { fontFamily, fontSize, codeLineSpacing, commentFontFamily, commentSizeOffset } = settings;
  // A family still loading measures as its fallback: measured again once the page's fonts load.
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (fonts === undefined) return;
    let live = true;
    const again = () => {
      if (live) setLoaded((count) => count + 1);
    };
    void fonts.ready.then(again);
    fonts.addEventListener("loadingdone", again);
    return () => {
      live = false;
      fonts.removeEventListener("loadingdone", again);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again as fonts load
  return useMemo(
    () =>
      codeFontsFor({ fontFamily, fontSize, codeLineSpacing, commentFontFamily, commentSizeOffset }),
    [fontFamily, fontSize, codeLineSpacing, commentFontFamily, commentSizeOffset, loaded]
  );
}
