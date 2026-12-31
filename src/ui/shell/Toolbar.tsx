import { useEffect, useReducer, useRef, useState } from "react";
import { agentStatusText } from "@/core/agent/agentStatus";
import { MenuCommandID, toolCommand } from "@/core/keyBindings/shortcutCatalog";
import { L } from "@/core/localization/localization";
import { desktopOwnWindows, type OwnWindowKind } from "@/platform/desktop/desktopWindows";
import { saveVerb } from "@/platform/files/capabilities";
import {
  agentAnnotationStore,
  canRedoRemoval,
  canUndoRemoval,
  orderedAnnotations,
  redoRemoval,
  selectAnnotations,
  undoRemoval,
} from "@/state/agent/agentAnnotationStore";
import { agentService } from "@/state/agent/agentService";
import { editBookmarkInPane } from "@/state/bookmarkEditStore";
import { bookmarkAt, bookmarksStore, marksFor } from "@/state/bookmarksStore";
import { codeAnalysisStore, offersAnalysisServer } from "@/state/codeAnalysisStore";
import { codeScreenInFront } from "@/state/codeScreen";
import { showCpuidLookup } from "@/state/cpuidLookupStore";
import { diffStore } from "@/state/diffStore";
import { editStore, noteDocumentChanged } from "@/state/editStore";
import { codeFindSteps, focusedCodeStore } from "@/state/focusedCodePane";
import { shortcutLabel } from "@/state/keyboardShortcuts";
import { frontMap, minimapStore, toggleMinimap } from "@/state/minimapStore";
import {
  canNavigateBack,
  canNavigateForward,
  navigateBack,
  navigateForward,
  navigationStore,
} from "@/state/navigationStore";
import {
  notesCanNavigateBack,
  notesCanNavigateForward,
  notesNavigateBack,
  notesNavigateForward,
  onNotesStopsChanged,
} from "@/state/notesNavigation";
import type { OpenPanePlacement } from "@/state/openPlacement";
import { followRecentFiles, recentFilesStore } from "@/state/recentFilesStore";
import {
  barFor,
  closeSearch,
  searchStore,
  showSearchInFunctions,
  showsSearchableCode,
  stepSearch,
} from "@/state/searchStore";
import { segmentsStore } from "@/state/segmentsStore";
import { settingsStore, wordSizeFrom } from "@/state/settingsStore";
import {
  notesFocusStore,
  selectAllInTextField,
  textFocusStore,
  undoInTextField,
} from "@/state/textFocusStore";
import {
  frontSession,
  menuState,
  panesSwapped,
  toolController,
  toolSelectionAllowed,
} from "@/state/toolController";
import { nextRedo, nextUndo, redoLast, undoLast } from "@/state/undoRouter";
import { recordUsage } from "@/state/usageStatistics";
import { useStore } from "@/state/useStore";
import { loadRecentProjects, projectsStore } from "@/state/workspace/projectRecords";
import {
  agentPanelIsUp,
  frontPane,
  notesPanelIsUp,
  openNotesPanel,
  paneIn,
  type SlotId,
  setLayout,
  setWordSize,
  surfaceOf,
  swapPanes,
  windowPanesAreReachable,
  workspaceStore,
} from "@/state/workspaceStore";
import { TOOLS } from "@/tools/registry";
import { showAnalysisServer } from "@/ui/analysisServer/analysisServerController";
import { mergePiece, pieceAt } from "@/ui/segments/segmentCommands";
import { activateTool } from "@/ui/shell/activateTool";
import { aboutMenuEntries, appMenuEntries, projectMenuEntries } from "@/ui/shell/appMenuRows";
import { appTabOpenRecent } from "@/ui/shell/appTabRecent";
import { pasteFromClipboard, selectAllOfPane } from "@/ui/shell/clipboardCommands";
import { codeServerToolbarState } from "@/ui/shell/codeServerIndicator";
import { canCopyToOtherPane, copySelectionToOtherPane } from "@/ui/shell/copyToOtherPane";
import {
  desktopBridge,
  publishMenuShape,
  publishNativeMenu,
  publishNativeMenuState,
} from "@/ui/shell/desktopMenu";
import { helpMenuEntries } from "@/ui/shell/helpMenu";
import { compactEntries, isMenuAction, type MenuEntry, sectionsOf } from "@/ui/shell/menuModel";
import type { PanelTab } from "@/ui/shell/panelTab";
import { revertItem } from "@/ui/shell/paneMenus";
import { publishMenuCommands, runKeyAction } from "@/ui/shell/shortcutDispatcher";
import { ToolbarView } from "@/ui/shell/ToolbarView";
import {
  appTabToolbarItems,
  identicalBadgeAfter,
  paneLayoutOffer,
  type ToolbarContext,
  type ToolbarItemId,
  toolbarItemEnabled,
  toolbarItems,
} from "@/ui/shell/toolbarModel";
import {
  encodeMenu,
  type RunToolbar,
  recordToolbarCommand,
  TOOLBAR_COMMANDS,
  type ToolbarCommand,
  type ToolbarState,
  type ToolbarStateItem,
} from "@/ui/shell/toolbarState";

/**
 * A web page has no menu bar (D12), so the commands live behind one button at
 * the head of the toolbar, in the sections the macOS app's menu bar uses.
 *
 * Three keep a permanent place beside it. The tool picker comes first, right
 * after the title, because it names what the panel on the left is — upstream's
 * toolbar carries the same pull-down for the same reason: the panel can be
 * scrolled away while a tool is still bound to a pane. The other two are reached
 * constantly while reading a dump rather than occasionally while managing one:
 * Go To, which is how you get anywhere in a file too large to scroll, and the
 * minimap toggle, which is where you are in it. Upstream gives the minimap the
 * same treatment — a toolbar button *and* a menu item — for the same reason.
 *
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.buildToolbar
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.toolbar
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.toolbarDefaultItemIdentifiers
 * @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.toolbarAllowedItemIdentifiers
 * @upstream-differs a React toolbar in the page, not an NSToolbar
 */
