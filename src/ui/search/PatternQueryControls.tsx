import { useEffect, useState } from "react";
import { L } from "@/core/localization/localization";
import {
  encodingTitle,
  SEARCH_ENCODINGS,
  type SearchEncoding,
  supportsCaseFolding,
} from "@/core/search/searchPattern";
import {
  type CodeQueryEntry,
  clearCodeFindHistory,
  codeFindHistoryStore,
} from "@/state/codeFindHistory";
import { favoritesStore, requestManageFavorites, syncProblem } from "@/state/favoritesStore";
import { showNotice } from "@/state/noticeStore";
import {
  barFor,
  clearRecents,
  pickCodeQuery,
  searchStore,
  setCaseSensitive,
  setSearchEncoding,
  setSmartSearch,
  setStandingCaseSensitive,
  setToolEncoding,
  setWholeWord,
} from "@/state/searchStore";
import { useStore } from "@/state/useStore";
import type { SurfaceId } from "@/state/workspaceStore";
import { AddFavoriteDialog } from "@/ui/search/AddFavoriteDialog";
import {
  choosesEncoding,
  type FindBarProfile,
  historyOf,
  offersSmartSearch,
  offersWholeWord,
} from "@/ui/search/findBarProfile";
import {
  codeMenuRows,
  type MenuSearch,
  type PatternMenuRow,
  patternMenuRows,
} from "@/ui/search/patternMenu";
import { SearchField } from "@/ui/search/SearchField";

/**
 * What to look for, asked the way the dump's Find bar asks it (§11): the pattern field — whose
 * magnifier drops the menu of recent queries and of the pattern library, with the commands that
 * keep, clear and manage them — the encoding popup, the Smart Search toggle and the case toggle.
 *
 * One set of controls wherever a pattern is asked for, so it reads, behaves and remembers alike:
 * the Find bar is built round it, and a tool that searches bytes gets one through its context
 * (`ToolContext.PatternQuery`). The recents and the library are the app's one history and one
 * library, and Smart Search is the app's one standing choice. A find bar's encoding and case
 * rule are its own (`surface`); a tool's field reads the standing ones.
 *
 * It holds no search of its own. It says what the field holds, and a row picked from the menu
 * is loaded into the controls — pattern, encoding and, for text, the case rule — and handed to
 * the owner to run.
 *
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.patternPicked
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.rebuildPatternMenu
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.onAddToFavorites
 * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.onManageFavorites
 * @upstream-differs a React component over the search store, the field uncontrolled so typing is
 * never rewritten under the caret
 */
/** The rules of a set of controls their owner keeps. */
export interface PatternRules {
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly onCase: (caseSensitive: boolean) => void;
  readonly onWholeWord: (wholeWord: boolean) => void;
  /** A recent code query picked: fill the field and both rules, and run. */
  readonly onRecent: (entry: CodeQueryEntry) => void;
}

