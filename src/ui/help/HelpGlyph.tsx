/**
 * The one sign of the help: a question mark in a circle, in the text's colour. Every `?` button, the
 * toolbar's help menu, the help panel's header and its pill in the dock wear it, so a reader meets
 * one mark for the help wherever it stands.
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeHelpItem
 * @upstream-differs a drawing of this edition's own, where upstream names the system's symbol
 */
export function HelpGlyph({
  size = 16,
  className,
}: {
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="8" cy="8" r="6.6" />
      <path d="M6.1 6.35A1.9 1.9 0 1 1 9 7.97C8.35 8.4 8 8.75 8 9.4" />
      <circle cx="8" cy="11.6" r="0.85" fill="currentColor" stroke="none" />
    </svg>
  );
}
