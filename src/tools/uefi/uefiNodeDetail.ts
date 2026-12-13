import {
  bareHexNumber,
  decimalNumber,
  hexExtent,
  hexNumber,
  lastByte,
} from "@/core/hexText/hexText";
import { L } from "@/core/localization/localization";
import type { ImageRange, ImageReader } from "@/firmware/imageReader";
import { amdKindName } from "@/firmware/uefi/amdFirmware";
import { amdCpuID, amdMicrocodeDate, readAMDMicrocode } from "@/firmware/uefi/amdMicrocode";
import { APPLE_OVERRIDES_VARIABLE, readAppleOverrides } from "@/firmware/uefi/appleOverrides";
import { readAppleROMInformation, searchLimit } from "@/firmware/uefi/appleRomInformation";
import { biosGuardLayout, regionSize } from "@/firmware/uefi/biosGuardUpdate";
import { readBIOSIdentifier } from "@/firmware/uefi/biosIdentifier";
import { outermostSection } from "@/firmware/uefi/byteSpace";
import type { ChecksumRepair } from "@/firmware/uefi/checksumRepair";
import { checksumText, crc32, sum8, sum8Of } from "@/firmware/uefi/checksums";
import type { DellSetupSetting } from "@/firmware/uefi/dellSetupForms";
import {
  generationCodeName,
  generationSeries,
  hasProcessorStrapSection,
} from "@/firmware/uefi/descriptorGeneration";
import {
  type DescriptorChipSource,
  type DescriptorClock,
  type DescriptorComponent,
  type DescriptorDBCStraps,
  type DescriptorInfo,
  type DescriptorMIPTable,
  type DescriptorPMCSection,
  type DescriptorProcessorStraps,
  type DescriptorProtectedRange,
  type DescriptorStraps,
  isProtectedRangeOn,
  mipDbcStraps,
  readDescriptorInfo,
} from "@/firmware/uefi/descriptorInfo";
import { FLASH_REGIONS, regionLabel } from "@/firmware/uefi/descriptorParser";
import type { DescriptorRegisterReading } from "@/firmware/uefi/descriptorRegisterMap";
import { dmiFieldTextOf } from "@/firmware/uefi/dmiField";
import { allECImages, isECFirmwarePadding } from "@/firmware/uefi/ecFirmware";
import { type EFIGUID, guidEquals, guidFromText, guidText } from "@/firmware/uefi/efiGuid";
import { fileTypeName, marksHeaderInvalid } from "@/firmware/uefi/fileParser";
import {
  acmSubtypeName,
  fitComponentKindOf,
  readFITComponentHeader,
} from "@/firmware/uefi/fitComponents";
import { FlashDeviceMap, regionTypeName } from "@/firmware/uefi/flashDeviceMapFormat";
import {
  type FlashDeviceMapEntry,
  flashDeviceMapAddressDiff,
  flashDeviceMapEntries,
  flashDeviceMapEntryRange,
} from "@/firmware/uefi/flashDeviceMapParser";
import { gpnvProductKey, gpnvRowText, gpnvTexts } from "@/firmware/uefi/gpnvStore";
import type { GuidsCatalogue } from "@/firmware/uefi/guidsCatalogue";
import {
  hpSignatureDate,
  hpSignatureName,
  readHPSignatureBlock,
} from "@/firmware/uefi/hpSignatureBlock";
import {
  INSYDE_BVDT_VALUES,
  type InsydeBVDT,
  type InsydeBVDTValue,
  readInsydeBvdt,
} from "@/firmware/uefi/insydeBvdt";
import { allITEFirmware } from "@/firmware/uefi/iteFirmware";
import { itemType } from "@/firmware/uefi/itemClassification";
import { nameOfGuid } from "@/firmware/uefi/knownGuids";
import type { LenovoDMIFirmwareReaders } from "@/firmware/uefi/lenovoDmiFirmwareReaders";
import {
  microcodeCpuid,
  microcodeFields,
  microcodePlatformsText,
  microcodeProcessorText,
  readMicrocodeHeader,
} from "@/firmware/uefi/microcodeParser";
import { NVAR, nvarChecksumOf } from "@/firmware/uefi/nvarParser";
import {
  fillPercentUsed,
  fillUsed,
  type NvramStoreFill,
  nvramStoreFillOf,
} from "@/firmware/uefi/nvramStoreFill";
import { readNvramValue } from "@/firmware/uefi/nvramValue";
import {
  changedBytes,
  isNoChange,
  type NvramVariableChange,
  type NvramVariableHistory,
  type NvramVariableVersion,
  variableChange,
  variableHistoryOf,
  variableOf,
} from "@/firmware/uefi/nvramVariableHistory";
import {
  pictureFormatName,
  pictureFormatOf,
  pictureMimeType,
  readPicture,
} from "@/firmware/uefi/picture";
import {
  isIbbKind,
  type ProtectedRange,
  protectedRangeKindName,
  rangesTouchingNode,
} from "@/firmware/uefi/protectedRanges";
import { sectionTypeName } from "@/firmware/uefi/sectionParser";
import { readSound, soundDuration, soundEncodingName } from "@/firmware/uefi/sound";
import {
  isStrapSet,
  type StrapReading,
  strapGroupOf,
  strapLocalName,
} from "@/firmware/uefi/strapMap";
import { tcgHashName } from "@/firmware/uefi/tcgHash";
import type { UEFIImage } from "@/firmware/uefi/uefiImage";
import { displayName, isNodeCompressed, nodeRange, type UEFINode } from "@/firmware/uefi/uefiNode";
import { Sub, subtypeName } from "@/firmware/uefi/uefiTypes";
import {
  decodedVssName,
  isZeroTime,
  readVssEntryIn,
  timeText,
  type VSSVariable,
} from "@/firmware/uefi/vssVariable";
import {
  cell,
  type DetailCell,
  type DetailField,
  type DetailTable,
  type DetailTableSection,
  type DetailTableTarget,
  field,
  type NodeDetail,
  permission,
  tonedField,
} from "@/tools/toolDetail";
import { amdFirmwareDetail } from "@/tools/uefi/amdFirmwareDetail";
import {
  nvarValueAttributes,
  nvramSignaturesTable,
  nvramValueFields,
} from "@/tools/uefi/nvramValueText";
import { acerDMIDetail, readsAcerDMI } from "@/tools/uefi/uefiAcerDMIDetail";
import { appleDMIDetail } from "@/tools/uefi/uefiAppleDMIDetail";
import { volumeErasePolarityOf } from "@/tools/uefi/uefiChecksumCheck";
import { type DMIEntryRow, dmiEntriesTable } from "@/tools/uefi/uefiDMIEntries";
import { ecRuntimeTablesFor } from "@/tools/uefi/uefiECRuntimeTables";
import { hpDMIDetail } from "@/tools/uefi/uefiHPDMIDetail";
import {
  insydeDMIDetail,
  insydeDMIRecordFields,
  readsInsydeDMI,
} from "@/tools/uefi/uefiInsydeDMIDetail";
import { lenovoDMIDetail, readsLenovoDMI } from "@/tools/uefi/uefiLenovoDMIDetail";
import {
  panasonicDMIDetail,
  panasonicDMIRecordFields,
  readsPanasonicDMI,
} from "@/tools/uefi/uefiPanasonicDMIDetail";
import { uefiTopSwapDetail } from "@/tools/uefi/uefiTopSwap";
import { dvarMeaning, kindLabel, type OwnNameNode, ownName } from "@/tools/uefi/uefiTreeDisplay";

/**
 * What the panel says about the selected node, by its type. Ported from
 * upstream's `UEFINodeDetail.swift` (`Design/UEFI_STRUCTURE_TOOL.md`).
 *
 * The fields come from the bytes, through the same reader the parser used: a
 * field the header does not hold is absent, not guessed, and the name tables are
 * the parser's own, not re-derived here.
 *
 * One divergence: upstream's "Decompressed from" row is not here, because this
 * port does not open compressed sections yet.
 *
 * @param repairs the writes that would put this node's checksums right, or none
 *   when they check out. A repair at a checksum's own offset says that field is
 *   wrong, and its bytes are the value the row quotes as what it should be.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
export function buildNodeDetail(
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader,
  repairs: readonly ChecksumRepair[] = [],
  lenovoDMIReaders?: LenovoDMIFirmwareReaders | undefined
): NodeDetail {
  const detail = withMapRegions(
    withListedRanges(
      withVariableHistory(
        withHPDMI(
          withInsydeDMI(
            withPanasonicDMI(
              withAcerDMI(
                withLenovoDMI(
                  buildDetailRows(node, image, reader, repairs),
                  node,
                  image,
                  reader,
                  lenovoDMIReaders
                ),
                node,
                reader
              ),
              node,
              reader
            ),
            node,
            reader
          ),
          node,
          image,
          reader
        ),
        node,
        image,
        reader
      ),
      node,
      image,
      reader
    ),
    node,
    image,
    reader
  );
  return withMedia(withECRuntimeData(detail, node, image, reader), node, reader);
}

/**
 * The run-time data of an EC chip read, after the rows of its part or one of its areas.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.ecRuntimeTables
 */
function withECRuntimeData(
  detail: NodeDetail,
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader
): NodeDetail {
  const tables = ecRuntimeTablesFor(node, image, reader);
  return tables.length === 0 ? detail : { ...detail, tables: [...detail.tables, ...tables] };
}

/** The sound or the picture the node is, for the panel to play or show. */
function withMedia(detail: NodeDetail, node: UEFINode, reader: ImageReader): NodeDetail {
  // A sound is played as well: its bytes are the whole WAV file.
  if (node.kind === "sound") {
    const sound = reader.bytes(node.body);
    return sound === undefined ? detail : { ...detail, sound };
  }
  // A picture is shown as well as described. Only one the parser recognised and
  // measured: its bytes are exactly the picture's.
  if (node.kind !== "picture") return detail;
  const bytes = reader.bytes(node.body);
  const format = node.subtype === undefined ? undefined : pictureFormatOf(node.subtype);
  if (bytes === undefined || format === undefined) return detail;
  return { ...detail, picture: { bytes, mime: pictureMimeType(format) } };
}

/**
 * Acer's DMI area, read off the block as a whole: the identity fields, and what the
 * integrity checks found in them.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
function withAcerDMI(detail: NodeDetail, node: UEFINode, reader: ImageReader): NodeDetail {
  if (!readsAcerDMI(node.kind)) return detail;
  const acer = acerDMIDetail(node, reader);
  return {
    ...detail,
    fields: [...detail.fields, ...acer.fields],
    tables: [...detail.tables, ...acer.tables],
  };
}

/**
 * Panasonic's DMI area, read the same way: the identity fields, then the records its directory
 * lists.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
function withPanasonicDMI(detail: NodeDetail, node: UEFINode, reader: ImageReader): NodeDetail {
  if (!readsPanasonicDMI(node.kind)) return detail;
  const panasonic = panasonicDMIDetail(node, reader);
  return {
    ...detail,
    fields: [...detail.fields, ...panasonic.fields],
    tables: [...detail.tables, ...panasonic.tables],
  };
}

/**
 * Insyde's `$DMI`: the values it writes, then its records.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
function withInsydeDMI(detail: NodeDetail, node: UEFINode, reader: ImageReader): NodeDetail {
  if (!readsInsydeDMI(node.kind)) return detail;
  const insyde = insydeDMIDetail(node, reader);
  return {
    ...detail,
    fields: [...detail.fields, ...insyde.fields],
    tables: [...detail.tables, ...insyde.tables],
  };
}

/**
 * HP's identity, on the `HP_MUD` entry: its fields and the variables beside it in the store,
 * as BCU reports them. Apple's, on the SysF store: the serial, the configuration code and the
 * order number the store keeps, the board's serial.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
function withHPDMI(
  detail: NodeDetail,
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader
): NodeDetail {
  const vendor =
    node.kind === "vssEntry"
      ? hpDMIDetail(node, image, reader)
      : node.kind === "sysFStore"
        ? appleDMIDetail(node, reader)
        : undefined;
  if (vendor === undefined || (vendor.fields.length === 0 && vendor.tables.length === 0)) {
    return detail;
  }
  return {
    ...detail,
    fields: [...detail.fields, ...vendor.fields],
    tables: [...detail.tables, ...vendor.tables],
  };
}

/**
 * Lenovo's DMI store, read as a whole: the store's row sums it up, and each part says
 * what it is.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
function withLenovoDMI(
  detail: NodeDetail,
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader,
  readers: LenovoDMIFirmwareReaders | undefined
): NodeDetail {
  if (!readsLenovoDMI(node.kind)) return detail;
  const lenovo = lenovoDMIDetail(node, image, reader, readers);
  return {
    ...detail,
    fields: [...detail.fields, ...lenovo.fields],
    tables: [...detail.tables, ...lenovo.tables],
  };
}

/**
 * What the BVDT states, then what its `$BME$` record lists, placed in the file.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
function withListedRanges(
  detail: NodeDetail,
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader
): NodeDetail {
  if (
    node.kind !== "flashDeviceMapRegion" ||
    node.guid === undefined ||
    !guidEquals(node.guid, FlashDeviceMap.biosVersionDataTable)
  ) {
    return detail;
  }
  const table = readInsydeBvdt(node.body, reader);
  if (table === undefined) return detail;
  const entries = bvdtEntriesTable(table);
  return {
    ...detail,
    tables: [
      ...(entries === undefined ? [] : [entries]),
      ...(table.listedRanges.length === 0
        ? []
        : [listedRangesTable(table.listedRanges, node, image)]),
      ...detail.tables,
    ],
  };
}

/**
 * The values a BVDT states, one row each, in the table an identity area lists its
 * values in (`uefiDMIEntries.ts`). A row's link outlines the bytes its value is
 * read from: the records are not nodes of their own. Nothing when the table
 * states nothing.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.bvdtEntriesTable
 */
