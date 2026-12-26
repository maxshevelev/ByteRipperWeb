// The copy of the workspace a launch's restore reads, and how long it stays.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { restoreCopies, FOLDER } = require("../beforeRestore.cjs");

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "before-restore-"));
test.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

const workspaceFolder = (name) => {
  const folder = path.join(temporary, name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "Windows.json"), JSON.stringify({ version: 1, windows: [] }));
  return folder;
};

// @upstream Packages/Workspace/Tests/WorkspaceTests/WorkspaceTests.swift#WorkspaceTests.testTheCopyBeforeARestoreThatFailedStays
test("the copy before a restore that failed stays until a restore opens everything", () => {
  const folder = workspaceFolder("failed");
  const first = restoreCopies(folder);
  const copy = first.copy("w1", { tab: { name: "first.bin" } });
  assert.equal(copy, path.join(folder, FOLDER, "w1.json"));
  assert.ok(fs.readFileSync(copy, "utf8").includes("first.bin"));
  assert.ok(fs.existsSync(path.join(folder, FOLDER, "Windows.json")), "the structure beside it");
  first.noted("w1", false);

  // The next launch: the failed restore's copy stays.
  const second = restoreCopies(folder);
  assert.equal(second.copy("w1", { tab: {} }), copy);
  assert.ok(fs.readFileSync(copy, "utf8").includes("first.bin"), "the failed restore's copy stays");
  second.noted("w1", true);

  // After one that opened everything, the next copy.
  const third = restoreCopies(folder);
  third.copy("w1", { tab: {} });
  assert.ok(
    !fs.readFileSync(copy, "utf8").includes("first.bin"),
    "after one that opened everything"
  );
});

test("a window that opened everything does not let go of another one's failed copy", () => {
  const folder = workspaceFolder("two windows");
  const launch = restoreCopies(folder);
  launch.copy("w1", { tab: { name: "one.bin" } });
  launch.copy("w2", { tab: { name: "two.bin" } });
  launch.noted("w1", false);
  launch.noted("w2", true);
  const next = restoreCopies(folder);
  next.copy("w1", { tab: {} });
  assert.ok(
    fs.readFileSync(path.join(folder, FOLDER, "w1.json"), "utf8").includes("one.bin"),
    "the launch did not open everything"
  );
});

test("a copy is named only by a workspace id", () => {
  const folder = workspaceFolder("names");
  const launch = restoreCopies(folder);
  assert.equal(launch.copy("../away", {}), undefined);
  assert.equal(fs.existsSync(path.join(folder, "away.json")), false);
});

test("the mark stays until every window the launch copied has opened everything", () => {
  const folder = workspaceFolder("one not heard");
  const failed = restoreCopies(folder);
  failed.copy("w1", { tab: { name: "one.bin" } });
  failed.noted("w1", false);
  // The next launch: one window opens everything, the other never says how it went.
  const launch = restoreCopies(folder);
  launch.copy("w1", { tab: {} });
  launch.copy("w2", { tab: { name: "two.bin" } });
  launch.noted("w1", true);
  const next = restoreCopies(folder);
  next.copy("w1", { tab: {} });
  assert.ok(
    fs.readFileSync(path.join(folder, FOLDER, "w1.json"), "utf8").includes("one.bin"),
    "a window not heard from keeps the mark"
  );
  next.noted("w1", true);
  const after = restoreCopies(folder);
  after.copy("w1", { tab: {} });
  assert.ok(
    !fs.readFileSync(path.join(folder, FOLDER, "w1.json"), "utf8").includes("one.bin"),
    "once every window copied has opened everything"
  );
});
