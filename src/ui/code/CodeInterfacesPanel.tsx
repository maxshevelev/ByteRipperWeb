import { useMemo, useState } from "react";
import type { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { L } from "@/core/localization/localization";
import {
  CodeNavigatorTree,
  DISCLOSURE_ROOM,
  type NavigatorCellModel,
  type NavigatorTreeNode,
} from "@/ui/code/CodeNavigatorTable";
import {
  CodeInterfacesOutline,
  type CodeStyledText,
  type InterfacesCondition,
  type InterfacesDetail,
  type InterfacesEntry,
  type InterfacesGroup,
} from "@/ui/code/codeInterfacesOutline";
import { CodeNavigatorIcon } from "@/ui/code/codeNavigatorMarks";
import type { CodePaneController } from "@/ui/code/codePaneController";
import { HelpButton } from "@/ui/help/HelpButton";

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

/**
 * Where an interface's row starts: under its kind's name.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.entryInset
 */
const ENTRY_INSET = DISCLOSURE_ROOM - 2;

/**
 * Where a condition at `level` of the tree starts: under its group's name, a level further in for
 * each group it is in. Its words, when it has no chevron, start past the chevron's room.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.conditionInset
 */
const conditionIndent = (level: number) => ENTRY_INSET + Math.max(0, level - 1) * DISCLOSURE_ROOM;

/**
 * Where a detail at `level` starts: under the name of the interface it belongs to.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.detailInset
 */
const detailIndent = (level: number) =>
  ENTRY_INSET + Math.max(0, level - 2) * DISCLOSURE_ROOM + DISCLOSURE_ROOM;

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
 * the places in the code, which open there. It is drawn as every tab of the navigator is
 * (`CodeNavigatorTree`).
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.GroupItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.EntryItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.ConditionItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.DetailItem
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.summaryLabel
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.didOpen
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.outlineView
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.groupCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.entryCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.conditionCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.conditionGroupCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.textCell
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#CodeInterfacesPanel.putHelp
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#InterfacesRowView
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesPanel.swift#InterfacesDetailField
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: choose reads the controller
  const roots = useMemo(() => {
    const node = (row: InterfacesRow): NavigatorTreeNode => ({
      key: row.key,
      children: childrenOf(row)?.map(node),
      expandable: opens(row),
      row: (isOpen, toggle) => ({
        key: row.key,
        cells: [cellOf(row, isOpen, toggle)],
        title: titleOf(row),
        selected: selected === row.key,
        onChoose: () => choose(row),
      }),
    });
    return groups.map(node);
  }, [groups, selected]);

  return (
    <div className="code-interfaces">
      <div className="code-interfaces-summary">
        {CodeInterfacesOutline.summary(controller.manifest.reading?.interfaces)}
      </div>
      <CodeNavigatorTree
        roots={roots}
        open={open}
        label={L("Interfaces")}
        onOpenChange={(next, opened) => {
          // The expression opens whole: a choice is part of the condition, not a detail behind a
          // second click.
          const row = groups.find((group) => group.key === opened.key);
          if (next.has(opened.key) && row?.kind === "group" && row.group.conditions !== undefined) {
            for (const key of initiallyOpen([row])) next.add(key);
          }
          setOpen(next);
        }}
      />
    </div>
  );
}

/** A row's tooltip: the GUID of an interface, and of a condition that names one. */
function titleOf(row: InterfacesRow): string | undefined {
  if (row.kind === "entry") return row.entry.interface.guid;
  if (row.kind === "condition") return row.condition.guid;
  return undefined;
}

/** A row's cell, as the tab draws each kind of row. */
function cellOf(row: InterfacesRow, isOpen: boolean, toggle: () => void): NavigatorCellModel {
  const chevron = (label: string): NavigatorCellModel["disclosure"] =>
    opens(row) ? { open: isOpen, label, onToggle: toggle } : "room";
  const openLabel = isOpen ? L("Collapse") : L("Expand");
  switch (row.kind) {
    case "group": {
      // A heading as the Functions list draws a review group's: its sign on a coloured square,
      // the name one weight up in grey, and how many rows it holds; its (?) right after.
      const { group } = row;
      const detail =
        group.conditions !== undefined
          ? group.conditions.length === 0
            ? ` — ${L("None")}`
            : ""
          : group.entries === undefined
            ? ` — ${L("Not recorded yet")}`
            : ` (${group.entries.length})`;
      return {
        disclosure: chevron(openLabel),
        mark: CodeNavigatorIcon.interfaceGroup(group.symbol),
        text: `${group.title}${detail}`,
        weight: "heading",
        accessory: <HelpButton link={group.help} shape="inline" label={group.title} />,
      };
    }
    case "entry": {
      // An interface as a function is drawn: its kind's mark, its name in the rows' weight, its
      // marks after it in grey.
      const { entry } = row;
      return {
        indent: ENTRY_INSET,
        disclosure: chevron(openLabel),
        mark:
          entry.interface.kind === "ppi"
            ? CodeNavigatorIcon.ppi
            : CodeNavigatorIcon.protocolInterface,
        text: (
          <>
            {entry.interface.name}
            {entry.marks.length === 0 ? null : (
              <span data-tone="quiet"> {entry.marks.join(", ")}</span>
            )}
          </>
        ),
      };
    }
    case "condition": {
      const { condition, level } = row;
      if (condition.guid !== undefined) {
        // A condition that names an interface: one line, as an interface of the review's lists.
        return {
          indent: conditionIndent(level),
          disclosure: chevron(openLabel),
          mark: CodeNavigatorIcon.dependency,
          text: <StyledText text={condition.text} />,
        };
      }
      if (isGroup(condition)) {
        return {
          indent: conditionIndent(level),
          disclosure: chevron(openLabel),
          text: <StyledText text={condition.text} />,
        };
      }
      // A condition that is a sentence wraps, past the chevron's room.
      return {
        indent: conditionIndent(level) + DISCLOSURE_ROOM - 4,
        text: <StyledText text={condition.text} />,
        wraps: true,
      };
    }
    case "detail":
      return {
        indent: detailIndent(row.level),
        text: <StyledText text={row.detail.text} />,
        wraps: true,
      };
  }
}

/**
 * A row's words, each part in its tone: a label quiet, a place a link, a GUID in the code's type.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorTreePanel.swift#CodeNavigatorText
 */
function StyledText({ text }: { readonly text: CodeStyledText }) {
  return (
    <>
      {text.map((part, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts are fixed for a row
        <span key={at} data-tone={part.tone}>
          {part.text}
        </span>
      ))}
    </>
  );
}
