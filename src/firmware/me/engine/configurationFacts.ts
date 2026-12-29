import {
  conditionsHold,
  configurationConditions,
  configurationPage,
} from "@/firmware/me/configuration/configurationDecoder";
import { gpioPinMapForME, gpioPins } from "@/firmware/me/configuration/gpioPinMap";
import {
  cpuStrapMapForME,
  mipCPUStraps,
  mipStrapContainers,
  mipStrapMapForME,
  sphyNvarMapForME,
  sphyNvarReadings,
} from "@/firmware/me/configuration/layoutMaps";
import {
  configurationFileAt,
  configurationMapForME,
  platformFamilyOfStrapWords,
} from "@/firmware/me/configuration/meConfigurationMap";
import { uepMapForME, uepReadings } from "@/firmware/me/configuration/uepMap";
import type { FileTable } from "@/firmware/me/data/fileTable";
import { isForeignIntelConfiguration } from "@/firmware/me/data/intelConfigurations";
import { regionBytes } from "@/firmware/me/engine/benchFacts";
import { fitcConfigPayload } from "@/firmware/me/fileSystem/efs";
import type { MFSVolumeInfo } from "@/firmware/me/fileSystem/mfs";
import { pchStrapWords } from "@/firmware/me/layout/flashDescriptor";
import type {
  ConfigurationFile,
  ConfigurationPage,
  CPUStrapReadings,
  GPIOPinReadings,
  MEPlatformFamily,
  MIPStrapContainerReadings,
  MIPStrapReading,
  UEPReading,
} from "@/firmware/me/models/configurationFacts";
import {
  configurationStreamFiles,
  type MFSHomeRecord,
  type MFSVolume,
  type OEMConfiguration,
} from "@/firmware/me/models/fileSystemFacts";
import type { FirmwareFamily } from "@/firmware/me/models/firmwareFacts";

/**
 * The ME configuration an image carries, read through the tools' own layouts: the MFS
 * configuration files (both copies), the feature pins, the FPF/UEP bits and CSME 18's
 * MIP, CPU-message and SPHY containers. Ours: none of it is MEAnalyzer's.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Engine/MEFirmwareAnalyzer.swift#MEFirmwareAnalyzer.analyze
 * @upstream-differs a function of its own over what the analysis read, where upstream reads them in
 * the body of `analyze`
 */
export interface ConfigurationFacts {
  readonly platformFamily: MEPlatformFamily | undefined;
  readonly configuration: readonly ConfigurationFile[] | undefined;
  readonly isOEMConfigurationMissing: boolean | undefined;
  readonly isIntelConfigurationForeign: boolean | undefined;
  readonly gpioPins: GPIOPinReadings | undefined;
  readonly uepSettings: readonly UEPReading[] | undefined;
  readonly cpuStraps: CPUStrapReadings | undefined;
  readonly mipStraps: readonly MIPStrapContainerReadings[] | undefined;
  readonly sphyNvar: readonly MIPStrapReading[] | undefined;
}

/** The FPT regions as the analysis lists them. */
interface Region {
  readonly name: string;
  readonly offset: number;
  readonly size: number;
}

/**
 * Which half of the generation the board is — mobile or desktop — is the descriptor's
 * answer: the two halves lay the PCH strap section out over different lengths, and
 * nothing else in a dump says which it is. A fact about the board rather than the
 * firmware, so it is answered even by an analysis with no manifest.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Models/FirmwareAnalysis.swift#FirmwareAnalysis.platformFamily
 */
export function platformFamilyOf(
  descriptorBytes: Uint8Array | undefined
): MEPlatformFamily | undefined {
  const words = descriptorBytes === undefined ? undefined : pchStrapWords(descriptorBytes);
  return words === undefined ? undefined : platformFamilyOfStrapWords(words);
}

const GPIO_PATH = "/home/gpio/csme_pins";

