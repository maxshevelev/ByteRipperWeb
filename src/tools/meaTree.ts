import { type HelpTermId, termId } from "@/core/help/helpIds";
import { bareHexNumber, hexNumber } from "@/core/hexText/hexText";
import { L, localized } from "@/core/localization/localization";
import { cpuStrapMapForME, mipStrapMapForME } from "@/firmware/me/configuration/layoutMaps";
import { uepMapForME } from "@/firmware/me/configuration/uepMap";
import { gpioPinName } from "@/firmware/me/models/configurationFacts";
import type {
  EFSFile,
  MFSConfigIDRecord,
  MFSFile,
  MFSHomeRecord,
  MFSPCHInit,
} from "@/firmware/me/models/fileSystemFacts";
import type { FirmwareAnalysis } from "@/firmware/me/models/firmwareAnalysis";
import { versionText } from "@/firmware/me/models/firmwareFacts";
import type { CPDExtension } from "@/firmware/me/partition/extensions";
import { UNLOCK_TOKEN_FLAGS_SIZE } from "@/firmware/me/partition/unlockToken";
import { ConfigRecordPaths } from "@/tools/configRecordPaths";
import { EFSFileNames } from "@/tools/efsFileNames";
import {
  bootGuardProfileText,
  hardwareBindingText,
  manufacturingEvidence,
  manufacturingLockText,
  manufacturingStateText,
  oemPublicKeyHashText,
} from "@/tools/meaBenchFactsText";
import { fileSystemStateEvidence } from "@/tools/meaStateBasisText";
import {
  countText,
  dateText,
  familyText,
  firmwareVersionText,
  manifestFormatText,
  plainVersion,
  rangeText,
  rangeValue,
  sizeText,
  titleText,
  yesNo,
} from "@/tools/meaText";
import {
  bootGuardProfileTone,
  fileSystemStateWithBasis,
  hardwareBindingTone,
  manufacturingLockTone,
  manufacturingStateTone,
} from "@/tools/meaTones";
import {
  codePartitionMarks,
  manifestMarks,
  metadataMarks,
  moduleMarks,
  tableMarks,
} from "@/tools/meaTreeMarks";
import { type MEAPending, NOTHING_PENDING } from "@/tools/mePending";
import { MFSFileNames } from "@/tools/mfsFileNames";
import type { ToolRowMarks } from "@/tools/toolRowMarks";
import type { ToolValueTone } from "@/tools/toolValueTone";
import { scatteredZone, type ZoneMap } from "@/tools/zone";

/**
 * The «Full Info» tab: a `FirmwareAnalysis` as a curated tree. Ported from
 * upstream's `MEANode`, `MEACurator`, `MEAValueText` and `MEAZones`.
 *
 * Hand-named groups in a fixed order, one per structure the analysis carries —
 * identity first, then the layout, then the file system, then the fact groups of
 * whatever else decoded — with rows that stand for real bytes carrying the range
 * the panel reveals and zones. Everything a row can say is baked into the node,
 * so a selection never asks the analysis again. Structures not worth mapping row
 * by row are dumped field by field.
 */

/** @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEAField */
export interface MEAField {
  /** @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEAField.label */
  readonly label: string;
  /** @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEAField.value */
  readonly value: string;
  /**
   * What the value says, when it is a verdict: `good` draws it with the green
   * done mark — a check that found nothing wrong.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEAField.tone
   * @upstream-differs absent reads as standard
   */
  readonly tone?: ToolValueTone;
  /**
   * What a verdict was read from, shown in brackets after it. Kept apart from `value` so the
   * panel draws it in the ordinary font and colour: the tone is the verdict's, and the
   * evidence beside it must not borrow it.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEAField.evidence
   * @upstream-differs absent reads as none
   */
  readonly evidence?: string;
}

/**
 * The field as one line, brackets and all — what an agent and a copy read.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEAField.text
 */
export const meaFieldText = (one: MEAField): string =>
  one.evidence === undefined || one.evidence === "" ? one.value : `${one.value} (${one.evidence})`;

/** @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode */
export interface MEANode {
  /**
   * An index per level; `[0]` is the first root. Stable across re-reads of the same file.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.path
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.id
   * @upstream-differs the node's path is its identity
   */
  readonly path: readonly number[];
  /** @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.title */
  readonly title: string;
  /**
   * The row's second column — usually `offset · size`.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.subtitle
   */
  readonly subtitle: string;
  /**
   * The file bytes the row stands for, when the model gives a reliable range.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.range
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.hasBytes
   * @upstream-differs a node has bytes when its range is defined
   */
  readonly range: { readonly start: number; readonly end: number } | undefined;
  /**
   * Where a row whose bytes are scattered is stored — an MFS or EFS file, its
   * stretches in the file's own order (`MFSFile.extents`). Absent for every other
   * row, and for a file from an analysis made before the model kept them.
   * Zoned as one zone of several stretches (`meaZones`).
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.extents
   */
  readonly extents?: readonly { readonly start: number; readonly end: number }[] | undefined;
  /** @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.fields */
  readonly fields: readonly MEAField[];
  /** @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.children */
  readonly children: readonly MEANode[];
  /**
   * A place in the layout that holds nothing: drawn grey.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.isEmptySection
   */
  readonly isEmptySection: boolean;
  /**
   * What the row wears besides its text (`Design/ROW_MARKS.md` §5.3): the rail,
   * a compressed or holds-checks badge, a problem — decided when the node is
   * built (`MEATreeMarks`), since everything it is decided from is in the
   * analysis the node comes out of.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.marks
   * @upstream-differs absent reads as none
   */
  readonly marks: ToolRowMarks | undefined;
  /**
   * Which glossary entry says what this row *is* — what the `?` beside the
   * detail list opens for it.
   *
   * Decided here, with the name, because this is the one place that knows a row
   * is the partition table rather than a row that happens to be called
   * "Regions (FPT)". Absent for a row whose own name is the whole answer (a
   * file called `home/bup/si_features` is not a term), and the panel then draws
   * no button rather than one that opens nothing.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEANode.helpTerm
   */
  readonly helpTerm: HelpTermId | undefined;
}

/** The region's digests, which the analysis leaves out until they are asked for. */
export interface MEAChecksums {
  readonly sha256: string | undefined;
  readonly sha384: string | undefined;
  readonly crc32: number | undefined;
}

/**
 * What the checksums group is called, and what its rows say before they are computed.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.checksumsTitle
 */
export const CHECKSUMS_TITLE = "Checksums";
/** @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.pendingValue */
export const pendingValue = (): string => L("Loading…");

/** A node before its place in the tree is known. */
interface Draft {
  readonly title: string;
  readonly subtitle?: string;
  readonly range?: { readonly start: number; readonly end: number } | undefined;
  readonly extents?: readonly { readonly start: number; readonly end: number }[] | undefined;
  readonly fields?: readonly MEAField[];
  readonly children?: readonly Draft[];
  readonly isEmptySection?: boolean;
  readonly marks?: ToolRowMarks;
  readonly helpTerm?: HelpTermId;
}

/**
 * A 32-bit field — a region's flags, a CRC — written as one: its eight digits, and a value a
 * signed read made negative as the word it was read from.
 */
const WORD = { digits: 8, width: 32 } as const;

/** @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEAField.init */
const field = (
  label: string,
  value: string,
  tone: ToolValueTone = "standard",
  evidence = ""
): MEAField => ({
  label,
  value,
  ...(tone === "standard" ? {} : { tone }),
  ...(evidence === "" ? {} : { evidence }),
});

