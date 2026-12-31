import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { CatalogFirmware, CatalogModule } from "@/core/codeAnalysis/catalogClient";
import type { CodeAnalysisStatus } from "@/core/codeAnalysis/codeAnalysisShell";
import { ReviewProgress } from "@/core/codeAnalysis/models";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import { installDesktopOwnWindowsForTesting } from "@/platform/desktop/desktopWindows";
import { codeAnalysisStore, stopFollowingCodeAnalysis } from "@/state/codeAnalysisStore";
import { createStore } from "@/state/store";
import {
  AnalysisServerView,
  analysisServerWords,
  catalogRowModel,
} from "@/ui/analysisServer/AnalysisServerView";
import {
  type AnalysisServerController,
  type AnalysisServerSnapshot,
  showAnalysisServer,
} from "@/ui/analysisServer/analysisServerController";
import {
  CatalogTreeNode,
  catalogFailureText,
  catalogRows,
  firmwareName,
} from "@/ui/analysisServer/catalogTree";

const status = (state: CodeAnalysisStatus["state"], doubtful = false): CodeAnalysisStatus => ({
  state,
  doubtful,
  serverHasNoHeartbeat: false,
  hasMirror: false,
  agentAccess: { kind: "earlier" },
});
const settings = {
  serverAddress: "http://stand-in:1",
  choice: "own" as const,
  offersByteRipper: false,
  byteRipperTokenKept: false,
  tokenKept: true,
  tokenCanBeKept: true,
};

const firmware = (given: Partial<CatalogFirmware>): CatalogFirmware => ({
  id: "fw",
  profile: "uefi",
  counts: { mechanical: 3, partial: 2, complete: 1 },
  ...given,
});
const module = (at: number, given: Partial<CatalogModule> = {}): CatalogModule => ({
  module: at.toString(16).padStart(64, "0"),
  name: `Module${at}`,
  readiness: ReviewProgress.partial,
  ...given,
});

/** The view over a tab in the state given. */
function view(given: Partial<AnalysisServerSnapshot>): string {
  const controller = {
    store: createStore<AnalysisServerSnapshot>({
      message: undefined,
      rows: [],
      chosen: undefined,
      reveal: undefined,
      card: undefined,
      openingModule: undefined,
      ...given,
    }),
    refresh: () => undefined,
  } as unknown as AnalysisServerController;
  return renderToStaticMarkup(
    <AnalysisServerView controller={controller} onSettings={() => undefined} />
  );
}

afterEach(() => {
  forgetCatalogues();
  stopFollowingCodeAnalysis();
  installDesktopOwnWindowsForTesting();
});

