import type { Bookmark } from "@/core/bookmarks/bookmarkStore";
import type { PartCodec } from "@/core/parts/partCodec";
import type { SessionId } from "@/core/session/sessionProtocol";
import type { CodeScreenState, PaneState } from "@/core/workspace/workspace";
import { desktopWindowFocus, windowLaunch } from "@/platform/desktop/desktopWindows";
import type { OpenedFile } from "@/platform/files/openedFile";
import { adoptBookmarks, bookmarksIn, bookmarksStore, seedBookmarks } from "@/state/bookmarksStore";
import {
  codeComingBack,
  codeScreenAsItStands,
  codeScreenDependencies,
  codeScreenRecord,
  type PanelCode,
} from "@/state/codeScreen";
import { type CarriedOrigin, DocumentOrigin } from "@/state/documentOrigin";
import {
  beginPaneDrag,
  beginPartDrag,
  beginRemotePaneDrag,
  endDrag,
  paneDragStore,
} from "@/state/paneDragStore";
import { isSlot, PANE_IDS, type PaneId, type PartId, type SlotId } from "@/state/paneId";
import { adoptSources, type CarriedSources, carriedSources } from "@/state/segmentSources";
import { releaseSession, sessionsShared, showSession } from "@/state/sessions/pageSessions";
import { activate, sessionOn, toolController } from "@/state/toolController";
import { startParentLinks } from "@/state/workspace/parentLinks";
import { codecOf, type PartCodecState, partCodecState } from "@/state/workspace/partCodecState";
import { paneRecord } from "@/state/workspace/workspaceRecorder";
import { adoptMovedSession, reportRestoreIssues } from "@/state/workspace/workspaceRestorer";
import {
  closePane,
  closePart,
  copyName,
  isCatalogueCode,
  openKeptUntitledInPane,
  type PaneState as PaneSlot,
  paneShowing,
  paneState,
  setActivePane,
  setPaneCode,
  surfaceOf,
  swapPanes,
  WORKSPACE_SURFACE,
  workspaceStore,
} from "@/state/workspaceStore";
import type { DependencyOutline } from "@/tools/dependencyOutline";

/**
 * A pane carried from one window of the desktop shell to another (`Design/DESKTOP_WINDOWS.md`,
 * D5): dropped on another window's pane, or torn off into a new window.
 *
 * Upstream moves the pane's object. Here the document is the session host's, which every window
 * reaches (`Design/FILE_SESSIONS.md`, S8), so a pane crosses as the name of its session and the
 * pane's own record around it — its file, where the reader was — over a `BroadcastChannel`, and
 * the window it left lets the pane go once the other shows it; the session stays.
 *
 * The drag itself is announced on the same channel: a browser hides a drag's data from every
 * window until the drop, so the window the pointer reaches learns from the one it left what is in
 * flight, and its bands can say what they would do with it.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.tearOff
 * @upstream-differs the pane crosses as its session's name and its record; the window it reaches
 * shows the session itself
 */

/** A pane in flight from another window, as that window announced it. */
export interface RemotePane {
  /** The window it is in. */
  readonly from: string;
  /** One of its two panes, or one of its fragment panels (D6). */
  readonly slot: PaneId;
  readonly name: string;
  readonly size: number;
}

/** What a window hands over of one of its panes. */
export type TakenPane =
  /**
   * The pane itself, let go there: its session, which every window reaches in the session host
   * (`Design/FILE_SESSIONS.md`, S8) — the document, its changes, its history and its cuts are not
   * carried, only named — and the pane's own record around it.
   */
  | {
      readonly kind: "pane";
      readonly session: SessionId;
      /** Where the reader was in it; nothing for a fragment panel, whose place is its parent's. */
      readonly pane?: PaneState | undefined;
      readonly name: string;
      readonly file: OpenedFile;
      readonly untitled: boolean;
      /** An image a join made, not saved since (`PaneState.joined`); nothing from an older build. */
      readonly joined?: true | undefined;
      readonly writable: boolean;
      /** Its bytes are not to be changed (`PaneState.readOnly`). */
      readonly readOnly?: true | undefined;
      /** Whether its file holds what it was last saved as — nothing does for a joined image. */
      readonly saved: boolean;
      /** The files its pieces' links name, under the ids the session's partition knows them by. */
      readonly sources: CarriedSources;
      readonly marks: readonly Bookmark[];
      /**
       * The code screen it is — a Code panel, or a pane that was one — as a workspace writes it:
       * it arrives as Code, not as a plain dump.
       *
       * @upstream ByteRipperApp/Fragments/PanelContent.swift#PanelContent.screen
       */
      readonly code?: CodeScreenState | undefined;
      /**
       * The module's dependency expression the code screen shows, which no workspace writes: it
       * goes with the code, as upstream's screen carries it.
       *
       * @upstream ByteRipperApp/Fragments/PanelContent.swift#CodeScreen.dependencies
       */
      readonly dependencies?: DependencyOutline | undefined;
      /**
       * A module of the analysis server's catalogue with no dump behind it, which the tab it goes
       * on in is not kept for.
       *
       * @upstream ByteRipperApp/Fragments/PanelContent.swift#PanelContent.fromCatalogue
       */
      readonly fromCatalogue?: true | undefined;
      /**
       * The tool-module that was reading it, for a tab made for it to open again: the session
       * itself does not travel, and the tool reads afresh there.
       *
       * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.tearOff
       */
      readonly tool?: string | undefined;
      /** A part's way home, which goes where the part goes. */
      readonly origin?:
        | {
            readonly link: CarriedOrigin;
            /** Its codec in words; nothing for one only this window can make again. */
            readonly codec: PartCodecState | undefined;
          }
        | undefined;
    }
  /** A copy of its content, the pane left as it was. */
  | {
      readonly kind: "copy";
      readonly content: Blob;
      readonly name: string;
      readonly marks: readonly Bookmark[];
      /** The code screen goes with a copy too, and its dependency expression with it. */
      readonly code?: CodeScreenState | undefined;
      readonly dependencies?: DependencyOutline | undefined;
      /** A copy is from the catalogue too. */
      readonly fromCatalogue?: true | undefined;
    }
  /** Kept: it is gone, or the window holding it did not answer. */
  | {
      readonly kind: "refused";
      readonly reason: "gone" | "unanswered";
    };

