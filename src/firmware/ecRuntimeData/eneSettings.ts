import { ENE_8051 } from "@/firmware/ecImage/ecChipFamily";
import type { ECFirmware } from "@/firmware/ecImage/ecFirmware";
import { type ECArea, ECAreaKind } from "@/firmware/ecRuntimeData/ecRuntimeData";

/**
 * Offsets in the chip read.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout
 */
export const ENESettingsLayout = {
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.chipSize */
  chipSize: 0x28000,
  /**
   * The ring's slots, up to the host data block.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.records
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.recordsRange
   */
  records: 0x27000,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.slotSize */
  slotSize: 0x80,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.slots */
  slots: 16,
  /**
   * What a record's first bytes hold; the rest of its slot is not written.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.recordSize
   */
  recordSize: 0x1e,
  /**
   * The computer's own data, its identifiers among them, to the chip's end: named, and never
   * decoded.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.hostData
   */
  hostData: 0x27800,
  /**
   * Where the code sees the page the records are on: a review gives their addresses in this
   * 16 KB window.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.window
   */
  window: 0x4000,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.header */
  header: [0x5a, 0xa5],
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.powerOnReason */
  powerOnReason: 0x04,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.shutdownReason */
  shutdownReason: 0x05,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.shutdownByte */
  shutdownByte: 0x06,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.resetCause */
  resetCause: 0x08,
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Layout.inputLatch */
  inputLatch: 0x1a,
} as const;

/**
 * The project name the image carries.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.project
 */
const PROJECT = "FDQ51";

/**
 * The builds whose routines were read, by module SHA-256.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.builds
 */
const BUILDS: ReadonlySet<string> = new Set([
  "5d4dd31c125f046d4b2f5dbc0fa0cee2a10160a3be47ff53b38541eaa79b5c16",
  "1f75a2510de1ea1b8d6e30bd670d85e3ab68749289988783e8263f695009f5a2",
]);

/**
 * What a slot of the ring holds:
 *
 * - `valid` — opens with 5A A5;
 * - `cleared` — all 00: cleared by the EC;
 * - `erased` — all FF: erased from outside and not written since;
 * - `other` — written bytes without the header.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Slot
 */
export type ENESlot = "valid" | "cleared" | "erased" | "other";

/**
 * A slot that opens with the header.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record
 */
export interface ENERecord {
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.slot */
  readonly slot: number;
  /**
   * The whole slot.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.raw
   */
  readonly raw: readonly number[];
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.powerOnReason */
  readonly powerOnReason: number;
  /**
   * The reason without bit 7.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.shutdownReason
   */
  readonly shutdownReason: number;
  /**
   * Bit 7: the restart countdown was running.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.restartCountdownRan
   */
  readonly restartCountdownRan: boolean;
  /**
   * One byte of EC RAM the firmware keeps with some shutdown reasons only (`keepsByte`);
   * otherwise it is left from an earlier one.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.shutdownByte
   */
  readonly shutdownByte: number;
  /**
   * The firmware compares the whole byte: with bit 7 none is kept.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.keepsByte
   */
  readonly keepsByte: boolean;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.resetCause */
  readonly resetCause: number;
  /**
   * The EC refuses power-on and keeps the adapter input off; undefined for a value the
   * firmware never writes.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.inputLatch
   */
  readonly inputLatch: boolean | undefined;
  /**
   * The last forced shutdown stored is a trip of the rail protection, and the latch is set. The
   * two need not be of one trip: clearing the latch leaves the reason, and a trip with the
   * laptop off sets the latch and stores no reason.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.Record.railTripAndLatch
   */
  readonly railTripAndLatch: boolean;
}

function recordOf(slot: number, raw: readonly number[]): ENERecord {
  const at = (offset: number) => raw[offset] as number;
  const reason = at(ENESettingsLayout.shutdownReason);
  const shutdownReason = reason & 0x7f;
  const latch = at(ENESettingsLayout.inputLatch);
  const inputLatch = latch === 0 ? false : latch === 1 ? true : undefined;
  return {
    slot,
    raw,
    powerOnReason: at(ENESettingsLayout.powerOnReason),
    shutdownReason,
    restartCountdownRan: (reason & 0x80) !== 0,
    shutdownByte: at(ENESettingsLayout.shutdownByte),
    keepsByte: [0x02, 0x0a, 0x0c].includes(reason),
    resetCause: at(ENESettingsLayout.resetCause),
    inputLatch,
    railTripAndLatch: inputLatch === true && shutdownReason === 0x1b,
  };
}

