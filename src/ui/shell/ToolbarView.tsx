import { L } from "@/core/localization/localization";
import { WORD_SIZES, wordSizeTitle } from "@/render/hexGrid/hexLayout";
import { CpuidGlyph } from "@/ui/cpuidLookup/CpuidGlyph";
import { HelpGlyph } from "@/ui/help/HelpGlyph";
import { NotesGlyph } from "@/ui/notes/NotesGlyph";
import { ChevronShapes } from "@/ui/shell/chevronGlyph";
import { MenuButton } from "@/ui/shell/MenuButton";
import type { MenuSection } from "@/ui/shell/menuModel";
import { SectionMenu } from "@/ui/shell/SectionMenu";
import {
  AgentGlyph,
  BackwardGlyph,
  ChevronLeftGlyph,
  ChevronRightGlyph,
  CloudGlyph,
  FindGlyph,
  ForwardGlyph,
  GoToGlyph,
  IdenticalGlyph,
  MinimapGlyph,
  PaneLayoutGlyph,
  SegmentsGlyph,
  ToolsGlyph,
} from "@/ui/shell/ToolbarIcons";
import type { ToolbarItemId } from "@/ui/shell/toolbarModel";
import { decodeMenu, type RunToolbar, type ToolbarState } from "@/ui/shell/toolbarState";
import { useKeyboardInput } from "@/ui/shell/useKeyboardInput";

/**
 * The toolbar drawn from its state: in a browser by the page that owns it, in the desktop shell
 * by the window's one toolbar, from the selected tab's state (`Design/DESKTOP_TABS.md`, T8) — one
 * code for its look either way. A control's action is a command `run` sends to the owner.
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.toolbar
 * @upstream-differs drawn from data, so the shell can draw a tab's toolbar outside its page
 */
