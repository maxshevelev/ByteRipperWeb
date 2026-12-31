import { L } from "@/core/localization/localization";
import type { CleanedConfiguration } from "@/firmware/me/cleaning/meRegionCleaner";
import type { OEMSettingsSource } from "@/firmware/me/cleaning/oemSettingsSource";
import type { RefusalCause } from "@/firmware/me/cleaning/refusal";
import type { ManufacturingState } from "@/firmware/me/models/manufacturingFacts";
import type { MeCleaningPlan, planPaneMeCleaning } from "@/state/firmwareStore";
import {
  type CleaningFailure,
  type CleaningStep,
  type CleaningSummary,
  causeExplanation,
  cleaningAreas,
  cleaningChanges,
  cleaningSteps,
  cleaningStepTitle,
  cleaningWarnings,
  failureExplanation,
  fileExplanation,
  foreignIntel,
  noOEMFile,
  settingName,
  settingNames,
  settingPurpose,
} from "@/tools/me/meaCleaning";

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Page */
export type WizardPage = "preparation" | "intel" | "settings" | "confirmation";
/**
 * Where the lost settings come from.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Choice
 */
export type WizardChoice = "file" | "asIs";
/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Mark */
export type WizardMark = "info" | "warning" | "done" | "running" | "waiting" | "failed";

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Block */
export type WizardBlock =
  | { readonly kind: "heading" | "title" | "text" | "fileButton"; readonly text: string }
  /** A small line, and one that names a file. */
  | { readonly kind: "note" | "file"; readonly text: string }
  | { readonly kind: "row"; readonly mark: WizardMark; readonly text: string }
  | { readonly kind: "setting"; readonly name: string; readonly purpose: string }
  | {
      readonly kind: "choice";
      readonly choice: WizardChoice;
      readonly text: string;
      readonly isOn: boolean;
    }
  /** What belongs to the choice above it. */
  | { readonly kind: "under"; readonly blocks: readonly WizardBlock[] };

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen */
export interface WizardScreen {
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.title */
  readonly title: string;
  /**
   * The steps, where there are any, and the one that is up.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.trail
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.current
   */
  readonly trail: readonly string[];
  readonly current: number;
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.intro */
  readonly intro?: string;
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.left */
  readonly left: readonly WizardBlock[];
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.right */
  readonly right: readonly WizardBlock[];
  /**
   * The default button; none where nothing can be done.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.action
   */
  readonly action?: string;
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.isReady */
  readonly isReady: boolean;
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Screen.hasBack */
  readonly hasBack: boolean;
}

/**
 * What is written when the reader agrees, and what it is told by.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Plan
 */
export interface CleaningPlan extends MeCleaningPlan {
  readonly outcome: CleaningSummary;
}

/** A plan, or why there is none. */
export type CleaningResult = { readonly plan: CleaningPlan } | CleaningFailure;

/** What the worker answered, as the wizard takes it; no answer is a file changed meanwhile. */
export function cleaningResult(
  answer: Awaited<ReturnType<typeof planPaneMeCleaning>>
): CleaningResult {
  if (answer === undefined) return { isChanged: true };
  const { outcome, refusal, unfit, over } = answer;
  if (refusal !== undefined) return { refusal };
  if (unfit !== undefined) return { unfit };
  if (outcome === undefined) return { problem: answer.problem ?? "" };
  return { plan: { writes: outcome.writes, outcome, over } };
}

/**
 * A file the reader chose, and what came of it; no result while it is read.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Chosen
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Chosen.init
 */
export interface ChosenFile {
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Chosen.name */
  readonly name: string;
  /**
   * It is asked for Intel's settings, not the OEM's.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Chosen.isIntel
   */
  readonly isIntel: boolean;
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Chosen.version */
  readonly version?: string | undefined;
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Chosen.source */
  readonly source?: OEMSettingsSource | undefined;
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Chosen.result */
  readonly result?: CleaningResult;
}

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.Need */
type Need =
  | { readonly kind: "settings"; readonly configuration: CleanedConfiguration }
  | { readonly kind: "wholeFile"; readonly isDamaged: boolean; readonly cause: RefusalCause };

