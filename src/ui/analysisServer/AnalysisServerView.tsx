import { type CSSProperties, useEffect, useMemo } from "react";
import { TOPIC, topicLink } from "@/core/help/helpIds";
import { L } from "@/core/localization/localization";
import { writePlainText } from "@/platform/clipboard/richClipboard";
import {
  type CodeAnalysisSnapshot,
  codeAnalysisServerName,
  codeAnalysisStore,
} from "@/state/codeAnalysisStore";
import { useStore } from "@/state/useStore";
import { CODE_READINESS_SYMBOL, codeReadinessOf, codeReadinessWords } from "@/tools/toolRowMarks";
import type {
  AnalysisServerController,
  AnalysisServerMessage,
} from "@/ui/analysisServer/analysisServerController";
import { CatalogNodeCard } from "@/ui/analysisServer/CatalogNodeCard";
import { type CatalogRow, catalogFailureText } from "@/ui/analysisServer/catalogTree";
import {
  CodeNavigatorTable,
  DISCLOSURE_ROOM,
  type NavigatorRowModel,
  navigatorHeaderHeight,
} from "@/ui/code/CodeNavigatorTable";
import { navigatorMarkSide, useCodeFonts } from "@/ui/code/codeFonts";
import { HelpButton } from "@/ui/help/HelpButton";
import { openContextMenu } from "@/ui/shell/ContextMenu";
import { CodeBadgeIcon } from "@/ui/toolPanel/RowMarkIcon";
import { pressDefault } from "@/ui/toolPanel/ToolPanelPopover";

/**
 * The connection's state as the tab's top line says it, and as the message in the tree's place
 * does; empty until the shell has said it.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showState
 */
export function analysisServerWords({
  status,
  settings,
}: Pick<CodeAnalysisSnapshot, "status" | "settings">): {
  readonly line: string;
  readonly message: string;
} {
  if (status === undefined) return { line: "", message: "" };
  switch (status.state.kind) {
    case "local":
      return {
        line: L("No analysis server is connected: the analyses are kept on this PC."),
        message: L(
          "Connect to an analysis server in Settings ▸ Code Analysis to see its catalogue."
        ),
      };
    case "connecting": {
      const words = L("Connecting to the analysis server…");
      return { line: words, message: words };
    }
    case "connected": {
      const address = codeAnalysisServerName(settings);
      return {
        line: status.doubtful
          ? L("The analysis server's heartbeat is late: %1$@", address)
          : L("The analysis server is available: %1$@", address),
        message: "",
      };
    }
    default: {
      const words = L("The analysis server is not available. %1$@", status.state.reason);
      return { line: words, message: words };
    }
  }
}

const messageText = (message: AnalysisServerMessage, connection: string): string => {
  switch (message.kind) {
    case "connection":
      return connection;
    case "reading":
      return L("Reading the catalogue…");
    case "failure":
      return catalogFailureText(message.failure);
  }
};

/**
 * A row as the navigator's list draws it.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.outlineView
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogGroupCell
 */
export function catalogRowModel(
  row: CatalogRow,
  chosen: string | undefined,
  controller: AnalysisServerController
): NavigatorRowModel {
  const { node } = row;
  const module = node.kind.kind === "module" ? node.kind.module : undefined;
  const readiness = module === undefined ? undefined : codeReadinessOf(module.readiness);
  return {
    key: row.key,
    selected: row.key === chosen,
    level: row.depth + 1,
    cells: [
      {
        indent: row.depth * DISCLOSURE_ROOM,
        disclosure: node.isContainer
          ? {
              open: row.open,
              label: row.open ? L("Collapse") : L("Expand"),
              onToggle: () => controller.toggle(row),
            }
          : "room",
        mark: node.mark,
        text: node.title,
        quiet: node.isPlaceholder,
        tooltip: node.detail,
        // The readiness circle after a module's name; no (i).
        accessory:
          readiness === undefined ? undefined : (
            <CodeBadgeIcon
              symbol={CODE_READINESS_SYMBOL[readiness]}
              label={codeReadinessWords(readiness)}
            />
          ),
      },
    ],
    onChoose: () => controller.choose(row.key),
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.openClickedModule
    onOpen: module === undefined ? undefined : () => controller.openCode(module.module),
    // help: window.analysis-server.row-menu
    // A right click on a row: its name to copy, and a module's code to open.
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.menuNeedsUpdate
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.copyNameFromMenu
    onContextMenu: node.isPlaceholder
      ? undefined
      : (event) =>
          openContextMenu(event, [
            // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.openChosenFromMenu
            ...(module === undefined
              ? []
              : [
                  {
                    label: L("Open with Code"),
                    onSelect: () => {
                      // The row becomes the one chosen, as a double click makes it: its card is
                      // where the load shows.
                      controller.choose(row.key);
                      controller.openCode(module.module);
                    },
                  },
                  { kind: "separator" as const },
                ]),
            { label: L("Copy Name"), onSelect: () => void writePlainText(node.name) },
          ]),
  };
}