/** Label/value rows, leaving out a value that is absent — or empty, where that is asked. */
class Fields {
  readonly rows: MEAField[] = [];
  add(label: string, value: string | number | undefined, dropEmpty = false): this {
    if (value === undefined) return this;
    const text = typeof value === "number" ? String(value) : value;
    if (dropEmpty && text.length === 0) return this;
    this.rows.push(field(label, text));
    return this;
  }
}

/**
 * The tree's roots, in reading order.
 *
 * `names`, `efsNames` and `configPaths` are the one thing here that does not
 * come out of the analysis: an FTBL-mode MFS volume's low-level files, an EFS
 * volume's files and an ID-keyed Configuration record's file have no name in
 * their bytes, so the panel looks theirs up in `FileTable.dat` and hands the
 * answer in (`MFSFileNames`, `EFSFileNames`, `ConfigRecordPaths`). `.none` —
 * the default — is the tree as it reads before the table arrives, and on every
 * volume that names its own files.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.present
 */
export function presentMEA(
  analysis: FirmwareAnalysis,
  checksums: MEAChecksums | undefined,
  names: MFSFileNames = MFSFileNames.none,
  efsNames: EFSFileNames = EFSFileNames.none,
  configPaths: ConfigRecordPaths = ConfigRecordPaths.none,
  pending: MEAPending = NOTHING_PENDING
): MEANode[] {
  const drafts = [
    firmware(analysis, pending),
    regions(analysis),
    cseLayout(analysis),
    bootPartitions(analysis),
    codePartition(analysis),
    manifest(analysis),
    mfsVolume(analysis, names, configPaths),
    uepGroup(analysis),
    cpuStrapGroup(analysis),
    ...mipStrapGroups(analysis),
    sphyGroup(analysis),
    gpioGroup(analysis),
    // The fact groups — everything else a dump carried, each only when present.
    chipsetInitGroup(analysis),
    backupGroup(analysis),
    efsGroup(analysis, efsNames),
    oemGroup(analysis, configPaths),
    ...unlockTokenGroups(analysis),
    mmeGroup(analysis),
    gscGroup(analysis),
    oromGroup(analysis),
    rbeGroup(analysis),
    checksumsGroup(checksums),
    issuesGroup(analysis, pending),
  ].filter((one): one is Draft => one !== undefined);
  return drafts.map((draft, index) => finish(draft, [index]));
}

function finish(draft: Draft, path: readonly number[]): MEANode {
  return {
    path,
    title: draft.title,
    subtitle: draft.subtitle ?? "",
    range: draft.range,
    extents: draft.extents,
    fields: draft.fields ?? [],
    children: (draft.children ?? []).map((child, index) => finish(child, [...path, index])),
    isEmptySection: draft.isEmptySection ?? false,
    marks: draft.marks,
    helpTerm: draft.helpTerm,
  };
}

/**
 * The node at `path`, or nothing when the tree no longer reaches that far.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEATree
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEANode.swift#MEATree.node
 */
export function meaNodeAt(roots: readonly MEANode[], path: readonly number[]): MEANode | undefined {
  let nodes = roots;
  let found: MEANode | undefined;
  for (const index of path) {
    found = nodes[index];
    if (found === undefined) return undefined;
    nodes = found.children;
  }
  return found;
}

/**
 * The checksums group's path, when the tree has one.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.checksumsPath
 */
export function checksumsPath(roots: readonly MEANode[]): readonly number[] | undefined {
  return roots.find((root) => root.title === CHECKSUMS_TITLE)?.path;
}

/**
 * The zone a selected row publishes: one, focused, for its bytes — over the
 * row's byte range, or over an MFS or EFS file's chunks wherever the volume put
 * them, in the file's order — and nothing for a row that stands for none (a
 * group, the manifest, an empty file).
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEAZones.swift#MEAZones
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEAZones.swift#MEAZones.build
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEAZones.swift#MEAZones.id
 * @upstream-differs the zone id is the path joined inline
 */
export function meaZones(focus: MEANode | undefined): ZoneMap {
  if (focus === undefined) return { zones: [], focus: undefined };
  const stretches =
    focus.range !== undefined
      ? [focus.range]
      : (focus.extents ?? []).filter((one) => one.start < one.end);
  if (stretches.length === 0) return { zones: [], focus: undefined };
  const id = focus.path.join("/");
  const name = focus.title.length === 0 ? L("(unnamed)") : focus.title;
  return { zones: [scatteredZone(id, name, stretches)], focus: id };
}

// MARK: - Identity

/**
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEAValueText.swift#MEAText.firmwareImageTool
 * @upstream-differs the Flash Image Tool cell is read inline with the identity rows
 */
function firmware(a: FirmwareAnalysis, pending: MEAPending): Draft {
  const version = versionText(a.version);
  const fields = new Fields()
    .add("Family", familyText(a.family))
    .add("Variant", a.variant, true)
    .add(L("Version"), version)
    .add("MEU Version", meuVersion(a))
    .add("Security Version", a.securityVersion, true)
    .add(L("Release"), titleText(a.release))
    .add(L("Type"), titleText(a.type))
    .add("SKU", a.sku, true)
    .add("Platform", a.platform, true)
    .add("Chipset Stepping", a.chipsetStepping, true)
    .add("Manufacture Date", manufactureDate(a))
    .add(L("Size"), sizeText(a.sizeBytes))
    .add("Database Name", a.databaseName, true)
    .add(
      "RSA Signature Valid",
      a.rsaSignatureValid === undefined ? undefined : yesNo(a.rsaSignatureValid)
    )
    .add("ARB SVN", a.arbSvn)
    .add("VCN", a.vcn);
  // The one row of this group that is a verdict rather than a value, and it
  // carries the tone that says so — the same one the Summary's row asks for, so
  // a reader comparing the two panels cannot find two colours for one fact.
  if (pending.fileTable && a.efsVolume !== undefined && a.mfsState !== undefined) {
    // An EFS volume lists no files until the file table is read, and whether it holds
    // any is half of what makes the volume Initialized rather than Configured.
    fields.rows.push(field("File System State", pendingValue()));
  } else if (a.mfsState !== undefined) {
    // The state, and in brackets what it rests on — the evidence kept apart, so it is drawn in
    // the ordinary font and colour beside the state's.
    fields.rows.push(
      field(
        "File System State",
        titleText(a.mfsState),
        fileSystemStateWithBasis(a.mfsState, a.mfsStateBasis),
        a.mfsStateBasis === undefined ? "" : fileSystemStateEvidence(a.mfsState, a.mfsStateBasis)
      )
    );
  }
  benchFields(a, pending, fields.rows);
  // A non-IFWI image's $FPT header FIT; an IFWI's sits on each boot BPDT.
  if (a.fptHeaderFIT !== undefined) {
    const fit = a.fptHeaderFIT;
    fields.add(
      "Flash Image Tool",
      firmwareVersionText(a.variant, fit.major, fit.minor, fit.hotfix, fit.build)
    );
  }
  return {
    title: L("Firmware"),
    helpTerm: termId("me"),
    subtitle: `${familyText(a.family)} · ${version}`,
    fields: fields.rows,
  };
}

/**
 * The whole MEU block, when all four fields are there.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEAValueText.swift#Version.meText
 */
