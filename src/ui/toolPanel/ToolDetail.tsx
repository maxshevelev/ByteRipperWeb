import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HelpTermId } from "@/core/help/helpIds";
import { termLink } from "@/core/help/helpIds";
import { L } from "@/core/localization/localization";
import { countHelpTermShown } from "@/state/helpStore";
import {
  closeLargeDetail,
  keyTableNear,
  largeDetailKeyTable,
  largeDetailStore,
  setLargeDetailReturning,
  toggleLargeDetail,
  useLargeDetailOf,
} from "@/state/largeDetailStore";
import { workspaceStore } from "@/state/workspaceStore";
import type {
  DetailField,
  DetailSymbol,
  DetailTable,
  DetailTableLink,
  DetailTableTarget,
  FieldHelp,
  NodeDetail,
} from "@/tools/toolDetail";
import { HelpButton } from "@/ui/help/HelpButton";
import { HelpPopover } from "@/ui/help/HelpPopover";
import { HelpPopoverLayout, HelpPopoverProse } from "@/ui/help/HelpPopoverLayout";
import { HelpTermPopover } from "@/ui/help/HelpTermPopover";
import { TintedSymbol } from "@/ui/theme/TintedSymbol";
import { type Box, playCardMotion } from "@/ui/toolPanel/cardMotion";
import { DisclosureChevron } from "@/ui/toolPanel/DisclosureChevron";
import { detailCopyText } from "@/ui/toolPanel/detailCopy";
import { detailHasRows } from "@/ui/toolPanel/detailFold";
import { pressLeavesLargeDetailOpen } from "@/ui/toolPanel/largeDetailClick";
import { largeDetailFrame, largeDetailTop } from "@/ui/toolPanel/largeDetailFrame";
import {
  initialPictureBackground,
  nextPictureBackground,
  type PictureBackground,
} from "@/ui/toolPanel/pictureBackground";
import { SoundPlayer } from "@/ui/toolPanel/SoundPlayer";

/**
 * A panel's detail: a title, a column of label/value rows, and the tables after
 * them — on the panel's own ground, starting at the top, and scrolling only once
 * it outgrows its box. Ported from upstream's `ToolDetailScroll` and the detail
 * half of `UEFIToolViewController`.
 *
 * Its height is the splitter's, never the content's: a detail that sized itself
 * to what it said took the tree's room from one selection to the next, and left
 * the panel a different shape every time.
 *
 * The scroll goes back to the top only when the subject changes. A panel
 * re-renders for reasons that have nothing to do with the user — a checksum
 * pass, the GUID names arriving — and resetting on those would throw a reader
 * back to the top of the detail they were part-way through.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.showPlaceholder
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.prepareForRows
 * @upstream-differs a component: its placeholder and its scroll-to-top on a new subject are what it renders
 */
export function ToolDetail({
  subject,
  detail,
  placeholder,
  helpTerm,
  onSelectNode,
  onOutlineRange,
  onFollowLink,
  onFocusTable,
  after,
  largeWhenEmpty = false,
  onLargeOpenedByUser,
}: {
  /** What the rows describe — a node's path — or nothing while none is chosen. */
  readonly subject: string | undefined;
  readonly detail: NodeDetail;
  readonly placeholder: string;
  /**
   * Which glossary entry says what the row in focus *is*, where the panel knows
   * one. The `?` is drawn only for a row that has one — a file called
   * `home/bup/si_features` is not a term, and a button that opened a page about
   * files would answer a question nobody asked.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.setTerm
   */
  readonly helpTerm?: HelpTermId | undefined;
  /**
   * What a click on a table row that stands for a node does: puts that node in
   * focus. Without it the rows are text only.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#DetailTableRow.follow
   */
  readonly onSelectNode?: ((path: readonly number[]) => void) | undefined;
  /**
   * What a click on a table row that names bytes which are not one node does:
   * outlines them in the dump under the name, and leaves the focus where it is.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onOutlineRange
   */
  readonly onOutlineRange?: ((start: number, end: number, name: string) => void) | undefined;
  /**
   * What a link under a table row's (i) does: goes to its target, the panel's own kind of place
   * (`DetailTableLink`). Without it the popover lists no links.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.show
   */
  readonly onFollowLink?: ((target: unknown) => void) | undefined;
  /**
   * Puts the keyboard on the table the details belong to: Space pressed in the details
   * opens the large view, and the arrow keys then move the table.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.attach
   */
  readonly onFocusTable?: (() => void) | undefined;
  /**
   * What the list says after its rows, tables and picture, in the pane and the card alike: the
   * Agent window's request has its arguments as JSON, a tool its description and its schema.
   *
   * @upstream ByteRipperApp/Agent/AgentWindowController.swift#AgentWindowController.showDetails
   * @upstream ByteRipperApp/Agent/AgentToolsPage.swift#AgentToolsPage.showDetails
   * @upstream-differs upstream adds its views to the list's stack; here they are handed in
   */
  readonly after?: ReactNode;
  /**
   * Whether the large view opens on the placeholder too, with its expand and close buttons: the
   * Agent window's pages open with no row chosen, and Space there still opens the card, which then
   * follows the row the arrows choose.
   *
   * @upstream-differs upstream's pane opens the card only on a row (`showQuickLook` wants details)
   */
  readonly largeWhenEmpty?: boolean;
  /**
   * Called when the reader opens the large view — the expand button or Space — and not when
   * code opens it. The panel that owns the details counts it in its usage statistics; a table's
   * own Space goes through `toggleLargeDetailByUser` with the same callback.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.onQuickLookOpenedByUser
   */
  readonly onLargeOpenedByUser?: (() => void) | undefined;
}) {
  const hasRows = detailHasRows(detail);
  // What the large view can be opened on: the rows, or the placeholder where the panel asks.
  const opens = hasRows || largeWhenEmpty;
  const paneRef = useRef<HTMLDivElement | null>(null);
  // The card is this pane's only when its own table opened it: another details pane on the page
  // — a hidden page of the Agent window, a tool panel under the dock's panel — would otherwise
  // draw its own card over this one.
  const open = useLargeDetailOf(paneRef);
  const opened = useRef(open);
  opened.current = open;
  // Where the pane stood while it was shown: the card opens out of it, and folds back into it.
  // The pane is folded away while the card is up, so it is taken before that, on every render
  // and when the pane or the window is resized — the watchers put on once, the pane's box being
  // the same element for as long as the details are shown.
  const paneBox = useRef<Box | undefined>(undefined);
  const takePaneBox = () => {
    const element = paneRef.current;
    if (element === null || element.offsetParent === null) return;
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      paneBox.current = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    }
  };
  useLayoutEffect(takePaneBox);
  // biome-ignore lint/correctness/useExhaustiveDependencies: takePaneBox reads only refs
  useLayoutEffect(() => {
    const element = paneRef.current;
    if (element === null) return;
    const observer = new ResizeObserver(takePaneBox);
    observer.observe(element);
    window.addEventListener("resize", takePaneBox);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", takePaneBox);
    };
  }, []);
  // The card stays up while it folds away.
  const [folding, setFolding] = useState(false);
  useEffect(() => {
    if (open) setFolding(true);
  }, [open]);
  // While it flies back the pane stays unfolded under it, though the row it lands on has nothing
  // to show: it folds once the card is gone. Told in a layout effect, so the split never draws
  // folded for a frame under a card on its way back.
  // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.foldWhileEmpty
  const returning = folding && !open;
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!returning || pane === null) return;
    setLargeDetailReturning(pane, true);
    return () => setLargeDetailReturning(pane, false);
  }, [returning]);
  useScrollToTopOnSubject(paneRef, subject, hasRows);

  // A link followed from the card closes it, and goes where it points.
  // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.closeQuickLook
  const followNode =
    onSelectNode === undefined
      ? undefined
      : (path: readonly number[]) => {
          closeLargeDetail();
          onSelectNode(path);
        };
  const followRange =
    onOutlineRange === undefined
      ? undefined
      : (start: number, end: number, name: string) => {
          closeLargeDetail();
          onOutlineRange(start, end, name);
        };
  // A link followed from the large view folds it, as a node or a range followed does.
  const followLink =
    onFollowLink === undefined
      ? undefined
      : (target: unknown) => {
          closeLargeDetail();
          onFollowLink(target);
        };

  // The panel going away takes its large view with it — its own, not another pane's.
  useEffect(
    () => () => {
      if (opened.current) closeLargeDetail();
    },
    []
  );

  const bodyProps = { detail, placeholder, helpTerm, subject, after, onFollowLink };
  const selecting = detailSelectionHandlers();
  return (
    // Space in the details opens the large view, and hands the focus to the table, so
    // the arrow keys move it — a reader who has clicked into the details to select a
    // value is reading them, and wants them larger just as much.
    // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.viewDidMoveToWindow
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are the large view's, not a control's
    <div
      className="tool-detail"
      ref={paneRef}
      data-large={open ? "" : undefined}
      tabIndex={selecting.tabIndex}
      onCopy={selecting.onCopy}
      // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.handleKeyWhileShut
      onKeyDown={(event) => {
        if (selecting.selectAll(event)) return;
        if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey) return;
        if (isTextEntryTarget(event.target)) return;
        if (toggleLargeDetailByUser(opens, keyTableNear(paneRef.current), onLargeOpenedByUser)) {
          event.preventDefault();
          onFocusTable?.();
        }
      }}
    >
      {opens ? (
        <ExpandButton
          open={open}
          onClick={() =>
            toggleLargeDetailByUser(opens, keyTableNear(paneRef.current), onLargeOpenedByUser)
          }
        />
      ) : null}
      <DetailBody {...bodyProps} onSelectNode={onSelectNode} onOutlineRange={onOutlineRange} />
      {open || folding
        ? createPortal(
            <LargeDetailCard
              {...bodyProps}
              closing={!open}
              source={() => paneBox.current}
              onGone={() => setFolding(false)}
              hasRows={hasRows}
              onSelectNode={followNode}
              onOutlineRange={followRange}
              onFollowLink={followLink}
              onClose={closeLargeDetail}
            />,
            document.body
          )
        : null}
    </div>
  );
}

