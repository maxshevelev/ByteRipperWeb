import { bareHexNumber } from "@/core/hexText/hexText";
import type { MicrocodeSignatures } from "@/firmware/intelCpuid/microcodeSignatures";
import { familyMatches, type ProcessorFamily } from "@/firmware/intelCpuid/processorFamily";
import { currentProcessorTables } from "@/firmware/intelCpuid/processorTables";
import {
  type MicrocodeHeader,
  microcodeCpuid,
  microcodeProcessorPlatforms,
} from "@/firmware/uefi/microcodeParser";
import { extendedCpuids } from "@/tools/fit/microcodeSignatures";

/**
 * The list of what can be added, read from the repository's file names.
 *
 * Downloading is not this module's business — it has no network in it — but
 * *understanding* the list is, so the whole of it is tested over a fixture the
 * size of a paragraph.
 *
 * Ported from `Modules/FITTool/MicrocodeCatalogue.swift`.
 */

/**
 * The four kinds of microcode the collection holds, one directory each.
 *
 * Only Intel can go into a FIT — the table names nothing else — so only Intel
 * is ever offered. The other three are read all the same, because the listing
 * is of the whole repository and telling them apart is what keeps AMD's names
 * from being read as Intel's.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeVendor.directory
 */
export const MICROCODE_VENDORS = ["Intel", "AMD", "VIA", "Freescale"] as const;

/** @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeVendor */
export type MicrocodeVendor = (typeof MICROCODE_VENDORS)[number];

/**
 * One microcode file in the catalogue.
 *
 * Everything here is read out of the file's *name*: the collection at
 * `github.com/platomav/CPUMicrocodes` encodes what a person needs to choose by
 * into it, which is what makes thousands of files searchable without
 * downloading any of them.
 *
 * ```
 * Intel:     cpu906EB_plat02_ver0000007C_2017-12-03_PRD_5046D998.bin
 * AMD:       cpu00800F11_ver08001129_2017-07-14_4F426450.bin
 * VIA:       cpu10690_ver00000001_sig[BJ_10690.020]_2017-01-09_A8B24DC2.bin
 * Freescale: soc8360_rev2.1_sig[Soft-UART]_3725F40B.bin
 * ```
 *
 * The four disagree about almost everything: only Intel has a platform id, and
 * Freescale has no CPUID and no hexadecimal revision at all. So the fields not
 * everyone has are optional, and the text ones are what the panel shows.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry
 */
export interface MicrocodeCatalogueEntry {
  /** @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.vendor */
  readonly vendor: MicrocodeVendor;
  /**
   * The path in the repository, which is also its identity.
   *
   * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.path
   */
  readonly path: string;
  /**
   * The processor it is for, where that is a number. Nothing for Freescale,
   * whose files name a system-on-chip instead.
   *
   * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.cpuid
   */
  readonly cpuid: number | undefined;
  /**
   * What identifies the processor, as the file name writes it: `906EB` for
   * Intel and AMD, `8360` for a Freescale SoC.
   *
   * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.cpuidText
   */
  readonly cpuidText: string;
  /**
   * The platform ids this update is for, as a bit mask. Intel only.
   *
   * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.platformID
   */
  readonly platformID: number | undefined;
  /**
   * The revision, as written: `7C`, or `2.1` for Freescale.
   *
   * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.revisionText
   */
  readonly revisionText: string;
  /**
   * `2017-12-03`, as written. Empty where the name carries no date.
   *
   * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.date
   */
  readonly date: string;
  /**
   * `PRD` rather than `PRE`: released rather than pre-release.
   *
   * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.isProduction
   */
  readonly isProduction: boolean;
  /** @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.size */
  readonly size: number;
}

/**
 * Two hex digits at least, the way the file name writes it: `plat02`, not
 * `plat2`.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.platformText
 */
export function platformText(entry: MicrocodeCatalogueEntry): string {
  if (entry.platformID === undefined) return "";
  return bareHexNumber(entry.platformID, { digits: 2 });
}

/** @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.fileName */
export function entryFileName(entry: MicrocodeCatalogueEntry): string {
  return entry.path.split("/").at(-1) ?? entry.path;
}

/**
 * The revision as a number, where the file name writes one: `7C` reads as
 * 0x7C. Nothing for Freescale, whose `2.1` is no hexadecimal — one more way in
 * which it is not like the other three.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogueEntry.revision
 */
export function entryRevision(entry: MicrocodeCatalogueEntry): number | undefined {
  return parseHex(entry.revisionText);
}

