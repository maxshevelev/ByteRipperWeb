# ByteRipperWeb

**[Website](https://maxshevelev.github.io/ByteRipper/)** · **[Windows](#download)** · **[In the browser](https://maxshevelev.github.io/ByteRipperWeb/)** · **[macOS](https://github.com/maxshevelev/ByteRipper#download)**

A hex editor and binary-file comparator for firmware dumps, for Windows and in
the browser.

ByteRipperWeb is the Windows and web edition of
**[ByteRipper](https://github.com/maxshevelev/ByteRipper)** — a macOS tool
built around one question a repair bench asks constantly: *is this chip's
content the same as the one that works?* Two dumps, compared byte by byte at
absolute offsets, with the structure over those bytes — the UEFI tree, the FIT
table, the Intel ME region — readable beside them.

**[The website](https://maxshevelev.github.io/ByteRipper/)** shows it at work
in short videos: comparing two dumps, updating microcode, a BIOS split across
two chips. In English and Russian.

## Download

- **Windows** — [the latest release](https://github.com/maxshevelev/ByteRipperWeb/releases/latest),
  x64: `-setup.exe` installs it, `-portable.exe` and the `.zip` need no
  installation. The build is not code-signed, so SmartScreen warns on the first
  launch: choose **More info ▸ Run anyway**.
- **In the browser** — [open ByteRipperWeb](https://maxshevelev.github.io/ByteRipperWeb/),
  on any system; nothing to install.
- **macOS** — [ByteRipper](https://github.com/maxshevelev/ByteRipper/releases/latest),
  the native app and the original this edition is ported from: macOS 14 or
  later, Apple silicon and Intel, signed and notarized. New features appear
  there first.

## Why a web edition

The point of the web edition is reach. A URL instead of an installer, Windows
and Linux benches as well as Macs, and every machine in a shop running the same
version at once.

**Your dumps never leave your machine.** There is no backend: the file is
opened by the browser, read in chunks, and every byte of analysis happens
locally. The app reaches out for two things. It fetches the firmware databases
the tools check a dump against from GitHub, fresh from the upstream projects
that publish them, exactly as the macOS app does; nothing about your file is
part of that request. And it sends its author anonymous usage statistics to
PostHog's EU cloud: which commands and tools are used, the size class of opened
files, the country, and the errors the app runs into, with the names of open
files taken out. They are on by default and switched off in
**Settings ▸ General**; file names, contents, addresses and anything typed are
never part of them. The help page *Usage Statistics* lists everything that is
sent.

## Status

**Feature-complete against the plan, and being hardened.** Try it at
**[maxshevelev.github.io/ByteRipperWeb](https://maxshevelev.github.io/ByteRipperWeb/)**
— the latest release — or see what `main` holds today at
[/ByteRipperWeb/preview/](https://maxshevelev.github.io/ByteRipperWeb/preview/).
Each release also ships the app as one HTML file to open from disk, and an
optional Windows build ([releases](https://github.com/maxshevelev/ByteRipperWeb/releases)).

It opens two dumps, compares them, and lets you patch one and save it — the
orange wash, the live `1,057 differing · 4,193,247 same` summary that follows
your edits, Next Difference stepping by change rather than by byte,
synchronised scrolling, and a Save that writes back to the file in Chromium and
downloads a copy where it cannot. Search finds hex bytes (with `??` for any
byte), text or a GUID as code writes it, guesses the encoding from what you
typed and names it once found, keeps an exact count however common the pattern,
remembers your recent searches, and keeps named favourites. An address field
takes a sum — `0x1FE000 + 4096` — and shows what it comes to. The minimap shows the whole file at a glance, with differences,
edits and matches marked on it. Bookmarks mark the rows you come back to, and
segments cut a dump into named pieces and join files back together.

Beside the dump sit the firmware tools: the **UEFI Structure** tree with its
checksums and the descriptor's soft straps laid out as Flash Image Tool's
fields, the **FIT Table** with microcode added, replaced and removed in place,
and the **ME Analyzer**'s reading of the Intel ME/CSME region — the Summary's
rows for what is checked before an image is flashed (End of Manufacturing, Boot
Guard, the OEM public key hash, RPMC binding), the **Configuration** tab in Flash Image
Tool's own names, and any row opened as a part over the dump. An EC chip read
is cut into its parts, and on the Lenovo Legion boards whose layout is known its
run-time data is read too — the boot-retry counter, the boot watchdog and the
event log, each value with what it means. Settings cover the font, the theme,
the grouping, the text decoding table and the keyboard shortcuts: the app's
own, HxD's — F3, Ctrl+G, Ctrl+V inserting — or a set of your own.

The **Windows build** also carries the macOS app's **agent service**: Claude
Code, Claude Desktop or any program that speaks MCP can be connected through a
named pipe, read the open files and the firmware's structure, compare dumps,
mark and search bytes and show the person places in them — and, when the person
allows it, patch a file, one undo step at a time. It is off until it is
switched on in Settings ▸ Agent; nothing of it exists in the browser edition
(`Design/PORT_AGENT.md`, `Design/AGENT_PROTOCOL.md`). Its log, the Annotations and
Intel CPUID Lookup are tabs beside the dumps there, one of each, as they are in
the macOS app; taken out, each is a window of its own size. It keeps the workspace and
projects as well — every window, the unsaved changes and the undo history of
each document, so that after a relaunch Ctrl+Z still undoes yesterday's patch.
It, and a copy of the page kept on disk, offer a newer release once when one is
out, and **Help ▸ Check for Update…** asks at any time.

In both editions the undo history keeps the bytes of the changes on disk rather
than in memory, within two limits set in Settings ▸ General ▸ Editing, and the
UEFI tree reads Panasonic's DMI area and InsydeH2O's `$DMI` store — every
record, the ones a later write replaced in grey — beside Lenovo's, ASUS's,
Acer's, HP's and Apple's.

The **pattern library** travels between machines. In Chromium it can live in a
folder you choose — iCloud Drive, OneDrive, Dropbox — where each browser and
each Mac running ByteRipper writes its own file and reads the others'. Changes
merge, and a disagreement is asked about rather than decided for you. Firefox and
Safari can take what such a folder holds, and every browser can export and
import the library as one file.

The domain half is checked against the macOS app's own unit tests, ported with
the code they cover. What is still left to port — opening a decompressed part as
its own document, and a list of smaller details — is tabled with priorities in
**[Design/GAPS.md](Design/GAPS.md)**.
Milestone by milestone, the plan is
**[Design/IMPLEMENTATION_PLAN.md](Design/IMPLEMENTATION_PLAN.md)**; what is in
scope at all, and what the browser takes away, is
**[Design/ANALYSIS.md](Design/ANALYSIS.md)**.

| Milestone | |
| --- | --- |
| M0 Scaffolding and benchmarks | done |
| M1 Storage and document | done |
| M2 Hex grid, read-only, one file | done |
| M3 Comparison | done |
| M4 Editing and saving | done |
| M5 Search | done |
| M6 Minimap | done |
| M7 Bookmarks and segments | done |
| M8 Tool panel and UEFI Structure | done |
| M9 FIT Table | done |
| M10 ME Analyzer | done |
| M11 Settings and the pattern library | done |
| M12 Hardening | in progress — deployed from CI; the cross-browser pass, flow tests and the low-end benchmark are open |

## Stack

TypeScript throughout, React 19 and Vite for the interface, the hex grid drawn
on canvas, all heavy work in Web Workers. Static hosting, no server.

## Build and run

Node 22.18 or newer, which is what runs TypeScript files without a compile
step — the benchmark harness is written in TypeScript and Node executes it
directly, so there is no build tool in that path and no dependency standing in
for one.

```bash
npm install
npm run dev      # Vite dev server
npm run check    # types, lint, unit tests — what CI runs
npm run bench    # performance table against benchmarks/fixtures/
npm run build    # production bundle
```

`npm run bench` wants a real dump in `benchmarks/fixtures/` (gitignored). With
nothing there it measures a synthetic stand-in and says so; those numbers are
for watching a trend, not for quoting.

The frame cost of a repaint and of a scroll cannot be measured in Node, which
has no canvas. Those rows live in a page: `npm run dev`, then open
`/benchmarks/paint/`.

Chromium browsers get the File System Access API, which is what makes *Save*
mean *save in place* and lets the pattern library live in a folder. Firefox and
Safari are fully usable and save a copy through the download flow — the
interface says which one you are getting rather than pretending.

Chromium offers that API only to a secure page: `https://`, or
`http://localhost`. The dev server opened from another machine at
`http://192.168.…:5173` is not one, so there it behaves like Firefox — saving
downloads a copy and the Favorites tab has no Move…. Open it on the machine
running the server, or allow the address in
`chrome://flags/#unsafely-treat-insecure-origin-as-secure`.

## Standing on other people's work

Same as upstream, and for the same reason: the firmware formats these tools read
were worked out by people who published what they learned.

- **[UEFITool](https://github.com/LongSoft/UEFITool)** by
  **[LongSoft](https://github.com/LongSoft)** — the shape of a UEFI image, the
  item and section types, the NVRAM formats, and the GUID catalogue.
- **[MEAnalyzer](https://github.com/platomav/MEAnalyzer)** by
  **[platomav](https://github.com/platomav)** — the reading of Intel ME/CSME
  firmware end to end, and the databases a dump is checked against.
- **[CPUMicrocodes](https://github.com/platomav/CPUMicrocodes)** by
  **[platomav](https://github.com/platomav)** — the Intel microcode catalogue.

If these tools are useful to you, those projects are where the credit belongs.