/**
 * Opens the large view or closes it, as the reader's key or click asks — and tells `onOpened`
 * when it opened it, so the panel counts the opening in its usage statistics. Called only from
 * the handlers of a key or a click: never by code that opens the view on its own.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.toggleQuickLook
 * @upstream-differs a table's own Space is the panel's handler here, where upstream's pane sees
 * the key itself; both the pane and the tables go through this, and count alike
 */
export function toggleLargeDetailByUser(
  hasDetail: boolean,
  keyTable: HTMLElement | null | undefined,
  onOpened: (() => void) | undefined
): boolean {
  const wasOpen = largeDetailStore.getSnapshot().open;
  const taken = toggleLargeDetail(hasDetail, keyTable);
  if (taken && !wasOpen) onOpened?.();
  return taken;
}

/**
 * The text of the details is selected as any text is — a drag across rows, a word by a
 * double click, a row by a triple click — and Ctrl+A or ⌘A takes the whole list, the
 * fields and the tables together. Copying puts it on the clipboard with a tab between a
 * field's name and its value or between cells, and a line per row.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolSelectableRows.swift#ToolSelectableRows
 */
export function detailSelectionHandlers() {
  // help: panel.detail-select
  // help: panel.uefi.table-copy
  return {
    // Focusable by a click, so the keys and the copy arrive here.
    tabIndex: -1,
    onCopy: (event: React.ClipboardEvent<HTMLElement>) => {
      const selection = window.getSelection();
      if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return;
      const text = detailCopyText(selection.getRangeAt(0).cloneContents());
      if (text.length === 0) return;
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
    },
    /** Ctrl+A or ⌘A on the details: the whole list. True when it was taken. */
    selectAll: (event: React.KeyboardEvent<HTMLElement>): boolean => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "a") {
        return false;
      }
      if (isTextEntryTarget(event.target)) return false;
      window.getSelection()?.selectAllChildren(event.currentTarget);
      event.preventDefault();
      return true;
    },
  };
}

/**
 * Whether a key was pressed where it types: Space there is a space.
 */
function isTextEntryTarget(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select") !== null)
  );
}

/**
 * The list scrolls back to the top only when the subject changes. A panel re-renders for
 * reasons that have nothing to do with the user — a checksum pass, the GUID names
 * arriving — and resetting on those would throw a reader back to the top of the detail
 * they were part-way through.
 */
function useScrollToTopOnSubject(
  ref: React.RefObject<HTMLElement | null>,
  subject: string | undefined,
  hasRows: boolean
): void {
  const shown = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!hasRows) {
      shown.current = undefined;
      return;
    }
    if (subject === shown.current) return;
    shown.current = subject;
    ref.current?.scrollTo({ top: 0 });
  }, [ref, subject, hasRows]);
}

/**
 * The corner button of the details: expand while they are under the table, close in the
 * card. It sits on the scrolling list's corner, so it stays still while the rows scroll.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.onExpand
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.isExpanded
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.tile
 */
function ExpandButton({ open, onClick }: { readonly open: boolean; readonly onClick: () => void }) {
  // help: panel.detail-quick-look
  return (
    <button
      type="button"
      className="tool-detail-expand"
      aria-label={open ? L("Close") : L("Expand", { context: "details" })}
      title={
        open
          ? L("Close the large view (Space or Esc)")
          : L("Show the details in a large view (Space)")
      }
      onClick={onClick}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" width="14" height="14">
        {open ? (
          <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
        ) : (
          <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
        )}
      </svg>
    </button>
  );
}

/**
 * The large view: the list in a card on the right of the window, two thirds of its width,
 * clear of its top, bottom and right edges, leaving the panel's table in view on its left.
 * Not dimmed around, so the dump and the table stay readable beside it. **Esc**, **Space**,
 * the close button and a click outside close it; such a click still does what it was for.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane
 */
const ARROW_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

/** Whether the card is handing a key on to the table, which it must not take again. */
let forwarding = false;