/**
 * Where a new window opened for a file goes once it is open: an annotation's place, or a range an
 * agent's `show` asked for — selected where it is not empty.
 */
export type HandedPlace =
  | { readonly kind: "annotation"; readonly id: string }
  | { readonly kind: "range"; readonly start: number; readonly end: number };

/** What a new window is handed by the window it was torn off from. */
export type Handover =
  | { readonly kind: "pane"; readonly from: string; readonly slot: PaneId; readonly copy: boolean }
  | {
      readonly kind: "files";
      readonly from: string;
      readonly ask: string;
      /** The place the files were opened to show, gone to once they are open. */
      readonly place?: HandedPlace | undefined;
    }
  /**
   * Files the system handed the app, by their paths: the shell's window opened for them.
   *
   * @web-only a page is handed no files by the system, and a window torn off carries files
   *   collected from the window it left
   */
  | {
      readonly kind: "paths";
      readonly from: string;
      readonly paths: readonly string[];
      /**
       * Dropped on a tab that holds no dump (`AppTabDropZone`): the tab made of them goes again
       * when it ends with nothing in it, even as the only dump tab, and the tab they fell on comes
       * back. The system's own paths go only beside another dump tab.
       */
      readonly dropped?: true | undefined;
    };

type Message =
  | { readonly kind: "drag"; readonly pane: RemotePane }
  | { readonly kind: "drag-end"; readonly from: string }
  | {
      readonly kind: "take";
      readonly ask: string;
      readonly holder: string;
      readonly slot: PaneId;
      readonly copy: boolean;
    }
  | { readonly kind: "taken"; readonly ask: string; readonly taken: TakenPane }
  /** A window made for `slot` of `holder` is on its way to ask for it. */
  | { readonly kind: "expected"; readonly holder: string; readonly slot: PaneId }
  /** What `ask` was answered with is shown where it was asked: it may go here. */
  | { readonly kind: "arrived"; readonly ask: string; readonly holder: string }
  /** It went on elsewhere meanwhile: the window that asked so late lets it go again. */
  | { readonly kind: "withdrawn"; readonly ask: string }
  | { readonly kind: "collect"; readonly ask: string; readonly holder: string }
  | {
      readonly kind: "collected";
      readonly ask: string;
      readonly files: readonly OpenedFile[];
      readonly marks: readonly Bookmark[];
    };

/** The part of a `BroadcastChannel` this uses. */
export interface PaneChannel {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  close(): void;
}

/** What a window answers for: its own panes. */
export interface PaneHolder {
  /** What another window is handed of `pane`, which stays here until it is let go. */
  offer(pane: PaneId, copy: boolean): Promise<PaneOffer>;
  /** The marks a pane or files carried to a new window bring with them. */
  marks(): readonly Bookmark[];
}

/**
 * A pane offered to another window. It stays where it is until that window shows it: a window that
 * goes, or hangs, before it does leaves the pane where it was.
 *
 * @web-only upstream's pane is one object, in one tab or the other
 */
export interface PaneOffer {
  readonly taken: TakenPane;
  /** Lets the pane go. False when it has gone on somewhere else since, and is not this one's. */
  letGo(): boolean;
}

/** How long a window waits for another to hand a pane over. */
const TAKE_TIMEOUT_MS = 15_000;

const token = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * One window's end of the conversation: it announces its own drags, hears the others', hands its
 * panes over when asked, and asks for theirs.
 */
