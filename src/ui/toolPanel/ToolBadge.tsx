/**
 * The face of a panel's button that is a word in a rounded frame, for what no symbol says and the
 * technician knows by name: the UEFI tree's `Lenovo DMI`, `ASUS DMI` (`dmiButtonTitle`), the ME
 * Analyzer's `Clear ME`. Drawn in the text's colour, so the frame and the word follow the theme,
 * and fainter in a button that cannot be pressed.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolBadgeButton.swift#ToolBadgeButton
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolBadgeButton.swift#ToolBadgeButton.init
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolBadgeButton.swift#ToolBadgeButton.draw
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolBadgeButton.swift#ToolBadgeButton.title
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolBadgeButton.swift#ToolBadgeButton.isEnabled
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolBadgeButton.swift#ToolBadgeButton.ink
 * @upstream-differs the face alone, for a button and for a menu's button alike; a CSS border and
 * padding (`.tool-badge`) where AppKit measures and strokes the frame itself
 */
export function ToolBadge({ title }: { readonly title: string }) {
  return (
    <span className="tool-badge" aria-hidden="true">
      {title}
    </span>
  );
}
