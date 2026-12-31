import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { encodeUtf8 } from "@/core/text/utf";
import {
  installDesktopOwnWindowsForTesting,
  installDesktopWorkspaceForTesting,
  resetWindowLaunchForTesting,
} from "@/platform/desktop/desktopWindows";
import { bookmarksIn, bookmarksStore, marksFor } from "@/state/bookmarksStore";
import type { CodeAnalysisSnapshot } from "@/state/codeAnalysisStore";
import { codeBadge, showsCode } from "@/state/codeScreen";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import {
  canNavigateBack,
  navigateBack,
  navigationHistory,
  recordJump,
} from "@/state/navigationStore";
import { openCatalogueCode } from "@/state/openLinkedPart";
import { partPane } from "@/state/paneId";
import { createStore } from "@/state/store";
import { unsavedPanes } from "@/state/unsavedWork";
import { closePart, foldParts, paneState, workspaceStore } from "@/state/workspaceStore";
import type { CatalogModuleOpened } from "@/tools/codeAnalysisSource";
import { AnalysisServerController } from "@/ui/analysisServer/analysisServerController";
import { ANALYSIS_SERVER_TAB } from "@/ui/analysisServer/analysisServerTab";
import { HexPane } from "@/ui/pane/HexPane";
import { AppShell } from "@/ui/shell/AppShell";
import { answersInPanelTab, panelTabEntries } from "@/ui/shell/Toolbar";

// It reads its tints from the page's style, which a drawing to a string has none of.
vi.mock("@/ui/dialogs/SegmentsDialog", () => ({ SegmentsDialog: () => null }));

/**
 * The dock over a tab that holds no files, and what it does there that it does over a dump: code
 * opens, folds, comes back and closes. What asks before the tab goes is in
 * `analysisServerTab.test.tsx`.
 *
 * @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests
 * @upstream-differs to a tab of its own (`DK8`) is in `catalogueCodeLeaves.test.ts`
 */

/** @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.opening */
function opening(fill = 0x90, name = "CpuPei") {
  const bytes = new Uint8Array(0x100).fill(fill);
  const manifest: AnalysisManifest = {
    schema: CodeAnalysisSchema.current,
    module: {
      sha256: SHA256Digest.of(bytes),
      size: bytes.length,
      name,
      kind: "TE",
      language: "x86:LE:32:default",
      imageBase: "0x0",
    },
    recipe: {
      id: "code-v2-ghidra-12.1.2",
      exporter: 2,
      ghidra: "12.1.2",
      script: "ExportCode.java",
    },
    artifact: {
      sha256: SHA256Digest.of(encodeUtf8("artifact")),
      size: 8,
      mediaType: "application/json",
    },
    source: {},
    analyzedAt: "2026-10-25T15:00:00+00:00",
    stats: AnalysisStats.make(),
  };
  const artifact = CodeArtifact.fromData(
    encodeUtf8(`{"script_version":2,"ghidra":"12.1.2","functions":[
      {"entry":"0x0","name":"entry","c":"return Status;","instructions":[
        {"address":"0x0","bytes":"90","mnemonic":"NOP","text":"NOP"}]}]}`)
  );
  return { ok: true as const, manifest, artifact, bytes };
}

const expandedPart = () => {
  const { expanded } = workspaceStore.getSnapshot().dock;
  return expanded === undefined ? undefined : partPane(expanded);
};
const dock = () => workspaceStore.getSnapshot().dock;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  resetWindowLaunchForTesting();
  installDesktopWorkspaceForTesting({
    launch: () => ({ adopt: false, own: "analysisServer", tab: true }),
    hold: () => {},
  });
});

afterEach(() => {
  installDesktopWorkspaceForTesting();
  installDesktopOwnWindowsForTesting();
  resetWindowLaunchForTesting();
  for (const panel of dock().panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({ ...state, parts: {}, dock: EMPTY_DOCK, alert: undefined }));
  navigationHistory.removeAll();
});

