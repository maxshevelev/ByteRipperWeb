# UEFI Structure

> The map of a firmware image: which region, which volume, which file, and where.

@covers panel.uefi
@covers panel.uefi.fix-checksum
@covers panel.uefi.top-swap
@covers panel.uefi.save-node
@covers panel.uefi.open-content
@covers panel.uefi.open-me
@covers panel.uefi.picture-preview
@covers panel.uefi.sound-player
@covers panel.uefi.superseded-entries
@covers panel.uefi.filter
@covers panel.uefi.search
@covers panel.uefi.content-search
@covers panel.uefi.variable-history
@covers panel.uefi.folding-table
@covers panel.uefi.table-copy
@covers panel.uefi.ec-runtime-data
@covers panel.uefi.ec-image
@covers panel.detail-select
@covers panel.uefi.variable-value
@covers panel.uefi.reveal
@covers panel.uefi.compare-update
@covers panel.uefi.open-unpacked
@covers menu.offset.uefi-show-in-tree
@covers panel.uefi.copy-name
@covers panel.uefi.map-regions
@covers panel.uefi.dmi-area

**Tools ▸ UEFI Structure** reads the open dump as an Intel/UEFI flash image and shows it as a tree. The title line above the tree says what the image as a whole is.

## The tree

The top level is the layout of the chip itself. On an Intel platform that is the [[term:flash-descriptor|flash descriptor]] and the [[term:region|regions]] it defines — [[term:bios-region|BIOS]], [[term:me-region|ME]], [[term:gbe-region|GbE]], [[term:pdr-region|PDR]], EC. Inside the BIOS region are [[term:volume|firmware volumes]], within those [[term:ffs-file|FFS files]], and within those [[term:section|sections]]. An AMD board has no descriptor: the top level is its volumes and the padding between them, and in that padding the tree shows the [[term:amd-psp|PSP's directories]] and every piece of firmware they list. A branch is decoded when it is opened rather than in advance. A manufacturer's [[term:bios-guard-update|AMI BIOS Guard update file]] has the update at the top, over its table and its signed blocks; opened, it shows the BIOS region the blocks make up, divided into the entries of the table, and each entry its volumes.

The **Type** and **Subtype** columns name each node as the reference parser names it. The **Name** column gives a file the name its own Name section carries. A node without one is named by the community catalogue for its [[term:guid|GUID]] where the catalogue has a name, and by the GUID itself where it has none. The catalogue's name and a file's own name can differ — a vendor can give a GUID listed in the catalogue to another module — and the details then show the catalogue's under **Name in the catalogue**.

The **ME region** row opens onto the same analysis the [[topic:tool-me|ME Analyzer]] gives, so an image can be read end to end in one tree. It opens as soon as the region has been read; values that wait for a database read **Loading…** there as they do in the ME Analyzer. A double click on a row of that sub-tree opens it as a fragment panel, as it does in the ME Analyzer.

**The reveal button** on the right of the title row shows in the tree the node under the caret in the dump — the start of a selection where there is one. It opens the branches on the way, and a branch not yet decoded is decoded for it, so the reveal can take as long as that read. It then selects the innermost node whose range holds the byte. A byte of the ME region is shown in a row of its sub-tree; the region is opened for the reveal if it has not been read yet. The dump is not moved: the reveal brings the tree to the byte, not the byte to the tree. The same reveal is in the dump's context menu: a right-click on a byte and **UEFI Structure ▸ Show in Tree** show the node holding the byte that was clicked, whatever the caret.

**Show DMI Area** — the badge left of the magnifying glass, which names whose layout the store is: **Lenovo DMI**, **ASUS DMI**, **Acer DMI**, **Panasonic DMI**, **Insyde DMI**, **HP DMI** or **Apple DMI**, plain **DMI** on an image with stores of two vendors — goes to where the image keeps the board's [[term:dmi|DMI]] data: the serial numbers, the UUID, the model, the Windows key. It is in the title row only on an image whose store the tree reads — Lenovo's [[term:lenv|LENV]] store, ASUS's [[term:gpnv|GPNV store]], Acer's [[term:acer-dmi|DMI area]], Panasonic's [[term:panasonic-dmi|DMI area]], InsydeH2O's [[term:insyde-dmi|$DMI store]], HP's [[term:hp-dmi|HP_MUD]] variable or Apple's [[term:apple-dmi|SysF store]] — and appears a moment after the tree, once the image has been searched for one. A click opens the branches on the way, selects the store's row and moves the dump to its bytes; the row's details sum the store up. On an image with more than one store the button opens a menu of them, each by kind and address.

A long table in the details — **PCH straps** in the details of the [[term:flash-descriptor|flash descriptor]] — is folded under its heading at first, so that the rest of the details remains in view. A click on the triangle or on the heading unfolds it; it then stays unfolded on other nodes until the app is quit. In a table only a link leads anywhere, and only a click on the link itself. The text of the details — the fields of a node as well as the tables — is selected as any text is: by dragging across rows, a word by a double click, a row by a triple click, the whole list of fields or the whole table by ⌘A. ⌘C copies the selection with a tab between a field's name and its value or between cells, and a line per row, so that a spreadsheet receives a table as a table. **Copy** in the context menu of a row copies the selection or, when nothing is selected, the name, value or cell under the pointer. A field name too long for its column continues on the next line.

## Searching the tree

The **magnifier** in the title row, left of the filter, opens a search bar above the tree; [[key:find]] does the same while the tree or its details have the keyboard, and puts the cursor in the text field. Its first line holds **Find**, the switch between **Names** and **Contents**, the note on the ME region and, at its end, **Done**, which closes the bar as the magnifier does; with **Names** chosen, the second line holds the text to look for and the joined ‹ › arrows, as in the dump's [[topic:search|Find bar]], and the third a **Type** and, for files and sections, a **Subtype**.

The text is looked for anywhere in a node's name and in its [[term:guid|GUID]], whatever the case. A file is found by the name its row shows and by its GUID, with the dashes or without them. Its Name section, whose text is the file's name, is not a second match; it is found when the type asked for is **Section**. Type and subtype are those of the **Type** and **Subtype** columns. Whatever is set must hold at once; a type alone finds every node of that type.

The arrows go to the next and the previous match — as do Return and Shift-Return in the text field — in the order in which the tree lists its rows with everything open. The search goes on from the last match, or from the row selected since, and does not stop on that row again; closing the branch a match is in does not lose the place. When it reaches the end it goes on from the other end and shows the same sign as a search in the dump does; when nothing matches, the bar says **Not found**. Rows the filter menu leaves out are not matches. A branch not decoded yet is decoded on the way, in the background. A search that takes longer than a moment shows a progress bar in the bar's second line, where **Not found** would appear, with a button beside it that stops the search. The bar shows where in the file the node being looked at lies; for a node inside a compressed section, where that section lies.

The match is selected as a click on it would select it: the details and the dump follow. The search opens the branches on the way to the match, and the match itself one level down. When it goes on to the next match it closes again what it opened and the new match does not need, so that the tree returns to the state it had before the search. A branch the reader opened is not touched. A branch the reader opens or closes while the search is on it, a click on another row, a changed query or a closed bar leave everything as it is.

The contents of an ME region are not searched: the sub-tree has another structure, which a name, a GUID and a type do not describe. The row of the ME region itself is found. Each panel searches on its own: the query, the mode, the scope and whether the bar is open belong to that panel and do not change in the other pane or in a fragment panel. A pane's panel starts with the search the previous one was left with, so it is kept through a re-read of the file, a change of file and a restart of the app; in a fragment panel the bar starts closed.

## Searching the contents

The switch at the start of the search bar chooses what is searched: **Names** is the search above, **Contents** looks for a pattern in the bytes the nodes hold. In **Contents** the pattern is asked for with the same controls as in the dump's [[topic:search|Find bar]]: the field, whose magnifier opens the recent queries and the search patterns of the library with the commands that keep, clear and manage them; the encoding; Smart Search, which tries one encoding after another — a GUID first when the text reads as one, hex when it reads as bytes — and takes the first that finds anything, showing it in the encoding; and the case toggle. The recent queries and the library are the Find bar's own: a pattern kept or found here is offered there, and the other way round, and only a search that found something is added to the recent queries. Hex is bytes as the Find bar takes them; here `??` stands for a byte that may be anything as well: `24 ?? 4D 49`. **Find All**, Return in the field or a pattern picked from its menu starts the search.

The first line of the bar holds the switch and, in **Contents**, the box **The whole tree**, ticked to begin with: the search covers the whole tree. Cleared, it covers the node selected in the tree and everything under it, and the words after the box name that node; with nothing selected it covers the whole tree again. While the box is ticked, the note at the end of the line says that the ME region is not searched: neither search goes into it, and the Contents search leaves out its bytes altogether. The second line holds the text, the pop-up with the kind of pattern and **Find All**, the list glyph of the dump's Find bar, lit while its results are open. The search opens every branch on the way, so the first search of a large image takes a few seconds; the same search again — the same pattern from the same node of an unchanged file — shows the last result at once, without reading anything. It reads every compressed section in what it decompresses to, nested ones too, a BIOS Guard update in the region it assembles, and a Lenovo LENV block stored XOR-encoded, decoded. The bytes behind a codec are searched only that way: a compressed section's body as it is stored, and an encoded LENV block as it is stored, are not searched at all. That is where it finds what a search of the dump cannot: a text inside an LZMA or Tiano section is not in the file's bytes.

The results open in a panel under the tree, as the dump's **Search results** open under the dump. While the search runs, the panel's header shows its progress, with a button that stops it. Each row is one match: the **Node** — the deepest node that holds the match whole, after the name of the node above it where that one has a name of its own, as in `VSS store: SetupMode`; a node above called only by what it is, such as Padding, is left out — and the bytes around the match with the match in bold. Before the name, a badge names each codec the match's bytes came through, outermost first — the compression of every compressed section it is inside, `LZMA` or `Tiano`, and `XOR 81` for a LENV block decoded — the same badge a fragment panel of those bytes carries in its header. A row without a badge is the file's own bytes. The pointer over a row shows the path to the node and the match's address: in the file, or in what a compressed section decompresses to. The rows come in the order of the tree. A click on a row, or the arrow keys moving through the list, selects its node in the tree, opening the branches on the way, and selects its bytes in the dump; for a match inside a compressed section, whose bytes are not in the file, the dump selects that section. A double click on a row with a badge — or **Open Decompressed Body**, **Open Assembled BIOS Region** or **Open Decoded Block** in its right-click menu — opens the bytes the match is in as a fragment panel — what the section decompresses to, or the LENV block decoded — with the match selected, and its UEFI tree opened to the node the match is in; a panel of those bytes already open is brought forward instead of being opened again. The details under the tree show the selected match's node, and **Space** on the list opens them in the [[topic:tools-overview|large view]] as it does on the tree; while it is open, the arrow keys go from match to match. The × closes the panel and stops a search still running.

## What the tool checks

- **Checksums.** A header whose checksum does not agree is marked in red, and the detail list reports both the stored value and the correct one. **Fix Checksum** in the node's context menu writes the correct value as one write and one undo step.
- **Protected ranges.** Where the image declares [[term:boot-guard|Boot Guard]] protected ranges, the summary line reports how many. A signature over such a range cannot be recomputed without the manufacturer's private key; see [[topic:recipe-checksums|Checksums]].

## What you can take out

Right-click a node:

- **Open** the node, or just its body, as a [[topic:fragments|fragment panel]]. For a node inside a compressed section the items say that the bytes are the decompressed ones: **Open Decompressed …** and **Open Decompressed Body of …**. For a [[term:lenv|LENV]] block stored encoded, and an entry in one, they say that the bytes are the ones the file stores: **Open Encoded …** and **Open Encoded Body of …**; the block decoded is **Open Decoded …** ([[topic:lenovo-dmi|Lenovo DMI]]).
- **Save … as…** the node, or just its body, to a file: the same bytes **Open** shows, under the same name — the dump's, followed by the node's. Inside a compressed section: **Save Decompressed … as…**; in a LENV block stored encoded: **Save Encoded … as…**. The browser stores the file as it stores any download: in its downloads folder, or where it asks.
- **Open Decompressed Body** / **Save Decompressed Body as…** for a compressed section — what those bytes actually expand to.
- **Open Decompressed Variable** for the `overrides` variable of an Apple system-flags store — its device overrides, which are kept as a bzip2 stream, unpacked as text into a [[topic:fragments|fragment panel]]. The panel is a copy: nothing here compresses the text again, so editing it does not change the dump.
- **Go to Top Swap Copy** / **Go to Original** for a node in either block of an image with a [[term:top-swap|Top Swap]] copy — selects the same node in the other block and shows its bytes in the dump, so that each part of the copy can be matched with the part of the top block it duplicates.
- **Copy Name** on every row — the name the row shows in the **Name** column, to the clipboard. The name at the top of the details can be selected and copied as well, like the fields under it.

A double click on a row does without the menu: it opens what the node holds as a fragment panel — for a compressed section its decompressed body; for a node with rows under it — a volume, a file with sections, a DMI or NVRAM store — the whole node with its header, so that the panel's tree shows it as the structure it is, its rows under it; for any other node its body; and for a node with no body of its own, such as padding or free space, the node itself. On a [[term:lenv|LENV]] block or one of its entries it opens the block decoded, as **Open Decoded …** does ([[topic:lenovo-dmi|Lenovo DMI]]). What a double click opens is the first item of the row's menu. A double click on the disclosure triangle only folds or unfolds the row.

A panel opened from the tree, by the menu or by a double click, opens with **UEFI Structure** on and the first level of its tree open, so the part reads as the node it was taken from.

## Comparing with an update file

**Compare with PFAT Update File…** in the context menu of the [[term:bios-region|BIOS region]] row compares that region with a manufacturer's update file and, where the two differ, writes the manufacturer's bytes into the dump. The file has to be an AMI BIOS Guard update (AMI's own name for the format is PFAT): on ASUS notebooks, the file named after the model and the BIOS version, such as `X1704VAPF.306`.

Such a file holds the BIOS region as signed blocks, preceded by a table that divides the region into named parts — `FV_MAIN_WRAPPER`, `NVRAM`, `OA_TABLE` and others. The dialog lists these parts with their address in the dump, their size and their state:

- **Identical** — the dump holds the part exactly as the update does.
- **… bytes differ** — the dump holds the part differently: a different BIOS version, a modification, or damage.
- **Board data** — a part that the flasher's switch (`/N`, `/NB`, `/OA`) or the manufacturer's name (`AsusNVRAM`, `PEGA_GPNV`) identifies as NVRAM, the OA key area or the manufacturer's per-board store. The update holds the factory state of these parts, not this board's: the serial numbers, the UUID and the setup variables of this board are in the dump only; see [[topic:recipe-board-data|Data Unique to a Board]]. **Board data; empty in the update** means the update holds nothing in that part at all.

A part that differs has a box in the **Write** column. When the dialog opens, the parts that differ are ticked and board data is not. **Write** writes the ticked parts as one undo step, and only the bytes that differ, so the dump marks as modified exactly what changed. Selecting a row outlines the part in the dump and brings its first difference into view.

The comparison is refused, with the reason, when the file is not such an update, and when the BIOS region the update carries differs in size from the BIOS region of the dump: such a file is not an update for this board.

Only the BIOS region is compared. An update file carries no [[term:flash-descriptor|flash descriptor]], and an [[term:me-region|ME]] image it may carry is an update image whose layout differs from that of the region; neither is written.

! Setup variables written by one BIOS version may not be valid for another. If the board does not start after its BIOS region was brought to another version with NVRAM kept, writing **NVRAM** from the update restores the factory settings.

The layout of these files is not published. It was established from an ASUS update file compared with a dump of the same board: the blocks are placed one after another from the start of the region, in the order of the file. The signatures in the file are not verified.

A [[term:picture|picture]] the tool recognises — a JPEG, PNG, GIF or BMP, in padding, in a raw section or in a freeform section — is a row of its own, and selecting it draws the picture under its details: as wide as the list at most and never larger than its own size in pixels. The preview is drawn from the bytes in the dump as they are, by the browser's own image decoder rather than the firmware's, so it shows what is stored, not exactly how the board will draw it. A format the browser cannot decode leaves the details without a preview. A thin frame marks where the picture ends, so a white or transparent logo does not disappear into the panel. A click on the picture changes what is behind it: the panel's own background, a checkerboard, or black (white with the dark appearance). A picture with transparency starts on the checkerboard, one without on the panel's background. In the [[topic:tools-overview|large view of the details]], which **Space** on the row opens, the picture is drawn larger, up to its own size in pixels.

## Sounds

A [[term:sound|sound]] the tool recognises — a WAV file kept where a file's sections would be — is a row of its own, and selecting it puts a player under its details. **Play** starts the sound and becomes **Pause** while it plays; **Stop** ends it and goes back to the start. The bar under **Playback position** moves as the sound plays, and dragging it moves to another place in the sound; the time played and the length of the whole are given beside it. The sound is played from the bytes in the dump as they were when the row was selected, by [[edition:the browser||the system]] rather than by the board, and it stops when another row is selected or the panel is closed.

## Padding

A dump holds erased space between its structures. The tree omits it, and a pad file with an erased body with it, unless **Show Empty Padding** is ticked in the filter menu, which the funnel icon in the title row opens, left of **the reveal button**. The icon is tinted while the tree lists anything it omits by default. Padding that holds data is listed in either case, as is a volume's free space, which reports how much room remains in that volume. Every erased row whose subtype reads **Empty (FFh)** — padding, and also a region of an Insyde [[term:flash-device-map|flash device map]] that has not been written, such as **Unused** or a password slot — free space and a pad file with an erased body (**Padding file**) are shown in grey: a place in the layout that holds nothing.

## EC firmware

The row of an EC image carries **(i)** after its name. Clicking it shows what the image's bytes state: the controller family, the ITE signature (a mark of the toolchain that every ITE image carries, not the firmware's version), where the image ends and how that was determined, the module's SHA-256 and the SHA-256 of the dump's bytes, how many bytes a BIOS update writes to the controller, the byte the controller rewrites with its value in the dump, and whether the bytes are a read of the controller's chip.

In a dump read from the controller's chip, the **EC run-time data** row holds what the controller has written there. For the controller firmware of the Lenovo Legion boards NM-D562, NM-D563 and NM-D711 (`ITE8380-EC-V0.00`), ByteRipper reads these values without any analysis. Under the row are its areas — on NM-D562 and NM-D563 **Boot retry counter**, **Host flags**, **Event log** and **Auto power-on**, on NM-D711 **Host flags**, **Event log**, **Boot watchdog** and **Auto power-on** — with the erased space between them as free space, and bytes written outside them as **Unknown data**. The details show a table of the values: whether the controller has started from this flash, which board the firmware is built for, how many times in a row it restarted because the BIOS did not confirm a power-on, on NM-D711 whether the boot watchdog is armed and whether the chipset is made to boot from the backup boot block (Top Swap), whether the BIOS may accept one change of its settings made from the operating system, and whether the machine powers on by itself the next time the adapter is connected after a complete power loss. The event log is a table of its own, a row per record, oldest first: the event code, what it means, and the processor and GPU temperatures recorded with it. Event codes belong to the board: the same code means different things on NM-D562 and on NM-D711. On NM-D711 a platform that stayed in reset and the normal shutdown logged after it are shown as one event. A build of the firmware that is not one of these is read when its code holds the routine that writes NM-D711's event log: the board is then shown as an unknown build, and the meanings of its event codes as probable. The **(i)** after a value or an event says what it means in full[[edition:||; with a published analysis of the module, it also lists the addresses of the code that writes and reads the value, and a click on one opens the code there]]. [[edition:For another controller firmware, these values are not decoded. ||]]A BIOS update that writes the controller's firmware erases these areas.

[[edition:||For another controller firmware, the row is decoded with the published analysis of its module: under the node's own rows, a table of the values the analysis lists and a table per log, a row per written record, oldest first: the event's name, its meaning in a few words and the record's other values. The **(i)** after a value's or an event's name shows what the analysis says in full: what the value or the event code means, which code writes it, and how certain that is. A field the analysis does not explain is shown with its value and called unknown. The **(i)** also lists the addresses of the code that writes and reads the value; a click on one opens the code there. A value the analysis does not describe is marked as not in the review. Without a published analysis of the module, the values are not decoded.]]

## Variable values

The row of a [[term:vss|VSS]], [[term:nvar|NVAR]] or [[term:dvar|DVAR]] variable gives its value after an equals sign — `BootOrder = 0003, 2001`, `Lang = "eng"`, `Boot0001 = Windows Boot Manager` — and the detail list gives the whole value under **Value**. A VSS or NVAR value is read as its type: text as text, a number as a number, a device path in the text form of the UEFI specification. **Read as** says what type the value was read as and whether the specification defines it or the type was guessed from the bytes. How the type is decided is explained under [[term:vss|VSS]]; an NVAR value is read the same way. The row of an NVAR link gives no value, because a later entry of its chain replaced it.

## Regions of an Insyde map

On Insyde firmware the detail of the [[term:flash-device-map|flash device map]], and of each of its entries, lists the regions the map names under **Regions of the flash device map**. The start of a region that lies in the dump is a link: a click on it outlines the region in the dump under the region's type and brings it into view, including a region the tree does not show as a row of its own because it spans several nodes or lies inside one. The tree and the detail stay on the map; selecting another node replaces the outline. The table **Ranges listed in $BME$** in the detail of the [[term:bvdt|BIOS Version Data Table]] links its ranges the same way.

## Variable copies

[[term:vss|VSS]], [[term:nvar|NVAR]] and [[term:dvar|DVAR]] — the [[term:nvram|NVRAM]] formats whose entries the tree folds to one row per variable — keep the earlier copies of a variable until the firmware reclaims the store; on a board that writes a variable at every boot the copies are most of the rows. The row is the variable's current copy, or for a variable the store no longer holds, the copy it was deleted as, unless **Show Superseded Entries** is ticked in the same menu. The other copies are listed under **Variable history** in the detail of that row; a click on a copy's address there shows its own detail and its bytes in the dump, and the tree keeps the row of the copy that stands selected. When the caret in the dump is in a copy the tree leaves out, revealing it does the same. A [[term:gpnv|GPNV store]] keeps the earlier copies of its records in the same way, and the tree folds them the same way, one row per record name.

See also: [[topic:tool-fit|FIT Table]], [[term:vss|NVRAM stores]], [[topic:recipe-checksums|Checksums]].
