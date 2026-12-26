/**
 * What a firmware panel says about one row besides its text
 * (`Design/ROW_MARKS.md`): a value, decided in a tool-module's pure code and
 * handed to the panel to draw.
 *
 * One vocabulary for every panel, because a reader moves between the UEFI
 * tree, the FIT table and the ME tree on the same image, and a rose row has to
 * mean the same thing in each.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks
 */

import { type ModuleOrigin, ReviewProgress } from "@/core/codeAnalysis/models";
import { L, localized } from "@/core/localization/localization";
import { CodeReadinessDisplay } from "@/tools/codeReadinessDisplay";

/**
 * Background: what an edit to the row's bytes breaks.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Protection
 */
export type RowProtection = "ibb" | "firmware";

/**
 * The row's problems, as one icon: an error when any of them is one, a caution
 * otherwise. Every line is in the icon's tooltip.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Problem
 */
export interface RowProblem {
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Problem.isError */
  readonly isError: boolean;
  /**
   * The lines the pointer reads, errors first.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Problem.lines
   */
  readonly lines: readonly string[];
}

/**
 * How far a module's code review has got, as its badge draws it: an empty circle, half filled,
 * filled. In the order of the cases, least reviewed first.
 *
 * - `mechanical`: only Ghidra's own analysis — nobody has reviewed the module.
 * - `partial`: a review is published, but a function is short of the bar or the module has no
 *   description.
 * - `complete`: every function reviewed, linked to the registry or bodiless, and the module
 *   described.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.CodeReadiness
 */
export type CodeReadiness = "mechanical" | "partial" | "complete";

/**
 * Every readiness, least reviewed first: `CaseIterable` and `Comparable` in one list.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.CodeReadiness
 */
export const CODE_READINESS: readonly CodeReadiness[] = ["mechanical", "partial", "complete"];

/**
 * The less reviewed of the two: what a row standing for several modules shows.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.CodeReadiness
 * @upstream-differs the `Comparable` conformance's `<`, as the less of two
 */
export const lessReviewed = (left: CodeReadiness, right: CodeReadiness): CodeReadiness =>
  CODE_READINESS.indexOf(right) < CODE_READINESS.indexOf(left) ? right : left;

/**
 * The SF Symbol the badge is drawn with.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.CodeReadiness.symbol
 */
export const CODE_READINESS_SYMBOL: Readonly<Record<CodeReadiness, string>> = {
  mechanical: "circle",
  partial: "circle.lefthalf.filled",
  complete: "circle.fill",
};

/**
 * How far a module's review has got, as its manifest says it.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.CodeReadiness.init
 */
export function codeReadinessOf(progress: ReviewProgress): CodeReadiness {
  switch (progress) {
    case ReviewProgress.mechanical:
      return "mechanical";
    case ReviewProgress.partial:
      return "partial";
    default:
      return "complete";
  }
}

/**
 * What the circle says, where the module is already open.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.CodeReadiness.words
 */
export function codeReadinessWords(readiness: CodeReadiness): string {
  switch (readiness) {
    case "mechanical":
      return L("Ghidra's analysis only: the module is not reviewed");
    case "partial":
      return L("The review is not finished");
    case "complete":
      return L("Every function reviewed and the module described");
  }
}

/**
 * A badge: what the row is to the others.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Role
 */
