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
import type { ModuleInterface, ModuleInterfaces } from "@/core/codeAnalysis/moduleInterfaces";
import { characters, compareStrings, isLetter } from "@/core/codeAnalysis/swiftStrings";

/**
 * The shared registry of GUID names: one name for each GUID a review names in a module's code,
 * kept once for every module, in EDK2's variable form. The store holds it in
 * `guids/registry.json`; only the server writes it, and a mirror keeps the server's copy
 * (`ContentStore.mirrorGuids`). The types and the reading; offering a name is the server's.
 */

/**
 * What a GUID identifies.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidKind
 */
export type GuidKind = "ppi" | "protocol" | "hob" | "variable" | "event" | "table" | "guid";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidKind */
export const GUID_KINDS: readonly GuidKind[] = [
  "ppi",
  "protocol",
  "hob",
  "variable",
  "event",
  "table",
  "guid",
];

/**
 * Where an entry's name comes from: a `.dec` file of the pinned EDK2 tag, or a review.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.Kind
 */
export type GuidSourceKind = "edk2" | "review";

/**
 * Where an entry's name comes from.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.init
 */
export interface GuidSource {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.kind */
  readonly kind: GuidSourceKind;
  /**
   * For `edk2`: the tag.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.tag
   */
  readonly tag?: string | undefined;
  /**
   * For `edk2`: the `.dec` file and line, `MdePkg/MdePkg.dec:512`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.file
   */
  readonly file?: string | undefined;
  /**
   * For `review`: the module.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.module
   */
  readonly module?: SHA256Digest | undefined;
  /**
   * For `review`: the address in the module.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.address
   */
  readonly address?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource */
export const GuidSource = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.edk2 */
  edk2(tag: string, file: string): GuidSource {
    return { kind: "edk2", tag, file };
  },

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidSource.review */
  review(module: SHA256Digest, address: string): GuidSource {
    return { kind: "review", module, address };
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      kind: c.decode("kind", readRaw<GuidSourceKind>(["edk2", "review"])),
      tag: c.decodeIfPresent("tag", readString),
      file: c.decodeIfPresent("file", readString),
      module: c.decodeIfPresent("module", SHA256Digest.decode),
      address: c.decodeIfPresent("address", readString),
    };
  }) as Read<GuidSource>,

  encode(source: GuidSource): Encoded {
    return {
      kind: source.kind,
      tag: source.tag,
      file: source.file,
      module: source.module?.encode(),
      address: source.address,
    };
  },
};

/**
 * One version of an entry, as the history keeps it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.init
 */
export interface GuidVersion {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.kind */
  readonly kind: GuidKind;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.source */
  readonly source: GuidSource;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.note */
  readonly note?: string | undefined;
  /**
   * Why an administrator gave this version over the one before; undefined for any other.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.reason
   */
  readonly reason?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.by */
  readonly by?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidVersion.at */
  readonly at: string;
}

const readKind = readRaw<GuidKind>(GUID_KINDS);

const readVersion: Read<GuidVersion> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    version: c.decode("version", readInt),
    name: c.decode("name", readString),
    kind: c.decode("kind", readKind),
    source: c.decode("source", GuidSource.decode),
    note: c.decodeIfPresent("note", readString),
    reason: c.decodeIfPresent("reason", readString),
    by: c.decodeIfPresent("by", readString),
    at: c.decode("at", readString),
  };
};

const encodeVersion = (version: GuidVersion): Encoded => ({
  version: version.version,
  name: version.name,
  kind: version.kind,
  source: GuidSource.encode(version.source),
  note: version.note,
  reason: version.reason,
  by: version.by,
  at: version.at,
});

/**
 * A place a review named the GUID with the entry's name.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidCitation
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidCitation.init
 */
export interface GuidCitation {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidCitation.module */
  readonly module: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidCitation.address */
  readonly address: string;
}

const readCitation: Read<GuidCitation> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    module: c.decode("module", SHA256Digest.decode),
    address: c.decode("address", readString),
  };
};

/**
 * A GUID's entry: its current version and every version before it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.init
 */
export interface GuidEntry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.name */
  readonly name: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.kind */
  readonly kind: GuidKind;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.source */
  readonly source: GuidSource;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.note */
  readonly note?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.version */
  readonly version: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.reason */
  readonly reason?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.by */
  readonly by?: string | undefined;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.at */
  readonly at: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.citations */
  readonly citations?: readonly GuidCitation[] | undefined;
  /**
   * The versions before this one, oldest first.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.history
   */
  readonly history?: readonly GuidVersion[] | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry */
