import { useMemo, useRef, useState } from "react";
import type { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { L } from "@/core/localization/localization";
import {
  CodeInterfacesOutline,
  type CodeStyledText,
  type InterfacesCondition,
  type InterfacesDetail,
  type InterfacesEntry,
  type InterfacesGroup,
} from "@/ui/code/codeInterfacesOutline";
import type { CodePaneController } from "@/ui/code/codePaneController";
import { HelpButton } from "@/ui/help/HelpButton";
import { DisclosureChevron } from "@/ui/toolPanel/DisclosureChevron";
import { ROW_KEY_ATTRIBUTE, useTreeMotion } from "@/ui/toolPanel/treeMotion";

/** A row of the tab's tree: what it stands for, how deep, and whether it opens. */
type InterfacesRow =
  | { readonly kind: "group"; readonly key: string; readonly group: InterfacesGroup }
  | { readonly kind: "entry"; readonly key: string; readonly entry: InterfacesEntry }
  | {
      readonly kind: "condition";
      readonly key: string;
      readonly level: number;
      readonly condition: InterfacesCondition;
    }
  | {
      readonly kind: "detail";
      readonly key: string;
      readonly level: number;
      readonly detail: InterfacesDetail;
    };

/** A row's height: the navigator's. A detail that wraps takes the lines it needs. */
const ROW = 22;
/** The room of a disclosure triangle: what each level of the tree is set in by. */
const DISCLOSURE_ROOM = 17;
/** Where an interface's row starts: under its kind's name. */
const ENTRY_INSET = DISCLOSURE_ROOM - 2;

/** Whether a condition is a group of conditions — a choice, or what must all hold. */
const isGroup = (condition: InterfacesCondition) => condition.children.length > 0;

/** What a row's tree under it is: a group's interfaces or conditions, a condition's own. */
function childrenOf(row: InterfacesRow): readonly InterfacesRow[] | undefined {
  switch (row.kind) {
    case "group": {
      const { group } = row;
      if (group.conditions !== undefined) {
        return group.conditions.map((condition, at) => ({
          kind: "condition",
          key: `${row.key}/c${at}`,
          level: 1,
          condition,
        }));
      }
      return (group.entries ?? []).map((entry, at) => ({
        kind: "entry",
        key: `${row.key}/e${at}`,
        entry,
      }));
    }
    case "entry":
      return row.entry.details.map((detail, at) => ({
        kind: "detail",
        key: `${row.key}/d${at}`,
        level: 2,
        detail,
      }));
    case "condition": {
      const { condition } = row;
      if (isGroup(condition)) {
        return condition.children.map((child, at) => ({
          kind: "condition",
          key: `${row.key}/c${at}`,
          level: row.level + 1,
          condition: child,
        }));
      }
      return condition.details.map((detail, at) => ({
        kind: "detail",
        key: `${row.key}/d${at}`,
        level: row.level + 1,
        detail,
      }));
    }
    case "detail":
      return undefined;
  }
}

/**
 * Whether a row opens. An interface always does: to what the review says of it, even when that
 * is nothing yet.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.isExpandable
 */
function opens(row: InterfacesRow): boolean {
  if (row.kind === "entry") return true;
  if (row.kind === "detail") return false;
  return (childrenOf(row)?.length ?? 0) > 0;
}

/**
 * The rows open at first: the kinds open, each interface closed, its name and marks a line; the
 * expression open whole, its choices too, an interface in it closed.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.show
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.openChoices
 */
function initiallyOpen(groups: readonly InterfacesRow[]): Set<string> {
  const open = new Set<string>();
  const choices = (rows: readonly InterfacesRow[] | undefined) => {
    for (const row of rows ?? []) {
      if (row.kind === "condition" && isGroup(row.condition)) {
        open.add(row.key);
        choices(childrenOf(row));
      }
    }
  };
  for (const group of groups) {
    open.add(group.key);
    choices(childrenOf(group));
  }
  return open;
}

/**
 * The navigator's Interfaces tab: what the module installs, looks up and is notified of, as its
 * review recorded them, and the dependency expression its firmware file starts it on. The
 * navigator is narrow, so it is a tree rather than a table: a kind, its interfaces under it, and
 * under each interface what the review says of it — why the module needs it, when, the GUID, and
 * the places in the code, which open there.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.GroupItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.EntryItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.ConditionItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.DetailItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.summaryLabel
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.didOpen
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.outlineView
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#InterfacesRowView
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#InterfacesDetailField
 * @upstream-differs a row's selection is the navigator's own fill, its words and links drawn in the
 * selection's colour by the stylesheet
 */
// help: panel.code.interfaces
export function CodeInterfacesPanel({
  controller,
  version,
}: {
  readonly controller: CodePaneController;
  readonly version: number;
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: the record changes with the version
  const groups = useMemo(
    (): InterfacesRow[] =>
      controller.interfaceGroups().map((group) => ({
        kind: "group",
        key: `g:${group.symbol}`,
        group,
      })),
    [controller, version]
  );
  const [open, setOpen] = useState(() => initiallyOpen(groups));
  // Another record, or the expression arriving, is drawn as the tab first draws it.
  const signature = groups.map((group) => group.key).join(" ");
  const [drawn, setDrawn] = useState(signature);
  if (drawn !== signature) {
    setDrawn(signature);
    setOpen(initiallyOpen(groups));
  }
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const shown: InterfacesRow[] = [];
    const walk = (row: InterfacesRow) => {
      shown.push(row);
      if (open.has(row.key)) for (const child of childrenOf(row) ?? []) walk(child);
    };
    for (const group of groups) walk(group);
    return shown;
  }, [groups, open]);
  const motion = useTreeMotion(rows, (row) => row.key, list, ROW, scroller);

  const toggle = (row: InterfacesRow) => {
    const next = new Set(open);
    if (next.has(row.key)) {
      next.delete(row.key);
    } else {
      next.add(row.key);
      // The expression opens whole: a choice is part of the condition, not a detail behind a
      // second click.
      if (row.kind === "group" && row.group.conditions !== undefined) {
        for (const key of initiallyOpen([row])) next.add(key);
      }
    }
    setOpen(next);
  };

  // A row chosen: an interface opens the code where the module supplies it, a detail with an
  // address opens that place.
  // @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.choose
  const choose = (row: InterfacesRow) => {
    setSelected(row.key);
    const first = (details: readonly InterfacesDetail[]) =>
      details.find((detail) => detail.address !== undefined)?.address;
    const address: CodeAddress | undefined =
      row.kind === "entry"
        ? first(row.entry.details)
        : row.kind === "condition"
          ? first(row.condition.details)
          : row.kind === "detail"
            ? row.detail.address
            : undefined;
    if (address !== undefined) controller.openInterfaceAddress(address);
  };

  const draw = (row: InterfacesRow, exiting?: { readonly top: number }) => {
    const expandable = opens(row);
    const isOpen = open.has(row.key);
    const twist = expandable ? (
      <button
        type="button"
        className="code-navigator-twist"
        tabIndex={-1}
        aria-label={isOpen ? L("Collapse") : L("Expand")}
        onClick={(event) => {
          event.stopPropagation();
          toggle(row);
        }}
      >
        <DisclosureChevron open={isOpen} />
      </button>
    ) : (
      <span className="code-navigator-twist" />
    );
    let indent = 0;
    let body: React.ReactNode;
    let title: string | undefined;
    let wraps = false;
    switch (row.kind) {
      case "group": {
        // A heading as the Functions list draws a review group's: its sign on a coloured
        // square, the name one weight up in grey, and how many rows it holds.
        const { group } = row;
        const detail =
          group.conditions !== undefined
            ? group.conditions.length === 0
              ? ` — ${L("None")}`
              : ""
            : group.entries === undefined
              ? ` — ${L("Not recorded yet")}`
              : ` (${group.entries.length})`;
        body = (
          <>
            <NavigatorMark mark={group.symbol} />
            <span className="code-navigator-name code-interfaces-heading">
              {group.title}
              {detail}
            </span>
            <HelpButton link={group.help} shape="inline" label={group.title} />
          </>
        );
        break;
      }
      case "entry": {
        // An interface as a function is drawn: its kind's mark, its name in the rows' weight.
        const entry = row.entry;
        indent = ENTRY_INSET;
        title = entry.interface.guid;
        body = (
          <>
            <NavigatorMark mark={entry.interface.kind === "ppi" ? "ppi" : "protocol"} />
            <span className="code-navigator-name">
              {entry.interface.name}
              {entry.marks.length === 0 ? null : (
                <span className="code-interfaces-marks"> {entry.marks.join(", ")}</span>
              )}
            </span>
          </>
        );
        break;
      }
      case "condition": {
        const { condition, level } = row;
        indent = ENTRY_INSET + Math.max(0, level - 1) * DISCLOSURE_ROOM;
        if (condition.guid !== undefined) {
          // A condition that names an interface: one line, as an interface of the review's
          // lists — the GUID's mark and the name, the GUID in its tooltip.
          title = condition.guid;
          body = (
            <>
              <NavigatorMark mark="guid" />
              <StyledText text={condition.text} />
            </>
          );
        } else if (isGroup(condition)) {
          body = <StyledText text={condition.text} />;
        } else {
          wraps = true;
          body = <StyledText text={condition.text} />;
        }
        break;
      }
      case "detail":
        // Under the name of what it is said of, as the outline sets a child in.
        indent = ENTRY_INSET + Math.max(0, row.level - 1) * DISCLOSURE_ROOM;
        wraps = true;
        body = <StyledText text={row.detail.text} />;
        break;
    }
    const chosen = exiting === undefined && selected === row.key;
    return (
      <div
        key={exiting === undefined ? row.key : `exit:${row.key}`}
        {...{ [ROW_KEY_ATTRIBUTE]: exiting === undefined ? row.key : undefined }}
        className="code-interfaces-row"
        role="treeitem"
        tabIndex={-1}
        aria-level={row.kind === "group" ? 1 : row.kind === "entry" ? 2 : row.level + 1}
        aria-expanded={expandable ? isOpen : undefined}
        aria-selected={chosen}
        data-selected={chosen ? "" : undefined}
        data-wraps={wraps ? "" : undefined}
        data-motion={exiting === undefined ? undefined : "under"}
        aria-hidden={exiting === undefined ? undefined : true}
        style={
          exiting === undefined
            ? undefined
            : { position: "absolute", top: exiting.top, left: 0, right: 0 }
        }
        title={title}
        onClick={exiting === undefined ? () => choose(row) : undefined}
      >
        <span className="code-navigator-indent" style={{ width: indent }} />
        {row.kind === "detail" || wraps ? <span className="code-interfaces-room" /> : twist}
        {body}
      </div>
    );
  };

  return (
    <div className="code-interfaces">
      <div className="code-interfaces-summary">
        {CodeInterfacesOutline.summary(controller.manifest.reading?.interfaces)}
      </div>
      <div ref={scroller} className="code-interfaces-scroll">
        <div ref={list} className="code-interfaces-tree" role="tree" aria-label={L("Interfaces")}>
          {rows.map((row) => draw(row))}
          {motion.exiting.map((gone) => draw(gone.row, { top: gone.top }))}
        </div>
      </div>
    </div>
  );
}

