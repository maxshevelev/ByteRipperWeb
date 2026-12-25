import { swiftJSONString } from "@/core/codeAnalysis/json";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The parts of the repository's catalogue (`Design/CATALOG.md`) a client sends: a dump's
 * composition as the shared walk reads it, and where a module `ghidra_create` makes came from.
 * The book itself is the server's; what a client reads of it is `catalogClient.ts`'s.
 */

/**
 * The catalogue file's version a reader here knows.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogBook
 * @upstream-differs the version alone: the book is the server's own file, which no client opens
 */
export const CatalogBook = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogBook.currentSchema */
  currentSchema: 1,
} as const;

/**
 * How the catalogue reads a firmware (CATALOG "Firmware"): `uefi`, a firmware image with UEFI
 * volumes, whose PE32/TE images are modules; `ec`, an embedded controller's image, whose EC
 * firmware is the module; `other`, anything else (a USB controller's, a PD controller's, the
 * PSP's).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogProfile
 */
export type CatalogProfile = "uefi" | "ec" | "other";

/**
 * One module a dump holds, as the walk reads it (CATALOG "Composition").
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry
 */
export interface CatalogEntry {
  /**
   * The module's name: the SHA-256 `ghidra_create` gives a module made of these bytes (C1).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry.module
   */
  readonly module: SHA256Digest;
  /**
   * The FFS file's name, or the EC image's own; undefined when it has none.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry.name
   */
  readonly name: string | undefined;
  /**
   * The FFS file type (`PEIM`, `DXE driver`, `SEC core`…) or `EC`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry.kind
   */
  readonly kind: string;
  /**
   * In a `uefi` dump: the node path of names.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry.path
   */
  readonly path?: readonly string[] | undefined;
  /**
   * Beside `path`, at each level: which of the siblings of that name the node is, from 0. Two
   * copies of a volume, or two images of one file, share every name; this tells their places
   * apart, and an extra file of another name does not shift it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry.occurrence
   */
  readonly occurrence?: readonly number[] | undefined;
  /**
   * The FFS file's GUID, in a `uefi` dump.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry.guid
   */
  readonly guid?: string | undefined;
  /**
   * In an `ec` dump: where the image starts in the dump, and E1's extent.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry.offset
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogEntry.extent
   */
  readonly offset?: number | undefined;
  readonly extent?: number | undefined;
}

/**
 * What one dump holds, computed from its bytes by one version of the walk.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition
 * @upstream-differs no reading of one: the client sends a composition and never reads one back
 */
export interface CatalogComposition {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.schema */
  readonly schema: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.dump */
  readonly dump: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.profile */
  readonly profile: CatalogProfile;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.walk */
  readonly walk: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.entries */
  readonly entries: readonly CatalogEntry[];
}

/**
 * Every module the walk found in a dump (CATALOG C4): the composition's, and the EC images of a
 * BIOS flash, which the composition leaves out (C5).
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds
 * @upstream-differs no reading of one: only the server keeps a dump's finds
 */
export interface CatalogFinds {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds.schema */
  readonly schema: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds.dump */
  readonly dump: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds.profile */
  readonly profile: CatalogProfile;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds.walk */
  readonly walk: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds.entries */
  readonly entries: readonly CatalogEntry[];
}

export const CatalogComposition = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.currentSchema */
  currentSchema: 1,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.init */
  make(
    dump: SHA256Digest,
    profile: CatalogProfile,
    walk: number,
    entries: readonly CatalogEntry[]
  ): CatalogComposition {
    return { schema: CatalogComposition.currentSchema, dump, profile, walk, entries };
  },

  /**
   * The composition's fingerprint: the SHA-256 of its module identities, each once, sorted. Two
   * equal fingerprints are two equal compositions.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.fingerprint
   */
  fingerprint(composition: CatalogComposition): SHA256Digest {
    const identities = [...new Set(composition.entries.map((entry) => entry.module.hex))].sort();
    return SHA256Digest.of(encodeUtf8(identities.join("\n")));
  },

  /**
   * The composition as `JSONEncoder` writes it, the body of `catalog/composition`: its members in
   * their declared order, an entry's absent members left out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogComposition.CodingKeys
   */
  encoded(composition: CatalogComposition): Uint8Array {
    return encodeUtf8(
      swiftJSONString({
        schema: composition.schema,
        dump: composition.dump.hex,
        profile: composition.profile,
        walk: composition.walk,
        entries: composition.entries.map(entryValue),
      })
    );
  },
};

export const CatalogFinds = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds.currentSchema */
  currentSchema: 1,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds.init */
  make(
    dump: SHA256Digest,
    profile: CatalogProfile,
    walk: number,
    entries: readonly CatalogEntry[]
  ): CatalogFinds {
    return { schema: CatalogFinds.currentSchema, dump, profile, walk, entries };
  },

  /**
   * Whether an entry is an EC image cut from a BIOS dump (C5).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/Catalog.swift#CatalogFinds.isCut
   */
  isCut(finds: CatalogFinds, entry: CatalogEntry): boolean {
    return entry.kind === "EC" && finds.profile === "uefi";
  },
};

/** An entry as `JSONEncoder` writes it: its synthesized keys, in order, an absent one left out. */
function entryValue(entry: CatalogEntry) {
  return {
    module: entry.module.hex,
    name: entry.name,
    kind: entry.kind,
    path: entry.path === undefined ? undefined : [...entry.path],
    occurrence: entry.occurrence === undefined ? undefined : [...entry.occurrence],
    guid: entry.guid,
    offset: entry.offset,
    extent: entry.extent,
  };
}

/**
 * Where a module's bytes came from, as `ghidra_create` knows it (TOOL_CONTRACTS §20.2): the dump's
 * SHA-256, its file's name as a note, whether the image is an EC image cut from a BIOS dump, and
 * the dump's composition the first time it is sent.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Catalog.swift#CatalogOrigin
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Catalog.swift#CatalogOrigin.init
 * @upstream-differs an object literal, a member left out its default: no file, not cut, no
 * composition
 */
export interface CatalogOrigin {
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Catalog.swift#CatalogOrigin.dump */
  readonly dump: SHA256Digest;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Catalog.swift#CatalogOrigin.file */
  readonly file?: string | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Catalog.swift#CatalogOrigin.cut */
  readonly cut?: boolean | undefined;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Catalog.swift#CatalogOrigin.composition */
  readonly composition?: CatalogComposition | undefined;
}
