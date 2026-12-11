import type { OpenedFile } from "@/platform/files/openedFile";
import type { PaneId } from "@/state/paneId";
import type { HandedPlace } from "@/state/workspace/paneTransfer";

/**
 * What only the shell can do on an agent's behalf: show a place in a pane. Set by the app's
 * shell once it is up, as `editingHooks` are; absent under tests, which stand their own in.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.revealForTool
 * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.bringForward
 * @web-only the shell's reveal is React state; the service is not React
 */
export const agentShell: {
  /**
   * Brings the pane to the front — the part's panel raised, or the stage cleared for a file's
   * own pane — and shows `[start, end)` in it, selecting it when asked: as a tool's reveal does. Settled when the selection is, so a `focus`
   * asked right after sees it.
   *
   * `glide` glides the pane there instead of jumping, the other of a comparison following it —
   * what the difference arrows do, and so `reveal_diff`, which lands the way they land. Reduce
   * Motion still jumps.
   *
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.land
   */
  reveal?:
    | ((
        pane: PaneId,
        start: number,
        end: number,
        select: boolean,
        glide?: boolean
      ) => void | Promise<void>)
    | undefined;
  /**
   * Brings the pane to the front without moving anything in it: the part's panel raised, or the
   * stage cleared and the pane made the active one.
   *
   * @upstream ByteRipperApp/Agent/AgentDesk.swift#AgentDesk.bringForward
   */
  bringForward?: ((pane: PaneId) => void) | undefined;
  /**
   * What the person is in the middle of, in words, or nothing when the window is free to be
   * driven: a dialog is up.
   */
  busy?: (() => string | undefined) | undefined;
  /**
   * Opens `file` in a new window — a new tab in a browser — which goes to `place` once the file is
   * open there. False when none could be opened.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.openInNewTab
   * @upstream ByteRipperApp/Agent/AgentDumpTools.swift#AgentDumpTools.openInNewTab
   * @upstream-differs the place is gone to by the tab that opens, which is another page
   */
  openInNewWindow?: ((file: OpenedFile, place: HandedPlace) => boolean) | undefined;
  /**
   * Settings at the Agent tab, in this window: what the Agent window's Settings button asks the
   * window of the workspace in front for, in the desktop shell (D7d).
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAgentSettings
   */
  openSettings?: (() => void) | undefined;
} = {};