export function ToolbarView({
  state,
  run,
  sections,
}: {
  readonly state: ToolbarState;
  readonly run: RunToolbar;
  /** The browser's ☰ menu, the page's command sections; nothing where the window has a menu bar. */
  readonly sections?: readonly MenuSection[] | undefined;
}) {
  // The word size is the bar's one `<select>`, and a select takes a ring from a
  // tap; the field asks here whether the keyboard was the last input, as the
  // panel header's selector does.
  const keyboardRing = useKeyboardInput();
  const inert = state.inert === true;
  const tools = decodeMenu(state.tools, run, inert);
  const help = decodeMenu(state.help, run, inert);

  /**
   * One toolbar item, drawn for its identifier.
   *
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.toolbarAllowedItemIdentifiers
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.diffNavigationGroup
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.minimapToggleItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.filesIdenticalItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.goToItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.findItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.segmentsItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.wordSizeItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.paneLayoutItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.toolsItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeDiffNavigationGroup
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeFilesIdenticalItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeFilesIdenticalBadgeView
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeWordSizeItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeToolsItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeGoToItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeFindItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeSegmentsItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeMinimapItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeItem
   * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.noToolTitle
   * @upstream-differs elements built on each render from the state, rather than NSToolbarItems cached on the window controller
   */
  const item = (id: ToolbarItemId, key: string, disabled: boolean): React.ReactNode => {
    switch (id) {
      case "space":
        return <span key={key} className="toolbar-space" />;
      case "flexibleSpace":
        return <span key={key} className="toolbar-spacer" />;
      case "tools":
        // The wrench, and the name of the tool-module in force — "Tools" at
        // rest, the picker's own name while no module is running (upstream's
        // `noToolTitle`), so the button always says what the tab is working
        // with rather than going blank. A pull-down, with its chevron: it opens
        // a list to choose from rather than acting at once.
        return (
          <MenuButton
            key={key}
            pullDown
            className="toolbar-tools"
            ariaLabel={L("Tools")}
            title={L("The tool-module this tab is working with")}
            disabled={disabled}
            label={
              <>
                <ToolsGlyph />
                <span>{state.toolTitle ?? L("Tools")}</span>
              </>
            }
            entries={tools}
          />
        );
      case "goTo":
        return (
          <IconButton
            key={key}
            label={L("Go To")}
            title={L("Go to an offset or a bookmark")}
            disabled={disabled}
            onClick={() => run("goTo")}
          >
            <GoToGlyph />
          </IconButton>
        );
      case "find":
        // A switch, not the menu's command: pressing it again closes the bar,
        // and opening it takes nothing from the dump (§11, Use Selection for
        // Find — the command that does is ⌘F and the menu item above it).
        return (
          <IconButton
            key={key}
            label={L("Find")}
            title={L("Find bytes or text")}
            pressed={state.findShown}
            disabled={disabled}
            onClick={() => run("find")}
          >
            <FindGlyph />
          </IconButton>
        );
      case "segments":
        return (
          <IconButton
            key={key}
            label={L("Segments")}
            title={L("The file's cuts and pieces")}
            disabled={disabled}
            onClick={() => run("segments")}
          >
            <SegmentsGlyph />
          </IconButton>
        );
      // The Annotations window, with the count of the agent's notes nobody has looked at on its
      // corner, in the agent's notes' colour — whose they are.
      // help: toolbar.notes
      // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.notesItem
      // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.syncNotesBadge
      case "notes":
        return (
          <IconButton
            key={key}
            label={L("Annotations")}
            title={L("Show the Annotations window")}
            disabled={inert}
            onClick={() => run("notes")}
          >
            <NotesGlyph />
            {state.unseenNotes > 0 ? (
              <span className="toolbar-notes-count">{state.unseenNotes}</span>
            ) : null}
          </IconButton>
        );
      case "wordSize":
        // A native `<select>`, which is the one built-in single-choice list
        // HTML has and is the same control upstream's `NSPopUpButton(pullsDown:
        // false)` is — the option it shows *is* its selection, and the keyboard
        // reaches it for free. Only the bezel is drawn here: the platform's own
        // arrow and inset make the one popup in the bar look like a different
        // family from the buttons beside it, and upstream's popup takes the
        // toolbar's bezel too. So the bezel is `.toolbar-button`'s and the
        // arrow is the chevron every pull-down here wears.
        return (
          <span key={key} className={`toolbar-word-size${keyboardRing ? " is-keyboard" : ""}`}>
            <select
              className="toolbar-select"
              value={state.wordSize}
              disabled={inert}
              onChange={(event) => run("wordSize", event.target.value)}
              // help: menu.view.word-size
              aria-label={L("Word Size")}
              title={L("Bytes per word in the hex grid")}
            >
              {WORD_SIZES.map((size) => (
                <option key={size} value={size}>
                  {wordSizeTitle(size)}
                </option>
              ))}
            </select>
            <svg
              className="menu-chevron"
              width="8"
              height="5"
              viewBox="0 0 8 5"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <ChevronShapes />
            </svg>
          </span>
        );
      // Back and Forward through the tab's navigation history (§10.6): the chevrons Finder has
      // for the same two commands, joined in one block.
      // help: toolbar.history
      // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeHistoryNavigationGroup
      // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.historyNavigationGroup
      case "historyNavigation":
        return (
          <span key={key} className="toolbar-group">
            <IconButton
              label={L("Back")}
              title={L("Go back to where the last jump left")}
              disabled={inert || !state.back}
              onClick={() => run("back")}
            >
              <ChevronLeftGlyph />
            </IconButton>
            <IconButton
              label={L("Forward")}
              title={L("Go forward to where Back left")}
              disabled={inert || !state.forward}
              onClick={() => run("forward")}
            >
              <ChevronRightGlyph />
            </IconButton>
          </span>
        );
      case "diffNavigation":
        return (
          <span key={key} className="toolbar-group">
            <IconButton
              label={L("Prev Diff")}
              title={L("Previous Difference")}
              disabled={inert || !state.previousDifference}
              onClick={() => run("previousDifference")}
            >
              <BackwardGlyph />
            </IconButton>
            <IconButton
              label={L("Next Diff")}
              title={L("Next Difference")}
              disabled={inert || !state.nextDifference}
              onClick={() => run("nextDifference")}
            >
              <ForwardGlyph />
            </IconButton>
          </span>
        );
      case "filesIdentical":
        return (
          <span
            key={key}
            className="toolbar-identical"
            role="status"
            aria-label={L("Files are identical")}
          >
            <IdenticalGlyph />
            {L("Files are identical")}
          </span>
        );
      // The `?`, between the difference plaque and the pane arrangement: the
      // book's door where a reader is already looking, which is at the thing
      // they do not understand rather than in a menu.
      //
      // A pull-down rather than a plain button, because the book has more than
      // one starting point and picking the right one is most of the value — and
      // the list is `helpMenuEntries()`, the same builder the command menu's
      // Help block uses, so the two cannot offer different doors.
      //
      // Nothing to disable: the book is there whatever the workspace holds,
      // which is the same reason upstream's item has no validation.
      //
      // help: toolbar.help
      // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeHelpItem
      // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.helpItem
      // @upstream ByteRipperApp/App/MainWindowController.swift#NSToolbarItem.Identifier.help
      case "help":
        return (
          <MenuButton
            key={key}
            className="toolbar-help"
            label={<HelpGlyph className="help-glyph" />}
            ariaLabel={L("Help", { context: "menu" })}
            title={L("Where to start reading the help book")}
            entries={help}
            disabled={inert}
            pullDown
          />
        );
      // The analysis server's state, while a server is chosen in the desktop shell. It looks like
      // a button, so it is one: a click opens the Analysis Server tab, the server's catalogue.
      // help: toolbar.server
      // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#NSToolbar.makeAnalysisServerItem
      // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.clickAction
      // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.mouseDown
      // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.mouseUp
      // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.accessibilityRole
      // @upstream ByteRipperApp/Pane/CodeServerIndicator.swift#CodeServerIndicator.accessibilityPerformPress
      // @upstream-differs a button element, its name the tooltip, as upstream's accessibility
      // label is; the pulse is CSS, steady where the system asks for reduced motion
      case "analysisServer": {
        const server = state.server;
        if (server === undefined) return null;
        return (
          <button
            key={key}
            type="button"
            className={`toolbar-icon toolbar-server is-${server.tone}${server.pulsing ? " is-pulsing" : ""}`}
            aria-label={server.title}
            title={server.title}
            data-symbol={server.symbol}
            disabled={inert}
            onClick={() => run("analysisServer")}
          >
            <CloudGlyph symbol={server.symbol} />
          </button>
        );
      }
      // The Agent window as a button, while the agent service is switched on.
      // help: toolbar.agent
      // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.agentWindowItem
      // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeAgentWindowItem
      case "agentWindow":
        return (
          <IconButton
            key={key}
            label={L("Agent")}
            title={state.agent.title}
            pressed={state.agent.pressed}
            problem={state.agent.failure}
            disabled={inert}
            onClick={() => run("agent")}
          >
            <AgentGlyph connected={state.agent.connected} />
            {/* @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.agentBadge */}
            {state.agent.active ? <AgentActivityBadge /> : null}
          </IconButton>
        );
      case "paneLayout":
        return (
          <IconButton
            key={key}
            label={state.layout.label}
            title={state.layout.toolTip}
            disabled={disabled}
            onClick={() => run("paneLayout")}
          >
            <PaneLayoutGlyph stacked={state.layout.stacked} />
          </IconButton>
        );
      case "toggleMinimap":
        // The icon and the pressed state say whether the map in front is
        // showing — the panel's when one is up, the workspace's otherwise —
        // since that is the one the click toggles.
        // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.validateToolbarItem
        // @upstream-differs the name stays "Toggle Minimap" and `aria-pressed` carries the state, which is how a toggle button reads to a screen reader; upstream swaps the accessibility description
        return (
          <IconButton
            key={key}
            label={L("Toggle Minimap")}
            title={`${L("Show or hide the minimap")} (Cmd/Ctrl+M)`}
            pressed={state.minimap}
            disabled={disabled}
            onClick={() => run("toggleMinimap")}
          >
            <MinimapGlyph shown={state.minimap} />
          </IconButton>
        );
    }
  };

  return (
    <header className="toolbar">
      {/* The web edition's menu bar, before everything: a page has nowhere else
          to put File, Edit and View. Two levels, as the bar has two places —
          the section names at the first, the open section's commands at the
          second. */}
      {sections === undefined ? null : (
        <SectionMenu
          label={<span className="commands-glyph">☰</span>}
          ariaLabel={L("Commands")}
          title={L("Commands")}
          sections={sections}
        />
      )}
      {state.items.map((one, index) =>
        // The tab's name, between the first flexible space and one more, as upstream's goes in.
        state.title !== undefined &&
        one.id === "flexibleSpace" &&
        state.items.findIndex((other) => other.id === "flexibleSpace") === index
          ? [
              item(one.id, one.key, one.disabled),
              <AppTabTitle
                key="app-tab-title"
                title={state.title}
                connected={state.agent.connected}
              />,
              item("flexibleSpace", `${one.key}-after-title`, false),
            ]
          : item(one.id, one.key, one.disabled)
      )}
    </header>
  );
}

