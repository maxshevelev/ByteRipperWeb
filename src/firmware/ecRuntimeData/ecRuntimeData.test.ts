import { describe, expect, it } from "vitest";
import { ecFirmwareOf } from "@/firmware/ecImage/ecFirmware";
import { readECChipData } from "@/firmware/ecRuntimeData/ecChipData";
import { LEGION_NM_D562, LEGION_NM_D711 } from "@/firmware/ecRuntimeData/ecEventTable";
import {
  ECAreaKind,
  ecAutoPowerOnArmed,
  ecBoardLogRecords,
  ecBootRetries,
  ecBootWatchdogArmed,
  ecEventLogOverflows,
  ecEventLogStopsRecording,
  ecHasStarted,
  ecKnowsEventCodes,
  ecRuntimeBoard,
  ecSettingsChangeTokenPending,
  ecTopSwapRequested,
  ECRuntimeLayout as Layout,
  NM_D711_LOG_PUSH,
  readECRuntimeData,
} from "@/firmware/ecRuntimeData/ecRuntimeData";
import { ecRuntimeReport } from "@/firmware/ecRuntimeData/ecRuntimeReport";
import { chipRead } from "@/firmware/testing/ecImages";

/** Ported from `ECRuntimeDataTests.swift`. */

/**
 * A chip read with every area erased, then `edit`ed.
 *
 * @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.read
 */
function read(edit: (bytes: Uint8Array) => void): Uint8Array {
  const bytes = new Uint8Array(Layout.chipSize).fill(0xff);
  edit(bytes);
  return bytes;
}

/** @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.log */
function log(records: readonly (readonly number[])[], bytes: Uint8Array): void {
  records.forEach((record, slot) => {
    const at = Layout.eventLog + slot * 4;
    bytes[at] = slot * 4;
    bytes.set(record, at + 1);
  });
}

const runtime = (data: Uint8Array, firmware: string) => {
  const found = readECRuntimeData(data, firmware);
  if (found === undefined) throw new Error("no run-time data read");
  return found;
};

const withRoutine = (edit: (bytes: Uint8Array) => void) =>
  read((bytes) => {
    bytes.set(NM_D711_LOG_PUSH, 0x11436);
    edit(bytes);
  });

