import { useLayoutEffect, useMemo, useRef } from "react";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import {
  CodeDescriptionBlocks,
  DESCRIPTION_PADDING,
  openDescriptionMenu,
} from "@/ui/code/CodeDescriptionBlocks";
import { CodeDescription, sectionAt, topInScroller } from "@/ui/code/codeDescription";
import { useDescriptionLanguage, useDescriptionWords } from "@/ui/toolPanel/descriptionLanguage";

/**
 * A module's description, read where its code is not open: the Markdown is set exactly as the
 * Code panel's Description sets it. With no code beside it, a link into the code is plain text,
 * and there is no close button and no column of sections. It follows the zoom as the panel's does.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader.init
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader.show
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader.clear
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionReader.swift#CodeDescriptionReader.refresh
 * @upstream-differs every link into the code is plain text, as upstream's own comment has it:
 * there one written as an address is still drawn as a link, which leads nowhere
 */
export function CodeDescriptionReader({
  texts,
  loaded,
}: {
  /** The description with its translations; undefined once `loaded` says the module has none. */
  readonly texts: DescriptionTexts | undefined;
  /** Whether it has been read: until then the view stands empty. */
  readonly loaded: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const wanted = useDescriptionLanguage();
  const words = useDescriptionWords();
  const language = texts === undefined ? undefined : DescriptionTexts.language(texts, wanted);
  // Drawn again only for other words: the texts are read again with the same ones in them.
  const held = useRef<{ texts: DescriptionTexts | undefined; loaded: boolean }>({ texts, loaded });
  const now = held.current;
  if (
    now.loaded !== loaded ||
    (now.texts !== texts &&
      (now.texts === undefined || texts === undefined || !DescriptionTexts.equal(now.texts, texts)))
  ) {
    held.current = { texts, loaded };
  }
  const shownTexts = held.current;
  // biome-ignore lint/correctness/useExhaustiveDependencies: set again in another language
  const description = useMemo(() => {
    const shown = new CodeDescription();
    shown.show(shownTexts.texts, shownTexts.loaded);
    return shown;
  }, [shownTexts, language, words]);
  // In another language the text stands at the section that was being read.
  const reading = useRef<{
    language: string | undefined;
    sections: number;
    at: number | undefined;
  }>({ language, sections: 0, at: undefined });
  const headingTops = (): number[] => {
    const element = scroller.current;
    if (element === null) return [];
    return description.sections.map((_, index) => {
      const heading = element.querySelector<HTMLElement>(
        `[data-section="${index}"] > .code-description-content`
      );
      return heading === null ? Number.POSITIVE_INFINITY : topInScroller(heading, element);
    });
  };
  const size = () => {
    const element = scroller.current;
    return element === null ? 13 : Number.parseFloat(getComputedStyle(element).fontSize) || 13;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: on another text
  useLayoutEffect(() => {
    const element = scroller.current;
    const before = reading.current;
    const count = description.sections.length;
    if (element !== null && before.language !== language) {
      const top =
        before.at === undefined || before.sections !== count ? undefined : headingTops()[before.at];
      element.scrollTop = top === undefined ? 0 : Math.max(0, top - size());
    }
    reading.current = {
      language,
      sections: count,
      at: before.sections === count ? before.at : undefined,
    };
  }, [description]);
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
        onScroll={(event) => {
          reading.current.at = sectionAt(headingTops(), event.currentTarget.scrollTop + size() * 2);
        }}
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
