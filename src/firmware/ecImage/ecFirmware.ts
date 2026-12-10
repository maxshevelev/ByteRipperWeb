import {
  type ECChipFamily,
  ecChipFamilyOf,
  familyVersion,
  inAddressRange,
} from "@/firmware/ecImage/ecChipFamily";
import { decodeNDS32, NDS32_GLOBAL_POINTER, NDS32Constants } from "@/firmware/ecImage/nds32Decode";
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
}

/**
 * Why a slice is not read as an EC image.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.Failure
 * @upstream-differs a tagged object, where upstream has an enum with payloads
 */
export type ECFirmwareFailure =
  | { readonly kind: "notEC" }
  | { readonly kind: "tailNotErased"; readonly firstAt: number; readonly extent: number };

/** @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.Failure.description */
export function ecFirmwareFailureText(failure: ECFirmwareFailure): string {
  if (failure.kind === "notEC") return "not an EC firmware image of a known family";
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
 * The slice read as an EC image, or why it is not one.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECFirmware.swift#ECFirmware.init
 * @upstream-differs a refusal is answered, not thrown: Swift's `throws` is a union here
 */
export function readECFirmware(
  data: Uint8Array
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

  const image = data.slice(0, extent);
  const masked: ECMaskedByte[] = [];
  for (const [offset, value] of [...family.rewrittenBytes].sort((a, b) => a[0] - b[0])) {
    if (offset >= extent) continue;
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
      chipRead: firstWritten !== undefined,
      version: familyVersion(family, data),
      image,
      startup,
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
  const text = firmware.version ?? `EC-${firmware.sha256.slice(0, 8)}`;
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
  const constants = new NDS32Constants();
  let tested: number | undefined;
  let source: number | undefined;
  let target: number | undefined;
  let length: number | undefined;
  let lastCall: number | undefined;
  let main: number | undefined;
  let gp: number | undefined;
  let offset = reset;
  for (let step = 0; step < 400; step++) {
    const instruction = decodeNDS32(data, offset);
    if (instruction === undefined) break;
    const op = instruction.op;
    switch (op.kind) {
      case "branchZero":
        if (op.ifZero) tested = op.rt;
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
        }
        break;
      }
      case "store": {
        if (source === undefined || target !== undefined) break;
        const base = constants.get(op.ra);
        if (base === undefined) break;
        const at = base + op.imm;
        if (inAddressRange(family.ram, at)) target = at;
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
    constants.step(op);
    if (main !== undefined) break;
    gp = constants.get(NDS32_GLOBAL_POINTER);
    offset += instruction.length;
  }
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
  };
}
