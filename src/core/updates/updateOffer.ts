import type { AppVersion } from "@/core/updates/appVersion";
import { compareAppVersions } from "@/core/updates/appVersion";
import { isNewerRelease, type Release } from "@/core/updates/releases";

/**
 * When to ask about a newer version, and whether to offer it — the rules,
 * apart from the page and the network, so a test can state them.
 *
 * - The app asks at launch, and then once a day while it runs, in front or
 *   not. What it finds is offered only while it is in front: a question must
 *   not reach a bench that is looking at something else.
 * - A version is offered once. Whatever the answer, the same version is never
 *   offered again; the next one is.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateOfferPolicy
 */

/**
 * How long a check holds before the next one is due, in milliseconds.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateOfferPolicy.interval
 */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * How long a check that could not be made holds the next one back, in
 * milliseconds.
 *
 * @web-only every window coming forward asks whether a check is due, and an
 * offline bench must not spend GitHub's sixty requests an hour on the answer
 */
export const UPDATE_RETRY_AFTER_FAILURE_MS = 15 * 60 * 1000;

/**
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateOfferPolicy.isDue
 * @upstream-differs a failure holds the next check back for a quarter of an hour
 */
export function isUpdateCheckDue(
  lastCheck: number | undefined,
  now: number,
  lastFailure?: number | undefined
): boolean {
  if (lastFailure !== undefined && now - lastFailure < UPDATE_RETRY_AFTER_FAILURE_MS) return false;
  return lastCheck === undefined || now - lastCheck >= UPDATE_CHECK_INTERVAL_MS;
}

/**
 * Whether `release` is to be offered: newer than the build running, and newer
 * than the last version offered.
 *
 * @upstream ByteRipperApp/Updates/UpdateChecker.swift#UpdateOfferPolicy.shouldOffer
 */
export function shouldOfferRelease(
  release: Release,
  running: AppVersion | undefined,
  alreadyOffered: AppVersion | undefined
): boolean {
  if (running === undefined || !isNewerRelease(release, running)) return false;
  if (alreadyOffered !== undefined && compareAppVersions(release.version, alreadyOffered) <= 0) {
    return false;
  }
  return true;
}
