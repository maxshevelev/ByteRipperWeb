import { createStore } from "@/state/store";

/**
 * A search of the code panel as the history keeps it: the text, and the two rules it was
 * searched under.
 *
 * @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeQueryEntry
 */
export interface CodeQueryEntry {
  /** @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeQueryEntry.pattern */
  readonly pattern: string;
  /** @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeQueryEntry.caseSensitive */
  readonly caseSensitive: boolean;
  /** @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeQueryEntry.wholeWord */
  readonly wholeWord: boolean;
}

/**
 * Where the code's recent searches are kept between visits.
 *
 * @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore.userDefaultsKey
 */
const CODE_HISTORY_KEY = "byteripper.codeFindHistory";

/** @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore.limit */
export const CODE_FIND_HISTORY_LIMIT = 10;

/**
 * The entries as they were stored, with anything unreadable left out: a row edited by hand costs
 * that row and not the history.
 *
 * @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeQueryEntry.init
 * @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore.recent
 * @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeQueryEntry.storedValue
 * @upstream-differs an entry is stored as it is, JSON being what `localStorage` holds
 */
export function parseCodeFindHistory(raw: string | null): CodeQueryEntry[] {
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const entries: CodeQueryEntry[] = [];
  for (const row of parsed) {
    if (typeof row !== "object" || row === null) continue;
    const { pattern, caseSensitive, wholeWord } = row as Record<string, unknown>;
    if (typeof pattern !== "string" || pattern.length === 0) continue;
    entries.push({ pattern, caseSensitive: caseSensitive === true, wholeWord: wholeWord === true });
  }
  return entries;
}

/**
 * Moves `entry` to the front, replacing an older one of the same text — the rules ride along,
 * the latest search's winning — and keeps at most the limit. Hands back the list it was given
 * when nothing changed.
 *
 * @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore.record
 */
export function recordCodeFindHistory(
  history: readonly CodeQueryEntry[],
  entry: CodeQueryEntry
): readonly CodeQueryEntry[] {
  const pattern = entry.pattern.trim();
  if (pattern.length === 0) return history;
  const capped = [
    { ...entry, pattern },
    ...history.filter((kept) => kept.pattern !== pattern),
  ].slice(0, CODE_FIND_HISTORY_LIMIT);
  const same =
    capped.length === history.length &&
    capped.every(
      (kept, at) =>
        kept.pattern === history[at]?.pattern &&
        kept.caseSensitive === history[at]?.caseSensitive &&
        kept.wholeWord === history[at]?.wholeWord
    );
  return same ? history : capped;
}

function storedCodeHistory(): CodeQueryEntry[] {
  try {
    return parseCodeFindHistory(localStorage.getItem(CODE_HISTORY_KEY));
  } catch {
    // A private window may refuse to read it; the tab starts with none.
    return [];
  }
}

function storeCodeHistory(history: readonly CodeQueryEntry[]): void {
  try {
    if (history.length === 0) localStorage.removeItem(CODE_HISTORY_KEY);
    else localStorage.setItem(CODE_HISTORY_KEY, JSON.stringify(history));
  } catch {
    // Not kept between visits; this tab still has it.
  }
}

/**
 * The recent searches of the code panel, apart from the dump's: a byte pattern is noise in C,
 * and a name is noise in a dump. Only a search that found something is recorded, most recent
 * first, one entry per text.
 *
 * @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore
 * @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore.defaults
 * @upstream-differs a store over `localStorage`, so the bar's menu redraws when it changes
 */
export const codeFindHistoryStore = createStore<readonly CodeQueryEntry[]>(storedCodeHistory());

/** @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore.mostRecent */
export const mostRecentCodeQuery = (): CodeQueryEntry | undefined =>
  codeFindHistoryStore.getSnapshot()[0];

/** @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore.record */
export function recordCodeQuery(entry: CodeQueryEntry): boolean {
  const before = codeFindHistoryStore.getSnapshot();
  const after = recordCodeFindHistory(before, entry);
  if (after === before) return false;
  codeFindHistoryStore.update(() => after);
  storeCodeHistory(after);
  return true;
}

/** @upstream ByteRipperApp/Search/CodeFindHistoryStore.swift#CodeFindHistoryStore.clear */
export function clearCodeFindHistory(): void {
  codeFindHistoryStore.update(() => []);
  storeCodeHistory([]);
}

/**
 * Where the whole-word rule last chosen anywhere in code is kept: what a new bar starts with.
 *
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.wholeWordKey
 */
const WHOLE_WORD_KEY = "byteripper.codeFindWholeWord";

/** @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.storedWholeWord */
export function storedWholeWord(): boolean {
  try {
    return localStorage.getItem(WHOLE_WORD_KEY) === "on";
  } catch {
    return false;
  }
}

/** @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.wordToggled */
export function storeWholeWord(wholeWord: boolean): void {
  try {
    localStorage.setItem(WHOLE_WORD_KEY, wholeWord ? "on" : "off");
  } catch {
    // The choice holds for this tab.
  }
}
