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
}

interface Asked extends ConfirmQuestion {
  /** Each question its own dialog, so one closed by Escape never holds the next one shut. */
  readonly id: number;
  readonly answer: (yes: boolean) => void;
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
export function askConfirm(question: ConfirmQuestion): Promise<boolean> {
  return new Promise((resolve) => {
    const asked: Asked = {
      ...question,
      id: ++asks,
      answer: (yes) => {
        confirmStore.update((current) => ({
          asked: current.asked.filter((one) => one !== asked),
        }));
        resolve(yes);
      },
    };
    confirmStore.update((current) => ({ asked: [...current.asked, asked] }));
  });
}

/**
 * The question before a document with unsaved edits goes: closed, or its session discarded.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.confirmSaveDiscardCancel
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
