# Workspace — the session the page brings back

> **Desktop shell only (2026-10-21).** The owner withdrew the workspace, projects and Open Recent
> from the browser edition: a browser reopens a kept file only as far as it allows at the time,
> which is not a feature to rely on. All of it below runs in the desktop shell (`inDesktopShell`),
> where the same handles are read without a question — the shell grants its page every permission
> — and a file's path is there where a handle is not. In a browser the page starts empty on every
> load and deletes what an earlier build kept.

The web edition of upstream's `Design/WORKSPACE_PLAN.md` (G29). Upstream keeps
the windows of an app and restores them at its launch; a web page has a tab,
and "launch" has to be said in a tab's words. What follows is what the owner
decided (2026-10-20) and what it comes to in code.

> **Several windows in the shell (2026-10-22).** The shell is one process with
> several windows, and its workspace is every window (`Design/DESKTOP_WINDOWS.md`,
> D2): each window is a workspace id as a tab is here, recording its own tab as
> below, and the main process keeps the windows front to back with their ids and
> frames in `userData/Workspace/Windows.json`, opening them all again at launch.
> What follows about a tab is what each window does; "a fresh tab takes up the
> workspace left most recently" holds only for the one window a launch opens
> when the structure names none.

## What "launch" is

- **A reload restores the tab's own workspace.** The tab's identity is the
  `sessionStorage` key the bookmarks already keep (`byteripper.workspace`), so
  a reload, a crash of the tab and a restored tab all find it.
- **A fresh tab takes up the workspace most recently left that no open tab
  holds.** Every tab holds a Web Lock named after its workspace while it is
  open; a new tab — no identity in `sessionStorage` — asks which are held and
  adopts the newest one that is not, by writing that id as its own. Its
  bookmarks then come with it, being kept under the same id.
- With **Settings ▸ General ▸ Reopen the workspace at launch** off, nothing is
  recorded and nothing is adopted: a reload is an empty window as before. The
  switch is off after installation, as upstream's is.

## What a workspace is here

Upstream's model (`Packages/Workspace`), one tab instead of windows of tabs:

| | kept | how it comes back |
|---|---|---|
| File A / File B | name, size, date; the handle (Chromium) or the path (the shell) | the handle's `getFile`, the shell's `readFileByPath` |
| active pane | per tab | `setActivePane` |
| caret, selection, input region, insert mode | per pane | `setSelection`, the typing controller |
| scroll | the first byte on screen | `scrollLink.scrollToOffset` once laid out |
| bookmarks | already kept per workspace id | — |
| segments, minimap, find bar | per pane / surface | W3 |
| untitled documents, unsaved changes | bytes in IndexedDB | W4 |
| fragment panels, and a part let go on a pane | decoded again from their parents — a parent in another window of the shell is named `<workspace>#<pane>` and that window decodes the part once it is back (G112); a part that was put back into its parent says so (`putBack`, G161): the parent's history comes back too, and the update undone there leaves the edit in the part alone | W5 |
| tool panel, the Annotations panel | the parked state, the chosen cards | W6 |
| the Code panels of the shell's Analysis Server tab | the module's SHA-256, the code screen, its bookmarks, whether it was up — in the tab's entry of the desktop's structure and of `Project.json` (`codePanels`) | read again from the analysis store; one not at hand waits for the server and stays in the record (G145, 11g) |

Not kept, as upstream: undo history, search results, Back/Forward, app-wide
settings.

## Reaching the files again

A page cannot open a file by itself:

- **Chromium** keeps the `FileSystemFileHandle` a pane opened, in the
  workspace's record. After a reload its permission is often "prompt": asking
  needs a click. When every handle is already granted the files open
  silently, as upstream's; otherwise the empty window offers **Reopen the
  workspace** and the click asks for them. Declined, the workspace stays as it
  was, to be reopened later.
- **The desktop shell** reads the file by its path, as upstream does.
- **Firefox and Safari** give no handle: a file opened there does not come
  back, and the warning names it. What has no file — an untitled document —
  does (W4).

## When it is written

As upstream: continuously — a snapshot every 2 s while the page is visible,
on `visibilitychange` to hidden and on `pagehide`, written only when the
encoded value differs from the last one written. The record keeps `leftAt`,
the time the tab was last seen, which is what "most recently left" sorts by.
Records not seen for 30 days go, as the bookmarks' do.

A tab that shows a module of the analysis server's catalogue and nothing else
is not written, in the session or in a project (G145, `isLeftOutOfWorkspace`):
its bytes are the server's, read again from there. It is written once
something else stands in it.

## Restoring

Before the first render (`main.tsx`), the identity is settled. Once the shell
is up, the workspace is restored: files opened silently where they can be,
positions applied after layout, and one warning at the end listing files
that are gone or changed (`RestoreIssue`). A file that changed since keeps
its position only — upstream's `PaneRestore`.

