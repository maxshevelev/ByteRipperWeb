@term flash-descriptor
@name Flash descriptor
@short The first `0x1000` bytes of an Intel flash image: the map of the chip.

The descriptor is located at the very start of the dump and states where every [[term:region|region]] begins and ends, which [[term:flash-master|masters]] may read or write each one, and how the chip's own straps are configured.

It is the one structure here with real vendor documentation — it is described in Intel's chipset programming guides — so what the tool reports about it is based on more than reverse engineering.

The chipset generation is not written in the descriptor. ByteRipper tells it from where the descriptor places its sections and how long it makes them — by the rules flashrom uses — and names it in the details as **Chipset**. Generations that share a layout cannot be told apart and are named together, for example Alder Point / Raptor Point; a layout that no rule covers is read as the nearest known one and marked as assumed. The generation decides how the rest is read: how many regions the table holds, whether a master's masks are a byte or twelve bits wide, and what a clock code means.

From the component section the details give the size of each flash chip the image is laid out for (**Flash chip sizes**) and, with two chips, the address at which the second begins; the SPI clocks the chipset uses to read the chip's ID and status, to write and erase, and for fast reads; and the opcodes the chipset does not send to the chip (**Forbidden opcodes**). A replacement chip has to be rated for these clocks. If the chips add up to a length other than the dump's, the row is marked: the dump holds one chip of two, or was read with the wrong size. The **Region table** lists every region with its base and limit as the descriptor states them. The table **Region access settings** gives each master's read and write masks, and **BIOS access table** reads them region by region for the host. Under the second, one line says what the masks add up to: the host may read and write every region, as a service image is usually built, or access is narrowed, as a production image is usually built. That line is evidence and not a promise: Flash Image Tool versions before the End of Manufacturing setting did not change these masks, so a production-looking table and a clear setting can belong to the same image. The table **PCH straps** lists the descriptor's [[term:soft-straps|soft-strap]] words, each named by the fields its chipset's layout states — Flash Image Tool's own, or Intel's SPI Programming Guide on the generations before it — and the bit that soft-disables the ME has a row of its own ([[term:hap|HAP bit]]). On a section whose layout is one the app carries the straps also give **GPR0** and the **eSPI clock**. A GPR0 range that refuses writes is the other reason, besides the masters' masks, why a region cannot be written from the operating system.

If the descriptor is damaged, every address that follows it is unreliable.

@see term:region
@see topic:tool-uefi

@term flash-master
@name Flash Master
@short A device on the board that can reach the flash chip: BIOS, ME, GbE or EC.

The [[term:flash-descriptor|descriptor]] does not grant access to programs. It grants it to *masters* — the four requesters the chipset tells apart on its own SPI bus:

- **BIOS** — the host, meaning whatever the CPU is running: the firmware itself, or a flashing utility under the operating system.
- **ME** — the [[term:me|Management Engine]], writing its own region.
- **GbE** — the wired network controller, for its own region.
- **EC** — the [[term:ec|EC controller]], and only in descriptor version 2, from Skylake on.

Each master carries a read mask and a write mask, one bit per [[term:region|region]]. The masks govern reading and writing through the chipset and nothing else: a [[term:programmer|programmer]] does not ask them, and the bytes go into any region. The difference shows at the next start — the [[term:acm|ACM]] checks the boot block, the engine checks its own region — and an edit inside the [[term:ibb|IBB]] or in the ME region ends up written and rejected. What those checks do not cover stays written, and works.

@see topic:flash-writes
@see term:flash-descriptor

@term descriptor-mode
@name Descriptor mode
@short Whether the chipset reads the flash as one flat BIOS or as a map of regions.

Up to ICH7 a firmware chip held BIOS code and nothing else: no descriptor, no regions, no access rights. From ICH8 the chipset can start in one of two ways. **Descriptor mode** puts a [[term:flash-descriptor|flash descriptor]] in the first `0x1000` bytes, dividing the chip into [[term:region|regions]] with independent permissions, and is what makes the [[term:me|Management Engine]], the [[term:gbe-region|GbE region]] and [[term:soft-straps|soft-straps]] possible at all. **Non-descriptor mode** is the old flat layout.

Every current Intel PCH requires a valid descriptor; non-descriptor mode no longer exists. So a dump from a modern board with no `0FF0A55A` signature near the start is a bad read or a partial image, not an old layout.

A board in descriptor mode may also spread its firmware across **two flash chips**. The image is then the two chips end to end — a 4 MB part followed by a 2 MB part is one 6 MB image — and both have to be read and joined before any of this parses. That is what [[topic:join-duplicate|joining a second dump]] is for.

@see term:flash-descriptor
@see topic:join-duplicate

@term soft-straps
@name Soft-straps
@short Chipset and CPU settings the descriptor carries, read at power-on before any firmware runs.

A strap is a configuration bit the silicon reads for itself. Hard-straps are resistors on the board; soft-straps are the same idea stored in the [[term:flash-descriptor|descriptor]], which is the only reason they are in a dump at all.

PCH straps say how many flash chips there are, how fast they may be clocked, whether the bus runs in dual or quad mode, and — among many others — the [[term:hap|HAP bit]] that soft-disables the Management Engine. CPU straps are mostly debug settings: core count, hyper-threading.

The descriptor's details list every PCH strap word in the table **PCH straps**, with its offset in the dump and its value; the table is folded at first, and a click on its heading unfolds it. The offset of each word is a link: a click on it outlines the word in the dump. Two dumps of one board can be compared word by word.

What the section is made of comes from Intel's own layout of it, the one the Flash Image Tool executables carry — the tool that writes the section in the first place. The fields are grouped by the word they belong to, one folded section per word. The section's line gives the word (`PCHSTRPn`), the part of the name its fields share — the block of the chipset they belong to, such as `SPI` or `GPCOM4_gpio_sstrap`; the tool gives a word no name of its own, so this is all it says about it — and the word's address, a link that outlines the word in the dump. A click on the line opens the section, and it stays open on other nodes. Inside, every field is a row of its own: the name the tool gives it, without the prefix all of them open with, its bits, the value this image holds there and the value the tool builds into it. **A row whose two values differ is a field this board's own build set.** Its value is drawn in bold, and the line of a section says how many such fields the section holds, so that a word the build changed is seen without opening it. A field the tool calls reserved or spare is named as such, and nothing further is claimed about it. The bit that soft-disables the Management Engine is a row there as well (see [[term:hap|HAP bit]]): no layout names it, so it is named after the two tools that use it, and being no field of the layout it has no default to stand against.

The layouts are kept per length of the section — the number of words the descriptor states — because that is what tells one from another, and the app carries the lengths its own dumps showed. A section of a length that is not among them is listed as numbers, and nothing about its bits is claimed.

Three readings are shown as rows of their own above the table. The bit that soft-disables the Management Engine always is (see [[term:hap|HAP bit]]): no layout names it, so the app reads it at the position ifdtool and me_cleaner use. **GPR0** — a range of the flash the chipset refuses the host whatever the masters' access masks allow, and the range coreboot puts the ME region under — and the **eSPI clock**, the clock of the bus to the EC controller, are shown where the layout of the section names them; a section whose layout is not at hand shows neither.

@see term:flash-descriptor
@see term:hap

@term region
@name Region
@short A top-level area of the flash, defined by the descriptor.

The descriptor divides the chip into regions — descriptor, BIOS, ME, GbE, PDR, EC and others — each with a start and an end address. A region is the unit normally moved between images, each one being a self-contained format.

@see term:flash-descriptor
@see term:bios-region
@see term:me-region

@term bios-region
@name BIOS region
@short The firmware the CPU executes: volumes, files and sections.

The largest region on most images. Inside it are [[term:volume|firmware volumes]], and inside those the [[term:ffs-file|files]] and [[term:section|sections]] that make up the UEFI firmware itself — the boot code, the setup screens, the drivers.

This is the region a firmware update replaces, and the one most BIOS repairs are about.

@see term:volume
@see topic:tool-uefi

@term me-region
@name ME region
@short Intel Management Engine firmware — a separate processor's operating system, in its own region.

The ME (on newer platforms CSME) is a small independent processor inside the chipset with its own firmware, stored in its own region of the same flash chip. It runs before and alongside the main CPU and handles power management, provisioning and security functions.

It has nothing to do with the BIOS's own code and is a completely different format, which is why ByteRipper has a [[topic:tool-me|separate panel]] for it.

! The ME verifies its own firmware before running it. A hand-edited ME region does not become a patched ME — it becomes a board that hangs or reboots on a timer.

@see topic:tool-me
@see topic:recipe-me-check

@term gbe-region
@name GbE region
@short The integrated network controller's configuration — including the board's MAC address.

Small, and board-unique. Copying a donor's GbE region onto a board gives it the donor's MAC address.

@see topic:recipe-board-data

@term pdr-region
@name PDR region
@short "Platform Data Region" — an area the board vendor may use for its own data.

What is in it depends entirely on the vendor. Treat it as potentially board-specific: if a donor image has one and yours does, compare them before overwriting.

@see topic:recipe-board-data

@term ec-region
@name EC region
@short Firmware for the EC controller — the small chip that runs the keyboard, fans, battery and power sequencing.

On laptops the EC firmware is sometimes in the same SPI chip as the BIOS, as its own region, and sometimes in a chip of its own. A board that does not power on at all, or that powers on and immediately shuts down, is often an EC problem rather than a BIOS one.

@term ifwi
@name IFWI
@short "Integrated Firmware Image" — a different whole-chip layout, found on Atom and TXE platforms.

Instead of the familiar separate regions, an IFWI image carries an IFWI region divided into two **Logical Boot Partitions** (LBP1 and LBP2, the same size as each other). Each begins with a [[term:bpdt|BPDT]] that lists the sub-partitions inside it: the engine's firmware, the IA firmware that is the BIOS, the power-management controller's, CPU microcode. A separate logical data region holds the non-volatile data and the UEFI [[term:nvram|NVRAM]].