function bvdtEntriesTable(table: InsydeBVDT): DetailTable | undefined {
  const rows: DMIEntryRow[] = [];
  for (const value of INSYDE_BVDT_VALUES) {
    const entry = bvdtEntry(table, value);
    if (entry.text === undefined) continue;
    const source = table.sources[value];
    rows.push({
      name: entry.name,
      value: entry.text,
      source,
      target:
        source === undefined
          ? undefined
          : { kind: "range", start: source.start, end: source.end, name: entry.name },
    });
  }
  return rows.length === 0 ? undefined : dmiEntriesTable(rows, []);
}

function bvdtEntry(
  table: InsydeBVDT,
  value: InsydeBVDTValue
): { readonly name: string; readonly text: string | undefined } {
  switch (value) {
    case "biosVersion":
      return { name: L("BIOS version"), text: table.biosVersion };
    case "productName":
      return { name: L("Product name"), text: table.productName };
    case "kernelVersion":
      return { name: L("Kernel version"), text: table.kernelVersion };
    case "releaseDate":
      return { name: L("Release date"), text: table.releaseDate };
    case "compilerVersion":
      return {
        name: L("Compiler"),
        text: table.compilerVersion === undefined ? undefined : compilerText(table.compilerVersion),
      };
    // The board's identity to a capsule update, and the version it would be
    // compared with.
    case "esrtClass":
      return {
        name: L("ESRT firmware class"),
        text: table.esrtClass === undefined ? undefined : guidText(table.esrtClass),
      };
    case "esrtVersion":
      return {
        name: L("ESRT version"),
        text: table.esrtVersion === undefined ? undefined : hexNumber(table.esrtVersion),
      };
  }
}

/**
 * What Setup says the variable is (`DellSetupCatalogue`): the option as its page
 * words it, its keyword, the page, what this copy's value means there, and the
 * page's help for it. All the firmware's own English.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.settingFields
 */
function settingFields(setting: DellSetupSetting, value: Uint8Array): DetailField[] {
  const fields: DetailField[] = [field(L("Setup option"), setting.prompt)];
  if (setting.keyword !== undefined) fields.push(field(L("Keyword"), setting.keyword));
  if (setting.form !== undefined && setting.form !== setting.prompt) {
    fields.push(field(L("Setup page"), setting.form));
  }
  if (value.length > 0 && value.length <= 8) {
    let number = 0n;
    for (let index = value.length - 1; index >= 0; index--) {
      number = (number << 8n) | BigInt(value[index] ?? 0);
    }
    const meaning = dvarMeaning(number, setting);
    if (meaning !== undefined) {
      fields.push(field(L("Value in Setup"), `${meaning} (${hexNumber(number)})`));
    }
  }
  if (setting.help !== undefined) fields.push(field(L("Setup help"), setting.help));
  return fields;
}

/**
 * The header the reference prints for a DVAR entry: the state by its name, the
 * flags and type, the namespace id it is filed under, the name id and the data
 * size.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.dvarFields
 */
function dvarFields(node: UEFINode, reader: ImageReader): DetailField[] {
  const h = node.header.start;
  const raw = reader.bytesAt(h, 5);
  if (raw === undefined) return [];
  const state = 0xff - (raw[0] ?? 0);
  const flags = 0xff - (raw[1] ?? 0);
  const type = 0xff - (raw[2] ?? 0);
  const stateNames: Readonly<Record<number, string>> = {
    1: "Storing",
    5: "Stored",
    21: "Deleting",
    85: "Deleted",
  };
  const stateName = stateNames[state];
  const fields: DetailField[] = [
    field(
      "State",
      stateName === undefined ? hexNumber(state) : `${hexNumber(state)} (${stateName})`
    ),
    field(
      "Entry flags",
      bits(flags, [
        [0x02, "NameId"],
        [0x04, "NamespaceGuid"],
      ])
    ),
    field("Type", hexNumber(type)),
    field("Attributes", hexNumber(0xff - (raw[3] ?? 0))),
    field("Namespace ID", hexNumber(0xff - (raw[4] ?? 0))),
  ];
  // Past the namespace's GUID, when the entry declares one, the name id and the
  // data size, one or two bytes each by the type.
  let cursor = h + 5 + ((flags & 0x04) !== 0 ? 16 : 0);
  const wideName = type !== 0x00;
  const wideSize = type === 0x05;
  const nameId = wideName ? reader.uint16(cursor) : reader.uint8(cursor);
  if (nameId !== undefined)
    fields.push(field("Name ID", hexNumber((wideName ? 0xffff : 0xff) - nameId)));
  cursor += wideName ? 2 : 1;
  const size = wideSize ? reader.uint16(cursor) : reader.uint8(cursor);
  if (size !== undefined)
    fields.push(field("Data size", sizeText((wideSize ? 0xffff : 0xff) - size)));
  return fields;
}

/**
 * `$BME$`'s ranges, which are offsets into the BIOS region, as addresses in the
 * file, and the node each one is exactly — the BVDT's own region, a volume —
 * where one is. What the list is for is not known, so the table says where and
 * not why.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.listedRangesTable
 */
function listedRangesTable(
  ranges: readonly ImageRange[],
  near: UEFINode,
  image: UEFIImage
): DetailTable {
  // A dump of the BIOS region alone starts with it.
  const biosIndex = FLASH_REGIONS.indexOf("bios");
  const bios =
    image
      .nodesContaining(nodeRange(near).start)
      .find((one) => one.kind === "region" && one.subtype === biosIndex) ?? undefined;
  const origin = bios === undefined ? 0 : nodeRange(bios).start;
  const rows: DetailCell[][] = [];
  const targets: (DetailTableTarget | undefined)[] = [];
  for (const range of ranges) {
    const start = origin + range.start;
    const end = origin + range.end;
    const holder = image.allNodes.find((one) => {
      const where = nodeRange(one);
      return (
        one.space.length === 0 &&
        where.start === start &&
        where.end === end &&
        one.kind !== "region"
      );
    });
    rows.push([
      cell(hexNumber(start)),
      cell(sizeText(range.end - range.start)),
      cell(holder === undefined ? "—" : holderText(holder)),
    ]);
    // An empty slot — `SPI_EF6018`'s second is a size of zero — and a range past
    // the end have nothing to outline.
    targets.push(
      end > start && end <= image.size
        ? {
            kind: "range",
            start,
            end,
            name: holder === undefined ? "$BME$" : holderText(holder),
          }
        : undefined
    );
  }
  return {
    title: L("Ranges listed in $BME$"),
    symbol: "list.bullet.rectangle",
    columns: [L("Start"), L("Size"), L("Holds")],
    rows,
    rowTargets: targets,
    linkColumn: 0,
  };
}

/**
 * Where the regions an Insyde map names lie in the file — the whole map on its
 * own row, one region on an entry's.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
function withMapRegions(
  detail: NodeDetail,
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader
): NodeDetail {
  if (node.kind !== "flashDeviceMapStore" && node.kind !== "flashDeviceMapEntry") return detail;
  const store =
    node.kind === "flashDeviceMapStore"
      ? node
      : node.id.length === 0
        ? undefined
        : image.node(node.id.slice(0, -1));
  if (store === undefined) return detail;
  const entries = flashDeviceMapEntries(store, reader).filter(
    (entry) => node.kind === "flashDeviceMapStore" || entry.offset === node.header.start
  );
  if (entries.length === 0) return detail;
  // The image's mapping, or — on an AMD board, whose flash ends in no Volume Top
  // File — the one the map states about itself.
  const addressDiff =
    image.addressDiff ??
    (store.space.length === 0 ? flashDeviceMapAddressDiff(store, reader) : undefined);
  return { ...detail, tables: [...detail.tables, mapRegionsTable(entries, addressDiff, image)] };
}

/**
 * Each entry's region as the firmware addresses it and as the file holds it, with
 * the node that is exactly that range where there is one. With no mapping known,
 * only the address can be given.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.mapRegionsTable
 */
function mapRegionsTable(
  entries: readonly FlashDeviceMapEntry[],
  addressDiff: number | undefined,
  image: UEFIImage
): DetailTable {
  const rows: DetailCell[][] = [];
  const targets: (DetailTableTarget | undefined)[] = [];
  for (const entry of entries) {
    const type = regionTypeName(entry.type) ?? nameOfGuid(entry.type) ?? guidText(entry.type);
    const placed =
      addressDiff === undefined ? undefined : flashDeviceMapEntryRange(entry, addressDiff);
    const holder =
      placed === undefined
        ? undefined
        : image.allNodes.find((one) => {
            const where = nodeRange(one);
            return (
              one.space.length === 0 &&
              where.start === placed.start &&
              where.end === placed.end &&
              one.kind !== "region"
            );
          });
    rows.push([
      cell(type),
      cell(hexNumber(entry.address)),
      cell(placed === undefined ? "—" : hexNumber(placed.start)),
      cell(sizeText(entry.size)),
      cell(holder === undefined ? "—" : holderText(holder)),
    ]);
    // Only what lies in the file can be shown in it.
    targets.push(
      placed !== undefined && placed.end > placed.start && placed.end <= image.size
        ? { kind: "range", start: placed.start, end: placed.end, name: type }
        : undefined
    );
  }
  // A click on a region outlines its bytes in the dump: the way to see where a
  // region the tree does not cut out lies.
  // help: panel.uefi.map-regions
  return {
    title: L("Regions of the flash device map"),
    symbol: "list.bullet.rectangle",
    columns: [L("Type"), L("Address"), L("Start"), L("Size"), L("Holds")],
    rows,
    rowTargets: targets,
    linkColumn: 2,
  };
}

/**
 * A volume's name is its file system, which alone does not say it is one;
 * anything else is named by what it is.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.holderText
 */
function holderText(node: UEFINode): string {
  if (node.kind === "volume") return `${kindLabel("volume")} ${displayName(node)}`;
  return node.name.length === 0 ? kindLabel(node.kind) : displayName(node);
}

/**
 * Microsoft's compiler version, and the Visual Studio it shipped with.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.compilerText
 */
function compilerText(version: number): string {
  const product = visualStudioOf(version);
  return product === undefined ? `MSC ${version}` : `MSC ${version} (${product})`;
}

function visualStudioOf(version: number): string | undefined {
  switch (version) {
    case 1400:
      return "Visual Studio 2005";
    case 1500:
      return "Visual Studio 2008";
    case 1600:
      return "Visual Studio 2010";
    case 1700:
      return "Visual Studio 2012";
    case 1800:
      return "Visual Studio 2013";
    case 1900:
      return "Visual Studio 2015";
  }
  if (version >= 1910 && version <= 1916) return "Visual Studio 2017";
  if (version >= 1920 && version <= 1929) return "Visual Studio 2019";
  if (version >= 1930 && version <= 1949) return "Visual Studio 2022";
  return undefined;
}

/**
 * A variable's entry: whose copy it is where the tree calls it Invalid, and every
 * copy the store keeps of it.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 */
function withVariableHistory(
  detail: NodeDetail,
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader
): NodeDetail {
  if (
    (node.kind !== "vssEntry" &&
      node.kind !== "nvarEntry" &&
      node.kind !== "dvarEntry" &&
      node.kind !== "gpnvRecord") ||
    node.id.length === 0
  ) {
    return detail;
  }
  const store = image.node(node.id.slice(0, -1));
  if (store === undefined) return detail;
  const history = variableHistoryOf(node, store, reader);
  const variable = history ?? variableOf(node, store, reader);
  // A Dell variable is a number, and only its namespace says whose.
  const variableText =
    variable === undefined
      ? undefined
      : node.kind === "dvarEntry" && variable.guid !== undefined
        ? `${guidText(variable.guid)} · ${variable.name}`
        : variable.name;
  let fields =
    variable !== undefined && variableText !== undefined && variable.name !== node.name
      ? [...detail.fields, field(L("Variable"), variableText)]
      : detail.fields;
  if (node.kind === "dvarEntry" && variable?.guid !== undefined) {
    const setting = image.dvarSettings?.settingIn(variable.guid, variable.name);
    if (setting !== undefined) {
      fields = [...fields, ...settingFields(setting, reader.bytes(node.body) ?? new Uint8Array(0))];
    }
  }
  if (history === undefined) return { ...detail, fields };
  const table = historyTable(history, node.id, reader);
  // A GPNV record's text is what the reader came for, so the history comes after it, at the
  // very end of the card.
  return {
    ...detail,
    fields,
    tables: node.kind === "gpnvRecord" ? [...detail.tables, table] : [table, ...detail.tables],
  };
}

/**
 * The most copies the table lists. A variable written on every boot keeps
 * hundreds; the latest are the ones worth reading.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.historyRows
 */
export const HISTORY_ROWS = 40;

