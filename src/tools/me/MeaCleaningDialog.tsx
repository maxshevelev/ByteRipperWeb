import { useEffect, useRef } from "react";
import { L, localized } from "@/core/localization/localization";
import { type CleaningLine, type CleaningStep, cleaningStepTitle } from "@/tools/me/meaCleaning";
import { SeverityIcon } from "@/ui/dialogs/AlertDialog";
import { Dialog } from "@/ui/dialogs/Dialog";
import { TintedSymbol } from "@/ui/theme/TintedSymbol";

/**
 * What the dialog is showing: a step running, the question, or why not.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.isWorking
 */
export type CleaningDialogState =
  | { readonly kind: "working"; readonly step: CleaningStep }
  | { readonly kind: "asking"; readonly lines: readonly CleaningLine[] }
  | {
      readonly kind: "refused";
      readonly reason: string;
      /** The step the work stopped at. */
      readonly step?: CleaningStep | undefined;
    };

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.Words */
export interface CleaningWords {
  /** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.Words.action */
  readonly action: string;
  /** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.Words.question */
  readonly question: string;
  /** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.Words.refusal */
  readonly refusal: string;
}

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.Words.clean */
export const cleanWords = localized(
  (): CleaningWords => ({
    action: L("Clear ME"),
    question: L("Clear the ME region?"),
    refusal: L("The ME region was not changed"),
  })
);

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.Words.unlock */
export const unlockWords = localized(
  (): CleaningWords => ({
    action: L("Unlock FD"),
    question: L("Unlock the flash descriptor?"),
    refusal: L("The flash descriptor was not changed"),
  })
);

/**
 * The dialog of Clear ME and of Unlock FD: the steps while the changes are worked out, where there
 * are any to show, then the question under them, or why nothing is changed. The steps stay: they
 * are often done before they can be read. Nothing is written while it is up. More text than fits
 * scrolls, the title and the buttons staying on screen.
 *
 * The action is there from the start and cannot be pressed until there is a question. It is the
 * default button: with the question it takes the keyboard, so Return presses it.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.init
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.present
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.alert
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.refuse
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.fill
 * @upstream-differs the plate every question of this app is asked on, with the icon of its weight
 * and Cancel on the left, where upstream's is an `NSAlert` with the app's icon
 */
export function MeaCleaningDialog({
  words,
  steps = [],
  state,
  onAnswer,
}: {
  readonly words: CleaningWords;
  readonly steps?: readonly CleaningStep[];
  readonly state: CleaningDialogState;
  /** Called once: whether the reader agreed. */
  readonly onAnswer: (agreed: boolean) => void;
}) {
  const title = {
    working: L("Working out the changes…"),
    asking: words.question,
    refused: words.refusal,
  }[state.kind];
  const agree = useRef<HTMLButtonElement>(null);
  const isAsking = state.kind === "asking";
  // After the dialog's own effect, which opens it and gives the keyboard to Cancel.
  useEffect(() => {
    if (isAsking) agree.current?.focus();
  }, [isAsking]);
  return (
    <Dialog open title={title} onClose={() => onAnswer(false)}>
      <div className="dialog-body">
        <div className="dialog-alert">
          <SeverityIcon
            severity={
              state.kind === "working" ? "info" : state.kind === "asking" ? "caution" : "problem"
            }
          />
          {/* Not a stop of the keyboard, which a scroller is by itself. */}
          <div className="me-clean-body" tabIndex={-1}>
            <Steps marks={cleaningStepMarks(steps, state)} />
            {steps.length === 0 || state.kind === "working" ? null : (
              <hr className="me-clean-line" />
            )}
            {state.kind === "asking" ? (
              <Question lines={state.lines} />
            ) : state.kind === "refused" ? (
              <p className="dialog-message">{state.reason}</p>
            ) : null}
          </div>
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="toolbar-button"
            ref={takesTheKeyboard}
            onClick={() => onAnswer(false)}
          >
            {state.kind === "refused" ? L("Close") : L("Cancel")}
          </button>
          {state.kind === "refused" ? null : (
            <button
              type="button"
              ref={agree}
              className="toolbar-button is-default"
              disabled={!isAsking}
              onClick={() => onAnswer(true)}
            >
              {words.action}
            </button>
          )}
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

/** How a step stands: done, running, the one the work stopped at, or still to come. */
export type CleaningStepMark = "done" | "running" | "failed" | "later";

/**
 * The steps as they stand: the ones before the one reached are done, all of them once there is a
 * question.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.stepsDone
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.showStep
 */
export function cleaningStepMarks(
  steps: readonly CleaningStep[],
  state: CleaningDialogState
): readonly { readonly step: CleaningStep; readonly mark: CleaningStepMark }[] {
  const stepsDone =
    state.kind === "asking"
      ? steps.length
      : Math.max(0, state.step === undefined ? 0 : steps.indexOf(state.step));
  return steps.map((step, index) => ({
    step,
    mark:
      index < stepsDone
        ? "done"
        : index > stepsDone
          ? "later"
          : state.kind === "working"
            ? "running"
            : "failed",
  }));
}

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.stepRows */
function Steps({ marks }: { readonly marks: ReturnType<typeof cleaningStepMarks> }) {
  if (marks.length === 0) return null;
  return (
    <ul className="me-clean-rows">
      {marks.map(({ step, mark }) => (
        <li key={step} className="me-clean-row" data-mark={mark}>
          <span className="me-clean-mark">
            {mark === "done" ? (
              <TintedSymbol name="checkmark" color="var(--text-muted)" />
            ) : mark === "running" ? (
              <span className="microcode-spinner" role="presentation" />
            ) : mark === "failed" ? (
              <TintedSymbol name="xmark" color="var(--semantic-bad)" />
            ) : (
              <span className="me-clean-later" />
            )}
          </span>
          {cleaningStepTitle(step)}
        </li>
      ))}
    </ul>
  );
}

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.ask */
function Question({ lines }: { readonly lines: readonly CleaningLine[] }) {
  return (
    <ul className="me-clean-rows">
      {lines.map(({ text, isWarning }) => (
        <li key={text} className="me-clean-row">
          <span className="me-clean-mark">
            <TintedSymbol
              name={isWarning ? "exclamationmark.triangle.fill" : "info.circle.fill"}
              color={isWarning ? "var(--semantic-caution)" : "var(--text-muted)"}
              label={isWarning ? L("Warning") : undefined}
            />
          </span>
          {text}
        </li>
      ))}
    </ul>
  );
}