export const GuidEntry = {
  /**
   * The current version as the history will keep it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidEntry.asVersion
   */
  asVersion(entry: GuidEntry): GuidVersion {
    return {
      version: entry.version,
      name: entry.name,
      kind: entry.kind,
      source: entry.source,
      note: entry.note,
      reason: entry.reason,
      by: entry.by,
      at: entry.at,
    };
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      name: c.decode("name", readString),
      kind: c.decode("kind", readKind),
      source: c.decode("source", GuidSource.decode),
      note: c.decodeIfPresent("note", readString),
      version: c.decode("version", readInt),
      reason: c.decodeIfPresent("reason", readString),
      by: c.decodeIfPresent("by", readString),
      at: c.decode("at", readString),
      citations: c.decodeIfPresent("citations", readArray(readCitation)),
      history: c.decodeIfPresent("history", readArray(readVersion)),
    };
  }) as Read<GuidEntry>,

  encode(entry: GuidEntry): Encoded {
    return {
      name: entry.name,
      kind: entry.kind,
      source: GuidSource.encode(entry.source),
      note: entry.note,
      version: entry.version,
      reason: entry.reason,
      by: entry.by,
      at: entry.at,
      citations: entry.citations?.map((each) => ({
        module: each.module.encode(),
        address: each.address,
      })),
      history: entry.history?.map(encodeVersion),
    };
  },
};

/**
 * The registry: entries by GUID, `0AE8CE5D-E448-4437-A8D7-EBF5F194F731`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry
 */
export interface GuidRegistry {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry.schema */
  readonly schema: number;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry.entries */
  readonly entries: Readonly<Record<string, GuidEntry>>;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry */
export const GuidRegistry = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry.currentSchema */
  currentSchema: 1,

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry.init */
  make(entries: Record<string, GuidEntry> = {}): GuidRegistry {
    return { schema: GuidRegistry.currentSchema, entries };
  },

  /**
   * The entry for `guid`, written in any case.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry.entry
   */
  entry(registry: GuidRegistry, guid: string): GuidEntry | undefined {
    const canonical = GuidName.canonicalGUID(guid);
    return canonical === undefined ? undefined : registry.entries[canonical];
  },

  /**
   * The registry's name for a GUID, in any spelling the GUID is written in.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry.name
   */
  name(registry: GuidRegistry, guid: string): string | undefined {
    return GuidRegistry.entry(registry, guid)?.name;
  },

  /**
   * The GUIDs holding a name, any case: a name should belong to one GUID.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidRegistry.guids
   */
  guids(registry: GuidRegistry, name: string): string[] {
    const lowered = name.toLowerCase();
    return Object.entries(registry.entries)
      .filter(([, entry]) => entry.name.toLowerCase() === lowered)
      .map(([guid]) => guid)
      .sort(compareStrings);
  },

  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      schema: c.decode("schema", readInt),
      entries: c.decode("entries", readDictionary(GuidEntry.decode)),
    };
  }) as Read<GuidRegistry>,

  encode(registry: GuidRegistry): Encoded {
    return {
      schema: registry.schema,
      entries: Object.fromEntries(
        Object.entries(registry.entries).map(([guid, entry]) => [guid, GuidEntry.encode(entry)])
      ),
    };
  },
};

const isHexDigit = (character: string): boolean => /^[0-9a-fA-F]$/u.test(character);
const isNameCharacter = (character: string): boolean => /^[A-Za-z0-9_]$/u.test(character);
const capitalized = (word: string): string => {
  const chars = characters(word);
  return (chars[0] ?? "").toUpperCase() + chars.slice(1).join("");
};

/**
 * The spelling rules of the registry's GUIDs and names.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidName
 */
