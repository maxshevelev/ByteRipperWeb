import type { AppLanguage } from "@/core/localization/appLanguage";
import { LIn } from "@/core/localization/localization";
import { ecEventActionText } from "@/firmware/ecRuntimeData/ecEventTable";
import {
  ECAreaKind,
  type ECEvent,
  type ECRuntimeData,
  ECRuntimeLayout,
  ecAreaName,
  ecAutoPowerOnArmed,
  ecBoardLogRecords,
  ecBoardName,
  ecBootRetries,
  ecBootWatchdogArmed,
  ecEventLogOverflows,
  ecEventLogStopsRecording,
  ecKnowsEventCodes,
  ecSettingsChangeTokenPending,
  ecTopSwapRequested,
} from "@/firmware/ecRuntimeData/ecRuntimeData";

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Value */
export interface ECRuntimeValue {
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Value.kind */
  readonly kind: ECAreaKind | undefined;
  /**
   * Where it lies in the chip read: what a review's flash area row is keyed by.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Value.address
   */
  readonly address: number;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Value.name */
  readonly name: string;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Value.contents */
  readonly contents: string;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Value.meaning */
  readonly meaning: string;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Value.explanation */
  readonly explanation: readonly string[];
  /**
   * The address a review's flash area row has for it: not `address` for a firmware whose code
   * sees the flash through a window.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Value.row
   */
  readonly row: number;
}

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Event */
export interface ECRuntimeReportEvent {
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Event.number */
  readonly number: number;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Event.code */
  readonly code: string;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Event.meaning */
  readonly meaning: string;
  /**
   * The temperatures recorded with it; empty when none.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Event.data
   */
  readonly data: string;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.Event.explanation */
  readonly explanation: readonly string[];
}

/**
 * The run-time data in words: each value's contents, what it means in a few words and
 * in full, and the event log a row per record — what every place that shows the values
 * draws.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport
 */
export interface ECRuntimeReport {
  /**
   * The values in address order: whether the EC has started, the counter, the host
   * flags, the auto power-on, then unknown data.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.values
   */
  readonly values: readonly ECRuntimeValue[];
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.events */
  readonly events: readonly ECRuntimeReportEvent[];
  /**
   * What the values as a whole say, under their table.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.note
   */
  readonly note: string | undefined;
  /**
   * The flash address of the event log; undefined for a firmware that keeps none.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.eventLog
   */
  readonly eventLog: number | undefined;
  /**
   * What the log as a whole says: how full it is, and what is wrong.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.eventLogNote
   */
  readonly eventLogNote: string;
  /**
   * The records written, a pair shown as one event counted twice.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.recordsWritten
   */
  readonly recordsWritten: number;
  /**
   * How many records the board's log holds.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.logRecords
   */
  readonly logRecords: number;
}

const byteText = (value: number): string =>
  `0x${value.toString(16).toUpperCase().padStart(2, "0")}`;
const hexText = (value: number): string => `0x${value.toString(16).toUpperCase()}`;

/**
 * The report of `runtime` in `language`; `started` is what the image's own byte says.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECRuntimeReport.swift#ECRuntimeReport.init
 */
