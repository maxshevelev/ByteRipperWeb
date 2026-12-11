import type { AgentCallRecord, AgentConnectionTag } from "@/core/agent/agentServer";
import { jsonText, prettyText } from "@/core/agent/json";
import { currentLanguage, L } from "@/core/localization/localization";
import { friendlySize } from "@/core/text/byteSize";

/**
 * What the Agent window's log says of a call, column by column — the same words in the table and
 * in the details under it.
 *
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController
 */

/** @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.Column */
export type AgentLogColumn =
  | "time"
  | "connection"
  | "tool"
  | "arguments"
  | "duration"
  | "size"
  | "result";

export const AGENT_LOG_COLUMNS: readonly AgentLogColumn[] = [
  "time",
  "connection",
  "tool",
  "arguments",
  "duration",
  "size",
  "result",
];

export function columnTitle(column: AgentLogColumn): string {
  switch (column) {
    case "time":
      return L("Time");
    case "connection":
      return L("Slot");
    case "tool":
      return L("Tool");
    case "arguments":
      return L("Arguments");
    case "duration":
      return L("Took");
    case "size":
      return L("Answer");
    case "result":
      return L("Result");
  }
}

const two = (value: number) => String(value).padStart(2, "0");

/**
 * A moment as a table's Time column shows it: hours, minutes and seconds, on the 24-hour clock,
 * the same width in every row.
 *
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.timeFormatter
 */
export const clockText = (at: Date): string =>
  `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;

/**
 * A moment as the details list says it: the time of day in the reader's own convention, in the
 * language the interface speaks rather than the browser's.
 *
 * @upstream-differs `DateFormatter.localizedString(…, timeStyle: .medium)` follows the Mac's
 * locale, which is the app's language there; the browser's locale need not be the app's
 */
export const detailTimeText = (at: Date): string =>
  at.toLocaleTimeString(currentLanguage(), { timeStyle: "medium" });

/** @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.text */
export function logText(
  record: AgentCallRecord,
  column: AgentLogColumn,
  now: Date = new Date()
): string {
  switch (column) {
    case "time": {
      // A call still running has no end yet: the row says when it came in.
      return clockText(record.outcome.kind === "running" ? record.started : record.finished);
    }
    case "connection":
      // The slot's number alone; what is behind it is on hover and in the details.
      return record.connection === undefined ? "" : String(record.connection.number);
    case "tool":
      return record.tool;
    case "arguments":
      // The arguments as the agent wrote them: they are the agent's words, and what a reader
      // checks the agent against.
      return jsonText(record.arguments) === "{}" ? "" : jsonText(record.arguments);
    case "duration":
      // A call still running counts up: whole seconds since it came in.
      if (record.outcome.kind === "running") {
        return L(
          "%1$@ s",
          Math.round(Math.max(0, now.getTime() - record.started.getTime()) / 1000)
        );
      }
      return record.durationMilliseconds < 1000
        ? L("%1$@ ms", Math.round(record.durationMilliseconds))
        : L("%1$@ s", (record.durationMilliseconds / 1000).toFixed(1));
    case "size":
      return record.outcome.kind === "running" ? "" : friendlySize(record.answerBytes);
    case "result":
      switch (record.outcome.kind) {
        case "answered":
          return L("Answered");
        case "toolError":
          return record.outcome.message;
        case "overBound":
          return L("Too long, not sent");
        case "cancelled":
          return L("Cancelled");
        case "running":
          return L("Running…");
      }
  }
}

/** @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.isProblem */
export const isProblem = (record: AgentCallRecord): boolean =>
  record.outcome.kind !== "answered" && record.outcome.kind !== "running";

/**
 * The arguments as the agent sent them, laid out: one member to a line, nested ones indented, keys
 * sorted.
 *
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.argumentsText
 */
export const argumentsText = (record: AgentCallRecord): string => prettyText(record.arguments);

/**
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.DetailField
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.DetailField.isProblem
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.DetailField.label
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.DetailField.value
 */
export interface DetailField {
  readonly label: string;
  readonly value: string;
  readonly isProblem: boolean;
}

/**
 * The rows the details list shows for `record`, above its arguments.
 *
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.detailFields
 */
export function detailFields(record: AgentCallRecord, now: Date = new Date()): DetailField[] {
  const running = record.outcome.kind === "running";
  const fields: DetailField[] = [
    {
      label: L("Time"),
      value: detailTimeText(running ? record.started : record.finished),
      isProblem: false,
    },
    { label: L("Took"), value: logText(record, "duration", now), isProblem: false },
    { label: L("Answer"), value: L("%1$@ bytes", record.answerBytes), isProblem: false },
    { label: L("Result"), value: logText(record, "result"), isProblem: isProblem(record) },
  ];
  // Nothing to say yet about how long a call took or what it answered.
  if (running) {
    fields.splice(1, 2);
  }
  if (record.client !== undefined) {
    fields.splice(1, 0, { label: L("Client"), value: record.client, isProblem: false });
  }
  if (record.connection !== undefined) {
    fields.splice(record.client === undefined ? 1 : 2, 0, {
      label: L("Slot"),
      value: slotText(record.connection),
      isProblem: false,
    });
  }
  return fields;
}

/**
 * A slot as the hover and the details say it: its number and what is behind it.
 *
 * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.slotText
 */
export const slotText = (connection: AgentConnectionTag): string =>
  connection.about === undefined
    ? String(connection.number)
    : `${connection.number} — ${connection.about}`;
