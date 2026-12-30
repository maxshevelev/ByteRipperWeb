# Code Panel

> A module read as code: its functions, the disassembly, the decompiled C, and the bytes an instruction points at.

@covers panel.code.lists
@covers panel.code.nodes
@covers panel.code.work
@covers panel.code.post-codes
@covers panel.code.function-view
@covers panel.code.current-line
@covers panel.code.highlight
@covers panel.code.occurrences
@covers panel.code.c-menu
@covers panel.code.copy-name
@covers panel.code.explain
@covers panel.code.function-popover
@covers panel.code.interfaces
@covers panel.code.record-sections
@covers panel.code.search-all
@covers menu.edit.find-in-functions
@covers panel.code.usages
@covers panel.code.description
@covers panel.code.description-sections
@covers panel.code.description-language
@covers panel.code.diff
@covers panel.code.registry
@covers panel.code.readiness
@covers panel.code.new
@covers panel.code.new-clear

**Open with Code** in the [[topic:tool-uefi|UEFI Structure]] tree opens a module that has a review in the store. On the left is the navigator, a side bar that lists the module's code; the selected function in ASM or C is above, and the module's bytes are below. The panel is for reading only; bytes are edited in the dump.

The top of the navigator names the module and the revision of its review, for example **(r14)**. Reviews and where they are kept are described on [[topic:code-analyses|Code Analyses and the Analysis Server]].

## The navigator

The switch at the top of the navigator chooses what it lists:

- **Code** — the module's functions, types, peripheral registers, variables and constants.
- **Strings** — the strings found in the module and their addresses.
- **POST** — the values the module writes to port 0x80, which a POST card displays, and the function that sends each. **Value unknown** and **Port unknown** mark places where a code may be sent but could not be determined.
- **Status** — calls that may report a status code through `ReportStatusCode`. They are candidates, not a confirmed result.
- Interfaces, the up and down arrows — see below.
- Search, the magnifier — see below.

A click on a row shows its place in the code or in the bytes. The filter field at the bottom of the navigator narrows the list. **Copy Name** in the right-click menu of a row in **Code** copies its name.

Three buttons at the bottom of the navigator set the order of **Code**:

- **By address** — functions in the order they have in the module.
- **Call tree** — the functions that lead to the selected function and the functions it calls. **Show Only This Path** in the right-click menu leaves one path; **Show All Paths** restores the rest.
- **By group** — the code divided by purpose, such as a power sequence or the driver of one device. The (i) after a group's name opens its description. After the groups come **Other** (code outside any group), **Stubs** (functions that do nothing) and **Shared Libraries**.

**Shared Libraries** holds the functions and types the module shares with other modules, such as those of **EDK2** or **AMD AGESA**. Their names, comments and C come from the library registry, one description for every module that has the same code.

## Readiness marks

The circle beside the module's name shows how far the review of the whole module has got: empty — only analysed automatically, half filled — partly reviewed, filled — fully reviewed.

In the navigator, each function, type, register, variable and constant has an icon with a letter: `f` — function, `T` — type, `I/O` — peripheral registers, `V` — variables, `C` — constants. The look of the icon shows how far that item has been reviewed:

- filled, with a white letter — fully reviewed;
- an orange outline — partly reviewed;
- a red outline — only the decompiler has processed the function, and its name is a placeholder such as `FUN_…`;
- a grey outline — there is no code of the function in this module.

The pointer over a mark shows what is missing. The narrow band at the top of the navigator shows the share of each level in the whole module; library functions are blue in it, stubs are grey.

## Reading the code

**ASM** and **C** above the code switch between the disassembly and the decompiled C. Types, variables and constants have C only. The current line is marked with a band, which the arrow keys move.

