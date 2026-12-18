/**
 * The book as it comes off the content files: what a language that has not
 * finished translating falls back to, what a page nobody wrote does, and what a
 * reader's search matches.
 *
 * Ported from `HelpContentTests.swift`'s machinery half — the half that reads a
 * book rather than judging the shipped content. The content's own tests arrive
 * with the content (`Design/GAPS.md` G63).
 */

import { describe, expect, it } from "vitest";
import {
  glossaryName,
  helpDestinationExists,
  helpIsEmpty,
  helpTerm,
  helpTermsIn,
  helpTopic,
  helpTopics,
  resultTitle,
  searchHelp,
  UNAVAILABLE_HELP,
} from "@/core/help/helpBook";
import {
  ALL_HELP_TOPICS,
  HELP_SECTIONS,
  HELP_TOPIC_EDITIONS,
  type HelpContentsShape,
  helpSectionsIn,
} from "@/core/help/helpContents";
import { TOPIC, termId, topicId } from "@/core/help/helpIds";
import { spellHelpKey } from "@/core/help/helpKeys";
import { type HelpContentReader, loadHelpBook } from "@/core/help/helpLoader";
import { helpPlainText } from "@/core/help/helpMarkup";

/** A book of a few files, the way a test would write one. */
const reader = (files: Readonly<Record<string, string>>): HelpContentReader => {
  return async (language, path) => files[`${language}/${path}`];
};

/** The pages the browser's book reads, which is what a load with no edition named holds. */
const BROWSER_TOPICS = helpSectionsIn("browser").flatMap((section) => section.topics);

/** Every page the contents names, so a load has no holes to report. */
const everyPage = (language: string, body = "The body."): Record<string, string> =>
  Object.fromEntries(
    ALL_HELP_TOPICS.map((id) => [
      `${language}/Topics/${id}.md`,
      `# ${id}\n\n> A summary.\n\n${body}`,
    ])
  );

describe("loading the book", () => {
  it("reads the pages the contents names, in its order", async () => {
    const book = await loadHelpBook("en", reader(everyPage("en")));
    expect(book.missing).toEqual([]);
    expect(helpTopics(book).map((topic) => topic.id)).toEqual(BROWSER_TOPICS);
    expect(helpTopic(book, TOPIC.overview)?.summary).toBe("A summary.");
  });

  /**
   * A language the book has not been written in yet falls back to English
   * rather than failing: the interface may be translated before the help is,
   * and an English page beats no page.
   */
  // @upstream Packages/HelpBook/Tests/HelpBookTests/HelpMarkupTests.swift#HelpFileFormatTests.testALanguageTheBookLacksFallsBackToEnglish
  it("falls back to English for a language it has nothing of", async () => {
    const book = await loadHelpBook("ja", reader({ ...everyPage("en"), "en/Sections.md": "" }));
    expect(book.language).toBe("en");
    expect(helpIsEmpty(book)).toBe(false);
  });

  /** The fallback is file by file, so a half-translated book is readable. */
  it("takes each file from the reader's language, or English for the rest", async () => {
    const book = await loadHelpBook(
      "de",
      reader({
        ...everyPage("en"),
        "de/Sections.md": "@section getting-started\n@name Erste Schritte",
        [`de/Topics/${TOPIC.overview}.md`]: "# Überblick\n\n> Eine Zeile.\n\nDer Text.",
      })
    );
    expect(book.language).toBe("de");
    expect(book.sections[0]?.name).toBe("Erste Schritte");
    expect(helpTopic(book, TOPIC.overview)?.title).toBe("Überblick");
    // Not yet translated, and so still readable.
    expect(helpTopic(book, TOPIC.saving)?.title).toBe(TOPIC.saving);
  });

  /**
   * A page the contents names and nobody wrote is reported and left out — the
   * reader keeps the other thirty-nine.
   */
  it("reports a page nobody wrote rather than losing the book", async () => {
    const files = everyPage("en");
    delete files[`en/Topics/${TOPIC.minimap}.md`];
    const book = await loadHelpBook("en", reader(files));
    expect(book.missing).toEqual([TOPIC.minimap]);
    expect(helpTopic(book, TOPIC.minimap)).toBeUndefined();
    expect(helpTopics(book).length).toBe(BROWSER_TOPICS.length - 1);
  });

  it("names a section by its id when nobody named it", async () => {
    const book = await loadHelpBook("en", reader(everyPage("en")));
    expect(book.sections[0]?.name).toBe("getting-started");
  });

  it("keeps each glossary in the order its file listed it", async () => {
    const book = await loadHelpBook(
      "en",
      reader({
        ...everyPage("en"),
        "en/Sections.md": "@section glossary-me\n@name ME words",
        "en/Terms/me.md": "@term svn\n@name SVN\n@short A version.\n\n@term fpt\n@name $FPT",
      })
    );
    expect(helpTermsIn(book, "me").map((term) => term.id)).toEqual([termId("svn"), termId("fpt")]);
    expect(glossaryName(book, "me")).toBe("ME words");
    // A glossary nobody named reads as its key, visibly rather than blankly.
    expect(glossaryName(book, "uefi")).toBe("uefi");
  });

  it("knows whether a link has anywhere to go", async () => {
    const book = await loadHelpBook(
      "en",
      reader({ ...everyPage("en"), "en/Terms/general.md": "@term dump\n@name Dump" })
    );
    expect(helpDestinationExists(book, { kind: "topic", id: TOPIC.saving })).toBe(true);
    expect(helpDestinationExists(book, { kind: "term", id: termId("dump") })).toBe(true);
    expect(helpDestinationExists(book, { kind: "term", id: termId("nothing") })).toBe(false);
    expect(helpDestinationExists(book, { kind: "topic", id: topicId("nothing") })).toBe(false);
  });

  it("is empty when there is nothing to read", async () => {
    expect(helpIsEmpty(UNAVAILABLE_HELP)).toBe(true);
    const book = await loadHelpBook("en", async () => undefined);
    expect(book.missing.length).toBe(BROWSER_TOPICS.length);
    expect(helpIsEmpty(book)).toBe(true);
  });
});

