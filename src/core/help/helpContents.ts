/**
 * The shape of the book: which pages there are and in what order.
 *
 * In code, not in a content file, and that is the whole division this module
 * rests on — **structure is code, words are resources**. A translator who
 * reorders a list cannot drop a page the app links to, and a page added here is
 * a page every language is then measured against: the tests fail until the file
 * exists in each.
 *
 * @upstream Packages/HelpBook/Sources/HelpBook/HelpContents.swift#HelpContents
 */

import { type HelpTopicId, TOPIC } from "@/core/help/helpIds";
import type { HelpEdition } from "@/core/help/helpMarkup";

/** A group of pages in the contents list, as the code names it. */
export interface HelpSectionShape {
  /** The key `Sections.md` gives a name to. */
  readonly id: string;
  readonly topics: readonly HelpTopicId[];
}

/**
 * The sections, in the order the contents list shows them.
 *
 * @upstream Packages/HelpBook/Sources/HelpBook/HelpContents.swift#HelpContents.sections
 */
export const HELP_SECTIONS: readonly HelpSectionShape[] = [
  {
    id: "getting-started",
    topics: [
      TOPIC.overview,
      TOPIC.firstComparison,
      TOPIC.openingFiles,
      TOPIC.projects,
      TOPIC.largeFiles,
    ],
  },
  {
    id: "reading",
    topics: [
      TOPIC.hexView,
      TOPIC.colors,
      TOPIC.navigation,
      TOPIC.search,
      TOPIC.minimap,
      TOPIC.bookmarks,
      TOPIC.segments,
      TOPIC.fragments,
      TOPIC.notes,
    ],
  },
  {
    id: "changing",
    topics: [
      TOPIC.editing,
      TOPIC.saving,
      TOPIC.joinDuplicate,
      TOPIC.benchSafety,
      TOPIC.flashWrites,
    ],
  },
  {
    id: "firmware",
    topics: [
      TOPIC.toolsOverview,
      TOPIC.toolUEFI,
      TOPIC.codePanel,
      TOPIC.peiDXE,
      TOPIC.toolME,
      TOPIC.toolFIT,
      TOPIC.lenovoDMI,
      TOPIC.databases,
      TOPIC.cpuidLookup,
      TOPIC.provenance,
    ],
  },
  { id: "agent", topics: [TOPIC.agent, TOPIC.codeAnalyses] },
  {
    id: "bench",
    topics: [
      TOPIC.recipeDonor,
      TOPIC.recipeBoardData,
      TOPIC.recipeMECheck,
      TOPIC.recipeMicrocode,
      TOPIC.recipeChecksums,
    ],
  },
  {
    id: "settings",
    topics: [TOPIC.settings, TOPIC.keyboardShortcuts, TOPIC.workspace, TOPIC.usageStatistics],
  },
];

/**
 * Every page the book holds, in contents order — what the loader reads and what
 * the tests count.
 *
 * @upstream Packages/HelpBook/Sources/HelpBook/HelpContents.swift#HelpContents.allTopics
 */
export const ALL_HELP_TOPICS: readonly HelpTopicId[] = HELP_SECTIONS.flatMap(
  (section) => section.topics
);

/**
 * The pages only one edition reads, and which edition that is. A page named
 * nowhere here is read in both.
 *
 * Declared here, beside the contents, rather than by a marker in each page's
 * file, so every language agrees on it: a translation cannot put a page into an
 * edition the English leaves it out of. A page left out of an edition is gone
 * from that edition's book entirely — its contents, its search and its links —
 * and `Skills/help-editions` fails on a link to it that the other edition would
 * show.
 *
 * Keyed `[TOPIC.<name>]: "desktop"`; the checker reads the keys in that form.
 *
 * @web-only upstream has one edition, so every page is in it
 */
export const HELP_TOPIC_EDITIONS: Readonly<Partial<Record<HelpTopicId, HelpEdition>>> = {
  // The code-analysis client is the desktop shell's alone (Design/CODE_ANALYSIS_CLIENT.md).
  [TOPIC.codeAnalyses]: "desktop",
  [TOPIC.codePanel]: "desktop",
};

/**
 * The contents and the editions together: what a load is built from. One value
 * so a test can hand the loader a book of its own shape — a page for one
 * edition among them — without a page of that kind having to ship.
 *
 * @web-only upstream's contents have no editions
 */
export interface HelpContentsShape {
  readonly sections: readonly HelpSectionShape[];
  readonly editions: Readonly<Partial<Record<HelpTopicId, HelpEdition>>>;
}

/** @web-only the book's shape as it ships, editions included */
export const HELP_CONTENTS: HelpContentsShape = {
  sections: HELP_SECTIONS,
  editions: HELP_TOPIC_EDITIONS,
};

/**
 * Whether `edition` reads the page `id`.
 *
 * @web-only upstream has one edition
 */
export const helpTopicInEdition = (
  id: HelpTopicId,
  edition: HelpEdition,
  contents: HelpContentsShape = HELP_CONTENTS
): boolean => {
  const only = contents.editions[id];
  return only === undefined || only === edition;
};

/**
 * The contents as `edition` reads them: a page the other edition alone reads is
 * left out, and a section left with no page goes with it.
 *
 * @web-only upstream has one edition
 */
export const helpSectionsIn = (
  edition: HelpEdition,
  contents: HelpContentsShape = HELP_CONTENTS
): HelpSectionShape[] =>
  contents.sections
    .map((section) => ({
      id: section.id,
      topics: section.topics.filter((id) => helpTopicInEdition(id, edition, contents)),
    }))
    .filter((section) => section.topics.length > 0);
