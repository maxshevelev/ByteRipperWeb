import { LocalizedText } from "@/core/localization/localization";
import { ITE_NDS32 } from "@/firmware/ecImage/ecChipFamily";
import { ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import {
  type ECEventMeaning,
  ecEventTable,
  LEGION_NM_D562,
  LEGION_NM_D711,
} from "@/firmware/ecRuntimeData/ecEventTable";

/**
 * Where the areas lie: offsets in the chip read, which are the EC's flash addresses.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout
 */
export const ECRuntimeLayout = {
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.chipSize */
  chipSize: 0x30000,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.sector */
  sector: 0x400,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.bootRetries */
  bootRetries: 0x2a600,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.hostFlags */
  hostFlags: 0x2a800,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.eventLog */
  eventLog: 0x2b800,
  /**
   * NM-D562's records; NM-D711 has `nmD711Records`.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.eventLogRecords
   */
  eventLogRecords: 32,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.nmD711Records */
  nmD711Records: 28,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.eventRecordSize */
  eventRecordSize: 4,
  /**
   * NM-D711: where a record lands after one whose GPU byte is FF, and every later one
   * with it.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.overflowSlot
   */
  overflowSlot: 0x2b870,
  /**
   * NM-D711: the boot-watchdog flags, past the log.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.bootWatchdog
   */
  bootWatchdog: 0x2b87f,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.autoPowerOn */
  autoPowerOn: 0x2bc00,
  /**
   * The byte inside the image the EC clears at its first start.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Layout.startedByte
   */
  startedByte: 0x8d,
} as const;

/**
 * One of the areas, or written bytes no area explains. The number is the UEFI tree's
 * node subtype.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.AreaKind
 */
export const ECAreaKind = {
  bootRetries: 1,
  hostFlags: 2,
  eventLog: 3,
  autoPowerOn: 4,
  bootWatchdog: 5,
  /** Written bytes outside every known area. */
  unknown: 0xff,
} as const;

export type ECAreaKind = (typeof ECAreaKind)[keyof typeof ECAreaKind];

/** @web-only the `init(rawValue:)` Swift synthesises for the enum */
export const ecAreaKind = (value: number | undefined): ECAreaKind | undefined =>
  (Object.values(ECAreaKind) as number[]).includes(value ?? -1) ? (value as ECAreaKind) : undefined;

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.AreaKind.name */
export function ecAreaName(kind: ECAreaKind): LocalizedText {
  switch (kind) {
    case ECAreaKind.bootRetries:
      return LocalizedText.of("Boot retry counter");
    case ECAreaKind.hostFlags:
      return LocalizedText.of("Host flags");
    case ECAreaKind.eventLog:
      return LocalizedText.of("Event log");
    case ECAreaKind.autoPowerOn:
      return LocalizedText.of("Auto power-on");
    case ECAreaKind.bootWatchdog:
      return LocalizedText.of("Boot watchdog");
    case ECAreaKind.unknown:
      return LocalizedText.of("Unknown data");
  }
}

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Area */
export interface ECArea {
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Area.kind */
  readonly kind: ECAreaKind;
  /**
   * In the chip read, half-open.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Area.range
   */
  readonly start: number;
  readonly end: number;
  /**
   * Every byte is FF: the sector was erased and not written since.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Area.erased
   */
  readonly erased: boolean;
}

/**
 * The board a firmware is built for: what its run-time data holds. NM-D562 and NM-D563
 * are one firmware; NM-D711 is the Legion 5 Pro 16ITH6H.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Board
 */
export type ECBoard = "legionNMD562" | "legionNMD711";

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Board.name */
export const ecBoardName = (board: ECBoard): LocalizedText =>
  board === "legionNMD562"
    ? LocalizedText.of("Lenovo Legion, NM-D562 or NM-D563")
    : LocalizedText.of("Lenovo Legion 5 Pro 16ITH6H, NM-D711");

/**
 * The log's records, not counting NM-D711's overflow slot.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Board.logRecords
 */
export const ecBoardLogRecords = (board: ECBoard): number =>
  board === "legionNMD711" ? ECRuntimeLayout.nmD711Records : ECRuntimeLayout.eventLogRecords;

/**
 * How the board was told:
 *
 * - `knownBuild` — the firmware is a build a review established;
 * - `logRoutine` — a build no review has seen, whose code holds the board's event-log
 *   routine: the log's format is that board's, what its codes mean only probably.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Identification
 */
export type ECIdentification = "knownBuild" | "logRoutine";

/**
 * One record of the event log.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Event
 */
export interface ECEvent {
  /**
   * The slot it is in, from 0: the log is in time order from 0. NM-D711's overflow
   * slot is slot 28.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Event.slot
   */
  readonly slot: number;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Event.code */
  readonly code: number;
  /**
   * Whole °C; nothing where the record holds 0, which means no reading.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Event.processorTemperature
   */
  readonly processorTemperature: number | undefined;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Event.gpuTemperature */
  readonly gpuTemperature: number | undefined;
  /**
   * What the code means, when the firmware's codes are known.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Event.meaning
   */
  readonly meaning: ECEventMeaning | undefined;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Event.raw */
  readonly raw: readonly number[];
  /**
   * NM-D711: the record lies in the overflow slot. Set where the record is read, by
   * the board: NM-D562's slot 28 is an ordinary record of its 32, so the slot number
   * alone cannot say it.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.Event.isOverflow
   */
  readonly isOverflow: boolean;
}

/**
 * What the embedded controller wrote in its own flash, read from a dump of the
 * controller's chip: the boot-retry counter, the host's persistent flag, the event log
 * and the auto power-on byte.
 *
 * The layout is the one of Lenovo's Legion EC firmware (`ITE8380-EC-V0.00`, NM-D562 and
 * NM-D563 on IT8227E, NM-D711 on IT8380), learnt from the review of module 889159a7 (its
 * `eflash_area` record) and checked on the chip reads of NM-D562, NM-D563 and NM-D711,
 * which all keep these areas at the same addresses. Each area is a 1 KiB erase sector of
 * its own; an erased sector reads FF.
 *
 * The boards differ in what they keep there (`ECBoard`): NM-D711 has no boot-retry
 * counter, a shorter log with an overflow slot and a byte of boot-watchdog flags after
 * it, and event codes of its own. A firmware is told by its module SHA-256 from the
 * builds whose review established its board; a build no review has seen is read as
 * NM-D711 when its code holds that board's event-log routine, its codes' meanings then
 * only probable.
 *
 * A copy of the image in a BIOS update holds the areas erased: there is nothing to read
 * there, and nothing is read.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData
 */
export interface ECRuntimeData {
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.board */
  readonly board: ECBoard;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.identification */
  readonly identification: ECIdentification;
  /**
   * The areas in address order, with the written stretches no area explains among them.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.areas
   */
  readonly areas: readonly ECArea[];
  /**
   * Where the run-time data starts: the first area, or written bytes before it, at the
   * start of their sector.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.start
   */
  readonly start: number;
  /**
   * The counter as stored; FF is 0. Nothing on a board without it (NM-D711).
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.bootRetriesRaw
   */
  readonly bootRetriesRaw: number | undefined;
  /**
   * NM-D711's boot-watchdog flags as stored; nothing on another board.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.bootWatchdogRaw
   */
  readonly bootWatchdogRaw: number | undefined;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.hostFlagsRaw */
  readonly hostFlagsRaw: number;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.autoPowerOnRaw */
  readonly autoPowerOnRaw: number;
  /**
   * The written records, oldest first; NM-D711's overflow slot last.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.events
   */
  readonly events: readonly ECEvent[];
}

/**
 * The EC's own resets in a row after the BIOS did not confirm a power-on: 0 to 3.
 * Nothing for a value the firmware never writes, and on a board without the counter.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.bootRetries
 */
export function ecBootRetries(runtime: ECRuntimeData): number | undefined {
  const raw = runtime.bootRetriesRaw;
  if (raw === undefined) return undefined;
  if (raw === 0xff) return 0;
  return raw <= 3 ? raw : undefined;
}

/**
 * FF, erased, is 0.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.bootWatchdogFlags
 */
const bootWatchdogFlags = (runtime: ECRuntimeData): number => {
  const raw = runtime.bootWatchdogRaw;
  return raw === undefined || raw === 0xff ? 0 : raw;
};

/**
 * Bit 0: the host armed the boot watchdog.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.bootWatchdogArmed
 */
export const ecBootWatchdogArmed = (runtime: ECRuntimeData): boolean =>
  (bootWatchdogFlags(runtime) & 0x01) !== 0;

/**
 * Bit 1: the watchdog ran its count out and asked for Top Swap; with bit 0 the EC makes
 * the PCH boot from the backup boot block at every power-on.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.topSwapRequested
 */
export const ecTopSwapRequested = (runtime: ECRuntimeData): boolean =>
  (bootWatchdogFlags(runtime) & 0x02) !== 0;

/**
 * Bit 1: the one-shot permission for a change of BIOS settings made from the operating
 * system is pending. An erased byte reads as set.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.settingsChangeTokenPending
 */
export const ecSettingsChangeTokenPending = (runtime: ECRuntimeData): boolean =>
  (runtime.hostFlagsRaw & 0x02) !== 0;

/**
 * Bit 7 clear: the machine powers on by itself the next time it comes out of G3 with
 * the adapter in, once.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.autoPowerOnArmed
 */
export const ecAutoPowerOnArmed = (runtime: ECRuntimeData): boolean =>
  (runtime.autoPowerOnRaw & 0x80) === 0;

/**
 * Whether what the codes mean is established for this build; for a build told by its
 * log routine it is only probable.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.knowsEventCodes
 */
export const ecKnowsEventCodes = (runtime: ECRuntimeData): boolean =>
  runtime.identification === "knownBuild";

/**
 * NM-D562: the log is full and its last record's GPU byte is FF: the firmware then takes
 * the log as not full and loses every later record.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.eventLogStopsRecording
 */
export function ecEventLogStopsRecording(runtime: ECRuntimeData): boolean {
  const last = runtime.events[runtime.events.length - 1];
  return (
    runtime.board === "legionNMD562" &&
    runtime.events.length === ECRuntimeLayout.eventLogRecords &&
    last?.raw[last.raw.length - 1] === 0xff
  );
}

/**
 * NM-D711: a record lies in the overflow slot, where every later record overwrites the
 * one before.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.eventLogOverflows
 */
export function ecEventLogOverflows(runtime: ECRuntimeData): boolean {
  const last = runtime.events[runtime.events.length - 1];
  return last !== undefined && last.isOverflow;
}

/**
 * The builds whose review established their board, by module SHA-256: NM-D562 and
 * NM-D563 (one firmware), and NM-D711's two — the one in the BIOS images and one in none
 * of them, its log code the same.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.builds
 */
export const EC_RUNTIME_BUILDS: ReadonlyMap<string, ECBoard> = new Map([
  [LEGION_NM_D562, "legionNMD562"],
  [LEGION_NM_D711, "legionNMD711"],
  ["4cd959a439cda27b076e895a83e2ba91df960889832c578f2dc1d358bf1eef37", "legionNMD711"],
]);

/**
 * NM-D711's event-log push: the shift of the 4-byte history of codes at
 * 0x80367..0x8036A, then the call of the append routine. Once in each NM-D711 build,
 * never in NM-D562's. Its RAM addresses are in it, so a build that moves them is not
 * found: it is then not read at all.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.nmD711LogPush
 */
export const NM_D711_LOG_PUSH: readonly number[] = [
  0xfc, 0x00, 0x46, 0x10, 0x00, 0x80, 0x00, 0x20, 0x83, 0x69, 0x10, 0x20, 0x83, 0x6a, 0x00, 0x20,
  0x83, 0x68, 0x10, 0x20, 0x83, 0x69, 0x00, 0x20, 0x83, 0x67, 0x10, 0x00, 0x83, 0x67, 0x10, 0x20,
  0x83, 0x68, 0x49,
];

/**
 * The board of a chip read of `firmware`, and how it was told; nothing for a firmware
 * nothing here knows — it may keep other things at these addresses.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.board
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.contains
 */
export function ecRuntimeBoard(
  bytes: Uint8Array,
  firmware: string
): { readonly board: ECBoard; readonly identification: ECIdentification } | undefined {
  const known = EC_RUNTIME_BUILDS.get(firmware.toLowerCase());
  if (known !== undefined) return { board: known, identification: "knownBuild" };
  const code = bytes.subarray(0, ITE_NDS32.runtimeAreaStart);
  return containsBytes(code, NM_D711_LOG_PUSH)
    ? { board: "legionNMD711", identification: "logRoutine" }
    : undefined;
}

function containsBytes(bytes: Uint8Array, pattern: readonly number[]): boolean {
  const first = pattern[0];
  if (first === undefined || bytes.length < pattern.length) return false;
  const last = bytes.length - pattern.length;
  for (let at = bytes.indexOf(first); at >= 0 && at <= last; at = bytes.indexOf(first, at + 1)) {
    if (pattern.every((byte, index) => bytes[at + index] === byte)) return true;
  }
  return false;
}

/**
 * The run-time data of `slice` when it is an EC image read off its chip — the image,
 * then its run-time data — and of firmware `module` (its SHA-256); nothing for anything
 * else: a BIOS copy, another module, another firmware, bytes past the chip that are not
 * this layout.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.read
 */
export function readECRuntimeDataSlice(
  slice: Uint8Array,
  module: string
): ECRuntimeData | undefined {
  const chip = slice.subarray(0, ECRuntimeLayout.chipSize);
  const firmware = ecFirmwareOf(chip);
  if (
    firmware === undefined ||
    !firmware.chipRead ||
    firmware.sha256.toLowerCase() !== module.toLowerCase()
  ) {
    return undefined;
  }
  return readECRuntimeData(chip, firmware.sha256);
}

const recordAt = (bytes: Uint8Array, at: number): number[] =>
  Array.from(bytes.subarray(at, at + ECRuntimeLayout.eventRecordSize));

const eventOf = (
  slot: number,
  record: readonly number[],
  table: ReadonlyMap<number, ECEventMeaning>,
  isOverflow = false
): ECEvent => {
  const code = record[1] as number;
  const cpu = record[2] as number;
  const gpu = record[3] as number;
  return {
    slot,
    code,
    processorTemperature: cpu === 0 ? undefined : cpu,
    gpuTemperature: gpu === 0 ? undefined : gpu,
    meaning: table.get(code),
    raw: record,
    isOverflow,
  };
};

/**
 * The run-time data of a chip read of `firmware` (the module's SHA-256,
 * `ECFirmware.sha256`). Nothing for a firmware whose board is not told
 * (`ecRuntimeBoard`), and when the bytes are not a whole chip read of this layout: the
 * wrong size, the areas all erased, or an event log whose slots do not number themselves
 * as the firmware writes them — values read off another layout would be wrong, so none
 * are given.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.init
 */
export function readECRuntimeData(bytes: Uint8Array, firmware: string): ECRuntimeData | undefined {
  const Layout = ECRuntimeLayout;
  if (bytes.length !== Layout.chipSize) return undefined;
  const told = ecRuntimeBoard(bytes, firmware);
  if (told === undefined) return undefined;
  const { board, identification } = told;
  const byte = (at: number) => ({ start: at, end: at + 1 });
  const records = ecBoardLogRecords(board);
  const known: { readonly kind: ECAreaKind; readonly start: number; readonly end: number }[] =
    board === "legionNMD562"
      ? [
          { kind: ECAreaKind.bootRetries, ...byte(Layout.bootRetries) },
          { kind: ECAreaKind.hostFlags, ...byte(Layout.hostFlags) },
          {
            kind: ECAreaKind.eventLog,
            start: Layout.eventLog,
            end: Layout.eventLog + records * Layout.eventRecordSize,
          },
          { kind: ECAreaKind.autoPowerOn, ...byte(Layout.autoPowerOn) },
        ]
      : // The log runs on through its overflow slot; 0x2A600 is not used.
        [
          { kind: ECAreaKind.hostFlags, ...byte(Layout.hostFlags) },
          {
            kind: ECAreaKind.eventLog,
            start: Layout.eventLog,
            end: Layout.overflowSlot + Layout.eventRecordSize,
          },
          { kind: ECAreaKind.bootWatchdog, ...byte(Layout.bootWatchdog) },
          { kind: ECAreaKind.autoPowerOn, ...byte(Layout.autoPowerOn) },
        ];
  const erasedIn = (start: number, end: number) =>
    bytes.subarray(start, end).every((one) => one === 0xff);
  const areas: ECArea[] = known.map((area) => ({
    ...area,
    erased: erasedIn(area.start, area.end),
  }));
  if (areas.every((area) => area.erased)) return undefined;

  // The log: slot n holds 4n in its first byte, FF once free, and no record after a
  // free slot.
  const table = ecEventTable(board);
  const events: ECEvent[] = [];
  let freeSeen = false;
  for (let slot = 0; slot < records; slot++) {
    const record = recordAt(bytes, Layout.eventLog + slot * Layout.eventRecordSize);
    if (record[0] === 0xff) {
      freeSeen = true;
      continue;
    }
    if (freeSeen || record[0] !== slot * Layout.eventRecordSize) return undefined;
    events.push(eventOf(slot, record, table));
  }
  // NM-D711's overflow slot: FF, or a record that numbers itself 0x70.
  if (board === "legionNMD711" && bytes[Layout.overflowSlot] !== 0xff) {
    const record = recordAt(bytes, Layout.overflowSlot);
    if (record[0] !== Layout.overflowSlot - Layout.eventLog) return undefined;
    events.push(eventOf(records, record, table, true));
  }

  // A build told only by its log routine whose log NM-D711 could not have written — a
  // start or reset-cause code, or bytes between the overflow slot and the flags — is
  // another board's: not read.
  if (identification === "logRoutine") {
    const foreign = new Set([0x03, 0x22, 0xec, 0xfc, 0xfd, 0xfe, 0xff]);
    if (
      events.some((event) => foreign.has(event.code)) ||
      !erasedIn(Layout.overflowSlot + Layout.eventRecordSize, Layout.bootWatchdog)
    ) {
      return undefined;
    }
  }

  // Written bytes outside the areas, a stretch per sector, from where the family keeps
  // run-time data: an image never reaches there.
  const first = Math.min(...known.map((area) => area.start));
  const unknown: ECArea[] = [];
  for (let at = ITE_NDS32.runtimeAreaStart; at < Layout.chipSize; at += Layout.sector) {
    let low: number | undefined;
    let high: number | undefined;
    for (let offset = at; offset < at + Layout.sector; offset++) {
      if (bytes[offset] === 0xff) continue;
      if (known.some((area) => offset >= area.start && offset < area.end)) continue;
      low ??= offset;
      high = offset;
    }
    if (low !== undefined && high !== undefined) {
      unknown.push({ kind: ECAreaKind.unknown, start: low, end: high + 1, erased: false });
    }
  }
  const firstUnknown = unknown[0];
  return {
    board,
    identification,
    areas: [...areas, ...unknown].sort((a, b) => a.start - b.start),
    start: Math.min(
      first,
      firstUnknown === undefined
        ? first
        : Math.floor(firstUnknown.start / Layout.sector) * Layout.sector
    ),
    bootRetriesRaw: board === "legionNMD562" ? bytes[Layout.bootRetries] : undefined,
    bootWatchdogRaw: board === "legionNMD711" ? bytes[Layout.bootWatchdog] : undefined,
    hostFlagsRaw: bytes[Layout.hostFlags] as number,
    autoPowerOnRaw: bytes[Layout.autoPowerOn] as number,
    events,
  };
}

/**
 * What the byte the EC clears at its first start says: true once the EC has started
 * from this flash, false for an image as distributed, nothing for any other value.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeData.swift#ECRuntimeData.hasStarted
 */
export function ecHasStarted(image: Uint8Array): boolean | undefined {
  if (image.length <= ECRuntimeLayout.startedByte) return undefined;
  switch (image[ECRuntimeLayout.startedByte]) {
    case 0x00:
      return true;
    case 0xaf:
      return false;
    default:
      return undefined;
  }
}