/**
 * The web's book is read in two applications, so a load is built for one of
 * them: each `[[edition:…]]` phrase keeps the half the edition is, and a
 * `[[key:…]]` chord stays a chord for the reader's keyboard to spell. The
 * upstream book has neither form, so this is the web's own test.
 */
describe("the edition a load is built for", () => {
  const files = () => ({
    ...everyPage("en"),
    [`en/Topics/${TOPIC.saving}.md`]: [
      "# [[edition:Saving a download||Saving a file in place]]",
      "",
      "> [[edition:the download||the file in place]] stays on the machine.",
      "",
      "Save with [[key:save]].",
    ].join("\n"),
    "en/Terms/general.md":
      "@term dump\n@name [[edition:a download of the chip||the chip's file in place]]",
  });

  it("keeps the half the edition is, in titles, summaries, bodies and terms", async () => {
    for (const edition of ["browser", "desktop"] as const) {
      const book = await loadHelpBook("en", reader(files()), edition);
      const topic = helpTopic(book, TOPIC.saving);
      expect(topic?.title).toBe(
        edition === "browser" ? "Saving a download" : "Saving a file in place"
      );
      expect(topic?.summary).toBe(
        edition === "browser"
          ? "the download stays on the machine."
          : "the file in place stays on the machine."
      );
      expect(helpTerm(book, termId("dump"))?.name).toBe(
        edition === "browser" ? "a download of the chip" : "the chip's file in place"
      );
      // The chord the body names keeps its id through the load: it is spelled
      // at the read, per the keyboard the reader is on.
      expect(helpPlainText(topic?.blocks ?? [])).toBe("Save with ⌘S.");
      const other = (command: string) => spellHelpKey(command, "other");
      expect(helpPlainText(topic?.blocks ?? [], other)).toBe("Save with Ctrl+S.");
    }
  });
});

/**
 * A page can belong to one edition alone — the desktop shell's client of the
 * code-analysis service has nothing to say to a browser. The page is declared
 * in the contents, not in its file, and the other edition's book does not hold
 * it at all: not in the contents, not in the search, not as a link's end. No
 * such page ships yet, so the test hands the loader contents of its own.
 *
 * @web-only upstream has one edition
 */
