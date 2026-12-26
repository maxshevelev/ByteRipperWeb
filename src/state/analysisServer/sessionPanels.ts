import { type Bookmark, rowContaining } from "@/core/bookmarks/bookmarkStore";
import { readJSON } from "@/core/codeAnalysis/json";
import { AnalysisManifest } from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";
import type { CatalogPanelState } from "@/core/workspace/workspace";
import { bookmarksIn, bookmarksStore } from "@/state/bookmarksStore";
import { codeModuleOf, codeScreenOf, codeScreenRecord, showsCode } from "@/state/codeScreen";
import { catalogueCodePanel, reopenCatalogueCode } from "@/state/openLinkedPart";
import type { PartId } from "@/state/paneId";
import { workspaceStore } from "@/state/workspaceStore";
import type { CatalogPanelRead } from "@/tools/codeAnalysisSource";

/** What a test stands in for: the store, and whether whoever keeps the analyses has answered. */
export interface SessionPanelsDependencies {
  readonly read: (state: CatalogPanelState) => Promise<CatalogPanelRead>;
  readonly storeHasAnswered: () => boolean;
  /**
   * Settles once the shell has said whether a server is set and how it stands.
   *
   * @web-only upstream knows it from the start, in the process that shows the tab
   */
  readonly stateIsKnown: () => Promise<void>;
}

/**
 * The Analysis Server tab's panels in the session: each is written as its module's SHA-256, its
 * code screen and its marks, and its bytes are read again from the analysis store.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController
 * @upstream-differs an object of its own beside the tab's controller, where upstream extends it
 */
export class SessionPanels {
  private readonly deps: SessionPanelsDependencies;
  /**
   * The session's panels whose modules are not at hand yet.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.waitingPanels
   */
  waitingPanels: readonly CatalogPanelState[] = [];
  /**
   * The reading of the waiting panels under way; settles when it has ended or been let go.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.panelsReading
   */
  panelsReading: Promise<void> | undefined;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.panelsAskedAgain */
  private panelsAskedAgain = false;
  /**
   * The panels whose analysis is gone, open on their bytes, with what the session kept of each.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.shownAsBytes
   */
  private readonly shownAsBytes = new Map<PartId, CatalogPanelState>();
  /** What the reading under way was begun for: another once the panels were dropped. */
  private generation = 0;

  constructor(deps: SessionPanelsDependencies) {
    this.deps = deps;
  }

  /**
   * The panels as they stand, in the dock's order, then those still waiting for the server.
   * Undefined for a tab with none.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.sessionPanels
   */
  sessionPanels(): readonly CatalogPanelState[] | undefined {
    const { dock, parts } = workspaceStore.getSnapshot();
    const docked = dock.panels.map((id) => ({ id, part: `part:${id}` as PartId }));
    // A panel closed, or moved to a tab of its own, is not kept alive here.
    for (const part of this.shownAsBytes.keys()) {
      if (!docked.some((one) => one.part === part)) this.shownAsBytes.delete(part);
    }
    const states: CatalogPanelState[] = [];
    for (const { id, part } of docked) {
      const pane = parts[part];
      if (pane === undefined || pane.origin !== undefined) continue;
      const bookmarks = bookmarksIn(bookmarksStore.getSnapshot(), part).map(({ row, name }) => ({
        row,
        name,
      }));
      const isRaised = dock.expanded === id;
      const held = this.shownAsBytes.get(part);
      if (showsCode(pane.code)) {
        const module = codeModuleOf(pane.code);
        const code = codeScreenRecord(pane.code);
        if (module === undefined || code === undefined) continue;
        states.push({ module, code, bookmarks, isRaised });
      } else if (held !== undefined) {
        states.push({ ...held, bookmarks, isRaised });
      }
    }
    for (const waiting of this.waitingPanels) {
      if (states.some((one) => one.module === waiting.module)) continue;
      states.push(dock.expanded === undefined ? waiting : { ...waiting, isRaised: false });
    }
    return states.length === 0 ? undefined : states;
  }

