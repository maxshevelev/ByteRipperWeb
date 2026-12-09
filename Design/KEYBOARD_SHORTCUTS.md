# Keyboard shortcuts: profiles, the custom one, and conflicts

Ported from upstream's `Design/KEYBOARD_SHORTCUTS.md` (commits 8386b36e …
c78afff7). Upstream's text is the plan of record for what a profile is; this
copy keeps it, and says where the web edition stands and why at the end
("The web edition").

A technician who learned on HxD reaches for F3 to find the next match and for
Ctrl+G to go to an address. When the program answers with something else, that
reads as a defect of the program, not as a difference of habit. So the menu
commands' shortcuts are a setting: a profile the program ships, or a set of the
technician's own.

## The pieces

| Upstream | Here |
| --- | --- |
| `Packages/KeyBindings` — `KeyShortcut`, the rules, `ShortcutCatalog`, `CustomShortcuts`, `ShortcutChoice`, `ShortcutConflicts` | `src/core/keyBindings/` — pure, unit-tested against upstream's `KeyBindingsTests` (`keyBindings.test.ts`) |
| `ByteRipperApp/Settings/KeyboardShortcuts.swift` — the setting, the bridge to AppKit, the menu bar, `ShortcutTextGuard` | `src/state/keyboardShortcuts.ts` (the setting, the command table, the effective bindings), `src/core/keyBindings/webKeys.ts` (a `KeyboardEvent` read as a shortcut; the browser's own chords), `src/ui/shell/shortcutDispatcher.ts` (the menu bar for the keyboard, and the text guard) |
| `ShortcutsSettingsViewController.swift` — the Shortcuts tab | `src/ui/settings/ShortcutsTab.tsx` |
| `MainMenu.command(_:_:)` — every item named, no key of its own | `MenuAction.command` on every row of `Toolbar.tsx` and `helpMenu.ts`; the key beside a row is `shortcutLabel(command)` |

Persistence is the settings store's, as every other setting's:
`KeyboardShortcutProfile` and `KeyboardShortcutsCustom`, the same names and the
same stored forms as upstream's defaults.

## Commands are named, not matched

Every item of the menu that does something carries an identifier,
`menu.<menu>.<command>` — its help anchor where it has one
(`menu.edit.find-next`), the same pattern where it has none. The profiles, the
settings record and the Settings tab all speak in these names; nothing matches
an item by its title, which is translated and which some items change as they
are validated (Show/Hide Minimap, Add/Delete Bookmark).

The Tools menu's commands are `menu.tools.<module identifier>`; the catalogue
gives them primary+1 … primary+9 in the menu's order, in every profile.

## `primary`, not ⌘

A shortcut's modifiers are `primary`, `shift`, `option` and `control`.
`primary` is the modifier a platform's own commands use — Command on a Mac,
Ctrl on Windows and Linux. `control` is the Mac's ⌃ alone; on a PC keyboard it
is unavailable (`shortcutProblem(…, "windows")`), and a key event there never
produces it: Ctrl is read as `primary`, and a chord with the Windows key is not
a shortcut at all.

`displayString` writes a shortcut for each platform: `⌥⌘L`, `⇧F3`, `⌦` on a
Mac; `Ctrl+Shift+Alt+L`, `Shift+F3`, `Del` elsewhere. The stored form
is `storageString` (`shift+primary+s`, `shift+F3`, `forward-delete`,
`primary+plus`). A character key is held in its normal form: a letter lowercase
with Shift as a modifier, any other character as Shift produces it.

## Profiles

- **Default** (stored as `default`) — the keys the menu always had.
- **HxD** — Default with HxD's differences: Find Next F3, Find Previous ⇧F3,
  Go To primary+G, Paste Insert primary+V, Paste (overwrite) primary+B, Delete
  Bytes ⌦, Select Block primary+E, Redo primary+Y.
- **Custom** — a shipped profile and a list of changes over it.

**Default on Windows.** In the desktop shell on a PC keyboard Default follows a
Windows application's keys rather than the Mac's with Ctrl for ⌘
(`WINDOWS_CHANGES`, `shortcutConventions()`; the owner's decision,
2026-12-04): Close Ctrl+F4, Close Window Alt+F4, Redo Ctrl+Y, Find Next F3,
Find Previous Shift+F3, Go To Ctrl+G, Help F1, Back Alt+←, Forward Alt+→,
Insert Mode Ins. A Ctrl+Alt+letter chord is AltGr on many PC layouts (`ś` on
Polish for Ctrl+Alt+S), so the commands that had one take Ctrl+Shift: Compare
with… O, Copy to Other Pane C, Bookmarks… B, Toggle Pane Layout L, Segments…
E; the minimap's overview, with no such key free, takes none. The Mac's Hide,
Quit, Minimize and ⌃⌘F are taken away. HxD's changes apply over this table,
and a Custom profile based on Default is based on it too. A browser keeps the
Default of a Mac whatever the keyboard: it keeps Ctrl+F4, F3 and F1 for itself.

Shipped profiles never change. The custom profile is always based on the
shipped profile chosen before it: choosing Custom, or changing a shortcut while
Default or HxD is chosen, moves it onto that profile (`CustomShortcuts.rebase`).
Only Reset Custom To discards the changes, and it always asks first.

## The rules

- A key that types — letter, digit, sign — or an arrow needs primary or ⌃, and
  where Default follows Windows (the shell on a PC) primary or Alt: Alt makes a
  command's key there as Ctrl does (Alt+← for Back), where a Mac's ⌥ only types
  another character and a browser keeps Alt with a letter for its own menus. In
  a text field Alt with the keypad's digits stays the field's: it types a
  character by its code (Alt+0169, ©).
- primary+arrow and primary+Shift+arrow are the dump's caret jumps and are
  refused.
- Function keys, ⌦ and Ins may be bare. Ins is a key of the web's own
  (`insert`): a Mac keyboard has none, and upstream's `Key` no such case.
- Return, Tab, Space, Escape and ⌫ cannot be shortcuts. In the editor ⌫ removes
  the shortcut and Esc cancels.

## Conflicts

A conflict is allowed to stand. The tab marks both rows (⚠, in the colour of a
problem), says so under the list and offers Next Conflict. The menus carry the
key on the first of the commands in menu order only (`resolveConflicts`).

## Sentences that name a key

`gestureFor(command)` gives a command's key, or its menu path when the profile
gives it none. The help's `[[key:…]]` chords are resolved the same way at read
time (`helpChord`): the book names the chosen profile's keys, where upstream's
names the Default profile's.

## The web edition

**One table decides.** The command menu (`Toolbar`), the desktop shell's
native accelerators (`desktopMenu.nativeMenus`) and the key dispatcher read
`effectiveBindings()`, the browser's chords taken out; the help's chords read
the same resolved table before that step (`helpKeyRun`), since a page names a
browser's chord only in the shell's half of an edition phrase. A command the
profile gives no key is named in the help by its menu path, in bold, never as
a key. None writes a key of its own.

**The dispatcher is the menu bar.** One `keydown` listener at the window, in
the capture phase, reads the event as a shortcut, asks the profile for the
command, and runs the command's menu row as the menu draws it now — a greyed
row takes the key and does nothing while a file is open. With a modal dialog
open it does nothing, as a menu bar under a sheet does. A shell row the native
menu registers (`shellKey`) is left to the shell. The listener is installed
once for every page of the app as it starts (`installShortcutKeys`, from
`main.tsx`), as upstream's guard is installed once for the app: the workspace,
a tab of the app's own in the shell (the annotations, the Agent, CPUID Lookup)
and the help's window each run the rows they publish. In the shell every tab
is a page of its own (a `WebContentsView`), so a listener installed by one
component would leave the other kinds of tab without keys. Before this, the page's keys
were three hand-written handlers (the window's, the File keys', the dump's
`hexKeys`); the dump now keeps only caret movement and typing.

**The text guard is written out.** A capture listener sees a key before the
focused field, as AppKit's menu bar does, so `ShortcutTextGuard` is ported as
rules rather than left to the browser: in a text field ⌘X/C/V/A/Z/⇧Z stay
with the field, and so does a ⌃⌥ (Ctrl+Alt) chord on a character, which is how
AltGr types on a PC; ⌦ (bare, ⇧, ⌥) reaches a command only from the dump;
Select All on any key selects the dump only from the dump; an element can claim
a command's key with `data-own-shortcuts` (the bookmark popover keeps
Add/Remove Bookmark's key, to unmark the row it edits; the notes panel keeps
Undo, Redo and Select All while it has the keyboard). A key typed with AltGr
held is no shortcut at all.

