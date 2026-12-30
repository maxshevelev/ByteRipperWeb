import type { AppLanguage } from "@/core/localization/appLanguage";
import { LIn, LocalizedText } from "@/core/localization/localization";
import { ECAreaKind, ecAreaName } from "@/firmware/ecRuntimeData/ecRuntimeData";
import type { ECRuntimeReport, ECRuntimeValue } from "@/firmware/ecRuntimeData/ecRuntimeReport";
import {
  type ENESettings,
  ENESettingsLayout,
  type ENESlot,
  eneSlotAddress,
} from "@/firmware/ecRuntimeData/eneSettings";

const hexText = (value: number): string => `0x${value.toString(16).toUpperCase()}`;
const pair = (value: number): string => value.toString(16).toUpperCase().padStart(2, "0");
const byteText = (value: number): string => `0x${pair(value)}`;
const bytesText = (raw: readonly number[]): string => raw.map(pair).join(" ");

/** What a code means; `inferred` where the review only infers it. */
interface Reason {
  readonly text: LocalizedText;
  readonly inferred: boolean;
  readonly detail?: LocalizedText;
}

/**
 * The settings record in words (`ENESettings`).
 *
 * @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettingsReport.swift#ECRuntimeReport.init
 */
export function eneSettingsReport(settings: ENESettings, language: AppLanguage): ECRuntimeReport {
  const Layout = ENESettingsLayout;
  const probably = ` ${LIn("(probably)", language)}`;
  // A build no review has read: what the values mean is probable.
  const doubt = settings.isKnownBuild ? "" : probably;
  const notDecoded = LIn("Meaning not decoded", language);
  const address = (value: number) => `${LIn("Address", language)}: ${hexText(value)}`;
  const slotAt = (slot: number) =>
    LIn("Slot %1$@ at %2$@", language, String(slot), hexText(eneSlotAddress(slot)));

  const values: ECRuntimeValue[] = [
    {
      kind: undefined,
      address: 0x4006,
      row: 0x4006,
      name: LIn("Board", language),
      contents: LIn("Dell Alienware m17 R3, LA-J521P", language),
      meaning: settings.isKnownBuild
        ? LIn("A known build of the firmware", language)
        : LIn("An unknown build, told by its project name", language),
      explanation: [
        settings.isKnownBuild
          ? LIn(
              "The firmware is a build whose code was read: the layout of its settings records is established.",
              language
            )
          : LIn(
              "No review has read this build of the firmware. It carries the project name FDQ51 and keeps its settings records at the same address, so they are read in that project's format; what they mean is probable, not established.",
              language
            ),
      ],
    },
  ];

  // The ring as a whole.
  const { record, candidates } = settings;
  let contents: string;
  let meaning: string;
  if (record !== undefined) {
    contents = slotAt(record.slot);
    meaning = LIn("The record in force", language);
  } else if (candidates.length > 1) {
    contents = LIn("Slots %1$@", language, candidates.map((one) => one.slot).join(", "));
    meaning = LIn(
      "More than one valid record: the EC ignores them and starts with its defaults",
      language
    );
  } else if (settings.slots.every((slot) => slot === "erased")) {
    contents = `${LIn("No valid record", language)} ${LIn("(erased)", language)}`;
    meaning = LIn(
      "Erased, and not written by the EC since: the EC starts with its defaults",
      language
    );
  } else {
    contents = LIn("No valid record", language);
    meaning = LIn("The EC starts with its defaults", language);
  }
  const names: readonly (readonly [ENESlot, string])[] = [
    ["valid", LIn("Valid", language)],
    ["cleared", LIn("Cleared by the EC (00)", language)],
    ["erased", LIn("Erased (FF)", language)],
    ["other", LIn("Other data", language)],
  ];
  const states = names.flatMap(([state, name]) => {
    const slots = settings.slots.flatMap((slot, index) => (slot === state ? [index] : []));
    return slots.length === 0 ? [] : [`${name}: ${slots.join(", ")}`];
  });
  // None of several is in force: their bytes, and nothing read of them.
  const ignored =
    record === undefined
      ? candidates.map(
          (one) => `${slotAt(one.slot)}: ${bytesText(one.raw.slice(0, Layout.recordSize))}`
        )
      : [];
  const firstRow = Layout.records % Layout.window;
  values.push({
    kind: ECAreaKind.settingsRecords,
    address: Layout.records,
    row: firstRow,
    name: ecAreaName(ECAreaKind.settingsRecords).textIn(language),
    contents,
    meaning,
    explanation: [
      LIn(
        "The EC keeps its settings in 16 slots of 128 bytes. It writes a new record to the next slot and clears the slot of the one before, so exactly one slot is valid; a valid slot starts with 5A A5. When there is no single valid record, the EC starts with its defaults.",
        language
      ),
      LIn(
        "The EC clears a slot to 00. FF means that the area was erased from outside, by a programmer for example, or that the image is as distributed.",
        language
      ),
      `${LIn("Slots", language)}:\n${states.join("\n")}`,
      ...ignored,
      address(Layout.records),
    ],
  });

  if (record !== undefined) {
    const add = (
      offset: number,
      name: string,
      contents: string,
      meaning: string,
      explanation: readonly string[]
    ) => {
      const at = eneSlotAddress(record.slot) + offset;
      values.push({
        kind: ECAreaKind.settingsRecords,
        address: at,
        // A review's row stands at the first slot's byte.
        row: firstRow + offset,
        name,
        contents,
        meaning,
        explanation: [...explanation, address(at)],
      });
    };
    const said = (reason: Reason | undefined) =>
      reason === undefined
        ? notDecoded
        : reason.text.textIn(language) + (reason.inferred ? probably : doubt);
    const at = (offset: number) => byteText(record.raw[offset] as number);

    add(
      Layout.powerOnReason,
      LIn("Last power-on", language),
      byteText(record.powerOnReason),
      said(powerOnReason(record.powerOnReason)),
      [
        LIn(
          "Why the EC last started to power the laptop on. It is not written while the input latch is set, because the EC then refuses to power on.",
          language
        ),
      ]
    );

    const shutdown = shutdownReason(record.shutdownReason);
    const explanation = [
      LIn(
        "Why the EC last shut the laptop down by itself. It is stored only while the laptop is on.",
        language
      ),
    ];
    if (shutdown?.detail !== undefined) explanation.push(shutdown.detail.textIn(language));
    if (record.restartCountdownRan) {
      explanation.push(LIn("Bit 7 is set: the restart countdown was running.", language));
    }
    add(
      Layout.shutdownReason,
      LIn("Last forced shutdown", language),
      at(Layout.shutdownReason),
      said(shutdown),
      explanation
    );

    add(
      Layout.shutdownByte,
      LIn("Byte stored with the shutdown", language),
      byteText(record.shutdownByte),
      record.keepsByte
        ? LIn("EC RAM byte stored with this shutdown reason", language)
        : LIn("Not written with this shutdown reason; left from an earlier shutdown", language),
      [
        LIn(
          "The EC stores one byte of its RAM here with the shutdown reasons 0x02, 0x0A and 0x0C only, and only when the restart countdown was not running. Otherwise the value is left over from an earlier shutdown.",
          language
        ),
      ]
    );

    add(Layout.resetCause, LIn("Reset cause", language), byteText(record.resetCause), notDecoded, [
      LIn("A code for what reset the EC. The meanings of its values are not decoded.", language),
    ]);

    add(
      Layout.inputLatch,
      LIn("Input latch", language),
      at(Layout.inputLatch),
      record.inputLatch === undefined
        ? LIn("A value the firmware never writes", language)
        : (record.inputLatch
            ? LIn("Set: the EC refuses to power on", language)
            : LIn("Not set", language)) + doubt,
      [
        LIn(
          "The EC sets the latch when the rail protection (signal OV_UV_P1) trips. While it is set, the EC refuses to power on and keeps the adapter input off. It is stored in flash only when a battery was present; once stored, it survives a loss of all power.",
          language
        ),
        LIn(
          "The EC clears the latch when the power button is held for 25 to 40 seconds with the laptop off.",
          language
        ),
      ]
    );

    const bytes = LIn("Bytes", language);
    const raw = [
      `${bytes} 0x00–0x0F: ${bytesText(record.raw.slice(0x00, 0x10))}`,
      `${bytes} 0x10–0x1D: ${bytesText(record.raw.slice(0x10, Layout.recordSize))}`,
    ];
    const rest = record.raw.slice(Layout.recordSize);
    if (rest.some((byte) => byte !== 0)) raw.push(`${bytes} 0x1E–0x7F: ${bytesText(rest)}`);
    values.push({
      kind: ECAreaKind.settingsRecords,
      address: eneSlotAddress(record.slot),
      row: -1,
      name: LIn("Record bytes", language),
      contents: LIn("%1$@ bytes", language, String(Layout.recordSize)),
      meaning: LIn("The other bytes are not decoded", language),
      explanation: [
        ...raw,
        LIn(
          "Bytes 0x0F, 0x13 (a counter) and 0x19 are settings the EC keeps; what they set is not known.",
          language
        ),
      ],
    });
  }
  values.push({
    kind: ECAreaKind.hostData,
    address: Layout.hostData,
    row: Layout.hostData % Layout.window,
    name: ecAreaName(ECAreaKind.hostData).textIn(language),
    contents:
      LIn("8 × 256 bytes", language) +
      (settings.hostDataErased ? ` ${LIn("(erased)", language)}` : ""),
    meaning: LIn("Not decoded: the computer's own data", language),
    explanation: [
      LIn(
        "The computer's own software reads and writes this block through the EC. It holds data of this computer, device identifiers among them, so ByteRipper does not decode it.",
        language
      ),
      address(Layout.hostData),
    ],
  });

  return {
    values,
    note:
      settings.isKnownBuild && record?.railTripAndLatch === true
        ? LIn(
            "The last forced shutdown stored is a trip of the rail protection while the laptop was on, and the input latch is set. The latch may come from a later trip. The record does not say which rail.",
            language
          )
        : undefined,
    eventLog: undefined,
    events: [],
    eventLogNote: "",
    recordsWritten: 0,
    logRecords: 0,
  };
}

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettingsReport.swift#ECRuntimeReport.powerOnReason */
function powerOnReason(code: number): Reason | undefined {
  switch (code) {
    case 0x00:
      return { text: LocalizedText.of("No reason stored"), inferred: false };
    case 0x01:
      return { text: LocalizedText.of("Power button"), inferred: false };
    case 0x02:
      return { text: LocalizedText.of("Restart countdown"), inferred: false };
    case 0x07:
      return { text: LocalizedText.of("Requested by the chipset"), inferred: true };
    case 0x08:
    case 0x09:
      return { text: LocalizedText.of("Related to the adapter"), inferred: true };
    case 0x0a:
      return { text: LocalizedText.of("Lid opened"), inferred: false };
    default:
      return undefined;
  }
}

