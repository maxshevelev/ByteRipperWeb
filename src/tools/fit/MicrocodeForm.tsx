import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { analytics } from "@/core/analytics/analytics";
import { L, localized } from "@/core/localization/localization";
import { processorTablesStore } from "@/state/processorTablesStore";
import { useStore } from "@/state/useStore";
import {
  catalogueProcessorGroup,
  FitProcessorsPopover,
  ProcessorsInfoMark,
} from "@/tools/fit/FitProcessorsPopover";
import { FIT_TOOL_ID } from "@/tools/fit/fitText";
import { type MicrocodeCatalogueEntry, platformText } from "@/tools/fit/microcodeCatalogue";
import {
  actionTitle,
  countText,
  formTitle,
  type MicrocodeFormMode,
  MicrocodeSearchCount,
  narrowingCpuids,
  narrowingTitle,
  releaseText,
  searchIsHidden,
  shownEntries,
  sizeText,
} from "@/tools/fit/microcodeFormModel";
import { extendedCpuids } from "@/tools/fit/microcodeSignatures";
import type { FITProcessorGroup } from "@/tools/fit/processorNames";
import { Dialog } from "@/ui/dialogs/Dialog";

/**
 * The sheet for adding or replacing a microcode: the catalogue from
 * `github.com/platomav/CPUMicrocodes`, narrowed down. Ported from upstream's
 * `FITAddMicrocodeViewController`.
 *
 * It decides nothing about the image — the placement, the change and every
 * refusal are the panel's. What it owns is the narrowing, and even that is
 * `microcodeFormModel.ts`, tested without a window.
 */

/** A line at the bottom: what is happening, or what went wrong. */
export interface MicrocodeFormStatus {
  readonly text: string;
  readonly busy: boolean;
  /** Red, because the sheet is where the user is looking. */
  readonly problem: boolean;
}

/** Upstream's columns, their widths laid out for 11-point text and scaled to 13 pixels. */
const COLUMNS = localized(
  () =>
    [
      // Room for the CPUID and the `ⓘ` after it.
      { title: L("CPUID"), width: 109 },
      // The other CPUIDs the file's update serves — its extended signature
      // table — which the search finds it by too.
      // help: panel.fit
      { title: L("Extended CPUIDs"), width: 177 },
      { title: L("Plat", { context: "column" }), width: 54 },
      { title: L("Revision"), width: 87 },
      { title: L("Date"), width: 106 },
      { title: L("Release"), width: 87 },
      { title: L("Size"), width: 83 },
    ] as const
);

const ROW_HEIGHT = 20;
const HEADER_HEIGHT = 21;
/** Rows kept either side of the viewport: the Intel list is thousands long. */
const OVERSCAN = 10;

/**
 * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController
 * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.loadView
 */
