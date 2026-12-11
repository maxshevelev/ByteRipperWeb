import { Fragment } from "react";
import { L } from "@/core/localization/localization";
import type { MicrocodeVendor } from "@/tools/fit/microcodeCatalogue";
import { type FITProcessorGroup, processorGroups } from "@/tools/fit/processorNames";
import { ToolPanelInfoButton } from "@/ui/toolPanel/ToolPanelInfoButton";
import {
  ToolPanelPopover,
  ToolPanelPopoverProse,
  ToolPanelPopoverScrolling,
} from "@/ui/toolPanel/ToolPanelPopover";

/**
 * The processors behind one CPUID of a microcode, where a reader of the FIT
 * panel or the microcode form asks for them: a popover off the `ⓘ` after the
 * CPUID, beside it.
 *
 * They are not rows of the tree, because they are not part of the update — only
 * what a published table of brand names says about who runs it. The shape is
 * every information popover's (`ToolPanelPopover`): the CPUID as the title;
 * under it, what the table says of its group — the code names, the product
 * families, the cores, the stepping, the segments; then the models with the
 * S-SPECs they were sold under. A CPUID of several groups says each over its own
 * models instead: two groups may share a code name, and a head that listed both
 * would not say whose models are whose. All of it is text to select and copy,
 * the title too.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover.group
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover.show
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover.loadView
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover.isShown
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover.close
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover.popoverDidClose
 * @upstream-differs a React component over the shared `ToolPanelPopover`, rendered by its owner
 * while it is open — which is being shown — and closed by its owner stopping, rather than a
 * controller presented off a view and let go of when its popover closes
 */
export function FitProcessorsPopover({
  group,
  anchor,
  onClose,
}: {
  readonly group: FITProcessorGroup;
  /** The `ⓘ` the reader clicked. */
  readonly anchor: HTMLElement | null;
  readonly onClose: () => void;
}) {
  // The CPUIDs its microcode also serves (the update's extended signature
  // table) are said under what the table says of the group.
  // help: fit.processors
  const shared =
    group.sharesMicrocodeWith.length === 0
      ? ""
      : L("Same microcode as %1$@", group.sharesMicrocodeWith.join(", "));
  const note = [group.notes.length === 1 ? group.notes[0] : "", shared]
    .filter((one) => one !== undefined && one.length > 0)
    .join("\n");
  return (
    <ToolPanelPopover anchor={anchor} title={L("CPUID %1$@", group.cpuid)} onClose={onClose}>
      {note.length === 0 ? null : <ToolPanelPopoverProse text={note} said={false} />}
      <ToolPanelPopoverScrolling>
        <ProcessorList group={group} />
      </ToolPanelPopoverScrolling>
    </ToolPanelPopover>
  );
}

/**
 * The list: a model in the body's weight with its S-SPECs quieter after it, a
 * group's names in the weight of a heading with its note quieter under them,
 * and the line that says nothing is known quiet throughout.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover.list
 */
function ProcessorList({ group }: { readonly group: FITProcessorGroup }) {
  return (
    <div className="fit-processors">
      {group.lines.map((line, index) => (
        // The lines are the group's, rebuilt whole with it: their place is their identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <Fragment key={index}>
          {line.kind === "family" ? (
            <div className="fit-processors-family" data-first={index === 0 ? "" : undefined}>
              <div className="fit-processors-family-name">{line.text}</div>
              {line.detail.length === 0 ? null : (
                <div className="fit-processors-family-note">{line.detail}</div>
              )}
            </div>
          ) : (
            <div
              className="fit-processors-line"
              data-unknown={line.kind === "unknown" ? "" : undefined}
            >
              {line.text}
              {line.detail.length === 0 ? null : (
                <span className="fit-processors-detail">
                  {"   "}
                  {line.detail}
                </span>
              )}
            </div>
          )}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * The `ⓘ` that opens the popover, wherever a CPUID has one: the panel's own (i)
 * (`ToolPanelInfoButton`), as a module's is in the UEFI tree, between the
 * CPUID and its code names.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDPlate.infoButtons
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDTextView.infoRoom
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolViewController.swift#FITCPUIDTextView.infoLine
 * @upstream-differs the button stands in the line's own text, where upstream's is laid over the
 * room an empty attachment keeps for it in a text view
 */
export function ProcessorsInfoMark({
  onOpen,
  inert = false,
}: {
  readonly onOpen: (anchor: HTMLElement) => void;
  /** A line fading out: drawn, but no stop for the keyboard. */
  readonly inert?: boolean;
}) {
  return (
    <ToolPanelInfoButton
      name={L("Processors")}
      tooltip={L("Show the processors with this CPUID")}
      onOpen={onOpen}
      inert={inert}
    />
  );
}

/**
 * The processors behind a catalogue entry's CPUID, where the table of brand
 * names knows any: nothing for a CPUID it does not, and for a vendor it is not
 * about.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITProcessorsPopover.swift#FITProcessorsPopover.group
 */
export function catalogueProcessorGroup(
  cpuid: number | undefined,
  vendor: MicrocodeVendor
): FITProcessorGroup | undefined {
  if (vendor !== "Intel" || cpuid === undefined) return undefined;
  const [group] = processorGroups([cpuid]);
  return group === undefined || group.codeNames.length === 0 ? undefined : group;
}