/** @upstream Packages/ECRuntimeData/Sources/ECRuntimeData/ENESettingsReport.swift#ECRuntimeReport.shutdownReason */
function shutdownReason(code: number): Reason | undefined {
  switch (code) {
    case 0x00:
      return { text: LocalizedText.of("No reason stored"), inferred: false };
    case 0x01:
      return {
        text: LocalizedText.of("The chipset ended the running state"),
        inferred: true,
        detail: LocalizedText.of(
          "Probably the chipset drove SLP_S4# low: an ordinary shutdown ends this way too."
        ),
      };
    case 0x02:
      return {
        text: LocalizedText.of("Processor temperature limit"),
        inferred: true,
        detail: LocalizedText.of("No code that stores this reason was found."),
      };
    case 0x0a:
      return {
        text: LocalizedText.of("Battery too hot"),
        inferred: false,
        detail: LocalizedText.of("The battery reached 70 °C."),
      };
    case 0x0c:
      return { text: LocalizedText.of("Battery voltage low"), inferred: false };
    case 0x17:
      return {
        text: LocalizedText.of("The running state ended with SLP_S4# still high"),
        inferred: true,
      };
    case 0x1b:
      return {
        text: LocalizedText.of("Rail protection tripped"),
        inferred: false,
        detail: LocalizedText.of(
          "The board's protection against overvoltage and undervoltage of its rails (signal OV_UV_P1) tripped while the laptop was on."
        ),
      };
    case 0x1c:
      return {
        text: LocalizedText.of("Battery protection, cause not decoded"),
        inferred: false,
      };
    default:
      return undefined;
  }
}