- A click on a name highlights every place it occurs. **Edit ▸ Find Next** (**[[key:findNext]]**) and **Edit ▸ Find Previous** (**[[key:findPrevious]]**) go through these places; **Esc** removes the highlight.
- A click on a constant, a type, a field of a structure or a global variable also opens an explanation: its value or definition and what it stands for.
- A click on a called function shows its signature and purpose, with **Go to Function** and **Show Usages**.
- **Ctrl**-click goes to the definition: the called function, the variable, the type, the constant or the target of a jump.
- **View ▸ Back** (**[[key:back]]**) and **View ▸ Forward** (**[[key:forward]]**) return to the places visited.
- A right-click offers **Copy** and, depending on the name, **Jump to Definition**, **Show Usages** or **Show in Dump**, which selects the bytes of a variable, a string or a GUID.

The names and comments are a reading of the code, not the manufacturer's source text. The line `/* WARNING: Removing … unreachable blocks */` means that the decompiler left out code it considers unreachable; a click on it lists the addresses of these blocks, which the ASM listing contains in full.

## Module description

**Description**, the book beside the module's name, opens the description of the whole module: its purpose, how it works, the hardware it uses, the codes it reports and what is still unknown. A module that has a description opens on it. A click on the name of a function in the text opens the function, and the column on the left leads to the sections. The same button, or a click in the navigator, returns to the code. If the description has translations, the list in its first line chooses the language; the choice applies to all modules.

## Searching

**Edit ▸ Find** (**[[key:find]]**) searches the C of the function on screen, or the description while it is open.

**Edit ▸ Find in All Functions** (**[[key:findInFunctions]]**), or the magnifier at the top of the navigator, searches the whole module. **Return** starts the search. **In Description**, **In Code** and **In Comments** choose where to look. A click on a line of the result opens that place.

## Usages

**Show Usages** lists every place in the module where a name is defined, called, read or written. It is in the right-click menu of a name in the C and of a row in **Code**, and in the explanation a click on a name opens. A click on a line opens the place; **✕** beside the name returns to the search.

## Revisions

A review is published in revisions. The bar under the code compares the function on screen, or the open description, with an earlier revision: choose the revision in the list. Removed text is red, added text is green. **Reset** or **No comparison** returns to the ordinary view. While a revision is being loaded, the bar shows it, and if the revision cannot be read, the bar gives the reason.

What a new revision changed is marked **New** in the navigator, and a changed function opens as a comparison with the revision in which it was last read. A yellow plate above the code lists the changes the C does not show. The mark is removed after the function has been opened and another one selected; **Clear New marks**, the eye at the bottom of the navigator, removes all marks at once.

## Interfaces

The Interfaces tab shows what the module depends on and what it provides:

- **Dependency expression** — the [[term:depex|condition]] for starting the module: the PPIs and protocols that must be installed first.
- The interfaces the module [[term:module-installs|installs]], [[term:module-locates|looks up]] and [[term:module-notified-of|is notified of]]. An opened row shows its purpose and GUID, and a click on the interface opens the place in the code.

## EC firmware

For the firmware of an EC controller the switch has other tabs in place of **Strings**, **POST**, **Status** and Interfaces: **IRQ** — interrupts, **Host** — host commands, **RAM** — the fields of EC RAM, **SMBus** — SMBus and I2C devices, **GPIO** — the pins and their signals, **Data** — the data area in flash.

The details of the selected row are under the list; addresses in blue lead to the code. A row in italics is a conclusion of the review, not read directly from the code. The number in brackets after a pin, **GPF0(85)**, is its number on the chip's package.

The line above the list says whether the review of the section is complete, and its (i) says what has not been checked. **Copy Row as TSV** in the right-click menu copies a row for a spreadsheet.

If the panel was opened from a dump of the controller's chip, **Data** can also show the values stored in this dump and what they mean.

## Annotations

**Add Annotation…** in the right-click menu of a row in the navigator or of an instruction in the listing adds a note to that place ([[topic:notes|Annotations]]).

## Connection to the server

If the reviews are kept on an analysis server, a cloud in the toolbar shows the connection: grey — connected, amber — the server's signal is late, red — the connection is lost. Without a connection only the code already loaded can be read. A click on the cloud opens the **Analysis Server** tab.