export function Toolbar({
  onOpen,
  onOpenRecent,
  onClearRecent,
  onNew,
  onNavigate,
  onSave,
  onSaveAs,
  onRevert,
  onFill,
  onDeleteBytes,
  onSelectBlock,
  onGoTo,
  onBookmarks,
  onToggleBookmark,
  onJoin,
  onSegments,
  onSplitHere,
  onSaveAllSegments,
  onDuplicate,
  onFind,
  onToggleFind,
  onClose,
  onSettings,
  navigation,
  tab,
  menusOnly = false,
}: {
  readonly onOpen: (into?: SlotId, placement?: OpenPanePlacement) => void;
  /** File ▸ Open Recent ▸ «file»: re-opens that recent file. The shell only. */
  readonly onOpenRecent: (index: number) => void;
  /** File ▸ Open Recent ▸ Clear Menu: forgets the list. The shell only. */
  readonly onClearRecent: () => void;
  readonly onNew: () => void;
  readonly onNavigate: (what: "difference" | "same", direction: 1 | -1) => void;
  readonly onSave: () => void;
  readonly onSaveAs: () => void;
  readonly onRevert: () => void;
  readonly onFill: () => void;
  readonly onDeleteBytes: () => void;
  /**
   * Edit ▸ Select Block…: the form for the pane in front, opened with no preset.
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.selectBlock
   */
  readonly onSelectBlock: () => void;
  readonly onGoTo: () => void;
  readonly onBookmarks: () => void;
  readonly onToggleBookmark: () => void;
  readonly onJoin: (position: "start" | "end") => void;
  readonly onSegments: () => void;
  readonly onSplitHere: () => void;
  readonly onSaveAllSegments: () => void;
  readonly onDuplicate: () => void;
  readonly onFind: () => void;
  /**
   * The Find button's own command, which is not {@link onFind}: the button is a
   * switch that opens the bar and takes nothing from the dump, where the menu
   * item and ⌘F take the selection for a pattern (§11).
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.toggleFindBar
   */
  readonly onToggleFind: () => void;
  readonly onClose: () => void;
  readonly onSettings: () => void;
  /** Where difference navigation has somewhere to go from the active caret. */
  readonly navigation: ToolbarContext["navigation"];
  /**
   * The app's own tab it stands over, where that has a dock and no files: the commands of a pane
   * go to the panel in front, and those about a dump's tab are left greyed.
   */
  readonly tab?: PanelTab["kind"] | undefined;
  /** Only the app's menus are wanted of it, from a tab that says apart what it can run of them (`AppMenus`). */
  readonly menusOnly?: boolean;
}) {
  const state = useStore(workspaceStore);
  // The analysis server's cloud, while the shell's client has a server to speak of.
  const server = codeServerToolbarState(useStore(codeAnalysisStore));
  // The toggle and its label mean the map of whatever is in front.
  const minimap = frontMap(useStore(minimapStore));
  const tools = useStore(toolController);
  const diff = useStore(diffStore);
  // File ▸ Open Recent, the shell only: the menu re-sends when the list moves.
  const recent = useStore(recentFilesStore);
  const projects = useStore(projectsStore);
  // Subscribed for the nudge; the document itself is the truth.
  useStore(editStore);
  // The keys beside the rows are the chosen shortcut profile's, and change with it.
  useStore(settingsStore);
  // The history changes on every jump, and what draws Back and Forward follows it.
  useStore(navigationStore);
  // Back and Forward walk the code pane's own jumps first, while it has the keyboard.
  useStore(focusedCodeStore);
  const history = { back: canNavigateBack(), forward: canNavigateForward() };
  // The Add/Remove wording follows the caret's row, so the item says what it
  // will do rather than what it might.
  useStore(bookmarksStore);
  // The same for the segment commands, which say what they would merge.
  // Every document command in this menu means the pane in front — the part in
  // the panel that is up, or the active pane with the stage clear — and every
  // command about the workspace's own panes is left out while a panel covers
  // them (`frontPane`, `windowPanesAreReachable`).
  const front = frontPane(state);
  const panesReachable = windowPanesAreReachable(state);
  const pieceCount = useStore(segmentsStore).panes[front]?.partition.segments.length ?? 0;
  const active = paneIn(state, front);
  // What ⌘Z would take back, asked rather than assumed: a cut is undoable too,
  // and it is the router that knows which of the two histories a press means.
  // With the Annotations panel up, Undo and Redo are its: a removal of cards taken back or made
  // again, named by nothing but the verb.
  // @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.removals
  // Up and holding the keyboard: with the keyboard in the dump, Undo is the dump's.
  const notesFocused = useStore(notesFocusStore);
  const notesUp = notesPanelIsUp(state) && notesFocused;
  // A text field being typed in takes Undo and Redo for its own typing.
  const typing = useStore(textFocusStore).field !== undefined;
  const undoable = notesUp
    ? canUndoRemoval()
      ? { label: undefined }
      : undefined
    : nextUndo(front);
  const redoable = notesUp
    ? canRedoRemoval()
      ? { label: undefined }
      : undefined
    : nextRedo(front);
  // The verb is the browser's: where there is a save picker a document with no
  // file behind it — a part, a New File — saves as a new one rather than downloading.
  const verb = saveVerb(state.capabilities);
  // A save in place has nothing to write while nothing has changed; a save that asks where always has.
  const savesInPlace = verb === "Save" && active?.file.handle !== undefined;

  const bothOpen = state.panes.a !== undefined && state.panes.b !== undefined;
  // The Agent button and its mark: there while the service is switched on, filled while an agent is
  // connected (`Design/PORT_AGENT.md`).
  const agent = useStore(agentService.store);
  const unseenNotes = useStore(agentAnnotationStore).unseen.size;
  /**
   * @upstream ByteRipperApp/Window/MainViewController.swift#DiffNavigationState
   * @upstream ByteRipperApp/Window/MainViewController.swift#DiffNavigationState.previousDifference
   * @upstream ByteRipperApp/Window/MainViewController.swift#DiffNavigationState.nextDifference
   * @upstream ByteRipperApp/Window/MainViewController.swift#DiffNavigationState.previousSameBlock
   * @upstream ByteRipperApp/Window/MainViewController.swift#DiffNavigationState.nextSameBlock
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.diffNavigationState
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.refreshDiffNavigation
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.syncDiffNavigationToolbarItem
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.applyDiffNavigationToolbarItem
   */
  // The comparison is the workspace's, and a panel is in the way of it: the
  // items stay where they are and stop working, rather than leaving the bar and
  // coming back.
  const canNavigate = diff.status === "ready" && diff.hunks !== undefined && panesReachable;
  const dirty = active?.document.isDirty === true;
  const revert = revertItem(active);

  /**
   * A row's command and the key the chosen profile gives it (`Design/KEYBOARD_SHORTCUTS.md`): the
   * menu writes no key of its own. In a browser a key the browser keeps for itself — ⌘N, ⌘W, the
   * tab digits — is left off, since the page never hears it.
   *
   * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.command
   * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.apply
   */
  const bound = (command: string) => ({
    command,
    shortcut: shortcutLabel(command),
  });

  /**
   * The commands, in the macOS app's own sections and order.
   *
   * The list is the menu bar's, and a web page keeps it in two levels where the
   * bar has two places: the section names — File, Edit, Bookmarks, Segments,
   * View, Help — stand at the first, and the commands of the section that is
   * open stand at the second, beside their name (SectionMenu, `sectionsOf`).
   * What does not port is left out rather than stubbed: New Window and New Tab
   * belong to a window manager a browser tab does not have (D11) — the desktop
   * shell, which has windows and tabs, offers New Window, New Tab and Close
   * Window (Design/DESKTOP_WINDOWS.md, DESKTOP_TABS.md) — and Enter Full Screen is the browser's own
   * key.
   *
   * The list has a fixed shape, as a menu bar does: a command that does not
   * apply is greyed, not removed. Upstream builds its menus once and answers
   * `validateMenuItem` for every item, so Save is always the fourth thing under
   * File whether or not a file is open — and where the commands hide instead,
   * the menu of an empty workspace is three rows long and reads as if the
   * application had lost them. Muscle memory needs the row to stay put; what a
   * greyed row costs is a glance, what a missing one costs is a search.
   *
   * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu
   * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.build
   * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeFileMenu
   * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
   * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeViewMenu
   * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeToolsMenu
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.validateMenuItem
   * @upstream-differs one command menu in the toolbar, in two levels: the section names at the first, the open section's commands at the second; the browser keeps the menu bar, and Tools and the word size are the toolbar's alone
   */
  // In the optional Windows shell the command menu is the window's menu bar.
  const nativeMenuBar = desktopBridge() !== undefined;
  const entries = compactEntries([
    { kind: "heading", label: L("File", { context: "menu" }), opensMenu: true },
    // Every key is the chosen profile's. ⌘N and ⌘W show only where the window is the app's: a
    // browser keeps both for its own windows and tabs, and a menu promising a key the page never
    // receives would be lying.
    // help: menu.file.new
    { label: L("New File"), ...bound(MenuCommandID.newFile), onSelect: onNew },
    // The desktop shell's windows (Design/DESKTOP_WINDOWS.md): the one File command that acts on
    // no document, so the shell answers its key itself.
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.newWindow
    ...(nativeMenuBar
      ? ([
          // help: menu.file.new-window
          {
            label: L("New Window"),
            ...bound(MenuCommandID.newWindow),
            shellKey: true,
            app: "newWindow",
            onSelect: () => desktopBridge()?.newWindow(),
          },
          // help: menu.file.new-tab
          // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.newTab
          {
            label: L("New Tab"),
            ...bound(MenuCommandID.newTab),
            shellKey: true,
            app: "newTab",
            onSelect: () => desktopBridge()?.newTab?.(),
          },
        ] satisfies MenuEntry[])
      : []),
    // help: menu.file.open
    {
      label: L("Open…"),
      ...bound(MenuCommandID.open),
      onSelect: () => onOpen(),
    },
    // Compare with… opens into the pane the active one is compared with — the
    // free one, otherwise the one that is not active — so it needs a file to
    // compare with. With none open the command to reach for is Open….
    // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.presentCompareWithPanel
    // @upstream-differs the Open Recent row has no ⌥ twin, a menu here having no alternate items
    {
      // help: menu.file.compare-with
      label: L("Compare with…"),
      ...bound(MenuCommandID.compareWith),
      disabled: !panesReachable || state.panes[state.activePane] === undefined,
      onSelect: () => onOpen(undefined, "otherPane"),
    },
    // The projects, the app's and not this tab's.
    { kind: "separator" },
    ...projectMenuEntries(projects),
    { kind: "separator" },
    {
      // help: menu.file.save
      label: verb === "Save" ? L("Save") : L("Download"),
      ...bound(MenuCommandID.save),
      disabled: active === undefined || (!dirty && savesInPlace),
      onSelect: onSave,
    },
    {
      // help: menu.file.save-as
      label: verb === "Save" ? L("Save As…") : L("Download As…"),
      ...bound(MenuCommandID.saveAs),
      disabled: active === undefined,
      onSelect: onSaveAs,
    },
    // Revert follows the pane in front like the saves above it, titled for what
    // that pane goes back to. The three below it act on the workspace's own
    // panes instead: a part has no pane beside it.
    // help: menu.file.revert
    {
      label: revert.title,
      restingLabel: L("Revert to Saved"),
      ...bound(MenuCommandID.revert),
      disabled: !revert.enabled,
      onSelect: onRevert,
    },
    { kind: "separator" },
    {
      // help: menu.file.insert-at-start
      label: L("Insert File at Start…"),
      ...bound(MenuCommandID.insertAtStart),
      disabled: active === undefined || !panesReachable,
      onSelect: () => onJoin("start"),
    },
    {
      // help: menu.file.append
      label: L("Append File…"),
      ...bound(MenuCommandID.append),
      disabled: active === undefined || !panesReachable,
      onSelect: () => onJoin("end"),
    },
    { kind: "separator" },
    {
      // help: menu.file.duplicate
      label: L("Duplicate"),
      ...bound(MenuCommandID.duplicate),
      disabled: active === undefined || !panesReachable,
      onSelect: onDuplicate,
    },
    // help: menu.file.close
    {
      label: L("Close"),
      // The profile's key; in the shell on Windows Ctrl+F4 closes a document too, as it does
      // there (`shortcutDispatcher`'s aliases).
      ...bound(MenuCommandID.close),
      // In the shell, with nothing left to close in it, Close closes the tab — and the window with
      // its last tab — as upstream's ⌘W steps down from the panel to the pane to the tab.
      // (Design/DESKTOP_TABS.md: Ctrl+F4 is ⌘W.)
      // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.closeDocument
      disabled: active === undefined && !nativeMenuBar,
      onSelect: () => {
        const bridge = desktopBridge();
        if (active !== undefined || tab !== undefined) onClose();
        else if (bridge?.closeTab !== undefined) bridge.closeTab();
        else bridge?.closeWindow();
      },
    },
    ...(nativeMenuBar
      ? ([
          // help: menu.file.close-window
          // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.closeWindow
          {
            label: L("Close Window"),
            ...bound(MenuCommandID.closeWindow),
            shellKey: true,
            app: "closeWindow",
            onSelect: () => desktopBridge()?.closeWindow(),
          },
        ] satisfies MenuEntry[])
      : []),
    // The application menu's Settings…, which has nowhere else to go: the
    // first level holds the section names only, so it sits at the foot of
    // File, where the shell's File menu puts it (nativeMenus). Its ⌘, shows in
    // the shell only — in a browser that is the browser's own settings.
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showSettings
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.settingsWindowController
    // @upstream-differs at the foot of File
    { kind: "separator" },
    {
      label: L("Settings…"),
      ...bound(MenuCommandID.settings),
      onSelect: onSettings,
    },

    { kind: "separator" },
    { kind: "heading", label: L("Edit", { context: "menu" }), opensMenu: true },
    // Named by what they take back, where the step carries a name: a tool's
    // transaction names itself, so this reads `Undo Fix FIT Checksum` rather
    // than leaving the user to remember what the last thing was. Greyed rather
    // than absent when there is nothing to take back, and then the bare verb:
    // an item that comes and goes is one the eye has to search for.
    {
      // help: menu.edit.undo
      // Typing in a text field, the field's own typing is what it takes back.
      label: typing || undoable?.label === undefined ? L("Undo") : L("Undo %1$@", undoable.label),
      restingLabel: L("Undo"),
      ...bound(MenuCommandID.undo),
      disabled: !typing && undoable === undefined,
      onSelect: () => {
        if (undoInTextField(false)) return;
        if (notesUp) undoRemoval();
        else void undoLast(front, false);
      },
    },
    {
      // help: menu.edit.redo
      label: typing || redoable?.label === undefined ? L("Redo") : L("Redo %1$@", redoable.label),
      restingLabel: L("Redo"),
      ...bound(MenuCommandID.redo),
      disabled: !typing && redoable === undefined,
      onSelect: () => {
        if (undoInTextField(true)) return;
        if (notesUp) redoRemoval();
        else void redoLast(front);
      },
    },
    // Cut, Copy and Paste, in the desktop shell: its menu answers the keys, so it runs the
    // system's editing commands, which a text field answers with its text and the dump with its
    // bytes (its own copy and paste events). A browser keeps these keys for itself.
    // Where the profile leaves one of them no role (`desktopMenu.nativeMenus`), its row runs the
    // key action its key would.
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
    ...(nativeMenuBar
      ? ([
          { kind: "separator" },
          {
            label: L("Cut", { context: "edit" }),
            ...bound(MenuCommandID.cut),
            shellKey: true,
            role: "cut",
            onSelect: () => runKeyAction(MenuCommandID.cut),
          },
          // help: menu.edit.copy
          {
            label: L("Copy"),
            ...bound(MenuCommandID.copy),
            shellKey: true,
            role: "copy",
            onSelect: () => runKeyAction(MenuCommandID.copy),
          },
          // help: menu.edit.paste
          {
            label: L("Paste"),
            ...bound(MenuCommandID.paste),
            shellKey: true,
            role: "paste",
            onSelect: () => runKeyAction(MenuCommandID.paste),
          },
        ] satisfies MenuEntry[])
      : []),
    // Paste Insert…: the clipboard's bytes go in at the caret and the rest of the file moves,
    // whatever the mode — after the question every shifting edit asks. In a browser the menu row
    // reads the clipboard as the page may, which the browser asks the reader about; the key —
    // HxD's ⌘V — pastes from the browser's own paste event.
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
    // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.pasteInsert
    {
      label: L("Paste Insert…"),
      ...bound(MenuCommandID.pasteInsert),
      disabled: active === undefined,
      onSelect: () => void pasteFromClipboard(front, true),
    },
    {
      // A text field being typed in selects its own text, the Annotations panel every card, and
      // only a dump with the focus every byte. In the desktop shell the menu answers the key, so
      // it decides there what the browser's field would have decided by itself — on a Mac; on
      // Windows the page hears Ctrl+A first, and the dump's is run by the dispatcher.
      // help: menu.edit.select-all
      // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
      // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.selectAll
      // @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.selectAll
      label: L("Select All"),
      ...bound(MenuCommandID.selectAll),
      shellKey: true,
      disabled: !typing && !notesUp && active === undefined,
      onSelect: () => {
        if (selectAllInTextField()) return;
        if (notesUp) selectAnnotations(orderedAnnotations().map((one) => one.id));
        else void selectAllOfPane(front);
      },
    },
    { kind: "separator" },
    {
      // Copy and Paste in one step, without the clipboard: the active pane's
      // selection goes to the same addresses in the other pane. Upstream's
      // ⌥⌘C is not offered: every browser on a Mac keeps it for its own
      // inspector, so a shortcut here would be one that never arrives.
      // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
      // @upstream-differs no ⌥⌘C — the chord is the browser's developer tools
      // help: menu.edit.copy-to-other-pane
      label: L("Copy to Other Pane"),
      ...bound(MenuCommandID.copyToOtherPane),
      disabled: !canCopyToOtherPane(state, state.activePane),
      onSelect: () => void copySelectionToOtherPane(state.activePane),
    },
    { kind: "separator" },
    // Select Block…: the form for the pane in front, with nothing filled in.
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
    {
      label: L("Select Block…"),
      ...bound(MenuCommandID.selectBlock),
      disabled: active === undefined,
      onSelect: onSelectBlock,
    },
    // help: menu.edit.fill
    {
      label: L("Fill Selection with…"),
      ...bound(MenuCommandID.fill),
      disabled: active === undefined,
      onSelect: onFill,
    },
    // help: menu.edit.delete-bytes
    {
      label: L("Delete Bytes…"),
      ...bound(MenuCommandID.deleteBytes),
      disabled: active === undefined,
      onSelect: onDeleteBytes,
    },
    // Insert Mode, ticked while the pane in front inserts: the Insert key and the status line's
    // OVR/INS switch it too.
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
    // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.toggleInsertMode
    {
      label: L("Insert Mode"),
      ...bound(MenuCommandID.insertMode),
      checked: active?.typing.isInsertMode === true,
      disabled: active === undefined,
      onSelect: () => void active?.typing.toggleInsertMode().then(noteDocumentChanged),
    },
    { kind: "separator" },
    {
      // help: menu.edit.find
      label: L("Find…"),
      ...bound(MenuCommandID.find),
      disabled: active === undefined,
      onSelect: onFind,
    },
    // Find Next and Find Previous step through the search in hand from the caret, the bar open
    // or not.
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
    {
      label: L("Find Next"),
      ...bound(MenuCommandID.findNext),
      disabled: active === undefined,
      // While a name is highlighted in the code pane that has the keyboard, its occurrences.
      onSelect: () => {
        const code = codeFindSteps();
        if (code !== undefined) code.goToOccurrence(true);
        else stepSearch("forward");
      },
    },
    {
      label: L("Find Previous"),
      ...bound(MenuCommandID.findPrevious),
      disabled: active === undefined,
      onSelect: () => {
        const code = codeFindSteps();
        if (code !== undefined) code.goToOccurrence(false);
        else stepSearch("backward");
      },
    },
    // After the commands that search one place: a search of every function of the code pane in
    // front, in its navigator's Search tab. Only a code pane has functions to search.
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
    {
      // help: menu.edit.find-in-functions
      label: L("Find in All Functions"),
      ...bound(MenuCommandID.findInFunctions),
      disabled: !showsSearchableCode(),
      onSelect: () => showSearchInFunctions(),
    },
    {
      // help: menu.edit.go-to
      label: L("Go To Position…"),
      ...bound(MenuCommandID.goTo),
      disabled: active === undefined,
      onSelect: onGoTo,
    },

    { kind: "separator" },
    {
      kind: "heading",
      label: L("Bookmarks", { context: "menu" }),
      opensMenu: true,
    },
    // The marks of whatever is in front, read at its own offsets: the
    // workspace's list for its panes, the same list at the part's offsets for a
    // panel (§20.7). A panel showing a decompressed body has none, and ⌘D is
    // off there — there is no row of the file to mark. One key both adds and
    // deletes, and the title says which it will do to the caret's row.
    {
      label:
        active !== undefined && bookmarkAt(front, active.document.caret) !== undefined
          ? L("Delete Bookmark")
          : L("Add Bookmark"),
      restingLabel: L("Add Bookmark"),
      ...bound(MenuCommandID.toggleBookmark),
      disabled: active === undefined || marksFor(front) === undefined,
      onSelect: onToggleBookmark,
    },
    // Edit Bookmark…: the name and address of the mark on the row the selection starts in — the
    // row the form opens, so the row is on only where there is a mark to edit.
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeEditMenu
    // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.editBookmark
    {
      label: L("Edit Bookmark…"),
      ...bound(MenuCommandID.editBookmark),
      disabled:
        active === undefined ||
        marksFor(front) === undefined ||
        bookmarkAt(front, active.document.selection.start) === undefined,
      onSelect: () => {
        if (active !== undefined) editBookmarkInPane(front, active.document.selection.start);
      },
    },
    {
      // help: menu.edit.bookmark-edit
      label: L("Bookmarks…"),
      ...bound(MenuCommandID.bookmarks),
      disabled: active === undefined,
      onSelect: onBookmarks,
    },

    { kind: "separator" },
    {
      kind: "heading",
      label: L("Segments", { context: "menu" }),
      opensMenu: true,
    },
    // help: menu.edit.add-cut
    {
      label: L("Split Here…"),
      ...bound(MenuCommandID.addCut),
      disabled: active === undefined,
      onSelect: onSplitHere,
    },
    {
      // help: menu.edit.merge
      label: L("Merge"),
      ...bound(MenuCommandID.merge),
      disabled: active === undefined || pieceCount < 2,
      onSelect: () => {
        const piece = pieceAt(front, active?.document.caret ?? 0);
        if (piece !== undefined) mergePiece(front, piece.index);
      },
    },
    // help: menu.edit.segments
    {
      label: L("Segments…"),
      ...bound(MenuCommandID.segments),
      disabled: active === undefined,
      onSelect: onSegments,
    },
    {
      // help: dialog.segments
      label: L("Save All as Separate Files…"),
      disabled: active === undefined || pieceCount < 2,
      onSelect: onSaveAllSegments,
    },

    { kind: "separator" },
    { kind: "heading", label: L("View", { context: "menu" }), opensMenu: true },
    {
      label:
        // help: menu.view.pane-layout
        state.layout === "sideBySide" ? L("Stack the Panes") : L("Put the Panes Side by Side"),
      restingLabel: L("Stack the Panes"),
      ...bound(MenuCommandID.paneLayout),
      disabled: !bothOpen || !panesReachable,
      onSelect: () => setLayout(state.layout === "sideBySide" ? "stacked" : "sideBySide"),
    },
    {
      // help: menu.view.swap-panes
      label: L("Swap Panes"),
      ...bound(MenuCommandID.swapPanes),
      disabled: !bothOpen || !panesReachable,
      onSelect: () => {
        panesSwapped();
        swapPanes();
      },
    },
    {
      // help: menu.view.minimap
      label: minimap.visible ? L("Hide Minimap") : L("Show Minimap"),
      restingLabel: L("Show Minimap"),
      ...bound(MenuCommandID.minimap),
      // No file in front, no map to show: the empty window's panel is hidden and
      // the item has nothing to switch. Nor over a code screen, which has no map.
      // A panel up over a window with no file has a map of its own, which this
      // shows and hides.
      // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.minimapAllowed
      disabled: active === undefined || codeScreenInFront(),
      onSelect: () => toggleMinimap(),
    },
    { kind: "separator" },
    // Back and Forward walk the places the tab's jumps left (§10.6), on the keys a browser and
    // Finder use for them.
    {
      // help: menu.view.back
      label: L("Back"),
      ...bound(MenuCommandID.back),
      disabled: !history.back,
      onSelect: navigateBack,
    },
    {
      // help: menu.view.forward
      label: L("Forward"),
      ...bound(MenuCommandID.forward),
      disabled: !history.forward,
      onSelect: navigateForward,
    },
    { kind: "separator" },
    {
      // help: menu.view.next-difference
      label: L("Next Difference"),
      // The page answers the key wherever the keyboard is (the shortcut
      // dispatcher); the menu only draws the designation, so no shellKey.
      ...bound(MenuCommandID.nextDifference),
      disabled: !canNavigate,
      onSelect: () => onNavigate("difference", 1),
    },
    {
      // help: menu.view.previous-difference
      label: L("Previous Difference"),
      ...bound(MenuCommandID.previousDifference),
      disabled: !canNavigate,
      onSelect: () => onNavigate("difference", -1),
    },
    {
      label: L("Next Same Block"),
      ...bound(MenuCommandID.nextSame),
      disabled: !canNavigate,
      // help: menu.view.next-same
      onSelect: () => onNavigate("same", 1),
    },
    {
      // help: menu.view.previous-same
      label: L("Previous Same Block"),
      ...bound(MenuCommandID.previousSame),
      disabled: !canNavigate,
      onSelect: () => onNavigate("same", -1),
    },

    // Window ▸ Intel CPUID Lookup, where upstream's Window menu has it: the lookup comes up as a
    // panel of the dock, or raised when it is there. In the desktop shell's menu bar the Window
    // menu is built below, with the windows the shell has.
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.build
    { kind: "separator" },
    {
      kind: "heading",
      label: L("Window", { context: "menu" }),
      opensMenu: true,
    },
    // help: menu.window.cpuid-lookup
    {
      label: L("Intel CPUID Lookup"),
      ...bound(MenuCommandID.cpuidLookup),
      onSelect: showCpuidLookup,
    },

    // The Help menu, which has nowhere else to go: there is no menu bar here.
    // Upstream's five destinations, in upstream's order — the book, the two
    // pages a bench walks in through, the two glossaries, and where the
    // knowledge comes from. Each carries a `HelpLink` and nothing matches on a
    // title (`Design/HELP.md`).
    //
    // ⌘/ beside the first, not upstream's ⌘?: in a browser that chord is ⌘⇧/,
    // which several engines have spent. F1 opens the book too.
    //
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeHelpMenu
    // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showHelpBook
    { kind: "separator" },
    { kind: "heading", label: L("Help", { context: "menu" }), opensMenu: true },
    ...helpMenuEntries().map((entry) =>
      isMenuAction(entry) && entry.command !== undefined
        ? { ...entry, shortcut: shortcutLabel(entry.command) }
        : entry
    ),
    { kind: "separator" },
    ...aboutMenuEntries(),
  ]);

  // The plaque's last determined answer, held through a rebuild.
  const identical = useRef(false);
  identical.current = identicalBadgeAfter(identical.current, diff);
  const search = useStore(searchStore);
  // The toolbar's Find is the surface in front's bar: the panel's that is up, or the tab's.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.frontFind
  // @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.toggle
  const findShown = barFor(search, surfaceOf(front)).open;
  const context: ToolbarContext = {
    activeOpen: active !== undefined,
    comparison: bothOpen,
    minimapAllowed: !codeScreenInFront(),
    toolsAllowed: toolSelectionAllowed(),
    navigation,
    history,
  };
  // The picker names what the surface in front is running.
  const activeTool = TOOLS.find((tool) => tool.id === frontSession(tools).activeIdentifier);
  const layoutOffer = paneLayoutOffer(state.layout);

  // The Tools pull-down: None, then every tool by name, as upstream's Tools menu
  // has them. A tool wears a check while it is the active one; None is a plain
  // command with no check — it is not a tool but the way the panel is closed,
  // and it stays available always. A tool needs a file open in the active pane.
  // The web edition has no Tools menu besides it; the toolbar is where the list
  // lives.
  //
  // The line between None and the modules is upstream's: None is not a tool, it
  // is how the panel is closed, and the separator is what says so. Upstream
  // draws it only when the registry holds something, which is what
  // `compactEntries` does with a separator nothing follows.
  //
  // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeToolsMenu
  // @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.activateTool
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.validateMenuItem
  // Over a code screen there is no choice at all, None included: the screen is the tool.
  const toolsChosen = toolSelectionAllowed();
  const toolEntries = compactEntries([
    {
      // help: menu.tools.none
      label: L("None"),
      ...bound(MenuCommandID.noTool),
      disabled: !toolsChosen,
      onSelect: () => activateTool(undefined),
    },
    { kind: "separator" },
    ...TOOLS.map((tool) => {
      const row = menuState(tool.id, active !== undefined);
      return {
        label: tool.title,
        // ⌘1, ⌘2, … show only where the window is the app's: a browser keeps them for its
        // own tabs and never hands them to a page.
        ...bound(toolCommand(tool.id)),
        checked: toolsChosen && row.checked,
        disabled: !toolsChosen || !row.enabled,
        onSelect: () => activateTool(tool.id),
      };
    }),
  ]);

  // The Window menu's rows of the app's own tabs.
  const windowRows: MenuEntry[] = [
    // help: menu.window.notes
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.build
    ...(desktopOwnWindows() === undefined
      ? []
      : [
          {
            label: L("Annotations"),
            ...bound(MenuCommandID.notes),
            onSelect: () => {
              // @upstream ByteRipperApp/Notes/MainViewController+Notes.swift#MainViewController.showNotesWindow
              recordUsage({ kind: "noteAction", action: "window_opened" });
              openNotesPanel();
            },
          },
        ]),
    // help: menu.window.agent
    ...(agentService.isAvailable
      ? ([
          {
            label: L("Agent"),
            ...bound(MenuCommandID.agent),
            checked: agentPanelIsUp(state),
            onSelect: () => agentService.toggleWindow(),
          },
        ] satisfies MenuEntry[])
      : []),
    // help: menu.window.cpuid-lookup
    {
      label: L("Intel CPUID Lookup"),
      ...bound(MenuCommandID.cpuidLookup),
      onSelect: showCpuidLookup,
    },
    ...analysisServerItem(),
  ];

  // What a tab with a dock and no files can run of the menus: a pane's commands, sent to the panel
  // in front and greyed with none up; Back and Forward; and what is the app's.
  const tabRows =
    tab === undefined
      ? undefined
      : [
          ...panelTabEntries([...entries, ...toolEntries], active !== undefined),
          ...windowRows,
          ...helpMenuEntries(),
          ...appMenuEntries(projects),
        ];

  // The keyboard runs these rows as they are drawn now (`shortcutDispatcher`): a key the profile
  // gives a command does what its row does, and nothing while the row is greyed.
  // @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.apply
  useEffect(() => {
    if (!menusOnly) publishMenuCommands("page", tabRows ?? [...entries, ...toolEntries]);
  });

  // In the optional Windows shell the command menu is the window's menu bar,
  // with the Tools pull-down as its own menu before Help — where upstream's
  // menu bar has it — and the ☰ button goes: one place for the commands.
  // A browser has no bridge, and nothing here happens.
  // @web-only the desktop shell's native menu bar (D15)
  useEffect(() => {
    if (!nativeMenuBar) return;
    if (tabRows !== undefined && !menusOnly) {
      // Open Recent opens its file in a new tab, as a file dropped here does.
      publishNativeMenuState(tabRows, appTabOpenRecent(recent.rows));
      return;
    }
    // The ☰ menu's Window block gives way to the menu bar's own, which has the shell's windows.
    const windowHeading = entries.findIndex(
      (entry) =>
        entry.kind === "heading" &&
        entry.opensMenu === true &&
        entry.label === L("Window", { context: "menu" })
    );
    const blockStart =
      windowHeading > 0 && entries[windowHeading - 1]?.kind === "separator"
        ? windowHeading - 1
        : windowHeading;
    const barEntries =
      windowHeading < 0
        ? entries
        : [...entries.slice(0, blockStart), ...entries.slice(windowHeading + 2)];
    const help = barEntries.findIndex(
      (entry) =>
        entry.kind === "heading" &&
        entry.opensMenu === true &&
        entry.label === L("Help", { context: "menu" })
    );
    const at = help < 0 ? barEntries.length : help;
    // The page's zoom is the window's, so it is the shell that changes it: the
    // View menu ends with the three commands, and the menu answers their keys.
    // @web-only a browser has its own zoom, and the page has no key for it
    const zoom = (step: -1 | 0 | 1) => () => desktopBridge()?.zoom(step);
    const viewEnd = barEntries[at - 1]?.kind === "separator" ? at - 1 : at;
    // Exit closes File, after Settings…, where a Windows application has it.
    // @web-only a browser tab is closed by the browser
    const file = barEntries.findIndex(
      (entry) => entry.kind === "heading" && entry.opensMenu === true
    );
    const exit: MenuEntry[] = [
      { label: L("Exit"), app: "quit", onSelect: () => desktopBridge()?.quit() },
      { kind: "separator" },
    ];
    // File ▸ Open Recent, the shell only: each row re-opens its own file, and
    // Clear Menu forgets them. @web-only a browser tab has no menu bar to hang it on
    const openRecent = {
      rows: recent.rows.map((row, index) => ({
        name: row.name,
        open: () => onOpenRecent(index),
      })),
      clear: onClearRecent,
    };
    // View ▸ Show Tab Bar at the top of the View menu, where AppKit puts it in upstream's: the
    // shell says whether it reads Show or Hide, and greys it in a window of several tabs
    // (Design/DESKTOP_TABS.md, T9).
    // help: menu.view.tab-bar
    // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.build
    // @upstream-differs AppKit supplies it with window tabbing
    const viewHeading = barEntries.findIndex(
      (entry) =>
        entry.kind === "heading" &&
        entry.opensMenu === true &&
        entry.label === L("View", { context: "menu" })
    );
    const tabBar: MenuEntry[] =
      desktopBridge()?.toggleTabBar === undefined || viewHeading < 0
        ? []
        : [
            {
              label: L("Show Tab Bar"),
              app: "toggleTabBar",
              onSelect: () => desktopBridge()?.toggleTabBar?.(),
            },
            { kind: "separator" },
          ];
    const afterView = viewHeading < 0 ? viewEnd : Math.min(viewHeading + 1, viewEnd);
    const bar: MenuEntry[] = [
      ...barEntries.slice(0, Math.max(file, 0)),
      ...exit,
      ...barEntries.slice(Math.max(file, 0), afterView),
      ...tabBar,
      ...barEntries.slice(afterView, viewEnd),
      { kind: "separator" },
      {
        label: L("Zoom In"),
        app: "zoomIn",
        shortcut: "⌘+",
        shellKey: true,
        onSelect: zoom(1),
      },
      {
        label: L("Zoom Out"),
        app: "zoomOut",
        shortcut: "⌘-",
        shellKey: true,
        onSelect: zoom(-1),
      },
      {
        label: L("Actual Size"),
        app: "zoomReset",
        shortcut: "⌘0",
        shellKey: true,
        onSelect: zoom(0),
      },
      ...barEntries.slice(viewEnd, at),
      { kind: "heading", label: L("Tools"), opensMenu: true },
      ...toolEntries,
      // The Window menu, where upstream's menu bar has it, before Help: the Annotations window,
      // the Agent — the service's state and the log of what agents have asked, only where there
      // is a service to show — and Intel CPUID Lookup, each a window of the app's own (D7).
      // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.build
      {
        kind: "heading",
        label: L("Window", { context: "menu" }),
        opensMenu: true,
      },
      ...windowRows,
      // The tabs' two, which AppKit's window tabbing puts in upstream's Window menu
      // (Design/DESKTOP_TABS.md, T3). The shell does nothing where there is nothing to move.
      // @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.build
      // @upstream-differs AppKit supplies them and greys them out with one window of one tab
      ...(desktopBridge()?.mergeAllWindows === undefined
        ? []
        : ([
            { kind: "separator" },
            // help: menu.window.move-tab
            {
              label: L("Move Tab to New Window"),
              app: "moveTab",
              onSelect: () => desktopBridge()?.moveTabToNewWindow?.(),
            },
            // help: menu.window.merge-all
            {
              label: L("Merge All Windows"),
              app: "mergeAll",
              onSelect: () => desktopBridge()?.mergeAllWindows?.(),
            },
          ] satisfies MenuEntry[])),
      ...barEntries.slice(at),
    ];
    if (menusOnly) {
      publishMenuShape(bar, openRecent);
      return;
    }
    publishMenuCommands("shell", bar);
    publishNativeMenu(bar, openRecent);
  });

  const items: ToolbarStateItem[] = [];
  const seen = new Map<ToolbarItemId, number>();
  // @web-only a switched-on service that could not open its endpoint (another copy of the app holds
  // it) keeps its button, so the reason is one hover away rather than only in Settings
  const agentShown = agent.running || agent.failure !== undefined;
  const shown =
    tab === undefined
      ? toolbarItems(
          bothOpen,
          identical.current,
          agentShown,
          desktopOwnWindows() !== undefined,
          server !== undefined
        ).map((id) => ({ id, enabled: toolbarItemEnabled(id, context) }))
      : appTabToolbarItems(agentShown, true, server !== undefined, context);
  for (const { id, enabled } of shown) {
    const count = seen.get(id) ?? 0;
    seen.set(id, count + 1);
    items.push({ id, key: `${id}${count}`, disabled: !enabled });
  }

  // The toolbar as data, and what its controls do (`toolbarState.ts`): drawn here in a browser, by
  // the shell's one toolbar for the window in the desktop shell (T8).
  const actions = new Map<string, () => void>();
  const toolbar: ToolbarState = {
    items,
    toolTitle: activeTool?.title,
    tools: encodeMenu("tools", toolEntries, actions),
    help: encodeMenu("help", helpMenuEntries(), actions),
    findShown,
    wordSize: state.wordSize,
    back: toolbarItemEnabled("navigateBack", context),
    forward: toolbarItemEnabled("navigateForward", context),
    previousDifference: toolbarItemEnabled("previousDifference", context),
    nextDifference: toolbarItemEnabled("nextDifference", context),
    unseenNotes,
    agent: agentToolbarState(agent, agentPanelIsUp(state)),
    server,
    layout: {
      label: layoutOffer.label,
      toolTip: layoutOffer.toolTip,
      stacked: layoutOffer.next === "stacked",
    },
    minimap: minimap.visible,
  };
  const run: RunToolbar = (command, arg) => {
    recordToolbarCommand(command);
    switch (command) {
      case "goTo":
        return onGoTo();
      case "find":
        return findShown ? closeSearch(surfaceOf(front)) : onToggleFind();
      case "segments":
        return onSegments();
      case "notes":
        return openNotesPanel();
      case "wordSize":
        return setWordSize(wordSizeFrom(Number(arg)));
      case "back":
        return navigateBack();
      case "forward":
        return navigateForward();
      case "previousDifference":
        return onNavigate("difference", -1);
      case "nextDifference":
        return onNavigate("difference", 1);
      case "agent":
        return agentService.toggleWindow();
      case "analysisServer":
        return showAnalysisServer();
      case "paneLayout":
        return setLayout(layoutOffer.next);
      case "toggleMinimap":
        return codeScreenInFront() ? undefined : toggleMinimap();
      case "menu":
        return actions.get(arg ?? "")?.();
    }
  };
  const shellToolbar = useShellToolbar(toolbar, run, !menusOnly);
  if (shellToolbar || menusOnly) return null;
  return (
    <ToolbarView
      state={toolbar}
      run={run}
      sections={nativeMenuBar ? undefined : sectionsOf(entries)}
    />
  );
}

