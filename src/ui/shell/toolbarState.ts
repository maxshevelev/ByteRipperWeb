import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { recordUsage, runningRowFrom } from "@/state/usageStatistics";
import type { MenuEntry } from "@/ui/shell/menuModel";
import type { ToolbarItemId } from "@/ui/shell/toolbarModel";

/**
 * What a tab's toolbar shows, as data: the page that owns the state works it out, and whatever
 * draws the toolbar draws it from this — the page itself in a browser, the shell's one toolbar for
 * the window in the desktop shell (`Design/DESKTOP_TABS.md`, T8), which hands it over from the
 * selected tab as it hands over its menu. Nothing in it is a function, so it crosses to the shell
 * as it is; a control's action goes back as a {@link ToolbarCommand}.
 *
 * @web-only upstream's toolbar is the window's own NSToolbar
 */
export interface ToolbarState {
  /** The items in order, each with whether it can be used now. */
  readonly items: readonly ToolbarStateItem[];
  /** The tool-module in force, by its name; nothing at rest, which reads "Tools". */
  readonly toolTitle?: string | undefined;
  /** The Tools pull-down's rows. */
  readonly tools: readonly ToolbarMenuRow[];
  /** The help's pull-down's rows. */
  readonly help: readonly ToolbarMenuRow[];
  readonly findShown: boolean;
  readonly wordSize: number;
  readonly back: boolean;
  readonly forward: boolean;
  readonly previousDifference: boolean;
  readonly nextDifference: boolean;
  /** The agent's notes nobody has looked at, counted on the Annotations button. */
  readonly unseenNotes: number;
  readonly agent: {
    readonly connected: boolean;
    readonly failure: boolean;
    /** At work: the dot blinks on the button. */
    readonly active: boolean;
    readonly pressed: boolean;
    readonly title: string;
  };
  /**
   * The analysis server's cloud (`codeServerToolbarState`), while a server is chosen in the
   * desktop shell; nothing otherwise, and then the bar has no such item.
   */
  readonly server?:
    | {
        readonly symbol: "icloud" | "exclamationmark.icloud" | "xmark.icloud.fill";
        readonly tone: "quiet" | "caution" | "bad";
        readonly pulsing: boolean;
        /** The tooltip, which is also its name to a screen reader. */
        readonly title: string;
      }
    | undefined;
  /** The pane arrangement's offer: what a click changes it to. */
  readonly layout: { readonly label: string; readonly toolTip: string; readonly stacked: boolean };
  readonly minimap: boolean;
  /** A tab that has not said its own yet: the toolbar shown before it, every control disabled. */
  readonly inert?: boolean | undefined;
  /**
   * The desktop shell's word, never the page's: a tab of the app's own alone in a window whose
   * strip is hidden, its name and picture shown in the middle of the toolbar.
   */
  readonly title?: { readonly text: string; readonly own: string } | undefined;
  /**
   * The desktop shell's word, never the page's: the selected tab has a dialog up, which is modal
   * to the whole window — the toolbar lies under its shade and takes nothing until it goes.
   */
  readonly modal?: boolean | undefined;
}

export interface ToolbarStateItem {
  readonly id: ToolbarItemId;
  /** Unique in the list: an item may stand in it twice (a space). */
  readonly key: string;
  readonly disabled: boolean;
}

/** A menu's row as data: an action names itself by `id`, which goes back as `menu`'s argument. */
export interface ToolbarMenuRow {
  readonly kind: "action" | "separator" | "heading";
  readonly id?: string | undefined;
  readonly label?: string | undefined;
  readonly shortcut?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly checked?: boolean | undefined;
  readonly exclusive?: boolean | undefined;
  readonly destructive?: boolean | undefined;
  readonly tooltip?: string | undefined;
}

/** What a toolbar control asks of the page that owns the toolbar. */
export type ToolbarCommand =
  | "goTo"
  | "find"
  | "segments"
  | "notes"
  | "wordSize"
  | "back"
  | "forward"
  | "previousDifference"
  | "nextDifference"
  | "agent"
  | "codeAnalysisSettings"
  | "paneLayout"
  | "toggleMinimap"
  | "menu";

