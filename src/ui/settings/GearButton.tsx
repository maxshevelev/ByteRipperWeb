import { SettingsTabGlyph } from "@/ui/settings/SettingsTabGlyph";

/**
 * A small gear beside a tab's `?`: the way to the settings of what the tab shows.
 *
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.settingsButton
 */
export function GearButton({
  label,
  title = label,
  onClick,
}: {
  readonly label: string;
  /** What it opens, where that is more than its name. */
  readonly title?: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="help-button gear-button"
      aria-label={label}
      title={title}
      onClick={onClick}
    >
      <SettingsTabGlyph tab="general" size={17} strokeWidth={1.7} />
    </button>
  );
}