**A key is the key on the keyboard.** A Latin letter is read lowercase, so Caps
Lock changes nothing and ⇧ comes from the Shift key alone; a letter of another
script (Cyrillic, Greek) is read as the US key it sits on; a Latin letter
beyond ASCII (ü, ß, ł) or a sign beyond it is a key of its own, which no
shortcut is written with.

**The clipboard is the browser's.** Cut, Copy and Paste on the browser's own
chords are left to its clipboard events, which carry the bytes. Paste Insert on
⌘V (HxD) marks the paste event the dump is about to receive as an insert. Any
other key for Cut/Copy raises the clipboard event itself, and any other key for
Paste or the menu's Paste Insert… row reads the clipboard through the async
API, which the browser may ask the reader about — in one `clipboard.read()`,
the raw bytes or the text taken from what it gave. In a text field every one
of these keys acts on the field (HxD's Ctrl+B pastes text into it), never on
the dump. A paste over a selection writes from the selection's start and keeps
the length, as upstream's `pasteWrite`.

**Paste Insert on ⌘V, which order.** A key reaches the page before the menu:
Chromium sends a Mac's key equivalents to the renderer first, and the menu
(Chrome's in a browser, Electron's in the shell) sees only a key the page left
alone, a round trip later. So in a browser the paste event ⌘V raises arrives
after the key's own task, and the mark the dispatcher leaves for it lasts until
that paste, the next key or a press, or a second (`takePasteInsert`) — not one
`setTimeout(0)`, which the round trip could outlast. Measured in the shell over
CDP: a keydown the page leaves alone raises no menu item from a synthetic key,
so the order is Chromium's documented one, not observed from a real keyboard;
the shell's design below does not depend on it.

**The shell's Edit roles.** Cut, Copy and Paste are Electron's roles, which is
what gives a field ⌘X/⌘C/⌘V in a Mac's Electron at all. A role keeps the
system's key while the profile gives it to the same command or to none. When
the profile gives it to another command — HxD's ⌘V, Paste Insert — the role
takes its command's own key instead (Paste on ⌘B), so no two items show one key
and no role answers ⌘V; with no key of its own the row is a plain item running
the page's key action (`desktopMenu.roleOf`, `runKeyAction`). The page answers
the system key itself: from the dump the profile's command (Paste Insert's row,
which reads the clipboard and asks first), from a field the field's own Cut,
Copy or Paste. Either way, whichever of page and menu sees ⌘V first, nothing in
the shell can paste over the bytes on it. Checked in the shell under HxD
(2026-12-04): Edit shows Paste ⌘B and Paste Insert… ⌘V; ⌘V in the dump asks
"Paste Insert?" for 2 bytes; ⌘B overwrites; ⌘V in the Find field pastes its
text.