export function ecRuntimeReport(
  runtime: ECRuntimeData,
  started: boolean | undefined,
  language: AppLanguage
): ECRuntimeReport {
  const Layout = ECRuntimeLayout;
  const values: Omit<ECRuntimeValue, "row">[] = [];
  const erased = (value: number) => (value === 0xff ? ` ${LIn("(erased)", language)}` : "");
  const address = (value: number) => `${LIn("Address", language)}: ${hexText(value)}`;

  if (started !== undefined) {
    values.push({
      kind: undefined,
      address: Layout.startedByte,
      name: LIn("EC started", language),
      contents: started ? LIn("Yes", language) : LIn("No", language),
      meaning: started
        ? LIn("The EC has started from this flash", language)
        : LIn("The image is as distributed; the EC has not started from it", language),
      explanation: [
        LIn(
          "The EC clears one byte of its signature (0x8D) the first time it starts from its flash: 0xAF as distributed, 0x00 once started. The byte does not count towards the module's identity.",
          language
        ),
      ],
    });
  }
  const known = runtime.identification === "knownBuild";
  values.push({
    kind: undefined,
    address: 0x80,
    name: LIn("Board", language),
    contents: ecBoardName(runtime.board).textIn(language),
    meaning: known
      ? LIn("A known build of the firmware", language)
      : LIn("An unknown build, told by its event log code", language),
    explanation: [
      known
        ? LIn(
            "The firmware is a build whose review established its board and the layout of its run-time data.",
            language
          )
        : LIn(
            "No review has seen this build of the firmware. Its code holds the routine that writes this board's event log, so the log is read in this board's format; what each event code means is probable, not established.",
            language
          ),
    ],
  });
  if (runtime.bootRetriesRaw !== undefined) {
    const raw = runtime.bootRetriesRaw;
    const retries = ecBootRetries(runtime);
    values.push({
      kind: ECAreaKind.bootRetries,
      address: Layout.bootRetries,
      name: ecAreaName(ECAreaKind.bootRetries).textIn(language),
      contents: (retries === undefined ? byteText(raw) : String(retries)) + erased(raw),
      meaning:
        retries === undefined
          ? LIn("A value the firmware never writes", language)
          : retries === 0
            ? LIn("The last power-on reached the BIOS confirmation", language)
            : LIn("The BIOS did not confirm the last power-ons", language),
      explanation: [
        LIn(
          "How many times in a row the EC reset itself because the BIOS did not confirm a power-on (host command 0x8E) within about 21 seconds of entering S0. At most 3; the EC clears the counter shortly after the BIOS confirms. A value other than 0 means the last power-ons did not get as far as the BIOS driver that sends the confirmation.",
          language
        ),
        address(Layout.bootRetries),
      ],
    });
  }
  values.push({
    kind: ECAreaKind.hostFlags,
    address: Layout.hostFlags,
    name: ecAreaName(ECAreaKind.hostFlags).textIn(language),
    contents: byteText(runtime.hostFlagsRaw) + erased(runtime.hostFlagsRaw),
    meaning: ecSettingsChangeTokenPending(runtime)
      ? LIn("Settings change from the OS: allowed once", language)
      : LIn("Settings change from the OS: not allowed", language),
    explanation: [
      runtime.board === "legionNMD711"
        ? LIn(
            "Bit 1 is a one-shot permission for a change of BIOS settings made from the operating system: the host sets it with the message 01 51 'ZCL', and the BIOS takes it, probably with command 0x7F, before it applies such a change. The EC keeps it across resets and does not act on it itself. An erased byte reads as set. The other bits are not used.",
            language
          )
        : LIn(
            "Bit 1 is a one-shot permission for a change of BIOS settings made from the operating system: the host sets it with command 0x59/0xA3, and the BIOS takes it with command 0x7F before it applies such a change. The EC keeps it across resets and does not act on it itself. An erased byte reads as set. The other bits are not used.",
            language
          ),
      address(Layout.hostFlags),
    ],
  });
  if (runtime.bootWatchdogRaw !== undefined) {
    const raw = runtime.bootWatchdogRaw;
    const armed = ecBootWatchdogArmed(runtime);
    const topSwap = ecTopSwapRequested(runtime);
    const meaning = armed
      ? topSwap
        ? LIn("Top Swap forced: every power-on boots from the backup boot block", language)
        : LIn("Armed by the host", language)
      : topSwap
        ? LIn("Top Swap requested; the watchdog is not armed", language)
        : LIn("Not armed", language);
    values.push({
      kind: ECAreaKind.bootWatchdog,
      address: Layout.bootWatchdog,
      name: ecAreaName(ECAreaKind.bootWatchdog).textIn(language),
      contents: byteText(raw) + erased(raw),
      meaning,
      explanation: [
        LIn(
          "Bit 0: the host armed the boot watchdog. While it is set, every power-on starts a count of about 45 seconds, which the host stops once the BIOS is running. Bit 1: the count ran on for about 40 seconds without a stop, and Top Swap was requested. While both bits are set, the EC drives TOP_SWAP_EN high at every power-on, so the chipset boots from the backup boot block. When the count runs out the EC logs event 0xAA, resets itself and powers the machine on again. Only the host clears bit 1. An erased byte reads as 0. The reading as a BIOS boot watchdog with Top Swap recovery is an inference; the bits and what they do are established.",
          language
        ),
        address(Layout.bootWatchdog),
      ],
    });
  }
  values.push({
    kind: ECAreaKind.autoPowerOn,
    address: Layout.autoPowerOn,
    name: ecAreaName(ECAreaKind.autoPowerOn).textIn(language),
    contents: byteText(runtime.autoPowerOnRaw) + erased(runtime.autoPowerOnRaw),
    meaning: ecAutoPowerOnArmed(runtime) ? LIn("Armed", language) : LIn("Not armed", language),
    explanation: [
      LIn(
        "Bit 7 clear arms one automatic power-on: the next time the EC goes from G3 to S5 with the adapter in, it powers the machine on by itself and then erases the byte. Probably used to finish an update after a power loss.",
        language
      ),
      address(Layout.autoPowerOn),
    ],
  });
  for (const area of runtime.areas) {
    if (area.kind !== ECAreaKind.unknown) continue;
    values.push({
      kind: ECAreaKind.unknown,
      address: area.start,
      name: `${ecAreaName(ECAreaKind.unknown).textIn(language)} ${hexText(area.start)}`,
      contents: LIn("%1$@ bytes", language, String(area.end - area.start)),
      meaning: LIn("Not known to be written by the EC firmware", language),
      explanation: [
        LIn(
          "Bytes written outside every area the EC firmware is known to use. What wrote them is unknown.",
          language
        ),
      ],
    });
  }

  const slot = (event: ECEvent): string => {
    const at = hexText(Layout.eventLog + event.slot * Layout.eventRecordSize);
    const where = event.isOverflow
      ? LIn("Overflow slot at %1$@", language, at)
      : LIn("Slot %1$@ at %2$@", language, String(event.slot), at);
    const bytes = event.raw.map((one) => one.toString(16).toUpperCase().padStart(2, "0"));
    return `${where}. ${LIn("Bytes", language)}: ${bytes.join(" ")}`;
  };
  // NM-D711 logs a normal shutdown, 0x01, after every 0x66, for the same power-off: the
  // pair is one event.
  const shown: [ECEvent, ECEvent | undefined][] = [];
  for (let index = 0; index < runtime.events.length; ) {
    const event = runtime.events[index] as ECEvent;
    const next = runtime.events[index + 1];
    if (
      runtime.board === "legionNMD711" &&
      event.code === 0x66 &&
      next !== undefined &&
      next.code === 0x01 &&
      !next.isOverflow
    ) {
      shown.push([event, next]);
      index += 2;
    } else {
      shown.push([event, undefined]);
      index += 1;
    }
  }
  const knowsCodes = ecKnowsEventCodes(runtime);
  const events = shown.map(([event, shutdown], number): ECRuntimeReportEvent => {
    const code = byteText(event.code) + (shutdown === undefined ? "" : " + 0x01");
    let meaning: string;
    const explanation: string[] = [];
    const known = event.meaning;
    if (known !== undefined) {
      meaning = known.event.textIn(language);
      if (known.inferred || !knowsCodes) meaning += ` ${LIn("(probably)", language)}`;
      explanation.push(`${meaning}.`);
      if (known.action !== undefined) {
        explanation.push(ecEventActionText(known.action).textIn(language));
      }
    } else {
      meaning = LIn("A code the firmware is not known to log", language);
      explanation.push(`${meaning}.`);
    }
    if (shutdown !== undefined) {
      explanation.push(
        LIn(
          "The firmware logs a normal shutdown (0x01) after this event for the same power-off; the two records are one event.",
          language
        )
      );
    }
    if (event.isOverflow) {
      explanation.push(
        LIn(
          "The record lies in the overflow slot, past the log: every record written after it overwrites it there.",
          language
        )
      );
    }
    const data: string[] = [];
    if (event.processorTemperature !== undefined) {
      data.push(LIn("Processor %1$@ °C", language, String(event.processorTemperature)));
    }
    if (event.gpuTemperature !== undefined) {
      data.push(LIn("GPU %1$@ °C", language, String(event.gpuTemperature)));
    }
    explanation.push(slot(event));
    if (shutdown !== undefined) explanation.push(slot(shutdown));
    return { number: number + 1, code, meaning, data: data.join(", "), explanation };
  });
  const recordsWritten = runtime.events.filter((event) => !event.isOverflow).length;
  const logRecords = ecBoardLogRecords(runtime.board);
  const notes = [
    LIn("%1$@ of %2$@ records written", language, String(recordsWritten), String(logRecords)),
  ];
  if (!knowsCodes) {
    notes.push(
      LIn("An unknown build of the firmware: the meanings of the codes are probable.", language)
    );
  }
  if (ecEventLogOverflows(runtime)) {
    notes.push(
      LIn("A record lies in the overflow slot: every later record overwrites it there.", language)
    );
  }
  if (ecEventLogStopsRecording(runtime)) {
    notes.push(
      LIn(
        "The log is full and its last record ends in FF: the EC takes the log as not full and records nothing more until it is erased.",
        language
      )
    );
  }
  return {
    values: values.map((value) => ({ ...value, row: value.address })),
    note: undefined,
    eventLog: Layout.eventLog,
    events,
    eventLogNote: notes.join(". "),
    recordsWritten,
    logRecords,
  };
}
