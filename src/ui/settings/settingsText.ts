import { L } from "@/core/localization/localization";
import { CODE_LINE_SPACING_RANGE, ROW_HEIGHT_SCALE_RANGE } from "@/state/settingsStore";

/**
 * The words the Settings tabs put beside their controls, kept out of the
 * components so they can be checked without a DOM.
 */

/**
 * The row-height factor as the slider's label reads it: `0.8×`, `0.65×`, `1×`.
 *
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.formatScale
 */
export function formatScale(scale: number): string {
  return `${Number(scale.toPrecision(2))}×`;
}

/** @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.formatFontSize */
export function formatFontSize(size: number): string {
  return `${Math.trunc(size)} pt`;
}

/**
 * The slider's value on the 0.05 grid and inside its range, so the stored
 * value is exactly a tick.
 *
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.scaleChanged
 */
export function snapRowHeightScale(value: number): number {
  const snapped = Math.round(value / 0.05) * 0.05;
  return Math.min(ROW_HEIGHT_SCALE_RANGE.upper, Math.max(ROW_HEIGHT_SCALE_RANGE.lower, snapped));
}

/**
 * The code's line spacing as the slider's label reads it: "1.3×", "1.25×" — two decimals where the
 * step needs them, one where not.
 *
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.formatSpacing
 */
export function formatSpacing(spacing: number): string {
  let text = spacing.toFixed(2);
  while (text.endsWith("0")) text = text.slice(0, -1);
  if (text.endsWith(".")) text += "0";
  return `${text}×`;
}

/**
 * The slider's spacing on the 0.05 grid and inside its range.
 *
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.codeSpacingChanged
 */
export function snapCodeLineSpacing(value: number): number {
  const snapped = Math.round(value / 0.05) * 0.05;
  return Math.min(
    CODE_LINE_SPACING_RANGE.upper,
    Math.max(CODE_LINE_SPACING_RANGE.lower, Number(snapped.toFixed(2)))
  );
}

/**
 * "−1 pt from the code" against the code's size; "same size as the code" at 0.
 *
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.formatSizeOffset
 */
export function formatSizeOffset(offset: number): string {
  if (offset === 0) return L("same size as the code");
  const number = offset < 0 ? `−${-offset}` : `+${offset}`;
  return L("%1$@ pt from the code", number);
}

/**
 * `256 bytes (16 rows)`: the byte count is what the grouping measures, the row
 * count is how it reads on screen.
 *
 * @upstream ByteRipperApp/Settings/ComparisonSettings.swift#ComparisonSettingsViewController.title
 */
export function groupingGapTitle(gap: number): string {
  switch (gap) {
    case 16:
      return L("16 bytes (1 row)");
    case 32:
      return L("32 bytes (2 rows)");
    case 64:
      return L("64 bytes (4 rows)");
    case 256:
      return L("256 bytes (16 rows)");
    default:
      return L("%1$@ bytes (%2$@ rows)", gap, Math.floor(gap / 16));
  }
}

/**
 * What is wrong with a placeholder as typed, or nothing when it is one
 * character.
 *
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.controlTextDidChange
 * @upstream-differs a character is a code point here, where Swift counts grapheme clusters
 */
export function placeholderProblem(text: string): string | undefined {
  const count = [...text].length;
  if (count === 0) return L("Enter a character");
  if (count > 1) return L("Exactly one character");
  return undefined;
}

/**
 * "256 MB", "1 GB": a memory bound of Settings ▸ Agent, in the units a computer's own memory is told
 * in.
 *
 * @upstream ByteRipperApp/Settings/AgentSettings.swift#AgentSettingsViewController.memoryTitle
 * @upstream-differs worded by the catalogue rather than `ByteCountFormatter`, which a page has not
 */
export function memoryTitle(mib: number): string {
  return mib >= 1024 && mib % 1024 === 0 ? L("%1$@ GB", mib / 1024) : L("%1$@ MB", mib);
}