export function paneTransferPeer(channel: PaneChannel, holder: PaneHolder) {
  const me = token();
  let remote: RemotePane | undefined;
  const offered = new Map<string, readonly OpenedFile[]>();
  // The panes of this window on their way to another: by the ask they were answered to, and by
  // name while the window they go to has not asked yet.
  const given = new Map<string, { readonly slot: PaneId; readonly offer: PaneOffer }>();
  // The ask a pane is being offered to: the latest, while its content is still being read.
  const asked = new Map<PaneId, string>();
  const flights = new Map<string, ReturnType<typeof setTimeout>>();
  const waiting = new Set<() => void>();
  /** The panes moving out of this window, each with its flight: the window made for it, its ask. */
  const moving = new Map<PaneId, string>();
  /** The asks behind what this window was handed. */
  const handed = new WeakMap<TakenPane, { readonly ask: string; readonly holder: string }>();

  const landed = (flight: string) => {
    clearTimeout(flights.get(flight));
    if (!flights.delete(flight) || flights.size > 0) return;
    for (const wake of [...waiting]) wake();
  };
  const takeOff = (flight: string) => {
    clearTimeout(flights.get(flight));
    flights.set(
      flight,
      setTimeout(() => landed(flight), TAKE_TIMEOUT_MS)
    );
  };
  const give = async (ask: string, slot: PaneId, copy: boolean): Promise<TakenPane> => {
    takeOff(ask);
    landed(slot);
    // Asked for again: the window that asked first has not shown it, and is not to have it.
    if (!copy) {
      moving.set(slot, ask);
      asked.set(slot, ask);
      for (const [other, one] of given) if (one.slot === slot) given.delete(other);
    }
    const offer = await holder.offer(slot, copy);
    if (!copy) {
      // Asked for again while it was read: the later ask is the one that has it.
      if (asked.get(slot) !== ask) {
        landed(ask);
        return { kind: "refused", reason: "gone" };
      }
      asked.delete(slot);
    }
    if (offer.taken.kind === "refused") landed(ask);
    else given.set(ask, { slot, offer });
    return offer.taken;
  };
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };

  const listener = (event: { data: unknown }) => {
    const message = event.data as Message;
    switch (message.kind) {
      case "drag":
        remote = message.pane;
        changed();
        return;
      case "drag-end":
        if (remote?.from === message.from) {
          remote = undefined;
          changed();
        }
        return;
      case "take":
        if (message.holder !== me) return;
        void give(message.ask, message.slot, message.copy)
          .catch((): TakenPane => {
            landed(message.ask);
            return { kind: "refused", reason: "gone" };
          })
          .then((taken) => channel.postMessage({ kind: "taken", ask: message.ask, taken }));
        return;
      case "expected":
        if (message.holder === me) takeOff(message.slot);
        return;
      case "arrived": {
        if (message.holder !== me) return;
        const gone = given.get(message.ask)?.offer.letGo() === true;
        given.delete(message.ask);
        if (!gone) channel.postMessage({ kind: "withdrawn", ask: message.ask });
        landed(message.ask);
        return;
      }
      case "collect": {
        if (message.holder !== me) return;
        const files = offered.get(message.ask) ?? [];
        offered.delete(message.ask);
        channel.postMessage({
          kind: "collected",
          ask: message.ask,
          files,
          marks: holder.marks(),
        });
        return;
      }
      default:
        return;
    }
  };
  channel.addEventListener("message", listener);

  function answer<K extends Message["kind"]>(
    kind: K,
    ask: string
  ): Promise<Extract<Message, { kind: K }> | undefined> {
    return new Promise((resolve) => {
      const done = (value: Extract<Message, { kind: K }> | undefined) => {
        clearTimeout(timer);
        channel.removeEventListener("message", on);
        resolve(value);
      };
      const on = (event: { data: unknown }) => {
        const message = event.data as Message;
        if (message.kind === kind && "ask" in message && message.ask === ask) {
          done(message as Extract<Message, { kind: K }>);
        }
      };
      const timer = setTimeout(() => done(undefined), TAKE_TIMEOUT_MS);
      channel.addEventListener("message", on);
    });
  }

  return {
    me,
    /** The pane another window has in flight, if one has announced one. */
    remote: () => remote,
    /** Hears a drag elsewhere begin or end. Answers the means to stop. */
    onRemoteChange(callback: () => void): () => void {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    /** A pane of this window picked up: the others are told what is in flight. */
    announce(pane: Omit<RemotePane, "from">): void {
      channel.postMessage({ kind: "drag", pane: { ...pane, from: me } });
    },
    announceEnd(): void {
      channel.postMessage({ kind: "drag-end", from: me });
    },
    /** Asks `from` for its pane in `slot`: the pane itself, or with `copy` a copy of its content. */
    async take(from: string, slot: PaneId, copy: boolean): Promise<TakenPane> {
      const ask = token();
      const reply = answer("taken", ask);
      channel.postMessage({ kind: "take", ask, holder: from, slot, copy });
      takeOff(ask);
      const taken = (await reply)?.taken ?? {
        kind: "refused" as const,
        reason: "unanswered" as const,
      };
      if (taken.kind === "refused") {
        landed(ask);
        return taken;
      }
      handed.set(taken, { ask, holder: from });
      return taken;
    },
    /**
     * `taken` is shown here: the window it was in lets it go — or says it went on elsewhere while
     * this one was away, and `withdrawn` takes it off the screen again.
     */
    arrived(taken: TakenPane, withdrawn: () => void): void {
      const of = handed.get(taken);
      if (of === undefined) return;
      void answer("withdrawn", of.ask).then((said) => {
        if (said !== undefined) withdrawn();
      });
      channel.postMessage({ kind: "arrived", ...of });
      landed(of.ask);
    },
    /**
     * A window is to be made for `slot` of `from`, which is not to go before it was asked for it.
     * False, and no window to be made, for a pane of this one that is moving to a window already:
     * a second click on Open in New Tab finds it still there.
     *
     * @upstream-differs upstream's panel has left its dock by the time a second click comes
     */
    expect(from: string, slot: PaneId, copy = false): boolean {
      if (from !== me) {
        channel.postMessage({ kind: "expected", holder: from, slot });
        return true;
      }
      if (!copy) {
        const flight = moving.get(slot);
        if (flight !== undefined && flights.has(flight)) return false;
        moving.set(slot, slot);
      }
      takeOff(slot);
      return true;
    },
    /** Waits until no pane is on its way from this window or into it, or `limit` has passed. */
    async settled(limit: number): Promise<void> {
      if (flights.size === 0) return;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          waiting.delete(done);
          resolve();
        };
        const timer = setTimeout(done, limit);
        waiting.add(done);
      });
    },
    /** Files dropped on the New Window strip, kept for the new window to collect. */
    offerFiles(files: readonly OpenedFile[]): string {
      const ask = token();
      offered.set(ask, files);
      return ask;
    },
    /** Files offered for a window that never came — a tab the browser would not open. */
    withdrawFiles(ask: string): void {
      offered.delete(ask);
    },
    async collect(from: string, ask: string) {
      const reply = answer("collected", ask);
      channel.postMessage({ kind: "collect", ask, holder: from });
      return (await reply) ?? { files: [] as readonly OpenedFile[], marks: [] as Bookmark[] };
    },
    close(): void {
      for (const timer of flights.values()) clearTimeout(timer);
      flights.clear();
      for (const wake of [...waiting]) wake();
      channel.removeEventListener("message", listener);
      channel.close();
    },
  };
}

