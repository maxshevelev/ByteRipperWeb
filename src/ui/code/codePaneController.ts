import {
  CodeAddress,
  type CodeArtifact,
  type CodeFunction,
} from "@/core/codeAnalysis/codeArtifact";
import { widthOfType } from "@/core/codeAnalysis/codeExplanation";
import { CodeLocation } from "@/core/codeAnalysis/codeLocation";
import type { CodeModel, ModuleRange } from "@/core/codeAnalysis/codeModel";
import { CodeNodes } from "@/core/codeAnalysis/codeNodes";
import { type CodeLink, type CodeToken, cTokens, listingRow } from "@/core/codeAnalysis/codeSyntax";
import type { AnalysisManifest } from "@/core/codeAnalysis/models";
import { L } from "@/core/localization/localization";
import type { CodeScreenState } from "@/core/workspace/workspace";
import { CodeNavigationHistory } from "@/ui/code/codeNavigationRules";
import { type CodeList, CodeReaderState, type FunctionOrder } from "@/ui/code/codeReaderState";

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
 * @upstream-differs the scroll positions of `CodeViewPosition` are the view's: the place keeps the
 * C's mark and the text it was taken from, which is all a return flashes
 */
export interface CodePlace {
  readonly function: number;
  readonly line: number | undefined;
  /** The range in the C flashed on the way back, and the function's C it is a range of. */
  readonly cMark?: CRange | undefined;
  readonly cText?: string | undefined;
}

/**
 * What the reader arrived at was flashed: a row of the listing, or a range of the C.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.Flash
 */
export type CodeFlash =
  | { readonly kind: "row"; readonly row: number; readonly serial: number }
  | { readonly kind: "c"; readonly range: CRange; readonly serial: number };

/**
 * The C as the pane shows it: the function's code and its tokens, or the words that stand in for
 * code there is not.
 */
export type CText =
  | { readonly kind: "code"; readonly text: string; readonly tokens: readonly CodeToken[] }
  | { readonly kind: "message"; readonly text: string };

/** A row of the listing: its instruction's place in the whole listing, its text and tokens. */
export interface ListingLine {
  readonly global: number;
  readonly text: string;
  readonly tokens: readonly CodeToken[];
}

/**
 * What the pane asks of whoever holds it: the code read from the store, and the bytes shown in the
 * dump beside it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onLoadFunctions
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onSelectRange
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onPointBytes
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.onFocusRange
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
  /** The line at the top of the C on screen, counted from zero, when the C is shown. */
  readonly currentTopLine?: (() => number | undefined) | undefined;
}

