# Settings

> **File ▸ Settings…** [[edition:in the toolbar's menu||in the menu]] — the choices the app remembers.

@covers settings.view
@covers settings.appearance
@covers settings.layout
@covers settings.general
@covers settings.general.restore-workspace
@covers settings.comparison
@covers settings.editing
@covers settings.text-decoding
@covers settings.favorites
@covers settings.language
@covers menu.view.pane-layout
@covers menu.view.swap-panes

[[edition:The settings also open on [[key:settings]], unless the browser keeps that combination for itself.||The settings also open on [[key:settings]].]]

- **General** — what the program does rather than how it looks, in [[edition:three groups separated by rules. The first||four groups separated by rules. The first is **Reopen the workspace at launch**: when this program is opened again, the files in the panes come back as they were left — the address on screen, the cursor and selection, the bookmarks, the segments, the fragment panels and the tool panels ([[topic:workspace|The Workspace]]). It is off after installation. The second]] is how differences are grouped for **Next / Previous Difference** ([[topic:colors|What the Colours Mean]]). [[edition:The second||The third]] is the confirmations raised before edits that change the length of the file ([[topic:editing|Editing Bytes]]); they are enabled by default, and this is the same setting as the "do not ask again" box in the dialogs themselves. [[edition:The third||The fourth]] is **Send anonymous usage statistics**, on [[edition:from the first visit||after installation]] ([[topic:usage-statistics|Usage Statistics]]).
- **View** — how the program looks and which language it uses, in three groups separated by rules. The first sets the monospaced font, its size and the row height of the hex view, and whether the app follows [[edition:the browser's||the system's]] light or dark setting or is forced one way; there is no Zoom In and Zoom Out as a setting: [[edition:the browser's page zoom is the zoom||the zoom is **View ▸ Zoom In**, **Zoom Out** and **Actual Size**]] ([[topic:navigation|Moving around]]). [[edition:||The font and its size are also those of the C and the ASM listing in the code panel; **Dump Row Height** applies to the hex view alone, and **Code Line Spacing** sets how far apart the lines of the C and the listing are — the same for both. **Comment Font** is the type of the comments in the C, and its size counted from the code's: by default one point smaller.]] The second sets the arrangement of the panes and the word size of the hex view. The third chooses English, Русский, Deutsch or Українська, or whatever [[edition:the browser||the system]] reads: the change takes effect at once, and nothing is reloaded, because a reloaded [[edition:page||window]] would have to ask for every open dump again. Firmware terms remain in English in every language, those being the names datasheets and tools give them.
- **Shortcuts** — which keys the menu commands answer to: a ready-made profile, Default or HxD, or a set of your own ([[topic:keyboard-shortcuts|Keyboard Shortcuts]]).
- **Text Decoding** — the encoding the text column decodes with.
- **Search Patterns** — the named search patterns, and the folder through which the library can be synchronised between installations ([[topic:search|Finding Bytes and Text]]).
- [[edition:||**Agent** — whether agents may connect to ByteRipper, and the text a client program is set up with ([[topic:agent|Working with an Agent]]). Only in the Windows application.]]
- [[edition:||**Code Analysis** — the analysis server the code analyses are read from: its address and token ([[topic:code-analyses|Code Analyses and the Analysis Server]]). Only in the Windows application.]]

## Where the settings are kept

In **[[edition:this browser, on this machine||this installation, on this machine]]** — not in an account and not in a file that can be copied. The consequences are worth knowing:

- [[edition:Every open tab of the page reads the same settings||Every window of the application reads the same settings]]: a change made in one is in force in the others at once. So are **File ▸ Open Recent** and the list of recent searches.
- [[edition:Another browser, another machine or a private window||Another installation or another machine]] starts from the defaults.
- [[edition:Clearing site data for this page||Clearing the application's data]] clears the settings with it, along with the bookmarks and the pattern library.
- [[edition:There is no File Types tab: which application opens a `.bin` is the operating system's business, and a web page is not offered the job.||There is no File Types tab: which application opens a `.bin` is the operating system's business.]]

Settings apply to the workspace rather than to one pane: a font size chosen here applies to every open dump.
