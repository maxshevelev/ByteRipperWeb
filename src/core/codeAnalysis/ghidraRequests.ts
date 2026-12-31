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
      change: libraryChangeValue(request.change),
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

/** `change` as its members go. */
function libraryChangeValue(change: LibraryChange | undefined) {
  return change === undefined
    ? undefined
    : {
        action: change.action,
        id: change.id,
        body: change.body,
        name: change.name,
        reason: change.reason,
        file: change.file,
        line: change.line,
        remove: change.remove,
      };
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
 */
export interface TicketRequest {
  readonly action: TicketRequestAction;
  readonly agent?: string | undefined;
  readonly module?: string | undefined;
  readonly state?: string | undefined;
  readonly author?: string | undefined;
  readonly remark?: NewRemark;
  readonly id?: string | undefined;
  readonly text?: string | undefined;
  readonly status?: TicketStatus | undefined;
  readonly revision?: number | undefined;
  readonly note?: string | undefined;
}

/**
 * How much a remark matters.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/TicketBook.swift#TicketBook.Severity
 */
export type TicketSeverity = "wrong" | "misleading" | "cosmetic";

/** @upstream Packages/GhidraHost/Sources/GhidraHost/TicketBook.swift#TicketBook.Severity */
export const TICKET_SEVERITIES: readonly TicketSeverity[] = ["wrong", "misleading", "cosmetic"];

/**
 * Where a remark stands.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/TicketBook.swift#TicketBook.Status
 */
export type TicketStatus = "open" | "answered" | "fixed" | "wont_fix" | "verified";

/** @upstream Packages/GhidraHost/Sources/GhidraHost/TicketBook.swift#TicketBook.Status */
export const TICKET_STATUSES: readonly TicketStatus[] = [
  "open",
  "answered",
  "fixed",
  "wont_fix",
  "verified",
];

/**
 * A remark a verifier adds to a module's ticket.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/TicketBook.swift#TicketBook.NewRemark
 */
export interface NewRemark {
  readonly severity: TicketSeverity;
  readonly text: string;
  readonly function?: string | undefined;
  readonly address?: string | undefined;
  readonly revision?: number | undefined;
}

/**
 * A call of the shared-definition proposals.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/TypeProposalBook.swift#TypeProposalBook.Request
 */
export interface TypeProposalRequest {
  readonly action: "list" | "read" | "propose" | "vote" | "withdraw";
  readonly agent?: string | undefined;
  readonly module?: string | undefined;
  readonly id?: string | undefined;
  readonly state?: string | undefined;
  readonly choice?: "agree" | "object" | undefined;
  readonly text?: string | undefined;
  readonly reason?: string | undefined;
  /** How much of a proposal an answer carries; undefined is all of it, as the console reads it. */
  readonly view?: "summary" | "proposal" | undefined;
  /** With `id`: one registry entry of the proposal, in full. */
  readonly entry?: string | undefined;
  /** With `propose`: an entry taken out, a body restored or split off. */
  readonly change?: LibraryChange | undefined;
  /** With `propose`: the C of types the module took from the archive, as they should be. */
  readonly c?: string | undefined;
  /** With `c`: the one type's description as it should be. */
  readonly description?: string | undefined;
  /** Descriptions of several types by name, with `c` or without it. */
  readonly descriptions?: { readonly [name: string]: string } | undefined;
}

/** `request` as the server reads it. */
export function typeProposalRequestBody(request: TypeProposalRequest): Uint8Array {
  return encodeUtf8(
    swiftJSONString({
      action: request.action,
      agent: request.agent,
      module: request.module,
      id: request.id,
      state: request.state,
      choice: request.choice,
      text: request.text,
      reason: request.reason,
      view: request.view,
      entry: request.entry,
      change: libraryChangeValue(request.change),
      c: request.c,
      description: request.description,
      descriptions: request.descriptions === undefined ? undefined : { ...request.descriptions },
    })
  );
}

/**
 * `ghidra_type_library`'s question: the library of types the shared archive holds, named — or,
 * with no names, the types it holds with none.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+TakenTypes.swift#GhidraHost.TypeLibraryRequest
 */
export interface TypeLibraryRequest {
  readonly bits: string;
  readonly names: readonly string[];
  readonly library?: string | undefined;
  readonly reason?: string | undefined;
}

/** `request` as the server reads it. */
export function typeLibraryRequestBody(request: TypeLibraryRequest): Uint8Array {
  return encodeUtf8(
    swiftJSONString({
      bits: request.bits,
      names: [...request.names],
      library: request.library,
      reason: request.reason,
    })
  );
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
      remark:
        request.remark === undefined
          ? undefined
          : {
              severity: request.remark.severity,
              text: request.remark.text,
              function: request.remark.function,
              address: request.remark.address,
              revision: request.remark.revision,
            },
      id: request.id,
      text: request.text,
      status: request.status,
      revision: request.revision,
      note: request.note,
    })
  );
}