/**
 * The name of a tab of the app's own, with its picture, in the middle of the toolbar while it is
 * alone in a window whose strip of tabs is hidden — the desktop shell's only.
 *
 * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.show
 * @upstream-differs a text in the bar, the shell saying when, where upstream follows its tab group
 */
function AppTabTitle({
  title,
  connected,
}: {
  readonly title: { readonly text: string; readonly own: string };
  readonly connected: boolean;
}) {
  return (
    <span className="toolbar-app-tab-title" title={title.text}>
      {title.own === "notes" ? (
        <NotesGlyph />
      ) : title.own === "agent" ? (
        <AgentGlyph connected={connected} />
      ) : title.own === "cpuid" ? (
        <CpuidGlyph />
      ) : title.own === "analysisServer" ? (
        <CloudGlyph symbol="icloud" />
      ) : null}
      <span className="toolbar-app-tab-title-text">{title.text}</span>
    </span>
  );
}

/**
 * A plain icon button: a glyph, a tooltip, and — for the ones that carry a
 * state — pressed while the state is on.
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.makeCommandItem
 * @upstream-differs a button element; a toggle says its state with aria-pressed
 */
function IconButton({
  label,
  title,
  pressed,
  disabled,
  problem,
  onClick,
  children,
}: {
  readonly label: string;
  readonly title: string;
  readonly pressed?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  /** Drawn in the colour of a problem. */
  readonly problem?: boolean | undefined;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`toolbar-icon${pressed === true ? " is-on" : ""}${problem === true ? " is-problem" : ""}`}
      aria-label={label}
      aria-pressed={pressed}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * A dot on the corner of the toolbar's Agent button that blinks while an agent is at work
 * (`AgentServiceState.active`), in the palette's caution colour, something mid-flight: the person
 * sees that the program is being driven before a view moves under their hands. Steady where the
 * system asks for reduced motion.
 *
 * @upstream ByteRipperApp/Agent/AgentActivityBadge.swift#AgentActivityBadge
 * @upstream ByteRipperApp/Agent/AgentActivityBadge.swift#AgentActivityBadge.sync
 * @upstream-differs a span drawn and blinked by CSS, there while the service is active
 */
// help: toolbar.agent
function AgentActivityBadge() {
  return (
    <span className="agent-activity-badge" role="img" aria-label={L("The agent is at work")} />
  );
}
