import { useEffect, useMemo, useState } from "react";
import { TOPIC, topicLink } from "@/core/help/helpIds";
import {
  APP_LANGUAGES,
  languageOwnName,
  resolveLanguage,
  storedLanguageChoice,
} from "@/core/localization/appLanguage";
import { currentLanguage, L } from "@/core/localization/localization";
import type { ByteDecoder } from "@/core/text/byteDecoder";
import { BYTE_DECODERS } from "@/core/text/byteDecoderRegistry";
import { friendlySize } from "@/core/text/byteSize";
import { inDesktopShell } from "@/platform/desktop/desktopFiles";
import { WORD_SIZES, wordSizeTitle } from "@/render/hexGrid/hexLayout";
import { agentService } from "@/state/agent/agentService";
import { codeAnalysisStore } from "@/state/codeAnalysisStore";
import {
  APP_THEMES,
  CODE_LINE_SPACING_RANGE,
  COMMENT_SIZE_OFFSET_RANGE,
  FONT_SIZE_RANGE,
  FONT_SIZE_STEP,
  GROUPING_GAP_CHOICES,
  groupingGapFrom,
  ROW_HEIGHT_SCALE_RANGE,
  resetTextDecoding,
  SYSTEM_FONT,
  setAppearance,
  setCodeLineSpacing,
  setCommentFont,
  setLanguage,
  setRestoresWorkspace,
  setTextDecoding,
  setTheme,
  settingsStore,
  setUndoLimits,
  themeFrom,
  themeTitle,
  UNDO_HISTORY_CHOICES_MIB,
  UNDO_STEP_CHOICES,
  undoHistoryMiBFrom,
  undoStepsFrom,
  wordSizeFrom,
} from "@/state/settingsStore";
import { setSendsUsageStatistics, usageStatisticsStore } from "@/state/usageStatistics";
import { useStore } from "@/state/useStore";
import {
  decoderFor,
  setConfirmShiftingEdits,
  setGroupingGap,
  setLayout,
  setWordSize,
  workspaceStore,
} from "@/state/workspaceStore";
import { Dialog } from "@/ui/dialogs/Dialog";
import { HelpButton } from "@/ui/help/HelpButton";
import { AgentTab } from "@/ui/settings/AgentTab";
import { CodeAnalysisTab } from "@/ui/settings/CodeAnalysisTab";
import { FavoritesTab } from "@/ui/settings/FavoritesTab";
import { allFontFamilies, monospacedFontFamilies } from "@/ui/settings/fontFamilies";
import { SettingsTabGlyph } from "@/ui/settings/SettingsTabGlyph";
import { ShortcutsTab } from "@/ui/settings/ShortcutsTab";
import {
  formatFontSize,
  formatScale,
  formatSizeOffset,
  formatSpacing,
  groupingGapTitle,
  placeholderProblem,
  snapCodeLineSpacing,
  snapRowHeightScale,
} from "@/ui/settings/settingsText";

export type SettingsTab =
  | "general"
  | "view"
  | "shortcuts"
  | "textDecoding"
  | "favorites"
  | "agent"
  | "codeAnalysis";

/**
 * The tabs, in upstream's toolbar order, built when the dialog is drawn. File
 * Types is not among them: which application opens a file is the operating
 * system's to decide rather than a web page's.
 *
 * **A function, not a constant.** `L` at module scope is read once, when the
 * module loads, and would keep the language the page started in — which is the
 * one mistake `Design/LOCALIZATION.md` names by hand, and this tab strip is
 * where it was made.
 */
const tabs = (): readonly { readonly id: SettingsTab; readonly label: string }[] => [
  { id: "general", label: L("General") },
  { id: "view", label: L("View", { context: "settings" }) },
  // @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.shortcutsItemID
  // @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.shortcutsController
  { id: "shortcuts", label: L("Shortcuts") },
  { id: "textDecoding", label: L("Text Decoding") },
  { id: "favorites", label: L("Search Patterns") },
  // Only where the shell can serve one: the desktop build (Design/PORT_AGENT.md).
  ...(agentService.isAvailable ? [{ id: "agent" as const, label: L("Agent") }] : []),
  // Only where the shell runs the code-analysis client: the desktop build
  // (Design/CODE_ANALYSIS_CLIENT.md). A browser has no analysis server to choose.
  // @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.codeAnalysisItemID
  // @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.codeAnalysisController
  ...(codeAnalysisStore.getSnapshot().available
    ? [{ id: "codeAnalysis" as const, label: L("Code Analysis") }]
    : []),
];

