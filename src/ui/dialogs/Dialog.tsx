import { useEffect, useRef } from "react";
import type { HelpLink } from "@/core/help/helpIds";
import { focusDump } from "@/state/navigationStore";
import type { PaneId } from "@/state/paneId";
import { frontPane, workspaceStore } from "@/state/workspaceStore";
import { useMovedDialog } from "@/ui/dialogs/movedDialog";
import { HelpButton } from "@/ui/help/HelpButton";
import { CloseButton } from "@/ui/shell/CloseButton";
import { desktopBridge } from "@/ui/shell/desktopMenu";

/**
 * A modal, on the browser's own `<dialog>`.
 *
 * `showModal()` brings the focus trap, the backdrop, Escape-to-dismiss and the
 * top layer with it — all of which a hand-rolled overlay gets subtly wrong, and
 * none of which is this application's subject.
 *
 * The one thing it does not bring is a reason to use it. `window.prompt` blocks
 * the whole page, cannot be styled, cannot validate as you type, and cannot
 * carry a "don't ask again" — which is precisely what an editor's dialogs need.
 */
export interface DialogProps {
  readonly open: boolean;
  /** @upstream ByteRipperApp/Documents/SheetControllers.swift#SheetViewController.titleText */
  readonly title: string;
  /**
   * @upstream ByteRipperApp/Documents/SheetControllers.swift#SheetViewController.onCancel
   * @upstream ByteRipperApp/Documents/SheetControllers.swift#SheetViewController.handleCancel
   * @upstream ByteRipperApp/Documents/SheetControllers.swift#SheetViewController.cancelPressed
   */
  readonly onClose: () => void;
  /** @upstream ByteRipperApp/Documents/SheetControllers.swift#SheetViewController.contentStack */
  readonly children: React.ReactNode;
  /** A dialog that needs more room than a question does — a list to pick from. */
  readonly className?: string | undefined;
  /**
   * A cross in the title row, for a dialog with no Cancel of its own because
   * there is nothing to cancel — every change it makes is already applied.
   */
  readonly closeButton?: boolean | undefined;
  /** An icon before the title, and a line under it — a wizard's steps. For a dialog without a cross. */
  readonly icon?: React.ReactNode;
  readonly subtitle?: React.ReactNode;
  /**
   * A `?` at the trailing end of the title row, beside the cross, leading to
   * the page about the whole dialog. Settings has one for every tab rather than
   * one on some of them, which reads as though only those have help.
   *
   * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.helpButton
   */
  readonly helpLink?: HelpLink | undefined;
  /**
   * Asked before Escape closes the dialog; `false` keeps it open. For a form
   * with something inside it that Escape has to close first.
   *
   * @upstream ByteRipperApp/Bookmarks/GoToBookmarksForm.swift#GoToFormView.escapeHandler
   */
  readonly onCancelRequest?: (() => boolean) | undefined;
}

/**
 * @upstream ByteRipperApp/Documents/SheetControllers.swift#SheetViewController
 * @upstream-differs a <dialog> each form fills with its own fields
 */
/**
 * How many of the page's dialogs are up. In the desktop shell a dialog is modal to the whole
 * window, its tab strip too: the shell is told when the first opens and the last closes, and holds
 * the strip and the tab keys meanwhile (Design/DESKTOP_TABS.md).
 *
 * @web-only upstream's sheets are the window's, and AppKit holds its tab bar under them
 */
let dialogsUp = 0;
function dialogOpened(): void {
  dialogsUp += 1;
  if (dialogsUp === 1) {
    keyboardBefore = lastHolder;
    desktopBridge()?.setModal?.(true);
  }
}
function dialogClosed(): void {
  dialogsUp = Math.max(0, dialogsUp - 1);
  if (dialogsUp === 0) desktopBridge()?.setModal?.(false);
}

/**
 * Whether one of the page's dialogs is up: a key pressed under it is the dialog's, as a key
 * pressed under a sheet is the sheet's.
 */
export function aDialogIsUp(): boolean {
  return dialogsUp > 0;
}

/**
 * What last had the keyboard outside a menu and a dialog — a dump, a tool's tree, a list — and
 * what had it when the first dialog came up: a dialog chosen from a menu is opened from what had
 * the keyboard before the menu did.
 */
let lastHolder: HTMLElement | undefined;
let keyboardBefore: HTMLElement | undefined;
/** The dump a command asked to have the keyboard once its dialog has gone (`keyboardToDump`). */
let dumpAsked: PaneId | undefined;

if (typeof document !== "undefined") {
  document.addEventListener(
    "focusin",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest("dialog, [role=menu], .menu-popup") !== null) return;
      lastHolder = target;
    },
    true
  );
}

/**
 * `pane`'s dump takes the keyboard — at once, or once the dialog the command was given in has
 * gone: a command that moves the dump gives it the keyboard by name, as upstream's Go To does.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.focusActiveHexView
 */
export function keyboardToDump(
  pane: PaneId,
  dialogUp = dialogsUp > 0,
  focus: (pane: PaneId) => void = focusDump
): void {
  if (dialogUp) dumpAsked = pane;
  else focus(pane);
}