function meuVersion(a: FirmwareAnalysis): string | undefined {
  const { meMajor, meMinor, meHotfix, meBuild } = a.version;
  if (meMajor === undefined || meMinor === undefined || meHotfix === undefined) return undefined;
  if (meBuild === undefined) return undefined;
  return plainVersion(meMajor, meMinor, meHotfix, meBuild);
}

/**
 * The date the operational manifest was built — what MEA prints as the firmware's.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Models/FirmwareAnalysis.swift#FirmwareAnalysis.manufactureDate
 * @upstream-differs derived from the manifest's day, month and year where it is shown, not stored on the analysis
 */
export function manufactureDate(a: FirmwareAnalysis): string | undefined {
  const m = a.manifest;
  return m === undefined ? undefined : dateText(m.year, m.month, m.day);
}

// MARK: - Layout

function regions(a: FirmwareAnalysis): Draft | undefined {
  if (a.regions.length === 0) return undefined;
  const rows = a.regions.map(
    (region): Draft => ({
      title: region.name.length === 0 ? L("(unnamed)") : region.name,
      subtitle: rangeText(region.offset, region.size),
      range: rangeValue(region.offset, region.size),
      fields: new Fields()
        .add("Name", region.name, true)
        .add("Offset", hexNumber(region.offset))
        .add(L("Size"), sizeText(region.size))
        .add(L("Flags"), hexNumber(region.flags, WORD)).rows,
      isEmptySection: region.size === 0,
    })
  );
  return {
    title: L("Regions (FPT)"),
    subtitle: countText(rows.length, "region"),
    children: rows,
    helpTerm: termId("fpt"),
  };
}

function cseLayout(a: FirmwareAnalysis): Draft | undefined {
  const table = a.cseLayoutTable;
  if (table === undefined) return undefined;
  const rows = table.partitions.map(
    (p): Draft => ({
      title: p.name.length === 0 ? L("(unnamed)") : p.name,
      subtitle: rangeText(p.offset, p.size),
      range: p.empty ? undefined : rangeValue(p.offset, p.size),
      fields: new Fields()
        .add("Name", p.name, true)
        .add("Offset", hexNumber(p.offset))
        .add(L("Size"), sizeText(p.size))
        .add(L("Empty"), yesNo(p.empty)).rows,
      // The layout's own flag: a slot with no offset or size, or erased content.
      isEmptySection: p.empty,
    })
  );
  return {
    title: L("CSE Layout Table"),
    helpTerm: termId("cse-layout-table"),
    subtitle: countText(table.partitions.length, "partition"),
    fields: new Fields()
      .add("Offset", hexNumber(table.offset))
      .add(L("Version"), hexNumber(table.version))
      .add("Redundancy", yesNo(table.redundancy))
      .add(
        "Checksum Valid",
        table.checksumValid === undefined ? "— (1.6 has none)" : yesNo(table.checksumValid)
      ).rows,
    children: rows,
    marks: tableMarks(L("CSE Layout Table"), table.checksumValid),
  };
}

function bootPartitions(a: FirmwareAnalysis): Draft | undefined {
  const tables = a.bootPartitions;
  if (tables === undefined || tables.length === 0) return undefined;
  const rows = tables.map((bpdt): Draft => {
    const header = new Fields()
      .add("Offset", hexNumber(bpdt.offset))
      .add("Boot Slot", bpdt.partitionName)
      .add(L("Version"), `IFWI ${bpdt.version === 2 ? "1.7" : "1.6"}`)
      .add("Redundancy", yesNo(bpdt.redundancy))
      .add(
        "Checksum Valid",
        bpdt.checksumValid === undefined ? "— (version 1 has none)" : yesNo(bpdt.checksumValid)
      );
    if (bpdt.fit !== undefined) {
      const fit = bpdt.fit;
      header.add(
        "FIT Version",
        firmwareVersionText(a.variant, fit.major, fit.minor, fit.hotfix, fit.build)
      );
    }
    const entries = bpdt.entries.map(
      (e): Draft => ({
        title: e.name.length === 0 ? L("(unnamed)") : e.name,
        subtitle: rangeText(e.offset, e.size),
        range: e.empty ? undefined : rangeValue(e.offset, e.size),
        fields: new Fields()
          .add("Name", e.name, true)
          .add(L("Type"), hexNumber(e.type, { digits: 4 }))
          .add("Offset", hexNumber(e.offset))
          .add(L("Size"), sizeText(e.size))
          .add(L("Empty"), yesNo(e.empty)).rows,
        isEmptySection: e.empty,
      })
    );
    return {
      title: bpdt.partitionName,
      subtitle: countText(bpdt.entries.length, "entry"),
      fields: header.rows,
      children: entries,
      marks: tableMarks("BPDT", bpdt.checksumValid),
    };
  });
  return {
    title: L("Boot Partitions (BPDT)"),
    helpTerm: termId("bpdt"),
    subtitle: countText(tables.length, "table"),
    children: rows,
  };
}

function codePartition(a: FirmwareAnalysis): Draft | undefined {
  const cp = a.codePartition;
  if (cp === undefined) return undefined;
  const header = new Fields()
    .add("Name", cp.name)
    .add("Offset", hexNumber(cp.offset))
    .add(L("Header"), `R${cp.headerVersion}`)
    .add("Header Length", hexNumber(cp.headerLength))
    .add("Declared Modules", cp.numModules)
    .add("Decoded Modules", cp.modules.length)
    .add("Checksum Valid", cp.checksumValid === undefined ? undefined : yesNo(cp.checksumValid));

  const children: Draft[] = [];
  if (cp.modules.length > 0) {
    const rows = cp.modules.map(
      (m, index): Draft => ({
        title: m.name.length === 0 ? `(module ${index})` : m.name,
        // A Huffman module's stored size is its packed size, and what it
        // decompresses to is elsewhere: there is no reliable range to reveal.
        subtitle: m.isHuffman ? sizeText(m.size) : rangeText(m.offset, m.size),
        range: m.isHuffman ? undefined : rangeValue(m.offset, m.size),
        fields: new Fields()
          .add("Name", m.name)
          // Module offsets are absolute in this model; upstream's count from the $CPD.
          .add("Offset in $CPD", hexNumber(m.offset - cp.offset))
          .add(L("Size"), sizeText(m.size))
          .add("Huffman", yesNo(m.isHuffman)).rows,
        isEmptySection: m.size === 0,
        marks: moduleMarks(m, cp, a),
      })
    );
    children.push({
      title: L("Modules"),
      subtitle: countText(rows.length, "module"),
      children: rows,
    });
  }
  if (cp.extensions.length > 0) {
    const rows = cp.extensions.map(extensionRow);
    children.push({
      title: L("Extensions"),
      subtitle: countText(rows.length, "block"),
      children: rows,
    });
  }
  return {
    title: L("Code Partition ($CPD)"),
    helpTerm: termId("cpd"),
    subtitle: `${cp.name} · ${cp.headerVersion === 1 ? "R1" : "R2"}`,
    fields: header.rows,
    children,
    marks: codePartitionMarks(cp),
  };
}

const EXTENSION_NAMES: () => Readonly<Record<number, string>> = localized(() => ({
  0: "System Info",
  1: "Init Script",
  2: "Feature Permissions",
  3: "Partition Info",
  4: L("Shared Library"),
  5: "Process Attributes",
  6: "Thread Attributes",
  7: "Device Types",
  8: "MMIO Ranges",
  9: "Special Files",
  10: "Module Attributes",
  11: "Locked Ranges",
  12: "Client System Info",
  13: "User Info",
  15: "Signed Package",
  22: "Partition Info",
}));