Common where firmware is stored on eMMC rather than on an SPI part.

@see term:bpdt
@see term:region

@term volume
@name Firmware volume (FV)
@short A container inside the BIOS region, holding files. Its header starts with `_FVH`.

A firmware volume is the unit the firmware's own file system is built on. A BIOS region usually holds several: a boot block volume, one or more main volumes, an NVRAM volume.

A volume's header declares its length and its own checksum, and the space after its last file is its **free space** — which tells you how much room is left in it.

@see term:ffs-file
@see term:free-space

@term ffs-file
@name FFS file
@short One file inside a firmware volume, identified by a [[term:guid|GUID]].

Files are what a volume holds. Each has a GUID for a name, a type (a driver, an application, raw data, a volume image) and a header with its own checksums. Inside a file are [[term:section|sections]].

A row with a readable name like "DxeCore" is an FFS file whose GUID the [[topic:databases|catalogue]] recognises.

The header's state byte records how far the file got: header written, data written, marked for update, deleted. It can also mark the header invalid, and the firmware then does not take the file. ByteRipper reads the byte under the volume's erase polarity and under the file's own polarity bit; when it marks the header invalid under both, the row **State** says **header marked invalid**, and the two checksums are shown as not checked rather than as wrong: a file the firmware ignores needs no checksum, and **Fix Checksum** has nothing to write. A file valid under one of the two readings was written under the other polarity and is checked as usual.

@see term:section
@see term:pad-file

@term pad-file
@name Padding file
@short A file that exists only to fill space so the next real file starts where it should.

It has a GUID because every file header does — usually all ones — and that GUID names nothing. An empty one can safely be ignored, and the tree lists it only when **Show Empty Padding** is ticked.

A pad file is not always empty. The one directly in front of the Volume Top File often holds the Startup AP data: a jump that the processor's other cores execute first when they start, sending them to their entry point in the Volume Top File. Its address is fixed. ByteRipper shows such a file as **Startup AP data padding file**; it must not be moved or overwritten. Any other data in a pad file is shown as **Non-UEFI data**, the file as **Non-empty padding file**, and the parse reports it. Some vendors keep structures of their own there — a Boot Guard key manifest, for example; elsewhere it is damage.

@term section
@name Section
@short A part of an FFS file: its code, its name, its version, or another whole volume.

A file is made of sections, and sections can nest. The common ones are the executable image (PE32), a compressed section (which holds more sections inside it), a user-interface section (the readable name of the file) and a version section.

A **compressed section** can be opened decompressed in ByteRipper — the tool expands it and shows what is actually inside.

@see topic:fragments

@term free-space
@name Free space
@short The unwritten room left in a volume after its last file.

Listed by the tool on purpose: it is what tells you whether a module could be added to a volume, and its size is a simple check of the volume's own length field.

@see term:padding

@term bios-guard-update
@name AMI BIOS Guard update file
@short A manufacturer's BIOS update for a board with Intel BIOS Guard: the BIOS region in signed blocks, preceded by a table that names its parts.

On a board with Intel BIOS Guard the BIOS region is written by the chipset rather than by the BIOS itself, and only in blocks the manufacturer has signed. AMI's flasher takes the update as a file of such blocks. AMI's own name for the format is PFAT; ASUS ships the file under the model and the BIOS version, for example `X1704VAPF.306`. The file starts with a table that divides the region into named entries — `FV_MAIN_WRAPPER`, `NVRAM`, `OA_TABLE` — and gives for each the flasher's switch (`/P`, `/N`, `/OA`) and the number of blocks it consists of. Each block holds its data, the script the chipset runs to write it, and the manufacturer's signature.

The [[topic:tool-uefi|UEFI tool]] shows such a file as one row, `AMI BIOS Guard update`, over the table and the blocks. Its details give the platform the blocks are for, their number, the size of the region and the table itself. Opened, the row shows the BIOS region formed by the blocks' data placed one after another, entry by entry; each entry opens onto the volumes it holds, as a BIOS region does. The region is assembled from the file and is not stored in it as one piece: **Open Assembled BIOS Region** and **Save Assembled BIOS Region as…** in the row's context menu provide it as a file, and the items of the rows inside it call the bytes decompressed, as for a compressed section. What the manufacturer places after the blocks — on ASUS files a volume holding an [[term:me|ME]] update image — is shown as rows beside the update.

The content of the file is read and not written back: the blocks are signed, and **Update in Parent** refuses a change inside the region. The BIOS region of a dump is compared with such a file by **Compare with PFAT Update File…** in the context menu of the region's row. The layout of the file is not published; it was established from an ASUS update file compared with a dump of the same board. The scripts and the signatures are not verified.

@see term:bios-region
@see term:volume

@term amd-psp
@name AMD PSP directories
@short How the flash of an AMD board is laid out for the Platform Security Processor: the Embedded Firmware Structure, the PSP and BIOS directories, and the firmware they list.

On an AMD board the first part of the flash belongs to the Platform Security Processor (PSP), a processor inside the CPU that starts before the x86 cores and loads the memory training, the SMU firmware, the [[term:microcode|microcode]] and the BIOS itself. The PSP finds all of it through the Embedded Firmware Structure (EFS), a small table that starts with the bytes `AA 55 AA 55` at one of a few fixed offsets — on the boards at hand `0x20000` or `0xFA0000` — and through the directories the EFS points at:

- **PSP directories**, `$PSP` and the second level `$PL2`, list the PSP's own firmware: its boot loader, its trusted OS, the SMU firmware, AMD's keys, the ABL memory training.
- **BIOS directories**, `$BHD` and `$BL2`, list what the PSP prepares for the BIOS: the APCB memory configuration, the PMU firmware for each kind of memory, the microcode patches, and the BIOS image with the address in memory it is copied to.
- **Combo directories**, `2PSP` and `2BHD`, hold one set of directories per processor family the board takes, each chosen by its PSP ID. Newer boards keep two copies of the second level, slots A and B, each behind an image slot header.

The [[topic:tool-uefi|UEFI tool]] shows the EFS, every directory and every piece of firmware a directory lists as rows of their own, named by AMD's type names as PSPTool and coreboot use them — `PSP_FW_BOOT_LOADER`, `APCB`, `PMU_CODE`, `MICROCODE_PATCH` — with the instance where a type comes in several. The details of a directory list its entries: type, size, location and flags; a click on an entry goes to its row. The details of a piece of firmware say which directories list it. A directory carries a Fletcher-32 checksum, which the tool checks as it checks a volume's; a wrong one is flagged, and **Fix Checksum** writes the right value.

Some boards keep the BIOS image compressed in the PSP's own way: a zlib stream behind a 256-byte header, with no FFS structure around it. Its row opens to the volume it inflates to, as a compressed section does. What is inside can be read, opened as a panel and written back with **Update in Parent**, which compresses the image again. Whether the PSP accepts the result is not known: the properties of its decompressor and the way it checks the integrity of the original zlib block are not documented. The program therefore asks first, and writes only after **Update Anyway**.

What is not checked: the signatures on the PSP's firmware — the keys are AMD's — and what each piece of firmware holds beyond its type and size. AMD documents the type numbers only in part, and a type the tool does not know is shown by its number. Firmware that lies inside an FFS volume or across a volume's edge keeps the volume's rows; its entry in the directory leads there. To UEFITool all of this is padding, and the Type column says so.

@see term:microcode
@see term:padding

@term gpnv
@name GPNV store
@short AMI's store in which ASUS keeps what the factory wrote of the machine: serial numbers, the model, the Windows key — the DMI area of a repair bench.

ASUS laptops on AMI firmware keep the machine's identity in a GPNV store: the serial number of the board and of the machine, the part number, the model, the Windows product key, the drive and the memory modules fitted at the factory. A board whose firmware is replaced from another dump of the same model receives that board's numbers unless this area is carried over, which is why the bench calls it the DMI area. The store is a run of records named by four characters — `MFG0`, `OA30`, `_DMI`, `CNFG` — and a record that changes is written again whole after the last one, the one before it marked as replaced; nothing is erased until the whole store is.

The [[topic:tool-uefi|UEFI tool]] shows the store as a row `GPNV` with a row per record; a record's row gives the text its data holds, an `OA30` record's the product key, and the Subtype column says whether the record is the current one or a superseded copy. The store's details list the current records under **Current entries**; a click on a record's name opens its row. On the AMD boards the store fills a volume of its own, `3F8E4F19-8523-407F-8ACB-C562F5A36D35`, 32 KB long; on the Intel boards it lies in the [[term:padding|padding]] after [[term:nvram|NVRAM]]. To carry the area to another dump, copy that whole volume, or that whole stretch of padding, to the same address.

ASUS and AMI have not published the layout; it was read off two ASUS dumps. The details of a record list the text in its data with its offset rather than name the fields, since what each field is has been inferred, not documented. To UEFITool the store is padding, and the Type column says so.

@see term:nvram
@see term:padding

@term sound
@name Sound
@short A sound the firmware plays, kept as an ordinary WAV file.

Some boards play a sound when they start; ASUS boards play one on POST. The firmware keeps it as a WAV file — on the dumps at hand, as the whole body of a Freeform file, where the file's sections would be. To UEFITool those bytes are no sections and are [[term:non-uefi-data|non-UEFI data]]; the [[topic:tool-uefi|UEFI tool]] reads them the same way and shows the sound as a row inside that data, named by its sample rate and channels, for example `WAV, 44100 Hz, stereo`.

A sound is recognised by its RIFF header and taken only when its chunks read through to the format and the data. The details give the encoding, the sample rate, the bits per sample, the channels and the duration, and a player under them plays the sound. **Save … as…** offers a `.wav` file, which any player opens.

To UEFITool a sound row is padding, and the Type column says so.

@see term:non-uefi-data
@see term:picture

@term hp-signature-block
@name HP signature block
@short A block in which HP records which parts of the image it signed, with the signature and the BIOS version.

