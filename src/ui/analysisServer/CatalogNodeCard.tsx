import { useEffect, useState } from "react";
import type { CatalogModuleState } from "@/core/codeAnalysis/catalogModuleOpening";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { L } from "@/core/localization/localization";
import { CODE_READINESS_SYMBOL, codeReadinessWords } from "@/tools/toolRowMarks";
import type { AnalysisServerCard } from "@/ui/analysisServer/analysisServerController";
import {
  type CatalogCardContent,
  catalogCard,
  catalogModuleWords,
  foundIn,
} from "@/ui/analysisServer/catalogTree";
import { CodeDescriptionReader } from "@/ui/code/CodeDescriptionReader";
import { CodeNavigatorMark } from "@/ui/code/CodeNavigatorTable";
import { useCodeFonts } from "@/ui/code/codeFonts";
import { DescriptionLanguageButton } from "@/ui/code/DescriptionLanguageButton";
import { DescriptionLanguage, useDescriptionLanguage } from "@/ui/toolPanel/descriptionLanguage";
import { CodeBadgeIcon } from "@/ui/toolPanel/RowMarkIcon";
import { DetailFields } from "@/ui/toolPanel/ToolDetail";
import { ToolPanelPopoverAction } from "@/ui/toolPanel/ToolPanelPopover";

/**
 * Why the module's code cannot be opened from here; nothing while it can, or is not known yet.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.check
 */
const openingNote = (read: CatalogModuleState | undefined): string =>
  read === undefined || read.opens === "ready" ? "" : catalogModuleWords({ kind: read.opens });

function CardMark({ mark, size }: { readonly mark: CatalogCardContent["mark"]; size: number }) {
  return mark.kind === "look" ? (
    <CodeNavigatorMark mark={mark.look} />
  ) : (
    <CodeBadgeIcon
      symbol={CODE_READINESS_SYMBOL[mark.readiness]}
      label={codeReadinessWords(mark.readiness)}
      size={size}
    />
  );
}

/**
 * The module's code is being loaded and its panel made: a bar beside the button, once that has
 * taken a moment.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.setOpeningCode
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.showsOpeningBar
 */
function OpeningBar({ shownAfter }: { readonly shownAfter: number }) {
  const [shown, setShown] = useState(shownAfter <= 0);
  useEffect(() => {
    if (shownAfter <= 0) return;
    const reveal = setTimeout(() => setShown(true), shownAfter * 1000);
    return () => clearTimeout(reveal);
  }, [shownAfter]);
  if (!shown) return null;
  return (
    <span
      className="code-work-strip"
      role="progressbar"
      aria-label={L("Loading the module's code")}
      title={L("Loading the module's code")}
      data-indeterminate=""
    >
      <span className="code-work-fill" />
    </span>
  );
}

/**
 * The right side of the Analysis Server tab: what the node chosen in the catalogue is. A board's
 * models and firmware; a firmware's version, kind, chip and how far its modules are reviewed; a
 * module's readiness, where it is listed, its description, and the way to its code. With nothing
 * chosen, a line says what to do.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.init
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.show
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.setField
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.setCode
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.setDescription
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.refreshDescription
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.chooseLanguage
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.render
 */
// help: window.analysis-server.card
export function CatalogNodeCard({
  card,
  openingModule,
  openingShownAfter = 0.3,
  offersCode = true,
  onOpenCode,
}: {
  readonly card: AnalysisServerCard | undefined;
  /** The module whose code is being opened, on this card or another. */
  readonly openingModule?: string | undefined;
  /**
   * How many seconds a load goes on before the bar shows, as the code panel's.
   *
   * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.openingShownAfter
   */
  readonly openingShownAfter?: number;
  /**
   * Whether the server gives modules to open: where it says it does not, the card has neither the
   * button nor a word on why.
   *
   * @web-only the owner's decision of 2026-12-31; agreed with upstream, which does not have it yet
   */
  readonly offersCode?: boolean;
  /**
   * Opens the module's code; without it nothing opens from here, and the button is disabled.
   *
   * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.onOpenCode
   */
  readonly onOpenCode?: ((module: string) => void) | undefined;
}) {
  const { bodySize } = useCodeFonts();
  const wanted = useDescriptionLanguage();
  const content = card === undefined ? undefined : catalogCard(card.node, card.parent);
  if (card === undefined || content === undefined) {
    return (
      <section className="catalog-card">
        <p className="catalog-card-hint">
          {offersCode
            ? L(
                "Choose a board, a firmware or a module to see what it is. Double-click a module to open its code."
              )
            : L("Choose a board, a firmware or a module to see what it is.")}
        </p>
      </section>
    );
  }
  const { listed, read } = card;
  const module = card.node.kind.kind === "module" ? card.node.kind.module.module : undefined;
  // @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.isOpeningCode
  const isOpening = module !== undefined && module === openingModule;
  const fields =
    listed === undefined
      ? content.fields
      : [...content.fields, { label: L("Listed under"), value: foundIn(listed.ids, listed.roots) }];
  return (
    <section className="catalog-card" aria-label={content.title}>
      <div className="catalog-card-body">
        <h2 className="catalog-card-title">
          <CardMark mark={content.mark} size={bodySize + 2} />
          <span className="catalog-card-name">{content.title}</span>
          {read?.description === undefined ? null : (
            <DescriptionLanguageButton
              texts={read.description}
              shown={DescriptionTexts.language(read.description, wanted)}
              onChoose={DescriptionLanguage.choose}
            />
          )}
        </h2>
        <DetailFields fields={fields.map((field) => ({ ...field, tone: "standard" }))} />
        {content.sentence === undefined ? null : <p>{content.sentence}</p>}
        {module === undefined || !offersCode ? null : (
          <div className="catalog-card-open">
            {/* The default button, as the module popover's: it wears the accent colour, and Return
              in the tree opens the module chosen. */}
            {/* help: window.analysis-server.card.open */}
            <ToolPanelPopoverAction
              title={L("Open with Code")}
              tooltip={L("Opens the module's code, read from the analysis server")}
              disabled={onOpenCode === undefined || read?.opens !== "ready" || isOpening}
              onClick={() => onOpenCode?.(module)}
            />
            {isOpening ? <OpeningBar key={module} shownAfter={openingShownAfter} /> : null}
            <p>{openingNote(read)}</p>
          </div>
        )}
      </div>
      {module === undefined ? null : (
        <CodeDescriptionReader key={module} texts={read?.description} loaded={read !== undefined} />
      )}
    </section>
  );
}