export function readConfigurationFacts(options: {
  readonly bytes: Uint8Array;
  readonly baseOffset: number;
  readonly regions: readonly Region[];
  readonly identity: { readonly family: FirmwareFamily; readonly major: number };
  readonly mfsInfo: MFSVolumeInfo | undefined;
  readonly mfsVolume: MFSVolume | undefined;
  readonly oemConfiguration: OEMConfiguration | undefined;
  readonly fileTable: FileTable | undefined;
  readonly platformFamily: MEPlatformFamily | undefined;
}): ConfigurationFacts {
  const { bytes, baseOffset, regions, identity, mfsInfo, mfsVolume, oemConfiguration, fileTable } =
    options;
  const major = identity.major;

  // The map is the one this generation and this half of it have: a generation nobody
  // has mapped reads no configuration at all, and a half a dump cannot name is read as
  // the mobile one.
  const map = configurationMapForME(major, options.platformFamily);
  const imageBytes = new Map<string, Uint8Array>();
  const liveBytes = new Map<string, Uint8Array>();
  // The length of each live file that is ciphertext: its bytes are not settings, so nothing below
  // decodes them.
  const encryptedSizes = new Map<string, number>();
  let gpio: GPIOPinReadings | undefined;

  if (map !== undefined && mfsInfo !== undefined && mfsInfo.files.length > 0) {
    // How long each file's content is, where the Integrity split said: the raw chain
    // carries the trailer and the table after it, and a setting is never read out of those.
    const contentSizes = new Map<number, number>();
    const ownEncryption = new Map<number, boolean>();
    for (const recorded of mfsVolume?.files ?? []) {
      if (recorded.contentSize !== undefined)
        contentSizes.set(recorded.index, recorded.contentSize);
      if (recorded.integrity !== undefined)
        ownEncryption.set(recorded.index, recorded.integrity.encryptionProtection);
    }
    // The tool's path for each file: the image's file table where the volume is an FTBL
    // one, and otherwise the volume's own home directory — a CSME 11 or 12 volume keeps
    // its names there and carries no `FileTable.dat`.
    const pathByIndex = new Map<number, string>();
    const encrypted = new Set<number>();
    if (mfsInfo.usesFTBL && fileTable !== undefined) {
      const resolution = fileTable.resolve(mfsInfo.ftblPlatform, mfsInfo.ftblDictionary);
      const naming = fileTable.recordsForFileIndices(
        mfsInfo.files.map((file) => file.index),
        resolution.platform,
        resolution.dictionary
      );
      for (const file of mfsInfo.files) {
        const entry = naming.get(file.index);
        if (entry === undefined) continue;
        const path = fileTable.recordForFileID(
          Number.parseInt(entry.fileID, 16),
          resolution.platform,
          resolution.dictionary
        )?.path;
        if (path === undefined) continue;
        pathByIndex.set(file.index, path);
        // The file's own table says it of this file, the image's file table of every file of that
        // name.
        if (ownEncryption.get(file.index) ?? entry.encryption) encrypted.add(file.index);
      }
    } else if (mfsVolume?.homeDirectory !== undefined) {
      const walk = (records: readonly MFSHomeRecord[], prefix: string) => {
        for (const record of records) {
          const path = `${prefix}/${record.name}`;
          if (record.isFolder) {
            walk(record.children, path);
            continue;
          }
          pathByIndex.set(record.fileIndex, path);
          contentSizes.set(record.fileIndex, record.size);
          if (record.encryptionProtection) encrypted.add(record.fileIndex);
        }
      };
      walk(mfsVolume.homeDirectory.entries, "/home");
    }
    for (const file of mfsInfo.files) {
      const path = pathByIndex.get(file.index);
      if (path === undefined || configurationFileAt(map, path) === undefined) continue;
      // An empty file is empty whatever its flag says: only its Integrity table is stored.
      const size = contentSizes.get(file.index) ?? file.content.length;
      if (encrypted.has(file.index) && size > 0) encryptedSizes.set(path, size);
      else liveBytes.set(path, file.content.subarray(0, size));
    }

    // `/home/gpio/csme_pins` is the file the tool's `MeFeaturePins` settings are built
    // into, read on its own. On CSME 11 and 12 it is a record of the MFS's Intel
    // Configuration stream — the OEM stream (owning file 7) overriding the Intel one (6) —
    // and where the volume names its files by ID, a file of its own.
    let pinBytes: Uint8Array | undefined;
    const pinStreams = (mfsVolume?.configurations ?? []).filter((stream) =>
      stream.records.some((record) => record.name === "csme_pins" && !record.isFolder)
    );
    const pinStream = pinStreams.find((stream) => stream.owningFile === 7) ?? pinStreams[0];
    const pin = pinStream?.records.find(
      (record) => record.name === "csme_pins" && !record.isFolder
    );
    const owning = mfsInfo.files.find((file) => file.index === pinStream?.owningFile);
    if (
      pin !== undefined &&
      owning !== undefined &&
      pin.size > 0 &&
      pin.offset + pin.size <= owning.content.length
    ) {
      pinBytes = owning.content.subarray(pin.offset, pin.offset + pin.size);
    } else {
      const pinIndex = [...pathByIndex].find(([, path]) => path === GPIO_PATH)?.[0];
      const file = mfsInfo.files.find((one) => one.index === pinIndex);
      if (
        pinIndex !== undefined &&
        !encrypted.has(pinIndex) &&
        file !== undefined &&
        file.content.length > 0
      ) {
        pinBytes = file.content.subarray(0, contentSizes.get(pinIndex) ?? file.content.length);
      }
    }
    const pinMap = gpioPinMapForME(major);
    const pins =
      pinBytes === undefined || pinBytes.length === 0 || pinMap === undefined
        ? undefined
        : gpioPins(pinBytes, pinMap, major);
    if (pins !== undefined && pins.length > 0) gpio = { path: GPIO_PATH, fromImage: false, pins };
  }

  // The build's copy of each file: the OEM Configuration partition's record of it, or on CSME 11 to
  // 14 the one the build put into the volume itself. The partition's replaces the volume's.
  const records = buildRecords(oemConfiguration, fileTable, mfsInfo, bytes, baseOffset);
  if (map !== undefined) {
    for (const [path, record] of volumeBuildRecords(mfsInfo, mfsVolume, fileTable)) {
      if (configurationFileAt(map, path) !== undefined) imageBytes.set(path, record);
    }
    for (const [path, record] of records) {
      if (configurationFileAt(map, path) !== undefined) imageBytes.set(path, record);
    }
  }
  const missing = missingConfigurations(options);
  // Where the live file system does not carry the pin file, the build's copy is read.
  const pinMap = gpioPinMapForME(major);
  const builtPins = records.find(([path]) => path === GPIO_PATH)?.[1];
  if (gpio === undefined && pinMap !== undefined && builtPins !== undefined) {
    const pins = gpioPins(builtPins, pinMap, major);
    if (pins !== undefined && pins.length > 0) gpio = { path: GPIO_PATH, fromImage: true, pins };
  }

  let configuration: ConfigurationFile[] | undefined;
  if (map !== undefined) {
    // Which branch of each conditionally placed setting the image holds — read once,
    // from the same two pages the files are, so a value and the place it was read from agree.
    const conditions = configurationConditions(map, imageBytes, liveBytes);
    const marked = (page: ConfigurationPage | undefined): ConfigurationPage | undefined =>
      page === undefined
        ? undefined
        : {
            ...page,
            settings: page.settings.map((setting) => ({
              ...setting,
              condition: conditions.placed.get(setting.name),
              disabled: conditions.disabled.get(setting.name),
            })),
          };
    configuration = [];
    for (const layout of map.files) {
      // A conditional place the image does not hold is not a row of this file.
      const settings = layout.settings.filter((setting) =>
        conditionsHold(conditions, setting, layout.path)
      );
      if (settings.length === 0) continue;
      const kept = { ...layout, settings };
      const image = imageBytes.get(layout.path);
      const live = liveBytes.get(layout.path);
      const fitc = image === undefined ? undefined : configurationPage(kept, image);
      const encryptedSize = encryptedSizes.get(layout.path);
      const mfs: ConfigurationPage | undefined =
        encryptedSize !== undefined
          ? { size: encryptedSize, settings: [], isEncrypted: true }
          : live === undefined
            ? undefined
            : configurationPage(kept, live);
      if (fitc === undefined && mfs === undefined) continue;
      configuration.push({
        path: layout.path,
        alias: layout.alias,
        fitc: marked(fitc),
        mfs: marked(mfs),
      });
    }
  }

  // The FPF settings the area's bit arrays record, through the tool's own layout for
  // this generation. Most of them read zero on a vendor dump; that is the state the build wrote.
  const uepArea = regionBytes("UEP", regions, bytes, baseOffset);
  const uepMap = uepMapForME(major);
  const uepSettings =
    uepArea === undefined || uepMap === undefined ? undefined : uepReadings(uepArea, uepMap);

  // CSME 18 keeps the CPU strap message and the MIP table's other containers in the FITC
  // partition's MIP table (`smip` nvar), and the SPHY OEM configuration beside it.
  const fitcRegion = regions.find((one) => one.name === "FITC");
  const payload =
    fitcRegion === undefined
      ? undefined
      : fitcConfigPayload(bytes, fitcRegion.offset - baseOffset, fitcRegion.size);
  const cpuMap = cpuStrapMapForME(major);
  const mipMap = mipStrapMapForME(major);
  const sphyMap = sphyNvarMapForME(major);

  return {
    platformFamily: options.platformFamily,
    configuration:
      configuration === undefined || configuration.length === 0 ? undefined : configuration,
    ...missing,
    gpioPins: gpio,
    uepSettings,
    cpuStraps:
      payload === undefined || cpuMap === undefined ? undefined : mipCPUStraps(payload, cpuMap),
    mipStraps:
      payload === undefined || mipMap === undefined
        ? undefined
        : mipStrapContainers(payload, mipMap),
    sphyNvar:
      payload === undefined || sphyMap === undefined
        ? undefined
        : sphyNvarReadings(payload, sphyMap),
  };
}