/**
 * How one installed microcode stands against the catalogue: is there a newer
 * revision out there for the same processor and platform?
 *
 * A value rather than a question asked against a live fetch, so a row's verdict
 * is decided here and unit tested. The panel turns it into a mark in the Type
 * column — one where the row is newest, another where the catalogue has newer —
 * and nothing where there is no basis for a verdict.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeLatest
 */
export type MicrocodeLatest =
  /**
   * The newest revision the catalogue lists among the updates that serve this
   * board — whichever platform of the installed update's set it is on.
   */
  | { readonly kind: "latest" }
  /**
   * The catalogue holds a newer one that serves this board whatever its
   * platform — which, so the panel can name it.
   */
  | { readonly kind: "outdated"; readonly newestRevision: number }
  /**
   * The catalogue holds a newer revision for this CPUID whose platform set
   * *overlaps* the installed update's without covering it, so whether it serves
   * this board depends on which platform the board actually is — which only the
   * board's own `IA32_PLATFORM_ID` says, and an image does not carry it. Named
   * so the panel can say what the doubt is about.
   */
  | { readonly kind: "undecided"; readonly newestRevision: number }
  /**
   * No basis for a verdict: no catalogue yet, nothing it holds for this CPUID,
   * nothing whose platform set meets this one's, or a revision newer than any
   * it lists — the collection is behind the board.
   */
  | { readonly kind: "notRated" };

export const NOT_RATED: MicrocodeLatest = { kind: "notRated" };

/**
 * Parses GitHub's recursive tree listing — one request for the whole
 * repository, where the contents API would need a page per directory.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue.entries
 */
export function entriesFromTree(json: string): MicrocodeCatalogueEntry[] {
  const parsed: unknown = JSON.parse(json);
  const tree = (parsed as { tree?: unknown }).tree;
  if (!Array.isArray(tree)) throw new Error("That listing has no tree in it.");

  const entries: MicrocodeCatalogueEntry[] = [];
  for (const node of tree) {
    const one = node as { path?: unknown; type?: unknown; size?: unknown };
    if (one.type !== "blob" || typeof one.path !== "string") continue;
    const entry = entryAt(one.path, typeof one.size === "number" ? one.size : 0);
    if (entry !== undefined) entries.push(entry);
  }
  // Shortest identifier first, then alphabetically — which puts `906EA` beside
  // `906EB` rather than between two of AMD's eight-digit names.
  return entries.sort(
    (left, right) =>
      left.cpuidText.length - right.cpuidText.length ||
      compare(left.cpuidText, right.cpuidText) ||
      compare(left.revisionText, right.revisionText)
  );
}

const compare = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * Reads one file name. Nothing for anything that is not a microcode file —
 * every directory holds a licence too.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue.entry
 */
export function entryAt(path: string, size: number): MicrocodeCatalogueEntry | undefined {
  const vendor = MICROCODE_VENDORS.find((one) => path.startsWith(`${one}/`));
  if (vendor === undefined) return undefined;
  const name = path.split("/").at(-1) ?? "";
  if (!name.endsWith(".bin")) return undefined;
  const fields = name.slice(0, -4).split("_");

  const field = (prefix: string): string | undefined => {
    const found = fields.find((one) => one.startsWith(prefix));
    return found === undefined ? undefined : found.slice(prefix.length);
  };

  // Freescale names a SoC where everyone else names a CPUID, and its revision
  // is `2.1` rather than a hexadecimal number. `soc8360` reads as valid
  // hexadecimal, which is exactly why the two are told apart by the field they
  // came from rather than by whether they parse.
  const processor = field("cpu");
  const identifier = processor ?? field("soc");
  if (identifier === undefined) return undefined;
  const revision = field("ver") ?? field("rev");
  if (revision === undefined) return undefined;

  // The date is the field shaped like one; not every name has one.
  const date = fields.find((one) => one.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(one));
  const cpuid = processor === undefined ? undefined : parseHex(processor);
  const revisionValue = parseHex(revision);

  return {
    vendor,
    path,
    cpuid,
    // Leading zeros dropped, so a search for what is on screen matches: AMD
    // writes `00800F11` where Intel writes `906EB`.
    cpuidText: cpuid === undefined ? identifier : bareHexNumber(cpuid),
    platformID: parseHex(field("plat") ?? ""),
    revisionText: revisionValue === undefined ? revision : bareHexNumber(revisionValue),
    date: date ?? "",
    isProduction: !fields.includes("PRE"),
    size,
  };
}

/**
 * What the form shows: one vendor's microcode, narrowed by what the user typed.
 * "Vendor" and not "platform" throughout, because Intel's names carry a `plat`
 * field that means something else.
 *
 * `cpuidsInTheImage` is the narrowing a bench asks for by hand: a dump is for
 * one board, and what is worth adding to it is usually a newer revision of a
 * CPUID its table already names.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue.filter
 */