/**
 * A row's words, each part in its tone: a label quiet, a place a link, a GUID in the code's type.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeStyledText
 */
function StyledText({ text }: { readonly text: CodeStyledText }) {
  return (
    <span className="code-navigator-name code-styled">
      {text.map((part, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts are fixed for a row
        <span key={at} data-tone={part.tone}>
          {part.text}
        </span>
      ))}
    </span>
  );
}

/**
 * A mark of the tab, drawn as the navigator draws a symbol's kind: a sign in white on a small
 * coloured square with rounded corners — a `G` for an interface's GUID, in the colour of its kind;
 * a heading's sign on a square of a colour of its own.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.ppi
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.protocolInterface
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.dependency
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.interfaceGroup
 */
function NavigatorMark({
  mark,
}: {
  readonly mark: InterfacesGroup["symbol"] | "ppi" | "protocol" | "guid";
}) {
  const sign =
    mark === "ppi" || mark === "protocol" || mark === "guid" ? (
      <span className="code-mark-letter">G</span>
    ) : (
      <svg viewBox="0 0 12 12" aria-hidden="true">
        {mark === "installs" ? (
          // A box with an arrow out of it: what the module puts up.
          <path d="M6 1.5v6M3.8 3.7 6 1.5l2.2 2.2M2.5 6v4h7V6" />
        ) : mark === "locates" ? (
          // A magnifier: what it looks up.
          <path d="M5 1.8a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4ZM7.4 7.4l2.8 2.8" />
        ) : mark === "notifies" ? (
          // A bell: what it is told of.
          <path d="M3 8.5V5.5a3 3 0 0 1 6 0v3l1 1H2l1-1ZM5 10.5h2" />
        ) : (
          // A flowchart: the conditions the dispatcher reads.
          <path d="M4 1.5h4v2.5H4zM6 4v2M2 6h8M2 6v2M10 6v2M0.8 8h2.4v2.5H0.8zM8.8 8h2.4v2.5H8.8z" />
        )}
      </svg>
    );
  return (
    <span className="code-mark" data-mark={mark} aria-hidden="true">
      {sign}
    </span>
  );
}
