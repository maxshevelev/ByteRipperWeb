/**
 * One thing the app may report about how it is used — the whole list (`Design/ANALYTICS.md` in
 * ByteRipper, ported word for word: the same names, properties and values, so the two editions'
 * numbers read side by side in one PostHog project).
 *
 * Every value an event carries is one of the app's own identifiers or a bucket. Nothing here can
 * hold a file name, a path, a byte, an address, a search text or anything else the user typed: a
 * case that could would be a breach of what the Settings caption and the help promise.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.commandUsed
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.fileOpened
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.toolOpened
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.findUsed
 */
export type AnalyticsEvent =
  /** A command of the menu was given, by its `MenuCommandID`, from the menu or by its key. */
  | { readonly kind: "commandUsed"; readonly command: string; readonly via: CommandRoute }
  /** A file was opened into a pane; `comparing` when both panes hold a file afterwards. */
  | { readonly kind: "fileOpened"; readonly size: FileSizeBucket; readonly comparing: boolean }
  /** A tool-module was chosen for a pane, by its identifier (`dev.maxik.tool.fit`). */
  | { readonly kind: "toolOpened"; readonly tool: string }
  /** A new search was started from the Find bar (not a step through one already found). */
  | { readonly kind: "findUsed"; readonly findKind: FindKind };

/**
 * How a command reached the app.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.CommandRoute
 */
export type CommandRoute = "menu" | "key";

/**
 * What the Find bar was asked for — its kind, never its text: hex bytes (masked or not), Smart
 * Search, or text in the code panel.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.FindKind
 * @upstream-differs `code` stays in the list though the web has no code panel yet, so the two
 * editions' values stay one set
 */
export type FindKind = "pattern" | "smart" | "code";

/**
 * A property value: what PostHog's properties may hold, and nothing richer.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsValue
 */
export type AnalyticsValue = string | boolean;

/**
 * The event's name, as PostHog lists it.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.name
 */
export function eventName(event: AnalyticsEvent): string {
  switch (event.kind) {
    case "commandUsed":
      return "command_used";
    case "fileOpened":
      return "file_opened";
    case "toolOpened":
      return "tool_opened";
    case "findUsed":
      return "find_used";
  }
}

/**
 * The event's properties.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.properties
 */
export function eventProperties(event: AnalyticsEvent): Record<string, AnalyticsValue> {
  switch (event.kind) {
    case "commandUsed":
      return { command: event.command, via: event.via };
    case "fileOpened":
      return { size: event.size, comparing: event.comparing };
    case "toolOpened":
      return { tool: event.tool };
    case "findUsed":
      return { kind: event.findKind };
  }
}

/**
 * Whether the event may be sent: the identifiers it carries look like the app's own. A guard
 * against a caller passing something else — a title, a path — in the place of an identifier;
 * such an event is dropped.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.isWellFormed
 */
export function isWellFormed(event: AnalyticsEvent): boolean {
  switch (event.kind) {
    case "commandUsed":
      return event.command.startsWith("menu.") && isIdentifier(event.command);
    case "toolOpened":
      return isIdentifier(event.tool);
    case "fileOpened":
    case "findUsed":
      return true;
  }
}

/**
 * Lower-case ASCII letters, digits, `.`, `-` and `_`, at most 64.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.isIdentifier
 */
export function isIdentifier(text: string): boolean {
  return /^[a-z0-9._-]{1,64}$/.test(text);
}

/**
 * The size of an opened file, by the sizes flash chips come in: an EC or a small SPI chip, then
 * 4, 8, 16 and 32 MiB BIOS chips, then anything larger. A bound is inclusive, so a 16 MiB dump is
 * `up_to_16mb`.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#FileSizeBucket
 */
export type FileSizeBucket =
  | "up_to_1mb"
  | "up_to_4mb"
  | "up_to_8mb"
  | "up_to_16mb"
  | "up_to_32mb"
  | "over_32mb";

/** @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#FileSizeBucket.init */
export function fileSizeBucket(bytes: number): FileSizeBucket {
  const mib = 1024 * 1024;
  if (bytes <= mib) return "up_to_1mb";
  if (bytes <= 4 * mib) return "up_to_4mb";
  if (bytes <= 8 * mib) return "up_to_8mb";
  if (bytes <= 16 * mib) return "up_to_16mb";
  if (bytes <= 32 * mib) return "up_to_32mb";
  return "over_32mb";
}
