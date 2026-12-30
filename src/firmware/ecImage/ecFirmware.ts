import {
  type AddressRange,
  type ECChipFamily,
  ENE_8051,
  ecChipFamilyOf,
  familyVersion,
  inAddressRange,
  readFamily,
} from "@/firmware/ecImage/ecChipFamily";
import {
  type ECBuildRecord,
  type ECPageCalls,
  readECBuildRecord,
  readECPageCalls,
} from "@/firmware/ecImage/ecPageCalls";
import {
  decodeNDS32,
  NDS32_GLOBAL_POINTER,
  NDS32_STACK_POINTER,
  NDS32Constants,
  nds32Effects,
} from "@/firmware/ecImage/nds32Decode";
import { sha256 } from "@/firmware/me/crypto/digest";

/**
 * How the extent was found.
 *
 * - `crt0` — the end of the `.data` copy the reset code makes;
 * - `heuristic` — the last byte that is not 0xFF, rounded up to 4.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.ExtentSource
 */
export type ECExtentSource = "crt0" | "heuristic";

/**
 * A byte the EC rewrites: where, what the slice holds, what the identity takes.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.MaskedByte
 */
export interface ECMaskedByte {
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.MaskedByte.offset */
  readonly offset: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.MaskedByte.actual */
  readonly actual: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.MaskedByte.normalised */
  readonly normalised: number;
}

/**
 * An EC firmware image read from a slice of a dump: where the linked image ends, its
 * identity, and what of the slice is not the image.
 *
 * The identity is the SHA-256 of [0, extent) with the bytes the EC rewrites in its own
 * flash set to the family's values, so a BIOS copy and a read of the chip of the same
 * firmware are one module. The extent is where the start-up code's `.data` copy source
 * ends — the end of what the linker placed — and, when that code cannot be read, the
 * last byte that is not erased (`heuristic`).
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware
 */
export interface ECFirmware {
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.family */
  readonly family: ECChipFamily;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.sliceSize */
  readonly sliceSize: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.extent */
  readonly extent: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.extentSource */
  readonly extentSource: ECExtentSource;
  /**
   * The SHA-256 of the whole slice as read, lowercase hex.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.rawSHA256
   */
  readonly rawSHA256: string;
  /**
   * The module's identity: [0, extent) normalised, lowercase hex.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.sha256
   */
  readonly sha256: string;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.masked */
  readonly masked: readonly ECMaskedByte[];
  /**
   * True when bytes past the image are the EC's run-time data — a read of the chip,
   * not a copy in a BIOS update.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.chipRead
   */
  readonly chipRead: boolean;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.version */
  readonly version: string | undefined;
  /**
   * The image as Ghidra gets it: [0, extent), normalised.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.image
   */
  readonly image: Uint8Array;
  /**
   * What the reset code does, when it was read.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.startup
   */
  readonly startup: ECStartup | undefined;
  /**
   * The image's data RAM (upstream's TOOL_CONTRACTS §18 W11).
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.ram
   */
  readonly ram: ECDataRAM;
  /**
   * The calls across code pages and the interrupt vectors, for a family whose code selects its
   * pages through XDATA; undefined for every other.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.pageCalls
   */
  readonly pageCalls: ECPageCalls | undefined;
  /**
   * The written bytes of the slice past the image's last page: not known to be the EC's, and no
   * part of the module. Undefined when there are none.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.afterImage
   */
  readonly afterImage: ECAfterImage | undefined;
  /**
   * When the image was built and for which series, where it says so.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.buildRecord
   */
  readonly buildRecord: ECBuildRecord | undefined;
}

/** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.AfterImage */
export interface ECAfterImage {
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.AfterImage.first */
  readonly first: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.AfterImage.count */
  readonly count: number;
}

/**
 * Why a slice is not read as an EC image.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.Failure
 * @upstream-differs a tagged object, where upstream has an enum with payloads
 */
export type ECFirmwareFailure =
  | { readonly kind: "notEC" }
  | { readonly kind: "tailNotErased"; readonly firstAt: number; readonly extent: number }
  /**
   * A call leads into the run-time area: the image is longer than the family's limit, and its
   * code would be cut off.
   */
  | { readonly kind: "codeInRuntimeArea"; readonly target: number; readonly from: number };

/** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.Failure.description */
export function ecFirmwareFailureText(failure: ECFirmwareFailure): string {
  if (failure.kind === "notEC") return "not an EC firmware image of a known family";
  if (failure.kind === "codeInRuntimeArea") {
    return (
      `the call at 0x${hex(failure.from)} leads to 0x${hex(failure.target)}, inside the area the ` +
      "EC keeps its run-time data in: the image's code would be cut off there"
    );
  }
  return (
    `the slice holds bytes past the image's end (0x${hex(failure.extent)}) at ` +
    `0x${hex(failure.firstAt)}, outside the area the EC keeps its run-time data in: neither ` +
    "an erased BIOS copy nor a read of the chip"
  );
}

const hex = (value: number): string => value.toString(16).toUpperCase();

/** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.isEC */
export const isECImage = (data: Uint8Array): boolean => ecChipFamilyOf(data) !== undefined;

/**
 * An image that says where it ends, by what tells it and without the hashes, for a search that
 * tries many places. Undefined where `readECFirmware` would refuse the bytes, and for every other
 * family.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.pagedImage
 */
export function pagedECImage(data: Uint8Array):
  | {
      readonly name: string | undefined;
      readonly series: string | undefined;
      readonly slotEnd: number;
    }
  | undefined {
  const family = readFamily(ENE_8051, data);
  if (family?.slotEnd === undefined) return undefined;
  const calls = readECPageCalls(data, family);
  if (calls === undefined || calls.rows.some((row) => row.target >= family.runtimeAreaStart)) {
    return undefined;
  }
  return {
    name: familyVersion(family, data),
    series: readECBuildRecord(data)?.series,
    slotEnd: family.slotEnd,
  };
}

/**
 * The slice read as an EC image, or why it is not one. `recorded` is the data RAM of a
 * program made earlier, whose blocks stand as they were laid; without it the RAM is read
 * from the image.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.init
 * @upstream-differs a refusal is answered, not thrown: Swift's `throws` is a union here
 */
export function readECFirmware(
  data: Uint8Array,
  recorded?: AddressRange
):
  | { readonly ok: true; readonly firmware: ECFirmware }
  | { readonly ok: false; readonly failure: ECFirmwareFailure } {
  const family = ecChipFamilyOf(data);
  if (family === undefined) return { ok: false, failure: { kind: "notEC" } };
  // The reset code is read for NDS32 only: an 8051 image's extent is where its bytes end.
  const startup = family.architecture === "nds32" ? readECStartup(data, family) : undefined;
  let extent: number;
  let extentSource: ECExtentSource;
  const end = startup === undefined ? undefined : startupDataSourceEnd(startup);
  if (end !== undefined) {
    extent = end;
    extentSource = "crt0";
  } else {
    const limit = Math.min(data.length, family.runtimeAreaStart);
    let last = limit - 1;
    while (last >= 0 && data[last] === 0xff) last -= 1;
    extent = Math.min(data.length, (last + 1 + 3) & ~3);
    extentSource = "heuristic";
  }
  // An 8051's XDATA is where the family says: nothing is read for it.
  const ram: ECDataRAM =
    recorded !== undefined
      ? { range: recorded, source: "family" }
      : (startup?.ram ??
        (family.architecture === "nds32"
          ? assumedRAM(
              family,
              "the first vector is no jump into the image: the reset code was not read"
            )
          : { range: family.ram, source: "family" }));

  const pageCalls = readECPageCalls(data, family);
  const buildRecord = pageCalls === undefined ? undefined : readECBuildRecord(data);
  const cut = pageCalls?.rows.find((row) => row.target >= family.runtimeAreaStart);
  if (cut !== undefined) {
    return { ok: false, failure: { kind: "codeInRuntimeArea", target: cut.target, from: cut.at } };
  }

  // Past the image: erased in a BIOS copy; in a chip read, the EC's run-time data and
  // nothing between.
  let firstWritten: number | undefined;
  for (let at = extent; at < data.length; at++) {
    if (data[at] !== 0xff) {
      firstWritten = at;
      break;
    }
  }
  if (firstWritten !== undefined && firstWritten < family.runtimeAreaStart) {
    return { ok: false, failure: { kind: "tailNotErased", firstAt: firstWritten, extent } };
  }

  const slotEnd = family.slotEnd ?? data.length;
  let afterFirst: number | undefined;
  let afterCount = 0;
  for (let at = slotEnd; at < data.length; at++) {
    if (data[at] === 0xff) continue;
    afterFirst ??= at;
    afterCount += 1;
  }

  const image = data.slice(0, extent);
  const masked: ECMaskedByte[] = [];
  for (const [offset, value] of [...family.rewrittenBytes].sort((a, b) => a[0] - b[0])) {
    if (offset >= extent) continue;
    // Another value than the EC writes there is the image's own.
    if (family.rewrittenValues?.has(image[offset] as number) === false) continue;
    masked.push({ offset, actual: image[offset] as number, normalised: value });
    image[offset] = value;
  }
  return {
    ok: true,
    firmware: {
      family,
      sliceSize: data.length,
      extent,
      extentSource,
      rawSHA256: digestHex(data),
      sha256: digestHex(image),
      masked,
      // Past the image's last page the bytes are not known to be the EC's.
      chipRead:
        firstWritten !== undefined && firstWritten < (family.slotEnd ?? Number.POSITIVE_INFINITY),
      version: familyVersion(family, data),
      image,
      startup,
      ram,
      pageCalls,
      afterImage: afterFirst === undefined ? undefined : { first: afterFirst, count: afterCount },
      buildRecord,
    },
  };
}

