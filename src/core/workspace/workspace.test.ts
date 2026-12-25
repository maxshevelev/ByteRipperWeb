import { describe, expect, it } from "vitest";
import {
  type PaneState,
  paneRestore,
  relativePathOf,
  type SegmentationState,
  segmentationApplies,
  stampIsUnchanged,
  tabKeptFiles,
  WORKSPACE_VERSION,
  type Workspace,
  workspaceIsEmpty,
} from "@/core/workspace/workspace";
import { loadWorkspace } from "@/core/workspace/workspaceMigration";

/**
 * The workspace as it is written down, and what of it a restore applies.
 *
 * @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests
 */
describe("the workspace", () => {
  /** A pane on 0x10..<0x20 of a file, typing into the text column in insert mode. */
  const pane = (start: number, end: number, top: number): PaneState => ({
    document: { kind: "file", file: { name: "a.bin", size: 0x1000, modified: 0 } },
    selectionStart: start,
    selectionEnd: end,
    inputRegion: "text",
    insertMode: true,
    topOffset: top,
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAWorkspaceWithOnlyEmptyTabsIsEmpty
  it("is empty with nothing open", () => {
    const empty: Workspace = {
      version: WORKSPACE_VERSION,
      tab: {
        panes: [undefined, undefined],
        activePane: 0,
        surface: { minimapVisible: false },
        fragments: [],
      },
    };
    expect(workspaceIsEmpty(empty)).toBe(true);
    expect(workspaceIsEmpty({ ...empty, notes: { isUp: true, selected: [] } })).toBe(false);
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAStampSaysWhetherTheFileChanged
  it("tells by a stamp whether the file changed", () => {
    const stamp = { size: 16, modified: 1_000_000 };
    expect(stampIsUnchanged(stamp, { size: 16, modified: 1_000_000 })).toBe(true);
    expect(stampIsUnchanged(stamp, { size: 17, modified: 1_000_000 })).toBe(false);
    expect(stampIsUnchanged(stamp, { size: 16, modified: 1_060_000 })).toBe(false);
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAnUnchangedFileGetsEverythingBack
  it("gives an unchanged file everything back", () => {
    const restore = paneRestore(pane(0x10, 0x20, 0x100), 0x1000, true);
    expect(restore.selection).toEqual({ start: 0x10, end: 0x20 });
    expect(restore.topOffset).toBe(0x100);
    expect(restore.inputRegion).toBe("text");
    expect(restore.insertMode).toBe(true);
    expect(restore.keepsMeasuredState).toBe(true);
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAShorterFileMovesThePositionToItsLastAddress
  it("moves the position of a shorter file to its last address", () => {
    const restore = paneRestore(pane(0xf00, 0xf10, 0xe00), 0x800, false);
    expect(restore.selection).toEqual({ start: 0x7ff, end: 0x800 });
    expect(restore.topOffset).toBe(0x7ff);
    expect(restore.keepsMeasuredState, "segments and tools were measured on other bytes").toBe(
      false
    );
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAChangedFileKeepsAPositionThatStillFits
  it("keeps a position that still fits a changed file", () => {
    const restore = paneRestore(pane(0x10, 0x20, 0), 0x2000, false);
    expect(restore.selection).toEqual({ start: 0x10, end: 0x20 });
    expect(restore.keepsMeasuredState).toBe(false);
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAnEmptyFileTakesTheCaretToZero
  it("takes the caret of an empty file to zero", () => {
    const restore = paneRestore(pane(0x10, 0x20, 0x10), 0, false);
    expect(restore.selection).toEqual({ start: 0, end: 0 });
    expect(restore.topOffset).toBe(0);
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testSegmentsApplyOnlyToTheBytesTheyWereCutOn
  it("applies segments only to the bytes they were cut on", () => {
    const cut: SegmentationState = {
      contentSize: 0x1000,
      pieces: [
        { start: 0, name: "a" },
        { start: 0x800, name: "b" },
      ],
    };
    expect(segmentationApplies(cut, 0x1000, true)).toBe(true);
    expect(segmentationApplies(cut, 0x1000, false)).toBe(false);
    expect(segmentationApplies(cut, 0x2000, true)).toBe(false);
    const unsorted: SegmentationState = {
      contentSize: 0x1000,
      pieces: [
        { start: 0, name: "a" },
        { start: 0, name: "b" },
      ],
    };
    expect(segmentationApplies(unsorted, 0x1000, true)).toBe(false);
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testARelativePathClimbsOutOfTheProjectsFolder
  it("climbs out of a project's folder for a relative path", () => {
    const folder = "/Users/me/Jobs/1234";
    expect(relativePathOf("/Users/me/Jobs/1234/dumps/a.bin", folder)).toBe("dumps/a.bin");
    expect(relativePathOf("/Users/me/Jobs/shared/b.bin", folder)).toBe("../shared/b.bin");
    expect(relativePathOf("/Volumes/USB/c.bin", folder)).toBeUndefined();
    expect(relativePathOf("C:\\Jobs\\1234\\a.bin", "C:\\Jobs\\1234")).toBe("a.bin");
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testWhatDidNotOpenIsKeptAndReadBack
  it("keeps what a restore did not open, an added optional field, and reads it back", () => {
    const tab = {
      panes: [undefined, undefined],
      activePane: 0,
      surface: { minimapVisible: false },
      fragments: [],
    };
    const workspace: Workspace = { version: WORKSPACE_VERSION, tab };
    expect(workspaceIsEmpty(workspace)).toBe(true);
    const gone = {
      ...pane(0, 0, 0),
      document: {
        kind: "file" as const,
        file: { path: "/dumps/gone.bin", name: "gone.bin", size: 1, modified: 0 },
      },
    };
    const carrying: Workspace = { ...workspace, unopened: [{ ...tab, panes: [gone, undefined] }] };
    expect(workspaceIsEmpty(carrying), "the next launch tries it again").toBe(false);
    // Written and read back as the record keeps it: JSON, a slot with nothing in it gone.
    const written = JSON.parse(JSON.stringify(carrying)) as unknown;
    const read = loadWorkspace(written);
    expect(read.ok && read.value.unopened?.[0]?.panes[0]).toEqual(gone);
    // A record written before it reads as before.
    const earlier = loadWorkspace({ version: WORKSPACE_VERSION, tab });
    expect(earlier.ok && earlier.value.unopened).toBeUndefined();
  });

  // @upstream Packages/Workspace/Sources/Workspace/Workspace.swift#TabState.keptFiles
  it("names the kept files a tab's documents are read from", () => {
    const content = (file: string) => ({
      id: file,
      base: { kind: "bytes" as const, file: `${file}.bin`, serial: 0, hash: "" },
      head: 0,
      nextSerial: 1,
      log: { file: `${file}.log`, length: 0, hash: "" },
    });
    const untitled = {
      ...pane(0, 0, 0),
      document: {
        kind: "untitled" as const,
        untitled: { content: content("u"), size: 1, dirty: true },
      },
    };
    const edited = { ...pane(0, 0, 0), kept: content("f") };
    const files = tabKeptFiles({
      panes: [edited, undefined],
      activePane: 0,
      surface: { minimapVisible: false },
      fragments: [{ pane: untitled, surface: { minimapVisible: false } }],
    });
    expect(files).toEqual(["f.bin", "f.log", "u.bin", "u.log"]);
  });

  // A part put back into its parent says so; a record of an earlier build, without the key, reads.
  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testAPartSaysThatItWasPutBack
  it("says of a part that it was put back", () => {
    const read = (putBack: { putBack?: true }) => {
      const part = {
        parent: "p1",
        sourceStart: 0,
        sourceEnd: 1,
        name: "zone",
        size: 1,
        ...putBack,
      };
      const slot = { ...pane(0, 0, 0), document: { kind: "part" as const, part } };
      const surface = { minimapVisible: false };
      const tab = { panes: [slot, undefined], activePane: 0, surface, fragments: [] };
      const text = JSON.stringify({ version: WORKSPACE_VERSION, tab });
      const loaded = loadWorkspace(JSON.parse(text) as unknown);
      const document = loaded.ok ? loaded.value.tab.panes[0]?.document : undefined;
      return document?.kind === "part" ? document.part : undefined;
    };
    expect(read({ putBack: true })?.putBack).toBe(true);
    expect(read({})?.name).toBe("zone");
    expect(read({})?.putBack).toBeUndefined();
  });
});