describe("the dock over the catalogue", () => {
  /** @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testCodeOpensInThisTabsDockOverTheCatalogue */
  it("takes a module's code, over the catalogue, read-only and with no dump", () => {
    installDesktopOwnWindowsForTesting({ open: () => {}, onShow: () => () => {}, close: () => {} });
    const part = openCatalogueCode(opening());
    expect(expandedPart()).toBe(part);
    const pane = paneState(part);
    expect(showsCode(pane?.code)).toBe(true);
    expect(pane?.name).toBe("CpuPei");
    expect(pane?.fromCatalogue).toBe(true);
    expect(workspaceStore.getSnapshot().panes.a).toBeUndefined();
    const html = renderToStaticMarkup(<AppShell tab={ANALYSIS_SERVER_TAB} />);
    expect(html).toContain('class="analysis-server"');
    expect(html).toContain("fragment-pill");
  });

  it("says in its title bar and status line that it is read-only code, and is taken by its header", () => {
    const part = openCatalogueCode(opening());
    const pane = paneState(part);
    if (pane === undefined) throw new Error("no panel");
    const draw = (readOnly: boolean) =>
      renderToStaticMarkup(
        <HexPane
          paneId={part}
          document={pane.document}
          name={pane.name}
          label="File A"
          wordSize={1}
          isActive
          onActivate={() => undefined}
          onClose={() => undefined}
          typing={pane.typing}
          badge={readOnly ? codeBadge() : undefined}
          readOnly={readOnly}
        />
      );
    const html = draw(true);
    expect(html).toContain('<span class="pane-lock">🔒 Read-Only</span>');
    expect(html).toMatch(/class="part-badge"/);
    expect(html).toMatch(/class="hex-caret-readout".*Read-Only/);
    // It is taken by its header, as any panel is.
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Dock.swift#AnalysisServerViewController.canMoveToNewTab
    expect(html).toMatch(/class="pane-header"[^>]*draggable="true"/);
    const plain = draw(false);
    for (const only of ["Read-Only", "part-badge"]) {
      expect(plain).not.toContain(only);
    }
  });

  it("is called by the module's SHA-256 where it has no name", () => {
    const nameless = opening(0x92, "");
    expect(paneState(openCatalogueCode(nameless))?.name).toBe(nameless.manifest.module.sha256.hex);
  });

  /** @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testTheSameModuleIsRaisedNotOpenedTwice */
  it("raises the panel a module is open in, opening none beside it", () => {
    const first = openCatalogueCode(opening());
    const other = openCatalogueCode(opening(0x91, "PeiCore"));
    expect(other).not.toBe(first);
    expect(openCatalogueCode(opening())).toBe(first);
    expect(dock().panels).toHaveLength(2);
    expect(expandedPart()).toBe(first);
  });

  /** @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testAPanelWithoutAParentAsksNothingAndCannotBePutBack */
  it("has nothing to lose in it, and nowhere to put it back", () => {
    const part = openCatalogueCode(opening());
    expect(paneState(part)?.origin).toBeUndefined();
    expect(unsavedPanes()).toEqual([]);
    expect(answersInPanelTab("menu.file.update-in-parent")).toBe(false);
  });

  /** @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testAPanelsOwnMarksReachItsMenusAndStayItsOwn */
  it("gives each panel marks of its own", () => {
    const a = openCatalogueCode(opening());
    const b = openCatalogueCode(opening(0x91));
    const marks = (part: typeof a) => bookmarksIn(bookmarksStore.getSnapshot(), part);
    const before = bookmarksStore.getSnapshot();
    const second = marks(b);
    marksFor(a)?.store.toggle(0x20);
    expect(bookmarksStore.getSnapshot()).not.toBe(before);
    expect(marks(a)).toEqual([{ row: 0x20, name: "" }]);
    expect(marks(a)).toBe(marks(a));
    expect(marks(b)).toBe(second);
    expect(marks(b)).toEqual([]);
    // Not the workspace's: nothing keeps them past the panel.
    expect(bookmarksStore.getSnapshot().bookmarks).toEqual([]);
  });

  /** @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testBackRaisesAFoldedPanel */
  it("raises a folded panel by Back", () => {
    const part = openCatalogueCode(opening());
    expect(canNavigateBack()).toBe(false);
    recordJump(part);
    foldParts();
    expect(expandedPart()).toBeUndefined();
    expect(canNavigateBack()).toBe(true);
    navigateBack();
    expect(expandedPart()).toBe(part);
  });
});

describe("the menu over a tab with no files", () => {
  /** @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testPaneCommandsAreAnsweredOnlyWhileAPanelIsUp */
  it("answers a pane's commands only while a panel is up", () => {
    const row = (command: string) => ({ label: command, command, onSelect: () => undefined });
    const rows = [
      row(MenuCommandID.find),
      row(MenuCommandID.copy),
      row(MenuCommandID.close),
      row(MenuCommandID.back),
      row(MenuCommandID.newWindow),
      row(MenuCommandID.newTab),
      row(MenuCommandID.swapPanes),
      { ...row(MenuCommandID.undo), disabled: true },
    ];
    const drawn = (panelUp: boolean) =>
      panelTabEntries(rows, panelUp).flatMap((entry) =>
        "command" in entry ? [[entry.command, entry.disabled === true]] : []
      );
    // A dump's own command has no row; a command its pane greys stays greyed over a panel.
    expect(drawn(true)).toEqual([
      [MenuCommandID.find, false],
      [MenuCommandID.copy, false],
      [MenuCommandID.close, false],
      [MenuCommandID.back, false],
      [MenuCommandID.newWindow, false],
      [MenuCommandID.newTab, false],
      [MenuCommandID.undo, true],
    ]);
    // With none up the text of the card is still copied, and the tab closed.
    expect(drawn(false)).toEqual([
      [MenuCommandID.find, true],
      [MenuCommandID.copy, false],
      [MenuCommandID.close, false],
      [MenuCommandID.back, false],
      [MenuCommandID.newWindow, false],
      [MenuCommandID.newTab, false],
      [MenuCommandID.undo, true],
    ]);
  });
});

