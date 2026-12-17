import { type Encoded, Keyed, type Read, readBool, readString } from "@/core/codeAnalysis/json";

/**
 * A module global a body reads, by the offset of the instruction that names it from the
 * function's entry: the name a review gave it, for a reader, and its type. `shared` is the
 * owner's verdict on the type; an artifact does not give it.
 *
 * The artifact reader's part of the library registry's type: its fields, how a refusal names
 * it. What the registry does with it is the server's.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.init
 */
export interface LibraryGlobal {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.offset */
  readonly offset: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.name */
  readonly name?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.type */
  readonly type?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.shared */
  readonly shared?: boolean | undefined;
  /**
   * Where the global is in the module that offers the body: what a refusal shows.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.address
   */
  readonly address?: string | undefined;
  /**
   * For a global typed `EFI_GUID`: its value, `8-4-4-4-12`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.guid
   */
  readonly guid?: string | undefined;
  /**
   * The GUID registry's name for `guid`, where it is not the global's own name.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.registryName
   */
  readonly registryName?: string | undefined;
  /**
   * For a string the body reads: its bytes, terminator included, as hex.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.text
   */
  readonly text?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal */
export const LibraryGlobal = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      offset: c.decode("offset", readString),
      name: c.decodeIfPresent("name", readString),
      type: c.decodeIfPresent("type", readString),
      shared: c.decodeIfPresent("shared", readBool),
      address: c.decodeIfPresent("address", readString),
      guid: c.decodeIfPresent("guid", readString),
      registryName: c.decodeIfPresent("registryName", readString),
      text: c.decodeIfPresent("text", readString),
    };
  }) as Read<LibraryGlobal>,

  encode(global: LibraryGlobal): Encoded {
    return {
      offset: global.offset,
      name: global.name,
      type: global.type,
      shared: global.shared,
      address: global.address,
      guid: global.guid,
      registryName: global.registryName,
      text: global.text,
    };
  },

  /**
   * A global the owner reported as a GUID (`guid` set).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.isGuid
   */
  isGuid(global: LibraryGlobal): boolean {
    return global.guid !== undefined;
  },

  /**
   * How a refusal names the datum: `0x7850 gEfiPcdProtocolGuid (EFI_GUID) at +0x20`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryRegistry.swift#LibraryGlobal.said
   */
  said(global: LibraryGlobal): string {
    return `${global.address ?? "a datum"} ${global.name ?? "unnamed"} (${global.type ?? "untyped"}) at +${global.offset}`;
  },
};