/**
 * A dialog has closed, and the browser gave the keyboard back to nothing — what had it last was a
 * menu's item, gone with the menu. It goes back to what had it before the dialog, or before the
 * menu that opened it — a dump, a tool's tree, a list — while that is still there and can take
 * it; to the dump in front only when nothing had it, or what had it has gone. Keys typed after a
 * dialog land where the person was, never in bytes they were not at. A command that named the dump
 * (`keyboardToDump`) has it given there.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.focusActiveHexView
 * @upstream-differs a `<dialog>` gives the focus back to what had it before it opened, which a
 *   menu's item may have been, where a sheet never took the window's first responder
 */
export function keyboardBackAfterDialog(
  page: Pick<Document, "activeElement" | "body"> = document,
  before: { focus(): void } | undefined = keyboardBefore,
  give: (pane?: PaneId) => void = (pane) =>
    focusDump(pane ?? frontPane(workspaceStore.getSnapshot()))
): void {
  if (dialogsUp > 0) return;
  const asked = dumpAsked;
  dumpAsked = undefined;
  keyboardBefore = undefined;
  if (asked !== undefined) {
    give(asked);
    return;
  }
  if (page.activeElement !== null && page.activeElement !== page.body) return;
  const holder = before as (HTMLElement & { isConnected?: boolean }) | undefined;
  if (holder !== undefined && holder.isConnected !== false) {
    holder.focus();
    if (page.activeElement === holder) return;
  }
  give();
}

/**
 * Drops a Return that is held down: a button that has the keyboard is pressed again at every repeat,
 * and the one the next page or question brings under it would be answered before it was read.
 *
 * @web-only a default button of AppKit takes no key that repeats
 */
export function dropHeldReturn(event: {
  readonly key: string;
  readonly repeat: boolean;
  preventDefault(): void;
}): boolean {
  if (event.key !== "Enter" || !event.repeat) return false;
  event.preventDefault();
  return true;
}

/** Whether a dialog's pointer event is on its backdrop: its own, and outside its box. */
export function isOnBackdrop(event: {
  readonly target: unknown;
  readonly currentTarget: Pick<Element, "getBoundingClientRect">;
  readonly clientX: number;
  readonly clientY: number;
}): boolean {
  if (event.target !== event.currentTarget) return false;
  const box = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  );
}

export function Dialog({
  open,
  title,
  onClose,
  children,
  className,
  closeButton,
  icon,
  subtitle,
  helpLink,
  onCancelRequest,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const moveBy = useMovedDialog(ref, open);
  const pressedOutside = useRef(false);

  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    if (open && !element.open) {
      element.showModal();
      // `showModal` puts the focus on the first focusable element, which in a
      // dialog closed by its cross is the cross — ringed, and one Return away
      // from closing it. The dialog takes the focus itself instead: the keyboard
      // is inside it, Escape and Tab work, and nothing is picked out.
      if (closeButton === true) element.focus();
    } else if (!open && element.open) {
      element.close();
      keyboardBackAfterDialog();
    }
  }, [open, closeButton]);

  // Counted while it is open, and on unmount if it was. A dialog taken off the page while it is
  // open — a question answered, its host shown the next — gives the keyboard back to nothing.
  useEffect(() => {
    if (!open) return;
    dialogOpened();
    return () => {
      dialogClosed();
      // After the effect that closes it, which runs later in this same pass and gives the
      // keyboard back itself; this one is for a dialog removed while open.
      queueMicrotask(() => keyboardBackAfterDialog());
    };
  }, [open]);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard's way out is Escape, which <dialog> handles itself
    <dialog
      ref={ref}
      className={className === undefined ? "dialog" : `dialog ${className}`}
      tabIndex={closeButton === true ? -1 : undefined}
      // Escape arrives as `cancel`, and a programmatic close as `close`. React
      // carries both up through the component tree, so a dialog opened from
      // inside this one — the resolver over Settings — would close this one
      // with it: only the element's own events are this dialog's.
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        if (onCancelRequest !== undefined && !onCancelRequest()) {
          event.preventDefault();
          return;
        }
        onClose();
      }}
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      // A tap outside closes every dialog, the way Escape does: it means the
      // same as Cancel. The backdrop belongs to the dialog element, so a click
      // on it reaches the element too — and so does a click in the gap a
      // child's margin leaves inside it. Only a point outside the box is outside.
      //
      // The browser also calls it a click when the button went down inside and came up outside —
      // text selected past the edge, a reach for a corner to resize by. So the press counts too:
      // both ends of the tap are outside, or it closes nothing.
      onPointerDown={(event) => {
        pressedOutside.current = isOnBackdrop(event);
      }}
      onClick={(event) => {
        const tapped = pressedOutside.current && isOnBackdrop(event);
        pressedOutside.current = false;
        if (tapped) onClose();
      }}
    >
      {closeButton === true ? (
        <div className="dialog-head" onPointerDown={moveBy}>
          <h2 className="dialog-title">{title}</h2>
          <span className="dialog-head-end">
            {helpLink === undefined ? null : <HelpButton link={helpLink} shape="inline" />}
            <CloseButton label={`Close ${title}`} onClick={onClose} />
          </span>
        </div>
      ) : icon !== undefined ? (
        <div className="dialog-head is-iconed" onPointerDown={moveBy}>
          {icon}
          <div>
            <h2 className="dialog-title">{title}</h2>
            {subtitle}
          </div>
        </div>
      ) : (
        <h2 className="dialog-title" onPointerDown={moveBy}>
          {title}
        </h2>
      )}
      {children}
    </dialog>
  );
}
