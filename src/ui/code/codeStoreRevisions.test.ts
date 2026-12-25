import { describe, expect, it } from "vitest";
import {
  type ReviewHistory,
  type ReviewRevision,
  RevisionPublisher,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { L } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";
import { descriptionChanges, publisher, revisions } from "@/ui/code/codeStoreRevisions";

/** The module's history as the code panel's picker reads it. */

const digest = (text: string): SHA256Digest => SHA256Digest.of(encodeUtf8(text));

describe("the revisions the picker offers", () => {
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testARevisionChangedTheDescriptionWhenItHoldsAnotherOne
  it("says a revision changed the description when it holds another one", () => {
    const first = digest("first");
    const second = digest("second");
    const revision = (rev: number, description: SHA256Digest | undefined): ReviewRevision => ({
      rev,
      review: digest(`review ${rev}`),
      description,
      recordedAt: `2026-11-0${rev}T00:00:00Z`,
    });
    const history: ReviewHistory = {
      schema: 1,
      module: digest("module"),
      revisions: [
        revision(3, second),
        revision(1, undefined),
        revision(2, first),
        revision(4, second),
        revision(5, undefined),
      ],
    };
    expect(Object.fromEntries(descriptionChanges(history))).toEqual({
      1: false,
      2: true,
      3: true,
      4: false,
      5: true,
    });
  });

  it("lists the revisions with code, newest first, without the one on screen", async () => {
    const history: ReviewHistory = {
      schema: 1,
      module: digest("module"),
      revisions: [
        { rev: 1, review: digest("r1"), recordedAt: "2026-11-01T00:00:00Z" },
        {
          rev: 2,
          review: digest("r2"),
          artifact: digest("a2"),
          changedFunctions: ["0x220"],
          recordedAt: "2026-11-02T00:00:00Z",
          by: "agent",
        },
        {
          rev: 3,
          review: digest("r3"),
          artifact: digest("a3"),
          recordedAt: "2026-11-03T00:00:00Z",
        },
      ],
    };
    const loaded = await revisions(
      { module: { sha256: digest("module") }, reading: { rev: 3 } } as never,
      { reviewHistory: () => Promise.resolve(history) }
    );
    expect(loaded.hasHistory).toBe(true);
    expect(loaded.options.map((option) => option.choice.revision)).toEqual([2]);
    expect(loaded.options[0]?.choice.title).toMatch(/^r2 — .+, agent$/);
    expect(loaded.options[0]?.choice.changed).toEqual(new Set([0x220n]));
    expect(loaded.currentChanged).toBeUndefined();
  });

  // The picker names whose agent published a revision; one without a publisher is shown by its
  // `by`, as before.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAPickedRevisionSaysWhoPublishedIt
  it("says who published a picked revision", () => {
    const said = (by: string | undefined, by_: RevisionPublisher | undefined) =>
      publisher({
        rev: 7,
        review: digest("review"),
        recordedAt: "2026-12-24T00:00:00Z",
        by,
        publisher: by_,
      });
    expect(said("agent", RevisionPublisher.agent("maxim", "t"))).toBe(L("agent of %1$@", "maxim"));
    expect(said("person", RevisionPublisher.agent("maxim", "t"))).toBe("maxim");
    expect(said("agent", RevisionPublisher.agent(undefined, "studio"))).toBe(
      L("token %1$@", "studio")
    );
    expect(said("republish run by ops", RevisionPublisher.republish)).toBe(L("the server"));
    expect(said("agent", undefined)).toBe("agent");
    expect(said("", undefined)).toBeUndefined();
    expect(said(undefined, undefined)).toBeUndefined();
  });
});