interface Progress {
  readonly page: WizardPage;
  readonly choice?: WizardChoice;
  readonly chosen?: ChosenFile | undefined;
  readonly intelFile?: ChosenFile;
  readonly stepsDone: number;
  readonly prepared?: CleaningResult;
  /** Of the firmware in the dump, four numbers. */
  readonly version: string;
}

const planOf = (result: CleaningResult | undefined): CleaningPlan | undefined =>
  result !== undefined && "plan" in result ? result.plan : undefined;
const refusalOf = (result: CleaningResult | undefined) =>
  result !== undefined && "refusal" in result ? result.refusal : undefined;

const heading = (text: string): WizardBlock => ({ kind: "heading", text });
const title = (text: string): WizardBlock => ({ kind: "title", text });
const note = (text: string): WizardBlock => ({ kind: "note", text });
const row = (mark: WizardMark, text: string): WizardBlock => ({ kind: "row", mark, text });

/**
 * The dialog of Clear ME without its views: which page is up, what it says and whether it can go on.
 * One window where the region has all it needs; three pages where OEM settings are lost and a file
 * can give them, and one more where Intel's are wanted (upstream's `Design/ME_CLEANING.md` §6). The
 * two are asked for apart: Intel's file may be from any board, the OEM's only from the same.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard
 * @upstream-differs never changed: each step answers with the wizard as it is after it, which is what
 *   the panel keeps as its state
 */
export class MEACleaningWizard {
  private readonly steps: readonly CleaningStep[];
  private readonly major: number;
  private readonly manufacturing: ManufacturingState | undefined;
  private readonly at: Progress;

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.init */
  constructor(
    major: number,
    manufacturing: ManufacturingState | undefined,
    at: Progress = { page: "preparation", stepsDone: 0, version: "" }
  ) {
    this.major = major;
    this.manufacturing = manufacturing;
    this.at = at;
    this.steps = cleaningSteps(major);
  }

