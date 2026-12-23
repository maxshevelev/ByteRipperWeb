import {
  type FileStamp,
  type FragmentState,
  type PaneState,
  type TabState,
  tabAllPanes,
  tabKeptFiles,
  type Workspace,
} from "@/core/workspace/workspace";
import type { PaneId } from "@/state/paneId";

/**
 * What a restore did not open, as it was saved: the tab whole when nothing of it opened, and of a
 * tab that opened, the panes and panels that did not. A panel of a file is not restored at all, so
 * not here.
 *
 * `openedSlots` are the indices of the tab's panes that came back, `openedFragments` those of its
 * panels.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceRestorer.swift#WorkspaceRestorer.unopened
 */
export function unopenedOf(
  tab: TabState,
  openedSlots: ReadonlySet<number>,
  openedFragments: ReadonlySet<number>
): TabState[] {
  const slots = tab.panes.flatMap((pane, index) =>
    pane !== undefined && !openedSlots.has(index) ? [index] : []
  );
  const fragments = tab.fragments.flatMap((fragment, index) =>
    fragment.pane.document.kind === "file" || openedFragments.has(index) ? [] : [index]
  );
  if (slots.length === 0 && fragments.length === 0) return [];
  if (openedSlots.size === 0 && openedFragments.size === 0) return [tab];
  return [
    {
      panes: tab.panes.map((pane, index) => (slots.includes(index) ? pane : undefined)),
      activePane: slots[0] ?? 0,
      surface: { minimapVisible: false },
      fragments: fragments.map((index) => tab.fragments[index] as FragmentState),
      ...(slots.includes(0) && tab.code !== undefined ? { code: tab.code } : {}),
    },
  ];
}

/** A pane a restore put back: where it is, and the session it holds. */
export interface RestoredPane {
  readonly pane: PaneId;
  readonly session: string | undefined;
}

/**
 * What a restore could not open, carried in every workspace written after it
 * (`Workspace.unopened`), so a pane that did not come back does not take anything out of the saved
 * workspace: the next launch tries it again, until the person forgets it.
 *
 * The carried panes get ids of their own, `u1`, `u2`, … — never one an open pane gets — and a
 * carried part whose parent did open names that pane as the snapshot names it; once that pane holds
 * another document, it names nothing, and the next launch opens the part from its own bytes if it
 * has them.
 *
 * @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry
 * @upstream-differs a parent in another window is named by nothing: this window's record cannot
 *   tell whether that window's pane still holds it, where upstream's one restore holds every
 *   window's panes
 */
export class WorkspaceCarry {
  /** @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry.tabs */
  readonly tabs: readonly TabState[];
  /**
   * The open pane a carried part's parent came back as, by the id the part names it by.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry.parents
   */
  private readonly parents = new Map<string, RestoredPane>();

  /**
   * The id a parent that is no longer open is named by: no pane has it.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry.gone
   */
  static readonly gone = "gone";

  /**
   * The handles of the carried files, by keys of the carry's own — `u1`, `u2`, … — which their
   * stamps name, so a snapshot writes them beside the workspace as it writes its open files'.
   *
   * @web-only a page reaches a file again by the handle the browser gave, which upstream's path is
   */
  readonly handles: Readonly<Record<string, FileSystemFileHandle>>;

  /**
   * `unopened` as the restore left it; `restored`, the panes that did open, by the ids the same
   * workspace gave them — which a part names as `ownId` reads its parent's name; `handles`, the
   * handles the restored record kept, by the keys its stamps name.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry.init
   */
  constructor(
    unopened: readonly TabState[],
    restored: ReadonlyMap<string, RestoredPane>,
    ownId: (id: string) => string = (id) => id,
    handles: Readonly<Record<string, FileSystemFileHandle>> = {}
  ) {
    const renamed = new Map<string, string>();
    for (const pane of unopened.flatMap(tabAllPanes)) {
      if (pane.id !== undefined && !renamed.has(pane.id)) {
        renamed.set(pane.id, `u${renamed.size + 1}`);
      }
    }
    const kept: Record<string, FileSystemFileHandle> = {};
    const keyOf = new Map<string, string>();
    const stamp = (file: FileStamp): FileStamp => {
      const handle = file.handle === undefined ? undefined : handles[file.handle];
      if (file.handle === undefined || handle === undefined) {
        const { handle: _none, ...rest } = file;
        return rest;
      }
      let key = keyOf.get(file.handle);
      if (key === undefined) {
        key = `u${keyOf.size + 1}`;
        keyOf.set(file.handle, key);
        kept[key] = handle;
      }
      return { ...file, handle: key };
    };
    const carried = (pane: PaneState): PaneState => {
      const id = pane.id === undefined ? undefined : renamed.get(pane.id);
      const { document } = pane;
      const own = document.kind === "part" ? renamed.get(document.part.parent) : undefined;
      const segments =
        pane.segments === undefined
          ? undefined
          : {
              ...pane.segments,
              pieces: pane.segments.pieces.map((piece) =>
                piece.link === undefined
                  ? piece
                  : { ...piece, link: { ...piece.link, file: stamp(piece.link.file) } }
              ),
            };
      return {
        ...pane,
        id,
        ...(segments === undefined ? {} : { segments }),
        ...(document.kind === "part" && own !== undefined
          ? { document: { kind: "part", part: { ...document.part, parent: own } } }
          : {}),
        ...(document.kind === "file"
          ? { document: { kind: "file", file: stamp(document.file) } }
          : {}),
      };
    };
    this.tabs = unopened.map((tab) => ({
      ...tab,
      panes: tab.panes.map((pane) => (pane === undefined ? undefined : carried(pane))),
      fragments: tab.fragments.map((fragment) => ({ ...fragment, pane: carried(fragment.pane) })),
    }));
    this.handles = kept;
    for (const pane of this.tabs.flatMap(tabAllPanes)) {
      if (pane.document.kind !== "part") continue;
      const parent = pane.document.part.parent;
      if (isCarriedId(parent)) continue;
      const found = restored.get(ownId(parent));
      if (found !== undefined) this.parents.set(parent, found);
    }
  }