/** The commands a tab with a dock and no files answers itself, whatever its panels. */
const PANEL_TAB_COMMANDS: ReadonlySet<string> = new Set([
  MenuCommandID.newWindow,
  MenuCommandID.newTab,
  MenuCommandID.close,
  MenuCommandID.settings,
  MenuCommandID.back,
  MenuCommandID.forward,
]);

/**
 * The commands of a pane, which go to the pane in front: a dump's, or a panel's over any tab.
 *
 * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.actions
 */
const SURFACE_COMMANDS: ReadonlySet<string> = new Set([
  MenuCommandID.undo,
  MenuCommandID.redo,
  MenuCommandID.selectAll,
  MenuCommandID.cut,
  MenuCommandID.copy,
  MenuCommandID.paste,
  MenuCommandID.pasteInsert,
  MenuCommandID.fill,
  MenuCommandID.deleteBytes,
  MenuCommandID.insertMode,
  MenuCommandID.save,
  MenuCommandID.saveAs,
  MenuCommandID.revert,
  MenuCommandID.find,
  MenuCommandID.findInFunctions,
  MenuCommandID.findNext,
  MenuCommandID.findPrevious,
  MenuCommandID.noTool,
  ...TOOLS.map((tool) => toolCommand(tool.id)),
  MenuCommandID.minimap,
  MenuCommandID.goTo,
  MenuCommandID.selectBlock,
  MenuCommandID.toggleBookmark,
  MenuCommandID.editBookmark,
  MenuCommandID.bookmarks,
  MenuCommandID.segments,
  MenuCommandID.addCut,
  MenuCommandID.merge,
]);