  /**
   * Brings the session's panels back. One at hand on this PC comes back as it was, up or as a
   * pill; one that is not waits for the server and then comes as a pill, not over what the reader
   * is doing.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.restorePanels
   */
  restorePanels(states: readonly CatalogPanelState[]): void {
    const waiting = this.waitingPanels;
    this.waitingPanels = [
      ...waiting,
      ...states.filter((state) => !waiting.some((one) => one.module === state.module)),
    ];
    this.openWaitingPanels(true);
  }

  /**
   * Tries what is waiting, again whenever the server answers.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.openWaitingPanels
   */
  openWaitingPanels(asTheyWere = false): void {
    if (this.waitingPanels.length === 0) return;
    if (this.panelsReading !== undefined) {
      this.panelsAskedAgain = true;
      return;
    }
    const { generation } = this;
    this.panelsReading = (async () => {
      await this.deps.stateIsKnown();
      if (generation !== this.generation) return;
      for (const state of this.waitingPanels) {
        // Before the read: one that failed while still connecting says nothing of what the server
        // keeps.
        const answered = this.deps.storeHasAnswered();
        const read = await this.deps.read(state).catch((): CatalogPanelRead => ({ atHand: false }));
        if (generation !== this.generation) return;
        this.open(state, read, answered && this.deps.storeHasAnswered(), asTheyWere);
      }
      this.panelsReading = undefined;
      if (!this.panelsAskedAgain) return;
      this.panelsAskedAgain = false;
      this.openWaitingPanels();
    })();
  }

  /**
   * The tab is closing: nothing is waited for any more.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.dropWaitingPanels
   */
  dropWaitingPanels(): void {
    this.generation += 1;
    this.panelsReading = undefined;
    this.panelsAskedAgain = false;
    this.waitingPanels = [];
    this.shownAsBytes.clear();
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.open */
  private open(
    state: CatalogPanelState,
    read: CatalogPanelRead,
    answered: boolean,
    asItWas: boolean
  ): void {
    const isThis = (one: CatalogPanelState) => one.module === state.module;
    const done = () => {
      this.waitingPanels = this.waitingPanels.filter((one) => !isThis(one));
    };
    if (!this.waitingPanels.some(isThis)) return;
    // Opened by the reader meanwhile: that panel is the one.
    if (catalogueCodePanel(state.module) !== undefined) {
      done();
      return;
    }
    if (!read.atHand) return;
    const { analysis, bytes } = read;
    // Gone only when whoever keeps the analyses has answered.
    if (analysis === undefined && (read.mayComeBack || !answered)) return;
    done();
    const { expanded } = workspaceStore.getSnapshot().dock;
    const part = reopenCatalogueCode({
      bytes,
      name: moduleName(state) ?? state.module,
      screen: analysis === undefined ? undefined : codeScreenOf(state.code, analysis),
      marks: restorableMarks(state.bookmarks, bytes.length),
      raising: asItWas && read.wasHere && state.isRaised && expanded === undefined,
    });
    if (analysis === undefined) this.shownAsBytes.set(part, state);
  }
}

/**
 * The marks that lie within `size` bytes, each at the start of its row.
 *
 * @upstream Packages/Workspace/Sources/Workspace/PaneRestore.swift#[BookmarkState].restorable
 */
function restorableMarks(marks: readonly Bookmark[], size: number): readonly Bookmark[] {
  return marks
    .filter((mark) => mark.row < size)
    .map(({ row, name }) => ({ row: rowContaining(row), name }));
}

/**
 * The module's name, as the manifest the screen was drawn from has it.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#CatalogPanelState.moduleName
 */
function moduleName(state: CatalogPanelState): string | undefined {
  try {
    const { name } = AnalysisManifest.decode(readJSON(encodeUtf8(state.code.manifest)), "$").module;
    return name === "" ? undefined : name;
  } catch {
    return undefined;
  }
}