/**
 * The one decoded payload of an extension, in upstream's order of asking. The
 * row-table blocks this model keeps as bare arrays upstream wraps in a struct of
 * `rows`, which is what its dump labels them.
 */
function payloadOf(ext: CPDExtension): unknown {
  return (
    ext.signedPackage ??
    ext.partitionInfo ??
    ext.systemInfo ??
    ext.clientSystemInfo ??
    ext.featurePermissions ??
    ext.moduleAttributes ??
    ext.sharedLibrary ??
    ext.processAttributes ??
    wrapped(ext.threadRows) ??
    wrapped(ext.deviceRows) ??
    wrapped(ext.mmioRows) ??
    ext.specialFiles ??
    wrapped(ext.lockedRanges) ??
    wrapped(ext.userInfoRows)
  );
}

const wrapped = (rows: readonly unknown[] | undefined) =>
  rows === undefined ? undefined : { rows };

function extensionRow(ext: CPDExtension): Draft {
  const fields = new Fields()
    .add("Tag", hexNumber(ext.tag, { digits: 2 }))
    .add("Offset", hexNumber(ext.offset))
    .add(L("Size"), sizeText(ext.size)).rows;
  const payload = payloadOf(ext);
  if (payload !== undefined) fields.push(...valueFields(payload));
  return {
    title: EXTENSION_NAMES()[ext.tag] ?? `CSE_Ext ${hexNumber(ext.tag, { digits: 2 })}`,
    subtitle: rangeText(ext.offset, ext.size),
    range: rangeValue(ext.offset, ext.size),
    fields,
    isEmptySection: ext.size === 0,
  };
}

function manifest(a: FirmwareAnalysis): Draft | undefined {
  const m = a.manifest;
  if (m === undefined) return undefined;
  return {
    title: L("Manifest"),
    helpTerm: termId("manifest"),
    subtitle: `${m.tag} · ${manifestFormatText(m.format)}`,
    fields: new Fields()
      .add("Tag", m.tag)
      .add("Format", manifestFormatText(m.format))
      .add("Offset", hexNumber(m.offset))
      .add(L("Version"), plainVersion(m.major, m.minor, m.hotfix, m.build))
      .add("SVN", m.svn)
      .add(L("Date"), dateText(m.year, m.month, m.day))
      .add("Key SHA-256", m.keyHash, true)
      .add("Signature SHA-256", m.signatureHash, true)
      .add("VCN", m.vcn)
      .add(
        "Production Ready",
        m.productionReady === undefined ? undefined : yesNo(m.productionReady)
      ).rows,
    marks: manifestMarks(a),
  };
}

// MARK: - File System (MFS)

function mfsVolume(
  a: FirmwareAnalysis,
  names: MFSFileNames,
  configPaths: ConfigRecordPaths = ConfigRecordPaths.none
): Draft | undefined {
  const vol = a.mfsVolume;
  if (vol === undefined) return undefined;
  const header = new Fields()
    .add("Offset", hexNumber(vol.offset))
    .add("Page Size", sizeText(vol.pageSize))
    .add("Page Count", vol.pageCount)
    .add("System / Data Pages", `${vol.systemPageCount} / ${vol.dataPageCount}`)
    .add("Signature Valid", yesNo(vol.signatureValid))
    .add("Volume Size", sizeText(vol.volumeSize))
    .add("Computed Volume Size", sizeText(vol.computedVolumeSize))
    .add("File Records", vol.fileRecordCount)
    .add("Used Records", vol.usedFileCount)
    .add("Present Files", vol.presentFileCount)
    .add("File Bytes", sizeText(vol.fileBytes))
    .add("FTBL Dictionary", hexNumber(vol.ftblDictionary))
    .add("FTBL Platform", hexNumber(vol.ftblPlatform))
    .add("Uses FileTable.dat", yesNo(vol.usesFTBL))
    // Where the names on the file rows came from — and whether either half of
    // the table was assumed rather than named by the volume. Only when a lookup
    // was actually made: a legacy volume names its own files.
    .add("File Table", names.tableLabel);

  const children: Draft[] = [];
  if (vol.files.length > 0) {
    const rows = vol.files.map((f): Draft => mfsFileRow(f, names));
    children.push({ title: L("Files"), subtitle: countText(rows.length, "file"), children: rows });
  }
  if (vol.configurations.length > 0) {
    const rows = vol.configurations.map(
      (config, index): Draft => ({
        title: L("Configuration %1$@", index),
        fields: valueFields(config),
      })
    );
    children.push({
      title: L("Configurations"),
      subtitle: countText(rows.length, "record"),
      children: rows,
    });
  }
  // The newer layouts' Configuration streams: records that identify their file
  // by ID instead of naming it, so the rows are named through the table
  // (`ConfigRecordPaths`) the way the file rows above are.
  for (const stream of vol.configurationsByID ?? []) {
    children.push(
      configByIDGroup(stream.records, configStreamTitle(stream.owningFile), configPaths, undefined)
    );
  }
  if (vol.homeDirectory !== undefined) {
    const home = vol.homeDirectory;
    children.push({
      title: L("Home Directory"),
      subtitle: countText(home.entries.length, "entry"),
      fields: new Fields()
        .add("Record Size", hexNumber(home.homeRecordSize))
        .add("Root Records", home.rootRecordCount).rows,
      children: home.entries.map(homeRow),
    });
  }
  if (vol.pchInit !== undefined) children.push(pchGroup(vol.pchInit));
  if (vol.reservedIntegrity.length > 0) {
    const rows = vol.reservedIntegrity.map(
      (one, index): Draft => ({ title: L("Integrity %1$@", index + 1), fields: valueFields(one) })
    );
    children.push({
      title: L("File Integrity"),
      subtitle: countText(rows.length, "table"),
      children: rows,
    });
  }
  return {
    title: L("File System (MFS)"),
    helpTerm: termId("mfs"),
    subtitle: countText(vol.presentFileCount, "file"),
    fields: header.rows,
    children,
  };
}

/**
 * One present low-level file. Numbered where nothing names it — which is every
 * legacy volume's rows, and an FTBL volume's before its table arrives — and
 * named where `FileTable.dat` does.
 *
 * The fields describe the record the title came from, which is why the File ID
 * is among them: a reader checking the panel against upstream's console is
 * looking at that number.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.mfsFileRow
 */
function mfsFileRow(file: MFSFile, names: MFSFileNames): Draft {
  const record = names.record(file.index);
  const fields = new Fields().add(L("Index"), file.index);
  // The file's own bytes where the Integrity table has been taken off the end,
  // which is the size upstream prints — with the whole chain beside it, because
  // that is what the volume spent on the file.
  fields.add(L("Size"), sizeText(file.contentSize ?? file.size));
  if (file.contentSize !== undefined) fields.add("Chain Size", sizeText(file.size));
  if (record !== undefined) {
    fields
      .add("Path", record.path)
      .add("File ID", `0x${record.fileID}`)
      .add(L("Integrity"), yesNo(record.integrity))
      .add("Encryption", yesNo(record.encryption))
      .add("Anti-Replay", yesNo(record.antiReplay))
      .add("Group ID", hexNumber(record.groupID))
      .add("User ID", hexNumber(record.userID));
  }
  // The table that came off the end, as its own row under the file: it is a
  // structure with a dozen fields of its own, and the file's own facts would be
  // lost among them.
  const children: Draft[] = [];
  if (file.integrity !== undefined) {
    children.push({
      title: L("Integrity"),
      subtitle: sizeText(file.integrity.size),
      fields: valueFields(file.integrity),
    });
  }
  return {
    title: record?.path ?? `File ${file.index}`,
    subtitle: mfsFileSubtitle(file, record !== undefined),
    // A present file has no one range: its chunks are wherever the FAT chain put
    // them, so it carries them as its extents instead.
    extents: file.extents,
    fields: fields.rows,
    children,
    // Empty by what the file holds, as the subtitle says: a chain carrying only
    // its Integrity table is no data.
    isEmptySection: (file.contentSize ?? file.size) === 0,
  };
}

