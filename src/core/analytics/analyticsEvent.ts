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
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.toolAction
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.findUsed
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.helpPageViewed
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.helpTermViewed
 */
export type AnalyticsEvent =
  /** A command of the menu was given, by its `MenuCommandID`, from the menu or by its key. */
  | { readonly kind: "commandUsed"; readonly command: string; readonly via: CommandRoute }
  /** A file was opened into a pane; `comparing` when both panes hold a file afterwards. */
  | { readonly kind: "fileOpened"; readonly size: FileSizeBucket; readonly comparing: boolean }
  /**
   * A tool-module was chosen for a pane, by its identifier (`dev.maxik.tool.fit`), from the Tools
   * menu, by its key, or from the Tools pull-down in the toolbar.
   */
  | { readonly kind: "toolOpened"; readonly tool: string; readonly via: ToolRoute }
  /**
   * Something done inside a tool-module: `action` is the module's own name for it
   * (`node_search`), `option` which of several (`summary`, a filter), `on` what a switch was set to.
   */
  | {
      readonly kind: "toolAction";
      readonly tool: string;
      readonly action: string;
      readonly option?: string;
      readonly on?: boolean;
    }
  /** A new search was started from the Find bar (not a step through one already found). */
  | { readonly kind: "findUsed"; readonly findKind: FindKind }
  /**
   * A page of the help was shown in its window — a topic by its id (`usage-statistics`), a
   * glossary entry as `term.<id>` — and how the user got there.
   */
  | { readonly kind: "helpPageViewed"; readonly page: string; readonly via: HelpRoute }
  /** A glossary entry was shown in a popover by the `?` beside a panel's detail list, by its id (`fpt`). */
  | { readonly kind: "helpTermViewed"; readonly term: string };

/**
 * How a page of the help was reached: a `?` in a panel, a form or a dialog; the Help menu; a
 * term's popover (its Open in Help, or a link in it); the help's contents list; a result of the
 * help's search; a link in a page; Back or Forward.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.HelpRoute
 */
export type HelpRoute = "button" | "menu" | "popover" | "contents" | "search" | "link" | "history";

/**
 * How a command reached the app.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.CommandRoute
 */
export type CommandRoute = "menu" | "key";

/**
 * How a tool was chosen.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.ToolRoute
 */
export type ToolRoute = "menu" | "key" | "toolbar";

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
 * A property value: a string or a flag — what any analytics service takes, and nothing richer.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsValue
 */
export type AnalyticsValue = string | boolean;

/**
 * The event's name, as the analytics service lists it.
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
    case "toolAction":
      return "tool_action";
    case "findUsed":
      return "find_used";
    case "helpPageViewed":
      return "help_page_viewed";
    case "helpTermViewed":
      return "help_term_viewed";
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
      return { tool: event.tool, via: event.via };
    case "toolAction": {
      const result: Record<string, AnalyticsValue> = { tool: event.tool, action: event.action };
      if (event.option !== undefined) result.option = event.option;
      if (event.on !== undefined) result.on = event.on;
      return result;
    }
    case "findUsed":
      return { kind: event.findKind };
    case "helpPageViewed":
      return { page: event.page, via: event.via };
    case "helpTermViewed":
      return { term: event.term };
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
    case "toolAction":
      return (
        isIdentifier(event.tool) &&
        isIdentifier(event.action) &&
        (event.option === undefined || isIdentifier(event.option))
      );
    case "helpPageViewed":
      return isIdentifier(event.page);
    case "helpTermViewed":
      return isIdentifier(event.term);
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
