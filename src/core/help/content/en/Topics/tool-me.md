# ME Analyzer

> Which Intel Management Engine firmware the image holds, and which structures it is composed of.

@covers panel.me
@covers panel.me.open
@covers panel.me.configuration

**Tools ▸ ME Analyzer** analyses the [[term:me-region|ME region]] of the file in its pane and reports the result on three tabs.

## Summary

A report of what the firmware is: its family and version, its [[term:sku|SKU]], its release and type, the [[term:svn|security version numbers]], whether the image is a complete firmware or an update, and the messages the analysis raised. The individual rows are described in [[topic:recipe-me-check|Reading the ME Region Report]].

The row labels are in English in every language of the interface, as they are the labels of the project the analysis is derived from. See [[topic:provenance|Where This Knowledge Comes From]].

The tab is shown as soon as the region has been read. Some values depend on databases of the project the analysis is derived from, which are downloaded while the panel is open. Until they have been downloaded and taken into account, those values read **Loading…**, and the line at the bottom of the panel says what is being downloaded. They are the **File System State** of a firmware with an EFS volume, and **Module checks** at the end of **Messages**; the **Issues** group on the **Full Info** tab shows the same row. The messages above it are final. If a database cannot be downloaded, the values shown stand.

The two buttons in the tab row copy the tab as text or as an image of the panel.

## Configuration

The settings held in the firmware's configuration files, laid out as Intel's Flash Image Tool lays them out for the generation. Each file is a block of its own, headed by the file's name and, after it, its path and its length in bytes. A setting is listed under the name Flash Image Tool's own panel gives it; **auto** after a name marks a setting the tool fills in itself.

An image can carry each file in two copies, and the tab shows them side by side. **FITC** is the record in the [[term:oem-config|OEM configuration]] partition: what the build wrote. **MFS** is the file in the ME [[term:mfs|file system]]: what the platform holds now. A region in which the engine has never run has no file system copy, and the tab then has one value column. Where the two copies disagree, the **MFS** value is drawn in bold, because it is the one in force. A disagreement is not a fault in itself: the platform may have changed the setting on its own. A dash means that copy does not carry the setting at all.

The **?** beside a setting shows what Flash Image Tool says about it, under the identifier the setting is recorded by. Where the tool places a setting only for a given value of another setting, the same popover names that condition; **assumed** after it means the condition's own value is not in the image, and the branch was told from the files the image carries. A setting the tool switches off in this image is drawn dimmed: its value is present but does not apply.

The settings are read on CSME 11 to 16 and on CSME 18. On other generations, and for an image that carries no configuration file, the tab reads **No configuration read**.

## Full Info

The structures the analysis decoded, as a tree in which every row corresponds to actual bytes of the region: the [[term:fpt|partition table]], the [[term:cpd|code partitions]] and their modules, the [[term:manifest|manifests]], the [[term:mfs|file system]] and its configuration, the [[term:oem-config|OEM configuration]] and the [[term:utok|unlock tokens]].

Selecting a row scrolls the dump to those bytes and outlines them. A file of the [[term:mfs|MFS]] or [[term:efs|EFS]] volume is not stored in one piece: its row outlines every chunk of the file wherever the volume put it, and the dump goes to the chunk the file begins with (see [[term:zone|zone]]). A file that holds no data is drawn grey, as an empty partition is. A double click on a row opens its bytes as a [[topic:fragments|fragment panel]]; a file of the volume opens as its content gathered from its chunks, under the **Assembled** badge, and Update in Parent writes it back to the same places. The detail list under the tree holds the fields of that row's header as they are recorded in the file.

## What the tool reports

- **Whether the image holds ME firmware, and of which version.** A region consisting of `FF` holds none. The version identifies the generation of the platform the firmware was built for.
- **Whether the region is complete.** The tree lists the partitions declared by the [[term:fpt|$FPT]] table. A partition whose bytes are absent, or whose declared length does not agree with the region, is reported as such.
- **Whether the region carries a configuration, and of what kind.** Board-specific settings are held in the [[term:mfs|MFS]] configuration and in the [[term:oem-config|OEM configuration]]; the **File System State** row reports which of the three states the file system is in.

! The engine verifies the ME region before it starts. A region altered in place is not accepted by it, and no editor can produce a manifest signature the engine will accept. What the states of the region mean, and what follows from moving a region between boards, is set out in [[topic:recipe-me-check|Reading the ME Region Report]].

## The terms the tool uses

Every abbreviation in this panel has a glossary entry: select a row and press **?** beside the detail list to open the entry for that row, or open the ME glossary from the contents of this book.

Where the decoding comes from, and how far it can be relied on, is set out in [[topic:provenance|Where This Knowledge Comes From]].