HP boards keep such a block on a 4 KiB boundary in [[term:padding|padding]], right before what it signs: one before the main volume and, on the newer boards, a second before the boot block. It names two ranges of the flash by address, carries an RSA signature — RSA-3072 on the newer boards, RSA-2048 on the older — and a short record of the BIOS version, such as `V77`, and its date. The [[topic:tool-uefi|UEFI tool]] shows the block as a row of its own named after that version, and marks the two ranges as protected, as it marks the ranges of [[term:boot-guard|Boot Guard]] and of the vendors' hash tables: an edit inside them breaks what the firmware checks.

HP has not published the layout; it was read off four HP dumps, Intel and AMD, and only part of it is certain. The block before the main volume holds a SHA-384 of its second range: the tool computes it and reports the result under **Signed ranges** in the block's details. What the digest in the other block covers is not known, a block of the older version holds no digest of its ranges, and the signature cannot be verified at all, because HP's public key is not in the block. Those ranges are marked and reported as not checked, which says nothing against the image.

To UEFITool the block is padding, and the Type column says so.

@see term:boot-guard
@see term:padding

@term padding
@name Padding
@short Space between structures that has not been written.

Erased padding is a dump's filler — usually `FF`. The tree hides it unless you ask for it, because a large dump contains a great deal of it and such a row carries no information.

Padding that **holds data** is always listed: something is there, whether or not the parser knows what.

Where the data turns out to be a picture — a JPEG boot logo, for example — it is given a row of its own; see [[term:picture|Picture]]. To UEFITool such a row is still padding.

@see term:free-space

@term picture
@name Picture
@short A logo, an icon or a splash screen the firmware keeps as an ordinary image file: JPEG, PNG, GIF or BMP.

Most of a firmware's pictures are the body of a raw [[term:section|section]]: the boot logo, the vendor's splash, the icons of the setup screen, often inside a compressed volume. Some vendors keep the boot logo outside every volume, in [[term:padding|padding]]. The [[topic:tool-uefi|UEFI tool]] recognises all four formats in both places and shows each picture as a row of its own, named by its format and size in pixels, for example `BMP 300×300` or `JPEG 800×480`.

Some firmware keeps several pictures one after another in a single raw section — a set of splash screens, a set of icons. Such a body is read the way UEFITool reads it, as a raw area, and each picture becomes a row of the section.

A picture is recognised by its opening bytes and taken only when its structure reads through to the end: a JPEG's segments to the end marker, a PNG's chunks to `IEND`, a GIF's blocks to the trailer, a BMP's header with the size it declares. This check also gives its length, since none of the four states its length in one place.

The details give the format — with `JFIF` or `Exif`, the GIF version or the BMP's bits per pixel — and the size in pixels, and draw the picture underneath. A GIF of more than one image is an animation: the details give its number of **Frames**, and the preview plays it. **Save … as…** offers a file with the format's own extension, which any image viewer opens.

! A BMP whose header declares more bytes than its section holds is shown as far as the section goes, and the details report the declared size as a problem: the rows past the end are missing from the image. One such logo was found in a Dell dump.

To UEFITool a picture row is padding, and the Type column says so.

@see term:section
@see term:padding

@term flash-device-map
@name Insyde flash device map
@short The table in an Insyde firmware that states where each part of the BIOS image lies.

Insyde H2O firmware carries a table with the signature `HFDM`, frequently in two copies. It lists the parts of the image: the firmware volumes, the variable store, the EC firmware, the BIOS version table, the passwords and others. Each entry gives a region type, an address and a size; for some regions the firmware also verifies a hash at boot.

Several of these regions lie outside every firmware volume and have no signature of their own, so only the map identifies them. UEFITool shows them as padding. ByteRipper reads the map and names each such region by its type — **EC Firmware**, **BIOS Version Data Table**, **Lenovo User Password** — while the Type column still reads Padding. The regions are rows inside the padding that holds them: the padding keeps its place and its range in the tree, and bytes the map names nothing for are padding rows between the regions. A region of the type **Variable Defaults** is parsed further: it contains the variable stores holding the firmware's default settings.

The detail list of the map, and of each of its entries, contains the table **Regions of the flash device map**: for each entry the region type, the address at which the firmware accesses the region, where the region starts in the dump, its size, and the element of the tree that occupies exactly that range. The table also covers regions inside a firmware volume or the variable store, which the tree does not show as rows of their own. Where the dump's addresses cannot be determined, only the address in the processor's address space is given. A start that is shown is a link: a click on it outlines that region in the dump.

An empty region is erased and contains nothing. Whether that means, for example, that no password is set depends on the vendor and is not documented.

The type names are those of UEFITool. A type it does not know is shown as its GUID.

The map states addresses in the processor's address space. ByteRipper converts them into dump addresses from the end of the BIOS region. On AMD boards the dump ends in no Volume Top File; there ByteRipper takes the conversion from the map's own entry, the one of the type Flash Device Map, since the map's position in the dump is known. Where neither is possible, the regions remain padding.

@see term:bvdt
@see term:ec-firmware
@see term:vss
@see term:padding

@term bvdt
@name BIOS Version Data Table
@short Insyde's record of the BIOS version, the product the firmware was built for, and the Insyde kernel it is based on.

Insyde firmware keeps a small table that begins with the signature `$BVDT$`. The [[term:flash-device-map|flash device map]] names its region **BIOS Version Data Table**, and the details list what the table states in the table **Entries**, as for a DMI area. The name of each entry is a link: a click on it outlines in the dump the bytes the value is read from.

- **BIOS version** — the version in the vendor's numbering, for example `J2CN57WW` on a Lenovo board.
- **Product name** — the model or the board, for example `Legion 570 Series Intel`.
- **Kernel version** — the version of the InsydeH2O kernel the firmware is built on, for example `05.43.44`.
- **Release date** — the date in the table's `$RDATE` record.
- **Compiler** — the version of Microsoft's compiler the firmware was built with, from the `$_MSC_VER=` record, and the Visual Studio it belongs to.
- **ESRT firmware class** — the GUID by which the operating system identifies the board's system firmware in the EFI System Resource Table. Windows shows it as the hardware ID `UEFI\RES_{…}` of the "System Firmware" device and matches BIOS update packages against it, so two dumps with different GUIDs are firmware for different boards.
- **ESRT version** — the firmware version stored beside that GUID. Its lowest byte equals the build number in the BIOS version on most of the dumps examined.

The `$BME$` record lists ranges of the BIOS region; the table **Ranges listed in $BME$** places them in the dump and names what lies exactly there. On the dumps examined they are the table's own region, the microcode volume and, on two boards, the EC firmware region. The start of a range that lies in the dump is a link: a click on it outlines that range in the dump. What the firmware or its flash utility does with these ranges is not documented.

The table is the quickest way to establish which firmware a dump contains, and whether two dumps contain the same version.

! No specification of the table has been published. Its layout is derived from dumps, and the meaning of the date is an inference: on every dump examined it agrees with the BIOS version. The meaning of the ESRT version and of the `$BME$` ranges is likewise inferred; the `$QUIRK` record is not interpreted.

@see term:flash-device-map

@term ec-firmware
@name EC firmware inside a BIOS image
@short The EC controller's code, often located in the BIOS region with nothing to identify it.

Since Skylake a board may have a proper [[term:ec-region|EC region]] that the descriptor declares. Before that — and on many boards since — the EC firmware is simply a block inside the BIOS region, which the parser shows as [[term:padding|padding]], usually the first one. On Insyde firmware the [[term:flash-device-map|flash device map]] names that block, and the tree shows it as **EC Firmware**.

What usually gives it away:

- **Size.** 128 KB (131 072 bytes) and 192 KB (196 608 bytes) are the common ones.
- **ITE controllers** carry, at offset `0x40` or `0x80` from the start of the image, a signature block of six `A5` bytes followed by an identification string.
- **ENE controllers** carry no common signature. Some images hold the string `ENE` in the first bytes; ByteRipper recognises the 8051 images of the 904x, 905x and 9800 series by their code and shows the build date.
- **Microchip (MEC)** images begin with the header `PHCM`. The header is Microchip's format, but it does not identify the chip: on one Lenovo AMD board both controllers are ITE's, and one of the images there still begins with `PHCM`. On a board with an EC region they are located in that region; according to the same community source, older boards more often keep them inside the BIOS region's first volume.

Where an EC image begins — at the start of a padding block, of the map's **EC Firmware** region or of the descriptor's EC region — ByteRipper names the row after it and gives the image's size: an ITE image by the identification it carries after its signature block, for example **EC Firmware (ITE8380-EC-V1.43, 256 KB)** or **EC firmware (ITE8226-EC-V0.00, 172 KB)**, and an image with a `PHCM` header, which names neither chip nor version, as **PHCM image**; the details give the header's format, and the vendor is left unnamed. When a region of the [[term:flash-device-map|flash device map]] holds one image, the size is the one the map's entry gives, erased tail included: the entry is the firmware's own statement of the slot. Elsewhere, and in a region holding several images, whose entry gives the size of the whole region and not of any one image, an image runs to its last written byte. A block can hold several images, each on a 4 KiB boundary — the firmware of a second controller, or a second copy. Each then becomes a row of its own, named after its image and its size, for example **ITE8380-EC-V0.00, 192 KB**, while the block itself names none of them — **EC Firmware**, **EC region** or **EC firmware** — and the space between the images remains padding. An image that repeats an earlier one byte for byte is marked **(copy)**; whether the controller uses it as a backup is not documented.