/**
 * Whether a tab with a dock and no files answers `command`; what is about a dump's tab, its two
 * panes and its files, it does not.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.responds
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.forwardingTarget
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.validateMenuItem
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.validateToolbarItem
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.frontCommands
 */
export const answersInPanelTab = (command: string): boolean =>
  SURFACE_COMMANDS.has(command) || PANEL_TAB_COMMANDS.has(command);

/** What a text field, or the text of the card, answers with no panel up. */
const TEXT_COMMANDS: ReadonlySet<string> = new Set([
  MenuCommandID.cut,
  MenuCommandID.copy,
  MenuCommandID.paste,
  MenuCommandID.selectAll,
]);

/**
 * The rows of `entries` such a tab answers, a pane's greyed while no panel is up.
 *
 * @web-only a tab here hands the menu its rows, where upstream's validates the menu's own
 */
export const panelTabEntries = (entries: readonly MenuEntry[], panelUp: boolean): MenuEntry[] =>
  entries.flatMap((entry) => {
    if (!isMenuAction(entry) || entry.command === undefined) return [];
    if (!answersInPanelTab(entry.command)) return [];
    const greyed =
      !panelUp && SURFACE_COMMANDS.has(entry.command) && !TEXT_COMMANDS.has(entry.command);
    return [greyed ? { ...entry, disabled: true } : entry];
  });