/**
 * The slice read as an EC image; nothing when it is not one.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.init
 * @upstream-differs upstream's `try?` at every call site in the app
 */
export const ecFirmwareOf = (data: Uint8Array): ECFirmware | undefined => {
  const read = readECFirmware(data);
  return read.ok ? read.firmware : undefined;
};

/**
 * The name a module gets: the version string, in the letters a module's name may have.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.moduleName
 */
export function ecModuleName(firmware: ECFirmware): string {
  const { version, buildRecord } = firmware;
  const identity = firmware.sha256.slice(0, 8);
  // A project's name is the same in all its versions: the identity tells them apart.
  let text: string;
  if (version !== undefined) {
    text = firmware.family.textNamesProject === true ? `${version}-${identity}` : version;
  } else {
    text = `${buildRecord?.series === undefined ? "EC" : `ENE-${buildRecord.series}`}-${identity}`;
  }
  const name = Array.from(text, (one) => (/^[A-Za-z0-9._-]$/.test(one) ? one : "-")).join("");
  return name === "" ? "EC" : name;
}

/**
 * The SHA-256 of `data`, lowercase hex.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.hex
 */
function digestHex(data: Uint8Array): string {
  let text = "";
  for (const byte of sha256(data)) text += byte.toString(16).padStart(2, "0");
  return text;
}

/**
 * What says where the data RAM lies.
 *
 * - `reset_code` — the stack pointer, gp and the stores of the reset code;
 * - `family` — the chip family's place, the reset code giving none.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM.Source
 */
export type ECDataRAMSource = "reset_code" | "family";

/**
 * Where an image's data RAM lies, and what says so.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM.init
 */
export interface ECDataRAM {
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM.range */
  readonly range: AddressRange;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM.source */
  readonly source: ECDataRAMSource;
  /**
   * Why the family's place was taken, or what the reset code leaves open about the range it
   * gives. Undefined when nothing is.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM.doubt
   */
  readonly doubt?: string | undefined;
}

/**
 * The longest range taken for a RAM: more is no EC's.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM.longest
 */
const LONGEST_RAM = 0x100000;

/** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM.assumed */
const assumedRAM = (family: ECChipFamily, why: string): ECDataRAM => ({
  range: family.ram,
  source: "family",
  doubt: why,
});

/**
 * The rule of upstream's TOOL_CONTRACTS §18 W11. `stored` are the constant addresses the
 * reset code stores through; `unplaced` says it has a store whose address was not read;
 * `runs` are the stretches it clears or copies to, whose length it says; `unmeasured`, that
 * it has one whose length was not read.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECDataRAM.read
 */