export const GuidName = {
  /**
   * `0ae8ce5d-e448-4437-a8d7-ebf5f194f731` or with braces → upper case, 8-4-4-4-12; undefined for
   * anything else.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidName.canonicalGUID
   * @upstream-differs a hex digit is an ASCII one, where Swift's `isHexDigit` also takes the
   * full-width digits and letters, which no GUID in a review is written in
   */
  canonicalGUID(text: string): string | undefined {
    const trimmed = text.replace(/^[{} \t]+|[{} \t]+$/gu, "");
    const groups = trimmed.split("-");
    const lengths = groups.map((group) => characters(group).length);
    if (lengths.join(",") !== "8,4,4,4,12") return undefined;
    if (!groups.every((group) => characters(group).every(isHexDigit))) return undefined;
    return trimmed.toUpperCase();
  },

  /**
   * Whether a name is in the registry's form: `g`, a capital, letters, digits and underscores,
   * `Guid` at the end.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidName.isRegistryName
   */
  isRegistryName(name: string): boolean {
    const chars = characters(name);
    if (chars.length <= 5 || !name.startsWith("g") || !name.endsWith("Guid")) return false;
    const second = chars[1] ?? "";
    if (!(second !== second.toLowerCase() && second === second.toUpperCase())) return false;
    return chars.every(isNameCharacter);
  },

  /**
   * A name a review gave for want of a better one: `gUnknown…`, `gUnnamed…`, or one that carries
   * the GUID's first group.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidName.isPlaceholder
   */
  isPlaceholder(name: string, guid?: string): boolean {
    if (name.startsWith("gUnknown") || name.startsWith("gUnnamed")) return true;
    if (guid === undefined) return false;
    const canonical = GuidName.canonicalGUID(guid);
    if (canonical === undefined) return false;
    return name.toUpperCase().includes(canonical.slice(0, 8));
  },

  /**
   * The placeholder for a GUID whose role is known but whose name is not:
   * `gUnknownPpi9C98130AGuid`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidName.placeholder
   */
  placeholder(kind: GuidKind, guid: string): string {
    const data1 = characters(guid).slice(0, 8).join("").toUpperCase();
    const word = kind === "protocol" ? "Protocol" : capitalized(kind);
    return `gUnknown${word}${data1}Guid`;
  },

  /**
   * A name written another way, in the registry's form: the type's name, the UEFITool
   * catalogue's, or the registry's own. Undefined when nothing of a name is left.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidName.registryForm
   */
  registryForm(text: string): string | undefined {
    const name = text.replace(/^[ \t]+|[ \t]+$/gu, "");
    const chars = characters(name);
    if (chars.length === 0 || !chars.every(isNameCharacter) || !isLetter(chars[0] ?? "")) {
      return undefined;
    }
    if (GuidName.isRegistryName(name)) return name;
    let stem: string;
    const letters = chars.filter(isLetter).join("");
    if (name.includes("_") && letters === letters.toUpperCase()) {
      stem = name
        .split("_")
        .filter((word) => word !== "")
        .map((word) => (word[0] ?? "").toUpperCase() + word.slice(1).toLowerCase())
        .join("");
    } else {
      stem = name.replaceAll("_", "");
      const stemChars = characters(stem);
      const second = stemChars[1] ?? "";
      if (
        stemChars.length > 1 &&
        stemChars[0] === "g" &&
        second !== second.toLowerCase() &&
        second === second.toUpperCase()
      ) {
        stem = stem.slice(1);
      }
      stem = capitalized(stem);
    }
    if (stem.endsWith("Guid")) stem = stem.slice(0, -4);
    if (stem === "") return undefined;
    return `g${stem}Guid`;
  },

  /**
   * Why a review's name does not fit its kind, or undefined when it does: a PPI's name says `Ppi`,
   * a protocol's `Protocol`, as EDK2 spells them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#GuidName.kindMismatch
   */
  kindMismatch(name: string, kind: GuidKind): string | undefined {
    if (kind === "ppi" && !name.includes("Ppi")) return `a PPI's name says \`Ppi\` (${name})`;
    if (kind === "protocol" && !name.includes("Protocol")) {
      return `a protocol's name says \`Protocol\` (${name})`;
    }
    return undefined;
  },
};

/** An entry the registry names otherwise, and why (`ModuleInterfaces.misnamed`). */
export interface GuidMisnamed {
  readonly list: string;
  readonly guid: string;
  readonly name: string;
  readonly why: string;
}

/**
 * The record as it reads: each entry under the registry's name for its GUID, where the registry
 * holds one, whatever the review wrote then.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#ModuleInterfaces.named
 */
export function interfacesNamed(
  record: ModuleInterfaces,
  registry: GuidRegistry
): ModuleInterfaces {
  const renamed = (list: readonly ModuleInterface[] | undefined): ModuleInterface[] | undefined =>
    list?.map((entry) => {
      const name = GuidRegistry.name(registry, entry.guid);
      return name === undefined ? entry : { ...entry, name };
    });
  return {
    installs: renamed(record.installs),
    locates: renamed(record.locates),
    notifies: renamed(record.notifies),
  };
}

/**
 * The entries whose name the registry does not give them, each with why: a GUID it does not
 * hold, or another name than its own. Empty when the registry holds nothing.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/GuidRegistry.swift#ModuleInterfaces.misnamed
 */
export function interfacesMisnamed(
  record: ModuleInterfaces,
  registry: GuidRegistry
): GuidMisnamed[] {
  if (Object.keys(registry.entries).length === 0) return [];
  const found: GuidMisnamed[] = [];
  const lists: [string, readonly ModuleInterface[] | undefined][] = [
    ["installs", record.installs],
    ["locates", record.locates],
    ["notifies", record.notifies],
  ];
  for (const [list, entries] of lists) {
    for (const entry of entries ?? []) {
      const guid = GuidName.canonicalGUID(entry.guid);
      if (guid === undefined) continue;
      const held = registry.entries[guid];
      if (held !== undefined) {
        if (held.name !== entry.name) {
          found.push({
            list,
            guid,
            name: entry.name,
            why: `the GUID registry names it ${held.name}`,
          });
        }
      } else {
        found.push({
          list,
          guid,
          name: entry.name,
          why:
            "the GUID registry does not hold it: add it with `ghidra_guid_add` at the place " +
            "that shows what it is, then name it as the registry does",
        });
      }
    }
  }
  return found;
}