**Recording in the shell.** While a shortcut is typed in Settings the shell's
menu answers no key (`pauseNativeKeys`): the page's items lose their
accelerators, the editing roles become plain items, and on a Mac the
application menu is rebuilt without its keys — Hide, Hide Others and Quit as
plain items — since a role wears its key whatever it is given. The recorder
also refuses the chords the system keeps for the app (`shellReservedShortcuts`:
⌘Q, ⌘H, ⌥⌘H on a Mac, Alt+F4 on Windows) with a sentence of its own, where
upstream lists Hide and Quit as commands and captures their keys: in the web's
table they are no commands, so a profile could only give them away. Checked in
the shell: while recording, the menu read back from the main process carries no
accelerator; ⌘Q and ⌘H are refused and the app stays; Esc restores the
application menu's role and its keys. Not checked: Alt+F4 on Windows, which the
system may act on before the page.

**The browser keeps some chords** (`browserReservedShortcuts`), in two kinds.
Reserved — the browser acts and never hands them to a page: ⌘N, ⌘T, ⌘W and
their ⇧ forms, on a Mac ⌘Q, on Windows Ctrl+F4, Alt+F4 and Ctrl+Shift+Del.
Left to the browser — a page could take them, and this one does not: ⌘1…⌘9 and
⌘0, the zoom chords, the developer tools, on a Mac ⌘H, ⌘, and ⌃⌘F, on Windows
F11 and F12. In the browser edition the effective bindings leave both out, so
the menu promises nothing the page will not act on; the Settings list shows
such a shortcut struck through, and the recorder says it cannot be assigned in
the browser. The shell receives them all.

**Three keys differ from upstream's table.**
- ByteRipper Help is primary+/, not primary+? (⇧⌘/): several browsers have
  spent that chord.
- Tools ▸ None has no key: primary+0 is Actual Size in the browser and in the
  shell.
- Bookmarks… (option+primary+B) is a command upstream has not got.

**Keys answered besides the profile's** (`shortcutDispatcher`'s aliases), only
while the profile gives the chord to nothing: F1 opens the help; on a PC
keyboard Ctrl+Y is Redo; in the shell on Windows Ctrl+F4 closes the file in
front, and Ctrl+Shift+Z is Redo (Default there gives Ctrl+Y). Ins in a text
field is the field's.

**Del and Backspace.** On a PC keyboard, while bare Del is Delete Bytes (as in
HxD), Backspace in the dump deletes the byte before the caret — HxD's
behaviour, checked against HxD — and asks first like every edit that shifts
the file (`backspaceDeletesBytes`). A Mac's ⌫ stays the dump's own.

**Commands the web has not got** are not listed and take no key:
Hide/Quit (a tab is closed by the browser; the shell's Exit has no key),
New Tab, Minimize/Zoom, Enter Full Screen, Use Selection for Find (⌘F takes
the selection), the word-size items (a select in the toolbar), and Update in
Parent (the pane's header). Each is an `unported` entry in the module map and a
row in `Design/GAPS.md`.

**Known limitation, as upstream's:** a tool-module's "⌘Z takes it back" cannot
read the profile.