/**
 * The code screen's behaviour, apart from how it is drawn: the reader's state, ASM or C, the C
 * and the listing as text, the links followed and the way back, the bytes the code points at in
 * the dump beside it, and the code of a cut artifact read as it is shown. `CodePane` draws it and
 * turns clicks into its calls; everything here is reached by a test without a page.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView
 * @upstream-differs a controller the React view draws, where upstream's view is one class; the
 * revisions, the marks, the description, the search, the navigator's other lists and the
 * popovers are the rest of the reader (G141)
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
  private readingGeneration = 0;
  private readonly seams: CodePaneSeams;
  /**
   * Whether the decompiled C is on screen rather than the listing.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.showsDecompiledC
   */
  showsC = true;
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
  /** What the workspace kept that this pane does not draw yet: written back untouched. */
  private readonly kept: Omit<CodeScreenState, "manifest">;
  private readonly listeners = new Set<() => void>();
  private disposed = false;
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
    this.disposed = true;
    this.listeners.clear();
  }

  private changed(): void {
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
    return this.state.lines.map((line) => ({
      global: line.global,
      ...listingRow(this.model, line.global),
    }));
  }

  /**
   * The selected function's C, with its tokens; or what stands in for it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.updateC
   * @upstream-differs no annotations over the C (G142), no node's C (G141)
   */
  cText(): CText {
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
    const tokens = cTokens(this.model, index);
    // A chip register's name, which the decompiler writes as plain text, in the peripherals'
    // colour.
    tokens.push(...CodeNodes.registerTokens(this.state.nodes, fn.c, tokens));
    return { kind: "code", text: fn.c, tokens };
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
   * @upstream-differs the revisions, the marks, the description and the index are the rest of the
   * reader (G141)
   */
  adoptReading(manifest: AnalysisManifest, model: CodeModel): void {
    this.readingGeneration += 1;
    this.manifest = manifest;
    this.state = this.state.carried(model);
    this.functionsBeingRead = new Set();
    this.functionsNotRead = new Set();
    this.lastFunctionAsked = undefined;
    this.waitingForFunctions = [];
    this.leavingCMark = undefined;
    this.cSelection = undefined;
    this.lastFlash = undefined;
    this.resetHistory();
    this.readSelectedFunction();
    this.changed();
  }

  // MARK: - ASM or C, and the stale banner

  /**
   * Shows the decompiled C instead of the assembly, or the other way round, without moving the
   * reader's place.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Revision.swift#CodePaneView.showDecompiledC
   */
  showDecompiledC(showsC: boolean): void {
    if (this.showsC === showsC) return;
    this.showsC = showsC;
    this.cSelection = undefined;
    this.changed();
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
    if (this.state.showList(list)) this.changed();
  }

  /**
   * A click on a row of the Functions list. The row on screen clicked again marks the function's
   * zone again, after the reader selected other bytes; another place of the function in the call
   * tree only moves its calls there; another function is gone to, a place Back returns from. A
   * heading opens or shuts.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.selectNavigatorRow
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.clickedChosenFunction
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Lists.swift#CodePaneView.toggleHeading
   * @upstream-differs a click on a heading opens or shuts it, as its chevron does: the list has no
   * keyboard selection of a heading of its own yet; a node's row waits for the node's C (G141)
   */
  chooseRow(row: number): void {
    const item = this.state.functionRow(row);
    if (item === undefined) return;
    switch (item.kind) {
      case "function": {
        const index = item.index;
        if (index === this.state.function && this.state.node === undefined) {
          if (this.state.selectedFunctionRows.includes(row)) {
            this.focusFunction(index);
            return;
          }
          if (this.state.functionOrder === "calls" && this.state.searchText === "") {
            this.state.chooseCallPlace(row);
            this.changed();
            return;
          }
        }
        this.state.chooseCallPlace(row);
        this.jump(false, () => this.selectFunction(index));
        return;
      }
      case "group":
        this.state.toggleGroupExpanded(item.group);
        break;
      case "section":
        this.state.toggleSectionExpanded(item.section);
        break;
      case "reviewGroup":
        this.state.toggleReviewGroupExpanded(item.index);
        break;
      case "other":
        this.state.toggleOtherExpanded();
        break;
      case "nodeKind":
        this.state.toggleKindExpanded(item.nodeKind);
        break;
      default:
        return;
    }
    this.changed();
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
    const previous = this.state.function;
    // The function being left keeps the line it was read at.
    this.keepTopLine(previous, index);
    this.state.reveal(index);
    this.state.selectFunction(index);
    this.cSelection = undefined;
    if (notify) this.focusFunction(index);
    this.readSelectedFunction();
    this.changed();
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
   * Shows the function holding `line` and selects that instruction.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.select
   */
  private select(line: number): void {
    const held = this.model.lines[line];
    if (held === undefined) return;
    this.keepTopLine(this.state.function, held.function);
    this.state.reveal(held.function);
    const moved = this.state.function !== held.function;
    this.state.selectLine(line);
    if (moved) this.cSelection = undefined;
    this.readSelectedFunction();
    this.changed();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.notifyInstruction */
  private notifyInstruction(): void {
    const line = this.state.line;
    const range = line === undefined ? undefined : this.model.moduleRangeOfLine(line);
    if (range !== undefined) this.seams.selectRange?.(range);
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
    // The selection the pane asked for itself, for a link to data, says nothing about the code.
    if (this.state.list !== "functions" || this.selectingBytes) return;
    const pending = this.model.pendingFunctionForModuleRange(range);
    if (pending !== undefined) {
      this.whenRead(new Set([pending]), false, undefined, () => this.selectModuleRange(range));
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
    move();
    const place = this.currentPlace;
    if (place === undefined) return;
    const moved = this.navigation.move(
      place,
      (here, there) => !even && here.function === there.function && here.line === there.line
    );
    if (moved) this.changed();
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.resetHistory */
  private resetHistory(): void {
    const place = this.currentPlace;
    this.navigation = new CodeNavigationHistory(place === undefined ? [] : [place]);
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
    const place = this.navigation.back();
    if (place !== undefined) this.goToPlace(place);
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.goForward */
  goForward(): void {
    if (!this.canGoForward) return;
    this.recordCurrentPlace();
    this.leavingCMark = undefined;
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
    // A place's mark is a range of the C it was taken from: in any other text it would select
    // whatever came to stand there.
    const fn = this.model.functions[place.function];
    const mark =
      place.cMark !== undefined && fn?.c !== undefined && place.cText === fn.c
        ? place.cMark
        : undefined;
    this.cSelection = mark;
    this.flashArrival(mark);
    this.changed();
  }

  /**
   * Goes to a place by address: the instruction, or the function.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Links.swift#CodePaneView.go
   * @upstream-differs no record's place: the records come with the code index (G141)
   */
  goTo(location: CodeLocation): void {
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
        range = { start: site.start, length: site.length };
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
   * @upstream-differs no record's place (G141)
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
    this.changed();
  }

  /** The line the C of the function on screen was left at, to scroll to; undefined for its top. */
  get topLineOfShownFunction(): number | undefined {
    const fn = this.selectedFunction;
    return fn === undefined ? undefined : this.topLines[fn.entry.description];
  }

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
    };
  }

  /**
   * Puts the screen's record back: the line each function was left at, then the place.
   *
   * @upstream ByteRipperApp/Fragments/CodeScreenWiring.swift#presentCodeScreen
   */
  present(record: Omit<CodeScreenState, "manifest">): void {
    if (record.topLines !== undefined) this.restoreTopLines(record.topLines);
    const place = record.place;
    const location: CodeLocation | undefined =
      place === undefined
        ? undefined
        : {
            function:
              place.function === undefined ? undefined : CodeAddress.fromHex(place.function),
            address:
              place.instruction === undefined ? undefined : CodeAddress.fromHex(place.instruction),
          };
    this.restore(location, record.selectedFunction, record.selectedInstruction, record.showsC);
  }

  // MARK: - Code read as it is shown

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
    this.changed();
    return load(entries)
      .catch(() => undefined)
      .then((read) => {
        // Read for the reading before: its functions are not this one's.
        if (this.disposed || this.readingGeneration !== generation) return;
        for (const each of toRead) this.functionsBeingRead.delete(each);
        if (read !== undefined) this.state.load(read);
        const stillPending = this.model.pendingFunctions;
        const missing = [...toRead].filter((each) => stillPending.has(each));
        for (const each of missing) this.functionsNotRead.add(each);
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

  /** Whether a read of the store is under way: the dump bar says so. */
  get isReading(): boolean {
    return this.functionsBeingRead.size > 0;
  }
}
