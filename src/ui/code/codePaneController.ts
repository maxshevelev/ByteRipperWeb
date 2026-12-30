import { deriveProfile } from "@/core/codeAnalysis/analysisProfileModule";
import {
  type CodeSymbol as ArtifactSymbol,
  CodeAddress,
  CodeArtifact,
  CodeFunction,
  type CodeTypeDefinition,
} from "@/core/codeAnalysis/codeArtifact";
import { memoryReferences } from "@/core/codeAnalysis/codeArtifactMemoryReferences";
import {
  type CodeExplanation,
  type CodeExplanationSubject,
  explanationOfC,
  explanationOfConstant,
  explanationOfField,
  explanationOfName,
  fieldAtC,
  widthOfType,
} from "@/core/codeAnalysis/codeExplanation";
import type { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeLocation, placeText } from "@/core/codeAnalysis/codeLocation";
import { CodeModel, type ModuleRange } from "@/core/codeAnalysis/codeModel";
import { type CodeNode, CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  type CodeLink,
  type CodeToken,
  type CodeTokenKind,
  cTokens,
  lexC,
  listingRow,
} from "@/core/codeAnalysis/codeSyntax";
import {
  type CodeUsage,
  type CodeUsageKind,
  CodeUsageNames,
  type CodeUsagePart,
  type CodeUsagePlace,
  type CodeUsageSubject,
  CodeUsages,
  placeKey,
} from "@/core/codeAnalysis/codeUsages";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import type { ECRegisterPin } from "@/core/codeAnalysis/ecRegisterRegistry";
import { GuidRegistry, interfacesNamed } from "@/core/codeAnalysis/guidRegistry";
import { LineDiff } from "@/core/codeAnalysis/lineDiff";
import { AnalysisManifest, type ModuleOrigin } from "@/core/codeAnalysis/models";
import type { ModuleRecords } from "@/core/codeAnalysis/moduleRecords";
import type { FindRange, SearchDirection } from "@/core/find/findContent";
import {
  type TextCorpusResult,
  TextCorpusSearch,
  type TextSearchHit,
} from "@/core/find/textCorpusSearch";
import { TextFindContent, type TextQuery, textFindIndexer } from "@/core/find/textFindContent";
import type { AppLanguage } from "@/core/localization/appLanguage";
import { currentLanguage, L } from "@/core/localization/localization";
import type { CodeScreenSearch, CodeScreenState } from "@/core/workspace/workspace";
import {
  type ECRuntimeData,
  ecHasStarted,
  readECRuntimeDataSlice,
} from "@/firmware/ecRuntimeData/ecRuntimeData";
import { ecRuntimeReport } from "@/firmware/ecRuntimeData/ecRuntimeReport";
import { mostRecentCodeQuery, recordCodeQuery } from "@/state/codeFindHistory";
import type { CodeIndexSource } from "@/tools/codeAnalysisSource";
import { CodeReadinessDisplay } from "@/tools/codeReadinessDisplay";
import { DependencyOutline } from "@/tools/dependencyOutline";
import { type CodeReadiness, codeReadinessOf, codeReadinessWords } from "@/tools/toolRowMarks";
import type { BookSymbol } from "@/ui/code/BookGlyph";
import { CodeCommentReflow, type ReflowPlan } from "@/ui/code/codeCommentReflow";
import { CodeDescription, type DescriptionRange } from "@/ui/code/codeDescription";
import { type CodeDiffLine, type CodeDiffToken, CodeDiffView } from "@/ui/code/codeDiff";
import { CodeInterfacesOutline, type InterfacesGroup } from "@/ui/code/codeInterfacesOutline";
import {
  CodeNavigationHistory,
  type CodeSymbol,
  occurrenceStep,
  sameSymbol,
  symbolOf,
  symbolRanges,
} from "@/ui/code/codeNavigationRules";
import { type CodeNavigatorTab, navigatorTabs, sameTab } from "@/ui/code/codeNavigatorLists";
import {
  CodeNavigatorIcon,
  functionMark,
  type NavigatorMarkSpec,
} from "@/ui/code/codeNavigatorMarks";
import { CodeNote } from "@/ui/code/codeNote";
import {
  type CodeList,
  CodeReaderState,
  type FunctionGroup,
  type FunctionOrder,
  FunctionRow,
} from "@/ui/code/codeReaderState";
import { CodeRecordSectionState } from "@/ui/code/codeRecordSectionState";
import { CodeReviewReadinessBar, type ReadinessSegment } from "@/ui/code/codeReviewReadiness";
import { CodeRevisionSeen, SeenRecord } from "@/ui/code/codeRevisionSeen";
import { CodeSearchResult } from "@/ui/code/codeSearchResult";
import { NewMarkChange } from "@/ui/code/newMarkChanges";
import { DescriptionLanguage } from "@/ui/toolPanel/descriptionLanguage";
import { originBadgeWord } from "@/ui/toolPanel/ToolPanelOriginBadge";

/**
 * Where the Search tab looks: the module description, the code outside its comments, the comments
 * in the code — bits, any of them together.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPlaces
 */
export const CodeSearchPlaces = {
  description: 1,
  code: 2,
  comments: 4,
  all: 7,
} as const;

/**
 * What a group of the Search tab's occurrences is in: a function's C, by its place in the
 * artifact, or a node's — a type, a constant, the variables — by its place in the nodes.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.Target
 */
export type CodeSearchTarget =
  | { readonly kind: "function"; readonly index: number }
  | { readonly kind: "description" }
  | { readonly kind: "node"; readonly index: number };

/**
 * A function or a node with matches: a row of the tab's first level, its occurrences under it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.GroupItem
 */
export interface CodeSearchGroup {
  readonly target: CodeSearchTarget;
  readonly name: string;
  /** The mark the list draws for the function or the node. */
  readonly mark: NavigatorMarkSpec | undefined;
  /** Grey before the name: the review's group it is in, as the code's header writes it. */
  readonly group: string | undefined;
  /** Grey after the name: what of the module the description's row is. */
  readonly detail?: string | undefined;
  /** The module's origin, framed before the description's name, when the review placed it. */
  readonly origin?: ModuleOrigin | undefined;
  readonly hits: readonly TextSearchHit[];
}

/**
 * What the usages of a thing are grouped by first: where it is defined, who calls it, who writes
 * it, who reads it, who uses it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.CategoryItem
 */
export interface CodeUsageCategory {
  readonly title: string;
  readonly groups: readonly CodeSearchGroup[];
}

/**
 * Show Usages offered in a menu: what is looked for and its name for the token — or, while the
 * code index is being read, the place it was chosen at, asked again once the index is here.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodeUsageBox
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePendingUsageBox
 */
export type CodeUsageChoice =
  | { readonly kind: "now"; readonly subject: CodeUsageSubject; readonly name: string }
  | { readonly kind: "pending"; readonly character: number; readonly place: string };

/** The kinds of usage, in the order the tab lists them. */
const USAGE_KINDS: readonly CodeUsageKind[] = ["definition", "call", "write", "read", "use"];

const sameQuery = (a: TextQuery | undefined, b: TextQuery): boolean =>
  a !== undefined &&
  a.text === b.text &&
  a.caseSensitive === b.caseSensitive &&
  a.wholeWord === b.wholeWord;

/**
 * Which text a search of the panel reads: the decompiled C of the function on screen — the
 * listing is not searched; a search with the listing on screen shows the C — or the module
 * description, while it is open.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.FindSide
 */
export type CodeFindSide = "c" | "description";

/** A stretch of the C on screen, in UTF-16 units. */
export interface CRange {
  readonly start: number;
  readonly length: number;
}

/**
 * A place in the code Back and Forward return to: the function, the instruction, and in the C the
 * call the reader followed from it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.Place
 * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeViewPosition
 * @upstream-differs the scroll positions of the listing and the C are the view's: the place keeps
 * the C's mark and the text it was taken from, which is all a return flashes; the description's
 * scroll, which a place in it is, is kept
 */
export interface CodePlace {
  readonly function: number;
  readonly line: number | undefined;
  /**
   * The range in the C flashed on the way back.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeViewPosition.cMark
   */
  readonly cMark?: CRange | undefined;
  /**
   * The function's C the mark is in; a mark into other text is dropped.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeViewPosition.cText
   */
  readonly cText?: string | undefined;
  /** The node whose C was on screen there; undefined for the function's. */
  readonly node?: number | undefined;
  /**
   * How far the description was scrolled, when the place is in it; undefined in the code.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeViewPosition.description
   */
  readonly description?: number | undefined;
  /**
   * The link in the description the reader followed from it, which Back flashes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeViewPosition.descriptionMark
   */
  readonly descriptionMark?: DescriptionRange | undefined;
  /**
   * The language it was in: in another one that range is other words.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeViewPosition.descriptionLanguage
   */
  readonly descriptionLanguage?: string | undefined;
}

/**
 * How one place in the code was on screen when the reader left it: in the C the call they
 * followed, and where the description was scrolled and the link followed in it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeViewPosition
 * @upstream-differs no listing's or C's scroll position: the view's (`CodePlace`)
 */
export type CodeViewPosition = Pick<
  CodePlace,
  "cMark" | "cText" | "description" | "descriptionMark" | "descriptionLanguage"
>;

/**
 * Back and Forward, carried from one Code panel to another drawing the same module — a
 * republished review, another recipe: each place by address, which one is current, and how each
 * was on screen.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeHistory
 */
export interface CodeHistory {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeHistory.places */
  readonly places: readonly CodeLocation[];
  /** @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeHistory.index */
  readonly index: number;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeHistory.views */
  readonly views: readonly CodeViewPosition[];
  /**
   * The node each place showed, as `kind:name`: indices of another artifact's nodes mean nothing
   * here.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeHistory.swift#CodeHistory.nodes
   */
  readonly nodes: readonly (string | undefined)[];
}

/**
 * What the reader arrived at was flashed: a row of the listing, or a range of the C.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.Flash
 */
export type CodeFlash =
  | { readonly kind: "row"; readonly row: number; readonly serial: number }
  | { readonly kind: "c"; readonly range: CRange; readonly serial: number }
  | { readonly kind: "description"; readonly range: CRange; readonly serial: number }
  /** A range of the diff's text, while the C is compared with a revision. */
  | { readonly kind: "diff"; readonly range: CRange; readonly serial: number };

/**
 * The C as the pane shows it: the function's code and its tokens, or the words that stand in for
 * code there is not.
 */
/** An Open Annotation “title” item of a row's menu. */
export interface CodeNoteChoice {
  readonly title: string;
  readonly open: () => void;
}

export type CText =
  | {
      readonly kind: "code";
      readonly text: string;
      readonly tokens: readonly CodeToken[];
      /** Where the place's own C begins: past the annotations heading a function's or a record's. */
      readonly shift?: number | undefined;
    }
  | { readonly kind: "message"; readonly text: string };

/** A row of the listing: its instruction's place in the whole listing, its text and tokens. */
export interface ListingLine {
  readonly global: number;
  readonly text: string;
  readonly tokens: readonly CodeToken[];
  /** The highlighted name's occurrences in the row. */
  readonly highlighted: readonly CRange[];
  /** The numbers of the row the review named, which a click explains. */
  readonly explainable: readonly CRange[];
}

/**
 * How a press in the code ended: how many clicks it is the last of, and whether it became a drag
 * — the pointer let go more than `CodePaneController.clickSlop` from where it went down, or, in
 * the C, a selection this press made.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.afterClick
 * @upstream-differs the browser answers a press with its click once it has ended: the view says
 * how it ended, where upstream looks at the release itself after the text view's tracking
 */
export interface CodePress {
  readonly count: number;
  readonly dragged: boolean;
}

/** A plain click, for a caller that has no press to describe. */
const CLICK: CodePress = { count: 1, dragged: false };

/**
 * What is open over the code: what a name stands for, off a range of the C or a number of a
 * listing row, or what a called function is. Its serial tells one opening from the next.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.explanationPopover
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.functionPopover
 * @upstream-differs what the view draws, where upstream holds the popovers themselves
 */
export type CodePopover =
  | {
      readonly kind: "explanation";
      readonly explanation: CodeExplanation;
      /** The earlier revision's model a name of the diff is explained from; this one's for none. */
      readonly read?: CodeModel | undefined;
      readonly at: CodePopoverPlace;
      readonly serial: number;
    }
  | {
      readonly kind: "function";
      readonly index: number;
      readonly at: CodePopoverPlace;
      readonly serial: number;
    };

/** Where a popover hangs: a range of the C, or a range of a listing row. */
export type CodePopoverPlace =
  | { readonly side: "c"; readonly range: CRange }
  /** A range of the diff's text, while the C is compared with a revision. */
  | { readonly side: "diff"; readonly range: CRange }
  | { readonly side: "listing"; readonly line: number; readonly range: CRange };

/**
 * One place the highlighted name is at: a range of the C, or a row of the listing and the range in
 * it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.Occurrence
 */
export interface CodeOccurrence {
  readonly row?: number | undefined;
  readonly range: CRange;
}

/**
 * A revision the dump bar's picker offers: its number, its title, whether the store has its code,
 * the functions whose C it changed and whether it changed the description — undefined when nobody
 * knows.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.RevisionChoice
 */
export interface RevisionChoice {
  readonly revision: number;
  readonly title: string;
  readonly hasCode: boolean;
  readonly changed?: ReadonlySet<bigint> | undefined;
  readonly changedDescription?: boolean | undefined;
}

/**
 * The revision a function is new against, or compared with: its number — undefined when the app
 * could not name one — and its code. Undefined code names `revision` in the store, read when it is
 * first needed; `readFor` is the one function the code was read for, when it was read for that
 * function alone: no other function can be compared with it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark.Baseline
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark.Baseline.init
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark.Baseline.revision
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark.Baseline.artifact
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark.Baseline.readFor
 */
export interface NewMarkBaseline {
  readonly revision: number | undefined;
  readonly artifact: CodeArtifact | undefined;
  readonly readFor?: bigint | undefined;
}

/**
 * A function a revision changed and the reader has not looked at yet: its entry, and the revision
 * it was new against with that revision's code.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark.init
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark.entry
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.NewMark.baseline
 */
export interface NewMark {
  readonly entry: CodeAddress;
  readonly baseline: NewMarkBaseline;
}

/**
 * Why a node wears New: the revision added it, or changed its C; and the revision it is New
 * against, when that is known.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#NodeNewMark
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#NodeNewMark.added
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#NodeNewMark.revision
 */
interface NodeNewMark {
  readonly added: boolean;
  readonly revision: number | undefined;
}

/**
 * What a function is compared with, once it has been settled for it: the reader reset it, or a
 * revision — a pick in the bar, or the one a New mark brought.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.FunctionComparison
 */
export type FunctionComparison =
  | { readonly kind: "noComparison" }
  | { readonly kind: "against"; readonly baseline: NewMarkBaseline };

/**
 * The plate over the code that says why the function on screen wears **New**: a title and the
 * changes, one a line.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNewMarkBanner.swift#CodeNewMarkBanner.titleShown
 * @upstream Packages/CodeView/Sources/CodeView/CodeNewMarkBanner.swift#CodeNewMarkBanner.bulletsShown
 */
export interface NewMarkBannerWords {
  readonly title: string;
  readonly bullets: readonly string[];
}

/** An item of the dump bar's picker, as the bar draws it. */
export interface RevisionMenuChoice {
  readonly title: string;
  readonly tag: number;
  readonly isEnabled: boolean;
  /** The first revision, under "No comparison" and a separator. */
  readonly startsGroup: boolean;
}

/** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.noComparisonTag */
export const NO_COMPARISON = -1;

/**
 * A read of a revision's code for one function.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.RevisionRead
 */
function revisionReadKey(revision: number, fn: bigint): string {
  return `${revision}:${fn}`;
}

/**
 * The starts of a text's lines, as UTF-16 offsets; a closing newline starts no line.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.lines
 */
function diffLineStarts(text: string): number[] {
  const starts = [0];
  for (let offset = 0; offset < text.length; offset++) {
    if (text.charCodeAt(offset) === 0x0a) starts.push(offset + 1);
  }
  if (text.endsWith("\n")) starts.pop();
  return starts;
}

/**
 * The comments of `c`, a block comment over several lines too, cut by the lines starting at
 * `starts`: each line's pieces, its newline in them.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateDiff
 */
function commentsByLine(c: string, starts: readonly number[]): CRange[][] {
  const byLine: CRange[][] = starts.map(() => []);
  // The comments come in order: one walk down the lines.
  let number = 0;
  for (const comment of commentRanges(c)) {
    while (number + 1 < starts.length && (starts[number + 1] ?? 0) <= comment.start) number += 1;
    const commentEnd = comment.start + comment.length;
    for (let line = number; line < starts.length && (starts[line] ?? 0) < commentEnd; line++) {
      const lineStart = starts[line] ?? 0;
      const lineEnd = line + 1 < starts.length ? (starts[line + 1] ?? c.length) : c.length;
      const start = Math.max(comment.start, lineStart);
      const end = Math.min(commentEnd, lineEnd);
      if (end > start) byLine[line]?.push({ start, length: end - start });
    }
  }
  return byLine;
}

/**
 * A function's tokens, by the line each begins on.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.tokensByLine
 */
function tokensByLine(tokens: readonly CodeToken[], starts: readonly number[]): CodeToken[][] {
  const byLine: CodeToken[][] = starts.map(() => []);
  for (const token of tokens) {
    // The last line starting at or before the token, as `lastIndex(where:)` finds it; the starts
    // ascend, so a binary search finds the same line.
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((starts[middle] ?? 0) <= token.start) low = middle + 1;
      else high = middle;
    }
    const line = low - 1;
    if (line >= 0) byLine[line]?.push(token);
  }
  return byLine;
}

/**
 * What the pane asks of whoever holds it: the code read from the store, and the bytes shown in the
 * dump beside it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onLoadFunctions
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onSelectRange
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onPointBytes
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onFocusRange
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onClearFocus
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onFocusRanges
 */
export interface CodePaneSeams {
  /**
   * Reads functions' code from the store, by entry, or every function for undefined; undefined
   * when it could not.
   */
  readonly loadFunctions?:
    | ((entries: ReadonlySet<bigint> | undefined) => Promise<CodeFunction[] | undefined>)
    | undefined;
  /** An instruction's bytes, selected in the dump. */
  readonly selectRange?: ((range: ModuleRange) => void) | undefined;
  /** The bytes a name in the code stands for, pointed at in the dump; else `selectRange`. */
  readonly pointBytes?: ((range: ModuleRange) => void) | undefined;
  /** A function's whole stored range, the dump's main zone, and the function's name. */
  readonly focusRange?: ((range: ModuleRange, name: string) => void) | undefined;
  /**
   * The function's zone taken away: a type, a table, a constant or a group of variables shown is
   * not the function whose bytes the zone marks.
   */
  readonly clearFocus?: (() => void) | undefined;
  /**
   * A table or a group of variables shown: its bytes, each datum with its name, become the dump's
   * zones in the function's place.
   */
  readonly focusRanges?:
    | ((ranges: readonly { readonly range: ModuleRange; readonly name: string }[]) => void)
    | undefined;
  /** The line at the top of the C on screen, counted from zero, when the C is shown. */
  readonly currentTopLine?: (() => number | undefined) | undefined;
}

/**
 * What the drawn C says of itself that the controller cannot know: the stretch the reader
 * selected with the pointer, and the way to give it the keyboard.
 *
 * @web-only the C is the page's text, not a text view the pane owns
 */
export interface CodeTextView {
  /** The stretch of the C selected with the pointer, collapsed for a caret; none outside it. */
  readonly nativeSelection: () => CRange | undefined;
  /** Gives the keyboard to the C. */
  readonly focus: () => void;
}

/**
 * The code screen's behaviour, apart from how it is drawn: the reader's state, ASM or C, the C
 * and the listing as text, the links followed and the way back, the bytes the code points at in
 * the dump beside it, and the code of a cut artifact read as it is shown. `CodePane` draws it and
 * turns clicks into its calls; everything here is reached by a test without a page.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView
 * @upstream-differs a controller the React view draws, where upstream's view is one class; the
 * revisions, the marks and the library are the rest of the reader (G141)
 */
export class CodePaneController {
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.manifest */
  manifest: AnalysisManifest;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.state */
  state: CodeReaderState;
  /**
   * Counts the readings the pane has taken: a read begun for one lets its answer go under the
   * next.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.readingGeneration
   */
  readingGeneration = 0;
  private readonly seams: CodePaneSeams;
  /**
   * Whether the decompiled C is on screen rather than the listing.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showsDecompiledC
   */
  showsC = true;
  /**
   * The ASM/C switch is not shown: a node is on screen (`syncModeToSelection`).
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.syncModeToSelection
   */
  modeControlHidden = false;
  /**
   * The listing the reader chose, kept while a node is shown.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.modeBeforeNode
   */
  private modeBeforeNode: boolean | undefined;
  /**
   * The module's description, set as a document: what the book shows in place of the code.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionView
   */
  readonly description = new CodeDescription();
  /** @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.languageWatch */
  private readonly stopFollowingLanguage: () => void;
  /**
   * The description's texts as last given; undefined until this reading's are.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionTexts
   */
  private descriptionTexts: DescriptionTexts | undefined;
  /**
   * The module's description is on screen in place of the code; `showsC` is the side the code
   * goes back to.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showsDescription
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.mode
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.codeShowsC
   * @upstream-differs a flag beside `showsC`, where upstream's is a third value of the mode
   */
  showsDescription = false;
  /**
   * Whether the description, once read, takes the code's place: a module opened afresh is read
   * from what it is for, not from its first function. Set for a screen with no place to return
   * to; the reader's own choice first — the switch, the book, a function chosen in the list, a
   * place gone to — keeps the code.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.opensOnDescription
   */
  opensOnDescription = false;
  /**
   * Whether the module has a description to read. The book says which of three it is: closed and
   * unavailable while there is none (or it is still being read), closed with text on it in the
   * link colour once there is one, open while it is on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.hasDescription
   */
  hasDescription = false;
  /**
   * The link in the description the reader just followed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.leavingDescriptionMark
   */
  private leavingDescriptionMark: DescriptionRange | undefined;
  /**
   * Reads how far the description on screen is scrolled: the view's, once it is drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.scrollOrigin
   */
  readDescriptionScroll: (() => number | undefined) | undefined;
  /** How far the description was scrolled when last on screen: where it opens again. */
  keptDescriptionScroll = 0;
  /**
   * Where the description is to be scrolled once its text arrives: a place adopted before the
   * store answered.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.pendingDescriptionScroll
   */
  private pendingDescriptionScroll: number | undefined;
  /**
   * Where the description is to be scrolled, for the view to do: to an offset, or to a section's
   * heading; a new serial for each ask.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.scroll
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.goToSection
   * @upstream-differs the view scrolls, which the controller asks of it
   */
  descriptionScroll:
    | { readonly kind: "offset"; readonly y: number; readonly serial: number }
    | {
        readonly kind: "section";
        readonly index: number;
        readonly serial: number;
        /** The flash of the heading gone to: the view scrolls to the heading, not to the flash. */
        readonly flash: number | undefined;
      }
    | undefined;
  /** The serial of the last ask the view carried out, so a view drawn again does not repeat it. */
  appliedDescriptionScroll = 0;
  /**
   * The range of the description to select: a search's match or an occurrence the Search tab
   * opened.
   */
  descriptionSelection: CRange | undefined;
  /**
   * The stale banner's words, while the module's bytes no longer match the analysis.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.staleLabel
   */
  staleText: string | undefined;
  /**
   * Back and Forward over the places the reader moved through.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigation
   */
  private navigation = new CodeNavigationHistory<CodePlace>();
  private functionsBeingRead = new Set<number>();
  private functionsNotRead = new Set<number>();
  private lastFunctionAsked: number | undefined;
  private waitingForFunctions: {
    readonly wanted: ReadonlySet<number>;
    readonly then: () => void;
    readonly otherwise?: (() => void) | undefined;
  }[] = [];
  /** Set while the pane selects bytes of its own, which say nothing about the code. */
  private selectingBytes = false;
  /**
   * The bytes a link to data last asked the dump to select.
   *
   * @web-only the dump answers through the session host, after `selectingBytes` has ended: its
   * report of these bytes is the pane's own asking, as upstream's is within the call
   */
  private askedBytes: ModuleRange | undefined;
  /** The C the reader acted on last — the call they followed — which the place left keeps. */
  private leavingCMark: CRange | undefined;
  /**
   * The range of the C to select, set by a move that lands on one — a label's definition —
   * and cleared by any other move.
   */
  cSelection: CRange | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.lastFlash */
  lastFlash: CodeFlash | undefined;
  private flashes = 0;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.topLines */
  private topLines: Record<string, number> = {};
  /**
   * The annotations on this module's code, by the function and by the instruction they are on.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.notes
   */
  notes: readonly CodeNote[] = [];
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.notesByFunction */
  private notesByFunction = new Map<number, CodeNote[]>();
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.notesByLine */
  private notesByLine = new Map<number, CodeNote[]>();
  /**
   * By a record's key (`CodeNodes.key`): a type, a table, a group of variables, a peripheral.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.notesByRecord
   */
  private notesByRecord = new Map<string, CodeNote[]>();
  /**
   * Add Annotation… on a function or an instruction: the place, and the name the form suggests as
   * the title. The app asks for the note.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onAnnotate
   */
  onAnnotate: ((location: CodeLocation, name: string) => void) | undefined;
  /**
   * Open Annotation “title” on an annotated row: the annotation's id.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onOpenNote
   */
  onOpenNote: ((id: string) => void) | undefined;
  /** What the workspace kept that this pane does not draw yet: written back untouched. */
  private readonly kept: Omit<CodeScreenState, "manifest">;
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  /** Whether the pane has been let go: what it waits for is let go with it. */
  get isDisposed(): boolean {
    return this.disposed;
  }
  /**
   * Reads the line at the top of the C on screen, counted from zero: the view's, once it is
   * drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.currentTopLine
   */
  readTopLine: (() => number | undefined) | undefined;
  /** Counts the changes, for a view that follows them. */
  version = 0;

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.init */
  constructor(
    manifest: AnalysisManifest,
    model: CodeModel,
    seams: CodePaneSeams = {},
    kept: Omit<CodeScreenState, "manifest"> = { showsC: true },
    order?: { readonly order?: FunctionOrder | undefined; readonly onlyOpenWay?: boolean }
  ) {
    this.manifest = manifest;
    this.seams = seams;
    this.kept = kept;
    this.readTopLine = seams.currentTopLine;
    this.state = new CodeReaderState(model);
    // The order the last code panel was read in, before the first list is drawn.
    if (order?.order !== undefined) this.state.showOrder(order.order);
    this.state.showOnlyOpenWay(order?.onlyOpenWay ?? false);
    this.resetHistory();
    this.readSelectedFunction();
    this.finder.onAppearanceChanged = () => this.changed();
    this.finder.onFilled = () => this.changed();
    // The description's links: to the code by a function's name or an address it holds.
    // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.build
    const description = this.description;
    description.onFollow = (address, link) => this.followFromDescription(address, link);
    description.resolveName = (name) => this.model.functions.find((fn) => fn.name === name)?.entry;
    description.resolvesAddress = (address) =>
      this.model.functionAt(address) !== undefined ||
      this.model.lineAt(address) !== undefined ||
      this.model.pendingFunction(address) !== undefined;
    description.onTextChanged = () => this.descriptionTextChanged();
    description.onComparisonEnded = () => this.chooseDescriptionRevision(undefined);
    description.onLanguageShown = (section) => {
      // Without a flash: the reader went nowhere.
      if (section === undefined) this.scrollDescription(0);
      else {
        this.descriptionScroll = {
          kind: "section",
          index: section,
          serial: ++this.descriptionScrolls,
          flash: undefined,
        };
      }
    };
    this.stopFollowingLanguage = DescriptionLanguage.observe(() => description.showAgain());
    // Until the app has read it: nothing, not "no description".
    description.show(undefined, false);
    // A record section's tab stands where the lists do.
    // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.build
    const records = this.recordPanel;
    records.onOpenAddress = (address) => this.openInterfaceAddress(address);
    records.onShowRecord = (id) => this.showRecordSection(id);
    records.onShowUsages = (address, width, name) => this.showUsagesOfDataAt(address, width, name);
    records.placeText = (address) => placeText(this.artifact, address);
    records.setRecords(undefined, manifest.reading?.records, deriveProfile(manifest.module));
    records.onChange = () => this.changed();
  }

  get model(): CodeModel {
    return this.state.model;
  }

  get artifact(): CodeArtifact {
    return this.model.artifact;
  }

  /** Calls `listener` after every change; what it returns stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The pane is gone: what its reads answer is let go. */
  dispose(): void {
    this.finder.cancel();
    // A closed pane reads no more of the index (upstream's view is simply let go).
    if (this.indexing !== undefined) this.indexing.cancelled = true;
    this.searchAllRun += 1;
    this.disposed = true;
    this.stopFollowingLanguage();
    this.listeners.clear();
  }