/**
 * Every copy the store keeps of the variable, oldest first: where it is, what it
 * is now, how long its value is, and what it changed against the copy before. The
 * entry in focus is marked. Past `HISTORY_ROWS` the earliest copies are left out,
 * except the one in focus.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.historyTable
 */
function historyTable(
  history: NvramVariableHistory,
  focus: readonly number[],
  reader: ImageReader
): DetailTable {
  const versions = history.versions;
  const firstShown = Math.max(0, versions.length - HISTORY_ROWS);
  const isFocus = (version: NvramVariableVersion) =>
    version.entry.length === focus.length && version.entry.every((part, at) => part === focus[at]);
  const rows: DetailCell[][] = [];
  const targets: (DetailTableTarget | undefined)[] = [];
  if (firstShown > 0) {
    const focused = versions.findIndex(isFocus);
    if (focused >= 0 && focused < firstShown) {
      rows.push(historyRow(versions, focused, isFocus, reader));
      targets.push(nodeTarget(versions[focused]?.entry));
    }
    rows.push([
      cell("…"),
      cell(L("%1$@ earlier copies not shown", firstShown)),
      cell(""),
      cell(""),
      cell(""),
    ]);
    targets.push(undefined);
  }
  for (let index = firstShown; index < versions.length; index++) {
    rows.push(historyRow(versions, index, isFocus, reader));
    targets.push(nodeTarget(versions[index]?.entry));
  }
  // A click on a copy puts it in focus: its detail, and its bytes in the dump — the
  // way to a copy the tree leaves out.
  // help: panel.uefi.variable-history
  return {
    title: L("Variable history"),
    symbol: "clock.arrow.circlepath",
    columns: [
      L("Copy", { context: "variable" }),
      L("Address", { context: "variable" }),
      L("State"),
      L("Size"),
      L("Change"),
    ],
    rows,
    rowTargets: targets,
    linkColumn: 1,
  };
}

/** A click on the row puts the node in focus, where there is one. */
const nodeTarget = (path: readonly number[] | undefined): DetailTableTarget | undefined =>
  path === undefined ? undefined : { kind: "node", path };

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.historyRow */
function historyRow(
  versions: readonly NvramVariableVersion[],
  index: number,
  isFocus: (version: NvramVariableVersion) => boolean,
  reader: ImageReader
): DetailCell[] {
  const version = versions[index] as NvramVariableVersion;
  const number = `${index + 1}`;
  const state =
    version.state === "current"
      ? L("Current")
      : version.state === "superseded"
        ? L("Superseded")
        : L("Deleted", { context: "variable" });
  const previous = versions[index - 1];
  const change = previous === undefined ? undefined : variableChange(previous, version, reader);
  return [
    cell(isFocus(version) ? `▸ ${number}` : number),
    cell(hexNumber(version.offset)),
    cell(state),
    cell(`${version.value.end - version.value.start}`),
    cell(change === undefined ? "—" : changeText(change)),
  ];
}

/**
 * What a copy changed: its size, if that moved, and where its bytes differ —
 * offsets into the value, the first few runs of them.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.changeText
 */
function changeText(change: NvramVariableChange): string {
  if (isNoChange(change)) return L("No change");
  const parts: string[] = [];
  if (change.oldSize !== change.newSize) {
    parts.push(L("size %1$@ → %2$@", change.oldSize, change.newSize));
  }
  if (change.changed.length > 0) {
    const runs = change.changed.slice(0, 4).map((run) => `+${hexExtent(run.start, run.end)}`);
    if (change.changed.length > 4) runs.push("…");
    parts.push(L("changed bytes: %1$@, at %2$@", changedBytes(change), runs.join(", ")));
  }
  return parts.join("; ");
}

/**
 * A raw section (type `0x19`): the only kind whose bytes are a text block
 * rather than code that happens to contain the words.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.isRawSection
 */
function isRawSection(node: UEFINode): boolean {
  return node.kind === "section" && node.subtype === 0x19;
}

function buildDetailRows(
  node: UEFINode,
  image: UEFIImage,
  reader: ImageReader,
  repairs: readonly ChecksumRepair[]
): NodeDetail {
  const fields = [
    ...commonFields(node, image),
    ...headerFields(
      node,
      reader,
      repairs,
      node.kind === "file" ? volumeErasePolarityOf(node, image, reader) : undefined
    ),
  ];
  if (node.kind === "ecImage") fields.push(...ecImageFields(node, image, reader));
  const valueTables: DetailTable[] = [];
  if (node.kind === "vssEntry") {
    const variable = readVssEntryIn(node, image, reader);
    if (variable !== undefined) {
      fields.push(...vssFields(variable, reader));
      // The value, read as its type — by the name the entry carries, so a superseded
      // copy reads as the variable it was.
      const bytes = reader.bytes(variable.data);
      if (bytes !== undefined) {
        const value = readNvramValue(
          decodedVssName(variable, reader) ?? "",
          variable.vendorGuid,
          variable.attributes,
          bytes
        );
        fields.push(...nvramValueFields(value, bytes));
        const signatures = nvramSignaturesTable(value);
        if (signatures !== undefined) valueTables.push(signatures);
      }
    }
  }
  // An NVAR entry's body is its value; a link's is one a later entry replaced, and it
  // reads as what it was.
  if (node.kind === "nvarEntry" && node.name.length > 0) {
    const bytes = reader.bytes(node.body);
    if (bytes !== undefined) {
      const value = readNvramValue(node.name, node.guid, nvarValueAttributes(node, reader), bytes);
      fields.push(...nvramValueFields(value, bytes));
      const signatures = nvramSignaturesTable(value);
      if (signatures !== undefined) valueTables.push(signatures);
    }
  }
  const topSwap = uefiTopSwapDetail(node, image);
  if (topSwap !== undefined) fields.push(field(L("Top Swap"), topSwap));
  const fill = nvramStoreFillOf(node, reader);
  if (fill !== undefined) fields.push(...fillFields(fill));
  const title = node.name.length === 0 ? kindLabel(node.kind) : displayName(node);

  // Every range that shares a byte with the node, once something has read them.
  const protectedBy =
    image.protectedRanges === undefined
      ? []
      : rangesTouchingNode(image.protectedRanges, node, image);
  const protection: { fields: DetailField[]; tables: DetailTable[] } =
    protectedBy.length === 0
      ? { fields: [], tables: [] }
      : {
          fields: [field(L("Protection"), protectionCaveat())],
          tables: [protectedByTable(protectedBy)],
        };
  fields.push(...protection.fields);
  // An HP signature block lists what it signs, and what hashing found.
  const signed =
    node.kind === "hpSignatureBlock" && image.protectedRanges !== undefined
      ? image.protectedRanges.ranges.filter(
          (one) =>
            one.kind === "hp" &&
            one.source.start === node.header.start &&
            one.source.end === node.body.end
        )
      : [];
  const tables: DetailTable[] = [
    ...valueTables,
    ...(signed.length === 0 ? [] : [protectedByTable(signed, L("Signed ranges"))]),
    ...protection.tables,
  ];
  const cell = (text: string): DetailCell => ({ text, tone: "plain" });

  // The PSP's map: what the EFS points at, what a directory lists, and which entries list a
  // blob — each a way to the row it names.
  if (node.kind === "amdEFS" || node.kind === "amdDirectory" || node.kind === "amdFirmwareEntry") {
    const amd = amdFirmwareDetail(node, image, reader, repairs);
    fields.push(...amd.fields);
    tables.push(...amd.tables);
  }
  // A GPNV record's data is fields nobody has published: the text in it is what can be
  // read, at its offset in the data.
  if (node.kind === "gpnvRecord") {
    const body = reader.bytes(node.body);
    const texts = body === undefined ? [] : gpnvTexts(body);
    if (texts.length > 0) {
      tables.push({
        title: L("Text in the record"),
        symbol: "text.alignleft",
        columns: [L("Offset"), L("Text")],
        rows: texts.map((one) => [cell(`+${hexNumber(one.offset)}`), cell(one.text)]),
      });
    }
  }
  // A BIOS Guard update's table: what each entry is called, the flasher's switch for it, and
  // where in the region it lies.
  if (node.kind === "biosGuardUpdate") {
    const read = biosGuardLayout(reader, node.header.start);
    if (read.ok) {
      tables.push({
        title: L("Update table"),
        symbol: "list.bullet.rectangle",
        columns: [L("Name"), L("Switch"), L("Blocks"), L("Offset in the region"), L("Size")],
        rows: read.layout.entries.map((entry) => [
          cell(entry.name),
          cell(entry.key),
          cell(`${entry.blockCount}`),
          cell(hexNumber(entry.range.start)),
          cell(hexNumber(entry.range.end - entry.range.start)),
        ]),
      });
    }
  }
  // A store lists its records in force; a click on one opens it.
  if (node.kind === "gpnvStore") {
    const current = node.children.filter(
      (child) => child.kind === "gpnvRecord" && child.subtype === 1
    );
    if (current.length > 0) {
      tables.push({
        title: L("Current entries"),
        symbol: "list.bullet.rectangle",
        columns: [L("Name"), L("Offset"), L("Contents")],
        rows: current.map((record) => {
          const row = gpnvRowText(record.name, reader.bytes(record.body));
          const contents = row.startsWith(`${record.name} = `)
            ? row.slice(record.name.length + 3)
            : "";
          return [cell(record.name), cell(hexNumber(record.header.start)), cell(contents)];
        }),
        rowTargets: current.map((record) => ({ kind: "node", path: record.id })),
        // GPNV links by name, as the other areas link by their entry.
        linkColumn: 0,
      });
    }
  }

  // An update for more than one processor lists the others in a table of its
  // own, which reads as the grid it is.
  if (node.kind === "microcode") {
    const extended = readMicrocodeHeader(node.header.start, reader)?.extendedTable;
    if (extended === undefined || extended.signatures.length === 0) {
      return { title, fields, tables };
    }
    return {
      title,
      fields,
      tables: [
        ...tables,
        {
          title: L("Extended signatures"),
          symbol: "cpu",
          columns: [L("CPUID"), L("Processor"), L("Platforms"), L("Checksum")],
          rows: extended.signatures.map((signature) => [
            cell(microcodeCpuid(signature.processorSignature)),
            cell(microcodeProcessorText(signature.processorSignature)),
            cell(microcodePlatformsText(signature.platformIDs)),
            cell(hexNumber(signature.checksum)),
          ]),
        },
      ],
    };
  }

  // The node's own bytes, where they are short enough to be searched: a body
  // longer than the bound is not read at all.
  const bodyBytes =
    node.body.end - node.body.start <= searchLimit ? reader.bytes(node.body) : undefined;

  // Apple's device overrides are a bzip2 stream of text: the panel reads it, so that a bench
  // sees what the board is told it has.
  if (node.kind === "sysFEntry" && node.name === APPLE_OVERRIDES_VARIABLE) {
    const overrides = readAppleOverrides(reader.bytes(node.body) ?? new Uint8Array());
    if (overrides !== undefined) {
      fields.push(field(L("Rules"), `${overrides.rules.length}`));
      tables.push({
        title: L("Device overrides"),
        symbol: "list.bullet.rectangle",
        columns: [L("Action"), L("Applies to"), L("Device or properties")],
        rows: overrides.rules.map((rule) => [
          cell(rule.action),
          cell(rule.appliesTo === "" ? L("Every device") : rule.appliesTo),
          cell(rule.detail),
        ]),
      });
    }
  }

  // The BIOS ID string, taken apart where it follows Intel's layout.
  if (bodyBytes !== undefined && isRawSection(node)) {
    const id = readBIOSIdentifier(bodyBytes);
    if (id !== undefined) {
      const rows: DetailCell[][] = [[cell(L("BIOS ID")), cell(id.text)]];
      for (const [label, value] of [
        [L("Board"), id.board],
        [L("OEM"), id.oem],
        [L("Major version"), id.majorVersion],
        [L("Minor version"), id.minorVersion],
        [L("Build date"), id.buildDate],
      ] as const) {
        if (value !== undefined) rows.push([cell(label), cell(value)]);
      }
      tables.push({
        title: L("BIOS ID"),
        symbol: "number",
        columns: [L("Field"), L("Value")],
        rows,
      });
    }
  }

  // The text block Apple's firmware carries about its own build, whether it is
  // a file of its own or left in the padding the BIOS region opens with.
  if (bodyBytes !== undefined && (isRawSection(node) || node.kind === "padding")) {
    const info = readAppleROMInformation(bodyBytes);
    if (info !== undefined) {
      tables.push({
        title: L("Apple ROM information"),
        symbol: "info.circle",
        columns: [L("Field"), L("Value")],
        rows: info.entries.map((entry) => [cell(entry.key), cell(entry.value)]),
      });
    }
  }

  // A descriptor says more about itself than a header's worth of fields, and
  // four of the things it says are grids.
  if (node.kind !== "flashDescriptor") return { title, fields, tables };
  const descriptor = readDescriptorInfo(node.header.start, reader);
  if (descriptor === undefined) return { title, fields, tables };
  return {
    title,
    fields: [...fields, ...descriptorFields(descriptor, image.size)],
    tables: [...tables, ...descriptorTables(descriptor, image.size)],
  };
}

// MARK: - Protected ranges

/**
 * What the image cannot say: the Boot Guard profile is in the PCH's fuses, not
 * in the BIOS region.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.protectionCaveat
 */