describe("a page for one edition", () => {
  const shellOnly = topicId("shell-only-fixture");
  const alone = topicId("shell-only-alone");
  const contents: HelpContentsShape = {
    sections: [
      ...HELP_SECTIONS.map((section, index) =>
        index === 0 ? { ...section, topics: [...section.topics, shellOnly] } : section
      ),
      { id: "shell-section", topics: [alone] },
    ],
    editions: { ...HELP_TOPIC_EDITIONS, [shellOnly]: "desktop", [alone]: "desktop" },
  };
  const files = () => ({
    ...everyPage("en"),
    [`en/Topics/${shellOnly}.md`]: "# Shell page\n\n> A summary.\n\nOnly the shell has zanzibar.",
    [`en/Topics/${alone}.md`]: "# Alone\n\n> A summary.\n\nZanzibar again.",
  });

  it("is absent from the browser's book, its contents and its search", async () => {
    const book = await loadHelpBook("en", reader(files()), "browser", contents);
    expect(book.missing).toEqual([]);
    expect(helpTopic(book, shellOnly)).toBeUndefined();
    expect(helpTopics(book).map((topic) => topic.id)).toEqual(BROWSER_TOPICS);
    expect(book.sections.flatMap((section) => section.topics)).not.toContain(shellOnly);
    // A section with nothing left in it is not drawn as an empty heading.
    expect(book.sections.map((section) => section.id)).not.toContain("shell-section");
    expect(searchHelp(book, "zanzibar")).toEqual([]);
    expect(helpDestinationExists(book, { kind: "topic", id: shellOnly })).toBe(false);
  });

  it("is in the shell's book like any other page", async () => {
    const book = await loadHelpBook("en", reader(files()), "desktop", contents);
    expect(helpTopic(book, shellOnly)?.title).toBe("Shell page");
    expect(book.sections[0]?.topics).toContain(shellOnly);
    expect(book.sections.map((section) => section.id)).toContain("shell-section");
    expect(searchHelp(book, "zanzibar").map(resultTitle)).toEqual(["Shell page", "Alone"]);
    expect(helpDestinationExists(book, { kind: "topic", id: shellOnly })).toBe(true);
  });

  it("is dropped from a term's see-also in the edition that does not read it", async () => {
    const withTerm = {
      ...files(),
      "en/Terms/general.md": `@term dump\n@name Dump\n\n@see topic:${shellOnly}\n@see topic:${TOPIC.saving}`,
    };
    const browser = await loadHelpBook("en", reader(withTerm), "browser", contents);
    expect(helpTerm(browser, termId("dump"))?.seeAlso).toEqual([
      { kind: "topic", id: TOPIC.saving },
    ]);
    const shell = await loadHelpBook("en", reader(withTerm), "desktop", contents);
    expect(helpTerm(shell, termId("dump"))?.seeAlso).toEqual([
      { kind: "topic", id: shellOnly },
      { kind: "topic", id: TOPIC.saving },
    ]);
  });

  it("is not reported missing from the edition that does not read it", async () => {
    const book = await loadHelpBook("en", reader(everyPage("en")), "browser", contents);
    expect(book.missing).toEqual([]);
  });
});

describe("searching the book", () => {
  const book = async () =>
    loadHelpBook(
      "en",
      reader({
        ...everyPage("en", "Nothing to find here."),
        [`en/Topics/${TOPIC.saving}.md`]:
          "# Saving\n\n> Writing a dump back.\n\nChromium writes in place.",
        [`en/Topics/${TOPIC.colors}.md`]: "# Colours\n\n> What a byte's colour says.\n\nGrün.",
        "en/Terms/me.md":
          "@term fpt\n@name Flash Partition Table\n@short What is in the ME region.",
      })
    );

  it("matches title, summary and body, pages before terms", async () => {
    const hits = searchHelp(await book(), "region");
    expect(hits.map(resultTitle)).toEqual(["Flash Partition Table"]);
    expect(searchHelp(await book(), "Chromium").map(resultTitle)).toEqual(["Saving"]);
    expect(searchHelp(await book(), "a").length).toBeGreaterThan(1);
  });

  it("ignores case and the accents a keyboard may not have", async () => {
    expect(searchHelp(await book(), "SAVING").map(resultTitle)).toEqual(["Saving"]);
    expect(searchHelp(await book(), "grun").map(resultTitle)).toEqual(["Colours"]);
  });

  it("finds a term by the id a panel points at it with", async () => {
    expect(searchHelp(await book(), "fpt").map(resultTitle)).toEqual(["Flash Partition Table"]);
  });

  it("answers nothing for a query that is nothing", async () => {
    expect(searchHelp(await book(), "   ")).toEqual([]);
    expect(searchHelp(await book(), "")).toEqual([]);
  });

  it("finds a term the reader asked for by name", async () => {
    const found = helpTerm(await book(), termId("fpt"));
    expect(found?.summary).toBe("What is in the ME region.");
  });
});
