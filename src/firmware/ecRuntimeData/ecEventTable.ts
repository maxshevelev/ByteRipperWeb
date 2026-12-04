import { LocalizedText } from "@/core/localization/localization";
import type { ECBoard } from "@/firmware/ecRuntimeData/ecRuntimeData";

/**
 * What the EC does after recording an event.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventAction
 */
export type ECEventAction =
  | "shutdownWithRSMRST"
  | "reset"
  | "watchdogReset"
  | "toS5"
  | "interruptsMasked"
  | "resetThenPowerOn"
  | "toS5ThenPowerOn"
  | "powerButtonHeld"
  | "resetThenPowerOnWithTopSwap";

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventAction.text */
export function ecEventActionText(action: ECEventAction): LocalizedText {
  switch (action) {
    case "shutdownWithRSMRST":
      return LocalizedText.of("The EC pulses RSMRST and shuts the machine down.");
    case "reset":
      return LocalizedText.of("The EC resets itself.");
    case "watchdogReset":
      return LocalizedText.of("The EC resets itself through its watchdog.");
    case "toS5":
      return LocalizedText.of("The machine goes to S5.");
    case "interruptsMasked":
      return LocalizedText.of("The EC masks its interrupts.");
    case "resetThenPowerOn":
      return LocalizedText.of("The EC pulses RSMRST, then powers the machine on from S5.");
    case "toS5ThenPowerOn":
      return LocalizedText.of(
        "The machine goes to S5 and is powered on again about 3 seconds later."
      );
    case "powerButtonHeld":
      return LocalizedText.of(
        "The EC holds the power button signal (PBTN_OUT_N) low for about 5 seconds."
      );
    case "resetThenPowerOnWithTopSwap":
      return LocalizedText.of(
        "The EC resets itself through its watchdog and powers the machine on again with Top Swap: the chipset boots from the backup boot block."
      );
  }
}

/**
 * What an event code of the log means: what happened, and what the EC did about it when
 * it did more than record it.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventMeaning
 */
export interface ECEventMeaning {
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventMeaning.event */
  readonly event: LocalizedText;
  /** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventMeaning.action */
  readonly action: ECEventAction | undefined;
  /**
   * The meaning is the review's inference, not read off the code.
   *
   * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventMeaning.inferred
   */
  readonly inferred: boolean;
}

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventTable.m */
const m = (event: LocalizedText, action?: ECEventAction, inferred = false): ECEventMeaning => ({
  event,
  action,
  inferred,
});

/**
 * Lenovo Legion NM-D562 and NM-D563, `ITE8380-EC-V0.00`: the review of module 889159a7
 * (its `EC_EVENT_CODE`).
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventTable.legionNMD562
 */
export const LEGION_NM_D562 = "889159a794a3015e5547312b224db1f43c76daeddb90069ee856e32b6eac2b39";
/**
 * Lenovo Legion 5 Pro 16ITH6H, NM-D711, the build in its BIOS images: the review of
 * module d9039697.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventTable.legionNMD711
 */
