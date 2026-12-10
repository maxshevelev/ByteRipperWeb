import {
  type AnalyticsEvent,
  type AnalyticsValue,
  eventName,
  eventProperties,
  isWellFormed,
} from "@/core/analytics/analyticsEvent";

/**
 * Where events go: PostHog in the app (`postHogSink`), a list in the tests.
 *
 * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#AnalyticsSink
 * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#AnalyticsSink.start
 * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#AnalyticsSink.stop
 * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#AnalyticsSink.capture
 */
export interface AnalyticsSink {
  /** Sending may begin; called again with the super properties when they change. */
  start(superProperties: Record<string, AnalyticsValue>): void;
  /** Sending stops, and what identifies this installation is forgotten. */
  stop(): void;
  capture(name: string, properties: Record<string, AnalyticsValue>): void;
}

/**
 * The one gate every event passes: nothing reaches the sink while the user has switched
 * statistics off, an event that is not well formed is dropped, and a key held down counts once.
 *
 * On unless switched off: only an explicit `false` stops sending.
 *
 * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics
 * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.init
 * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.now
 * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.lastCommand
 * @upstream-differs the switch is handed in by the caller, which keeps it in the settings store:
 * the web's store is read asynchronously, so the gate holds the value rather than its storage
 */
export class Analytics {
  /**
   * A command given again within this time is a key held down or tapped in a run — ⌘G through
   * the matches, ⌘Z through the history — and counts once.
   *
   * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.repeatInterval
   */
  static readonly repeatInterval = 2000;

  private sink: AnalyticsSink | undefined;
  private enabled = true;
  private superProperties: Record<string, AnalyticsValue> = {};
  private lastCommand: { readonly id: string; readonly at: number } | undefined;
  /** The clock, in milliseconds, for the tests of the repeat rule. */
  now: () => number = () => Date.now();

  /**
   * Configures the gate. Called once at launch; `sink` is undefined when the build carries no
   * project token, runs the tests or the dev server, and then nothing is sent.
   *
   * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.configure
   * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.shared
   */
  configure(options: {
    readonly sink: AnalyticsSink | undefined;
    readonly enabled: boolean;
    readonly superProperties: Record<string, AnalyticsValue>;
  }): void {
    this.sink = options.sink;
    this.enabled = options.enabled;
    this.superProperties = { ...options.superProperties };
    if (this.enabled) this.sink?.start(this.superProperties);
  }

  /**
   * Whether statistics are sent: true unless the user switched them off.
   *
   * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.isEnabled
   */
  get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * The switch, turned: starts or stops sending at once.
   *
   * @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.setEnabled
   */
  setEnabled(value: boolean): void {
    if (this.enabled === value) return;
    this.enabled = value;
    if (value) this.sink?.start(this.superProperties);
    else this.sink?.stop();
  }

  /**
   * A super property changed — the interface's language, which the web switches without a
   * relaunch: sent with every event from now on.
   *
   * @web-only upstream's language changes with a relaunch, which configures the gate again
   */
  setSuperProperties(properties: Record<string, AnalyticsValue>): void {
    this.superProperties = { ...this.superProperties, ...properties };
    if (this.enabled) this.sink?.start(this.superProperties);
  }

  /** @upstream Packages/Analytics/Sources/Analytics/Analytics.swift#Analytics.record */
  record(event: AnalyticsEvent): void {
    const sink = this.sink;
    if (!this.enabled || sink === undefined || !isWellFormed(event)) return;
    if (event.kind === "commandUsed") {
      const time = this.now();
      const last = this.lastCommand;
      this.lastCommand = { id: event.command, at: time };
      if (
        last !== undefined &&
        last.id === event.command &&
        time - last.at < Analytics.repeatInterval
      ) {
        return;
      }
    }
    sink.capture(eventName(event), eventProperties(event));
  }
}

/** The gate the app reports through; sends nothing until configured with a sink. */
export const analytics = new Analytics();
