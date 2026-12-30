import type { ReviewLevel } from "@/core/codeAnalysis/codeArtifact";
import {
  DecodingError,
  type Encoded,
  Keyed,
  type Read,
  readArray,
  readBool,
  readDictionary,
  readInt,
  readJSON,
  readRaw,
  readString,
} from "@/core/codeAnalysis/json";
import { ModuleInterfaces } from "@/core/codeAnalysis/moduleInterfaces";
import {
  analysisProfileNamed,
  analysisProfileOf,
  RecordsGate,
} from "@/core/codeAnalysis/moduleRecords";
import { storeCodec } from "@/core/codeAnalysis/storeCodec";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The manifests of a code-analysis store and what they name: the shapes a served store sends and
 * a mirror keeps. Every type reads from untrusted JSON and refuses what upstream's `Codable`
 * refuses; a digest or a key is checked where it is read, so a wrong one never becomes a name.
 */

/**
 * The version of the on-disk manifest and bundle shapes. A reader refuses a number it does not
 * know rather than guessing at a newer file — the store's reads do, where the bundle and the
 * manifest are taken in; the types here carry the number.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#CodeAnalysisSchema
 */
export const CodeAnalysisSchema = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#CodeAnalysisSchema.current */
  current: 1,
};

const hexOf = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * A SHA-256 as sixty-four lower-case hex digits: a type rather than a string because a digest is
 * a key, and a wrong spelling has to be refused at the boundary rather than become a directory
 * name.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SHA256Digest
 */
export class SHA256Digest {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SHA256Digest.hex */
  readonly hex: string;

  private constructor(hex: string) {
    this.hex = hex;
  }

  /**
   * The digest `hex` spells, in either case; undefined for anything but sixty-four hex digits.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SHA256Digest.init
   * @upstream-differs ASCII hex digits only: Swift's `isHexDigit` also takes the fullwidth forms,
   * which no SHA-256 is spelled with
   */
  static fromHex(hex: string): SHA256Digest | undefined {
    const lowered = hex.toLowerCase();
    return /^[0-9a-f]{64}$/u.test(lowered) ? new SHA256Digest(lowered) : undefined;
  }

  /**
   * The digest of `data`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SHA256Digest.init
   * @upstream-differs hashed by the codec in force (`storeCodec.ts`): pure TypeScript, or Node's
   * in the shell's main process
   */
  static of(data: Uint8Array | string): SHA256Digest {
    const bytes = typeof data === "string" ? encodeUtf8(data) : data;
    return new SHA256Digest(hexOf(storeCodec().sha256(bytes)));
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SHA256Digest.init */
  static decode: Read<SHA256Digest> = (value, path) => {
    const text = readString(value, path);
    const digest = SHA256Digest.fromHex(text);
    if (digest === undefined) throw new DecodingError(`${text} is not a SHA-256`, path);
    return digest;
  };

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SHA256Digest.encode */
  encode(): string {
    return this.hex;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SHA256Digest.description */
  get description(): string {
    return this.hex;
  }

  toString(): string {
    return this.hex;
  }

  equals(other: SHA256Digest | undefined): boolean {
    return other !== undefined && other.hex === this.hex;
  }

  /** Negative, zero or positive as `a` sorts before, with or after `b`. */
  static compare(a: SHA256Digest, b: SHA256Digest): number {
    return a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0;
  }
}

/**
 * A file or directory name the store may use: ASCII letters, digits, dot, underscore and hyphen;
 * not empty, and not a path traversal.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SafeName
 */
export const SafeName = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SafeName.isSafe */
  isSafe(text: string): boolean {
    return text !== "." && text !== ".." && /^[A-Za-z0-9._-]+$/u.test(text);
  },
};

/**
 * The manifest's address: a module's bytes and the recipe that analyzed them. The same module
 * with another exporter or another Ghidra is a different key, which is why an analysis is never
 * silently overwritten by a newer tool.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisKey
 */
export class AnalysisKey {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisKey.module */
  readonly module: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisKey.recipe */
  readonly recipe: string;

  private constructor(module: SHA256Digest, recipe: string) {
    this.module = module;
    this.recipe = recipe;
  }

  /**
   * The key of `module` and `recipe`; undefined for a recipe that is not a safe name.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisKey.init
   */
  static make(module: SHA256Digest, recipe: string): AnalysisKey | undefined {
    return SafeName.isSafe(recipe) ? new AnalysisKey(module, recipe) : undefined;
  }

