import type { ReactNode } from "react";
import type { SettingsTab } from "@/ui/settings/SettingsDialog";

/**
 * The picture over a Settings tab's name: drawn on 24 and shown at 32, the line 1.7 pixels
 * wide with round ends, small parts solid.
 *
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.toolbar
 * @upstream-differs drawings of this edition's own, where upstream names the system's symbols,
 *   which are licensed for Apple's platforms alone
 */
export function SettingsTabGlyph({
  tab,
  size = 32,
  strokeWidth = 1.25,
}: {
  readonly tab: SettingsTab;
  readonly size?: number;
  readonly strokeWidth?: number;
}) {
  return (
    <svg
      className="settings-tab-glyph"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {SHAPES[tab]}
    </svg>
  );
}

const dot = (x: number, y: number, r = 1.2) => (
  <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />
);

const SHAPES: Record<SettingsTab, ReactNode> = {
  /** A gear. */
  general: (
    <>
      <path d="M9.76 5.23Q10.32 5 10.35 4.4L10.41 3.12Q10.45 2.22 11.35 2.22L12.65 2.22Q13.55 2.22 13.59 3.12L13.65 4.4Q13.68 5 14.24 5.23L15.21 5.63Q15.76 5.86 16.21 5.46L17.15 4.6Q17.82 3.99 18.46 4.63L19.37 5.54Q20.01 6.18 19.4 6.85L18.54 7.79Q18.14 8.24 18.37 8.79L18.77 9.76Q19 10.32 19.6 10.35L20.88 10.41Q21.78 10.45 21.78 11.35L21.78 12.65Q21.78 13.55 20.88 13.59L19.6 13.65Q19 13.68 18.77 14.24L18.37 15.21Q18.14 15.76 18.54 16.21L19.4 17.15Q20.01 17.82 19.37 18.46L18.46 19.37Q17.82 20.01 17.15 19.4L16.21 18.54Q15.76 18.14 15.21 18.37L14.24 18.77Q13.68 19 13.65 19.6L13.59 20.88Q13.55 21.78 12.65 21.78L11.35 21.78Q10.45 21.78 10.41 20.88L10.35 19.6Q10.32 19 9.76 18.77L8.79 18.37Q8.24 18.14 7.79 18.54L6.85 19.4Q6.18 20.01 5.54 19.37L4.63 18.46Q3.99 17.82 4.6 17.15L5.46 16.21Q5.86 15.76 5.63 15.21L5.23 14.24Q5 13.68 4.4 13.65L3.12 13.59Q2.22 13.55 2.22 12.65L2.22 11.35Q2.22 10.45 3.12 10.41L4.4 10.35Q5 10.32 5.23 9.76L5.63 8.79Q5.86 8.24 5.46 7.79L4.6 6.85Q3.99 6.18 4.63 5.54L5.54 4.63Q6.18 3.99 6.85 4.6L7.79 5.46Q8.24 5.86 8.79 5.63z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  /** A painter's palette. */
  view: (
    <>
      <path d="M12 3C6.8 3 2.75 6.9 2.75 12S6.8 21 12 21C13.6 21 14.3 19.8 13.9 18.4C13.5 16.8 14.4 15.5 16 15.5H18C20 15.5 21.25 14 21.25 12C21.25 6.9 17.2 3 12 3z" />
      {dot(7.2, 13, 1.35)}
      {dot(8.7, 8.4, 1.35)}
      {dot(13.4, 7, 1.35)}
      {dot(17.4, 10.2, 1.35)}
    </>
  ),
  /** A keyboard. */
  shortcuts: (
    <>
      <rect x="2" y="5.5" width="20" height="13" rx="2.5" />
      {[6, 10, 14, 18].map((x) => (
        <g key={x}>
          {dot(x, 9.25, 1)}
          {dot(x, 12.25, 1)}
        </g>
      ))}
      <path d="M8 15.5H16" />
    </>
  ),
  /** One letter in two alphabets: bytes read as text. */
  textDecoding: (
    <>
      <path d="M2.5 18.5 7.25 5.5 12 18.5M4.2 14H10.3" />
      <path d="M21 18.5V9.5H17.4A2.6 2.6 0 0 0 17.4 14.7H21M17.6 14.7 14.8 18.5" />
    </>
  ),
  /** A search worth keeping: a star in the glass. */
  favorites: (
    <>
      <circle cx="10.25" cy="10.25" r="7.5" />
      <path d="M15.8 15.8 21.25 21.25" />
      <path
        d="M10.04 6.55Q10.25 6.1 10.46 6.55L11.38 8.57Q11.48 8.8 11.73 8.83L13.94 9.08Q14.43 9.14 14.07 9.48L12.43 10.98Q12.25 11.15 12.3 11.39L12.74 13.57Q12.84 14.06 12.4 13.81L10.47 12.72Q10.25 12.6 10.03 12.72L8.1 13.81Q7.66 14.06 7.76 13.57L8.2 11.39Q8.25 11.15 8.07 10.98L6.43 9.48Q6.07 9.14 6.56 9.08L8.77 8.83Q9.02 8.8 9.12 8.57z"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),
  /** The plug the toolbar's agent button wears. */
  agent: (
    <>
      <path d="M8.75 2.5V7M15.25 2.5V7" />
      <path d="M5.75 7H18.25V11A6.25 6.25 0 0 1 5.75 11z" />
      <path d="M12 17.25V21.5" />
    </>
  ),
  /** The braces of the code, and what stands between them. */
  codeAnalysis: (
    <>
      <path d="M7.5 4C5.4 4 4.75 5 4.75 6.75V9.25C4.75 10.75 4 11.6 2.5 12C4 12.4 4.75 13.25 4.75 14.75V17.25C4.75 19 5.4 20 7.5 20" />
      <path d="M16.5 4C18.6 4 19.25 5 19.25 6.75V9.25C19.25 10.75 20 11.6 21.5 12C20 12.4 19.25 13.25 19.25 14.75V17.25C19.25 19 18.6 20 16.5 20" />
      {dot(8.5, 12)}
      {dot(12, 12)}
      {dot(15.5, 12)}
    </>
  ),
};