/**
 * A named row's subtitle keeps the number the flash actually carries: the index
 * is what the volume says about the file, and a reader comparing the panel with
 * a dump — or with upstream's own `path (0063)` — needs it.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.mfsFileSubtitle
 */
function mfsFileSubtitle(file: MFSFile, named: boolean): string {
  const size = sizeText(file.contentSize ?? file.size);
  return named ? `#${file.index} · ${size}` : size;
}

function homeRow(record: MFSHomeRecord): Draft {
  const fields = new Fields()
    .add("File Index", record.fileIndex)
    .add(L("Kind"), record.isFolder ? "Folder" : L("File"))
    .add("File System", record.fileSystemID);
  if (!record.isFolder) fields.add(L("Size"), sizeText(record.size));
  return {
    title:
      record.name.length === 0
        ? `${record.isFolder ? "Folder" : L("File")} ${record.fileIndex}`
        : record.name,
    subtitle: `${record.isFolder ? "folder" : "file"} #${record.fileIndex}`,
    fields: fields.rows,
    children: record.children.map(homeRow),
    isEmptySection: !record.isFolder && record.size === 0,
  };
}

// MARK: - Fact groups

/**
 * The image's *final* Chipset Initialization Tables, as a root of their own —
 * but only when they are not the ones the MFS volume's node already shows. A
 * legacy image reads its tables out of the volume and says so there; a CSME
 * 15/16 one has them from the FTPR `intl.cfg` and no volume node to put them
 * under, and an image whose two copies disagree gets both rows, each where it
 * came from.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.chipsetInitGroup
 */
function chipsetInitGroup(a: FirmwareAnalysis): Draft | undefined {
  const chipsetInit = a.chipsetInit;
  if (chipsetInit === undefined) return undefined;
  const own = a.mfsVolume?.pchInit;
  return own !== undefined && samePchInit(chipsetInit, own) ? undefined : pchGroup(chipsetInit);
}

/**
 * Whether two aggregates say the same thing — upstream compares the values
 * themselves, which are `Equatable` structs; here that is a field-by-field
 * comparison of what the two carry.
 *
 * @web-only upstream's `!=` on an Equatable struct has no counterpart on an
 * object type
 */
function samePchInit(one: MFSPCHInit, other: MFSPCHInit): boolean {
  return (
    one.records.length === other.records.length &&
    one.chipsets.length === other.chipsets.length &&
    one.records.every((record, index) => {
      const against = other.records[index];
      return (
        against !== undefined &&
        record.chipset === against.chipset &&
        record.stepping === against.stepping &&
        record.revision === against.revision
      );
    }) &&
    one.chipsets.every((chipset, index) => {
      const against = other.chipsets[index];
      return (
        against !== undefined &&
        chipset.chipset === against.chipset &&
        chipset.steppings === against.steppings
      );
    })
  );
}

/**
 * One aggregate's node: how many tables and chipsets it holds, and a row per
 * chipset.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.pchGroup
 */
function pchGroup(pch: MFSPCHInit): Draft {
  return {
    title: L("Chipset Initialization"),
    helpTerm: termId("pch-init"),
    fields: new Fields().add("Records", pch.records.length).add("Chipsets", pch.chipsets.length)
      .rows,
    children: pch.chipsets.map(
      (one): Draft => ({
        title: one.chipset,
        subtitle: one.steppings,
        fields: [field(L("Chipset"), one.chipset), field(L("Steppings"), one.steppings)],
      })
    ),
  };
}

const BACKUP_FILE_NAMES: () => Readonly<Record<number, string>> = localized(() => ({
  6: "Intel Configuration",
  7: L("OEM Configuration"),
  9: "Manifest Backup",
}));

function backupGroup(a: FirmwareAnalysis): Draft | undefined {
  const backup = a.mfsBackup;
  if (backup === undefined) return undefined;
  const format = backup.format === "r1" ? "R1" : "R0";
  const fields = new Fields()
    .add("Format", format)
    .add("Offset", hexNumber(backup.offset))
    .add("Header CRC", hexNumber(backup.headerCRCStored, WORD))
    .add("Header CRC Valid", yesNo(backup.headerCRCValid))
    .add(
      "Reserved All 0xFF",
      backup.reservedAllFF === undefined ? undefined : yesNo(backup.reservedAllFF)
    )
    .add(
      "Reconstructed Volume Parses",
      backup.reconstructedVolumeParses === undefined
        ? undefined
        : yesNo(backup.reconstructedVolumeParses)
    );
  if (backup.headerRevision !== undefined) {
    fields
      .add("Header Revision", backup.headerRevision)
      .add(
        "Header Revision Valid",
        backup.headerRevisionValid === undefined ? undefined : yesNo(backup.headerRevisionValid)
      );
  }
  const rows = backup.entries.map((entry): Draft => {
    const name = BACKUP_FILE_NAMES()[entry.fileIndex];
    return {
      title: L("Entry %1$@", entry.fileIndex),
      subtitle: name ?? `low-level file ${entry.fileIndex}`,
      fields: new Fields()
        .add("File Index", entry.fileIndex)
        .add(L("File"), name ?? `Low-level file ${entry.fileIndex}`)
        .add("Blob Offset", hexNumber(entry.blobOffset))
        .add("Blob Size", sizeText(entry.blobSize))
        .add("Data Size", sizeText(entry.dataSize))
        .add("Revision Valid", yesNo(entry.revisionValid))
        .add("Header CRC", hexNumber(entry.headerCRCStored, WORD))
        .add("Header CRC Valid", yesNo(entry.headerCRCValid))
        .add("Data CRC", hexNumber(entry.dataCRCStored, WORD))
        .add("Data CRC Valid", yesNo(entry.dataCRCValid)).rows,
    };
  });
  return {
    title: L("MFS Backup"),
    subtitle: format,
    fields: fields.rows,
    children: rows,
    helpTerm: termId("mfs-backup"),
  };
}

function efsGroup(a: FirmwareAnalysis, names: EFSFileNames): Draft | undefined {
  const efs = a.efsVolume;
  if (efs === undefined) return undefined;
  // The volume's own facts are dumped field by field, minus the file list —
  // that is rows, not a field, and it is the one part of the volume the table
  // had to be read for.
  const fields = valueFields(efs).filter((one) => one.label !== "files");
  // Where the names on the file rows came from, on the same terms as the MFS
  // volume's row: the tables read, the revision asked for, and whether either
  // half was assumed.
  if (names.tableLabel !== undefined) fields.push(field("File Table", names.tableLabel));

  const children: Draft[] = [];
  if (efs.files !== undefined && efs.files.length > 0) {
    const rows = efs.files.map((one): Draft => efsFileRow(one, names));
    children.push({ title: L("Files"), subtitle: countText(rows.length, "file"), children: rows });
  }
  return {
    title: L("EFS Volume"),
    helpTerm: termId("efs"),
    subtitle: hexNumber(efs.offset),
    fields,
    children,
  };
}

