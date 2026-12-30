import { tag, u16, u32 } from "@/firmware/me/bytes";
import { homeDirectory, type MFSLowLevelFile } from "@/firmware/me/fileSystem/mfs";
import type { MFSHomeRecord } from "@/firmware/me/models/fileSystemFacts";

/**
 * File 7 of a CSME 11–14 volume, `fitc.cfg`, written anew where the one in the dump is gone or
 * belongs to another file 6 (upstream's `Design/ME_CLEANING.md` §6).
 *
 * File 7 is file 6's own list cut down to what the OEM may set: every folder row and every OEM row,
 * in order, and the values one after another behind them. So it follows from a file 6 and a value
 * for each OEM row.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile
 */

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Row */
export interface SettingsRow {
  /**
   * The path, or the file's number from CSME 13 on. A folder's ends in "/".
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Row.key
   */
  readonly key: string;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Row.isFolder */
  readonly isFolder: boolean;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Row.isOEM */
  readonly isOEM: boolean;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Row.isEncrypted */
  readonly isEncrypted: boolean;
  /**
   * The row's own bytes: all but size and offset are carried over.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Row.bytes
   */
  readonly bytes: Uint8Array;
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Row.value */
  readonly value: Uint8Array;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Row.name */
const nameOf = (row: SettingsRow): string => row.key.split("/").filter(Boolean).at(-1) ?? row.key;

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Written */
export interface WrittenSettings {
  /** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Written.stream */
  readonly stream: Uint8Array;
  /**
   * Settings the OEM had changed and the new list has no place for: the firmware does not know them
   * any more.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Written.dropped
   */
  readonly dropped: readonly string[];
  /**
   * Settings that could not be read, by path: they hold Intel's default, the three system ids zeros.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Written.unread
   */
  readonly unread: readonly string[];
  /**
   * Those of them that are not encrypted: lost, or damaged.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Written.lost
   */
  readonly lost: readonly string[];
  /**
   * Settings known to come out other than the OEM's on some boards.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Written.uncertain
   */
  readonly uncertain: readonly string[];
  /**
   * AMT has been in use, and changes settings that only the OEM's file would tell from the OEM's own.
   *
   * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.Written.isAMTUsed
   */
  readonly isAMTUsed: boolean;
}

const EMPTY = new Uint8Array(0);

const same = (one: Uint8Array | undefined, two: Uint8Array | undefined): boolean =>
  one === undefined || two === undefined
    ? one === two
    : one.length === two.length && one.every((byte, at) => byte === two[at]);

// MARK: - The list

/**
 * The rows of file 6 or 7. Nothing where a row or a value lies outside the file, or values share
 * bytes: no real file does, and a made-up one could ask for gigabytes.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.rows
 */
export function settingsRows(file: Uint8Array, major: number): SettingsRow[] | undefined {
  const isNamed = major < 13;
  const length = isNamed ? 28 : 12;
  if (file.length < 4) return undefined;
  const count = u32(file, 0);
  if (count === 0 || count > Math.floor((file.length - 4) / length)) return undefined;
  const rows: SettingsRow[] = [];
  const folders: string[] = [];
  let valueBytes = 0;
  const start = 4 + count * length;
  for (let index = 0; index < count; index++) {
    const at = 4 + index * length;
    const bytes = file.slice(at, at + length);
    let key = u32(bytes, 0).toString(16);
    let isFolder = false;
    let isEncrypted = false;
    const options = u16(bytes, isNamed ? 16 : 10);
    const size = u16(bytes, isNamed ? 18 : 8);
    const offset = u32(bytes, isNamed ? 24 : 4);
    if (isNamed) {
      const name = tag(bytes, 0, 12).split("\0", 1)[0] ?? "";
      const mode = u16(bytes, 14);
      isFolder = (mode & (1 << 12)) !== 0;
      isEncrypted = (mode & (1 << 10)) !== 0;
      if (isFolder) {
        if (name === "..") folders.pop();
        else folders.push(name);
        if (folders.length > 16) return undefined;
        key = folders.join("/") + (name === ".." ? "/../" : "/");
      } else {
        key = [...folders, name].join("/");
      }
    }
    if (!isFolder && size > 0) {
      valueBytes += size;
      if (
        offset < start ||
        offset > file.length ||
        size > file.length - offset ||
        valueBytes > file.length - start
      ) {
        return undefined;
      }
    }
    rows.push({
      key,
      isFolder,
      isOEM: (options & 1) !== 0,
      isEncrypted,
      bytes,
      value: isFolder || size === 0 ? EMPTY : file.slice(offset, offset + size),
    });
  }
  return rows;
}

/**
 * The file 7 that belongs to `intel`, the rows of a file 6.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.stream
 */
function streamOf(
  intel: readonly SettingsRow[],
  major: number,
  value: (row: SettingsRow) => Uint8Array
): Uint8Array | undefined {
  const isNamed = major < 13;
  const length = isNamed ? 28 : 12;
  const rows = intel.filter((row) => row.isFolder || row.isOEM);
  const start = 4 + rows.length * length;
  const contents = rows.map((row) => (row.isFolder ? EMPTY : value(row)));
  if (contents.some((content) => content.length > 0xffff)) return undefined;
  const out = new Uint8Array(contents.reduce((sum, content) => sum + content.length, start));
  const view = new DataView(out.buffer);
  view.setUint32(0, rows.length, true);
  let end = start;
  rows.forEach((row, index) => {
    const at = 4 + index * length;
    const content = contents[index] ?? EMPTY;
    out.set(row.bytes, at);
    if (row.isFolder) {
      view.setUint32(at + 24, start, true);
      return;
    }
    view.setUint16(at + (isNamed ? 18 : 8), content.length, true);
    view.setUint32(at + (isNamed ? 24 : 4), end, true);
    out.set(content, end);
    end += content.length;
  });
  return out;
}

// MARK: - The two ways to it

/**
 * `oem`, written for the file 6 `old`, brought in line with `changed`: the OEM's values go over, and
 * what it had left at Intel's default takes the new default. Nothing where a value does not read, or
 * the two lists are not of one kind.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.converted
 */
export function convertedSettings(
  oem: Uint8Array,
  old: Uint8Array,
  changed: Uint8Array,
  major: number
): WrittenSettings | undefined {
  const set = settingsRows(oem, major);
  const before = settingsRows(old, major);
  const after = settingsRows(changed, major);
  if (set === undefined || before === undefined || after === undefined) return undefined;
  const values = valuesOf(set);
  const defaults = valuesOf(before);
  if (!isOneVariant(before, after)) return undefined;
  let isWhole = true;
  const stream = streamOf(after, major, (row) => {
    const value = values.get(row.key);
    if (value === undefined) return unset(row);
    const merged = mergedValue(value, defaults.get(row.key), row, major, false);
    if (merged === undefined) isWhole = false;
    return merged ?? row.value;
  });
  if (!isWhole || stream === undefined) return undefined;
  return {
    stream,
    dropped: droppedSettings(
      set.map((row) => ({ row, value: row.value })),
      { defaults, after, major, isRunning: false }
    ),
    unread: [],
    lost: [],
    uncertain: [],
    isAMTUsed: false,
  };
}

/**
 * Whether most settings of one file 6 have a place in another: a Corporate ME has far more of them
 * than a Consumer one.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.isOneVariant
 */
export function isOneVariant(
  before: readonly SettingsRow[],
  after: readonly SettingsRow[]
): boolean {
  const places = new Set(after.map((row) => row.key));
  return before.filter((row) => places.has(row.key)).length * 2 > before.length;
}

/**
 * Why the running files do not give a file 7; `missing` names the files that are gone, by path.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.NotRebuilt
 */
export class SettingsNotRebuilt extends Error {
  readonly reason: "generation" | "unreadable" | { readonly missing: readonly string[] };

