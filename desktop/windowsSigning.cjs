// Signs the Windows build with the publisher's certificate (Authenticode), which is what
// SmartScreen and Edge keep a reputation for. It is another signature than SHA256SUMS.sig, the
// one Check for Update… goes by (release-key.cjs), and is made first: the checksums are of the
// signed files.
//
// The certificate is named outside the repository, in ~/.config/byteripperweb/windows-signing.json
// or the file $BYTERIPPER_WINDOWS_SIGNING names:
//
//   { "pkcs11Module": "<library>", "certificate": "<id or pkcs11: URI>", "key": "<id or URI>",
//     "chain": "<PEM of the authority's certificates>" }     a key kept in a card or a cloud
//   { "pkcs12": "<file>", "passwordFile": "<file>" }         a key in a file: a test one
//
// With "timestamp" for another time server. Without the file the build is not signed. osslsigncode
// does the work, on any system: `brew install osslsigncode`.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TIMESTAMP = "http://time.certum.pl";
const ATTEMPTS = 3;

/**
 * Runs a tool, and fails with what it said. It is given no input at all: with the pipe node opens
 * by default osslsigncode does not read the password file and asks a terminal that is not there.
 */
function run(tool, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, { stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    child.stdout.on("data", (text) => (said += text));
    child.stderr.on("data", (text) => (said += text));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${tool} could not sign ${args.at(-3)}: ${said.trim()}`));
    });
  });
}

/** Where the certificate is named; nothing when the build is not to be signed. */
function readSettings(environment = process.env) {
  const named = environment.BYTERIPPER_WINDOWS_SIGNING;
  const file = named || path.join(os.homedir(), ".config/byteripperweb/windows-signing.json");
  if (!named && !fs.existsSync(file)) return undefined;
  const settings = JSON.parse(fs.readFileSync(file, "utf8"));
  const inFile = settings.pkcs12 !== undefined;
  const inToken = settings.pkcs11Module && settings.certificate && settings.key;
  if (!inFile && !inToken) {
    throw new Error(`${file} names neither a pkcs12 nor a pkcs11Module, certificate and key`);
  }
  return settings;
}

/** osslsigncode's arguments that sign `input` into `output`. */
function signArguments(settings, input, output) {
  const args = ["sign"];
  if (settings.pkcs12 !== undefined) {
    args.push("-pkcs12", settings.pkcs12);
    if (settings.passwordFile) args.push("-readpass", settings.passwordFile);
  } else {
    args.push("-pkcs11module", settings.pkcs11Module);
    args.push("-pkcs11cert", settings.certificate, "-key", settings.key);
    if (settings.chain) args.push("-ac", settings.chain);
  }
  args.push("-h", "sha256", "-n", "ByteRipper", "-i", "https://maxshevelev.github.io/ByteRipper/");
  // Without a time stamp the signature ends with the certificate, in every release already out.
  args.push("-ts", settings.timestamp ?? TIMESTAMP, "-in", input, "-out", output);
  return args;
}

/** Whether a Windows program or library carries a signature: its certificate table is not empty. */
function isSigned(file) {
  const handle = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(4096);
    const read = fs.readSync(handle, head, 0, head.length, 0);
    const pe =
      read >= 0x40 && head.toString("latin1", 0, 2) === "MZ" ? head.readUInt32LE(0x3c) : read;
    if (pe + 24 + 152 > read || head.readUInt32LE(pe) !== 0x4550) {
      throw new Error(`${file} is not a Windows program`);
    }
    const optional = pe + 24;
    const directories = optional + (head.readUInt16LE(optional) === 0x20b ? 112 : 96);
    return head.readUInt32LE(directories + 4 * 8 + 4) !== 0;
  } finally {
    fs.closeSync(handle);
  }
}

/** electron-builder's hook: signs one file in place. A library its own maker signed stays so. */
function signer(settings, execute = run) {
  return async ({ path: file }) => {
    if (isSigned(file)) return;
    const output = `${file}.signed`;
    for (let attempt = 1; ; attempt++) {
      fs.rmSync(output, { force: true });
      try {
        await execute("osslsigncode", signArguments(settings, file, output));
        break;
      } catch (error) {
        fs.rmSync(output, { force: true });
        // The time server answers nearly always, but a build asks it some twenty times.
        if (attempt === ATTEMPTS) throw error;
      }
    }
    fs.chmodSync(output, fs.statSync(file).mode);
    fs.renameSync(output, file);
  };
}

/** The "win" block of the build, signing with `settings` or, without them, as it is. */
function signed(win, settings) {
  if (settings === undefined) return win;
  return {
    ...win,
    signExecutable: true,
    signExts: [".dll"],
    signtoolOptions: { sign: signer(settings), signingHashAlgorithms: ["sha256"] },
  };
}

module.exports = { readSettings, signArguments, isSigned, signer, signed };