/**
 * Window ▸ Analysis Server, the server's catalogue: the shell's alone, as the server is. Nothing
 * in a browser, nor without a token, as there is no cloud.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.validateMenuItem
 */
// help: menu.window.analysis-server
export function analysisServerItem(): MenuEntry[] {
  if (desktopOwnWindows() === undefined || !offersAnalysisServer()) return [];
  return [
    {
      label: L("Analysis Server"),
      command: MenuCommandID.analysisServer,
      shortcut: shortcutLabel(MenuCommandID.analysisServer),
      onSelect: showAnalysisServer,
    },
  ];
}

/**
 * The Agent button's state: filled while an agent is connected, the dot while one is at work, and
 * the service's state in its tooltip.
 */
export function agentToolbarState(
  agent: {
    readonly failure?: string | undefined;
    readonly running: boolean;
    readonly connections: number;
    readonly active: boolean;
  },
  pressed: boolean
): ToolbarState["agent"] {
  return {
    connected: agent.connections > 0,
    failure: agent.failure !== undefined,
    active: agent.active,
    pressed,
    title: `${L("Show the Agent window")} — ${agentStatusText({
      available: true,
      failure: agent.failure,
      running: agent.running,
      connections: agent.connections,
    })}`,
  };
}

/**
 * In the desktop shell, hands `toolbar` to the window's one toolbar whenever it changes, and runs
 * what it sends back (`Design/DESKTOP_TABS.md`, T8). Answers whether the shell draws it — then the
 * page draws none.
 *
 * @web-only a browser tab draws its own toolbar
 */
