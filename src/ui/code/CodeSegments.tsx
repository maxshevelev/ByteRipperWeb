import { type CodeSegment, isBold } from "@/ui/code/codeText";

/**
 * The runs of a line, as spans: coloured by kind, a link followed with ⌘ or Ctrl, every run
 * telling a click where in the text it is.
 */
export function Segments({
  segments,
  onPress,
  onMenu,
}: {
  readonly segments: readonly CodeSegment[];
  readonly onPress: (segment: CodeSegment, event: React.MouseEvent) => void;
  readonly onMenu?: ((segment: CodeSegment, event: React.MouseEvent) => void) | undefined;
}) {
  return segments.map((segment) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: a name in code, clicked as in an editor
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard moves through the code by line
    <span
      key={segment.start}
      className="code-token"
      data-kind={segment.kind}
      data-bold={isBold(segment.kind) ? "" : undefined}
      data-link={segment.link === undefined ? undefined : ""}
      data-spaced-comma={segment.spacedComma ? "" : undefined}
      data-marks={segment.marks.length === 0 ? undefined : segment.marks.join(" ")}
      data-at={segment.start}
      onClick={(event) => onPress(segment, event)}
      onContextMenu={onMenu === undefined ? undefined : (event) => onMenu(segment, event)}
    >
      {segment.text}
    </span>
  ));
}
