import { describe, expect, it } from "vitest";
import { jsonText, readJSON } from "@/core/codeAnalysis/json";
import {
  ReviewHistory,
  type ReviewRevision,
  RevisionPublisher,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { RemoteStore } from "@/core/codeAnalysis/remoteStore";
import { MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import { StoreMirror } from "@/core/codeAnalysis/storeMirror";
import { StandInServer, sortedJSON, writeHistory } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";

// A revision says who published it (`Design/TOOL_CONTRACTS.md` P17): what a reader makes of a
// history with or without it.
// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RevisionPublisherTests.swift#RevisionPublisherTests
// @upstream-differs the reader's half alone: a revision is recorded by the server
// (`ContentStore.recordRevision`), so its cases of what a publish writes are not here
describe("RevisionPublisher", () => {
  const module = SHA256Digest.of(encodeUtf8("module"));
  const review = SHA256Digest.of(encodeUtf8("r"));
  const revision = (
    rev: number,
    by: string | undefined,
    publisher?: RevisionPublisher
  ): ReviewRevision => ({ rev, review, recordedAt: "t", by, publisher });

  // A history from before the field reads as before, and is written back with nothing added; a
  // field this build does not know is passed over, as earlier builds pass over this one.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RevisionPublisherTests.swift#RevisionPublisherTests.testAHistoryFromBeforeTheFieldAndOneOfALaterBuild
  it("reads a history from before the field, and one of a later build", () => {
    const history = (more: string) =>
      readJSON(
        encodeUtf8(
          `{"schema": 1, "module": "${module.hex}", "revisions": [` +
            `{"rev": 7, "review": "${review.hex}", "recorded_at": "2026-12-01T00:00:00Z", "by": "agent"${more}}]}`
        )
      );
    const earlier = ReviewHistory.decode(history(""), "$");
    expect(earlier.revisions[0]?.by).toBe("agent");
    expect(earlier.revisions[0]?.publisher).toBeUndefined();
    expect(jsonText(sortedJSON(ReviewHistory.encode(earlier)))).not.toContain("publisher");

    const later = ReviewHistory.decode(
      history(`, "later": {"a": 1}, "publisher": {"group": "x"}`),
      "$"
    );
    expect(later.revisions[0]?.rev).toBe(7);
    expect(later.revisions[0]?.publisher?.account).toBeUndefined();
  });

  // Where only the newest revision is shown, a job's does not hide whose review it was made from.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RevisionPublisherTests.swift#RevisionPublisherTests.testAJobsRevisionDoesNotHideTheReviewed
  it("does not let a job's revision hide the reviewed one", () => {
    const one = revision(1, "agent", RevisionPublisher.agent("maxim", "t"));
    const of = (revisions: ReviewRevision[]) =>
      ReviewHistory.newestAndReviewed({ schema: 1, module, revisions }).map((each) => each.rev);
    expect(of([one])).toEqual([1]);
    const history = [
      one,
      revision(2, "agent", RevisionPublisher.retype),
      revision(3, "agent", RevisionPublisher.republish),
    ];
    expect(of(history)).toEqual([3, 1]);
    expect(of([])).toEqual([]);

    // A job's from before the field said so in `by`.
    const old = [
      revision(1, "agent"),
      revision(2, "republish run by ops"),
      revision(3, "republish run by ops", RevisionPublisher.republish),
    ];
    expect(of(old)).toEqual([3, 1]);
  });

  // A mirror holds the field as the server does.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RevisionPublisherTests.swift#RevisionPublisherTests.testAMirrorCopiesThePublisher
  // @upstream-differs the served history is written as the server's publish leaves it, and is
  // copied by the mirror the app keeps, where upstream round-trips `ServedModule`
  it("copies the publisher into a mirror", async () => {
    const server = await StandInServer.make();
    const history = await writeHistory(server.store, module, [
      revision(1, "agent", RevisionPublisher.agent("maxim", "t")),
      revision(2, "agent", RevisionPublisher.agent(undefined, "studio")),
    ]);
    const mirror = new StoreMirror(
      new RemoteStore("http://stub.invalid", undefined, server.transport),
      new MemoryStoreFiles(),
      "/mirrors"
    );
    const store = await mirror.connect();
    expect(await store.reviewHistory(module)).toEqual(history);
    expect((await store.reviewHistory(module))?.revisions.map((each) => each.publisher)).toEqual([
      { account: "maxim" },
      { token: "studio" },
    ]);
  });
});