  /**
   * The key `"<module-sha>/<recipe>"` spells, the form a reference and a bundle list.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisKey.init
   */
  static parse(text: string): AnalysisKey | undefined {
    const slash = text.indexOf("/");
    if (slash < 0) return undefined;
    const module = SHA256Digest.fromHex(text.slice(0, slash));
    return module === undefined ? undefined : AnalysisKey.make(module, text.slice(slash + 1));
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisKey.init */
  static decode: Read<AnalysisKey> = (value, path) => {
    const text = readString(value, path);
    const key = AnalysisKey.parse(text);
    if (key === undefined) throw new DecodingError(`${text} is not <module-sha>/<recipe>`, path);
    return key;
  };

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisKey.description */
  get description(): string {
    return `${this.module.hex}/${this.recipe}`;
  }

  toString(): string {
    return this.description;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisKey.encode */
  encode(): string {
    return this.description;
  }

  /** Negative, zero or positive as `a` sorts before, with or after `b`. */
  static compare(a: AnalysisKey, b: AnalysisKey): number {
    return a.description < b.description ? -1 : a.description > b.description ? 1 : 0;
  }
}

const strings = readArray(readString);

/**
 * A masked byte of an EC module: where, what the slice held, and what the identity hashes.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Masked
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Masked.init
 */
export interface ECMasked {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Masked.offset */
  readonly offset: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Masked.actual */
  readonly actual: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Masked.normalised */
  readonly normalised: number;
}

/**
 * A flash address past the extent the code refers to, with the instruction that does.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.FlashRef
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.FlashRef.init
 */
export interface ECFlashRef {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.FlashRef.address */
  readonly address: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.FlashRef.from */
  readonly from: number;
}

/**
 * An EC program's data RAM, and what gave it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.RAM
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.RAM.init
 */
export interface ECModuleRAM {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.RAM.start */
  readonly start: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.RAM.end */
  readonly end: number;
  /**
   * `reset_code`, or `family` where the reset code did not say.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.RAM.from
   */
  readonly from: string;
  /**
   * What the reset code leaves open about the range, in words.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.RAM.doubt
   */
  readonly doubt?: string | undefined;
}

/**
 * An EC firmware module's facts beside its identity: its identity hashes [0, `extent`) of the
 * slice it was read from, with the bytes the EC rewrites in its own flash normalised.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.init
 */
export interface ECModuleFacts {
  /**
   * The chip family's id: `ite-nds32`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.family
   */
  readonly family: string;
  /**
   * Where the linked image ends; only [0, extent) is the module.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.extent
   */
  readonly extent: number;
  /**
   * `crt0` (the reset code's `.data` copy) or `heuristic` (last byte not erased).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.extentSource
   */
  readonly extentSource: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.sliceSize */
  readonly sliceSize: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.rawSHA256 */
  readonly rawSHA256: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.masked */
  readonly masked: readonly ECMasked[];
  /**
   * The slice is a read of the chip: past the image, the EC's run-time data.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.chipRead
   */
  readonly chipRead: boolean;
  /**
   * How many bytes the BIOS's EC update writes — not the extent.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.hostUpdateSize
   */
  readonly hostUpdateSize?: number | undefined;
  /**
   * The ITE signature text: a mark of the toolchain, not the firmware's version. Stored as
   * `signature`; a module written before reads it from `version`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.signature
   */
  readonly signature?: string | undefined;
  /**
   * The flash addresses past the extent the code refers to.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.refsPastExtent
   */
  readonly refsPastExtent?: readonly ECFlashRef[] | undefined;
  /**
   * The program's data RAM and what gave it. Undefined in a module made before it was
   * recorded: the family's range then.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.ram
   */
  readonly ram?: ECModuleRAM | undefined;
  /**
   * What the creation of an image whose code selects its flash pages could and could not read of
   * it (upstream's TOOL_CONTRACTS §18 W13). Addresses in the image. Undefined for every other
   * image.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.pages
   */
  readonly pages?: ECModulePages | undefined;
}

/**
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.init
 */
export interface ECModulePages {
  /**
   * The build record's date and series.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.built
   */
  readonly built?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.series */
  readonly series?: string | undefined;
  /**
   * The start of the run-time area where the code gives it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.runtimeArea
   */
  readonly runtimeArea?: number | undefined;
  /**
   * The places of interrupt vectors that hold no `LJMP`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.vectorsNotRead
   */
  readonly vectorsNotRead: readonly number[];
  /**
   * Table rows left as code; those of them past the module's end.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.farCallsNotRead
   */
  readonly farCallsNotRead: readonly number[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.farCallsPastEnd */
  readonly farCallsPastEnd: readonly number[];
  /**
   * Flows from the common pages straight into the window.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.windowCalls
   */
  readonly windowCalls: readonly ECFlowInto[];
}

/**
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.FlowInto
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.FlowInto.init
 */
export interface ECFlowInto {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.FlowInto.from */
  readonly from: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.Pages.FlowInto.to */
  readonly to: number;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts */
export const ECModuleFacts = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.init */
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      family: c.decode("family", readString),
      extent: c.decode("extent", readInt),
      extentSource: c.decode("extent_source", readString),
      sliceSize: c.decode("slice_size", readInt),
      rawSHA256: c.decode("raw_sha256", readString),
      masked: c.decode(
        "masked",
        readArray((item, at) => {
          const m = Keyed.of(item, at);
          return {
            offset: m.decode("offset", readInt),
            actual: m.decode("actual", readInt),
            normalised: m.decode("normalised", readInt),
          };
        })
      ),
      chipRead: c.decode("chip_read", readBool),
      hostUpdateSize: c.decodeIfPresent("host_update_size", readInt),
      signature:
        c.decodeIfPresent("signature", readString) ?? c.decodeIfPresent("version", readString),
      refsPastExtent: c.decodeIfPresent(
        "refs_past_extent",
        readArray((item, at) => {
          const r = Keyed.of(item, at);
          return { address: r.decode("address", readInt), from: r.decode("from", readInt) };
        })
      ),
      ram: c.decodeIfPresent("ram", (item, at) => {
        const r = Keyed.of(item, at);
        return {
          start: r.decode("start", readInt),
          end: r.decode("end", readInt),
          from: r.decode("from", readString),
          doubt: r.decodeIfPresent("doubt", readString),
        };
      }),
      pages: c.decodeIfPresent("pages", (item, at) => {
        const p = Keyed.of(item, at);
        return {
          built: p.decodeIfPresent("built", readString),
          series: p.decodeIfPresent("series", readString),
          runtimeArea: p.decodeIfPresent("runtime_area", readInt),
          vectorsNotRead: p.decode("vectors_not_read", readArray(readInt)),
          farCallsNotRead: p.decode("far_calls_not_read", readArray(readInt)),
          farCallsPastEnd: p.decode("far_calls_past_end", readArray(readInt)),
          windowCalls: p.decode(
            "window_calls",
            readArray((flow, place) => {
              const f = Keyed.of(flow, place);
              return { from: f.decode("from", readInt), to: f.decode("to", readInt) };
            })
          ),
        };
      }),
    };
  }) as Read<ECModuleFacts>,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ECModuleFacts.encode */
  encode(facts: ECModuleFacts): Encoded {
    return {
      family: facts.family,
      extent: facts.extent,
      extent_source: facts.extentSource,
      slice_size: facts.sliceSize,
      raw_sha256: facts.rawSHA256,
      masked: facts.masked.map((m) => ({
        offset: m.offset,
        actual: m.actual,
        normalised: m.normalised,
      })),
      chip_read: facts.chipRead,
      host_update_size: facts.hostUpdateSize,
      signature: facts.signature,
      refs_past_extent: facts.refsPastExtent?.map((r) => ({ address: r.address, from: r.from })),
      ram:
        facts.ram === undefined
          ? undefined
          : {
              start: facts.ram.start,
              end: facts.ram.end,
              from: facts.ram.from,
              doubt: facts.ram.doubt,
            },
      pages:
        facts.pages === undefined
          ? undefined
          : {
              built: facts.pages.built,
              series: facts.pages.series,
              runtime_area: facts.pages.runtimeArea,
              vectors_not_read: facts.pages.vectorsNotRead,
              far_calls_not_read: facts.pages.farCallsNotRead,
              far_calls_past_end: facts.pages.farCallsPastEnd,
              window_calls: facts.pages.windowCalls.map((f) => ({ from: f.from, to: f.to })),
            },
    };
  },
};

/**
 * The module bytes an analysis belongs to. The hash names the bytes; the rest is what the panel
 * shows beside them.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.init
 */
export interface ModuleIdentity {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.sha256 */
  readonly sha256: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.size */
  readonly size: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.kind */
  readonly kind?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.language */
  readonly language?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.imageBase */
  readonly imageBase?: string | undefined;
  /**
   * The boot phase the UEFI pass typed the entry point for: `pei`, `dxe`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.phase
   */
  readonly phase?: string | undefined;
  /**
   * What an EC module (kind `EC`) was cut from; undefined for any other.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity.ec
   */
  readonly ec?: ECModuleFacts | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleIdentity */
export const ModuleIdentity = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      sha256: c.decode("sha256", SHA256Digest.decode),
      size: c.decode("size", readInt),
      name: c.decode("name", readString),
      kind: c.decodeIfPresent("kind", readString),
      language: c.decodeIfPresent("language", readString),
      imageBase: c.decodeIfPresent("image_base", readString),
      phase: c.decodeIfPresent("phase", readString),
      ec: c.decodeIfPresent("ec", ECModuleFacts.decode),
    };
  }) as Read<ModuleIdentity>,

  encode(identity: ModuleIdentity): Encoded {
    return {
      sha256: identity.sha256.encode(),
      size: identity.size,
      name: identity.name,
      kind: identity.kind,
      language: identity.language,
      phase: identity.phase,
      ec: identity.ec === undefined ? undefined : ECModuleFacts.encode(identity.ec),
      // Last, as upstream's `CodingKeys` declare it.
      image_base: identity.imageBase,
    };
  },
};

