import { confirmStore } from "@/state/confirmStore";
import { useStore } from "@/state/useStore";
import { ConfirmDialog } from "@/ui/dialogs/ConfirmDialog";

/** Puts up the first question `askConfirm` is waiting on. */
export function ConfirmHost() {
  const asked = useStore(confirmStore).asked[0];
  return (
    <ConfirmDialog
      key={asked?.id ?? 0}
      open={asked !== undefined}
      title={asked?.title ?? ""}
      message={asked?.message ?? ""}
      confirmLabel={asked?.confirmLabel}
      destructive={asked?.destructive}
      otherLabel={asked?.otherLabel}
      onOther={() => asked?.other?.()}
      onConfirm={() => asked?.answer(true)}
      onCancel={() => asked?.answer(false)}
    />
  );
}