  /** @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry.isEmpty */
  get isEmpty(): boolean {
    return this.tabs.length === 0;
  }

  /**
   * The carried tabs as one snapshot writes them: a part whose parent did open names it as the
   * snapshot does — by the pane that holds its session now, wherever it has moved (`paneOf`) — and
   * names nothing once no pane of the window holds it.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry.states
   */
  states(paneOf: (session: string) => PaneId | undefined): TabState[] {
    const named = (pane: PaneState): PaneState => {
      const { document } = pane;
      if (
        document.kind !== "part" ||
        isCarriedId(document.part.parent) ||
        document.part.parent === WorkspaceCarry.gone
      ) {
        return pane;
      }
      const session = this.parents.get(document.part.parent)?.session;
      const now = session === undefined ? undefined : paneOf(session);
      return {
        ...pane,
        document: {
          kind: "part",
          part: { ...document.part, parent: now ?? WorkspaceCarry.gone },
        },
      };
    };
    return this.tabs.map((tab) => ({
      ...tab,
      panes: tab.panes.map((pane) => (pane === undefined ? undefined : named(pane))),
      fragments: tab.fragments.map((fragment) => ({ ...fragment, pane: named(fragment.pane) })),
    }));
  }

  /**
   * The kept files the carried documents are read from: no snapshot may remove them while they are
   * carried.
   *
   * @upstream ByteRipperApp/Workspace/WorkspaceCarry.swift#WorkspaceCarry.keptFiles
   */
  get keptFiles(): Set<string> {
    return new Set(this.tabs.flatMap(tabKeptFiles));
  }
}

/** An id the carry gave: `u` and a number, which no open pane is named by. */
const isCarriedId = (id: string): boolean => /^u\d+$/.test(id);

/**
 * The tab with what an earlier restore carried put back into it, for the restore to try again: a
 * carried pane in its slot when that slot is free, a carried panel after the tab's own. A pane whose
 * slot holds something else now is left as it was carried, and carried on.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.rebuild
 * @upstream-differs into the tab the record is, where upstream opens what it carried in a window of
 *   its own: each tab here restores its own record and keeps its own documents' content, so what it
 *   could not open is tried again in it
 */
export function withUnopened(workspace: Workspace): {
  readonly workspace: Workspace;
  readonly left: readonly TabState[];
} {
  const carried = workspace.unopened ?? [];
  if (carried.length === 0) return { workspace, left: [] };
  const panes = [...workspace.tab.panes];
  const fragments = [...workspace.tab.fragments];
  let code = workspace.tab.code;
  const left: TabState[] = [];
  for (const tab of carried) {
    const stays = tab.panes.map((pane, index) => {
      if (pane === undefined) return undefined;
      if (panes[index] !== undefined) return pane;
      panes[index] = pane;
      if (index === 0 && code === undefined && tab.code !== undefined) code = tab.code;
      return undefined;
    });
    fragments.push(...tab.fragments);
    if (stays.some((pane) => pane !== undefined)) {
      const first = stays.findIndex((pane) => pane !== undefined);
      left.push({
        panes: stays,
        activePane: first,
        surface: { minimapVisible: false },
        fragments: [],
        ...(first === 0 && tab.code !== undefined ? { code: tab.code } : {}),
      });
    }
  }
  const { unopened: _carried, ...rest } = workspace;
  return {
    workspace: {
      ...rest,
      tab: { ...workspace.tab, panes, fragments, ...(code === undefined ? {} : { code }) },
    },
    left,
  };
}
