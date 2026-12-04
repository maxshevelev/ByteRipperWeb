# Keyboard Shortcuts

> **File ▸ Settings…**, the **Shortcuts** tab — which keys the menu commands answer to: a ready-made profile or a set of your own.

@covers settings.shortcuts
@covers settings.shortcuts.profiles
@covers settings.shortcuts.editor
@covers settings.shortcuts.conflicts

## Profiles

A profile is a complete set of shortcuts: for every menu command, the key combination that runs it, or none. The menus answer to one profile at a time, the one chosen in the **Profile** menu; the choice applies at once, in every [[edition:tab of the page||window]]. The keys this book names are those of the chosen profile.

The program ships ready-made profiles: **Default**, its own shortcuts, and **HxD**, those of HxD for Windows, for a technician who is used to them. The Ctrl key of a Windows program is ⌘ on a Mac keyboard and Ctrl on any other. The ready-made profiles cannot be changed.[[edition:|| In the application for Windows, **Default** follows Windows: Ctrl+F4 closes the file in front and Alt+F4 the window, Ctrl+Y redoes, F3 and Shift+F3 find the next and the previous match, Ctrl+G goes to a position, F1 opens this help, Alt+← and Alt+→ go back and forward, and Ins switches between inserting and overwriting. Commands that would need Ctrl+Alt with a letter — which types a character on many keyboard layouts — use Ctrl+Shift instead.]]

**Custom** is a profile of your own. It is always based on one of the ready-made profiles — the one chosen before it — and holds only the shortcuts you changed; every other command has the shortcut of the base profile. Choosing **Custom**, or changing a shortcut while a ready-made profile is chosen, makes that profile its base, and the shortcuts you changed are kept. **Reset Custom To**, shown while the Custom profile is chosen, discards every change and makes the Custom profile a plain copy of a ready-made one; the program asks first.

Whatever the profile, an edit that changes the length of the file asks for confirmation first, unless that is turned off in **General** ([[topic:editing|Editing Bytes]]). On a PC keyboard, while Del without modifiers deletes bytes — as it does in the HxD profile — Backspace in the dump deletes the byte before the cursor.

Some keys work in every profile: F1 opens this help, and on a PC keyboard Ctrl+Y is also Redo[[edition:||, as is Ctrl+Shift+Z, and Ctrl+F4 also closes the file in front]] — each only while the profile gives that combination to no other command.

[[edition:## Keys the browser keeps

A browser uses some combinations for itself — a new tab or window, closing the tab, switching to a tab by its number, the page zoom, full screen, its developer tools, on a Mac quitting, hiding and its own settings, and on a PC clearing its history — so they cannot be assigned in the browser. A command whose shortcut is one of them shows no shortcut in the menu, and in the list its shortcut is struck through.

||]]## The list of commands

The list shows every menu command, grouped by menu, with its shortcut in the chosen profile. In the Custom profile a shortcut you changed is shown in bold. The field above the list shows only the commands whose name contains the text typed in it.

To give a command a new shortcut:

1. Double-click its shortcut, or select the command and press Return. A field opens in place of the shortcut.
2. Press the new combination. **⌫** leaves the command without a shortcut; **Esc** cancels.

A right-click on a command opens a menu with **New Shortcut…** and **Remove Shortcut**. **⌫** on a selected command removes its shortcut without opening the field. The buttons under the list act on the selected command: **Remove Shortcut** leaves it without one, **Restore** gives it back the shortcut of the base profile.

A letter, a digit or an arrow needs ⌘ or ⌃ on a Mac keyboard, and Ctrl on any other[[edition:||, or, in the application for Windows, Alt]]: without it the key is typed into the dump or into a text field. That key with an arrow, with or without Shift, moves the cursor in the dump and cannot be given to a command. Function keys, ⌦ (Del) and, on a PC keyboard, Ins may be used on their own. On most Mac keyboards the function keys control brightness and volume and have to be pressed together with Fn, unless "Use F1, F2, etc. keys as standard function keys" is turned on in the keyboard settings of macOS.

## Conflicts

A shortcut may be given to two commands — usually in the middle of moving it from one to the other. Both commands are marked ⚠ in red, and the line under the list says so; **Next Conflict** selects them one after another. Until the conflict is resolved, the key acts only for the command that comes first in the menu; the other shows no shortcut in its menu.

## Text fields and lists

In the find bar, in a form or in a note, the keys that cut, copy, paste, select all, undo and redo always edit the text, whichever command the profile gives them. ⌦ (Del) reaches a menu command only from the dump; in a text field it deletes the next character, and in a list it removes the selected row. Ins reaches a menu command from everywhere except a text field. Function keys reach the menu from everywhere, the find bar included.