/**
 * What produced an analysis: the exporter's version, the Ghidra that ran, and — when the UEFI
 * pass ran — the EDK2 tag it typed with and its scripts.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe.init
 */
export interface AnalysisRecipe {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe.id */
  readonly id: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe.exporter */
  readonly exporter: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe.ghidra */
  readonly ghidra?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe.script */
  readonly script: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe.types */
  readonly types?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe.passes */
  readonly passes?: readonly string[] | undefined;
}

const pathSafe = (text: string): string =>
  text.replace(/[^A-Za-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe */
export const AnalysisRecipe = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      id: c.decode("id", readString),
      exporter: c.decode("exporter", readInt),
      ghidra: c.decodeIfPresent("ghidra", readString),
      script: c.decode("script", readString),
      types: c.decodeIfPresent("types", readString),
      passes: c.decodeIfPresent("passes", strings),
    };
  }) as Read<AnalysisRecipe>,

  encode(recipe: AnalysisRecipe): Encoded {
    return {
      id: recipe.id,
      exporter: recipe.exporter,
      ghidra: recipe.ghidra,
      script: recipe.script,
      types: recipe.types,
      passes: recipe.passes,
    };
  },

  /**
   * The recipe as a path-safe name, e.g. `code-v2-ghidra-12.1.2`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRecipe.identifier
   */
  identifier(exporter: number, ghidra: string | undefined, languagePatch?: string): string {
    const cleaned = pathSafe(ghidra ?? "unknown");
    const id = `code-v${exporter}-ghidra-${cleaned.length === 0 ? "unknown" : cleaned}`;
    return languagePatch === undefined ? id : `${id}-lang-${pathSafe(languagePatch)}`;
  },
};