  constructor(reason: SettingsNotRebuilt["reason"]) {
    super(typeof reason === "string" ? reason : "missing");
    this.reason = reason;
    this.name = "SettingsNotRebuilt";
  }
}

/**
 * The file 7 a board of CSME 11 or 12 was built with, as far as its running files in `/home` tell.
 * `old` is the file 6 of the volume, `own` the firmware's. Throws where the running files do not
 * read, or one is gone: all 59 dumps upstream has at hand have every setting that is not encrypted.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.rebuilt
 */
export function rebuiltSettings(options: {
  readonly files: readonly MFSLowLevelFile[];
  readonly old: Uint8Array;
  readonly own: Uint8Array;
  readonly major: number;
  readonly platform: number;
}): WrittenSettings {
  const { files, major, platform } = options;
  if (major !== 11 && major !== 12) throw new SettingsNotRebuilt("generation");
  const home = homeDirectory({ files, variant: "CSME", major, minor: 0, platform });
  const before = settingsRows(options.old, major);
  const after = settingsRows(options.own, major);
  if (home === undefined || before === undefined || after === undefined) {
    throw new SettingsNotRebuilt("unreadable");
  }
  const running = new Map<
    string,
    { readonly isEncrypted: boolean; readonly content: Uint8Array | undefined }
  >();
  const contents = new Map<number, MFSLowLevelFile>();
  for (const file of files) if (!contents.has(file.index)) contents.set(file.index, file);
  const walk = (entries: readonly MFSHomeRecord[], path: string) => {
    for (const entry of entries) {
      const key = `${path}/${entry.name}`;
      if (entry.isFolder) {
        walk(entry.children, key);
        continue;
      }
      // A file nothing was written into has a row and either no content or its integrity table alone.
      const file = contents.get(entry.fileIndex);
      const isLost =
        file === undefined
          ? entry.integrityProtection
          : !file.intact ||
            (entry.size === 0 && file.content.length > 0 && entry.integrity === undefined);
      running.set(key, {
        isEncrypted: entry.encryptionProtection,
        content: isLost ? undefined : (file?.content.slice(0, entry.size) ?? EMPTY),
      });
    }
  };
  walk(home.entries, "home");

  const settings = before.filter((row) => !row.isFolder && row.isOEM && !row.isEncrypted);
  if (settings.length === 0) throw new SettingsNotRebuilt("unreadable");
  const missing = settings.map((row) => row.key).filter((key) => !running.has(key));
  if (missing.length > 0) throw new SettingsNotRebuilt({ missing });

  const defaults = valuesOf(before);
  const unread: string[] = [];
  const lost: string[] = [];
  const uncertain: string[] = [];
  let isAMTUsed = false;
  const stream = streamOf(after, major, (row) => {
    const file = running.get(row.key);
    if (file === undefined) {
      // The old file 6 had it, so it was lost; otherwise it is new.
      if (defaults.has(row.key)) {
        unread.push(row.key);
        if (!row.isEncrypted) lost.push(row.key);
      }
      return unset(row);
    }
    if (row.isEncrypted || file.isEncrypted) {
      unread.push(row.key);
      // The tool writes zeros for the three ids Intel leaves empty.
      return row.value.length === 0 && nameOf(row).startsWith("sysintid")
        ? new Uint8Array(4)
        : row.value;
    }
    if (CHANGING.has(row.key)) uncertain.push(row.key);
    if (STATE.has(row.key)) {
      if (AMT_STATE.has(row.key) && !same(file.content, defaults.get(row.key))) isAMTUsed = true;
      return row.value;
    }
    const { content } = file;
    // Empty where Intel has a value: known of the clock profiles and of `csme_pins` alone,
    // elsewhere it may be a lost file.
    const isReadable =
      content !== undefined &&
      (content.length > 0 ||
        row.value.length === 0 ||
        SPARE_PROFILES.has(row.key) ||
        row.key === PINS);
    const value = isReadable
      ? mergedValue(content, defaults.get(row.key), row, major, true)
      : undefined;
    if (value === undefined) {
      unread.push(row.key);
      lost.push(row.key);
    }
    return value ?? row.value;
  });
  if (stream === undefined) throw new SettingsNotRebuilt("unreadable");
  const read = before.flatMap((row) => {
    const file = running.get(row.key);
    return file === undefined ||
      file.isEncrypted ||
      STATE.has(row.key) ||
      file.content === undefined
      ? []
      : [{ row, value: file.content }];
  });
  const dropped = droppedSettings(read, { defaults, after, major, isRunning: true });
  return { stream, dropped, unread, lost, uncertain, isAMTUsed };
}

/**
 * `file` with the values of `keys` that `other` holds. Both are written for the file 6 `intel`.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.replacing
 */
export function replacedSettings(
  keys: ReadonlySet<string>,
  streams: { readonly file: Uint8Array; readonly other: Uint8Array; readonly intel: Uint8Array },
  major: number
): Uint8Array | undefined {
  const list = settingsRows(streams.intel, major);
  const file = settingsRows(streams.file, major);
  const other = settingsRows(streams.other, major);
  if (list === undefined || file === undefined || other === undefined) return undefined;
  const own = valuesOf(file);
  const given = valuesOf(other);
  return streamOf(
    list,
    major,
    (row) => (keys.has(row.key) ? given.get(row.key) : undefined) ?? own.get(row.key) ?? row.value
  );
}

// MARK: - A value

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.spareProfiles */
const SPARE_PROFILES: ReadonlySet<string> = new Set(
  Array.from({ length: 15 }, (_, at) => `home/icc/prof${at + 1}`)
);

/**
 * A setting the OEM did not touch, or the old file 6 did not have. The tool leaves the spare clock
 * profiles empty in every build (70 images of CSME 11), whatever Intel's default holds.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.unset
 */
const unset = (row: SettingsRow): Uint8Array => (SPARE_PROFILES.has(row.key) ? EMPTY : row.value);

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.amtState */
const AMT_STATE: ReadonlySet<string> = new Set([
  "home/amt/rtfd/re.state",
  "home/amt/skip_rtfd/prov.state",
  "home/amt/skip_rtfd/uim.policy",
  "home/amt/skip_rtfd/unprov.rcvry",
]);
/**
 * What the engine writes for itself: file 7 holds Intel's default there. End of Manufacturing is
 * among them; a factory that orders it closed is not told from a board that has closed it, and open
 * can be closed later.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.state
 */
const STATE: ReadonlySet<string> = new Set([
  ...AMT_STATE,
  "home/bup/invokemebx",
  "home/bup/mbp",
  "home/fwupdate/fwuavgerase",
  "home/fwupdate/fwuavgwrite",
  "home/icc/dynregs",
  "home/mca/eom",
]);
const RULES = "home/policy/cfgmgr/cfg_rules";
const PINS = "home/gpio/csme_pins";
const SELF_TEST = "home/policy/Bist/auto_config";
/**
 * Came out other than the OEM's on 6, 5 and 3 of the 15 boards that could be checked.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.changing
 */
const CHANGING: ReadonlySet<string> = new Set([
  RULES,
  "home/chipsetinit/mphytbl",
  "home/icc/mphytbl",
  "home/mca/eom",
]);
/**
 * A rule: number (4 bytes), access (3), length of the value (1), value (4). 999 numbers a place that
 * is not in use; which are, differs between builds.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.ruleLength
 */
const RULE_LENGTH = 12;
const UNUSED_RULE = 999;
/**
 * The rules whose value is the engine's own finding, not a setting.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.runningRules
 */
const RUNNING_RULES: ReadonlySet<number> = new Set([0, 1, 2, 29, 31, 32]);

/**
 * `value` for `row`, whose default was `old` in the file 6 it was made for. Nothing where it does
 * not fit the row.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.merged
 */
function mergedValue(
  value: Uint8Array,
  old: Uint8Array | undefined,
  row: SettingsRow,
  major: number,
  isRunning: boolean
): Uint8Array | undefined {
  if (isRules(row, major)) {
    // One file of many settings: each is judged by itself.
    const set = ruleValues(value);
    const before = old === undefined ? new Map<number, Rule>() : ruleValues(old);
    if (set === undefined || before === undefined || ruleValues(row.value) === undefined) {
      return undefined;
    }
    const out = row.value.slice();
    for (let at = 0; at < out.length; at += RULE_LENGTH) {
      const number = u32(out, at);
      const setting = set.get(number);
      if (
        number === UNUSED_RULE ||
        (isRunning && RUNNING_RULES.has(number)) ||
        setting === undefined
      ) {
        continue;
      }
      // An OEM changes the access of a rule too (rule 7 on 4 of 43 dumps).
      if (!same(setting.access, before.get(number)?.access)) out.set(setting.access, at + 4);
      if (!same(setting.value, before.get(number)?.value)) out.set(setting.value, at + 8);
    }
    return out;
  }
  if (isRunning && row.key === SELF_TEST && value.length === 4) {
    // Bit 15: the test has run.
    const setting = value.slice();
    setting[1] = (setting[1] ?? 0) & 0x7f;
    return same(setting, old) ? row.value : setting;
  }
  return same(value, old) ? unset(row) : value;
}

/**
 * The settings among `values` that differ from the old default and that `after` has no place for: a
 * whole record, or a rule in the file of rules.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.dropped
 */
function droppedSettings(
  values: readonly { readonly row: SettingsRow; readonly value: Uint8Array }[],
  options: {
    readonly defaults: ReadonlyMap<string, Uint8Array>;
    readonly after: readonly SettingsRow[];
    readonly major: number;
    readonly isRunning: boolean;
  }
): string[] {
  const { defaults, after, major, isRunning } = options;
  const places = valuesOf(after.filter((row) => row.isOEM));
  return values
    .filter(({ row, value }) => {
      const old = defaults.get(row.key);
      if (row.isFolder || !row.isOEM || same(value, old)) return false;
      const place = places.get(row.key);
      if (place === undefined) return true;
      if (!isRules(row, major)) return false;
      const set = ruleValues(value);
      const known = ruleValues(place);
      if (set === undefined || known === undefined) return false;
      const before = (old === undefined ? undefined : ruleValues(old)) ?? new Map<number, Rule>();
      return [...set].some(([number, rule]) => {
        const was = before.get(number);
        return (
          !known.has(number) &&
          !(isRunning && RUNNING_RULES.has(number)) &&
          (was === undefined || !same(was.access, rule.access) || !same(was.value, rule.value))
        );
      });
    })
    .map(({ row }) => row.key);
}

/**
 * From CSME 13 on a file goes by its number; the first byte is the table's.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.isRules
 */
const isRules = (row: SettingsRow, major: number): boolean =>
  major < 13 ? row.key === RULES : (Number.parseInt(row.key, 16) & 0xff_ffff) === 0x09_0100;

interface Rule {
  readonly access: Uint8Array;
  readonly value: Uint8Array;
}

/** @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/OEMSettingsFile.swift#OEMSettingsFile.ruleValues */
function ruleValues(file: Uint8Array): Map<number, Rule> | undefined {
  if (file.length % RULE_LENGTH !== 0) return undefined;
  const out = new Map<number, Rule>();
  for (let at = 0; at < file.length; at += RULE_LENGTH) {
    const number = u32(file, at);
    if (number === UNUSED_RULE) continue;
    if (file[at + 7] !== 4 || out.has(number)) return undefined;
    out.set(number, { access: file.slice(at + 4, at + 7), value: file.slice(at + 8, at + 12) });
  }
  return out;
}

/** The first of two rows of one key counts. */
function valuesOf(rows: readonly SettingsRow[]): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const row of rows) if (!row.isFolder && !out.has(row.key)) out.set(row.key, row.value);
  return out;
}