  private with(change: Partial<Progress>): MEACleaningWizard {
    return new MEACleaningWizard(this.major, this.manufacturing, { ...this.at, ...change });
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.page */
  get page(): WizardPage {
    return this.at.page;
  }
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.choice */
  get choice(): WizardChoice | undefined {
    return this.at.choice;
  }
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.chosen */
  get chosen(): ChosenFile | undefined {
    return this.at.chosen;
  }
  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.intelFile */
  get intelFile(): ChosenFile | undefined {
    return this.at.intelFile;
  }

  // MARK: - What happens

  /**
   * `step` is running: the ones before it are done.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.show
   */
  show(step: CleaningStep): MEACleaningWizard {
    const index = this.steps.indexOf(step);
    return this.at.prepared !== undefined || index < 0 ? this : this.with({ stepsDone: index });
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.finish */
  finish(prepared: CleaningResult, version: string | undefined): MEACleaningWizard {
    const stepsDone = "plan" in prepared ? this.steps.length : this.at.stepsDone;
    return this.with({ prepared, version: version ?? "", stepsDone });
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.choose */
  choose(choice: WizardChoice): MEACleaningWizard {
    return this.with({ choice });
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.choose */
  chooseFile(file: ChosenFile): MEACleaningWizard {
    if (!file.isIntel) return this.finishReading(file).with({ choice: "file" });
    // Reading a file stops the reading of the one before.
    const isStopped = this.chosen !== undefined && this.chosen.result === undefined;
    return (isStopped ? this.with({ chosen: undefined }) : this).finishReading(file);
  }

  /**
   * What came of the file chosen last; the choice stays as it is by now.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.finishReading
   */
  finishReading(file: ChosenFile): MEACleaningWizard {
    return this.with(file.isIntel ? { intelFile: file } : { chosen: file });
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.goOn */
  goOn(): MEACleaningWizard {
    const { pages } = this;
    const index = pages.indexOf(this.page);
    const next = index < 0 ? undefined : pages[index + 1];
    return next === undefined || !this.screen.isReady ? this : this.with({ page: next });
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.goBack */
  goBack(): MEACleaningWizard {
    const { pages } = this;
    const before = pages[pages.indexOf(this.page) - 1];
    return before === undefined ? this : this.with({ page: before });
  }

  /**
   * Whether the default button writes: the last page, or the only one.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.isLast
   */
  get isLast(): boolean {
    return this.pages.length === 0 || this.page === "confirmation";
  }

  /**
   * The page says why the region cannot be cleaned, and offers nothing.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.isRefused
   */
  get isRefused(): boolean {
    return this.screen.action === undefined;
  }

  /**
   * What is written when it is pressed.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.plan
   */
  get plan(): CleaningPlan | undefined {
    const { need } = this;
    if (need === undefined) return planOf(this.base);
    if (need.kind === "wholeFile" || this.choice === "file") return planOf(this.chosen?.result);
    return this.choice === "asIs" ? planOf(this.base) : undefined;
  }

  /**
   * None where one window does.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.pages
   */
  private get pages(): readonly WizardPage[] {
    const { needsIntel, need } = this;
    if (!needsIntel && need === undefined) return [];
    return [
      "preparation",
      ...(needsIntel ? (["intel"] as const) : []),
      ...(need === undefined ? [] : (["settings"] as const)),
      "confirmation",
    ];
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.needsIntel */
  private get needsIntel(): boolean {
    return refusalOf(this.at.prepared)?.kind === "foreignIntelConfiguration";
  }

  /**
   * The cleaning without the OEM's file.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.base
   */
  private get base(): CleaningResult | undefined {
    return this.needsIntel ? this.intelFile?.result : this.at.prepared;
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.need */
  private get need(): Need | undefined {
    const { base } = this;
    const configuration = planOf(base)?.outcome.configuration;
    if (configuration !== undefined) {
      return configuration.unread.length === 0 && configuration.uncertain.length === 0
        ? undefined
        : { kind: "settings", configuration };
    }
    const refusal = refusalOf(base);
    return refusal?.kind === "noOEMConfiguration"
      ? { kind: "wholeFile", isDamaged: refusal.isDamaged, cause: refusal.cause }
      : undefined;
  }

  // MARK: - What it says

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.screen */
  get screen(): WizardScreen {
    const { pages, page } = this;
    if (pages.length === 0) return this.singleScreen;
    const names: Readonly<Record<WizardPage, (number: string) => string>> = {
      preparation: (number) => L("%1$@. Preparation", number),
      intel: (number) => L("%1$@. Intel settings", number),
      settings: (number) => L("%1$@. OEM settings", number),
      confirmation: (number) => L("%1$@. Confirmation", number),
    };
    const trail = pages.map((one, index) => names[one](String(index + 1)));
    const screen = {
      preparation: () => this.preparationScreen,
      intel: () => this.intelScreen,
      settings: () => this.settingsScreen,
      confirmation: () => this.confirmationScreen,
    }[page]();
    return {
      ...screen,
      trail,
      current: Math.max(0, pages.indexOf(page)),
      hasBack: page !== "preparation",
    };
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.stepBlocks */
  private get stepBlocks(): readonly WizardBlock[] {
    const { stepsDone, prepared } = this.at;
    const mark = (index: number): WizardMark => {
      if (index < stepsDone) return "done";
      if (index > stepsDone) return "waiting";
      return prepared === undefined ? "running" : "failed";
    };
    return [
      heading(L("Check")),
      ...this.steps.map((step, index) => row(mark(index), cleaningStepTitle(step))),
    ];
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.singleScreen */
  private get singleScreen(): WizardScreen {
    const { prepared } = this.at;
    const left = this.stepBlocks;
    const action = L("Clear ME", { context: "dialog" });
    if (prepared === undefined) {
      return { ...PLAIN, title: L("Cleaning the ME region"), left, action };
    }
    if ("plan" in prepared) {
      const right = [...this.changes(prepared.plan), ...this.warnings(prepared.plan)];
      return { ...PLAIN, title: L("Clear the ME region?"), left, right, action, isReady: true };
    }
    return {
      ...PLAIN,
      title: L("The ME region was not changed"),
      left,
      right: [heading(L("Reason")), { kind: "text", text: failureExplanation(prepared) }],
    };
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.preparationScreen */
  private get preparationScreen(): WizardScreen {
    const right: WizardBlock[] = [heading(L("Result"))];
    const outcome = planOf(this.at.prepared)?.outcome;
    if (outcome !== undefined) right.push(row("info", cleaningAreas(outcome)));
    const { isOEMDamaged } = this;
    if (this.needsIntel) right.push(row("warning", foreignIntel()));
    else if (isOEMDamaged !== undefined) right.push(row("warning", noOEMFile(isOEMDamaged)));
    return {
      ...PLAIN,
      title: L("Cleaning the ME region"),
      left: this.stepBlocks,
      right,
      action: L("Next"),
      isReady: true,
    };
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.isOEMDamaged */
  private get isOEMDamaged(): boolean | undefined {
    const { need } = this;
    return need?.kind === "settings" ? need.configuration.isOEMDamaged : need?.isDamaged;
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.intelScreen */
  private get intelScreen(): WizardScreen {
    const { version } = this.at;
    return {
      ...PLAIN,
      title: L("Cleaning needs an ME region of the same version"),
      left: [
        row("failed", foreignIntel()),
        row("failed", L("ByteRipper does not have intel.cfg for version %1$@.", version)),
        row(
          "warning",
          L(
            "With the present file the ME would create its working files from settings of another version and may work with errors."
          )
        ),
      ],
      right: [
        title(L("Choose a file")),
        {
          kind: "text",
          text: L(
            "An ME region of version %1$@, or an image with it. Intel's universal region will do.",
            version
          ),
        },
        ...this.blocksOf(this.intelFile),
      ],
      action: L("Next"),
      isReady: this.need !== undefined || this.plan !== undefined,
    };
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.settingsScreen */
  private get settingsScreen(): WizardScreen {
    const { need, choice, chosen } = this;
    if (need === undefined) return this.singleScreen;
    const next = { ...PLAIN, action: L("Next"), isReady: this.plan !== undefined };
    if (need.kind === "wholeFile") {
      return {
        ...next,
        title: L("Cleaning needs a file with the OEM settings"),
        left: [
          row("failed", noOEMFile(need.isDamaged)),
          row("failed", causeExplanation(need.cause)),
          row("warning", L("Without the OEM settings the board may not start.")),
        ],
        right: [
          title(L("Choose a file")),
          { kind: "text", text: wantedFile() },
          ...this.blocksOf(chosen),
        ],
      };
    }
    const { configuration } = need;
    const plan = choice === "file" ? planOf(chosen?.result) : undefined;
    const intro =
      plan !== undefined
        ? L(
            "The OEM settings will be restored from the MFS working files, the missing ones taken from the chosen file."
          )
        : configuration.isOEMDamaged
          ? L(
              "The file with the OEM settings in the MFS (fitc.cfg) is damaged. Cleaning can restore these settings from the MFS working files, but not completely:"
            )
          : L(
              "The MFS has no file with the OEM settings (fitc.cfg). Cleaning can restore these settings from the MFS working files, but not completely:"
            );
    return {
      ...next,
      title: L("Some OEM settings cannot be restored from the MFS"),
      intro,
      left:
        plan === undefined
          ? lost(configuration)
          : taken(plan.outcome.configuration, chosen?.name ?? ""),
      right: [
        title(L("What to do with these settings?")),
        {
          kind: "choice",
          choice: "file",
          text: L("Take them from another file"),
          isOn: choice === "file",
        },
        { kind: "under", blocks: [note(wantedFile()), ...this.blocksOf(chosen)] },
        {
          kind: "choice",
          choice: "asIs",
          text: L("Clear without them"),
          isOn: choice === "asIs",
        },
        { kind: "under", blocks: asIs(configuration).map(note) },
      ],
    };
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.confirmationScreen */
  private get confirmationScreen(): WizardScreen {
    const { plan } = this;
    const asked = { ...PLAIN, title: L("Clear the ME region?") };
    if (plan === undefined) return asked;
    return {
      ...asked,
      left: this.changes(plan),
      right: this.warnings(plan),
      action: L("Clear ME", { context: "dialog" }),
      isReady: true,
    };
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.changes */
  private changes(plan: CleaningPlan): readonly WizardBlock[] {
    const names = { file: this.chosen?.name ?? "", intelFile: this.intelFile?.name ?? "" };
    return [
      heading(L("What changes")),
      ...cleaningChanges(plan.outcome, names).map((text) => row("info", text)),
    ];
  }

  /** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.warnings */
  private warnings(plan: CleaningPlan): readonly WizardBlock[] {
    return [
      heading(L("Warnings")),
      ...cleaningWarnings(plan.outcome, this.manufacturing).map((text) => row("warning", text)),
    ];
  }

  // MARK: - A chosen file

  /**
   * The file and what came of it, and the button that chooses one.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.blocks
   */
  private blocksOf(file: ChosenFile | undefined): readonly WizardBlock[] {
    if (file === undefined) return [{ kind: "fileButton", text: L("Choose File…") }];
    const { version: dump } = this.at;
    const { result, version: given } = file;
    const another: WizardBlock = { kind: "fileButton", text: L("Choose Another File…") };
    const blocks: WizardBlock[] = [note(L("Chosen file:")), { kind: "file", text: file.name }];
    if (result === undefined) return [...blocks, row("running", L("Checking the file…")), another];
    // `intel.cfg` was taken; the OEM's file is asked for on the next page.
    const isFound =
      "plan" in result || (file.isIntel && refusalOf(result)?.kind === "noOEMConfiguration");
    const unfit = "unfit" in result ? result.unfit.kind : undefined;
    // The reason names both versions.
    const isVersionSaid = unfit === "otherGeneration" || unfit === "otherBuild";
    if (given !== undefined && !isVersionSaid) {
      blocks.push(
        given === dump
          ? row("done", L("ME version %1$@, as in the dump", given))
          : row("warning", L("ME version %1$@, the dump has %2$@", given, dump))
      );
    }
    blocks.push(
      isFound
        ? row("done", file.isIntel ? L("intel.cfg found") : L("fitc.cfg found"))
        : row("failed", fileExplanation(result, given ?? "", dump))
    );
    return [...blocks, another];
  }
}

const PLAIN = { trail: [], current: 0, left: [], right: [], isReady: false, hasBack: false };

// MARK: - The settings

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.wantedFile */
const wantedFile = (): string =>
  L("The vendor's BIOS or a dump of the same board with fitc.cfg in its MFS.");

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.lost */
const lost = (configuration: CleanedConfiguration): readonly WizardBlock[] => [
  ...group(
    L("Encrypted in the MFS"),
    configuration.unread.filter((path) => !configuration.lost.includes(path))
  ),
  ...group(L("Missing or damaged in the MFS"), configuration.lost),
  ...group(L("May differ from the original fitc.cfg"), configuration.uncertain),
];

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.taken */
const taken = (configuration: CleanedConfiguration, name: string): readonly WizardBlock[] => [
  ...group(L("To be taken from %1$@:", name), configuration.source?.settings ?? []),
  ...group(L("Not in the chosen file"), [...configuration.unread, ...configuration.uncertain]),
];

/** @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.group */
const group = (text: string, paths: readonly string[]): readonly WizardBlock[] =>
  paths.length === 0
    ? []
    : [
        title(text),
        ...[...new Set(paths.map(settingName))].map(
          (name): WizardBlock => ({ kind: "setting", name, purpose: settingPurpose(name) })
        ),
      ];

/**
 * What the settings hold when the region is cleaned without a file.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaningWizard.swift#MEACleaningWizard.asIs
 */
function asIs(configuration: CleanedConfiguration): readonly string[] {
  const { unread, uncertain } = configuration;
  const eom = uncertain.filter((path) => settingName(path) === "eom");
  const running = uncertain.filter((path) => !eom.includes(path));
  if (
    unread.length > 0 &&
    configuration.lost.length === 0 &&
    eom.length > 0 &&
    running.length > 0
  ) {
    return [
      L(
        "The encrypted settings and eom get Intel's defaults; %1$@ get the values of the MFS working files.",
        settingNames(running)
      ),
    ];
  }
  const defaults = [...unread, ...eom];
  return [
    ...(defaults.length === 0 ? [] : [L("Get Intel's defaults: %1$@.", settingNames(defaults))]),
    ...(running.length === 0
      ? []
      : [L("Get the values of the MFS working files: %1$@.", settingNames(running))]),
  ];
}