/**
 * The object a manifest names.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisArtifact
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisArtifact.init
 */
export interface AnalysisArtifact {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisArtifact.sha256 */
  readonly sha256: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisArtifact.size */
  readonly size: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisArtifact.mediaType */
  readonly mediaType: string;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisArtifact */
export const AnalysisArtifact = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      sha256: c.decode("sha256", SHA256Digest.decode),
      size: c.decode("size", readInt),
      mediaType: c.decode("media_type", readString),
    };
  }) as Read<AnalysisArtifact>,

  encode(artifact: AnalysisArtifact): Encoded {
    return {
      sha256: artifact.sha256.encode(),
      size: artifact.size,
      media_type: artifact.mediaType,
    };
  },
};

/**
 * Where the module came from, when the caller knows.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SourceIdentity
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SourceIdentity.init
 */
export interface SourceIdentity {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SourceIdentity.path */
  readonly path?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SourceIdentity.document */
  readonly document?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SourceIdentity.node */
  readonly node?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#SourceIdentity */
export const SourceIdentity = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      path: c.decodeIfPresent("path", readString),
      document: c.decodeIfPresent("document", readString),
      node: c.decodeIfPresent("node", readString),
    };
  }) as Read<SourceIdentity>,

  encode(source: SourceIdentity): Encoded {
    return { path: source.path, document: source.document, node: source.node };
  },
};

/**
 * What the artifact holds, counted without parsing its contents here.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.init
 */
export interface AnalysisStats {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.functions */
  readonly functions: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.instructions */
  readonly instructions: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.strings */
  readonly strings: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.postCodeWrites */
  readonly postCodeWrites: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.statusCodeCandidates */
  readonly statusCodeCandidates: number;
  /**
   * How many functions stand at each review level (a link counts as `library`); undefined in a
   * manifest written before it was counted.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.reviewLevels
   */
  readonly reviewLevels?: Readonly<Record<string, number>> | undefined;
  /**
   * How many of the module's functions, globals, types and enums no group of the review holds
   * (`CodeNodes.ungrouped`): an EC review is not complete while any is (ghidra-ec rule 9).
   * Undefined in a manifest written before it was counted, which `recount-stats` fills.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.ungrouped
   */
  readonly ungrouped?: number | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats */
export const AnalysisStats = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisStats.init */
  make(fields: Partial<AnalysisStats> = {}): AnalysisStats {
    return {
      functions: 0,
      instructions: 0,
      strings: 0,
      postCodeWrites: 0,
      statusCodeCandidates: 0,
      ...fields,
    };
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      functions: c.decode("functions", readInt),
      instructions: c.decode("instructions", readInt),
      strings: c.decode("strings", readInt),
      postCodeWrites: c.decode("post_code_writes", readInt),
      statusCodeCandidates: c.decode("status_code_candidates", readInt),
      reviewLevels: c.decodeIfPresent("review_levels", readDictionary(readInt)),
      ungrouped: c.decodeIfPresent("ungrouped", readInt),
    };
  }) as Read<AnalysisStats>,

  encode(stats: AnalysisStats): Encoded {
    return {
      functions: stats.functions,
      instructions: stats.instructions,
      strings: stats.strings,
      post_code_writes: stats.postCodeWrites,
      status_code_candidates: stats.statusCodeCandidates,
      review_levels: stats.reviewLevels,
      ungrouped: stats.ungrouped,
    };
  },
};

/**
 * Whose code a module is, by the review: `edk2`, `edk2_modified`, `amd`, `intel`, `vendor` or
 * `unknown`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin.Category
 */
export type OriginCategory = "edk2" | "edk2_modified" | "amd" | "intel" | "vendor" | "unknown";

/**
 * How sure the origin is: `established` (compared with the source, or named in the module's own
 * bytes) or `inferred` (concluded from patterns).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin.Confidence
 */
export type OriginConfidence = "established" | "inferred";

const originCategories: readonly OriginCategory[] = [
  "edk2",
  "edk2_modified",
  "amd",
  "intel",
  "vendor",
  "unknown",
];
const originConfidences: readonly OriginConfidence[] = ["established", "inferred"];

/**
 * Whose code a module is: the category a review gives it from the module's own bytes, how sure
 * that is, and the vendor's name where the category has one.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin.init
 */