describe("the run-time data of an EC chip read", () => {
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testTheValuesAndTheLogOfARead
  it("reads the values and the log", () => {
    const data = read((bytes) => {
      bytes[Layout.bootRetries] = 3;
      bytes[Layout.hostFlags] = 0;
      log(
        [
          [0xfc, 0, 0],
          [0x20, 0x41, 0x00],
          [0x77, 0x30, 0x40],
        ],
        bytes
      );
    });
    const found = runtime(data, LEGION_NM_D562);
    expect(ecBootRetries(found)).toBe(3);
    expect(ecSettingsChangeTokenPending(found)).toBe(false);
    // Erased: not armed.
    expect(ecAutoPowerOnArmed(found)).toBe(false);
    expect(found.events.map((event) => event.code)).toEqual([0xfc, 0x20, 0x77]);
    // 0 is no reading.
    expect(found.events[0]?.processorTemperature).toBeUndefined();
    expect(found.events[1]?.processorTemperature).toBe(0x41);
    expect(found.events[1]?.gpuTemperature).toBeUndefined();
    expect(found.events[1]?.meaning?.action).toBe("reset");
    // A code the firmware never logs.
    expect(found.events[2]?.meaning).toBeUndefined();
    expect(ecKnowsEventCodes(found)).toBe(true);
    expect(found.board).toBe("legionNMD562");
    expect(found.bootWatchdogRaw).toBeUndefined();
    expect(found.areas.map((area) => area.kind)).toEqual([
      ECAreaKind.bootRetries,
      ECAreaKind.hostFlags,
      ECAreaKind.eventLog,
      ECAreaKind.autoPowerOn,
    ]);
    expect(found.areas.map((area) => area.erased)).toEqual([false, false, false, true]);
    expect(found.start).toBe(Layout.bootRetries);
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testAnErasedValueReadsAsTheFirmwareReadsIt
  it("reads an erased value as the firmware reads it", () => {
    const found = runtime(
      read((bytes) => log([[0x01, 0, 0]], bytes)),
      LEGION_NM_D562
    );
    expect(ecBootRetries(found)).toBe(0);
    // FF has bit 1 set.
    expect(ecSettingsChangeTokenPending(found)).toBe(true);
    const armed = runtime(
      read((bytes) => {
        bytes[Layout.autoPowerOn] = 0x7f;
      }),
      LEGION_NM_D562
    );
    expect(ecAutoPowerOnArmed(armed)).toBe(true);
    // A value the firmware never writes.
    const nine = runtime(
      read((bytes) => {
        bytes[Layout.bootRetries] = 9;
      }),
      LEGION_NM_D562
    );
    expect(ecBootRetries(nine)).toBeUndefined();
  });

  // NM-D711: no boot-retry counter, 28 records and the overflow slot, the boot-watchdog flags
  // past the log, codes of its own.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testANMD711Read
  it("reads NM-D711's layout", () => {
    const data = read((bytes) => {
      bytes[Layout.bootRetries] = 3;
      log(
        [
          [0x66, 0x30, 0x40],
          [0x01, 0, 0],
          [0xaa, 0, 0],
        ],
        bytes
      );
      bytes[Layout.bootWatchdog] = 0x03;
    });
    const found = runtime(data, LEGION_NM_D711);
    expect(found.board).toBe("legionNMD711");
    expect(found.identification).toBe("knownBuild");
    // 0x2A600 is not used there.
    expect(found.bootRetriesRaw).toBeUndefined();
    expect(ecBootWatchdogArmed(found)).toBe(true);
    expect(ecTopSwapRequested(found)).toBe(true);
    expect(found.events[0]?.meaning?.action).toBe("toS5");
    // Not NM-D562's 0xAA.
    expect(found.events[2]?.meaning?.action).toBe("resetThenPowerOnWithTopSwap");
    // A written 0x2A600 is data no area explains.
    expect(found.areas.map((area) => area.kind)).toEqual([
      ECAreaKind.unknown,
      ECAreaKind.hostFlags,
      ECAreaKind.eventLog,
      ECAreaKind.bootWatchdog,
      ECAreaKind.autoPowerOn,
    ]);
    expect(ecBoardLogRecords(found.board)).toBe(28);

    // The last record's GPU byte FF sends the next to the overflow slot.
    const overflow = runtime(
      read((bytes) => {
        log([...Array.from({ length: 27 }, () => [0x01, 0, 0]), [0x11, 0x64, 0xff]], bytes);
        bytes.set([0x70, 0x12, 0x40, 0x62], Layout.overflowSlot);
      }),
      LEGION_NM_D711
    );
    expect(overflow.events.length).toBe(29);
    expect(overflow.events.at(-1)?.isOverflow).toBe(true);
    expect(ecEventLogOverflows(overflow)).toBe(true);
    // NM-D562's defect.
    expect(ecEventLogStopsRecording(overflow)).toBe(false);
    // The overflow slot numbers itself 0x70.
    expect(
      readECRuntimeData(
        read((bytes) => {
          log([[0x01, 0, 0]], bytes);
          bytes[Layout.overflowSlot] = 0x10;
        }),
        LEGION_NM_D711
      )
    ).toBeUndefined();
  });

  // A build no review has seen is read as NM-D711 when its code holds that board's log
  // routine, its codes then only probable.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testAnUnknownBuildWithNMD711sLogRoutineIsReadAsNMD711
  it("reads an unknown build with NM-D711's log routine as NM-D711", () => {
    const unknown = "1".repeat(64);
    const found = runtime(
      withRoutine((bytes) => log([[0x66, 0, 0]], bytes)),
      unknown
    );
    expect(found.board).toBe("legionNMD711");
    expect(found.identification).toBe("logRoutine");
    expect(ecKnowsEventCodes(found)).toBe(false);
    const report = ecRuntimeReport(found, undefined, "en");
    expect(report.events[0]?.meaning.endsWith("(probably)")).toBe(true);
    expect(report.eventLogNote).toContain("unknown build");
    expect(report.values[0]?.meaning).toBe("An unknown build, told by its event log code");

    // A log NM-D711 could not have written belongs to another board: a start record, and
    // bytes between the overflow slot and the flags.
    expect(
      readECRuntimeData(
        withRoutine((bytes) =>
          log(
            [
              [0x01, 0, 0],
              [0xfc, 0, 0],
            ],
            bytes
          )
        ),
        unknown
      )
    ).toBeUndefined();
    expect(
      readECRuntimeData(
        withRoutine((bytes) => {
          log([[0x01, 0, 0]], bytes);
          bytes[Layout.overflowSlot + 6] = 0;
        }),
        unknown
      )
    ).toBeUndefined();
    // A known build is not second-guessed.
    expect(
      readECRuntimeData(
        withRoutine((bytes) => log([[0xfc, 0, 0]], bytes)),
        LEGION_NM_D711
      )
    ).toBeDefined();
  });

  // NM-D711's 0x66 is always followed by 0x01 for the same power-off: one event.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testAPairIsOneEvent
  it("shows NM-D711's pair as one event", () => {
    const found = runtime(
      read((bytes) =>
        log(
          [
            [0x66, 0, 0],
            [0x01, 0, 0],
            [0x01, 0, 0],
          ],
          bytes
        )
      ),
      LEGION_NM_D711
    );
    const report = ecRuntimeReport(found, undefined, "en");
    expect(report.events.map((event) => event.code)).toEqual(["0x66 + 0x01", "0x01"]);
    expect(report.events.map((event) => event.number)).toEqual([1, 2]);
    expect(report.recordsWritten).toBe(3);
    expect(report.eventLogNote.startsWith("3 of 28")).toBe(true);
    // NM-D562 has no such pair.
    const d562 = ecRuntimeReport(
      runtime(
        read((bytes) =>
          log(
            [
              [0x66, 0, 0],
              [0x01, 0, 0],
            ],
            bytes
          )
        ),
        LEGION_NM_D562
      ),
      undefined,
      "en"
    );
    expect(d562.events.map((event) => event.code)).toEqual(["0x66", "0x01"]);
  });

  // A firmware nobody checked may keep other things at these addresses.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testAnotherFirmwareIsNotRead
  it("does not read another firmware", () => {
    expect(
      readECRuntimeData(
        read((bytes) => log([[0x01, 0, 0]], bytes)),
        "0".repeat(64)
      )
    ).toBeUndefined();
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testAFullLogWhoseLastGPUByteIsErasedStopsRecording
  it("says a full log whose last GPU byte is erased stops recording", () => {
    const records = [...Array.from({ length: 31 }, () => [0x01, 0x30, 0x40]), [0x01, 0x30, 0xff]];
    const found = runtime(
      read((bytes) => log(records, bytes)),
      LEGION_NM_D562
    );
    expect(found.events.length).toBe(32);
    expect(ecEventLogStopsRecording(found)).toBe(true);
    const fine = runtime(
      read((bytes) => log(records.slice(0, 31), bytes)),
      LEGION_NM_D562
    );
    expect(ecEventLogStopsRecording(fine)).toBe(false);
  });

  // NM-D562's slot 28 is an ordinary record of its 32, not NM-D711's overflow slot:
  // with 29 records and with a full log, none is in an overflow slot and every record
  // counts.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testNMD562sSlot28IsAnOrdinaryRecord
  it.each([29, 32])("reads NM-D562's slot 28 as an ordinary record, with %i records", (count) => {
    const records = Array.from({ length: count }, () => [0x01, 0x30, 0x40]);
    const found = runtime(
      read((bytes) => log(records, bytes)),
      LEGION_NM_D562
    );
    expect(found.events.length).toBe(count);
    expect(found.events.some((event) => event.isOverflow)).toBe(false);
    expect(ecEventLogOverflows(found)).toBe(false);
    const report = ecRuntimeReport(found, undefined, "en");
    expect(report.recordsWritten).toBe(count);
    expect(report.eventLogNote).not.toContain("overflow");
  });

  // Values read off bytes of another layout would be wrong: none are given.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testWhatIsNotThisLayoutIsNotRead
  it("reads nothing that is not this layout", () => {
    // All erased: a BIOS copy.
    expect(
      readECRuntimeData(
        read(() => {}),
        LEGION_NM_D562
      )
    ).toBeUndefined();
    expect(readECRuntimeData(new Uint8Array(0x20000).fill(0xff), LEGION_NM_D562)).toBeUndefined();
    // Slot 0 must say 0.
    expect(
      readECRuntimeData(
        read((bytes) => {
          bytes[Layout.eventLog] = 0x10;
        }),
        LEGION_NM_D562
      )
    ).toBeUndefined();
    // A record after a free slot.
    expect(
      readECRuntimeData(
        read((bytes) => {
          log(
            [
              [1, 0, 0],
              [1, 0, 0],
            ],
            bytes
          );
          bytes[Layout.eventLog + 4] = 0xff;
          bytes[Layout.eventLog + 8] = 8;
          bytes[Layout.eventLog + 9] = 1;
        }),
        LEGION_NM_D562
      )
    ).toBeUndefined();
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testWrittenBytesOutsideTheAreasAreUnknownData
  it("takes written bytes outside the areas for unknown data", () => {
    const found = runtime(
      read((bytes) => {
        log([[1, 0, 0]], bytes);
        bytes[0x2a100] = 0x12;
        bytes[0x2a104] = 0x34;
        bytes[0x2b000] = 0;
      }),
      LEGION_NM_D562
    );
    const unknown = found.areas
      .filter((area) => area.kind === ECAreaKind.unknown)
      .map((area) => [area.start, area.end]);
    expect(unknown).toEqual([
      [0x2a100, 0x2a105],
      [0x2b000, 0x2b001],
    ]);
    // From the sector of the first written byte.
    expect(found.start).toBe(0x2a000);
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataTests.testTheStartedByte
  it("reads the started byte", () => {
    expect(
      ecHasStarted(
        read((bytes) => {
          bytes[0x8d] = 0;
        })
      )
    ).toBe(true);
    expect(
      ecHasStarted(
        read((bytes) => {
          bytes[0x8d] = 0xaf;
        })
      )
    ).toBe(false);
    expect(ecHasStarted(read(() => {}))).toBeUndefined();
  });
});

/**
 * The chip reads at hand, from the folder `EC_CHIP_READS` names: the five Legion reads,
 * NM-D562 twice, NM-D563, NM-D711 twice. A read that is not there skips.
 */
/** @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataRealReadTests.reading */
const reading = (data: Uint8Array) => {
  const firmware = ecFirmwareOf(data);
  if (firmware === undefined) throw new Error("not an EC image");
  return { firmware, runtime: readECRuntimeData(data, firmware.sha256) };
};

const D562 = "ITE_I2C_822702_192KB_CRC32_0x48A9B982.orig.bin";
const d562 = chipRead(D562);
const d562Full = chipRead("ITE_I2C_822702_192KB_CRC32_0x4EB38A0A.orig.bin");
const d563 = chipRead("ITE_I2C_822702_192KB_CRC32_0xD5498830.orig.bin");
const D711 = ["ITE_I2C_822702_192KB.orig.bin", "ITE_I2C_822702_192KB.BAD.orig.bin"];
const d711 = D711.map((name) => chipRead(name));

describe("the chip reads at hand", () => {
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataRealReadTests.testNMD562WithThreeBootRetries
  it.skipIf(d562 === undefined)("reads NM-D562 with three boot retries", () => {
    const { firmware, runtime: found } = reading(d562 as Uint8Array);
    expect(firmware.sha256).toBe(LEGION_NM_D562);
    expect(found).toBeDefined();
    if (found === undefined) return;
    expect(ecBootRetries(found)).toBe(3);
    expect(ecSettingsChangeTokenPending(found)).toBe(false);
    expect(ecAutoPowerOnArmed(found)).toBe(false);
    expect(ecKnowsEventCodes(found)).toBe(true);
    expect(found.events.every((event) => event.meaning !== undefined)).toBe(true);
    expect(found.events.slice(0, 3).map((event) => event.code)).toEqual([0xfc, 0xff, 0xfc]);
    expect(found.areas.some((area) => area.kind === ECAreaKind.unknown)).toBe(false);
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataRealReadTests.testNMD562WithAFullLog
  it.skipIf(d562Full === undefined)("reads NM-D562 with a full log", () => {
    const found = reading(d562Full as Uint8Array).runtime;
    expect(found).toBeDefined();
    if (found === undefined) return;
    expect(ecBootRetries(found)).toBe(0);
    expect(found.events[0]?.code).toBe(0xfd);
    expect(found.areas.some((area) => area.kind === ECAreaKind.unknown)).toBe(false);
  });

  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataRealReadTests.testNMD563RunsTheSameFirmware
  it.skipIf(d563 === undefined)("reads NM-D563 as the same firmware", () => {
    const { firmware, runtime: found } = reading(d563 as Uint8Array);
    expect(firmware.sha256).toBe(LEGION_NM_D562);
    expect(found?.events[1]?.processorTemperature).toBe(0x41);
    expect(found?.events[1]?.code).toBe(0x20);
  });

  // The bytes of a dump from where the module starts in it, read only as a chip read of that
  // very module.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataRealReadTests.testASliceIsReadOnlyAsAChipReadOfItsModule
  it.skipIf(d562 === undefined)("reads a slice only as a chip read of its module", () => {
    const data = d562 as Uint8Array;
    const retries = (slice: Uint8Array, module: string) => {
      const found = readECChipData(slice, module);
      return found?.kind === "ite" ? ecBootRetries(found.runtime) : undefined;
    };
    expect(retries(data, LEGION_NM_D562)).toBe(3);
    // A dump going on.
    const longer = new Uint8Array(data.length + 0x100).fill(0x5a);
    longer.set(data);
    expect(retries(longer, LEGION_NM_D562)).toBe(3);
    // Another module.
    expect(readECChipData(data, "0".repeat(64))).toBeUndefined();
    // A BIOS copy.
    const copy = data.slice();
    copy.fill(0xff, 0x2a000, 0x30000);
    expect(readECChipData(copy, LEGION_NM_D562)).toBeUndefined();
    // A copy inside a whole SPI dump: past its erased areas lies what follows it in the SPI,
    // not FF.
    copy.fill(0x5a, 0x2c000, 0x30000);
    expect(readECChipData(copy, LEGION_NM_D562)).toBeUndefined();
  });

  // Both NM-D711 builds are known, and both hold the log routine that tells an unknown build;
  // NM-D562's does not.
  // @upstream Packages/ECRuntimeData/Tests/ECRuntimeDataTests/ECRuntimeDataTests.swift#ECRuntimeDataRealReadTests.testNMD711sTwoBuilds
  it.skipIf(d711.some((one) => one === undefined) || d562 === undefined)(
    "knows both of NM-D711's builds",
    () => {
      for (const bytes of d711 as Uint8Array[]) {
        const found = reading(bytes).runtime;
        expect(found?.board).toBe("legionNMD711");
        if (found === undefined) continue;
        expect(ecKnowsEventCodes(found)).toBe(true);
        expect(found.events.length).toBeGreaterThan(0);
        expect(found.events.every((event) => event.meaning !== undefined)).toBe(true);
        expect(ecRuntimeBoard(bytes, "")?.board).toBe("legionNMD711");
      }
      // No NM-D711 routine.
      expect(ecRuntimeBoard(d562 as Uint8Array, "")).toBeUndefined();
    }
  );
});