function LargeDetailCard({
  detail,
  placeholder,
  helpTerm,
  subject,
  after,
  hasRows,
  onSelectNode,
  onOutlineRange,
  onFollowLink,
  onClose,
  closing,
  source,
  onGone,
}: {
  readonly detail: NodeDetail;
  readonly placeholder: string;
  readonly helpTerm: HelpTermId | undefined;
  readonly subject: string | undefined;
  readonly after: ReactNode;
  readonly hasRows: boolean;
  /** The reader closed it: it is folding back into the pane, and is no longer theirs. */
  readonly closing: boolean;
  /** Where the details pane stood, which the card opens out of. */
  readonly source: () => Box | undefined;
  /** The fold is over and the card can be taken away. */
  readonly onGone: () => void;
  readonly onSelectNode: ((path: readonly number[]) => void) | undefined;
  readonly onOutlineRange: ((start: number, end: number, name: string) => void) | undefined;
  readonly onFollowLink: ((target: unknown) => void) | undefined;
  readonly onClose: () => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const selecting = detailSelectionHandlers();
  // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolPanelFrame
  // The card stands beside the tool panel it belongs to, a gap from its edge, rather than
  // over it, and follows the panel's width when its divider is dragged.
  // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.restingFrame
  const [frame, setFrame] = useState<{ left: number; top: number; width: number } | undefined>(
    undefined
  );
  useLayoutEffect(() => {
    // The tool panel the table is in — and none for a table that is in none, the Agent window's:
    // the card then has the window's width to stand in, as upstream's does in a window with no
    // tool panel.
    const keyTable = largeDetailKeyTable();
    const panel =
      keyTable === undefined
        ? document.querySelector(".tool-panel")
        : keyTable.closest(".tool-panel");
    const place = () => {
      const edges = panel?.getBoundingClientRect();
      // The top is the file pane's header's, not the window's: the toolbar is above it.
      const header = document.querySelector(".pane-header")?.getBoundingClientRect();
      setFrame({
        ...largeDetailFrame(
          document.documentElement.clientWidth,
          edges === undefined ? undefined : { left: edges.left, right: edges.right }
        ),
        top: largeDetailTop(header?.top),
      });
    };
    place();
    window.addEventListener("resize", place);
    const observer = panel === null || panel === undefined ? undefined : new ResizeObserver(place);
    if (panel !== null && panel !== undefined) observer?.observe(panel);
    return () => {
      window.removeEventListener("resize", place);
      observer?.disconnect();
    };
  }, []);
  useScrollToTopOnSubject(cardRef, subject, hasRows);

  // It opens out of the pane once it has been placed, and folds back into it when closed.
  const opened = useRef(false);
  const placed = frame !== undefined;
  // The caller's functions are new on every render; the motion must not start over with them.
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const goneRef = useRef(onGone);
  goneRef.current = onGone;
  useLayoutEffect(() => {
    const element = cardRef.current;
    if (closing) {
      opened.current = false;
      return;
    }
    if (element === null || !placed || opened.current) return;
    opened.current = true;
    void playCardMotion(element, sourceRef.current(), true);
  }, [placed, closing]);
  useLayoutEffect(() => {
    const element = cardRef.current;
    if (!closing || element === null) return;
    let cancelled = false;
    void playCardMotion(element, sourceRef.current(), false).then(() => {
      if (!cancelled) goneRef.current();
    });
    return () => {
      cancelled = true;
      // Opened again before it was gone: the fold it was held in is let go.
      for (const animation of element.getAnimations()) animation.cancel();
    };
  }, [closing]);

  useEffect(() => {
    // The keys the card answers while it is shown.
    // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.handleKeyWhileShown
    const onKey = (event: KeyboardEvent) => {
      // What this card sent on to the table itself.
      if (forwarding) return;
      // Folding away: nothing it answers is its any more.
      if (closing) return;
      // Space, Esc and the arrows typed into the search field are the field's.
      if (event.target instanceof Node && isTextEntryTarget(event.target)) return;
      const table = largeDetailKeyTable();
      if (
        ARROW_KEYS.has(event.key) &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        table !== undefined &&
        event.target instanceof Node &&
        !table.contains(event.target) &&
        !isTextEntryTarget(event.target)
      ) {
        // The arrows move the table's selection and fold and unfold its rows, wherever the
        // focus has gone; the card follows the row they land on.
        event.preventDefault();
        event.stopPropagation();
        table.focus({ preventScroll: true });
        forwarding = true;
        try {
          table.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: event.key,
              code: event.code,
              shiftKey: event.shiftKey,
              bubbles: true,
              cancelable: true,
            })
          );
        } finally {
          forwarding = false;
        }
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "a" &&
        cardRef.current !== null &&
        !isTextEntryTarget(event.target as EventTarget) &&
        document.activeElement !== null &&
        largeDetailKeyTable()?.contains(document.activeElement) === true
      ) {
        // The whole list of the card, though the focus is in the table.
        window.getSelection()?.selectAllChildren(cardRef.current);
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (
        event.key === " " &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !(
          event.target instanceof Node &&
          cardRef.current?.contains(event.target) === true &&
          isTextEntryTarget(event.target)
        )
      ) {
        // Taken here: the table's own Space would toggle the card again, and open the one
        // this has just shut.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    // Anywhere outside the card: closed, and the click carries on to what it was for.
    // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.handleClickWhileShown
    // A click anywhere in the tool panel — a row, a node's triangle, a menu, the search,
    // the legend — in another owner of a details pane (`data-detail-owner`, the Agent
    // window's list), or a press on a divider leaves it open (`largeDetailClick.ts`); one
    // beside them still closes it, and still does what it was aimed at.
    // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.handleClickWhileShown
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        onClose();
        return;
      }
      if (cardRef.current?.contains(target) === true) return;
      if (pressLeavesLargeDetailOpen(target)) return;
      onClose();
    };
    // The card does not keep the keyboard: a click in it selects text and leaves the
    // focus with the table, so the arrows and Space go on working there.
    const onRelease = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || cardRef.current?.contains(event.target) !== true) {
        return;
      }
      if (isTextEntryTarget(event.target)) return;
      largeDetailKeyTable()?.focus({ preventScroll: true });
    };
    // The selection is in the card and the focus is in the table, so the copy arrives at
    // the table: it puts the card's text on the clipboard the way the card itself would.
    const onCopyAnywhere = (event: ClipboardEvent) => {
      const selection = window.getSelection();
      const card = cardRef.current;
      if (
        card === null ||
        selection === null ||
        selection.isCollapsed ||
        selection.rangeCount === 0 ||
        !card.contains(selection.anchorNode)
      ) {
        return;
      }
      const text = detailCopyText(selection.getRangeAt(0).cloneContents());
      if (text.length === 0) return;
      event.clipboardData?.setData("text/plain", text);
      event.preventDefault();
    };
    // A fragment panel opening or rising is a new thing to look at, and the card would
    // stand over it.
    // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#Notification.Name.fragmentPanelRaised
    // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#Notification.Name
    // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailPane.swift#ToolDetailPane.raisedObserver
    let expanded = workspaceStore.getSnapshot().dock.expanded;
    const unsubscribeDock = workspaceStore.subscribe(() => {
      const now = workspaceStore.getSnapshot().dock.expanded;
      if (now !== undefined && now !== expanded) onClose();
      expanded = now;
    });
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("pointerup", onRelease, true);
    document.addEventListener("copy", onCopyAnywhere, true);
    return () => {
      unsubscribeDock();
      document.removeEventListener("pointerup", onRelease, true);
      document.removeEventListener("copy", onCopyAnywhere, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [onClose, closing]);

  return (
    <div
      className="tool-detail tool-detail-card"
      data-closing={closing ? "" : undefined}
      ref={cardRef}
      role="dialog"
      aria-label={L("Details")}
      style={
        frame === undefined
          ? undefined
          : { left: frame.left, top: frame.top, width: frame.width, right: "auto" }
      }
      onCopy={selecting.onCopy}
      onKeyDown={(event) => {
        selecting.selectAll(event);
      }}
    >
      <ExpandButton open onClick={onClose} />
      <DetailBody
        detail={detail}
        placeholder={placeholder}
        helpTerm={helpTerm}
        subject={subject}
        after={after}
        onSelectNode={onSelectNode}
        onOutlineRange={onOutlineRange}
        onFollowLink={onFollowLink}
      />
    </div>
  );
}