function readDataRAM(
  read: {
    readonly stack: number | undefined;
    readonly globalPointer: number | undefined;
    readonly stored: readonly number[];
    readonly runs: readonly AddressRange[];
    readonly unplaced: boolean;
    readonly unmeasured: boolean;
    readonly imageEnd: number;
  },
  family: ECChipFamily
): ECDataRAM {
  const { stack, globalPointer, stored, runs } = read;
  if (stack === undefined) {
    return assumedRAM(family, "the reset code sets no stack pointer that can be read");
  }
  // What lies in the flash or at the registers says nothing of the RAM: past the chip's
  // flash too, which a short slice does not reach the end of.
  const flashEnd = Math.max(read.imageEnd, family.flashBase + (family.hostUpdateSize ?? 0));
  const mayBeRAM = (address: number): boolean =>
    address >= flashEnd && address < family.registers.start;
  const written = stored.filter(mayBeRAM);
  const places =
    globalPointer !== undefined && mayBeRAM(globalPointer) ? [...written, globalPointer] : written;
  if (stack > family.ram.start && stack <= family.ram.end) {
    const outside =
      places.find((one) => !inAddressRange(family.ram, one)) ??
      runs.find((run) => inAddressRange(family.ram, run.start) && run.end > family.ram.end)?.end;
    return {
      range: family.ram,
      source: "reset_code",
      doubt:
        outside === undefined
          ? undefined
          : `the reset code also uses 0x${hex(outside)}, outside the block`,
    };
  }
  if (stack > family.registers.start) {
    return assumedRAM(family, `the stack pointer 0x${hex(stack)} lies at the registers`);
  }
  const below = places.filter((one) => one < stack);
  if (below.length === 0) {
    return assumedRAM(
      family,
      `nothing the reset code sets or writes below the stack pointer 0x${hex(stack)} ` +
        "says where the RAM begins"
    );
  }
  const start = below.reduce((least, one) => Math.min(least, one));
  // A run that begins below the stack pointer and ends past it: the stack is not the RAM's
  // end.
  let end = stack;
  for (const run of runs) {
    if (run.start >= start && run.start < stack && run.end <= family.registers.start) {
      end = Math.max(end, run.end);
    }
  }
  if (end - start > LONGEST_RAM) {
    return assumedRAM(family, `0x${hex(start)} to 0x${hex(end)} is longer than any EC's RAM`);
  }
  let doubt: string | undefined;
  const above = places.find((one) => one >= end);
  if (above !== undefined) {
    doubt = `the reset code also uses 0x${hex(above)}, past the block's end`;
  } else if (read.unplaced) {
    doubt = "the reset code has a store whose address was not read: the RAM may begin lower";
  } else if (read.unmeasured) {
    doubt =
      "the reset code clears or copies a run whose length was not read: the RAM may reach further";
  } else if (!written.some((one) => one < stack)) {
    doubt = "only gp gives the block's beginning: the RAM may begin lower";
  }
  return { range: { start, end }, source: "reset_code", doubt };
}

/** What a callee need not keep: r0-r5 and r15-r27. */
const CALLER_SAVED: readonly number[] = [
  0, 1, 2, 3, 4, 5, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
];

/**
 * What the reset code does, read from its instructions: the `.data` copy (source,
 * target, length) and the call it ends in, `main`.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup
 */
export interface ECStartup {
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.resetEntry */
  readonly resetEntry: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.dataSource */
  readonly dataSource: number | undefined;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.dataTarget */
  readonly dataTarget: number | undefined;
  /** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.dataLength */
  readonly dataLength: number | undefined;
  /**
   * The last direct call before the reset code's endless loop.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.main
   */
  readonly main: number | undefined;
  /**
   * What the reset code leaves in `gp` (r29) when it calls `main`: the base the code
   * addresses its globals from. Nothing when it sets none.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.globalPointer
   */
  readonly globalPointer: number | undefined;
  /**
   * The data RAM, by the stack pointer it sets, gp and what it stores through.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.ram
   */
  readonly ram: ECDataRAM;
}

/** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.dataSourceEnd */
export const startupDataSourceEnd = (startup: ECStartup): number | undefined =>
  startup.dataSource === undefined || startup.dataLength === undefined
    ? undefined
    : startup.dataSource + startup.dataLength;

/**
 * The reset code read; nothing when the first vector is not a jump into the image.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECStartup.init
 */
