# Code Panel

> A module read as code: its functions, the disassembly, the decompiled C, and the bytes an instruction points at.

@covers panel.code.lists
@covers panel.code.function-view
@covers panel.code.current-line

**Open with Code** in the [[topic:tool-uefi|UEFI Structure]] tree opens a module the store holds an analysis of: the module's bytes and its code side by side in one fragment panel, named after the module and the image's format, such as `SecCore ▸ PE32`. The analysis is read-only — editing belongs in the dump — and the panel is where it is read: the functions on the left, the selected function's ASM or C above, the module's bytes below.

## The code

**ASM** and **C**, the switch over the code, choose between the disassembly and the decompiled C of the function shown. In the ASM listing each row is one instruction: where it lies in the module, its bytes, and the instruction itself. The selected instruction is marked with a light band across the listing, as an editor marks the current line; **↑** and **↓** move it an instruction, **Page Up** and **Page Down** a screen, **Home** and **End** to the first and the last instruction, and the listing scrolls to keep it in view. Selecting an instruction selects its bytes in the dump; a selection made in the dump selects the instruction that holds it.

In the code panel the code leads where it names. A called function's name — in the C and in the ASM listing — is a link, underlined under the pointer: **Ctrl**-click opens that function, and its bytes become the dump's main zone. A jump's target selects the instruction it lands on, in the same way. **Ctrl**-click on a global selects its bytes in the dump. The label of a `goto` is a link in the same way: **Ctrl**-click selects the line in the C that defines the label, and the label's instruction when its name still spells its address. **[[key:back]]** and **[[key:forward]]**, or the **‹ ›** buttons over the code, go back and forth through the places those clicks led to while the panel has the keyboard. A place is returned to as it was left: the call that was followed is selected again. The place arrived at — the instruction's row in the listing; in the C the call, or the function's name in its signature — flashes briefly so it is easy to find.

The header over the code names the function shown, and the name can be selected and copied. The function's own name in its signature is not a link: it is the function already open.

When the module's bytes in the panel no longer match the bytes the analysis was made of, a banner over the code says **The module changed after this analysis.** The button at the right end of the bar over the bytes hides the module's bytes and shows them again.

## The lists

The bar under the list holds the filter field, which narrows the list that is shown, and three buttons that say how the functions are laid out. **By address** lists the functions as the analysis exported them — the address first, then the name — where each function lies in the module. **Call tree** stands around the selected function and leaves the rest of the module out. It shows every path that leads to the function, from a function nothing in the module calls — the entry point, a notify callback, a slot of a services table — down to the function, all of it open; under the function comes the tree of what it calls, and the calls of one function read alphabetically. Selecting another function draws the tree around that one, every path open again. The arrow in front of a function opens and closes what is under it. A path never passes a function twice; a call back to a function already on the path — a recursive call — is listed with `↺`, without an arrow, and goes no deeper. Where several paths reach the function it is listed at the end of each, and its calls are open at one of these places: the one it was chosen at, or else the first. That place, with the path down to it, reads bold. A click on one of the function's other places moves the calls there and changes nothing else: the code on screen stays as it is. Where the paths would take more than about two thousand rows, the list ends with **Too many ways lead here: the list stops at this point**, and the paths after it are not shown. Pressed again, the **Call tree** button keeps the tree to the open path and the calls under it, and its symbol changes; pressed once more, it shows every path. **By group** lists the module's own functions first; then **Stubs** — a function whose code does nothing: only its entry and exit, or a single call of another stub; last come **Library functions** — code the module links in rather than its own work, under its kind: **EDK2**, **AMD AGESA**, **Intel FSP/RC**, and **Kind not recorded** for a library function an earlier review marked without saying whose. Each heading opens and closes with the arrow in front of it, and the number after it is how many functions it holds. A search narrows any of the three and shows its matches as one alphabetical list, without the arrows.

The list on the left is made wider or narrower by dragging its edge, and every code panel opens at the width last chosen. The layout chosen stays for the next code panel too.

## Where the names come from

The names in the code are read from the module itself. A GUID is named from EDK2 and the GUID catalogue; `gBS`, `gRT` and `gST` are the globals written from the tables the entry point is given; a protocol or PPI pointer is named after the call that fetches it; a callback, after the event it is registered for. A function nothing names stays `FUN_…`. These names are a reading of the code, not the source's own, and where the evidence is not unique the name is left out.
