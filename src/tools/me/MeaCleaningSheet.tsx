import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from "react";
import { L } from "@/core/localization/localization";
import { CleaningMark } from "@/tools/me/MeaCleaningMark";
import type { MEACleaningWizard, WizardBlock, WizardChoice } from "@/tools/me/meaCleaningWizard";
import { SeverityIcon } from "@/ui/dialogs/AlertDialog";
import { Dialog, dropHeldReturn } from "@/ui/dialogs/Dialog";

/**
 * The dialog of Clear ME: draws what `MEACleaningWizard` says, in two columns. More text than fits
 * scrolls, the title and the buttons staying on screen; the top edge stands where it is from page to
 * page.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.init
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.wizard
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.present
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.cancel
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.back
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.action
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.scroll
 * @upstream-differs the icon beside the title is the one of the question's weight, as on every plate
 *   of this app, where upstream's alerts have the app's icon
 */
export function MeaCleaningSheet({
  wizard,
  onChange,
  onChooseFile,
  onEnd,
}: {
  readonly wizard: MEACleaningWizard;
  /** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.update */
  readonly onChange: (change: (wizard: MEACleaningWizard) => MEACleaningWizard) => void;
  /** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.onChooseFile */
  readonly onChooseFile: () => void;
  /**
   * Called when the dialog is closed: whether the reader agreed to the wizard's plan.
   *
   * @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.onEnd
   */
  readonly onEnd: (agreed: boolean) => void;
}) {
  const { screen, page, isLast } = wizard;
  const body = useRef<HTMLDivElement>(null);
  const agree = useRef<HTMLButtonElement>(null);

  const press = () => {
    if (!screen.isReady) return;
    if (isLast) onEnd(true);
    else onChange((now) => now.goOn());
  };

  // A new page opens at its top; a choice on a page must not make it jump.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page is what the scroll follows
  useLayoutEffect(() => {
    if (body.current !== null) body.current.scrollTop = 0;
  }, [page]);

  // The default button has the keyboard on a page that can go on, and the text on one that cannot
  // yet: a button that went dim would leave the keyboard with nothing. Within a page the keyboard
  // stays on the choice or the file button it is on.
  const { isReady } = screen;
  const held = useRef<typeof page>(undefined);
  useEffect(() => {
    const isNewPage = held.current !== page;
    held.current = page;
    const focused = document.activeElement;
    if (!isNewPage && focused?.closest(".me-wizard-body *") != null) return;
    if (isReady) agree.current?.focus();
    else if (isNewPage) body.current?.focus();
  }, [page, isReady]);

  // Return is the default button's from anywhere but another button of the row.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (dropHeldReturn(event) || event.key !== "Enter" || !isReady) return;
    if ((event.target as Element).closest(".dialog-actions") !== null) return;
    event.preventDefault();
    press();
  };

  const blocks = (list: readonly WizardBlock[]) => (
    <Blocks
      blocks={list}
      onChoose={(choice) => onChange((now) => now.choose(choice))}
      onChooseFile={onChooseFile}
    />
  );
  return (
    <Dialog
      open
      title={screen.title}
      className="me-wizard"
      icon={
        <SeverityIcon
          severity={
            screen.action === undefined ? "problem" : isLast && isReady ? "caution" : "info"
          }
        />
      }
      subtitle={
        screen.trail.length === 0 ? undefined : (
          <Trail steps={screen.trail} current={screen.current} />
        )
      }
      onClose={() => onEnd(false)}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Return for the whole dialog, as a default button's key is */}
      <div className="me-wizard-page" onKeyDown={onKeyDown}>
        <div ref={body} className="me-wizard-body" tabIndex={-1}>
          {screen.intro === undefined ? null : <p className="me-wizard-intro">{screen.intro}</p>}
          <div className="me-wizard-columns">
            <div className="me-wizard-column">{blocks(screen.left)}</div>
            <div className="me-wizard-column">{blocks(screen.right)}</div>
          </div>
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="toolbar-button me-wizard-cancel"
            onClick={() => onEnd(false)}
          >
            {screen.action === undefined ? L("Close") : L("Cancel")}
          </button>
          {screen.hasBack ? (
            <button
              type="button"
              className="toolbar-button"
              onClick={() => onChange((now) => now.goBack())}
            >
              {L("Back")}
            </button>
          ) : null}
          {screen.action === undefined ? null : (
            <button
              type="button"
              ref={agree}
              className="toolbar-button is-default"
              disabled={!isReady}
              onClick={press}
            >
              {screen.action}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.trail */
function Trail({
  steps,
  current,
}: {
  readonly steps: readonly string[];
  readonly current: number;
}) {
  return (
    <ol className="me-wizard-trail">
      {steps.map((step, index) => (
        <li key={step} aria-current={index === current ? "step" : undefined}>
          {step}
        </li>
      ))}
    </ol>
  );
}

interface BlocksProps {
  readonly blocks: readonly WizardBlock[];
  readonly onChoose: (choice: WizardChoice) => void;
  readonly onChooseFile: () => void;
}

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.column */
function Blocks({ blocks, ...actions }: BlocksProps) {
  return blocks.map((block, index) => (
    // The one file button moves down as lines come over it, and keeps the keyboard on its way.
    // biome-ignore lint/suspicious/noArrayIndexKey: the other blocks have no name but their place
    <Block key={block.kind === "fileButton" ? "file" : index} block={block} {...actions} />
  ));
}

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEACleaningSheet.swift#MEACleaningSheet.view */
function Block({
  block,
  onChoose,
  onChooseFile,
}: Omit<BlocksProps, "blocks"> & { readonly block: WizardBlock }) {
  switch (block.kind) {
    case "heading":
    case "title":
      return <h3 className={`me-wizard-${block.kind}`}>{block.text}</h3>;
    case "text":
    case "note":
    case "file":
      return <p className={`me-wizard-${block.kind}`}>{block.text}</p>;
    case "row":
      return (
        <div className="me-clean-row" data-mark={block.mark}>
          <CleaningMark mark={block.mark} />
          <span>{block.text}</span>
        </div>
      );
    case "setting":
      return (
        <div className="me-wizard-setting">
          <span>{block.name}</span>
          <span>{block.purpose}</span>
        </div>
      );
    case "choice":
      return (
        <label className="me-wizard-choice">
          <input
            type="radio"
            name="me-wizard-choice"
            checked={block.isOn}
            onChange={() => onChoose(block.choice)}
          />
          {block.text}
        </label>
      );
    case "fileButton":
      return (
        <button type="button" className="toolbar-button me-wizard-choose" onClick={onChooseFile}>
          {block.text}
        </button>
      );
    case "under":
      return (
        <div className="me-wizard-under">
          <Blocks blocks={block.blocks} onChoose={onChoose} onChooseFile={onChooseFile} />
        </div>
      );
  }
}