/** The content of a pane, as another window can read it once this one has let it go. */
async function contentOf(pane: PaneSlot): Promise<Blob> {
  // A file read as it is on disk is the file itself; anything else is read out whole, since a
  // snapshot in this page's private storage is swept with this page.
  if (!pane.untitled && !pane.document.isDirty && pane.file.source instanceof Blob) {
    return pane.file.source;
  }
  const bytes = await pane.document.storage.read(0, pane.document.size);
  return new Blob([bytes.slice()]);
}

/** This window's own panes, as the other windows — or a drop in this one — ask for them. */
export const thisWindow: PaneHolder & {
  take(pane: PaneId, copy: boolean): Promise<TakenPane>;
} = {
  /**
   * A pane or a panel as another window takes it up, or a copy of it: its content, its marks, and
   * its screen as the reader left it, read from the pane drawing it (`codeScreenRecord`).
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.releasePane
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.copyPane
   * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.release
   * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.content
   * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.releasePanel
   * @upstream-differs a screen is its pane's (`PaneState.code`) and goes with whichever pane
   *   holds it, where upstream's tab holds its one screen beside the first pane
   */
  async offer(slot, copy) {
    const refused: PaneOffer = {
      taken: { kind: "refused", reason: "gone" },
      letGo: () => true,
    };
    const pane = paneState(slot);
    if (pane === undefined) return refused;
    // A panel's too, at the part's own offsets: what it showed is what its new home shows.
    const marks = bookmarksIn(bookmarksStore.getSnapshot(), slot);
    const catalogue = isSlot(slot)
      ? isCatalogueCode(workspaceStore.getSnapshot())
      : pane.fromCatalogue === true;
    if (copy) {
      // Its screen goes with a copy too: a Code panel copied is still a Code panel.
      // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.adoptCopy
      const code = codeScreenRecord(pane.code);
      const dependencies = carriedDependencies(pane.code);
      return {
        taken: {
          kind: "copy",
          content: await contentOf(pane),
          name: pane.name,
          marks,
          ...(code === undefined ? {} : { code }),
          ...(dependencies === undefined ? {} : { dependencies }),
          ...(catalogue ? { fromCatalogue: true as const } : {}),
        },
        letGo: () => true,
      };
    }
    // Read before the pane goes: releasing it ends the session bound to it.
    const tool = toolFollowing(slot);
    // A pane with parts open over it goes as any other: their way home is its session, which
    // they find wherever it is shown.
    const record = isSlot(slot) ? await paneRecord(slot) : undefined;
    if (isSlot(slot) && record === undefined) return refused;
    const described = isSlot(slot)
      ? describedPane(slot, pane, record, marks)
      : describedPart(slot, pane, marks);
    return {
      taken: {
        ...described,
        ...(catalogue ? { fromCatalogue: true as const } : {}),
        ...(tool === undefined ? {} : { tool }),
      },
      letGo: () => {
        // Closed here since, or already on its way out: nothing to let go. Gone on in another
        // pane, it is not the one that was offered any more.
        if (paneState(slot)?.document !== pane.document) {
          return paneShowing(pane.document.id) === undefined;
        }
        // The pane being handed over may be the one this window is dragging: its header goes with
        // it, and a header taken out of the page hears no `dragend`, so the drag ends here.
        if (localDrag === slot) endLocalPaneDrag();
        // Its going here does not end its session, which is shown there next.
        releaseSession(pane.document);
        if (isSlot(slot)) closePane(slot);
        else closePart(slot);
        return true;
      },
    };
  },
  /** The same let go at once, for a pane of this very window, or a caller that has it in hand. */
  async take(slot, copy) {
    const { taken, letGo } = await this.offer(slot, copy);
    // A part let go on a pane of this same window takes its codec as it is.
    const pane = paneState(slot);
    if (taken.kind === "pane" && pane?.origin !== undefined) {
      leavingCodecs.set(taken.session, pane.origin.codec);
    }
    letGo();
    return taken;
  },
  marks: () => bookmarksStore.getSnapshot().bookmarks,
};

