# Desktop shell — several windows, one workspace

> **The owner's decision (2026-10-22).** The desktop shell runs as **one
> process with several windows**, and those windows are **one workspace**, as
> upstream's are: recorded together, restored together, held by one project.
> The shell gets File ▸ New Window and upstream's ways of carrying a pane or a
> fragment panel from one window into another or into a new window. **Tabs are
> not part of this work** — they come after it, built on `WebContentsView`
> ([maxshevelev/ByteRipperWeb#1](https://github.com/maxshevelev/ByteRipperWeb/issues/1)).
> The browser edition is unchanged: one workspace per browser tab, D11.

## Why one process

Today every launch of the shell is a process of its own on one profile. Two
processes fight over the profile's locked databases (IndexedDB, OPFS), Web
Locks do not reach from one to the other — so two of them can take up the same
workspace or the same project — and with persistent undo two of them would
append to the same journal. `app.requestSingleInstanceLock()` settles it: a
second launch hands itself to the first and quits.

## The model: a window is a page, the main process holds them together

Each window is a `BrowserWindow` holding today's page: its own renderer, its
own `sessionStorage`, its own workers. **What a browser tab is now, a window is
in the shell** — upstream's `TabState`, one per window until tabs come. The
page's code keeps its module-level stores; nothing in it learns that another
window exists except through the main process.

Rendering every window from one page (child windows driven through portals)
was considered and rejected: ~190 uses of the global `window` and `document`
across 34 files, and the canvas renderers' device-pixel ratio, would all have
to learn which window they draw in.

The main process (`desktop/windows.cjs`) is what upstream's `AppDelegate` is
for its windows:

- the list of windows, front to back, and each one's frame;
- making a window (`makeWindow`), cascaded off the one in front;
- the app-wide registry of open files (upstream's `OpenDocumentRegistry`,
  rule 6: a file is open once in the app);
- the workspace's structure, and the project the app has open;
- quitting: every window asked, the last snapshot written, then the exit.

## Upstream's window features, and what the shell takes

From upstream's `TABS_PLAN.md`, `PANE_DRAG_PLAN.md`, `WORKSPACE_PLAN.md` and
`FRAGMENT_PANELS_PLAN.md`, with tabs left out:

| upstream | here | phase |
|---|---|---|
| File ▸ New Window (⇧⌘N), cascaded, a usable size | Same; Ctrl+Shift+N on Windows | D1 |
| Launching again with the app open | The window in front comes forward (a second launch never makes a process) | D1 |
| The window's title (`Empty`, the file, `A ↔ B`, `— project`) | Already the page's `document.title`; the shell's window follows it | D1 |
| One menu bar, routed to the key window | A menu per window (Windows/Linux `setMenu`), the focused window's as the app's (macOS) | D1 |
| Close Window (⇧⌘W), ⌘W stepping pane → window | ⌘W/Ctrl+W as upstream; Close Window closes the window | D1 |
| Quit with several windows: each asked about unsaved work in turn, then the last snapshot | File ▸ Exit asks every window, each in its own page and panel by panel (`src/state/closingWindow.ts`), about what the workspace does not hold; the first Cancel keeps them all; the shell's own question is for a page that hangs or has gone | D1 (asking), D2 (snapshot) |
| The workspace: `windows[]` front to back, each with its frame and its tab | Same, version up; each window records its own `TabState`, the main process the structure | D2 |
| Restore at launch: every window, the front one last and key, frames | Same: the main process opens one window per recorded window, hands each its id | D2 |
| Closing the last window quits, keeping it in the workspace | Same; with an app tab open, the last dump's tab closes and the app runs on with it (`DESKTOP_TABS.md`) | D2 |
| Closing a window that is not the last removes it from the workspace | Same | D2 |
| A project is every window; opening one replaces them all | Same; Save as Project… writes all windows | D3 |
| A file already open elsewhere: Show in Its Window / Move to This Window / Cancel | Same, through the main registry | D4 |
| Dragging a pane onto another window's pane: move, swap, join, duplicate (Option) | Same | D5 |
| A pane into a new window: the pane header's Open in New Tab, the New Tab strip | **Open in New Window**, the **New Window strip** while a pane is dragged | D5 |
| A fragment panel into a new window: the pill's Open in New Tab, the strip | **Open in New Window** on the pill, the strip | D6 |
| A panel let go on another window's free half becomes that pane (`7a11bed`) | Same | D6 |
| A folded panel dragged off by its pill as by its header, in the pane's own drag picture (`0febe41`) | Same; the raised panel's header carries it too, dragged sideways or up — a pull down is the fold | D6 |
| Bookmarks: copied with a torn-off pane, a moved pane adopting the receiving window's | Same | D5 |
| The agent sees every window's documents (`AgentDesk`, front to back), brings a window forward | Same, the main process routing a call to the window that holds the document | D7 |
| App-wide: the annotations, the find string, the settings | Kept in step across windows (`BroadcastChannel`, `storage` events) | D7 |
| The Annotations, Agent, Help, Intel CPUID Lookup and Analysis Server windows (singletons, the app's and not a window's) | **One each.** The help a window of its own (the owner's decision, 2026-10-22); the Annotations, the Agent, Intel CPUID Lookup and the Analysis Server tabs beside the dumps, as upstream's (the owner's decisions, 2026-12-09; `Design/DESKTOP_TABS.md`, G130): Window ▸ Annotations, Agent, Intel CPUID Lookup and Analysis Server (a tab since 2026-12-25, G145) bring the one there is into the window asked from — with no window of the workspace open, beside the app tab open, or standing alone in a window of its own (G130) — Help brings its window forward; an app tab taken out into a window of its own takes the size it last had standing alone, as upstream's `AppTabToolbar.keepOwnSize`; in the browser they stay panels of the dock | D7b–D7d |
| The Settings window | Stays the dialog of the window it was opened from; the settings themselves are the app's (D7a) | — |
| Tabs: New Tab, the tab bar, Merge All Windows, Move Tab to New Window | Ported — issue #1, `DESKTOP_TABS.md` (G105, closed) | T1–T9 |

## How a pane crosses from one window to another

Upstream moves the `PaneViewModel` object itself, so the edits, the undo
history, the segments and the file watcher go with it. Here the documents are
not the windows' at all: every file session — the file, its changes, their
history, its cuts — lives in the session host, one `SharedWorker` every window
connects to (`Design/FILE_SESSIONS.md`). A pane crossing to another window is
therefore **a view moving**: the window it leaves names the pane's session and
hands over the pane's own record — its file, where the reader was, the files
its pieces' links name — over `BroadcastChannel`; the window it reaches shows
the same session. Nothing of the document is written out or rebuilt, so
nothing can be left behind: Undo in the window a pane went to takes back what
was done in the window it came from. Only once the target has the session does
the source let the pane go, and its going does not end the session. A target
that goes or hangs before then leaves the pane where it was; one asked for
twice is the later asker's, and the earlier takes it off its screen again; a
window asked to close meanwhile waits for it, four seconds at most.

A `FileSystemFileHandle`, a `File` and a `Blob` cross between same-origin
windows over `BroadcastChannel` without a copy through the main process; the
main process only says which window is the target.

**Parts linked across windows.** Upstream's links from a part to its parent
reach across windows (Update in Parent, Show Parent), and so do these (G111): a
link names the parent's session, which a window can watch without showing it,
so a part carried away keeps its way home and a parent carried away keeps its
parts. The parent's bytes are read and written in the session itself; the UEFI
planner and showing the source are asked of the window that shows the parent
(`parentLinks.ts`). The link is written down too (G112): a parent in another
window is named by that window's workspace and its pane's id there, and at
restore that window takes the part out of the pane once it is back.

## Where the workspace is written

The owner's split (2026-10-22): **the session's workspace in the browser's own
storage, a project in its folder through IPC.**

- **A window's tab** — panes, carets, segments, tool panels — stays its page's
  record in IndexedDB under the window's workspace id, as a browser tab's is.
  Two windows have two ids, so their records and their kept bytes never meet.
- **The session's kept content** — an untitled document's bytes, a file's
  unsaved changes, and with persistent undo the journals — moves to **OPFS**
  (P3–P6 of `PORT_WINDOW_07A3928_21A2889.md`): a file there is appended in place
  from a worker, and every window of the app reads it, which is also what lets
  a pane carried into another window take its history along. Today it is whole
  values in IndexedDB.
- **How a restore stands** is the main process's too (2026-12-26, upstream
  `7f25ae06`): every window's page tells it its steps and documents, and it
  shows the one window over the app until they are through
  (`desktop/restoreProgress.cjs`, `Design/WORKSPACE.md`, "Restoring").
- **The structure** — the windows front to back, each one's id and frame — is
  the main process's own, `userData/Workspace/Windows.json`, written by Node
  when it changes (D2). Nothing of the page's crosses to be written there.
- **A project** (`.brw`) is a folder holding everything — `Project.json` with
  every window, `Kept/`, the journals — and is written **by the main process,
  by path, over IPC** (D3): one `Project.json` names every window, which no one
  page can write, and appending a journal through a directory handle would copy
  the whole file each time. The folder is picked through Electron's dialog,
  which gives a path; the shell's projects no longer go through
  `showDirectoryPicker`. That bridge is the page's only way to write to the
  disk by path, so it is fenced: inside the open project's folder and nowhere
  else, every path normalised, `..` and links out refused.

## Phases

Each phase ends with the checks green (`npm run check`, `desktop` tests, the
anchor check, the help checks) and its share of `GAPS.md`, `ANALYSIS.md` and
the module map moved.

- [x] **D1 — one process, several windows.** `requestSingleInstanceLock`,
  `second-instance` bringing the front window forward, `desktop/windows.cjs`
  (the list, `makeWindow`, cascade), File ▸ New Window in the shell's menu,
  a menu per window, Exit closing every window with each one's question,
  the agent endpoint served by one window and handed on when it closes,
  the zoom kept app-wide. Help: `opening-files.md` (`menu.file.new-window`)
  with an edition phrase, in en/ru/de.
- [x] **D2 — one workspace.** The structure in the main process
  (`Windows.json`), each window's tab its page's record as now, restore of
  every window with its frame and the front one last, the last window closing
  keeping it, a window closed for good forgotten, and a quit that asks every
  window before any goes and has each write its last snapshot. The browser keeps
  its IndexedDB record of one tab — it has no workspace at all since
  `04d9d31`, so nothing there changes.
- [x] **D3 — projects of every window.** Open / Save as / Close Project at
  the app's level, a project replacing every window, the folder chosen by
  path. The windows replaced are closed as at a quit, each page hearing
  `pagehide`, one second for all of them; a window, a tab or a file asked for
  from outside meanwhile waits for the project's windows (`outside` in
  `windows.cjs`), and at a quit is not made. The commands are given from the
  app's own tabs as from a dump's, with or without a dump open (G164,
  `Design/DESKTOP_TABS.md`).
- [x] **D4 — a file open once in the app.** The registry in the main process,
  Show in Its Window / Move to This Window.
- [x] **D5 — a pane carried between windows.** The parcel; pane drop on
  another window (move, swap, join, duplicate); Open in New Window from the
  pane header in a comparison; the New Window strip while dragging; bookmarks.
- [x] **D6 — a fragment panel carried.** Open in New Window on the pill, the
  strip, a panel let go on another window's free half. Upstream's `0febe41`
  made its pill a drag source too: the pill here wears the plate the panel's
  pane would wear dragged by its header, its own glyph and name.
- [x] **D7 — app-wide state.** The owner's decision on 2026-10-22: the
  annotations, the agent and the help are the app's, so in the shell each is a
  window of its own, as upstream's are, rather than a panel of every window's
  dock. In four steps:
  - [x] **D7a — the settings in step.** A setting changed in one window is in
    force in every other (`BroadcastChannel` "byteripper-settings", each page
    reading the settings again: font, theme, language, word size, layout,
    grouping, the warning, the agent's switches); the recent searches and the
    find switches (`storage` events); Open Recent ("byteripper-recent-files").
    The find *string* is not shared: the web keeps a history where upstream has
    the find pasteboard (the owner's decision, module map), and the history is
    now the app's. The same holds between a browser's tabs.
  - [x] **D7b — the app's own windows; the help.** The main process makes one
    window per kind (`help`, `notes`, `agent`, and since G126 `cpuid` for Intel
    CPUID Lookup; `openOwn` in `windows.cjs`),
    the kind handed to its page by the launch (`WindowLaunch.own`), keeps
    where each stood (`Workspace/OwnWindows.json`), and leaves them out of the
    workspace's windows, its structure and a project; they do not hold the app
    open once the last window of the workspace has gone — since the app tabs (2026-12-09) the help
    alone, an app tab keeping the app running as upstream's does (`DESKTOP_TABS.md`). A Mac's menu bar over
    one of them stays the workspace window's in front. The help book moved into
    its window: every `?` and Help ▸ … asks the shell to open or raise it at
    the page named (`showHelp`), and the window keeps the reader's place;
    ⌘W closes it. It is not reopened at launch.
  - [x] **D7c — the Annotations window.** The annotations are the app's: every
    page holds the same set (`annotationWindows.ts`), tells the others of each
    change over `BroadcastChannel` "byteripper-annotations", and puts what it
    is told together with its own by id against the version both last agreed
    on (`mergeAnnotations`): an annotation added, removed or edited in either
    window survives, one made in both under one id gives this window's a new
    id. An annotation on a document with no file is known to the other windows
    as being in its window (`AnnotationFile` "elsewhere"), and goes with that
    window. The Annotations window is one more such page, showing the cards;
    a card's place is shown by the window holding its document, or — for a file
    no window holds — by the window last in front, which opens it. Window ▸
    Annotations and the toolbar's Annotations button after Segments open it,
    the button carrying the count of the agent's notes not yet seen; the window
    counts as up while it is in front. It is not reopened at launch.
  - [x] **D7d — the agent service and the desk over every window.** One service
    for the app, in the main process (the owner's decision, 2026-12-09, which
    replaced its first home, a hidden Agent window's page): `desktop/agent.cjs`
    runs `src/core/agent/agentHost.ts`, built for it by `npm run build:agent`.
    It holds the endpoint, the protocol, the log and the tools' statistics, and
    goes on whatever window or tab closes; the tools it lists are those the
    windows describe (`agent:catalogue`), kept in `agent-tools.json` so it
    answers before a window is up.
    A document's id comes from one counter in the main process (`agent:mint`),
    so it names its window. Each call is run by a window of the workspace
    — sent to it over IPC (`agent:call`), the windows telling each other what
    they hold over BroadcastChannel "byteripper-agent" — the one holding
    the document it names, or the one in front; `documents` asks every window
    and lists them front to back, each a `tab`; two documents in two windows
    are refused. The service tells every page what it is doing
    (`agent:status`) and the Agent tab its log (`agent:log`); the Agent tab is a
    view of it, titled with the connections, and closing it leaves the service
    running. A place shown brings its window forward. A window says itself to
    the service before its restore is over — at a launch, after a reload —
    and says that it is restoring (`Runner.restoring`): a call waits for it, as
    upstream's endpoint serves nothing until its launch has reopened the
    windows' files; a call naming a document already open does not wait, and
    past `WINDOW_ARRIVAL_MS` a call is answered with what there is. A restore
    waiting for a person's click is over for this.
    The Analysis Server's tab says so too while its Code panels come back
    (`startAnalysisServerWindow`): their first reading, which begins once the
    shell has said how the server stands; a panel left waiting for the server
    is over for this.

Then persistent undo (P3–P8 of the port window) lands on top of D2's writer,
and a moved pane carries its history.

## Docs this changes

- `IMPLEMENTATION_PLAN.md` D11 and `ANALYSIS.md` § Tabs, windows, panes: the
  shell's exception — several windows, one workspace — the browser unchanged.
- `GAPS.md`: the "several windows" row out of Dropped for the shell; new
  `later` rows for the history and the parts across windows until they cross.
- `WORKSPACE.md`: the shell's workspace written by the main process.
- The module map: `AppDelegate.newWindow`, `makeWindow`,
  `MainViewController.closeWindow`, `askAboutFileOpenElsewhere`,
  `OpenDocumentRegistry`, `PaneDrop`, `tearOffFragment` and their tests from
  `n/a` to ported (shell) or `later`.
