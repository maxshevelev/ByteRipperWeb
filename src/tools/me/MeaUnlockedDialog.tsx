import { L } from "@/core/localization/localization";
import type { DescriptorInfo } from "@/firmware/uefi/descriptorInfo";
import { descriptorBiosAccess, descriptorMasters } from "@/tools/descriptorAccessTables";
import { type UnlockSummary, unlockChanges } from "@/tools/me/meaDescriptorUnlock";
import type { DetailTable } from "@/tools/toolDetail";
import { SeverityIcon } from "@/ui/dialogs/AlertDialog";
import { Dialog } from "@/ui/dialogs/Dialog";
import { TintedSymbol } from "@/ui/theme/TintedSymbol";
import { DetailTableHeading, DetailTableView } from "@/ui/toolPanel/ToolDetail";

/**
 * What Unlock FD has done: the change in the ME configuration, and the access rights as the
 * descriptor in the file now gives them. No row of these tables leads anywhere.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAUnlockedAlert.swift#MEAUnlockedAlert
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAUnlockedAlert.swift#MEAUnlockedAlert.make
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAUnlockedAlert.swift#MEAUnlockedAlert.block
 * @upstream-differs the plate every message of this app is told on, with the icon of its weight,
 * where upstream's is an `NSAlert` with the app's icon
 */
export function MeaUnlockedDialog({
  outcome,
  descriptor,
  onAnswer,
}: {
  readonly outcome: Pick<UnlockSummary, "eom" | "isInitialized">;
  /** Absent where the rights cannot be read back. */
  readonly descriptor: DescriptorInfo | undefined;
  /** Called once: whether the reader asked for the descriptor. */
  readonly onAnswer: (showsDescriptor: boolean) => void;
}) {
  const tables =
    descriptor === undefined
      ? []
      : [descriptorMasters(descriptor), descriptorBiosAccess(descriptor)].filter(
          (table): table is DetailTable => table !== undefined
        );
  return (
    <Dialog
      open
      title={L("Flash Descriptor Unlocked")}
      className="me-unlocked-dialog"
      onClose={() => onAnswer(false)}
    >
      <div className="dialog-body">
        <div className="dialog-alert">
          <SeverityIcon severity="success" />
          <div className="me-unlocked">
            <DetailTableHeading title={L("ME configuration")} symbol="gearshape" />
            {unlockChanges(outcome).map(({ text, isWarning }) =>
              isWarning ? (
                <p key={text} className="me-unlocked-warning">
                  <TintedSymbol
                    name="exclamationmark.triangle.fill"
                    color="var(--semantic-caution)"
                    label={L("Warning")}
                  />
                  <span>{text}</span>
                </p>
              ) : (
                <p key={text}>{text}</p>
              )
            )}
            {tables.length === 0 ? null : (
              <div className="me-unlocked-tables">
                {tables.map((table) => (
                  <DetailTableView key={table.title} table={table} />
                ))}
              </div>
            )}
            {/* No key named: it differs between the systems the app runs on. */}
            <p className="me-unlocked-undo">{L("The change can be undone.")}</p>
          </div>
        </div>
        <div className="dialog-actions">
          {/* First, so the keyboard is on it and Return closes: a second press after the
              question's own must not leave the panel. */}
          <button type="button" className="toolbar-button" onClick={() => onAnswer(false)}>
            {L("Close")}
          </button>
          <button type="button" className="toolbar-button" onClick={() => onAnswer(true)}>
            {L("Show Descriptor")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
