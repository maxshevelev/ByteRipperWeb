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
 * - the location, from the address the request came from (GeoIP): the country and, where PostHog can
 *   tell them, region, city, postal code and coordinates; the address itself is dropped, the
 *   project discarding client IPs;
 * - an uncaught error or rejection, as an `$exception` event with its message and stack, the
 *   paths, quoted text and the known files' names taken out (`scrub`).
 * What it asks: nothing but the ingestion. Never feature flags (`advanced_disable_flags`): the app
 * has none, and that request would carry the installation id.
 *
 * No page views, no autocapture, no heatmaps, no session replay — which would record the hex
 * view, i.e. the dump — no surveys and no feature flags: the app reports what it does through
 * `AnalyticsEvent`, and only that. The SDK is the build without external scripts, the exception
 * capture bundled with it, so neither the desktop shell's policy nor a page opened from disk
 * stops it, and nothing is fetched from anywhere but the ingestion host.
 *
 * @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink
 * @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink.init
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
  /** Whether a stop has forgotten the installation since the SDK was set up. */
  private forgotten = false;
  /**
   * Whether the next start follows another page of the app that was switched on: that page makes
   * the new id, and this one takes it from storage rather than making one of its own.
   */
  private followsOtherPage = false;

  /** The next start is another page's switch heard here. */
  followOtherPage(): void {
    this.followsOtherPage = true;
  }

  /**
   * `host` is the project's ingestion host (`https://eu.i.posthog.com`); `context` says, when an
   * event leaves, the page's web origin and the names of the files open.
   */
  constructor(projectToken: string, host: string, context: () => ScrubContext) {
    this.projectToken = projectToken;
    this.host = host;
    this.context = context;
  }

  /** @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink.start */
  start(superProperties: Record<string, AnalyticsValue>): void {
    this.wanted = true;
    void this.loaded().then((sdk) => {
      if (sdk === undefined || !this.wanted) return;
      // Switched back on in the same page after a stop: a new installation, by a new id. `reset`
      // is safe here, at a yes — with flags off it asks nothing; at the no it would be a write
      // under a fresh id.
      if (this.forgotten) {
        // Another page switched them on and made the id: take it, so the browser stays one
        // installation. Only where it has none stored yet is one made here.
        sdk.persistence?.load();
        if (!this.followsOtherPage || sdk.persistence?.props.distinct_id === undefined) {
          sdk.reset(true);
        }
        this.forgotten = false;
      }
      this.followsOtherPage = false;
      // A switch-off at an earlier visit is kept by the SDK too, and would win over switching
      // back on since.
      sdk.opt_in_capturing({ captureEventName: false });
      sdk.register(superProperties);
    });
  }

  /** @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink.stop */
  stop(): void {
    this.wanted = false;
    if (this.sdk === undefined) return;
    void this.sdk.then((sdk) => {
      if (sdk === undefined || this.wanted) return;
      // Not `reset`: it writes a fresh id, and in another configuration asks for flags under it —
      // at the moment the user said no. Opted out, nothing more is queued; then what is not sent
      // yet and the stored id go. `opt_out_persistence_by_default` keeps the opt-out itself in
      // memory: the next visit does not load the SDK at all.
      sdk.opt_out_capturing();
      dropUnsent(sdk);
      for (const persistence of [sdk.persistence, sdk.sessionPersistence]) {
        persistence?.clear();
        persistence?.remove();
      }
      this.forgotten = true;
    });
  }

  /** @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink.capture */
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

/**
 * The events captured and not sent yet, dropped. The SDK keeps them in memory, in queues it does
 * not expose; a version that names them otherwise leaves them, and opted out they are all it can
 * still send.
 */
function dropUnsent(sdk: PostHog): void {
  for (const queue of [sdk._requestQueue, sdk._retryQueue] as unknown[]) {
    const held = queue as { _queue?: unknown } | undefined;
    if (held !== undefined && Array.isArray(held._queue)) held._queue = [];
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
    // Opted out, nothing is kept, the opt-out included.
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