export const TOOLBAR_COMMANDS: readonly ToolbarCommand[] = [
  "goTo",
  "find",
  "segments",
  "notes",
  "wordSize",
  "back",
  "forward",
  "previousDifference",
  "nextDifference",
  "agent",
  "codeAnalysisSettings",
  "paneLayout",
  "toggleMinimap",
  "menu",
];

/** Runs a toolbar command: `arg` is the word size chosen, or the menu row's id. */
export type RunToolbar = (command: ToolbarCommand, arg?: string) => void;

/**
 * The menu bar's command a toolbar button gives, for the ones whose action is a command's: Back,
 * Forward, Go To, Find, Segments, Annotations, the differences, the pane layout, the minimap.
 * None for the word size, the Agent button and the pull-downs, whose rows count on their own.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.commandID
 * @upstream-differs a table of the toolbar's own commands, where upstream looks the button's
 * action up in the menu bar
 */
const TOOLBAR_MENU_COMMANDS: Partial<Record<ToolbarCommand, string>> = {
  goTo: MenuCommandID.goTo,
  find: MenuCommandID.find,
  segments: MenuCommandID.segments,
  notes: MenuCommandID.notes,
  back: MenuCommandID.back,
  forward: MenuCommandID.forward,
  previousDifference: MenuCommandID.previousDifference,
  nextDifference: MenuCommandID.nextDifference,
  paneLayout: MenuCommandID.paneLayout,
  toggleMinimap: MenuCommandID.minimap,
};

/**
 * A toolbar button was pressed: counted as the menu bar's command it gives, from the toolbar —
 * and the Annotations button as the window opened, as its menu item is.
 *
 * @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.toolbarAction
 * @upstream ByteRipperApp/App/AppMain.swift#ByteRipperApplication.sendAction
 */
export function recordToolbarCommand(command: ToolbarCommand): void {
  const id = TOOLBAR_MENU_COMMANDS[command];
  if (id !== undefined) recordUsage({ kind: "commandUsed", command: id, via: "toolbar" });
  if (command === "notes") recordUsage({ kind: "noteAction", action: "window_opened" });
}

/**
 * `entries` as rows, each action's `onSelect` kept in `actions` under the row's id: the menu
 * crosses as data and its rows come back by id.
 */
export function encodeMenu(
  prefix: string,
  entries: readonly MenuEntry[],
  actions: Map<string, () => void>
): ToolbarMenuRow[] {
  return entries.map((entry, index): ToolbarMenuRow => {
    if (entry.kind === "separator") return { kind: "separator" };
    if (entry.kind === "heading") return { kind: "heading", label: entry.label };
    const id = `${prefix}:${index}`;
    const { command } = entry;
    actions.set(id, () => {
      // The toolbar's Tools pull-down: its rows carry the Tools menu's ids but are counted as the
      // tool chosen from the toolbar, not as commands.
      if (prefix === "tools") {
        runningRowFrom("toolbar", () => entry.onSelect());
        return;
      }
      entry.onSelect();
      // A command of the menu, chosen from the toolbar's pull-down: by its id, from the menu.
      if (command !== undefined) recordUsage({ kind: "commandUsed", command, via: "menu" });
    });
    return {
      kind: "action",
      id,
      label: entry.label,
      shortcut: entry.shortcut,
      disabled: entry.disabled,
      checked: entry.checked,
      exclusive: entry.exclusive,
      destructive: entry.destructive,
      tooltip: entry.tooltip,
    };
  });
}

/** Rows back as a menu whose actions run through `run`; every row greyed where `inert`. */
export function decodeMenu(
  rows: readonly ToolbarMenuRow[],
  run: RunToolbar,
  inert = false
): MenuEntry[] {
  return rows.map((row): MenuEntry => {
    if (row.kind === "separator") return { kind: "separator" };
    if (row.kind === "heading") return { kind: "heading", label: row.label ?? "" };
    const id = row.id ?? "";
    return {
      label: row.label ?? "",
      shortcut: row.shortcut,
      disabled: inert || row.disabled === true,
      checked: row.checked,
      exclusive: row.exclusive,
      destructive: row.destructive,
      tooltip: row.tooltip,
      onSelect: () => run("menu", id),
    };
  });
}

/** `state` with every control disabled: the toolbar of a tab that has not said its own yet. */
export function inertToolbar(state: ToolbarState): ToolbarState {
  return {
    ...state,
    inert: true,
    items: state.items.map((item) => ({ ...item, disabled: true })),
  };
}