export function PatternQueryControls({
  id,
  inputRef,
  className,
  surface,
  text,
  placeholder,
  onEdit,
  onPicked,
  onEscape,
  onKeep,
  profile = "hexDump",
  rules,
}: {
  readonly id: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly className: string;
  /** The find bar these controls are part of; none for a tool's field. */
  readonly surface?: SurfaceId | undefined;
  /** The text the field shows; put into it only when the two part. */
  readonly text: string;
  readonly placeholder: string;
  readonly onEdit: (text: string) => void;
  /** A row of either list was picked and loaded into the controls: the owner runs it. */
  readonly onPicked: (search: MenuSearch) => void;
  readonly onEscape: () => void;
  /**
   * Save Search Pattern, with what the field describes: the owner asks for the name. Without it
   * the controls ask themselves — which an owner whose controls sit in a form must not let them
   * do, a form in a form being one the browser does not keep apart.
   */
  readonly onKeep?: ((search: MenuSearch) => void) | undefined;
  /**
   * What the controls ask about: the bytes of a dump, or the text of the code panel — a text
   * under the case and whole-word rules, with no encoding, no Smart Search and no library.
   *
   * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.profile
   * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.applyProfile
   */
  readonly profile?: FindBarProfile | undefined;
  /**
   * The case and whole-word rules of controls that are neither a find bar's nor a tool's — the
   * code panel's Search tab's — kept by their owner, with what a recent code query picked does.
   *
   * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.caseRule
   * @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.wholeWordRule
   */
  readonly rules?: PatternRules | undefined;
}) {
  const state = useStore(searchStore);
  // A find bar's own encoding and case rule; the standing ones for a tool's field.
  const choices = surface === undefined ? state : barFor(state, surface);
  const chooseEncoding = (encoding: SearchEncoding) =>
    surface === undefined ? setToolEncoding(encoding) : setSearchEncoding(encoding, surface);
  const chooseCase = (caseSensitive: boolean) =>
    rules !== undefined
      ? rules.onCase(caseSensitive)
      : surface === undefined
        ? setStandingCaseSensitive(caseSensitive)
        : setCaseSensitive(caseSensitive, surface);
  const caseSensitive = rules?.caseSensitive ?? choices.caseSensitive;
  const favoriteState = useStore(favoritesStore);
  const favorites = favoriteState.favorites;
  const codeRecents = useStore(codeFindHistoryStore);
  // What the profile offers, and nothing it does not.
  const code = historyOf(profile) === "code";
  const [keeping, setKeeping] = useState<MenuSearch | undefined>(undefined);

  useEffect(() => {
    const input = inputRef.current;
    if (input === null || input.value === text) return;
    input.value = text;
    input.setSelectionRange(text.length, text.length);
  }, [inputRef, text]);

  const menuRows = code
    ? codeMenuRows(codeRecents)
    : patternMenuRows({
        recents: state.history,
        favorites,
        fieldText: text,
        problem: syncProblem(favoriteState),
      });

  // A row loaded into the controls: pattern, encoding and, for text, the case rule.
  // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.apply
  // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.select
  // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.setPatternText
  // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.onPicked
  const pick = (search: MenuSearch) => {
    const input = inputRef.current;
    if (input !== null) {
      input.value = search.pattern;
      input.setSelectionRange(search.pattern.length, search.pattern.length);
    }
    chooseEncoding(search.encoding);
    // Hex and a GUID are byte-exact, so their flag is kept but never restored.
    if (supportsCaseFolding(search.encoding)) chooseCase(search.caseSensitive);
    onPicked(search);
  };

  const choose = (row: PatternMenuRow) => {
    if (code) {
      // A recent code query fills the field and both rules, and runs.
      // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.codeRecentPicked
      // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.clearCodeRecents
      const entry = row.kind === "entry" ? codeRecents[row.index] : undefined;
      if (entry !== undefined && rules !== undefined) {
        const input = inputRef.current;
        if (input !== null) input.value = entry.pattern;
        rules.onRecent(entry);
      } else if (entry !== undefined && surface !== undefined) {
        const input = inputRef.current;
        if (input !== null) input.value = entry.pattern;
        pickCodeQuery(entry, surface);
      } else if (row.kind === "command" && row.key === "clearRecents") {
        clearCodeFindHistory();
      }
      return;
    }
    if (row.kind === "entry") {
      const search = row.list === "recent" ? state.history[row.index] : favorites[row.index];
      if (search !== undefined) pick(search);
      return;
    }
    if (row.kind !== "command") return;
    if (row.key === "addToFavorites") {
      // What the field describes, with the encoding that worked.
      const search = {
        pattern: inputRef.current?.value ?? text,
        encoding: choices.encoding,
        caseSensitive: choices.caseSensitive,
      };
      if (onKeep !== undefined) onKeep(search);
      else setKeeping(search);
    } else if (row.key === "clearRecents") {
      clearRecents();
    } else {
      requestManageFavorites();
    }
  };

  // Hex and a GUID are bytes, with no case to match: the toggle leaves the bar — unless Smart Search will try
  // the text encodings whatever the popup says.
  const caseFoldable =
    !choosesEncoding(profile) || state.smart || supportsCaseFolding(choices.encoding);
  const wholeWord =
    rules?.wholeWord ?? (surface === undefined ? false : barFor(state, surface).wholeWord);
  const toggleWholeWord = (on: boolean) => {
    if (rules !== undefined) rules.onWholeWord(on);
    else if (surface !== undefined) setWholeWord(on, surface);
  };

  return (
    <>
      <SearchField
        id={id}
        inputRef={inputRef}
        className={className}
        defaultValue={text}
        placeholder={placeholder}
        rows={menuRows}
        onEdit={onEdit}
        onChoose={choose}
        onEscape={onEscape}
      />
      {choosesEncoding(profile) ? (
        <select
          className="find-encoding"
          aria-label={L("Encoding")}
          value={choices.encoding}
          onChange={(event) => chooseEncoding(event.target.value as SearchEncoding)}
          // @web-only the popup's explanation; upstream's has no tooltip
          title={
            state.smart
              ? L("The encoding the search settled on. Picking one starts the next pass from it.")
              : L("How the text is turned into bytes")
          }
        >
          {SEARCH_ENCODINGS.map((encoding) => (
            <option key={encoding} value={encoding}>
              {encodingTitle(encoding)}
            </option>
          ))}
        </select>
      ) : null}
      {/* Beside the encoding it takes over: with it on, the popup stops being the question and
          becomes the answer. */}
      {offersSmartSearch(profile) ? (
        <button
          type="button"
          className={`find-glyph${state.smart ? " is-on" : ""}`}
          aria-pressed={state.smart}
          aria-label={L("Smart Search")}
          title={
            state.smart
              ? L("Smart Search — the encoding is whichever one finds a match")
              : L("Smart Search — off, searching the chosen encoding only")
          }
          onClick={() => setSmartSearch(!state.smart)}
        >
          <SmartSearchGlyph />
        </button>
      ) : null}
      {caseFoldable ? (
        <button
          type="button"
          className={`find-glyph${caseSensitive ? " is-on" : ""}`}
          aria-pressed={caseSensitive}
          aria-label={L("Case Sensitive")}
          title={
            caseSensitive
              ? L("Case Sensitive — matching exactly")
              : L("Case Sensitive — off, upper and lower case match")
          }
          onClick={() => chooseCase(!caseSensitive)}
        >
          <CaseGlyph />
        </button>
      ) : null}
      {/* The whole-word toggle: a name in C, not part of a longer one. */}
      {offersWholeWord(profile) && (surface !== undefined || rules !== undefined) ? (
        <button
          type="button"
          className={`find-glyph${wholeWord ? " is-on" : ""}`}
          aria-pressed={wholeWord}
          aria-label={L("Whole Word")}
          title={
            wholeWord
              ? L("Whole Word — a match is a whole name, not part of a longer one")
              : L("Whole Word — off, a match may be part of a longer name")
          }
          // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.syncWordButtonAppearance
          // @upstream ByteRipperApp/Search/FindBarView.swift#FindBarView.wordButton
          // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.wordButton
          // @upstream ByteRipperApp/Search/PatternQueryControls.swift#PatternQueryControls.setUpWordButton
          onClick={() => toggleWholeWord(!wholeWord)}
        >
          <WholeWordGlyph />
        </button>
      ) : null}
      {onKeep !== undefined ? null : (
        <AddFavoriteDialog
          search={keeping}
          onClose={() => setKeeping(undefined)}
          onKept={(name) => showNotice("addedToFavorites", [L("Added to Favorites"), name])}
        />
      )}
    </>
  );
}