/**
 * One EFS file. Its name and path are the two tables' text; the sizes and the
 * Integrity tail are the volume's own bytes.
 *
 * The data-area offset is among the fields and not a range on the node: it is an
 * offset into the volume's Data pages concatenated in index order, so a long
 * file occupies no one stretch of the dump (`EFSFile`).
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.efsFileRow
 */
function efsFileRow(file: EFSFile, names: EFSFileNames): Draft {
  const fields = new Fields().add("VFS ID", file.fileID).add(L("Size"), sizeText(file.contentSize));
  if (file.contentSize !== file.storedSize) {
    // What the file's own metadata says it stores, Integrity included — the
    // difference is the table taken off the end.
    fields.add("Stored Size", sizeText(file.storedSize));
  }
  fields
    .add("Data Offset", hexNumber(file.dataOffset))
    .add("Metadata Unknown", hexNumber(file.metadataUnknown));
  const record = names.record(file.fileID);
  if (record !== undefined) {
    fields
      .add("Path", record.path)
      .add("File ID", `0x${record.fileID}`)
      .add(L("Integrity"), yesNo(record.integrity))
      .add("Encryption", yesNo(record.encryption))
      .add("Anti-Replay", yesNo(record.antiReplay))
      .add("Group ID", hexNumber(record.groupID))
      .add("User ID", hexNumber(record.userID));
  }
  const children: Draft[] = [];
  if (file.integrity !== undefined) {
    children.push({
      title: L("Integrity"),
      subtitle: sizeText(file.integrity.size),
      fields: valueFields(file.integrity),
    });
  }
  const name = names.name(file.fileID);
  return {
    title: name ?? `File ${file.fileID}`,
    subtitle:
      name === undefined
        ? sizeText(file.contentSize)
        : `#${file.fileID} · ${sizeText(file.contentSize)}`,
    extents: file.extents,
    fields: fields.rows,
    children,
    isEmptySection: file.contentSize === 0,
  };
}

/**
 * The FITC partition: its header facts, and the configuration records its
 * payload carries — the OEM `fitc.cfg`, which on the newer layouts is a
 * partition of its own rather than a low-level file of the volume.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.oemGroup
 */
function oemGroup(
  a: FirmwareAnalysis,
  paths: ConfigRecordPaths = ConfigRecordPaths.none
): Draft | undefined {
  const oem = a.oemConfiguration;
  if (oem === undefined) return undefined;
  // The record lists are rows, not fields; the reflected dump would say
  // "94 entries" and leave the reader no way in.
  const fields = valueFields(oem).filter(
    (one) => one.label !== "records" && one.label !== "recordsByID"
  );
  const byID = oem.recordsByID ?? [];
  const byName = oem.records ?? [];
  if (byID.length > 0 && paths.tableLabel !== undefined) {
    fields.push(field("File Table", paths.tableLabel));
  }
  const children: Draft[] = [];
  if (byID.length > 0) {
    children.push(configByIDGroup(byID, L("Configuration Records"), paths, oem.payloadOffset));
  }
  if (byName.length > 0) {
    const rows = byName.map(
      (record): Draft => ({
        title: record.name.length === 0 ? "Record" : record.name,
        subtitle: sizeText(record.size),
        fields: valueFields(record),
      })
    );
    children.push({
      title: L("Configuration Records"),
      subtitle: countText(rows.length, "record"),
      children: rows,
    });
  }
  return {
    title: L("OEM Configuration"),
    helpTerm: termId("oem-config"),
    subtitle: hexNumber(oem.offset),
    fields,
    children,
  };
}

/**
 * The Unlock Token Flags an unlock-token partition ends with, one node per
 * partition that has them (`UTOK`, `STKN`). Nothing at all when no such
 * partition carries the structure — it is optional in the format, so its
 * absence is not a row saying so.
 *
 * A flat node rather than a group with one child: it is four facts, and a reader
 * should not have to open a folder to see three of them.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.unlockTokenGroups
 */
function unlockTokenGroups(a: FirmwareAnalysis): Draft[] {
  const tokens = a.unlockTokenFlags ?? [];
  return tokens.map(
    (token): Draft => ({
      title: tokens.length === 1 ? "Unlock Token" : `Unlock Token (${token.partition})`,
      helpTerm: termId("utok"),
      subtitle: hexNumber(token.offset),
      range: rangeValue(token.offset, UNLOCK_TOKEN_FLAGS_SIZE),
      fields: new Fields()
        .add("Partition", token.partition)
        .add("Offset", hexNumber(token.offset))
        .add("Delayed Authentication Mode", delayedAuthenticationMode(token.delayedAuthMode))
        .add("Reserved", `0x${token.reservedHex}`).rows,
    })
  );
}

/**
 * Upstream's own wording for the one byte that means something: 0 and 1 are No
 * and Yes, and anything else is a value nobody has seen — said as such rather
 * than rounded to Yes.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.delayedAuthenticationMode
 */
function delayedAuthenticationMode(raw: number): string {
  switch (raw) {
    case 0:
      return "No";
    case 1:
      return "Yes";
    default:
      return `Unknown (${raw})`;
  }
}

/**
 * One ID-keyed Configuration stream as a group of record rows.
 *
 * `payloadOffset` is where the stream's bytes start in the image, when that is
 * knowable: a FITC partition's payload has one position, so its rows stand for
 * real bytes and reveal them. A stream living in a low-level MFS file has none —
 * the file is a FAT chain, and the engine does not expose where its chunks
 * landed.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.configByIDGroup
 */
function configByIDGroup(
  records: readonly MFSConfigIDRecord[],
  title: string,
  paths: ConfigRecordPaths,
  payloadOffset: number | undefined
): Draft {
  const rows = records.map((one): Draft => configIDRow(one, paths, payloadOffset));
  return { title, subtitle: countText(rows.length, "record"), children: rows };
}

/**
 * One record of an ID-keyed stream. Named through the table where it names it,
 * and otherwise by the fallback upstream writes the file out under —
 * `/Unknown/<ID>.bin`, which says the record is real and its name is not known,
 * rather than passing the ID off as a name.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.configIDRow
 */
function configIDRow(
  record: MFSConfigIDRecord,
  paths: ConfigRecordPaths,
  payloadOffset: number | undefined
): Draft {
  const path = paths.path(record.fileID);
  const fileID = bareHexNumber(record.fileID, { digits: 8 });
  return {
    title: path ?? `Record 0x${fileID}`,
    subtitle: sizeText(record.size),
    range:
      payloadOffset === undefined
        ? undefined
        : rangeValue(payloadOffset + record.offset, record.size),
    fields: new Fields()
      .add("File ID", `0x${fileID}`)
      .add("Path", path)
      .add(L("Size"), sizeText(record.size))
      .add("Offset", hexNumber(record.offset))
      // Upstream's "FIT" column: an OEM `fitc.cfg` setting may override the
      // Intel `intl.cfg` one through the Flash Image Tool.
      .add("OEM Configurable", yesNo(record.oemConfigurable))
      .add("Reserved Flags", hexNumber(record.unknownFlags)).rows,
    isEmptySection: record.size === 0,
  };
}

/**
 * What the low-level file a Configuration stream came from is called
 * (upstream's own "006 Intel" / "007 OEM").
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.configStreamTitle
 */
