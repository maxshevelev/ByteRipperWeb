import { describe, expect, it } from "vitest";
import { type AppVersion, parseAppVersion } from "@/core/updates/appVersion";
import type { Release } from "@/core/updates/releases";
import { isUpdateCheckDue, shouldOfferRelease } from "@/core/updates/updateOffer";

const version = (text: string): AppVersion => {
  const parsed = parseAppVersion(text);
  if (parsed === undefined) throw new Error(text);
  return parsed;
};

const release = (text: string): Release => ({
  version: version(text),
  page: `https://github.com/x/y/releases/tag/v${text}`,
  assets: [],
});

describe("the update offer's rules", () => {
  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testPolicyOffersANewerVersionOnce
  it("offers a newer version once", () => {
    const running = version("0.9.0");
    expect(shouldOfferRelease(release("0.9.1"), running, undefined)).toBe(true);
    expect(shouldOfferRelease(release("0.9.0"), running, undefined)).toBe(false);
    expect(shouldOfferRelease(release("0.9.1"), running, version("0.9.1"))).toBe(false);
    expect(shouldOfferRelease(release("0.9.2"), running, version("0.9.1"))).toBe(true);
    // No version to compare with, no offer.
    expect(shouldOfferRelease(release("0.9.1"), undefined, undefined)).toBe(false);
  });

  it("counts this edition's build number as a newer version", () => {
    expect(shouldOfferRelease(release("0.10-5"), version("0.10-4"), undefined)).toBe(true);
    expect(shouldOfferRelease(release("0.10-4"), version("0.10-4-dev"), undefined)).toBe(false);
  });

  // @upstream ByteRipperTests/UpdateCheckerTests.swift#UpdateCheckerTests.testPolicyIsDueOnceADay
  it("is due once a day", () => {
    const hour = 60 * 60 * 1000;
    expect(isUpdateCheckDue(undefined, 0)).toBe(true);
    expect(isUpdateCheckDue(0, 23 * hour)).toBe(false);
    expect(isUpdateCheckDue(0, 24 * hour)).toBe(true);
  });

  it("holds a check back for a quarter of an hour after one failed", () => {
    const minute = 60 * 1000;
    expect(isUpdateCheckDue(undefined, 14 * minute, 0)).toBe(false);
    expect(isUpdateCheckDue(undefined, 15 * minute, 0)).toBe(true);
  });
});
