import { L } from "@/core/localization/localization";
import {
  encodingTitle,
  parsePattern,
  type SearchEncoding,
  supportsCaseFolding,
} from "@/core/search/searchPattern";

/**
 * The find bar's search menu, as rows: the two lists and the commands that
 * belong to each (§11). Kept apart from the component so what the menu says can
 * be tested without one.
 */

/** A search as the menu shows it: a favourite has a name, a recent does not. */
export interface MenuSearch {
  readonly name?: string;
  readonly pattern: string;
  readonly encoding: SearchEncoding;
  readonly caseSensitive: boolean;
}

export type PatternMenuCommand = "addToFavorites" | "clearRecents" | "manageFavorites";

export type PatternMenuRow =
  | {
      readonly kind: "heading";
      readonly key: string;
      readonly label: string;
      readonly icon: "recent" | "favorite";
    }
  | {
      readonly kind: "entry";
      readonly key: string;
      readonly list: "recent" | "favorite";
      /** Its position in that list. */
      readonly index: number;
      readonly name: string;
      readonly pattern: string;
      readonly flags: string;
      /** False only for a pattern that no longer parses — a hand-edited store. */
      readonly usable: boolean;
    }
  | {
      readonly kind: "command";
      readonly key: PatternMenuCommand;
      readonly label: string;
      readonly disabled: boolean;
      /** What is wrong with the library, said on the row that leads to where it is settled. */
      readonly problem?: string | undefined;
    }
  | {
      /**
       * A search kept as it was typed, with nothing to say beside it: Intel CPUID Lookup's recent
       * queries, which have no encoding and no case rule.
       *
       * @upstream ByteRipperApp/CPUIDLookup/CPUIDLookupViewController.swift#CPUIDLookupViewController.command
       */
      readonly kind: "query";
      readonly key: string;
      /** Its position in the list. */
      readonly index: number;
      readonly text: string;
    }
  | { readonly kind: "separator"; readonly key: string };

/**
 * How a search is searched, said after it: the encoding, and for text the case
 * rule either way — "ignore case" is a fact, not the absence of one. Hex and a
 * GUID have no case, and say nothing about it.
 *
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.patternItem
 */
export function searchFlags(search: Pick<MenuSearch, "encoding" | "caseSensitive">): string {
  if (!supportsCaseFolding(search.encoding)) return encodingTitle(search.encoding);
  return `${encodingTitle(search.encoding)}, ${search.caseSensitive ? L("match case") : L("ignore case")}`;
}

/**
 * The rows, in upstream's order: Recent Queries, then Save Search Pattern and
 * Clear Recents, then the saved patterns by name, then Manage Search Patterns….
 *
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.rebuildPatternMenu
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.command
 */
export function patternMenuRows(options: {
  readonly recents: readonly MenuSearch[];
  readonly favorites: readonly MenuSearch[];
  /** What is in the field: with nothing there, there is nothing to keep. */
  readonly fieldText: string;
  /**
   * What is wrong with the library, if anything. A conflict only the Settings
   * dialog mentions is a silent state: the library has stopped syncing and
   * stopped being editable, and the bar is where the user actually is.
   *
   * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.manageItem
   */
  readonly problem?: string | undefined;
}): PatternMenuRow[] {
  const { recents, favorites, fieldText, problem } = options;
  const rows: PatternMenuRow[] = [];
  if (recents.length > 0) {
    rows.push({ kind: "heading", key: "recents", label: L("Recent Queries"), icon: "recent" });
    for (const [index, search] of recents.entries()) rows.push(entryRow(search, "recent", index));
    rows.push({ kind: "separator", key: "after-recents" });
  }
  // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.validateMenuItem
  rows.push({
    kind: "command",
    key: "addToFavorites",
    // Upstream's word for the keeping — "Save Search Pattern", not the web's
    // older "Add to Favorites"; the menu and the sheet it opens now say the
    // same thing.
    label: L("Save Search Pattern"),
    disabled: fieldText.trim().length === 0,
  });
  if (recents.length > 0) {
    rows.push({
      kind: "command",
      key: "clearRecents",
      label: L("Clear Recents"),
      disabled: false,
    });
  }
  if (favorites.length > 0) {
    rows.push({ kind: "separator", key: "before-favorites" });
    // Upstream's heading for the kept patterns is "Search Patterns", the web
    // had said "Favorites" — the settings' tab still does; the menu now says
    // what the bar's menu itself is.
    rows.push({ kind: "heading", key: "favorites", label: L("Search Patterns"), icon: "favorite" });
    for (const [index, search] of favorites.entries()) {
      rows.push(entryRow(search, "favorite", index));
    }
  }
  rows.push({ kind: "separator", key: "before-manage" });
  // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.manageItem
  rows.push({
    kind: "command",
    key: "manageFavorites",
    label: L("Manage Search Patterns…"),
    disabled: false,
    problem,
  });
  return rows;
}

function entryRow(search: MenuSearch, list: "recent" | "favorite", index: number): PatternMenuRow {
  return {
    kind: "entry",
    key: `${list}-${index}`,
    list,
    index,
    name: search.name ?? "",
    pattern: search.pattern,
    flags: searchFlags(search),
    usable: parsePattern(search.pattern, search.encoding, true).ok,
  };
}

/**
 * Why a search cannot be kept under `name`, or `undefined` when it can.
 *
 * @upstream ByteRipperApp/Search/NamePatternSheetController.swift#NamePatternSheetController.validate
 */
export function favoriteNameProblem(
  name: string,
  search: MenuSearch,
  alreadyKept: { readonly name: string } | undefined
): string | undefined {
  if (name.trim().length === 0) return L("Enter a name — it is what the menu shows.");
  if (!parsePattern(search.pattern, search.encoding, true).ok) {
    return L("That pattern cannot be read as %1$@.", encodingTitle(search.encoding));
  }
  if (alreadyKept !== undefined) return L("Already a favourite, as “%1$@”.", alreadyKept.name);
  return undefined;
}

/**
 * What is being kept, in the words the menu will use for it.
 *
 * @upstream ByteRipperApp/Search/NamePatternSheetController.swift#NamePatternSheetController.describe
 */
export function keepingDescription(search: MenuSearch): string {
  return L("Keeping “%1$@” — %2$@.", search.pattern, searchFlags(search));
}

/**
 * The menu of a profile without the pattern library: the code's recent queries, each with its two
 * rules, and the command that clears them. Nothing at all while there are none: a library of
 * byte patterns does not apply to C.
 *
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.recentsOnlyMenu
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.codeMenuHeader
 */
export function codeMenuRows(
  recents: readonly {
    readonly pattern: string;
    readonly caseSensitive: boolean;
    readonly wholeWord: boolean;
  }[]
): PatternMenuRow[] {
  if (recents.length === 0) return [];
  const rows: PatternMenuRow[] = [
    { kind: "heading", key: "recents", label: L("Recent Queries"), icon: "recent" },
  ];
  for (const [index, entry] of recents.entries()) {
    const flags = [entry.caseSensitive ? L("match case") : L("ignore case")];
    if (entry.wholeWord) flags.push(L("whole word"));
    rows.push({
      kind: "entry",
      key: `recent-${index}`,
      list: "recent",
      index,
      name: "",
      pattern: entry.pattern,
      flags: flags.join(", "),
      usable: true,
    });
  }
  rows.push({ kind: "separator", key: "after-recents" });
  rows.push({ kind: "command", key: "clearRecents", label: L("Clear Recents"), disabled: false });
  return rows;
}