export function useShellToolbar(toolbar: ToolbarState, run: RunToolbar, handed = true): boolean {
  const bridge = desktopBridge();
  const shell = handed && bridge?.setToolbarState !== undefined;
  const latest = useRef(run);
  latest.current = run;
  const json = JSON.stringify(toolbar);
  useEffect(() => {
    if (!shell) return;
    bridge?.setToolbarState?.(JSON.parse(json) as ToolbarState);
  }, [shell, bridge, json]);
  useEffect(() => {
    if (!shell) return;
    // A tab of the shell: its heads take the raised surface the selected tab runs into (app.css).
    document.documentElement.setAttribute("data-shell-tab", "");
    (globalThis as Record<string, unknown>)[TOOLBAR_ENTRY] = (command: string, arg?: string) => {
      if ((TOOLBAR_COMMANDS as readonly string[]).includes(command)) {
        latest.current(command as ToolbarCommand, arg);
      }
    };
  }, [shell]);
  return shell;
}

/** What the shell calls, as a user gesture, to run a toolbar command in the selected tab. */
const TOOLBAR_ENTRY = "__byteripperToolbarCommand";

const nothing = () => {};

/**
 * The app's menus from a tab of the app's own, as a dump's tab makes them (`Toolbar`): with no
 * dump's tab open it is the one page left to say them again in the language, the shortcut profile
 * and with the recent files and projects as they are now. The same menus from every page, so
 * the shell hears of nothing new while a dump's tab is there as well.
 *
 * @web-only upstream's menu bar is the application's; a new language there waits for a relaunch
 */
