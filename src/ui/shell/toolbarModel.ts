import { L } from "@/core/localization/localization";
import type { PaneLayout } from "@/state/workspaceStore";

/**
 * What the toolbar carries, in what order, and when each item can act —
 * everything about it that is not drawing, so it can be checked without a DOM.
 */

/**
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.tools
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.goTo
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.find
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.segments
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.wordSize
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.diffNavigation
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.previousDifference
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.nextDifference
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.historyNavigation
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.navigateBack
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.navigateForward
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.filesIdentical
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.paneLayout
 * @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.toggleMinimap
 * @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#NSToolbarItem.Identifier
 * @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#NSToolbarItem.Identifier.analysisServer
 */
export type ToolbarItemId =
  | "tools"
  | "historyNavigation"
  | "goTo"
  | "find"
  | "segments"
  | "notes"
  | "wordSize"
  | "diffNavigation"
  | "filesIdentical"
  | "help"
  | "analysisServer"
  | "agentWindow"
  | "paneLayout"
  | "toggleMinimap"
  | "space"
  | "flexibleSpace";

/**
 * Two groups, and the flexible space between them pins the right-hand one to
 * the edge. Left: Tools, on the side its panel opens from; the commands that
 * act on the dump in the active pane; the one control that carries a state —
 * the word size. Right: the difference plaque, the pane arrangement, the
 * minimap. No insert-mode toggle: a pane's status line already says which mode
 * it is in and is what flips it, and a second control in the window chrome
 * could only ever speak for the active pane (§24.2).
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.toolbarDefaultItemIdentifiers
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.defaultItemIdentifiers
 */
export const TOOLBAR_DEFAULT_ITEMS: readonly ToolbarItemId[] = [
  "tools",
  "space",
  // Back and Forward come next, on their own between two spaces: they move through where the
  // user has been, not through the dump (§10.6).
  "historyNavigation",
  "space",
  "goTo",
  "find",
  "segments",
  "space",
  "wordSize",
  "flexibleSpace",
  "diffNavigation",
  "space",
  "help",
  "space",
  "paneLayout",
  "space",
  "toggleMinimap",
];

/** The items sent to the panel in front, in a tab with a dock. */
const OF_A_PANE: readonly ToolbarItemId[] = ["goTo", "find", "segments", "tools"];

/**
 * The toolbar of a tab of the app's own — the Annotations, the Agent, Intel CPUID Lookup, the
 * Analysis Server — in the desktop shell: the dumps' items, so the bar keeps its shape whichever tab is in front, with what
 * acts on a dump disabled — and without the difference arrows, the pane arrangement and the
 * minimap's switch, which have nothing to stand for there (upstream's 72be2c0e). The Annotations button, the help book and the Agent
 * button (while the service is on) work, and Back and Forward in the Annotations' tab, through its
 * own stops (`notesNavigation`); in a tab with no history they stay disabled. In a tab with a dock
 * — `pane` given — Tools, Go To, Find and Segments act on the panel in front.
 *
 * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar
 * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.toolbarDefaultItemIdentifiers
 * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.toolbar
 * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.syncAgentItem
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.syncAgentItem
 * @upstream ByteRipperApp/Window/AppTabWindow.swift#InactiveToolbarTarget
 */
export function appTabToolbarItems(
  agent = false,
  history = false,
  server = false,
  pane?: ToolbarContext
): { readonly id: ToolbarItemId; readonly enabled: boolean }[] {
  const working: readonly ToolbarItemId[] = [
    "notes",
    "help",
    "analysisServer",
    "agentWindow",
    ...(history ? (["historyNavigation"] as const) : []),
  ];
  const left: readonly ToolbarItemId[] = ["diffNavigation", "paneLayout", "toggleMinimap"];
  const ids = toolbarItems(false, false, agent, true, server).filter((id) => !left.includes(id));
  // A space with nothing after it, where the dropped items stood, goes with them.
  while (ids.at(-1) === "space") ids.pop();
  return ids.map((id) => ({
    id,
    enabled:
      working.includes(id) ||
      (pane !== undefined && OF_A_PANE.includes(id) && toolbarItemEnabled(id, pane)),
  }));
}

/**
 * The items on screen. The difference block is carried only in a comparison —
 * a pair of buttons that can never do anything still reads as something the
 * window offers — and there, when the files hold no differences at all, the
 * "Files are identical" badge takes its slot.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.syncDiffNavigationToolbarItem
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.applyDiffNavigationToolbarItem
 */
