# Opening Files: One Pane or Two

> The workspace holds two file panes. One file is simply an editor; a second file adds the comparison. Editing works in both panes either way.

@covers shell.empty-state
@covers menu.file.new
@covers menu.file.new-window
@covers menu.file.new-tab
@covers menu.window.move-tab
@covers menu.window.merge-all
@covers menu.view.tab-bar
@covers menu.file.open
@covers menu.file.compare-with
@covers menu.file.close
@covers menu.file.close-window
@covers shell.drop-zones
@covers window.file-drop

The workspace holds two file panes. How many of them hold a file decides what the workspace is:

- **One file open** — single-file mode. The workspace is a hex editor for that file, and all the editing, searching and tool panels work normally.
- **Two files open** — comparison mode. The two dumps are shown side by side (or one above the other, see **View ▸ Put the Panes Side by Side**) and every differing byte is painted.

The second pane is optional. Nothing needs a second file except the comparison itself.

## Ways to open a dump

- **The open button** on the empty screen, or **File ▸ Open…** [[edition:in the toolbar's menu||in the menu]]. The file replaces the **active** pane; it never adds a second pane by itself. Only with both panes empty do the first two files you pick fill them. Anything selected beyond that is not opened.
- **Drag and drop.** Drag a file onto the workspace and the drop bands show where it can be dropped — replace this pane, join it at either end, or open it for comparison. While the file is over the workspace every band is shown, semi-transparent; the one under the pointer is highlighted, and that is where the file goes when it is released. Drop two files at once and the second opens in the other pane, if that pane is free.[[edition:|| Over a tab that holds no dump — **Agent**, **Annotations**, **Intel CPUID Lookup**, **Analysis Server** — and over any tab while a [[topic:fragments|fragment panel]] is open, there is one zone: the file opens in a new tab, two files side by side.]]
- **File ▸ Compare with…** opens the file in the other pane: the free one, or otherwise the one that is not active. This is how a second file is added for comparison. It is available while a file is open.
[[edition:||- **From Explorer** — files dropped on the program's shortcut, or opened in Explorer with **Open with**. One file opens in a new window; if it is already open, its window comes to the front instead. Two files open in a new window side by side, for comparison. Of three or more, the first two are compared and the rest are not opened.]]
- **File ▸ New File** makes an empty untitled file — somewhere to paste bytes into.

## How long the [[edition:tab||window]] keeps a file

[[edition:Nothing is uploaded: a file you open is read inside this browser tab, and its bytes stay on this machine. In return, the tab holds a *reference* to the file, and the reference lives only while the page is open. Two things follow:||The window holds the files it has open, and only while it is open. Closing it, or relaunching the application, starts from the empty screen. **File ▸ Open Recent** keeps the last ten files you opened, most recent first, and picking one from the list opens the file again. From a tab that holds no dump, the file opens in a new tab.]]

[[edition:- **A reload forgets every file.** Closing the tab, reloading it, or coming back tomorrow all start from the empty screen, and the dumps must be opened again.||]]
[[edition:- **Permission is asked once per file, per page.** The browser asks to read a file once while the page is open and does not ask about it again until the page reloads. In a Chromium browser, saving back to a file may ask a second time — that is the browser's own prompt, not the app's.||]]

[[edition:! Keep your dumps in a folder you can find again. A web page is never told where a file is, so the app cannot reopen one of yesterday's.||! The list keeps ten files, most recent first: a dump is in it while it is one of the last ten opened and its file has not been moved or deleted.]]

## One job per [[edition:browser tab||tab]]

[[edition:There are no tabs inside the app and no second window: **one workspace is one browser tab**. That is how several boards are kept apart on one screen — open the app in another tab and it has its own pair of panes, its own bookmarks and its own undo: BIOS dumps compared in one tab, EC dumps in the next.||There are tabs and windows: **File ▸ New Tab** ([[key:newTab]]), or **+** on the strip of tabs along the top of the window, opens an empty tab after the last one, and **File ▸ New Window** ([[key:newWindow]]) opens another window, set slightly below and to the right of the window in front; one that would reach under the taskbar or past the edge of the screen starts again at the top or at the left. That is how several boards are kept apart on one screen — each tab has its own pair of panes, its own bookmarks and its own undo: BIOS dumps compared in one tab, EC dumps in the next. A click on a tab in the strip brings it to the front, as do [[key:nextTab]] and [[key:previousTab]]. Drag a tab along the strip to change the order. Dragged onto the strip of another window, it moves into that window; released away from every strip, it opens in a window of its own. **Window ▸ Move Tab to New Window** puts the current tab in a window of its own, and **Window ▸ Merge All Windows** gathers the tabs of every window into this one; both are also on the menu a right-click on a tab opens. The strip is always there in a window of several tabs; a window of one tab has none, until **View ▸ Show Tab Bar** shows it, and **View ▸ Hide Tab Bar** hides it again. The last choice also holds for windows opened afterwards and for a window left with one tab. A tab can be dragged into a window without a strip as well, by letting it go on that window's toolbar. While the strip is hidden, the Annotations, Agent, Intel CPUID Lookup and Analysis Server tabs show their name in the toolbar. Launching the application while it is running opens no second copy of it; the window in front is brought forward instead.]]

Each pane header names its file and whether it has unsaved changes; the status line below it gives the size. The ✕ in the header closes that pane and leaves the other one open.

[[edition:||With nothing left open in a tab, **File ▸ Close** closes the tab itself, and with the last tab the window. The **×** on a tab, or a click on the tab with the middle mouse button, closes it, whether or not it is empty; **File ▸ Close Window** ([[key:closeWindow]]) closes the window with all its tabs. A tab with unsaved changes asks before it closes. **File ▸ Exit** closes every window in turn, the one in front first, each tab asking about its own changes; choosing to stay keeps that tab and everything behind it open.]]

[[edition:A pane is carried by its header into another tab of ByteRipper, such as one in another browser window. Let go on the middle of a pane there, it moves there; with Alt held (Option on a Mac) a copy is made there instead, and on the top or bottom band it is joined to that pane. Let go anywhere on an empty tab, it becomes that tab's pane. In a comparison, the pane header's menu offers **Open in New Tab**: the pane leaves this tab and goes on in a new browser tab, which takes this tab's bookmarks with it.||A pane is carried between windows by its header. Let go on the middle of a pane in another window, it moves there; with Alt held (Option on a Mac) a copy is made there instead, and on the top or bottom band it is joined to that pane. Held for a moment over another tab of the strip, a pane brings that tab forward and can be let go on its page; the Annotations tab takes no pane. Let go anywhere on an empty window, it becomes that window's pane. While a pane is dragged, a strip along the top of the panes offers **Move to New Tab**, or with Alt held **Duplicate to New Tab**; files dragged onto the strip open in a new tab. In a comparison, the pane header's menu offers **Open in New Tab**. The new tab opens after the last one and takes its bookmarks with it.]]

## If the file is already open

[[edition:Nothing is refused here — a tab cannot tell whether a file is open elsewhere:||A file is open in one place in the program at a time, across all its windows; within one window, both panes may hold it:]]

- **In the other pane** — allowed, and useful: the two panes are two documents over one file, so you can edit one of them and watch the comparison against the other. Your own edits show in red anyway; and when two copies side by side are what you want, **File ▸ Duplicate** makes one in the other pane.
- **[[edition:In another browser tab||In another window]]** — [[edition:that tab is a workspace of its own and this one cannot see it. The file simply opens here as well, and the two know nothing about each other; whichever saves last is what the file holds.||the program asks what to do. **Show in Its Window** brings that window to the front with the file's pane active. **Move to This Window** moves the pane here. A file an agent opens is not checked in this way.]]
- **In this very pane** — it re-reads the file, which is how a dump is picked up again after a programmer has rewritten it.

! Replacing the file in a pane that holds unsaved edits asks for confirmation, whether the file arrives by a drop or through **Open…**. A discarded pane cannot be restored.

See also: [[topic:saving|Saving]], [[topic:join-duplicate|Joining and Duplicating]], [[topic:large-files|Large Dumps]].