/**
 * The tool-module reading `pane`, which goes on in a tab made for it: the tab's own, where it is
 * bound to that pane — and a part's panel's own.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.tearOff
 * @upstream-differs a fragment panel's tool goes with it too (the owner's decision, 2026-12-19),
 * where upstream's `tearOffFragment` leaves it behind
 */
export function toolFollowing(pane: PaneId): string | undefined {
  const session = sessionOn(toolController.getSnapshot(), surfaceOf(pane));
  return session.boundPane === pane ? session.activeIdentifier : undefined;
}

/** A pane handed over: its session, and the record of the pane around it. */
type HandedPane = Extract<TakenPane, { readonly kind: "pane" }>;

/**
 * A fragment panel handed over: its document, and its way home with it — the link names the
 * parent's session, which the window it reaches finds wherever it is shown.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels.swift#FragmentPanels.release
 * @upstream-differs the link crosses as a record, its parent by its session's name, where
 * upstream's pane carries its origin object along
 */
function describedPart(part: PartId, pane: PaneSlot, marks: readonly Bookmark[]): HandedPane {
  const origin = pane.origin;
  const described = describedPane(
    part,
    { ...pane, untitled: true, writable: false },
    undefined,
    marks
  );
  if (origin === undefined) return described;
  return {
    ...described,
    origin: { link: origin.carry(), codec: partCodecState(origin.codec) },
  };
}

/** The codecs of the parts this window has let go, by session, for a pane here that takes one. */
const leavingCodecs = new Map<SessionId, PartCodec>();

/** A pane as it is handed over: its session named, and the pane's own record around it. */
function describedPane(
  slot: PaneId,
  pane: PaneSlot,
  record: PaneState | undefined,
  marks: readonly Bookmark[]
): HandedPane {
  const code = codeScreenRecord(pane.code);
  const dependencies = carriedDependencies(pane.code);
  return {
    kind: "pane",
    session: pane.document.id,
    ...(record === undefined ? {} : { pane: record }),
    ...(code === undefined ? {} : { code }),
    ...(dependencies === undefined ? {} : { dependencies }),
    name: pane.name,
    file: pane.file,
    untitled: pane.untitled,
    ...(pane.joined === true ? { joined: true as const } : {}),
    writable: pane.writable,
    ...(pane.readOnly === true ? { readOnly: true as const } : {}),
    saved: pane.saved !== undefined,
    sources: carriedSources(slot),
    marks,
  };
}

let peer: ReturnType<typeof paneTransferPeer> | undefined;

/** This window's peer, in the desktop shell. */
export const panePeer = () => peer;

/** Stands `stand` in for this window's peer, or with nothing removes it. */
export function installPanePeerForTesting(stand?: ReturnType<typeof paneTransferPeer>): void {
  peer = stand;
}

/**
 * Joins the other windows of the desktop shell, and follows a drag that comes in from one of them.
 * Answers the means to leave.
 */
