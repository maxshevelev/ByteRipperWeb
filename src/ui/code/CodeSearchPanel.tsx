import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { TextSearchHit } from "@/core/find/textCorpusSearch";
import { textQuery } from "@/core/find/textFindContent";
import { L } from "@/core/localization/localization";
import { CodeNavigatorTree, type NavigatorTreeNode } from "@/ui/code/CodeNavigatorTable";
import type { NavigatorMarkSpec } from "@/ui/code/codeNavigatorMarks";
import {
  CodePaneController,
  type CodeSearchGroup,
  CodeSearchPlaces,
  type CodeUsageCategory,
} from "@/ui/code/codePaneController";
import { CodeSearchResult } from "@/ui/code/codeSearchResult";
import { PartBadge } from "@/ui/parts/PartBadge";
import { PatternQueryControls } from "@/ui/search/PatternQueryControls";
import { ToolPanelOriginBadge } from "@/ui/toolPanel/ToolPanelOriginBadge";

/** A group's key: what it is in, under the category it is listed in. */
const groupKey = (group: CodeSearchGroup, category = ""): string =>
  `${category}${group.target.kind}:${group.target.kind === "description" ? "" : group.target.index}`;

/**
 * The description's row's mark: the book, in place of a function's mark.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorViews.swift#CodeNavigatorCell.showsSymbol
 */
const BOOK_MARK: NavigatorMarkSpec = {
  glyph: { kind: "bareSymbol", symbol: "book" },
  color: "text",
};

/** A category's key. */
const categoryKey = (category: CodeUsageCategory): string => `usages:${category.title}:`;

/** How far a place and its lines are set in under a usages heading, as a node is under its kind. */
const LEVEL_INDENT = 14;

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
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.usageBadge
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.usageName
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.usageCancel
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.buildUsageRow
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.levelIndent
 * @upstream-differs the query controls are the panel's own, its rules kept by the pane, where
 * upstream's are the surface's one set handed to the pane in front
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
  const usageName = controller.usageName;
  const categories = controller.usageCategories;
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | undefined>(undefined);
  // A new result opens every group on its occurrences, and every category on its places.
  const [shownItems, setShownItems] = useState({ groups, categories });
  if (shownItems.groups !== groups || shownItems.categories !== categories) {
    setShownItems({ groups, categories });
    setShut(new Set());
    setSelected(undefined);
  }
  const open = useMemo(() => {
    const keys = [
      ...groups.map((group) => groupKey(group)),
      ...categories.flatMap((category) => [
        categoryKey(category),
        ...category.groups.map((group) => groupKey(group, categoryKey(category))),
      ]),
    ];
    return new Set(keys.filter((key) => !shut.has(key)));
  }, [groups, categories, shut]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows change with the version
  const roots = useMemo((): NavigatorTreeNode[] => {
    const groupNode = (
      group: CodeSearchGroup,
      prefix: string,
      inset: number
    ): NavigatorTreeNode => {
      const key = groupKey(group, prefix);
      return {
        key,
        children: group.hits.map((hit, at) => {
          const hitKey = `${key}:${at}`;
          return {
            key: hitKey,
            expandable: false,
            row: () => ({
              key: hitKey,
              cells: [
                {
                  indent: inset === 0 ? undefined : inset,
                  disclosure: "room",
                  text: <HitLine hit={hit} />,
                  wraps: true,
                },
              ],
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
              indent: inset === 0 ? undefined : inset,
              disclosure: { open: isOpen, label: group.name, onToggle: toggle },
              mark: group.target.kind === "description" ? BOOK_MARK : group.mark,
              text: (
                <>
                  {/* The module's origin, framed before the description's name. */}
                  {group.origin === undefined ? null : (
                    <>
                      <ToolPanelOriginBadge origin={group.origin} />{" "}
                    </>
                  )}
                  {group.group === undefined ? null : (
                    <span className="code-search-group">{`${group.group}${CodePaneController.groupSeparator} `}</span>
                  )}
                  <span className="code-search-name">{group.name}</span>
                  {group.detail === undefined ? null : (
                    <span className="code-search-detail">{` ${group.detail}`}</span>
                  )}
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
    };
    if (usageName === undefined) return groups.map((group) => groupNode(group, "", 0));
    return categories.map((category) => {
      const key = categoryKey(category);
      const count = category.groups.reduce((sum, group) => sum + group.hits.length, 0);
      return {
        key,
        children: category.groups.map((group) => groupNode(group, key, LEVEL_INDENT)),
        row: (isOpen, toggle) => ({
          key,
          // A heading as the navigator's kinds are: its words and count in the headings' grey.
          cells: [
            {
              disclosure: { open: isOpen, label: category.title, onToggle: toggle },
              text: `${category.title} (${count})`,
              weight: "heading",
            },
          ],
          selected: selected === key,
          onChoose: () => setSelected(key),
        }),
      };
    });
  }, [groups, categories, usageName, selected, controller, version]);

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
    <div className="code-search" data-usages={usageName === undefined ? undefined : ""}>
      {usageName !== undefined ? (
        // The usages of a thing in place of a search: the badge and its name, and the way back.
        <div className="code-search-usages">
          <PartBadge text={L("Usages:")} />
          <span className="code-search-usage-name">{usageName}</span>
          <button
            type="button"
            className="code-search-usage-cancel"
            aria-label={L("Back to Search")}
            title={L("Stops showing usages and gives the text search back")}
            onClick={() => controller.cancelUsages()}
          >
            <CancelGlyph />
          </button>
        </div>
      ) : (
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
      )}
      {usageName !== undefined ? null : (
        <div className="code-search-places">
          {placeBox(
            CodeSearchPlaces.description,
            L("In Description"),
            L("Search the module description")
          )}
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
      )}
      <div className="code-search-summary" aria-live="polite">
        {controller.searchSummary}
      </div>
      <CodeNavigatorTree
        roots={roots}
        open={open}
        label={usageName === undefined ? L("Find in All Functions") : L("Show Usages")}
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

/**
 * The occurrence's line in the navigator's type, in a grey darker than the secondary label's, the
 * match in bold and the text's colour: the eye finds it in the line. A match far into a long line
 * is brought forward, the start cut to "…"; the line wraps to three lines at most. Before it, on
 * its first line and under the group's mark, the lines glyph Xcode puts before a found line.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.glyphInset
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.hitInset
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.line
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.hitText
 * @upstream Packages/CodeView/Sources/CodeView/CodeSearchPanel.swift#CodeSearchPanel.hitLines
 */
function HitLine({ hit }: { readonly hit: TextSearchHit }) {
  const shown = CodeSearchResult.shownLine(hit);
  const { start, end } = shown.match;
  return (
    <span className="code-search-found">
      <svg className="code-search-lines" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M0.5 2.5h11M0.5 6h11M0.5 9.5h11" />
      </svg>
      <span className="code-search-hit">
        {shown.text.slice(0, start)}
        <b>{shown.text.slice(start, end)}</b>
        {shown.text.slice(end)}
      </span>
    </span>
  );
}

/** The ✕ in a circle that gives the search back, as a search field's cancel button draws it. */
function CancelGlyph() {
  return (
    <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
      <circle cx="7" cy="7" r="6.5" fill="currentColor" />
      <path d="M4.6 4.6 9.4 9.4M9.4 4.6 4.6 9.4" stroke="var(--surface)" strokeWidth="1.4" />
    </svg>
  );
}
