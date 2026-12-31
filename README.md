# ByteRipperWeb

**[Website](https://maxshevelev.github.io/ByteRipper/)** · **[Windows](#download)** · **[In the browser](https://maxshevelev.github.io/ByteRipperWeb/)** · **[macOS](https://github.com/maxshevelev/ByteRipper#download)**

A hex editor for the repair bench, for Windows and in the browser. ByteRipper compares two BIOS or EC dumps byte by byte, shows what the firmware is made of, and lets you change it: the board's serial number, a microcode, a region taken from a working board. It is free and open source.

It grew out of bench work, so the comparison stays deliberately simple: the byte at offset N against the byte at offset N, nothing more. That is exactly the question a bench asks — *is this chip's content the same as the one that works?*

**[The website](https://maxshevelev.github.io/ByteRipper/)** shows it at work in short videos: comparing two dumps, updating microcode, a BIOS split across two chips.

![Two dumps side by side: the differing bytes in orange, the whole chip in the minimap on the right](Design/readme/compare.png)

## Download

**Windows** — [the latest release](https://github.com/maxshevelev/ByteRipperWeb/releases/latest), x64. `-setup.exe` installs it and updates it later; `-portable.exe` and the `.zip` need no installation. The build is not code-signed, so SmartScreen warns on the first launch: choose **More info ▸ Run anyway**.

**In the browser** — [open ByteRipperWeb](https://maxshevelev.github.io/ByteRipperWeb/) on any system, Linux included; nothing to install. Chrome and Edge save back into the same file, Firefox and Safari download a changed copy.

**On a Mac** — [ByteRipper](https://github.com/maxshevelev/ByteRipper), the native app this edition is ported from. New features appear there first.

**Your dumps never leave your machine**, in the browser too: the file is read and analysed on your computer, and there is no server to send it to. The app downloads the firmware databases from GitHub and sends anonymous usage statistics, without file names, contents or addresses; they are switched off in **Settings ▸ General**.

## What it does

### Compares two dumps

Differing bytes are orange, and one key walks from one difference to the next. The minimap draws the whole chip in a column, so an erased or damaged region is visible before you know its address. A region from the working board goes into the other dump in one step, at the same addresses.

### Finds the board's data

The serial number, the UUID, the model and the Windows key sit in a different place on every brand. ByteRipper knows the layouts of Lenovo, ASUS, Acer, HP, Panasonic, Apple and Insyde, and reads the values out decoded. It is all part of the **UEFI Structure** panel: the image as a tree, down to the files inside compressed sections, with checksums checked and corrected at your command.

![The UEFI structure of a Lenovo dump, with the board's serial number, UUID and Windows key read out](Design/readme/board-data.png)

### Updates the microcode

The **FIT Table** panel lists the microcodes in the image, the processors each one serves and whether a newer one exists. Pick a replacement from the catalogue by CPUID, processor model or S-SPEC: ByteRipper puts it in place and brings the table and the checksums in line.

![Choosing an Intel microcode from the catalogue](Design/readme/microcode.png)

### Checks the ME region

**ME Analyzer** reads the Intel ME firmware: its version and SKU, whether the region is clean or already initialized, the Boot Guard profile, the manufacturing lock — what you need to know before an image goes to another board.

**Clear ME** then returns the region to its factory state for another PCH, keeping the firmware and the OEM settings, and **Unlock FD** opens the flash descriptor. Both are undone in one step. Neither has been tried on a live board yet, so keep the original dump.

![ME Analyzer on a CSME 15 image](Design/readme/me-analyzer.png)

### And the rest of the job

- **Two chips, one image.** Join the dumps of both flashes, work on the whole BIOS, then save it back as two files, split where they were joined.
- **Search that reads compressed sections.** Text, hex or a GUID is found in what a section decompresses to, not only in the raw bytes.
- **A part opens on its own.** Take out a section, edit it decompressed, and put it back as one undo step.

Only in the Windows app:

- **Tabs and windows.** Several comparisons stay open side by side, and a tab can be moved to a window of its own.
- **A project per board.** The dumps, the bookmarks, the unsaved changes and the undo history are kept together until the job is finished.
- **An AI agent, if you want one.** Claude or any other program that speaks MCP can read the open dumps, compare a whole folder of them and show you what it found. It changes bytes only if you allow it, and never saves a file.

The help inside the app covers every function. The interface and the help are in English, Russian, German and Ukrainian.

## Standing on other people's work

The formats these tools read were not worked out here. ByteRipper puts an interface on knowledge that others collected over years and gave away:

- **[UEFITool](https://github.com/LongSoft/UEFITool)** by **[LongSoft](https://github.com/LongSoft)** — the structure of a UEFI image, the NVRAM formats and the GUID names.
- **[MEAnalyzer](https://github.com/platomav/MEAnalyzer)** by **[platomav](https://github.com/platomav)** — the reading of Intel ME firmware, and the databases a dump is checked against.
- **[CPUMicrocodes](https://github.com/platomav/CPUMicrocodes)** by **[platomav](https://github.com/platomav)** — the microcode catalogue, kept current by hand for years.

These projects are why a repair shop can work on modern firmware at all. Our deepest thanks to their authors; go and star them.

## Contributing

The app is written in TypeScript and React. [CONTRIBUTING.md](CONTRIBUTING.md) describes the build, the checks and where the design is written down.

## License

[MIT](LICENSE). The work of others it contains is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