/** A tab over a shell whose readings are answered by hand. */
function reader() {
  const readings: { module: string; answer: (read: CatalogModuleOpened) => void }[] = [];
  const cancelled: string[] = [];
  const location = createStore<CodeAnalysisSnapshot>({ available: false } as never);
  const tab = new AnalysisServerController({
    bridge: () =>
      ({
        request: async (given: { op: string; call: string }) => {
          if (given.op === "cancel") cancelled.push(given.call);
        },
        onCatalogue: () => () => undefined,
        onTranslations: () => () => undefined,
      }) as never,
    location,
    read: (module) => new Promise((answer) => readings.push({ module, answer })),
    readPanel: async () => ({ atHand: false }),
    after: () => () => undefined,
  });
  return { tab, readings, cancelled, location };
}

const alert = () => workspaceStore.getSnapshot().alert;

describe("Open with Code", () => {
  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.open */
  it("reads the module and opens it, and raises it unread the next time", async () => {
    const { tab, readings } = reader();
    const module = opening().manifest.module.sha256.hex;
    tab.openCode(module);
    expect(readings.map((one) => one.module)).toEqual([module]);
    readings[0]?.answer(opening());
    await settled();
    const part = expandedPart();
    expect(part).toBeDefined();
    foldParts();
    tab.openCode(module);
    expect(readings).toHaveLength(1);
    expect(expandedPart()).toBe(part);
  });

  it("opens the module asked for last, the reading before it ended", async () => {
    const { tab, readings, cancelled } = reader();
    tab.openCode("a".repeat(64));
    tab.openCode("b".repeat(64));
    expect(cancelled).toHaveLength(1);
    readings[1]?.answer(opening(0x91, "PeiCore"));
    readings[0]?.answer(opening());
    await settled();
    expect(dock().panels.map((panel) => paneState(partPane(panel))?.name)).toEqual(["PeiCore"]);
  });

  /** @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testACardShowsItsModulesCodeBeingLoaded */
  it("says which module it is loading until its panel is up, or the load is let go", async () => {
    const { tab, readings, cancelled } = reader();
    const loading = () => tab.store.getSnapshot().openingModule;
    const module = opening().manifest.module.sha256.hex;
    expect(loading()).toBeUndefined();
    tab.openCode(module);
    expect(loading()).toBe(module);
    // Asked for again, the load goes on.
    tab.openCode(module);
    expect(cancelled).toEqual([]);
    expect(readings).toHaveLength(1);
    readings[0]?.answer(opening());
    await settled();
    expect(loading()).toBeUndefined();
    expect(cancelled).toEqual([]);
    tab.openCode("a".repeat(64));
    readings[1]?.answer({ ok: false, failure: { kind: "noAnalysis" } });
    await settled();
    expect(loading()).toBeUndefined();
    tab.openCode("b".repeat(64));
    tab.stopOpening();
    expect(cancelled).toHaveLength(1);
    expect(loading()).toBeUndefined();
  });

  /** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.presentFailure */
  it("says why a module does not open", async () => {
    for (const [failure, text] of [
      [{ kind: "noAnalysis" }, "The store holds no analysis of this module."],
      [
        { kind: "noBytes" },
        "The analysis server keeps no bytes of this module. Open it from a dump that holds it.",
      ],
      [{ kind: "unreadable", message: "why" }, "The module's code could not be read: why"],
    ] as const) {
      const { tab, readings } = reader();
      tab.openCode("a".repeat(64));
      readings[0]?.answer({ ok: false, failure });
      await settled();
      expect(alert()).toMatchObject({
        title: "The module's code could not be opened",
        message: text,
      });
      expect(dock().panels).toEqual([]);
    }
  });

  /** @web-only upstream has it untested, in `AnalysisServerViewController.showState` */
  it("lets its reading go, with no error, once the server says it gives no modules", async () => {
    const { tab, readings, cancelled, location } = reader();
    const says = (word: object) =>
      location.update(
        (state) =>
          ({ ...state, status: { state: { kind: "connected", store: "s" }, ...word } }) as never
      );
    says({});
    tab.openCode("a".repeat(64));
    says({ withholdsModules: true });
    expect(cancelled).toHaveLength(1);
    expect(tab.store.getSnapshot().openingModule).toBeUndefined();
    readings[0]?.answer({ ok: false, failure: { kind: "noBytes" } });
    await settled();
    expect(alert()).toBeUndefined();
    tab.openCode("a".repeat(64));
    expect(readings).toHaveLength(1);
    tab.close();
  });

  /** @upstream ByteRipperTests/AnalysisServerDockTests.swift#AnalysisServerDockTests.testClosingTheTabLetsItsPanelsAndAReadingGo */
  it("ends its reading with the tab", async () => {
    const { tab, readings, cancelled } = reader();
    tab.openCode("a".repeat(64));
    tab.close();
    expect(cancelled).toHaveLength(1);
    readings[0]?.answer(opening());
    await settled();
    expect(dock().panels).toEqual([]);
    expect(alert()).toBeUndefined();
  });
});