export type RowRole =
  /**
   * A usable code analysis is stored for this module, reviewed this far.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Role.codeAnalysis
   */
  | { readonly kind: "codeAnalysis"; readonly readiness: CodeReadiness }
  /**
   * The FFS file of a module with a stored code analysis: the file is the module, so it wears the
   * badge open or shut, beside the image row the analysis was found on.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Role.codeAnalysisModule
   */
  | { readonly kind: "codeAnalysisModule"; readonly readiness: CodeReadiness }
  /**
   * Holds compressed data — `decoded` when this project opens it.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Role.compressed
   */
  | {
      readonly kind: "compressed";
      readonly algorithm: string;
      readonly decoded: boolean;
    }
  /**
   * Holds what other structures are checked against: protected ranges, or the
   * hashes of other structures. The words say which.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Role.holdsChecks
   */
  | { readonly kind: "holdsChecks"; readonly words: string }
  /**
   * Partly covered by protected ranges.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Role.partlyProtected
   */
  | { readonly kind: "partlyProtected" }
  /**
   * Holds bytes stored encoded — `decoded` when they lie in the clear here
   * instead, as in a part opened decoded. The words say how.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Role.encoded
   */
  | { readonly kind: "encoded"; readonly words: string; readonly decoded: boolean };

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks */
export interface ToolRowMarks {
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.protection */
  readonly protection?: RowProtection | undefined;
  /**
   * Where the row's bytes were decompressed from, in the words the tooltip
   * uses — nothing for bytes of the file. A value here draws the rail.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.decompressedFrom
   */
  readonly decompressedFrom?: string | undefined;
  /**
   * The row is the compressed data, open on the decompressed rows under it:
   * its bytes are the file's, and it starts their rail, so the rail ties the
   * subtree to its parent. A panel sets it only while the row is open.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.opensDecompressed
   */
  readonly opensDecompressed?: boolean | undefined;
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.problem */
  readonly problem?: RowProblem | undefined;
  /**
   * At most two are drawn, in this order.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.roles
   */
  readonly roles?: readonly RowRole[] | undefined;
  /**
   * Whose code the module is, as its review set it: a short framed word after the code badge.
   * Nothing, or `unknown`, draws nothing.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.origin
   */
  readonly origin?: ModuleOrigin | undefined;
  /**
   * The row wears the (i) that shows what stands behind it: a module's file whose description has
   * a summary, or an EC image, whose (i) says what was read from it.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.moduleInfo
   */
  readonly moduleInfo?: boolean | undefined;
}

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.none */
export const NO_ROW_MARKS: ToolRowMarks = {};

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.roles */
export const rowRoles = (marks: ToolRowMarks): readonly RowRole[] => marks.roles ?? [];

/**
 * Whether the row wears the rail.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.hasRail
 */
export const hasRail = (marks: ToolRowMarks): boolean =>
  marks.decompressedFrom !== undefined || marks.opensDecompressed === true;

/**
 * The row's background and rail in words, for the row's tooltip — so that
 * nothing a row says is said by colour alone. Nothing when it wears neither.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.summary
 */