/** Whether file 7 is there and every chunk of it reads. */
const isFile7Whole = (mfsInfo: MFSVolumeInfo): boolean =>
  mfsInfo.files.some((file) => file.index === 7 && file.intact);

/**
 * On CSME 11 to 14 a volume without a whole file 7 has lost the OEM's settings, or never had any:
 * what was read as the build's is Intel's defaults. CSME 13.30 keeps no files 6 and 7; the one image
 * of it upstream has at hand has the OEM Configuration partition.
 */
function missingConfigurations({
  bytes,
  identity,
  mfsInfo,
  mfsVolume,
  oemConfiguration,
}: {
  readonly bytes: Uint8Array;
  readonly identity: { readonly family: FirmwareFamily; readonly major: number };
  readonly mfsInfo: MFSVolumeInfo | undefined;
  readonly mfsVolume: MFSVolume | undefined;
  readonly oemConfiguration: OEMConfiguration | undefined;
}): Pick<ConfigurationFacts, "isOEMConfigurationMissing" | "isIntelConfigurationForeign"> {
  if (
    identity.family !== "csme" ||
    identity.major < 11 ||
    identity.major > 14 ||
    mfsInfo === undefined ||
    mfsVolume === undefined
  ) {
    return { isOEMConfigurationMissing: undefined, isIntelConfigurationForeign: undefined };
  }
  const hasRecords = (stream: { owningFile: number; records: readonly unknown[] }) =>
    stream.owningFile === 7 && stream.records.length > 0;
  const hasFile7 =
    isFile7Whole(mfsInfo) &&
    ((mfsVolume.configurations ?? []).some(hasRecords) ||
      (mfsVolume.configurationsByID ?? []).some(hasRecords));
  const intel = mfsInfo.files.find((file) => file.index === 6);
  return {
    isOEMConfigurationMissing: !hasFile7 && (oemConfiguration?.recordsByID ?? []).length === 0,
    isIntelConfigurationForeign:
      intel?.intact === true && intel.content.length > 0
        ? isForeignIntelConfiguration(intel.content, bytes)
        : undefined,
  };
}

