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
  | { readonly kind: "refused"; readonly reason: string };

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
 * are any to show, then the question in the same place, or why nothing is changed. Nothing is
 * written while it is up.
 *
 * The action is there from the start and cannot be pressed until there is a question.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.init
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.present
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.alert
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.refuse
 * @upstream-differs the plate every question of this app is asked on, with the icon of its weight
 * and Cancel first, where upstream's is an `NSAlert` with the app's icon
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
  return (
    <Dialog open title={title} onClose={() => onAnswer(false)}>
      <div className="dialog-body">
        <div className="dialog-alert">
          <SeverityIcon
            severity={
              state.kind === "working" ? "info" : state.kind === "asking" ? "caution" : "problem"
            }
          />
          {state.kind === "working" ? (
            <Steps steps={steps} current={steps.indexOf(state.step)} />
          ) : state.kind === "asking" ? (
            <Question lines={state.lines} />
          ) : (
            <p className="dialog-message me-clean-rows">{state.reason}</p>
          )}
        </div>
        <div className="dialog-actions">
          <button type="button" className="toolbar-button" onClick={() => onAnswer(false)}>
            {state.kind === "refused" ? L("Close") : L("Cancel")}
          </button>
          {state.kind === "refused" ? null : (
            <button
              type="button"
              className="toolbar-button"
              disabled={state.kind !== "asking"}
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
 * The steps, the one running with a spinner: the ones before it are done.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.showStep
 */
function Steps({
  steps,
  current,
}: {
  readonly steps: readonly CleaningStep[];
  readonly current: number;
}) {
  return (
    <ul className="me-clean-rows">
      {steps.map((step, index) => (
        <li key={step} className="me-clean-row" data-later={index > current ? "" : undefined}>
          <span className="me-clean-mark">
            {index < current ? (
              <TintedSymbol name="checkmark" color="var(--text-muted)" />
            ) : index === current ? (
              <span className="microcode-spinner" role="presentation" />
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
            />
          </span>
          {text}
        </li>
      ))}
    </ul>
  );
}
