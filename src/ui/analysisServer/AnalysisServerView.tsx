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
import { GearButton } from "@/ui/settings/GearButton";
import { openContextMenu } from "@/ui/shell/ContextMenu";
import { CodeBadgeIcon } from "@/ui/toolPanel/RowMarkIcon";
import { pressDefault } from "@/ui/toolPanel/ToolPanelPopover";

/**
 * The connection's state as the tab's top line says it, and as the message in the tree's place
 * does; empty until the shell has said it. The mark stands before the line: a green tick while the
 * server answers, an amber one while its heartbeat is late, a red cross while it does not answer.
 * The ByteRipper server goes by its name, not by an address.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.showState
 */
export function analysisServerWords({
  status,
  settings,
}: Pick<CodeAnalysisSnapshot, "status" | "settings">): {
  readonly line: string;
  readonly message: string;
  readonly mark?: ServerMark;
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
      const ours = settings?.choice === "byteripper";
      if (status.doubtful) {
        return {
          line: ours
            ? L("ByteRipper server's heartbeat is late")
            : L("The analysis server's heartbeat is late: %1$@", address),
          message: "",
          mark: "caution",
        };
      }
      return {
        line: ours
          ? L("ByteRipper server is available")
          : L("The analysis server is available: %1$@", address),
        message: "",
        mark: "good",
      };
    }
    default: {
      const words = L("The analysis server is not available. %1$@", status.state.reason);
      return { line: words, message: words, mark: "bad" };
    }
  }
}

type ServerMark = "good" | "caution" | "bad";

/** What is cut out of each mark's disc. */
const MARK_CUT: Record<ServerMark, string> = {
  good: "M4.6 8.3 7 10.7 11.4 5.6",
  caution: "M8 4.2V8.9M8 11.6V11.65",
  bad: "M5.5 5.5 10.5 10.5M10.5 5.5 5.5 10.5",
};

/**
 * The sign before the line.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.stateIcon
 * @upstream-differs a drawing of this edition's own, where upstream names the system's symbols
 */
function StateMark({ mark }: { readonly mark: ServerMark }) {
  return (
    <svg
      className="analysis-server-mark"
      data-mark={mark}
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <path
        d={MARK_CUT[mark]}
        fill="none"
        stroke="var(--shell-tab-surface)"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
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
  controller: AnalysisServerController,
  offersCode = true
): NavigatorRowModel {
  const { node } = row;
  const module = node.kind.kind === "module" ? node.kind.module : undefined;
  // The module whose code the row opens; none where the server gives no modules.
  const opens = offersCode ? module?.module : undefined;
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
    onOpen: opens === undefined ? undefined : () => controller.openCode(opens),
    // help: window.analysis-server.row-menu
    // A right click on a row: its name to copy, and a module's code to open.
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.menuNeedsUpdate
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.fill
    // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.copyNameFromMenu
    onContextMenu: node.isPlaceholder
      ? undefined
      : (event) =>
          openContextMenu(event, [
            // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.openChosenFromMenu
            ...(opens === undefined
              ? []
              : [
                  {
                    label: L("Open with Code"),
                    onSelect: () => {
                      // The row becomes the one chosen, as a double click makes it: its card is
                      // where the load shows.
                      controller.choose(row.key);
                      controller.openCode(opens);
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
  const location = useStore(codeAnalysisStore);
  const words = analysisServerWords(location);
  const offersCode = location.status?.withholdsModules !== true;
  const fonts = useCodeFonts();
  useEffect(() => controller.refresh(), [controller]);
  // Made again only when the tree or the choice changes: the motion plays each change of the rows.
  const rows = useMemo(
    () => state.rows.map((row) => catalogRowModel(row, state.chosen, controller, offersCode)),
    [state.rows, state.chosen, controller, offersCode]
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
      {/* The tab's title line, a dump pane's header: one line, a long reason cut and whole in the
        tooltip and in the message. A panel and its shade lie over it too.
        @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.stateLine */}
      <header className="analysis-server-head" title={words.line}>
        {words.mark === undefined ? null : <StateMark mark={words.mark} />}
        <span className="analysis-server-state" role="status">
          {words.line}
        </span>
        {/* help: window.analysis-server.settings */}
        <GearButton
          label={L("Settings")}
          title={L("Opens Settings ▸ Code Analysis, where the server and its token are set")}
          onClick={onSettings}
        />
        <HelpButton link={topicLink(TOPIC.codeAnalyses)} shape="inline" />
      </header>
      <div className="analysis-server-body">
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
            offersCode={offersCode}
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
