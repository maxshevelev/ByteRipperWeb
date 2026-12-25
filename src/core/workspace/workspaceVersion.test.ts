import { describe, expect, it } from "vitest";
import { fixtureBytes, fixtureExists } from "@/core/testing/fixtureFile";
import { version2Sample } from "@/core/testing/workspaceSamples";
import { decodeUtf8 } from "@/core/text/utf";
import {
  type CatalogPanelState,
  type CodeScreenState,
  type SurfaceState,
  WORKSPACE_VERSION,
} from "@/core/workspace/workspace";
import {
  loadWorkspace,
  MIGRATION_STEPS,
  type MigrationStep,
  migrateWorkspace,
  OLDEST_READABLE,
} from "@/core/workspace/workspaceMigration";

/**
 * A workspace written by an earlier build still opens: each version from `OLDEST_READABLE` on is
 * kept as a file in `fixtures/`, written by the build of that version and never rewritten since.
 *
 * @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests
 */

const fixturePath = (version: number) => `src/core/workspace/fixtures/v${version}/Workspace.json`;

/** @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.fixture */
const fixture = (version: number): unknown =>
  JSON.parse(decodeUtf8(fixtureBytes(fixturePath(version))));

describe("every version kept", () => {
  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testEveryReadableVersionHasAFixture
  it("has a fixture of every readable version", () => {
    for (let version = OLDEST_READABLE; version <= WORKSPACE_VERSION; version++) {
      expect(fixtureExists(fixturePath(version)), `no fixture of version ${version}`).toBe(true);
    }
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testEveryReadableVersionHasAStepToTheNext
  it("has a step from every readable version to the next", () => {
    for (let version = OLDEST_READABLE; version < WORKSPACE_VERSION; version++) {
      expect(MIGRATION_STEPS[version], `no step from version ${version}`).toBeDefined();
    }
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testAProjectOfVersion4Opens
  // @upstream-differs version 2, the first the web edition's release writes
  it("opens a workspace of version 2", () => {
    expect(loadWorkspace(fixture(2))).toEqual({ ok: true, value: version2Sample() });
  });

  // A surface's own case rule is an added optional field: written when there is one, absent in
  // a record from before (§11), so it needs no new version.
  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testASurfacesCaseRuleIsAnOptionalField
  it("reads a surface's case rule as an optional field", () => {
    const surface: SurfaceState = {
      minimapVisible: false,
      findPattern: { text: "BEEF", encoding: "ascii" },
      findCaseSensitive: true,
    };
    expect(JSON.parse(JSON.stringify(surface))).toEqual(surface);
    const earlier: SurfaceState = JSON.parse(
      '{"minimapVisible": false, "findPattern": {"text": "AA", "encoding": "hex"}}'
    );
    expect(earlier.findCaseSensitive).toBeUndefined();
    const written = { ...version2Sample(), version: WORKSPACE_VERSION };
    const withRule = {
      ...written,
      tab: { ...written.tab, surface: { ...written.tab.surface, findCaseSensitive: false } },
    };
    expect(loadWorkspace(withRule)).toEqual({ ok: true, value: withRule });
    const none: SurfaceState = { minimapVisible: false };
    expect(JSON.stringify(none)).not.toContain("findCaseSensitive");
  });

  // The Analysis Server tab's panels are an added optional field of the tab's entry, which the
  // shell writes: what it reads of it is in `desktop/test/projects.test.cjs`.
  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testTheAnalysisServerTabsPanelsAreAnOptionalField
  it("reads the Analysis Server tab's panels as an optional field", () => {
    const panels: CatalogPanelState[] = [
      {
        module: "ab".repeat(32),
        code: {
          manifest: "{}",
          place: { function: "0x1F2C0", instruction: "0x1F2C8" },
          showsC: true,
        },
        bookmarks: [{ row: 0x100, name: "entry" }],
        isRaised: false,
      },
      {
        module: "cd".repeat(32),
        code: { manifest: "{}", showsC: false },
        bookmarks: [],
        isRaised: true,
      },
    ];
    const project = JSON.parse(
      decodeUtf8(fixtureBytes("src/core/workspace/fixtures/v2-server-panels/Project.json"))
    );
    expect(project.version).toBe(WORKSPACE_VERSION);
    expect(project.windows[0].codePanels).toEqual(panels);
  });

  // A Code screen written before `place` existed reads with its indices and no place; one written
  // now keeps both, so an earlier build still finds the indices it understands.
  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testACodeScreenPlaceIsAnAddedOptionalField
  it("reads a Code screen's place as an added optional field", () => {
    const old: CodeScreenState = JSON.parse(
      '{"manifest":"{}","selectedFunction":3,"selectedInstruction":40,"showsC":true}'
    );
    expect(old.selectedFunction).toBe(3);
    expect(old.selectedInstruction).toBe(40);
    expect(old.place).toBeUndefined();
    expect(old.topLines).toBeUndefined();
    const now: CodeScreenState = {
      manifest: "{}",
      selectedFunction: 3,
      selectedInstruction: 40,
      place: { function: "0x1F00", instruction: "0x1F2C" },
      showsC: true,
      topLines: { "0x1F00": 12 },
    };
    const fields = JSON.parse(JSON.stringify(now));
    expect(fields).toEqual(now);
    expect(fields.selectedFunction).toBe(3);
    expect(fields.topLines).toEqual({ "0x1F00": 12 });
  });

  // The Search tab is an added optional field: a screen written before it reads without one.
  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testACodeScreenSearchIsAnAddedOptionalField
  it("reads a Code screen's search as an added optional field", () => {
    const before: CodeScreenState = JSON.parse(
      '{"manifest":"{}","selectedFunction":3,"showsC":true}'
    );
    expect(before.search).toBeUndefined();
    const now: CodeScreenState = {
      manifest: "{}",
      showsC: true,
      search: { pattern: "Status", caseSensitive: true, wholeWord: true, scope: "functions" },
    };
    const fields = JSON.parse(JSON.stringify(now));
    expect(fields).toEqual(now);
    expect(fields.search.scope).toBe("functions");
  });

  // A Code panel and a tab that was a code screen are optional fields of a fragment and a tab: the
  // version stays, and an earlier record reads as it did (`Design/CODE_ANALYSIS_CLIENT.md`, stage 6).
  // @web-only the done-when of stage 6: no new version for the Code panel
  it("reads a workspace with a Code panel at the same version", () => {
    const written = { ...version2Sample(), version: WORKSPACE_VERSION };
    const code: CodeScreenState = { manifest: "{}", showsC: true };
    const withCode = {
      ...written,
      tab: {
        ...written.tab,
        code,
        fragments: written.tab.fragments.map((fragment) => ({ ...fragment, code })),
      },
    };
    expect(loadWorkspace(withCode)).toEqual({ ok: true, value: withCode });
    expect(loadWorkspace(written)).toEqual({ ok: true, value: written });
  });

  // An annotation's place in a module's code is an optional field of the annotation, which the app
  // keeps on its own, not in a workspace or a project: what a workspace says of the annotations —
  // the panel and the cards chosen in it — is as it was, so the version stays and a workspace or a
  // project written before reads as it did (`Design/CODE_ANALYSIS_CLIENT.md`, stage 9).
  // @web-only the done-when of stage 9: no new version for an annotation on code
  it("reads a workspace written before annotations on code, at the same version", () => {
    expect(WORKSPACE_VERSION).toBe(2);
    const before = fixture(2);
    const read = loadWorkspace(before);
    expect(read).toEqual({ ok: true, value: version2Sample() });
    if (!read.ok) return;
    expect(read.value.notes).toEqual(version2Sample().notes);
  });
});

describe("the chain", () => {
  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testAnEarlierVersionGoesThroughEveryStepInTurn
  it("takes an earlier version through every step in turn", () => {
    const steps: Record<number, MigrationStep> = {
      4: (object) => {
        object.trail = "4";
      },
      5: (object) => {
        object.trail = `${object.trail ?? ""}5`;
      },
    };
    const read = { version: 4, tab: {} };
    const migrated = migrateWorkspace(read, 6, 4, steps);
    expect(migrated).toEqual({ ok: true, value: { version: 6, tab: {}, trail: "45" } });
    expect(read, "what was read stays as it was written").toEqual({ version: 4, tab: {} });
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testTheCurrentVersionIsReadAsItIs
  it("reads the current version as it is", () => {
    const read = { version: 6, tab: {} };
    const migrated = migrateWorkspace(read, 6, 4, {});
    expect(migrated.ok && migrated.value).toBe(read);
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testAVersionWithNoStepIsNotGuessedAt
  it("does not guess at a version with no step", () => {
    expect(migrateWorkspace({ version: 4 }, 6, 4, { 4: () => {} })).toEqual({
      ok: false,
      failure: { kind: "unreadable" },
    });
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testANewerVersionIsRefused
  it("refuses a newer version", () => {
    const newer = { ...version2Sample(), version: WORKSPACE_VERSION + 1 };
    expect(loadWorkspace(newer)).toEqual({
      ok: false,
      failure: { kind: "newer", version: WORKSPACE_VERSION + 1 },
    });
  });

  // @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceVersionTests.swift#WorkspaceVersionTests.testAVersionBeforeMigrationsIsRefused
  it("refuses a version from before migrations", () => {
    const older = { ...version2Sample(), version: OLDEST_READABLE - 1 };
    expect(loadWorkspace(older)).toEqual({
      ok: false,
      failure: { kind: "tooOld", version: OLDEST_READABLE - 1 },
    });
  });

  it("refuses what is not a workspace", () => {
    for (const value of [undefined, null, "{}", [], { version: "2" }, { version: 2 }]) {
      expect(loadWorkspace(value)).toEqual({ ok: false, failure: { kind: "unreadable" } });
    }
  });
});