export function startPaneTransfer(): () => void {
  // The shell's windows, or the browser's tabs where they share the session host: a pane crosses
  // as its session's name, so there is nothing to carry it between pages that do not.
  const joins = desktopWindowFocus() !== undefined || sessionsShared();
  if (!joins || typeof BroadcastChannel === "undefined") return () => {};
  // One membership for the page, however often a component starts and stops it: a stop followed
  // at once by a start — React's development mount does exactly that — keeps it, and with it an
  // answer still on its way, such as the pane a new tab asked for as it came up.
  if (membership !== undefined) {
    clearTimeout(membership.leaving);
    membership.leaving = undefined;
    membership.starts++;
    return () => leaveSoon();
  }
  const joined = paneTransferPeer(new BroadcastChannel("byteripper-panes"), thisWindow);
  peer = joined;
  // The parts linked across windows are heard on a line of their own.
  const leaveLinks = startParentLinks();
  // A pane of this window picked up: the other windows are told, until the header's own `dragend`
  // says it is over (`endLocalPaneDrag`).
  const stopWatching = paneDragStore.subscribe(() => {
    const { inFlight, paneId, partId, remote } = paneDragStore.getSnapshot();
    const dragged = paneId ?? partId;
    if (inFlight !== "pane" || dragged === undefined || remote !== undefined) return;
    if (localDrag !== undefined) return;
    const pane = paneState(dragged);
    if (pane === undefined) return;
    localDrag = dragged;
    joined.announce({ slot: dragged, name: pane.name, size: pane.document.size });
  });
  // A drag from another window over: its bands here come down with it.
  const stopHearing = joined.onRemoteChange(() => {
    if (joined.remote() === undefined && paneDragStore.getSnapshot().remote !== undefined) {
      endDrag();
    }
  });
  membership = {
    starts: 1,
    leaving: undefined,
    leave: () => {
      leaveLinks();
      stopWatching();
      stopHearing();
      joined.close();
      if (peer === joined) peer = undefined;
    },
  };
  return () => leaveSoon();
}

/** This page's membership of the windows' conversation, while it has one. */
let membership:
  | {
      starts: number;
      leaving: ReturnType<typeof setTimeout> | undefined;
      readonly leave: () => void;
    }
  | undefined;

/** Leaves once nothing has started the membership again by the next task. */
function leaveSoon(): void {
  const held = membership;
  if (held === undefined) return;
  held.starts--;
  if (held.starts > 0) return;
  held.leaving = setTimeout(() => {
    if (membership !== held || held.starts > 0) return;
    membership = undefined;
    held.leave();
  });
}

/** The pane of this window being dragged, from pick-up to the source's own `dragend`. */
let localDrag: PaneId | undefined;

/**
 * The source's own `dragend`: the drag is over everywhere, whichever window it ended in.
 *
 * @upstream ByteRipperApp/DragDrop/DropBands.swift#PaneDropBandsView.draggingEnded
 */
export function endLocalPaneDrag(): void {
  endDrag();
  if (localDrag === undefined) return;
  localDrag = undefined;
  peer?.announceEnd();
}

/**
 * A pane drag over this window that its own store does not know about: one of this window's own
 * panes coming back after leaving it, or one from another window. Answers whether it is either.
 */
export function followPaneDrag(): boolean {
  if (paneDragStore.getSnapshot().inFlight !== undefined) return true;
  if (localDrag !== undefined) {
    if (isSlot(localDrag)) beginPaneDrag(localDrag);
    else beginPartDrag(localDrag);
    return true;
  }
  const remote = peer?.remote();
  if (remote === undefined) return false;
  beginRemotePaneDrag(remote);
  return true;
}

/**
 * The pane `from` had in `slot`, brought into this window's `slot`: moved, or with `copy` copied
 * as a document never saved. Answers whether it arrived.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.movePaneHere
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.copyPane
 */
export async function bringPane(
  from: string | undefined,
  fromSlot: PaneId,
  into: SlotId,
  copy: boolean
): Promise<TakenPane> {
  // Nothing to ask across: a fragment panel of this very window let go on one of its panes. Its
  // code screen, read before it goes, is the one it arrives with — moved, the same screen; copied,
  // a screen of its own as the panel stands now, which a pane of its own draws.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.adoptCopy
  const held = from === undefined ? paneState(fromSlot)?.code : undefined;
  const live: PanelCode | undefined =
    copy && held?.kind === "screen"
      ? { kind: "screen", screen: codeScreenAsItStands(held.screen) }
      : held;
  const taken = (from === undefined
    ? await thisWindow.take(fromSlot, copy)
    : await peer?.take(from, fromSlot, copy)) ?? {
    kind: "refused" as const,
    reason: "unanswered" as const,
  };
  const before = new Set(PANE_IDS.map((slot) => paneState(slot)?.document));
  try {
    await adoptTaken(into, taken, live);
  } catch (error) {
    if (from === undefined) throw error;
    // What failed may have come after the pane did — its code screen, say: it is here, and the
    // window it left has let it go. Otherwise its session ended on the way, and there is nothing
    // left to show, here or there.
    const arrived = PANE_IDS.some((slot) => {
      const document = paneState(slot)?.document;
      if (document === undefined) return false;
      return taken.kind === "pane" ? document.id === taken.session : !before.has(document);
    });
    if (!arrived) return { kind: "refused", reason: "gone" };
    console.error("a pane arrived without all it was handed with", error);
  }
  // A window left with nothing beside it takes a panel's marks, as a tab made for it does; one that
  // holds a file keeps its own list, which the pane beside the part is read under.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.performFragmentDrop
  const alone = PANE_IDS.every((slot) => slot === into || paneState(slot) === undefined);
  if (taken.kind === "pane" && !isSlot(fromSlot) && taken.code === undefined && alone) {
    seedBookmarks(taken.marks);
  }
  return taken;
}