/** The OEM Configuration partition's records, in its order, with the path the file table gives each. */
function buildRecords(
  fitc: OEMConfiguration | undefined,
  table: FileTable | undefined,
  mfsInfo: MFSVolumeInfo | undefined,
  bytes: Uint8Array,
  baseOffset: number
): [string, Uint8Array][] {
  const found: [string, Uint8Array][] = [];
  const payload = fitc?.payloadOffset;
  if (payload === undefined || fitc?.recordsByID === undefined || table === undefined) return found;
  const resolution = table.resolve(mfsInfo?.ftblPlatform ?? -1, mfsInfo?.ftblDictionary ?? -1);
  for (const record of fitc.recordsByID) {
    const path = table.recordForFileID(
      record.fileID,
      resolution.platform,
      resolution.dictionary
    )?.path;
    const at = payload - baseOffset + record.offset;
    if (path === undefined || at < 0 || record.size <= 0 || at + record.size > bytes.length)
      continue;
    found.push([path, bytes.subarray(at, at + record.size)]);
  }
  return found;
}

/**
 * The files of the streams a CSME 11 to 14 build put into the volume itself: low-level files 6
 * (intel.cfg) and 7 (fitc.cfg), in the order they are read. The OEM's record of a file replaces
 * Intel's, so 7 comes after 6. A file 7 whose chain is broken, or that holds no record, is not read
 * at all: part of it would leave Intel's defaults standing for the settings that were lost.
 */