/**
 * The Analysis Server tab's content: the connection's state with a way to Settings, and the
 * catalogue as a tree on the left with the card of the row chosen on the right. The list is the
 * code navigator's own.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.loadView
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.zoomChanged
 */
// help: window.analysis-server
export function AnalysisServerView({
  controller,
  onSettings,
}: {
  readonly controller: AnalysisServerController;
  /** Settings ▸ Code Analysis, which the page shows. */
  readonly onSettings: () => void;
}) {
  const state = useStore(controller.store);
  const words = analysisServerWords(useStore(codeAnalysisStore));
  const fonts = useCodeFonts();
  useEffect(() => controller.refresh(), [controller]);
  // Made again only when the tree or the choice changes: the motion plays each change of the rows.
  const rows = useMemo(
    () => state.rows.map((row) => catalogRowModel(row, state.chosen, controller)),
    [state.rows, state.chosen, controller]
  );
  const message = state.message;
  return (
    <section
      className="analysis-server"
      aria-label={L("Analysis Server")}
      style={
        {
          "--code-body-size": `${fonts.bodySize}px`,
          "--code-nav-size": `${fonts.navigatorSize}px`,
          "--code-nav-row": `${fonts.navigatorRow}px`,
          "--code-nav-header": `${navigatorHeaderHeight(fonts.navigatorRow)}px`,
          "--code-nav-mark": `${navigatorMarkSide(fonts.navigatorSize)}px`,
        } as CSSProperties
      }
    >
      <header className="analysis-server-head">
        <span className="analysis-server-state" role="status">
          {words.line}
        </span>
        {/* help: window.analysis-server.settings */}
        <button
          type="button"
          className="toolbar-button"
          onClick={onSettings}
          title={L("Opens Settings ▸ Code Analysis, where the server and its token are set")}
        >
          {L("Settings…")}
        </button>
        <HelpButton link={topicLink(TOPIC.codeAnalyses)} shape="inline" />
      </header>
      {/* The dock lies over the tree and the card, or the message in their place; the state line
        stays above it. */}
      <div className="analysis-server-body" data-dock-over="">
        {/* Kept while a message stands in its place: the scroll is where it was. */}
        {/* Return, in the tree or on the card, opens the module chosen: the card's button is the
          default one. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the button is the key's, and has it */}
        <div
          className="analysis-server-split"
          data-hidden={message === undefined ? undefined : ""}
          onKeyDown={pressDefault}
        >
          <div className="code-navigator catalog-tree">
            <CodeNavigatorTable
              rows={rows}
              columns={[{ title: L("Catalogue") }]}
              label={L("Catalogue")}
              keepVisible={state.reveal}
              onArrow={(step) => controller.walk(step)}
              onSideArrow={(right) => controller.side(right)}
            />
          </div>
          <CatalogNodeCard
            card={state.card}
            openingModule={state.openingModule}
            onOpenCode={(module) => controller.openCode(module)}
          />
        </div>
        {message === undefined ? null : (
          <p className="analysis-server-message">{messageText(message, words.message)}</p>
        )}
      </div>
    </section>
  );
}