export interface SettingsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /**
   * The tab to open on, when the opener names one — Manage Search Patterns… in
   * the find bar's menu lands on the list it promises.
   *
   * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.showFavorites
   */
  readonly tab?: SettingsTab | undefined;
}

/**
 * The Settings window: a tab per group, every change applied and remembered
 * the moment it is made, so there is nothing to confirm — Escape is simply
 * "done".
 *
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.viewController
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.viewItemID
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.helpButton
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.installHelpButton
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.generalController
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.textDecodingController
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.generalItemID
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.textDecodingItemID
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.init
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.showWindow
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.toolbarAllowedItemIdentifiers
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.toolbarDefaultItemIdentifiers
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.toolbar
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.fitWindowToContent
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.select
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.controller
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.tabTapped
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.toolbarSelectableItemIdentifiers
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindow
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindow.cancelOperation
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#SettingsWindowController.favoritesController
 * @upstream-differs a <dialog> with a tab strip: Escape closes it natively, and its height alone follows the tab it
 *   shows, under a top edge that stays
 */
export function SettingsDialog({ open, onClose, tab: requested }: SettingsDialogProps) {
  // Settings opens on General, as the system's own settings windows do — or on the tab its opener
  // names, from the first frame.
  const [tab, setTab] = useState<SettingsTab>(requested ?? "general");

  useEffect(() => {
    if (open && requested !== undefined) setTab(requested);
  }, [open, requested]);

  // The window is named after the tab on screen, as Finder's and Safari's are: the tab strip
  // already says whose settings these are.
  const title = tabs().find((one) => one.id === tab)?.label ?? L("Settings");

  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      className="settings-dialog"
      closeButton
      helpLink={topicLink(TOPIC.settings)}
    >
      <div className="settings-tabs tab-strip" role="tablist" aria-label={L("Settings")}>
        {tabs().map((one) => (
          <button
            key={one.id}
            type="button"
            role="tab"
            className="settings-tab tab-strip-item"
            aria-selected={tab === one.id}
            onClick={() => setTab(one.id)}
          >
            <SettingsTabGlyph tab={one.id} />
            <span>{one.label}</span>
          </button>
        ))}
      </div>
      {/* Mounted only while open: the Appearance tab measures the machine's
          fonts, which is nothing to do at every page load. */}
      {open ? (
        <div className="settings-pane" role="tabpanel">
          {tab === "general" ? <GeneralTab /> : null}
          {tab === "view" ? <ViewTab /> : null}
          {tab === "shortcuts" ? <ShortcutsTab /> : null}
          {tab === "textDecoding" ? <TextDecodingTab /> : null}
          {tab === "favorites" ? <FavoritesTab /> : null}
          {tab === "agent" ? <AgentTab /> : null}
          {tab === "codeAnalysis" && codeAnalysisStore.getSnapshot().available ? (
            <CodeAnalysisTab />
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}

/**
 * The View tab: Appearance, Layout and Language, one above the other with a
 * rule between. They are about how the app looks rather than what it does, so
 * they share a page; each section keeps its own state and none has a heading — the window's
 * title already names the tab, and a heading over two controls is more words than the controls.
 *
 * @upstream ByteRipperApp/Settings/ViewSettingsViewController.swift#ViewSettingsViewController
 * @upstream ByteRipperApp/Settings/ViewSettingsViewController.swift#ViewSettingsViewController.sections
 * @upstream ByteRipperApp/Settings/ViewSettingsViewController.swift#SectionedSettingsViewController
 * @upstream ByteRipperApp/Settings/ViewSettingsViewController.swift#SectionedSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/ViewSettingsViewController.swift#SectionedSettingsViewController.separator
 * @upstream ByteRipperApp/Settings/ViewSettingsViewController.swift#SectionedSettingsViewController.alignLabelColumns
 * @upstream ByteRipperApp/Settings/ViewSettingsViewController.swift#SectionedSettingsViewController.firstGrid
 * @upstream-differs three React sections in one pane, their label columns one subgrid column of CSS
 * where upstream measures the labels and sets each grid's column to the widest
 */
// help: settings.view
function ViewTab() {
  // One grid for the three sections, whose own grids are subgrids of it: the label column is as
  // wide as the widest label in any of them, so the colons line up down the page and the controls
  // start at one edge (upstream measures the labels and sets each grid's column to the widest).
  return (
    <div className="settings-view">
      <AppearanceTab />
      <hr className="settings-rule" />
      <LayoutTab />
      <hr className="settings-rule" />
      <LanguageTab />
    </div>
  );
}

/**
 * The General tab: what the program does rather than how it looks — whether the workspace comes
 * back when the page is opened again, how differences are grouped, and whether the edits that shift
 * the file ask first. Comparison and Editing were tabs of their own, one control each; with the
 * workspace switch they make one page, and it comes first.
 *
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#GeneralSettingsViewController
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#GeneralSettingsViewController.sections
 * @upstream ByteRipperApp/Settings/ViewSettingsViewController.swift#SectionedSettingsViewController.sections
 */
// help: settings.general
function GeneralTab() {
  return (
    <div className="settings-view">
      {/* The workspace comes back in the desktop shell only (`inDesktopShell`). */}
      {inDesktopShell() ? (
        <>
          <WorkspaceSection />
          <hr className="settings-rule" />
        </>
      ) : null}
      <ComparisonTab />
      <hr className="settings-rule" />
      <EditingTab />
      <hr className="settings-rule" />
      <UsageStatisticsSection />
    </div>
  );
}

/**
 * The General tab's last section: whether anonymous usage statistics are sent (`Design/ANALYTICS.md`
 * upstream). On until switched off here.
 *
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#UsageStatisticsSettingsViewController
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#UsageStatisticsSettingsViewController.checkbox
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#UsageStatisticsSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#UsageStatisticsSettingsViewController.refresh
 */
function UsageStatisticsSection() {
  const sends = useStore(usageStatisticsStore);
  return (
    <section>
      <div className="settings-first-row">
        {/* help: settings.general.usage-statistics */}
        <label className="settings-check">
          <input
            type="checkbox"
            checked={sends}
            onChange={(event) => setSendsUsageStatistics(event.target.checked)}
          />
          {L("Send anonymous usage statistics")}
        </label>
        <HelpButton link={topicLink(TOPIC.usageStatistics)} />
      </div>
      <p className="settings-caption">
        {L(
          "Which commands and tools are used, the approximate size of opened files, the location by network address, and crash reports. File names, contents, addresses in files and anything typed are never sent."
        )}
      </p>
    </section>
  );
}

/**
 * The General tab's workspace section: one switch, and what it brings back.
 *
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#WorkspaceSettingsViewController
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#WorkspaceSettingsViewController.restoreCheckbox
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#WorkspaceSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#WorkspaceSettingsViewController.refresh
 * @upstream ByteRipperApp/Settings/GeneralSettings.swift#WorkspaceSettingsViewController.restoreChanged
 */
function WorkspaceSection() {
  const { restoresWorkspace } = useStore(settingsStore);
  return (
    <section>
      {/* help: settings.general.restore-workspace */}
      <label className="settings-check">
        <input
          type="checkbox"
          checked={restoresWorkspace}
          onChange={(event) => setRestoresWorkspace(event.target.checked)}
        />
        {L("Reopen the workspace at launch")}
      </label>
      <p className="settings-caption">
        {L(
          "When this page is opened again, the files in the panes come back as they were left: the address on screen, the cursor and selection, the bookmarks, the segments, the fragment panels and the tool panels. Documents never saved, and unsaved changes to files, come back too."
        )}
      </p>
    </section>
  );
}

/**
 * The font and its size, the row pitch, and the theme. It follows the store
 * rather than only its own clicks, so a change made elsewhere is what it
 * shows.
 *
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.fontPopup
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.fontStepper
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.fontSizeValueLabel
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.scaleSlider
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.scaleValueLabel
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.themePopup
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.viewWillAppear
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.viewDidAppear
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.viewWillDisappear
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.appearanceObserver
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.syncControls
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.fontChanged
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.fontSizeChanged
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.themeChanged
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.codeSpacingSlider
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.codeSpacingValueLabel
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.codeSpacingChanged
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.commentFontPopup
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.commentSizeStepper
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.commentSizeValueLabel
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.commentFontChanged
 * @upstream ByteRipperApp/Settings/SettingsWindowController.swift#AppearanceSettingsViewController.commentSizeChanged
 * @upstream-differs a React tab over the settings store; the stepper is two buttons beside the value.
 * Code Line Spacing and Comment Font, the row height named the dump's and the caption that speaks
 * of the code panel are the desktop shell's: a browser has no code panel (the owner's decision,
 * 2026-12-17)
 */
// help: settings.appearance
function AppearanceTab() {
  const {
    fontFamily,
    fontSize,
    rowHeightScale,
    theme,
    codeLineSpacing,
    commentFontFamily,
    commentSizeOffset,
  } = useStore(settingsStore);
  const families = useMemo(() => monospacedFontFamilies(), []);
  const code = inDesktopShell();
  const commentFamilies = useMemo(() => (code ? allFontFamilies() : []), [code]);
  // A comment family chosen on another machine stays chosen, as the dump's does.
  const commentListed =
    commentFontFamily === SYSTEM_FONT || commentFamilies.includes(commentFontFamily)
      ? commentFamilies
      : [...commentFamilies, commentFontFamily].sort();
  const stepCommentTo = (offset: number) =>
    setCommentFont(
      commentFontFamily,
      Math.min(COMMENT_SIZE_OFFSET_RANGE.upper, Math.max(COMMENT_SIZE_OFFSET_RANGE.lower, offset))
    );
  // A family chosen on another machine stays chosen, even where this one does
  // not have it to list.
  const listed =
    fontFamily === SYSTEM_FONT || families.includes(fontFamily)
      ? families
      : [...families, fontFamily].sort();
  const stepTo = (size: number) =>
    setAppearance(
      fontFamily,
      rowHeightScale,
      Math.min(FONT_SIZE_RANGE.upper, Math.max(FONT_SIZE_RANGE.lower, size))
    );

  return (
    <section>
      <div className="settings-grid">
        <label htmlFor="settings-font">{L("Font:")}</label>
        <div className="settings-row">
          <select
            id="settings-font"
            className="settings-select"
            value={fontFamily}
            onChange={(event) => setAppearance(event.target.value, rowHeightScale)}
          >
            <option value={SYSTEM_FONT}>{L("System")}</option>
            {listed.map((family) => (
              <option key={family} value={family}>
                {family}
              </option>
            ))}
          </select>
          <span className="settings-stepper">
            <button
              type="button"
              aria-label={L("Larger")}
              disabled={fontSize >= FONT_SIZE_RANGE.upper}
              onClick={() => stepTo(fontSize + FONT_SIZE_STEP)}
            >
              ▴
            </button>
            <button
              type="button"
              aria-label={L("Smaller")}
              disabled={fontSize <= FONT_SIZE_RANGE.lower}
              onClick={() => stepTo(fontSize - FONT_SIZE_STEP)}
            >
              ▾
            </button>
          </span>
          <span className="settings-value">{formatFontSize(fontSize)}</span>
        </div>

        <label htmlFor="settings-row-height">
          {code ? L("Dump Row Height:") : L("Row Height:")}
        </label>
        <div className="settings-row">
          <input
            id="settings-row-height"
            className="settings-slider"
            type="range"
            min={ROW_HEIGHT_SCALE_RANGE.lower}
            max={ROW_HEIGHT_SCALE_RANGE.upper}
            step={0.05}
            value={rowHeightScale}
            onChange={(event) =>
              setAppearance(fontFamily, snapRowHeightScale(Number(event.target.value)))
            }
          />
          <span className="settings-value">{formatScale(rowHeightScale)}</span>
        </div>

        {code ? (
          <>
            {/* The code's line spacing: the C's and the listing's, apart from the dump's rows —
                the dump packs rows, the code is read. 0.05 steps. */}
            <label htmlFor="settings-code-spacing">{L("Code Line Spacing:")}</label>
            <div className="settings-row">
              <input
                id="settings-code-spacing"
                className="settings-slider"
                type="range"
                min={CODE_LINE_SPACING_RANGE.lower}
                max={CODE_LINE_SPACING_RANGE.upper}
                step={0.05}
                value={codeLineSpacing}
                onChange={(event) =>
                  setCodeLineSpacing(snapCodeLineSpacing(Number(event.target.value)))
                }
              />
              <span className="settings-value">{formatSpacing(codeLineSpacing)}</span>
            </div>

            {/* The C's comment font: any family, and its size against the code's, so it follows
                the font size. */}
            <label htmlFor="settings-comment-font">{L("Comment Font:")}</label>
            <div className="settings-row">
              <select
                id="settings-comment-font"
                className="settings-select"
                value={commentFontFamily}
                onChange={(event) => setCommentFont(event.target.value)}
              >
                <option value={SYSTEM_FONT}>{L("System")}</option>
                {commentListed.map((family) => (
                  <option key={family} value={family}>
                    {family}
                  </option>
                ))}
              </select>
              <span className="settings-stepper">
                <button
                  type="button"
                  aria-label={L("Larger")}
                  disabled={commentSizeOffset >= COMMENT_SIZE_OFFSET_RANGE.upper}
                  onClick={() => stepCommentTo(commentSizeOffset + 1)}
                >
                  ▴
                </button>
                <button
                  type="button"
                  aria-label={L("Smaller")}
                  disabled={commentSizeOffset <= COMMENT_SIZE_OFFSET_RANGE.lower}
                  onClick={() => stepCommentTo(commentSizeOffset - 1)}
                >
                  ▾
                </button>
              </span>
              <span className="settings-value">{formatSizeOffset(commentSizeOffset)}</span>
            </div>
          </>
        ) : null}

        <label htmlFor="settings-theme">{L("Theme:")}</label>
        <select
          id="settings-theme"
          className="settings-select"
          value={theme}
          onChange={(event) => setTheme(themeFrom(event.target.value))}
        >
          {APP_THEMES.map((one) => (
            <option key={one} value={one}>
              {themeTitle(one)}
            </option>
          ))}
        </select>
      </div>
      <p className="settings-caption">
        {code
          ? L(
              "The font and its size are the dump's and the code panel's. A smaller Dump Row Height packs more rows of the dump onto the screen; Code Line Spacing sets how far apart the lines of the C and the ASM listing are, and Comment Font is the type of the C's comments, its size counted from the code's. Theme applies to the whole app."
            )
          : L(
              "The hex dump's font and row pitch. A smaller Row Height packs more rows onto the screen. Theme applies to the whole app."
            )}
      </p>
    </section>
  );
}

/**
 * How the panes sit and how many bytes a hex word groups.
 *
 * @upstream ByteRipperApp/Settings/LayoutSettingsViewController.swift#LayoutSettingsViewController
 * @upstream ByteRipperApp/Settings/LayoutSettingsViewController.swift#LayoutSettingsViewController.layoutDirectionPopup
 * @upstream ByteRipperApp/Settings/LayoutSettingsViewController.swift#LayoutSettingsViewController.wordSizePopup
 * @upstream ByteRipperApp/Settings/LayoutSettingsViewController.swift#LayoutSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/LayoutSettingsViewController.swift#LayoutSettingsViewController.viewWillAppear
 * @upstream ByteRipperApp/Settings/LayoutSettingsViewController.swift#LayoutSettingsViewController.syncControls
 * @upstream ByteRipperApp/Settings/LayoutSettingsViewController.swift#LayoutSettingsViewController.layoutDirectionChanged
 * @upstream ByteRipperApp/Settings/LayoutSettingsViewController.swift#LayoutSettingsViewController.wordSizeChanged
 * @upstream-differs the direction applies to the panes already open, since a tab holds one comparison
 */
// help: settings.layout
function LayoutTab() {
  const { layout, wordSize } = useStore(workspaceStore);

  return (
    <section>
      <div className="settings-grid">
        <label htmlFor="settings-layout">{L("Layout Direction:")}</label>
        <select
          id="settings-layout"
          className="settings-select"
          value={layout}
          onChange={(event) =>
            setLayout(event.target.value === "stacked" ? "stacked" : "sideBySide")
          }
        >
          <option value="sideBySide">{L("Left / Right")}</option>
          <option value="stacked">{L("Top / Bottom")}</option>
        </select>

        <label htmlFor="settings-word-size">{L("Word Size:")}</label>
        <select
          id="settings-word-size"
          className="settings-select"
          value={wordSize}
          onChange={(event) => setWordSize(wordSizeFrom(Number(event.target.value)))}
        >
          {WORD_SIZES.map((size) => (
            <option key={size} value={size}>
              {wordSizeTitle(size)}
            </option>
          ))}
        </select>
      </div>
      <p className="settings-caption">
        {L("Both apply to the hex views already open, and are what the next visit opens with.")}
      </p>
    </section>
  );
}

/**
 * The distance difference navigation steps by.
 *
 * @upstream ByteRipperApp/Settings/ComparisonSettings.swift#ComparisonSettingsViewController
 * @upstream ByteRipperApp/Settings/ComparisonSettings.swift#ComparisonSettingsViewController.groupingPopup
 * @upstream ByteRipperApp/Settings/ComparisonSettings.swift#ComparisonSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/ComparisonSettings.swift#ComparisonSettingsViewController.viewWillAppear
 * @upstream ByteRipperApp/Settings/ComparisonSettings.swift#ComparisonSettingsViewController.syncControls
 * @upstream ByteRipperApp/Settings/ComparisonSettings.swift#ComparisonSettingsViewController.groupingChanged
 */
// help: settings.comparison
function ComparisonTab() {
  const { groupingGap } = useStore(workspaceStore);

  return (
    <section>
      <div className="settings-grid">
        <label htmlFor="settings-grouping">{L("Group Differences Within:")}</label>
        <select
          id="settings-grouping"
          className="settings-select"
          value={groupingGap}
          onChange={(event) => setGroupingGap(groupingGapFrom(Number(event.target.value)))}
        >
          {GROUPING_GAP_CHOICES.map((gap) => (
            <option key={gap} value={gap}>
              {groupingGapTitle(gap)}
            </option>
          ))}
        </select>
      </div>
      <p className="settings-caption">
        {L(
          "Next / Previous Difference steps between changes, not bytes: differing bytes closer together than this belong to one change. A smaller value stops more often. Byte highlighting is always per byte."
        )}
      </p>
    </section>
  );
}

/**
 * Whether the edits that shift the file ask first — the same switch the
 * warning's own "Do not ask again" flips, which is why it reads the store.
 *
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.warnCheckbox
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.viewWillAppear
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.refresh
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.warnsBeforeShiftingEdits
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.warnChanged
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.historySizePopup
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.historyStepsPopup
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.historySizeChanged
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.historyStepsChanged
 */
/**
 * Settings ▸ Language: the browser's own, or one of the three, each named in
 * itself — a reader hunting for their own language must not have to read
 * another one to find it.
 *
 * **No relaunch.** Upstream's tab offers one, because a Mac app reopens its
 * documents; a reload here would ask for every open dump again, so the words
 * change where they stand and the tab says so rather than offering a button
 * that would cost the reader their files (`Design/LOCALIZATION.md`).
 *
 * @upstream ByteRipperApp/Settings/LanguageSettings.swift#LanguageSettingsViewController
 * @upstream-differs no Relaunch Now, and the caption says why
 */
// help: settings.language
function LanguageTab() {
  const { language } = useStore(settingsStore);
  const follows = resolveLanguage(
    "system",
    typeof navigator === "undefined" ? [] : navigator.languages
  );

  return (
    <section>
      <div className="settings-grid">
        <label htmlFor="settings-language">{L("Language:")}</label>
        <select
          id="settings-language"
          className="settings-select"
          value={language}
          onChange={(event) => void setLanguage(storedLanguageChoice(event.target.value))}
        >
          {/* Naming what it currently resolves to, so "the browser's own" is
              not a choice a reader has to guess the outcome of. */}
          <option value="system">
            {L("Same as the browser (%1$@)", languageOwnName(follows))}
          </option>
          {APP_LANGUAGES.map((one) => (
            <option key={one} value={one}>
              {languageOwnName(one)}
            </option>
          ))}
        </select>
      </div>
      <p className="settings-caption">
        {L(
          "The words change at once — there is no relaunch, because reloading the page would ask you to open every dump again. The help is translated with the rest, and a page that has not been translated yet is shown in English rather than left blank."
        )}
      </p>
    </section>
  );
}

/**
 * "10 000" in the language's own grouping of digits; "Unlimited" for 0.
 *
 * @upstream ByteRipperApp/Settings/EditingSettings.swift#EditingSettingsViewController.stepsTitle
 */
function undoStepsTitle(steps: number): string {
  return steps > 0 ? steps.toLocaleString(currentLanguage()) : L("Unlimited");
}

// help: settings.editing
function EditingTab() {
  const { confirmShiftingEdits } = useStore(workspaceStore);
  const { undoHistoryMiB, undoSteps } = useStore(settingsStore);

  return (
    <section>
      {/* A `?` of its own beside the dialog's: this tab's switch turns off the dialogs that stand
          between a flash dump and an edit that shifts every byte after it, and the page on editing
          says how the modes differ and why those edits are the dangerous ones (the Agent tab keeps
          one for the same reason). */}
      <div className="settings-first-row">
        <label className="settings-check">
          <input
            type="checkbox"
            checked={confirmShiftingEdits}
            onChange={(event) => setConfirmShiftingEdits(event.target.checked)}
          />
          {L("Ask before edits that shift the file")}
        </label>
        <HelpButton link={topicLink(TOPIC.editing)} />
      </div>
      <p className="settings-caption">
        {L(
          "Insert mode, a paste in it, and Delete Bytes move every byte after the edit, so they ask first. Turn this off to edit without the dialog — the edits stay undoable, and insert mode still shows INS in the pane's status line."
        )}
      </p>
      {/* help: settings.editing.undo-history */}
      <div className="settings-grid">
        <label htmlFor="settings-undo-size">{L("Undo history size:")}</label>
        <select
          id="settings-undo-size"
          className="settings-select"
          title={L("How many bytes of changes each document's undo history keeps")}
          value={undoHistoryMiB}
          onChange={(event) =>
            setUndoLimits({ undoHistoryMiB: undoHistoryMiBFrom(Number(event.target.value)) })
          }
        >
          {UNDO_HISTORY_CHOICES_MIB.map((mib) => (
            <option key={mib} value={mib}>
              {friendlySize(mib * 2 ** 20)}
            </option>
          ))}
        </select>
        <label htmlFor="settings-undo-steps">{L("Undo steps:")}</label>
        <select
          id="settings-undo-steps"
          className="settings-select"
          title={L("How many changes each document's undo history keeps")}
          value={undoSteps}
          onChange={(event) =>
            setUndoLimits({ undoSteps: undoStepsFrom(Number(event.target.value)) })
          }
        >
          {UNDO_STEP_CHOICES.map((steps) => (
            <option key={steps} value={steps}>
              {undoStepsTitle(steps)}
            </option>
          ))}
        </select>
      </div>
      <p className="settings-caption">
        {L(
          "Each open document keeps an undo history of its own. The bytes of its changes are kept in a temporary file, not in memory, before and after alike: overwriting 1 GB keeps 2 GB. Past either limit the oldest changes can no longer be undone. A lower limit takes effect at the next change; a single change larger than the limit is still kept, so it can be undone."
        )}
      </p>
    </section>
  );
}

/**
 * The decoding table and the placeholder, with every byte value decoded
 * beside them. A change applies at once; a placeholder that is not one
 * character says so and applies nothing.
 *
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.store
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.tablePopup
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.placeholderField
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.validationLabel
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.previewView
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.settingsObserver
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.loadView
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.viewWillAppear
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.viewDidLoad
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.deinit
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.syncControls
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.tableChanged
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.resetTapped
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.apply
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingSettingsViewController.showValidationError
 */
// help: settings.text-decoding
function TextDecodingTab() {
  const { textDecoding } = useStore(settingsStore);
  const [text, setText] = useState(textDecoding.placeholder);

  // The field is only overwritten while it does not hold one character: the
  // user in the middle of typing keeps what they typed.
  useEffect(() => {
    setText((current) =>
      placeholderProblem(current) === undefined ? current : textDecoding.placeholder
    );
  }, [textDecoding.placeholder]);

  const problem = placeholderProblem(text);

  return (
    <section className="settings-decoding">
      <div className="settings-decoding-controls">
        <div className="settings-grid">
          <label htmlFor="settings-table">{L("Decoding table:")}</label>
          <select
            id="settings-table"
            className="settings-select"
            value={textDecoding.identifier}
            onChange={(event) =>
              setTextDecoding({
                identifier: event.target.value,
                placeholder: textDecoding.placeholder,
              })
            }
          >
            {BYTE_DECODERS().map((descriptor) => (
              <option key={descriptor.identifier} value={descriptor.identifier}>
                {descriptor.displayName}
              </option>
            ))}
          </select>

          <label htmlFor="settings-placeholder">{L("Placeholder character:")}</label>
          <div className="settings-row">
            <input
              id="settings-placeholder"
              className="settings-placeholder"
              value={text}
              placeholder="."
              spellCheck={false}
              onChange={(event) => {
                const next = event.target.value;
                setText(next);
                if (placeholderProblem(next) === undefined) {
                  setTextDecoding({ identifier: textDecoding.identifier, placeholder: next });
                }
              }}
            />
            {problem === undefined ? null : (
              <span className="settings-problem" role="alert">
                {problem}
              </span>
            )}
          </div>
        </div>
        <p className="settings-caption">
          {L(
            "All 256 byte values decoded with the current table. Row headers are the byte value in hex."
          )}
        </p>
        <button type="button" className="toolbar-button" onClick={resetTextDecoding}>
          {L("Reset to Defaults")}
        </button>
      </div>
      <TextDecodingPreview decoder={decoderFor(textDecoding)} />
    </section>
  );
}

const hex2 = (value: number) => value.toString(16).toUpperCase().padStart(2, "0");
const SIXTEEN = Array.from({ length: 16 }, (_, index) => index);

/**
 * All 256 byte values through the decoder, under the dump's own rules:
 * monospaced, the placeholder and the fill bytes dimmed, the row headers in
 * ink blue.
 *
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.decoder
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.font
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.charWidth
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.lineHeight
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.baseline
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.padding
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.headerInset
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.rowHeaderWidth
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.init
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.isFlipped
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.intrinsicContentSize
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.draw
 * @upstream ByteRipperApp/Settings/TextDecodingSettingsViewController.swift#TextDecodingPreviewView.hex2
 * @upstream-differs a grid of spans in CSS rather than glyphs drawn into a view
 */
function TextDecodingPreview({ decoder }: { readonly decoder: ByteDecoder }) {
  return (
    <div className="settings-preview" role="img" aria-label={L("Every byte value, decoded")}>
      {SIXTEEN.map((row) => (
        <div key={row} className="settings-preview-row">
          <span className="settings-preview-header">{hex2(row * 16)}</span>
          {SIXTEEN.map((column) => {
            const byte = row * 16 + column;
            const muted = !decoder.isDisplayable(byte) || byte === 0x00 || byte === 0xff;
            return (
              <span
                key={column}
                className={muted ? "settings-preview-cell is-muted" : "settings-preview-cell"}
              >
                {decoder.decode(byte)}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}
