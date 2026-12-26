import { L } from "@/core/localization/localization";
import { type CleaningLine, type CleaningStep, cleaningStepTitle } from "@/tools/me/meaCleaning";
import { SeverityIcon } from "@/ui/dialogs/AlertDialog";
import { Dialog } from "@/ui/dialogs/Dialog";
import { TintedSymbol } from "@/ui/theme/TintedSymbol";

/**
 * What the dialog of Clear ME is showing: a step running, the question, or why not.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningAlert.swift#MEACleaningAlert.isWorking
 */
export type CleaningDialogState =
  | { readonly kind: "working"; readonly step: CleaningStep }
  | { readonly kind: "asking"; readonly lines: readonly CleaningLine[] }
  | { readonly kind: "refused"; readonly reason: string };

/**
 * The one dialog of Clear ME: the steps while the changes are worked out, then the question in the
 * same place, or why the region is left as it is. Nothing is written while it is up.
 *
 * Clear ME is there from the start and cannot be pressed until there is a question.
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
  steps,
  state,
  onAnswer,
}: {
  readonly steps: readonly CleaningStep[];
  readonly state: CleaningDialogState;
  /** Called once: whether the reader agreed. */
  readonly onAnswer: (agreed: boolean) => void;
}) {
  const title = {
    working: L("Working out the changes…"),
    asking: L("Clear the ME region?"),
    refused: L("The ME region was not changed"),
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
              {L("Clear ME")}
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
