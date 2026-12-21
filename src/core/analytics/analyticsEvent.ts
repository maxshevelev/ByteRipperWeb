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
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.findStep
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.searchResults
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.noteAction
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.mcpToolCalls
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.settingsState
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
  /**
   * A new search was started from the Find bar (not a step through the matches of one already
   * found). `masked` for a search of bytes: whether the pattern has `??` in it. `smartAs` and
   * `encoding` for Smart Search: what the text was taken as, and the encoding the first match was
   * found in (`none` when nothing was).
   */
  | {
      readonly kind: "findUsed";
      readonly findKind: FindKind;
      readonly masked?: boolean;
      readonly smartAs?: SmartAs;
      readonly encoding?: FoundEncoding;
    }
  /** ‹ ›, Return or ⌘G stepped through the matches of the search in hand. */
  | { readonly kind: "findStep"; readonly direction: StepDirection }
  /** The Find bar's results table: shown, or a row of it clicked. */
  | { readonly kind: "searchResults"; readonly action: ResultsAction }
  /** Something done with the annotations by hand. */
  | { readonly kind: "noteAction"; readonly action: NoteAction }
  /** How many times an agent called one tool since the last summary, and through which client. */
  | {
      readonly kind: "mcpToolCalls";
      readonly tool: string;
      readonly calls: number;
      readonly client: AgentClient;
    }
  /** The settings in force, once a launch. */
  | { readonly kind: "settingsState"; readonly state: SettingsState }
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
export type CommandRoute = "menu" | "key" | "toolbar";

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
 * What Smart Search took its text as.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.SmartAs
 */
export type SmartAs = "hex" | "guid" | "text";

/**
 * The encoding a search found its first match in; `none` when nothing was found.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.FoundEncoding
 */
export type FoundEncoding = "hex" | "guid" | "ascii" | "utf8" | "utf16le" | "utf16be" | "none";

/**
 * Which way a step went.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.StepDirection
 */
export type StepDirection = "next" | "previous";

/**
 * What was done with the results table.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.ResultsAction
 */
export type ResultsAction = "shown" | "row_clicked";

/**
 * What was done with the annotations: one made by hand, a card moved to another place in the
 * list, cards removed, a card's place in the file shown, the Annotations window opened from its
 * button or the menu.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.NoteAction
 */
export type NoteAction = "add" | "move" | "delete" | "reveal" | "window_opened";

/**
 * The MCP client an agent works through, by what it calls itself.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.AgentClient
 */
export type AgentClient = "claude-code" | "codex" | "cursor" | "other";

/**
 * The client a name names; anything not one of the three is `other` — the name itself is never
 * sent.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.AgentClient.init
 */
export function agentClient(clientName: string | undefined): AgentClient {
  const name = (clientName ?? "").toLowerCase();
  if (name.includes("claude-code") || name.includes("claude code")) return "claude-code";
  if (name.includes("codex")) return "codex";
  if (name.includes("cursor")) return "cursor";
  return "other";
}

/**
 * A property value: a string, a flag or a number — what any analytics service takes, and nothing
 * richer.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsValue
 */
export type AnalyticsValue = string | boolean | number;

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
    case "findStep":
      return "find_step";
    case "searchResults":
      return "search_results";
    case "noteAction":
      return "note_action";
    case "mcpToolCalls":
      return "mcp_tool_calls";
    case "settingsState":
      return "settings_state";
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
    case "findUsed": {
      const result: Record<string, AnalyticsValue> = { kind: event.findKind };
      if (event.masked !== undefined) result.masked = event.masked;
      if (event.smartAs !== undefined) result.smart_as = event.smartAs;
      if (event.encoding !== undefined) result.encoding = event.encoding;
      return result;
    }
    case "findStep":
      return { direction: event.direction };
    case "searchResults":
    case "noteAction":
      return { action: event.action };
    case "mcpToolCalls":
      return { tool: event.tool, calls: event.calls, client: event.client };
    case "settingsState":
      return settingsStateProperties(event.state);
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
    case "mcpToolCalls":
      return isIdentifier(event.tool) && Number.isInteger(event.calls) && event.calls > 0;
    case "fileOpened":
    case "findUsed":
    case "findStep":
    case "searchResults":
    case "noteAction":
    case "settingsState":
      return true;
  }
}

