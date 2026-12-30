import { useEffect, useRef } from "react";
import { L } from "@/core/localization/localization";
import { CleaningMark } from "@/tools/me/MeaCleaningMark";
import type { CleaningLine } from "@/tools/me/meaCleaning";
import { SeverityIcon } from "@/ui/dialogs/AlertDialog";
import { Dialog, dropHeldReturn } from "@/ui/dialogs/Dialog";

/** What the dialog is showing: the question, or why not. */
export type CleaningDialogState =
  | { readonly kind: "asking"; readonly lines: readonly CleaningLine[] }
  | { readonly kind: "refused"; readonly reason: string };

/**
 * The dialog of Unlock FD: the question, or why nothing is changed. More text than fits scrolls, the
 * title and the buttons staying on screen.
 *
 * The action is the default button: it takes the keyboard, so Return presses it.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.init
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.present
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.alert
 * @upstream-differs the plate every question of this app is asked on, with the icon of its weight
 * and Cancel on the left, where upstream's is an `NSAlert` with the app's icon
 */
export function MeaCleaningDialog({
  state,
  onAnswer,
}: {
  readonly state: CleaningDialogState;
  /** Called once: whether the reader agreed. */
  readonly onAnswer: (agreed: boolean) => void;
}) {
  const agree = useRef<HTMLButtonElement>(null);
  const isAsking = state.kind === "asking";
  // After the dialog's own effect, which opens it and gives the keyboard to Cancel.
  useEffect(() => {
    if (isAsking) agree.current?.focus();
  }, [isAsking]);
  return (
    <Dialog
      open
      title={
        isAsking ? L("Unlock the flash descriptor?") : L("The flash descriptor was not changed")
      }
      onClose={() => onAnswer(false)}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a held Return is dropped for the buttons in it */}
      <div className="dialog-body" onKeyDown={dropHeldReturn}>
        <div className="dialog-alert">
          <SeverityIcon severity={isAsking ? "caution" : "problem"} />
          {/* Not a stop of the keyboard, which a scroller is by itself. */}
          <div className="me-clean-body" tabIndex={-1}>
            {state.kind === "asking" ? (
              <ul className="me-clean-rows">
                {state.lines.map(({ text, isWarning }) => (
                  <li key={text} className="me-clean-row">
                    <CleaningMark mark={isWarning ? "warning" : "info"} />
                    {text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="dialog-message">{state.reason}</p>
            )}
          </div>
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="toolbar-button"
            ref={takesTheKeyboard}
            onClick={() => onAnswer(false)}
          >
            {isAsking ? L("Cancel") : L("Close")}
          </button>
          {isAsking ? (
            <button
              type="button"
              ref={agree}
              className="toolbar-button is-default"
              onClick={() => onAnswer(true)}
            >
              {L("Unlock FD")}
            </button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * `showModal` gives the keyboard to the first thing that takes it, and text that scrolls does: the
 * attribute names the button instead. Not React's `autoFocus`, which focuses before the dialog is up.
 */
const takesTheKeyboard = (button: HTMLButtonElement | null): void =>
  button?.setAttribute("autofocus", "");