/**
 * The list itself: a title, the label/value rows, the tables and the picture — or the
 * placeholder while no row is in focus. The pane and the card both hold one, so a list
 * that is open in the card is the very list the pane shows.
 */
function DetailBody({
  detail,
  placeholder,
  helpTerm,
  subject,
  after,
  onSelectNode,
  onOutlineRange,
  onFollowLink,
}: {
  readonly detail: NodeDetail;
  readonly placeholder: string;
  readonly helpTerm: HelpTermId | undefined;
  readonly subject: string | undefined;
  readonly after?: ReactNode;
  readonly onSelectNode: ((path: readonly number[]) => void) | undefined;
  readonly onOutlineRange: ((start: number, end: number, name: string) => void) | undefined;
  readonly onFollowLink: ((target: unknown) => void) | undefined;
}) {
  const termButton = useRef<HTMLSpanElement | null>(null);
  const [termShown, setTermShown] = useState(false);
  const hasRows = detailHasRows(detail);

  // The popover belongs to the row it was opened for: moving to another row
  // with it up would leave a sentence about the row that is gone.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the subject changing is the whole condition
  useLayoutEffect(() => setTermShown(false), [subject, helpTerm]);

  return (
    <>
      {!hasRows ? (
        <p className="tool-detail-placeholder">
          {detail.title.length > 0 ? detail.title : placeholder}
        </p>
      ) : (
        <div className="tool-detail-content">
          {detail.title.length === 0 ? null : (
            <h3 className="tool-detail-title">
              {detail.title}
              {/* Level with the name it explains, and scrolling with it: a
                  reader who has scrolled past the name is no longer looking at
                  the thing the button is about.
                  @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.termButton */}
              {/* help: panel.node-term */}
              {helpTerm === undefined ? null : (
                <span className="tool-detail-term" ref={termButton}>
                  <HelpButton
                    link={termLink(helpTerm)}
                    shape="inline"
                    label={L("What %1$@ is", detail.title)}
                    onOpen={() => {
                      if (!termShown) countHelpTermShown(helpTerm);
                      setTermShown(!termShown);
                    }}
                  />
                  {termShown ? (
                    <HelpTermPopover
                      term={helpTerm}
                      anchor={termButton.current}
                      onClose={() => setTermShown(false)}
                    />
                  ) : null}
                </span>
              )}
            </h3>
          )}
          {/* The name column as wide as the longest name, never under the shared one and
              never over half the list — in every panel alike, the UEFI Structure's and the
              Agent window's included.
              @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolDetailScroll.swift#ToolDetailScroll.showRows */}
          <DetailFields fields={detail.fields} names="longest" />
          {/* The tables before what the panel adds after them: the Code panel's event log, its one
              table, never stands on a row with a grid of its own (`after`), where upstream's
              `addEventLog` follows the extras. */}
          {detail.tables.map((table) => (
            <DetailTableView
              key={table.title}
              table={table}
              onSelectNode={onSelectNode}
              onOutlineRange={onOutlineRange}
              onFollowLink={onFollowLink}
            />
          ))}
          {detail.picture === undefined ? null : (
            <PicturePreview bytes={detail.picture.bytes} mime={detail.picture.mime} />
          )}
          {detail.sound === undefined ? null : <SoundPlayer bytes={detail.sound} />}
          {after}
        </div>
      )}
    </>
  );
}

/**
 * How wide a list's name column is.
 *
 * - `default` — the list's column: the shared one, or one a list names
 *   (`DetailFields.nameWidth`), as the ME Analyzer's Summary does: a name longer
 *   than it wraps.
 * - `longest` — as wide as the longest name in the list, and never narrower than
 *   the shared column (`ToolFieldList.nameWidth`): every panel's detail
 *   (`ToolDetailScroll.showRows`), whose names may run long
 *   (`systemHeaderCRCValid`, a microcode header's, a translated one).
 *
 * Either way the column is one width for every row, so the values line up, and
 * never more than half the list, where a name that still does not fit wraps
 * rather than crowding the value out.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList.nameWidth
 * @upstream-differs the browser measures the names: the column is the stylesheet's
 * (`.tool-detail-fields`, a grid whose rows share its columns), where upstream lays
 * each name out with its own text engine and hands the list the widest
 */
export type NameColumn = "default" | "longest";

export type { FieldHelp } from "@/tools/toolDetail";

/** A field of the list: a detail's own, or a row of another list drawn the same way. */
export interface ListedField extends DetailField {
  /**
   * A value nobody has answered yet — "Coming soon", "Loading…": drawn grey.
   *
   * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.summaryField
   */
  readonly muted?: boolean | undefined;
  /**
   * The value drawn in bold: one that stands out from the ones around it.
   *
   * @web-only upstream's value is an attributed string, which carries its own weight
   */
  readonly strong?: boolean | undefined;
  /**
   * Where the row is a comparison, the second value beside the first — a *column*, not a
   * suffix: a tab between the three in what a copy takes, and its own width down the
   * list, equal to the first's. What the ME Analyzer's Configuration tab is: one setting
   * of a file, what the build wrote and what the platform holds now.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList.Field.second
   */
  readonly second?:
    | {
        readonly value: string;
        readonly strong?: boolean | undefined;
        /** Drawn grey, as the first value is: a copy the image does not carry, a switched-off setting. */
        readonly muted?: boolean | undefined;
      }
    | undefined;
  /**
   * What the row's `?` offers, where the tool the row came from has something to say
   * about it. Absent on a row with no such button.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList.Field.help
   */
  readonly help?: FieldHelp | undefined;
  /**
   * The places the value names, each a link in the value: its words, and what following it does,
   * `linkSeparator` between them. The value's text is still what a copy takes.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList.link
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList.onLink
   * @upstream-differs each link carries what it does, where upstream's run carries a target the
   * list hands to `onLink`
   */
  readonly links?: readonly { readonly title: string; readonly follow: () => void }[] | undefined;
  readonly linkSeparator?: string | undefined;
}

/**
 * A detail's name/value rows: the one list every panel draws a named value with — the
 * UEFI Structure's detail, the ME Analyzer's Summary and the detail under its tree, the
 * FIT's detail and the Agent window's. One row shape means one selection and one copy:
 * a drag across rows takes a band of them, and a copy puts a name, a tab and its value
 * on a line per row (`detailCopy.ts`).
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList.init
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldRow
 * @upstream-differs a `<dl>` whose rows the browser lays out, selects and wraps; upstream
 * draws one view per row and fits it itself
 */
