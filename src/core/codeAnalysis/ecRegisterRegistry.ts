import {
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readDictionary,
  readInt,
  readRaw,
  readString,
} from "@/core/codeAnalysis/json";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { characters, compareStrings, trimWhitespaces } from "@/core/codeAnalysis/swiftStrings";
import { type AddressRange, type ECChipFamily, ITE_NDS32 } from "@/firmware/ecImage/ecChipFamily";

/**
 * The shared registry of an EC chip's registers and interrupts: one name for each register
 * address and each interrupt number, kept once for every review of that chip's firmware. One file
 * per chip model, `registers/<chip>.json`, whose `version` rises with every change; each entry
 * keeps its current state and every earlier one, so the map as it stood at any version can be
 * rebuilt. Only the server writes the file; a mirror keeps the server's copy
 * (`ContentStore.mirrorRegisters`). The types and the reading; offering an entry is the server's.
 */

/**
 * Whether an entry is a register, by address, or an interrupt, by number.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterKind
 */
export type ECRegisterKind = "register" | "irq";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterKind */
export const EC_REGISTER_KINDS: readonly ECRegisterKind[] = ["register", "irq"];

/**
 * How far an entry's name is known.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterStatus
 */
export type ECRegisterStatus = "published" | "firmware" | "guess" | "unverified";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterStatus */
export const EC_REGISTER_STATUSES: readonly ECRegisterStatus[] = [
  "published",
  "firmware",
  "guess",
  "unverified",
];
const STATUSES = EC_REGISTER_STATUSES;

/**
 * How strong a name of this status is: a stronger one may confirm a weaker.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterStatus.rank
 */
export function ecRegisterStatusRank(status: ECRegisterStatus): number {
  switch (status) {
    case "unverified":
      return 0;
    case "guess":
      return 1;
    case "firmware":
      return 2;
    case "published":
      return 3;
  }
}

/**
 * A field of a register: bits `lsb ..< lsb + width`, and for a GPIO bit the package pin it
 * drives or reads, and what shows it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit.init
 */
export interface ECRegisterBit {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit.lsb */
  readonly lsb: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit.width */
  readonly width: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit.meaning */
  readonly meaning?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit.pin */
  readonly pin?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit.package */
  readonly package?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterBit.source */
  readonly source?: string | undefined;
}

const readBit: Read<ECRegisterBit> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    lsb: c.decode("lsb", readInt),
    width: c.decode("width", readInt),
    name: c.decode("name", readString),
    meaning: c.decodeIfPresent("meaning", readString),
    pin: c.decodeIfPresent("pin", readString),
    package: c.decodeIfPresent("package", readString),
    source: c.decodeIfPresent("source", readString),
  };
};

const encodeBit = (bit: ECRegisterBit): Encoded => ({ ...bit });

/**
 * What shows a name: the module and the code addresses in it, or a text.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEvidence
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEvidence.init
 */
export interface ECRegisterEvidence {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEvidence.module */
  readonly module?: SHA256Digest | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEvidence.addresses */
  readonly addresses?: readonly string[] | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEvidence.text */
  readonly text?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEvidence */
export const ECRegisterEvidence = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEvidence.isEmpty */
  isEmpty(evidence: ECRegisterEvidence): boolean {
    return (
      evidence.module === undefined &&
      (evidence.addresses ?? []).length === 0 &&
      trimWhitespaces(evidence.text ?? "") === ""
    );
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      module: c.decodeIfPresent("module", SHA256Digest.decode),
      addresses: c.decodeIfPresent("addresses", readArray(readString)),
      text: c.decodeIfPresent("text", readString),
    };
  }) as Read<ECRegisterEvidence>,

  encode(evidence: ECRegisterEvidence): Encoded {
    return {
      module: evidence.module?.encode(),
      addresses: evidence.addresses,
      text: evidence.text,
    };
  },
};

/**
 * One state of an entry: the current one, or one the history keeps.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.init
 */