export const protectionCaveat = (): string =>
  L(
    "Whether Boot Guard is enforced is set in the chipset's fuses, not in this image: the marks say what an edit would break if it is. Vendor hashes are checked by the firmware itself."
  );

/**
 * Every range that shares a byte with the node: what it is, where it is, where
 * the list naming it is, and what hashing it found.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.protectedByTable
 */
function protectedByTable(
  ranges: readonly ProtectedRange[],
  title: string = L("Protected by")
): DetailTable {
  return {
    title,
    symbol: "lock.shield",
    columns: [L("Range"), L("Kind"), L("Listed at"), L("Hash")],
    rows: ranges.map((range) => [
      {
        text:
          range.range === undefined
            ? L("Not placed")
            : hexExtent(range.range.start, range.range.end),
        tone: "plain" as const,
      },
      { text: protectedRangeKindName(range.kind), tone: "plain" as const },
      { text: hexNumber(range.source.start), tone: "plain" as const },
      verdictCell(range),
    ]),
  };
}

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.verdictCell */
function verdictCell(range: ProtectedRange): DetailCell {
  const algorithms = range.digests.map((one) => tcgHashName(one.algorithm)).join(", ");
  switch (range.verdict.kind) {
    case "matches":
      return { text: L("%1$@ matches", algorithms), tone: "yes" };
    case "mismatch":
      // An IBB mismatch is not a verdict yet.
      return {
        text: isIbbKind(range.kind)
          ? L("%1$@ differs (unconfirmed)", algorithms)
          : L("%1$@ differs", algorithms),
        tone: "no",
      };
    case "unsupported":
      return { text: L("%1$@ not computed", tcgHashName(range.verdict.algorithm)), tone: "plain" };
    case "unchecked":
      return { text: L("Not checked"), tone: "plain" };
  }
}

// MARK: - The fields every node has

function commonFields(node: UEFINode, image: UEFIImage): DetailField[] {
  const fields: DetailField[] = [field(L("Kind"), kindLabel(node.kind))];
  // A PSP blob's type is said with the directory's name for it, below.
  if (node.subtype !== undefined && node.kind !== "amdFirmwareEntry") {
    fields.push(field(L("Type"), typeText(node)));
  }
  if (node.guid !== undefined) fields.push(field("GUID", guidDetailText(node.guid)));
  // Inside a compressed section the ranges below are offsets into what it
  // decompresses to, and this says which section that is.
  const outermost = outermostSection(node.space);
  if (outermost !== undefined) {
    const found = image.innermostNodeContaining(outermost);
    const section =
      found !== undefined && found.header.start === outermost
        ? found.name
        : L("Compressed section");
    let text = L("%1$@ at %2$@", section, hexNumber(outermost));
    if (node.space.length > 1) {
      text = L("%1$@, %2$@ compressed sections deep", text, node.space.length);
    }
    fields.push(field(L("Decompressed from"), text));
  }
  fields.push(field(L("Header"), rangeText(node.header)));
  fields.push(field(L("Body"), rangeText(node.body)));
  if (node.tail.end > node.tail.start) fields.push(field(L("Tail"), rangeText(node.tail)));
  const range = nodeRange(node);
  fields.push(field(L("Total"), rangeText(range)));

  const flags: string[] = [];
  if (node.isFixed) flags.push("fixed");
  if (isNodeCompressed(node)) flags.push("compressed");
  if (node.isErased) flags.push("erased");
  if (flags.length > 0) fields.push(field(L("Flags"), flags.join(", ")));

  // A compressed node's address means nothing — the decompressor puts it
  // wherever it likes — so the one thing worth showing is skipped there.
  if (!isNodeCompressed(node)) {
    const address = image.addressForOffset(range.start);
    if (address !== undefined) fields.push(field(L("Address"), hexNumber(address)));
  }
  return fields;
}

// MARK: - What the node's header adds