export interface ModuleOrigin {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin.category */
  readonly category: OriginCategory;
  /**
   * Undefined for `unknown`: nothing was concluded.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin.confidence
   */
  readonly confidence?: OriginConfidence | undefined;
  /**
   * The vendor's name, for `vendor` and `edk2_modified`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin.vendor
   */
  readonly vendor?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin */
export const ModuleOrigin = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      category: c.decode("category", readRaw(originCategories)),
      confidence: c.decodeIfPresent("confidence", readRaw(originConfidences)),
      vendor: c.decodeIfPresent("vendor", readString),
    };
  }) as Read<ModuleOrigin>,

  encode(origin: ModuleOrigin): Encoded {
    return { category: origin.category, confidence: origin.confidence, vendor: origin.vendor };
  },

  /**
   * The origin a review document carries, when it carries a readable one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ModuleOrigin.of
   */
  of(reviewDocument: Uint8Array): ModuleOrigin | undefined {
    let object: unknown;
    try {
      object = readJSON(reviewDocument);
    } catch {
      return undefined;
    }
    const isObject = (v: unknown): v is Record<string, unknown> =>
      typeof v === "object" && v !== null && !Array.isArray(v);
    if (!isObject(object) || !isObject(object.origin)) return undefined;
    const origin = object.origin;
    const raw = origin.category;
    if (typeof raw !== "string" || !(originCategories as readonly string[]).includes(raw)) {
      return undefined;
    }
    const category = raw as OriginCategory;
    const word = origin.confidence;
    const confidence =
      typeof word === "string" && (originConfidences as readonly string[]).includes(word)
        ? (word as OriginConfidence)
        : undefined;
    if (confidence === undefined && category !== "unknown") return undefined;
    const vendor =
      typeof origin.vendor === "string" && origin.vendor !== "" ? origin.vendor : undefined;
    return { category, confidence, vendor };
  },
};

/**
 * Which reading of a module an artifact renders: its revision in the module's one history. A
 * mechanical artifact — Ghidra and the UEFI pass, nobody's decisions — has none.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.init
 */
export interface AnalysisReading {
  /**
   * The Ghidra project an earlier build named the reading by; read from an older file only to be
   * ignored.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.project
   */
  readonly project?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.rev */
  readonly rev: number;
  /**
   * The review document harvested with this publish, when there is one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.review
   */
  readonly review?: SHA256Digest | undefined;
  /**
   * The module's description as this publish left it; undefined while nobody has written one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.description
   */
  readonly description?: SHA256Digest | undefined;
  /**
   * Whose code the module is, as the review established it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.origin
   */
  readonly origin?: ModuleOrigin | undefined;
  /**
   * What the module installs, locates and is notified of, as the review read it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.interfaces
   */
  readonly interfaces?: ModuleInterfaces | undefined;
  /**
   * The analysis profile the publish was made under, `"<id>@<version>"`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.profile
   */
  readonly profile?: string | undefined;
  /**
   * Each record the review set and its status, by record id; the rows stay in the review
   * document.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.records
   */
  readonly records?: Readonly<Record<string, string>> | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading */
export const AnalysisReading = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      project: c.decodeIfPresent("project", readString),
      rev: c.decode("rev", readInt),
      review: c.decodeIfPresent("review", SHA256Digest.decode),
      description: c.decodeIfPresent("description", SHA256Digest.decode),
      origin: c.decodeIfPresent("origin", ModuleOrigin.decode),
      interfaces: c.decodeIfPresent("interfaces", ModuleInterfaces.decode),
      profile: c.decodeIfPresent("profile", readString),
      records: c.decodeIfPresent("records", readDictionary(readString)),
    };
  }) as Read<AnalysisReading>,

  encode(reading: AnalysisReading): Encoded {
    return {
      project: reading.project,
      rev: reading.rev,
      review: reading.review?.encode(),
      description: reading.description?.encode(),
      origin: reading.origin === undefined ? undefined : ModuleOrigin.encode(reading.origin),
      interfaces:
        reading.interfaces === undefined ? undefined : ModuleInterfaces.encode(reading.interfaces),
      profile: reading.profile,
      records: reading.records,
    };
  },

  /**
   * The objects this reading names besides the artifact.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.objects
   */
  objects(reading: AnalysisReading): SHA256Digest[] {
    return [reading.review, reading.description].filter(
      (digest): digest is SHA256Digest => digest !== undefined
    );
  },

  /**
   * Whether every record the reading's profile gates is answered.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisReading.recordsAnswered
   */
  recordsAnswered(reading: AnalysisReading): boolean {
    const profile = analysisProfileOf(reading);
    const gatesInterfaces = profile.records.some(
      (each) => each.id === "interfaces" && each.unansweredGate
    );
    if (
      gatesInterfaces &&
      (reading.interfaces === undefined || !ModuleInterfaces.isComplete(reading.interfaces))
    ) {
      return false;
    }
    return RecordsGate.of(profile, reading.records ?? {})?.passed ?? true;
  },
};

/**
 * Who published a revision, as the server knew it from the request's token and from nothing the
 * caller said (`Design/TOOL_CONTRACTS.md` P17). One of the three is set; a form a later build adds
 * reads here as none of them.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#RevisionPublisher
 */
export interface RevisionPublisher {
  /**
   * The login of the account the token belonged to at the publish.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#RevisionPublisher.account
   */
  readonly account?: string | undefined;
  /**
   * The name of a token that belonged to no account.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#RevisionPublisher.token
   */
  readonly token?: string | undefined;
  /**
   * The server's own job.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#RevisionPublisher.job
   */
  readonly job?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#RevisionPublisher */
export const RevisionPublisher = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      account: c.decodeIfPresent("account", readString),
      token: c.decodeIfPresent("token", readString),
      job: c.decodeIfPresent("job", readString),
    };
  }) as Read<RevisionPublisher>,

  encode(publisher: RevisionPublisher): Encoded {
    return { account: publisher.account, token: publisher.token, job: publisher.job };
  },

  /**
   * The agent of `login`; of a token of nobody's, the token.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#RevisionPublisher.agent
   */
  agent(login: string | undefined, token: string): RevisionPublisher {
    return login === undefined ? { token } : { account: login };
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#RevisionPublisher.republish */
  republish: { job: "republish" } as RevisionPublisher,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#RevisionPublisher.retype */
  retype: { job: "retype" } as RevisionPublisher,
};

