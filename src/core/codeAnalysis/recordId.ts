import type { AgentArguments } from "@/core/agent/agentArguments";
import { AgentToolError } from "@/core/agent/agentTool";

/**
 * An id as a call brings it: by itself, or as `id-775940e3`. The id of a remark, a proposal or a
 * report is eight hex digits, and some clients send a word that reads as a number (`775940e3`,
 * `64897108`) as one (upstream's `Design/TOOL_CONTRACTS.md`, M16).
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/RecordID.swift#RecordID.read
 */
function readRecordID(text: string): string {
  const id = text.trim();
  return id.toLowerCase().startsWith("id-") ? id.slice(3).toLowerCase() : id;
}

/**
 * The id of a remark, a proposal or a report.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/RecordID.swift#AgentArguments.recordID
 */
export function recordID(args: AgentArguments, name: string): string {
  return optionalRecordID(args, name) ?? args.string(name);
}

/** @upstream Packages/GhidraHost/Sources/GhidraHost/RecordID.swift#AgentArguments.optionalRecordID */
export function optionalRecordID(args: AgentArguments, name: string): string | undefined {
  const value = args.get(name);
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new AgentToolError(
      `Argument \`${name}\`: expected a string. An id that reads as a number, as 775940e3 does, is sent as one by some clients: write it as \`id-775940e3\`.`
    );
  }
  return readRecordID(value);
}
