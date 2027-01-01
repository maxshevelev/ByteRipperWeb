# Tabs in the desktop shell

> Window tabs in the desktop shell, with the behaviour upstream's AppKit tabs
> have (`TABS_PLAN.md` in the ByteRipper repository). **Desktop shell only.**
> The browser edition leaves tabs to the browser (D11). Issue #1.

## The owner's decisions (2026-12-08)

- **One implementation of our own on every platform the shell builds for.** The
  shell does not use AppKit's native tabs on a Mac. The Mac has the native app,
  and no Electron build for it is wanted. The shell still runs on a Mac for
  debugging, and the tabs there must be the same code the Windows build runs.
- **The tab strip follows AppKit's tab bar** (the owner's decision, 2026-12-09,
  replacing "always visible" of 2026-12-08). A window of several tabs always
  shows it; a window of one has none until **View ▸ Show Tab Bar** shows it
  there, and the last choice holds for windows opened afterwards and for a
  window left with one tab (T9).
- **Ctrl+F4 on Windows does what ⌘W does on macOS.** It closes the active pane's
  file. When the tab shows no file any more, it closes the tab, and the last tab
  closes the window. Ctrl+W is the same command.

## What changed since issue #1 was written

- The windows work is done (`DESKTOP_WINDOWS.md`, D1–D7): one process, several
  windows, one app-wide workspace.
- The file sessions live in the session host (`FILE_SESSIONS.md`, S0–S10). A
  pane is a view of a session, so carrying a pane into a tab of its own needs
  nothing beyond what carrying it into another window already does: the
  history goes with the session. **The dependency on persistent undo is gone.**

## The model

- **A tab is a page.** It is today's window page, placed in a
  `WebContentsView`. Everything that is the window's now becomes the tab's: its
  renderer, its `sessionStorage`, its workers, its workspace record (panes,
  carets, segments, tool panels). The page's code does not learn it is in a tab.
- **A window is a `BrowserWindow` holding a tab strip and the selected tab's
  view.**
  - The strip is a small view of its own (`tabstrip.html`, `tabstrip-preload.cjs`)
    along the top of the window's content, under the menu bar.
  - **Under the title bar until T7.** On Windows the menu bar belongs to the
    native frame: `titleBarStyle: "hidden"` takes it away with the title bar, so
    the menu in the title bar is a menu the app draws (T7, the owner's decision,
    2026-12-08).
  - The tabs that are not selected stay alive but out of the view tree.
- **Moving a tab reparents its view** to another window's `contentView`. Nothing
  is reloaded or serialised: the page, its undo and its panels stay as they are.
