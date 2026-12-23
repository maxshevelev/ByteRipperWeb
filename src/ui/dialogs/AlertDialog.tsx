import { L } from "@/core/localization/localization";
import type { Alert } from "@/state/workspaceStore";
import { type MessageSeverity, severityIcon } from "@/ui/dialogs/alertOutcomeIcon";
import { Dialog } from "@/ui/dialogs/Dialog";
import { TintedSymbol } from "@/ui/theme/TintedSymbol";

/**
 * A problem, told in the way upstream tells one: a title, a message, and a
 * button that says the reader has seen it.
 *
 * It is modal, and that is the point rather than a side effect. A message that
 * a file could not be opened belongs to the act that could not be completed —
 * it is not a line to be read later, beside whatever else the window is saying.
 * Upstream presents an `NSAlert` and waits; here `<dialog>` blocks the window
 * and holds the focus, so the next keystroke cannot go to a dump whose file
 * failed to open.
 *
 * One button, not two. There is nothing to cancel — the work has already
 * failed — and a pair of buttons on a message that reports a fact invents a
 * decision that nobody has.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.presentAlert
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.presentModal
 * An alert that says how an operation ended wears its icon — a green check for
 * what was done, a red octagon for what was refused — beside the message; one
 * that only informs wears the information circle, and one that asks before
 * going on the caution triangle.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.presentSheetAlert
 * @upstream-differs `alertStyle` has no CSS counterpart; every alert is the
 * same plate, where upstream draws a critical one for `presentError`, and the
 * icon sits in the plate's own row rather than in a system alert's corner
 */
export interface AlertDialogProps {
  readonly alert: Alert | undefined;
  readonly onDismiss: () => void;
}

export function AlertDialog({ alert, onDismiss }: AlertDialogProps) {
  return (
    <Dialog open={alert !== undefined} title={alert?.title ?? ""} onClose={onDismiss}>
      <div className="dialog-body">
        <div className="dialog-alert">
          <SeverityIcon
            severity={alert?.outcome ?? (alert?.choice === undefined ? "info" : "caution")}
          />
          <p className="dialog-message">{alert?.message ?? ""}</p>
        </div>
        <div className="dialog-actions">
          {/*
            The first focusable element in the dialog, so `<dialog>`'s own focus
            lands here: a Return pressed out of habit is the one that dismisses
            the alert, which is the only thing there is to do with it.
          */}
          {alert?.choice === undefined ? (
            <button type="button" className="toolbar-button" onClick={onDismiss}>
              {L("OK")}
            </button>
          ) : (
            <>
              {/* Going on is the risk, so Cancel — or OK — is first and the default. */}
              <button type="button" className="toolbar-button" onClick={onDismiss}>
                {alert.choice.dismiss ?? L("Cancel")}
              </button>
              <button
                type="button"
                className="toolbar-button is-destructive"
                onClick={() => alert.choice?.answer(true)}
              >
                {alert.choice.button}
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** The icon of how serious a message is, beside it: every message and confirmation wears one. */
export function SeverityIcon({ severity }: { readonly severity: MessageSeverity }) {
  const { name, color } = severityIcon(severity);
  return <TintedSymbol name={name} color={color} className="dialog-alert-icon" />;
}