export function readECStartup(data: Uint8Array, family: ECChipFamily): ECStartup | undefined {
  const first = decodeNDS32(data, 0);
  if (first === undefined || first.op.kind !== "jump" || first.op.target >= data.length) {
    return undefined;
  }
  const reset = first.op.target;
  // Two readings of one walk. `constants` and `copied` find the `.data` copy as they always
  // have: the image's extent and so its identity rest on it. `careful` and `stored` are for
  // the RAM alone: every store counts, and no constant outlives a write to its register.
  const constants = new NDS32Constants();
  const careful = new NDS32Constants();
  const copied: number[] = [];
  let builtStack = false;
  let tested: number | undefined;
  let source: number | undefined;
  let length: number | undefined;
  let lastCall: number | undefined;
  let main: number | undefined;
  let gp: number | undefined;
  let sp: number | undefined;
  let ramPointer: number | undefined;
  const stored: number[] = [];
  let afterSource = 0;
  let unplaced = false;
  // The value a loop is guarded by (`beqz`), its run's length in bytes, until the first
  // store after it: that begins the run. A guard without a count is one whose value is not
  // known.
  let guard: { readonly count: number | undefined } | undefined;
  let unmeasured = false;
  const runs: AddressRange[] = [];
  const store = (base: number | undefined, imm: number): boolean => {
    if (base === undefined) return false;
    const at = base + imm;
    stored.push(at);
    if (guard === undefined) return true;
    const { count } = guard;
    guard = undefined;
    if (count === undefined) unmeasured = true;
    else if (count > 0 && count <= LONGEST_RAM && at >= 0 && at < 0xffff_ffff) {
      runs.push({ start: at, end: at + count });
    }
    return true;
  };
  let offset = reset;
  for (let step = 0; step < 400; step++) {
    const instruction = decodeNDS32(data, offset);
    if (instruction === undefined) break;
    const op = instruction.op;
    switch (op.kind) {
      case "branchZero":
        if (op.ifZero) {
          tested = op.rt;
          guard = { count: careful.get(op.rt) };
        }
        break;
      case "load": {
        // The first load from a constant address in the image, past the vectors: the
        // copy's source, its length the register the copy was guarded by.
        if (source !== undefined) break;
        const base = constants.get(op.ra);
        if (base === undefined) break;
        const at = base + op.imm;
        const count = tested === undefined ? undefined : constants.get(tested);
        if (at >= 0x100 && at < data.length && count !== undefined && count > 0) {
          source = at;
          length = count;
          afterSource = copied.length;
        }
        break;
      }
      case "store": {
        const base = constants.get(op.ra);
        if (base !== undefined) copied.push(base + op.imm);
        if (!store(careful.get(op.ra), op.imm) && op.ra !== NDS32_STACK_POINTER) unplaced = true;
        break;
      }
      case "call":
        lastCall = op.target;
        break;
      case "callRegister":
        lastCall = constants.get(op.rb);
        break;
      case "jump":
        if (op.target === instruction.address) main = lastCall;
        break;
      default:
        break;
    }
    switch (op.kind) {
      case "other": {
        const effects = nds32Effects(data, offset);
        const written = effects.store;
        const onStack = written?.kind === "at" && written.base === NDS32_STACK_POINTER;
        if (written !== undefined && !onStack) {
          if (written.kind === "somewhere" || !store(careful.get(written.base), written.offset)) {
            unplaced = true;
          }
        }
        // The stack's own use moves sp, not where it began.
        careful.forget(effects.writes.filter((one) => one !== NDS32_STACK_POINTER));
        if (effects.branches) guard = undefined;
        if (onStack) builtStack = false;
        break;
      }
      case "call":
      case "callRegister":
        careful.forget(CALLER_SAVED);
        break;
      default:
        if (
          op.kind === "add" &&
          op.rt === NDS32_STACK_POINTER &&
          op.ra === NDS32_STACK_POINTER &&
          !builtStack
        ) {
          break;
        }
        careful.step(op);
        break;
    }
    // `sethi sp` and the `ori` or `addi` after it are one constant, until the stack is used.
    switch (op.kind) {
      case "constant":
      case "move":
        if (op.rt === NDS32_STACK_POINTER) builtStack = true;
        break;
      case "add":
        if (op.rt === NDS32_STACK_POINTER) builtStack = false;
        break;
      case "store":
        if (op.ra === NDS32_STACK_POINTER) builtStack = false;
        break;
      case "call":
      case "callRegister":
        builtStack = false;
        guard = undefined;
        break;
      case "jump":
      case "jumpRegister":
        guard = undefined;
        break;
      case "branchZero":
        if (!op.ifZero) guard = undefined;
        break;
      default:
        break;
    }
    constants.step(op);
    if (main !== undefined) break;
    gp = constants.get(NDS32_GLOBAL_POINTER);
    sp = careful.get(NDS32_STACK_POINTER);
    ramPointer = careful.get(NDS32_GLOBAL_POINTER);
    offset += instruction.length;
  }
  // Without main the walk ran past the reset code: what it left in the registers is not the
  // reset code's.
  const ram =
    main === undefined
      ? assumedRAM(family, "the reset code was not followed to its call of main")
      : readDataRAM(
          {
            stack: sp,
            globalPointer: ramPointer,
            stored,
            runs,
            unplaced,
            unmeasured,
            imageEnd: data.length,
          },
          family
        );
  const target =
    source === undefined
      ? undefined
      : copied.slice(afterSource).find((at) => inAddressRange(ram.range, at));
  const copies =
    source !== undefined &&
    length !== undefined &&
    source + length <= data.length &&
    target !== undefined;
  return {
    resetEntry: reset,
    dataSource: copies ? source : undefined,
    dataTarget: copies ? target : undefined,
    dataLength: copies ? length : undefined,
    main,
    globalPointer: main === undefined ? undefined : gp,
    ram,
  };
}