export function DetailFields({
  fields,
  names = "default",
  nameWidth,
  onHelp,
}: {
  readonly fields: readonly ListedField[];
  /**
   * The reader asked for the help of a row: the words, and the button to hang a popover
   * off. A list nobody set it on shows the buttons and does nothing when they are pressed.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList.onHelp
   */
  readonly onHelp?: ((help: FieldHelp, button: HTMLElement) => void) | undefined;
  readonly names?: NameColumn | undefined;
  /**
   * The name column, as a length the stylesheet takes, where a list wants one of its own
   * rather than the shared one — the ME Analyzer's Summary, whose labels run long.
   */
  readonly nameWidth?: string | undefined;
}) {
  return (
    <dl
      className="tool-detail-fields"
      data-names={names === "longest" ? "longest" : undefined}
      // A list with a comparing row lays out three columns, the two values one width.
      data-second={fields.some((one) => one.second !== undefined) ? "" : undefined}
      style={
        nameWidth === undefined
          ? undefined
          : ({ "--tool-detail-name": nameWidth } as React.CSSProperties)
      }
    >
      {/* A label is the row's identity — and its place, for the node that says one
          twice: a DVAR entry's header has a Type of its own beside the common one. */}
      {fields.map((one, at) => (
        <div className="tool-detail-row" key={positional(at, one.label)}>
          <dt>
            {one.label}
            {
              // The `?` follows the name, right after its last word: it belongs to the
              // name, and one at the far end of the column reads as the value's.
              one.help === undefined ? null : <HelpRowButton help={one.help} onHelp={onHelp} />
            }
          </dt>
          {/*
            One rendering for a value that carries a status, wherever it
            is drawn: bold, in the tone's colour, and led by the tick when
            the status is a passed check. The ME Analyzer's Summary row
            asks the same tone for the same string, so the two cannot come
            apart (`ToolValueTone.attributedValue`).
          */}
          <dd
            // Digits of one width for a number, so an offset or a size
            // reads against the dump; words stay in the body face.
            data-mono={one.value.startsWith("0x") ? "" : undefined}
            data-tone={one.tone === "standard" || one.muted === true ? undefined : one.tone}
            data-soon={one.muted === true ? "" : undefined}
            data-strong={one.strong === true ? "" : undefined}
            data-spans={
              fields.some((other) => other.second !== undefined) && one.second === undefined
                ? ""
                : undefined
            }
          >
            {one.tone === "good" && one.muted !== true ? <DoneMark /> : null}
            {one.links === undefined ? one.value : <FieldLinks field={one} />}
            {
              // What the verdict was read from, in brackets, in the ordinary weight and colour.
              one.evidence === undefined || one.evidence === "" ? null : (
                <span className="tool-detail-evidence"> ({one.evidence})</span>
              )
            }
          </dd>
          {one.second === undefined ? null : (
            <dd
              data-mono={one.second.value.startsWith("0x") ? "" : undefined}
              data-soon={one.second.muted === true ? "" : undefined}
              data-strong={one.second.strong === true ? "" : undefined}
            >
              {one.second.value}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

/**
 * A value made of links: each place in the link colour, a click on it following it, the separator
 * between them — a line break for a list of rows.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldList.link
 */
function FieldLinks({ field }: { readonly field: ListedField }) {
  const separator = field.linkSeparator ?? ", ";
  return (
    <>
      {(field.links ?? []).map((link, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a link is its place in the value
        <span key={at}>
          {at === 0 ? null : separator === "\n" ? <br /> : separator}
          <button type="button" className="tool-detail-link" onClick={link.follow}>
            {link.title}
          </button>
        </span>
      ))}
    </>
  );
}

/**
 * A row's (i), a field's and a table row's alike: in a link's colour, because it opens the
 * row's explanation, and named with the words the panel put on the help. An arrow over
 * it, not the text's I-beam: a pointer on the button is on something to press, not on
 * text to select.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldRow.makeInfoButton
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolFieldRow.showHelp
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolFieldList.swift#ToolInfoButton
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#DetailTableRow.infoImage
 */
function HelpRowButton({
  help,
  onHelp,
}: {
  readonly help: FieldHelp;
  readonly onHelp: ((help: FieldHelp, button: HTMLElement) => void) | undefined;
}) {
  return (
    <button
      type="button"
      className="tool-detail-row-help"
      aria-label={help.buttonName}
      title={help.buttonTooltip}
      onClick={(event) => onHelp?.(help, event.currentTarget)}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" />
        <path d="M8 7.2v4M8 4.8v.02" />
      </svg>
    </button>
  );
}

/**
 * The picture a node is, drawn under its rows: as wide as the list at most, never
 * larger than its own pixels, in its own proportions, in a hairline frame, on a
 * ground a click changes. Bytes the browser cannot decode leave the rows as they
 * are — the fields have already said what the parser read.
 *
 * The frame and the ground are upstream's `PicturePreviewView`: a logo is often
 * white or transparent, so the frame says where the picture is whatever its
 * colours, and the ground is what lets its pixels be seen. The ground is chosen
 * by what the decoded pixels say about an alpha channel, not by the mime, and is
 * not remembered — the next picture starts from what suits it.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.addPicture
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/PicturePreviewView.swift#PicturePreviewView
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/PicturePreviewView.swift#PicturePreviewView.background
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/PicturePreviewView.swift#PicturePreviewView.mouseDown
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/PicturePreviewView.swift#PicturePreviewView.accessibilityPerformPress
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/PicturePreviewView.swift#PicturePreviewView.resetCursorRects
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/PicturePreviewView.swift#PicturePreviewView.draw
 * @upstream-differs an `<img>` in a framed `<button>`, which the browser decodes;
 * the frame and the ground are CSS, and the button's one click answers both the
 * pointer and the keyboard's press, where upstream has a mouse event and an
 * accessibility press
 */
// help: panel.uefi.picture-preview
function PicturePreview({ bytes, mime }: { readonly bytes: Uint8Array; readonly mime: string }) {
  const [failed, setFailed] = useState(false);
  const [background, setBackground] = useState<PictureBackground | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const url = useMemo(
    () => URL.createObjectURL(new Blob([bytes.slice()], { type: mime })),
    [bytes, mime]
  );
  // A new picture is a new ground: whatever the last one was cycled to goes.
  useEffect(() => {
    setFailed(false);
    setBackground(null);
    return () => URL.revokeObjectURL(url);
  }, [url]);

  // The alpha, found by decoding rather than by the mime: a PNG without an alpha
  // channel and a JPEG both start on the panel's own, whatever the name says.
  const onImageLoad = () => {
    const img = imgRef.current;
    if (img === null || img.naturalWidth === 0 || img.naturalHeight === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) return;
    context.drawImage(img, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let hasAlpha = false;
    for (let at = 3; at < pixels.length; at += 4) {
      if ((pixels[at] ?? 0) < 255) {
        hasAlpha = true;
        break;
      }
    }
    setBackground(initialPictureBackground(hasAlpha));
  };

  const cycle = () => setBackground((one) => (one === null ? one : nextPictureBackground(one)));

  if (failed) return null;
  // A button, not a div with a role: the browser's own press of a button — the
  // pointer's and the keyboard's alike — is one click, as upstream's two handlers
  // are one intent.
  return (
    <button
      type="button"
      className={
        background === null
          ? "tool-detail-picture"
          : `tool-detail-picture tool-detail-picture-${background}`
      }
      title={L("Click to change the background")}
      onClick={cycle}
    >
      <img
        ref={imgRef}
        className="tool-detail-picture-img"
        // The picture is no file to drag: a drag of it would read as files from another app.
        draggable={false}
        src={url}
        alt={L("Picture preview")}
        onLoad={onImageLoad}
        onError={() => setFailed(true)}
      />
    </button>
  );
}

/**
 * The folding tables the reader has opened, by title — kept while the panel shows one
 * file, so a table opened on one node is open on the next; another file starts with
 * every table as its definition says (`forgetTableFolds`).
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.unfoldedTables
 */
const unfoldedTables = new Set<string>();

/**
 * The sections open inside each table (a descriptor's strap words), by the table's
 * title: kept as the tables are, across nodes.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.openTableSections
 */
const openTableSections = new Map<string, Set<string>>();

/**
 * A new file in the panel: a fold the last file's reader opened belongs to that file,
 * and every table of this one starts as its definition says — the strap tables, PCH and
 * CPU alike, folded until asked for.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.show
 */
export function forgetTableFolds(): void {
  unfoldedTables.clear();
  openTableSections.clear();
}

/**
 * A strap field's name has no spaces to break at — `CSME_CSE_SSS_EMUL_EN` — so it is
 * broken after an underscore, where its words end. The break opportunities are
 * elements, so what is selected and copied is the name as it is.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#WrappedCell
 */
function breakingAtUnderscores(text: string): ReactNode {
  if (!text.includes("_")) return text;
  const parts = text.split("_");
  return parts.map((part, index) =>
    index === parts.length - 1 ? (
      part
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed name
      <span key={index}>
        {part}_<wbr />
      </span>
    )
  );
}

/**
 * The grid's tracks: every column as wide as its widest cell, and the one that gives way
 * between nothing — or, wrapping, its floor (`.tool-detail-grid-cell[data-wraps]`) — and
 * its widest cell: the last column, or the wrapping one.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#DetailTableView.fit
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#DetailTableView.narrowestWrap
 * @upstream-differs the browser's grid gives the wrapping column what the others leave,
 * where upstream works the width out at each layout
 */
export function gridColumns(count: number, wraps: number | undefined): string {
  return Array.from({ length: count }, (_, at) => {
    if (wraps === undefined) return at === count - 1 ? "minmax(0, max-content)" : "max-content";
    return at === wraps ? "minmax(auto, max-content)" : "max-content";
  }).join(" ");
}

/**
 * A table block: a glyph and a heading, a header line, and the cells — as wide
 * as what is in it, so a two-column table of short values reads as a table
 * rather than as two columns at opposite edges.
 *
 * The last column gives way when the list is narrower — cut short, whole on
 * hover — and the others keep their width: a column of numbers squeezed to one
 * letter says nothing. In a table with a wrapping column (`DetailTable.wrapColumn`)
 * that column gives way instead, its words running onto further lines, down to a
 * few words a line; only past that does the table run past the list.
 *
 * A table with sections draws each under a line of its own with a disclosure
 * triangle, folded until the reader opens it; the rows of every section line up in the
 * same columns, open or folded, so opening one never moves another. Such a table has no
 * header line of its own: each open section carries the column names over its rows,
 * where a reader who has scrolled seventy words down still sees them. Its first column
 * is held to a width chosen from the names it holds, and a longer name wraps after an
 * underscore.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.addTable
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.makeTableBody
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#DetailTableView
 * @upstream-differs a cap on the last column's width, where upstream's compression priority
 * makes it give way to whatever the list leaves
 */
export function DetailTableView({
  table,
  onSelectNode,
  onOutlineRange,
  onFollowLink,
}: {
  readonly table: DetailTable;
  readonly onSelectNode?: ((path: readonly number[]) => void) | undefined;
  readonly onOutlineRange?: ((start: number, end: number, name: string) => void) | undefined;
  readonly onFollowLink?: ((target: unknown) => void) | undefined;
}) {
  const linkColumn = table.linkColumn ?? 1;
  // A table that folds is folded at first, and stays as the reader left it while the
  // panel shows one file: a table opened on one node is open on the next.
  // help: panel.uefi.folding-table
  const folds = table.startsFolded === true;
  const [unfolded, setUnfolded] = useState(() => unfoldedTables.has(table.title));
  const open = !folds || unfolded;
  const toggle = () => {
    if (unfolded) unfoldedTables.delete(table.title);
    else unfoldedTables.add(table.title);
    setUnfolded(!unfolded);
  };
  const [openSections, setOpenSections] = useState<ReadonlySet<string>>(
    () => new Set(openTableSections.get(table.title))
  );
  const toggleSection = (title: string) => {
    const next = new Set(openSections);
    if (next.has(title)) next.delete(title);
    else next.add(title);
    openTableSections.set(table.title, next);
    setOpenSections(next);
  };
  /** Whether a click on this target goes anywhere here. */
  const goes = (target: DetailTableTarget | undefined): target is DetailTableTarget =>
    target !== undefined &&
    (target.kind === "node" ? onSelectNode !== undefined : onOutlineRange !== undefined);
  const follow = (target: DetailTableTarget) => {
    if (target.kind === "node") onSelectNode?.(target.path);
    else onOutlineRange?.(target.start, target.end, target.name);
  };
  const sections = table.sections ?? [];
  // The popover a row's (i) opened, so the next one replaces it.
  // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.fieldHelpPopover
  // @upstream Packages/CodeView/Sources/CodeView/CodeRecordSectionView.swift#CodeRecordSectionView.fieldHelpPopover
  const [openedInfo, setShownInfo] = useState<
    | {
        readonly help: FieldHelp;
        readonly links: readonly DetailTableLink[];
        readonly anchor: HTMLElement;
        readonly rows: DetailTable["rows"];
      }
    | undefined
  >();
  // Only over the rows it was opened from: another node's detail — chosen from the Agent
  // window, its table of the same title — closes it rather than keep the last node's words.
  const shownInfo = openedInfo?.rows === table.rows ? openedInfo : undefined;
  const infoColumn = table.infoColumn ?? 0;
  // A table with a wrapping column fits the list's width by wrapping it; one without cuts
  // its last column short.
  const wraps =
    sections.length === 0 &&
    table.wrapColumn !== undefined &&
    table.wrapColumn < table.columns.length
      ? table.wrapColumn
      : undefined;
  const cutsLast = wraps === undefined;

  const header = (key: string) => (
    <tr key={key} {...GRID_ROLES.row}>
      {table.columns.map((column, at) => (
        <th
          key={column}
          {...GRID_ROLES.columnheader}
          scope="col"
          className="tool-detail-grid-head"
          data-last={cutsLast && at === table.columns.length - 1 ? "" : undefined}
          data-wraps={at === wraps ? "" : undefined}
        >
          {column}
        </th>
      ))}
    </tr>
  );
  const row = (rowIndex: number, closesSection: boolean) => {
    const cells = table.rows[rowIndex] ?? [];
    const target = table.rowTargets?.[rowIndex];
    const info = table.rowInfo?.[rowIndex];
    return (
      <tr
        key={positional(rowIndex, "row")}
        {...GRID_ROLES.row}
        data-closes-section={closesSection ? "" : undefined}
      >
        {/* By column, whose names are unique in a table. A permission is read by its
            colour as much as by its word — a column of green with one red in it answers
            at a glance. */}
        {table.columns.map((column, at) => {
          const one = cells[at];
          const text = one?.text ?? "";
          const sectioned = sections.length > 0 && at === 0;
          return (
            <td
              key={column}
              {...GRID_ROLES.cell}
              className="tool-detail-grid-cell"
              data-tone={one === undefined || one.tone === "plain" ? undefined : one.tone}
              data-strong={one?.isStrong === true ? "" : undefined}
              data-last={cutsLast && at === table.columns.length - 1 ? "" : undefined}
              data-wraps={at === wraps ? "" : undefined}
              data-link={at === linkColumn ? "" : undefined}
              data-first-of-sections={sectioned ? "" : undefined}
              title={cutsLast && at === table.columns.length - 1 ? one?.text : undefined}
            >
              {/* A link leads only from its own zone — the link cell's text, under a
                  pointing hand, with what it does under the pointer — and a click
                  anywhere else on the row is a click on text. */}
              {at === linkColumn && goes(target) ? (
                <button
                  type="button"
                  className="tool-detail-link"
                  title={
                    target.kind === "node" ? L("Show this copy") : L("Show this region in the dump")
                  }
                  onClick={() => follow(target)}
                >
                  {text}
                </button>
              ) : sectioned ? (
                breakingAtUnderscores(text)
              ) : (
                text
              )}
              {
                // The row's (i), right after the text of its column: the words behind the
                // row — what a value or an event means in full.
                // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#DetailTableRow.infoColumn
                // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DetailTableView.swift#DetailTableRow.onInfo
                at !== infoColumn || info === undefined ? null : (
                  <HelpRowButton
                    help={info}
                    onHelp={(help, anchor) =>
                      setShownInfo({ help, links: info.links ?? [], anchor, rows: table.rows })
                    }
                  />
                )
              }
            </td>
          );
        })}
      </tr>
    );
  };
  const body = (): ReactNode[] => {
    if (sections.length === 0) {
      return [header("head"), ...table.rows.map((_, index) => row(index, false))];
    }
    const lines: ReactNode[] = [];
    for (const section of sections) {
      const isOpen = openSections.has(section.title);
      lines.push(
        <tr
          key={`section\u0000${section.title}`}
          {...GRID_ROLES.row}
          className="tool-detail-section"
        >
          <td
            {...GRID_ROLES.cell}
            colSpan={table.columns.length}
            className="tool-detail-section-cell"
          >
            {/* The section's line is its switch, all of it but the link. A double click is
                two presses, and the second would fold back what the first opened: only
                the first press of one is the switch. */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: the triangle button is the keyboard's way in */}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: the line is a larger target for the same switch */}
            <div
              className="tool-detail-section-line"
              onClick={(event) => {
                if (event.detail <= 1) toggleSection(section.title);
              }}
            >
              <button
                type="button"
                className="tool-detail-section-switch"
                aria-expanded={isOpen}
                title={L("Show or hide the table")}
                onClick={(event) => {
                  event.stopPropagation();
                  if (event.detail <= 1) toggleSection(section.title);
                }}
              >
                <DisclosureChevron open={isOpen} />
                <span className="tool-detail-section-title">{section.title}</span>
              </button>
              {section.subtitle === undefined ? null : (
                <span className="tool-detail-section-subtitle">{section.subtitle}</span>
              )}
              {section.address === undefined ? null : goes(section.target) ? (
                <button
                  type="button"
                  className="tool-detail-link"
                  title={L("Show this region in the dump")}
                  onClick={(event) => {
                    event.stopPropagation();
                    follow(section.target as DetailTableTarget);
                  }}
                >
                  {section.address}
                </button>
              ) : (
                <span>{section.address}</span>
              )}
              {
                // What the folded rows hold that stands out, in the weight those rows'
                // values are drawn in.
                isOpen || section.note === undefined ? null : (
                  <span className="tool-detail-section-note">{section.note}</span>
                )
              }
            </div>
          </td>
        </tr>
      );
      if (!isOpen) continue;
      // The column names, over this section's rows.
      lines.push(header(`head\u0000${section.title}`));
      for (let index = section.start; index < section.end; index++) {
        lines.push(row(index, index === section.end - 1));
      }
    }
    return lines;
  };
  return (
    <section className="tool-detail-table">
      <h4 className="tool-detail-table-title">
        {folds ? (
          // The whole heading is the switch: the triangle alone is a small target.
          <button
            type="button"
            className="tool-detail-fold"
            aria-expanded={open}
            title={L("Show or hide the table")}
            onClick={toggle}
          >
            <DisclosureChevron open={open} />
            <Glyph symbol={table.symbol} />
            {table.title}
          </button>
        ) : (
          <>
            <Glyph symbol={table.symbol} />
            {table.title}
          </>
        )}
      </h4>
      {
        // The rows of a table that folds are built when it is opened, not before: a
        // descriptor's strap words are some seventy lines nobody has asked for.
        !open ? null : (
          <>
            <table
              {...GRID_ROLES.table}
              className="tool-detail-grid"
              data-sections={sections.length > 0 ? "" : undefined}
              // Every column as wide as its widest cell; the last one gives way, against
              // the list's edge only — or, in a table with a wrapping column, that one
              // does, by wrapping, and grows back to its widest cell as the list widens.
              style={{ gridTemplateColumns: gridColumns(table.columns.length, wraps) }}
            >
              <tbody>{body()}</tbody>
            </table>
            {
              // The line that sums the table up, in the ordinary colour: it says what the
              // rows show, and neither a tone nor a quieter grey of its own.
              table.note === undefined || table.note === "" ? null : (
                <p className="tool-detail-table-note">{table.note}</p>
              )
            }
          </>
        )
      }
      {shownInfo === undefined ? null : (
        <FieldHelpPopover
          help={shownInfo.help}
          links={onFollowLink === undefined ? [] : shownInfo.links}
          anchor={shownInfo.anchor}
          onFollow={(target) => onFollowLink?.(target)}
          onClose={() => setShownInfo(undefined)}
        />
      )}
    </section>
  );
}

/**
 * What a detail table row's (i) opens: the row's name as the title and the words the
 * panel put behind it — for the EC run-time data, what the value means in full. The
 * shape is the help popovers' own, as a setting's in the ME panel.
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.help
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.init
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.show
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.makeContent
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.links
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.onLink
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.footer
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/FieldHelpPopover.swift#FieldHelpPopover.linkClicked
 */
// help: panel.uefi.ec-runtime-data
function FieldHelpPopover({
  help,
  links,
  anchor,
  onFollow,
  onClose,
}: {
  readonly help: FieldHelp;
  /** The places it links to, under the words: a button each. */
  readonly links: readonly DetailTableLink[];
  readonly anchor: HTMLElement;
  readonly onFollow: (target: unknown) => void;
  readonly onClose: () => void;
}) {
  // A link per place, under the words; a click on one closes the popover and follows it.
  const footer =
    links.length === 0 ? undefined : (
      <div className="field-help-links">
        {links.map((link, index) => (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: a link is its place in the list
            key={index}
            type="button"
            className="field-help-link"
            onClick={() => {
              onClose();
              onFollow(link.target);
            }}
          >
            {link.text}
          </button>
        ))}
      </div>
    );
  return (
    <HelpPopover anchor={anchor} label={help.identifier} onClose={onClose}>
      <HelpPopoverLayout title={help.identifier} note={help.note} footer={footer}>
        <HelpPopoverProse text={help.text} />
      </HelpPopoverLayout>
    </HelpPopover>
  );
}

/**
 * The roles a detail table's elements have by themselves, said again: the table is laid out
 * as a grid (`display: grid`, its body and rows `display: contents`, in the stylesheet), and
 * some engines — Safari, older Chromium — then no longer read it as a table. Spread rather
 * than written as attributes, which the linter would take for the redundant roles they are
 * everywhere else.
 */
const GRID_ROLES = {
  table: { role: "table" },
  row: { role: "row" },
  columnheader: { role: "columnheader" },
  cell: { role: "cell" },
} as const;

/**
 * The mark before a value that is a check that passed — upstream's `checkmark`,
 * in the text so it wraps and selects with what it marks, and in the tone's own
 * colour (`currentColor`, which the row's tone sets).
 *
 * The tick and not a filled disc: at a label's size the disc's own tick is a
 * few pixels across, and the mark then reads as a green dot on the row rather
 * than as "this checks out".
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolValueToneStyle.swift#ToolValueTone.attributedValue
 * @upstream-differs an element in the text, where upstream attaches an image to the attributed string,
 * tinted through the one helper the app tints its symbols with
 */
export function DoneMark() {
  return (
    <TintedSymbol
      name="checkmark"
      color="currentColor"
      label={L("Done")}
      className="tool-detail-done"
    />
  );
}

/**
 * The key of something that has no identity but its place: a row rebuilt whole with
 * its table, or a label a node says twice.
 */
const positional = (index: number, what: string): string => `${index}\u0000${what}`;

/**
 * A block's heading, its glyph before it, as a table has over it: for a block that has none.
 */
export function DetailTableHeading({
  title,
  symbol,
}: {
  readonly title: string;
  readonly symbol: DetailSymbol;
}) {
  return (
    <h4 className="tool-detail-table-title">
      <Glyph symbol={symbol} />
      {title}
    </h4>
  );
}

/** Upstream's system symbols, drawn as the same idea in a line glyph. */
function Glyph({ symbol }: { readonly symbol: DetailSymbol }) {
  const paths: Record<DetailSymbol, string> = {
    key: "M10.5 2.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM8.4 7.6 2.5 13.5M4.5 11.5l1.5 1.5M3 13l1 1",
    "lock.shield":
      "M8 1.8 13 3.6v4.2c0 3-2.1 5.2-5 6.4-2.9-1.2-5-3.4-5-6.4V3.6ZM6.2 8h3.6v2.8H6.2ZM6.8 8V6.8a1.2 1.2 0 0 1 2.4 0V8",
    number: "M2.8 2.8h10.4v10.4H2.8ZM7 5.2 6.4 10.8M10 5.2 9.4 10.8M5 6.9h6.2M4.8 9.1h6.2",
    "info.circle": "M8 1.8a6.2 6.2 0 1 0 0 12.4 6.2 6.2 0 0 0 0-12.4ZM8 7.2v4M8 4.8v.02",
    "square.split.2x2": "M2.5 2.5h11v11h-11ZM8 2.5v11M2.5 8h11",
    "clock.arrow.circlepath": "M13.2 8a5.2 5.2 0 1 1-1.6-3.7M13.4 2.4v2.6h-2.6M8 5v3.2l2 1.2",
    "slider.horizontal.3":
      "M2.5 4.5h6M11.5 4.5h2M2.5 8h2M7.5 8h6M2.5 11.5h7M12.5 11.5h1M9.9 3.2v2.6M5.9 6.7v2.6M10.9 10.2v2.6",
    "checkmark.seal":
      "M8 1.6l1.5 1.1 1.9-.1.7 1.8 1.6 1.1-.5 1.8.5 1.8-1.6 1.1-.7 1.8-1.9-.1L8 14.4l-1.5-1.1-1.9.1-.7-1.8-1.6-1.1.5-1.8-.5-1.8 1.6-1.1.7-1.8 1.9.1ZM5.6 8.2l1.8 1.8 3-3.4",
    "list.bullet.rectangle":
      "M2.5 2.5h11v11h-11ZM5 5.8h.8M5 8h.8M5 10.2h.8M7.6 5.8h3.6M7.6 8h3.6M7.6 10.2h3.6",
    "list.number":
      "M6.5 4h7M6.5 8h7M6.5 12h7M2.6 2.8l1-.6v3.4M2.4 6.8c.2-.5.6-.7 1-.7.5 0 .9.3.9.8 0 .7-1.9 1.6-1.9 2.6h2M2.4 10.6h1.8l-.9 1.1c.6 0 1 .3 1 .8s-.4.9-1 .9c-.4 0-.7-.2-.9-.5",
    "text.alignleft": "M2.5 3.5h11M2.5 6.2h7M2.5 8.9h11M2.5 11.6h7",
    "person.text.rectangle":
      "M2.5 3h11v10h-11ZM5.6 6.2a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2ZM4 11c.3-1 1-1.6 1.6-1.6S6.9 10 7.2 11M9 6.4h2.8M9 8.4h2.8M9 10.4h2",
    // The toothed ring and the hub: eight short teeth round a circle.
    gearshape:
      "M8 3.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4ZM8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6 5 5M11 11l1.4 1.4M3.6 12.4 5 11M11 5l1.4-1.4",
    cpu: "M4.5 4.5h7v7h-7ZM6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14",
    "cable.connector": "M5 2.5h6v5H5ZM6.8 2.5V1.2M9.2 2.5V1.2M8 7.5v3.2c0 1.6-1.2 2.8-2.8 2.8H3",
    "square.grid.4x3.fill":
      "M2 3.5h2.6v2.6H2ZM5.2 3.5h2.6v2.6H5.2ZM8.4 3.5H11v2.6H8.4ZM11.6 3.5h2.4v2.6h-2.4ZM2 6.8h2.6v2.6H2ZM5.2 6.8h2.6v2.6H5.2ZM8.4 6.8H11v2.6H8.4ZM11.6 6.8h2.4v2.6h-2.4ZM2 10.1h2.6v2.6H2ZM5.2 10.1h2.6v2.6H5.2ZM8.4 10.1H11v2.6H8.4ZM11.6 10.1h2.4v2.6h-2.4Z",
  };
  return (
    <svg className="tool-detail-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d={paths[symbol]} />
    </svg>
  );
}