function headerFields(
  node: UEFINode,
  reader: ImageReader,
  repairs: readonly ChecksumRepair[],
  volumeErasePolarity: boolean | undefined
): DetailField[] {
  const h = node.header.start;
  const fields: DetailField[] = [];
  const add = (label: string, value: number | undefined, text: (value: number) => string) => {
    if (value !== undefined) fields.push(field(label, text(value)));
  };

  switch (node.kind) {
    case "volume": {
      add("Length", reader.uint64(h + 0x20), sizeText);
      add("Signature", reader.uint32(h + 0x28), hexNumber);
      add("Attributes", reader.uint32(h + 0x2c), (value) =>
        bits(value, [[0x0000_0800, "Erase polarity"]])
      );
      add("Header length", reader.uint16(h + 0x30), sizeText);
      const checksum = reader.uint16(h + 0x32);
      if (checksum !== undefined) {
        fields.push(checksumRow(L("Checksum"), checksum, 4, repairs, h + 0x32));
      }
      add("Ext. header", reader.uint16(h + 0x34), hexNumber);
      add(L("Revision"), reader.uint8(h + 0x37), (value) => `${value}`);
      break;
    }

    case "file": {
      // The name GUID is the common "GUID" field and the type the common "Type"
      // field; what the header adds is the rest.
      add("Attributes", reader.uint8(h + 0x13), (value) =>
        bits(value, [
          [0x01, "Tail / large"],
          [0x04, "Fixed"],
          [0x40, L("Checksum")],
        ])
      );
      // A large file keeps its size in a 64-bit field after the base header and
      // leaves the three-byte one at zero.
      const size = reader.uint24(h + 0x14);
      if (size !== undefined && size !== 0) fields.push(field(L("Size"), sizeText(size)));
      else add(L("Size"), reader.uint64(h + 0x18), sizeText);
      // A state that marks the header invalid says so, and the sums are shown
      // unchecked rather than valid: the file owes none (§5.5).
      const state = reader.uint8(h + 0x17);
      const markedInvalid = state !== undefined && marksHeaderInvalid(state, volumeErasePolarity);
      if (state !== undefined) {
        const text = bits(state, [[0x80, "Erase polarity"]]);
        fields.push(
          markedInvalid
            ? tonedField("State", L("%1$@ — header marked invalid", text), "caution")
            : field("State", text)
        );
      }
      const headerChecksum = reader.uint8(h + 0x10);
      if (headerChecksum !== undefined) {
        fields.push(
          markedInvalid
            ? field("Header checksum", L("%1$@ (not checked)", hexNumber(headerChecksum)))
            : checksumRow("Header checksum", headerChecksum, 2, repairs, h + 0x10)
        );
      }
      const bodyChecksum = reader.uint8(h + 0x11);
      if (bodyChecksum !== undefined) {
        fields.push(
          markedInvalid
            ? field("Body checksum", L("%1$@ (not checked)", hexNumber(bodyChecksum)))
            : checksumRow("Body checksum", bodyChecksum, 2, repairs, h + 0x11)
        );
      }
      break;
    }

    case "section": {
      // An extended-size section leaves the three-byte field at the marker and
      // keeps the real size in 32 bits.
      const size = reader.uint24(h);
      if (size === 0xff_ffff) add(L("Size"), reader.uint32(h + 0x04), sizeText);
      else add(L("Size"), size, sizeText);
      break;
    }

    case "microcode": {
      // The header type and the loader revision are constants of a valid Intel
      // microcode, read straight off the bytes. The rest is the reading the FIT
      // panel gives the microcode an entry points at (`microcodeFields`), so the
      // two say it in the same words — with the checksum's verdict this panel's
      // own: the repairs.
      add("Header type", reader.uint32(h), hexNumber);
      const header = readMicrocodeHeader(h, reader);
      if (header !== undefined) {
        add("Loader revision", reader.uint32(h + 0x14), hexNumber);
        const repair = repairs.find((one) => one.offset === h + 0x10);
        fields.push(
          // The engine's own field carries a flag; the detail carries a tone.
          ...microcodeFields(
            header,
            repair === undefined,
            repair === undefined ? undefined : littleEndian(repair.bytes)
          ).map((one) => field(one.label, one.value, one.isProblem))
        );
      }
      break;
    }

    // A header with nothing to check it by: what it says, and the CPUID spelled out
    // the way AMD's patch files are named.
    case "amdMicrocode": {
      const patch = readAMDMicrocode(h, node.body.end, reader);
      if (patch === undefined) break;
      fields.push(field("Date", amdMicrocodeDate(patch)));
      fields.push(field("CPUID", bareHexNumber(amdCpuID(patch.processorSignature), { digits: 8 })));
      fields.push(field("Processor signature", hexNumber(patch.processorSignature)));
      fields.push(field("Revision", hexNumber(patch.updateRevision)));
      fields.push(field("Loader ID", hexNumber(patch.loaderID)));
      if (patch.northBridgeVendor !== 0 || patch.northBridgeDevice !== 0) {
        fields.push(
          field(
            "North bridge",
            `${hexNumber(patch.northBridgeVendor)}:${hexNumber(patch.northBridgeDevice)}`
          )
        );
      }
      if (patch.southBridgeVendor !== 0 || patch.southBridgeDevice !== 0) {
        fields.push(
          field(
            "South bridge",
            `${hexNumber(patch.southBridgeVendor)}:${hexNumber(patch.southBridgeDevice)}`
          )
        );
      }
      fields.push(field("BIOS API revision", hexNumber(patch.biosAPIRevision)));
      fields.push(field("Load control", hexNumber(patch.loadControl)));
      break;
    }

    case "capsule":
      add("Header size", reader.uint32(h + 0x10), sizeText);
      add(L("Flags"), reader.uint32(h + 0x14), hexNumber);
      add("Image size", reader.uint32(h + 0x18), sizeText);
      break;

    case "intelImage": {
      // The image node is the whole file, and its bytes open with the descriptor
      // whose map says how many chips, regions, masters and straps the board
      // has. The first three are stored minus one; the two strap counts are not.
      const map0 = reader.uint32(h + 0x14);
      if (map0 !== undefined) {
        fields.push(field("Flash chips", `${((map0 >>> 8) & 0x3) + 1}`));
        fields.push(field("Regions", `${((map0 >>> 24) & 0x7) + 1}`));
      }
      const map1 = reader.uint32(h + 0x18);
      if (map1 !== undefined) {
        fields.push(field("Masters", `${((map1 >>> 8) & 0x3) + 1}`));
        fields.push(field("PCH straps", `${(map1 >>> 24) & 0xff}`));
      }
      // Up to Cannon Point the same bits are the processor strap section's word count in
      // the flash; from Tiger Point on they are the length of the strap message in the
      // PMC's space, two bytes further up, and there is no flash section to count.
      add("PROC straps", reader.uint32(h + 0x1c), (map2) => {
        const generation = readDescriptorInfo(h, reader)?.generation;
        const classic = generation === undefined || hasProcessorStrapSection(generation);
        return `${classic ? (map2 >>> 8) & 0xff : (map2 >>> 16) & 0xff}`;
      });
      break;
    }

    case "flashDescriptor":
      add("Signature", reader.uint32(h + 0x10), hexNumber);
      add("FLMAP", reader.uint32(h + 0x14), hexNumber);
      add(L("Version"), reader.uint32(h + 0x20), hexNumber);
      break;

    case "region": {
      // The descriptor's table keeps base and limit in 4 KiB units.
      const range = nodeRange(node);
      fields.push(field("Base (4 KiB)", hexNumber(Math.floor(range.start / 0x1000))));
      if (range.end > 0) {
        fields.push(
          field("Limit (4 KiB)", hexNumber(Math.floor(lastByte(range.start, range.end) / 0x1000)))
        );
      }
      break;
    }

    case "vssStore":
      add("Format", reader.uint8(h + 8), hexNumber);
      add("State", reader.uint8(h + 9), hexNumber);
      add("Reserved", reader.uint16(h + 10), hexNumber);
      add("Reserved1", reader.uint32(h + 12), hexNumber);
      break;

    case "vss2Store":
      // The same four fields, after the 16-byte store GUID and size.
      add("Format", reader.uint8(h + 20), hexNumber);
      add("State", reader.uint8(h + 21), hexNumber);
      add("Reserved", reader.uint16(h + 22), hexNumber);
      add("Reserved1", reader.uint32(h + 24), hexNumber);
      break;

    case "ftwStore":
      add("State", reader.uint8(h + 20), hexNumber);
      add("Header CRC32", reader.uint32(h + 16), hexNumber);
      break;

    case "sysFStore": {
      add(L("Unknown"), reader.uint8(h + 4), hexNumber);
      add("Unknown1", reader.uint32(h + 5), hexNumber);
      // The store's CRC32 is its final four bytes, over everything before them.
      const end = nodeRange(node).end;
      if (end >= h + 4) {
        const stored = reader.uint32(end - 4);
        const bytes = reader.bytesAt(h, end - 4 - h);
        if (stored !== undefined && bytes !== undefined) {
          const computed = crc32(bytes);
          fields.push(
            field(
              "CRC32",
              checksumText({
                value: stored,
                valid: computed === stored,
                expected: computed,
                digits: 8,
              })
            )
          );
        }
      }
      break;
    }

    case "flashDeviceMapStore": {
      // `INSYDE_FLASH_DEVICE_MAP_HEADER`.
      add(L("Size"), reader.uint32(h + 4), sizeText);
      add("Data offset", reader.uint32(h + 8), hexNumber);
      add("Entry size", reader.uint32(h + 12), sizeText);
      add("Entry format", reader.uint8(h + 16), hexNumber);
      add(L("Revision"), reader.uint8(h + 17), hexNumber);
      add(L("Extensions"), reader.uint8(h + 18), (value) => `${value}`);
      const stored = reader.uint8(h + 19);
      const header = reader.bytes({ start: h, end: h + 0x1c });
      if (stored !== undefined && header !== undefined) {
        const expected = (0x100 - ((sum8(header) - stored) & 0xff)) & 0xff;
        fields.push(
          field(
            L("Checksum"),
            expected === stored
              ? `${hexNumber(stored)}, valid`
              : `${hexNumber(stored)}, should be ${hexNumber(expected)}`
          )
        );
      }
      add("Flash device base address", reader.uint64(h + 20), hexNumber);
      break;
    }

    case "flashDeviceMapEntry": {
      // The region type GUID is the common "GUID" field.
      const regionId = reader.bytes({ start: h + 16, end: h + 32 });
      if (regionId !== undefined) fields.push(field("Region ID", hexBytes(regionId)));
      add("Region offset", reader.uint64(h + 32), hexNumber);
      add("Region size", reader.uint64(h + 40), hexNumber);
      const attributes = reader.uint32(h + 48);
      if (attributes !== undefined) {
        const words: string[] = [];
        if ((attributes & 0x1) !== 0) words.push("modifiable");
        if ((attributes & 0x2) !== 0) words.push("ignored");
        fields.push(
          field(
            "Attributes",
            words.length === 0
              ? hexNumber(attributes)
              : `${hexNumber(attributes)} (${words.join(", ")})`
          )
        );
      }
      const hash = reader.bytes({ start: h + 52, end: h + 84 });
      if (hash !== undefined) fields.push(field(L("Hash"), hexBytes(hash)));
      break;
    }

    case "flashMapStore":
      add("Entries", reader.uint16(h + 10), (value) => `${value}`);
      add("Reserved", reader.uint32(h + 12), hexNumber);
      break;

    case "flashMapEntry":
      add("Data type", reader.uint16(h + 16), hexNumber);
      add("Entry type", reader.uint16(h + 18), hexNumber);
      add(L("Size"), reader.uint32(h + 28), sizeText);
      add("Offset", reader.uint32(h + 32), hexNumber);
      add("Physical address", reader.uint64(h + 20), hexNumber);
      break;

    case "evsaStore": {
      add("Attributes", reader.uint32(h + 8), hexNumber);
      add("Reserved", reader.uint32(h + 16), hexNumber);
      const checksum = evsaChecksum(h + 1, node.header.end, reader);
      if (checksum !== undefined) fields.push(field(L("Checksum"), checksumText(checksum)));
      break;
    }

    case "vssEntry":
      // Read in `buildDetailRows`, which knows the store and so the header's form.
      break;

    case "evsaEntry": {
      // What the header adds depends on the entry's kind.
      switch (node.subtype) {
        case Sub.guidEvsaEntry:
          add("GuidId", reader.uint16(h + 4), hexNumber);
          break;
        case Sub.nameEvsaEntry:
          add("VarId", reader.uint16(h + 4), hexNumber);
          break;
        default:
          add("VarId", reader.uint16(h + 6), hexNumber);
          add("GuidId", reader.uint16(h + 4), hexNumber);
          add("Attributes", reader.uint32(h + 8), (value) => bits(value, EVSA_ATTRIBUTE_BITS));
      }
      const checksum = evsaChecksum(h + 1, nodeRange(node).end, reader);
      if (checksum !== undefined) fields.push(field(L("Checksum"), checksumText(checksum)));
      break;
    }

    case "nvarEntry":
      fields.push(...nvarFields(node, reader));
      break;

    // Every DVAR field is stored as its complement; these are the values.
    case "dvarStore": {
      const flags = reader.uint8(h + 8);
      if (flags !== undefined) fields.push(field("Store flags", hexNumber(0xff - flags)));
      break;
    }

    case "dvarEntry":
      fields.push(...dvarFields(node, reader));
      break;

    case "nvarGuidStore":
      fields.push(
        field("GUIDs", `${Math.floor((node.body.end - node.body.start) / NVAR.guidSize)}`)
      );
      break;

    case "slicData":
      switch (node.subtype) {
        case Sub.pubkeySlicData:
          add("Key type", reader.uint8(h + 8), hexNumber);
          add(L("Version"), reader.uint8(h + 9), hexNumber);
          add("Algorithm", reader.uint32(h + 12), hexNumber);
          add("Bit length", reader.uint32(h + 20), hexNumber);
          add("Exponent", reader.uint32(h + 24), hexNumber);
          break;
        case Sub.markerSlicData: {
          add(L("Version"), reader.uint32(h + 8), hexNumber);
          const oemId = reader.bytesAt(h + 12, 6);
          if (oemId !== undefined) fields.push(field("OEM ID", asciiText(oemId)));
          const tableId = reader.bytesAt(h + 18, 8);
          if (tableId !== undefined) fields.push(field("OEM table ID", asciiText(tableId)));
          // The parser only accepts the known flag, so its word is the value.
          const flag = reader.uint64Bits(h + 26);
          if (flag !== undefined) {
            fields.push(
              field("Windows flag", flag === 0x2053_574f_444e_4957n ? "WINDOWS" : hexNumber(flag))
            );
          }
          add("SLIC version", reader.uint32(h + 34), hexNumber);
          break;
        }
      }
      break;

    // Read as leaves in the reference: nothing to add to the common fields.
    case "fdcStore":
    case "cmdbStore":
    case "sysFEntry":
    case "uefiImage":
    case "freeSpace":
    case "nonUEFIData":
    case "startupApData":
      break;

    // Padding the parser named for the ITE image it opens on lists every image.
    case "padding":
      // With a row per image, the rows say it.
      if (isECFirmwarePadding(node) && !node.children.some((child) => child.kind === "ecImage")) {
        fields.push(...iteFields(node, reader));
      }
      break;

    // A map region has no header: the map says where it is and what type it is,
    // and the type is the common "GUID" field. What the region holds is read
    // where its type is understood.
    case "flashDeviceMapRegion": {
      // A version table's values are its Entries table, as an identity area's are
      // (`bvdtEntriesTable`).
      if (
        node.guid !== undefined &&
        guidEquals(node.guid, FlashDeviceMap.ecFirmware) &&
        !node.children.some((child) => child.kind === "ecImage")
      ) {
        fields.push(...iteFields(node, reader));
      }
      break;
    }

    // Read in `buildNodeDetail`, which has the block the image sits in.
    case "ecImage":
      break;

    // What a part is, its name says; where it lies, the common fields.
    case "ecImagePart":
      break;

    // What the area holds is read with the whole chip read, in the run-time data
    // tables (`withECRuntimeData`).
    case "ecRuntimeArea":
      break;

    // Read again: the node keeps only its name.
    case "picture": {
      const picture = readPicture(node.body.start, node.body.end, reader, true);
      if (picture === undefined) break;
      fields.push(
        field(
          L("Format"),
          picture.variant === undefined
            ? pictureFormatName(picture.format)
            : `${pictureFormatName(picture.format)} (${picture.variant})`
        )
      );
      fields.push(field(L("Picture size"), `${picture.width} × ${picture.height}`));
      // An animation says how long it is; the panel plays it.
      if (picture.frames !== undefined && picture.frames > 1) {
        fields.push(field(L("Frames"), `${picture.frames}`));
      }
      // A BMP whose header asks for more than its section holds: the rows past the
      // end are missing from the image.
      if (picture.declaredLength !== undefined) {
        fields.push(
          field(
            L("Declared size"),
            L("%1$@ — the section ends earlier", sizeText(picture.declaredLength)),
            true
          )
        );
      }
      break;
    }

    // Records are written after one another, the one before marked replaced; how many of each
    // is what the store says of itself.
    // Read in `buildDetailRows`, which has the whole map (`amdFirmwareDetail`).
    case "amdEFS":
    case "amdDirectory":
    case "amdFirmwareEntry":
      break;

    // Lenovo's DMI store: its fields are read from the store as a whole, in the format's
    // own terms, not from one row's bytes (`withLenovoDMI`).
    case "lenovoDMIStore":
    case "ldbgLog":
    case "ldbgEntry":
    case "lenvBlock":
    case "lenvEntry":
      break;

    // Acer's DMI area: its fields are read off the block as a whole, in `acerDMIDetail`,
    // not from one row's bytes.
    case "acerDMIStore":
      break;

    // Panasonic's DMI area is read in `panasonicDMIDetail`; a record's header is its length and
    // its checksum.
    case "panasonicDMIStore":
      break;
    case "panasonicDMIRecord":
      fields.push(...panasonicDMIRecordFields(node, reader));
      break;

    // Insyde's `$DMI` store is read in `insydeDMIDetail`; a record's header names the SMBIOS
    // field it writes.
    case "insydeDMIStore":
      break;
    case "insydeDMIRecord":
      fields.push(...insydeDMIRecordFields(node, reader));
      break;

    // A field of an identity area: its value, read from its own bytes as the area writes it.
    case "dmiField": {
      const text = dmiFieldTextOf(node, reader);
      if (text !== undefined) fields.push(field(L("Value"), text.length === 0 ? "—" : text));
      break;
    }

    // Its header is the table; the platform and the count are what the blocks say of
    // themselves. The table itself is read in `buildDetailRows`' caller.
    case "biosGuardUpdate": {
      const read = biosGuardLayout(reader, node.header.start);
      if (read.ok) {
        fields.push(field(L("Platform"), read.layout.platform));
        fields.push(field(L("Blocks"), `${read.layout.blocks.length}`));
        fields.push(field(L("BIOS region"), sizeText(regionSize(read.layout))));
      }
      break;
    }

    // A stretch of the assembled region, with no header of its own.
    case "biosGuardEntry":
      break;

    case "gpnvStore": {
      const records = node.children.filter((child) => child.kind === "gpnvRecord");
      const current = records.filter((record) => record.subtype === 1).length;
      fields.push(field(L("Current entries"), `${current}`));
      fields.push(field(L("Superseded entries"), `${records.length - current}`));
      break;
    }

    case "gpnvRecord": {
      fields.push(field(L("State"), node.subtype === 1 ? L("Current") : L("Superseded")));
      const body = reader.bytes(node.body);
      const key = node.name === "OA30" && body !== undefined ? gpnvProductKey(body) : undefined;
      if (key !== undefined) fields.push(field(L("Windows product key"), key));
      break;
    }

    // A layout read off HP's dumps, not a published one: the digest is shown, and checked
    // in the table of signed ranges only where its span is known.
    case "hpSignatureBlock": {
      const block = readHPSignatureBlock(node.header.start, reader.count, reader);
      if (block === undefined) break;
      fields.push(field("Version", `${block.version}`));
      fields.push(
        field(L("Signature"), `${hpSignatureName(block)} (${hexNumber(block.signatureLength)})`)
      );
      fields.push(field(L("BIOS version"), block.biosVersion));
      fields.push(field(L("Date"), hpSignatureDate(block)));
      if (block.identifier !== undefined) fields.push(field("ID", block.identifier));
      if (block.digest !== undefined) {
        fields.push(field(L("Digest"), hexBytes(block.digest).replaceAll(" ", "")));
      }
      break;
    }

    // Read again, as a picture is.
    case "sound": {
      const sound = readSound(node.body.start, node.body.end, reader);
      if (sound === undefined) break;
      fields.push(field(L("Format"), `WAV (${soundEncodingName(sound)})`));
      fields.push(field(L("Sample rate"), L("%1$@ Hz", `${sound.sampleRate}`)));
      fields.push(field(L("Bits per sample"), `${sound.bitsPerSample}`));
      fields.push(field(L("Channels"), `${sound.channels}`));
      const duration = soundDuration(sound);
      if (duration !== undefined) {
        // Tenths, with the separator the language writes: the translation, not the
        // browser's region, decides it.
        const tenths = Math.round(duration * 10);
        fields.push(
          field(L("Duration"), L("%1$@.%2$@ s", `${Math.floor(tenths / 10)}`, `${tenths % 10}`))
        );
      }
      break;
    }

    // What UEFITool's FIT tab says of the structure, in the header's own words:
    // the fields are Intel's names, and stay in them.
    case "fitComponent": {
      const kind = node.subtype === undefined ? undefined : fitComponentKindOf(node.subtype);
      const header =
        kind === undefined ? undefined : readFITComponentHeader(kind, node.body.start, reader);
      if (header === undefined) break;
      switch (header.kind) {
        case "table":
          fields.push(field("Entries", `${header.rows}`));
          break;
        case "acm":
          fields.push(
            field("Module subtype", acmSubtypeName(header.subtype) ?? hexNumber(header.subtype))
          );
          fields.push(field("Header version", hexNumber(header.headerVersion)));
          fields.push(field("Chipset ID", hexNumber(header.chipsetID)));
          fields.push(field(L("Date"), header.date));
          fields.push(field("ACM SVN", `${header.svn}`));
          break;
        case "keyManifest":
          fields.push(field("Version", hexNumber(header.version)));
          fields.push(field("KM version", hexNumber(header.kmVersion)));
          fields.push(field("KM SVN", `${header.svn}`));
          fields.push(field("KM ID", hexNumber(header.id)));
          break;
        case "bootPolicy":
          fields.push(field("Version", hexNumber(header.version)));
          fields.push(field("BPM revision", `${header.revision}`));
          fields.push(field("BP SVN", `${header.svn}`));
          fields.push(field("ACM SVN", `${header.acmSVN}`));
          break;
      }
      break;
    }
  }
  return fields;
}