function volumeBuildRecords(
  mfsInfo: MFSVolumeInfo | undefined,
  mfsVolume: MFSVolume | undefined,
  table: FileTable | undefined
): [string, Uint8Array][] {
  const found: [string, Uint8Array][] = [];
  if (mfsInfo === undefined) return found;
  const keep = (path: string, owner: number, offset: number, size: number) => {
    const stream = mfsInfo.files.find((file) => file.index === owner)?.content;
    if (stream === undefined || size <= 0 || offset < 0 || offset + size > stream.length) return;
    found.push([path, stream.subarray(offset, offset + size)]);
  };
  const isRead = (stream: { owningFile: number }) =>
    stream.owningFile !== 7 || isFile7Whole(mfsInfo);
  const byOwner = (one: { owningFile: number }, two: { owningFile: number }) =>
    one.owningFile - two.owningFile;
  for (const stream of (mfsVolume?.configurations ?? []).filter(isRead).sort(byOwner)) {
    for (const { path, record } of configurationStreamFiles(stream)) {
      keep(path, stream.owningFile, record.offset, record.size);
    }
  }
  if (mfsVolume?.configurationsByID === undefined || table === undefined) return found;
  const resolution = table.resolve(mfsInfo.ftblPlatform, mfsInfo.ftblDictionary);
  for (const stream of mfsVolume.configurationsByID.filter(isRead).sort(byOwner)) {
    for (const record of stream.records) {
      const path = table.recordForFileID(
        record.fileID,
        resolution.platform,
        resolution.dictionary
      )?.path;
      if (path !== undefined) keep(path, stream.owningFile, record.offset, record.size);
    }
  }
  return found;
}
