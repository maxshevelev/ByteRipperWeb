# What ByteRipper Is For

> A hex editor for firmware images, built around the comparison of two dumps at equal addresses.

@covers shell.empty-state
@covers shell.empty-state.release-notes
@covers shell.empty-state.recent-files
@covers shell.update-offer
@covers menu.help.check-for-update
@covers menu.help.book
@covers toolbar.help

ByteRipper opens one or two binary files, displays every byte of them and allows every byte to be edited. When two files are open it compares them **byte by byte at the same address** and marks every address at which they disagree.

The files it is designed for are firmware dumps: the contents of a BIOS chip, an embedded controller or an ME region, read from a board with a programmer or obtained as a file.

## What the program does

- Compares two images and reports every address at which they differ.
- Reports the proportion of an image that differs, and moves between the differing areas.
- Edits individual bytes and writes the result back to a file.
- Decodes the structure of a firmware image — its regions, its volumes, its Intel ME partitions — and reports what it contains and whether the structures are internally consistent.
- Extracts a part of an image — a region, a module, a decompressed section — as a separate document, and writes it back.

## What the program does not do

ByteRipper compares by absolute address only. It does not search for the same block of bytes at a different address, and it does not shift one file against the other to reduce the number of differences reported.

This is a deliberate property. A flash dump has a fixed layout in which an address is a position on the chip: a byte that has moved is at the wrong address, and the presence of an identical byte nearby does not alter that. A comparison that aligned two dumps against each other would conceal exactly the discrepancies the comparison is performed to find.

! ByteRipper does not communicate with a programmer and does not write to hardware. It edits files. Reading a chip and writing it back are performed by the programmer.

## What the landing screen shows

On a window with no file open, below the version, the landing screen shows the opening paragraph of the notes of the newest published release: of the build running, or of a newer release when one has been published. To the left of the release notes stand the recent files — [[edition:the files opened before that this browser still holds a reference to, in the browsers that can keep one||the same list as **File ▸ Open Recent**]]; one click on a row opens the file. When the window has bookmarks, they take that place instead. The complete notes are on the release's page on github.com.

[[edition:**Download for Windows and macOS**, below the version, opens the ByteRipper website in a new tab, where the program can be downloaded for installation on a computer.||]]

## New versions

[[edition:Loaded from its site, the application is always the newest release, and nothing is offered. A copy kept on disk and opened as a file asks github.com at launch, and once a day while it is open, whether a newer version has been published.||At launch, once the session is restored, and then once a day while it runs, ByteRipper asks github.com whether a newer version has been published.]] When one has, a dialog names it as soon as [[edition:the copy's tab||a window of ByteRipper]] is in front and no other dialog is open, together with the version running and the opening paragraph of its release notes — the same paragraph the landing screen shows. [[edition:**Open Page** opens the release on github.com, where the download is.||In an installed copy, **Install and Restart** downloads the new version, asks about unsaved changes and installs it; any other copy offers **Open Page**, which opens the release on github.com, where the download is.]] **Remind Me Later** closes the dialog, and the version is offered again at the next check, on the next day or at the next launch. After **Skip This Version** that version is not offered again; the next one is. Without a connection to the internet nothing is shown.

[[edition:In a copy kept on disk, **Check for Update…** at the end of the **Help** block of the toolbar's menu||**Check for Update…** at the end of the **Help** menu]] asks at once and always answers: it offers a newer version, even one that was skipped, or says that the version running is the latest, or why the check failed.

## Reaching this book

The **?** in the toolbar opens the same short list as the **Help** block of the toolbar's menu: this page, the first comparison, the editing constraints and the glossaries. **F1** and **[[key:help]]** open the book from anywhere in the application, with no file open and whatever has the keyboard.

[[edition:Every page of this book has its own address. While a page is open the browser's address bar names it — for this page the address ends in `#help/overview` — and the chain button at the top of the panel, **Copy Link to This Page**, puts that address on the clipboard. A colleague who opens the link sees the application open on the same page; the dumps are not part of the link and are opened as usual.||]]

## Where to go next

- [[topic:first-comparison|Your First Comparison]] — the comparison of two files, step by step.
- [[topic:hex-view|Reading the Hex View]] and [[topic:colors|What the Colours Mean]].
- [[topic:tools-overview|The Tool Panels]] — decoding the structure of an image rather than only its differences.
- [[topic:bench-safety|Constraints on Editing an Image]] — the properties of a firmware image that limit what may be changed in it.