An ITE image does not have to open a padding block. On AMD boards the first padding block holds both the data of the [[term:psp|PSP]] and the EC firmware, and the EC firmware may lie after that data or before it. The block stays as the structures around it define it and keeps its name; the image becomes a row inside it, between rows of padding for the bytes before and after it, for example **EC firmware (ITE8380-EC-V0.00, 108 KB)**. Its size runs to its last written byte, but no further than the first PSP directory that follows it: on boards where the EC firmware comes first, the PSP's data, AMD microcode included, is not part of the image. Where the [[term:flash-device-map|flash device map]] names the region, the row covers the region within the bounds the map gives. A `PHCM` header is too short to be recognised away from the start of a block, so an image with that header is found only where a block or a region begins.

No known header states how long an image is. ByteRipper takes an image to extend to its last written byte before the next one, and a copy to be as long as the image it repeats; the size in a name is that length, rounded up to 4 KB. The detail list of an image row gives the vendor, the identification, the written length and, for a copy, the address of the original.

An ITE image with an NDS32 core whose bytes ByteRipper can read is shown with its parts as rows under it: **Vector table**, the jumps the controller takes on reset and on each interrupt; **Signature and version**; **Code and constants**; **Initial values of variables**, which the start-up code copies into the controller's RAM; **Free space**, the erased bytes after the image; and, in a dump read from the controller's chip, **EC run-time data**, where the controller stores what it writes while it runs. Where the start-up code cannot be read, the image is taken to end at its last written byte, and the initial values are not shown separately.

! The identification is text that the firmware's developer wrote into the image. It names the controller the firmware was built for and does not necessarily match the model of the controller actually fitted to the board: one firmware may serve several compatible controllers, and the version in the string is not always maintained — several dumps carry `V0.00`. The fitted controller is identified by the marking on its package.

! These are signs, not proof, and they come from one community source rather than from any datasheet. A block with no marker at all is common. The way to settle it is the way this app is built for: compare against a known-good dump of the same board.

@see term:ec-region
@see topic:recipe-donor

@term serial-data
@name Serial numbers, MAC and licence data
@short Board-specific data that has to be preserved in a repair — and where it is stored.

A clean image from the vendor does not carry this board's serial number, its MAC address or its Windows licence. Moving them over from the old dump is often the main part of the work, and there is no universal tool for it: it comes down to comparing two images, which is what this app is for.

Where to look:

- **[[term:nvram|NVRAM]]** — most settings, and many serials.
- **[[term:padding|Padding]] between structures.** On most Intel-based ASUS laptops the serial, the Windows key and a few settings are stored in the *second* non-empty padding block of the BIOS region.
- **`SMBiosFlashData`** — an ASUS structure, GUID `FD44820B-F1AB-41C0-AE4E-0C55556EB9BD`, holding serial information and the MAC address.
- **[[term:gbe-region|GbE region]]** — the MAC address on boards with an Intel network controller. Not every vendor puts it there.
- **[[term:slic|SLIC / MSDM]]** — the OEM Windows licence.

@see topic:recipe-board-data
@see topic:recipe-donor

@term nvram
@name NVRAM
@short Where the firmware keeps its settings between boots: setup options, boot order, Secure Boot keys.

NVRAM is stored in its own area of the BIOS region, in a format that depends on the firmware vendor. ByteRipper reads the common ones — [[term:vss|VSS/VSS2]], AMI's [[term:nvar|NVAR]], Dell's [[term:dvar|DVAR]], FTW, EVSA, FDC and a few vendor-specific stores — and lists the variables in them.

Two properties of NVRAM are worth noting: the firmware rebuilds most of what it needs when the store is absent, and the store is written on every change rather than only on a firmware update.

For every store, the detail list states how full it is. **In use** and **Free space** give the bytes written and the bytes still erased. The entries are counted in three groups: **Current entries** hold a variable's value now; **Superseded entries** were replaced by a later entry of the same variable — the same name and GUID; **Deleted entries** belong to variables the store no longer holds.

The firmware does not overwrite a variable in place: it appends a new entry and marks the previous one. When the free space is exhausted, it reclaims the store — copies the current entries and erases the rest. A store that is nearly full and consists mostly of superseded entries is therefore close to such a reclaim. If the reclaim is interrupted, for example by a power loss on a board whose firmware does not guard against it, the store may be left damaged.

Until that reclaim the store still holds a variable's earlier values. The detail list of a VSS, NVAR or DVAR entry shows them under **Variable history**: every copy of the same variable — the same name and GUID — in this store, oldest first, with its address, whether it is current, superseded or the copy the variable was deleted as, the size of its value, and what it changed against the copy before it: the new size, and the offsets within the value of the bytes that differ. The entry in focus is marked ▸, and a click on a copy's address shows it. The tree lists one row per variable unless superseded entries are asked for ([[topic:tool-uefi|UEFI Structure]]). A superseded entry, which the tree calls Invalid as UEFITool does, names its variable in the row **Variable**. A variable written on every boot keeps hundreds of copies; the table lists the latest 40. What a changed byte means is not stated here: the store keeps values, not their meaning.

Stores of default values, such as Insyde's **Variable Defaults**, are written once and are normally full; this is not a defect.

@see term:vss
@see topic:recipe-board-data

@term nvar
@name NVAR store
@short The NVRAM format of AMI Aptio firmware. A variable is a chain of entries, and only the last entry of the chain holds its current value.

An NVAR store has no header. It occupies the body of an FFS file or of a raw section and consists of contiguous entries, each beginning with the signature `NVAR`. The entries are followed by free space; the last bytes of the store are a table of GUIDs, which entries reference by index.

The firmware does not overwrite a variable in place. To change a value, it either clears the **Valid** bit of the existing entry and writes a new one, or extends a chain: the first entry retains the name and the GUID, and its **Next entry** field points to a later entry that contains only the new value. A single variable can therefore occupy several rows, each of one of the following kinds:

- **Full** — the complete variable in a single entry.
- **Link** — an entry that is followed by another in its chain. Its value is obsolete.
- **Data** — the last entry of a chain, which holds the current value. ByteRipper names it after the chain.
- **Invalid** — a superseded entry. It remains in the store until the firmware reclaims the space.
- **Invalid link** — a data entry whose chain cannot be traced back to a valid entry.

When a variable is compared between two dumps, the entry to compare is its **Data** or **Full** entry, not the first entry that carries the name.

AMI stores its default values in the same format: the `StdDefaults` file and the PEI and BB defaults files. They contain the values the firmware restores when its settings are reset, not the settings currently in effect.

An entry with an extended header may carry a checksum. ByteRipper verifies it and marks the entry when the checksum does not match.

How full a store is, and how many of its entries are superseded, is explained under [[term:nvram|NVRAM]].

@see term:nvram
@see term:vss

@term dvar
@name DVAR store
@short Dell's NVRAM format: variables named by a number within a namespace.

Dell firmware keeps its own settings in a store that begins with the signature `DVAR`, beside or instead of a [[term:vss|VSS]] store. Every field after the signature is stored as its complement, so a value is written by clearing bits, the way a flash chip is programmed.

A DVAR variable has no name of its own. It is a number, the **Name ID**, within a namespace identified by a GUID. An entry that declares a namespace carries the GUID and the number the store files it under, the **Namespace ID**; every other entry refers to its namespace by that number. Where no Setup page names a variable, ByteRipper names its row by the Name ID, for example `0x40`; the namespace is in the detail list. After an equals sign the row gives the variable's value, read as a little-endian number: `SecureBoot = Not ticked (0x0)` where Setup says what the value means, `0x40 = 0x1` where it does not. A value longer than eight bytes is given by its size instead: `0x2 (16 bytes)`.

Each entry has a state: Storing, Stored, Deleting or Deleted. Only a stored entry holds a variable's current value; the others are earlier values or variables that were deleted, and the tree calls them Invalid, as UEFITool does. An entry that declares a namespace is shown as valid whatever its state, because the declaration remains in force; the value it carries is superseded like any other. On one of the dumps examined, two stores follow each other.

What a Name ID stands for is not published, but the firmware's own Setup pages say it. Dell's Setup driver ties each question whose value it keeps in DVAR to the namespace and the Name ID, and ByteRipper reads those pages from the dump. The row is then called by the question's keyword, such as `AllowBiosDowngrade` — the name Dell's configuration tools use for the option. Its detail list gives the option as the page words it (**Setup option**), the page (**Setup page**), what the stored value means there (**Value in Setup**: ticked or not, or the item chosen from a list) and the page's help text (**Setup help**). The pages are in a compressed volume, so the names appear a few seconds after the dump opens. Variables no page asks about — counters, time stamps, logs — keep the namespace and the number. A dump whose compressed volumes do not decode has no names either. The texts are the firmware's English as compiled; a line the firmware fills in while it runs reads as the placeholder the driver carries.

How full a store is, and the earlier values of a variable, are explained under [[term:nvram|NVRAM]].

@see term:nvram
@see term:vss

@term vss
@name VSS / VSS2 store
@short The most common NVRAM format: a store of named variables.

Each entry is a variable with a name (`BootOrder`, `PK`, `Setup`), a vendor GUID and a value. ByteRipper names the entry by its variable name rather than by its GUID, because many variables share one vendor GUID.

After an equals sign the row gives the variable's value, read as its type: `BootOrder = 0003, 2001`, `Lang = "eng"`, `Timeout = 5`, `Boot0001 = Windows Boot Manager`, `ConOut = PciRoot(0x0)/Pci(0x2,0x0)`. A number is given in decimal, and in hexadecimal as well where the two differ: `300 (0x12C)`. Text is given in quotes. A value of up to eight bytes that reads as none of these is given as its bytes, `WRDD = 00 50 41`; a longer one by its size, `Setup (1686 bytes)`. A value too long for the row is cut off with an ellipsis. A row called Invalid gives no value.

The header of a VSS entry does not state the type of its value, so the type is decided as follows:

- The UEFI specification defines a number of variables by name and GUID, and those are read as it defines them. `BootOrder` and `DriverOrder` are lists of boot entry numbers; `Boot####` is a boot entry with a description, a device path and optional data; `Lang` and `PlatformLang` are ASCII text; `ConIn`, `ConOut` and `ErrOut` are device paths; `PK`, `KEK`, `db` and `dbx` are signature databases; `Timeout`, `SecureBoot` and `SetupMode` are numbers. A variable of the same name under another vendor's GUID is read the same way, and the detail list says so.
- The attribute HwErrorRecord marks a record of a hardware error.
- Every other value is read from its bytes: as a signature database or a device path where the bytes form a complete one, as text where they are printable characters, and as a number where the value is 1, 2, 4 or 8 bytes long. This reading is a guess. A value of four bytes is shown as a number even where the firmware uses it as four separate bytes, and a short value whose bytes happen to be printable is shown as a number rather than as text unless a terminating zero follows it.

The detail list gives the fields of the header, which depend on the form of the entry. Every form has **State** and **Attributes**. The standard and authenticated forms state **Name size** and **Data size**; an authenticated variable adds **Monotonic count**, **Timestamp** and **Public key index**, and an Apple variable a **Data CRC32**, which ByteRipper checks against the value. Intel's older form states one **Total size** instead of the two sizes. **Value** then gives the whole value: text and device paths in full, a value read as bytes up to its first 256 bytes. **Read as** states the type and what decided it. For a boot entry the list also gives its **Device path**, its attributes and the size of its **Optional data**. For a signature database the table **Signatures** lists each certificate by its subject, the name it was issued to, and counts the hashes. A platform key whose subject reads, for example, `DO NOT TRUST - AMI Test PK` shows that the board was shipped with the firmware vendor's test key instead of its manufacturer's own.

What the fields of a large structure such as `Setup` mean is not stated: the firmware's Setup pages define it, and ByteRipper does not read them for VSS variables.

Related stores you may see in the same area: **FTW** (a fault-tolerant write record, the journal that protects a variable update against a power loss), **EVSA**, **FDC**, **CMDB** and vendor flash maps. They are different vendors' solutions to the same problem.

Insyde firmware also keeps its default values as VSS stores, but outside every firmware volume: a run of stores in the range that its flash device map declares as **Variable Defaults**. ByteRipper locates them through that map. They contain the values the firmware restores when its settings are reset, not the settings currently in effect.

How full a store is, and how many of its entries are superseded, is explained under [[term:nvram|NVRAM]].

@see term:nvram

@term dmi
@name DMI (Desktop Management Interface)
@short The standard set of facts a machine reports about itself — serial number, UUID, model — and the part of the image they are written into.

DMI is a DMTF standard, and in practice "DMI" and "SMBIOS" name the same thing: the tables the firmware publishes so that an operating system can say what machine it is running on. `dmidecode` on Linux reads exactly these.

A board's own identity is held there: the system and baseboard serial numbers, the machine UUID, the asset tag, the model name. All of it is written at the factory rather than computed. A board with those fields blank loses warranty lookup, licence activation and management tooling.

Lost fields are not always lost for good. Some vendors — HP and Acer among them — ship service utilities that write the identity again, taking the serial number and the rest off the sticker on the case or on the board. Where no such utility exists, carrying the fields over from the old dump is what is left.

Where the fields are located inside the image is not standardised. Each vendor puts them where it likes and the layout moves between generations, so carrying them over is in general a job of comparing two images.

Seven layouts are the exceptions the app reads. Lenovo InsydeH2O firmware keeps these fields in an encoded store of its own, the [[term:lenv|LENV]] blocks ([[topic:lenovo-dmi|Lenovo DMI]]). ASUS laptops on AMI firmware keep them in a [[term:gpnv|GPNV]] store. Acer keeps them in an 8 KiB block in the [[term:padding|padding]] of the BIOS region, the [[term:acer-dmi|Acer DMI]] area. HP keeps them in NVRAM variables of the main [[term:vss|VSS2]] store, [[term:hp-dmi|HP DMI]]. Apple keeps them in the SysF store of the NVRAM, [[term:apple-dmi|Apple DMI]]. Panasonic keeps them in an area with a directory of records in the padding of the BIOS region, [[term:panasonic-dmi|Panasonic DMI]]. InsydeH2O firmware of other vendors — Huawei, Acer, Schenker among them — keeps them as records written over its SMBIOS tables, the `$DMI` store, [[term:insyde-dmi|Insyde DMI]]. Each layout was read off the dumps of machines that use it; none of them has been published.

**Tools ▸ UEFI Structure** shows that store as one row of the tree, **Lenovo DMI**, wherever in the image it lies: in place of the three regions the Insyde flash device map declares as "Unknown", or inside padding where there is no map. Its detail names the block the firmware reads and lists that block's entries decoded, the serial number and the UUID among them; a click on an entry opens its row. Under the row are the change log and both blocks, each entry with its value beside its name.

@see term:serial-data
@see term:lenv
@see term:gpnv
@see term:acer-dmi
@see term:hp-dmi
@see term:apple-dmi
@see term:panasonic-dmi
@see term:insyde-dmi
@see topic:recipe-board-data

@term acer-dmi
@name Acer DMI
@short The block in which Acer's firmware keeps what the factory wrote of the machine: the system serial, the motherboard serial, the UUID, the model — in the padding of the BIOS region.

Acer's firmware keeps the machine's identity in an 8 KiB block in the [[term:padding|padding]] of the BIOS region: the system serial number, the motherboard serial, the machine UUID, the model and the product name. There is no fixed address: the block is not in the PDR, it is declared nowhere, and on the laptops at hand it is located at a different address for each model.

The [[topic:tool-uefi|UEFI tool]] finds it by its content: the signature `06 FF FF FF 41 63 65 72` at a fixed offset into the block — the constant `06`, three erased bytes, `Acer` — and the shape of the block: a 22-character serial beginning `N`, a 22-character motherboard serial beginning `NB`, and erased bytes in the rest of the block. Where all of this holds, the tree shows the block as a row, **Acer DMI**, the serial beside the name, and under it a row for each field the block holds, its value beside its name; a click on a field's row outlines its bytes in the dump; where the block is wiped there is nothing left to find, and the row is not shown.

The details list the identity fields under **Entries**, as the block holds them, each a link to its row: the system serial, the motherboard serial, the UUID, the model, and where written the asset tag, the product name and the manufacturing code. Above the table, what the integrity checks found in them: a serial or a motherboard serial that no longer holds the factory pattern — the factory system serials read `00` at offset 7 and `3400` at the end, the factory motherboard serials `1100` at offset 5 —, a UUID that is not a version 1 one or whose variant bit is not set. The block also holds a copy of the last six bytes of the UUID; where the copy no longer reads as the UUID, it is out of date — the UUID was written after the copy. The block holds no checksums at all, so a change leaves no broken checksum to point at it; what the checks report is all the image says of the change.

Acer has not published the layout; it was read off the dumps of the laptops at hand. It is a method of Acer's firmware, not of DMI: other vendors put the same fields elsewhere, and what the app reads of them is named under [[term:dmi|DMI]]. To carry the area to another dump, copy the whole block to the same address.

@see term:dmi
@see term:padding

@term panasonic-dmi
@name Panasonic DMI
@short The area in which the firmware of a Panasonic Toughbook or Let's note keeps what the factory wrote of the machine — the asset tag, a serial number, the Windows product key — in the padding of the BIOS region.

The firmware of a Panasonic Toughbook keeps the machine's identity in an area of its own in the [[term:padding|padding]] of the BIOS region. To UEFITool and to every other UEFI parser it is non-empty padding: the area is declared nowhere, and nothing in the UEFI structure points at it.

The area begins with a header: `MEI_` and the model, for example `MEI_FZ55-2` (MEI stands for Matsushita Electric Industrial), a model code such as `FZ55FZ-52M4`, and a second signature, `MEI___CF`. At `+0x80` a directory follows: its length in 8-byte units, its checksum, and then for each record its ID and its address. The address is given as the CPU sees the flash — on a 32 MB chip the file offset plus `0xFE000000`, on an 8 MB chip plus `0xFF800000`. Each record starts with its length, header included, and a checksum byte: a 16-bit length in some records, a 32-bit length followed by the checksum and three bytes of unknown meaning in the others. The records follow one another at the addresses the directory gives, back to back or with a gap.

Every part of the area is protected by the same 8-bit checksum: the first `0x80` bytes of the header, the directory, and each record sum to zero modulo 256. A serial number or a key changed in a hex editor without correcting the checksum byte of its record therefore leaves the record failing its check, and the firmware may reject it.

The [[topic:tool-uefi|UEFI tool]] finds the area by its content: `MEI_` on a 4 KB boundary, and a directory whose records lie where it says, each ending no later than the next one begins. A failing checksum does not hide the area. Where it is found, the tree shows it as a row, **Panasonic DMI**, with the model and the serial number beside the name; under it the model, the model code and a row per record, and under a record whose content is known a row for its value. The details state the directory's checksum and any part whose sum fails, list the values under **Entries** and the records under **Directory**, each with its ID, address, length, checksum and, where known, what it holds; a click on a row in either table opens that row in the tree. A record's own details give its checksum and, where it fails, the byte that would make it hold.

Three records are understood: `0x02` holds the asset tag, `0x03` a serial number — whether it is the board's or the machine's is not known — and `0x16` the Windows product key, on the models that have one. What the other records hold is not known, and the details call them unknown. The firmware also keeps a copy of the header's first `0x80` bytes in the NVRAM variable `MiscTableBackup`.

Panasonic has not published the layout, and no public description of it was found. It was read off the dumps of four machines: Toughbook FZ-55 mk2, CF-53 mk1, FZ-G1 mk3 and Let's note CF-AX2. Other models and generations may differ. The area belongs to the particular machine: when a clean or another machine's BIOS is written to the chip, carry the area over from the old dump — the whole area, to the same address — or the serial number and the Windows licence are lost.

@see term:dmi
@see term:padding

@term insyde-dmi
@name Insyde DMI
@short The store in which InsydeH2O firmware keeps the values written over its own SMBIOS tables — the serial numbers, the UUID, the model — in the range the flash device map names SMBIOS Update.

