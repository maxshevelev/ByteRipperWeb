import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { TextSearchHit } from "@/core/find/textCorpusSearch";
import { textQuery } from "@/core/find/textFindContent";
import { L } from "@/core/localization/localization";
import { CodeNavigatorTree, type NavigatorTreeNode } from "@/ui/code/CodeNavigatorTable";
import {
  type CodePaneController,
  type CodeSearchGroup,
  CodeSearchPlaces,
} from "@/ui/code/codePaneController";
import { CodeSearchResult } from "@/ui/code/codeSearchResult";
import { PatternQueryControls } from "@/ui/search/PatternQueryControls";

/** A group's key: what it is in. */
const groupKey = (group: CodeSearchGroup): string => `${group.target.kind}:${group.target.index}`;

/**
 * The navigator's Search tab, laid out as Xcode's Find navigator: the query controls across the
 * top, the places to look in under them, a line between rules saying what was found, and the
 * occurrences as a tree — a function or a node, and under it the lines that hold the pattern.
 *
 * It shows what the pane found and says what is chosen; the search itself is the pane's.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.show
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.choose
 * @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.navigatorQuery
 * @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.searchAllFunctions
 * @upstream ByteRipperApp/Search/SurfaceFindController.swift#SurfaceFindController.navigatorQueryRow
 * @upstream-differs the query controls are the panel's own, its rules kept by the pane, where
 * upstream's are the surface's one set handed to the pane in front; no In Description box until
 * the pane has the description (8g)
 */
export function CodeSearchPanel({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const query = controller.searchTabQuery;
  // The tab chosen to search: the keyboard goes to its field.
  const focusToken = controller.searchFieldFocus;
  // Only an ask the field has not answered yet: a panel drawn again takes nothing.
  useEffect(() => {
    if (focusToken === controller.searchFieldFocusTaken) return;
    controller.searchFieldFocusTaken = focusToken;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [controller, focusToken]);

  // A query typed and run is kept among the recent ones once it finds something; one picked from
  // them is not kept again.
  const run = (record: boolean) => {
    const now = controller.searchTabQuery;
    const query = textQuery(now.text, now.caseSensitive, now.wholeWord);
    controller.searchToRecord = record ? query : undefined;
    controller.searchAllFunctions(query);
  };

  const groups = controller.searchItems;
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | undefined>(undefined);
  // A new result opens every group on its occurrences.
  const [shownItems, setShownItems] = useState(groups);
  if (shownItems !== groups) {
    setShownItems(groups);
    setShut(new Set());
    setSelected(undefined);
  }
  const open = useMemo(
    () => new Set(groups.map(groupKey).filter((key) => !shut.has(key))),
    [groups, shut]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows change with the version
  const roots = useMemo(
    (): NavigatorTreeNode[] =>
      groups.map((group) => {
        const key = groupKey(group);
        return {
          key,
          children: group.hits.map((hit, at) => {
            const hitKey = `${key}:${at}`;
            return {
              key: hitKey,
              expandable: false,
              row: () => ({
                key: hitKey,
                cells: [{ indent: HIT_INSET, text: <HitLine hit={hit} />, wraps: true }],
                selected: selected === hitKey,
                onChoose: () => {
                  setSelected(hitKey);
                  controller.openSearchHit(group.target, hit);
                },
              }),
            };
          }),
          row: (isOpen, toggle) => ({
            key,
            cells: [
              {
                disclosure: { open: isOpen, label: group.name, onToggle: toggle },
                mark: group.mark,
                text: (
                  <>
                    {group.group === undefined ? null : (
                      <span className="code-search-group">{`${group.group} › `}</span>
                    )}
                    <span className="code-search-name">{group.name}</span>
                  </>
                ),
              },
            ],
            selected: selected === key,
            onChoose: () => {
              setSelected(key);
              controller.openSearchHit(group.target, undefined);
            },
          }),
        };
      }),
    [groups, selected, controller, version]
  );

  const places = controller.searchPlaces;
  const placeBox = (place: number, words: string, tooltip: string) => (
    <label className="code-search-place" title={tooltip}>
      <input
        type="checkbox"
        checked={(places & place) !== 0}
        onChange={(event) =>
          controller.chooseSearchPlaces(event.target.checked ? places | place : places & ~place)
        }
      />
      {words}
    </label>
  );

  return (
    // help: panel.code.search-all
    <div className="code-search">
      <form
        className="code-search-query"
        onSubmit={(event) => {
          event.preventDefault();
          run(true);
        }}
      >
        <PatternQueryControls
          id={id}
          inputRef={inputRef}
          className="tool-pattern-input"
          text={query.text}
          placeholder={L("Find")}
          profile="code"
          rules={{
            caseSensitive: query.caseSensitive,
            wholeWord: query.wholeWord,
            onCase: (caseSensitive) => controller.setSearchTabQuery({ caseSensitive }),
            onWholeWord: (wholeWord) => controller.setSearchTabQuery({ wholeWord }),
            onRecent: (entry) => {
              controller.setSearchTabQuery({
                text: entry.pattern,
                caseSensitive: entry.caseSensitive,
                wholeWord: entry.wholeWord,
              });
              run(false);
            },
          }}
          onEdit={(text) => controller.setSearchTabQuery({ text })}
          onPicked={() => run(false)}
          onEscape={() => controller.setSearchTabQuery({ text: "" })}
        />
      </form>
      <div className="code-search-places">
        {placeBox(
          CodeSearchPlaces.code,
          L("In Code"),
          L("Search the C of functions, types, tables and variables, outside its comments")
        )}
        {placeBox(
          CodeSearchPlaces.comments,
          L("In Comments"),
          L("Search the comments in the C of functions, types, tables and variables")
        )}
      </div>
      <div className="code-search-summary" aria-live="polite">
        {controller.searchSummary}
      </div>
      <CodeNavigatorTree
        roots={roots}
        open={open}
        label={L("Find in All Functions")}
        onOpenChange={(next, node) => {
          const now = new Set(shut);
          if (next.has(node.key)) now.delete(node.key);
          else now.add(node.key);
          setShut(now);
        }}
      />
    </div>
  );
}

/** Where an occurrence's line starts: under the group's name, past the chevron and the mark. */
const HIT_INSET = 13 + 4 + 14 + 5;

/**
 * The occurrence's line in the navigator's type, in a grey darker than the secondary label's, the
 * match in bold and the text's colour: the eye finds it in the line. A match far into a long line
 * is brought forward, the start cut to "…"; the line wraps to three lines at most.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.line
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.hitText
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.hitLines
 */
function HitLine({ hit }: { readonly hit: TextSearchHit }) {
  const shown = CodeSearchResult.shownLine(hit);
  const { start, end } = shown.match;
  return (
    <span className="code-search-hit">
      {shown.text.slice(0, start)}
      <b>{shown.text.slice(start, end)}</b>
      {shown.text.slice(end)}
    </span>
  );
}
