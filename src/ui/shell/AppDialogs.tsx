import { L } from "@/core/localization/localization";
import { useStore } from "@/state/useStore";
import { projectQuestionStore } from "@/state/workspace/projects";
import { dismissAlert, workspaceStore } from "@/state/workspaceStore";
import { AlertDialog } from "@/ui/dialogs/AlertDialog";
import { ConfirmDialog } from "@/ui/dialogs/ConfirmDialog";
import { AboutDialog } from "@/ui/shell/AboutDialog";
import { UpdateDialogs } from "@/ui/shell/UpdateDialogs";

/**
 * What the app's own commands (`appMenuRows.ts`) put on the screen, in whichever tab they were
 * given in: the question before a project replaces the session, About, the update's offer, and the
 * alert that says why a command could not be done.
 *
 * @web-only upstream's app delegate shows its alerts and panels itself; here each tab is a page
 */
export function AppDialogs() {
  const { alert } = useStore(workspaceStore);
  const projectQuestion = useStore(projectQuestionStore).ask;
  return (
    <>
      <AlertDialog alert={alert} onDismiss={dismissAlert} />
      <UpdateDialogs />
      <AboutDialog />
      {/* @upstream ByteRipperApp/Workspace/AppDelegate+Projects.swift#AppDelegate.askToSaveSessionAsProject */}
      <ConfirmDialog
        open={projectQuestion !== undefined}
        title={L("Save the current session as a project?")}
        message={L(
          "Opening a project closes what is open now. Saved as a project, it can be opened again as it is."
        )}
        confirmLabel={L("Save…")}
        otherLabel={L("Don't Save")}
        onOther={() => projectQuestion?.("discard")}
        onConfirm={() => projectQuestion?.("save")}
        onCancel={() => projectQuestion?.("cancel")}
      />
    </>
  );
}