/**
 * One revision of a reading as the history keeps it: the reading, and when and by whom it was
 * published.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.init
 */
export interface ReviewRevision {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.project */
  readonly project?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.rev */
  readonly rev: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.review */
  readonly review: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.description */
  readonly description?: SHA256Digest | undefined;
  /**
   * The code this revision published; undefined in a history written before revisions kept it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.artifact
   */
  readonly artifact?: SHA256Digest | undefined;
  /**
   * The entries of the functions whose C this revision changed; undefined when not worked out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.changedFunctions
   */
  readonly changedFunctions?: readonly string[] | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.recordedAt */
  readonly recordedAt: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.by */
  readonly by?: string | undefined;
  /**
   * Whose agent published it; undefined in a history written before revisions said so, and for a
   * publish no token was behind.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.publisher
   */
  readonly publisher?: RevisionPublisher | undefined;
  /**
   * The analysis profile this revision was made under, `"<id>@<version>"`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.profile
   */
  readonly profile?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision */
export const ReviewRevision = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      project: c.decodeIfPresent("project", readString),
      rev: c.decode("rev", readInt),
      review: c.decode("review", SHA256Digest.decode),
      description: c.decodeIfPresent("description", SHA256Digest.decode),
      artifact: c.decodeIfPresent("artifact", SHA256Digest.decode),
      changedFunctions: c.decodeIfPresent("changed_functions", strings),
      recordedAt: c.decode("recorded_at", readString),
      by: c.decodeIfPresent("by", readString),
      publisher: c.decodeIfPresent("publisher", RevisionPublisher.decode),
      profile: c.decodeIfPresent("profile", readString),
    };
  }) as Read<ReviewRevision>,

  encode(revision: ReviewRevision): Encoded {
    return {
      project: revision.project,
      rev: revision.rev,
      review: revision.review.encode(),
      description: revision.description?.encode(),
      artifact: revision.artifact?.encode(),
      by: revision.by,
      publisher:
        revision.publisher === undefined ? undefined : RevisionPublisher.encode(revision.publisher),
      profile: revision.profile,
      recorded_at: revision.recordedAt,
      changed_functions: revision.changedFunctions,
    };
  },

  /**
   * The objects this revision names: its review document, its description and its code.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.objects
   */
  objects(revision: ReviewRevision): SHA256Digest[] {
    return [revision.review, revision.description, revision.artifact].filter(
      (digest): digest is SHA256Digest => digest !== undefined
    );
  },

  /**
   * Whether the server's own job published it. Before the publisher was kept, a job said so in
   * `by`, which a client's publish could not.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewRevision.isJobs
   */
  isJobs(revision: ReviewRevision): boolean {
    if (revision.publisher === undefined) {
      return ["republish run by ", "retype run by ", "server retype"].some(
        (prefix) => revision.by?.startsWith(prefix) === true
      );
    }
    return revision.publisher.job !== undefined;
  },
};

/**
 * `reviews/<module-sha>/manifest.json`: every revision of the module, oldest first. Which reading
 * is current is the analysis manifest's `reading`, never this file's.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewHistory
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewHistory.init
 */
export interface ReviewHistory {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewHistory.schema */
  readonly schema: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewHistory.module */
  readonly module: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewHistory.revisions */
  readonly revisions: readonly ReviewRevision[];
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewHistory */
export const ReviewHistory = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      schema: c.decode("schema", readInt),
      module: c.decode("module", SHA256Digest.decode),
      revisions: c.decode("revisions", readArray(ReviewRevision.decode)),
    };
  }) as Read<ReviewHistory>,

  encode(history: ReviewHistory): Encoded {
    return {
      schema: history.schema,
      module: history.module.encode(),
      revisions: history.revisions.map(ReviewRevision.encode),
    };
  },

  /**
   * The newest revision and, where the server's own job published it, the last one before it that
   * is not a job's: whose review it stands on.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewHistory.newestAndReviewed
   */
  newestAndReviewed(history: ReviewHistory): ReviewRevision[] {
    const ordered = [...history.revisions].sort((left, right) => right.rev - left.rev);
    const newest = ordered[0];
    if (newest === undefined) return [];
    if (!ReviewRevision.isJobs(newest)) return [newest];
    return [newest, ...ordered.filter((revision) => !ReviewRevision.isJobs(revision)).slice(0, 1)];
  },
};

/**
 * One analysis: which module, which recipe, which object, and what it holds.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.init
 */