/**
 * The whole-word toggle's glyph: "ab" over a bracket, as the editors readers know draw it.
 *
 * @upstream ByteRipperApp/Search/WholeWordGlyph.swift#WholeWordGlyph
 * @upstream ByteRipperApp/Search/WholeWordGlyph.swift#WholeWordGlyph.image
 */
function WholeWordGlyph() {
  return (
    <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
      <path d="M2 9.5 V12 H18 V9.5" {...glyphStroke} strokeWidth="1.3" />
      <text
        x="10"
        y="9"
        textAnchor="middle"
        fontSize="10"
        fontFamily="system-ui, sans-serif"
        fill="currentColor"
      >
        ab
      </text>
    </svg>
  );
}

const glyphStroke = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** `wand.and.sparkles`. */
function SmartSearchGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" {...glyphStroke}>
      <path d="M2.5 13.5 10 6" />
      <path d="m9 5 2 2" />
      <path d="M12 1.5v2M11 2.5h2" />
      <path d="M13.5 6.5v1.5M12.75 7.25h1.5" />
      <path d="M6 1.5v1.5M5.25 2.25h1.5" />
    </svg>
  );
}

/** `textformat`: a large A beside a small a. */
function CaseGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" {...glyphStroke}>
      <path d="M1.5 12.5 4.75 3.5 8 12.5M2.7 9.5h4.1" />
      <path d="M14.5 8v4.5" />
      <circle cx="12.25" cy="10.25" r="2.25" />
    </svg>
  );
}