describe("the Analysis Server tab's words", () => {
  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showState
  it("says the connection's state in its line, and why there is no tree", () => {
    const words = (state: CodeAnalysisStatus["state"], doubtful = false) =>
      analysisServerWords({ status: status(state, doubtful), settings });
    expect(words({ kind: "local" })).toEqual({
      line: "No analysis server is connected: the analyses are kept on this PC.",
      message: "Connect to an analysis server in Settings ▸ Code Analysis to see its catalogue.",
    });
    expect(words({ kind: "connecting" }).message).toBe("Connecting to the analysis server…");
    expect(words({ kind: "connected", store: "s" }).line).toBe(
      "The analysis server is available: http://stand-in:1"
    );
    expect(words({ kind: "connected", store: "s" }, true).line).toBe(
      "The analysis server's heartbeat is late: http://stand-in:1"
    );
    for (const kind of ["refused", "unreachable"] as const) {
      const said = "The analysis server is not available. no answer";
      expect(words({ kind, reason: "no answer" })).toEqual({
        line: said,
        message: said,
        mark: "bad",
      });
    }
    expect(analysisServerWords({ status: undefined, settings: undefined }).line).toBe("");
    // The ByteRipper server goes by its name, not by an address.
    const ours = { ...settings, choice: "byteripper" as const };
    const said = (doubtful: boolean) =>
      analysisServerWords({
        status: status({ kind: "connected", store: "s" }, doubtful),
        settings: ours,
      });
    expect(said(false)).toMatchObject({ line: "ByteRipper server is available", mark: "good" });
    expect(said(true)).toMatchObject({
      line: "ByteRipper server's heartbeat is late",
      mark: "caution",
    });
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.failure
  it("words each failure", () => {
    expect(catalogFailureText({ kind: "noCatalogue" })).toContain("keeps no catalogue");
    expect(catalogFailureText({ kind: "gone" })).toBe(
      "This firmware is no longer in the catalogue."
    );
    expect(catalogFailureText({ kind: "other", message: "no right" })).toBe(
      "The catalogue could not be read: no right"
    );
    expect(catalogFailureText({ kind: "otherVersion", serverIsNewer: true })).toContain(
      "Update ByteRipper"
    );
    expect(catalogFailureText({ kind: "otherVersion", serverIsNewer: false })).toContain(
      "Update the server"
    );
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.title
  it("names a firmware by its version, or by the dump it is, in the reader's language", async () => {
    expect(firmwareName(firmware({ version: "H1CN56WW" }))).toBe("H1CN56WW");
    expect(firmwareName(firmware({ version: "1.05", profile: "ec" }))).toBe("EC 1.05");
    expect(firmwareName(firmware({}))).toBe("BIOS dump");
    expect(firmwareName(firmware({ profile: "ec" }))).toBe("EC dump");
    expect(firmwareName(firmware({ instance: "Conflict 2" }))).toBe("Conflict 2");
    installCatalogue(await loadCatalogue("ru"));
    expect(firmwareName(firmware({ instance: "Not identified" }))).toBe("Не определена");
    const node = new CatalogTreeNode({ kind: "firmware", firmware: firmware({ chip: "IT8227E" }) });
    expect(node.title).toBe("Дамп BIOS (6)");
    expect(node.name).toBe("Дамп BIOS");
    expect(node.detail?.split("\n")[0]).toBe("Чип: IT8227E");
  });

  it("tells a firmware's modules by readiness, and a module by its digest", () => {
    const node = new CatalogTreeNode({ kind: "firmware", firmware: firmware({}) });
    expect(node.detail).toBe(
      "Modules: 1 fully reviewed, 2 partly reviewed, 3 with Ghidra's analysis only"
    );
    const nameless = new CatalogTreeNode({ kind: "module", module: module(5, { name: "" }) });
    expect(nameless.title).toBe(module(5).module);
    expect(nameless.detail).toBe(module(5).module);
  });
});

describe("the rows' keys", () => {
  // @web-only a row is named by its path, upstream's by its item's identity
  it("tells apart rows whose ids spell each other's paths", () => {
    const board = (id: string, rows: CatalogFirmware[]) =>
      new CatalogTreeNode({ kind: "board", board: { id, board: id, title: id, firmware: rows } });
    const roots = [
      board("b", [firmware({ id: "f" })]),
      board("b/firmware:f", []),
      board("b#1", []),
    ];
    const all = catalogRows([...roots, board("b", [])], new Set(["board:b"]));
    expect(all.map((row) => row.key)).toEqual([
      "board:b",
      "board:b/firmware:f",
      "board:b%2F;firmware:f",
      "board:b%23;1",
      "board:b#1",
    ]);
  });
});

describe("the Analysis Server tab as it is drawn", () => {
  const board = new CatalogTreeNode({
    kind: "board",
    board: {
      id: "b",
      board: "NM-D711",
      title: "NM-D711",
      firmware: [firmware({ version: "V1" }), firmware({ id: "e", profile: "ec", version: "1.0" })],
    },
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigatorLookTests.swift#CodeNavigatorLookTests.testTheHeaderIsTheNavigatorsAndKeepsItsHeight
  // @upstream-differs the header is the navigator's own component here; its height is the stylesheet's
  // @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testTheStateLineIsAHeaderAtTheTop
  it("has the line, the gear and the tree under the navigator's header", () => {
    codeAnalysisStore.update((now) => ({
      ...now,
      status: status({ kind: "connected", store: "s" }),
      settings,
    }));
    const drawn = view({ rows: catalogRows([board], new Set(["board:b"])), chosen: "board:b" });
    expect(
      [...drawn.matchAll(/role="treeitem"[^>]*aria-level="(\d)"/g)].map((each) => each[1])
    ).toEqual(["1", "2", "2"]);
    expect(drawn).toContain("The analysis server is available: http://stand-in:1");
    expect(drawn).toContain(
      'title="Opens Settings ▸ Code Analysis, where the server and its token are set"'
    );
    expect(drawn).toContain('data-mark="good"');
    expect(drawn).toContain('aria-label="Settings"');
    expect(drawn).toContain('<span class="code-nav-title">Catalogue</span>');
    for (const words of ["NM-D711", "V1 (6)", "EC 1.0 (6)", ">UEFI<", ">EC<"]) {
      expect(drawn).toContain(words);
    }
    expect(drawn).toContain("--mark-color:var(--nav-color-solderMask)");
    expect(drawn.match(/data-selected=""/g)?.length).toBe(1);
    expect(drawn).not.toContain("analysis-server-message");
  });

  it("puts a message in the tree's place, the tree kept behind it", () => {
    codeAnalysisStore.update((now) => ({ ...now, status: status({ kind: "local" }), settings }));
    const drawn = view({ message: { kind: "connection" } });
    expect(drawn).toContain(
      '<p class="analysis-server-message">Connect to an analysis server in Settings ▸ Code Analysis'
    );
    expect(drawn).toContain('data-hidden=""');
    expect(view({ message: { kind: "reading" } })).toContain("Reading the catalogue…");
  });

  // Rows by the thousand: the list draws those on screen alone.
  it("draws a window of a long firmware, not its every module", () => {
    const long = new CatalogTreeNode({ kind: "unknown", counts: firmware({}).counts });
    long.children = CatalogTreeNode.modules(Array.from({ length: 2000 }, (_, at) => module(at)));
    const rows = catalogRows([long], new Set(["unknown"]));
    expect(rows.length).toBe(2001);
    expect(view({ rows }).match(/role="treeitem"/g)?.length).toBeLessThan(200);
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.outlineView
  it("marks a module with its readiness, and offers a menu on every row but a placeholder", () => {
    const open = new CatalogTreeNode({ kind: "unknown", counts: firmware({}).counts });
    open.children = CatalogTreeNode.modules([module(1)]);
    const [group, row] = catalogRows([open], new Set(["unknown"]));
    if (group === undefined || row === undefined) throw new Error("two rows");
    const controller = {} as AnalysisServerController;
    const model = catalogRowModel(row, undefined, controller);
    expect(renderToStaticMarkup(model.cells[0]?.accessory)).toContain("The review is not finished");
    expect(model.cells[0]).toMatchObject({ mark: undefined, disclosure: "room", quiet: false });
    expect(model.onContextMenu).toBeDefined();
    expect(catalogRowModel(group, undefined, controller).cells[0]?.accessory).toBeUndefined();
    open.loadingChild = new CatalogTreeNode({ kind: "placeholder", failure: undefined });
    const waiting = catalogRows([open], new Set(["unknown"]))[1];
    if (waiting === undefined) throw new Error("a placeholder");
    // Where the server gives out no modules a double click opens nothing.
    expect(model.onOpen).toBeDefined();
    expect(catalogRowModel(row, undefined, controller, false).onOpen).toBeUndefined();
    const placeholder = catalogRowModel(waiting, undefined, controller);
    expect(placeholder.cells[0]).toMatchObject({ text: "Reading the modules…", quiet: true });
    expect(placeholder.onContextMenu).toBeUndefined();
  });
});

describe("opening the Analysis Server tab", () => {
  // @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAnalysisServerWindow
  it("asks the shell for the app's one tab, and nothing in a browser", () => {
    const asked: string[] = [];
    installDesktopOwnWindowsForTesting({
      open: (kind: string) => asked.push(kind),
      onShow: () => () => undefined,
      close: () => undefined,
    } as never);
    // Without a token there is no server to show.
    // @upstream ByteRipperTests/AnalysisServerSessionTests.swift#AnalysisServerSessionTests.testWithoutATokenThereIsNoAnalysisServerTab
    const heard = (state: CodeAnalysisStatus["state"]) =>
      codeAnalysisStore.update((now) => ({ ...now, available: true, status: status(state) }));
    heard({ kind: "local" });
    showAnalysisServer();
    expect(asked).toEqual([]);
    heard({ kind: "unreachable", reason: "no answer" });
    showAnalysisServer();
    expect(asked).toEqual(["analysisServer"]);
    installDesktopOwnWindowsForTesting(null);
    showAnalysisServer();
    expect(asked).toEqual(["analysisServer"]);
  });
});
