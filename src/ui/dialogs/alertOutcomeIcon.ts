import type { AlertOutcome } from "@/state/workspaceStore";
import type { TintedSymbolName } from "@/ui/theme/TintedSymbol";

/**
 * The icon an alert wears for how its operation ended: a check in a circle in
 * the theme's green for what was done, a filled octagon in its red for what was
 * refused or failed — filled, with the mark a hole in the fill, so it reads on
 * the light theme and the dark alike.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#AlertOutcome.icon
 * @upstream-differs the symbol's name and colour, drawn by `TintedSymbol`, where
 * upstream answers the finished image
 */
export function alertOutcomeIcon(outcome: AlertOutcome): {
  readonly name: TintedSymbolName;
  readonly color: string;
} {
  return outcome === "success"
    ? { name: "checkmark.circle", color: "var(--semantic-good)" }
    : { name: "exclamationmark.octagon.fill", color: "var(--semantic-bad)" };
}

/**
 * How serious a message is: what was done, what only informs, a question whose yes costs
 * something, and what was refused or failed. Every message and every confirmation wears its icon,
 * so the eye knows the weight of a box before it reads it (the owner's request, 2026-12-09).
 */
export type MessageSeverity = AlertOutcome | "info" | "caution";

/**
 * The icon of `severity`: the outcomes' own, a caution triangle in the theme's amber, and an
 * information circle in its accent.
 *
 * @web-only upstream's alerts wear the app's icon unless they report an outcome; here every
 * message says its weight the same way
 */
export function severityIcon(severity: MessageSeverity): {
  readonly name: TintedSymbolName;
  readonly color: string;
} {
  if (severity === "caution")
    return { name: "exclamationmark.triangle.fill", color: "var(--semantic-caution)" };
  if (severity === "info") return { name: "info.circle.fill", color: "var(--accent)" };
  return alertOutcomeIcon(severity);
}
