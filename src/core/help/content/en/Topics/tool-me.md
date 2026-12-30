# ME Analyzer

> Which Intel Management Engine firmware the image holds, and which structures it is composed of.

@covers panel.me
@covers panel.me.open
@covers panel.me.clean
@covers panel.me.unlock
@covers panel.me.configuration

**Tools ▸ ME Analyzer** analyses the [[term:me-region|ME region]] of the file in its pane and reports the result on three tabs.

## Summary

A report of what the firmware is: its family and version, its [[term:sku|SKU]], its release and type, the [[term:svn|security version numbers]], whether the image is a complete firmware or an update, and the messages the analysis raised. The individual rows are described in [[topic:recipe-me-check|Reading the ME Region Report]].

The row labels are in English in every language of the interface, as they are the labels of the project the analysis is derived from. See [[topic:provenance|Where This Knowledge Comes From]].

The tab is shown as soon as the region has been read. Some values depend on databases of the project the analysis is derived from, which are downloaded while the panel is open. Until they have been downloaded and taken into account, those values read **Loading…**, and the line at the bottom of the panel says what is being downloaded. They are the **File System State** of a firmware with an EFS volume, and **Module checks** at the end of **Messages**; the **Issues** group on the **Full Info** tab shows the same row. The messages above it are final. If a database cannot be downloaded, the values shown stand.

The two copy buttons in the tab row copy the tab as text or as an image of the panel.

## Configuration

The settings held in the firmware's configuration files, laid out as Intel's Flash Image Tool lays them out for the generation. Each file is a block of its own, headed by the file's name and, after it, its path and its length in bytes. A setting is listed under the name Flash Image Tool's own panel gives it; **auto** after a name marks a setting the tool fills in itself.

An image can carry each file in two copies, and the tab shows them side by side. **FITC** is the record in the [[term:oem-config|OEM configuration]] partition, or, on CSME 11 to 14, in files 6 and 7 of the file system (`intel.cfg` and `fitc.cfg`): what the build wrote. **MFS** is the file in the ME [[term:mfs|file system]]: what the platform holds now. A region in which the engine has never run has no file system copy, and the tab then has one value column. Where the two copies disagree, the **MFS** value is drawn in bold, because it is the one in force. A disagreement is not a fault in itself: the platform may have changed the setting on its own. A dash means that copy does not carry the setting at all. Where a dump of CSME 11 to 14 has no `fitc.cfg`, the first column is headed **Intel** and holds Intel's defaults: the settings the OEM chose are then only in the **MFS** column. **encrypted** in the **MFS** column marks a file that only the PCH itself can read.

The **?** beside a setting shows what Flash Image Tool says about it, under the identifier the setting is recorded by. Where the tool places a setting only for a given value of another setting, the same popover names that condition; **assumed** after it means the condition's own value is not in the image, and the branch was told from the files the image carries. A setting the tool switches off in this image is drawn dimmed: its value is present but does not apply.

The settings are read on CSME 11 to 16 and on CSME 18. On other generations, and for an image that carries no configuration file, the tab reads **No configuration read**.

## Full Info

The structures the analysis decoded, as a tree in which every row corresponds to actual bytes of the region: the [[term:fpt|partition table]], the [[term:cpd|code partitions]] and their modules, the [[term:manifest|manifests]], the [[term:mfs|file system]] and its configuration, the [[term:oem-config|OEM configuration]] and the [[term:utok|unlock tokens]].

Selecting a row scrolls the dump to those bytes and outlines them. A file of the [[term:mfs|MFS]] or [[term:efs|EFS]] volume is not stored in one piece: its row outlines every chunk of the file wherever the volume put it, and the dump goes to the chunk the file begins with (see [[term:zone|zone]]). A file that holds no data is drawn grey, as an empty partition is. A double click on a row opens its bytes as a [[topic:fragments|fragment panel]]; a file of the volume opens as its content gathered from its chunks, under the **Assembled** badge, and Update in Parent writes it back to the same places. The detail list under the tree holds the fields of that row's header as they are recorded in the file.

## Cleaning the region

**Clear ME**, in the tab row, returns the ME region to its factory state. The region of a board that has run holds data written for one PCH; on another PCH that data is not valid. Cleaning removes that data and keeps the firmware and the OEM settings, and the engine creates its data again on the first boot. It is available for CSME 11 to 16, 18 and 19, and it can be undone in one step. Before the change, the areas that will be rewritten are listed. The button is unavailable when the region is already in its factory state or the file is read-only.

On CSME 11 to 14 the OEM settings are in the file system itself, in `fitc.cfg`. Where an update of the firmware has left an earlier `intel.cfg`, the file for this version takes its place, if ByteRipper has it. Where `fitc.cfg` is gone, on CSME 11 and 12 it is rebuilt from the ME's working files. Encrypted settings, the HDCP port among them, cannot be read there. **Clear ME** lists the settings concerned and offers to take them from another file: the vendor's BIOS, or a dump of the same board with `fitc.cfg` in its MFS. Without a file, the encrypted settings get Intel's defaults. Only the version of the ME is checked: whether the file belongs to the same board is for you to make sure. If a file can be neither replaced nor rebuilt, cleaning goes on only with a file that has it.

! Cleaning does not change the fuses of the PCH, the settings for End of Manufacturing or the flash descriptor. Check **EOM on First Boot** before programming the chip: on a new PCH, closing Manufacturing cannot be undone. Keep the original dump.

## Unlocking the flash descriptor

**Unlock FD**, beside **Clear ME**, opens the access rights to all regions in the [[term:flash-descriptor|flash descriptor]] and turns off **EOM on First Boot** in the ME configuration. With both done, the first boot on a new PCH does not close Manufacturing. It is available for a whole image of CSME 11 to 16, 18 and 19 that begins with a descriptor, and it can be undone in one step.

On an initialized region the file system holds a copy of the setting that this does not change: for a new PCH, use **Clear ME** as well.

! An open descriptor is a state for repair. When the board has been checked, restore the factory rights from the original dump.

## What the tool reports

- **Whether the image holds ME firmware, and of which version.** A region consisting of `FF` holds none. The version identifies the generation of the platform the firmware was built for.
- **Whether the region is complete.** The tree lists the partitions declared by the [[term:fpt|$FPT]] table. A partition whose bytes are absent, or whose declared length does not agree with the region, is reported as such.
- **Whether the region carries a configuration, and of what kind.** Board-specific settings are held in the [[term:mfs|MFS]] configuration and in the [[term:oem-config|OEM configuration]]; the **File System State** row reports which of the three states the file system is in.

! The engine verifies its code and its protected files before it uses them. Code or a protected file altered in place is not accepted, and no editor can produce a manifest signature the engine will accept. What the states of the region mean, and what follows from moving a region between boards, is set out in [[topic:recipe-me-check|Reading the ME Region Report]].

## The terms the tool uses

Every abbreviation in this panel has a glossary entry: select a row and press **?** beside the detail list to open the entry for that row, or open the ME glossary from the contents of this book.

Where the decoding comes from, and how far it can be relied on, is set out in [[topic:provenance|Where This Knowledge Comes From]].