  private changed(): void {
    // The C side follows the comparison: the diff where the revisions differ, the code where they
    // do not (`applyMode`, `drawSelection`). Drawn again only when the function or the revision
    // changed (`drawnDiff`).
    this.refreshDiffVisibility();
    this.followHighlight();
    this.findTextMayHaveChanged();
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  // MARK: - What the reader sees

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.selectedFunction */
  get selectedFunction(): CodeFunction | undefined {
    return this.state.selectedFunction;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.selectedInstruction */
  get selectedInstruction() {
    return this.state.selectedLine?.instruction;
  }

  /**
   * The place on screen by address, which outlives the artifact's numbering.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.selectedLocation
   */
  get selectedLocation(): CodeLocation | undefined {
    const location: CodeLocation = {
      function: this.selectedFunction?.entry,
      address: this.selectedInstruction?.address,
    };
    return CodeLocation.isEmpty(location) ? undefined : location;
  }

  /**
   * The rows of the listing: the selected function's instructions.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
   */
  listing(): ListingLine[] {
    const symbol = this.highlightedSymbol;
    return this.state.lines.map((line) => {
      const read = listingRow(this.model, line.global);
      // An annotated instruction carries its note at the end of the row.
      let text = read.text;
      const tokens = [...read.tokens];
      for (const note of this.notesByLine.get(line.global) ?? []) {
        const mark = `    ◆ ${CodeNote.heading(note)}`;
        tokens.push({ start: text.length + 4, length: mark.length - 4, kind: CodeNote.kind(note) });
        text += mark;
      }
      const row = { ...read, text, tokens };
      return {
        global: line.global,
        ...row,
        highlighted: symbol === undefined ? [] : symbolRanges(symbol, row.tokens, row.text),
        explainable: this.explainableInListing(row, line.global),
      };
    });
  }

  /**
   * The selected function's C, with its tokens; or what stands in for it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateC
   */
  cText(): CText {
    // help: panel.code.nodes
    if (this.state.node !== undefined) {
      const shown = this.nodeText(this.state.node);
      if (shown !== undefined) return shown;
    }
    const index = this.state.function;
    if (index !== undefined && this.model.isPending(index)) {
      return {
        kind: "message",
        text: this.functionsNotRead.has(index)
          ? L(
              "The code of this function has not been read, and the analysis store cannot give it now."
            )
          : L("Reading the function…"),
      };
    }
    const fn = index === undefined ? undefined : this.model.functions[index];
    if (index === undefined || fn === undefined || fn.c === undefined) {
      return {
        kind: "message",
        text:
          fn === undefined
            ? L("The analysis holds no functions.")
            : L("No decompiled C for this function."),
      };
    }
    // The function's annotations head its C, as comments in the note's hue: what was found, over
    // what it was found in.
    const notes = this.noteHeader(this.notesByFunction.get(index) ?? []);
    const shift = notes.text.length;
    const tokens = notes.tokens;
    for (const token of cTokens(this.model, index)) {
      tokens.push({ ...token, start: token.start + shift });
    }
    const text = notes.text + fn.c;
    // A chip register's name, which the decompiler writes as plain text, in the peripherals'
    // colour.
    tokens.push(...CodeNodes.registerTokens(this.state.nodes, text, tokens));
    return { kind: "code", text, tokens, shift };
  }

  /**
   * The tokens the C draws: the function's own name in its signature leads nowhere, so it is drawn
   * as a name and not a link.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateC
   */
  drawnCTokens(tokens: readonly CodeToken[]): CodeToken[] {
    const index = this.state.function;
    const own = tokens.findIndex(
      (token) => token.link?.kind === "function" && token.link.index === index
    );
    return tokens.map((token, at) =>
      at === own ? { start: token.start, length: token.length, kind: token.kind } : token
    );
  }

  /**
   * Takes another reading of the same module — a revision published since, another recipe —
   * keeping what the reader had open by entry, and dropping what was drawn or read for the old.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.adoptReading
   */
  adoptReading(manifest: AnalysisManifest, model: CodeModel): void {
    this.readingGeneration += 1;
    const before = this.navigatorTabs;
    this.manifest = manifest;
    const tabs = this.navigatorTabs;
    if (tabs.length !== before.length || tabs.some((tab, at) => !sameTab(tab, before[at] ?? tab))) {
      this.showRecordSection(undefined);
      if (this.showsInterfacesTab && this.segmentOf({ kind: "interfaces" }) === undefined) {
        this.showInterfacesTab(false);
      }
    }
    // Another revision's rows are read again (`setModuleRecords`).
    this.setModuleRecords(undefined);
    this.state = this.state.carried(model);
    this.functionsBeingRead = new Set();
    this.functionsNotRead = new Set();
    this.lastFunctionAsked = undefined;
    // Whoever waits for code of the reading before is told, once the new one is in place, that it
    // will not come.
    const unanswered = this.waitingForFunctions;
    this.waitingForFunctions = [];
    this.leavingCMark = undefined;
    this.cSelection = undefined;
    // Upstream's new pane for the reading has its switch shown and no listing kept for a node.
    this.modeControlHidden = false;
    this.modeBeforeNode = undefined;
    this.lastFlash = undefined;
    this.readingForInterfaces = false;
    // The revisions and what the code was compared with.
    this.revisionBaseline = undefined;
    this.baselineReadFor = undefined;
    this.drawnDiff = undefined;
    this.diffFunction = undefined;
    this.diffBaselineModel = undefined;
    this.diffBaselineIndex = undefined;
    this.revisionHasChanges = false;
    this.revisionChoices = [];
    this.changedByCurrentRevision = undefined;
    this.hasRevisionHistory = false;
    this.comparisonRevision = undefined;
    this.functionComparisons = new Map();
    this.picksBeingRead = new Map();
    this.barProblems = new Map();
    this.unreadableFunction = undefined;
    this.readRevisions = new Map();
    this.readOrder = [];
    this.revisionsBeingRead = new Set();
    this.descriptionTexts = undefined;
    // The description's mark. The reader's chosen comparison of the description stays: it names a revision, which
    // outlives the reading, and is drawn again over the new text when it arrives
    // (`setModuleDescription`). The text drawn against it goes, else the next revision's text is
    // drawn as a diff against a comparison the bar no longer shows.
    this.descriptionRead = undefined;
    this.descriptionBaseline = undefined;
    this.description.compare(undefined);
    this.descriptionReads = new Map();
    this.descriptionBeingRead = undefined;
    this.descriptionChangedByCurrentRevision = undefined;
    this.descriptionMark = undefined;
    // New marks and what the reader has seen: the app gives them again.
    this.marksWereCleared = false;
    this.unopenedChanges = new Map();
    this.seen = new Map();
    this.seenLoaded = false;
    this.unrecorded = [];
    this.revisionsToSettle = [];
    this.nodesBeforeRevision = undefined;
    // What the dump bar said of the reading before.
    this.analysisProblem = undefined;
    // Whatever was under way was for the reading before.
    this.works = [];
    this.revisionDownloads.clear();
    this.updateWorkLine();
    // The index was the reading's before: the next is asked for when the source is given again
    // (`indexSource`). Its parts stay — a function this revision did not change reads the same
    // object.
    if (this.indexing !== undefined) this.indexing.cancelled = true;
    this.indexing = undefined;
    this.nextIndexSource = undefined;
    this.indexed = undefined;
    this.indexProblem = undefined;
    this.waitingForIndex = [];
    // Usages on screen name the old reading's functions and nodes: they wait for the new index,
    // which lists them again (`takeIndex`).
    const shown = this.shownUsages;
    if (this.usageName !== undefined && shown !== undefined) {
      this.panelShowUsages(shown.name, []);
      this.searchSummary = L("Loading index…");
    }
    // A search of every function was of the old code, and of the old description.
    this.searchAllRun += 1;
    this.searchAllPending = false;
    this.searchedDescription = undefined;
    // What is open over the old code is about the old code.
    this.popover = undefined;
    this.explainedInC = undefined;
    this.clicksInCode += 1;
    this.indexNotes();
    this.resetHistory();
    this.readSelectedFunction();
    this.changed();
    for (const waiter of unanswered) waiter.otherwise?.();
  }

  // MARK: - The annotations on the code

  /**
   * Shows the annotations on this module's code: a mark beside each annotated function in the
   * list, the title at the end of an annotated instruction's row, and a comment over the
   * function's C.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.setNotes
   */
  setNotes(notes: readonly CodeNote[]): void {
    if (sameNotes(notes, this.notes)) return;
    this.notes = notes;
    this.indexNotes();
    // The C is drawn again under the notes heading it, as another text: nothing in it selected,
    // the caret at its start, no occurrence current — a range of the text before would cover other
    // characters now (`updateC`). The yellow plate goes with the selection it stood on.
    this.cSelection = undefined;
    this.cCaret = 0;
    this.currentOccurrence = undefined;
    if (this.findPlateSide === "c") this.findPlate = undefined;
    this.changed();
  }

  /**
   * Places the notes in the functions and the lines read so far.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.indexNotes
   */
  private indexNotes(): void {
    this.notesByFunction = new Map();
    this.notesByLine = new Map();
    this.notesByRecord = new Map();
    for (const note of this.notes) {
      const record = note.location.record;
      if (record !== undefined) {
        const list = this.notesByRecord.get(record) ?? [];
        list.push(note);
        this.notesByRecord.set(record, list);
      }
      const place = this.model.indices(note.location);
      if (place.function !== undefined) {
        const list = this.notesByFunction.get(place.function) ?? [];
        list.push(note);
        this.notesByFunction.set(place.function, list);
      }
      if (place.line !== undefined) {
        const list = this.notesByLine.get(place.line) ?? [];
        list.push(note);
        this.notesByLine.set(place.line, list);
      }
    }
  }

  /** The notes on function `index` — on it or on one of its instructions — for its row's mark. */
  notesOnFunction(index: number): readonly CodeNote[] {
    return this.notesByFunction.get(index) ?? [];
  }

  /** The notes on the record `key` (`CodeNodes.key`), for its row's mark. */
  notesOnRecord(key: string): readonly CodeNote[] {
    return this.notesByRecord.get(key) ?? [];
  }

  /**
   * The annotations as comments over the C, an empty line after them; empty for none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.noteHeader
   */
  noteHeader(notes: readonly CodeNote[]): { text: string; tokens: CodeToken[] } {
    let header = "";
    const tokens: CodeToken[] = [];
    for (const note of notes) {
      let line = `// ◆ ${CodeNote.heading(note)}`;
      const address = note.location.address;
      if (address !== undefined) line += ` @ ${this.model.displayAddress(address)}`;
      if (note.note !== "") line += ` — ${note.note}`;
      tokens.push({ start: header.length, length: line.length, kind: CodeNote.kind(note) });
      header += `${line}\n`;
    }
    if (header !== "") header += "\n";
    return { text: header, tokens };
  }

  /**
   * Where the function's own C begins in the C on screen: past the notes heading it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.cShift
   */
  get cShift(): number {
    const shown = this.cText();
    return shown.kind === "code" ? (shown.shift ?? 0) : 0;
  }

  // MARK: - ASM or C, and the stale banner

  /**
   * Shows the decompiled C instead of the assembly, or the other way round, without moving the
   * reader's place.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.showDecompiledC
   */
  showDecompiledC(showsC: boolean): void {
    if (this.showsC === showsC && !this.showsDescription) return;
    const wasDescription = this.showsDescription;
    this.showsC = showsC;
    this.showsDescription = false;
    if (!wasDescription) this.cSelection = undefined;
    // Leaving the description takes its mark (`applyMode`).
    else this.leaveDescriptionMark();
    // The occurrences counted are the other side's.
    this.currentOccurrence = undefined;
    this.changed();
  }

  /**
   * The ASM/C switch: the reader's choice, which keeps the code from giving way to the
   * description when it arrives.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.modeChanged
   */
  modeChanged(showsC: boolean): void {
    this.opensOnDescription = false;
    this.showDecompiledC(showsC);
  }

  /**
   * A type, a table, a constant or a group of variables has only C: while one is shown there is
   * no ASM/C switch, and the C is on screen. Back on a function, the listing the reader had chosen
   * returns.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.syncModeToSelection
   */
  // help: panel.code.nodes
  private syncModeToSelection(): void {
    const onNode = this.state.node !== undefined;
    this.modeControlHidden = onNode;
    if (onNode && !this.showsDescription && !this.showsC) {
      this.modeBeforeNode = false;
      this.showDecompiledC(true);
    } else if (!onNode && this.modeBeforeNode !== undefined) {
      const before = this.modeBeforeNode;
      this.modeBeforeNode = undefined;
      if (!this.showsDescription && this.showsC) this.showDecompiledC(before);
    }
  }

  /**
   * Shows the stale banner while the module's bytes no longer match the analysis.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.setStale
   */
  setStale(stale: boolean, reason?: string): void {
    const text = stale ? (reason ?? L("The module changed after this analysis.")) : undefined;
    if (text === this.staleText) return;
    this.staleText = text;
    this.changed();
  }

  // MARK: - The description

  /**
   * The module's description, Markdown, as the reading names it; undefined when it has none. The
   * app reads it from the store after the pane is made, so the code is never kept waiting for it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setModuleDescription
   */
  setModuleDescription(given: string | DescriptionTexts | undefined): void {
    const texts = typeof given === "object" ? given : DescriptionTexts.make(given);
    this.descriptionTexts = texts;
    this.description.show(texts);
    if (this.descriptionChoice !== undefined) this.applyDescriptionComparison();
    this.findTextMayHaveChanged();
    this.searchDescriptionAgainIfChanged();
    this.hasDescription = (texts.english ?? "").trim() !== "";
    if (this.opensOnDescription && this.hasDescription) this.showDescription(true);
    this.opensOnDescription = false;
    const origin = this.pendingDescriptionScroll;
    if (origin !== undefined) {
      this.pendingDescriptionScroll = undefined;
      this.scrollDescription(origin);
    }
    this.changed();
  }

  /**
   * The translations of the description shown may have changed: other texts take its place where
   * the reader is, the same ones leave it alone.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.refreshModuleDescription
   */
  refreshModuleDescription(texts: DescriptionTexts): void {
    const shown = this.descriptionTexts;
    if (shown === undefined || shown.english !== texts.english) return;
    if (DescriptionTexts.equal(shown, texts)) return;
    this.descriptionTexts = texts;
    this.description.refresh(texts);
    this.changed();
  }

  /**
   * The description is on screen in other words: a search looks at them.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionTextChanged
   */
  private descriptionTextChanged(): void {
    this.findTextMayHaveChanged();
    this.searchDescriptionAgainIfChanged();
    this.changed();
  }

  /**
   * The translations as the server has them now, in the place of those shown.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodePaneView.reloadTranslations
   */
  reloadTranslations(
    read: (manifest: AnalysisManifest, asking: boolean) => Promise<DescriptionTexts>
  ): void {
    const generation = this.readingGeneration;
    void read(this.manifest, true).then(
      (texts) => {
        if (this.disposed || this.readingGeneration !== generation) return;
        this.refreshModuleDescription(texts);
      },
      () => undefined
    );
  }

  /**
   * Reads the description the pane's reading names and shows it: after the pane is drawn, so the
   * code never waits for the store. A screen opened afresh, with no place to go back to, opens on
   * the description when the module has one; one opened at a record (`place`) opens there. An
   * answer for a reading the pane has since left is let go.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodePaneView.loadModuleDescription
   * @upstream-differs the description half, apart from the records' (`loadModuleRecords`), each
   * read through a seam of its own
   */
  loadModuleDescription(
    read: (manifest: AnalysisManifest, asking: boolean) => Promise<DescriptionTexts>,
    screen?: Omit<CodeScreenState, "manifest">,
    place?: CodeLocation
  ): void {
    if (
      screen !== undefined &&
      place === undefined &&
      screen.place === undefined &&
      screen.selectedFunction === undefined
    ) {
      this.opensOnDescription = true;
    }
    const manifest = this.manifest;
    const generation = this.readingGeneration;
    void read(manifest, false).then(
      (texts) => {
        if (this.disposed || this.readingGeneration !== generation) return;
        this.setModuleDescription(texts);
        this.reloadTranslations(read);
      },
      () => {
        // A description the store cannot give reads as none.
        if (this.disposed || this.readingGeneration !== generation) return;
        this.setModuleDescription(undefined);
      }
    );
  }

  /**
   * Shows the module's description in place of the code, or the code again — on the side it was
   * left on.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showDescription
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.applyMode
   */
  // help: panel.code.description
  showDescription(shows: boolean): void {
    if (shows === this.showsDescription) return;
    this.showsDescription = shows;
    if (shows) {
      this.noteDescriptionSeen();
      this.applyDescriptionComparison();
    } else {
      this.leaveDescriptionMark();
    }
    // The occurrences counted are the code's.
    this.currentOccurrence = undefined;
    // The description's flash was shown once; drawn again, the description does not replay it.
    if (!shows && this.lastFlash?.kind === "description") this.lastFlash = undefined;
    this.changed();
  }

  /**
   * Leaves the description for the code, on the side it was left on.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.leaveDescription
   */
  leaveDescription(): void {
    if (!this.showsDescription) return;
    this.showDescription(false);
  }

  /**
   * The book at the head of the navigator: shows the description, or hides it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionButtonClicked
   */
  // help: panel.code.description
  clickDescriptionButton(): void {
    if (!this.descriptionButtonIsEnabled) return;
    this.opensOnDescription = false;
    this.showDescription(!this.showsDescription);
  }

  /**
   * The book's symbol: open while the description is on screen, closed with text on it while
   * there is one to read, closed and empty while there is none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawDescriptionButton
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionButtonSymbol
   */
  get descriptionButtonSymbol(): BookSymbol {
    return this.showsDescription
      ? "book"
      : this.hasDescription
        ? "text.book.closed"
        : "book.closed";
  }

  /**
   * Open, the book is what closes the description, text or not.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionButtonIsEnabled
   */
  get descriptionButtonIsEnabled(): boolean {
    return this.hasDescription || this.showsDescription;
  }

  /**
   * Whether the header names the function: not over the description, which is about the whole
   * module.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.headerShowsFunction
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateHeaderForMode
   */
  get headerShowsFunction(): boolean {
    return !this.showsDescription;
  }

  /**
   * Whether the column of sections stands beside the description: only over a description with
   * headings.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showsSectionColumn
   */
  get showsSectionColumn(): boolean {
    return this.showsDescription && this.description.sections.length > 0;
  }

  /**
   * The titles of the description's sections.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionSectionTitles
   */
  get descriptionSectionTitles(): string[] {
    return this.description.sections.map((section) => section.title);
  }

  /** Counts the asks to scroll the description. */
  private descriptionScrolls = 0;

  /**
   * Scrolls the description to `y`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.scrollDescription
   */
  scrollDescription(y: number): void {
    this.keptDescriptionScroll = y;
    this.descriptionScroll = { kind: "offset", y, serial: ++this.descriptionScrolls };
    this.changed();
  }

  /**
   * A section chosen in the column: its heading at the top of the view, flashed — a jump, as a
   * link is: Back returns to where the description stood.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.goToDescriptionSection
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.goToSection
   */
  // help: panel.code.description-sections
  goToDescriptionSection(index: number): void {
    const section = this.description.sections[index];
    if (section === undefined) return;
    this.jump(true, () => {
      this.flashDescription(section.range);
      const flash = this.lastFlash?.kind === "description" ? this.lastFlash.serial : undefined;
      this.descriptionScroll = { kind: "section", index, serial: ++this.descriptionScrolls, flash };
    });
    this.changed();
  }

  /**
   * Shows where the reader came back to in the description: the link they followed, or the
   * section gone to.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.flash
   */
  private flashDescription(range: DescriptionRange): void {
    if (range.start + range.length > this.description.shownText.length) return;
    this.lastFlash = { kind: "description", range, serial: ++this.flashes };
  }

  /**
   * Follows the link at `index` of the description, as a click does.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.followDescriptionLink
   */
  followDescriptionLink(index: number): boolean {
    return this.description.followLink(index);
  }

  /**
   * A link in the description: the function it names opens in the code, or the instruction with
   * its function, as a click on a call would. The description is the place Back returns to.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.followFromDescription
   * @upstream-differs no beep for an address the code does not hold: nothing happens
   */
  followFromDescription(address: CodeAddress, link: DescriptionRange): void {
    const fn = this.model.functionAt(address);
    const line = fn === undefined ? this.model.lineAt(address) : undefined;
    if (fn === undefined && line === undefined) {
      const pending = this.model.pendingFunction(address);
      if (pending !== undefined) {
        void this.whenRead(new Set([pending]), false, undefined, () =>
          this.followFromDescription(address, link)
        );
      }
      return;
    }
    // The jump keeps it with the place it leaves.
    this.leavingDescriptionMark = link;
    this.jump(false, () => {
      this.leaveDescription();
      if (fn !== undefined) {
        this.selectFunction(fn);
      } else if (line !== undefined) {
        this.select(line);
        this.notifyInstruction();
      }
    });
    this.takeKeyboard();
    this.flashArrival();
  }

  /** Whether the code drawn next takes the keyboard: it is not on screen yet when asked. */
  private keyboardPending = false;

  /**
   * Gives the keyboard to the code on screen, so the keys of the reader go on working after a
   * link followed from the description.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.takeKeyboard
   * @upstream-differs the C or the listing the move puts on screen is drawn after it: the view
   * that mounts next takes the keyboard (`claimsKeyboard`)
   */
  private takeKeyboard(): void {
    this.keyboardPending = true;
  }

  /** Asked by the C or the listing as it mounts: whether it takes the keyboard now. */
  claimsKeyboard(): boolean {
    const pending = this.keyboardPending;
    this.keyboardPending = false;
    return pending;
  }

  /**
   * A press in the description: the selection a search put there gives way to the reader's own,
   * as a click in a text view moves its selection.
   *
   * @upstream-differs the page's selection is the reader's; the one a search makes is a mark the
   * press clears
   */
  descriptionPressed(): void {
    if (this.descriptionSelection === undefined) return;
    this.descriptionSelection = undefined;
    this.changed();
  }

  // MARK: - The navigator

  /**
   * Lays the Functions list out in `order`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setFunctionOrder
   */
  setFunctionOrder(order: FunctionOrder): void {
    if (this.state.showOrder(order)) this.changed();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setShowsOnlyOpenWay */
  setShowsOnlyOpenWay(only: boolean): void {
    if (this.state.showsOnlyOpenWay === only) return;
    this.state.showOnlyOpenWay(only);
    this.changed();
  }

  /**
   * Filters the list in front.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.filter
   */
  filter(text: string): void {
    this.state.search(text);
    this.changed();
  }

  /**
   * Switches the navigator.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.selectList
   */
  selectList(list: CodeList): void {
    if (!this.state.showList(list)) return;
    this.listRow = undefined;
    // Another list chosen puts its first row on screen.
    if (list !== "functions" && this.state.rowCount > 0) this.chooseListRow(0);
    this.changed();
  }

  /**
   * The row chosen in the list in front when it is not the functions: the table's selection.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.selectNavigatorRow
   */
  listRow: number | undefined;

  /**
   * The navigator's switch, from the module's analysis profile.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorTabs
   */
  get navigatorTabs(): CodeNavigatorTab[] {
    return navigatorTabs(deriveProfile(this.manifest.module));
  }

  /**
   * A row of Strings, POST or Status chosen: a string selects its bytes in the dump; a POST code
   * or a status-code call goes to the instruction that makes it, and to the call in the C.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.selectNavigatorRow
   */
  chooseListRow(row: number): void {
    const state = this.state;
    if (row < 0 || row >= state.rowCount) return;
    this.listRow = row;
    switch (state.list) {
      case "functions":
        this.chooseRow(row);
        return;
      case "strings": {
        const entry = this.artifact.strings[state.listedStrings[row] ?? -1];
        const range = entry === undefined ? undefined : this.model.moduleRangeOfString(entry);
        this.changed();
        if (range !== undefined) this.seams.selectRange?.(range);
        return;
      }
      case "postCodes": {
        const entry = this.artifact.postCodes[state.listedPostCodes[row] ?? -1];
        this.changed();
        if (entry !== undefined) this.showSite(entry.address);
        return;
      }
      case "statusCodes": {
        const entry = this.artifact.statusCodeCalls[state.listedStatusCodes[row] ?? -1];
        this.changed();
        if (entry !== undefined) this.showSite(entry.address);
        return;
      }
    }
  }

  // MARK: - Interfaces

  /**
   * Whether the Interfaces tab stands over the lists.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showsInterfacesTab
   */
  showsInterfacesTab = false;

  /**
   * Puts the Interfaces tab in front of the lists, or the lists back.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showInterfacesTab
   * @upstream-differs the tree is drawn from `interfaceGroups` as the tab draws, not handed to it
   */
  showInterfacesTab(shows: boolean): void {
    if (shows && this.showsSearchTab) {
      this.showsSearchTab = false;
      this.changed();
    }
    if (shows && this.shownRecordSection !== undefined) {
      this.shownRecordSection = undefined;
      this.changed();
    }
    if (this.showsInterfacesTab === shows) return;
    this.showsInterfacesTab = shows;
    this.changed();
  }

  // MARK: - Record sections

  /**
   * A record section's tab: the records of one kind the profile declares.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.recordPanel
   */
  readonly recordPanel = new CodeRecordSectionState();

  /**
   * The record section in front of the lists, undefined when none is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.shownRecordSection
   */
  shownRecordSection: string | undefined;

  /**
   * Whether a tab stands over the lists: Search, Interfaces or a record.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showsNavigatorTab
   */
  get showsNavigatorTab(): boolean {
    return this.showsSearchTab || this.showsInterfacesTab || this.shownRecordSection !== undefined;
  }

  /**
   * The readiness strip's segments — the review's groups and how many functions each holds. The
   * strip is the function list's: no other list counts.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorReadiness
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawNavigator
   */
  get navigatorReadiness(): ReadinessSegment[] {
    const counts = new Map<FunctionGroup, number>();
    for (const [index] of this.model.functions.entries()) {
      const group = this.state.group(index);
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    return CodeReviewReadinessBar.segments(counts);
  }

  /**
   * Whether the readiness strip is showing: it speaks about the functions, so another list in
   * front — or a tab over the lists — takes it away.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorReadinessIsShown
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawListSwitch
   */
  get navigatorReadinessIsShown(): boolean {
    return this.state.list === "functions" && !this.showsNavigatorTab;
  }

  /**
   * The segment of `tab` in the switch, undefined when the profile leaves it out.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.segment
   */
  segmentOf(tab: CodeNavigatorTab): number | undefined {
    const at = this.navigatorTabs.findIndex((each) => sameTab(each, tab));
    return at < 0 ? undefined : at;
  }

  /** The segment of a record section's tab. */
  private segmentOfRecord(id: string): number | undefined {
    const at = this.navigatorTabs.findIndex((each) => each.kind === "record" && each.id === id);
    return at < 0 ? undefined : at;
  }

  /**
   * The segment of the tab in front, -1 when its tab is not in the switch.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.shownSegment
   */
  get shownSegment(): number {
    const segment = this.showsSearchTab
      ? this.segmentOf({ kind: "search" })
      : this.showsInterfacesTab
        ? this.segmentOf({ kind: "interfaces" })
        : this.shownRecordSection !== undefined
          ? this.segmentOfRecord(this.shownRecordSection)
          : this.segmentOf({ kind: "list", list: this.state.list });
    return segment ?? -1;
  }

  /**
   * A segment of the switch chosen: its tab in front.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.listChanged
   */
  chooseNavigatorTab(index: number): void {
    const tab = this.navigatorTabs[index];
    if (tab === undefined) return;
    switch (tab.kind) {
      case "search":
        // The tab is chosen to search: the keyboard goes to its field.
        this.chooseSearchTab();
        return;
      case "interfaces":
        this.showInterfacesTab(true);
        return;
      case "record":
        this.showRecordSection(tab.id);
        return;
      case "list":
        this.showSearchTab(false);
        this.showInterfacesTab(false);
        this.showRecordSection(undefined);
        this.selectList(tab.list);
        return;
    }
  }

  /**
   * Whether the module's profile gives the navigator record sections: only then has the review
   * document rows worth reading.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.hasRecordSections
   */
  get hasRecordSections(): boolean {
    return this.navigatorTabs.some((tab) => tab.kind === "record");
  }

  /**
   * The records of the revision on screen, read from its review document: the rows of each record
   * section. The app reads them after the pane is made, as it does the description; until then the
   * sections show the manifest's statuses.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setModuleRecords
   */
  setModuleRecords(records: ModuleRecords | undefined): void {
    if (!this.hasRecordSections && records !== undefined) return;
    this.recordPanel.setRecords(
      records,
      this.manifest.reading?.records,
      deriveProfile(this.manifest.module)
    );
  }

  /**
   * Puts a record section's tab in front of the lists — undefined puts the lists back.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showRecordSection
   */
  showRecordSection(id: string | undefined): void {
    if (id !== undefined) {
      const at = this.segmentOfRecord(id);
      const tab = at === undefined ? undefined : this.navigatorTabs[at];
      if (tab?.kind !== "record") return;
      this.showsSearchTab = false;
      this.showsInterfacesTab = false;
      this.recordPanel.show(id, tab.title);
    }
    this.shownRecordSection = id;
    this.changed();
  }

  /**
   * Reads the rows of the record sections from the same revision's review document, after the
   * pane is made; only a profile with record tables has any to show. An answer for a reading the
   * pane has since left is let go.
   *
   * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodePaneView.loadModuleDescription
   * @upstream-differs the records half, apart from the description's (`loadModuleDescription`),
   * each read through a seam of its own
   */
  loadModuleRecords(
    read: (manifest: AnalysisManifest) => Promise<ModuleRecords | undefined>,
    pins: () => Promise<ReadonlyMap<string, ECRegisterPin>> = () => Promise.resolve(new Map())
  ): void {
    if (!this.hasRecordSections) return;
    const manifest = this.manifest;
    const generation = this.readingGeneration;
    const current = () => !this.disposed && this.readingGeneration === generation;
    void read(manifest).then(
      async (records) => {
        if (!current()) return;
        this.setModuleRecords(records);
        // A GPIO record writes each bit's package pin, from the register registry.
        if (!records?.records.has("gpio")) return;
        const found = await pins();
        if (current()) this.setRegisterPins(found);
      },
      () => undefined
    );
  }

  /**
   * The chip's package pins by bit name, from the register registry: the GPIO list writes each
   * bit's pin after its name.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setRegisterPins
   */
  setRegisterPins(pins: ReadonlyMap<string, ECRegisterPin>): void {
    this.recordPanel.setPins(pins);
  }

  /**
   * The dump's run-time data, when the module was opened from a chip read this build can read:
   * the Data tab shows its values.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.chipReadRuntime
   */
  chipReadRuntime: ECRuntimeData | undefined;

  /**
   * Takes the bytes the module stands at the start of in the dump it was opened from: when they
   * are a chip read of this module whose run-time data this build can read, the Data tab shows
   * the values after the rows' keys, and in the details what they mean, as the UEFI tree does.
   * Anything else — another firmware, a BIOS copy — shows nothing more.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Records.swift#CodePaneView.setChipRead
   */
  // help: panel.uefi.ec-runtime-data
  setChipRead(bytes: Uint8Array): void {
    const runtime = readECRuntimeDataSlice(bytes, this.manifest.module.sha256.hex);
    this.chipReadRuntime = runtime;
    this.recordPanel.setRuntime(
      runtime === undefined
        ? undefined
        : ecRuntimeReport(runtime, ecHasStarted(bytes), currentLanguage())
    );
  }

  /**
   * Reads the run-time data of the chip read the pane's part was taken out of, when it is one
   * (`setChipRead`): `read` gives the parent dump's bytes from where the module starts, nothing
   * without a parent. An answer that comes after the pane has gone is let go.
   *
   * @upstream ByteRipperApp/Fragments/FragmentPanels+ChipRead.swift#CodePaneView.readChipRead
   * @upstream-differs the bytes come from the session host, so they arrive later: the pane is
   * shown first and the values join it when read. Not held to the reading generation — the bytes
   * are the module's, the same for every revision, as upstream's synchronous read never misses
   * one
   */
  readChipRead(read: () => Promise<Uint8Array | undefined>): void {
    void read().then(
      (bytes) => {
        if (bytes !== undefined && !this.disposed) this.setChipRead(bytes);
      },
      () => undefined
    );
  }

  private dependenciesShown: DependencyOutline | undefined;

  /**
   * The module's dependency expression, from its firmware file in the dump, the GUIDs named:
   * `none` when the file has none, nothing when the panel was not opened from a firmware tree. The
   * tab shows it before the review's lists.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.dependencies
   */
  get dependencies(): DependencyOutline | undefined {
    return this.dependenciesShown;
  }

  set dependencies(outline: DependencyOutline | undefined) {
    if (outline === this.dependenciesShown) return;
    this.dependenciesShown = outline;
    this.changed();
  }

  private registry: GuidRegistry = GuidRegistry.make();

  /**
   * The GUID registry of the store the code comes from: the tab names every GUID as it does, over
   * what a review wrote and over the catalogue's name in the dependency expression.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.guidRegistry
   */
  get guidRegistry(): GuidRegistry {
    return this.registry;
  }

  set guidRegistry(registry: GuidRegistry) {
    if (registry === this.registry) return;
    this.registry = registry;
    this.changed();
  }

  /**
   * The record of the module's review as the tab draws it: every GUID under the registry's name,
   * each place named by the function it is in and the offset into it. A descriptor's use may lie
   * in code not read yet: it is read, quietly, and the places drawn again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawInterfaces
   */
  interfaceGroups(): InterfacesGroup[] {
    const registry = this.registry;
    const named = (guid: string) => GuidRegistry.name(registry, guid);
    const record = this.manifest.reading?.interfaces;
    let unplaced = false;
    const groups = CodeInterfacesOutline.groups(
      record === undefined ? undefined : interfacesNamed(record, registry),
      (recorded) => {
        const address = this.interfaceInstruction(recorded);
        const place = this.model.indices({ address });
        const at = place.function ?? this.model.functionAt(address);
        if (place.function === undefined && this.model.functionAt(address) === undefined) {
          unplaced = true;
        }
        if (at === undefined) return undefined;
        const fn = this.model.functions[at];
        if (fn === undefined) return undefined;
        const name = this.navigatorName(at);
        return address.equals(fn.entry)
          ? name
          : `${name} + 0x${(address.value - fn.entry.value).toString(16).toUpperCase()}`;
      },
      this.dependenciesShown === undefined
        ? undefined
        : DependencyOutline.named(this.dependenciesShown, named),
      registry
    );
    if (unplaced && this.model.pendingFunctions.size > 0 && !this.readingForInterfaces) {
      this.readingForInterfaces = true;
      void this.whenRead(undefined, true, undefined, () => {
        this.readingForInterfaces = false;
        this.changed();
      });
    }
    return groups;
  }

  /** Whether the code is being read for the places of the tab. */
  private readingForInterfaces = false;

  /**
   * A function's name as the navigator writes it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorName
   */
  navigatorName(index: number): string {
    const fn = this.model.functions[index];
    if (fn === undefined) return "";
    return fn.name === "" ? this.model.displayAddress(fn.entry) : fn.name;
  }

  /**
   * Where an interface's recorded place is in the code. An instruction or a function's entry is
   * itself; an address in the module's data — the descriptor an install passes, which a review may
   * record in place of the call — is the instruction that hands it over, its first use.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.interfaceInstruction
   */
  interfaceInstruction(address: CodeAddress): CodeAddress {
    if (
      this.model.functionAt(address) !== undefined ||
      this.model.lineAt(address) !== undefined ||
      this.model.pendingFunction(address) !== undefined
    ) {
      return address;
    }
    const use = this.model.uses(address)[0];
    const from = use === undefined ? undefined : this.model.lines[use.line]?.instruction.address;
    return from ?? address;
  }

  /**
   * An interface's place, opened from the tab. A function's entry — a notification's callback —
   * opens the function, as a link does. Any other place is where the module supplies the GUID: the
   * call is selected in the C, as a POST code's call is, the C shown for it; a descriptor no
   * instruction holds selects its bytes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.openInterfaceAddress
   */
  openInterfaceAddress(recorded: CodeAddress): void {
    const address = this.interfaceInstruction(recorded);
    if (this.showsDescription) this.showDescription(false);
    if (this.model.functionAt(address) !== undefined) {
      this.goTo({ function: address });
      return;
    }
    if (this.model.lineAt(address) === undefined) {
      const pending = this.model.pendingFunction(address);
      if (pending !== undefined) {
        void this.whenRead(new Set([pending]), false, undefined, () =>
          this.openInterfaceAddress(address)
        );
        return;
      }
    }
    const line = this.model.lineAt(address);
    if (line === undefined) {
      this.showSite(address);
      return;
    }
    if (!this.showsC) this.showDecompiledC(true);
    this.jump(false, () => this.select(line, false));
    // A comparison on screen in place of the C: the statement is selected and flashed in the
    // current revision's side of it.
    this.refreshDiffVisibility();
    if (this.showsRevisionDiff) {
      const range = this.statementInC(address);
      const shown = range === undefined ? undefined : this.diffRange(range);
      if (shown !== undefined) {
        this.diffView.select(shown);
        this.lastFlash = { kind: "diff", range: shown, serial: ++this.flashes };
      }
      this.notifyInstruction();
      this.changed();
      return;
    }
    // The arrival's flash marks the statement too, not the function's name, which it marks for an
    // instruction the C does not place.
    const found = this.statementInC(address);
    let statement: CRange | undefined;
    const shown = this.cText();
    const range =
      found === undefined || shown.kind !== "code"
        ? undefined
        : { start: found.start + (shown.shift ?? 0), length: found.length };
    if (
      range !== undefined &&
      shown.kind === "code" &&
      range.start + range.length <= shown.text.length
    ) {
      this.cSelection = range;
      statement = range;
    }
    this.notifyInstruction();
    this.flashArrival(statement);
    this.changed();
  }

  /**
   * Where in its function's C the module supplies an interface, as a range of the function's `c`:
   * the whole statement that makes the call. The review may record the call itself, or the
   * instruction that hands it the GUID or the descriptor — a `PUSH` of the argument, an `LEA` into
   * a register. The call is found by its place in the C (`c_sites`); an argument by the name the C
   * gives what it points at (`c_spans`), which stands inside the call even when the call goes
   * through a services table and has no place of its own; failing both, the first call after the
   * argument that the C places. Nothing where none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.statementInC
   */
  statementInC(address: CodeAddress): CRange | undefined {
    const line = this.model.lineAt(address);
    if (line === undefined) return undefined;
    const held = this.model.lines[line];
    const fn = held === undefined ? undefined : this.model.functions[held.function];
    const c = fn?.c;
    if (fn === undefined || c === undefined) return undefined;
    const index = fn.instructions.findIndex((each) => each.address.equals(address));
    if (index < 0) return undefined;
    // A name in the signature is not the call: only the body's.
    const brace = c.indexOf("{");
    const body = brace < 0 ? 0 : brace;
    const anchor = ((): number | undefined => {
      const site = fn.cSites.find((each) => each.address.equals(address));
      if (site !== undefined) return site.start;
      const instruction = fn.instructions[index];
      const targets = new Set(
        instruction === undefined
          ? []
          : memoryReferences(this.model.artifact, instruction).map((each) => each.to.value)
      );
      const span = fn.cSpans.find(
        (each) => each.start > body && each.target !== undefined && targets.has(each.target.value)
      );
      if (span !== undefined) return span.start;
      const sites = new Map<bigint, number>();
      for (const each of fn.cSites) {
        if (!sites.has(each.address.value)) sites.set(each.address.value, each.start);
      }
      for (const each of fn.instructions.slice(index)) {
        const start = sites.get(each.address.value);
        if (start !== undefined) return start;
      }
      return undefined;
    })();
    if (anchor === undefined || anchor >= c.length) return undefined;
    // The statement: back from the anchor to the end of the one before it — a `;`, `{` or `}` —
    // past the blanks and comments after that, and on to its own `;`. A call the decompiler breaks
    // over two lines is taken whole. A `;` or a brace inside a comment ends no statement: the walk
    // back steps over a comment whole.
    const comments = commentRanges(c);
    let start = anchor;
    while (start > 0) {
      const comment = comments.findLast(
        (each) => each.start < start && start <= each.start + each.length
      );
      if (comment !== undefined) {
        start = comment.start;
        continue;
      }
      if (";{}".includes(c[start - 1] ?? "")) break;
      start -= 1;
    }
    while (start < anchor) {
      if (/\s/u.test(c[start] ?? "")) {
        start += 1;
      } else if (c.startsWith("/*", start)) {
        const close = c.indexOf("*/", start);
        if (close < 0 || close + 2 > anchor) break;
        start = close + 2;
      } else if (c.startsWith("//", start)) {
        const newline = c.indexOf("\n", start);
        if (newline < 0 || newline >= anchor) break;
        start = newline + 1;
      } else {
        break;
      }
    }
    const semicolon = c.indexOf(";", anchor);
    const lineStart = c.lastIndexOf("\n", anchor - 1) + 1;
    const newline = c.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? c.length : newline;
    const end = semicolon >= 0 && semicolon - anchor < 600 ? semicolon + 1 : lineEnd;
    return { start, length: Math.max(0, end - start) };
  }

  /**
   * Goes to the instruction at `address` — a call the POST or Status list names — and selects the
   * call in the C. An address the listing does not hold selects its byte.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showSite
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.selectSiteInC
   */
  showSite(address: CodeAddress): void {
    if (this.model.lineAt(address) === undefined) {
      const pending = this.model.pendingFunction(address);
      if (pending !== undefined) {
        void this.whenRead(new Set([pending]), false, undefined, () => this.showSite(address));
        return;
      }
    }
    const line = this.model.lineAt(address);
    if (line === undefined) {
      const range = this.model.moduleRange(address, 1);
      if (range !== undefined) this.seams.selectRange?.(range);
      return;
    }
    // A list's row (a POST or status code) names a line of any function: that function is
    // arrived at, with the list kept in front.
    this.jump(false, () => this.select(line, false));
    const site = this.selectedFunction?.cSites.find((each) => each.address.equals(address));
    if (site !== undefined) {
      this.cSelection = { start: site.start + this.cShift, length: site.length };
    }
    this.notifyInstruction();
    this.flashArrival();
    this.changed();
  }

  /**
   * A click on a row of the Functions list. The row on screen clicked again marks the function's
   * zone again, after the reader selected other bytes; another place of the function in the call
   * tree only moves its calls there; another function is gone to, a place Back returns from. A
   * heading opens or shuts.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.selectNavigatorRow
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.clickedChosenFunction
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableViewSelectionDidChange
   */
  chooseRow(row: number): void {
    const item = this.state.functionRow(row);
    if (item === undefined) return;
    // A heading is chosen and nothing else changes: the code on screen stays. Its chevron opens
    // and shuts it, and ← and →.
    if (FunctionRow.isHeading(item)) {
      if (item.kind === "callsCut") return;
      this.chosenHeading = { row: item, function: this.state.function, node: this.state.node };
      this.changed();
      return;
    }
    if (this.chosenHeading !== undefined) {
      this.chosenHeading = undefined;
      this.changed();
    }
    // A function or a node chosen in the list leaves the description for its code.
    // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableViewSelectionDidChange
    this.opensOnDescription = false;
    this.leaveDescription();
    switch (item.kind) {
      case "function": {
        const index = item.index;
        if (index === this.state.function && this.state.node === undefined) {
          // In the call tree every place of the function is chosen, and only the one its calls open
          // at is the row clicked again: another place takes the calls and the way down.
          const place = this.state.callPath(row);
          if (place !== undefined && !this.state.isOpenPlace(row)) {
            this.state.chooseCallPlace(row);
            this.changed();
            return;
          }
          if (this.state.selectedFunctionRows.includes(row)) {
            this.focusFunction(index);
            return;
          }
        }
        this.state.chooseCallPlace(row);
        this.jump(false, () => this.selectFunction(index));
        return;
      }
      case "node": {
        const node = item.index;
        this.jump(false, () => this.selectNode(node));
        return;
      }
      default:
        return;
    }
  }

  /**
   * The heading the reader chose, with the function and the node on screen when it was chosen:
   * it stays chosen only while they do.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.chosenHeading
   */
  private chosenHeading:
    | {
        readonly row: FunctionRow;
        readonly function?: number | undefined;
        readonly node?: number | undefined;
      }
    | undefined;

  /**
   * The row of the heading the reader chose, while it is in the list and nothing else has been
   * chosen since.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.chosenHeadingRow
   */
  get chosenHeadingRow(): number | undefined {
    const heading = this.chosenHeading;
    const state = this.state;
    if (state.list !== "functions" || heading === undefined) return undefined;
    if (heading.function !== state.function || heading.node !== state.node) return undefined;
    for (let row = 0; row < state.rowCount; row++) {
      if (FunctionRow.equals(state.functionRow(row), heading.row)) return row;
    }
    return undefined;
  }

  /**
   * The one chosen row the list scrolls to and the arrows leave from: the heading's, the node's,
   * or the function's place in front.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.chosenRow
   */
  get chosenRow(): number | undefined {
    const heading = this.chosenHeadingRow;
    if (heading !== undefined) return heading;
    if (this.state.node !== undefined) return this.state.rowOfNode(this.state.node);
    const fn = this.state.function;
    return fn === undefined ? undefined : this.state.rowOfFunction(fn);
  }

  /**
   * The rows chosen in the Functions list: the heading's while one is chosen, the function's
   * places otherwise.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.chosenRows
   */
  get chosenRows(): readonly number[] {
    const heading = this.chosenHeadingRow;
    if (heading !== undefined) return [heading];
    // A node on screen keeps its own row chosen.
    const node = this.state.node;
    if (this.state.list === "functions" && node !== undefined) {
      const row = this.state.rowOfNode(node);
      return row === undefined ? [] : [row];
    }
    return this.state.selectedFunctionRows;
  }

  /**
   * Whether a heading is open, or nothing for a row that is no heading.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.isHeadingExpanded
   */
  isHeadingExpanded(item: FunctionRow): boolean | undefined {
    const state = this.state;
    switch (item.kind) {
      case "group":
        return state.isGroupExpanded(item.group);
      case "section":
        return state.isSectionExpanded(item.section);
      case "reviewGroup":
        return state.isReviewGroupExpanded(item.index);
      case "other":
        return state.isOtherExpanded;
      case "nodeKind":
        return state.isKindExpanded(item.nodeKind);
      default:
        return undefined;
    }
  }

  /**
   * Opens or closes a heading's rows, as its chevron does.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.toggleHeading
   */
  toggleHeading(item: FunctionRow): void {
    const state = this.state;
    switch (item.kind) {
      case "group":
        state.toggleGroupExpanded(item.group);
        break;
      case "section":
        state.toggleSectionExpanded(item.section);
        break;
      case "reviewGroup":
        state.toggleReviewGroupExpanded(item.index);
        break;
      case "other":
        state.toggleOtherExpanded();
        break;
      case "nodeKind":
        state.toggleKindExpanded(item.nodeKind);
        break;
      default:
        return;
    }
    this.changed();
  }

  /**
   * ↑ and ↓ on the Functions list: the row above or below the one chosen, chosen as a click
   * chooses it; the end of a cut call tree is passed over.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
   * @upstream-differs AppKit's table moves its selection itself; here the pane does
   */
  moveFunctionRow(step: 1 | -1): void {
    const state = this.state;
    const count = state.rowCount;
    if (count === 0) return;
    const here = this.chosenRow;
    let row = here === undefined ? (step > 0 ? 0 : count - 1) : here + step;
    // Where a circle closes on the function being read is no place to stop at: nothing moves there,
    // and the next press would start from the same row.
    const passed = (at: number) => {
      if (state.functionRow(at)?.kind === "callsCut") return true;
      const path = state.callPath(at);
      return (
        path !== undefined &&
        state.node === undefined &&
        path[path.length - 1] === state.function &&
        state.isRecursiveCall(path)
      );
    };
    while (row >= 0 && row < count && passed(row)) row += step;
    if (row < 0 || row >= count) return;
    this.chooseRow(row);
  }

  /**
   * ← and → on the list: on a heading they close and open it; ← on a row under a heading chooses
   * the heading. Answers whether the key was taken.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.navigatorSideArrow
   */
  navigatorSideArrow(right: boolean): boolean {
    const state = this.state;
    if (state.list !== "functions") return false;
    const row = this.chosenRow;
    const item = row === undefined ? undefined : state.functionRow(row);
    if (row === undefined || item === undefined) return false;
    // ← on a closed heading goes on up, as on any row under one.
    const open = this.isHeadingExpanded(item);
    if (open !== undefined && (right || open)) {
      if (open !== right) this.toggleHeading(item);
      return true;
    }
    const above = right ? undefined : state.headingRow(row);
    if (above === undefined) return false;
    this.chooseRow(above);
    return true;
  }

  /**
   * Opens or closes one place of the call tree.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.toggleCalls
   */
  toggleCalls(path: readonly number[]): void {
    this.state.toggleExpanded(path);
    this.changed();
  }

  // MARK: - Selection

  /**
   * Selects a function and its first instruction. A reader's choice also marks the function's
   * whole stored range as the dump's main zone; it does not take the selection, which belongs to
   * the reader.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.selectFunction
   */
  selectFunction(index: number, notify = true): void {
    if (this.model.functions[index] === undefined) return;
    // Leaving a node on screen is having read it.
    const node = this.state.node;
    if (node !== undefined) this.leaveNode(node);
    const previous = this.state.function;
    // The function being left keeps the line it was read at.
    this.keepTopLine(previous, index);
    this.state.reveal(index);
    this.state.selectFunction(index);
    this.syncModeToSelection();
    this.cSelection = undefined;
    this.arrive(index, previous);
    if (notify) this.focusFunction(index);
    this.readSelectedFunction();
    this.changed();
  }

  /**
   * What arriving at function `index` from `previous` changes, however the reader got there — the
   * list, a link, Back, a search's line: the marks seen, and the comparison the function itself is
   * shown with.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.arrive
   */
  private arrive(index: number, previous: number | undefined): void {
    this.noteSeen(index);
    // Arriving at a function a revision changed does not take its New mark: the reader sees which
    // function changed while reading it, and the mark goes when they move on to another one.
    // Leaving it is having seen it, and the next launch is told so.
    if (previous !== undefined && previous !== index) {
      this.noteSeen(previous);
      const taken = this.unopenedChanges.get(previous);
      if (taken !== undefined) {
        this.unopenedChanges.delete(previous);
        this.keepComparison(previous, taken);
        this.marksChanged();
      }
    }
    // The function's mark says which revision it is new against: opening it compares with that
    // revision, so the reader sees the change the mark is about even after further revisions have
    // arrived. What the function was left compared with comes back with it.
    this.applyOpenComparison(index);
  }

  /**
   * Selects an instruction by its index in the artifact, as a click would.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.selectInstruction
   */
  selectInstruction(index: number): void {
    if (this.model.lines[index] === undefined) return;
    this.select(index);
    this.notifyInstruction();
  }

  /**
   * A click on a row of the listing: the instruction and its bytes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableViewSelectionDidChange
   */
  chooseListingRow(row: number): void {
    const line = this.state.lines[row];
    if (line === undefined) return;
    this.selectInstruction(line.global);
  }

  /**
   * Shows the function holding `line` and selects that instruction. `revealing: false` keeps the
   * navigator as it is — a list in front stays in front — but the function is arrived at all the
   * same.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.select
   */
  private select(line: number, revealing = true): void {
    const held = this.model.lines[line];
    if (held === undefined) return;
    if (revealing) {
      this.chosenHeading = undefined;
      this.state.reveal(held.function);
    }
    const previous = this.state.function;
    const arriving = held.function;
    if (arriving !== previous) this.keepTopLine(previous, arriving);
    this.state.selectLine(line);
    this.syncModeToSelection();
    if (arriving !== previous) this.cSelection = undefined;
    // A line of another function is that function arrived at: its own comparison, not the one of
    // the function left behind.
    if (arriving !== previous && this.state.function === arriving) this.arrive(arriving, previous);
    this.readSelectedFunction();
    this.changed();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.notifyInstruction */
  private notifyInstruction(): void {
    const line = this.state.line;
    const range = line === undefined ? undefined : this.model.moduleRangeOfLine(line);
    if (range !== undefined) this.seams.selectRange?.(range);
  }

  /**
   * Marks the selected function's range as the main zone without a click — what the screen does
   * when it opens on a function.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.focusSelectedFunction
   */
  focusSelectedFunction(): void {
    const index = this.state.function;
    if (index !== undefined) this.focusFunction(index);
  }

  private focusFunction(index: number): void {
    const range = this.model.moduleRangeOfFunction(index);
    if (range !== undefined)
      this.seams.focusRange?.(range, this.model.functions[index]?.name ?? "");
  }

  /**
   * Selects the instruction covering `range` of the module without moving the dump back: the
   * selection came from there.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.selectModuleRange
   */
  selectModuleRange(range: ModuleRange): void {
    // The selection the pane asked for itself, for a link to data, says nothing about the code:
    // reported once more as the dump is drawn again, it still does not. Another selection ends it,
    // and the same bytes selected after that are the reader's own.
    if (this.askedBytes !== undefined) {
      if (range.start === this.askedBytes.start && range.end === this.askedBytes.end) return;
      this.askedBytes = undefined;
    }
    this.showInstruction(range);
  }

  /** Selects the instruction covering `range`, once its function is read. */
  private showInstruction(range: ModuleRange): void {
    if (this.state.list !== "functions" || this.selectingBytes) return;
    const pending = this.model.pendingFunctionForModuleRange(range);
    if (pending !== undefined) {
      this.whenRead(new Set([pending]), false, undefined, () => this.showInstruction(range));
      return;
    }
    const line = this.model.lineForModuleRange(range);
    if (line === undefined || line === this.state.line) return;
    this.select(line);
  }

  // MARK: - Following links, and the way back

  /**
   * A click on a call, a jump's label or a global — in the C or the listing — goes where it
   * names: a function opens with its range as the dump's main zone, an instruction is selected
   * with its bytes, data selects its bytes in the dump. The first two are places Back returns
   * from. `from` is the range of the C the link was followed from, which Back flashes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.follow
   */
  follow(link: CodeLink, even = false, from?: CRange): void {
    switch (link.kind) {
      case "function": {
        this.leavingCMark = from;
        this.jump(false, () => this.selectFunction(link.index));
        this.flashArrivalWhenRead(link.index);
        return;
      }
      case "line":
        this.leavingCMark = from;
        this.jump(even, () => {
          this.select(link.index);
          this.notifyInstruction();
        });
        this.flashArrival();
        return;
      case "bytes": {
        // An address inside a function not read yet is an instruction, not data.
        const pending = this.model.pendingFunction(link.address);
        if (pending !== undefined) {
          this.whenRead(new Set([pending]), false, undefined, () => {
            const found = this.model.link(link.address);
            if (found !== undefined) this.follow(found, even, from);
          });
          return;
        }
        const range = this.dataRange(link.address);
        if (range === undefined) return;
        this.selectingBytes = true;
        this.askedBytes = range;
        try {
          if (this.seams.pointBytes !== undefined) this.seams.pointBytes(range);
          else this.seams.selectRange?.(range);
        } finally {
          this.selectingBytes = false;
        }
        return;
      }
      case "label": {
        // In the same function's C: to the line that defines the label, and to its instruction
        // when the name still spells its address.
        const range = this.labelDefinition(link.name);
        if (range === undefined) return;
        this.leavingCMark = from;
        this.jump(true, () => {
          const address = CodePaneController.labelAddress(link.name);
          const line = address === undefined ? undefined : this.model.lineAt(address);
          if (line !== undefined) {
            this.select(line);
            this.notifyInstruction();
          }
          this.cSelection = range;
        });
        this.flashArrival(range);
        return;
      }
    }
  }

  /** Where `NAME:` stands in the C on screen. */
  private labelDefinition(name: string): CRange | undefined {
    const shown = this.cText();
    if (shown.kind !== "code") return undefined;
    const found = shown.tokens.find(
      (token) =>
        token.kind === "label" &&
        token.link === undefined &&
        token.start + token.length <= shown.text.length &&
        shown.text.slice(token.start, token.start + token.length) === name
    );
    return found === undefined ? undefined : { start: found.start, length: found.length };
  }

  /**
   * The address a label of Ghidra's own spelling names, `LAB_09dff047`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.labelAddress
   */
  static labelAddress(name: string): CodeAddress | undefined {
    if (!name.startsWith("LAB_")) return undefined;
    const digits = /^[0-9A-Fa-f]*/.exec(name.slice(4))?.[0] ?? "";
    return CodeAddress.fromHex(digits);
  }

  /**
   * The bytes a click on a global selects: as wide as its type, or the one byte at the address
   * when the type does not say.
   */
  private dataRange(address: CodeAddress): ModuleRange | undefined {
    const symbol = this.artifact.symbols.find((each) => each.address.equals(address));
    const count =
      (symbol?.type === undefined ? undefined : widthOfType(this.model, symbol.type)) ?? 1;
    return this.model.moduleRange(address, count) ?? this.model.moduleRange(address, 1);
  }

  private get currentPlace(): CodePlace | undefined {
    const fn = this.state.function;
    if (fn === undefined) return undefined;
    return {
      function: fn,
      line: this.state.line,
      cMark: this.leavingCMark,
      cText: this.leavingCMark === undefined ? undefined : this.model.functions[fn]?.c,
      node: this.state.node,
      // A place in the description is where it is scrolled, and the link followed from it.
      // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.currentView
      description: this.showsDescription
        ? (this.readDescriptionScroll?.() ?? this.keptDescriptionScroll)
        : undefined,
      descriptionMark: this.showsDescription ? this.leavingDescriptionMark : undefined,
      descriptionLanguage: this.showsDescription ? this.description.shownLanguage : undefined,
    };
  }

  /** Keeps the current place as the reader has it now, before they leave it. */
  private recordCurrentPlace(): void {
    const place = this.currentPlace;
    if (place !== undefined) this.navigation.update(place);
  }

  /**
   * Moves somewhere new: the place left is kept, what was ahead of it is dropped, and the new
   * place becomes the current one. `even`: a new place even when the function and the instruction
   * stay.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.jump
   */
  private jump(even: boolean, move: () => void): void {
    this.recordCurrentPlace();
    this.leavingCMark = undefined;
    this.leavingDescriptionMark = undefined;
    move();
    const place = this.currentPlace;
    if (place === undefined) return;
    // Leaving the description for the function on screen is still a move: Back returns to the
    // description.
    const moved = this.navigation.move(
      place,
      (here, there) =>
        !even &&
        here.function === there.function &&
        here.line === there.line &&
        here.node === there.node &&
        here.description === undefined
    );
    if (moved) this.changed();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.resetHistory */
  private resetHistory(): void {
    const place = this.currentPlace;
    this.navigation = new CodeNavigationHistory(place === undefined ? [] : [place]);
  }

  /**
   * Back and forward by address, where in it the reader is, and how each place was on screen:
   * what a pane drawing another artifact of the same module — a republished review, another
   * recipe — takes over with `adoptHistory`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.carriedHistory
   */
  get carriedHistory(): CodeHistory {
    this.recordCurrentPlace();
    const places = this.navigation.places;
    return {
      places: places.map((place) => ({
        function: this.artifact.functions[place.function]?.entry,
        address:
          place.line === undefined ? undefined : this.model.lines[place.line]?.instruction.address,
      })),
      index: this.navigation.index,
      views: places.map((place) => ({
        cMark: place.cMark,
        cText: place.cText,
        description: place.description,
        descriptionMark: place.descriptionMark,
        descriptionLanguage: place.descriptionLanguage,
      })),
      nodes: places.map((place) => {
        const node = place.node === undefined ? undefined : this.state.nodes.nodes[place.node];
        return node === undefined ? undefined : CodeNodes.key(node);
      }),
    };
  }

  /**
   * Takes over another pane's history, place by place, through this artifact's own numbering; a
   * place this artifact no longer has drops out. The current place stays where `restore` put it.
   * A place keeps its scroll positions; its mark in the C only while the function's C is the same
   * text, since a renamed local moves every offset after it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.adoptHistory
   */
  adoptHistory(carried: CodeHistory): void {
    const adopted: CodePlace[] = [];
    let current = -1;
    carried.places.forEach((location, position) => {
      const found = this.model.indices(location);
      const fn = found.function;
      if (fn === undefined) return;
      if (position === carried.index) current = adopted.length;
      let view: CodeViewPosition = carried.views[position] ?? {};
      const c = this.model.functions[fn]?.c;
      if (view.cText !== c) view = { ...view, cMark: undefined, cText: c };
      // A node this artifact still has keeps its place, by kind and name.
      const key = carried.nodes[position];
      const index =
        key === undefined
          ? -1
          : this.state.nodes.nodes.findIndex((node) => CodeNodes.key(node) === key);
      const node = index < 0 ? undefined : index;
      // A place in the description is a place of its own beside the C.
      const previous = adopted.at(-1);
      if (
        previous !== undefined &&
        previous.function === fn &&
        previous.line === found.line &&
        previous.node === node &&
        (previous.description === undefined) === (view.description === undefined)
      ) {
        if (position === carried.index) current = adopted.length - 1;
        return;
      }
      adopted.push({ ...view, function: fn, line: found.line, node });
    });
    const here = this.currentPlace;
    const there = adopted[current];
    if (current < 0 || here === undefined || there === undefined) return;
    let place: CodePlace = here;
    // The place on screen stays scrolled as it was in the other pane.
    if (here.function === there.function) {
      // A reader on a node stays on it: the place by address gives the function only.
      let node = here.node;
      if (there.node !== undefined && here.node === undefined) {
        this.selectNode(there.node);
        node = there.node;
      }
      place = {
        ...here,
        node,
        cMark: there.cMark,
        cText: there.cText,
        description: there.description,
        descriptionMark: there.descriptionMark,
        descriptionLanguage: there.descriptionLanguage,
      };
      this.showView(place);
      const origin = place.description;
      if (origin !== undefined) {
        this.showDescription(true);
        if (this.description.hasDescription) this.scrollDescription(origin);
        else this.pendingDescriptionScroll = origin;
      }
    }
    adopted[current] = place;
    this.navigation = new CodeNavigationHistory(adopted, current);
    this.changed();
  }

  /**
   * Shows a place as it was on screen: its mark in the C, while the C is the text it was taken
   * from.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.show
   * @upstream-differs the listing's and the C's scroll positions are the view's, which the record's
   * top lines put back (`present`): a place keeps only its mark
   */
  private showView(place: CodePlace): void {
    const mark = this.cMarkHere(place);
    if (mark !== undefined) {
      this.cSelection = mark;
      this.changed();
    }
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.canGoBack */
  get canGoBack(): boolean {
    return this.navigation.canGoBack;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.canGoForward */
  get canGoForward(): boolean {
    return this.navigation.canGoForward;
  }

  /**
   * Back: the place before the last jump.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.goBack
   */
  goBack(): void {
    if (!this.canGoBack) return;
    this.recordCurrentPlace();
    this.leavingCMark = undefined;
    this.leavingDescriptionMark = undefined;
    const place = this.navigation.back();
    if (place !== undefined) this.goToPlace(place);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.goForward */
  goForward(): void {
    if (!this.canGoForward) return;
    this.recordCurrentPlace();
    this.leavingCMark = undefined;
    this.leavingDescriptionMark = undefined;
    const place = this.navigation.forward();
    if (place !== undefined) this.goToPlace(place);
  }

  /**
   * Returns to a place as the reader left it: the same function and instruction, and the place
   * itself — the call followed in the C, the instruction in the listing — flashed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.go
   */
  private goToPlace(place: CodePlace): void {
    this.selectFunction(place.function);
    if (place.line !== undefined && this.model.lines[place.line] !== undefined) {
      this.select(place.line);
      this.notifyInstruction();
    }
    if (place.node !== undefined) {
      this.leaveDescription();
      this.selectNode(place.node);
      // A node's C is selected where the reader left it, without a flash, as upstream's `show`.
      const mark = this.cMarkHere(place);
      if (mark !== undefined) {
        this.cSelection = mark;
        this.changed();
      }
      return;
    }
    // A place in the description: scrolled as it was, the link followed from it flashed.
    if (place.description !== undefined) {
      this.showDescription(true);
      this.scrollDescription(place.description);
      this.lastFlash = undefined;
      if (
        place.descriptionMark !== undefined &&
        place.descriptionLanguage === this.description.shownLanguage
      ) {
        this.flashDescription(place.descriptionMark);
      }
      this.changed();
      return;
    }
    this.leaveDescription();
    const mark = this.cMarkHere(place);
    this.cSelection = mark;
    this.flashArrival(mark);
    this.changed();
  }

  /**
   * A place's mark, when it still stands in the C on screen: a range of the C it was taken from,
   * which in any other text would select whatever came to stand there.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.cMarkHere
   */
  private cMarkHere(place: CodePlace): CRange | undefined {
    const mark = place.cMark;
    const fn = this.model.functions[place.function];
    if (mark === undefined || fn?.c === undefined || place.cText !== fn.c) return undefined;
    const shown = this.cText();
    if (shown.kind !== "code" || mark.start + mark.length > shown.text.length) return undefined;
    return mark;
  }

  /**
   * Goes to a place by address: the instruction, or the function.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.go
   */
  goTo(location: CodeLocation): void {
    this.opensOnDescription = false;
    const record = location.record;
    if (record !== undefined) {
      // The records come with the code index: the move waits for it.
      this.whenIndexed(() => {
        const node = this.state.nodes.nodes.findIndex((each) => CodeNodes.key(each) === record);
        if (node < 0) return;
        this.jump(false, () => this.openSearchHit({ kind: "node", index: node }, undefined));
      });
      return;
    }
    const place = this.model.indices(location);
    if (place.line !== undefined) {
      this.follow({ kind: "line", index: place.line });
    } else if (place.function !== undefined) {
      const fn = place.function;
      if (location.address !== undefined && this.model.isPending(fn)) {
        this.whenRead(new Set([fn]), false, undefined, () => this.goTo(location));
        return;
      }
      this.follow({ kind: "function", index: fn });
    }
  }

  /**
   * Flashes the place the reader just arrived at, in whichever of the listing and the C is
   * showing: in the C `cMark` when there is one, else the call made at the selected instruction,
   * else the function's name in its signature; in the listing the selected row.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.flashArrival
   */
  private flashArrival(cMark?: CRange): void {
    this.lastFlash = undefined;
    if (this.showsC) {
      const shown = this.cText();
      if (shown.kind !== "code") return;
      let range = cMark;
      const address = this.state.selectedLine?.instruction.address;
      const site =
        address === undefined
          ? undefined
          : this.selectedFunction?.cSites.find((each) => each.address.equals(address));
      if (range === undefined && site !== undefined) {
        range = { start: site.start + (shown.shift ?? 0), length: site.length };
      }
      if (range === undefined) {
        const index = this.state.function;
        const own = shown.tokens.find(
          (token) => token.link?.kind === "function" && token.link.index === index
        );
        if (own !== undefined) range = { start: own.start, length: own.length };
      }
      if (
        range === undefined ||
        range.length <= 0 ||
        range.start + range.length > shown.text.length
      ) {
        return;
      }
      this.lastFlash = { kind: "c", range, serial: ++this.flashes };
    } else {
      const row = this.state.selectedRow;
      if (row === undefined || row >= this.state.lines.length) return;
      this.lastFlash = { kind: "row", row, serial: ++this.flashes };
    }
    this.changed();
  }

  /** A function not read yet is flashed once its C is in, if the reader is still there. */
  private flashArrivalWhenRead(index: number): void {
    if (!this.model.isPending(index)) {
      this.flashArrival();
      return;
    }
    this.whenRead(new Set([index]), true, undefined, () => {
      if (this.state.function === index && this.state.node === undefined) this.flashArrival();
    });
  }

  // MARK: - Where the reader was

  /**
   * Puts the reader back where it was: at `location` when this artifact still has it, otherwise
   * at the indices — what a workspace written before places were kept by address holds.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.restore
   */
  restore(
    location: CodeLocation | undefined,
    fn: number | undefined,
    instruction: number | undefined,
    showsC: boolean
  ): void {
    let index = fn;
    let line = instruction;
    if (location !== undefined && !CodeLocation.isEmpty(location)) {
      const found = this.model.indices(location);
      if (found.function !== undefined || found.line !== undefined) {
        index = found.function;
        line = found.line;
      }
      // The instruction comes with its function's code, when that does.
      const held = found.function;
      if (
        location.address !== undefined &&
        held !== undefined &&
        found.line === undefined &&
        this.model.isPending(held)
      ) {
        this.whenRead(new Set([held]), false, undefined, () => {
          if (this.state.function !== held) return;
          const read = this.model.indices(location).line;
          if (read !== undefined) this.select(read);
        });
      }
    }
    if (index !== undefined) this.selectFunction(index, false);
    if (line !== undefined && this.model.lines[line] !== undefined) this.select(line);
    this.showsC = showsC;
    this.resetHistory();
    if (location?.record !== undefined) this.goTo(location);
    this.changed();
  }

  /**
   * Where each function was left in the code, by the function's entry.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.topLinePositions
   */
  get topLinePositions(): Record<string, number> {
    const lines = { ...this.topLines };
    const index = this.state.function;
    const fn = index === undefined ? undefined : this.model.functions[index];
    const line = this.showsC ? this.readTopLine?.() : undefined;
    if (
      index !== undefined &&
      fn !== undefined &&
      !this.model.isPending(index) &&
      line !== undefined
    ) {
      lines[fn.entry.description] = line;
    }
    return lines;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.restoreTopLines */
  restoreTopLines(lines: Readonly<Record<string, number>>): void {
    this.topLines = { ...lines };
    // The comparison on screen is read from the line restored; the C reads its own through
    // `topLineOfShownFunction`.
    const line = this.selectedFunction && lines[this.selectedFunction.entry.description];
    if (this.showsC && line !== undefined && this.showsRevisionDiff) {
      this.diffView.scrollToNewLine(line);
    }
    this.changed();
  }

  /** The line the C of the function on screen was left at, to scroll to; undefined for its top. */
  get topLineOfShownFunction(): number | undefined {
    const fn = this.selectedFunction;
    return fn === undefined ? undefined : this.topLines[fn.entry.description];
  }

  /**
   * The function being left keeps the line it was read at; the one arrived at is read from its
   * own.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.keepTopLine
   */
  private keepTopLine(previous: number | undefined, next: number): void {
    if (previous === undefined || previous === next || this.model.isPending(previous)) return;
    const fn = this.model.functions[previous];
    const line = this.showsC ? this.readTopLine?.() : undefined;
    if (fn !== undefined && line !== undefined) this.topLines[fn.entry.description] = line;
  }

  /**
   * The screen's record for the workspace: the place by address and by index, ASM or C, the line
   * each function was left at, and what the pane does not draw yet as it came.
   *
   * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.captureCodeScreenState
   */
  record(): Omit<CodeScreenState, "manifest"> {
    const location = this.selectedLocation;
    return {
      ...this.kept,
      selectedFunction: this.state.function,
      selectedInstruction: this.state.line,
      place:
        location === undefined
          ? undefined
          : {
              function: location.function?.description,
              instruction: location.address?.description,
            },
      showsC: this.showsC,
      topLines: this.topLinePositions,
      search: this.searchRecord(),
    };
  }

  /**
   * Puts the screen's record back: the line each function was left at, then the place — the
   * screen's own when it was opened at one (`opensAt`), a record's being a place the workspace's
   * cannot hold — the call tree's open places the pane before this one had, and the Search tab.
   *
   * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#presentCodeScreen
   */
  present(
    record: Omit<CodeScreenState, "manifest">,
    openCalls: readonly (readonly CodeAddress[])[] = [],
    opensAt?: CodeLocation
  ): void {
    if (record.topLines !== undefined) this.restoreTopLines(record.topLines);
    const place = record.place;
    const location: CodeLocation | undefined =
      opensAt !== undefined
        ? opensAt
        : place === undefined
          ? undefined
          : {
              function:
                place.function === undefined ? undefined : CodeAddress.fromHex(place.function),
              address:
                place.instruction === undefined
                  ? undefined
                  : CodeAddress.fromHex(place.instruction),
            };
    this.restore(location, record.selectedFunction, record.selectedInstruction, record.showsC);
    this.openCallPlaces(openCalls);
    if (record.search !== undefined) this.restoreSearchTab(record.search);
  }

  /**
   * The places open in the call tree, for the pane drawn after this one.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.openCallEntries
   */
  get openCallEntries(): CodeAddress[][] {
    return this.state.openCallEntries;
  }

  /**
   * Opens what the pane before this one had open: a new revision draws the pane again, and the
   * tree must not close under the reader each time.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.openCallPlaces
   */
  openCallPlaces(places: readonly (readonly CodeAddress[])[]): void {
    if (places.length === 0) return;
    this.state.openCallPlaces(places);
    this.changed();
  }

  // MARK: - Code read as it is shown

  /**
   * Whether the listing has no instruction at `address`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.holdsNoInstruction
   */
  holdsNoInstruction(address: CodeAddress): boolean {
    return this.model.lineAt(address) === undefined;
  }

  /**
   * Whether the function `address` lies in has still not been read.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.isWaitingForCode
   */
  isWaitingForCode(address: CodeAddress): boolean {
    return this.model.pendingFunction(address) !== undefined;
  }

  /**
   * Resolves once the function holding `location` has its code, or its read has failed — or a new
   * reading has taken the pane first: for a caller that says what stands at the place.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.readCode
   */
  async readCode(location: CodeLocation): Promise<void> {
    const fn = this.model.indices(location).function;
    if (fn === undefined || !this.model.isPending(fn) || this.seams.loadFunctions === undefined) {
      return;
    }
    await new Promise<void>((done) => {
      void this.whenRead(new Set([fn]), false, done, done);
    });
  }

  /**
   * Reads the function on screen when its code is not here yet. One whose read failed is asked
   * for again when the reader comes back to it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.readSelectedFunction
   */
  private readSelectedFunction(): void {
    const index = this.state.function;
    if (index === undefined || !this.model.isPending(index)) return;
    if (this.lastFunctionAsked !== index) {
      this.lastFunctionAsked = index;
      this.functionsNotRead.delete(index);
    }
    if (this.functionsBeingRead.has(index) || this.functionsNotRead.has(index)) return;
    this.whenRead(new Set([index]), false, undefined, () => {});
  }

  /**
   * Runs `then` once these functions' code is here, or every function's for undefined: at once
   * when it is, and not at all when it cannot be read — `otherwise` then. Resolves when the read
   * it began has been taken in.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.whenRead
   */
  whenRead(
    functions: ReadonlySet<number> | undefined,
    quietly: boolean,
    otherwise: (() => void) | undefined,
    then: () => void
  ): Promise<void> {
    const pending = this.model.pendingFunctions;
    const wanted = new Set([...(functions ?? pending)].filter((each) => pending.has(each)));
    if (wanted.size === 0) {
      then();
      return Promise.resolve();
    }
    this.waitingForFunctions.push({ wanted, then, otherwise });
    const load = this.seams.loadFunctions;
    if (load === undefined) return Promise.resolve();
    const toRead = new Set([...wanted].filter((each) => !this.functionsBeingRead.has(each)));
    if (toRead.size === 0) return Promise.resolve();
    for (const each of toRead) this.functionsBeingRead.add(each);
    const entries =
      functions === undefined && toRead.size === pending.size
        ? undefined
        : new Set(
            [...toRead].flatMap((each) => {
              const entry = this.model.functions[each]?.entry.value;
              return entry === undefined ? [] : [entry];
            })
          );
    const generation = this.readingGeneration;
    const work = this.beginWork(
      entries === undefined ? L("Reading all functions…") : L("Reading the function…")
    );
    this.changed();
    return load(entries)
      .catch(() => undefined)
      .then((read) => {
        this.endWork(work);
        // Read for the reading before: its functions are not this one's.
        if (this.disposed || this.readingGeneration !== generation) return;
        for (const each of toRead) this.functionsBeingRead.delete(each);
        if (read !== undefined) this.state.load(read);
        const stillPending = this.model.pendingFunctions;
        const missing = [...toRead].filter((each) => stillPending.has(each));
        for (const each of missing) this.functionsNotRead.add(each);
        // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.whenRead
        this.indexNotes();
        // `quietly` keeps upstream's beep for a function not on screen; a page has none to give.
        void quietly;
        const waiting = this.waitingForFunctions;
        const done = (waiter: { readonly wanted: ReadonlySet<number> }) =>
          [...waiter.wanted].every((each) => !this.functionsBeingRead.has(each));
        this.waitingForFunctions = waiting.filter((waiter) => !done(waiter));
        this.changed();
        for (const waiter of waiting) {
          if (!done(waiter)) continue;
          if ([...waiter.wanted].every((each) => !stillPending.has(each))) waiter.then();
          else waiter.otherwise?.();
        }
      });
  }

  /** Whether a read of functions' code is under way. */
  get isReading(): boolean {
    return this.functionsBeingRead.size > 0;
  }

  // MARK: - What is under way, and what went wrong, in the dump bar

  /** The works under way, the last begun in front; a read of a revision names it. */
  private works: {
    readonly id: number;
    readonly words: string;
    readonly revision?: number;
    fraction?: number;
  }[] = [];
  /**
   * The revisions whose code is coming from the server now, and how many reads wait on each.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionDownloads
   */
  private revisionDownloads = new Map<number, number>();
  private worksBegun = 0;
  /** Whether the work line is up: it comes a moment after the work, so a quick one never shows. */
  private workLineUp = false;
  private workReveal: ReturnType<typeof setTimeout> | undefined;
  /**
   * How long a work runs before the bar says so, in milliseconds.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.workShownAfter
   */
  workShownAfter = 300;

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.beginWork */
  private beginWork(words: string, revision?: number): number {
    this.worksBegun += 1;
    this.works.push(
      revision === undefined
        ? { id: this.worksBegun, words }
        : { id: this.worksBegun, words, revision }
    );
    this.updateWorkLine();
    return this.worksBegun;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.endWork */
  private endWork(id: number): void {
    this.works = this.works.filter((work) => work.id !== id);
    this.updateWorkLine();
  }

  /**
   * How far work `id` has got, 0…1: its bar shows it while it is the work in front.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setWorkFraction
   */
  private setWorkFraction(id: number, fraction: number): void {
    const work = this.works.find((each) => each.id === id);
    if (work === undefined) return;
    work.fraction = Math.min(Math.max(fraction, 0), 1);
    this.changed();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateWorkLine */
  private updateWorkLine(): void {
    if (this.works.length === 0) {
      if (this.workReveal !== undefined) clearTimeout(this.workReveal);
      this.workReveal = undefined;
      this.workLineUp = false;
      this.changed();
      return;
    }
    if (this.workLineUp || this.workReveal !== undefined) {
      this.changed();
      return;
    }
    if (this.workShownAfter <= 0) {
      this.workLineUp = true;
      this.changed();
      return;
    }
    this.workReveal = setTimeout(() => {
      this.workReveal = undefined;
      if (this.disposed || this.works.length === 0) return;
      this.workLineUp = true;
      this.changed();
    }, this.workShownAfter);
  }

  /**
   * What the dump bar says is under way — its words, and how far it has got when that is known —
   * while it says anything.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.shownWork
   */
  get shownWork(): { readonly words: string; readonly fraction?: number } | undefined {
    const work = this.works.at(-1);
    if (!this.workLineUp || work === undefined) return undefined;
    // A read of a revision whose code is coming from the server says so.
    const words =
      work.revision !== undefined && this.revisionDownloads.has(work.revision)
        ? L("Downloading revision r%1$@…", String(work.revision))
        : work.words;
    return work.fraction === undefined ? { words } : { words, fraction: work.fraction };
  }

  /**
   * The code of `revision` has started or finished coming from the server.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.noteRevisionDownload
   */
  noteRevisionDownload(revision: number, underWay: boolean): void {
    const count = (this.revisionDownloads.get(revision) ?? 0) + (underWay ? 1 : -1);
    if (count > 0) this.revisionDownloads.set(revision, count);
    else this.revisionDownloads.delete(revision);
    this.updateWorkLine();
  }

  /**
   * What the dump bar says went wrong, while no work has its place.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.shownProblem
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateProblemLine
   */
  get shownProblem(): string | undefined {
    return this.workLineUp
      ? undefined
      : (this.barProblems.get(this.openFunctionEntry) ?? this.analysisProblem ?? this.indexProblem);
  }

  /**
   * Why the analysis the app went to draw instead could not be read, until another is drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.analysisProblem
   */
  analysisProblem: string | undefined;

  /**
   * The analysis the app went to draw instead could not be read: the pane keeps the one it has,
   * and `problem` — undefined for a connection that failed, which the app shows elsewhere — stays
   * in the dump bar until another analysis is drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.recipeLoadFailed
   */
  recipeLoadFailed(problem?: string): void {
    this.analysisProblem = problem;
    this.changed();
  }

  // MARK: - The code index

  /**
   * How many functions' usages one request asks for: the bar moves between them.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.indexBatch
   */
  static readonly indexBatch = 64;
  private indexSourceGiven: CodeIndexSource | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.indexing */
  private indexing: { cancelled: boolean } | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.nextIndexSource */
  private nextIndexSource: CodeIndexSource | undefined;
  /**
   * The index taken in: its record, every usage, and the module's own names.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.indexed
   */
  private indexed:
    | {
        readonly record: CodeIndexRecord;
        readonly usages: CodeUsages;
        readonly names: CodeUsageNames;
      }
    | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.indexProblem */
  indexProblem: string | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.waitingForIndex */
  private waitingForIndex: (() => void)[] = [];
  /**
   * Functions' usages read before, by the objects' names: a new revision reads only what it
   * changed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.indexParts
   */
  private indexParts = new Map<string, CodeUsagePart>();

  /**
   * Where the pane reads its reading's code index; given, it is read.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.indexSource
   */
  get indexSource(): CodeIndexSource | undefined {
    return this.indexSourceGiven;
  }

  set indexSource(source: CodeIndexSource | undefined) {
    this.indexSourceGiven = source;
    this.startIndexing();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.isIndexing */
  get isIndexing(): boolean {
    return this.indexing !== undefined;
  }

  /**
   * Reads the index of the reading on screen; one being read for the reading before is let go.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.startIndexing
   */
  private startIndexing(): void {
    if (this.indexing !== undefined) this.indexing.cancelled = true;
    this.indexing = undefined;
    this.nextIndexSource = undefined;
    const source = this.indexSourceGiven;
    if (source === undefined) return;
    const generation = this.readingGeneration;
    const artifact = this.manifest.artifact.sha256;
    const module = this.manifest.module.sha256;
    const known = this.indexParts;
    const work = this.beginWork(L("Loading index…"));
    // A bar from the start, not a spinner: how much of the index is in.
    this.setWorkFraction(work, 0);
    this.indexProblem = undefined;
    const task = { cancelled: false };
    this.indexing = task;
    const read = async () => {
      const record = await source.record(artifact, module);
      const nodes = await source.nodes(record);
      const named = new Set(record.functions.map((fn) => fn.usages.hex));
      const parts = new Map([...known].filter(([name]) => named.has(name)));
      const missing = [
        ...new Map(record.functions.map((fn) => [fn.usages.hex, fn.usages])).values(),
      ].filter((name) => !parts.has(name.hex));
      const total = missing.length + 1;
      this.setWorkFraction(work, 1 / total);
      let done = 0;
      while (done < missing.length) {
        if (task.cancelled) throw new Error("cancelled");
        const batch = missing.slice(done, done + CodePaneController.indexBatch);
        for (const [name, part] of await source.parts(batch)) parts.set(name, part);
        done += batch.length;
        this.setWorkFraction(work, (done + 1) / total);
      }
      return { record, nodes, parts };
    };
    void read().then(
      ({ record, nodes, parts }) => {
        this.endWork(work);
        if (task.cancelled || this.disposed || this.readingGeneration !== generation) return;
        const usages = new CodeUsages();
        usages.addNodesPart(nodes.usages);
        for (const fn of record.functions) {
          const part = parts.get(fn.usages.hex);
          if (part !== undefined) usages.addPart(part, fn.entry);
        }
        this.indexing = undefined;
        this.nextIndexSource = undefined;
        this.indexParts = parts;
        this.takeIndex(record, nodes.nodes, usages);
      },
      (error: unknown) => {
        this.endWork(work);
        if (task.cancelled || this.disposed || this.readingGeneration !== generation) return;
        this.indexing = undefined;
        // The server came back while this reading was failing: the moves that wait go on
        // waiting.
        const next = this.nextIndexSource;
        if (next !== undefined) {
          this.indexSource = next;
          return;
        }
        // The words are the store's side's (`indexProblemWords`), said where the reason is known.
        this.indexProblem =
          error instanceof Error && error.message !== ""
            ? error.message
            : L("The code index could not be read: %1$@", String(error));
        if (this.usageName !== undefined) this.searchSummary = this.indexProblem;
        // A move that waited has nothing to go by: it is let go. Upstream beeps; a page has none.
        this.waitingForIndex = [];
        this.changed();
      }
    );
  }

  /**
   * Reads the index from `source` if it could not be read before: the analysis server is
   * connected now. One being read is left to finish, and is read again only if it fails; one
   * taken in stays.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.readIndexAgain
   */
  readIndexAgain(source: CodeIndexSource): void {
    if (this.indexing !== undefined) this.nextIndexSource = source;
    else if (this.indexProblem !== undefined) this.indexSource = source;
  }

  /**
   * Takes in an index: its nodes in the navigator, and the moves that waited for it made.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.takeIndex
   * @upstream-differs no group in the header: it comes with the groups (G141)
   */
  takeIndex(record: CodeIndexRecord, nodes: CodeNodes, usages: CodeUsages): void {
    const before = this.nodesBeforeRevision;
    this.nodesBeforeRevision = undefined;
    const wasOnNode = this.state.node !== undefined;
    // Back and Forward name a node by its number in the list it was chosen from: the new list may
    // number it otherwise.
    const numbered = this.state.nodes.nodes;
    this.state.setNodes(nodes);
    this.navigation.renumber((place) => {
      if (place.node === undefined) return place;
      const old = numbered[place.node];
      const found =
        old === undefined
          ? -1
          : nodes.nodes.findIndex((node) => CodeNodes.key(node) === CodeNodes.key(old));
      return { ...place, node: found < 0 ? undefined : found };
    });
    this.chosenHeading = undefined;
    this.indexed = { record, usages, names: CodeUsageNames.of(this.artifact, nodes) };
    if (before !== undefined) this.markNodeChanges(before);
    // A node's C is drawn again, or the function's when the index has no node of that name any
    // more: the ASM/C switch comes back with the function.
    if (wasOnNode) this.syncModeToSelection();
    this.changed();
    // Usages listed from the index before were numbered by it.
    const shown = this.shownUsages;
    if (this.usageName !== undefined && shown !== undefined) {
      this.listUsages(shown.subjects, shown.name);
    }
    const waiting = this.waitingForIndex;
    this.waitingForIndex = [];
    for (const move of waiting) move();
  }

  /**
   * Runs `move` once the index is here: at once when it is, when it is read, or never when it
   * cannot be — the problem line says why.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.whenIndexed
   * @upstream-differs no beep when the index could not be read: a page has no system beep, and
   * the dump bar already says why
   */
  whenIndexed(move: () => void): void {
    if (
      this.indexed !== undefined ||
      (this.indexing === undefined && this.indexSourceGiven === undefined)
    ) {
      move();
    } else if (this.indexing !== undefined) {
      this.waitingForIndex.push(move);
    }
  }

  /**
   * The index of every usage: the code index's, or none while it is not here.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.usageIndex
   */
  usageIndex(): CodeUsages {
    return this.indexed?.usages ?? new CodeUsages();
  }

  /**
   * The module's own names a node's C may mention: its functions, its named globals, its types and
   * its named constants.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.codeNames
   */
  codeNames(): CodeUsageNames {
    return this.indexed?.names ?? CodeUsageNames.of(this.artifact, this.state.nodes);
  }

  /**
   * The index made here, from the model's artifact and bytes, as the store makes it — for a test
   * with no store.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.indexNowForTests
   */
  indexNowForTests(given?: CodeNodes): void {
    const nodes = given ?? CodeNodes.withModuleBytes(this.artifact, this.model.moduleBytes);
    const names = CodeUsageNames.of(this.artifact, nodes);
    const usages = new CodeUsages();
    usages.addNodes(nodes, names);
    for (const fn of this.model.functions) {
      if (!CodeFunction.codeIsPending(fn)) usages.addFunction(fn);
    }
    this.takeIndex(
      {
        version: 0,
        artifact: this.manifest.artifact.sha256,
        registry: "none",
        functions: [],
        nodes: this.manifest.artifact.sha256,
      },
      nodes,
      usages
    );
  }

  // MARK: - The comparison with a revision

  /**
   * The C of the function against the same function in a revision, as the diff draws it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.diffView
   */
  readonly diffView = new CodeDiffView();
  /**
   * The code of the revision compared with: what the diff compares the code against, undefined
   * while there is none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionBaseline
   */
  private revisionBaseline: CodeArtifact | undefined;
  /**
   * The function `revisionBaseline` holds the code of, when it was read for one; undefined when
   * it holds them all.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.baselineReadFor
   */
  private baselineReadFor: bigint | undefined;
  /**
   * What the diff on screen was drawn from, so a redraw is made only when the function or the
   * revision changed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawnDiff
   */
  private drawnDiff: { readonly function: number; readonly revision: number } | undefined;
  /**
   * The function whose diff the view holds. Kept when `drawnDiff` is dropped for another
   * comparison: the same function redrawn keeps the reader's place, another function's is read
   * from the line that function was left at.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.diffFunction
   */
  private diffFunction: number | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionCount */
  private revisionCount = 0;
  /**
   * The revision's model, for the tokens and explanations of removed lines.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.diffBaselineModel
   */
  diffBaselineModel: CodeModel | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.diffBaselineIndex */
  private diffBaselineIndex: number | undefined;
  /**
   * Whether the two revisions' C differs for the function on screen: the diff is shown only when
   * it does.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionHasChanges
   */
  revisionHasChanges = false;
  /**
   * The C against a revision, while one is compared against, the C side is the one on screen and
   * the two revisions' C differs there: a function the revision did not change is shown as the
   * code, not as a diff of nothing.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showsRevisionDiff
   */
  showsRevisionDiff = false;
  /**
   * What the picker offers; empty until the app has read the module's history.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionChoices
   */
  private revisionChoices: RevisionChoice[] = [];
  /**
   * The functions the revision on screen changed; undefined when nobody knows.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.changedByCurrentRevision
   */
  private changedByCurrentRevision: ReadonlySet<bigint> | undefined;
  /**
   * Whether the module has a history at all, so the bar holds its place while nothing in it is
   * comparable yet.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.hasRevisionHistory
   */
  private hasRevisionHistory = false;
  /**
   * The revision the diff compares against; undefined for none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.comparisonRevision
   */
  comparisonRevision: number | undefined;
  /**
   * What each function was left compared with: what the reader picked in the bar for it. A
   * function not listed here is not compared. The panel's, and gone with the session: nothing
   * writes it to a workspace.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.functionComparisons
   */
  private functionComparisons = new Map<bigint, FunctionComparison>();
  /**
   * The last pick in the bar each function is still waiting on the code of. A later pick for the
   * function replaces it, so what comes last from the store cannot overwrite what the reader chose
   * last.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.picksBeingRead
   */
  private picksBeingRead = new Map<bigint | undefined, number>();
  /**
   * What a read the reader asked for answered, for the function it was asked for. It stays until
   * they pick again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.barProblems
   */
  private barProblems = new Map<bigint | undefined, string>();
  /**
   * The function the last `onRevisionUnreadable` was about: the reader may have moved on since
   * asking.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.unreadableFunction
   */
  private unreadableFunction: bigint | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.readRevisions */
  private readRevisions = new Map<string, CodeArtifact>();
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.readOrder */
  private readOrder: string[] = [];
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.readsKept */
  private static readonly readsKept = 8;
  /**
   * The bar's metalabel: the revision on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.compareLabel
   */
  compareLabelText = "";
  /**
   * The app asks for a revision when the reader picks one — the artifact is loaded off the pane's
   * hands — and for none when Reset is pressed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onChooseRevision
   */
  onChooseRevision: ((revision: number | undefined) => void) | undefined;
  /**
   * The code of a revision the reader picked could not be read. The comparison stays as it was;
   * the app says why, with `showRevisionProblem`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onRevisionUnreadable
   */
  onRevisionUnreadable: ((revision: number) => void) | undefined;

  /**
   * Whether the pane has a revision to compare the code against.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.canShowRevisionDiff
   */
  get canShowRevisionDiff(): boolean {
    return this.revisionBaseline !== undefined;
  }

  /**
   * Whether the dump bar shows the comparison — the metalabel, the arrows, the picker and Reset:
   * only when the app found a history to offer.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.comparisonIsShown
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.layOutComparison
   */
  get comparisonIsShown(): boolean {
    return this.hasRevisionHistory;
  }

  /**
   * Where the diff shows a range of the current revision's C.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.diffRange
   */
  diffRange(range: CRange): CRange | undefined {
    const start = this.diffView.rangeOfC(range.start, 0, true);
    const end = this.diffView.rangeOfC(range.start + range.length, 0, true);
    if (start === undefined || end === undefined || end.start < start.start) return undefined;
    return { start: start.start, length: end.start - start.start };
  }

  /**
   * The function on screen, by the entry that outlives a revision.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.openFunctionEntry
   */
  get openFunctionEntry(): bigint | undefined {
    const index = this.state.function;
    return index === undefined ? undefined : this.model.functions[index]?.entry.value;
  }

  /**
   * The revision the bar shows as compared with: the description's while it is on screen, the
   * function's otherwise.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.barRevision
   */
  get barRevision(): number | undefined {
    return this.showsDescription ? this.descriptionBaseline?.revision : this.comparisonRevision;
  }

  /**
   * What the dump bar's picker offers and which revision is on screen: the app reads the module's
   * history and says so here. With nothing to offer the whole comparison stays out of the bar.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setRevisionChoices
   */
  setRevisionChoices(
    choices: readonly RevisionChoice[],
    current: number | undefined,
    options: {
      readonly knowsRevisions?: boolean;
      readonly currentChanged?: ReadonlySet<bigint> | undefined;
      readonly currentChangedDescription?: boolean | undefined;
    } = {}
  ): void {
    this.revisionChoices = [...choices];
    this.changedByCurrentRevision = options.currentChanged;
    this.descriptionChangedByCurrentRevision = options.currentChangedDescription;
    this.hasRevisionHistory = options.knowsRevisions === true || choices.length > 0;
    this.compareLabelText =
      current === undefined ? L("This revision") : L("This revision (r%1$@)", String(current));
    // A comparison put up before the list arrived keeps its place in the bar.
    this.keepComparisonChoice();
    this.changed();
  }

  /**
   * The revision the diff compares against, its code loaded by the app; undefined clears the
   * comparison. `pinned` is the reader's pick in the bar, which that function keeps until another
   * pick or Reset. `fn` is the function it was picked for, when the code took long enough to read
   * that the reader may have moved on; the open one when undefined. `readFor`: the one function
   * `artifact` holds the code of, when it was read for that function alone.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setComparisonRevision
   */
  setComparisonRevision(
    revision: number | undefined,
    artifact: CodeArtifact | undefined,
    pinned = false,
    fn?: bigint,
    readFor?: bigint
  ): void {
    const entry = fn ?? this.openFunctionEntry;
    if (pinned) {
      const pick = this.picksBeingRead.get(entry);
      if (pick !== undefined) {
        this.picksBeingRead.delete(entry);
        this.endWork(pick);
      }
    }
    if (pinned && entry !== undefined) {
      this.functionComparisons.set(
        entry,
        revision !== undefined && artifact !== undefined
          ? { kind: "against", baseline: { revision, artifact, readFor } }
          : { kind: "noComparison" }
      );
      if (entry !== this.openFunctionEntry) return;
    }
    this.comparisonRevision = artifact === undefined ? undefined : revision;
    this.revisionBaseline = artifact;
    this.baselineReadFor = artifact === undefined ? undefined : readFor;
    this.revisionCount += 1;
    this.drawnDiff = undefined;
    this.keepComparisonChoice();
    this.refreshDiffVisibility();
    this.changed();
  }

  /**
   * The reader's pick in the bar, for the function on screen, whose code has to be read first, by
   * `read`, for that function alone. It may take long: the reader may move on to another
   * function, which keeps the pick, or pick again, which replaces it. A read this pane still holds
   * is not made again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.compareWithPickedRevision
   */
  // help: panel.code.diff
  async compareWithPickedRevision(
    revision: number,
    read: () => Promise<CodeArtifact | undefined>
  ): Promise<void> {
    const fn = this.openFunctionEntry;
    this.barProblems.delete(fn);
    if (fn !== undefined) {
      const held = this.readRevisions.get(revisionReadKey(revision, fn));
      if (held !== undefined) {
        this.setComparisonRevision(revision, held, true, fn, fn);
        return;
      }
    }
    const replaced = this.picksBeingRead.get(fn);
    if (replaced !== undefined) this.endWork(replaced);
    const pick = this.beginRevisionWork(revision);
    this.picksBeingRead.set(fn, pick);
    this.changed();
    const generation = this.readingGeneration;
    let artifact: CodeArtifact | undefined;
    try {
      artifact = await read();
    } catch {
      artifact = undefined;
    }
    if (
      this.disposed ||
      this.readingGeneration !== generation ||
      this.picksBeingRead.get(fn) !== pick
    ) {
      return;
    }
    this.picksBeingRead.delete(fn);
    this.endWork(pick);
    if (artifact !== undefined) {
      if (fn !== undefined) this.keepRead(artifact, revision, fn);
      this.setComparisonRevision(revision, artifact, true, fn, fn);
    } else {
      this.unreadableFunction = fn;
      this.onRevisionUnreadable?.(revision);
      this.changed();
    }
  }

  /**
   * Says in the dump bar, until the reader picks again, why the revision `onRevisionUnreadable`
   * just reported did not come.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showRevisionProblem
   */
  showRevisionProblem(words: string): void {
    this.barProblems.set(this.unreadableFunction, words);
    this.changed();
  }

  /**
   * Names a long read in the dump bar for as long as `body` takes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.whileWorking
   */
  async whileWorking<T>(words: string, body: () => Promise<T>): Promise<T> {
    const work = this.beginWork(words);
    try {
      return await body();
    } finally {
      this.endWork(work);
    }
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.beginRevisionWork */
  private beginRevisionWork(revision: number): number {
    return this.beginWork(L("Reading revision r%1$@…", String(revision)), revision);
  }

  /**
   * Keeps the reads made last. Each holds one function's code and the tables of its revision, so
   * they are not all held.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.keepRead
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.RevisionRead
   */
  private keepRead(read: CodeArtifact, revision: number, fn: bigint): void {
    const key = revisionReadKey(revision, fn);
    this.readRevisions.set(key, read);
    this.readOrder = this.readOrder.filter((each) => each !== key);
    this.readOrder.push(key);
    while (this.readOrder.length > CodePaneController.readsKept) {
      const oldest = this.readOrder.shift();
      if (oldest !== undefined) this.readRevisions.delete(oldest);
    }
  }

  /**
   * A comparison the picker does not list — one compared with before the store's list came, or
   * one the list leaves out — is named in the picker as `rN`: the bar has to say what the code is
   * compared with.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.keepComparisonChoice
   */
  private keepComparisonChoice(): boolean {
    const revision = this.comparisonRevision;
    if (revision === undefined || this.revisionChoices.some((each) => each.revision === revision)) {
      return false;
    }
    this.revisionChoices.unshift({ revision, title: `r${revision}`, hasCode: true });
    this.hasRevisionHistory = true;
    return true;
  }

  /**
   * The revisions worth comparing the open function with: those that changed its C, whose
   * comparison is not empty. The newest of them reads as the code on screen unless the revision on
   * screen changed it itself, so it is left out. A revision nobody knows about stays, and so does
   * the one compared with now: the bar has to say what the diff is against.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.offeredRevisionChoices
   */
  private offeredRevisionChoices(): RevisionChoice[] {
    const entry = this.openFunctionEntry;
    if (entry === undefined) return this.revisionChoices;
    let newestReadsAsShown =
      this.changedByCurrentRevision === undefined
        ? false
        : !this.changedByCurrentRevision.has(entry);
    return this.revisionChoices.filter((choice) => {
      let offered = true;
      if (choice.changed !== undefined) {
        offered = choice.changed.has(entry) && !newestReadsAsShown;
        if (choice.changed.has(entry)) newestReadsAsShown = false;
      }
      return offered || choice.revision === this.comparisonRevision;
    });
  }

  /**
   * The revisions worth comparing the description with: those that changed it, as the code's are
   * those that changed the function. The newest of them reads as the description on screen unless
   * the revision on screen changed it itself.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.offeredDescriptionChoices
   */
  private offeredDescriptionChoices(): RevisionChoice[] {
    let newestReadsAsShown =
      this.descriptionChangedByCurrentRevision === undefined
        ? false
        : !this.descriptionChangedByCurrentRevision;
    return this.revisionChoices.filter((choice) => {
      let offered = true;
      if (choice.changedDescription !== undefined) {
        offered = choice.changedDescription && !newestReadsAsShown;
        if (choice.changedDescription) newestReadsAsShown = false;
      }
      return offered || choice.revision === this.descriptionBaseline?.revision;
    });
  }

  /**
   * What the picker offers, "No comparison" first; a revision the store has no code for is listed
   * greyed. The line shows the revision compared with, or "No comparison" in the bar's grey.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.rebuildRevisionMenu
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.selectRevisionItem
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.noComparisonTag
   * @upstream-differs a value the bar draws, where upstream's builds the pop-up's menu
   */
  get revisionMenu(): {
    readonly choices: readonly RevisionMenuChoice[];
    readonly chosen: number;
    readonly isEnabled: boolean;
  } {
    const offered = this.showsDescription
      ? this.offeredDescriptionChoices()
      : this.offeredRevisionChoices();
    const choices: RevisionMenuChoice[] = [
      { title: L("No comparison"), tag: NO_COMPARISON, isEnabled: true, startsGroup: false },
      ...offered.map((choice, index) => ({
        title: choice.title,
        tag: choice.revision,
        isEnabled: this.showsDescription || choice.hasCode,
        startsGroup: index === 0,
      })),
    ];
    return { choices, chosen: this.barRevision ?? NO_COMPARISON, isEnabled: choices.length > 1 };
  }

  /**
   * For a test: what the picker offers, by title.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionChoiceTitles
   */
  get revisionChoiceTitles(): string[] {
    return this.revisionMenu.choices.map((choice) => choice.title);
  }

  /**
   * The title the picker shows as chosen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.selectedRevisionTitle
   */
  get selectedRevisionTitle(): string | undefined {
    const menu = this.revisionMenu;
    return (menu.choices.find((choice) => choice.tag === menu.chosen) ?? menu.choices[0])?.title;
  }

  /**
   * Reset stays beside the picker always, enabled while there is something to reset: a control
   * that comes and goes moves the picker under the pointer.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateResetButton
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.comparisonResetIsEnabled
   */
  get comparisonResetIsEnabled(): boolean {
    return this.barRevision !== undefined;
  }

  /**
   * Picks a revision in the bar as the reader would; `NO_COMPARISON` is "No comparison".
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.chooseRevisionMenuTag
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.chooseRevision
   */
  // help: panel.code.diff
  chooseRevisionMenuTag(tag: number): void {
    if (this.showsDescription) {
      this.chooseDescriptionRevision(tag < 0 ? undefined : tag);
      return;
    }
    // Reset is a choice too.
    const entry = this.openFunctionEntry;
    if (tag < 0 && entry !== undefined) {
      this.functionComparisons.set(entry, { kind: "noComparison" });
    }
    this.onChooseRevision?.(tag < 0 ? undefined : tag);
  }

  /**
   * Reset in the bar: no comparison for what is on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.resetComparison
   */
  // help: panel.code.diff
  resetComparison(): void {
    if (this.showsDescription) {
      this.chooseDescriptionRevision(undefined);
      return;
    }
    this.onChooseRevision?.(undefined);
  }

  /**
   * The comparison each function was left with, for the pane drawn next.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.keptComparisons
   */
  get keptComparisons(): ReadonlyMap<bigint, FunctionComparison> {
    return this.functionComparisons;
  }

  /**
   * Takes the comparisons of the pane before this one. `marks` are the marks that pane carried: a
   * function wearing a mark it did not is new against a revision that came since, and that mark is
   * what opening it shows.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.restoreComparisons
   */
  restoreComparisons(
    kept: ReadonlyMap<bigint, FunctionComparison>,
    marks: readonly NewMark[] = []
  ): void {
    const carried = new Set(marks.map((mark) => mark.entry.value));
    const marked = new Set<bigint>();
    for (const index of this.unopenedChanges.keys()) {
      const fn = this.model.functions[index];
      if (fn !== undefined) marked.add(fn.entry.value);
    }
    for (const [entry, comparison] of kept) {
      if (!marked.has(entry) || carried.has(entry)) this.functionComparisons.set(entry, comparison);
    }
    const index = this.state.function;
    if (index !== undefined) this.applyOpenComparison(index);
  }

  /**
   * A function that loses its mark having been open keeps what the mark compared it with, unless
   * the reader has chosen for it since.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.keepComparison
   */
  private keepComparison(index: number, mark: NewMarkBaseline): void {
    const fn = this.model.functions[index];
    if (mark.revision === undefined || fn === undefined) return;
    const entry = fn.entry.value;
    if (!this.functionComparisons.has(entry)) {
      this.functionComparisons.set(entry, { kind: "against", baseline: mark });
    }
  }

  /**
   * The comparison an open function stands for: what it was left with, or the revision its New
   * mark was made against, or none. A function the earlier revision did not have reads as all
   * added, as the diff of a function it lacks is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.applyOpenComparison
   */
  private applyOpenComparison(index: number): void {
    const fn = this.model.functions[index];
    if (fn === undefined) return;
    const entry = fn.entry.value;
    const kept = this.functionComparisons.get(entry);
    const wanted =
      kept === undefined
        ? this.unopenedChanges.get(index)
        : kept.kind === "against"
          ? kept.baseline
          : undefined;
    const revision = wanted?.revision;
    if (wanted === undefined || revision === undefined) {
      if (this.comparisonRevision !== undefined) this.setComparisonRevision(undefined, undefined);
      return;
    }
    // The same revision still has to be read again for another function.
    if (
      this.comparisonRevision === revision &&
      (this.baselineReadFor === undefined || this.baselineReadFor === entry)
    ) {
      return;
    }
    const read =
      wanted.artifact === undefined
        ? this.readRevisions.get(revisionReadKey(revision, entry))
        : undefined;
    const held = wanted.artifact ?? read;
    if (held === undefined) {
      // The code of that revision is read now, the first time something needs it. Until it comes
      // the function reads as it is: another function's comparison would be with the wrong
      // revision.
      if (this.comparisonRevision !== undefined) this.setComparisonRevision(undefined, undefined);
      this.readRevision(revision, entry);
      return;
    }
    // Told apart only now that the code is here: a record made against another copy of that
    // revision. Nothing changed, so a mark would be about the bookkeeping and not about the
    // function.
    if (
      kept === undefined &&
      wanted.artifact === undefined &&
      CodePaneController.holdsTheSame(fn, held, this.artifact)
    ) {
      this.takeMark(index);
      return;
    }
    this.setComparisonRevision(
      revision,
      held,
      false,
      undefined,
      wanted.artifact === undefined ? entry : wanted.readFor
    );
  }

  /**
   * Reads a revision's code from the store for one function, for the comparison a mark puts up;
   * undefined when the store has none. It may hold the other functions without their code. The
   * app's half of the seam.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onReadRevision
   */
  onReadRevision:
    | ((revision: number, fn: CodeAddress) => Promise<CodeArtifact | undefined>)
    | undefined;
  /**
   * The reads of a revision for a function under way.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionsBeingRead
   */
  private revisionsBeingRead = new Set<string>();
  /**
   * How many reads of a revision the marks have made, for a test.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionReads
   */
  revisionReads = 0;

  /**
   * Names the read of a revision's code in the dump bar for as long as `body` takes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.whileReadingRevision
   */
  async whileReadingRevision<T>(revision: number, body: () => Promise<T>): Promise<T> {
    const work = this.beginRevisionWork(revision);
    try {
      return await body();
    } finally {
      this.endWork(work);
    }
  }

  /**
   * Reads a revision's code for the comparison of `fn`, and goes on with the function on screen
   * when it comes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.readRevision
   */
  private readRevision(revision: number, fn: bigint): void {
    const wanted = revisionReadKey(revision, fn);
    const read = this.onReadRevision;
    if (read === undefined || this.revisionsBeingRead.has(wanted)) return;
    this.revisionsBeingRead.add(wanted);
    this.revisionReads += 1;
    const generation = this.readingGeneration;
    this.revisionRead = (async () => {
      let artifact: CodeArtifact | undefined;
      try {
        artifact = await this.whileReadingRevision(revision, () =>
          read(revision, new CodeAddress(fn))
        );
      } catch {
        artifact = undefined;
      }
      if (this.disposed || this.readingGeneration !== generation) return;
      this.revisionsBeingRead.delete(wanted);
      if (artifact === undefined) return;
      this.keepRead(artifact, revision, fn);
      const index = this.state.function;
      if (index !== undefined) this.applyOpenComparison(index);
      this.changed();
    })();
  }

  /** The last read `readRevision` began, for a test to wait on. */
  revisionRead: Promise<void> | undefined;

  /**
   * Takes a mark that turned out to be about nothing: the reader is as far along as the code.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.takeMark
   */
  private takeMark(index: number): void {
    this.unopenedChanges.delete(index);
    const revision = this.manifest.reading?.rev;
    const fn = this.artifact.functions[index];
    if (revision !== undefined && fn !== undefined) {
      this.seen.set(fn.entry.description, {
        revision,
        fingerprint: CodePaneController.fingerprint(fn),
      });
      if (this.seenLoaded) this.onSeenChanged?.(this.seen);
    }
    this.marksChanged();
    this.applyOpenComparison(index);
    this.changed();
  }

  // MARK: - New marks

  /**
   * The functions a revision the panel received changed that the reader has not yet left: they
   * read bold, with a **New** badge, while they are open and until the reader moves to another
   * function. Each keeps the revision it was new against and that revision's code, so opening it
   * compares with the change the mark is about, not with whatever came after; a later revision adds
   * marks and never takes one, so changes the reader has not looked at yet do not go unnoticed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.unopenedChanges
   */
  private unopenedChanges = new Map<number, NewMarkBaseline>();
  /**
   * The nodes of the module's other code a revision changed or added and the reader has not yet
   * left, by kind and name.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.unopenedNodes
   */
  private unopenedNodes = new Set<string>();
  /**
   * Why each of those nodes is New: added, or changed, against which revision — what the plate
   * over a node says, since no comparison is drawn for a node.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.nodeNewMarks
   */
  private nodeNewMarks = new Map<string, NodeNewMark>();
  /**
   * The nodes the revision before listed, while the index of the one that replaced it is on its
   * way: it is compared with them when it comes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.nodesBeforeRevision
   */
  private nodesBeforeRevision: CodeNodes | undefined;
  /**
   * The revision `nodesBeforeRevision` is of, when the app named it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.nodesBeforeRevisionNumber
   */
  private nodesBeforeRevisionNumber: number | undefined;
  /**
   * For every function, the revision the reader last saw it at and the code it had then — kept
   * between launches, so a revision that arrived while the app was closed still puts the functions
   * it changed up as New.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.seen
   */
  private seen = new Map<string, SeenRecord>();
  /**
   * What the panel keeps between launches, through the app: the records as they change — a
   * function opened, a module first read, unchanged functions moved on with the revision on
   * screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onSeenChanged
   */
  onSeenChanged: ((records: ReadonlyMap<string, SeenRecord>) => void) | undefined;
  /**
   * Whether the records the last launch kept have been given to the pane. A note taken before that
   * is not written over the store: the pane's own opening is noted while the records are still on
   * their way, and saving then would erase the launch before it — the New marks with it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.seenLoaded
   */
  private seenLoaded = false;
  /**
   * Whether the reader has cleared the marks in this pane.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.marksWereCleared
   */
  private marksWereCleared = false;
  /**
   * The functions the records never had, and the revisions still to look for them in, newest
   * first.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.unrecorded
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.revisionsToSettle
   */
  private unrecorded: number[] = [];
  private revisionsToSettle: number[] = [];
  /**
   * The revision the description is new against: it reads otherwise than when the reader last
   * had it open. Taken when they leave it, as a function's mark is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionMark
   */
  private descriptionMark: number | undefined;
  /**
   * What the pane calls when its marks change — a revision's, a function left, marks carried in.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onNewMarksChanged
   */
  onNewMarksChanged: ((marks: readonly NewMark[]) => void) | undefined;

  /**
   * Takes the panel from `previous` — the artifact it showed before a new revision of the same
   * reading arrived. The functions that revision added, renamed, re-signed or decompiled
   * differently read bold, with a **New** badge, until the reader has opened one and moved off it;
   * the artifact itself is kept, because it is what the comparison shows the code against.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.markRevisionChange
   */
  markRevisionChange(previous: CodeArtifact, revision?: number): void {
    // An artifact shown from its index tells what changed, not what it was: that code is read
    // from the revision when it is asked for.
    const code = previous.functions.some((fn) => CodeFunction.codeIsPending(fn))
      ? undefined
      : previous;
    // The nodes on screen are still the revision before's: the new index is compared with them
    // when it comes.
    this.nodesBeforeRevision = this.state.nodes.nodes.length === 0 ? undefined : this.state.nodes;
    this.nodesBeforeRevisionNumber = revision;
    this.revisionBaseline = code;
    this.revisionCount += 1;
    this.drawnDiff = undefined;
    const before = new Map<bigint, CodeFunction>();
    for (const fn of previous.functions) {
      if (!before.has(fn.entry.value)) before.set(fn.entry.value, fn);
    }
    const changed: number[] = [];
    this.artifact.functions.forEach((fn, index) => {
      const old = before.get(fn.entry.value);
      if (
        old === undefined ||
        CodeFunction.readingFingerprint(old) !== CodeFunction.readingFingerprint(fn) ||
        CodePaneController.changedUnseen(old, fn, previous, this.artifact)
      ) {
        changed.push(index);
      }
    });
    // With the marks switched off a revision marks nothing; the pane drawn for it records
    // everything as seen (`restoreSeen`).
    for (const index of changed) {
      if (this.unopenedChanges.has(index) || !CodeRevisionSeen.tracksNewMarks()) continue;
      this.unopenedChanges.set(index, { revision, artifact: code });
      // New again: the comparison it was left with is about an older change.
      const fn = this.artifact.functions[index];
      if (fn !== undefined) this.functionComparisons.delete(fn.entry.value);
    }
    this.marksChanged();
    this.changed();
  }

  /**
   * The marks the reader has not taken yet, by the functions they name: what the app carries into
   * the pane drawn after the next revision, so a change the reader has not looked at is not lost
   * to the one after it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.newMarks
   */
  get newMarks(): NewMark[] {
    const marks: NewMark[] = [];
    for (const [index, baseline] of this.unopenedChanges) {
      const fn = this.model.functions[index];
      if (fn !== undefined) marks.push({ entry: fn.entry, baseline });
    }
    return marks;
  }

  /**
   * Takes the marks of the pane before this one. A function still here keeps the earliest
   * revision it is new against, whichever pane marked it: a change the reader has not looked at
   * since then is the change the mark is about, even when the revisions after it changed the
   * function again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.setNewMarks
   */
  setNewMarks(marks: readonly NewMark[]): void {
    // Switched off, a mark carried from before is not put up.
    if (!CodeRevisionSeen.tracksNewMarks()) return;
    const byEntry = new Map<bigint, number>();
    this.model.functions.forEach((fn, index) => {
      if (!byEntry.has(fn.entry.value)) byEntry.set(fn.entry.value, index);
    });
    for (const mark of marks) {
      const index = byEntry.get(mark.entry.value);
      const fn = index === undefined ? undefined : this.artifact.functions[index];
      if (index === undefined || fn === undefined) continue;
      // Changed and changed back: the revision the mark began at reads as the code does now, and
      // there is nothing to show against it.
      const baseline = mark.baseline.artifact;
      if (baseline !== undefined && CodePaneController.holdsTheSame(fn, baseline, this.artifact)) {
        continue;
      }
      const existing = this.unopenedChanges.get(index);
      if (existing !== undefined && existing.revision !== undefined) {
        const carried = mark.baseline.revision;
        if (carried === undefined || carried >= existing.revision) continue;
      }
      this.unopenedChanges.set(index, mark.baseline);
    }
    this.marksChanged();
    this.changed();
  }

  /**
   * The marks changed: the button that takes them follows, and the app is told.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.marksChanged
   * @upstream-differs the button and the badge are drawn from the state (`clearNewMarksIsEnabled`,
   * `descriptionIsNew`) when the pane is drawn again
   */
  private marksChanged(): void {
    this.onNewMarksChanged?.(this.newMarks);
  }

  /**
   * Whether the button that takes every New mark has something to take: a mark, or a comparison.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.clearNewMarksButton
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.marksChanged
   */
  get clearNewMarksIsEnabled(): boolean {
    return (
      this.unopenedChanges.size > 0 ||
      this.unopenedNodes.size > 0 ||
      this.descriptionMark !== undefined ||
      this.functionComparisons.size > 0 ||
      this.descriptionChoice !== undefined ||
      this.comparisonRevision !== undefined
    );
  }

  /**
   * Takes the New mark off every function, as leaving each of them would: what they changed counts
   * as read, so the next launch does not put it up again. Every comparison goes with the marks —
   * the functions' and the description's: what was new has been read, and the code reads as it
   * is. Whatever the revision picker holds stays comparable.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.clearNewMarks
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.clearNewMarksChosen
   */
  // help: panel.code.new-clear
  clearNewMarks(): void {
    if (!this.clearNewMarksIsEnabled) return;
    this.unopenedChanges.clear();
    this.unopenedNodes.clear();
    this.nodeNewMarks.clear();
    this.functionComparisons.clear();
    this.descriptionMark = undefined;
    this.descriptionChoice = undefined;
    this.applyDescriptionComparison();
    const revision = this.manifest.reading?.rev;
    if (revision !== undefined) {
      this.seen = this.allSeenRecords(revision);
      // The last launch's records may still be on their way: they must not put the marks up again
      // when they come.
      this.marksWereCleared = true;
      if (this.seenLoaded) this.onSeenChanged?.(this.seen);
    }
    const index = this.state.function;
    if (index !== undefined) this.applyOpenComparison(index);
    this.marksChanged();
    this.changed();
  }

  /**
   * Settings switched the New marks on or off. Off takes every mark in the pane as the bar's
   * button does — what they were about counts as read — and records every function and the
   * description as seen at the revision on screen, so nothing is left to put up when the marks
   * come back. On puts nothing up: the marks start from the next revision that changes something.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.newMarkTrackingChanged
   */
  newMarkTrackingChanged(): void {
    if (CodeRevisionSeen.tracksNewMarks()) return;
    this.unrecorded = [];
    this.revisionsToSettle = [];
    const revision = this.manifest.reading?.rev;
    if (this.unopenedChanges.size > 0 || this.descriptionMark !== undefined) {
      this.clearNewMarks();
    } else if (revision !== undefined) {
      this.seen = this.allSeenRecords(revision);
      this.marksWereCleared = true;
      if (this.seenLoaded) this.onSeenChanged?.(this.seen);
    }
    this.changed();
  }

  /**
   * The records as they stand, for a test.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.seenRecords
   */
  get seenRecords(): ReadonlyMap<string, SeenRecord> {
    return this.seen;
  }

  /**
   * Takes what the last launch left: every function that reads otherwise than it did when the
   * reader last saw it goes up as New against the revision it was seen at. The record says so
   * without the code of that revision, so the marks are up at once; the code is read when a
   * function is opened. A function still reading the same is that much further seen; one the
   * records never had is new against the newest kept revision that does not read as it does now,
   * and one that reads the same in all of them is not new at all — that does take the code, and is
   * finished through `nextRevisionToSettle`. A module the records know nothing of is seeded as seen
   * now — a first open has nothing to be new against.
   *
   * `baselines` is the code already in hand, `available` the revisions the store holds code for,
   * those included; the others cannot be compared, and their functions wait unseen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.restoreSeen
   */
  restoreSeen(
    records: ReadonlyMap<string, SeenRecord>,
    baselines: ReadonlyMap<number, CodeArtifact>,
    available?: ReadonlySet<number>
  ): void {
    const revision = this.manifest.reading?.rev;
    if (revision === undefined) return;
    this.seenLoaded = true;
    // Switched off, the pane is read as a first open: everything on screen counts as seen at this
    // revision, and is recorded so — the marks start again from here when they are switched back
    // on.
    if (records.size === 0 || this.marksWereCleared || !CodeRevisionSeen.tracksNewMarks()) {
      this.seen = this.allSeenRecords(revision);
      this.onSeenChanged?.(this.seen);
      this.changed();
      return;
    }
    this.seen = new Map(records);
    // The description is new as a function is: it reads otherwise than when the reader last had
    // it open. A record from before it was recorded at all has nothing to be new against.
    const description = this.descriptionFingerprint;
    const record = records.get(CodePaneController.descriptionSeenKey);
    if (
      record !== undefined &&
      record.fingerprint !== description &&
      record.revision !== revision &&
      description !== ""
    ) {
      this.descriptionMark = record.revision;
      if (this.showsDescription) this.applyDescriptionComparison();
      this.marksChanged();
    } else {
      this.seen.set(CodePaneController.descriptionSeenKey, { revision, fingerprint: description });
    }
    const holds = available ?? new Set(baselines.keys());
    const marks: NewMark[] = [];
    this.unrecorded = [];
    this.artifact.functions.forEach((fn, index) => {
      const key = fn.entry.description;
      const fingerprint = CodePaneController.fingerprint(fn);
      const kept = records.get(key);
      if (kept === undefined) {
        // Never opened: the review made it after the records began.
        this.unrecorded.push(index);
        return;
      }
      const baseline = baselines.get(kept.revision);
      if (kept.fingerprint === fingerprint) {
        this.seen.set(key, { revision, fingerprint });
      } else if (
        baseline !== undefined &&
        CodePaneController.holdsTheSame(fn, baseline, this.artifact)
      ) {
        // The record was made against another copy of that revision: the store's code for it is
        // the code on screen. Nothing changed, so a mark would be about the bookkeeping and not
        // about the function; the reader is as far along as the code.
        this.seen.set(key, { revision, fingerprint });
      } else if (holds.has(kept.revision)) {
        // The record stays where it is: the change is not seen until the reader opens the
        // function.
        marks.push({ entry: fn.entry, baseline: { revision: kept.revision, artifact: baseline } });
      }
    });
    if (marks.length > 0) this.setNewMarks(marks);
    this.restoreNodesSeen(records, revision);
    this.revisionsToSettle = [...holds].sort((a, b) => b - a);
    if (this.unrecorded.length === 0) this.revisionsToSettle = [];
    for (;;) {
      const next = this.nextRevisionToSettle;
      const baseline = next === undefined ? undefined : baselines.get(next);
      if (next === undefined || baseline === undefined) break;
      this.settle(next, baseline, false);
    }
    // The function on screen is not a reader's choice — the pane opens on one of its own — so
    // nothing is seen yet; a mark it carries still puts its comparison up, as opening it would.
    const index = this.state.function;
    if (index !== undefined) this.applyOpenComparison(index);
    this.onSeenChanged?.(this.seen);
    this.changed();
  }

  /**
   * The revision whose code the functions with no record are waiting for; undefined when none are.
   * The app reads it and hands it to `settleUnrecorded`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.nextRevisionToSettle
   */
  get nextRevisionToSettle(): number | undefined {
    return this.unrecorded.length === 0 ? undefined : this.revisionsToSettle[0];
  }

  /**
   * The one function that revision is read for, when only one has no record; undefined when it
   * takes the code of several.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.functionToSettle
   */
  get functionToSettle(): CodeAddress | undefined {
    const [only] = this.unrecorded;
    return this.unrecorded.length === 1 && only !== undefined
      ? this.artifact.functions[only]?.entry
      : undefined;
  }

  /**
   * Compares the functions with no record against `revision`, the newest not yet looked at: a
   * function that reads otherwise is new against it, with a record of what it read then, or the
   * next pane — the panel opened in a tab, the next launch — would look only at the revisions the
   * others' records name, which by then are this one. A function reading the same everywhere is
   * seen. Undefined is a revision the store could not give.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.settleUnrecorded
   */
  settleUnrecorded(revision: number, read: CodeArtifact | undefined): void {
    this.settle(revision, read, true);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.settleUnrecorded */
  private settle(revision: number, read: CodeArtifact | undefined, keeping: boolean): void {
    this.revisionsToSettle = this.revisionsToSettle.filter((each) => each !== revision);
    const readFor = this.functionToSettle?.value;
    const marks: NewMark[] = [];
    if (read !== undefined) {
      const old = new Map<bigint, CodeFunction>();
      for (const fn of read.functions) {
        if (!old.has(fn.entry.value)) old.set(fn.entry.value, fn);
      }
      this.unrecorded = this.unrecorded.filter((index) => {
        const fn = this.artifact.functions[index];
        if (fn === undefined) return true;
        const then = old.get(fn.entry.value);
        if (
          then !== undefined &&
          CodeFunction.readingFingerprint(then) === CodeFunction.readingFingerprint(fn)
        ) {
          return true;
        }
        marks.push({ entry: fn.entry, baseline: { revision, artifact: read, readFor } });
        this.seen.set(fn.entry.description, {
          revision,
          fingerprint: then === undefined ? "" : CodePaneController.fingerprint(then),
        });
        return false;
      });
    }
    const current = this.manifest.reading?.rev;
    if (this.revisionsToSettle.length === 0 && read !== undefined && current !== undefined) {
      for (const index of this.unrecorded) {
        const fn = this.artifact.functions[index];
        if (fn === undefined) continue;
        this.seen.set(fn.entry.description, {
          revision: current,
          fingerprint: CodePaneController.fingerprint(fn),
        });
      }
      this.unrecorded = [];
    }
    if (marks.length > 0) this.setNewMarks(marks);
    if (!keeping) return;
    const index = this.state.function;
    if (index !== undefined) this.applyOpenComparison(index);
    this.onSeenChanged?.(this.seen);
    this.changed();
  }

  /**
   * Whether `revision` holds `fn` as it reads now: the name, the signature and the C the New mark
   * is about, and nothing the C does not show changed either. A mark against such a revision
   * would have nothing to compare and nothing to explain. `now` is the artifact `fn` is of.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.holdsTheSame
   */
  static holdsTheSame(fn: CodeFunction, revision: CodeArtifact, now: CodeArtifact): boolean {
    const old = revision.functions.find((each) => each.entry.value === fn.entry.value);
    if (old === undefined) return false;
    return (
      CodeFunction.readingFingerprint(old) === CodeFunction.readingFingerprint(fn) &&
      !CodePaneController.changedUnseen(old, fn, revision, now)
    );
  }

  /**
   * Whether the function changed in a way its C does not show — a comment the decompiler does not
   * print, the registry link, a constant's meaning — so that it is New although it reads the same.
   * Only when both sides have their code at hand: an index entry says nothing of these.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.changedUnseen
   */
  private static changedUnseen(
    old: CodeFunction,
    now: CodeFunction,
    before: CodeArtifact,
    after: CodeArtifact
  ): boolean {
    if (CodeFunction.codeIsPending(old) || CodeFunction.codeIsPending(now)) return false;
    return NewMarkChange.between(old, now, {
      oldEquates: before.equates,
      newEquates: after.equates,
    }).some(NewMarkChange.marksNew);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.seenRecords */
  static seenRecords(artifact: CodeArtifact, revision: number): Map<string, SeenRecord> {
    const records = new Map<string, SeenRecord>();
    for (const fn of artifact.functions) {
      records.set(fn.entry.description, {
        revision,
        fingerprint: CodePaneController.fingerprint(fn),
      });
    }
    return records;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.fingerprint */
  static fingerprint(fn: CodeFunction): string {
    return CodeFunction.readingFingerprint(fn);
  }

  /**
   * Notes that the reader has the function in front of them now: the next launch must not put it
   * up as New for what they have just read.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.noteSeen
   */
  private noteSeen(index: number): void {
    const fn = this.artifact.functions[index];
    const revision = this.manifest.reading?.rev;
    if (fn === undefined || revision === undefined) return;
    const record: SeenRecord = { revision, fingerprint: CodePaneController.fingerprint(fn) };
    // Seen as it is already: nothing to keep.
    if (SeenRecord.same(this.seen.get(fn.entry.description), record)) return;
    this.seen.set(fn.entry.description, record);
    if (!this.seenLoaded) return;
    this.onSeenChanged?.(this.seen);
  }

  /**
   * Whether the function at `index` wears **New**: its row reads bold with the badge.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.tableView
   */
  functionIsNew(index: number): boolean {
    return this.unopenedChanges.has(index);
  }

  /**
   * Whether the node at `index` wears **New**: its row reads bold with the badge.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.nodeCell
   */
  nodeIsNew(index: number): boolean {
    const node = this.state.nodes.nodes[index];
    return node !== undefined && this.unopenedNodes.has(CodeNodes.key(node));
  }

  /**
   * Says why the function on screen wears New, in the plate over the code: every change the
   * comparison of the C cannot show (`NewMarkChange`) — a comment the decompiler does not print,
   * the registry link, a constant's meaning — or a function this revision added; and, the code
   * reading the same in both revisions, that the comparison has nothing to draw. A change the C
   * shows — a rename, a type in a declaration — is the comparison's: a function with only such
   * changes needs no plate. Undefined while there is no plate to put up.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateNewMarkBanner
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.newBannerIsShown
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.layOutBanner
   * @upstream-differs the words the plate shows, worked out as the pane is drawn, where upstream
   * fills its view whenever what it shows may have changed
   */
  // help: panel.code.new
  get newBanner(): NewMarkBannerWords | undefined {
    if (this.showsDescription) return undefined;
    const node = this.state.node;
    if (node !== undefined) return this.nodeNewBanner(node);
    const index = this.state.function;
    const fn = index === undefined ? undefined : this.model.functions[index];
    const mark = index === undefined ? undefined : this.unopenedChanges.get(index);
    if (index === undefined || fn === undefined || mark === undefined) return undefined;
    // Its code is on the way when neither has it: the plate comes with it.
    const read =
      mark.revision === undefined
        ? undefined
        : this.readRevisions.get(revisionReadKey(mark.revision, fn.entry.value));
    const baseline = mark.artifact ?? read;
    if (baseline === undefined) return undefined;
    // Said once the function's code is here.
    if (CodeFunction.codeIsPending(fn)) return undefined;
    // Worked out once for what it is worked out from, not on every draw: the pane asks for it
    // more than once a draw.
    const held = this.newBannerHeld;
    if (
      held !== undefined &&
      held.index === index &&
      held.fn === fn &&
      held.mark === mark &&
      held.baseline === baseline &&
      held.artifact === this.artifact &&
      held.generation === this.readingGeneration &&
      held.language === currentLanguage()
    ) {
      return held.words;
    }
    const words = this.functionNewBanner(fn, mark, baseline);
    this.newBannerHeld = {
      index,
      fn,
      mark,
      baseline,
      artifact: this.artifact,
      generation: this.readingGeneration,
      language: currentLanguage(),
      words,
    };
    return words;
  }

  /**
   * The plate's words last worked out for a function, and what they were worked out from.
   *
   * @web-only the plate is asked for as the pane is drawn, several times a draw
   */
  private newBannerHeld:
    | {
        readonly index: number;
        readonly fn: CodeFunction;
        readonly mark: NewMarkBaseline;
        readonly baseline: CodeArtifact;
        readonly artifact: CodeArtifact;
        readonly generation: number;
        readonly language: AppLanguage;
        readonly words: NewMarkBannerWords | undefined;
      }
    | undefined;

  /**
   * The plate over a function that wears New against `baseline`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateNewMarkBanner
   */
  private functionNewBanner(
    fn: CodeFunction,
    mark: NewMarkBaseline,
    baseline: CodeArtifact
  ): NewMarkBannerWords | undefined {
    const before = mark.revision === undefined ? undefined : `r${mark.revision}`;
    const old = baseline.functions.find((each) => each.entry.value === fn.entry.value);
    let bullets: string[] = [];
    if (old !== undefined) {
      // Only what the comparison cannot show: a rename or a changed declaration is in the C, and
      // the diff draws it.
      const changes = NewMarkChange.between(old, fn, {
        oldEquates: baseline.equates,
        newEquates: this.artifact.equates,
        oldTypes: baseline.types,
        newTypes: this.artifact.types,
      });
      bullets = changes.map(NewMarkChange.bullet);
      // With nothing to draw, the reader is told not to look for it.
      if (old.c === fn.c && old.c !== undefined && bullets.length > 0) {
        bullets.push(
          L("The code reads the same in both revisions, so the comparison has nothing to show.")
        );
      }
    } else if (before !== undefined) {
      bullets.push(L("The function is not in %1$@: this revision added it.", before));
    }
    if (bullets.length === 0) return undefined;
    return {
      title:
        mark.revision === undefined
          ? L("New against the revision before")
          : L("New against %1$@", `r${mark.revision}`),
      bullets,
    };
  }

  /**
   * The plate over a node that wears New: a node has no comparison, so the plate always says why
   * — the revision added it, or its C reads otherwise than it did.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateNodeNewMarkBanner
   */
  private nodeNewBanner(index: number): NewMarkBannerWords | undefined {
    const node = this.state.nodes.nodes[index];
    if (node === undefined) return undefined;
    const key = CodeNodes.key(node);
    if (!this.unopenedNodes.has(key)) return undefined;
    const mark = this.nodeNewMarks.get(key) ?? { added: false, revision: undefined };
    const before = mark.revision === undefined ? undefined : `r${mark.revision}`;
    let line: string;
    if (mark.added) {
      line =
        before === undefined
          ? L("The entry is not in the revision before: this revision added it.")
          : L("The entry is not in %1$@: this revision added it.", before);
    } else {
      line =
        before === undefined
          ? L(
              "Its C reads otherwise than in the revision before. A comparison is drawn for functions only."
            )
          : L(
              "Its C reads otherwise than in %1$@. A comparison is drawn for functions only.",
              before
            );
    }
    return {
      title:
        before === undefined
          ? L("New entry against the revision before")
          : L("New entry against %1$@", before),
      bullets: [line],
    };
  }

  /**
   * Whether the plate over the code is up: why the selected function wears New, when the
   * comparison cannot say it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.newBannerIsShown
   */
  get newBannerIsShown(): boolean {
    return this.newBanner !== undefined;
  }

  /**
   * The plate's words, for a test.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.newBannerTitle
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.newBannerBullets
   */
  get newBannerTitle(): string {
    return this.newBanner?.title ?? "";
  }

  get newBannerBullets(): readonly string[] {
    return this.newBanner?.bullets ?? [];
  }

  // MARK: - The description's New mark

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.descriptionSeenKey */
  static readonly descriptionSeenKey = "description";

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.descriptionFingerprint */
  private get descriptionFingerprint(): string {
    return this.manifest.reading?.description?.hex ?? "";
  }

  /**
   * Every function, the description and every node seen at `revision`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.allSeenRecords
   */
  private allSeenRecords(revision: number): Map<string, SeenRecord> {
    const records = CodePaneController.seenRecords(this.artifact, revision);
    records.set(CodePaneController.descriptionSeenKey, {
      revision,
      fingerprint: this.descriptionFingerprint,
    });
    for (const [key, record] of this.nodeSeenRecords(revision)) records.set(key, record);
    return records;
  }

  /**
   * The reader has the description in front of them: the next launch must not put it up as New
   * for what they have just read.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.noteDescriptionSeen
   */
  private noteDescriptionSeen(): void {
    const revision = this.manifest.reading?.rev;
    if (revision === undefined) return;
    this.seen.set(CodePaneController.descriptionSeenKey, {
      revision,
      fingerprint: this.descriptionFingerprint,
    });
    if (this.seenLoaded) this.onSeenChanged?.(this.seen);
  }

  /**
   * Leaving the description takes its mark; what the mark compared it with stays, unless the
   * reader has chosen since.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.leaveDescriptionMark
   */
  private leaveDescriptionMark(): void {
    const mark = this.descriptionMark;
    if (mark === undefined) return;
    if (this.descriptionChoice === undefined) {
      this.descriptionChoice = { kind: "against", revision: mark };
    }
    const before = this.descriptionBeforePick;
    if (before !== undefined && before.choice === undefined) {
      this.descriptionBeforePick = { ...before, choice: { kind: "against", revision: mark } };
    }
    this.descriptionMark = undefined;
    this.noteDescriptionSeen();
    this.marksChanged();
  }

  /**
   * Whether the description carries a New mark: the badge on the book's left.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.descriptionIsNew
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.descriptionBadgeIsShown
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.drawDescriptionBadge
   */
  get descriptionIsNew(): boolean {
    return this.descriptionMark !== undefined;
  }

  // MARK: - The nodes' New marks

  /**
   * What a node's record is kept under among the functions' records.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.nodeSeenKey
   */
  static nodeSeenKey(node: CodeNode): string {
    return `node:${CodeNodes.key(node)}`;
  }

  /**
   * A node's C as a digest, for its record.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.nodeFingerprint
   */
  static nodeFingerprint(node: CodeNode): string {
    return CodeArtifact.fingerprint(node.name, undefined, node.declaration ?? node.c);
  }

  /**
   * The layout the app writes a node's C in: raised when that changes, so a new build does not
   * mark every node New for its own rewriting.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.nodeFormat
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.nodeFormatKey
   */
  static readonly nodeFormat = "nodes-2";
  static readonly nodeFormatKey = "node:format";

  /**
   * Every node seen at `revision`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.nodeSeenRecords
   */
  private nodeSeenRecords(revision: number): Map<string, SeenRecord> {
    const records = new Map<string, SeenRecord>();
    if (this.state.nodes.nodes.length === 0) return records;
    records.set(CodePaneController.nodeFormatKey, {
      revision,
      fingerprint: CodePaneController.nodeFormat,
    });
    for (const node of this.state.nodes.nodes) {
      records.set(CodePaneController.nodeSeenKey(node), {
        revision,
        fingerprint: CodePaneController.nodeFingerprint(node),
      });
    }
    return records;
  }

  /**
   * The last launch's records, for the nodes: a node whose C reads otherwise is New, and so is one
   * the records never had while they hold others. Records with no node at all are from before the
   * tab listed nodes: that revision marks none, and they start from here.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.restoreNodesSeen
   */
  private restoreNodesSeen(records: ReadonlyMap<string, SeenRecord>, revision: number): void {
    // Records of another layout of the nodes' C are from before this build wrote them as it does:
    // they seed, and mark nothing.
    if (this.state.nodes.nodes.length === 0) return;
    const format = records.get(CodePaneController.nodeFormatKey);
    const knewNodes = format?.fingerprint === CodePaneController.nodeFormat;
    const lastSeen = format?.revision;
    this.seen.set(CodePaneController.nodeFormatKey, {
      revision,
      fingerprint: CodePaneController.nodeFormat,
    });
    const holdsNodes = [...records.keys()].some(
      (key) => key.startsWith("node:") && key !== CodePaneController.nodeFormatKey
    );
    const marked = new Set<string>();
    for (const node of this.state.nodes.nodes) {
      const key = CodePaneController.nodeSeenKey(node);
      const fingerprint = CodePaneController.nodeFingerprint(node);
      const record = records.get(key);
      if (record !== undefined) {
        if (record.fingerprint === fingerprint || !knewNodes) {
          this.seen.set(key, { revision, fingerprint });
        } else {
          marked.add(CodeNodes.key(node));
          this.nodeNewMarks.set(CodeNodes.key(node), { added: false, revision: record.revision });
        }
      } else if (knewNodes && holdsNodes) {
        // Added since: unseen until the reader leaves it.
        marked.add(CodeNodes.key(node));
        this.nodeNewMarks.set(CodeNodes.key(node), { added: true, revision: lastSeen });
      } else {
        this.seen.set(key, { revision, fingerprint });
      }
    }
    this.setUnopenedNodes(new Set([...this.unopenedNodes, ...marked]));
  }

  /**
   * A revision came while the panel was open: the nodes whose C it changed, and those it added,
   * are New — `before` is the index of the revision shown until then. One with no node at all
   * marks none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.markNodeChanges
   */
  markNodeChanges(before: CodeNodes): void {
    if (before.nodes.length === 0) return;
    const old = new Map<string, string>();
    for (const node of before.nodes) old.set(CodeNodes.key(node), node.c);
    const marked = this.state.nodes.nodes
      .filter((node) => old.get(CodeNodes.key(node)) !== node.c)
      .map((node) => CodeNodes.key(node));
    if (marked.length === 0) return;
    const known = new Set(before.nodes.map((node) => CodeNodes.key(node)));
    for (const key of marked) {
      this.nodeNewMarks.set(key, {
        added: !known.has(key),
        revision: this.nodesBeforeRevisionNumber,
      });
    }
    this.setUnopenedNodes(new Set([...this.unopenedNodes, ...marked]));
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.setUnopenedNodes */
  private setUnopenedNodes(marks: Set<string>): void {
    if (
      marks.size === this.unopenedNodes.size &&
      [...marks].every((each) => this.unopenedNodes.has(each))
    ) {
      return;
    }
    this.unopenedNodes = marks;
    this.marksChanged();
    // A mark that comes or goes under the node on screen puts its plate up or takes it down.
    this.changed();
  }

  /**
   * The node in front has been read: leaving it takes its mark, and the next launch is told so.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.noteNodeSeen
   */
  private noteNodeSeen(index: number): void {
    const node = this.state.nodes.nodes[index];
    const revision = this.manifest.reading?.rev;
    if (node === undefined || revision === undefined) return;
    const record: SeenRecord = { revision, fingerprint: CodePaneController.nodeFingerprint(node) };
    const key = CodePaneController.nodeSeenKey(node);
    if (SeenRecord.same(this.seen.get(key), record)) return;
    this.seen.set(key, record);
    if (this.seenLoaded) this.onSeenChanged?.(this.seen);
  }

  /**
   * Leaving a node: what it changed counts as read.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.leaveNode
   */
  private leaveNode(index: number): void {
    this.noteNodeSeen(index);
    const node = this.state.nodes.nodes[index];
    if (node === undefined) return;
    const key = CodeNodes.key(node);
    if (this.unopenedNodes.has(key)) {
      const rest = new Set(this.unopenedNodes);
      rest.delete(key);
      this.setUnopenedNodes(rest);
    }
  }

  /**
   * Sizes the C side to the comparison: the diff where the revisions differ, the code where they
   * do not, and the code whenever the side on screen is not the C.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.refreshDiffVisibility
   */
  private refreshDiffVisibility(): void {
    this.showsRevisionDiff = this.updateDiff();
  }

  /**
   * What the comparison would show if the function differed. A node on screen is never compared:
   * the comparison is a function's.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.wantsRevisionDiff
   */
  private get wantsRevisionDiff(): boolean {
    return (
      this.comparisonRevision !== undefined &&
      this.showsC &&
      !this.showsDescription &&
      this.state.node === undefined
    );
  }

  /**
   * The C of the function on screen against the same function in the revision the pane compares
   * with: what the revision took and what it brought, line by line, as an editor shows a change,
   * with each line's code drawn by the tokens of the revision it came from. Answers whether there
   * is a change to show at all — a function the two revisions hold the same is shown as the code,
   * not as a diff of nothing.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateDiff
   */
  // help: panel.code.diff
  private updateDiff(): boolean {
    // A node in front sets the comparison aside: the function's comes back where it was.
    if (this.state.node !== undefined) return false;
    if (!this.wantsRevisionDiff) {
      this.drawnDiff = undefined;
      this.diffFunction = undefined;
      this.revisionHasChanges = false;
      return false;
    }
    const baseline = this.revisionBaseline;
    if (baseline === undefined) {
      this.diffView.showMessage(L("No earlier revision of this reading is open to compare with."));
      this.drawnDiff = undefined;
      this.diffFunction = undefined;
      return false;
    }
    const index = this.state.function;
    if (index === undefined) {
      this.diffView.showMessage(L("The analysis holds no functions."));
      this.drawnDiff = undefined;
      this.diffFunction = undefined;
      return false;
    }
    const drawn = this.drawnDiff;
    if (drawn !== undefined && drawn.function === index && drawn.revision === this.revisionCount) {
      return this.revisionHasChanges;
    }
    // Drawn again when the function's code comes.
    if (this.model.isPending(index)) return false;
    const fn = this.model.functions[index];
    if (fn === undefined) return false;
    const old = baseline.functions.find((each) => each.entry.value === fn.entry.value)?.c;
    if (old === undefined && fn.c === undefined) {
      this.diffView.showMessage(L("No decompiled C for this function in either revision."));
      this.drawnDiff = { function: index, revision: this.revisionCount };
      this.diffFunction = index;
      this.revisionHasChanges = false;
      return false;
    }
    const baselineC = old ?? "";
    const currentC = fn.c ?? "";
    const diff = LineDiff.between(baselineC, currentC);
    this.revisionHasChanges = diff.added > 0 || diff.removed > 0;
    // Whether this is the function whose diff is already on screen. Its own redrawing keeps the
    // reader's place; another function's is read from the line it was left at, or — a short
    // function — from its last part, never scrolled past its end into an empty view.
    const stays = this.diffFunction === index;
    this.drawnDiff = { function: index, revision: this.revisionCount };
    this.diffFunction = index;
    if (!this.revisionHasChanges) return false;
    // Each side's tokens, by the line of its C they sit on.
    const baselineModel = new CodeModel(baseline, undefined);
    this.diffBaselineModel = baselineModel;
    const baselineIndex = baselineModel.functions.findIndex(
      (each) => each.entry.value === fn.entry.value
    );
    this.diffBaselineIndex = baselineIndex < 0 ? undefined : baselineIndex;
    const currentLines = diffLineStarts(currentC);
    const baselineLines = diffLineStarts(baselineC);
    const currentTokens = tokensByLine(cTokens(this.model, index), currentLines);
    const baselineTokens =
      this.diffBaselineIndex === undefined
        ? []
        : tokensByLine(cTokens(baselineModel, this.diffBaselineIndex), baselineLines);
    // Each side's comments, a block comment over several lines too, cut by line.
    const currentComments = commentsByLine(currentC, currentLines);
    const baselineComments = commentsByLine(baselineC, baselineLines);
    const lines: CodeDiffLine[] = diff.rows.map((row) =>
      row.kind === "removed"
        ? {
            row,
            tokens: baselineTokens[row.old - 1] ?? [],
            lineStart: baselineLines[row.old - 1] ?? 0,
            currentSide: false,
            comments: baselineComments[row.old - 1] ?? [],
          }
        : {
            row,
            tokens: currentTokens[row.new - 1] ?? [],
            lineStart: currentLines[row.new - 1] ?? 0,
            currentSide: true,
            comments: currentComments[row.new - 1] ?? [],
          }
    );
    this.diffView.show(diff, lines);
    this.diffView.explainable = [
      ...this.diffView.shownTokens
        .filter(
          (token) =>
            CodePaneController.explainedInC.has(token.token.kind) &&
            this.explanationOfDiff(token) !== undefined
        )
        .map((token) => token.range),
      ...this.explainableFieldsInDiff(baselineModel),
    ];
    // Another function's diff is read from the line it was left at; the same function's, drawn
    // again, stays where the reader was.
    if (!stays) this.diffView.scrollToNewLine(this.topLines[fn.entry.description] ?? 0);
    return true;
  }

  /**
   * What a click on a diff token names — by the word, since the two sides number their functions
   * and instructions for themselves.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.diffSymbol
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.DiffSymbol
   */
  private diffSymbol(token: CodeDiffToken): string | undefined {
    const text = this.diffView.shownText;
    const { start, length } = token.range;
    if (start + length > text.length) return undefined;
    switch (token.token.kind) {
      case "keyword":
      case "type":
      case "comment":
      case "mnemonic":
      case "address":
      case "bytes":
      case "note":
      case "personNote":
        return undefined;
      default:
        return `${token.token.kind}:${text.slice(start, start + length)}`;
    }
  }

  /**
   * What a name of the diff stands for, as the C's rules read it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.diffCodeSymbol
   */
  private diffCodeSymbol(token: CodeDiffToken): CodeSymbol | undefined {
    const text = this.diffView.shownText;
    const { start, length } = token.range;
    if (start + length > text.length) return undefined;
    const local: CodeToken =
      token.token.link === undefined
        ? { start: 0, length, kind: token.token.kind }
        : { start: 0, length, kind: token.token.kind, link: token.token.link };
    return symbolOf(local, text.slice(start, start + length));
  }

  /** Every token of the diff naming what `token` names. */
  private highlightDiffSymbol(token: CodeDiffToken): void {
    const symbol = this.diffSymbol(token);
    if (symbol === undefined) return;
    this.diffView.highlight(
      this.diffView.shownTokens
        .filter((each) => this.diffSymbol(each) === symbol)
        .map((each) => each.range)
    );
  }

  /**
   * A click in the diff, as in the C: a name highlights its every occurrence in the diff, ⌘-click
   * goes to what it names or where it is defined, and a click on a name that explains itself
   * opens its popover. A field of a structure is found by its place in the C. Answers whether the
   * click went somewhere.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.clickDiff
   */
  // help: panel.code.diff
  clickDiff(character: number | undefined, jump: boolean, press: CodePress = CLICK): boolean {
    if (this.secondClickKeepsPopover(press, jump)) return false;
    this.clicksInCode += 1;
    if (character === undefined) {
      this.clearDiffHighlight();
      return false;
    }
    const token = this.diffView.token(character);
    // help: panel.code.highlight
    // A variable, a type, a constant or a field goes to where it is defined, as in the C —
    // waiting for the index while it is read.
    if (
      jump &&
      this.indexed === undefined &&
      this.isIndexing &&
      !CodePaneController.needsNoIndex(
        token === undefined ? undefined : this.diffCodeSymbol(token),
        token?.token.link
      )
    ) {
      const fn = this.state.function;
      const revision = this.comparisonRevision;
      this.whenIndexed(() => {
        if (
          this.state.function !== fn ||
          !this.showsRevisionDiff ||
          this.comparisonRevision !== revision
        ) {
          return;
        }
        this.clickDiff(character, jump, press);
      });
      return true;
    }
    if (jump) {
      const definition = this.definitionInDiff(character, token);
      if (definition !== undefined) {
        if (token !== undefined) this.highlightDiffSymbol(token);
        this.goToDefinition(definition);
        return true;
      }
    }
    if (token === undefined) {
      this.clearDiffHighlight();
    } else {
      this.highlightDiffSymbol(token);
      this.changed();
      const link = token.token.link;
      if (jump && link !== undefined) {
        this.followDiff(link, token);
        return true;
      }
      if (jump) {
        const definition = this.diffView.definition(token);
        if (definition !== undefined) {
          this.diffView.select(definition);
          this.changed();
          return true;
        }
      }
      if (!jump && link?.kind === "function") {
        const index = this.functionHere(link.index, token.currentSide);
        if (index !== undefined) {
          if (!press.dragged) this.offerFunctionPopover(index, token.range, "diff");
          return false;
        }
      }
      if (!jump) {
        const explained = this.explanationOfDiff(token);
        if (explained !== undefined) {
          if (!press.dragged) this.explainInDiff(explained, token.range, token.currentSide);
          return false;
        }
      }
    }
    if (!jump) {
      const field = this.fieldInDiff(character);
      if (field !== undefined && !press.dragged) {
        this.explainInDiff(field.explained, field.range, field.currentSide);
      }
    }
    return false;
  }

  /**
   * Where the name clicked in the diff is defined, from this revision's index: a line this
   * revision has is read by its place in the C, as a click in the C is; a line only the earlier
   * revision has, by its name — a type, a constant or a global as this revision names it, so one
   * renamed since leads nowhere, and a field on such a line too.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.definitionInDiff
   */
  private definitionInDiff(
    character: number,
    token: CodeDiffToken | undefined
  ): CodeUsage | undefined {
    const index = this.state.function;
    const fn = index === undefined ? undefined : this.model.functions[index];
    if (fn === undefined) return undefined;
    const place: CodeUsagePlace = { kind: "function", entry: fn.entry };
    const inC = this.diffView.placeInC(character);
    if (inC?.currentSide === true) {
      return this.definitionOf(this.usageIndex().subject(inC.offset, place), place, inC.offset);
    }
    const names = this.indexed?.names;
    if (token === undefined || names === undefined) return undefined;
    const text = this.diffView.shownText;
    const { start, length } = token.range;
    if (start + length > text.length) return undefined;
    const word = text.slice(start, start + length);
    let subject: CodeUsageSubject | undefined;
    switch (token.token.kind) {
      case "type":
        subject = names.types.has(word) ? { kind: "type", name: word } : undefined;
        break;
      case "constant":
        subject = names.constants.has(word) ? { kind: "constant", name: word } : undefined;
        break;
      case "global": {
        const address = names.globals.get(word);
        subject = address === undefined ? undefined : { kind: "global", address };
        break;
      }
      default:
        subject = undefined;
    }
    return this.definitionOf(subject, undefined, 0);
  }

  /**
   * A function a line of the diff names, in this revision: one the earlier revision's line names
   * is found by its entry, if it is still here.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.functionHere
   */
  private functionHere(index: number, currentSide: boolean): number | undefined {
    if (currentSide) return index;
    const old = this.revisionBaseline?.functions[index];
    return old === undefined ? undefined : this.model.functionAt(old.entry);
  }

  /**
   * The popover over a name of the diff. A line of the earlier revision explains itself from that
   * revision's model: its uses name its functions and its lines.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.explainInDiff
   */
  private explainInDiff(explained: CodeExplanation, range: CRange, currentSide: boolean): void {
    this.showExplanation(
      explained,
      { side: "diff", range },
      currentSide ? undefined : this.diffBaselineModel
    );
  }

  /**
   * The field of a structure under a character of the diff, if it explains itself: from the
   * revision whose line it is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.fieldInDiff
   */
  private fieldInDiff(
    character: number
  ): { explained: CodeExplanation; range: CRange; currentSide: boolean } | undefined {
    const place = this.diffView.placeInC(character);
    if (place === undefined) return undefined;
    const read = place.currentSide ? this.model : this.diffBaselineModel;
    const index = place.currentSide ? this.state.function : this.diffBaselineIndex;
    if (read === undefined || index === undefined) return undefined;
    const field = fieldAtC(read, place.offset, index);
    if (field === undefined) return undefined;
    const explained = explanationOfField(read, field, index);
    const range = this.diffView.rangeOfC(field.start, field.length, place.currentSide);
    if (explained === undefined || range === undefined) return undefined;
    return { explained, range, currentSide: place.currentSide };
  }

  /**
   * The fields of both revisions' C that the diff shows and a click explains.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.explainableFieldsInDiff
   */
  private explainableFieldsInDiff(baseline: CodeModel): CRange[] {
    const ranges = (read: CodeModel, index: number | undefined, currentSide: boolean): CRange[] => {
      if (index === undefined) return [];
      const fn = read.functions[index];
      if (fn === undefined) return [];
      return fn.cFields.flatMap((field) => {
        if (explanationOfField(read, field, index) === undefined) return [];
        const range = this.diffView.rangeOfC(field.start, field.length, currentSide);
        return range === undefined ? [] : [range];
      });
    };
    return [
      ...ranges(this.model, this.state.function, true),
      ...ranges(baseline, this.diffBaselineIndex, false),
    ];
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.clearDiffHighlight */
  clearDiffHighlight(): void {
    this.diffView.highlight([]);
    this.changed();
  }

  /**
   * A use the earlier revision's popover names: its line there, followed by address into the code
   * on screen — the two revisions number their instructions for themselves.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.goToDiffUse
   * @upstream-differs no beep where the line is not in this revision: nothing happens
   */
  goToDiffUse(line: number): void {
    const old = this.diffBaselineModel?.lines[line];
    const here = old === undefined ? undefined : this.model.lineAt(old.instruction.address);
    if (here === undefined) return;
    this.closePopover();
    this.follow({ kind: "line", index: here }, true);
  }

  /**
   * The explanation of a diff token, from the revision whose line it is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.explanation
   */
  private explanationOfDiff(token: CodeDiffToken): CodeExplanation | undefined {
    if (token.currentSide) {
      const index = this.state.function;
      return index === undefined ? undefined : explanationOfC(this.model, token.token, index);
    }
    const read = this.diffBaselineModel;
    const index = this.diffBaselineIndex;
    if (read === undefined || index === undefined) return undefined;
    return explanationOfC(read, token.token, index);
  }

  /**
   * Follows what a link of the diff names. The current revision's links go where the C's go; the
   * earlier revision's are looked up here by the address they name, since the two revisions number
   * their functions and instructions for themselves.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.followDiff
   * @upstream-differs no beep where the earlier revision's place is not in this one: nothing
   * happens
   */
  private followDiff(link: CodeLink, token: CodeDiffToken): void {
    if (token.currentSide) {
      this.follow(link);
      return;
    }
    switch (link.kind) {
      case "function": {
        const here = this.functionHere(link.index, false);
        if (here !== undefined) this.follow({ kind: "function", index: here });
        return;
      }
      case "line": {
        const old = this.diffBaselineModel?.lines[link.index];
        const here = old === undefined ? undefined : this.model.lineAt(old.instruction.address);
        if (here !== undefined) this.follow({ kind: "line", index: here });
        return;
      }
      case "bytes":
        this.follow(link);
        return;
      case "label":
        return;
    }
  }

  // MARK: - The description against a revision

  /**
   * What the description is compared with once the reader has chosen: nothing, or a revision.
   * Undefined until they choose.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.DescriptionChoice
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionChoice
   */
  private descriptionChoice:
    | { readonly kind: "noComparison" }
    | { readonly kind: "against"; readonly revision: number }
    | undefined;
  /**
   * What stood before the reader's pick, until the revision picked is read: one that cannot be
   * read puts it back.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionBeforePick
   */
  private descriptionBeforePick:
    | { readonly choice: CodePaneController["descriptionChoice"]; readonly asked: boolean }
    | undefined;
  /**
   * The revision the description is compared with now, and its text then ("" when it had none).
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionBaseline
   */
  private descriptionBaseline: { readonly revision: number; readonly text: string } | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionReads */
  private descriptionReads = new Map<number, string>();
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionBeingRead */
  private descriptionBeingRead: number | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionChangedByCurrentRevision */
  private descriptionChangedByCurrentRevision: boolean | undefined;
  /**
   * The read a comparison waits on, for a test.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.descriptionRead
   */
  descriptionRead: Promise<void> | undefined;
  /**
   * Reads the module's description at a revision: "" when it had none, undefined when the store
   * could not give it. The app's half of the seam.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onReadDescription
   */
  onReadDescription: ((revision: number) => Promise<string | undefined>) | undefined;

  /**
   * The reader's pick in the bar while the description is on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.chooseDescriptionRevision
   */
  // help: panel.code.diff
  chooseDescriptionRevision(revision: number | undefined): void {
    this.descriptionBeforePick ??= {
      choice: this.descriptionChoice,
      asked: this.description.comparesOnRequest,
    };
    this.descriptionChoice =
      revision === undefined ? { kind: "noComparison" } : { kind: "against", revision };
    this.description.comparesOnRequest = revision !== undefined;
    this.compareDescription(revision);
  }

  /**
   * The comparison the description stands for: what the reader chose, or the revision its New
   * mark is against, or none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.applyDescriptionComparison
   */
  private applyDescriptionComparison(): void {
    const choice = this.descriptionChoice;
    const wanted =
      choice === undefined
        ? this.descriptionMark
        : choice.kind === "against"
          ? choice.revision
          : undefined;
    // Nothing asked for any more: the reader's own language again.
    if (wanted === undefined || choice === undefined) this.description.comparesOnRequest = false;
    if (wanted === this.descriptionBaseline?.revision) return;
    this.compareDescription(wanted);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.compareDescription */
  private compareDescription(revision: number | undefined): void {
    if (revision === undefined) {
      this.descriptionBeingRead = undefined;
      this.setDescriptionBaseline(undefined);
      return;
    }
    const held = this.descriptionReads.get(revision);
    if (held !== undefined) {
      this.descriptionBeingRead = undefined;
      this.setDescriptionBaseline({ revision, text: held });
      return;
    }
    const read = this.onReadDescription;
    if (read === undefined) return;
    this.descriptionBeingRead = revision;
    const work = this.beginRevisionWork(revision);
    const generation = this.readingGeneration;
    this.descriptionRead = (async () => {
      let text: string | undefined;
      try {
        text = await read(revision);
      } catch {
        text = undefined;
      }
      if (this.disposed || this.readingGeneration !== generation) return;
      this.endWork(work);
      if (this.descriptionBeingRead !== revision) return;
      this.descriptionBeingRead = undefined;
      if (text !== undefined) {
        this.descriptionReads.set(revision, text);
        this.setDescriptionBaseline({ revision, text });
      } else {
        this.unreadableFunction = this.openFunctionEntry;
        const before = this.descriptionBeforePick;
        if (before !== undefined) {
          this.descriptionBeforePick = undefined;
          this.descriptionChoice = before.choice;
          this.description.comparesOnRequest = before.asked;
          // A new reading since the pick has dropped that comparison.
          this.applyDescriptionComparison();
        } else if (this.descriptionBaseline === undefined) {
          this.description.comparesOnRequest = false;
        }
        this.onRevisionUnreadable?.(revision);
        this.changed();
      }
    })();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.setDescriptionBaseline */
  private setDescriptionBaseline(
    baseline: { readonly revision: number; readonly text: string } | undefined
  ): void {
    this.descriptionBeforePick = undefined;
    this.descriptionBaseline = baseline;
    this.description.compare(baseline?.text);
    this.findTextMayHaveChanged();
    this.changed();
  }

  /**
   * For a test: what the description is compared with.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.descriptionComparisonRevision
   */
  get descriptionComparisonRevision(): number | undefined {
    return this.descriptionBaseline?.revision;
  }

  /**
   * For a test: the diff the description shows.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.descriptionDiffCounts
   */
  get descriptionDiffCounts(): { readonly added: number; readonly removed: number } | undefined {
    const diff = this.description.shownDiff;
    return diff === undefined ? undefined : { added: diff.added, removed: diff.removed };
  }

  // MARK: - The module's other code

  /**
   * Shows a node's C in place of the function's. The listing stays on the function: a node has
   * no instructions of its own.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.selectNode
   */
  selectNode(index: number): void {
    if (this.state.nodes.nodes[index] === undefined) return;
    this.chosenHeading = undefined;
    const previous = this.state.node;
    // A node reached from outside the list — Back — may open its group: the rows change under
    // the selection, and the list is drawn again with them.
    this.state.selectNode(index);
    if (previous !== undefined && previous !== index) this.leaveNode(previous);
    this.noteNodeSeen(index);
    this.syncModeToSelection();
    const node = this.state.nodes.nodes[index];
    const ranges = node === undefined ? [] : this.byteRanges(node);
    if (ranges.length === 0) this.seams.clearFocus?.();
    else this.seams.focusRanges?.(ranges);
    this.cSelection = undefined;
    this.currentOccurrence = undefined;
    this.changed();
  }

  /**
   * The module's bytes a node stands for: a table's, or each variable's of a group, as wide as
   * its type says — one byte where it does not. A type, an enumeration or a peripheral has none
   * in the module.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.byteRanges
   */
  byteRanges(node: CodeNode): { range: ModuleRange; name: string }[] {
    if (node.kind !== "constant" && node.kind !== "variable") return [];
    const artifact = this.model.artifact;
    const symbols = new Map<bigint, (typeof artifact.symbols)[number]>();
    for (const symbol of artifact.symbols) {
      if (!symbols.has(symbol.address.value)) symbols.set(symbol.address.value, symbol);
    }
    const addresses: CodeAddress[] = [];
    if (node.kind === "constant") {
      // A table is one datum; an enumeration has no address.
      if (node.address === undefined) return [];
      addresses.push(node.address);
    } else {
      // Each variable of the group is declared with `/* at 0x… */`.
      const marker = "/* at 0x";
      let at = node.c.indexOf(marker);
      while (at >= 0) {
        const from = at + marker.length;
        const digits = /^[0-9A-Fa-f]*/.exec(node.c.slice(from))?.[0] ?? "";
        if (digits !== "" && digits.length <= 16) {
          addresses.push(new CodeAddress(BigInt(`0x${digits}`)));
        }
        at = node.c.indexOf(marker, from);
      }
    }
    return addresses.flatMap((address) => {
      const symbol = symbols.get(address.value);
      if (symbol === undefined) return [];
      const count =
        (symbol.type === undefined ? undefined : CodeNodes.byteCount(symbol.type, artifact)) ?? 1;
      const range = this.model.moduleRange(address, count);
      return range === undefined ? [] : [{ range, name: symbol.name }];
    });
  }

  /**
   * The selected node's C, coloured as the functions' C is: the module's own names the lexer
   * does not know — its types, named globals and constants — are its tokens too.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Nodes.swift#CodePaneView.nodeText
   */
  private nodeText(index: number): CText | undefined {
    const node = this.state.nodes.nodes[index];
    if (node === undefined) return undefined;
    const text = node.c;
    const tokens = lexC(this.model, text);
    tokens.push(...CodeNodes.registerTokens(this.state.nodes, text, tokens));
    const names = this.codeNames();
    const taken = new Set(tokens.map((token) => token.start));
    const comments = CodeUsages.commentRanges(text);
    for (const range of CodeUsages.identifierRanges(text)) {
      if (taken.has(range.start)) continue;
      if (comments.some((comment) => range.start >= comment.start && range.start < comment.end)) {
        continue;
      }
      const name = text.slice(range.start, range.end);
      const length = range.end - range.start;
      const address = names.globals.get(name);
      if (names.types.has(name)) {
        tokens.push({ start: range.start, length, kind: "type" });
      } else if (address !== undefined) {
        tokens.push({ start: range.start, length, kind: "global", link: this.model.link(address) });
      } else if (names.constants.has(name)) {
        tokens.push({ start: range.start, length, kind: "constant" });
      }
    }
    tokens.sort((a, b) => a.start - b.start);
    // The record's annotations head its C, as a function's do.
    const header = this.noteHeader(this.notesByRecord.get(CodeNodes.key(node)) ?? []);
    const shift = header.text.length;
    const shown = [
      ...header.tokens,
      ...tokens.map((token) => ({ ...token, start: token.start + shift })),
    ];
    return { kind: "code", text: header.text + text, tokens: shown, shift };
  }

  /**
   * A node's name as the navigator shows it: the group of the variables no group took is named
   * in the reader's language, with the number that keeps it apart from a review's group of the
   * same name.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.shownName
   */
  static shownName(node: CodeNode): string {
    // A review group's variables are shown under the group, which names them already: the node is
    // its group's variables. The node keeps the group's name, which is what it is known by across
    // revisions.
    if (node.grouping === "review" && node.kind === "variable") return L("Variables");
    if (node.grouping !== "rest") return node.name;
    for (const [base, words] of [
      ["Other variables", L("Other variables")],
      ["Variables", L("Variables")],
    ] as const) {
      if (node.name === base) return words;
      const rest = node.name.slice(base.length + 1);
      if (node.name.startsWith(`${base} `) && /^-?\d+$/.test(rest)) {
        return words + node.name.slice(base.length);
      }
    }
    return node.name;
  }

  // MARK: - A name's occurrences

  /**
   * The name whose every occurrence is highlighted, in the C and in the listing.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.highlightedSymbol
   */
  highlightedSymbol: CodeSymbol | undefined;
  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.highlightedIn */
  private highlightedIn: number | undefined;
  /**
   * Which occurrence the reader is at, counted from 0, in the side on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.currentOccurrence
   */
  currentOccurrence: number | undefined;
  /** The function the occurrences were counted in, so another one starts the count again. */
  private occurrencesIn: number | undefined;
  /** Where the reader last clicked in the C: a step with no occurrence current starts there. */
  private cCaret = 0;
  /**
   * A step went round from the last occurrence to the first (`true`), or from the first to the
   * last: the window shows the plate a wrapped search shows.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onWrapOccurrences
   */
  onWrapOccurrences: ((forward: boolean) => void) | undefined;

  /**
   * Another function on screen: a parameter or a local is its function's alone — another
   * function's `Status` is another variable — and the count starts again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateC
   */
  private followHighlight(): void {
    const fn = this.state.function;
    if (fn === this.occurrencesIn) return;
    this.occurrencesIn = fn;
    this.currentOccurrence = undefined;
    this.cCaret = 0;
    if (this.highlightedSymbol?.kind === "variable" && this.highlightedIn !== fn) {
      this.highlightedSymbol = undefined;
    }
  }

  /**
   * Highlights every occurrence of `symbol` — in the C on screen and in the listing's rows — or
   * clears the highlight.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.highlight
   */
  highlight(symbol: CodeSymbol | undefined): void {
    if (sameSymbol(symbol, this.highlightedSymbol)) return;
    this.highlightedSymbol = symbol;
    this.highlightedIn = this.state.function;
    this.currentOccurrence = undefined;
    this.changed();
  }

  /**
   * The occurrences of the highlighted symbol in the C on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.highlightedRangesInC
   */
  highlightedRangesInC(): CRange[] {
    const symbol = this.highlightedSymbol;
    if (symbol === undefined) return [];
    const shown = this.cText();
    return shown.kind === "code" ? symbolRanges(symbol, shown.tokens, shown.text) : [];
  }

  /**
   * The highlighted name's occurrences in the side on screen, in reading order.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.occurrences
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.listingOccurrences
   */
  occurrences(): CodeOccurrence[] {
    if (this.highlightedSymbol === undefined) return [];
    if (this.showsC) return this.highlightedRangesInC().map((range) => ({ range }));
    return this.listing().flatMap((line, row) => line.highlighted.map((range) => ({ row, range })));
  }

  /**
   * What the counter beside ASM and C says — "3 of 12", or "12" until the reader is at one of
   * them — or nothing while no name is highlighted in the side on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.drawOccurrenceBar
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.occurrenceCounterText
   */
  get occurrenceCounterText(): string | undefined {
    if (this.highlightedSymbol === undefined) return undefined;
    const count = this.occurrences().length;
    if (count === 0) return undefined;
    const current = this.currentOccurrence;
    return current !== undefined && current < count
      ? L("%1$@ of %2$@", `${current + 1}`, `${count}`)
      : `${count}`;
  }

  /**
   * Whether Find Next and Find Previous are the pane's: while a name is highlighted. With nothing
   * highlighted they go on to the find in the dump.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.responds
   */
  get answersFindNext(): boolean {
    return this.highlightedSymbol !== undefined;
  }

  /**
   * Goes to the next (or the previous) occurrence of the highlighted name in the C or the listing
   * on screen: selects it and flashes it. From the last it goes round to the first. With none
   * current yet, the step starts from the place last clicked in the C, or the selected row.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.goToOccurrence
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.findNextMatch
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.findPreviousMatch
   */
  goToOccurrence(forward: boolean): void {
    const all = this.occurrences();
    if (all.length === 0) return;
    const positions = this.showsC
      ? all.map((each) => each.range.start)
      : all.map((each) => each.row ?? 0);
    const anchor = this.showsC
      ? (this.cSelection?.start ?? this.cCaret)
      : (this.state.selectedRow ?? -1);
    const step = occurrenceStep(forward, this.currentOccurrence, positions, anchor);
    const target = step === undefined ? undefined : all[step.index];
    if (step === undefined || target === undefined) return;
    this.currentOccurrence = step.index;
    this.showOccurrence(target);
    if (step.wrapped && all.length > 1) this.onWrapOccurrences?.(forward);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.show */
  private showOccurrence(occurrence: CodeOccurrence): void {
    const kept = this.currentOccurrence;
    if (occurrence.row !== undefined) {
      const line = this.state.lines[occurrence.row];
      if (line === undefined) return;
      this.select(line.global);
      this.notifyInstruction();
      this.lastFlash = { kind: "row", row: occurrence.row, serial: ++this.flashes };
    } else {
      this.cSelection = occurrence.range;
      this.lastFlash = { kind: "c", range: occurrence.range, serial: ++this.flashes };
    }
    this.currentOccurrence = kept;
    this.changed();
  }

  /**
   * A click in the C at `character`: on a name, it highlights the name's every occurrence;
   * ⌘-click on a call goes there, on data selects its bytes, on a variable selects where it is
   * declared. Says whether the click was taken as a move.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.clickC
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.selectDefinition
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.isJump
   * @upstream-differs `jump` is ⌘ or Ctrl, which the view reads off the event
   */
  // help: panel.code.highlight
  clickC(character: number | undefined, jump: boolean, press: CodePress = CLICK): boolean {
    if (this.secondClickKeepsPopover(press, jump)) return false;
    this.clicksInCode += 1;
    const shown = this.cText();
    const tokens = shown.kind === "code" ? shown.tokens : [];
    const text = shown.kind === "code" ? shown.text : "";
    const token =
      character === undefined
        ? undefined
        : tokens
            .filter((each) => each.start <= character && character < each.start + each.length)
            .reduce<CodeToken | undefined>(
              (least, each) => (least === undefined || each.length < least.length ? each : least),
              undefined
            );
    if (character !== undefined) {
      this.cCaret = character;
      // The caret moved: the yellow stays on a match only until the selection leaves it.
      this.findPlate = undefined;
    }
    // A variable, a type, a constant or a field: ⌘-click goes to where it is defined — a node, a
    // declaration. The index says where; while it is being read the click waits for it, and is
    // made then if the reader is still on the same code. A call and a local need no index.
    if (
      jump &&
      character !== undefined &&
      this.indexed === undefined &&
      this.isIndexing &&
      !CodePaneController.needsNoIndex(
        token === undefined ? undefined : symbolOf(token, text),
        token?.link
      )
    ) {
      const stamp = this.placeStamp();
      this.whenIndexed(() => {
        if (this.placeStamp() === stamp) this.clickC(character, jump, press);
      });
      return true;
    }
    if (jump && character !== undefined) {
      const definition = this.definitionAt(character);
      if (definition !== undefined) {
        // As a call's: Back returns to the name clicked, and flashes it.
        this.leavingCMark =
          token === undefined ? undefined : { start: token.start, length: token.length };
        this.goToDefinition(definition);
        return true;
      }
    }
    const link = token?.link;
    if (token !== undefined && link !== undefined && jump) {
      const range = { start: token.start, length: token.length };
      if (link.kind === "function") {
        // ⌘-click on the function's own name in its signature lists its usages; on a call it goes
        // to the function.
        if (sameCRange(range, this.signatureName()?.range)) {
          this.highlight({ kind: "target", link });
          const fn = this.model.functions[link.index];
          if (fn !== undefined) this.showUsages([{ kind: "function", address: fn.entry }], fn.name);
        } else {
          this.jumpToDefinition(link.index, range);
        }
        return true;
      }
      // A link to data selects its bytes and moves the code nowhere: no mark is left.
      this.follow(link, false, link.kind === "bytes" ? undefined : range);
      return true;
    }
    const clicked = token === undefined ? undefined : symbolOf(token, text);
    this.highlight(clicked);
    if (token !== undefined && clicked !== undefined) {
      const at = this.highlightedRangesInC().findIndex((range) => range.start === token.start);
      this.currentOccurrence = at < 0 ? undefined : at;
      this.changed();
    }
    if (clicked?.kind === "variable" && jump) {
      // The variable's first occurrence is where it is declared: the signature or the top.
      const first = tokens.find((each) => sameSymbol(symbolOf(each, text), clicked));
      if (first !== undefined) {
        this.cSelection = { start: first.start, length: first.length };
        this.changed();
      }
      return true;
    }
    if (!jump && token !== undefined && link?.kind === "function") {
      const range = { start: token.start, length: token.length };
      if (!press.dragged) this.offerFunctionPopover(link.index, range);
      return false;
    }
    if (character !== undefined && !jump) this.explainC(character, token, press);
    return false;
  }

  // MARK: - What a name stands for

  /**
   * What is open over the code, if anything.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.explanationPopover
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.functionPopover
   */
  popover: CodePopover | undefined;
  private popovers = 0;
  /**
   * Counts the clicks in the code: a popover a read holds back opens only if no click came
   * after the one that asked for it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.clicksInCode
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.pendingFunctionPopover
   */
  private clicksInCode = 0;
  /**
   * The range of the C the open explanation was opened on: the place a use it names leaves,
   * which Back returns to.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.explainedInC
   */
  private explainedInC: CRange | undefined;

  /**
   * The kinds of C token a click explains: the names the artifact holds something about — a
   * constant's name, a type, the removed blocks' line, a named global, and a p-code operation the
   * processor model named for an instruction. A field of a structure is found by its place in the
   * C, not by its kind.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.explainedInC
   */
  static readonly explainedInC: ReadonlySet<CodeTokenKind> = new Set<CodeTokenKind>([
    "constant",
    "type",
    "comment",
    "global",
    "pcode",
  ]);

  /**
   * How far the pointer may move between press and release for the two to still be a click.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.clickSlop
   */
  static readonly clickSlop = 3;

  /**
   * Whether a press became a drag: let go more than `clickSlop` from where it went down, or, in
   * the C, a selection this press made. A selection the reader left there before is no reason
   * to swallow the click, and neither is the word a double click selects.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.afterClick
   */
  static pressDragged(
    down: { readonly x: number; readonly y: number },
    up: { readonly x: number; readonly y: number },
    selection?: {
      readonly before: CRange | undefined;
      readonly after: CRange | undefined;
      readonly selectsWord: boolean;
    }
  ): boolean {
    if (selection !== undefined && !selection.selectsWord) {
      const after = selection.after;
      if (after !== undefined && after.length > 0 && !sameCRange(after, selection.before)) {
        return true;
      }
    }
    return Math.hypot(up.x - down.x, up.y - down.y) > CodePaneController.clickSlop;
  }

  /**
   * The second click of a double click on the name whose popover the first opened leaves it
   * open: closed and opened again, it would blink.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.secondClickKeepsPopover
   */
  secondClickKeepsPopover(press: CodePress, jump: boolean): boolean {
    return press.count >= 2 && !jump && this.popover !== undefined;
  }

  /**
   * Opens what a called function is, once its code is read: the popover quotes the plate, which
   * lies in the function's code. A click made meanwhile has said what this one was half of.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.offerFunctionPopover
   */
  // help: panel.code.function-popover
  offerFunctionPopover(index: number, range: CRange, side: "c" | "diff" = "c"): void {
    if (this.model.functions[index] === undefined) return;
    const click = this.clicksInCode;
    void this.whenRead(new Set([index]), false, undefined, () => {
      if (this.clicksInCode !== click || this.disposed) return;
      this.explainedInC = undefined;
      this.popover = {
        kind: "function",
        index,
        at: { side, range },
        serial: ++this.popovers,
      };
      this.changed();
    });
  }

  /**
   * A click on a name the review explained — a constant's name, a type, a field, the line for the
   * blocks the decompiler removed — opens what it stands for beside it, if the press was a click.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.explainC
   */
  // help: panel.code.explain
  private explainC(character: number, token: CodeToken | undefined, press: CodePress): void {
    // A node's C: its names explain themselves by what they say, not by a function's spans.
    const shownNode = this.state.node;
    if (shownNode !== undefined) {
      if (token === undefined || !CodePaneController.explainedInC.has(token.kind)) return;
      const range = { start: token.start, length: token.length };
      const shown = this.cText();
      const text = shown.kind === "code" ? shown.text : "";
      if (range.start + range.length > text.length) return;
      const explained = explanationOfName(
        this.model,
        text.slice(range.start, range.start + range.length),
        token.kind,
        token.link
      );
      if (explained === undefined) return;
      // A variable of the group clicked: its bytes become the dump's focused zone, the group's
      // others staying marked.
      const subject = explained.subject;
      const node = this.state.nodes.nodes[shownNode];
      if (subject.kind === "global" && node !== undefined) {
        const name = this.model.artifact.symbols.find(
          (symbol) => symbol.address.value === subject.address.value
        )?.name;
        const ranges = this.byteRanges(node);
        const at = ranges.findIndex((each) => each.name === name);
        if (at >= 0) {
          ranges.unshift(...ranges.splice(at, 1));
          this.seams.focusRanges?.(ranges);
        }
      }
      if (press.dragged) return;
      this.showExplanation(explained, { side: "c", range });
      this.explainedInC = range;
      this.changed();
      return;
    }
    const index = this.state.function;
    if (index === undefined) return;
    // The function's own C begins past the annotations heading it.
    const shift = this.cShift;
    let found: { explanation: CodeExplanation; range: CRange } | undefined;
    if (token !== undefined && CodePaneController.explainedInC.has(token.kind)) {
      const own = { ...token, start: token.start - shift };
      const explained = explanationOfC(this.model, own, index);
      if (explained !== undefined) {
        found = { explanation: explained, range: { start: token.start, length: token.length } };
      }
    }
    if (found === undefined) {
      const field = fieldAtC(this.model, character - shift, index);
      const explained =
        field === undefined ? undefined : explanationOfField(this.model, field, index);
      if (field !== undefined && explained !== undefined) {
        found = {
          explanation: explained,
          range: { start: field.start + shift, length: field.length },
        };
      }
    }
    if (found === undefined || press.dragged) return;
    this.showExplanation(found.explanation, { side: "c", range: found.range });
    this.explainedInC = found.range;
    this.changed();
  }

  /**
   * A click on a number of the listing that the review named: the same explanation as the name
   * in the C.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.explainListing
   */
  explainListing(line: number, character: number, press: CodePress = CLICK): void {
    const row = listingRow(this.model, line);
    const token = row.tokens
      .filter((each) => each.start <= character && character < each.start + each.length)
      .reduce<CodeToken | undefined>(
        (least, each) => (least === undefined || each.length < least.length ? each : least),
        undefined
      );
    if (token === undefined || token.kind !== "constant") return;
    const value = CodePaneController.listingNumber(
      row.text.slice(token.start, token.start + token.length)
    );
    const explained =
      value === undefined ? undefined : explanationOfConstant(this.model, value, line);
    if (explained === undefined || press.dragged) return;
    this.showExplanation(explained, {
      side: "listing",
      line,
      range: { start: token.start, length: token.length },
    });
  }

  /**
   * The names in the C on screen that a click explains: the named constants and the types the
   * artifact holds, and the fields of those.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.explainableInC
   * @upstream Packages/CodeView/Sources/CodeView/CodeHelpCursor.swift#CodeHelpCursor
   * @upstream Packages/CodeView/Sources/CodeView/CodeHelpCursor.swift#CodeHelpCursor.cursor
   * @upstream-differs the question-mark pointer over these names is the browser's own
   * `cursor: help`, which upstream draws from the arrow
   */
  explainableInC(): CRange[] {
    const shown = this.cText();
    if (this.state.node !== undefined) {
      if (shown.kind !== "code") return [];
      const text = shown.text;
      return shown.tokens.flatMap((token) =>
        CodePaneController.explainedInC.has(token.kind) &&
        token.start + token.length <= text.length &&
        explanationOfName(
          this.model,
          text.slice(token.start, token.start + token.length),
          token.kind,
          token.link
        ) !== undefined
          ? [{ start: token.start, length: token.length }]
          : []
      );
    }
    const index = this.state.function;
    if (index === undefined || shown.kind !== "code") return [];
    const shift = shown.shift ?? 0;
    const ranges = shown.tokens.flatMap((token) =>
      CodePaneController.explainedInC.has(token.kind) &&
      explanationOfC(this.model, { ...token, start: token.start - shift }, index) !== undefined
        ? [{ start: token.start, length: token.length }]
        : []
    );
    for (const field of this.model.functions[index]?.cFields ?? []) {
      if (explanationOfField(this.model, field, index) !== undefined) {
        ranges.push({ start: field.start + shift, length: field.length });
      }
    }
    return ranges;
  }

  /**
   * The numbers of a listing row that the review named.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.explainableInListing
   */
  explainableInListing(
    row: { readonly text: string; readonly tokens: readonly CodeToken[] },
    line: number
  ): CRange[] {
    return row.tokens.flatMap((token) => {
      if (token.kind !== "constant" || token.start + token.length > row.text.length) return [];
      const value = CodePaneController.listingNumber(
        row.text.slice(token.start, token.start + token.length)
      );
      return value !== undefined && explanationOfConstant(this.model, value, line) !== undefined
        ? [{ start: token.start, length: token.length }]
        : [];
    });
  }

  /**
   * A number as the listing writes it: `0xcf8`, `-0x1`, `12`; undefined for anything else.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.listingNumber
   */
  static listingNumber(text: string): bigint | undefined {
    let digits = text.trim();
    const negative = digits.startsWith("-");
    if (negative) digits = digits.slice(1);
    let value: bigint;
    if (digits.startsWith("0x") || digits.startsWith("0X")) {
      const hex = digits.slice(2);
      if (!/^[0-9a-fA-F]+$/.test(hex)) return undefined;
      value = BigInt(`0x${hex}`);
    } else {
      if (!/^[0-9]+$/.test(digits)) return undefined;
      value = BigInt(digits);
    }
    if (value > 0xffff_ffff_ffff_ffffn) return undefined;
    return negative ? BigInt.asUintN(64, -value) : value;
  }

  /**
   * Opens what a name stands for off `at`, closing whatever was open.
   *
   * `read` is the earlier revision's model a name of the diff is explained from: its uses are that
   * revision's lines (`goToDiffUse`).
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.showExplanation
   */
  showExplanation(explanation: CodeExplanation, at: CodePopoverPlace, read?: CodeModel): void {
    this.explainedInC = undefined;
    this.popover = { kind: "explanation", explanation, read, at, serial: ++this.popovers };
    this.changed();
  }

  /**
   * Whether a jump on this name is made without the code index: a call goes to its function, a
   * label or a line to its place, a local to its declaration.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.needsNoIndex
   */
  static needsNoIndex(symbol: CodeSymbol | undefined, link: CodeLink | undefined): boolean {
    if (link !== undefined && link.kind !== "bytes") return true;
    return symbol?.kind === "variable";
  }

  /**
   * Where the variable, type, constant or field at `character` of the C on screen is defined,
   * when the code holds its definition and it is not that place itself. A function and a local
   * have moves of their own.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.definition
   */
  definitionAt(shownAt: number): CodeUsage | undefined {
    let place: CodeUsagePlace;
    const node = this.state.node;
    const fn =
      this.state.function === undefined ? undefined : this.model.functions[this.state.function];
    if (node !== undefined) {
      place = { kind: "node", index: node };
    } else if (fn !== undefined) {
      place = { kind: "function", entry: fn.entry };
    } else {
      return undefined;
    }
    // The place's own C begins past the annotations heading it.
    const character = shownAt - this.cShift;
    if (character < 0) return undefined;
    return this.definitionOf(this.usageIndex().subject(character, place), place, character);
  }

  /**
   * Where a variable, a type, a constant or a field is defined, unless that is the place clicked
   * itself. A function and a local have moves of their own.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.definition
   */
  definitionOf(
    subject: CodeUsageSubject | undefined,
    from: CodeUsagePlace | undefined,
    at: number
  ): CodeUsage | undefined {
    if (subject === undefined || subject.kind === "function" || subject.kind === "local") {
      return undefined;
    }
    const found = this.usageIndex()
      .usages(subject)
      .find((usage) => usage.kind === "definition");
    if (found === undefined) return undefined;
    if (
      from !== undefined &&
      placeKey(found.place) === placeKey(from) &&
      at >= found.range.start &&
      at < found.range.end
    ) {
      return undefined;
    }
    return found;
  }

  /**
   * Goes to a definition the index gave: a node, or a place in a function.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.go
   */
  goToDefinition(definition: CodeUsage): void {
    this.jump(false, () => {
      const place = definition.place;
      if (place.kind === "function") {
        const index = this.model.functionAt(place.entry);
        if (index === undefined) return;
        this.openSearchHit({ kind: "function", index }, CodePaneController.usageHit(definition));
      } else {
        this.openSearchHit(
          { kind: "node", index: place.index },
          CodePaneController.usageHit(definition)
        );
      }
    });
  }

  /**
   * The explanation popover's link to a GPIO pin: a bit of a GPIO port opens the GPIO record's row
   * of that pin, when the review has one.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.showExplanation
   */
  explanationPin(
    explanation: CodeExplanation,
    read?: CodeModel
  ): ((pin: string) => void) | undefined {
    const pin = explanation.pin;
    if (read !== undefined || pin === undefined || !this.recordPanel.hasRow("gpio", pin)) {
      return undefined;
    }
    return (key) => this.recordPanel.open("gpio", key);
  }

  /**
   * The explanation popover's Jump to Definition: where the name is defined, when the index has
   * it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.showExplanation
   */
  explanationDefinition(explanation: CodeExplanation, read?: CodeModel): (() => void) | undefined {
    const subject = this.explainedSubject(explanation, read);
    if (subject === undefined) return undefined;
    const definition = this.definitionOf(subject, undefined, -1);
    if (definition === undefined) return undefined;
    return () => this.goToDefinition(definition);
  }

  /**
   * The explanation popover's Show Usages: for a name the usages know.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.showExplanation
   */
  explanationUsages(explanation: CodeExplanation, read?: CodeModel): (() => void) | undefined {
    const subject = this.explainedSubject(explanation, read);
    if (subject === undefined) return undefined;
    const name = explanation.name;
    return () => this.showUsages([subject], name);
  }

  /**
   * What the popover's usages and definition are of: a name of an earlier revision has them while
   * this one still uses it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.showExplanation
   */
  private explainedSubject(
    explanation: CodeExplanation,
    read: CodeModel | undefined
  ): CodeUsageSubject | undefined {
    const subject = CodePaneController.usageSubject(explanation.subject);
    if (subject === undefined) return undefined;
    if (read !== undefined && this.usageIndex().usages(subject).length === 0) return undefined;
    return subject;
  }

  /**
   * The function popover's Show Usages: the called function's.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.offerFunctionPopover
   */
  functionUsages(index: number): () => void {
    return () => {
      const fn = this.model.functions[index];
      if (fn !== undefined) this.showUsages([{ kind: "function", address: fn.entry }], fn.name);
    };
  }

  /**
   * A place under the popover's list: a move Back returns from, even to the instruction already
   * selected. The name the popover was opened on is the place left.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.goToUse
   */
  goToUse(line: number): void {
    const left = this.explainedInC;
    this.closePopover();
    this.follow({ kind: "line", index: line }, true, left);
  }

  /**
   * What the popover open over the code explains, if one is open.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.shownExplanation
   */
  get shownExplanation(): CodeExplanation | undefined {
    return this.popover?.kind === "explanation" ? this.popover.explanation : undefined;
  }

  /**
   * Closes what is open over the code.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.shownExplanationClose
   */
  closePopover(): void {
    if (this.popover === undefined) return;
    this.popover = undefined;
    this.changed();
  }

  /**
   * A click in the listing: on a reference, it highlights the instructions that refer to the same
   * place; ⌘-click goes there. Anywhere else it clears the highlight. The row is selected either
   * way.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.clickListing
   */
  clickListing(link: CodeLink | undefined, jump: boolean, line?: number): boolean {
    if (link !== undefined && jump) {
      // The row clicked is the place Back returns to, though the jump leaves before it is chosen.
      if (line !== undefined && this.model.lines[line] !== undefined && line !== this.state.line) {
        this.select(line);
      }
      this.follow(link);
      return true;
    }
    this.highlight(link === undefined ? undefined : { kind: "target", link });
    if (link !== undefined && line !== undefined) {
      const row = this.state.lines.findIndex((each) => each.global === line);
      const at = this.occurrences().findIndex((each) => each.row === row);
      this.currentOccurrence = at < 0 ? undefined : at;
      this.changed();
    }
    return false;
  }

  // MARK: - The search (#41)

  /**
   * The search of the text on screen, held by the pane: the bar is the surface's.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.finder
   */
  readonly finder = textFindIndexer();
  /** The C as the page draws it, once it is drawn. */
  textView: CodeTextView | undefined;
  /** Whether the Find bar is up over this pane's code. */
  private findBarUp = false;
  /** The side and the text the finder holds, so another text is searched again. */
  private findSearched: { readonly side: CodeFindSide; readonly text: string } | undefined;
  /** The match a search put the reader on, while it is selected. */
  private selectedFindMatch: CRange | undefined;
  /**
   * The match the yellow plate stands on, and in which text — a side, or the comparison a search
   * hit was shown in — until the selection leaves it.
   */
  private findPlate: CRange | undefined;
  private findPlateSide: CodeFindSide | "diff" = "c";
  /** The description as the page draws it, once it is drawn. */
  descriptionTextView: CodeTextView | undefined;

  /**
   * Puts the bar over the code area — over the code or the description, never over the navigator.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.showFindBar
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.wireFinder
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodeFindBarSlot
   */
  showFindBar(): void {
    if (this.findBarUp) return;
    this.findBarUp = true;
    this.changed();
  }

  /**
   * Takes the bar away, and the search's showing with it; the code gets the height back.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.hideFindBar
   */
  hideFindBar(): void {
    this.findBarUp = false;
    this.findPlate = undefined;
    this.finder.cancel();
    this.finder.endHighlighting();
    this.changed();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.isFindBarShown */
  get isFindBarShown(): boolean {
    return this.findBarUp;
  }

  /**
   * The side a search reads now: the description while it is open, the C otherwise.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findSide
   */
  get findSide(): CodeFindSide {
    return this.showsDescription ? "description" : "c";
  }

  /**
   * Readies a search: the listing gives way to the C, and the finder is given the text on screen.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.prepareForFind
   */
  prepareForFind(): void {
    if (!this.showsDescription && !this.showsC) this.showDecompiledC(true);
    this.findTextMayHaveChanged();
  }

  /**
   * The text of a side: the C on screen, or the description as drawn.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findTextView
   * @upstream-differs the side's text, where upstream's is its text view
   */
  private findText(side: CodeFindSide): string {
    return side === "c" ? this.cText().text : this.description.shownText;
  }

  /** The reader's selection in a side: drawn with the pointer, else the one a move put there. */
  private selectedRange(side: CodeFindSide): CRange {
    if (side === "description") {
      // A press clears the selection a search made, so the reader's own follows it.
      return (
        this.descriptionSelection ??
        this.descriptionTextView?.nativeSelection() ?? { start: 0, length: 0 }
      );
    }
    const native = this.textView?.nativeSelection();
    if (native !== undefined && native.length > 0) return native;
    if (this.cSelection !== undefined) return this.cSelection;
    return native ?? { start: this.cCaret, length: 0 };
  }

  /**
   * Where a search starts: the caret, or the edge of the selection it would otherwise find again
   * — as in the dump.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findAnchor
   */
  findAnchor(direction: SearchDirection): number {
    const selection = this.selectedRange(this.findSide);
    return Math.max(
      0,
      direction === "forward" ? selection.start + selection.length : selection.start
    );
  }

  /**
   * The selected text of the side on screen — what ⌘E takes. Nothing with nothing selected.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findSelection
   */
  get findSelection(): string | undefined {
    const side = this.findSide;
    const range = this.selectedRange(side);
    const text = this.findText(side);
    if (range.length === 0 || range.start + range.length > text.length) return undefined;
    return text.slice(range.start, range.start + range.length);
  }

  /**
   * The selection is the match a search put the reader on, not one the reader made.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.selectionIsFindMatch
   */
  get selectionIsFindMatch(): boolean {
    const match = this.selectedFindMatch;
    const side = this.findSearched?.side;
    return match !== undefined && side !== undefined && sameCRange(this.selectedRange(side), match);
  }

  /**
   * Gives the keyboard to the text a search reads.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.focusFoundText
   */
  focusFoundText(): void {
    if (this.findSide === "description") this.descriptionTextView?.focus();
    else this.textView?.focus();
  }

  /**
   * The text on screen may no longer be what the finder holds — another function, the
   * description opened or closed, the description read. The set goes, and a search the reader is
   * running is indexed again over the new text, so its matches show there too.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findTextMayHaveChanged
   */
  private findTextMayHaveChanged(): void {
    if (!this.findBarUp) return;
    const side = this.findSide;
    const text = this.findText(side);
    const searched = this.findSearched;
    if (searched !== undefined && searched.side === side && searched.text === text) return;
    const carried = this.finder.isHighlighting ? this.finder.matches?.query : undefined;
    this.findSearched = { side, text };
    this.findPlate = undefined;
    this.selectedFindMatch = undefined;
    this.finder.invalidate();
    this.finder.content = new TextFindContent(text);
    if (carried !== undefined) this.finder.index(carried);
  }

  /**
   * Puts the reader on a match: selected, scrolled to, flashed, and the yellow left on it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.showFindMatch
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.showFindPlate
   */
  showFindMatch(range: FindRange): void {
    const searched = this.findSearched;
    if (searched === undefined) return;
    const match = { start: range.start, length: range.end - range.start };
    if (match.start + match.length > searched.text.length) return;
    this.selectedFindMatch = match;
    this.findPlate = match;
    this.findPlateSide = searched.side;
    if (searched.side === "description") {
      this.descriptionSelection = match;
      this.lastFlash = { kind: "description", range: match, serial: ++this.flashes };
    } else {
      this.cSelection = match;
      this.lastFlash = { kind: "c", range: match, serial: ++this.flashes };
    }
    this.changed();
  }

  /**
   * A search that found nothing: the match an earlier search selected is no answer to this one,
   * so it is let go — the caret stays where it began. A selection the reader made is left alone.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.dropSelectedFindMatch
   */
  dropSelectedFindMatch(): void {
    const match = this.selectedFindMatch;
    this.selectedFindMatch = undefined;
    this.findPlate = undefined;
    const side = this.findSearched?.side;
    if (match !== undefined && side === "description") {
      if (sameCRange(this.descriptionSelection, match)) {
        this.descriptionSelection = { start: match.start, length: 0 };
      }
    } else if (match !== undefined && sameCRange(this.cSelection, match)) {
      this.cSelection = undefined;
      this.cCaret = match.start;
    }
    this.changed();
  }

  /**
   * The match the yellow plate stands on in the C, while the selection is still on it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findPlateRange
   * @upstream Packages/CodeView/Sources/CodeView/FindMatchPlate.swift#FindMatchPlate
   */
  get findPlateRange(): CRange | undefined {
    const plate = this.findPlate;
    return plate !== undefined && this.findPlateSide === "c" && sameCRange(this.cSelection, plate)
      ? plate
      : undefined;
  }

  /**
   * The match the yellow plate stands on in the comparison, while the diff's selection is still on
   * it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.showFindPlate
   */
  get diffPlateRange(): CRange | undefined {
    const plate = this.findPlate;
    return plate !== undefined &&
      this.findPlateSide === "diff" &&
      this.showsRevisionDiff &&
      sameCRange(this.diffView.selectedRange, plate)
      ? plate
      : undefined;
  }

  /**
   * The match the yellow plate stands on in the description, while the selection is still on it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findPlateRange
   */
  get descriptionPlateRange(): CRange | undefined {
    const plate = this.findPlate;
    return plate !== undefined &&
      this.findPlateSide === "description" &&
      sameCRange(this.descriptionSelection, plate)
      ? plate
      : undefined;
  }

  /**
   * The finder's matches in the C, under the dump's grey; the one under the yellow plate has no
   * grey of its own.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.findMatchRanges
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.paintFindMatches
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.paintedFindRanges
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.searchTabMatches
   */
  findMatchRangesInC(): CRange[] {
    return this.paintedFindRanges("c");
  }

  /**
   * The finder's matches in the description, under the dump's grey, or the Search tab's.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.paintFindMatches
   */
  findMatchRangesInDescription(): CRange[] {
    return this.paintedFindRanges("description");
  }

  /**
   * The grey of the dump's matches, behind every match of the side that was searched; none in the
   * other. Where the bar has no matches of its own, the Search tab's stand.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.paintedFindRanges
   */
  private paintedFindRanges(side: CodeFindSide): CRange[] {
    const text = this.findText(side);
    const searched = this.findSearched;
    const bar =
      this.findBarUp && searched?.side === side && searched.text === text
        ? this.finder.matchRanges(0, text.length)
        : [];
    // The bar's own matches, else the Search tab's while its result stands.
    const shown = bar.length > 0 ? bar : this.searchTabMatches(side, text);
    const plate = side === "c" ? this.findPlateRange : this.descriptionPlateRange;
    return shown
      .map((range) => ({ start: range.start, length: range.end - range.start }))
      .filter((range) => range.start + range.length <= text.length && !sameCRange(range, plate));
  }

  // MARK: - The Search tab

  /**
   * Whether the Search tab stands over the lists.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showsSearchTab
   */
  showsSearchTab = false;

  /**
   * Puts the Search tab in front of the lists, or the lists back.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.showSearchTab
   */
  showSearchTab(shows: boolean): void {
    if (shows) this.showsInterfacesTab = false;
    if (shows && this.shownRecordSection !== undefined) {
      this.shownRecordSection = undefined;
      this.changed();
    }
    if (this.showsSearchTab === shows) return;
    this.showsSearchTab = shows;
    this.changed();
  }

  /**
   * The search the tab lists; undefined while none stands.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.searchedAll
   */
  searchedAll: TextQuery | undefined;

  /**
   * Where the tab looks: the places ticked, every one by default.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.places
   */
  get searchPlaces(): number {
    return this.places;
  }

  set searchPlaces(places: number) {
    if (places === this.places) return;
    this.places = places;
    this.changed();
  }

  private places: number = CodeSearchPlaces.all;

  /**
   * The reader ticked or cleared a place to look in: a search that stands is made again over it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.onPlacesChanged
   */
  chooseSearchPlaces(places: number): void {
    this.searchPlaces = places;
    if (this.searchedAll !== undefined) this.startSearchAll(this.searchedAll);
  }

  /**
   * What the tab's field holds, with its case and whole-word rules.
   *
   * @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.navigatorQuery
   * @upstream-differs kept by the pane, so a screen carried elsewhere keeps its field
   */
  searchTabQuery: TextQuery = { text: "", caseSensitive: false, wholeWord: false };

  /** The field edited, or a rule toggled: nothing is searched until Return. */
  setSearchTabQuery(change: Partial<TextQuery>): void {
    this.searchTabQuery = { ...this.searchTabQuery, ...change };
    this.changed();
  }

  /** Counts the times the field was asked to take the keyboard. */
  searchFieldFocus = 0;

  /** The last of those asks the tab's field answered: a tab drawn again takes nothing. */
  searchFieldFocusTaken = 0;

  /**
   * Edit ▸ Find in All Functions: the Search tab in front, its field holding the pattern — the
   * text selected in the C, else `barText` (what the open bar over the code holds), else what the
   * field held, else the last code search — ready to type over.
   *
   * @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.showSearchInFunctions
   */
  showSearchInFunctions(barText: string | undefined): void {
    // A search of the module starts from the field: usages on show give way.
    this.endUsages();
    this.showSearchTab(true);
    const selected = this.findSelection;
    if (selected !== undefined && !selected.includes("\n") && !this.selectionIsFindMatch) {
      this.searchTabQuery = { ...this.searchTabQuery, text: selected };
    } else if (barText !== undefined) {
      this.searchTabQuery = { ...this.searchTabQuery, text: barText };
    } else if (this.searchTabQuery.text === "") {
      this.searchTabQuery = { ...this.searchTabQuery, text: mostRecentCodeQuery()?.pattern ?? "" };
    }
    this.searchFieldFocus += 1;
    this.changed();
  }

  /**
   * The tab chosen from the switch to search: in front, the keyboard in its field.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.listChanged
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.focusQuery
   */
  chooseSearchTab(): void {
    this.showSearchTab(true);
    this.searchFieldFocus += 1;
    this.changed();
  }

  /**
   * What the Search tab holds, as the workspace keeps it: the search it lists and where it looks;
   * nothing while the lists are in front.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.searchTabState
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.SearchTabState
   * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#CodeScreenState.init
   * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.search
   */
  searchRecord(): CodeScreenSearch | undefined {
    if (!this.showsSearchTab) return undefined;
    const query = this.searchedAll;
    return {
      pattern: query?.text,
      caseSensitive: query?.caseSensitive ?? false,
      wholeWord: query?.wholeWord ?? false,
      scope: CodePaneController.searchScope(this.places),
      places: CodePaneController.searchPlaceNames(this.places),
    };
  }

  /**
   * Puts the Search tab back in front, with its places, and runs its search again: the result is
   * the module's as it is now. The field shows the search the tab lists.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.restoreSearchTab
   * @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.showInSearchTabField
   */
  restoreSearchTab(search: CodeScreenSearch): void {
    this.places = CodePaneController.searchPlaces(search);
    const pattern = typeof search.pattern === "string" ? search.pattern : undefined;
    if (pattern === undefined || pattern === "") {
      this.showSearchTab(true);
      this.changed();
      return;
    }
    const query = {
      text: pattern,
      caseSensitive: search.caseSensitive === true,
      wholeWord: search.wholeWord === true,
    };
    this.searchTabQuery = query;
    this.searchAllFunctions(query);
  }

  /**
   * The places the Search tab looks in, by name, as the workspace keeps them.
   *
   * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#CodeScreenState.searchPlaceNames
   */
  static searchPlaceNames(places: number): string[] {
    const names: [number, string][] = [
      [CodeSearchPlaces.description, "description"],
      [CodeSearchPlaces.code, "code"],
      [CodeSearchPlaces.comments, "comments"],
    ];
    return names.filter(([place]) => (places & place) !== 0).map(([, name]) => name);
  }

  /**
   * The places as a build before them reads them: the scope nearest that leaves none of them out
   * — the description with anything else is everywhere.
   *
   * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#CodeScreenState.searchScope
   */
  static searchScope(places: number): string {
    if (places === CodeSearchPlaces.description) return "description";
    if ((places & CodeSearchPlaces.description) !== 0 || places === 0) return "everywhere";
    return "functions";
  }

  /**
   * The places a kept search looks in: its names, or the scope of a screen written before them.
   *
   * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#CodeScreenState.searchPlaces
   */
  static searchPlaces(search: CodeScreenSearch): number {
    // A record no build wrote reads as its scope's places, as one written before them did.
    const names = Array.isArray(search.places) ? search.places : undefined;
    if (names === undefined) {
      switch (search.scope) {
        case "functions":
          return CodeSearchPlaces.code | CodeSearchPlaces.comments;
        case "description":
          return CodeSearchPlaces.description;
        default:
          return CodeSearchPlaces.all;
      }
    }
    let places = 0;
    if (names.includes("description")) places |= CodeSearchPlaces.description;
    if (names.includes("code")) places |= CodeSearchPlaces.code;
    if (names.includes("comments")) places |= CodeSearchPlaces.comments;
    return places;
  }

  /** What the tab lists: the groups of occurrences, or nothing while no result stands. */
  searchItems: readonly CodeSearchGroup[] = [];

  /**
   * The line over the tree: what was found, or what is happening — reading, searching.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.summaryLabel
   */
  searchSummary = "";

  /** The search under way; a newer one, or a new reading, lets it go. */
  private searchAllRun = 0;

  /** Whether a search of every function is still running. */
  get isSearchingAll(): boolean {
    return this.searchAllPending;
  }

  private searchAllPending = false;

  /**
   * A search of every function ended: what it was, and whether it found anything — the owner
   * keeps a query that found something among the recent ones.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onSearchAllFinished
   */
  onSearchAllFinished: ((query: TextQuery, found: boolean) => void) | undefined;

  /**
   * What was typed when the tab's search started, waiting to be remembered: the recent queries are
   * the searches that found something, whichever tab is in front when it ends.
   *
   * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.noteSearchStarted
   * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.recordFoundCodeSearch
   */
  searchToRecord: TextQuery | undefined;

  /**
   * Searches what the tab's places take in — every function's C — for `query` and lists what it
   * finds. The functions whose code has not been read yet are read first.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.searchAllFunctions
   */
  searchAllFunctions(query: TextQuery): void {
    this.panelEndUsages();
    this.showSearchTab(true);
    this.startSearchAll(query);
  }

  /**
   * The search itself, the tab left in front or not.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.startSearchAll
   */
  private startSearchAll(query: TextQuery): void {
    const run = ++this.searchAllRun;
    this.searchAllPending = false;
    if (query.text === "") {
      this.searchedAll = undefined;
      this.searchItems = [];
      this.searchSummary = "";
      this.changed();
      return;
    }
    this.searchedAll = query;
    const inCode = (this.places & (CodeSearchPlaces.code | CodeSearchPlaces.comments)) !== 0;
    if (!this.hasCodeToRead || !inCode) {
      this.runSearchAll(query, run);
      return;
    }
    this.searchAllPending = true;
    this.searchSummary = L("Reading all functions…");
    this.changed();
    // A read that fails leaves those functions out; the rest is searched. The words alone are
    // compared, as upstream does: a new reading answers this wait too, and the search then goes
    // over the new reading. The run it starts is a new one, so the words are searched once.
    const go = () => {
      if (!this.disposed && sameQuery(this.searchedAll, query)) {
        this.runSearchAll(query, ++this.searchAllRun);
      }
    };
    void this.whenRead(undefined, true, go, go);
  }

  /**
   * Searches the corpus and lists what it finds, off the click that asked: the line says it is
   * searching meanwhile.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.runSearchAll
   * @upstream-differs the search runs on the page's thread after the line is drawn, where upstream's
   * runs detached; a newer search lets it go before it starts
   */
  private runSearchAll(query: TextQuery, run: number): void {
    // Nothing ticked: no search, and the line says so, not that the pattern was not found.
    if (this.places === 0) {
      this.searchAllPending = false;
      this.searchItems = [];
      this.searchSummary = L("Tick where to search");
      this.changed();
      return;
    }
    this.searchedDescription = this.description.hasDescription
      ? this.description.shownText
      : undefined;
    const corpus = this.searchCorpus;
    const keeping = CodePaneController.keeping(this.places);
    this.searchAllPending = true;
    this.searchSummary = L("Searching…");
    this.changed();
    setTimeout(() => {
      if (this.disposed || run !== this.searchAllRun) return;
      let result: TextCorpusResult<CodeSearchTarget>;
      try {
        result = TextCorpusSearch.search(query, corpus, {
          shouldCancel: () => run !== this.searchAllRun,
          keeping,
        });
      } catch {
        return;
      }
      const items = result.groups.map((group): CodeSearchGroup => {
        const target = group.id;
        if (target.kind === "description") {
          return {
            target,
            name: this.manifest.module.name,
            mark: undefined,
            group: undefined,
            detail: L("Description"),
            origin: this.manifest.reading?.origin,
            hits: group.hits,
          };
        }
        if (target.kind === "node") {
          const node = this.state.nodes.nodes[target.index];
          return {
            target,
            name: node === undefined ? "" : CodePaneController.shownName(node),
            mark: this.nodeMark(target.index),
            group: this.groupName({ node: target.index }),
            hits: group.hits,
          };
        }
        return {
          target,
          name: this.navigatorName(target.index),
          mark: this.navigatorMark(target.index),
          group: this.groupName({ function: target.index }),
          hits: group.hits,
        };
      });
      this.searchAllPending = false;
      this.searchItems = items;
      // @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.summary
      this.searchSummary = CodeSearchResult.summary(
        items.reduce((sum, item) => sum + item.hits.length, 0),
        items.filter((item) => item.target.kind !== "description").length,
        items.some((item) => item.target.kind === "description"),
        result.isTruncated
      );
      this.changed();
      const toRecord = this.searchToRecord;
      if (items.length > 0 && toRecord !== undefined && sameQuery(toRecord, query)) {
        this.searchToRecord = undefined;
        recordCodeQuery({
          pattern: query.text,
          caseSensitive: query.caseSensitive,
          wholeWord: query.wholeWord,
        });
      }
      this.onSearchAllFinished?.(query, items.length > 0);
    }, 0);
  }

  /**
   * What the Search tab searches in the places ticked: the description as the pane shows it, then
   * every node's C — a type, a table, the variables — then every function's C by its place in the
   * artifact, whole, for the code and its comments alike: which of its matches count is the
   * search's (`keeping`). A function whose code is not here yet is not in it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.searchCorpus
   */
  get searchCorpus(): { id: CodeSearchTarget; text: string }[] {
    const corpus: { id: CodeSearchTarget; text: string }[] = [];
    if ((this.places & CodeSearchPlaces.description) !== 0 && this.description.hasDescription) {
      corpus.push({ id: { kind: "description" }, text: this.description.shownText });
    }
    if ((this.places & (CodeSearchPlaces.code | CodeSearchPlaces.comments)) === 0) return corpus;
    corpus.push(
      ...this.state.nodes.nodes.map((node, index) => ({
        id: { kind: "node", index } as const,
        text: node.c,
      }))
    );
    this.model.functions.forEach((fn, index) => {
      if (fn.c !== undefined) corpus.push({ id: { kind: "function", index }, text: fn.c });
    });
    return corpus;
  }

  /**
   * Which matches of a text of the code count when the search looks in the code or in its
   * comments only: those outside the comments, or those in them. Undefined — every one — when it
   * looks in both.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.keeping
   */
  static keeping(
    places: number
  ):
    | ((id: CodeSearchTarget, text: string) => ((range: FindRange) => boolean) | undefined)
    | undefined {
    const code = (places & CodeSearchPlaces.code) !== 0;
    const comments = (places & CodeSearchPlaces.comments) !== 0;
    if (code === comments) return undefined;
    return (id, text) =>
      id.kind === "description" ? undefined : CodePaneController.codeMatchFilter(places, text);
  }

  /**
   * Which matches in a text of C count for the places ticked: those outside its comments for the
   * code alone, those in them for the comments alone, undefined — every one — for both. A match is
   * where it starts.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.codeMatchFilter
   */
  static codeMatchFilter(
    places: number,
    text: string
  ): ((range: FindRange) => boolean) | undefined {
    const comments = (places & CodeSearchPlaces.comments) !== 0;
    if (((places & CodeSearchPlaces.code) !== 0) === comments) return undefined;
    const ranges = CodeUsages.commentRanges(text);
    return (match) =>
      ranges.some((range) => match.start >= range.start && match.start < range.end) === comments;
  }

  /** A row the tab opened last, so a read that ends later marks only the newest. */
  private searchHitsOpened = 0;

  /**
   * Opens a row of the tab: the function or the node on its C, or the description, and — for an
   * occurrence — the occurrence selected, scrolled to and flashed.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.openSearchHit
   */
  openSearchHit(target: CodeSearchTarget, hit: TextSearchHit | undefined): void {
    if (target.kind === "description") {
      this.showDescription(true);
    } else {
      if (this.showsDescription) this.showDescription(false);
      if (target.kind === "function") this.selectFunction(target.index);
      else this.selectNode(target.index);
      this.showDecompiledC(true);
    }
    if (hit === undefined) return;
    const opened = ++this.searchHitsOpened;
    // An occurrence in a function not read yet is marked once its C is in, if the reader is still
    // there and has opened no other row since.
    if (target.kind === "function" && this.model.isPending(target.index)) {
      void this.whenRead(new Set([target.index]), true, undefined, () => {
        if (
          this.searchHitsOpened !== opened ||
          this.state.function !== target.index ||
          this.state.node !== undefined ||
          this.showsDescription
        ) {
          return;
        }
        this.markSearchHit("c", hit);
      });
      return;
    }
    this.markSearchHit(target.kind === "description" ? "description" : "c", hit);
  }

  /**
   * Selects, scrolls to and flashes a row's occurrence in the text it lies in.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.markSearchHit
   */
  private markSearchHit(side: CodeFindSide, hit: TextSearchHit): void {
    const match = { start: hit.range.start, length: hit.range.end - hit.range.start };
    // A function compared with a revision shows the occurrence in the current side of the
    // comparison, where its line is.
    this.refreshDiffVisibility();
    if (side === "c" && this.state.node === undefined && this.showsRevisionDiff) {
      const shown = this.diffRange(match);
      if (shown === undefined) return;
      this.diffView.select(shown);
      this.lastFlash = { kind: "diff", range: shown, serial: ++this.flashes };
      // The yellow stays on it until the selection leaves it, as in the C.
      this.findPlate = shown;
      this.findPlateSide = "diff";
      this.changed();
      return;
    }
    // An occurrence in the C stands past the annotations heading it.
    const shown = side === "c" ? { start: match.start + this.cShift, length: match.length } : match;
    if (shown.start + shown.length > this.findText(side).length) return;
    this.findPlate = shown;
    this.findPlateSide = side;
    if (side === "description") {
      this.descriptionSelection = shown;
      this.lastFlash = { kind: "description", range: shown, serial: ++this.flashes };
    } else {
      this.cSelection = shown;
      this.lastFlash = { kind: "c", range: shown, serial: ++this.flashes };
    }
    this.changed();
  }

  /**
   * The Search tab's occurrences in the side's text: the C, the description as shown. None while
   * no result stands.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Find.swift#CodePaneView.searchTabMatches
   */
  private searchTabMatches(side: CodeFindSide, text: string): FindRange[] {
    const query = this.searchedAll;
    if (query === undefined) return [];
    // Only what the tab looks in: the places ticked agree with the list.
    if (side === "description" && (this.places & CodeSearchPlaces.description) === 0) return [];
    if (side === "c" && (this.places & (CodeSearchPlaces.code | CodeSearchPlaces.comments)) === 0) {
      return [];
    }
    if (side === "c" && this.cText().kind !== "code") return [];
    if (side === "description" && !this.description.hasDescription) return [];
    // Worked out again only when the text, the search or the places change: the C is drawn at
    // every scroll, and upstream paints them once, as they change.
    const cached = this.tabMatches[side];
    if (
      cached !== undefined &&
      cached.text === text &&
      cached.query === query &&
      cached.places === this.places
    ) {
      return cached.ranges;
    }
    // The C's own, past the annotations heading it.
    const start = side === "c" ? Math.min(Math.max(this.cShift, 0), text.length) : 0;
    const own = text.slice(start);
    const matches = new TextFindContent(own).allMatches(query);
    const keep = side === "c" ? CodePaneController.codeMatchFilter(this.places, own) : undefined;
    const ranges = (keep === undefined ? matches : matches.filter(keep)).map((match) => ({
      start: match.start + start,
      end: match.end + start,
    }));
    this.tabMatches[side] = { text, query, places: this.places, ranges };
    return ranges;
  }

  /**
   * The description's text the Search tab's result was searched in, so a description that
   * arrives or changes is searched again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.searchedDescription
   */
  private searchedDescription: string | undefined;

  /**
   * The description arrived, or changed, while a search stands: it is searched again so the
   * description's occurrences are in the result.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+SearchTab.swift#CodePaneView.searchDescriptionAgainIfChanged
   */
  private searchDescriptionAgainIfChanged(): void {
    const query = this.searchedAll;
    if (query === undefined || (this.places & CodeSearchPlaces.description) === 0) return;
    const text = this.description.hasDescription ? this.description.shownText : undefined;
    if (text === this.searchedDescription) return;
    this.startSearchAll(query);
  }

  /** The tab's occurrences last worked out in each side, and what they were worked out for. */
  private tabMatches: Partial<
    Record<CodeFindSide, { text: string; query: TextQuery; places: number; ranges: FindRange[] }>
  > = {};

  /**
   * How far the module's review has got, for the circle before its name in the navigator's head;
   * undefined while Settings ▸ Code Analysis has the circle switched off.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.drawModuleMarks
   */
  get moduleReadiness(): CodeReadiness | undefined {
    if (!CodeReadinessDisplay.showsReadiness()) return undefined;
    return codeReadinessOf(AnalysisManifest.reviewProgress(this.manifest));
  }

  /**
   * What the title's marks show, for the tests: the circle's words and the origin badge's word.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.moduleMarks
   */
  get moduleMarks(): { readonly readiness?: string; readonly origin?: string } {
    const readiness = this.moduleReadiness;
    const origin = this.manifest.reading?.origin;
    const word = origin === undefined ? undefined : originBadgeWord(origin);
    return {
      ...(readiness === undefined ? {} : { readiness: codeReadinessWords(readiness) }),
      ...(word === undefined ? {} : { origin: word }),
    };
  }

  /**
   * A function's mark as the Functions list draws it: how far its review has got, or the library
   * it is from.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.navigatorMark
   */
  navigatorMark(index: number): NavigatorMarkSpec {
    return functionMark(this.state.group(index), this.state.librarySection(index));
  }

  /**
   * A node's mark as the list draws it: its kind's sign at its level.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.nodeMark
   */
  nodeMark(index: number): NavigatorMarkSpec | undefined {
    const node = this.state.nodes.nodes[index];
    return node === undefined ? undefined : CodeNavigatorIcon.node(node.kind, node.level);
  }

  /**
   * What stands between a group and a name: `Fan › FanSet`.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.groupSeparator
   */
  static readonly groupSeparator = " \u203A";

  /**
   * The review's group a function or a node is in.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.groupName
   */
  groupName(of: { readonly function: number } | { readonly node: number }): string | undefined {
    if ("node" in of) return this.state.nodes.nodes[of.node]?.group;
    const group = this.state.reviewGroup(of.function);
    return group === undefined ? undefined : this.state.nodes.groups[group]?.name;
  }

  /**
   * Whether some function's code still has to be read from the store.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.hasCodeToRead
   */
  get hasCodeToRead(): boolean {
    return this.model.pendingFunctions.size > 0 && this.seams.loadFunctions !== undefined;
  }

  // MARK: - Show Usages

  /**
   * The usages on show in the Search tab: what was asked for and its name. Undefined while none
   * stand.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.shownUsages
   */
  shownUsages:
    | { readonly subjects: readonly CodeUsageSubject[]; readonly name: string }
    | undefined;

  /**
   * The name the tab shows after its `Usages:` badge in place of the search field; undefined while
   * the field is there.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.showsUsages
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.usageName
   */
  usageName: string | undefined;

  /**
   * The usages listed, by category, each place with its lines.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorTreePanel.roots
   */
  usageCategories: readonly CodeUsageCategory[] = [];

  /**
   * Gives the search field back in place of the usages — a search of the module (⇧⌘F) starts from
   * it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.endUsages
   */
  endUsages(): void {
    this.shownUsages = undefined;
    this.panelEndUsages();
  }

  /**
   * The ✕ beside the name: the usages are let go of, and the keyboard goes to the search field.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.cancelUsages
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.onUsagesCancelled
   */
  cancelUsages(): void {
    this.endUsages();
    this.searchFieldFocus += 1;
    this.changed();
  }

  /**
   * The search controls back in place of the usages, the list emptied.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.endUsages
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.clear
   */
  private panelEndUsages(): void {
    if (this.usageName === undefined) return;
    this.usageName = undefined;
    this.usageCategories = [];
    this.searchItems = [];
    this.searchSummary = "";
    this.changed();
  }

  /**
   * Shows the usages of `name` in place of a search: the badge and name in the field, the
   * categories with their places under it, and the count on the line over them.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.show
   */
  private panelShowUsages(name: string, categories: readonly CodeUsageCategory[]): void {
    this.usageName = name;
    this.usageCategories = categories;
    this.searchItems = [];
    const count = categories.reduce(
      (sum, category) => sum + category.groups.reduce((all, group) => all + group.hits.length, 0),
      0
    );
    this.searchSummary =
      count === 0 ? L("No usages") : count === 1 ? L("1 usage") : L("%1$@ usages", String(count));
    this.changed();
  }

  /**
   * Show Usages for the `width` bytes at `address`, named `name`: the fields of the structure a
   * global there is typed with that start in them — an EC RAM row of the module's EC RAM, which may
   * span several fields — or the globals themselves.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.showUsages
   */
  showUsagesOfDataAt(address: CodeAddress, width: number, name: string): void {
    const structures = new Map<string, CodeTypeDefinition>();
    for (const type of this.artifact.types) {
      if (!structures.has(type.name)) structures.set(type.name, type);
    }
    // The nearest typed global at or below the address that covers it.
    let holder: ArtifactSymbol | undefined;
    for (const symbol of this.artifact.symbols) {
      const type = symbol.type === undefined ? undefined : structures.get(symbol.type);
      if (type === undefined || symbol.address.value > address.value) continue;
      if (address.value >= symbol.address.value + BigInt(Math.max(type.size, 1))) continue;
      if (holder === undefined || symbol.address.value > holder.address.value) holder = symbol;
    }
    // Inside a global, a field. At the global's own address, its first field only when its type
    // is a structure or a union — written as one or as a typedef of one; a scalar there is the
    // global itself.
    const isComposite = (kind: string) => kind === "struct" || kind === "union";
    const composite = (typeName: string): boolean => {
      const type = structures.get(typeName);
      if (type === undefined) return false;
      if (isComposite(type.kind)) return true;
      if (type.kind !== "typedef") return false;
      return (
        type.c.includes("struct") ||
        type.c.includes("union") ||
        type.c.split(/[^\p{L}\p{N}_]+/u).some((word) => {
          const named = structures.get(word);
          return word !== typeName && named !== undefined && isComposite(named.kind);
        })
      );
    };
    const bytes = Array.from({ length: Math.max(width, 1) }, (_, at) => at);
    const type = holder?.type;
    if (
      holder !== undefined &&
      type !== undefined &&
      (!holder.address.equals(address) || composite(type))
    ) {
      const offset = Number(address.value - holder.address.value);
      this.showUsages(
        bytes.map((at) => ({ kind: "field", type, offset: offset + at })),
        `${type}.${name}`
      );
    } else {
      this.showUsages(
        bytes.map((at) => ({
          kind: "global",
          address: new CodeAddress(address.value + BigInt(at)),
        })),
        name
      );
    }
  }

  /**
   * Shows the usages of `subjects` — one thing, or the fields one record row spans — under one
   * name in the Search tab, from the reading's code index: at once when it is here, once it is
   * read while it is being read. No function's code is read for it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.showUsages
   */
  showUsages(subjects: readonly CodeUsageSubject[], name: string): void {
    this.searchAllRun += 1;
    this.searchAllPending = false;
    this.searchedAll = undefined;
    this.shownUsages = { subjects, name };
    this.showSearchTab(true);
    this.panelShowUsages(name, []);
    if (this.indexed === undefined && this.isIndexing) {
      this.searchSummary = L("Loading index…");
    } else if (this.indexed === undefined && this.indexProblem !== undefined) {
      this.searchSummary = this.indexProblem;
    }
    this.changed();
    this.whenIndexed(() => this.listUsages(subjects, name));
  }

  /**
   * Show Usages for a whole record, by its key: a type; an enum with its members; a table; every
   * variable of a group or register of a peripheral. What it holds is the index's to say, so the
   * list waits for it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.showUsages
   */
  showUsagesOfRecord(key: string, name: string): void {
    this.showUsages([], name);
    this.whenIndexed(() => {
      if (this.usageName === undefined || this.shownUsages?.name !== name) return;
      this.showUsages(this.subjectsOfRecord(key), name);
    });
  }

  /**
   * What a record defines, as the usages know it. A structure's fields are not counted in: their
   * usages are listed field by field.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.subjects
   */
  subjectsOfRecord(key: string): CodeUsageSubject[] {
    const nodes = this.state.nodes.nodes;
    const index = nodes.findIndex((node) => CodeNodes.key(node) === key);
    const node = nodes[index];
    if (node === undefined) return [];
    const defined = this.usageIndex()
      .definitions({ kind: "node", index })
      .filter((subject) => {
        switch (subject.kind) {
          case "field":
            return false;
          // The index takes a table's name for a type's too.
          case "type":
            return node.address === undefined;
          default:
            return true;
        }
      });
    if (defined.length > 0) return defined;
    return [
      node.address === undefined
        ? { kind: "type", name: node.name }
        : { kind: "global", address: node.address },
    ];
  }

  /**
   * Lists the usages of `subjects` from the index, by category, each place with the lines of C
   * that hold the thing.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.listUsages
   */
  listUsages(subjects: readonly CodeUsageSubject[], name: string): void {
    const subject = subjects[0];
    if (this.usageName === undefined || subject === undefined) return;
    const found = this.usageIndex().usagesOfAll(subjects);
    const categories: CodeUsageCategory[] = [];
    for (const kind of USAGE_KINDS) {
      const ofKind = found.filter((usage) => usage.kind === kind);
      if (ofKind.length === 0) continue;
      const places: CodeUsagePlace[] = [];
      for (const usage of ofKind) {
        if (!places.some((place) => placeKey(place) === placeKey(usage.place))) {
          places.push(usage.place);
        }
      }
      const groups = places.flatMap((place): CodeSearchGroup[] => {
        const hits = ofKind
          .filter((usage) => placeKey(usage.place) === placeKey(place))
          .map(CodePaneController.usageHit);
        if (place.kind === "function") {
          // A place whose function the model does not hold is left out.
          const index = this.model.functionAt(place.entry);
          if (index === undefined) return [];
          return [
            {
              target: { kind: "function", index },
              name: this.navigatorName(index),
              mark: this.navigatorMark(index),
              group: this.groupName({ function: index }),
              hits,
            },
          ];
        }
        const node = this.state.nodes.nodes[place.index];
        if (node === undefined) return [];
        return [
          {
            target: { kind: "node", index: place.index },
            name: CodePaneController.shownName(node),
            mark: this.nodeMark(place.index),
            group: this.groupName({ node: place.index }),
            hits,
          },
        ];
      });
      if (groups.length === 0) continue;
      categories.push({ title: CodePaneController.usageTitle(kind, subject), groups });
    }
    this.panelShowUsages(name, categories);
  }

  /**
   * A usage as the tab lists an occurrence: its line without the indentation, the thing's place in
   * it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.hit
   */
  static usageHit(usage: CodeUsage): TextSearchHit {
    let indent = 0;
    while (usage.lineText[indent] === " " || usage.lineText[indent] === "\t") indent += 1;
    const start = Math.max(0, usage.rangeInLine.start - indent);
    const end = Math.max(start, usage.rangeInLine.end - indent);
    return {
      range: { start: usage.range.start, end: usage.range.end },
      line: usage.line,
      lineText: usage.lineText.slice(indent),
      rangeInLine: { start, end },
    };
  }

  /**
   * A category's title: a function's reads are the places that take its address.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.title
   */
  static usageTitle(kind: CodeUsageKind, subject: CodeUsageSubject): string {
    switch (kind) {
      case "definition":
        return L("Defined");
      case "call":
        return L("Called by");
      case "write":
        return L("Written by");
      case "read":
        return subject.kind === "function" ? L("Referenced by") : L("Read by");
      case "use":
        return L("Used by");
    }
  }

  /**
   * What the usages know an explained name by; undefined for what has none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Usages.swift#CodePaneView.usageSubject
   */
  static usageSubject(subject: CodeExplanationSubject): CodeUsageSubject | undefined {
    switch (subject.kind) {
      case "constant":
        return { kind: "constant", name: subject.name };
      case "type":
        return { kind: "type", name: subject.name };
      case "field":
        return { kind: "field", type: subject.type, offset: subject.offset };
      case "global":
        return { kind: "global", address: subject.address };
      case "unreachable":
      case "pcodeOperation":
        return undefined;
    }
  }

  /**
   * Where the reader is, as text: the function, the node and the C on screen. A move asked for
   * while the index was read goes on only if it is still the same.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.placeStamp
   */
  placeStamp(): string {
    const at = this.state.node;
    const node = at === undefined ? undefined : this.state.nodes.nodes[at];
    const key = node === undefined ? "" : CodeNodes.key(node);
    return `${this.state.function ?? -1}\u0000${key}\u0000${this.cText().text}`;
  }

  /**
   * Show Usages for what stands at `character` of the C on screen, when it has usages to list.
   * While the code index is being read nothing says yet what stands at the place: it is offered,
   * and asks once the index is here.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.addShowUsages
   */
  usageChoiceAt(character: number): CodeUsageChoice | undefined {
    if (this.indexed === undefined && this.isIndexing) {
      return { kind: "pending", character, place: this.placeStamp() };
    }
    const target = this.usageTarget(character);
    return target === undefined ? undefined : { kind: "now", ...target };
  }

  /**
   * What stands at `character` of the C on screen, as the index knows it, and its name; undefined
   * where it has no usages to list.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.usageTarget
   */
  usageTarget(shownAt: number): { subject: CodeUsageSubject; name: string } | undefined {
    let place: CodeUsagePlace;
    const node = this.state.node;
    const fn =
      this.state.function === undefined ? undefined : this.model.functions[this.state.function];
    if (node !== undefined) {
      place = { kind: "node", index: node };
    } else if (fn !== undefined) {
      place = { kind: "function", entry: fn.entry };
    } else {
      return undefined;
    }
    // The place's own C begins past the annotations heading it.
    const character = shownAt - this.cShift;
    if (character < 0) return undefined;
    const subject = this.usageIndex().subject(character, place);
    if (subject === undefined) return undefined;
    // A type is the module's own: a base type's usages are everywhere.
    if (
      subject.kind === "type" &&
      !this.artifact.types.some((type) => type.name === subject.name)
    ) {
      return undefined;
    }
    let name: string;
    switch (subject.kind) {
      case "function": {
        const index = this.model.functionAt(subject.address);
        name =
          index === undefined
            ? subject.address.description
            : (this.model.functions[index]?.name ?? subject.address.description);
        break;
      }
      case "global":
        name =
          this.artifact.symbols.find((symbol) => symbol.address.equals(subject.address))?.name ??
          subject.address.description;
        break;
      case "type":
      case "constant":
      case "local":
        name = subject.name;
        break;
      case "field":
        name = CodePaneController.fieldName(shownAt, subject.type, this.cText().text);
        break;
    }
    return { subject, name };
  }

  /**
   * A field's name as the C writes it, with its structure's.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.fieldName
   */
  static fieldName(character: number, type: string, text: string): string {
    const isName = (at: number) =>
      at >= 0 && at < text.length && /[\p{L}\p{N}_]/u.test(text[at] ?? "");
    let start = character;
    let end = character;
    while (isName(start - 1)) start -= 1;
    while (isName(end)) end += 1;
    return `${type}.${text.slice(start, end)}`;
  }

  /**
   * Show Usages chosen in a menu: at once, or — chosen while the index was being read — once it is
   * here, if the reader is still where they chose it and something there has usages.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.showUsagesChosen
   * @upstream-differs no beep when nothing is there by then: a page has no system beep
   */
  chooseUsages(choice: CodeUsageChoice): void {
    if (choice.kind === "now") {
      this.showUsages([choice.subject], choice.name);
      return;
    }
    this.whenIndexed(() => {
      if (this.placeStamp() !== choice.place) return;
      const target = this.usageTarget(choice.character);
      if (target !== undefined) this.showUsages([target.subject], target.name);
    });
  }

  // MARK: - The context menus

  /**
   * The right-click's way to the call tree's two forms: every way shown, the row's place is made
   * the one read, and the tree keeps to the way down to it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showOnlyWay
   */
  showOnlyWay(row: number): void {
    const index = this.state.functionAtRow(row);
    if (index === undefined) return;
    this.state.chooseCallPlace(row);
    if (index === this.state.function) {
      this.setShowsOnlyOpenWay(true);
      this.changed();
      return;
    }
    this.state.showOnlyOpenWay(true);
    this.jump(false, () => this.selectFunction(index));
  }

  /**
   * What the right-click menu of a row of the code list offers: the name Copy Name copies, Show
   * Usages, and for a function in the call tree, unfiltered, the way to show only this path or
   * every path again; then Open Annotation for each note on the function or the record, and Add
   * Annotation…. Nothing for a heading.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.fill
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.place
   */
  rowMenu(row: number):
    | {
        readonly name: string;
        readonly usages: () => void;
        readonly paths?: "only" | "all" | undefined;
        readonly notes: readonly CodeNoteChoice[];
        readonly annotate?: (() => void) | undefined;
      }
    | undefined {
    if (this.state.list !== "functions") return undefined;
    const item = this.state.functionRow(row);
    if (item?.kind === "node") {
      const node = this.state.nodes.nodes[item.index];
      if (node === undefined) return undefined;
      const name = CodePaneController.shownName(node);
      const key = CodeNodes.key(node);
      return {
        name,
        usages: () => this.showUsagesOfRecord(key, name),
        ...this.noteChoices({ record: key }, name, this.notesByRecord.get(key) ?? []),
      };
    }
    const index = this.state.functionAtRow(row);
    const fn = index === undefined ? undefined : this.model.functions[index];
    if (index === undefined || fn === undefined) return undefined;
    const paths =
      this.state.functionOrder === "calls" && this.state.searchText === ""
        ? this.state.showsOnlyOpenWay
          ? ("all" as const)
          : ("only" as const)
        : undefined;
    // The notes on the function itself; those on its instructions are on their rows.
    const notes = this.notesOnFunction(index).filter((note) => note.location.address === undefined);
    return {
      name: fn.name,
      usages: () => this.showUsages([{ kind: "function", address: fn.entry }], fn.name),
      paths,
      ...this.noteChoices({ function: fn.entry }, fn.name, notes),
    };
  }

  /**
   * The right-click menu of a row of the listing: Open Annotation for each note on the
   * instruction, and Add Annotation…. Nothing to offer, and then no menu opens.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.fill
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.place
   */
  listingMenu(
    row: number
  ): { readonly notes: readonly CodeNoteChoice[]; readonly annotate?: () => void } | undefined {
    const line = this.state.lines[row];
    const fn = line === undefined ? undefined : this.model.functions[line.function];
    if (line === undefined || fn === undefined) return undefined;
    const address = line.instruction.address;
    const choices = this.noteChoices(
      { function: fn.entry, address },
      `${fn.name} @ ${this.model.displayAddress(address)}`,
      this.notesByLine.get(line.global) ?? []
    );
    return choices.notes.length === 0 && choices.annotate === undefined ? undefined : choices;
  }

  /** Open Annotation for each of `notes`, and Add Annotation… at `location` while the app asks. */
  private noteChoices(
    location: CodeLocation,
    name: string,
    notes: readonly CodeNote[]
  ): { notes: CodeNoteChoice[]; annotate?: () => void } {
    const choices = notes.map((note) => ({
      title: note.title,
      // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.openNoteChosen
      open: () => this.onOpenNote?.(note.id),
    }));
    const annotate = this.onAnnotate;
    if (annotate === undefined) return { notes: choices };
    // @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.annotateChosen
    return { notes: choices, annotate: () => annotate(location, name) };
  }

  /**
   * The menu of the function's name in the header: Show Usages.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.functionMenu
   */
  headerMenu(): (() => void) | undefined {
    const index = this.state.function;
    // @upstream-differs nothing over a node: the header names the node, not the function
    if (index === undefined || this.state.node !== undefined) return undefined;
    const fn = this.model.functions[index];
    if (fn === undefined) return undefined;
    return () => this.showUsages([{ kind: "function", address: fn.entry }], fn.name);
  }

  /**
   * The selected function's name, which Edit ▸ Copy copies while the list of functions has the
   * keyboard.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.copyableFunctionName
   */
  get copyableFunctionName(): string | undefined {
    if (this.state.list !== "functions") return undefined;
    const index = this.state.function;
    return index === undefined ? undefined : this.model.functions[index]?.name;
  }

  /**
   * The right-click menu of the C at `character`: Jump to Definition on a call, Show in Dump on
   * data, and Copy. A click off `selection` selects the name or the word under it first, so Copy
   * always takes what is seen selected. Nothing off a word, and then no menu opens.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.cMenu
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.selectWord
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.addCopy
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.functionMenu
   */
  cMenu(
    character: number,
    selection?: CRange,
    clicked?: { readonly text: string; readonly character: number }
  ): CodeMenuChoices | undefined {
    const shown = this.cText();
    if (shown.kind !== "code") return undefined;
    const { tokens } = shown;
    // Opened in another text that shows this C — the comparison — the selection and Copy are that
    // text's, at the place clicked there; what is offered is the C's.
    const text = clicked?.text ?? shown.text;
    const place = clicked?.character ?? character;
    const token = tokens
      .filter((each) => each.start <= character && character < each.start + each.length)
      .reduce<CodeToken | undefined>(
        (least, each) => (least === undefined || each.length < least.length ? each : least),
        undefined
      );
    // A comment is words: the one under the pointer is meant, not all.
    const prose = new Set(["comment", "note", "personNote"]);
    let name: CRange | undefined;
    if (token !== undefined && (token.link !== undefined || !prose.has(token.kind))) {
      const range = { start: place - (character - token.start), length: token.length };
      const words = shown.text.slice(token.start, token.start + token.length);
      if (range.start >= 0 && text.slice(range.start, range.start + range.length) === words) {
        name = range;
      }
    }
    const within = (range: CRange | undefined) =>
      range !== undefined && range.start <= place && place < range.start + range.length;
    let select = within(selection) ? selection : name;
    if (select === undefined) select = wordAt(text, place);
    const link = token?.link;
    const inC = token === undefined ? undefined : { start: token.start, length: token.length };
    // On a call, Jump to Definition, what ⌘-click on it does; the signature's own name has none.
    const jump =
      link?.kind === "function" &&
      inC !== undefined &&
      !sameCRange(inC, this.signatureName()?.range)
        ? { function: link.index, range: inC }
        : undefined;
    const showInDump = link?.kind === "bytes" ? link : undefined;
    // On a function's name, what stands at the name; elsewhere, at the click.
    const usages = this.usageChoiceAt(
      link?.kind === "function" && inC !== undefined ? inC.start : character
    );
    const copy = within(select);
    if (jump === undefined && showInDump === undefined && usages === undefined && !copy) {
      return undefined;
    }
    return { select, jump, showInDump, usages, copy };
  }

  // help: panel.code.c-menu
  /**
   * The comparison's right-click menu at `character` of the diff, the pane's own as in the C: on a
   * line of the revision on screen, the C's menu for the same place; on a line only the earlier
   * revision has, Copy alone. A click off `selection` selects the word under it first. Nothing to
   * offer, and then no menu opens.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.diffMenu
   * @upstream Packages/CodeView/Sources/CodeView/CodeDiffView.swift#CodeDiffView.onMenu
   */
  diffMenu(character: number | undefined, selection?: CRange): CodeMenuChoices | undefined {
    if (character === undefined) return undefined;
    const text = this.diffView.shownText;
    if (this.state.node === undefined) {
      const place = this.diffView.placeInC(character);
      if (place?.currentSide === true) {
        return this.cMenu(place.offset + this.cShift, selection, { text, character });
      }
    }
    const within = (range: CRange | undefined) =>
      range !== undefined && range.start <= character && character < range.start + range.length;
    const select = within(selection) ? selection : wordAt(text, character);
    return within(select) ? { select, copy: true } : undefined;
  }

  /**
   * Selects a range of the diff: what a right click is about, which Copy then takes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.selectWord
   */
  selectInDiff(range: CRange | undefined): void {
    if (range === undefined) return;
    this.diffView.select(range);
    this.changed();
  }

  /**
   * Selects a range of the C: what a right click is about, which Copy then takes.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.selectWord
   */
  selectInC(range: CRange | undefined): void {
    if (range === undefined) return;
    this.cSelection = range;
    this.changed();
  }

  /**
   * The text of `range` of the C on screen as it is shown: a reflowed comment as one line. The C
   * the view already holds is handed in, so a copy does not read the whole C again.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeTextView.swift#CodeTextView.copySelectedText
   */
  cTextOf(range: CRange, shown: CText = this.cText()): string {
    return shown.kind === "code"
      ? CodeCommentReflow.shown(shown.text, range, this.reflowFor(shown.text))
      : "";
  }

  /** The plan last laid out, and the text it is of. */
  private reflowOf: { readonly text: string; readonly plan: ReflowPlan } | undefined;

  /**
   * The layout of the long comments of `text`, a function's or a node's C: every `/* … *\/`
   * comment read as one paragraph. Kept for the text it was made of.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.cCommentReflow
   */
  reflowFor(text: string): ReflowPlan {
    if (this.reflowOf?.text !== text) {
      this.reflowOf = { text, plan: CodeCommentReflow.plan(text, commentRanges(text)) };
    }
    return this.reflowOf.plan;
  }

  /**
   * Jump to Definition on a call in the C at `from`: opens the function called, a place Back
   * returns from. A recursive call's definition is the signature above it, selected and flashed
   * without a jump.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.jumpToDefinitionChosen
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.jumpToDefinition
   */
  jumpToDefinition(index: number, from: CRange): void {
    if (index === this.state.function) {
      const own = this.signatureName()?.range;
      if (own === undefined) return;
      this.cSelection = own;
      this.flashArrival(own);
      this.changed();
      return;
    }
    this.follow({ kind: "function", index }, false, from);
  }

  /**
   * The open function's own name in its signature: the first name in the C on screen that links
   * to it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Names.swift#CodePaneView.signatureName
   */
  signatureName(): { function: number; range: CRange } | undefined {
    const index = this.state.function;
    const shown = this.cText();
    if (index === undefined || shown.kind !== "code") return undefined;
    const own = shown.tokens.find(
      (token) => token.link?.kind === "function" && token.link.index === index
    );
    return own === undefined
      ? undefined
      : { function: index, range: { start: own.start, length: own.length } };
  }
}

/**
 * What a right click in the C or in the comparison offers: the range it selects first, which Copy
 * takes, and the commands on the name under it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.cMenu
 */
export interface CodeMenuChoices {
  readonly select: CRange | undefined;
  readonly jump?: { readonly function: number; readonly range: CRange } | undefined;
  readonly showInDump?: CodeLink | undefined;
  readonly usages?: CodeUsageChoice | undefined;
  readonly copy: boolean;
}

/**
 * The word — letters, digits and `_` — at `character` of `text`; undefined off a word.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Menu.swift#CodePaneView.selectWord
 */
function wordAt(text: string, character: number): CRange | undefined {
  const isWord = (at: number) =>
    at >= 0 && at < text.length && /[\p{L}\p{N}_]/u.test(text[at] ?? "");
  if (!isWord(character)) return undefined;
  let start = character;
  let end = character + 1;
  while (isWord(start - 1)) start -= 1;
  while (isWord(end)) end += 1;
  return { start, length: end - start };
}

/** Whether two ranges of the C are the same stretch; either may be missing. */
const sameCRange = (a: CRange | undefined, b: CRange | undefined): boolean =>
  a !== undefined && b !== undefined && a.start === b.start && a.length === b.length;

/** Whether two lists of notes are the same notes, in the same order (upstream's `Equatable`). */
function sameNotes(one: readonly CodeNote[], other: readonly CodeNote[]): boolean {
  return (
    one.length === other.length &&
    one.every((note, at) => {
      const that = other[at];
      return (
        that !== undefined &&
        note.id === that.id &&
        note.title === that.title &&
        note.note === that.note &&
        note.byPerson === that.byPerson &&
        CodeLocation.equals(note.location, that.location)
      );
    })
  );
}

/**
 * Where the C's comments are, a block comment and `//` to the line's end, in order. A string or a
 * character literal holds no comment.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.commentRanges
 */
export function commentRanges(c: string): CRange[] {
  const ranges: CRange[] = [];
  let index = 0;
  const length = c.length;
  while (index < length) {
    const unit = c[index];
    const next = c[index + 1];
    if (unit === "/" && next === "*") {
      const close = c.indexOf("*/", index + 2);
      const end = close < 0 ? length : close + 2;
      ranges.push({ start: index, length: end - index });
      index = end;
    } else if (unit === "/" && next === "/") {
      let end = index + 2;
      while (end < length && c[end] !== "\n") end += 1;
      ranges.push({ start: index, length: end - index });
      index = end;
    } else if (unit === '"' || unit === "'") {
      let end = index + 1;
      while (end < length && c[end] !== unit && c[end] !== "\n") {
        end += c[end] === "\\" ? 2 : 1;
      }
      index = Math.min(length, end + 1);
    } else {
      index += 1;
    }
  }
  return ranges;
}
