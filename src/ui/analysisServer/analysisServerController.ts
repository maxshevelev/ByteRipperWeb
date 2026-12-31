import type { CatalogModule } from "@/core/codeAnalysis/catalogClient";
import type { CatalogModuleState } from "@/core/codeAnalysis/catalogModuleOpening";
import type { CatalogFailure, CatalogRead } from "@/core/codeAnalysis/codeAnalysisShell";
import { L } from "@/core/localization/localization";
import type { CatalogPanelState } from "@/core/workspace/workspace";
import { type CodeAnalysisBridge, codeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import { desktopOwnWindows, ownWindowKind, windowLaunch } from "@/platform/desktop/desktopWindows";
import { restoringHere } from "@/state/agent/agentWindows";
import {
  SessionPanels,
  type SessionPanelsDependencies,
} from "@/state/analysisServer/sessionPanels";
import {
  type CodeAnalysisSnapshot,
  codeAnalysisStore,
  offersAnalysisServer,
} from "@/state/codeAnalysisStore";
import { openCatalogueCode, raiseCatalogueCode } from "@/state/openLinkedPart";
import { createStore, type Store } from "@/state/store";
import { reportAlert } from "@/state/workspaceStore";
import { type CatalogModuleOpened, codeAnalyses } from "@/tools/codeAnalysisSource";
import {
  type CatalogRow,
  CatalogTreeNode,
  catalogModuleWords,
  catalogRoots,
  catalogRows,
} from "@/ui/analysisServer/catalogTree";

/** What stands in the tree's place; `connection`, what the connection's state says. */
export type AnalysisServerMessage =
  | { readonly kind: "connection" }
  | { readonly kind: "reading" }
  | { readonly kind: "failure"; readonly failure: CatalogFailure };

/** The card beside the tree: the node chosen, and what has been read of it since. */
export interface AnalysisServerCard {
  readonly node: CatalogTreeNode;
  /** The node it stands under. */
  readonly parent: CatalogTreeNode | undefined;
  /** The firmware the server lists the module under, and the roots their names are read from. */
  readonly listed?:
    | { readonly ids: ReadonlySet<string>; readonly roots: readonly CatalogTreeNode[] }
    | undefined;
  /** Whether the module's code opens, and its description; undefined until read. */
  readonly read?: CatalogModuleState | undefined;
}

export interface AnalysisServerSnapshot {
  /** The message in place of the tree; undefined while the tree shows. */
  readonly message: AnalysisServerMessage | undefined;
  readonly rows: readonly CatalogRow[];
  /** The row chosen, by its key. */
  readonly chosen: string | undefined;
  /** The row to bring on screen, by its place: the one just chosen; undefined after a reload. */
  readonly reveal: number | undefined;
  /** The card of the row chosen; undefined shows what to do. */
  readonly card: AnalysisServerCard | undefined;
  /**
   * The module whose code is being opened, until its panel is up: its card shows the load.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.openingModule
   */
  readonly openingModule: string | undefined;
}

/** What a test stands in for: the shell, the connection and the pauses. */
export interface AnalysisServerDependencies {
  readonly bridge: () =>
    | Pick<CodeAnalysisBridge, "request" | "onCatalogue" | "onTranslations">
    | undefined;
  readonly location: Pick<Store<CodeAnalysisSnapshot>, "getSnapshot" | "subscribe">;
  /** A module read as its Code panel opens (`CodeAnalyses.catalogModule`). */
  readonly read: (module: string, call: string) => Promise<CatalogModuleOpened>;
  /** A panel the session kept, read again (`CodeAnalyses.restorePanel`). */
  readonly readPanel: SessionPanelsDependencies["read"];
  /** Runs `work` after so many seconds, unless what it answers is called first. */
  readonly after: (seconds: number, work: () => void) => () => void;
}

/** A read of the catalogue under way: let go, it says nothing. */
interface Reading {
  readonly call: string;
  cancelled: boolean;
  /** Settled once the read is over, answered or cancelled: what waiting for it waits on. */
  readonly ended: Promise<void>;
  readonly end: () => void;
}

let calls = 0;

/**
 * The Analysis Server tab: the connection's state, and the catalogue as a tree — board → firmware
 * → module, and "Unknown" last.
 *
 * The tree reads only what it shows. The boards and their firmware come with counts; a firmware's
 * modules, with their names and readiness, when the firmware is opened.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController
 * @upstream-differs the tab's state apart from its drawing: words are the view's, so that a change
 * of the language reads nothing again
 */
export class AnalysisServerController {
  private readonly deps: AnalysisServerDependencies;
  readonly store: Store<AnalysisServerSnapshot>;
  /** The tab's panels in the session. */
  readonly session: SessionPanels;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.roots */
  roots: readonly CatalogTreeNode[] = [];
  /** The branches open, by their rows' keys: one hidden by its board shut stays open under it. */
  private open: ReadonlySet<string> = new Set();
  private message: AnalysisServerMessage | undefined = { kind: "connection" };
  private chosen: string | undefined;
  private reveal: number | undefined;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.loading */
  private loading: Reading | undefined;
  /** The branches being read, to end with the tab. */
  private readonly branches = new Set<Reading>();
  /**
   * The catalogue on screen is the server's, read in full: bringing the tab forward again does not
   * read it again.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.catalogueShown
   */
  private catalogueShown = false;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.retry */
  private retry: (() => void) | undefined;
  /**
   * The read a change of the catalogue asked for, a moment after it: a run of changes is one read.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.feedRead
   */
  private feedRead: (() => void) | undefined;
  /**
   * A read again after a failed one, sooner first: 2 s, then twice as long each time up to a
   * minute.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.retryPause
   */
  private retryPause = 2;
  /**
   * The last read of the catalogue, or of an open branch, failed: the retry reads again, the open
   * branches with it.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.readFailed
   */
  private readFailed = false;
  /**
   * The node chosen before the catalogue was read again, until its branch is back.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.pendingChoice
   */
  private pendingChoice: string | undefined;
  /**
   * The server the catalogue on screen was read from.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.rootsServer
   */
  private rootsServer: string | undefined;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.card */
  private card: AnalysisServerCard | undefined;
  /**
   * The card's reads under way, and the pause before them.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.cardReads
   */
  private cardReads: Reading[] = [];
  private cardPause: (() => void) | undefined;
  /**
   * The reads of "Listed under", counted as they are asked, and the latest whose answer the card
   * shows: an answer asked before that one says less.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.listedAsked
   */
  private listedAsked = 0;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.listedShown */
  private listedShown = 0;
  /**
   * A read again of where the chosen module is listed, after a swap.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.listedRead
   */
  private listedRead: Reading | undefined;
  /**
   * The module an Open with Code is reading; the last asked for opens.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.openingTask
   */
  private opening: Reading | undefined;
  private openingModule: string | undefined;
  private heard: string | undefined;
  /** `offersCode` as the card was last shown with it. */
  private offered = true;
  private readonly stop: () => void;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.catalogueObserver */
  private readonly stopHearing: (() => void) | undefined;
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.translationsObserver */
  private readonly stopHearingTranslations: (() => void) | undefined;

  constructor(deps: AnalysisServerDependencies) {
    this.deps = deps;
    this.store = createStore<AnalysisServerSnapshot>({
      message: this.message,
      rows: [],
      chosen: undefined,
      reveal: undefined,
      card: undefined,
      openingModule: undefined,
    });
    this.session = new SessionPanels({
      read: deps.readPanel,
      storeHasAnswered: () => this.storeHasAnswered,
      stateIsKnown: () => stateIsKnown(deps.location),
    });
    this.heard = this.said();
    this.offered = this.offersCode;
    this.stop = deps.location.subscribe(() => {
      if (this.offersCode !== this.offered) {
        this.offered = this.offersCode;
        // What is being opened would end in an error about the bytes.
        if (!this.offered) this.stopOpening();
        this.showCard();
      }
      // The store changes for a settings' answer and a mirror's change too: those are not the
      // connection's.
      const now = this.said();
      if (now === this.heard) return;
      this.heard = now;
      this.locationChanged();
    });
    this.stopHearing = deps.bridge()?.onCatalogue(() => {
      this.catalogueMayHaveChanged();
      this.session.openWaitingPanels();
    });
    this.stopHearingTranslations = deps.bridge()?.onTranslations(() => {
      this.reloadCardDescription();
    });
    this.showState();
  }

  /** The tab closed: its reads end, and nothing is read again, or opened. */
  close(): void {
    this.stopOpening();
    this.session.dropWaitingPanels();
    this.stop();
    this.stopHearing?.();
    this.stopHearingTranslations?.();
    this.retry?.();
    this.feedRead?.();
    for (const reading of [...this.branches, ...(this.loading ? [this.loading] : [])]) {
      this.cancel(reading);
    }
    this.loading = undefined;
    this.endCardReads();
  }

  /**
   * The tab was brought forward. The catalogue is read only when the tab is not showing it
   * already — the first time, after a failure — and not while a read is under way.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.refresh
   */
  refresh(): void {
    this.showState();
    if (!this.catalogueShown && this.loading === undefined) this.loadCatalogue();
  }

  // MARK: - A module's code

  /**
   * The module's code in a panel over the catalogue: its panel raised where it was left, or its
   * code read and opened; a failure is said.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.open
   */
  openCode(module: string): void {
    if (!this.offersCode) return;
    if (raiseCatalogueCode(module)) {
      this.stopOpening();
      return;
    }
    // Asked for again while it loads: it goes on.
    if (module === this.openingModule) return;
    this.stopOpening();
    const reading = this.begin();
    this.opening = reading;
    this.showOpening(module);
    void this.deps
      .read(module, reading.call)
      .catch((error: unknown): CatalogModuleOpened => {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, failure: { kind: "unreadable", message } };
      })
      .then((read) => {
        if (reading.cancelled) return;
        this.opening = undefined;
        try {
          if (read.ok) openCatalogueCode(read);
        } finally {
          // However it went: a bar left up would keep the module from being asked for again.
          this.stopOpening();
        }
        if (read.ok) return;
        // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.presentFailure
        reportAlert(
          L("The module's code could not be opened"),
          catalogModuleWords(read.failure),
          "problem"
        );
      });
  }

  /**
   * Whether a module's code can be asked for from the catalogue at all: not where the server gives
   * out no modules.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.offersCode
   */
  private get offersCode(): boolean {
    return this.deps.location.getSnapshot().status?.withholdsModules !== true;
  }

  /**
   * The load is over, done or let go.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.stopOpening
   */
  stopOpening(): void {
    if (this.opening !== undefined) this.cancel(this.opening);
    this.opening = undefined;
    this.showOpening(undefined);
  }

  /** The bar on the card, while the card is the module's being opened. */
  private showOpening(module: string | undefined): void {
    if (module === this.openingModule) return;
    this.openingModule = module;
    this.store.update((state) => ({ ...state, openingModule: module }));
  }

  // MARK: - The connection

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.isConnected */
  private get isConnected(): boolean {
    return this.deps.location.getSnapshot().status?.state.kind === "connected";
  }

  /** The server is out of reach, or being reached: it may be back in a moment. */
  private get isAway(): boolean {
    const kind = this.deps.location.getSnapshot().status?.state.kind;
    return kind === "unreachable" || kind === "connecting";
  }

  /**
   * The server, or with none set the copy on this PC, says what there is; while it is being
   * reached, its list is being copied or it is out of reach, nobody does.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.storeHasAnswered
   */
  private get storeHasAnswered(): boolean {
    const { status } = this.deps.location.getSnapshot();
    return (this.isConnected && status?.copyingList !== true) || status?.state.kind === "local";
  }

  /** The connection's state in one string, to tell a change of it from any other. */
  private said(): string {
    const { status } = this.deps.location.getSnapshot();
    return JSON.stringify([status?.state, status?.doubtful, status?.copyingList]);
  }

  /** The server the settings read now; undefined while none is known, or none has a token. */
  private serverRead(): string | undefined {
    const { settings, status } = this.deps.location.getSnapshot();
    if (settings === undefined || status === undefined || status.state.kind === "local") {
      return undefined;
    }
    return settings.choice === "byteripper" ? "byteripper" : `own ${settings.serverAddress}`;
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.locationChanged */
  private locationChanged(): void {
    // Another server's boards are not this one's, nor are their ids.
    const server = this.serverRead();
    if (server !== undefined && server !== this.rootsServer) {
      if (this.rootsServer !== undefined) {
        if (this.loading !== undefined) this.cancel(this.loading);
        this.loading = undefined;
        this.catalogueShown = false;
        this.swap([], new Set());
      }
      this.rootsServer = server;
    }
    if (this.isConnected) this.retryPause = 2;
    else this.catalogueShown = false;
    this.showState();
    // Not one under way: the end of the list's copying is told of too.
    if (this.isConnected && this.loading === undefined && !this.catalogueShown) {
      this.loadCatalogue();
    }
    if (this.isConnected && this.storeHasAnswered) this.session.openWaitingPanels();
  }

  /**
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showState
   */
  private showState(): void {
    if (this.isAway) this.keepTree();
    else if (!this.isConnected) this.showMessage({ kind: "connection" });
    else if (this.message !== undefined && this.roots.length > 0) this.showTree();
  }

  /**
   * The server is away, maybe for seconds: the tree on screen stays, with its branches and its
   * choice, and the state line says what is wrong. The catalogue is read again in place once
   * connected. With no tree, the state in its place.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.keepTree
   */
  private keepTree(): void {
    if (this.message !== undefined || this.roots.length === 0) {
      this.showMessage({ kind: "connection" });
      return;
    }
    if (this.loading !== undefined) this.cancel(this.loading);
    this.loading = undefined;
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showMessage */
  private showMessage(message: AnalysisServerMessage): void {
    if (this.loading !== undefined) this.cancel(this.loading);
    this.loading = undefined;
    this.message = message;
    this.draw();
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showTree */
  private showTree(): void {
    this.message = undefined;
    this.draw();
  }

  /**
   * A failed read is tried again by itself, while the connection holds.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.retryLater
   */
  private retryLater(): void {
    this.retry?.();
    const pause = this.retryPause;
    this.retryPause = Math.min(pause * 2, 60);
    this.retry = this.deps.after(pause, () => {
      if (this.isConnected && this.readFailed && this.loading === undefined) this.loadCatalogue();
    });
  }

  /**
   * The server's feed said the catalogue may have changed. A tab showing it reads it again, in
   * place; one showing a failed read tries again now.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.catalogueMayHaveChanged
   */
  catalogueMayHaveChanged(): void {
    if (!this.catalogueShown && !this.isConnected) return;
    // A read already on its way starts after this change, so it shows it: put off instead, it
    // would never start under a feed that does not rest.
    if (this.feedRead !== undefined) return;
    let stopped = false;
    const pause = this.deps.after(1, () => {
      void (async () => {
        // Nor is a read under way cut short: it is let end, then read again.
        while (this.loading !== undefined && !stopped) await this.loading.ended;
        if (stopped) return;
        this.feedRead = undefined;
        if (this.catalogueShown || this.isConnected) this.loadCatalogue();
      })();
    });
    this.feedRead = () => {
      stopped = true;
      pause();
    };
  }

  // MARK: - The catalogue

  private begin(): Reading {
    calls += 1;
    let end = () => {};
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    return { call: `catalogue-${calls}`, cancelled: false, ended, end };
  }

  private cancel(reading: Reading): void {
    reading.cancelled = true;
    reading.end();
    this.branches.delete(reading);
    void this.deps
      .bridge()
      ?.request({ op: "cancel", call: reading.call })
      .catch(() => undefined);
  }

  /** One question; a refusal the shell did not word is a failure as any other. */
  private async ask<T>(question: () => Promise<CatalogRead<T>>): Promise<CatalogRead<T>> {
    try {
      return await question();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, failure: { kind: "other", message } };
    }
  }

  /** The modules of a branch, asked under `call`. */
  private readModules(
    bridge: Pick<CodeAnalysisBridge, "request">,
    node: CatalogTreeNode,
    call: string
  ): Promise<CatalogRead<readonly CatalogModule[]>> {
    const { kind } = node;
    return this.ask(() =>
      kind.kind === "firmware"
        ? bridge.request({ op: "catalog", ask: "firmware", id: kind.firmware.id, call })
        : bridge.request({ op: "catalog", ask: "unknown", call })
    );
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.loadCatalogue */
  loadCatalogue(): void {
    const bridge = this.deps.bridge();
    if (bridge === undefined || !this.isConnected) return;
    if (this.loading !== undefined) this.cancel(this.loading);
    this.loading = undefined;
    if (this.roots.length === 0) this.showMessage({ kind: "reading" });
    const reading = this.begin();
    this.loading = reading;
    void this.read(bridge, reading)
      .catch((error: unknown) => {
        // An answer that could not be drawn is a failed read, not one that never ends.
        if (reading.cancelled) return;
        this.loading = undefined;
        const message = error instanceof Error ? error.message : String(error);
        this.failed({ kind: "other", message });
      })
      .finally(reading.end);
  }

  private async read(bridge: Pick<CodeAnalysisBridge, "request">, reading: Reading): Promise<void> {
    const { call } = reading;
    const overview = await this.ask(() => bridge.request({ op: "catalog", ask: "overview", call }));
    // A read a later one replaced says nothing: the later one draws the tab.
    if (reading.cancelled) return;
    if (!overview.ok) {
      this.loading = undefined;
      this.failed(overview.failure);
      return;
    }
    const roots = catalogRoots(overview.value);
    // The modules of every branch open now are read before the tree changes, so the swap shows no
    // "Reading the modules…" and reads nothing more on screen.
    const open = this.openBranches();
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.containers
    for (const { node, open: wasOpen } of catalogRows(roots, open)) {
      if (!node.loadsModules || !wasOpen) continue;
      const modules = await this.readModules(bridge, node, call);
      if (reading.cancelled) return;
      if (modules.ok) node.children = CatalogTreeNode.modules(modules.value);
    }
    this.loading = undefined;
    this.catalogueShown = true;
    this.readFailed = false;
    this.retryPause = 2;
    // A branch the person opened during the reads opens again too; its modules are read as it
    // opens, as at any time.
    this.swap(roots, new Set([...open, ...this.openBranches()]));
  }

  private failed(failure: CatalogFailure): void {
    if (failure.kind === "otherVersion") {
      this.catalogueShown = false;
      this.roots = [];
      this.showMessage({ kind: "failure", failure });
      return;
    }
    this.readFailed = true;
    // A tree on screen stays as it is, branches, choice and scroll, while the read is tried again:
    // a blip of the network does not take the person's place away. Only a read with nothing to
    // show puts up the reason. So does one kept while the server was away, unless the server now
    // refuses this token, or keeps no catalogue.
    const isRefused =
      failure.kind === "noCatalogue" || (failure.kind === "other" && failure.refusesToken === true);
    if (
      !this.catalogueShown &&
      (this.message !== undefined || this.roots.length === 0 || isRefused)
    ) {
      this.roots = [];
      this.showMessage({ kind: "failure", failure });
    }
    this.retryLater();
  }

  /**
   * The tree becomes `roots` in one step: the branches that were open open again, the node chosen
   * is chosen again, the scroll stays. The card is left as it is when the node chosen is the same
   * and says the same; otherwise it is drawn for what is chosen now.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.swap
   */
  private swap(roots: readonly CatalogTreeNode[], open: ReadonlySet<string>): void {
    const chosen = this.pendingChoice ?? this.chosen;
    const before = this.chosenNode()?.signature;
    this.roots = roots;
    this.message = undefined;
    this.reopen(open);
    this.chosen = undefined;
    this.reveal = undefined;
    const found =
      chosen !== undefined && catalogRows(roots, this.open).some((row) => row.key === chosen);
    if (found) this.chosen = chosen;
    this.pendingChoice = found ? undefined : chosen;
    this.draw();
    const node = this.chosenNode();
    if (this.pendingChoice !== undefined) this.chooseAgain();
    else if (node === undefined || node.signature !== before) this.showCard();
    // The same module, saying the same: a link may still have changed where the catalogue lists
    // it, which only its reads say.
    else if (node.kind.kind === "module") this.listAgain(node.kind.module);
  }

  private chosenNode(): CatalogTreeNode | undefined {
    if (this.chosen === undefined) return undefined;
    return catalogRows(this.roots, this.open).find((row) => row.key === this.chosen)?.node;
  }

  /**
   * The branches open now, to open again after a reload.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.openFirmware
   */
  private openBranches(): Set<string> {
    return new Set(
      catalogRows(this.roots, this.open)
        .filter((row) => row.open)
        .map((row) => row.key)
    );
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.reopen */
  private reopen(open: ReadonlySet<string>): void {
    this.open = open;
    for (const row of catalogRows(this.roots, open)) {
      if (row.open && row.node.loadsModules) this.loadModules(row.node);
    }
  }

  /**
   * A firmware's or "Unknown"'s modules, read the first time it is opened.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.loadModules
   */
  private loadModules(node: CatalogTreeNode): void {
    const bridge = this.deps.bridge();
    if (node.children !== undefined || node.isLoading) return;
    node.loadingChild = new CatalogTreeNode({ kind: "placeholder", failure: undefined });
    // With the server away, they are read with the catalogue once it is back.
    if (bridge === undefined || !this.isConnected) return;
    node.isLoading = true;
    const reading = this.begin();
    this.branches.add(reading);
    void this.readModules(bridge, node, reading.call).then((modules) => {
      if (reading.cancelled) return;
      this.branches.delete(reading);
      node.isLoading = false;
      node.loadingChild = undefined;
      if (modules.ok) {
        node.children = CatalogTreeNode.modules(modules.value);
      } else {
        node.loadingChild = new CatalogTreeNode({ kind: "placeholder", failure: modules.failure });
        // Read again with the catalogue, the branch open as it is.
        this.readFailed = true;
        this.retryLater();
      }
      this.draw();
      this.chooseAgain();
    });
  }

  // MARK: - The rows

  /**
   * Opens a branch or shuts it. A row chosen inside a branch shut is chosen no more.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.outlineViewItemWillExpand
   */
  toggle(row: CatalogRow): void {
    if (!row.node.isContainer) return;
    const open = new Set(this.open);
    if (!open.delete(row.key)) open.add(row.key);
    this.open = open;
    if (open.has(row.key) && row.node.loadsModules) this.loadModules(row.node);
    this.draw();
  }

  /**
   * The person chose a row: whatever was waiting to be chosen again is dropped.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.outlineViewSelectionDidChange
   */
  choose(key: string): void {
    this.pendingChoice = undefined;
    this.chooseRow(key);
  }

  private chooseRow(key: string): void {
    const same = this.chosen === key;
    this.chosen = key;
    this.reveal = catalogRows(this.roots, this.open).findIndex((row) => row.key === key);
    this.draw();
    if (!same) this.showCard();
  }

  /** ↑ (-1) or ↓ (1): the row beside the one chosen; the first or the last when none is. */
  walk(step: 1 | -1): void {
    const { rows } = this.store.getSnapshot();
    const at = rows.findIndex((row) => row.key === this.chosen);
    const next = rows[at < 0 ? (step > 0 ? 0 : rows.length - 1) : at + step];
    if (next !== undefined) this.choose(next.key);
  }

  /** → opens the branch chosen; ← shuts it, or goes up to the branch the row stands in. */
  side(right: boolean): boolean {
    const row = this.store.getSnapshot().rows.find((one) => one.key === this.chosen);
    if (row === undefined) return false;
    if (row.node.isContainer && row.open !== right) this.toggle(row);
    else if (!right && row.parent !== undefined) this.choose(row.parent);
    return true;
  }

  /**
   * Chooses again the node chosen before a reload, once its row is back; while the branch it
   * stands in is still being read, waits for it, and when the node is gone, chooses nothing.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.chooseAgain
   */
  private chooseAgain(): void {
    const key = this.pendingChoice;
    if (key === undefined) return;
    const rows = catalogRows(this.roots, this.open);
    if (rows.some((row) => row.key === key)) {
      this.pendingChoice = undefined;
      this.chooseRow(key);
      return;
    }
    if (rows.some((row) => row.node.isLoading && key.startsWith(`${row.key}/`))) {
      this.showCard();
      return;
    }
    this.pendingChoice = undefined;
    this.showCard();
  }

  // MARK: - The card

  /**
   * The card of the node chosen: what the tree already knows at once, and for a module what has
   * to be read — where it is listed, its description, whether its code opens from here.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showCard
   * @upstream-differs the state of the module's code is asked for where the server gives out no
   * modules too: one request brings it with the description, and the card shows none of it. The
   * wait for a list still being copied is the shell's (`CodeAnalysisLocation.listCopied`)
   */
  private showCard(): void {
    this.endCardReads();
    const rows = catalogRows(this.roots, this.open);
    const row = rows.find((one) => one.key === this.chosen);
    this.card =
      row === undefined
        ? undefined
        : { node: row.node, parent: rows.find((one) => one.key === row.parent)?.node };
    this.draw();
    if (row?.node.kind.kind !== "module") return;
    const { module } = row.node.kind.module;
    this.listedAsked += 1;
    const asked = this.listedAsked;
    // A moment's pause first: a run of arrow keys through a firmware's modules reads only the one
    // it stops at.
    this.cardPause = this.deps.after(0.15, () => {
      const bridge = this.deps.bridge();
      if (bridge === undefined) return;
      const { roots } = this;
      const reading = this.begin();
      const state: Promise<CatalogModuleState> = bridge
        .request({ op: "catalogModule", module, call: reading.call })
        // Nobody said it cannot be opened.
        .catch(() => ({ opens: "ready" }));
      const listing = this.isConnected ? this.begin() : undefined;
      this.cardReads = listing === undefined ? [reading] : [reading, listing];
      const listed = listing === undefined ? undefined : this.firmwareIDs(bridge, module, listing);
      void Promise.all([listed, state]).then(([ids, read]) => {
        if (reading.cancelled || this.card === undefined) return;
        this.cardReads = [];
        this.card = {
          ...this.card,
          read,
          listed: ids !== undefined && this.showsListed(asked) ? { ids, roots } : this.card.listed,
        };
        this.draw();
        this.reloadCardDescription();
      });
    });
  }

  /**
   * The translations of the chosen module's description, as the server has them now.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.reloadCardDescription
   */
  private reloadCardDescription(): void {
    const kind = this.card?.node.kind;
    const bridge = this.deps.bridge();
    // Before the card's own read has answered there is nothing to put another text in place of.
    if (kind?.kind !== "module" || this.card?.read === undefined || bridge === undefined) return;
    const { module } = kind.module;
    const reading = this.begin();
    this.cardReads.push(reading);
    void bridge
      .request({ op: "catalogDescription", module, call: reading.call })
      .then((description) => {
        const { card } = this;
        if (reading.cancelled || card?.read === undefined) return;
        this.card = { ...card, read: { ...card.read, description } };
        this.draw();
      })
      // What the card shows stays.
      .catch(() => undefined)
      .finally(reading.end);
  }

  /**
   * The card on screen is the chosen module's and stays, its own reads running: only where the
   * catalogue lists the module is read again, after a swap.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showCard
   */
  private listAgain({ module }: CatalogModule): void {
    if (this.listedRead !== undefined) this.cancel(this.listedRead);
    this.listedRead = undefined;
    this.listedAsked += 1;
    const asked = this.listedAsked;
    const bridge = this.deps.bridge();
    if (bridge === undefined || !this.isConnected) return;
    const { roots } = this;
    const reading = this.begin();
    this.listedRead = reading;
    void this.firmwareIDs(bridge, module, reading).then((ids) => {
      if (reading.cancelled) return;
      this.listedRead = undefined;
      if (ids === undefined || this.card === undefined || !this.showsListed(asked)) return;
      this.card = { ...this.card, listed: { ids, roots } };
      this.draw();
    });
  }

  /**
   * Whether the answer to the read of "Listed under" counted `asked` is to be shown: none asked
   * after it has been. It is then the one shown.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showListed
   */
  private showsListed(asked: number): boolean {
    if (asked <= this.listedShown) return false;
    this.listedShown = asked;
    return true;
  }

  /** The ids of the firmware a module is listed under; undefined when that could not be read. */
  private async firmwareIDs(
    bridge: Pick<CodeAnalysisBridge, "request">,
    module: string,
    { call }: Reading
  ): Promise<ReadonlySet<string> | undefined> {
    const read = await this.ask(() =>
      bridge.request({ op: "catalog", ask: "module", id: module, call })
    );
    return read.ok ? new Set(read.value) : undefined;
  }

  private endCardReads(): void {
    this.cardPause?.();
    this.cardPause = undefined;
    for (const reading of this.cardReads) this.cancel(reading);
    if (this.listedRead !== undefined) this.cancel(this.listedRead);
    this.cardReads = [];
    this.listedRead = undefined;
  }

  private draw(): void {
    const rows = catalogRows(this.roots, this.open);
    if (this.chosen !== undefined && !rows.some((row) => row.key === this.chosen)) {
      this.chosen = undefined;
      this.reveal = undefined;
      // Draws again, the choice gone.
      this.showCard();
      return;
    }
    this.store.update(() => ({
      message: this.message,
      rows,
      chosen: this.chosen,
      reveal: this.reveal,
      card: this.card,
      openingModule: this.openingModule,
    }));
  }
}

let shared: AnalysisServerController | undefined;

/**
 * The tab's one controller: the page is the tab, and lives as long.
 *
 * @web-only upstream's window holds its view controller
 */
export function analysisServerController(): AnalysisServerController {
  shared ??= new AnalysisServerController({
    bridge: codeAnalysisBridge,
    location: codeAnalysisStore,
    read: (module, call) =>
      codeAnalyses().catalogModule?.(module, call) ??
      Promise.resolve({ ok: false, failure: { kind: "noAnalysis" } }),
    readPanel: (state) =>
      codeAnalyses().restorePanel?.(state) ?? Promise.resolve({ atHand: false }),
    after: (seconds, work) => {
      const timer = setTimeout(work, seconds * 1000);
      return () => clearTimeout(timer);
    },
  });
  return shared;
}

/**
 * Window ▸ Analysis Server, and a click on the toolbar's cloud: the app's one tab of the server's
 * catalogue, made or brought forward by the shell. Nothing without a token, nor in a browser, which
 * has no server.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAnalysisServerWindow
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerWindowController.swift#AnalysisServerWindowController.present
 */
export function showAnalysisServer(): void {
  if (!offersAnalysisServer()) return;
  if (ownWindowKind() === "analysisServer") analysisServerController().refresh();
  else desktopOwnWindows()?.open("analysisServer", {});
}

/** Settles once `location` has the connection's state, as the main process says it. */
function stateIsKnown(location: AnalysisServerDependencies["location"]): Promise<void> {
  const isKnown = () => location.getSnapshot().status !== undefined;
  if (isKnown()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = location.subscribe(() => {
      if (!isKnown()) return;
      stop();
      resolve();
    });
  });
}

/** How often the tab's panels are looked at for what the workspace keeps of them. */
const RECORD_INTERVAL_MS = 2000;

/** What the shell was last told of the tab's panels; undefined until the session's are back. */
let toldPanels: string | undefined;

/**
 * Tells the shell the tab's panels as they stand, which the workspace and an open project keep with
 * the tab; nothing where they are what it was told last, or while the session's are not back yet.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRecorder.swift#WorkspaceRecorder.snapshot
 */
export async function recordServerPanels(): Promise<void> {
  if (toldPanels === undefined) return;
  const codePanels = analysisServerController().session.sessionPanels() ?? [];
  const text = JSON.stringify(codePanels);
  if (text === toldPanels) return;
  toldPanels = text;
  await desktopOwnWindows()?.setState?.({ codePanels });
}

/**
 * The tab up: the panels the workspace kept come back, once, and what stands is recorded from then
 * on; brought forward from another page, what failed to be read is asked for again.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.restoreAppTabs
 */
export function startAnalysisServerWindow(): () => void {
  if (toldPanels === undefined) {
    // The shell checked what it handed over (`desktop/ownState.cjs`).
    const shown = windowLaunch()?.show as
      | { readonly codePanels?: readonly CatalogPanelState[] }
      | undefined;
    const kept = shown?.codePanels ?? [];
    toldPanels = JSON.stringify(kept);
    const { session } = analysisServerController();
    session.restorePanels(kept);
    // An agent's call waits for the panels coming back (`Runner.restoring`) — once the shell has
    // said how the server stands, their first reading through. One left waiting for the server
    // is over for this: no call is held for a server that does not answer.
    restoringHere(session.panelsReading ?? Promise.resolve());
  }
  const timer = setInterval(() => {
    void recordServerPanels().catch(() => undefined);
  }, RECORD_INTERVAL_MS);
  const stopHearing = desktopOwnWindows()?.onShow(() => analysisServerController().refresh());
  return () => {
    clearInterval(timer);
    stopHearing?.();
  };
}

/** The tab's one controller and what it told forgotten, for a test. */
export function resetAnalysisServerForTesting(): void {
  shared?.close();
  shared = undefined;
  toldPanels = undefined;
}