export interface ECRegisterState {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.aliases */
  readonly aliases?: readonly string[] | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.width */
  readonly width?: number | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.block */
  readonly block?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.description */
  readonly description?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.bits */
  readonly bits?: readonly ECRegisterBit[] | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.status */
  readonly status: ECRegisterStatus;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.evidence */
  readonly evidence?: ECRegisterEvidence | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.by */
  readonly by?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.at */
  readonly at: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.reason */
  readonly reason?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.changedIn */
  readonly changedIn: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.replacedIn */
  readonly replacedIn?: number | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState */
export const ECRegisterState = {
  /**
   * The name and the aliases.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.names
   */
  names(state: ECRegisterState): string[] {
    return [state.name, ...(state.aliases ?? [])];
  },

  /**
   * Whether the state stood at `version`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterState.stood
   */
  stood(state: ECRegisterState, version: number): boolean {
    return (
      state.changedIn <= version && (state.replacedIn === undefined || version < state.replacedIn)
    );
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      name: c.decode("name", readString),
      aliases: c.decodeIfPresent("aliases", readArray(readString)),
      width: c.decodeIfPresent("width", readInt),
      block: c.decodeIfPresent("block", readString),
      description: c.decodeIfPresent("description", readString),
      bits: c.decodeIfPresent("bits", readArray(readBit)),
      status: c.decode("status", readRaw(STATUSES)),
      evidence: c.decodeIfPresent("evidence", ECRegisterEvidence.decode),
      by: c.decodeIfPresent("by", readString),
      at: c.decode("at", readString),
      reason: c.decodeIfPresent("reason", readString),
      changedIn: c.decode("changedIn", readInt),
      replacedIn: c.decodeIfPresent("replacedIn", readInt),
    };
  }) as Read<ECRegisterState>,

  encode(state: ECRegisterState): Encoded {
    return {
      name: state.name,
      aliases: state.aliases,
      width: state.width,
      block: state.block,
      description: state.description,
      bits: state.bits?.map(encodeBit),
      status: state.status,
      evidence:
        state.evidence === undefined ? undefined : ECRegisterEvidence.encode(state.evidence),
      by: state.by,
      at: state.at,
      reason: state.reason,
      changedIn: state.changedIn,
      replacedIn: state.replacedIn,
    };
  },
};

/**
 * A register's or an interrupt's entry: its current state and every one before it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEntry
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEntry.init
 */
export interface ECRegisterEntry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEntry.current */
  readonly current: ECRegisterState;
  /**
   * The states before the current one, oldest first.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEntry.history
   */
  readonly history?: readonly ECRegisterState[] | undefined;
  /**
   * The version an operator removed the entry in; undefined while it stands.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEntry.removedIn
   */
  readonly removedIn?: number | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEntry */
export const ECRegisterEntry = {
  /**
   * The state that stood at `version`; undefined before the entry was added or after it was
   * removed.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEntry.state
   */
  state(entry: ECRegisterEntry, version: number): ECRegisterState | undefined {
    if (entry.removedIn !== undefined && version >= entry.removedIn) return undefined;
    if (ECRegisterState.stood(entry.current, version)) return entry.current;
    return [...(entry.history ?? [])]
      .reverse()
      .find((each) => ECRegisterState.stood(each, version));
  },

  /**
   * Every name the entry has had, current first, then the history's newest first.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterEntry.everNames
   */
  everNames(entry: ECRegisterEntry): string[] {
    const seen: string[] = [];
    for (const state of [entry.current, ...[...(entry.history ?? [])].reverse()]) {
      for (const name of ECRegisterState.names(state)) if (!seen.includes(name)) seen.push(name);
    }
    return seen;
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      current: c.decode("current", ECRegisterState.decode),
      history: c.decodeIfPresent("history", readArray(ECRegisterState.decode)),
      removedIn: c.decodeIfPresent("removedIn", readInt),
    };
  }) as Read<ECRegisterEntry>,

  encode(entry: ECRegisterEntry): Encoded {
    return {
      current: ECRegisterState.encode(entry.current),
      history: entry.history?.map(ECRegisterState.encode),
      removedIn: entry.removedIn,
    };
  },
};

/**
 * A chip model the registry keeps a file for.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip.init
 */
export interface ECRegisterChip {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip.id */
  readonly id: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip.family */
  readonly family: ECChipFamily;
  /**
   * The package every chip of the model seen so far comes in: a pin carries over between boards
   * only in it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip.package
   */
  readonly package?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip */
export const ECRegisterChip = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip.it8227e */
  it8227e: { id: "it8227e", family: ITE_NDS32, package: "TQFP128" } as ECRegisterChip,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip.all */
  get all(): readonly ECRegisterChip[] {
    return [ECRegisterChip.it8227e];
  },