/**
 * What an EC image row adds: who made it, what it says it is, how long it is, and
 * which earlier image in the block it copies. Read again from the block the image
 * sits in, since a copy is told by the images before it.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.ecImageFields
 */
function ecImageFields(node: UEFINode, image: UEFIImage, reader: ImageReader): DetailField[] {
  const block = node.id.length === 0 ? undefined : image.node(node.id.slice(0, -1));
  if (block === undefined) return [];
  const start = nodeRange(node).start;
  const found = allECImages(block.body, reader).find((one) => one.start === start);
  if (found === undefined) return [];
  const fields: DetailField[] = [];
  if (found.vendor.kind === "ite") {
    fields.push(field(L("Vendor"), "ITE"));
    fields.push(field("ITE identification", found.vendor.identification));
  } else {
    // Microchip's format, which says nothing of whose chip it is: the format is
    // named, the vendor is not.
    fields.push(field(L("Format"), "PHCM (Microchip MEC)"));
  }
  fields.push(field(L("Written"), sizeText(found.written)));
  if (found.copyOf !== undefined) fields.push(field(L("Copy of"), hexNumber(found.copyOf)));
  return fields;
}

/**
 * One row per ITE image in the node: what it says it is, and where it starts.
 * The firmware's own words, so they read as written.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.iteFields
 */
function iteFields(node: UEFINode, reader: ImageReader): DetailField[] {
  return allITEFirmware(nodeRange(node), reader).map((image) =>
    field("ITE identification", `${image.identification} · ${hexNumber(image.start)}`)
  );
}

// MARK: - How full a variable store is

/**
 * The panel's own reading of a store, so it translates: how much of it is
 * written, how much is left, and what its entries still count for.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.fillFields
 */
function fillFields(fill: NvramStoreFill): DetailField[] {
  return [
    field(L("In use"), `${sizeText(fillUsed(fill))} · ${fillPercentUsed(fill)}\u00a0%`),
    field(L("Free space"), sizeText(fill.free)),
    field(L("Current entries"), `${fill.current}`),
    field(L("Superseded entries"), `${fill.superseded}`),
    field(L("Deleted entries"), `${fill.deleted}`),
  ];
}

// MARK: - What a flash descriptor adds

/**
 * The rows a descriptor has beyond its header: the vector it opens with, the
 * chipset its layout is, what the straps say where they are read — the bit that
 * soft-disables the ME, the GPR0 range, the eSPI clock — and what its component
 * section says about the chips —
 * how large, how fast, and which opcodes the chipset will not send them. Where
 * the regions lie, and what the masters may touch, are grids, and are in
 * `descriptorTables`.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.descriptorFields
 */
function descriptorFields(descriptor: DescriptorInfo, imageSize: number): DetailField[] {
  const fields: DetailField[] = [];
  if (descriptor.reservedVector.length > 0) {
    fields.push(field("Reserved vector", hexBytes(descriptor.reservedVector)));
  }
  // Told from the layout, not stated; a layout the rules do not know is read as
  // the nearest one, and says so.
  const series = generationSeries(descriptor.generation);
  const codeName = generationCodeName(descriptor.generation);
  let chipset = series === undefined ? codeName : L("%1$@ (%2$@ series)", codeName, series);
  if (!descriptor.isGenerationCertain) chipset = L("%1$@, assumed", chipset);
  fields.push(field(L("Chipset"), chipset));
  // The one strap bit with a settled meaning. Set, it is the reason an ME that is
  // otherwise whole does not run, so it reads as a state.
  const meDisable = descriptor.straps?.meDisable;
  if (meDisable !== undefined) {
    fields.push(
      tonedField(
        L("%1$@ bit", meDisable.name),
        meDisable.isSet ? L("Set — the ME is soft-disabled") : L("Not set", { context: "bit" }),
        meDisable.isSet ? "caution" : "standard"
      )
    );
  }
  // A range the chipset keeps the host from writing — coreboot puts the ME region
  // under it — is the other reason a region the masks open cannot be written from
  // the OS.
  const gpr0 = descriptor.straps?.gpr0;
  if (gpr0 !== undefined) {
    fields.push(
      tonedField("GPR0", gpr0Text(gpr0), isProtectedRangeOn(gpr0) ? "caution" : "standard")
    );
  }

  if (descriptor.component !== undefined) {
    fields.push(...componentFields(descriptor.component, imageSize));
  }
  const espi = descriptor.straps?.espiClock;
  if (espi !== undefined) {
    fields.push(
      field(
        L("eSPI clock"),
        espi.clock.megahertz === undefined
          ? L("Unknown (code %1$@)", espi.clock.code)
          : L("%1$@ MHz", espi.clock.megahertz.join("/"))
      )
    );
  }
  return fields;
}

/**
 * What the component section says about the chips.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.componentFields
 */
function componentFields(component: DescriptorComponent, imageSize: number): DetailField[] {
  const fields: DetailField[] = [];
  // The chips the image was laid out across, end to end. A dump of another
  // length is one chip of two, or a read of the wrong size.
  const sizes = component.chipSizes
    .map((size) => (size === undefined ? L("Reserved") : capacityText(size)))
    .join(" + ");
  const total = component.chipSizes.reduce<number>((sum, size) => sum + (size ?? 0), 0);
  const mismatch = !component.chipSizes.includes(undefined) && total !== imageSize;
  fields.push(
    field(
      L("Flash chip sizes"),
      mismatch ? L("%1$@ — the dump is %2$@", sizes, capacityText(imageSize)) : sizes,
      mismatch
    )
  );
  const first = component.chipSizes[0];
  if (component.chipSizes.length === 2 && first !== undefined) {
    fields.push(field(L("Second chip starts at"), hexNumber(first)));
  }
  fields.push(field(L("Read ID and status clock"), clockText(component.readIDClock)));
  fields.push(field(L("Write and erase clock"), clockText(component.writeEraseClock)));
  fields.push(
    field(
      L("Fast read clock"),
      component.fastReadClock === undefined ? L("Off") : clockText(component.fastReadClock)
    )
  );
  fields.push(
    field(
      L("Forbidden opcodes"),
      component.invalidInstructions.length === 0
        ? L("None")
        : hexBytes(Uint8Array.from(component.invalidInstructions))
    )
  );
  return fields;
}

/**
 * A protected range as where it runs and what it refuses.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.gpr0Text
 */
function gpr0Text(range: DescriptorProtectedRange): string {
  // The register's limit is its last byte already: first–last, the way `hexExtent` writes a
  // half-open range.
  const span = `${hexNumber(range.start)}–${hexNumber(range.end)}`;
  if (range.readProtected && range.writeProtected) return L("%1$@: reads and writes refused", span);
  if (range.writeProtected) return L("%1$@: writes refused", span);
  if (range.readProtected) return L("%1$@: reads refused", span);
  return L("Off");
}

/**
 * A clock as the bench says it, or the code when the generation reserves it.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.clockText
 */
function clockText(clock: DescriptorClock): string {
  if (clock.megahertz === undefined) return L("Reserved (code %1$@)", clock.code);
  return L("%1$@ MHz", clock.megahertz.join("/"));
}

/**
 * A chip's size in the unit it is sold by.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.capacityText
 */
function capacityText(bytes: number): string {
  if (bytes > 0 && bytes % 0x10_0000 === 0) return L("%1$@ MB", bytes / 0x10_0000);
  if (bytes > 0 && bytes % 0x400 === 0) return L("%1$@ KB", bytes / 0x400);
  return sizeText(bytes);
}

/**
 * The five grids: where each region lies, the masks each master carries, what
 * the BIOS master may do to each region, the flash chips this firmware was built to
 * drive, and the PCH strap words.
 *
 * The regions are in the tree as well, as this node's siblings — but the tree
 * shows where a region *is*, and this shows what the descriptor *says*, which is
 * the thing being checked when the two disagree.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.descriptorTables
 */
function descriptorTables(descriptor: DescriptorInfo, imageSize: number): DetailTable[] {
  const tables: DetailTable[] = [];
  // Its own region is this node.
  const regions = descriptor.regions.filter((region) => region.type !== "descriptor");
  if (regions.length > 0) {
    tables.push({
      title: L("Region table"),
      symbol: "square.split.2x2",
      columns: [L("Region"), L("Base"), L("Limit")],
      rows: regions.map((region) => [
        cell(regionLabel(region.type)),
        cell(hexNumber(region.base)),
        cell(hexNumber(region.limit)),
      ]),
    });
  }
  const mask = (value: number) => `0x${bareHexNumber(value).padStart(descriptor.maskDigits, "0")}`;
  if (descriptor.masters.length > 0) {
    tables.push({
      title: L("Region access settings"),
      symbol: "key",
      columns: [L("Master"), L("Read"), L("Write")],
      rows: descriptor.masters.map((master) => [
        cell(master.name),
        cell(mask(master.read)),
        cell(mask(master.write)),
      ]),
    });
  }
  if (descriptor.biosAccess.length > 0) {
    // The masks are a grid of facts; what they add up to is the question a bench asks
    // first — is this an image that lets the host rewrite the whole chip, or one that
    // holds it in? It is a sign and not the End of Manufacturing setting: early Flash
    // Image Tool versions did not touch the masks when that setting changed, so the line
    // says "usually" and never that the two agree.
    const open = descriptor.biosAccess.every((access) => access.read && access.write);
    tables.push({
      title: L("BIOS access table"),
      symbol: "lock.shield",
      columns: [L("Region"), L("Read"), L("Write")],
      rows: descriptor.biosAccess.map((access) => [
        cell(access.region),
        permission(access.read),
        permission(access.write),
      ]),
      note: open
        ? L("The host may read and write every region, as a service image is usually built.")
        : L(
            "Access is narrowed: the host may not read and write every region, as a production image is usually built."
          ),
    });
  }
  if (descriptor.chips.length > 0) {
    const declared = descriptor.component?.chipSizes ?? [];
    const declaredSizes = declared.filter((one): one is number => one !== undefined);
    const smallest =
      declared.length === 1
        ? imageSize
        : declaredSizes.length > 0
          ? Math.min(...declaredSizes)
          : undefined;
    tables.push({
      title: L("Flash chips in VSCC table"),
      symbol: "cpu",
      columns: [L("JEDEC ID"), L("Chip"), L("Size"), L("Source")],
      rows: descriptor.chips.map((chip) => {
        // With one chip the dump is that chip's, so a smaller chip cannot be
        // the one it came from. With several the split is the descriptor's,
        // and a chip smaller than the smallest of them cannot stand in for
        // any of them.
        const bytes = chip.sizeKB === undefined ? undefined : chip.sizeKB << 10;
        const invalid = bytes !== undefined && smallest !== undefined && bytes < smallest;
        return [
          cell(bareHexNumber(chip.jedecId, { digits: 6 })),
          cell(
            chip.name ??
              (chip.vendor === undefined ? L("Unknown") : L("Unknown (%1$@)", chip.vendor))
          ),
          { text: bytes === undefined ? "" : capacityText(bytes), tone: invalid ? "no" : "plain" },
          // Names of the projects the table was read from, as they call
          // themselves, in every language.
          cell(chip.source === undefined ? "" : SOURCE_NAMES[chip.source]),
        ];
      }),
    });
  }
  if (descriptor.straps !== undefined) tables.push(strapTable(descriptor.straps));
  if (descriptor.processorStraps !== undefined) {
    tables.push(processorStrapTable(descriptor.processorStraps));
  }
  if (descriptor.pmcStraps !== undefined) tables.push(pmcTable(descriptor.pmcStraps));
  if (descriptor.mip !== undefined) {
    tables.push(mipTable(descriptor.mip));
    const dbc = mipDbcStraps(descriptor.mip);
    if (dbc !== undefined) tables.push(dbcTable(dbc));
  }
  if (descriptor.registerReadings.length > 0) {
    tables.push(descriptorRegisterTable(descriptor.registerReadings));
  }
  if (descriptor.oemSection.some((byte) => byte !== 0xff)) {
    tables.push(oemSectionTable(descriptor));
  }
  return tables;
}

/**
 * What one strap word is where the chipset's layout of the section is not at hand — a
 * length no tool at hand carries, or a section from before the layout was written down.
 * The bit that soft-disables the ME, and the two fields the engine reads by word, are
 * all there is to say.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.strapMeaning
 */
function strapMeaning(index: number, straps: DescriptorStraps): string {
  if (straps.meDisable !== undefined && straps.meDisable.word === index) {
    return L(
      "%1$@ in bit %2$@; the other bits unknown",
      straps.meDisable.name,
      `${straps.meDisable.bit}`
    );
  }
  if (straps.espiClock?.word === index) return L("eSPI clock in bits 3–5; the other bits unknown");
  if (straps.gpr0?.word === index) return L("GPR0, the whole word");
  return L("Unknown");
}

/** A word's eight hex digits, as a strap section's raw rows write it. */
const wordHex = (word: number): string => hexNumber(word, { digits: 8 });

/** A field's bits as the tables write them: one number, or the first and the last. */
const bitsText = (low: number, high: number): string =>
  low === high ? `${low}` : `${low}–${high}`;