export interface AnalysisManifest {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.schema */
  readonly schema: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.module */
  readonly module: ModuleIdentity;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.recipe */
  readonly recipe: AnalysisRecipe;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.artifact */
  readonly artifact: AnalysisArtifact;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.source */
  readonly source: SourceIdentity;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.analyzedAt */
  readonly analyzedAt: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.stats */
  readonly stats: AnalysisStats;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.reading */
  readonly reading?: AnalysisReading | undefined;
  /**
   * The artifact its project last published, when the store has since put links in place of
   * functions the registry took.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.relinkedFrom
   */
  readonly relinkedFrom?: SHA256Digest | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest */
export const AnalysisManifest = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      schema: c.decode("schema", readInt),
      module: c.decode("module", ModuleIdentity.decode),
      recipe: c.decode("recipe", AnalysisRecipe.decode),
      artifact: c.decode("artifact", AnalysisArtifact.decode),
      source: c.decode("source", SourceIdentity.decode),
      analyzedAt: c.decode("analyzed_at", readString),
      stats: c.decode("stats", AnalysisStats.decode),
      reading: c.decodeIfPresent("reading", AnalysisReading.decode),
      relinkedFrom: c.decodeIfPresent("relinked_from", SHA256Digest.decode),
    };
  }) as Read<AnalysisManifest>,

  encode(manifest: AnalysisManifest): Encoded {
    return {
      schema: manifest.schema,
      module: ModuleIdentity.encode(manifest.module),
      recipe: AnalysisRecipe.encode(manifest.recipe),
      artifact: AnalysisArtifact.encode(manifest.artifact),
      source: SourceIdentity.encode(manifest.source),
      stats: AnalysisStats.encode(manifest.stats),
      reading:
        manifest.reading === undefined ? undefined : AnalysisReading.encode(manifest.reading),
      analyzed_at: manifest.analyzedAt,
      relinked_from: manifest.relinkedFrom?.encode(),
    };
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.key */
  key(manifest: AnalysisManifest): AnalysisKey | undefined {
    return AnalysisKey.make(manifest.module.sha256, manifest.recipe.id);
  },

  /**
   * How far a module's review has got, by its stored analysis alone.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisManifest.reviewProgress
   */
  reviewProgress(manifest: AnalysisManifest): ReviewProgress {
    const reading = manifest.reading;
    if (reading === undefined) return ReviewProgress.mechanical;
    const described =
      reading.description !== undefined ||
      reading.origin !== undefined ||
      reading.interfaces !== undefined ||
      reading.records !== undefined;
    const levels = manifest.stats.reviewLevels;
    if (levels !== undefined && !described && (levels.full ?? 0) === 0) {
      return ReviewProgress.mechanical;
    }
    if (
      levels === undefined ||
      reading.description === undefined ||
      !AnalysisReading.recordsAnswered(reading)
    ) {
      return ReviewProgress.partial;
    }
    const short = Object.entries(levels).some(
      ([level, count]) => count > 0 && !reviewProgressDone.has(level)
    );
    // ghidra-ec rule 9: what no group holds keeps an EC review short. A manifest that never
    // counted it is judged without it until `recount-stats` counts it.
    const ungrouped = manifest.stats.ungrouped;
    if (
      analysisProfileNamed(reading)?.skill === "ghidra-ec" &&
      ungrouped !== undefined &&
      ungrouped > 0
    ) {
      return ReviewProgress.partial;
    }
    return short ? ReviewProgress.partial : ReviewProgress.complete;
  },
};

/**
 * How an incoming analysis stands to the one stored under the same key, by their readings.
 *
 * - `newer`: a later revision, or a reading over a mechanical artifact: it replaces the stored one.
 * - `notNewer`: the stored revision or one before it.
 * - `unreviewedOverReviewed`: a mechanical artifact over a reviewed one: the reading is kept.
 * - `otherProject`: two projects' readings, as a build that named projects told them apart.
 *   Nothing answers it now.
 * - `unreviewed`: two mechanical artifacts that differ: the stored one stays.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReadingOrder
 */
export type ReadingOrder =
  | "newer"
  | "notNewer"
  | "unreviewedOverReviewed"
  | "otherProject"
  | "unreviewed";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReadingOrder */
export const ReadingOrder = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReadingOrder.init */
  of(incoming: AnalysisReading | undefined, stored: AnalysisReading | undefined): ReadingOrder {
    if (incoming === undefined)
      return stored === undefined ? "unreviewed" : "unreviewedOverReviewed";
    if (stored === undefined) return "newer";
    return incoming.rev > stored.rev ? "newer" : "notNewer";
  },
};

/**
 * A named set of analyses a project or a person keeps. Garbage collection removes what no
 * reference reaches.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRef
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRef.init
 */
export interface AnalysisRef {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRef.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRef.analyses */
  readonly analyses: readonly AnalysisKey[];
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRef.updatedAt */
  readonly updatedAt: string;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#AnalysisRef */
export const AnalysisRef = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      name: c.decode("name", readString),
      analyses: c.decode("analyses", readArray(AnalysisKey.decode)),
      updatedAt: c.decode("updated_at", readString),
    };
  }) as Read<AnalysisRef>,

  encode(ref: AnalysisRef): Encoded {
    return {
      name: ref.name,
      analyses: ref.analyses.map((key) => key.encode()),
      updated_at: ref.updatedAt,
    };
  },
};

/**
 * What a collection pass did, or would do.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#GarbageReport
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#GarbageReport.init
 */