/**
 * The settings an ENE KB9542 keeps in its own flash, read from a dump of the controller's chip:
 * a ring of 16 slots of 80h bytes, one of which holds the record in force.
 *
 * The layout is the one of the firmware `FDQ51` (Dell Alienware m17 R3, LA-J521P), learnt from
 * the review of module 5d4dd31c (its `eflash_area` record). The build read off the boards at
 * hand, 1f75a251, holds the same routines at the same addresses, compared instruction by
 * instruction: only the addresses they name differ, where the code they lead to has moved.
 * Another board's KB9542 keeps a ring of the same form with bytes no review has explained: it is
 * not read.
 *
 * The EC writes a record to the next slot and clears the one before, so one slot is valid; with
 * none, or more than one, it starts with its defaults and clears all 16 before it writes again.
 * Its own clearing leaves 00; FF is a chip erased from outside, or an image as distributed.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings
 */
export interface ENESettings {
  /**
   * Whether a review read this build's routines, or it is told by the project name and the
   * place of its records alone.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.isKnownBuild
   */
  readonly isKnownBuild: boolean;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.slots */
  readonly slots: readonly ENESlot[];
  /**
   * Every slot that opens with the header.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.candidates
   */
  readonly candidates: readonly ENERecord[];
  /**
   * The one in force: undefined when no slot is valid, and when more than one is.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.record
   */
  readonly record: ENERecord | undefined;
  /**
   * Every byte of the host data block is FF.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.hostDataErased
   */
  readonly hostDataErased: boolean;
}

/**
 * The settings of `slice`, which starts with the image `firmware` was read from; undefined for
 * any other firmware, and for bytes that end before the chip does.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.init
 */
export function readENESettings(slice: Uint8Array, firmware: ECFirmware): ENESettings | undefined {
  const { family } = firmware;
  if (
    family.id !== ENE_8051.id ||
    firmware.version !== PROJECT ||
    family.runtimeAreaIsRead !== true ||
    family.runtimeAreaStart !== ENESettingsLayout.records ||
    family.slotEnd !== ENESettingsLayout.chipSize ||
    slice.length < ENESettingsLayout.chipSize
  ) {
    return undefined;
  }
  return eneSettingsOf(slice, BUILDS.has(firmware.sha256.toLowerCase()));
}

/**
 * The settings of `data`, a chip read of this layout.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.init
 */
export function eneSettingsOf(data: Uint8Array, isKnownBuild: boolean): ENESettings {
  const Layout = ENESettingsLayout;
  const slots: ENESlot[] = [];
  const candidates: ENERecord[] = [];
  for (let slot = 0; slot < Layout.slots; slot++) {
    const at = eneSlotAddress(slot);
    const raw = Array.from(data.subarray(at, at + Layout.slotSize));
    if (Layout.header.every((byte, index) => raw[index] === byte)) {
      slots.push("valid");
      candidates.push(recordOf(slot, raw));
    } else if (raw.every((byte) => byte === 0x00)) {
      slots.push("cleared");
    } else if (raw.every((byte) => byte === 0xff)) {
      slots.push("erased");
    } else {
      slots.push("other");
    }
  }
  return {
    isKnownBuild,
    slots,
    candidates,
    record: candidates.length === 1 ? candidates[0] : undefined,
    hostDataErased: data.subarray(Layout.hostData, Layout.chipSize).every((byte) => byte === 0xff),
  };
}

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.areas */
export const eneSettingsAreas = (settings: ENESettings): readonly ECArea[] => [
  {
    kind: ECAreaKind.settingsRecords,
    start: ENESettingsLayout.records,
    end: ENESettingsLayout.hostData,
    erased: settings.slots.every((slot) => slot === "erased"),
  },
  {
    kind: ECAreaKind.hostData,
    start: ENESettingsLayout.hostData,
    end: ENESettingsLayout.chipSize,
    erased: settings.hostDataErased,
  },
];

/**
 * Where a slot starts in the chip read.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettings.swift#ENESettings.address
 */
export const eneSlotAddress = (slot: number): number =>
  ENESettingsLayout.records + slot * ENESettingsLayout.slotSize;
