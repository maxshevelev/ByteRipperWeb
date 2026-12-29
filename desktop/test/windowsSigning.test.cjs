const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { isSigned, readSettings, signArguments, signed, signer } = require("../windowsSigning.cjs");

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "signing-"));
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));

/** The headers of a 64-bit program, with a certificate table of `size` bytes. */
function program(name, size) {
  const bytes = Buffer.alloc(1024);
  bytes.write("MZ", 0, "latin1");
  bytes.writeUInt32LE(0x80, 0x3c);
  bytes.writeUInt32LE(0x4550, 0x80);
  bytes.writeUInt16LE(0x20b, 0x98);
  bytes.writeUInt32LE(size, 0x98 + 112 + 4 * 8 + 4);
  const file = path.join(folder, name);
  fs.writeFileSync(file, bytes);
  return file;
}

test("a build on a machine that names no certificate is not signed", () => {
  const win = { signExecutable: false };
  assert.equal(signed(win, undefined), win);
});

test("settings that name no key are refused", () => {
  const file = path.join(folder, "settings.json");
  fs.writeFileSync(file, JSON.stringify({ pkcs11Module: "x.dylib" }));
  assert.throws(() => readSettings({ BYTERIPPER_WINDOWS_SIGNING: file }), /names neither/);
});

test("every signature carries a time stamp, or it would end with the certificate", () => {
  const args = signArguments({ pkcs12: "a.p12" }, "in.exe", "out.exe");
  assert.equal(args[args.indexOf("-ts") + 1], "http://time.certum.pl");
});

test("a file its maker signed is left alone, an unsigned one is replaced", async () => {
  const calls = [];
  const sign = signer({ pkcs12: "a.p12" }, async (_tool, args) => {
    calls.push(args);
    fs.writeFileSync(args.at(-1), "signed");
  });
  const theirs = program("theirs.dll", 64);
  const ours = program("ours.exe", 0);
  assert.equal(isSigned(theirs), true);
  await sign({ path: theirs });
  assert.equal(calls.length, 0);
  await sign({ path: ours });
  assert.equal(fs.readFileSync(ours, "utf8"), "signed");
});

test("a file that cannot be signed fails the build and leaves nothing half done", async () => {
  let attempts = 0;
  const sign = signer({ pkcs12: "a.p12" }, async (_tool, args) => {
    attempts++;
    fs.writeFileSync(args.at(-1), "half");
    throw new Error("no time server");
  });
  const file = program("fails.exe", 0);
  await assert.rejects(sign({ path: file }), /no time server/);
  assert.equal(attempts, 3);
  assert.equal(fs.existsSync(`${file}.signed`), false);
  assert.equal(isSigned(file), false);
});