export function MicrocodeForm({
  mode,
  entries,
  status,
  onPick,
  onChooseFile,
  onCancel,
}: {
  readonly mode: MicrocodeFormMode;
  readonly entries: readonly MicrocodeCatalogueEntry[];
  /** What the panel has to say — a fetch, a failure — or nothing, and the count shows. */
  readonly status: MicrocodeFormStatus | undefined;
  readonly onPick: (entry: MicrocodeCatalogueEntry) => void;
  readonly onChooseFile: () => void;
  readonly onCancel: () => void;
}) {
  const [search, setSearch] = useState("");
  // Off to begin with: narrowing before the user has looked would hide most of
  // what there is.
  const [narrowed, setNarrowed] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | undefined>(undefined);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  /**
   * The processors' popover a CPUID's `ⓘ` opened — one at a time.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.processorsPopover
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.showProcessors
   */
  // help: fit.processors
  const [processors, setProcessors] = useState<
    { readonly group: FITProcessorGroup; readonly anchor: HTMLElement } | undefined
  >(undefined);
  const closeProcessors = useCallback(() => setProcessors(undefined), []);
  const observerRef = useRef<ResizeObserver | null>(null);
  /**
   * The processor tables: the Extended CPUIDs and the `ⓘ`s are theirs, and the
   * search reads them too — so newer ones narrow the list again.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.tablesChanged
   */
  const tables = useStore(processorTablesStore);

  const shown = useMemo(
    () => shownEntries(entries, mode, search, narrowed, tables),
    [entries, mode, search, narrowed, tables]
  );
  const selected = shown.find((one) => one.path === selectedPath);
  const busy = status?.busy === true;
  const line = status ?? { text: countText(shown.length, entries), busy: false, problem: false };

  // The search as the usage statistics count it, read when the typing settles: the text the
  // list is filtered by and the rows it found (`MicrocodeSearchCount`).
  const searchState = useRef({ search, shown, tables });
  searchState.current = { search: searchIsHidden(mode, narrowed) ? "" : search, shown, tables };
  const [searchCount] = useState(() => new MicrocodeSearchCount(() => searchState.current));
  useEffect(() => () => searchCount.cancel(), [searchCount]);

  // A narrowing that drops the selected row drops the selection with it, and
  // the button stands down, as upstream's does.
  useEffect(() => {
    if (selectedPath !== undefined && !shown.some((one) => one.path === selectedPath)) {
      setSelectedPath(undefined);
    }
  }, [shown, selectedPath]);

  /** The list's height, watched from the element itself once it exists. */
  const listCallbackRef = useCallback((element: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    listRef.current = element;
    if (element === null) return;
    const observer = new ResizeObserver(([one]) => {
      if (one !== undefined) setHeight(one.contentRect.height);
    });
    observer.observe(element);
    observerRef.current = observer;
  }, []);

  /**
   * The form confirmed with `entry` — its button, Return, or a double click: a search still
   * settling is counted first, then the confirm, by the form's mode.
   *
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.addClicked
   */
  const confirm = useCallback(
    (entry: MicrocodeCatalogueEntry) => {
      searchCount.flush();
      analytics.recordTool(FIT_TOOL_ID, mode.kind === "replace" ? "form_replace" : "form_add");
      onPick(entry);
    },
    [searchCount, mode.kind, onPick]
  );

  const pick = useCallback(() => {
    if (selected !== undefined && !busy) confirm(selected);
  }, [selected, busy, confirm]);

  /**
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.selectedEntry
   * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.tableViewSelectionDidChange
   */
  const selectAt = useCallback(
    (index: number) => {
      const one = shown[Math.max(0, Math.min(shown.length - 1, index))];
      if (one === undefined) return;
      setSelectedPath(one.path);
      const element = listRef.current;
      if (element === null) return;
      const at = shown.indexOf(one) * ROW_HEIGHT;
      if (at < element.scrollTop) element.scrollTop = at;
      else if (HEADER_HEIGHT + at + ROW_HEIGHT > element.scrollTop + element.clientHeight) {
        element.scrollTop = HEADER_HEIGHT + at + ROW_HEIGHT - element.clientHeight;
      }
    },
    [shown]
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const index = selected === undefined ? -1 : shown.indexOf(selected);
      if (event.key === "ArrowDown") selectAt(index + 1);
      else if (event.key === "ArrowUp") selectAt(index < 0 ? 0 : index - 1);
      else if (event.key === "Enter") pick();
      else return;
      event.preventDefault();
    },
    [selected, shown, selectAt, pick]
  );

  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(shown.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);

  return (
    <Dialog open title={formTitle(mode)} onClose={onCancel} className="microcode-dialog">
      <div className="dialog-body microcode-form">
        <p className="dialog-help">
          {L("From github.com/platomav/CPUMicrocodes — a FIT only ever names Intel microcode.")}
        </p>

        <div className="microcode-filters">
          <label className="dialog-check">
            <input
              type="checkbox"
              checked={narrowed}
              disabled={narrowingCpuids(mode).size === 0}
              // @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.onlyInImageChanged
              onChange={(event) => {
                analytics.recordTool(
                  FIT_TOOL_ID,
                  "form_only_in_image",
                  undefined,
                  event.target.checked
                );
                setNarrowed(event.target.checked);
              }}
            />
            {narrowingTitle(mode)}
          </label>
          {searchIsHidden(mode, narrowed) ? null : (
            <input
              type="search"
              className="microcode-search"
              placeholder={L("CPUID, model or S-SPEC")}
              aria-label={L("CPUID, model or S-SPEC")}
              value={search}
              // The list is searched by what a bench writes down: the CPUID, or
              // the processor — part of its model name, or its S-SPEC
              // (`filterCatalogue`).
              onChange={(event) => {
                setSearch(event.target.value);
                searchCount.changed(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  listRef.current?.focus();
                  selectAt(0);
                }
              }}
            />
          )}
        </div>

        {/* biome-ignore lint/a11y/useSemanticElements: the grid role sits on the scroller that takes the keyboard; a <table> may not carry it */}
        <div
          className="microcode-list"
          ref={listCallbackRef}
          role="grid"
          aria-label={L("Intel microcodes")}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        >
          <table className="microcode-table">
            <colgroup>
              {COLUMNS().map((column) => (
                <col key={column.title} style={{ width: column.width }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {COLUMNS().map((column) => (
                  <th key={column.title} scope="col" className="microcode-head">
                    {column.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {first > 0 ? <tr style={{ height: first * ROW_HEIGHT }} /> : null}
              {shown.slice(first, last).map((one, offset) => (
                <tr
                  key={one.path}
                  className="microcode-row"
                  aria-selected={one.path === selectedPath}
                  data-selected={one.path === selectedPath ? "" : undefined}
                  data-alt={(first + offset) % 2 === 1 ? "" : undefined}
                  data-prerelease={one.isProduction ? undefined : ""}
                  title={one.path}
                  onClick={() => setSelectedPath(one.path)}
                  onDoubleClick={() => {
                    setSelectedPath(one.path);
                    if (!busy) confirm(one);
                  }}
                >
                  <td>
                    <CatalogueCpuid
                      entry={one}
                      onInfo={(group, anchor) => {
                        analytics.recordTool(FIT_TOOL_ID, "cpuid_info", "form");
                        setProcessors({ group, anchor });
                      }}
                    />
                  </td>
                  <ExtendedCpuids entry={one} />
                  <td>{platformText(one)}</td>
                  <td>{one.revisionText}</td>
                  <td>{one.date}</td>
                  <td className="microcode-release">{releaseText(one)}</td>
                  <td>{sizeText(one)}</td>
                </tr>
              ))}
              {last < shown.length ? (
                <tr style={{ height: (shown.length - last) * ROW_HEIGHT }} />
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="microcode-buttons">
          {line.busy ? <span className="microcode-spinner" role="presentation" /> : null}
          <span className="microcode-status" data-problem={line.problem ? "" : undefined}>
            {line.text}
          </span>
          <button
            type="button"
            className="toolbar-button"
            // @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITAddMicrocodeViewController.chooseFileClicked
            onClick={() => {
              analytics.recordTool(FIT_TOOL_ID, "form_choose_file");
              onChooseFile();
            }}
            disabled={busy}
            title={L("Add a microcode you already have, without the network")}
          >
            {L("Choose File…")}
          </button>
          <button type="button" className="toolbar-button" onClick={onCancel}>
            {L("Cancel")}
          </button>
          <button
            type="button"
            className="toolbar-button is-primary"
            onClick={pick}
            disabled={selected === undefined || busy}
          >
            {actionTitle(mode, selected)}
          </button>
        </div>
      </div>
      {/* Inside the form: a modal dialog leaves everything outside it inert. */}
      {processors === undefined ? null : (
        <FitProcessorsPopover
          group={processors.group}
          anchor={processors.anchor}
          onClose={closeProcessors}
        />
      )}
    </Dialog>
  );
}

/**
 * The Extended CPUIDs column's cell: the other CPUIDs the file's update serves,
 * cut short where the column is, and whole in its tooltip — what upstream's
 * `tableView(_:viewFor:row:)` puts in the column's cell.
 */
function ExtendedCpuids({ entry }: { readonly entry: MicrocodeCatalogueEntry }) {
  const extended = extendedCpuids(entry).join(", ");
  return <td title={extended.length === 0 ? undefined : extended}>{extended}</td>;
}

/**
 * The CPUID column's cell: the CPUID, and right after it the `ⓘ` that opens the
 * processors behind it — only where the table of brand names knows any, and
 * never for another vendor's.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITCatalogueCPUIDCell
 * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITCatalogueCPUIDCell.show
 * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITCatalogueCPUIDCell.group
 * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITCatalogueCPUIDCell.infoButton
 * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITCatalogueCPUIDCell.infoColor
 * @upstream Modules/FITTool/Sources/FITToolUI/FITAddMicrocodeViewController.swift#FITCatalogueCPUIDCell.backgroundStyle
 * @upstream-differs the colour on a selected row is the stylesheet's: the selected row's rule
 * gives every button and glyph in it the selection's text colour
 */
function CatalogueCpuid({
  entry,
  onInfo,
}: {
  readonly entry: MicrocodeCatalogueEntry;
  readonly onInfo: (group: FITProcessorGroup, anchor: HTMLElement) => void;
}) {
  const group = catalogueProcessorGroup(entry.cpuid, entry.vendor);
  return (
    <span className="microcode-cpuid">
      {entry.cpuidText}
      {group === undefined ? null : (
        <ProcessorsInfoMark onOpen={(anchor) => onInfo(group, anchor)} />
      )}
    </span>
  );
}