export function filterCatalogue(
  entries: readonly MicrocodeCatalogueEntry[],
  options: {
    readonly vendor?: MicrocodeVendor | undefined;
    readonly search?: string;
    readonly cpuidsInTheImage?: ReadonlySet<number> | undefined;
    readonly processors?: readonly ProcessorFamily[];
    readonly signatures?: MicrocodeSignatures;
  } = {}
): MicrocodeCatalogueEntry[] {
  const needle = (options.search ?? "").trim().toUpperCase();
  const tables = currentProcessorTables();
  const signatures = options.signatures ?? tables.microcode;
  const named = familiesNamed(needle, options.processors ?? tables.families);
  return entries.filter((entry) => {
    if (options.vendor !== undefined && entry.vendor !== options.vendor) return false;
    if (options.cpuidsInTheImage !== undefined) {
      if (entry.cpuid === undefined || !options.cpuidsInTheImage.has(entry.cpuid)) return false;
    }
    if (needle.length === 0) return true;
    // A search is by what a bench writes down and looks up: the CPUID, or the
    // processor on the board — part of its model name, or its S-SPEC — found
    // through the table of brand names and turned into the CPUIDs it is sold
    // with. Not the revision or the file name: they are the catalogue's, and
    // matching them is a guess about which the user meant.
    //
    // An update with an extended signature table serves each CPUID it lists,
    // so a search finds it by any of them, not only by the one its file is
    // named after.
    const extended = extendedCpuids(entry, signatures);
    if (entry.cpuidText.startsWith(needle) || extended.some((one) => one.startsWith(needle))) {
      return true;
    }
    if (entry.vendor !== "Intel" || named.length === 0 || entry.cpuid === undefined) return false;
    const served = [microcodeCpuid(entry.cpuid), ...extended];
    return named.some((family) => served.some((one) => familyMatches(family, one)));
  });
}

/**
 * Which field of a row a search matched: how the user searched, read off what
 * the search found rather than guessed from what was typed. The values are what
 * the usage statistics send.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue.SearchMatch
 */
export type SearchMatch = "cpuid" | "model" | "sspec";

/**
 * What admitted each of `found` — the rows `filterCatalogue` returned for
 * `search` — by the same rules it applies: a CPUID it begins (its own or one of
 * its extended signature table), else a processor it serves whose S-SPEC or
 * model name holds the text. Empty when nothing was found, or nothing was
 * searched for.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue.matches
 */
export function searchMatches(
  search: string,
  found: readonly MicrocodeCatalogueEntry[],
  options: {
    readonly processors?: readonly ProcessorFamily[];
    readonly signatures?: MicrocodeSignatures;
  } = {}
): Set<SearchMatch> {
  const needle = search.trim().toUpperCase();
  const result = new Set<SearchMatch>();
  if (needle.length === 0) return result;
  const tables = currentProcessorTables();
  const signatures = options.signatures ?? tables.microcode;
  const processors = options.processors ?? tables.families;
  const long = needle.length >= 3;
  const bySSpec = long
    ? processors.filter((family) => family.processors.some((one) => one.sSpec.includes(needle)))
    : [];
  const byName = long
    ? processors.filter((family) =>
        family.processors.some((one) => one.name.toUpperCase().includes(needle))
      )
    : [];
  for (const entry of found) {
    const extended = extendedCpuids(entry, signatures);
    if (entry.cpuidText.startsWith(needle) || extended.some((one) => one.startsWith(needle))) {
      result.add("cpuid");
      continue;
    }
    if (entry.vendor !== "Intel" || entry.cpuid === undefined) continue;
    const served = [microcodeCpuid(entry.cpuid), ...extended];
    const serves = (family: ProcessorFamily) => served.some((one) => familyMatches(family, one));
    if (bySSpec.some(serves)) result.add("sspec");
    if (byName.some(serves)) result.add("model");
  }
  return result;
}

/**
 * The groups of processors a search names: one with a model whose name holds
 * the text — `12800H`, `i7-1260P`; three characters at least, or every name
 * would match — or one sold under exactly that S-SPEC, `SRLD1`. A part of an
 * S-SPEC is not one: `SRL` names a hundred parts. `needle` is upper-cased.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue.families
 */
export function familiesNamed(
  needle: string,
  processors: readonly ProcessorFamily[]
): ProcessorFamily[] {
  if (needle.length < 3) return [];
  return processors.filter((family) =>
    family.processors.some(
      (model) => model.sSpec.includes(needle) || model.name.toUpperCase().includes(needle)
    )
  );
}

