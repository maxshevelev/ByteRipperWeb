import { type AppVersion, compareAppVersions, parseAppVersion } from "@/core/updates/appVersion";

/**
 * A release published on github.com.
 *
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#Release
 * @upstream-differs carries the release's files too, which the desktop shell installs from
 */
export interface Release {
  /**
   * The version its tag names, "0.8.5-2".
   *
   * @upstream ByteRipperApp/Updates/GitHubReleases.swift#Release.version
   */
  readonly version: AppVersion;
  /**
   * The release's own page — where a download and the notes are. What the
   * landing screen opens when its line is clicked.
   *
   * @upstream ByteRipperApp/Updates/GitHubReleases.swift#Release.page
   */
  readonly page: string;
  /** The files attached to it, by name. */
  readonly assets: readonly { readonly name: string; readonly url: string }[];
  /**
   * The notes as published: markdown. What the landing screen prints under the
   * version is their first paragraph and nothing else (`releaseSummary`); the
   * rest is where a click on the line above goes. Absent when the release has
   * none, or when the answer comes from the shell's redirect, which carries
   * only the tag.
   *
   * @upstream ByteRipperApp/Updates/GitHubReleases.swift#Release.body
   * @upstream-differs absent for a release the shell's redirect answers, which
   * carries only the tag
   */
  readonly body?: string | undefined;
}

/**
 * Where "is there a newer version of this app?" is asked.
 *
 * An interface for the reason the live data sources are: a test that reaches
 * github.com is a test that fails on a train, and a bench with no internet is
 * not a defect in what is being tested.
 *
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#ReleaseSource
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#ReleaseSource.latestRelease
 */
export interface ReleaseSource {
  /**
   * The newest published release, or `undefined` when the repository has
   * published none. Rejects when the question could not be asked at all.
   * `refresh` asks again even if an answer is held — for a person who pressed
   * a button, and for the daily update check, which must not be answered by an
   * answer a day old — rather than for a screen that was drawn.
   *
   * @upstream ByteRipperApp/Updates/GitHubReleases.swift#ReleaseSource.refreshedLatestRelease
   * @upstream-differs an option of the one method rather than a second method with a default
   */
  latestRelease(options?: { readonly refresh?: boolean }): Promise<Release | undefined>;
}

/**
 * A source with nothing to announce: what a repository with no releases
 * answers, and what an app under test asks instead of github.com.
 *
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#NoReleases
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#NoReleases.latestRelease
 */
export const NO_RELEASES: ReleaseSource = { latestRelease: async () => undefined };

/**
 * Whether the release is newer than the version running.
 *
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#Release.isNewer
 */
export const isNewerRelease = (release: Release, running: AppVersion): boolean =>
  compareAppVersions(release.version, running) > 0;

/**
 * What the landing screen is told about, and which of its two cases it is: the
 * build running, or one the build is older than.
 *
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#ReleaseAnnouncement
 */
export interface ReleaseAnnouncement {
  /**
   * @upstream ByteRipperApp/Updates/GitHubReleases.swift#ReleaseAnnouncement.release
   */
  readonly release: Release;
  /**
   * Whether the release is the build running — as opposed to being newer than
   * it, the case that also gets the "available" line.
   *
   * @upstream ByteRipperApp/Updates/GitHubReleases.swift#ReleaseAnnouncement.isRunningBuild
   */
  readonly isRunningBuild: boolean;
}

/**
 * The release the landing screen shows its notes about — the newest published
 * one, when it is the build running or one newer than it — and which of the
 * two cases that is.
 *
 * Everything that can go wrong, and every case that leaves nothing to say,
 * answers `undefined`: no network, a rate limit, a repository with no
 * releases, a build with no version to compare against, and a build made after
 * the newest release was published — for that one no published release is
 * either the build or news about it. The landing screen is there to open a
 * file, not to report on github.com; a bench whose window says nothing has lost
 * nothing, and one that is told a check failed has been handed a problem it
 * cannot act on.
 *
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#ReleaseSource.releaseToAnnounce
 */
export async function releaseToAnnounce(
  source: ReleaseSource,
  running: AppVersion | undefined
): Promise<ReleaseAnnouncement | undefined> {
  if (running === undefined) return undefined;
  let release: Release | undefined;
  try {
    release = await source.latestRelease();
  } catch {
    return undefined;
  }
  if (release === undefined) return undefined;
  if (compareAppVersions(release.version, running) === 0) {
    return { release, isRunningBuild: true };
  }
  return isNewerRelease(release, running) ? { release, isRunningBuild: false } : undefined;
}

/**
 * The release github.com describes, read out of its answer.
 *
 * Separate from the request so that the reading of it — the part that can be
 * wrong in ways a network cannot cause — is tested against a fixture.
 *
 * @upstream ByteRipperApp/Updates/GitHubReleases.swift#GitHubReleases.release
 */
export function releaseFromJson(data: unknown, repository: string): Release | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const payload = data as {
    tag_name?: unknown;
    html_url?: unknown;
    assets?: unknown;
    body?: unknown;
  };
  if (typeof payload.tag_name !== "string") return undefined;
  const version = parseAppVersion(payload.tag_name);
  if (version === undefined) return undefined;
  // A tag whose page cannot be opened is a line that promises a click, so the
  // releases page stands in: the release is listed on it.
  const page =
    typeof payload.html_url === "string" && /^https:\/\/[^/\s]+\//.test(payload.html_url)
      ? payload.html_url
      : `${repository}/releases`;
  const assets = Array.isArray(payload.assets)
    ? payload.assets.flatMap((one: unknown) => {
        const asset = one as { name?: unknown; browser_download_url?: unknown };
        return typeof asset.name === "string" && typeof asset.browser_download_url === "string"
          ? [{ name: asset.name, url: asset.browser_download_url }]
          : [];
      })
    : [];
  const body = typeof payload.body === "string" ? payload.body : undefined;
  return { version, page, assets, body };
}