/**
 * The languages a description is translated into.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.translationLanguages
 */
export const TRANSLATION_LANGUAGES = ["ru"] as const;

/**
 * Which text a read of a translation gives.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.Place
 */
export const TRANSLATION_PLACES = ["draft", "confirmed"] as const;

/** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.DraftFilter */
export const TRANSLATION_DRAFT_FILTERS = ["none", "draft", "returned"] as const;

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ModuleTranslations.swift#DescriptionTranslation.State */
export const TRANSLATION_STATES = ["missing", "confirmed", "stale"] as const;

/** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.Action */
export type TranslationRequestAction =
  | "list"
  | "read"
  | "write"
  | "delete"
  | "confirm"
  | "return"
  | "withdraw";

/**
 * A call on the translated module descriptions.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest
 */
export interface TranslationRequest {
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.action */
  readonly action: TranslationRequestAction;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.language */
  readonly language: string;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.agent */
  readonly agent?: string | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.module */
  readonly module?: string | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.section */
  readonly section?: string | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.place */
  readonly place?: (typeof TRANSLATION_PLACES)[number] | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.changes */
  readonly changes?: boolean | undefined;
  /**
   * A written text.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.body
   */
  readonly body?: string | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.source */
  readonly source?: SHA256Digest | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.base */
  readonly base?: SHA256Digest | undefined;
  /**
   * The digest of the text a confirm, a return, a withdrawal or a delete means.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.text
   */
  readonly text?: SHA256Digest | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.english */
  readonly english?: SHA256Digest | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.note */
  readonly note?: string | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.dryRun */
  readonly dryRun?: boolean | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.state */
  readonly state?: (typeof TRANSLATION_STATES)[number] | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.draft */
  readonly draft?: (typeof TRANSLATION_DRAFT_FILTERS)[number] | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.kind */
  readonly kind?: string | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.after */
  readonly after?: string | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Translations.swift#GhidraHost.TranslationRequest.limit */
  readonly limit?: number | undefined;
}

/** `request` as the server reads it. */
export function translationRequestBody(request: TranslationRequest): Uint8Array {
  return encodeUtf8(
    swiftJSONString({
      action: request.action,
      language: request.language,
      agent: request.agent,
      module: request.module,
      section: request.section,
      place: request.place,
      changes: request.changes,
      body: request.body,
      source: request.source?.hex,
      base: request.base?.hex,
      text: request.text?.hex,
      english: request.english?.hex,
      note: request.note,
      dryRun: request.dryRun,
      state: request.state,
      draft: request.draft,
      kind: request.kind,
      after: request.after,
      limit: request.limit,
    })
  );
}

/**
 * Where a report stands.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/IssueBook.swift#IssueBook.Status
 */
export const ISSUE_STATUSES = [
  "new",
  "investigating",
  "waiting_for_data",
  "fixing",
  "testing",
  "awaiting_go",
  "awaiting_window",
  "deployed",
  "awaiting_confirmation",
  "resolved",
  "no_change",
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

/**
 * Which of a reporter's reports are read: at these statuses, one by its id, the page after
 * another's last report.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/IssueBook.swift#IssueBook.Query
 */
export interface IssueQuery {
  readonly statuses?: readonly IssueStatus[];
  readonly id?: string | undefined;
  /** The last report of the page before. */
  readonly after?: string | undefined;
  /** 1 to 200; 50 when left out. */
  readonly limit?: number;
  readonly brief?: boolean;
}

/**
 * The query as a request carries it.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/IssueBook.swift#IssueBook.Query.items
 */
export function issueQueryItems(query: IssueQuery): Record<string, string> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const { statuses = [], id, after, brief } = query;
  return {
    limit: String(limit),
    ...(statuses.length === 0 ? {} : { status: statuses.join(",") }),
    ...(id === undefined ? {} : { id }),
    ...(after === undefined ? {} : { after }),
    ...(brief === true ? { brief: "1" } : {}),
  };
}
