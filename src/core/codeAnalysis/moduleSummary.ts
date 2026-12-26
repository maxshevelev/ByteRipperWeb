import { splitKeepingEmpty, trimWhitespaces } from "@/core/codeAnalysis/swiftStrings";

/** ICU's `\w`, which upstream's patterns mean; JS's own is ASCII only. ICU's `\S` is not Unicode white space. */
const WORD = String.raw`\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\u200C\u200D`;

const LINK = /\[([^\]]*)\]\([^)]*\)/gu;
const STAR_ITALIC = new RegExp(
  String.raw`(?<![${WORD}*])\*(?=\P{White_Space})([^*]+?)(?<=\P{White_Space})\*(?![${WORD}*])`,
  "gu"
);
const UNDERSCORE_ITALIC = new RegExp(
  String.raw`(?<![${WORD}_])_(?=\P{White_Space})([^_]+?)(?<=\P{White_Space})_(?![${WORD}_])`,
  "gu"
);

/**
 * The summary of a module description: the paragraph under its `# <Module>` title and before the
 * first `## ` section (`reference/description.md`, "`# <ModuleName>` and the summary") — what
 * someone reads who reads nothing else. The UEFI tree shows it beside a module's file without
 * opening the code.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleSummary.swift#ModuleSummary
 */
export const ModuleSummary = {
  /**
   * The summary of `description` as plain text: its lines joined, the paragraphs kept apart by a
   * blank line, the inline Markdown taken off (`code`, **bold**, *italic*, ~~struck~~,
   * [text](target) → text). Undefined when the description has no text before its first section.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleSummary.swift#ModuleSummary.of
   */
  of(description: string): string | undefined {
    const paragraphs: string[][] = [[]];
    let seenTitle = false;
    // Swift splits at a `\n` `Character`, which a CRLF's is not: a CRLF text is one line.
    for (const raw of splitKeepingEmpty(description, "\n")) {
      const line = trimWhitespaces(raw);
      if (line.startsWith("## ") || line === "##") break;
      if (line.startsWith("# ") || line === "#") {
        // The title; a second one would be a section the rules do not have, and ends the summary
        // as well.
        if (seenTitle) break;
        seenTitle = true;
        continue;
      }
      if (line === "") {
        if ((paragraphs[paragraphs.length - 1] ?? []).length > 0) paragraphs.push([]);
        continue;
      }
      paragraphs[paragraphs.length - 1]?.push(line);
    }
    const text = paragraphs
      .filter((paragraph) => paragraph.length > 0)
      .map((paragraph) => ModuleSummary.plain(paragraph.join(" ")))
      .join("\n\n");
    return text === "" ? undefined : text;
  },

  /**
   * `text` with its inline Markdown taken off.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleSummary.swift#ModuleSummary.plain
   */
  plain(text: string): string {
    // [text](target) → text
    let result = text.replace(LINK, "$1");
    for (const mark of ["**", "__", "~~"]) result = result.replaceAll(mark, "");
    result = result.replaceAll("`", "");
    // *italic* and _italic_, only around a word, so `a * b` and `Name_With_Underscores` stay as
    // they are.
    result = result.replace(STAR_ITALIC, "$1");
    result = result.replace(UNDERSCORE_ITALIC, "$1");
    return result;
  },
};