  /**
   * Where the chip's registers lie.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip.window
   */
  window(chip: ECRegisterChip): AddressRange {
    return chip.family.registers;
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChip.named */
  named(id: string): ECRegisterChip | undefined {
    const lowered = id.toLowerCase();
    return ECRegisterChip.all.find((chip) => chip.id === lowered);
  },
};

/**
 * A bit's pin on the chip's package, and what shows it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterPin
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterPin.init
 */
export interface ECRegisterPin {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterPin.pin */
  readonly pin: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterPin.source */
  readonly source?: string | undefined;
}

/**
 * Whether the pin is reasoned out rather than read off a board: its source says `inference`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterPin.isInference
 */
export function ecRegisterPinIsInference(pin: ECRegisterPin): boolean {
  return pin.source?.includes("inference") ?? false;
}

const MAX_U64 = (1n << 64n) - 1n;

/** `UInt64(text, radix:)`: digits with an optional `+`, within 64 bits. */
function parseU64(text: string, radix: 10 | 16): bigint | undefined {
  const digits = radix === 10 ? /^\+?[0-9]+$/u : /^\+?[0-9a-fA-F]+$/u;
  if (!digits.test(text)) return undefined;
  const body = text.startsWith("+") ? text.slice(1) : text;
  const value = BigInt(radix === 10 ? body : `0x${body}`);
  return value <= MAX_U64 ? value : undefined;
}

/**
 * One chip's file.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile
 */
export interface ECRegisterFile {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.schema */
  readonly schema: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.chip */
  readonly chip: string;
  /**
   * Rises by one with every change.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.version
   */
  readonly version: number;
  /**
   * By address, `0x00F01C00`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.registers
   */
  readonly registers: Readonly<Record<string, ECRegisterEntry>>;
  /**
   * By number, `160`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.irqs
   */
  readonly irqs: Readonly<Record<string, ECRegisterEntry>>;
}

const filterEntries = (
  entries: Readonly<Record<string, ECRegisterEntry>>,
  keep: (entry: ECRegisterEntry) => boolean
): Record<string, ECRegisterEntry> =>
  Object.fromEntries(Object.entries(entries).filter(([, entry]) => keep(entry)));

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile */
export const ECRegisterFile = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.currentSchema */
  currentSchema: 1,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.init */
  make(
    chip: string,
    version = 0,
    registers: Record<string, ECRegisterEntry> = {},
    irqs: Record<string, ECRegisterEntry> = {}
  ): ECRegisterFile {
    return { schema: ECRegisterFile.currentSchema, chip, version, registers, irqs };
  },

  /**
   * A bit's package pin, by the bit's name (`GPF0`), for the bits of the standing registers whose
   * pin is numbered in `package`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.pins
   */
  pins(file: ECRegisterFile, pkg: string | undefined): Record<string, ECRegisterPin> {
    if (pkg === undefined) return {};
    const pins: Record<string, ECRegisterPin> = {};
    for (const entry of Object.values(ECRegisterFile.standing(file, "register"))) {
      for (const bit of entry.current.bits ?? []) {
        if (bit.package !== pkg || bit.pin === undefined || bit.pin === "") continue;
        pins[bit.name] = { pin: bit.pin, source: bit.source };
      }
    }
    return pins;
  },