function configStreamTitle(owningFile: number): string {
  switch (owningFile) {
    case 6:
      return "Intel Configuration";
    case 7:
      return L("OEM Configuration");
    default:
      return `Configuration ${owningFile}`;
  }
}

function mmeGroup(a: FirmwareAnalysis): Draft | undefined {
  const dir = a.mmeDirectory;
  if (dir === undefined) return undefined;
  return {
    title: L("$MME Directory"),
    helpTerm: termId("mme"),
    fields: new Fields()
      .add(L("Manifest"), dir.manifestTag)
      .add("Offset", hexNumber(dir.offset))
      .add("Declared Modules", dir.declaredModules)
      .add("Decoded Modules", dir.modules.length).rows,
    children: dir.modules.map(
      (module, index): Draft => ({
        title: L("Module %1$@", index + 1),
        fields: valueFields(module),
      })
    ),
  };
}

function gscGroup(a: FirmwareAnalysis): Draft | undefined {
  const gsc = a.gscInfo;
  return gsc === undefined
    ? undefined
    : { title: L("GSC Info"), fields: valueFields(gsc), helpTerm: termId("gsc") };
}

function oromGroup(a: FirmwareAnalysis): Draft | undefined {
  const images = a.oromImages;
  if (images === undefined || images.length === 0) return undefined;
  const rows = images.map(
    (image, index): Draft => ({
      title: L("Image %1$@", index + 1),
      subtitle: hexNumber(image.offset),
      fields: valueFields(image),
    })
  );
  return {
    title: L("OROM Images"),
    subtitle: countText(rows.length, "image"),
    children: rows,
    helpTerm: termId("orom"),
  };
}

function rbeGroup(a: FirmwareAnalysis): Draft | undefined {
  const rows = a.rbePmMetadata;
  if (rows === undefined || rows.length === 0) return undefined;
  // Read out of the pm / rbe module's decompressed body: the rail, when that
  // module is stored compressed, on the group and on every row.
  const marks = metadataMarks(a);
  const children = rows.map(
    (row, index): Draft => ({
      title: `${row.variant.toUpperCase()} #${index}`,
      // `unknown0` is a raw open word, low signal.
      fields: valueFields(row).filter((one) => one.label !== "unknown0"),
      marks,
    })
  );
  // Upstream's leftover report: what the rbe / pm tables list that no module of
  // the image hashes to.
  const fields: MEAField[] = [];
  const nodes = [...children];
  const unmatched = a.unmatchedMetadataHashes;
  if (unmatched !== undefined) {
    // Every hash accounted for is a check that passed: the done mark.
    fields.push(
      unmatched.length === 0
        ? field(L("Unmatched Hashes"), L("None"), "good")
        : field(L("Unmatched Hashes"), String(unmatched.length))
    );
    if (unmatched.length > 0) {
      nodes.push({
        title: L("Unmatched Hashes"),
        subtitle: String(unmatched.length),
        fields: [
          field(
            L("Meaning"),
            L(
              "Listed by the rbe or pm metadata table, and hashed to by no module of the image — most often an encrypted module (NFTP pavp, PCOD), which cannot be hashed as it is loaded"
            )
          ),
        ],
        children: unmatched.map((hash, index) => ({
          title: L("Hash %1$@", index + 1),
          subtitle: `${hash.slice(0, 16)}…`,
          fields: [field(L("Hash"), hash)],
          marks,
        })),
        marks,
      });
    }
  }
  return {
    title: L("RBE/PM Metadata"),
    helpTerm: termId("rbe-pm"),
    subtitle: countText(rows.length, "row"),
    fields,
    children: nodes,
    marks,
  };
}

/**
 * The region's own digests: the one group whose values the analysis does not
 * compute, being three passes over the region for three rows. It stands with
 * placeholders until selecting it asks for them; asked for and unanswerable, it
 * goes rather than promising numbers for ever.
 */
function checksumsGroup(checksums: MEAChecksums | undefined): Draft | undefined {
  if (checksums === undefined) {
    return {
      title: CHECKSUMS_TITLE,
      fields: [
        field("SHA-256", pendingValue()),
        field("SHA-384", pendingValue()),
        field("CRC-32", pendingValue()),
      ],
    };
  }
  const fields = new Fields()
    .add("SHA-256", checksums.sha256, true)
    .add("SHA-384", checksums.sha384, true)
    .add(
      "CRC-32",
      checksums.crc32 === undefined ? undefined : hexNumber(checksums.crc32, WORD)
    ).rows;
  return fields.length === 0 ? undefined : { title: CHECKSUMS_TITLE, fields };
}

function issuesGroup(a: FirmwareAnalysis, pending: MEAPending): Draft | undefined {
  if (a.issues.length === 0 && !pending.huffman) return undefined;
  const rows = a.issues.map((issue): Draft => {
    const name = titleText(issue.severity);
    return {
      title: name,
      subtitle: issue.message,
      fields: [field(L("Severity"), name), field(L("Message"), issue.message)],
    };
  });
  // The module checks wait for the dictionaries, and until they are read the list is
  // not whole.
  if (pending.huffman) {
    rows.push({
      title: L("Module checks"),
      subtitle: pendingValue(),
      fields: [field(L("Module checks"), pendingValue())],
    });
  }
  return { title: L("Issues"), subtitle: countText(a.issues.length, "issue"), children: rows };
}

// MARK: - A structure nobody hand-mapped

/**
 * A field-by-field dump of a structure the tree does not name row by row:
 * nested objects flatten to `label.path`, a table of rows stops at its count,
 * and an absent or empty value is left out. Offsets, addresses, CRCs, tags,
 * masks, flags and types read as hex; every other number in decimal.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEAValueText.swift#MEAValueText
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEAValueText.swift#MEAValueText.fields
 */
export function valueFields(value: unknown): MEAField[] {
  const out: MEAField[] = [];
  walk(value, "", out);
  return out;
}

function walk(value: unknown, path: string, out: MEAField[]): void {
  if (value === undefined || value === null) return;
  if (typeof value === "boolean") {
    if (path.length > 0) out.push(field(path, yesNo(value)));
    return;
  }
  if (typeof value === "string") {
    if (value.length > 0 && path.length > 0) out.push(field(path, value));
    return;
  }
  if (typeof value === "number" || typeof value === "bigint") {
    if (path.length > 0) out.push(field(path, numberText(value, path)));
    return;
  }
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    const length = Array.isArray(value) ? value.length : (value as Uint8Array).length;
    if (path.length > 0) out.push(field(path, `${length} entries`));
    return;
  }
  if (typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      walk(child, path.length === 0 ? key : `${path}.${key}`, out);
    }
  }
}

function numberText(value: number | bigint, path: string): string {
  const l = path.toLowerCase();
  const isCode =
    l.includes("offset") ||
    l.includes("address") ||
    l.includes("crc") ||
    l.includes("checksum") ||
    l.includes("tag") ||
    l.includes("mask") ||
    l.endsWith("flags") ||
    l.endsWith(".type") ||
    l === "type" ||
    l.includes("deviceid") ||
    l.includes("vendorid");
  if (!isCode) return String(value);
  return hexNumber(value);
}

/**
 * The bench's own facts, under the same names the Summary tab gives them — the two panels
 * are one reading of one dump — on the same gates as the Summary rows.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.firmware
 */