In the shell, a restore shows how far it has got in one window over the app (upstream's
`RestoreProgressWindow`, `7f25ae06`): the steps — the files, the unsaved changes read back, the
parts, panels and code, the windows — the document being opened and a bar, and no window of the app
can be used meanwhile. Each tab's page restores its own record and tells the main process how it
stands (`workspace:restore-progress`, `RestoreProgress` in `src/core/workspace/restoreProgress.ts`):
the step it is at, how many things of it are done, and for the changes how many bytes it reads.
The main process takes them together (`desktop/restoreProgress.cjs`): the step the last tab is at,
never one the window has gone past, its things counted over every tab, its bytes weighed by each
tab's. The window is the app's page in its restore part, in the app's language and theme, given
how the restore stands and nothing else; it comes up at the first word of a tab whose record has
anything in it — a workspace with nothing in it shows none — and every other window is held, its
menus too, until it goes — on macOS under a clear window over the whole of it, as Electron's way to
disable one lays a grey sheet below its title bar. It goes by itself once every tab is through,
before any tab says what did not open (`workspace:restore-shown`), and it never stays: a tab whose page has gone, does not
answer or is closed, and a restore that failed, count as through, a quit takes it down, and no word
from any tab for a minute (`RESTORE_STALL_MS`) takes it down too, as does a page of its own that
does not load or has not drawn itself in a few seconds. Once down it does not come back in the same
restore: people may be at work in the other tabs by then. A quit asks every tab but those still
running their restore, as upstream's asks nothing of the restore; a project opened meanwhile — Open
Recent Project, the Finder — and files handed from outside wait until it is down and, for up to ten
seconds more, until no tab still runs its restore. Once down, the tab the launch or the project
brought to the front has the focus again, an app's own tab too. Upstream opens handed files at once, under its window;
here the tab in front is still being filled. The system's gesture to close it, Alt+F4, quits, as a
quit goes on past upstream's.

In the shell, a restore is one for as long as any window runs one (`restoreEpisode` in
`desktop/windows.cjs`): a launch's windows, a project's. The analysis server that failed to answer
a Code panel's question in it is not asked again in it (upstream's `ServerSilence`, `7f25ae06`):
the main process, where the store is, keeps the first failure's words on the restore, and every
later panel reads what this machine holds and is refused the rest at once in those words. A page
learns nothing more of the server than it did.

### What did not open (upstream `7470c646`)

What a restore could not open — a file no longer at its path or refused, a document whose kept
bytes cannot be read, a part with nothing to be taken out of — stays in the tab's record as
`Workspace.unopened` (an added optional field), written with every snapshot until the person
chooses **Forget What Did Not Open** in the warning (`WorkspaceCarry`). Its kept files are held
meanwhile (`ContentKeeper.hold`), so no snapshot removes the unsaved changes of a file that is
gone, and the handles of its files are written beside the record under keys of the carry's own
(`u1`, …). A restore that stops half-way carries what had not come back all the same. The next
launch merges it back into the same tab before restoring: a pane into its slot when that slot is
free, a panel after the tab's own. Upstream opens what it carried in a window of its own; here each
tab restores its own record and keeps its own documents' content, so it is tried in the tab it came
from. A pane whose slot holds another document goes to a tab of its own, behind the others: a
workspace of its own whose record carries it, its kept files copied into that workspace's folder
(`keeper.copyFiles`) — in a project, a window of the project seeded with it. Where the shell cannot
make one, it stays carried here, and the warning names it.

Snapshots are written one at a time, so none begun inside another's commit lets a held file go.
A restore that stops half-way carries what had not come back; a slot or a panel counts as back
once a pane holds its document with its unsaved changes — an untitled document's whole bytes, a
part's own changes laid over its parent's bytes, a file's kept changes laid over it — before its
kept history is adopted: the pane's own snapshot writes it from then on, so it is never carried
twice, and what such a stop can lose is that history alone.