  /**
   * `it8227e@12`: what a review cites for the map it read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.stamp
   */
  stamp(file: ECRegisterFile): string {
    return `${file.chip}@${file.version}`;
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.entries */
  entries(file: ECRegisterFile, kind: ECRegisterKind): Readonly<Record<string, ECRegisterEntry>> {
    return kind === "register" ? file.registers : file.irqs;
  },

  /**
   * The entries that stand now.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.standing
   */
  standing(file: ECRegisterFile, kind: ECRegisterKind): Record<string, ECRegisterEntry> {
    return filterEntries(
      ECRegisterFile.entries(file, kind),
      (entry) => entry.removedIn === undefined
    );
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.entry */
  entry(file: ECRegisterFile, kind: ECRegisterKind, key: string): ECRegisterEntry | undefined {
    const entries = ECRegisterFile.entries(file, kind);
    return Object.hasOwn(entries, key) ? entries[key] : undefined;
  },

  /**
   * The state of one entry at `version`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.state
   */
  state(
    file: ECRegisterFile,
    kind: ECRegisterKind,
    key: string,
    version: number
  ): ECRegisterState | undefined {
    const entry = ECRegisterFile.entry(file, kind, key);
    return entry === undefined ? undefined : ECRegisterEntry.state(entry, version);
  },

  /**
   * The whole map as it stood at `version`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.map
   */
  map(
    file: ECRegisterFile,
    kind: ECRegisterKind,
    version: number
  ): Record<string, ECRegisterState> {
    const map: Record<string, ECRegisterState> = {};
    for (const [key, entry] of Object.entries(ECRegisterFile.entries(file, kind))) {
      const state = ECRegisterEntry.state(entry, version);
      if (state !== undefined) map[key] = state;
    }
    return map;
  },

  /**
   * The keys that have ever carried `name`, as a name or an alias.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.everName
   */
  everName(file: ECRegisterFile, name: string, kind: ECRegisterKind): string[] {
    return Object.entries(ECRegisterFile.entries(file, kind))
      .filter(([, entry]) => ECRegisterEntry.everNames(entry).includes(name))
      .map(([key]) => key)
      .sort(compareStrings);
  },

  /**
   * The key of a register's address, `0x00F01C00`, or an interrupt's number.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.key
   */
  key(kind: ECRegisterKind, value: bigint): string {
    return kind === "register"
      ? `0x${value.toString(16).toUpperCase().padStart(8, "0")}`
      : value.toString();
  },

  /**
   * A key written another way — `0xf01c00`, `F01C00h`, `160` — in the file's form.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterFile.key
   */
  keyParsing(kind: ECRegisterKind, text: string): string | undefined {
    let body = trimWhitespaces(text);
    if (kind === "irq") {
      const value = parseU64(body, 10);
      return value === undefined ? undefined : ECRegisterFile.key("irq", value);
    }
    if (body.toLowerCase().startsWith("0x")) body = body.slice(2);
    if (body.toLowerCase().endsWith("h")) body = characters(body).slice(0, -1).join("");
    const value = parseU64(body, 16);
    return value === undefined ? undefined : ECRegisterFile.key("register", value);
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      schema: c.decode("schema", readInt),
      chip: c.decode("chip", readString),
      version: c.decode("version", readInt),
      registers: c.decode("registers", readDictionary(ECRegisterEntry.decode)),
      irqs: c.decode("irqs", readDictionary(ECRegisterEntry.decode)),
    };
  }) as Read<ECRegisterFile>,

  encode(file: ECRegisterFile): Encoded {
    const entries = (all: Readonly<Record<string, ECRegisterEntry>>): Encoded =>
      Object.fromEntries(
        Object.entries(all).map(([key, entry]) => [key, ECRegisterEntry.encode(entry)])
      );
    return {
      schema: file.schema,
      chip: file.chip,
      version: file.version,
      registers: entries(file.registers),
      irqs: entries(file.irqs),
    };
  },
};

/**
 * A count of one chip's file, as the served list gives it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChipSummary
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChipSummary.init
 */
export interface ECRegisterChipSummary {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChipSummary.chip */
  readonly chip: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChipSummary.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChipSummary.registers */
  readonly registers: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChipSummary.irqs */
  readonly irqs: number;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterChipSummary */
export const ECRegisterChipSummary = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      chip: c.decode("chip", readString),
      version: c.decode("version", readInt),
      registers: c.decode("registers", readInt),
      irqs: c.decode("irqs", readInt),
    };
  }) as Read<ECRegisterChipSummary>,

  encode(summary: ECRegisterChipSummary): Encoded {
    return { ...summary };
  },
};

/**
 * The spelling rules of a register's name.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterName
 */
export const ECRegisterName = {
  /**
   * A C identifier: a letter or `_`, then letters, digits and `_`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ECRegisterRegistry.swift#ECRegisterName.isIdentifier
   */
  isIdentifier(name: string): boolean {
    return /^[A-Za-z_][A-Za-z0-9_]*$/u.test(name);
  },
};