/**
 * What makes a repeat of this event within `Analytics.repeatInterval` count once — a key held or
 * tapped in a run — or undefined for an event that always counts.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#AnalyticsEvent.foldKey
 */
export function foldKey(event: AnalyticsEvent): string | undefined {
  switch (event.kind) {
    case "commandUsed":
      return `command:${event.command}`;
    case "findStep":
      return `find_step:${event.direction}`;
    case "searchResults":
      return event.action === "row_clicked" ? "search_results:row_clicked" : undefined;
    default:
      return undefined;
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

/**
 * A count as the statistics send it: the number itself up to 10, and `over_10` above — fine where
 * most users are, one bucket for the rest.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#CountBucket
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#CountBucket.value
 */
export function countBucket(count: number): string {
  return count > 10 ? "over_10" : String(Math.max(Math.trunc(count), 0));
}

/**
 * The settings in force, sent once a launch (`settings_state`): flags, the app's own choices, and
 * counts as `countBucket`s — never a path, a server's address or a font's name.
 *
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#SettingsState
 * @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#SettingsState.init
 * @upstream-differs a setting this edition does not have is left out rather than sent with a
 * made-up value: the browser has no session to restore, no agent, no project and no Code panel's
 * New marks, and the readiness circle's switch is not sent yet (`settingsStateNow`,
 * `src/state/usageReports.ts`)
 */
export interface SettingsState {
  readonly languageExplicit: boolean;
  readonly theme: "system" | "light" | "dark";
  readonly appearance: "light" | "dark";
  readonly sessionRestore?: boolean;
  readonly agentEnabled?: boolean;
  readonly agentEdits?: boolean;
  readonly agentLaunchesApp?: boolean;
  readonly agentKeptDumps?: number;
  readonly reviewReadiness?: boolean;
  readonly newMarks?: boolean;
  readonly layout: "left_right" | "top_bottom";
  readonly wordSize: 1 | 2 | 4 | 8;
  readonly warnShiftingEdits?: boolean;
  readonly undoHistoryMiB?: number;
  readonly undoSteps?: number;
  readonly patternsScope?: "local" | "shared";
  readonly patternsCount: number;
  readonly notesByPerson: number;
  readonly notesByAgent: number;
  readonly projectOpen?: boolean;
}

/** @upstream Packages/Analytics/Sources/Analytics/AnalyticsEvent.swift#SettingsState.properties */
function settingsStateProperties(state: SettingsState): Record<string, AnalyticsValue> {
  const result: Record<string, AnalyticsValue> = {
    language_explicit: state.languageExplicit,
    theme: state.theme,
    appearance: state.appearance,
    layout: state.layout,
    word_size: state.wordSize,
    patterns_count: countBucket(state.patternsCount),
    notes_by_person: countBucket(state.notesByPerson),
    notes_by_agent: countBucket(state.notesByAgent),
  };
  const optional: [string, AnalyticsValue | undefined][] = [
    ["session_restore", state.sessionRestore],
    ["agent_enabled", state.agentEnabled],
    ["agent_edits", state.agentEdits],
    ["agent_launches_app", state.agentLaunchesApp],
    ["agent_kept_dumps", state.agentKeptDumps],
    ["review_readiness", state.reviewReadiness],
    ["new_marks", state.newMarks],
    ["warn_shifting_edits", state.warnShiftingEdits],
    ["undo_history_mib", state.undoHistoryMiB],
    ["undo_steps", state.undoSteps],
    ["patterns_scope", state.patternsScope],
    ["project_open", state.projectOpen],
  ];
  for (const [key, value] of optional) if (value !== undefined) result[key] = value;
  return result;
}
