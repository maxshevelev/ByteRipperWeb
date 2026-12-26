import { useMemo, useRef } from "react";
import {
  CodeDescriptionBlocks,
  DESCRIPTION_PADDING,
  openDescriptionMenu,
} from "@/ui/code/CodeDescriptionBlocks";
import { CodeDescription } from "@/ui/code/codeDescription";

/**
 * A module's description, read where its code is not open: the Markdown is set exactly as the
 * Code panel's Description sets it. With no code beside it, a link into the code is plain text,
 * and there is no close button and no column of sections. It follows the zoom as the panel's does.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader.init
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader.show
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader.clear
 * @upstream-differs every link into the code is plain text, as upstream's own comment has it:
 * there one written as an address is still drawn as a link, which leads nowhere
 */
export function CodeDescriptionReader({
  markdown,
  loaded,
}: {
  /** The description; undefined once `loaded` says the module has none. */
  readonly markdown: string | undefined;
  /** Whether it has been read: until then the view stands empty. */
  readonly loaded: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const description = useMemo(() => {
    const shown = new CodeDescription();
    shown.show(markdown, loaded);
    return shown;
  }, [markdown, loaded]);
  // Set once: the tab draws itself again as the tree moves, the description staying as it is.
  const blocks = useMemo(() => <CodeDescriptionBlocks description={description} />, [description]);
  const placeholder = description.placeholderText;
  return (
    <div className="code-description">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: read-only text with its own menu */}
      <div
        ref={scroller}
        className="code-description-text"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the description is read with the keyboard
        tabIndex={0}
        style={DESCRIPTION_PADDING}
        onContextMenu={(event) => openDescriptionMenu(event, scroller.current)}
      >
        {blocks}
      </div>
      {placeholder === "" ? null : (
        <div className="code-description-placeholder">{placeholder}</div>
      )}
    </div>
  );
}
