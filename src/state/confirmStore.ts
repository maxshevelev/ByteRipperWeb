import { L } from "@/core/localization/localization";
import { createStore } from "@/state/store";

/** A yes-or-no question put to the reader in the app's own dialog. */
export interface ConfirmQuestion {
  readonly title: string;
  readonly message?: string | undefined;
  /** The confirming button's word; "Continue" when none is given. */
  readonly confirmLabel?: string | undefined;
  /** Marks the confirming button as the one that throws something away. */
  readonly destructive?: boolean | undefined;
  /** A third answer, between confirming and cancelling (`ConfirmDialog.otherLabel`). */
  readonly otherLabel?: string | undefined;
}

/** How a question with three answers was answered; Escape and a click outside are Cancel. */
export type ConfirmChoice = "confirm" | "other" | "cancel";

interface Asked extends ConfirmQuestion {
  /** Each question its own dialog, so one closed by Escape never holds the next one shut. */
  readonly id: number;
  readonly answer: (yes: boolean) => void;
  /** The third answer, where the question has one. */
  readonly other?: (() => void) | undefined;
}

/** The questions waiting, the first one on screen (`ConfirmHost`). */
export const confirmStore = createStore<{ readonly asked: readonly Asked[] }>({ asked: [] });

let asks = 0;

/**
 * Asks `question` and answers whether the reader confirmed it — Cancel, Escape and a click
 * outside all mean no. Questions asked while one is up wait their turn.
 *
 * @web-only `window.confirm` replaced: in the desktop shell on Windows it is a system message box,
 * which has no dark theme and stood light over a dark window (the owner's request, 2026-12-09);
 * the app's own dialog follows the theme everywhere
 */
export async function askConfirm(
  question: ConfirmQuestion,
  withdrawn?: AbortSignal | undefined
): Promise<boolean> {
  return (await askChoice(question, withdrawn)) === "confirm";
}

/**
 * Asks `question`, which may carry a third answer, and answers which of the three the reader chose.
 * Questions asked while one is up wait their turn, as `askConfirm`'s do. One whose asker needs no
 * answer any more is taken off the screen, answered Cancel, once `withdrawn` says so.
 *
 * @web-only `askConfirm`'s question with a third button: what an `NSAlert` gets by adding one
 */
export function askChoice(
  question: ConfirmQuestion,
  withdrawn?: AbortSignal | undefined
): Promise<ConfirmChoice> {
  return new Promise((resolve) => {
    if (withdrawn?.aborted === true) {
      resolve("cancel");
      return;
    }
    const withdraw = () => settle("cancel");
    withdrawn?.addEventListener("abort", withdraw, { once: true });
    const settle = (choice: ConfirmChoice) => {
      withdrawn?.removeEventListener("abort", withdraw);
      confirmStore.update((current) => ({
        asked: current.asked.filter((one) => one !== asked),
      }));
      resolve(choice);
    };
    const asked: Asked = {
      ...question,
      id: ++asks,
      answer: (yes) => settle(yes ? "confirm" : "cancel"),
      other: question.otherLabel === undefined ? undefined : () => settle("other"),
    };
    confirmStore.update((current) => ({ asked: [...current.asked, asked] }));
  });
}

/**
 * The question before a document with unsaved edits goes: closed, or its session discarded.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.confirmSaveDiscardCancel
 * @upstream-differs no Save among the answers: the web asks before throwing away, as it did
 */
export function closingUnsaved(name: string): ConfirmQuestion {
  return {
    title: L("Close without saving?"),
    message: L("The unsaved edits in %1$@ will be lost.", name),
    confirmLabel: L("Close"),
    destructive: true,
  };
}

/**
 * The question before a part goes holding bytes its parent has not got back: the thing it was opened
 * for — Update in Parent — rather than a save panel for a file nobody wants on disk; Close Anyway;
 * or Cancel.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Closing.swift#FragmentPanels.confirmClosingUnreturnedPart
 */
export function closingUnreturnedPart(
  partName: string,
  parentName: string
): ConfirmQuestion & {
  readonly message: string;
  readonly confirmLabel: string;
  readonly otherLabel: string;
} {
  return {
    title: L("Put “%1$@” back into %2$@?", partName, parentName),
    message: L(
      "It has changes that are not in %1$@. If you close this panel without writing them back, they will be lost.",
      parentName
    ),
    // help: menu.file.update-in-parent
    confirmLabel: L("Update in Parent"),
    otherLabel: L("Close Anyway"),
  };
}

/**
 * The question before a pane with unsaved edits takes another file in their place.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.confirmReplaceDirtyPane
 * @upstream-differs no Save and Replace among the answers
 */
export function replacing(name: string, by: string): ConfirmQuestion {
  return {
    title: L("Replace unsaved changes?"),
    message: L("The unsaved edits in %1$@ will be lost, and %2$@ will take its place.", name, by),
    confirmLabel: L("Replace"),
    destructive: true,
  };
}

/**
 * The question before a document is joined to itself — a file dropped on the pane that already
 * holds it, or a pane dropped on its own bands alike: it is the same act and deserves the same
 * words. `verb` is the join's, Insert or Append.
 *
 * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.confirmJoinToItself
 */
export function joiningItself(name: string, verb: string): ConfirmQuestion {
  return {
    title: L("Join “%1$@” to itself?", name),
    message: L("This doubles the content: the same bytes twice, one copy after the other."),
    confirmLabel: verb,
  };
}

/**
 * The question before a join into a pane with unsaved edits (§22.2): they go into the joined image,
 * and the file on disk keeps its saved bytes.
 *
 * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.confirmJoinWithUnsavedChanges
 */
export function joiningWithUnsavedChanges(name: string, verb: string): ConfirmQuestion {
  return {
    title: L("Join with unsaved changes?"),
    message: L(
      "“%1$@” has unsaved changes. They will be included in the joined image; the file on disk keeps its saved bytes.",
      name
    ),
    confirmLabel: verb,
  };
}