/** A strap row on its way to a table: the word and the bit that order it. */
interface StrapRow {
  readonly word: number;
  readonly bit: number;
  readonly isSet: boolean;
  readonly cells: readonly DetailCell[];
}

/**
 * The rows of a fielded strap section cut into one section per word, its line naming
 * the word, what its fields share, the word's address and how many of its fields the
 * build set.
 */
function strapSections(
  rows: readonly StrapRow[],
  prefix: string,
  base: number,
  groups: ReadonlyMap<number, string | undefined>
): DetailTableSection[] {
  const sections: DetailTableSection[] = [];
  let start = 0;
  while (start < rows.length) {
    const word = rows[start]?.word ?? 0;
    let end = start;
    while (end < rows.length && rows[end]?.word === word) end += 1;
    const name = `${prefix}${word}`;
    const address = base + word * 4;
    const set = rows.slice(start, end).filter((row) => row.isSet).length;
    sections.push({
      title: name,
      subtitle: groups.get(word),
      start,
      end,
      target: { kind: "range", start: address, end: address + 4, name },
      address: hexNumber(address),
      note: set === 0 ? undefined : L("Non-default: %1$@", `${set}`),
    });
    start = end;
  }
  return sections;
}

/** What each word's fields share, by word. */
function wordGroups(readings: readonly StrapReading[]): Map<number, string | undefined> {
  const groups = new Map<number, string | undefined>();
  for (const word of new Set(readings.map((one) => one.field.word))) {
    groups.set(
      word,
      strapGroupOf(readings.filter((one) => one.field.word === word).map((one) => one.field))
    );
  }
  return groups;
}

const byWordAndBit = (one: StrapRow, other: StrapRow): number =>
  one.word - other.word || one.bit - other.bit;

/**
 * The strap section, one row per field where the chipset's layout of the section is at
 * hand — the tool's name for the field, the bits it takes, what this image holds there
 * and what the tool builds it with — and one row per word where it is not, the words
 * then standing as the numbers they are.
 *
 * The fields fall into a section per word, folded: seventy words of a dozen fields each
 * are a list nobody reads whole, and the word is what a reader looks for. A section's
 * line names the word, what its fields have in common (the tool names its words by
 * offset only), and the word's address, which outlines its four bytes in the dump,
 * where two boards' straps are compared. A value the build set away from the tool's
 * default is drawn in bold, and a folded line says how many of its fields are so.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.strapTable
 */
function strapTable(straps: DescriptorStraps): DetailTable {
  const readings = straps.fields;
  if (readings === undefined) {
    const rows: DetailCell[][] = [];
    const targets: DetailTableTarget[] = [];
    straps.words.forEach((word, index) => {
      const name = `PCHSTRP${index}`;
      const address = straps.base + index * 4;
      rows.push([
        cell(name),
        cell(hexNumber(address)),
        cell(wordHex(word)),
        cell(strapMeaning(index, straps)),
      ]);
      targets.push({ kind: "range", start: address, end: address + 4, name });
    });
    return {
      title: L("PCH straps"),
      symbol: "slider.horizontal.3",
      columns: [L("Strap"), L("Offset"), L("Value"), L("Meaning")],
      rows,
      rowTargets: targets,
      linkColumn: 1,
      // Seventy words and more, of which the fields above have already said what is
      // known: folded, it leaves the rest of the detail in view.
      startsFolded: true,
    };
  }
  const rows: StrapRow[] = readings.map((reading) => ({
    word: reading.field.word,
    bit: reading.field.low,
    isSet: isStrapSet(reading),
    cells: [
      cell(strapLocalName(reading.field.name)),
      cell(bitsText(reading.field.low, reading.field.high)),
      { text: hexNumber(reading.value), tone: "plain", isStrong: isStrapSet(reading) },
      cell(reading.field.defaultValue === undefined ? "" : hexNumber(reading.field.defaultValue)),
    ],
  }));
  // The bit that soft-disables the ME is not one of the layout's fields — the tool calls
  // the bits around it spare or reserved — so its row is added here, under the name
  // ifdtool and me_cleaner give it, and it has no default of the tool's to compare against.
  const bit = straps.meDisable;
  if (bit !== undefined && bit.word < straps.words.length) {
    rows.push({
      word: bit.word,
      bit: bit.bit,
      isSet: false,
      cells: [cell(bit.name), cell(`${bit.bit}`), cell(bit.isSet ? "0x1" : "0x0"), cell("")],
    });
  }
  // A word the table names no field of still has its value: the section belongs to the
  // descriptor, not to the table, and a table that states only part of one must not hide
  // the rest.
  const covered = new Set(rows.map((row) => row.word));
  straps.words.forEach((word, index) => {
    if (covered.has(index)) return;
    rows.push({
      word: index,
      bit: -1,
      isSet: false,
      cells: [cell(`PCHSTRP${index}`), cell(""), cell(hexNumber(word)), cell("")],
    });
  });
  rows.sort(byWordAndBit);
  return {
    title: L("PCH straps"),
    symbol: "slider.horizontal.3",
    columns: [L("Field"), L("Bits"), L("Value"), L("Default")],
    rows: rows.map((row) => row.cells),
    startsFolded: true,
    sections: strapSections(rows, "PCHSTRP", straps.base, wordGroups(readings)),
  };
}

/**
 * The CPU straps — the words the processor reads at power-on before it lets the chipset
 * go: the strap section the classic third map word points at, or the message in the
 * descriptor's MIP area from Tiger Point on. The message's fields carry the tool's own
 * names ("Disable Hyperthreading") and option words, so its values read as its panel
 * shows them; the older sections carry only identifiers.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.processorStrapTable
 */
function processorStrapTable(straps: DescriptorProcessorStraps): DetailTable {
  const title = L("CPU straps");
  const readings = straps.fields;
  if (readings === undefined) {
    const rows: DetailCell[][] = [];
    const targets: DetailTableTarget[] = [];
    straps.words.forEach((word, index) => {
      const name = `CPUSTRP${index}`;
      const address = straps.base + index * 4;
      rows.push([cell(name), cell(hexNumber(address)), cell(wordHex(word)), cell(L("Unknown"))]);
      targets.push({ kind: "range", start: address, end: address + 4, name });
    });
    return {
      title,
      symbol: "cpu",
      columns: [L("Strap"), L("Offset"), L("Value"), L("Meaning")],
      rows,
      rowTargets: targets,
      linkColumn: 1,
      startsFolded: true,
    };
  }
  const rows: StrapRow[] = readings
    .map((reading) => ({
      word: reading.field.word,
      bit: reading.field.low,
      isSet: isStrapSet(reading),
      cells: [
        cell(reading.field.label ?? strapLocalName(reading.field.name)),
        cell(bitsText(reading.field.low, reading.field.high)),
        // The tool's own word for the value where it states one — "Yes", "All Cores
        // Active" — and the number otherwise.
        {
          text: reading.field.options?.get(reading.value) ?? hexNumber(reading.value),
          tone: "plain" as const,
          isStrong: isStrapSet(reading),
        },
        // The message states no default: the dash says the column has nothing to
        // compare against, rather than leaving it blank.
        cell(
          reading.field.defaultValue === undefined ? "—" : hexNumber(reading.field.defaultValue)
        ),
      ],
    }))
    .sort(byWordAndBit);
  return {
    title,
    symbol: "cpu",
    columns: [L("Field"), L("Bits"), L("Value"), L("Default")],
    rows: rows.map((row) => row.cells),
    startsFolded: true,
    sections: strapSections(rows, "CPUSTRP", straps.base, wordGroups(readings)),
  };
}

/**
 * The PMC soft straps — the MIP area's PMC and CPU block before the CPU message that
 * ends it — under the tool's own names for the length the block's remainder states.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.pmcTable
 */
function pmcTable(pmc: DescriptorPMCSection): DetailTable {
  const rows: DetailCell[][] = [];
  const targets: DetailTableTarget[] = [];
  for (const reading of pmc.fields) {
    const address = pmc.base + reading.field.word * 4;
    rows.push([
      cell(reading.field.label ?? strapLocalName(reading.field.name)),
      cell(bitsText(reading.field.low, reading.field.high)),
      {
        text: reading.field.options?.get(reading.value) ?? hexNumber(reading.value),
        tone: "plain",
        isStrong: isStrapSet(reading),
      },
      cell(reading.field.defaultValue === undefined ? "" : hexNumber(reading.field.defaultValue)),
    ]);
    targets.push({ kind: "range", start: address, end: address + 4, name: reading.field.name });
  }
  return {
    title: L("PMC straps"),
    symbol: "cpu",
    columns: [L("Field"), L("Bits"), L("Value"), L("Default")],
    rows,
    rowTargets: targets,
    startsFolded: true,
  };
}

/**
 * The MIP area's block table: what each block is and where the entry places it. The
 * payload's own fields are in the tables after it, under the names the same tool gives
 * them.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.mipTable
 */
function mipTable(mip: DescriptorMIPTable): DetailTable {
  return {
    title: L("MIP table"),
    symbol: "list.bullet.rectangle",
    columns: [L("Block"), L("Offset"), L("Length")],
    rows: mip.blocks.map((block) => [
      cell(mipBlockName(block.type)),
      cell(hexNumber(block.offset)),
      cell(`${block.length}`),
    ]),
  };
}

/**
 * The tool's names for the two block types a MIP table carries on the generations at
 * hand; a type it has not named is shown as its number.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.mipBlockName
 * @upstream-differs "Block %1$@", where upstream's key carries a `%1$d` its formatter does not fill
 */
function mipBlockName(type: number): string {
  switch (type) {
    case 0:
      return L("CSE DbC configuration");
    case 1:
      return L("PMC and CPU soft straps");
    default:
      return L("Block %1$@", `${type}`);
  }
}

/** @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.dbcTable */
function dbcTable(dbc: DescriptorDBCStraps): DetailTable {
  const rows: DetailCell[][] = [];
  const targets: DetailTableTarget[] = [];
  for (const reading of dbc.fields) {
    const address = dbc.base + reading.field.word * 4;
    rows.push([
      cell(reading.field.label ?? strapLocalName(reading.field.name)),
      cell(bitsText(reading.field.low, reading.field.high)),
      cell(hexNumber(reading.value)),
      cell(hexNumber(address)),
    ]);
    targets.push({ kind: "range", start: address, end: address + 4, name: reading.field.name });
  }
  return {
    title: L("DbC straps"),
    symbol: "cable.connector",
    columns: [L("Field"), L("Bits"), L("Value"), L("Offset")],
    rows,
    rowTargets: targets,
    linkColumn: 3,
  };
}

/**
 * The descriptor's own registers as Flash Image Tool names them — the map words, the
 * flash component's registers, the masters' access masks, the recovery policy and the
 * VSCC/MIP map. One section per register, its address in the section's head; a field
 * with a plain value shows as hex, and a setting the tool enumerates in its own words.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.descriptorRegisterTable
 */
function descriptorRegisterTable(readings: readonly DescriptorRegisterReading[]): DetailTable {
  const rows: DetailCell[][] = [];
  const sections: DetailTableSection[] = [];
  for (const reading of readings) {
    const start = rows.length;
    for (const one of reading.register.fields) {
      const word = Math.floor(one.bitOffset / 32);
      const inWord = one.bitOffset % 32;
      const value = reading.words[word];
      if (value === undefined || one.count <= 0 || one.count > 32 || inWord + one.count > 32)
        continue;
      const shifted = Math.floor((value >>> 0) / 2 ** inWord);
      const fieldValue = one.count >= 32 ? shifted >>> 0 : shifted % 2 ** one.count;
      rows.push([
        cell(one.label ?? strapLocalName(one.name)),
        cell(bitsText(inWord, inWord + one.count - 1)),
        cell(one.options?.get(fieldValue) ?? hexNumber(fieldValue)),
      ]);
    }
    const end = rows.length;
    if (end === start) continue;
    const length = reading.register.words * 4;
    sections.push({
      title: reading.register.name,
      // Upstream spells the count in English in every language.
      subtitle: reading.register.words === 1 ? "1 word" : `${reading.register.words} words`,
      start,
      end,
      target: {
        kind: "range",
        start: reading.base,
        end: reading.base + length,
        name: reading.register.name,
      },
      address: hexNumber(reading.base),
    });
  }
  return {
    title: L("Descriptor registers"),
    symbol: "cpu",
    columns: [L("Field"), L("Bits"), L("Value")],
    rows,
    startsFolded: true,
    sections,
  };
}

/**
 * The OEM section — `0x100` bytes at `0xF00` — in rows of sixteen, where the board's
 * maker keeps a serial, a version string or a signature. It is the one part of the
 * descriptor Intel lays nothing out in, and erased on most boards; the table is shown
 * only where something is written.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.oemSectionTable
 */
function oemSectionTable(descriptor: DescriptorInfo): DetailTable {
  const base =
    (descriptor.regions.find((region) => region.type === "descriptor")?.base ?? 0) + 0x0f00;
  const rows: DetailCell[][] = [];
  const targets: DetailTableTarget[] = [];
  for (let start = 0; start < descriptor.oemSection.length; start += 16) {
    const bytes = descriptor.oemSection.subarray(
      start,
      Math.min(start + 16, descriptor.oemSection.length)
    );
    const address = base + start;
    rows.push([cell(hexNumber(address)), cell(hexBytes(bytes))]);
    targets.push({
      kind: "range",
      start: address,
      end: address + bytes.length,
      name: hexNumber(address),
    });
  }
  return {
    title: L("OEM section"),
    symbol: "square.grid.4x3.fill",
    columns: [L("Offset"), L("Bytes")],
    rows,
    rowTargets: targets,
    linkColumn: 0,
  };
}