export const LEGION_NM_D711 = "d90396971052e6980b3e0baad9e2473fe1ad323e8e95feb4069380d4636f4a5c";

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventTable.nmD562 */
const NM_D562: ReadonlyMap<number, ECEventMeaning> = new Map([
  [0x01, m(LocalizedText.of("Normal shutdown to S5"))],
  [
    0x03,
    m(LocalizedText.of("Processor thermal trip: CPU_THERMTRIP low in S0"), "shutdownWithRSMRST"),
  ],
  [0x04, m(LocalizedText.of("The host asked for power state S5"))],
  [0x08, m(LocalizedText.of("The power-state timer ran out outside S5 and G3"), "toS5")],
  [0x0a, m(LocalizedText.of("Battery above 64 °C in S0"), "shutdownWithRSMRST")],
  [
    0x0b,
    m(
      LocalizedText.of("A board temperature sensor (0x4C or 0x4D) stopped answering in S0"),
      "reset"
    ),
  ],
  [
    0x0e,
    m(
      LocalizedText.of("The battery stopped answering in S0 or S3 while not charging"),
      "shutdownWithRSMRST"
    ),
  ],
  [0x11, m(LocalizedText.of("Processor at or above 115 °C for 3 polls"), "watchdogReset")],
  [0x12, m(LocalizedText.of("GPU at or above 98 °C for 3 polls"), "watchdogReset")],
  [0x20, m(LocalizedText.of("The GPU stopped answering temperature reads in S0"), "reset")],
  [0x22, m(LocalizedText.of("The processor temperature sensor (0x4C) stopped answering"), "reset")],
  [
    0x33,
    m(
      LocalizedText.of("Board near the processor (diode QS16) at or above 112 °C for 3 polls"),
      "watchdogReset"
    ),
  ],
  [
    0x34,
    m(
      LocalizedText.of("Board near the GPU (diode QS15) at or above 97 °C for 3 polls"),
      "watchdogReset"
    ),
  ],
  [
    0x3a,
    m(LocalizedText.of("The RSMRST delay the host requested ran out in S0"), "shutdownWithRSMRST"),
  ],
  [0x40, m(LocalizedText.of("Battery at 2 % on battery power for 50 polls"), "shutdownWithRSMRST")],
  [0xa6, m(LocalizedText.of("Battery fault, step 1"), "interruptsMasked")],
  [0xa7, m(LocalizedText.of("Battery fault, step 2"))],
  [
    0xa8,
    m(
      LocalizedText.of(
        "Battery command 0x8C failed 6 times, or the battery fault handling stopped below 95 %"
      )
    ),
  ],
  [0xa9, m(LocalizedText.of("The second battery query failed 6 times"))],
  [
    0xaa,
    m(
      LocalizedText.of("Platform reset requested by the host; the machine was still in S0"),
      "resetThenPowerOn"
    ),
  ],
  [0xec, m(LocalizedText.of("EC start after a reset of its core only"), undefined, true)],
  [
    0xfc,
    m(
      LocalizedText.of("EC start after power reached the EC, or the second record of one start"),
      undefined,
      true
    ),
  ],
  [0xfd, m(LocalizedText.of("EC start after an unidentified hardware reset"))],
  [0xfe, m(LocalizedText.of("EC start after a watchdog reset"), undefined, true)],
  [
    0xff,
    m(
      LocalizedText.of("EC start after a watchdog reset, the EC's own resets included"),
      undefined,
      true
    ),
  ],
]);

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventTable.nmD711 */
const NM_D711: ReadonlyMap<number, ECEventMeaning> = new Map([
  [0x01, m(LocalizedText.of("Normal shutdown to S5; the temperatures are always 0"))],
  [0x04, m(LocalizedText.of("The host asked for power-off"), "toS5")],
  [0x08, m(LocalizedText.of("The power-state timer ran out outside S5 and G3"), "toS5ThenPowerOn")],
  [0x0a, m(LocalizedText.of("Battery at or above 65 °C in S0"), "watchdogReset")],
  [
    0x0b,
    m(
      LocalizedText.of(
        "The temperature sensor at SMBus address 0x4D failed 69 reads in a row in S0"
      ),
      "watchdogReset"
    ),
  ],
  [
    0x0e,
    m(
      LocalizedText.of("The battery did not answer for 150 polls on battery power, in S0 or S3"),
      "watchdogReset"
    ),
  ],
  [0x11, m(LocalizedText.of("Processor at or above 100 °C on 4 checks in a row"), "watchdogReset")],
  [0x12, m(LocalizedText.of("GPU at or above 98 °C on 4 checks in a row"), "watchdogReset")],
  [0x20, m(LocalizedText.of("The GPU stopped answering temperature reads in S0"), "watchdogReset")],
  [
    0x33,
    m(
      LocalizedText.of("Board sensor remote 2 (0x4D, register 0x23) at or above 99 °C on 4 checks"),
      "watchdogReset"
    ),
  ],
  [
    0x34,
    m(
      LocalizedText.of("Board sensor remote 1 (0x4D, register 0x01) at or above 97 °C on 4 checks"),
      "watchdogReset"
    ),
  ],
  [
    0x3a,
    m(LocalizedText.of("The power-off countdown the host set ran out in S0"), "powerButtonHeld"),
  ],
  [
    0x40,
    m(
      LocalizedText.of("Battery level below 3 on battery power in S0 for 50 polls"),
      "powerButtonHeld"
    ),
  ],
  [
    0x66,
    m(
      LocalizedText.of(
        "The platform stayed in reset: EC_PLT_RST_N still low after EC_SYS_PWROK at power-on"
      ),
      "toS5"
    ),
  ],
  [0xa6, m(LocalizedText.of("Battery fault, step 1"), "interruptsMasked")],
  [0xa7, m(LocalizedText.of("Battery fault, step 2"))],
  [
    0xa8,
    m(
      LocalizedText.of(
        "Battery command failed 6 times, or the battery fault handling stopped below 95 %"
      )
    ),
  ],
  [0xa9, m(LocalizedText.of("The second battery query failed 6 times"))],
  [
    0xaa,
    m(
      LocalizedText.of(
        "Boot watchdog ran out: the host did not acknowledge the power-on in about 45 seconds"
      ),
      "resetThenPowerOnWithTopSwap"
    ),
  ],
]);

/**
 * The event codes of the boards whose review established them. A code is a board's own:
 * another board of the family logs the same number for something else — 0xAA is a
 * platform reset on NM-D562 and the boot watchdog on NM-D711.
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventTable
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ECEventTable.swift#ECEventTable.table
 */
export const ecEventTable = (board: ECBoard): ReadonlyMap<number, ECEventMeaning> =>
  board === "legionNMD562" ? NM_D562 : NM_D711;