A tab whose record is still being restored — a restore running, or waiting for the person's
click — tells the shell so (`workspace:restoring`, which says too whether it only waits for the
click); closed then, its record is left whole and its id carried, and in a project its workspace
stays as the project's file held it. The shell takes a tab it made for a record — a launch's, a
project's, one opened apart — as restoring from the moment it makes it, before its page has loaded
or said which workspace it is, and the page says where it stands once its restore is over or there
was none to run (no record, a newer build's, the switch off, a failure before it began). A new
empty tab is never taken so.

**Save as Project…** waits for the restores still running before it switches: what a restore running
would record goes into the place it began in. It waits ten seconds at most; with one still running
then, hung on a file, nothing is switched and the answer is upstream's own for a project saved
during a restore, "The project could not be written." A tab closed meanwhile ends its wait at
once, and a tab whose page's process has gone has the save refused at once in the same words: it
can record nothing. A tab waiting for its click does not hold it up: its page records into the
new project the workspace that waits, its kept files copied there — every one, or the window
could not record — from the place the tab is recorded in: where the restore found them, then
each project the app was saved as once the shell has said it holds it (`projectSaved`). The click
reads them where the tab is recorded now; a save that goes back returns to a place where they lie
already, and nothing is copied for it. The project being left is open to the session host for
reading alone, and only while the pages move into the new one (`hostDisk.cjs`).

One project command runs at a time — Save as Project, Open Project, Close Project: another asked
for meanwhile does nothing, and a quit waits for the one running — unless it stands at one of its
questions to the person — whether to save the session as a project, a window's about its unsaved
changes — which a quit
cancels instead: nothing has been switched there yet, and an answer given after it does nothing.
A window's questions about its unsaved changes come down with the command, and nothing further is
closed for it (`stopConfirmingClose`, `src/state/closingWindow.ts`), as does the question whether
to save the session as a project (`stopWorkspaceQuestions`); the quit then asks its own.
A question has no time limit — a person may think as long as they like — and ends, as Cancel, when
its window closes or its page's process goes. A folder panel up is the person's, and the quit waits
for it; once it is closed the command goes on and ends, and the quit with it. After its wait a save checks
that the app is not quitting or switching and still has the project it began with; if not, nothing
at the chosen folder is touched and nothing is said. A page that answers that it could not record
itself into the new project — or does not answer within a minute, or whose process goes — makes the
save one that did not hold, as the project's file not written does; a window that closed meanwhile
has nothing to record and does not. A pane being taken over from another window holds a page's
recorder still for a moment, and the page records once it is through rather than answering that it
could not. A Save as Project that does not hold puts back what the shell held of the project being
left — each window's workspace and the kept files it named — with the place, and says "The project
could not be written." A tab waiting for its click whose kept content is gone says which tab and
which file under it; Open Project that saves the session first says the same of that save.

Every record, kept list and kept file a page sends to the shell names the project it is meant for,
and is taken only while that project is the one open: a page's answer that comes after a save went
back does not reach the project open. Refused when no command is moving the app between projects,
the page is told which project is open, and a page still recording into the refused one — it missed
the way back — follows it.

Save as Project over the project that is open — the same folder, links followed — writes the
project where it stands, with the windows' latest state, and empties nothing: emptied first, it
would lose the kept files of a tab waiting for its click, which lie only there. Upstream removes
the folder chosen first; it has no such tabs.

A tab that carries something tells the shell so (`workspace:carries`) — from the start of a
restore of a record that carries, so a tab closed before its restore is over keeps it too. Closed while others stay,
it is not forgotten: another tab's page rewrites its record with nothing open and the same
`unopened` (`keepCarried`), its kept folder stays, and its id goes into `Windows.json`'s own list,
`carried`, which counts as held at the next launch and opens a tab for each id behind the others —
once: the reopened tab is one of `windows` again. The launch's cleaning removes only records
written before the launch began (`keptBefore`): a tab opened apart during it writes its own. A page that does not answer leaves the record
whole, kept rather than lost. In a project the closed tab stays as a window of `Project.json`, its
kept files named — and while its page has not named them yet, nothing of the project's `Kept/` is
cleaned. Every tab of a project is in `Project.json` as it was seeded from the start, before its page
records — a tab opened apart as well — so a tab closed, or an app that falls, before then keeps
what the file held of it. **Save as Project…** lets the closed tabs go with the place being left,
as upstream's `switchTo` lets the carry go: a project being left keeps them in its file; a session
is discarded once the shell has written the new project (`projectSaved`), as upstream's
`discardSession` removes it. When the new project cannot be written, each tab goes back with what
the switch let go (`projectChanged(…, back)`), before anything is recorded there. A build before the list reads `windows` alone and, at its launch, lets the
carried tabs' records go.

Before a launch's restore reads a window's record, the window hands it to the shell, which copies
it with `Windows.json` into `Before restore/` beside them (`desktop/beforeRestore.cjs`). A window
whose restore did not open everything marks the launch's copies (`Restore did not open
everything`): no later launch writes over them until one opens everything — every window the
launch copied, the mark being cleared only once each has said so. The warning names the
window's copy when something was carried.

An earlier build reads such a record — the field is optional — and restores the rest; its next
snapshot does not carry the field, so what it carried is let go there, as upstream's earlier
builds do.

## Versions

Upstream's promise (`a14d2377`, `9bfc827c`): a project and the session are the
person's work — the session is work not yet saved under a name — so a build
opens what the builds before it wrote. Here it starts at the first version a
release writes: a window's workspace from version 2
(`OLDEST_READABLE`, `src/core/workspace/workspaceMigration.ts`), and the shell's
`Project.json` around the windows from version 2 (`OLDEST_PROJECT`,
`desktop/projects.cjs`). Nothing earlier was released; it is refused.

- **Earlier version** — read through the chain: the JSON is taken one version
  at a time (`MIGRATION_STEPS[n]` makes n + 1 out of n) up to
  `WORKSPACE_VERSION`. The steps work on the JSON, not on the types, which
  describe only the newest version. A window's workspace is migrated by the page
  that restores it; `Project.json`'s own envelope by the main process. The next
  snapshot writes the current version.
- **Newer version** — refused. A project is refused before any window is made,
  with a message saying so: the main process knows the workspace version a
  window is written in through a copy (`WORKSPACE_VERSION` in
  `projects.cjs`) that a test keeps level with the page's.
- **A newer session on an older build** — left untouched for the rest of the
  launch (`isSessionNewer`): neither restored, nor written over, nor deleted,
  the switch on or off — switching it off forgets every other workspace and
  keeps this one. The front window of the launch says so once, and until quit
  the session is kept no more than with the switch off: closing the last window
  quits, and quitting asks about unsaved work.

What may change without raising a version: an added optional field. What raises
it, with a step: a required field added, a field renamed, removed or given
another meaning, a case taken out of a union. Raising `WORKSPACE_VERSION` raises
the copy in `projects.cjs` with it.

`Kept/` follows the same promise without a version of its own: its log is
upstream's, record for record, with the kind and format in each record's tag
(`BRT1`, `BRS1`, `BRP1`, `BRB1`), so a record whose body changes gets a new tag
and the reader goes on reading the old one. A file's edits (`<id>.edits` in `Kept/`: a
JSON header of runs, then the added bytes) follow the JSON's rule for their
header.

Each readable version is kept as a fixture that is never rewritten:
`src/core/workspace/fixtures/v<N>/Workspace.json` (with `version<N>Sample()`),
and for `Kept/` upstream's own log of its version 4
(`src/core/edit/fixtures/v4/history.log`), which this build reads — and writes
the same transactions of, byte for byte.

## Projects

> **Superseded in the shell (2026-10-22, D3 of `Design/DESKTOP_WINDOWS.md`).** A project is
> the app's and holds every window; the main process keeps its folder and writes `Project.json`
> (version 2, every window) and the kept bytes by path (`desktop/projects.cjs`), picked through
> Electron's own panels; the recent projects are its list. What follows about directory handles,
> IndexedDB entries, Web Locks and a switch being a reload described the browser-era design and
> is kept for its history only.

`.brw` folders (W7), where a page can write a folder: a Chromium browser and
the desktop shell, both through `showDirectoryPicker`. Not offered in Firefox
and Safari, as save in place is not.

- **The folder** (`platform/files/projectFolder.ts`) holds `Project.json` —
  the `Workspace` value, indented — and, only while there are any,
  `Untitled/<id>.bin` and `Edits/<id>.bin` (a length-prefixed JSON header of
  runs, then the added bytes; upstream writes a binary plist).
  **Save as Project…** uses the folder picked when it is empty, named `.brw`
  or a project already (replaced); any other folder gets a `Project.brw`
  inside it. **Open Project…** takes a project folder, or a folder holding
  exactly one — a browser's Open… cannot pick a folder.
- **What a folder cannot hold** — its own handle and its files' handles — is
  kept in IndexedDB (`byteripper-projects`, `projectRecords.ts`), one entry
  per project, found again for a picked folder by `isSameEntry`. A file is
  reached by its handle and, in the shell, by its path; a project copied to
  another machine opens without the files a browser cannot name.
  `FileStamp.relativePath` is not written: neither side can say where the
  project folder is on disk.
- **Live.** While a project is open the recorder writes into it, whatever
  the switch says, with a keeper of its own; with the switch on, the tab's
  record also names the project (`WorkspaceRecord.project`), which is what a
  reload — and a fresh tab taking the record up — opens again.
- **A switch is a reload.** Opening another project, or Close Project,
  writes what is open, hands the next load the project's id in
  `sessionStorage` (empty for none), and reloads: nothing of the project
  left behind stays on the page. The session without a project is asked
  Save… / Don't Save / Cancel first, as upstream; Don't Save asks per
  document with unsaved changes, then the browser's own question is not
  asked again.
- **One tab per project**, by a Web Lock on its id: a second tab opening it
  is refused with **The project is open in another tab.**
- **File menu:** Open Project…, the recent projects as a group of rows under
  **Open Recent Project** with **Clear Menu**, Save as Project…, Close
  Project. The tab's title carries the project's name.
