import { swiftJSONString } from "@/core/codeAnalysis/json";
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
 * @upstream-differs the actions and members `ghidra_create` sends; `candidates` and `change`, and
 * the actions that send them, come with the library's tools (10i)
 */
export interface LibraryRequest {
  readonly action: LibraryRequestAction;
  readonly address?: string;
  readonly id?: string;
  /** Why a candidate is taken as a variant, or why an entry is declined. */
  readonly reason?: string;
  /** The addresses of functions that are candidates no longer. */
  readonly remove?: readonly string[];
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
      remove: request.remove,
      takeText: request.takeText,
      dryRun: request.dryRun,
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