export function rowMarksSummary(marks: ToolRowMarks): string | undefined {
  const parts: string[] = [];
  switch (marks.protection) {
    case "ibb":
      parts.push(L("Inside the Boot Guard IBB"));
      break;
    case "firmware":
      parts.push(L("Inside a range the firmware checks at boot"));
      break;
    default:
      break;
  }
  if (marks.decompressedFrom !== undefined) parts.push(marks.decompressedFrom);
  if (marks.opensDecompressed === true) {
    parts.push(L("Compressed: what it holds is listed under it, decompressed"));
  }
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/**
 * The worst of what a row has: nothing when it has nothing, errors first in
 * the tooltip when it has both.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMarks.Problem.worst
 */
export function worstProblem(
  errors: readonly string[],
  cautions: readonly string[]
): RowProblem | undefined {
  if (errors.length > 0) return { isError: true, lines: [...errors, ...cautions] };
  if (cautions.length > 0) return { isError: false, lines: [...cautions] };
  return undefined;
}

/**
 * Every mark a row can wear, as the legend lists them — one catalogue, so the
 * legend and the rows it explains cannot disagree.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark
 */
export type ToolRowMark =
  | "protectedIBB"
  | "protectedFirmware"
  | "decompressed"
  /** Verdict: the newest revision known for this board. */
  | "newest"
  /** Verdict: a newer revision is known, and it serves this board. */
  | "newerListed"
  /** Verdict: a newer revision is known, and it may or may not serve this board. */
  | "newerMaybe"
  | "error"
  | "caution"
  /** Badge: a code analysis is stored for the module. */
  | "codeAnalysis"
  | "compressed"
  | "compressedUndecoded"
  | "holdsChecks"
  | "partlyProtected"
  /** Badge: stored encoded — its bytes are not what it holds. */
  | "encoded"
  /** Badge: encoded where it is stored, and in the clear here. */
  | "decoded";

/**
 * The channels of `ROW_MARKS.md` §1, in the order a legend lists them.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark.Channel
 */
export type RowMarkChannel = "background" | "rail" | "verdict" | "problem" | "role";

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark.Channel */
export const ROW_MARK_CHANNELS: readonly RowMarkChannel[] = [
  "background",
  "rail",
  "verdict",
  "problem",
  "role",
];

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark.channel */
export const ROW_MARK_CHANNEL: Readonly<Record<ToolRowMark, RowMarkChannel>> = {
  protectedIBB: "background",
  protectedFirmware: "background",
  decompressed: "rail",
  newest: "verdict",
  newerListed: "verdict",
  newerMaybe: "verdict",
  error: "problem",
  caution: "problem",
  codeAnalysis: "role",
  compressed: "role",
  compressedUndecoded: "role",
  holdsChecks: "role",
  partlyProtected: "role",
  encoded: "role",
  decoded: "role",
};

/**
 * Every mark, in the order of the catalogue — what a panel asks for a legend
 * entry for when it draws all of them. Upstream gets this list from the enum's
 * `CaseIterable` conformance and its declaration order; `ToolRowMark` is the
 * declaration that fixes both, so it is the anchor.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark
 */
export const ALL_ROW_MARKS: readonly ToolRowMark[] = [
  "protectedIBB",
  "protectedFirmware",
  "decompressed",
  "newest",
  "newerListed",
  "newerMaybe",
  "error",
  "caution",
  "codeAnalysis",
  "compressed",
  "compressedUndecoded",
  "holdsChecks",
  "partlyProtected",
  "encoded",
  "decoded",
];

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark.channel */
export const rowMarkChannel = (mark: ToolRowMark): RowMarkChannel => ROW_MARK_CHANNEL[mark];

/** Where a channel falls in the order a legend lists its lines. */
export const channelOrder = (channel: RowMarkChannel): number => ROW_MARK_CHANNELS.indexOf(channel);

/**
 * What the legend says the mark means.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark.meaning
 */
export const ROW_MARK_MEANING: () => Readonly<Record<ToolRowMark, string>> = localized(() => ({
  protectedIBB: L("Inside the Boot Guard IBB: an edit stops the platform booting"),
  protectedFirmware: L("Inside a range the firmware checks at boot"),
  decompressed: L("Read out of compressed data, and the compressed data open on it"),
  newest: L("The newest revision the catalogue lists for this processor and platform"),
  newerListed: L("The catalogue lists a newer revision for this board"),
  newerMaybe: L("The catalogue lists a newer revision that may not serve this board"),
  error: L("An error was found: see the tooltip for details"),
  caution: L("Could not be checked, or needs a further check"),
  codeAnalysis: L(
    "A code analysis is stored for this module: an empty circle is Ghidra's analysis alone, half filled a review in progress, filled a full review with a description. Open with Code opens it"
  ),
  compressed: L("Holds compressed data that opens here"),
  compressedUndecoded: L("Holds compressed data that does not open here"),
  holdsChecks: L("Holds what other structures are checked against"),
  partlyProtected: L("Partly inside protected ranges"),
  encoded: L("Stored encoded: its bytes are not what it holds"),
  decoded: L("Encoded where it is stored, and in the clear here"),
}));

/** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolRowMarks.swift#ToolRowMark.meaning */
export const rowMarkMeaning = (mark: ToolRowMark): string => ROW_MARK_MEANING()[mark];

/**
 * How far the module's review has got, for a code badge; nothing for any other.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.Role.codeReadiness
 */
export const roleCodeReadiness = (role: RowRole): CodeReadiness | undefined =>
  role.kind === "codeAnalysis" || role.kind === "codeAnalysisModule" ? role.readiness : undefined;

/**
 * Drawn in the badge after the name rather than in the leading slots.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.Role.isCode
 */
export const roleIsCode = (role: RowRole): boolean => roleCodeReadiness(role) !== undefined;

/**
 * The SF Symbol a code badge is drawn with: the readiness circle; with the circle switched off in
 * Settings (`CodeReadinessDisplay`), the plain mark on the image and nothing on the module's row.
 * Nothing when no badge is drawn.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.Role.codeBadgeSymbol
 */
export function codeBadgeSymbol(role: RowRole): string | undefined {
  const readiness = roleCodeReadiness(role);
  if (readiness === undefined) return undefined;
  if (CodeReadinessDisplay.showsReadiness()) return CODE_READINESS_SYMBOL[readiness];
  if (role.kind === "codeAnalysisModule") return undefined;
  return CodeReadinessDisplay.plainSymbol;
}

/**
 * The mark a role wears.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.Role.mark
 */
export const roleMark = (role: RowRole): ToolRowMark => {
  switch (role.kind) {
    case "codeAnalysis":
    case "codeAnalysisModule":
      return "codeAnalysis";
    case "compressed":
      return role.decoded ? "compressed" : "compressedUndecoded";
    case "holdsChecks":
      return "holdsChecks";
    case "partlyProtected":
      return "partlyProtected";
    case "encoded":
      return role.decoded ? "decoded" : "encoded";
  }
};

/**
 * What the pointer reads on the badge.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.Role.toolTip
 */
export const roleTooltip = (role: RowRole): string => {
  switch (role.kind) {
    case "codeAnalysis":
      return imageCodeTooltip(role.readiness);
    case "codeAnalysisModule":
      return moduleCodeTooltip(role.readiness);
    case "compressed":
      return role.decoded
        ? L("%1$@ compressed data that opens here", role.algorithm)
        : L("%1$@ compressed data that does not open here", role.algorithm);
    case "holdsChecks":
      return role.words;
    case "partlyProtected":
      return ROW_MARK_MEANING().partlyProtected;
    case "encoded":
      return role.words;
  }
};

/** The image's code badge, in words. */
function imageCodeTooltip(readiness: CodeReadiness): string {
  // Without the circle the words say nothing of the review either: a grade nobody can see on the
  // row is not the badge's to name. The module's row then has no badge at all.
  if (!CodeReadinessDisplay.showsReadiness())
    return L("Code analysis stored. Open with Code opens it");
  switch (readiness) {
    case "mechanical":
      return L(
        "Code analysis stored: Ghidra's analysis only, not reviewed. Open with Code opens it"
      );
    case "partial":
      return L("Code analysis stored: the review is not finished. Open with Code opens it");
    case "complete":
      return L(
        "Code analysis stored: every function reviewed and the module described. Open with Code opens it"
      );
  }
}

/** The module file's code badge, in words. */
function moduleCodeTooltip(readiness: CodeReadiness): string {
  switch (readiness) {
    case "mechanical":
      return L(
        "This module has a stored code analysis, not reviewed; Open with Code on its image opens it"
      );
    case "partial":
      return L(
        "This module has a stored code analysis, its review not finished; Open with Code on its image opens it"
      );
    case "complete":
      return L(
        "This module's code analysis is fully reviewed; Open with Code on its image opens it"
      );
  }
}

/**
 * The mark a protection is drawn as.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolRowMarkStyle.swift#ToolRowMarks.Protection.mark
 */
export const protectionMark = (protection: RowProtection): ToolRowMark =>
  protection === "ibb" ? "protectedIBB" : "protectedFirmware";