- **Tabs in one page as React components were rejected.** 37 module-level
  stores would have to become per-tab instances, and about 190 uses of the
  global `window` and `document` would have to be rewritten (issue #1).

## The main process as a window manager

- It lays out the strip and the selected view when the window is resized,
  maximised or put in full screen.
- It moves focus between the strip and the page, and back to the page when a tab
  is chosen.
- **The menu bar is the app's, not a page's** (the owner's decision,
  2026-12-09; `desktop/appMenu.cjs`). Every window and every tab shows the same
  menus, from the window's first frame, and nothing — a tab of another kind, a
  page still loading or one that crashed — takes them away or changes their
  height. A page only says how the items stand in it: which can be chosen,
  which are ticked, the words of the few that change (Undo Typing, Download).
  An item a page says nothing of is greyed. The app's own commands — New
  Window, New Tab, Close Window, Exit, the zoom, Move Tab to New Window, Merge
  All Windows — are run by the shell and can always be chosen. The menus' make
  is the app's definition (`Toolbar.tsx` → `desktopMenu.ts`, `shapeOf`): the
  page of every tab builds the same one (`Toolbar`, and `AppMenus` over the
  app's own tabs) and hands it over when the language, the shortcut profile, the
  recent files or the recent projects change it, the shell keeps one for the
  whole app and on disk (`menu-shape.json`), and the first start before any page
  has spoken shows the shell's own commands. The annotations' tab runs what
  applies to it — Close, Settings…, Undo and Redo of a removal, Select All, the
  projects' commands, the Window and Help menus — and greys the rest.
- **The app's commands over the app's tabs** (2026-12-26, G164). What upstream's
  `AppDelegate` answers whatever window is in front is answered over the
  Annotations, the Agent, Intel CPUID Lookup and the Analysis Server too: Open
  Project…, Open Recent Project with its Clear Menu, Save as Project…, Close
  Project (greyed with no project open), About ByteRipper and Check for
  Update…. The rows are one list, a dump's menu and an app tab's alike
  (`src/ui/shell/appMenuRows.ts`), and so are the dialogs they put up
  (`AppDialogs.tsx`). Open Recent opens its file in a new tab beside it, as a
  file dropped on the tab does (upstream's `AppDelegate.openRecentFile`,
  `7f25ae06`; `src/ui/shell/appTabRecent.ts`), and its Clear Menu clears the
  list; a row the shell gave no path is greyed. An app tab hands over the whole menus as a dump's does (G166), so
  they follow the language and the recent projects with app tabs alone open; it
  learns the open project from the main process
  (`project:current`) and that it changed by `project:changed`. A session of
  app tabs alone is saved, opened and closed as a project, and the question
  whether to save it is asked in the tab the command was given in.
- **The scheduled check for a newer version** (2026-12-26, G166) runs in every tab,
  a dump's and the app's own, as upstream's one updater runs whatever tabs there
  are. The tabs ask in turn, under one lock, and share the day, so one question is
  asked for all of them; what one finds, the tab in front offers
  (`updateStore.ts`, `inTurnInApp`).
- It takes **Ctrl+Tab** and **Ctrl+Shift+Tab**, and Windows' **Ctrl+Page Down**
  and **Ctrl+Page Up**, in `before-input-event`, before the page sees them.
  **Ctrl+1…9 do not choose a tab:** they are the tools' (Tools ▸ …) in every
  profile, as upstream's ⌘1…⌘9 are.
- A tab with unsaved work is asked about it before it closes, in its own page:
  panel by panel, a part offered Update in Parent, then its files, as upstream's
  `mayClose` does (`windows.cjs`, `mayClose`; `src/state/closingWindow.ts`). A page
  that hangs or has gone is asked about by the shell's own question over it.
  The Analysis Server's tab, whose panels hold documents too, is asked likewise,
  after the dumps' tabs (`tabsWithPanels`).
- The workspace structure it writes gains tabs (below).

## The workspace

- **`Windows.json` and a project's `Project.json` gain two optional fields per
  entry**, and no version:
  - `window`: the same number for every tab of one window, the windows
    numbered front to back;
  - `selected`: the tab the window shows.
- Entries stay one per tab, as they were one per window: the windows front to
  back, the tabs of each in strip order. Each tab's record in IndexedDB is
  found under its id as before.
- **Why no version.** CLAUDE.md: "An added optional field needs nothing." A
  build before tabs reads each tab as a window of its own and loses nothing; a
  file written before tabs has no `window`, and each entry is a window of one
  tab. A version raised here would have made an older build refuse the session
  for no gain.

## Behaviour, against upstream

| Upstream (AppKit) | The shell |
|---|---|
| ⌘T, the bar's `+` | Ctrl+T, `+` on the strip. A new tab opens empty, as a new window does |
| ⌘W: closes the file, then the tab | Ctrl+F4 and Ctrl+W: the same rule (above) |
| ⌃Tab / ⌃⇧Tab | Ctrl+Tab / Ctrl+Shift+Tab, Ctrl+Page Down / Up |
| Tab closed by its ✕ | The ✕, or the middle mouse button |
| Reordering tabs by dragging | Dragging within the strip |
| Move Tab to New Window, Merge All Windows | The same items in the Window menu and the tab's context menu |
| A tab dropped on another window's bar | The tab dragged off its strip and let go on another window's: the main process finds the strip under the pointer and carries the view |
| A tab dragged out into its own window | A tab dropped outside every strip opens a window under the cursor |
| The window follows the mouse while a tab is torn off | **Not planned.** Costly and fragile |
| Show Tab Bar / Hide Tab Bar | View ▸ Show Tab Bar / Hide Tab Bar, as AppKit's (T9) |
| Show All Tabs | n/a: Windows has no such gesture |
| A pane's Open in New Tab, the New Tab strip while a pane is dragged | The same. The pane is carried as it is between windows (S8) |
| A fragment panel's Open in New Tab, a panel dropped on the strip | The same, as D6 does for windows |
| A sheet holds its window: the tab bar, the toolbar and the menus' commands wait for it | A dialog up in the selected tab is modal to the whole window (`setModal`): the strip, the toolbar and the title bar lie under the backdrop's shade and take nothing, the tab keys and the tab commands do nothing, and every item of the menus is greyed — the app's own commands too — but Cut, Copy and Paste, for the dialog's fields. In the browser `showModal` already holds the page's toolbar and ☰ menu |

## Costs to accept

- **Memory.** Each tab is a renderer with its workers. Measure it in T1 before
  building further: the estimate is 60–120 MB on top of the content.
- **More code in the main process.** The view layout, focus, menus per tab and
  close questions per tab all live there.

## Phases

Each phase ends with `npm run check` and the desktop tests green, and the shell
driven through what the phase changed.

- [x] **T1 — a tab is a view.**
  - `WebContentsView` per tab and the strip under the menu bar (`tabs.cjs`).
    `windows.cjs` keeps its code: a tab answers what it asked of a window, so the
    workspace, the quit walk and the projects work one record per tab.
  - New Tab, closing a tab under the Ctrl+F4 rule, switching tabs, the selected
    tab's menu, the unsaved-work question.
  - Help: `opening-files` in en, ru and de; the chords `newTab`, `nextTab` and
    `previousTab`.
  - **Measured** in Electron 44 on a Mac: an empty tab is a renderer of about
    95 MB resident (four new tabs took the renderers from 400 to 787 MB).
  - Driven over the DevTools protocol: New Tab from the menu and the strip's `+`,
    the strip's ✕, Close on an empty tab, Close Window with another window open.
    Ctrl+Tab is a key the protocol's synthetic input does not raise in
    `before-input-event`, so it is covered by `tabs.test.cjs`; the owner checked
    it by hand, with the strip's ✕, on 2026-12-08.
- [x] **T2 — the workspace.** The tabs of a window are written under one
  `window` with the shown one `selected` (`windows.cjs`: `inStripOrder`,
  `tabEntry`, `groupedWindows`, `makeAll`), and a launch, a project opened and
  a project closed make them again in one window, in strip order, the shown one
  shown. Tested in `desktop/test/windows.test.cjs`. The app's tabs — the
  Annotations, the Agent, Intel CPUID Lookup, the Analysis Server (since
  2026-12-25, G145) — are entries of the same list,
  with their kind (`own`) in place of an id and, for the Annotations, the cards
  selected (`cards`), for the Analysis Server its Code panels (`codePanels`,
  since 2026-12-26; `desktop/ownState.cjs` says what is taken of either); a
  launch makes them again at their places
  (`restoreOwnTab`), and a window that held only app tabs comes back as a window
  of them. A build before them passes over an entry with no id.
- [x] **T3 — tabs between windows from the menu.** Window ▸ Move Tab to New
  Window and Merge All Windows, and the same two with New Tab and Close Tab on
  the tab's context menu (`tabs.cjs`: `moveTab`, `moveToNewWindow`,
  `mergeAll`); a tab dragged along its strip takes its new place (`reorder`).
  The view is carried between windows, nothing is reloaded. The menu items are
  always enabled and do nothing where there is nothing to move: the page does
  not know how many tabs its window has. Driven over the DevTools protocol on
  2026-12-08: a tab moved out, merged back, reordered by a real drag.
- [x] **T4 — tabs dragged.** A tab pulled more than 24px above or below its strip
  is out of it and the others close the gap. Lifted 4px up or down at all, the tab is already a small window of its own that follows the system's cursor over every window and beyond them, until it is let go (`tabs.cjs`, the ghost; drawn from the tab's title and theme colours, since a view's surface cannot always be captured). The strip the picture is over makes room where the tab would go in (`strip:incoming`). Let go on
  another window's strip it joins that window at the place under the pointer;
  let go anywhere else it opens a window of its own with the pointer on its
  strip (`tabs.cjs`: `dropTab`, `stripUnder`). A window of one tab let go off
  every strip stays put. Not HTML drag and drop, as first planned: the strip
  keeps the mouse while the button is down, and the main process reads the
  screen point — the system's cursor, so it holds on displays of different
  scale. Where strips overlap, the window last in front takes the tab. A tab let
  go over another window's page, not its strip, opens a window of its own, as
  in Chrome. A tab pulled out of its strip and let go back over it is torn off as
  anywhere else; laid back level with the strip first, it is a tab on it again. A torn-off window has the source's normal size and stays on the
  display it is let go on. On a Mac a window on another Space still counts as
  visible, so a tab could in principle land on a strip the reader cannot see.
  Tested in `tabs.test.cjs`; a drag between two real windows, and a straight
  pull down, are checked by hand.
- [x] **T5 — panes and panels into tabs.** Open in New Tab, and the New Tab strip
  while a pane or a panel is dragged. Whatever a page hands over (`window:new`
  with a handover: a pane, a part's panel, files dropped on the strip, files
  the system opens with the app while the window at hand is busy) opens in a
  tab of the window of the one that asked, selected, as upstream's `openInNewTab` does;
  File ▸ New Window, which hands nothing over, stays a window. The words are
  upstream's: Open in New Tab, Move to New Tab, Duplicate to New Tab.
  A tab's menu on the strip speaks the app's language, not the system's (the
  page hands its words over, `tabs:words`), and the system draws it — and the
  window's buttons — in the app's theme (`nativeTheme.themeSource` from the
  page's theme setting).
- **One theme for the whole window.** The head, the toolbar, the strip and the tab's page are views
  of their own, and must change theme together. The theme setting is the pages'; the shell keeps its
  last word (`appearance.json`, `desktop/appearance.cjs`) and takes it before the first window, so
  each view's first paint is already in it. A page out of its window hears the system's theme change
  only once it is shown again, so colours it said in the other theme are passed over for those of the
  theme in force (`colorsOf`, `tabs.cjs`), and the ground under the window and every tab follows.
  A theme changed while every window was covered is heard by no page: the shell has both palettes.
- **The Annotations as a tab** (the owner's decision, 2026-12-09), as upstream's
  `NotesWindowController` is: one for the app, opened in the window of the tab it was asked
  from or raised where it is, closed as a tab; its picture before its name on the
  strip, and a toolbar in the dumps' place (Back and Forward, the help, the Agent
  button), which T8 makes data like the dumps'. Asked for with no window of the workspace
  open, an app tab — the Annotations, the Agent, Intel CPUID Lookup, the Analysis Server — joins
  the app tab open, or else stands alone in a window of its own, where it last stood, which the
  next one joins (upstream's `AppDelegate.appTabAnchor`; G130, closed 2026-12-25).
- **An app tab keeps the app running** (upstream's `quitsInsteadOfClosing` and
  `AppTabWindow.shouldClose`, 2026-12-26). With an app tab open, the last dump's tab closed — by
  its ✕, Close Window, the window's ✕ — asks about its own work and goes; the app runs on with the
  app tab, whose panels, if it is the Analysis Server's, are not asked about. The last tab of all
  closing is the quit, as the last window's was: it asks every tab and keeps them, the app tab
  among them, for the next launch, which brings back the app tabs alone, with no empty window
  beside them (`restoreOwnTab`, `launch`); a project of app tabs alone opens so too. The help is a
  window apart and keeps nothing running. With no dump's tab open: New Tab and New Window work from
  the menu, the dumps' commands are greyed as over any app tab; a file from the system opens in a
  window of its own (upstream's `openHandedFiles`); the Dock icon and a second launch bring the app
  tab forward; the record of the last dump's tab is forgotten, or emptied and kept for what it
  carries, by the app tab's page (`startShellAppTab`). An agent's `documents` lists nothing, and a
  call that needs an open document is told "No file is open in ByteRipper." at once, as upstream's;
  only the tools that do something with no file open (`TOOLS_WITHOUT_A_FILE`: `open_dump`,
  `survey`, the annotations' tools, the code store's and catalogues' reading tools that run in a
  page) run in a dump's tab made beside the app tab for them (`windowForAgent`, upstream's
  `openInNewTab`) — behind the tab selected, which keeps the selection and the keyboard; `show`
  brings forward the tab it shows the file in. That tab goes again once a call leaves it empty and
  no other call runs there or waits — a failed call, or a `show` that put the file in a tab of its
  own (`closeMadeForAgent`); a call coming as it closes has a tab made afresh; one that comes after
  its call gave up goes too; the person's first action in it — selecting it, files given to it —
  makes it theirs, and it stays. While a dump's tab is open whose page has not said itself yet (a
  launch, a restore, a reload), a call waits for it (`RunnerTransport.coming`), and past that is
  refused as with no window. Upstream's `open_dump` needs no tab; here the documents are a page's,
  and a page is a tab. Tested in `desktop/test/windows.test.cjs`,
  `tabs.test.cjs`, `agent.test.cjs`, `src/state/agent/agentWindows.test.ts`.
- **An app tab takes a dropped file into a new tab** (upstream's `AppTabDropZone` and
  `AppDelegate.openDroppedFiles`, `043865db`). While files are over the Annotations, the Agent,
  Intel CPUID Lookup or the Analysis Server, one zone, **Open in New Tab**, covers the whole tab,
  its panels too; a pane carried there goes past it. Let go, the files open in one new tab beside
  it, in front, placed as a drop on an empty tab places them — the first two side by side. A tab
  that ends with nothing in it — the file was open elsewhere and shown there, or could not be
  read — goes again (`tab:left-empty`, `closeEmptyNewTab`), and the tab the files fell on
  comes back to the front, unless the window the file was shown in has the keyboard now.
  A dump's tab has the same zone while a dock panel is up over it (upstream's
  `FragmentPanels.fileZone`, `d547fb30`): the panes under the panel are out of reach, so the
  file opens in a new tab and this one is left as it was; with every panel folded the panes'
  own bands have it again. In the browser a raised panel goes on refusing a file.
  **File ▸ Close** over such a tab closes it, **File ▸ Close Window** its window with every tab
  in it, each asked as its ✕ asks (upstream's `closeDocument`, `AppTabWindow.closeEveryTab`).
  Tested in `src/ui/drag/appTabDrop.test.ts`, `desktop/test/windows.test.cjs`, `tabs.test.cjs`.
- **Files opened together** (upstream's `MainViewController.openTogether` and `openInNewTab`,
  `08a9877a`). However files reach an empty tab — a drop on it, **Open…**, the files the system
  hands over — the first two open side by side, File A active, the rest not opened with a word
  why; a file that stays open elsewhere, or cannot be read, does not keep the other from opening.
  Every New Tab zone — the strip over a dump, the zone of an app tab — and the files the system
  hands to a tab of their own place them so in one new tab, in front; a new tab in which nothing
  opened is not left behind (`tab:left-empty`, `closeEmptyNewTab`), unless it is the only dump
  tab. When a file is shown where it is open, at the person's answer, that tab stays in front and
  the other file waits in the new one: the page says so as it asks the tab to go, as the tab
  showing the file may come forward only after. Tested in `src/state/openPlacement.test.ts`,
  `desktop/test/windows.test.cjs`.
- **A tab springs forward under a drag** (the owner's request, 2026-12-09): a pane,
  a part's pill or files held over another tab of the strip for 0.7 s bring that
  tab forward, and the drag goes on into its page, onto its drop zones. The page
  the drag came from stays in the window under the new one until the next change
  of tab — a view taken out of its window would end the drag it began. The
  Annotations tab takes no pane and does not spring.
- **A new tab goes last** (the owner's decision, 2026-12-09): File ▸ New Tab, the
  strip's `+` and the app's tabs (the Annotations, the Agent, the CPUID lookup, the Analysis
  Server) each add their tab after every tab of the window, as a Mac's tab bar does.
  **A tab made of another's content goes right after it** (the owner's decision,
  2026-12-10): Open in New Tab, Move/Duplicate to New Tab and a pane or panel
  dragged into a new tab hand something over, and their tab opens next to the
  one it came from (`createPage`, a launch with a `handover`).
- [x] **T6 — the rest.** These cannot wait until after the work, because every
  phase above changes what they say:
  - The agent lists tabs and addresses them: `documents` gives each document its
    window's tab, front to back from 1, as upstream's (`agentWindows.ts`).
  - The help, in en, ru, de and uk: `opening-files` with edition phrases for
    `menu.file.new-tab` and the Window menu, and the chords as `[[key:…]]`.
    `help_names` and `help_editions` are clean.
  - Upstream's tab tests in `MultiWindowTests`: the tab labelled by its page's
    title, New Tab asking the window it was chosen in, the strip's `+` reaching its
    own window (`tabs.test.cjs`, `windows.test.cjs`). New Tab under Ctrl+T in the
    File menu waits for the File menu's flow tests (G24).

- [ ] **T7 — the menu in the title bar** (the owner's decision, 2026-12-08). On Windows
  the window's title bar is the strip's: the menu at its left, the system's minimise, maximise and close over its right end
  (`titleBarOverlay`, coloured as the strip). The rest of the row moves the window.
  The strip's free room moves it too, on every platform, as AppKit's tab bar moves
  its window (the owner's decision, 2026-12-10); the tabs and the `+` are pressed, not
  dragged by, and while a tab's menu is open the room is the page's.
  The toolbar's free room — the band, its spaces and an app tab's name — moves it as
  well (the owner's decision, 2026-12-10), as AppKit's toolbar does; its controls are
  pressed, and while a list hangs from it the room is the page's.
  - **Step 1, done:** the row and its lists. The strip draws the selected tab's
    `Menu`, described by the main process (`describeMenu`); an item chosen is run by
    the main process as the menu bar would run it (`runMenu`: its role or its click,
    with the window and the page). The window keeps the menu, hidden, so its keys
    work as before. A list dropped down covers the window with the strip's view
    (`strip:cover`), as a dragged tab does. On a Mac the shell keeps the system's
    menu bar; `BYTERIPPER_TITLED=1` turns the row on there to debug it.
  - **The toolbar above the tabs** (the owner's decision, 2026-12-08). The order down
    the window is the menu, the toolbar, the strip of tabs, the page; the three bands
    are one surface, the toolbar's, and the selected tab is the page's, which it runs
    into. The toolbar is the window's since T8. The title bar is a view of its own
    (`tabstrip.html?part=head`). On a Mac, with no title bar of the app's, the strip
    lies under the toolbar too.
  - **Step 2, done:** the keyboard as Windows has it. Alt pressed and let go alone, or
    F10, takes the keyboard from the page to the first title (`menuKey`, before the
    page sees the key); Alt and a menu's access key opens that menu. The access key is
    the letter after a `&`, or else the first letter of the item no item before it
    took (`accessKeys`), underlined while the keyboard is on the menu. Left and Right
    go along the titles and in and out of submenus, Up and Down through a list, Enter
    and Space choose, a letter chooses the item it is the key of, Esc folds one list,
    Alt or F10 leaves; leaving gives the page the keyboard back.
  - **The window menu** (the owner's decision, 2026-12-09): the app's icon at the
    head of the title bar opens Restore, Minimize, Maximize and Close, drawn as
    the menu bar's lists are; Alt+Space opens it from the keyboard, a double
    click on the icon closes the window. Move and Size are not offered: the
    system's own menu cannot be raised from a window without its title bar, and
    the bar and the edges move and size the window.
  - **Step 3:** checked on Windows by hand: Snap Layouts on maximise, the double
    click on the row, dark and light themes, the help's words on where the menu is.

- [x] **T8 — one toolbar for the window** (the owner's decision, 2026-12-08; done
  2026-12-09). The toolbar has left the tab's page: each frame has a view of its own
  for it between the title bar and the strip (`frame.bar`, `frameLayout`), there
  from the window's first frame, whatever its tabs do. A new tab is shown at once
  under it; nothing of the tab before it stays on screen while it draws.
  - **The view is the app's page in its toolbar part** (`index.html?part=toolbar`,
    `src/app/ShellToolbar.tsx`), with a preload of its own that gives it nothing but
    the toolbar's four messages (`desktop/toolbar-preload.cjs`). It reads the
    settings as every page does, so it is drawn in the app's theme and language.
  - **The state comes from the selected tab.** The page works out what its toolbar
    shows as data (`ToolbarState`, `src/ui/shell/toolbarState.ts`) and sends it
    (`tabs:toolbar-state`); the shell hands the selected tab's to the view
    (`bar:state`). A tab that has not said its own yet shows the one before it with
    every control disabled. The Annotations tab sends its own: Back and Forward, the
    help, the Agent button.
  - **A click goes back as a command** (`bar:run`), run in the selected tab as a
    user gesture, and the keyboard goes back to the page. Menus cross as rows with
    ids (`encodeMenu`, `decodeMenu`). A pull-down open — Tools, the help — has the
    view cover the window below its top (`bar:cover`) for the list to hang over the
    strip and the page.
  - **One code for the toolbar's look.** `ToolbarView` draws it in a browser tab and
    in the shell's view alike, from the same state.
  - The room the page left under its toolbar (`--shell-tabs-gap`) and its report of
    where the toolbar ended (`setToolbarBottom`) are gone: the page starts under the
    strip.
  - Tab does not go from the page into the toolbar, which is another view; it is not
    wanted (the owner's decision, 2026-12-09).

- [x] **T9 — the strip hidden with one tab** (the owner's decision, 2026-12-09).
  AppKit's rule, measured on macOS with a probe of `NSWindow` tabbing: a window
  of one tab hides the bar; **View ▸ Show Tab Bar** (Hide Tab Bar while shown)
  changes it in that window only, greyed in a window of several tabs, and keeps
  the choice for the app (`NSWindowTabbingShoudShowTabBarKey`), which a new
  window and a window that comes down to one tab take. Here: `frame.showsStrip`,
  `stripShown`, `toggleTabBar` and `tabBarOf` in `tabs.cjs`, the choice in
  `tabbar.json` beside the zoom (`main.cjs`), the menu item's words and state
  given by the shell (`run.stands` in `appMenu.cjs`); the item heads the View
  menu, as AppKit puts it in upstream's. With the strip hidden, a
  tab let go over the window's toolbar joins it, as AppKit's title bar takes
  one; an app tab — the Annotations, the Agent, Intel CPUID Lookup, the Analysis
  Server — shows its picture and name in the middle of the toolbar (upstream's `AppTabToolbar.show`,
  `ToolbarState.title`). Show All Tabs stays n/a. Tested in
  `desktop/test/tabs.test.cjs`; checked live on 2026-12-09.

## Docs this changes

- `ANALYSIS.md` § Tabs, windows, panes.
- `IMPLEMENTATION_PLAN.md` D11, for the shell's exception.
- `DESKTOP_WINDOWS.md`, whose "Tabs: … Not here — issue #1" row points here.
- `GAPS.md`: the rows for tabs move to Closed as their phases land.
- The module map: the `n/a` entries for `newWindowForTab`, `newTab`, the tab bar
  and Merge All Windows become ports anchored to the main process code.
- CLAUDE.md: "its tabs are issue #1" becomes this document.