function benchFields(a: FirmwareAnalysis, pending: MEAPending, rows: MEAField[]): void {
  const fromCSME11 = a.family === "csme" && a.version.major >= 11;
  const state = a.manufacturingState;
  if (fromCSME11 && state !== undefined) {
    rows.push(
      field(
        "EOM on First Boot",
        manufacturingStateText(state, a.manufacturingBasis),
        manufacturingStateTone(state),
        manufacturingEvidence(state, a.manufacturingBasis)
      )
    );
  }
  // The board's own record — the live `manuf_lock`, which no build writes. Only a file
  // system whose files carry File IDs has it, and a reading taken without the table says it
  // is still loading; a board that has not made the mark has a dash.
  if (a.family === "csme" && a.mfsVolume?.usesFTBL === true) {
    const lock = a.manufacturingLock;
    rows.push(
      lock === undefined
        ? field(L("Manufacturing Lock"), pending.fileTable ? pendingValue() : "—")
        : field(L("Manufacturing Lock"), manufacturingLockText(lock), manufacturingLockTone(lock))
    );
  }
  const binding = a.hardwareBinding;
  if (binding !== undefined && a.version.major >= 13) {
    const waits = pending.fileTable && binding.kind === "notInImage";
    rows.push(
      field(
        "RPMC Hardware Binding",
        waits ? "Loading…" : hardwareBindingText(binding),
        waits ? "standard" : hardwareBindingTone(binding)
      )
    );
  }
  if (!fromCSME11) return;
  const profile = a.bootGuardProfile;
  rows.push(
    field(
      L("Boot Guard"),
      profile === undefined ? L("No profile record in this image") : bootGuardProfileText(profile),
      profile === undefined ? "standard" : bootGuardProfileTone(profile)
    )
  );
  if (a.oemPublicKeyHash !== undefined) {
    rows.push(field(L("OEM Public Key Hash"), oemPublicKeyHashText(a.oemPublicKeyHash)));
  } else if (a.manifest !== undefined) {
    rows.push(field(L("OEM Public Key Hash"), L("No key material in this image")));
  }
}

/** The tool's word for an enumerated value where its documents give one, the number otherwise. */
const optionText = (options: ReadonlyMap<number, string> | undefined, value: number): string => {
  const word = options?.get(value);
  return word === undefined ? `${value}` : `${word} (${value})`;
};

/**
 * The FPF/UEP settings the `$UEP` area's bit arrays record, under the tool's own sections —
 * the bits the platform would burn at End of Manufacturing. The values are what the build
 * wrote, and most of them are zero.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.uepGroup
 */
function uepGroup(a: FirmwareAnalysis): Draft | undefined {
  const map = uepMapForME(a.version.major);
  if (a.uepSettings === undefined || map === undefined) return undefined;
  const byName = new Map(map.settings.map((one) => [one.name, one]));
  const sections = new Map<string, Draft[]>();
  for (const reading of a.uepSettings) {
    const setting = byName.get(reading.name);
    const section = setting?.section ?? "";
    const rows = sections.get(section) ?? [];
    rows.push({
      title: setting?.label ?? reading.name,
      subtitle: optionText(setting?.options, reading.value),
    });
    sections.set(section, rows);
  }
  return {
    title: L("FPF Settings"),
    children: [...sections].map(([section, children]) => ({
      title: section === "" ? L("Other") : section,
      children,
    })),
  };
}

/**
 * The CPU strap message a CSME 18 image keeps in the FITC partition's MIP table, under the
 * tool's own words — with the message length and its CRC-16, which say the reading is aligned.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.cpuStrapGroup
 */
function cpuStrapGroup(a: FirmwareAnalysis): Draft | undefined {
  const map = cpuStrapMapForME(a.version.major);
  const straps = a.cpuStraps;
  if (straps === undefined || map === undefined) return undefined;
  const byName = new Map(map.fields.map((one) => [one.name, one]));
  return {
    title: L("CPU straps"),
    fields: [
      field(L("Message length"), L("%1$@ words", `${straps.messageLengthWords}`)),
      field("CRC-16", hexNumber(straps.crcStored, { digits: 4 })),
      field("CRC Valid", yesNo(straps.crcValid)),
    ],
    children: straps.readings.map((reading) => {
      const one = byName.get(reading.name);
      return {
        title: one?.label ?? reading.name,
        subtitle: optionText(one?.options, reading.value),
      };
    }),
  };
}

/** The tool's container names, as the panel titles their groups. */
const MIP_CONTAINER_TITLES: Readonly<Record<string, () => string>> = {
  "PMC SoC": () => L("PMC SoC straps"),
  "PMC SOC 2": () => L("PMC SOC 2 straps"),
  "CPU 2": () => L("CPU 2 straps"),
  CSME: () => L("CSME straps"),
  IOE: () => L("IOE straps"),
  "PMC IOE": () => L("PMC IOE straps"),
};

/**
 * The MIP table's other strap containers — each a group of its own under the tool's words,
 * a layout picked by the block's type and length, as the reading was.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.mipStrapGroups
 */
function mipStrapGroups(a: FirmwareAnalysis): Draft[] {
  const map = mipStrapMapForME(a.version.major);
  if (a.mipStraps === undefined || map === undefined) return [];
  const groups: Draft[] = [];
  for (const container of a.mipStraps) {
    const layout = map.containers.find(
      (one) => one.blockType === container.blockType && one.length === container.length
    );
    if (layout === undefined) continue;
    const byName = new Map(layout.fields.map((one) => [one.name, one]));
    groups.push({
      title: MIP_CONTAINER_TITLES[container.name]?.() ?? container.name,
      fields: [
        field(L("Block type"), `${container.blockType}`),
        field(L("Length"), L("%1$@ bytes", `${container.length}`)),
      ],
      children: container.readings.map((reading) => {
        const one = byName.get(reading.name);
        return {
          title: one?.label ?? reading.name,
          subtitle: optionText(one?.options, reading.value),
        };
      }),
    });
  }
  return groups;
}

/**
 * The SPHY OEM configuration the image's `phy_oem_cfg` nvar holds, in the tool's own field
 * names, shown flat: the names carry their section.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.sphyGroup
 */
function sphyGroup(a: FirmwareAnalysis): Draft | undefined {
  const readings = a.sphyNvar;
  if (readings === undefined || readings.length === 0) return undefined;
  return {
    title: L("SPHY OEM configuration"),
    fields: [field(L("Fields"), `${readings.length}`)],
    children: readings.map((reading) => ({ title: reading.name, subtitle: `${reading.value}` })),
  };
}

/**
 * The feature pins the image configures: `/home/gpio/csme_pins`, read through the tool's
 * own value classes. One row per pin, named by what the pin is for and where it is.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/MEACurator.swift#MEACurator.gpioGroup
 */
function gpioGroup(a: FirmwareAnalysis): Draft | undefined {
  const readings = a.gpioPins;
  if (readings === undefined || readings.pins.length === 0) return undefined;
  return {
    title: L("GPIO Pins"),
    subtitle: `${readings.pins.length}`,
    fields: [
      field(L("File"), readings.path),
      field(
        L("Read from"),
        readings.fromImage ? L("OEM Configuration partition") : L("ME file system")
      ),
    ],
    children: readings.pins.map((pin) => {
      const usage = pin.usage ?? `${pin.usageID}`;
      return {
        title: usage,
        subtitle: gpioPinName(pin),
        fields: [
          field(L("Pin"), gpioPinName(pin)),
          field(L("Usage"), usage),
          ...(pin.feature === undefined ? [] : [field(L("Feature"), pin.feature)]),
          field(L("Ownership"), pin.ownership),
          field(L("Pad Mode"), pin.padMode),
        ],
      };
    }),
  };
}