/**
 * What `taken` holds, put into `slot`; `live`, the screen it had where this window let it go
 * itself.
 */
export async function adoptTaken(
  slot: SlotId,
  taken: TakenPane,
  live?: PanelCode | undefined
): Promise<void> {
  if (taken.kind === "copy") {
    await openKeptUntitledInPane(
      slot,
      taken.content,
      copyName(taken.name),
      true,
      taken.fromCatalogue
    );
    peer?.arrived(taken, () => {});
    setActivePane(slot);
    if (taken.code !== undefined) {
      await adoptCode(slot, taken.code, live, copyName(taken.name), taken);
    }
  } else if (taken.kind === "pane") {
    const view = await showSession(taken.session);
    const carried = taken.origin;
    const liveCodec = leavingCodecs.get(taken.session);
    leavingCodecs.delete(taken.session);
    const codec =
      liveCodec ??
      (carried?.codec === undefined
        ? undefined
        : codecOf(carried.codec, { session: carried.link.session }));
    const origin =
      carried === undefined || codec === undefined
        ? undefined
        : await DocumentOrigin.carried({ ...carried.link, codec });
    await adoptMovedSession(
      slot,
      view,
      {
        name: taken.name,
        file: taken.file,
        untitled: taken.untitled,
        joined: taken.joined,
        writable: taken.writable,
        readOnly: taken.readOnly,
        fromCatalogue: taken.fromCatalogue,
        saved: taken.saved,
        origin,
      },
      taken.pane
    );
    adoptSources(slot, taken.sources);
    // It is shown here: it goes there, or it comes off the screen again.
    peer?.arrived(taken, () => {
      const at = paneShowing(view);
      if (at === undefined || !isSlot(at)) return;
      releaseSession(view);
      closePane(at);
    });
    if (taken.code !== undefined) {
      await adoptCode(slot, taken.code, live, taken.name, taken);
    }
  }
}

/** The dependency expression a pane's code screen shows, to go with it across windows. */
function carriedDependencies(code: PanelCode | undefined): DependencyOutline | undefined {
  return code?.kind === "screen" ? codeScreenDependencies(code.screen) : undefined;
}

/**
 * The code screen a pane arrives with, made the slot's: the screen itself when this window let it
 * go, read again from the store when it crosses from another — and held as its record where the
 * analysis is not to be had, so that it is still written down, the reason said as a restore says
 * it. A code screen is the tab's whole view: put on pane B, it becomes pane A, and the file beside
 * it goes, the window single-file and its marks the ones the screen was read under.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.adoptPanel
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.adoptCopy
 * @upstream-differs a screen crossing windows is read again from the store, where upstream hands
 * the screen object over; a file beside it with unsaved changes, or never saved, stays as pane B
 * rather than being let go unasked
 */
async function adoptCode(
  slot: SlotId,
  record: CodeScreenState,
  live: PanelCode | undefined,
  name: string,
  { dependencies, marks }: Pick<HandedPane, "dependencies" | "marks">
): Promise<void> {
  const back = live === undefined ? await codeComingBack(record) : { code: live };
  // A screen read again from the store takes the dependency expression the one let go showed.
  const code =
    live === undefined &&
    back.code.kind === "screen" &&
    dependencies !== undefined &&
    back.code.screen.dependencies === undefined
      ? { kind: "screen" as const, screen: { ...back.code.screen, dependencies } }
      : back.code;
  setPaneCode(slot, code);
  if (back.reason !== undefined) {
    reportRestoreIssues([{ kind: "codeNotRestored", name, reason: back.reason }]);
  }
  if (slot === "b") swapPanes();
  const beside = paneState("b");
  if (beside !== undefined && !beside.document.isDirty && !beside.untitled) closePane("b");
  if (paneState("b") === undefined) seedBookmarks(marks);
  setActivePane("a");
}

/** What a new window was handed: files to open, and the place to go to once they are. */
export interface Handed {
  readonly files: readonly OpenedFile[];
  readonly place?: HandedPlace | undefined;
  /** Files the system handed the app, to be read by their paths (`Handover` "paths"). */
  readonly paths?: readonly string[] | undefined;
  /**
   * The tab was made for these files or paths: one in which nothing opens is not left behind
   * (`MainViewController.openInNewTab`).
   */
  readonly newTab?: true | undefined;
}

/**
 * A new window's launch, torn off from another: the pane it was made for, or the files dropped on
 * that window's New Window strip — or opened to show an annotation's place — taken up with that
 * window's marks, which then go their own way. Answers the files to open, if that is what was
 * handed over, and the place to go to once they are.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.tearOffPaneToNewTab
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.openFilesInNewTab
 */
