import { describe, expect, it } from "vitest";
import { helpAddressDestination, helpHash, helpLinkOfHash } from "@/core/help/helpAddress";
import { HELP_SECTIONS, type HelpContentsShape } from "@/core/help/helpContents";
import {
  type HelpTermId,
  type HelpTopicId,
  TOPIC,
  termLink,
  topicId,
  topicLink,
} from "@/core/help/helpIds";

describe("a help page's address", () => {
  it("is the topic's id, and the term's under term/", () => {
    expect(helpHash(topicLink("opening-files" as HelpTopicId))).toBe("#help/opening-files");
    expect(helpHash(termLink("pch" as HelpTermId))).toBe("#help/term/pch");
  });

  it("reads back as the page it was made from", () => {
    for (const link of [
      topicLink("tool-uefi" as HelpTopicId),
      termLink("flash-descriptor" as HelpTermId),
    ]) {
      expect(helpLinkOfHash(helpHash(link))).toEqual(link);
    }
  });

  it("names no page for a hash that is not one", () => {
    for (const hash of [
      "",
      "#",
      "#help",
      "#help/",
      "#help/term",
      "#help/term/",
      "#other/x",
      "#help/Bad_Id",
      "#help/a/b",
      "#help/term/pch/x",
    ]) {
      expect(helpLinkOfHash(hash), hash).toBeUndefined();
    }
  });
});

/**
 * An address names a page by its id alone, so one copied in the desktop shell's
 * book can name a page the browser's book does not hold. It opens the start of
 * the book rather than a page that is not there.
 *
 * @web-only upstream has neither addresses nor editions
 */
describe("an address to a page one edition reads", () => {
  const shellOnly = topicId("shell-only-fixture");
  const contents: HelpContentsShape = {
    sections: [...HELP_SECTIONS, { id: "shell", topics: [shellOnly] }],
    editions: { [shellOnly]: "desktop" },
  };

  it("leads to the overview in the edition that lacks the page", () => {
    const link = helpLinkOfHash("#help/shell-only-fixture");
    expect(link).toEqual(topicLink(shellOnly));
    if (link === undefined) return;
    expect(helpAddressDestination(link, "browser", contents)).toEqual(topicLink(TOPIC.overview));
  });

  it("leads to the page itself where the page is read", () => {
    expect(helpAddressDestination(topicLink(shellOnly), "desktop", contents)).toEqual(
      topicLink(shellOnly)
    );
    for (const edition of ["browser", "desktop"] as const) {
      const shared = topicLink(TOPIC.saving);
      expect(helpAddressDestination(shared, edition, contents)).toEqual(shared);
      const term = termLink("pch" as HelpTermId);
      expect(helpAddressDestination(term, edition, contents)).toEqual(term);
    }
  });
});
