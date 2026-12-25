import type { GuidKind } from "@/core/codeAnalysis/guidRegistry";
import { swiftJSONString } from "@/core/codeAnalysis/json";
import type { SHA256Digest } from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The request bodies the Ghidra role takes that the tools build: the members upstream's
 * `JSONEncoder` writes, under the same names, one not given left out. The order of the members is
 * ours — their declared order —: Swift's `JSONEncoder` without `.sortedKeys` keeps no order of its
 * own, and the server reads a member by its name, so the order means nothing to it.
 */

/**
 * What a client asks of a module's matches with the registry.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Library.swift#GhidraHost.LibraryRequest
 */
export interface LibraryRequest {
  readonly action: LibraryRequestAction;
  readonly address?: string | undefined;
  readonly id?: string | undefined;
  /** Why a candidate is taken as a variant, or why an entry is declined. */
  readonly reason?: string | undefined;
  readonly candidates?: readonly LibraryCandidate[];
  /** The addresses of functions that are candidates no longer. */
  readonly remove?: readonly string[];
  readonly change?: LibraryChange;
  /**
   * `apply` at `address` puts the entry's text in the project, in place of the function's own,
   * for a review that goes on writing over it.
   */
  readonly takeText?: boolean;
  /** Answer what the apply would do and write nothing. */
  readonly dryRun?: boolean;
}

/** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Library.swift#GhidraHost.LibraryRequest.Action */
export type LibraryRequestAction = "status" | "apply" | "decline" | "candidate" | "entry" | "cite";

/** `request` as the server reads it. */
export function libraryRequestBody(request: LibraryRequest): Uint8Array {
  return encodeUtf8(
    swiftJSONString({
      action: request.action,
      address: request.address,
      id: request.id,
      reason: request.reason,
      candidates: request.candidates?.map((candidate) => ({
        address: candidate.address,
        kind: candidate.kind,
        assert_routine: candidate.assertRoutine,
      })),
      remove: request.remove,
      change:
        request.change === undefined
          ? undefined
          : {
              action: request.change.action,
              id: request.change.id,
              body: request.change.body,
              name: request.change.name,
              reason: request.change.reason,
              file: request.change.file,
              line: request.change.line,
              remove: request.change.remove,
            },
      takeText: request.takeText,
      dryRun: request.dryRun,
    })
  );
}

/**
 * A function proposed for the library registry.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Library.swift#GhidraHost.LibraryCandidate
 */
export interface LibraryCandidate {
  readonly address: string;
  readonly kind: string;
  /**
   * An assert routine: the codes it is called with make variants of the entries that call it, not
   * functions of their own.
   */
  readonly assertRoutine?: boolean | undefined;
}

/**
 * A change of the library registry, or a citation of a body's constant.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryChanges.swift#LibraryChange
 */
export interface LibraryChange {
  readonly action: "take_out" | "restore" | "split" | "cite";
  readonly id?: string | undefined;
  readonly body?: string | undefined;
  readonly name?: string | undefined;
  readonly reason?: string | undefined;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  /** With `cite`: take this file and line away rather than add it. */
  readonly remove?: boolean | undefined;
}

/**
 * A report about a tool, for whoever maintains them.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/IssueBook.swift#IssueBook.Report
 */
export interface IssueReport {
  readonly tool: string;
  readonly arguments?: string | undefined;
  readonly answer?: string | undefined;
  readonly expected: string;
  readonly module?: string | undefined;
  readonly note?: string | undefined;
}

/** `report` as the server reads it. */
export function issueReportBody(report: IssueReport): Uint8Array {
  return encodeUtf8(
    swiftJSONString({
      tool: report.tool,
      arguments: report.arguments,
      answer: report.answer,
      expected: report.expected,
      module: report.module,
      note: report.note,
    })
  );
}

/**
 * `ghidra_guid_add`'s question: a GUID, the name a review gives it, what it is, and where in a
 * module the code shows that.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Guids.swift#GhidraHost.GuidAddRequest
 */
export interface GuidAddRequest {
  readonly guid: string;
  readonly name: string;
  readonly kind: GuidKind;
  readonly module: SHA256Digest;
  readonly address: string;
  readonly note?: string | undefined;
  readonly dryRun?: boolean | undefined;
}

/** `request` as the server reads it: the module by its digest's hex. */
export function guidAddRequestBody(request: GuidAddRequest): Uint8Array {
  return encodeUtf8(
    swiftJSONString({
      guid: request.guid,
      name: request.name,
      kind: request.kind,
      module: request.module.hex,
      address: request.address,
      note: request.note,
      dry_run: request.dryRun,
    })
  );
}

/**
 * A call of the review board.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/TicketBook.swift#TicketBook.Request
 * @upstream-differs the actions and members `ghidra_create` and `ghidra_take` send; `remark` and
 * `status`, and the actions that send them, come with the board's tools (10i)
 */
export interface TicketRequest {
  readonly action: TicketRequestAction;
  readonly agent?: string | undefined;
  readonly module?: string;
  readonly state?: string;
  readonly author?: string;
  readonly id?: string;
  readonly text?: string;
  readonly revision?: number;
  readonly note?: string;
}

/** @upstream Packages/GhidraHost/Sources/GhidraHost/TicketBook.swift#TicketBook.Request.Action */
export type TicketRequestAction = "list" | "read" | "add" | "reply" | "close" | "reviewer";

/** `request` as the server reads it. */
export function ticketRequestBody(request: TicketRequest): Uint8Array {
  return encodeUtf8(
    swiftJSONString({
      action: request.action,
      agent: request.agent,
      module: request.module,
      state: request.state,
      author: request.author,
      id: request.id,
      text: request.text,
      revision: request.revision,
      note: request.note,
    })
  );
}