export interface GarbageReport {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#GarbageReport.objects */
  readonly objects: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#GarbageReport.analyses */
  readonly analyses: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#GarbageReport.keptAnalyses */
  readonly keptAnalyses: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#GarbageReport.keptObjects */
  readonly keptObjects: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#GarbageReport.dryRun */
  readonly dryRun: boolean;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#GarbageReport */
export const GarbageReport = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      objects: c.decode("objects", readInt),
      analyses: c.decode("analyses", readInt),
      keptAnalyses: c.decode("kept_analyses", readInt),
      keptObjects: c.decode("kept_objects", readInt),
      dryRun: c.decode("dry_run", readBool),
    };
  }) as Read<GarbageReport>,

  encode(report: GarbageReport): Encoded {
    return {
      objects: report.objects,
      analyses: report.analyses,
      kept_analyses: report.keptAnalyses,
      kept_objects: report.keptObjects,
      dry_run: report.dryRun,
    };
  },
};

/**
 * The list a bundle carries: what it holds, and when it was written.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleInfo
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleInfo.init
 */
export interface BundleInfo {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleInfo.schema */
  readonly schema: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleInfo.createdAt */
  readonly createdAt: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleInfo.analyses */
  readonly analyses: readonly AnalysisKey[];
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleInfo */
export const BundleInfo = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      schema: c.decode("schema", readInt),
      createdAt: c.decode("created_at", readString),
      analyses: c.decode("analyses", readArray(AnalysisKey.decode)),
    };
  }) as Read<BundleInfo>,

  encode(info: BundleInfo): Encoded {
    return {
      schema: info.schema,
      analyses: info.analyses.map((key) => key.encode()),
      created_at: info.createdAt,
    };
  },
};

/**
 * Why a bundle import did not take an analysis, as a reader acts on it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.Entry.Kind
 */
export type BundleImportEntryKind =
  | "older_revision"
  | "reviewed_stored"
  | "other_analysis"
  | "other_project"
  | "damaged"
  | "incomplete";

/**
 * One analysis the store did not take, and why.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.Entry
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.Entry.init
 */
export interface BundleImportEntry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.Entry.key */
  readonly key: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.Entry.reason */
  readonly reason: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.Entry.kind */
  readonly kind: BundleImportEntryKind;
}

const entryKinds: readonly BundleImportEntryKind[] = [
  "older_revision",
  "reviewed_stored",
  "other_analysis",
  "other_project",
  "damaged",
  "incomplete",
];

const readEntry: Read<BundleImportEntry> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    key: c.decode("key", readString),
    reason: c.decode("reason", readString),
    kind: c.decode("kind", readRaw(entryKinds)),
  };
};

/**
 * What a bundle import did with each analysis it carried. One analysis the store cannot take does
 * not stop the others.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.init
 */
export interface BundleImport {
  /**
   * Written: new here, or a newer reading than the stored one.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.imported
   */
  readonly imported: readonly AnalysisManifest[];
  /**
   * Already here with the same artifact.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.unchanged
   */
  readonly unchanged: readonly AnalysisManifest[];
  /**
   * Not taken: an older reading, a mechanical artifact over a reading, another mechanical
   * artifact, or an entry the bundle got wrong.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.skipped
   */
  readonly skipped: readonly BundleImportEntry[];
  /**
   * Another project's reading of an analysis stored here, kept aside under `conflicts/`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.conflicts
   */
  readonly conflicts: readonly BundleImportEntry[];
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport */
export const BundleImport = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    const manifests = readArray(AnalysisManifest.decode);
    return {
      imported: c.decode("imported", manifests),
      unchanged: c.decode("unchanged", manifests),
      skipped: c.decode("skipped", readArray(readEntry)),
      conflicts: c.decode("conflicts", readArray(readEntry)),
    };
  }) as Read<BundleImport>,

  /**
   * The analyses a reader can now find for the bundle's keys: written or already there.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.present
   */
  present(result: BundleImport): AnalysisManifest[] {
    return [...result.imported, ...result.unchanged];
  },

  /**
   * The entries whose analysis a reader will not see as the bundle had it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#BundleImport.notTaken
   */
  notTaken(result: BundleImport): BundleImportEntry[] {
    return [
      ...result.conflicts,
      ...result.skipped.filter(
        (entry) => entry.kind === "other_analysis" || entry.kind === "damaged"
      ),
    ];
  },
};

/**
 * The ISO-8601 time a manifest carries: seconds, and `+00:00` for UTC — the shape the Python store
 * that came before `byteripper-cas` wrote, so old and new manifests sort together.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#Timestamps
 */
export const Timestamps = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#Timestamps.now */
  now(date: Date = new Date()): string {
    return `${date.toISOString().slice(0, 19)}+00:00`;
  },
};

/**
 * How far a module's review has got, by its stored analysis alone: `mechanical` (nobody's review
 * yet), `partial` (a review has done something and something is still short), `complete` (every
 * function done, the module described, every gated record answered).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewProgress
 */
export const ReviewProgress = { mechanical: 0, partial: 1, complete: 2 } as const;
/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewProgress */
export type ReviewProgress = (typeof ReviewProgress)[keyof typeof ReviewProgress];

/**
 * The levels that leave nothing to review.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Models.swift#ReviewProgress.done
 */
export const reviewProgressDone: ReadonlySet<string> = new Set<ReviewLevel>([
  "full",
  "library",
  "no_body",
  "stub",
]);