export function AppMenus({ kind }: { readonly kind: PanelTab["kind"] }) {
  // Not before the recent files and projects are read: the menus would go out with none.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let gone = false;
    void Promise.allSettled([followRecentFiles(), loadRecentProjects()]).then(() => {
      if (!gone) setReady(true);
    });
    return () => {
      gone = true;
    };
  }, []);
  if (!ready || desktopBridge() === undefined) return null;
  return (
    <Toolbar
      menusOnly
      tab={kind}
      navigation={{ previousDifference: false, nextDifference: false }}
      onOpen={nothing}
      onOpenRecent={nothing}
      onClearRecent={nothing}
      onNew={nothing}
      onNavigate={nothing}
      onSave={nothing}
      onSaveAs={nothing}
      onRevert={nothing}
      onFill={nothing}
      onDeleteBytes={nothing}
      onSelectBlock={nothing}
      onGoTo={nothing}
      onBookmarks={nothing}
      onToggleBookmark={nothing}
      onJoin={nothing}
      onSegments={nothing}
      onSplitHere={nothing}
      onSaveAllSegments={nothing}
      onDuplicate={nothing}
      onFind={nothing}
      onToggleFind={nothing}
      onClose={nothing}
      onSettings={nothing}
    />
  );
}

/**
 * The toolbar and the menu items of a tab of the app's own in the desktop shell — the Annotations,
 * the Agent, Intel CPUID Lookup — handed to the window's one toolbar as a dump's is: the dumps' items, what acts on a dump disabled (`appTabToolbarItems`).
 *
 * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.prepare
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController
 * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.validateMenuItem
 */
