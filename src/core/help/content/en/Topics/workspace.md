# The Workspace

> With the switch on, ByteRipper opens at launch what was open when it was closed.

@covers settings.general.restore-workspace
@covers workspace.restore-warning
@covers workspace.restore-check
@covers workspace.newer-version

[[edition:**This page is about the Windows application.** A page in a browser cannot open a file again by itself, so the browser edition keeps no workspace: a reload starts from the empty window ([[topic:opening-files|Opening Files]]), and nothing below exists there.||]]

The switch is **Reopen the workspace at launch** in [[topic:settings|Settings ▸ General]]. It is off after installation: on a repair bench each job is a different board, and dumps from an earlier job opening by themselves would be in the way.

## Which workspace is reopened

The workspace is every window the program has open. Opening the program again brings back each window in its place and at its size, with the window that was in front in front again; what each window held comes back in it.

- **Quitting** — **File ▸ Exit**, or closing the last window — keeps every window as it is. Each window writes its last state before the program exits, and only work the workspace could not keep is asked about.
- **Closing a window while others stay open** removes it from the workspace, together with what it held; it asks first about every unsaved change in it.

## What is restored

- The windows and their tabs, in their order and at their size and position, with the same tab in front.
- In each tab, File A and File B, the active pane and the position of the divider between them.
- In each pane, the address at the top of the screen, the caret and the selection, the hex or text column, and insert mode.
- The [[topic:bookmarks|bookmarks]], which are kept with the workspace in any case.
- The [[topic:segments|segments]]: cuts, names, and the links of segments to the files they were joined from — a link whose file cannot be reached again comes back as a segment with no link.
- The [[topic:notes|Annotations window]], at its place among the tabs or as a window of its own, with the cards that were selected.
- [[edition:||The [[topic:agent|Agent]], [[topic:cpuid-lookup|Intel CPUID Lookup]] and [[topic:code-analyses|Analysis Server]] tabs, each at its place among the tabs or as a window of its own.]]
- [[edition:||In a [[topic:code-panel|code panel]], the Search tab, if it was in front, with its pattern, its **Case Sensitive** and **Whole Word** settings and its scope. The search is run again when the panel opens, so the result reflects the module's code as it is at that time.]]
- The [[topic:minimap|minimap]], the find bar — the workspace's and each fragment panel's — with its pattern and case rule, and the tool panel with the node or row selected in it and the open branches of its tree.
- The [[topic:fragments|fragment panels]], with the panel that was in front. A part is not stored as bytes: it is extracted from its file again, so it shows what the file holds now and can still be written back into it.
- **Documents never saved** — New File, a join, a duplicate, including one that has been given a name — with their bytes, still unsaved, and parts with changes not yet put back into their file, with those changes. They are kept beside the workspace while the program runs, so that an abnormal termination does not lose them either, and quitting does not ask about them.
- **Unsaved changes to files on disk**, which come back red as they were, still unsaved. Only the changed bytes are kept beside the workspace, not a copy of the file; like documents never saved, they are kept after an abnormal termination, and quitting does not ask about them. The changes are laid over the file again only when it is the file they were made on (see below).
- **The undo history** of every document — files on disk, documents never saved, parts — with what can still be redone. After a restart [[key:undo]] undoes the edits made before it, the cuts of the segments move back with them, undoing a join attaches the document to its file again, and undoing back to the state saved on disk makes a file unmodified. The history keeps to the limits set under [[topic:editing|Editing Bytes]]. The name of a step in the Edit menu stays in the language the program used when the edit was made.

## What is not restored

- The Back / Forward history and the results of Search All.
- Settings such as the font, the word size and the pane layout. They are stored separately and apply in any case.

## When the workspace is written

Continuously: every few seconds while the program is in front, when it is left, and once more by each window as the program quits. Switching the setting off deletes every stored workspace. The writing goes on in the background and never holds the program up; quitting goes ahead once each window's workspace is written.

The workspace is stored in this installation, on this machine, and does not leave it.

## Reaching the files again

Each file is opened again by its full path.

## Files that changed or are missing

Each file is compared with its size and modification date at the time the workspace was written. A file with unsaved changes kept over it is compared by its contents as well (SHA-256): a copy or a backup moves the date of a file without changing a byte, so a file whose date alone has moved keeps its changes, and a file whose bytes differ is a changed file even when its date is the same. Reading a file of several gigabytes takes a few seconds, and so does reading back a long history kept for it.

Until everything is back, a window over the program shows the step, the document being opened and how far the work has got, and the program cannot be used. It closes by itself.

- A file that is no longer there is not opened.
- A file that has changed is opened. If it became shorter, the caret and the screen move to its last address. Its unsaved changes, its segments, its parts and what the tool panel had chosen in it are not restored: they were made on other bytes and would point to wrong places.

When either happens, or a file could not be reached, one message after the restore lists the files concerned.

What did not open — a file no longer at its path, and a part that had nothing to be taken out of — stays in the saved workspace, and the next launch tries it again: a file put back at its path opens then. **Forget What Did Not Open** in the message lets it go. Before each restore the workspace file is copied into the `Before restore` folder beside it; the copy of a restore that did not open everything is kept until a restore opens everything.

The changes ByteRipper keeps beside the workspace are checked the same way. Changes that cannot be read back exactly as they were written — the files beside the workspace were damaged — are not applied: the file opens as it is on disk, a part as its file holds it, and a document with no file is not opened. The message after the restore names them. When the kept history no longer leads back to its beginning, the content comes back as it was but without the steps to undo it, and the message says that too.

## Other versions of ByteRipper

A version of ByteRipper restores the workspace that an earlier version wrote: what is new in it simply starts empty.

A workspace written by a newer version is left untouched — the older version cannot read it, and writing over it would lose that work. At launch a message says so, and until the program is quit it keeps no workspace: it opens with an empty window, and quitting asks about unsaved changes as it does with the switch off. The next launch of the newer version finds its workspace as it was.

## Opening a file from Explorer

When ByteRipper is started by files dropped on its shortcut or opened in Explorer, the workspace is restored first and the files open in a new window. A file that is already open in the workspace is not opened a second time: its window is brought to the front.