export function toolbarItems(
  comparison: boolean,
  identical: boolean,
  agent = false,
  notes = false,
  server = false
): ToolbarItemId[] {
  return TOOLBAR_DEFAULT_ITEMS.flatMap((id): ToolbarItemId[] => {
    // The Annotations button, right after Segments, where the annotations are a window of their
    // own — the desktop shell's (D7c); a browser's are a pill in the dock.
    // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeNotesItem
    if (id === "segments") return notes ? ["segments", "notes"] : ["segments"];
    // The Agent button sits between the help book and the pane arrangement, each with a space of
    // its own on either side, while the agent service is switched on: a door to a window about a
    // service that is not there would open onto "Switched off." and nothing else.
    // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.syncAgentToolbarItem
    // @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.agentWindow
    //
    // The analysis server's cloud stands right after the help book, with a space of its own,
    // while a server is chosen in the desktop shell; the Agent button's space then follows it.
    // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#NSToolbar
    // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#NSToolbar.syncAnalysisServerItem
    // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#NSToolbar.agentItemIndex
    // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.analysisServerItem
    // @upstream-differs worked out with the rest of the items on each change, where upstream
    // inserts the item into a toolbar that is there and takes it out again
    if (id === "help") {
      return [
        "help",
        ...(server ? (["space", "analysisServer"] as const) : []),
        ...(agent ? (["space", "agentWindow"] as const) : []),
      ];
    }
    if (id !== "diffNavigation") return [id];
    if (!comparison) return [];
    return [identical ? "filesIdentical" : "diffNavigation"];
  });
}

/**
 * Whether the plaque shows the badge, given what it showed before. Only a
 * finished comparison decides it: while a rebuild runs the outcome is unknown,
 * and falling back to the arrows for the build's duration is what made the
 * plaque flicker on every edit.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.showsIdenticalBadge
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.updateIdenticalBadgeState
 */
export function identicalBadgeAfter(
  previous: boolean,
  comparison: { readonly status: string; readonly differingBytes: number }
): boolean {
  return comparison.status === "ready" ? comparison.differingBytes === 0 : previous;
}

/**
 * What the pane-layout item offers: the arrangement a click will produce,
 * named by its icon and said in words by its tooltip.
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makePaneLayoutItem
 */
export function paneLayoutOffer(layout: PaneLayout): {
  readonly next: PaneLayout;
  readonly label: string;
  readonly toolTip: string;
} {
  return layout === "sideBySide"
    ? { next: "stacked", label: L("Stack Panes"), toolTip: L("Stack the panes") }
    : {
        next: "sideBySide",
        label: L("Side-by-Side Panes"),
        toolTip: L("Place the panes side by side"),
      };
}

export interface ToolbarContext {
  /** A file is open in the pane in front: the part of the panel that is up, or the active pane. */
  readonly activeOpen: boolean;
  /** Both panes are open. */
  readonly comparison: boolean;
  /**
   * The surface in front may show a map: not a code screen, which is functions and code.
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.minimapAllowed
   */
  readonly minimapAllowed: boolean;
  /**
   * The surface in front may have a tool-module: not a code screen, whose function list is its
   * structure.
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.toolSelectionAllowed
   */
  readonly toolsAllowed: boolean;
  /** Where difference navigation has somewhere to go from the caret. */
  readonly navigation: { readonly previousDifference: boolean; readonly nextDifference: boolean };
  /** Whether Back and Forward have somewhere to go (§10.6). */
  readonly history: { readonly back: boolean; readonly forward: boolean };
}

/**
 * Whether an item can act. The document commands and Tools need a dump in the
 * active pane; the arrows need a change in their direction; the arrangement
 * needs two panes; the word size is a view setting, live on an empty window, and
 * the minimap is not — with no file in front there is no map to draw, and the
 * toggle has nothing to switch. A panel up over a window with no file has its
 * own map, which the toggle shows and hides.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.validateToolbarItem
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.validateToolbarItem
 * @upstream ByteRipperApp/App/MainWindowController.swift#ControlToolbarItem
 * @upstream ByteRipperApp/App/MainWindowController.swift#ControlToolbarItem.validate
 */
export function toolbarItemEnabled(
  id: ToolbarItemId | "previousDifference" | "nextDifference" | "navigateBack" | "navigateForward",
  context: ToolbarContext
): boolean {
  switch (id) {
    case "tools":
      // Over a code screen there is no choice of a tool: the screen is the tool.
      return context.activeOpen && context.toolsAllowed;
    case "goTo":
    case "find":
    case "segments":
      return context.activeOpen;
    case "agentWindow":
      return true;
    case "navigateBack":
      return context.history.back;
    case "navigateForward":
      return context.history.forward;
    case "previousDifference":
      return context.navigation.previousDifference;
    case "nextDifference":
      return context.navigation.nextDifference;
    case "paneLayout":
      return context.comparison;
    case "toggleMinimap":
      return context.activeOpen && context.minimapAllowed;
    default:
      return true;
  }
}