/**
 * How many there are of each, for the picker — a vendor the collection has
 * nothing for is worth showing as empty rather than hiding.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue.counts
 */
export function catalogueCounts(
  entries: readonly MicrocodeCatalogueEntry[]
): Map<MicrocodeVendor, number> {
  const counts = new Map<MicrocodeVendor, number>();
  for (const entry of entries) counts.set(entry.vendor, (counts.get(entry.vendor) ?? 0) + 1);
  return counts;
}

/**
 * Whether an installed microcode is the newest the catalogue lists for its
 * processor and platform.
 *
 * The platform field is a *set*, and that is what makes this more than a
 * comparison of numbers.
 *
 * A processor has one platform id — three bits of `IA32_PLATFORM_ID`
 * (MSR 0x17, bits 52:50). An update's `Processor Flags` is a bit mask of the
 * platform ids it serves: "the three platform ID bits … indicate the bit
 * position in the microcode update header's processor flags field associated
 * with the installed processor", and "each set bit represents a different
 * platform ID that the update supports" (Intel SDM Vol. 3A §9.11). So an update
 * serves a processor when the processor's one bit is in the update's mask — the
 * test Linux writes as `cpu.pf & update.pf`, with an all-zero mask meaning every
 * platform.
 *
 * An image does not carry `IA32_PLATFORM_ID`. All this knows is the mask of the
 * update that is *installed*, which the board must be served by — so the
 * board's bit is somewhere in that mask, and no narrower than that. Three
 * answers follow, and the middle one is the reason this is not a two-way
 * decision:
 *
 * - the candidate's mask covers the whole installed mask (or is the
 *   all-platforms zero): it serves this board whichever bit the board is, and
 *   its revision counts.
 * - the two masks meet but the candidate does not cover: it serves this board
 *   only for some of the bits the board might be. A newer revision there is a
 *   real possibility, not a verdict — undecided.
 * - the masks do not meet at all: that update is for other boards, and its
 *   revision says nothing here.
 *
 * A revision newer than anything the catalogue lists is not "latest": the
 * collection is behind the board, and a behind catalogue cannot confirm what it
 * does not know.
 *
 * An update with an extended signature table serves several processors, each on
 * its own platforms, and the catalogue files the same update once under each of
 * them. Every pair counts: a newer revision listed for any processor the update
 * serves is a newer revision of this update.
 *
 * @upstream Modules/FITTool/Sources/FITTool/MicrocodeCatalogue.swift#MicrocodeCatalogue.latest
 */
export function latestOf(
  header: MicrocodeHeader,
  entries: readonly MicrocodeCatalogueEntry[]
): MicrocodeLatest {
  let newestCertain: number | undefined;
  let newestPossible: number | undefined;
  for (const { signature, platformIDs } of microcodeProcessorPlatforms(header)) {
    // Which platform bits the board can be. An installed update that serves
    // every platform narrows nothing, so the board is any of the eight a
    // three-bit id can name.
    const candidates = platformIDs === 0 ? 0xff : platformIDs;
    for (const entry of entries) {
      if (entry.cpuid !== signature) continue;
      const revision = entryRevision(entry);
      if (revision === undefined) continue;
      const mask = entry.platformID ?? 0;
      if (mask === 0 || (candidates & ~mask) === 0) {
        newestCertain = Math.max(newestCertain ?? revision, revision);
      } else if ((candidates & mask) !== 0) {
        newestPossible = Math.max(newestPossible ?? revision, revision);
      }
    }
  }

  // A doubt only matters when what is behind it is newer than what is
  // installed; an older or equal maybe changes nothing.
  const doubt: MicrocodeLatest | undefined =
    newestPossible !== undefined && newestPossible > header.updateRevision
      ? { kind: "undecided", newestRevision: newestPossible }
      : undefined;

  if (newestCertain === undefined) return doubt ?? NOT_RATED;
  if (header.updateRevision < newestCertain) {
    return { kind: "outdated", newestRevision: newestCertain };
  }
  if (header.updateRevision === newestCertain) {
    // Newest of the ones that certainly serve this board — but a newer one that
    // *might* still leaves the question open.
    return doubt ?? { kind: "latest" };
  }
  // Newer than anything the catalogue can confirm for this board.
  return doubt ?? NOT_RATED;
}

/** A hex field, or nothing when it is not one. */
function parseHex(text: string): number | undefined {
  if (text.length === 0 || !/^[0-9a-fA-F]+$/.test(text)) return undefined;
  const value = Number.parseInt(text, 16);
  return Number.isSafeInteger(value) ? value : undefined;
}
