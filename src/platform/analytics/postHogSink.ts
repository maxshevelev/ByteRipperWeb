import type { PostHog } from "posthog-js/dist/module.no-external";
import type { AnalyticsSink } from "@/core/analytics/analytics";
import type { AnalyticsValue } from "@/core/analytics/analyticsEvent";
import { type ScrubContext, scrubProperties } from "@/core/analytics/scrub";

/**
 * Sends events to PostHog through its SDK.
 *
 * Set up at launch unless the user switched statistics off; switched off, the SDK is not even
 * loaded, so it neither writes an identifier nor touches the network. What it sends:
 * - no person profile (`person_profiles: 'never'`): events carry an anonymous installation id
 *   and nothing that could be joined to a person;
 * - the country, from the address the request came from (GeoIP); the address itself is dropped,
 *   the PostHog project discarding client IPs;
 * - an uncaught error or rejection, as an `$exception` event with its message and stack, the
 *   open files' names and the folders of a page opened from disk taken out (`scrub`).
 *
 * No page views, no autocapture, no heatmaps, no session replay — which would record the hex
 * view, i.e. the dump — no surveys and no feature flags: the app reports what it does through
 * `AnalyticsEvent`, and only that. The SDK is the build without external scripts, the exception
 * capture bundled with it, so neither the desktop shell's policy nor a page opened from disk
 * stops it, and nothing is fetched from anywhere but the ingestion host.
 *
 * @upstream Packages/Analytics/Sources/Analytics/PostHogSink.swift#PostHogSink
 * @upstream Packages/Analytics/Sources/Analytics/PostHogSink.swift#PostHogSink.init
 * @upstream-differs the SDK is loaded on first start, as a chunk of its own; its own properties
 * that say where the page is are taken out before an event leaves
 */
export class PostHogSink implements AnalyticsSink {
  private readonly projectToken: string;
  private readonly host: string;
  private readonly context: () => ScrubContext;
  private sdk: Promise<PostHog | undefined> | undefined;
  /** Whether the latest word was to send; a load that lands after a stop does not start. */
  private wanted = false;

  /**
   * `host` is the project's ingestion host (`https://eu.i.posthog.com`); `context` says, when an
   * event leaves, the page's web origin and the names of the files open.
   */
  constructor(projectToken: string, host: string, context: () => ScrubContext) {
    this.projectToken = projectToken;
    this.host = host;
    this.context = context;
  }

  /** @upstream Packages/Analytics/Sources/Analytics/PostHogSink.swift#PostHogSink.start */
  start(superProperties: Record<string, AnalyticsValue>): void {
    this.wanted = true;
    void this.loaded().then((sdk) => {
      if (sdk === undefined || !this.wanted) return;
      // A switch-off at an earlier visit is kept by the SDK too, and would win over switching
      // back on since.
      sdk.opt_in_capturing({ captureEventName: false });
      sdk.register(superProperties);
    });
  }

  /** @upstream Packages/Analytics/Sources/Analytics/PostHogSink.swift#PostHogSink.stop */
  stop(): void {
    this.wanted = false;
    if (this.sdk === undefined) return;
    void this.sdk.then((sdk) => {
      if (sdk === undefined || this.wanted) return;
      // Forget the installation id first: `reset` also clears the SDK's own opt-out flag, which
      // `opt_out_capturing` then sets again.
      sdk.reset(true);
      sdk.opt_out_capturing();
    });
  }

  /** @upstream Packages/Analytics/Sources/Analytics/PostHogSink.swift#PostHogSink.capture */
  capture(name: string, properties: Record<string, AnalyticsValue>): void {
    void this.loaded().then((sdk) => {
      if (sdk !== undefined && this.wanted) sdk.capture(name, properties);
    });
  }

  /** The SDK, loaded and set up once; undefined where it cannot be. */
  private loaded(): Promise<PostHog | undefined> {
    this.sdk ??= load(this.projectToken, this.host, this.context).catch(() => undefined);
    return this.sdk;
  }
}

async function load(
  projectToken: string,
  host: string,
  context: () => ScrubContext
): Promise<PostHog | undefined> {
  const [{ posthog }] = await Promise.all([
    import("posthog-js/dist/module.no-external"),
    // The exception capture, bundled rather than fetched from PostHog's servers.
    import("posthog-js/dist/exception-autocapture"),
  ]);
  posthog.init(projectToken, {
    api_host: host,
    person_profiles: "never",
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_dead_clicks: false,
    rageclick: false,
    enable_heatmaps: false,
    disable_session_recording: true,
    capture_performance: false,
    capture_exceptions: true,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    advanced_disable_flags: true,
    disable_external_dependency_loading: true,
    save_referrer: false,
    mask_all_text: true,
    mask_all_element_attributes: true,
    persistence: "localStorage",
    // Switched off, nothing is kept: not even the fresh identifier `reset` makes.
    opt_out_persistence_by_default: true,
    before_send: (event) => {
      if (event === null) return null;
      event.properties = scrubProperties(
        event.event,
        event.properties ?? {},
        context()
      ) as typeof event.properties;
      return event;
    },
  });
  return posthog;
}
