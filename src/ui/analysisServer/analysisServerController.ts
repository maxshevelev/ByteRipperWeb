import type { CatalogModule } from "@/core/codeAnalysis/catalogClient";
import type { CatalogFailure, CatalogRead } from "@/core/codeAnalysis/codeAnalysisShell";
import { type CodeAnalysisBridge, codeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import { desktopOwnWindows, ownWindowKind } from "@/platform/desktop/desktopWindows";
import { type CodeAnalysisSnapshot, codeAnalysisStore } from "@/state/codeAnalysisStore";
import { createStore, type Store } from "@/state/store";
import {
  type CatalogRow,
  CatalogTreeNode,
  catalogRoots,
  catalogRows,
} from "@/ui/analysisServer/catalogTree";

/** What stands in the tree's place; `connection`, what the connection's state says. */
export type AnalysisServerMessage =
  | { readonly kind: "connection" }
  | { readonly kind: "reading" }
  | { readonly kind: "failure"; readonly failure: CatalogFailure };

export interface AnalysisServerSnapshot {
  /** The message in place of the tree; undefined while the tree shows. */
  readonly message: AnalysisServerMessage | undefined;
  readonly rows: readonly CatalogRow[];
  /** The row chosen, by its key. */
  readonly chosen: string | undefined;
  /** The row to bring on screen, by its place: the one just chosen; undefined after a reload. */
  readonly reveal: number | undefined;
}

/** What a test stands in for: the shell, the connection and the pauses. */
export interface AnalysisServerDependencies {
  readonly bridge: () => Pick<CodeAnalysisBridge, "request"> | undefined;
  readonly location: Pick<Store<CodeAnalysisSnapshot>, "getSnapshot" | "subscribe">;
  /** Runs `work` after so many seconds, unless what it answers is called first. */
  readonly after: (seconds: number, work: () => void) => () => void;
}

/** A read of the catalogue under way: let go, it says nothing. */
interface Reading {
  readonly call: string;
  cancelled: boolean;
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
  private heard: string | undefined;
  private readonly stop: () => void;

  constructor(deps: AnalysisServerDependencies) {
    this.deps = deps;
    this.store = createStore<AnalysisServerSnapshot>({
      message: this.message,
      rows: [],
      chosen: undefined,
      reveal: undefined,
    });
    this.heard = this.said();
    this.stop = deps.location.subscribe(() => {
      // The store changes for a settings' answer and a mirror's change too: those are not the
      // connection's.
      const now = this.said();
      if (now === this.heard) return;
      this.heard = now;
      this.locationChanged();
    });
    this.showState();
  }

  /** The tab closed: its reads end, and nothing is read again. */
  close(): void {
    this.stop();
    this.retry?.();
    for (const reading of [...this.branches, ...(this.loading ? [this.loading] : [])]) {
      this.cancel(reading);
    }
    this.loading = undefined;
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

  // MARK: - The connection

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.isConnected */
  private get isConnected(): boolean {
    return this.deps.location.getSnapshot().status?.state.kind === "connected";
  }

  /** The connection's state in one string, to tell a change of it from any other. */
  private said(): string {
    const { status } = this.deps.location.getSnapshot();
    return JSON.stringify([status?.state, status?.doubtful]);
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.locationChanged */
  private locationChanged(): void {
    const wasShowingTree = this.message === undefined;
    if (this.isConnected) this.retryPause = 2;
    else this.catalogueShown = false;
    this.showState();
    if (this.isConnected && (!wasShowingTree || this.roots.length === 0)) this.loadCatalogue();
  }

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showState */
  private showState(): void {
    if (!this.isConnected) this.showMessage({ kind: "connection" });
    else if (this.message !== undefined && this.roots.length > 0) this.showTree();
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

  // MARK: - The catalogue

  private begin(): Reading {
    calls += 1;
    return { call: `catalogue-${calls}`, cancelled: false };
  }

  private cancel(reading: Reading): void {
    reading.cancelled = true;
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
    void this.read(bridge, reading).finally(() => {
      if (this.loading === reading) this.loading = undefined;
    });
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
    // show puts up the reason.
    if (!this.catalogueShown) {
      this.roots = [];
      this.showMessage({ kind: "failure", failure });
    }
    this.retryLater();
  }

  /**
   * The tree becomes `roots` in one step: the branches that were open open again, the node chosen
   * is chosen again, the scroll stays.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.swap
   */
  private swap(roots: readonly CatalogTreeNode[], open: ReadonlySet<string>): void {
    const chosen = this.pendingChoice ?? this.chosen;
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
    if (this.pendingChoice !== undefined) this.chooseAgain();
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
    if (bridge === undefined || !this.isConnected) return;
    node.isLoading = true;
    node.loadingChild = new CatalogTreeNode({ kind: "placeholder", failure: undefined });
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
    this.chosen = key;
    this.reveal = catalogRows(this.roots, this.open).findIndex((row) => row.key === key);
    this.draw();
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
    if (rows.some((row) => row.node.isLoading && key.startsWith(`${row.key}/`))) return;
    this.pendingChoice = undefined;
  }

  private draw(): void {
    const rows = catalogRows(this.roots, this.open);
    if (this.chosen !== undefined && !rows.some((row) => row.key === this.chosen)) {
      this.chosen = undefined;
      this.reveal = undefined;
    }
    this.store.update(() => ({
      message: this.message,
      rows,
      chosen: this.chosen,
      reveal: this.reveal,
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
    after: (seconds, work) => {
      const timer = setTimeout(work, seconds * 1000);
      return () => clearTimeout(timer);
    },
  });
  return shared;
}

/**
 * Window ▸ Analysis Server, and a click on the toolbar's cloud: the app's one tab of the server's
 * catalogue, made or brought forward by the shell. Nothing in a browser, which has no server.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAnalysisServerWindow
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerWindowController.swift#AnalysisServerWindowController.present
 */
export function showAnalysisServer(): void {
  if (ownWindowKind() === "analysisServer") analysisServerController().refresh();
  else desktopOwnWindows()?.open("analysisServer", {});
}

/** The tab brought forward from another page: what failed to be read is asked for again. */
export function startAnalysisServerWindow(): () => void {
  return desktopOwnWindows()?.onShow(() => showAnalysisServer()) ?? (() => undefined);
}