export async function receiveHandover(): Promise<Handed> {
  const handover = (windowLaunch()?.handover as Handover | undefined) ?? tabHandover();
  if (handover === undefined || peer === undefined) return { files: [] };
  if (handover.kind === "pane") {
    const taken = await peer.take(handover.from, handover.slot, handover.copy);
    if (taken.kind === "refused") return { files: [] };
    adoptBookmarks(taken.marks);
    try {
      await adoptTaken("a", taken);
    } catch {
      // The session ended on the way: the tab stays empty.
      return { files: [] };
    }
    // A tab made for this pane starts with nothing in it, so there is nothing for its tool-module
    // to conflict with; the tool is opened again here and reads afresh. A code screen takes none.
    // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.tearOff
    if (taken.kind === "pane" && taken.tool !== undefined) activate(taken.tool, WORKSPACE_SURFACE);
    return { files: [] };
  }
  if (handover.kind === "paths") {
    return { files: [], paths: handover.paths, newTab: true };
  }
  const { files, marks } = await peer.collect(handover.from, handover.ask);
  adoptBookmarks(marks);
  return { files, place: handover.place, newTab: true };
}

/** The address fragment a tab opened for a pane carries its handover in. */
const HANDOVER_KEY = "handover";

/**
 * Opens a new browser tab that takes up `slot` of this one — a pane, or a fragment panel — as the
 * shell's Open in New Window does with a window. The tab is opened while the click that asked for
 * it is still going on, which is the one moment a browser lets a page open one; it then asks for
 * the pane itself.
 *
 * @upstream ByteRipperApp/Window/PaneMenus.swift#PaneMenus.openPaneInNewTab
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.tearOffFragment
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.putPanelInNewTab
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.moveToNewTab
 * @upstream-differs a tab of the browser, which the page opens and the pane goes on in
 */
export function paneToNewTab(slot: PaneId): void {
  if (peer === undefined) return;
  const handover: Handover = { kind: "pane", from: peer.me, slot, copy: false };
  const url = new URL(location.href);
  url.hash = handoverHash(handover);
  if (!peer.expect(peer.me, slot)) return;
  window.open(url.href, "_blank", "noopener");
}

/**
 * Opens a new browser tab that opens `files` — with `place`, goes to it — as the
 * shell's new window does for files handed to it. False when the browser would not open one: a
 * tab is opened only while a click is going on, and a click answered long after is not.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openInNewTab
 * @upstream-differs a tab of the browser, which collects the files from this one as it comes up
 */
export function filesToNewTab(files: readonly OpenedFile[], place?: HandedPlace): boolean {
  if (peer === undefined) return false;
  const ask = peer.offerFiles(files);
  const handover: Handover = { kind: "files", from: peer.me, ask, place };
  const url = new URL(location.href);
  url.hash = handoverHash(handover);
  const tab = window.open(url.href, "_blank");
  if (tab === null) {
    peer.withdrawFiles(ask);
    return false;
  }
  tab.opener = null;
  return true;
}

/** The handover this tab was opened with, if it was opened for a pane; the address forgets it. */
function tabHandover(): Handover | undefined {
  if (typeof location === "undefined") return undefined;
  const handover = handoverOfHash(location.hash);
  if (handover !== undefined) history.replaceState(null, "", location.pathname + location.search);
  return handover;
}

/** A pane's handover as an address fragment. */
export function handoverHash(handover: Handover): string {
  return `#${HANDOVER_KEY}=${encodeURIComponent(JSON.stringify(handover))}`;
}

/** The handover an address fragment carries — a pane, or files — or nothing for anything else. */
export function handoverOfHash(hash: string): Handover | undefined {
  const match = new RegExp(`^#${HANDOVER_KEY}=(.+)$`).exec(hash);
  if (match === null) return undefined;
  try {
    const handover = JSON.parse(decodeURIComponent(match[1] ?? "")) as {
      [key: string]: unknown;
    };
    if (typeof handover.from !== "string") return undefined;
    if (handover.kind === "pane") {
      return typeof handover.slot === "string" && typeof handover.copy === "boolean"
        ? (handover as unknown as Handover)
        : undefined;
    }
    return handover.kind === "files" &&
      typeof handover.ask === "string" &&
      (handover.place === undefined || isHandedPlace(handover.place))
      ? (handover as unknown as Handover)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether `value` is a place a handover can carry. */
function isHandedPlace(value: unknown): value is HandedPlace {
  if (typeof value !== "object" || value === null) return false;
  const place = value as { [key: string]: unknown };
  if (place.kind === "annotation") return typeof place.id === "string";
  return (
    place.kind === "range" &&
    Number.isSafeInteger(place.start) &&
    Number.isSafeInteger(place.end) &&
    (place.start as number) >= 0 &&
    (place.end as number) >= (place.start as number)
  );
}
