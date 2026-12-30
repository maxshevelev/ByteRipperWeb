import { L } from "@/core/localization/localization";
import type { WizardMark } from "@/tools/me/meaCleaningWizard";
import { TintedSymbol } from "@/ui/theme/TintedSymbol";

/**
 * The sign before a line of Clear ME's and Unlock FD's dialogs.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.row
 */
export function CleaningMark({ mark }: { readonly mark: WizardMark }) {
  return <span className="me-clean-mark">{signOf(mark)}</span>;
}

function signOf(mark: WizardMark) {
  switch (mark) {
    case "info":
      return <TintedSymbol name="info.circle.fill" color="var(--text-muted)" />;
    case "warning":
      return (
        <TintedSymbol
          name="exclamationmark.triangle.fill"
          color="var(--semantic-caution)"
          label={L("Warning")}
        />
      );
    case "done":
      return <TintedSymbol name="checkmark" color="var(--text-muted)" />;
    case "failed":
      return <TintedSymbol name="xmark" color="var(--semantic-bad)" />;
    case "running":
      return <span className="microcode-spinner" role="presentation" />;
    case "waiting":
      return <span className="me-clean-later" />;
  }
}