InsydeH2O firmware builds its [[term:dmi|SMBIOS]] tables from values compiled into the BIOS and from a store of values written over them, the `$DMI` store. A DMI utility writes the machine's serial numbers, UUID and model there at the factory, and again after a board is replaced. The store lies in the [[term:padding|padding]] of the BIOS region, in the range the Insyde [[term:flash-device-map|flash device map]] names **SMBIOS Update**.

The store begins with the signature `$DMI`. Records follow back to back, each a five-byte header and a value: the SMBIOS structure type (1 the system, 2 the baseboard, 3 the chassis, 11 the OEM strings), the offset of the field within that structure, a state byte, and the record's length, header included. The value is a string without its terminating zero, or, for the UUID, its 16 bytes in SMBIOS byte order. After the last record the store is filled with `FF`. The store has no checksum.

The store is a log. Flash memory can change a bit from 1 to 0 without an erase, but not back, so a value is never overwritten in place: the DMI utility appends a new record, whose state byte stays `FF`, and clears the state byte of the record it replaces to `00`. The record in force for a field is therefore the one with `FF`; the records before it with `00` are history. The utility writes every field again each time it runs, which is why most fields are found as a pair, a replaced record and the one in force, often with the same value. On every board examined each field has exactly one record with `FF`, and it is the field's last. The app takes that record as the field's value; that the firmware does the same follows from the layout of the log, but has not been checked against the tables of a running machine. Where a field has no record marked `FF`, or more than one, the app takes its last record and the details name the field.

The [[topic:tool-uefi|UEFI tool]] finds the store by its content: `$DMI` on a 4 KB boundary, records that follow one another, and `FF` up to 4 KB past the signature. The tree shows it as a row, **Insyde DMI**, with the product name and the system serial number beside the name; under it a row per record, which gives the field and its value, for example `Board version = M1050`; where the field is not a known one, the row names the structure type and the offset instead. A record's details give its structure type, its offset in the structure, the state byte, whether the record is in force or replaced, its length and its value. The details of the store list the value in force of each field under **Entries** and every record under **Records**: its type, its offset in the structure, its state, the field and the value. A click on a row in either table opens that row in the tree.

Many boards keep the store empty: the signature, then `FF`. No value is then written over the built-in tables, and the row reads **Insyde DMI · empty**. Lenovo boards keep the identity in the [[term:lenv|LENV]] blocks instead; their empty `$DMI` store is shown as well, and **Show DMI Area** goes to the LENV store.

Insyde has not published the layout. It was read off dumps of two Huawei boards, an Acer Swift SF314-57 and a Schenker Slim15, and the vendors write different fields: the Huawei boards the serial numbers, the UUID, the SKU and an OEM string; the Schenker only the manufacturer, the product name and the UUID. When a clean BIOS or another machine's BIOS is written to the chip, carry the store over from the old dump — the whole store, to the same address — or the machine loses its serial numbers and UUID.

@see term:dmi
@see term:padding
@see term:flash-device-map

@term hp-dmi
@name HP DMI
@short The NVRAM variables in which HP's firmware keeps what the factory wrote of the machine — serial number, SKU, model, UUID, build ID, feature byte — and what HP BIOS Configuration Utility (BCU) reports and writes.

HP's firmware keeps the machine's identity not in a block of its own but in variables of the main [[term:vss|VSS2]] store of the [[term:nvram|NVRAM]]. They are what HP BIOS Configuration Utility (BCU) and the BIOS setup show for the machine:

- `HP_MUD` (GUID `20AB3EB1-3C8F-4A4C-B87E-372426066D97`, 430 bytes): the serial number, the SKU, the product family, the CT number, the product name and the UUID, each a UTF-16 text in a field of fixed length.
- `BuildId` under the same GUID: the build ID, for example `24WWROBZ602#SABD#DABD`.
- `FactoryConfig` under the same GUID: the feature byte, the string of two-character codes that ends in `.` and a two-character check, for example `…rbs4.TR`. It lists what the machine was built with, and HP's service utilities need it to be correct.
- `HP_TAGS` (GUID `FB3B9ECE-4ABA-4933-B49D-B4D67D892351`): the asset tracking number, in its first field. The rest of the variable was blank on every board examined and is not read; what it holds is unknown.

The same GUID also holds `FactoryConfigFlags`, whose meaning is unknown.

The [[topic:tool-uefi|UEFI tool]] shows the `HP_MUD` entry as the row **HP_MUD**, with the serial number beside the name, and the **DMI** badge goes to it. Under it the tree shows a row for each of its fields, its value beside its name. The details list the fields under **Entries** in the order BCU uses, then the three variables beside it; a click on one opens the field's row or the variable's entry and outlines its bytes in the dump. Where the asset tracking number is not the serial number, the detail notes it: HP writes the serial number there by default, so another value was set by the owner or came with the store from another machine.

On most of the HP boards examined, the store marks every copy of `HP_MUD`, `BuildId` and `FactoryConfig` as deleted and keeps no current one, while the copy itself is complete. UEFITool calls such an entry Invalid; ByteRipper reads it all the same, shows it as **HP_MUD** and says in the detail that the copy is marked deleted. Where the firmware of such a board takes the identity from at run time cannot be seen in the dump: whether it reads the marked copy or keeps another one outside the BIOS chip is unknown.

HP has not published the layout; it was read off the dumps of HP EliteBooks of 2023–2025, with AMD and Intel processors. A `HP_MUD` of another size is a layout that has not been examined, and the app does not read it. To give a board its identity back, HP's service utilities write these values again from the sticker on the case.

@see term:dmi
@see term:vss

@term apple-dmi
@name Apple DMI
@short The Mac's serial number, configuration code and sales order number, which Apple's firmware keeps in the SysF store of the NVRAM, and the board's own serial beside them.

Apple's firmware keeps the machine's identity in the SysF store, the `Fsys` store of the [[term:nvram|NVRAM]], not in a block of its own. Its variables are:

- `ssn`: the system serial number, 12 characters (11 on the MacBook Pro of 2010 examined), the number printed on the case, for example `C02QMDJVG940`.
- `hwc`: the configuration code, the end of the serial number — four characters, three on the 11-character one — for example `G940`. It is what lookup services use to tell the model.
- `son`: the sales order number, which on the dumps examined held the model's order number, for example `MJVE2D/`. What Apple means by it is not published, and the app shows it as the store holds it.

The board's own serial, the MLB, is no variable of this store. It is part of the names of the calibration variables beside the three: each is named by the MLB and a suffix, for example `C02542600KXG91TANMAC-1`, and the app reads the MLB from the 17 characters that at least two such names share. The MLB is what the machine's activation and the Apple lookup tools check against the serial number.

The [[topic:tool-uefi|UEFI tool]] shows the store as the row **Apple SysF store**, with the serial number beside the name, and the **DMI** badge goes to it. The details list the four values under **Entries**, each a link to the variable it is read from — `ssn`, `hwc`, `son`, and for the MLB the first calibration variable named by it — and the rows of `ssn`, `hwc` and `son` give their value beside the name. Above the table, the details say what a technician should know before trusting the values: the configuration code is not the end of the serial number, as it is on a Mac's own, which is what a placeholder serial such as `123456789012` looks like; the serial and the board's serial do not begin alike, since both start with the code of the factory; or the store marks the serial invalid and keeps no current copy.

On the MacBook Pro of 2010 and 2011 examined, the store holds the serial number, the code and the order number (`MC371D/A`) but no calibration variables, so the detail shows no MLB there.

Apple has not published the layout; it was read off four Mac dumps — a MacBook Air, a MacBook Pro 13 and two MacBook Pro 15 — and no more than that is claimed. A store that is not a `Fsys` one, such as the Diag store, is not read.

@see term:dmi
@see term:nvram

@term lenv
@name LENV block
@short One of the two copies of Lenovo's identity store: the serial number, UUID, machine type and model and the Windows key, encoded.

Lenovo InsydeH2O firmware keeps a machine's [[term:dmi|DMI]] data in two blocks of 4 KiB with the signature `LENV`. Each begins with a 16-byte header that is not encoded: the signature, the **generation**, the number of entries, an access flag, an **XOR key** and a **checksum**. Every byte after the header is XORed with the key, so the serial number cannot be found in the dump by searching for it.

The entries follow the header back to back. Each is filed under a namespace of 14 bytes and a type of 2 bytes, and carries a size, flags and the value. The SMBIOS fields share one namespace.

The checksum is the sum of the bytes after the header as stored, that is encoded, kept to 16 bits. The firmware reads the block with the higher generation and ignores a block with generation 0. Both blocks with generation 0 and nothing written after the header mean the store has been wiped.

A value cannot change its length in place: the firmware builds the SMBIOS tables from these entries partly at fixed offsets.

@see term:ldbg
@see topic:lenovo-dmi

@term ldbg
@name LDBG change log
@short Lenovo's record of every write to the LENV identity store: when, what, and how many bytes.

The 8 KiB area with the signature `LDBG` precedes the two [[term:lenv|LENV]] blocks. Its header holds the **write offset**, where the firmware appends the next record; the records themselves are XORed with the same key as the blocks.

A record is 32 bytes: a date and time taken from the real-time clock, the operation (set, protect or unprotect), the entry it concerns and the number of bytes written. The log holds no values. It shows when the serial number or the Windows key was last written, which tells a factory entry from a later one. A write offset of `FFFFFFFF` means the log has been erased.

@see term:lenv
@see topic:lenovo-dmi

@term slic
@name SLIC / MSDM
@short Windows OEM licence data stored in the firmware.

An ACPI table the firmware publishes so that a pre-installed Windows activates without a key. On older machines it is SLIC; on newer ones MSDM. It is board- and licence-specific: overwrite it with a donor's and the machine may stop activating.

@see topic:recipe-board-data

@term capsule
@name Capsule
@short An update file wrapped in a header, rather than a raw chip image.