/** The project that named a VSCC chip, as it calls itself. */
const SOURCE_NAMES: Readonly<Record<DescriptorChipSource, string>> = {
  uefiTool: "UEFITool",
  linux: "Linux",
  flashrom: "flashrom",
};

// MARK: - NVRAM helpers

/** The VSS variable attribute bits, in the reference parser's words. */
const NVRAM_ATTRIBUTE_BITS: readonly (readonly [number, string])[] = [
  [0x0000_0001, "NonVolatile"],
  [0x0000_0002, "BootService"],
  [0x0000_0004, "Runtime"],
  [0x0000_0008, "HwErrorRecord"],
  [0x0000_0010, "AuthWrite"],
  [0x0000_0020, "TimeBasedAuthWrite"],
  [0x0000_0040, "AppendWrite"],
  [0x8000_0000, "AppleChecksum"],
];

/**
 * What an NVAR entry's header and extended header say (§9). The GUID is the
 * common "GUID" field — the parser found it, in the entry or in the store's
 * table, or took it from the chain for a later link.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.nvarFields
 */
function nvarFields(node: UEFINode, reader: ImageReader): DetailField[] {
  const h = node.header.start;
  const fields: DetailField[] = [];
  const attributes = reader.uint8(h + 9);
  if (attributes === undefined) return fields;
  fields.push(field("Attributes", bits(attributes, NVAR_ATTRIBUTE_BITS)));
  // `next` is relative to the entry; the row says where it lands.
  const next = reader.uint24(h + 6);
  if (next !== undefined && next !== NVAR.noNext)
    fields.push(field("Next entry", hexNumber(h + next)));
  // An entry that names its GUID by index carries the index right after the
  // header — on a valid entry that is not a later link.
  if (
    (attributes & NVAR.valid) !== 0 &&
    (attributes & NVAR.dataOnly) === 0 &&
    (attributes & NVAR.localGuid) === 0
  ) {
    const index = reader.uint8(h + NVAR.headerSize);
    if (index !== undefined) fields.push(field("GUID index", `${index}`));
  }

  // The extended header is the entry's tail: its attributes first, then a
  // timestamp and a hash when the variable is time-authenticated, and the
  // checksum and the header's own size last.
  const tail = node.tail;
  const tailSize = tail.end - tail.start;
  const extended = tailSize >= NVAR.extendedHeaderMinimum ? reader.uint8(tail.start) : undefined;
  if (extended === undefined) return fields;
  fields.push(field("Extended attributes", bits(extended, NVAR_EXTENDED_ATTRIBUTE_BITS)));
  if ((extended & NVAR.extendedTimeBased) !== 0 && tailSize >= 1 + NVAR.timestampSize + 2) {
    const timestamp = reader.uint64(tail.start + 1);
    if (timestamp !== undefined) {
      fields.push(field("Timestamp", hexNumber(timestamp)));
      const hashEnd = 1 + NVAR.timestampSize + NVAR.hashSize + 2;
      if ((attributes & NVAR.dataOnly) === 0 && tailSize >= hashEnd) {
        const hash = reader.bytesAt(tail.start + 1 + NVAR.timestampSize, NVAR.hashSize);
        if (hash !== undefined) {
          fields.push(
            field("Hash", [...hash].map((byte) => bareHexNumber(byte, { digits: 2 })).join(""))
          );
        }
      }
    }
  }
  const checksum = nvarChecksumOf(node, reader);
  if (checksum !== undefined) {
    fields.push(
      field(
        L("Checksum"),
        checksumText({
          value: checksum.stored,
          valid: checksum.valid,
          expected: checksum.expected,
        })
      )
    );
  }
  return fields;
}

/** The NVAR attribute bits, in the reference parser's words. */
const NVAR_ATTRIBUTE_BITS: readonly (readonly [number, string])[] = [
  [NVAR.runtime, "Runtime"],
  [NVAR.asciiName, "AsciiName"],
  [NVAR.localGuid, "Guid"],
  [NVAR.dataOnly, "DataOnly"],
  [NVAR.extendedHeader, "ExtHeader"],
  [NVAR.hwErrorRecord, "HwErrorRecord"],
  [NVAR.authWrite, "AuthWrite"],
  [NVAR.valid, "Valid"],
];

/** The NVAR extended attribute bits; the others are unknown. */
const NVAR_EXTENDED_ATTRIBUTE_BITS: readonly (readonly [number, string])[] = [
  [NVAR.extendedChecksum, "Checksum"],
  [NVAR.extendedAuthWrite, "AuthWrite"],
  [NVAR.extendedTimeBased, "TimeBasedAuthWrite"],
];

/** The EVSA data-entry bits: the VSS words, with the extended-header bit. */
const EVSA_ATTRIBUTE_BITS: readonly (readonly [number, string])[] = [
  [0x0000_0001, "NonVolatile"],
  [0x0000_0002, "BootService"],
  [0x0000_0004, "Runtime"],
  [0x0000_0008, "HwErrorRecord"],
  [0x0000_0010, "AuthWrite"],
  [0x0000_0020, "TimeBasedAuthWrite"],
  [0x0000_0040, "AppendWrite"],
  [0x1000_0000, "ExtendedHeader"],
];

/**
 * An EVSA record checks itself the sum-to-zero way, from its stored checksum
 * byte to its end. When the sum is not zero, the byte that would make it zero is
 * `stored - sum` — what the row quotes.
 */
function evsaChecksum(
  checksumOffset: number,
  end: number,
  reader: ImageReader
): { value: number; valid: boolean; expected: number } | undefined {
  const stored = reader.uint8(checksumOffset);
  if (stored === undefined || end <= checksumOffset) return undefined;
  const sum = sum8Of({ start: checksumOffset, end }, reader);
  if (sum === undefined) return undefined;
  return { value: stored, valid: sum === 0, expected: (stored - sum) & 0xff };
}

/** Fixed-size bytes holding an ASCII word, up to the first zero. */
function asciiText(bytes: Uint8Array): string {
  const zero = bytes.indexOf(0);
  return new TextDecoder().decode(zero < 0 ? bytes : bytes.subarray(0, zero));
}

// MARK: - Text

/**
 * A checksum row whose validity the parse-time repairs decide: a repair at the
 * field's own offset says it is wrong and quotes what it should be.
 */
function checksumRow(
  label: string,
  stored: number,
  digits: number,
  repairs: readonly ChecksumRepair[],
  checksumOffset: number
): DetailField {
  const repair = repairs.find((one) => one.offset === checksumOffset);
  return field(
    label,
    checksumText({
      value: stored,
      valid: repair === undefined,
      expected: repair === undefined ? undefined : littleEndian(repair.bytes),
      digits,
    }),
    repair !== undefined
  );
}

function littleEndian(bytes: Uint8Array): number {
  let value = 0;
  for (let index = bytes.length - 1; index >= 0; index--) {
    value = value * 256 + (bytes[index] ?? 0);
  }
  return value;
}

/** The type byte, named by the kind that gives it a meaning. */
function typeText(node: UEFINode): string {
  const subtype = node.subtype;
  if (subtype === undefined) return "";
  switch (node.kind) {
    case "file":
      return fileTypeName(subtype);
    case "section":
      return sectionTypeName(subtype);
    case "volume":
      return `Revision ${subtype}`;
    case "lenvBlock":
      return subtype === 1 ? L("In use", { context: "LENV block" }) : L("Not in use");
    case "region": {
      const type = FLASH_REGIONS[subtype];
      return type === undefined
        ? hexNumber(subtype)
        : `${regionLabel(type)} · ${hexNumber(subtype)}`;
    }
    case "amdDirectory":
      return amdKindName(subtype);
    case "intelImage":
    case "uefiImage":
    case "vssEntry":
    case "sysFEntry":
    case "evsaEntry":
    case "flashMapEntry":
    case "nvarEntry":
    case "dvarEntry":
    case "startupApData":
    case "slicData":
      return subtypeName(itemType(node), subtype) ?? hexNumber(subtype);
    default:
      return hexNumber(subtype);
  }
}

function guidDetailText(guid: EFIGUID): string {
  const known = nameOfGuid(guid);
  return known === undefined ? guidText(guid) : `${guidText(guid)} (${known})`;
}

/**
 * A byte length, in hex and in decimal — `0x800 (2048)` — and `Empty` for none,
 * the word that stands for that everywhere rather than a dash.
 */
/**
 * The header a VSS variable's form carries (`VSSVariable`): the state by its name, the
 * attributes, the sizes, and what the form adds — the authenticated form's count, time
 * stamp and key index, Apple's data CRC, Intel's total size. The vendor GUID is the
 * common "GUID" field.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.vssFields
 */
function vssFields(variable: VSSVariable, reader: ImageReader): DetailField[] {
  const states: Readonly<Record<number, string>> =
    variable.form === "intelLegacy"
      ? { 252: "Valid", 248: "Invalid" }
      : {
          127: "Header valid",
          63: "Added",
          62: "Added, in deleted transition",
          61: "Deleted",
          60: "Deleted",
        };
  const stateName = states[variable.state];
  const fields: DetailField[] = [
    field(
      "State",
      stateName === undefined
        ? hexNumber(variable.state)
        : `${hexNumber(variable.state)} (${stateName})`
    ),
    field("Reserved", hexNumber(variable.reserved)),
    field("Attributes", bits(variable.attributes, NVRAM_ATTRIBUTE_BITS)),
  ];
  if (variable.totalSize !== undefined)
    fields.push(field("Total size", sizeText(variable.totalSize)));
  if (variable.monotonicCount !== undefined) {
    fields.push(field("Monotonic count", `${variable.monotonicCount}`));
  }
  if (variable.timestamp !== undefined) {
    fields.push(
      field(
        "Timestamp",
        isZeroTime(variable.timestamp)
          ? L("Not set")
          : (timeText(variable.timestamp) ?? L("Not a date"))
      )
    );
  }
  if (variable.publicKeyIndex !== undefined) {
    fields.push(field("Public key index", `${variable.publicKeyIndex}`));
  }
  if (variable.nameSize !== undefined) fields.push(field("Name size", sizeText(variable.nameSize)));
  if (variable.dataSize !== undefined) fields.push(field("Data size", sizeText(variable.dataSize)));
  const data = variable.dataCRC32 === undefined ? undefined : reader.bytes(variable.data);
  if (variable.dataCRC32 !== undefined && data !== undefined) {
    const computed = crc32(data);
    fields.push(
      field(
        "Data CRC32",
        checksumText({
          value: variable.dataCRC32,
          valid: computed === variable.dataCRC32,
          expected: computed,
          digits: 8,
        }),
        computed !== variable.dataCRC32
      )
    );
  }
  return fields;
}

function sizeText(bytes: number): string {
  return bytes === 0 ? L("Empty") : `${hexNumber(bytes)} (${decimalNumber(bytes)})`;
}

/** Where the part starts and how long it is: `0x0 · 0x2000 (8192) bytes`. */
function rangeText(range: ImageRange): string {
  const count = range.end - range.start;
  return count <= 0 ? sizeText(0) : `${hexNumber(range.start)} · ${sizeText(count)} bytes`;
}

/** The hex value, with the well-known bits named when they are set. */
function bits(value: number, names: readonly (readonly [number, string])[]): string {
  const set = names.filter(([bit]) => (value & bit) !== 0).map(([, name]) => name);
  return set.length === 0 ? hexNumber(value) : `${hexNumber(value)} (${set.join(", ")})`;
}

function hexBytes(bytes: Uint8Array): string {
  return [...bytes].map((byte) => bareHexNumber(byte, { digits: 2 })).join(" ");
}

/**
 * A file's detail as the panel shows it: the name the file gives itself in its Name
 * section is the title, and the catalogue's name for its GUID, where it differs, a field
 * of its own beside the GUID — a vendor can have given a GUID to another module.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetail.build
 * @upstream-differs the panel adds it to the worker's detail, since it is the panel that holds
 * the GUID catalogue
 */
export function withCatalogueName(
  detail: NodeDetail,
  node:
    | {
        readonly kind: string;
        readonly guid?: string | undefined;
        readonly children?: readonly OwnNameNode[] | undefined;
      }
    | undefined,
  catalogue: GuidsCatalogue
): NodeDetail {
  if (node === undefined || node.kind !== "file") return detail;
  const own = ownName(node);
  const title = own ?? detail.title;
  const guid = node.guid === undefined ? undefined : guidFromText(node.guid);
  const listed = guid === undefined ? undefined : catalogue.nameOf(guid);
  if (own === undefined && listed === undefined) return detail;
  const fields =
    listed === undefined || listed === title
      ? detail.fields
      : insertAfterGuid(detail.fields, field(L("Name in the catalogue"), listed));
  return { ...detail, title, fields };
}

function insertAfterGuid(fields: readonly DetailField[], added: DetailField): DetailField[] {
  const at = fields.findIndex((one) => one.label === "GUID");
  const place = at < 0 ? fields.length : at + 1;
  return [...fields.slice(0, place), added, ...fields.slice(place)];
}
