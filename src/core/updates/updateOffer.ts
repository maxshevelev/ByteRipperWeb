import type { AppVersion } from "@/core/updates/appVersion";
import { compareAppVersions } from "@/core/updates/appVersion";
import { isNewerRelease, type Release } from "@/core/updates/releases";

/**
 * When to ask about a newer version, and whether to offer it — the rules,
 * apart from the page and the network, so a test can state them. They are
 * Sparkle's, as upstream sets it up (`UpdateController`):
 *
 * - The app asks at every launch, once the session is back, and then once a day
 *   while it runs, in front or not. What it finds is offered only while it is in
 *   front: a question must not reach a bench that is looking at something else.
 * - A version the reader skips is not offered again, nor an older one; the next
 *   one is. Put off, it is offered at the next check.
 *
 * @web-only upstream's rules are inside Sparkle, a macOS framework; here they are this project's
 * own code, stated after Sparkle 2.9.6
 */

/**
 * How long a check holds before the next one is due, in milliseconds.
 *
 * @web-only upstream's `SUScheduledCheckInterval`, a key of its Info.plist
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
 * Whether the daily check is due. A failure holds the next one back for a quarter of an hour.
 *
 * @web-only Sparkle's timer upstream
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
 * Whether a scheduled check offers `release`: newer than the build running, and newer than the
 * version the reader skipped.
 *
 * @web-only Sparkle's `containsSkippedUpdate` upstream
 */
export function shouldOfferRelease(
  release: Release,
  running: AppVersion | undefined,
  skipped: AppVersion | undefined
): boolean {
  if (running === undefined || !isNewerRelease(release, running)) return false;
  return skipped === undefined || compareAppVersions(release.version, skipped) > 0;
}
