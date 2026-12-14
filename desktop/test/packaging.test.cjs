// What electron-builder packs (`build.files` in package.json): every module the shell's own code
// requires by a relative path, or the packed app fails to start on the first `require`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const packed = new Set(require("../package.json").build.files);

test("every module the shell requires is packed", () => {
  const required = new Set();
  for (const name of fs.readdirSync(root).filter((one) => one.endsWith(".cjs"))) {
    if (!packed.has(name)) continue;
    const text = fs.readFileSync(path.join(root, name), "utf8");
    for (const match of text.matchAll(/require\("\.\/([^"]+\.cjs)"\)/g)) required.add(match[1]);
  }
  const missing = [...required].filter((one) => !packed.has(one));
  assert.deepEqual(missing, []);
});

// The MIT licence and the notices of the work inside must accompany the built program: they are
// put beside the executable, where Electron's own licence files are.
test("the licence texts are put beside the program", () => {
  const { extraFiles } = require("../package.json").build;
  assert.deepEqual(
    extraFiles.map((one) => one.to),
    ["LICENSE.txt", "THIRD_PARTY_NOTICES.txt"]
  );
  for (const { from } of extraFiles) assert.ok(fs.existsSync(path.join(root, from)), from);
});

test("the notices name every package the app is built from", () => {
  const notices = fs.readFileSync(path.join(root, "..", "THIRD_PARTY_NOTICES.md"), "utf8");
  const { dependencies } = require("../../package.json");
  const missing = Object.keys(dependencies).filter((one) => !notices.includes(one));
  assert.deepEqual(missing, []);
});