A firmware update downloaded from a vendor is often a capsule: the image plus a header that says what it updates and how. ByteRipper reads through the wrapper and shows what is inside.

If a file opens as a capsule, remember that it is an **update**, not a dump — it may not contain every region the chip has.

@term microcode
@name Microcode update
@short A patch for the CPU itself, loaded before any firmware code runs.

Intel ships microcode updates inside the firmware image. The CPU loads the one matching its signature very early in the boot, through the [[term:fit|FIT]].

Each update carries its CPU signature, a revision number and a date in its header, which is how ByteRipper names them.

AMD keeps microcode in the firmware image as well, with no FIT to point at it: on the AMD boards at hand each patch lies in the area whose layout only the PSP's directories describe, which reads as [[term:padding|padding]]. The tool reads those directories ([[term:amd-psp|AMD PSP directories]]): every patch they list is a `MICROCODE_PATCH` row, on Zen 4 and later with a header of 0x100 bytes of its own in front of the patch. An AMD patch's header has no signature, so the tool recognises it as UEFITool does — by every field holding a value AMD writes: a date, a loader version, AMD's vendor ID or none — and shows it as a row inside the padding, named by its CPUID and revision, for example `AMD microcode A50F00, revision A50000F`. The header does not state the patch's length; it follows from the processor family, and a patch of a family the tool does not know is not recognised.

@see term:fit
@see term:amd-psp
@see topic:recipe-microcode

@term fit
@name FIT (Firmware Interface Table)
@short A table of components the CPU must load before executing BIOS code.

The FIT is found through a pointer at a fixed address near the top of the flash. Its entries point — by absolute address — at [[term:microcode|microcode updates]], ACMs, Boot Guard manifests and policy records.

Because the addresses are absolute, nothing a FIT points at may move. A FIT entry pointing into erased flash is a board that does not post at all.

The structures a FIT points at are usually kept inside a volume, but some vendors place them outside every volume — in padding, or in the body of a [[term:pad-file|pad file]]. The [[topic:tool-uefi|UEFI tool]] shows such structures as rows inside the padding that holds them: FIT, Startup ACM, Boot Guard Key Manifest and Boot Guard Boot Policy. The padding keeps its place and its range in the tree, and the bytes between the structures are padding rows beside them. A row starts at the address the FIT gives and is as long as the structure's own header says. The details list the header's version and SVN, and for the ACM its date as well. To UEFITool such a row is still padding, and the Type column shows it as such. In a [[term:top-swap|Top Swap]] copy the same structures are found at the same places.

This requires the image to end with its Volume Top File. A dump with bytes appended after the end of the image keeps the padding as it is.

@see topic:tool-fit
@see topic:recipe-microcode

@term reset-vector
@name Reset vector
@short The address an x86 processor starts executing from: the very top of the address space, `0xFFFFFFF0`.

The top of the address map is wired to the firmware chip, so the first instruction the CPU ever runs comes out of the flash — sixteen bytes from the end of the image, holding a jump into the [[term:sec-phase|Security Phase]]. The [[term:fit|FIT]] pointer is located just below it, at `0xFFFFFFC0`.

On a modern board this is no longer where the start-up begins. The [[term:me|Management Engine]] powers up first and only then releases the CPU from reset; the [[term:microcode|microcode]] the FIT names is applied before the reset vector runs; and on a [[term:boot-guard|Boot Guard]] platform an [[term:acm|ACM]] has already run and verified the code the reset vector is part of. The reset vector is early, not first.

@see term:fit
@see term:sec-phase

@term sec-phase
@name SEC (Security Phase)
@short The first UEFI phase: a machine with no working memory yet.

At SEC the system is entirely unconfigured — the CPU is still in 16-bit mode and DRAM is not up. The phase's only task is to prepare for the next one: switch to 32-bit, set up temporary memory (usually by using the CPU cache as RAM), map the flash into the address space, verify [[term:pei-phase|PEI]] and hand over.

@see term:reset-vector
@see term:ibb

@term pei-phase
@name PEI (Pre-EFI Initialization)
@short The phase that brings memory up, one module at a time.

PEI modules — PEIMs — run in dependency order: CPU cache and frequency, the memory controller, the I/O hub, and finally DRAM itself. PEI ends by checking the boot mode: a resume from S3 goes to the boot script instead, and everything else hands control to [[term:dxe-phase|DXE]].

Each PEIM is an [[term:ffs-file|FFS file]] of its own type, which is why the panel's Type column is worth reading when you are trying to tell early code from late.

@see term:sec-phase
@see term:ibb

@term dxe-phase
@name DXE / BDS
@short The phase where the real drivers run, and the one that selects what to boot.

Most of a firmware image by size is DXE drivers: storage, network, graphics, the setup screens, the vendor's own additions. They are discovered in the [[term:volume|volumes]], checked for whether their conditions are met, and run until none are left. Then the Boot Device Select (BDS) driver decides what to boot and starts it.

DXE is the part [[term:boot-guard|Boot Guard]] does not verify directly — see [[term:ibb|IBB / OBB]] — which is why an edit here can work on a board where an edit to the boot block never will.

@see term:volume
@see term:ibb

@term boot-guard
@name Boot Guard
@short A hardware-rooted check that the early firmware is the one the board vendor signed.

With Boot Guard it is the silicon, not the firmware, that decides whether the firmware may run. What it does when a check fails is fixed in the chipset's [[term:otp|fuses]] at the end of manufacturing, and nothing written to the flash can change it.

How a Boot Guard board starts:

1. The [[term:me|Management Engine]] boots from its own on-die ROM, verifies its own firmware, and only then releases the main CPU from reset.
2. The CPU finds the [[term:fit|FIT]] and applies the [[term:microcode|microcode]] the table names.
3. The CPU loads the Startup [[term:acm|ACM]] the FIT names and runs it out of cache. The microcode verifies the ACM against a key Intel fused into the processor, so the chain starts with something the silicon already trusts.
4. The ACM reads the vendor's key hash and the [[term:boot-guard-profile|profile]] out of the chipset's fuses.
5. The ACM verifies the [[term:key-manifest|Key Manifest]] in the image against that fused hash. This is the link that ties *this* flash to *this* chipset.
6. The Key Manifest authenticates the key that signs the [[term:boot-policy|Boot Policy]]; the Boot Policy names the ranges of the [[term:ibb|IBB]] and their hashes; the ACM verifies them.
7. Only then does the [[term:reset-vector|reset vector]] run, inside code that has already been checked.

The image declares which ranges are covered. The [[topic:tool-uefi|UEFI tool]] counts those **protected ranges** in its summary line.

! Bytes inside a protected range cannot be changed. The signature will not match, and it cannot be recomputed without the vendor's private key. No tool fixes this; it is the point of the feature.

@see term:boot-guard-profile
@see topic:bench-safety

@term acm
@name ACM (Authenticated Code Module)
@short A small signed module the CPU runs out of its own cache, before there is any usable memory.

An ACM is signed by Intel and verified by the processor's own microcode against a key fused into the CPU. That is what lets it be the first link of a chain of trust: it is not verified by anything in the flash.

The **Startup ACM** is the one [[term:boot-guard|Boot Guard]] uses. It is named by an entry in the [[term:fit|FIT]], and it has the strictest placement rule of anything in the table — the area it runs from must hold the module and nothing else.

@see term:fit
@see term:boot-guard

@term key-manifest
@name Boot Guard Key Manifest (KM)
@short The image's half of the link between this flash and this chipset.

The Key Manifest carries the board vendor's public key, and the hash of the key that signs the [[term:boot-policy|Boot Policy]]. The Startup [[term:acm|ACM]] hashes the vendor key in it and compares the result against the value burned into the chipset's [[term:otp|fuses]].

That fused hash is all the silicon holds about the vendor — one value, set once, never rewritten. It is what makes a signed image belong to a board family rather than to firmware in general.

! Replacing the Key Manifest with one signed by a key of your own does not work: your key hashes to something else, and the fused value cannot be changed to match it. Only the manufacturer's original bytes, written back, restore it.

@see term:boot-policy
@see term:boot-guard

@term boot-policy
@name Boot Policy Manifest (BPM)
@short What exactly is protected: the ranges of the boot block, and their hashes.

The Boot Policy names the ranges that make up the [[term:ibb|Initial Boot Block]] and records a hash for each, so the [[term:acm|ACM]] can verify precisely those bytes. It is signed by a key the [[term:key-manifest|Key Manifest]] authenticates, and so the chain of trust that begins in the fuses extends to it.

The protected ranges the [[topic:tool-uefi|UEFI tool]] counts are the ones this manifest declares.

@see term:key-manifest
@see term:ibb

@term ibb
@name IBB / OBB
@short "Initial Boot Block" — the part of the firmware Boot Guard itself verifies; the rest is the OEM's problem.

The IBB is roughly the [[term:sec-phase|SEC]] and [[term:pei-phase|PEI]] code: the early firmware, up to the point where memory works. That is what the [[term:acm|ACM]] hashes and checks against the [[term:boot-policy|Boot Policy]].

Everything after it is the **OBB**, the "OEM Boot Block" — in practice the [[term:dxe-phase|DXE]] half. The IBB is expected to verify the OBB before running it, using code the board vendor writes. Whether a given vendor actually does is up to that vendor.

This is why a tool marks some ranges as protected and others not, and why the same kind of edit can be impossible in one part of an image and routine in another.

@see term:boot-guard
@see term:boot-policy

@term boot-guard-profile
@name Boot Guard profile
@short What the board does when verification fails — fused into the chipset, not stored in the image.

Three independent functions, and the names are built out of them:

- **Verified boot (V)** — the firmware is checked against the signature and refused if it does not match.
- **Measured boot (M)** — the firmware is hashed into the TPM, so something later can notice that it changed. On its own it stops nothing.
- **Enforcement** — immediate shutdown, a shutdown after a timeout, or nothing at all.

