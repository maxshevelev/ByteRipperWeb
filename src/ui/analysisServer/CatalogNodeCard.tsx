import type { CatalogModuleState } from "@/core/codeAnalysis/catalogModuleOpening";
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
 * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.render
 */
// help: window.analysis-server.card
export function CatalogNodeCard({
  card,
  onOpenCode,
}: {
  readonly card: AnalysisServerCard | undefined;
  /**
   * Opens the module's code; without it nothing opens from here, and the button is disabled.
   *
   * @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard.onOpenCode
   */
  readonly onOpenCode?: ((module: string) => void) | undefined;
}) {
  const { bodySize } = useCodeFonts();
  const content = card === undefined ? undefined : catalogCard(card.node, card.parent);
  if (card === undefined || content === undefined) {
    return (
      <section className="catalog-card">
        <p className="catalog-card-hint">
          {L(
            "Choose a board, a firmware or a module to see what it is. Double-click a module to open its code."
          )}
        </p>
      </section>
    );
  }
  const { listed, read } = card;
  const module = card.node.kind.kind === "module" ? card.node.kind.module.module : undefined;
  const fields =
    listed === undefined
      ? content.fields
      : [...content.fields, { label: L("Listed under"), value: foundIn(listed.ids, listed.roots) }];
  return (
    <section className="catalog-card" aria-label={content.title}>
      <div className="catalog-card-body">
        <h2 className="catalog-card-title">
          <CardMark mark={content.mark} size={bodySize + 2} />
          <span>{content.title}</span>
        </h2>
        <DetailFields fields={fields.map((field) => ({ ...field, tone: "standard" }))} />
        {content.sentence === undefined ? null : <p>{content.sentence}</p>}
        {module === undefined ? null : (
          <div className="catalog-card-open">
            {/* The default button, as the module popover's: it wears the accent colour, and Return
              in the tree opens the module chosen. */}
            {/* help: window.analysis-server.card.open */}
            <ToolPanelPopoverAction
              title={L("Open with Code")}
              tooltip={L("Opens the module's code, read from the analysis server")}
              disabled={onOpenCode === undefined || read?.opens !== "ready"}
              onClick={() => onOpenCode?.(module)}
            />
            <p>{openingNote(read)}</p>
          </div>
        )}
      </div>
      {module === undefined ? null : (
        <CodeDescriptionReader
          key={module}
          markdown={read?.description}
          loaded={read !== undefined}
        />
      )}
    </section>
  );
}
