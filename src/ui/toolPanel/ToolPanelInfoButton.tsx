/**
 * The (i) a row wears where something stands behind it to open: a CPUID's processors in the
 * FIT table and the microcode form, an EC image's facts in the UEFI tree. A real button, so a
 * click on it is the button's and never the text's or the row's; in a link's colour, because it
 * opens something, and in the selection's text colour on a selected row (the stylesheet's
 * selected-row rule), where the link's blue would be lost. It has no text of its own, so a copy
 * of the words around it leaves it out.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelInfoButton
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelInfoButton.init
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelInfoButton.side
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelInfoButton.color
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelInfoButton.backgroundStyle
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelInfoButton.paint
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelModuleInfo.swift#ToolPanelInfoButton.followZoom
 * @upstream-differs a component; its size and its colours are the stylesheet's
 * (`.tool-panel-info-button`), so nothing is repainted when a row is selected
 */
export function ToolPanelInfoButton({
  name,
  tooltip,
  onOpen,
  inert = false,
}: {
  /** What the button is called, to a screen reader. */
  readonly name: string;
  /** What a pause over it says it does. */
  readonly tooltip: string;
  /** Opens what stands behind the row, off the button. */
  readonly onOpen: (anchor: HTMLElement) => void;
  /** A row fading out: drawn, but no stop for the keyboard. */
  readonly inert?: boolean;
}) {
  return (
    <button
      type="button"
      className="tool-panel-info-button"
      tabIndex={inert ? -1 : 0}
      aria-label={name}
      title={tooltip}
      onClick={(event) => {
        // The mark is what stands behind the row, not the row: it chooses nothing.
        event.stopPropagation();
        onOpen(event.currentTarget);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // A table takes Space for the large view and the arrows for the rows; on the button,
        // Return and Space press it.
        if (event.key === " " || event.key === "Enter") event.stopPropagation();
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" />
        <path d="M8 7.2v4M8 4.8v.02" />
      </svg>
    </button>
  );
}