export function AppTabToolbar({
  kind,
  onSettings,
}: {
  readonly kind: Exclude<OwnWindowKind, "help" | "analysisServer">;
  /** Settings…, which the page shows. */
  readonly onSettings: () => void;
}) {
  const agent = useStore(agentService.store);
  const server = codeServerToolbarState(useStore(codeAnalysisStore));
  useStore(settingsStore);
  const projects = useStore(projectsStore);
  const unseenNotes = useStore(agentAnnotationStore).unseen.size;
  const typing = useStore(textFocusStore).field !== undefined;
  const recent = useStore(recentFilesStore);
  // The recent files as the other tabs change them, for Open Recent here.
  useEffect(() => {
    void followRecentFiles();
  }, []);
  const notes = kind === "notes";
  // Back and Forward through the Annotations' own stops, which another page may change.
  const [, stopsChanged] = useReducer((count: number) => count + 1, 0);
  useEffect(() => (notes ? onNotesStopsChanged(stopsChanged) : undefined), [notes]);
  const back = notes && notesCanNavigateBack();
  const forward = notes && notesCanNavigateForward();

  // The menu bar over this tab is the app's, as over any (`desktop/appMenu.cjs`): what this page
  // can run of it is said here, by the app's ids, and the rest is greyed while it is in front.
  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.validateMenuItem
  // @upstream-differs AppKit asks the responder chain item by item; the page says it all at once
  useEffect(() => {
    const ownWindows = desktopOwnWindows();
    const rows: MenuEntry[] = [
      // File ▸ Close over the tab: the tab goes, asked as its ✕ asks. File ▸ Close Window is the
      // shell's own command over every tab: this window and every tab beside it.
      // @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.closeDocument
      // @upstream ByteRipperApp/CPUIDLookup/CPUIDLookupWindowController.swift#CPUIDLookupWindowController.closeDocument
      {
        label: L("Close"),
        command: MenuCommandID.close,
        onSelect: () => ownWindows?.close(),
      },
      {
        label: L("Settings…"),
        command: MenuCommandID.settings,
        onSelect: onSettings,
      },
      {
        label: L("Undo"),
        command: MenuCommandID.undo,
        disabled: !typing && !(notes && canUndoRemoval()),
        onSelect: () => {
          if (!undoInTextField(false) && notes) undoRemoval();
        },
      },
      {
        label: L("Redo"),
        command: MenuCommandID.redo,
        disabled: !typing && !(notes && canRedoRemoval()),
        onSelect: () => {
          if (!undoInTextField(true) && notes) redoRemoval();
        },
      },
      // The system's editing commands, for the fields: Electron's roles, whose keys the menu
      // answers itself (`shellKey`), as over a dump's tab.
      {
        label: L("Cut", { context: "edit" }),
        command: MenuCommandID.cut,
        shellKey: true,
        role: "cut",
        onSelect: () => runKeyAction(MenuCommandID.cut),
      },
      {
        label: L("Copy"),
        command: MenuCommandID.copy,
        shellKey: true,
        role: "copy",
        onSelect: () => runKeyAction(MenuCommandID.copy),
      },
      {
        label: L("Paste"),
        command: MenuCommandID.paste,
        shellKey: true,
        role: "paste",
        onSelect: () => runKeyAction(MenuCommandID.paste),
      },
      {
        label: L("Select All"),
        command: MenuCommandID.selectAll,
        shellKey: true,
        disabled: !typing && !notes,
        onSelect: () => {
          if (!selectAllInTextField() && notes) {
            selectAnnotations(orderedAnnotations().map((one) => one.id));
          }
        },
      },
      {
        label: L("Back"),
        command: MenuCommandID.back,
        disabled: !back,
        onSelect: notesNavigateBack,
      },
      {
        label: L("Forward"),
        command: MenuCommandID.forward,
        disabled: !forward,
        onSelect: notesNavigateForward,
      },
      {
        label: L("Annotations"),
        command: MenuCommandID.notes,
        onSelect: () => {
          recordUsage({ kind: "noteAction", action: "window_opened" });
          ownWindows?.open("notes");
        },
      },
      ...(agentService.isAvailable
        ? ([
            {
              label: L("Agent"),
              command: MenuCommandID.agent,
              checked: false,
              onSelect: () => agentService.toggleWindow(),
            },
          ] satisfies MenuEntry[])
        : []),
      {
        label: L("Intel CPUID Lookup"),
        command: MenuCommandID.cpuidLookup,
        onSelect: showCpuidLookup,
      },
      {
        label: L("Analysis Server"),
        command: MenuCommandID.analysisServer,
        onSelect: showAnalysisServer,
      },
      ...helpMenuEntries(),
      ...appMenuEntries(projects),
    ];
    // Open Recent opens its file in a new tab, as a file dropped here does.
    publishNativeMenuState(rows, appTabOpenRecent(recent.rows));
    // The keys of the same rows, which the page's dispatcher runs (`installShortcutKeys`).
    publishMenuCommands("page", rows);
  });
  const actions = new Map<string, () => void>();
  const items = appTabToolbarItems(
    agent.running || agent.failure !== undefined,
    notes,
    server !== undefined
  ).map(
    ({ id, enabled }, index): ToolbarStateItem => ({ id, key: `${id}${index}`, disabled: !enabled })
  );
  const toolbar: ToolbarState = {
    items,
    tools: [],
    help: encodeMenu("help", helpMenuEntries(), actions),
    findShown: false,
    wordSize: 1,
    back,
    forward,
    previousDifference: false,
    nextDifference: false,
    unseenNotes,
    agent: agentToolbarState(agent, false),
    server,
    layout: { label: "", toolTip: "", stacked: false },
    minimap: false,
  };
  const run: RunToolbar = (command, arg) => {
    recordToolbarCommand(command);
    if (command === "agent") agentService.toggleWindow();
    else if (command === "analysisServer") showAnalysisServer();
    else if (command === "notes") desktopOwnWindows()?.open("notes");
    else if (command === "back" && notes) notesNavigateBack();
    else if (command === "forward" && notes) notesNavigateForward();
    else if (command === "menu") actions.get(arg ?? "")?.();
  };
  useShellToolbar(toolbar, run);
  return <AppMenus kind={kind} />;
}