The profiles as they are usually written:

- `No_FVME` — Boot Guard disabled.
- `VE` — verified boot, shutdown after a timeout.
- `VME` — verified and measured, shutdown after a timeout.
- `VM` — verified and measured, **not enforced**: the board boots anyway.
- `FVE` — verified boot, immediate shutdown.
- `FVME` — verified and measured, immediate shutdown.

No tool can pull the *burned* value out of the silicon of a [[term:pch|chipset]] already installed on a board, ByteRipper included: it is stored in the [[term:otp|fuses]], and nothing in the image says what a particular part was fused with.

What an image can say is what it will burn into a new [[term:pch|chipset]] that has never been installed on a board. That is the case after a [[term:pch|hub]] is replaced: the profile and the vendor's key hash are configuration that Intel's image tool wrote into the [[term:me-region|ME region]], and whether they are committed the first time the board is powered is a setting beside them. ByteRipper reads both out of an image — the profile and the key hash — in its ME Analyzer, beside the [[term:boot-policy|protected ranges]] the image declares.

! A board on `VM` boots with a modified boot block. That is why a modification that worked on one machine can stop the next one from starting — the profile is a property of the board, not of the image.

@see term:boot-guard
@see term:otp

@term secure-boot
@name Secure Boot
@short Not the same as Boot Guard: the firmware checking the operating system's loader.

Secure Boot is part of the UEFI specification and is stored in [[term:nvram|NVRAM]] as a set of databases:

- **db** — the authorized image database: keys and hashes of loaders that may run.
- **dbx** — the forbidden image database, the revocation list.
- **dbt** and **dbr** — the timestamp and recovery databases.

Above them are the Key Exchange Keys (**KEK**), which are allowed to update those databases, and the Platform Key (**PK**), which owns the KEKs and represents whoever owns the board.

! Do not confuse it with [[term:boot-guard|Boot Guard]]. Secure Boot looks outward, at what the firmware is about to boot, and the user can switch it off in the setup screen. Boot Guard looks inward, at the firmware itself, and cannot be switched off at all. Taking NVRAM from a donor replaces this machine's Secure Boot keys with the donor's, which is a common reason a repaired machine stops booting an operating system that was fine before.

@see term:nvram
@see term:boot-guard

@term top-swap
@name Top Swap
@short A chipset feature that swaps in a second copy of the boot block if the first fails.

The board keeps two boot blocks and a chipset bit chooses which one the CPU sees. It is a recovery mechanism: a bad flash of one copy can be survivable.

An image may therefore legitimately contain two nearly identical boot blocks, and a comparison reports both.

ByteRipper recognises the copy by its FIT: the block directly below the top block of the BIOS region counts as the copy when it holds a FIT pointer with the same value and a FIT table at the same position. The outermost rows of the copy are marked **(Top Swap copy)**, and the detail list of the outermost rows of either block states where the other copy lies and whether the two are identical. The context menu of any row in either block offers **Go to Top Swap Copy** or **Go to Original**, which selects the same row in the other block.

The Boot Guard ranges name the top block. With Top Swap set, the chipset maps the copy at the same addresses, and the copy is checked in its place. A change to the boot block therefore has to be made in both copies; the FIT panel does so for the table it edits.

@see topic:tool-fit

@term vscc
@name VSCC table
@short The list of flash chips the descriptor supports.

"Vendor Specific Component Capabilities": for each supported chip, the commands and timings the chipset should use with it. If a board was repaired with a flash chip whose ID is not in this table, the on-board flashing path may not work — an external programmer still will.

@see term:flash-descriptor

@term non-uefi-data
@name Non-UEFI data
@short Bytes inside the image that the parser does not recognise as any known structure.

Not an error. Vendors put their own data in firmware images all the time, and an EC image or an option ROM inside a BIOS region is a format of its own.

A region that should consist of volumes and reads as non-UEFI data is, however, a corrupted region.

The same name is given to what is left of a file's body once it stops reading as [[term:section|sections]] — a section size of zero, or one larger than what is left — and to what is left of a volume once a file header declares more than the volume holds. UEFITool reads both the same way. A [[term:sound|sound]] kept where a file's sections would be is shown as a row inside such data.

@term pei
@name PEI
@short Pre-EFI Initialization: the firmware phase after SEC, in which memory is set up and PEIMs run.

PEI is a small environment: permanent memory is not there yet when it begins. The PEI Core publishes the services a [[term:peim|PEIM]] uses, dispatches the PEIMs of each firmware volume, and installs some PPIs itself. [[topic:pei-dxe]] explains the phases and the dispatch.

@see term:peim
@see term:ppi
@see topic:pei-dxe

@term peim
@name PEIM
@short PEI Module: an FFS file of type PEIM (0x06) that runs in the PEI phase.

A PEIM is a file in a firmware volume whose body is a run of [[term:section|sections]]: a dependency expression (`0x1B`), a TE or PE32 image, a Name section and often a Version. Its entry point is called with the file handle and the PEI services table. The PEIM may install PPIs and create HOBs; the PEI Core calls it when its dependency expression is true for the PPIs installed so far. A combined PEIM and DXE driver (type `0x08`) holds both kinds of image.

@see term:pei
@see term:ppi
@see term:depex
@see topic:pei-dxe

@term ppi
@name PPI
@short PEIM-to-PEIM Interface: a GUID and a table of functions, or a piece of data, that one PEIM publishes for the others.

A PPI is installed with `InstallPpi` and found with `LocatePpi`; a PEIM can subscribe to its appearance with `NotifyPpi`. Several modules may install the same GUID, and the dispatcher is satisfied by any one instance. A dependency expression therefore names the interface, not a module. In DXE the same idea is a [[term:protocol|protocol]].

@see term:peim
@see term:protocol
@see term:depex

@term depex
@name DEPEX
@short Dependency expression: the bytecode that names the PPIs or protocols a module needs before it may run.

The body is a postfix expression: `PUSH` a GUID, combine the values with `AND`, `OR` and `NOT`, finish with `END`; `TRUE` and `FALSE` are literals. A DXE expression may begin with `BEFORE`, `AFTER` or `SOR`, which say when the driver is dispatched. The section type is `0x1B` for PEI, `0x13` for DXE and `0x1C` for MM.[[edition:|| The Interfaces tab of the [[topic:code-panel|Code panel]] shows it under **Dependency expression**.]] The expression names an interface: the module that installs the GUID is not stored in the image, and several may install it. [[topic:pei-dxe]] explains how to look for an installer.

@see term:pei
@see term:dxe
@see term:ppi
@see topic:pei-dxe

@term module-installs
@name Installs
@short The PPIs or protocols a module installs, as its review read them from the code.

A module installs a [[term:ppi|PPI]] with `InstallPpi` and replaces one with `ReInstallPpi`; in DXE it installs a [[term:protocol|protocol]] with `InstallProtocolInterface` or `InstallMultipleProtocolInterfaces`. Once installed, the interface can satisfy the [[term:depex|dependency expression]] of the modules that wait for it, so this list says which modules this one lets run.

The review records each interface with the condition under which it is installed: **always**, or a case such as resume from S3 or recovery. **reinstalls** marks a replacement of an interface installed earlier; **handed over** marks a list passed to the core at start-up rather than installed by a call. When a module that should run does not, check whether the module that installs what it waits for ran, and whether that condition held.

@see term:module-locates
@see term:module-notified-of
@see term:depex

@term module-locates
@name Locates
@short The PPIs or protocols a module looks up while it runs, beyond its dependency expression.

A module asks for an interface with `LocatePpi`, or in DXE with `LocateProtocol` or `HandleProtocol`. An interface its [[term:depex|dependency expression]] already requires is installed before the module runs; one that is only looked up may be missing, and the module then decides what to do.

The review marks each lookup **required** when the module stops or fails without the interface, and **optional** when it goes on without it. A required lookup that fails is a common reason for a module to run and then do nothing visible.

@see term:module-installs
@see term:module-notified-of
@see term:depex

@term module-notified-of
@name Notified of
@short The PPIs or protocols a module asks to be told about when they appear.

A module registers a callback with `NotifyPpi`, or in DXE with `RegisterProtocolNotify` or a notify event, and the core calls it when another module installs that interface. Part of a module's work thus happens later than its start, at the moment the interface appears: memory found, the end of PEI, a console ready.

The review records each interface with the condition under which the module registers for it. If the interface is never installed, that part of the module's work never runs.

@see term:module-installs
@see term:module-locates
@see term:ppi

@term dxe
@name DXE
@short Driver Execution Environment: the phase after PEI in which DXE drivers install protocols and the boot services become available.

The DXE Core is a driver itself. The dispatcher goes through the DXE firmware volume, evaluates each driver's dependency expression against the protocols installed so far, and calls the driver when it is true. What a driver publishes is a protocol: a GUID and a table of functions, the DXE counterpart of a PPI. [[topic:pei-dxe]] has the whole chain.

@see term:dxe-driver
@see term:protocol
@see topic:pei-dxe

@term dxe-driver
@name DXE driver
@short A firmware volume file of type DRIVER (0x07) that runs in the DXE phase.

A DXE driver is a PE32 or TE image. Its dependency expression (section `0x13`) names protocols; the DXE Core calls its entry point, which receives the image handle and the system table, and the driver installs the protocols it provides. A UEFI application (type `0x09`) is not a driver: it is started on request and exits. A PEIM runs earlier, in PEI.

@see term:dxe
@see term:protocol
@see term:depex
@see topic:pei-dxe

@term protocol
@name Protocol
@short DXE's interface: a GUID and a table of functions, the DXE counterpart of a PPI.

A driver installs a protocol and another driver locates it through the boot services. Several drivers may install the same GUID; the dispatcher is satisfied by any one. A dependency expression names the protocol, not the driver that installs it. The PEI counterpart is a [[term:ppi|PPI]].

@see term:dxe
@see term:ppi
@see topic:pei-dxe
