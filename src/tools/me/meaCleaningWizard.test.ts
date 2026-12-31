import { describe, expect, it } from "vitest";
import {
  type CleanedConfiguration,
  type GivenSettings,
  KEPT_CONFIGURATION,
  NOTHING_GIVEN,
} from "@/firmware/me/cleaning/meRegionCleaner";
import {
  type ChosenFile,
  type CleaningResult,
  MEACleaningWizard,
  type WizardBlock,
} from "@/tools/me/meaCleaningWizard";

/**
 * The pages of Clear ME, without the dialog.
 *
 * @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests
 */
describe("the wizard of Clear ME", () => {
  /** @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.own */
  const own = "12.0.39.1431";
  const configured = (change: Partial<CleanedConfiguration>): CleanedConfiguration => ({
    ...KEPT_CONFIGURATION,
    ...change,
  });
  const given = (change: Partial<GivenSettings>): GivenSettings => ({
    ...NOTHING_GIVEN,
    ...change,
  });
  /** @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.lost */
  const lost = configured({
    isOEMRebuilt: true,
    unread: ["home/pavp/hdcp_ports", "home/x/segreto"],
    uncertain: [
      "home/policy/cfgmgr/cfg_rules",
      "home/chipsetinit/mphytbl",
      "home/icc/mphytbl",
      "home/mca/eom",
    ],
  });
  /** @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.plan */
  const plan = (configuration: CleanedConfiguration = KEPT_CONFIGURATION): CleaningResult => ({
    plan: {
      writes: [],
      over: {} as never,
      outcome: { major: 12, areas: ["MFS", "UEP"], configuration },
    },
  });
  /** @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.wizard */
  const wizardOf = (result: CleaningResult) =>
    new MEACleaningWizard(12, "willNotClose").finish(result, own);
  const foreign = () => wizardOf({ refusal: { kind: "foreignIntelConfiguration" } }).goOn();
  const chosen = (name: string, change: Partial<ChosenFile> = {}): ChosenFile => ({
    name,
    isIntel: false,
    ...change,
  });
  /** @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.texts */
  const texts = (blocks: readonly WizardBlock[]): string[] =>
    blocks.flatMap((block) => {
      if (block.kind === "under") return texts(block.blocks);
      return [block.kind === "setting" ? block.name : block.text];
    });
  const left = (wizard: MEACleaningWizard) => texts(wizard.screen.left);
  const right = (wizard: MEACleaningWizard) => texts(wizard.screen.right);

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.testARegionWithItsSettingsNeedsOneWindow
  it("needs one window for a region with its settings", () => {
    const working = new MEACleaningWizard(12, undefined).show("checking");
    expect(working.screen.isReady).toBe(false);
    expect(working.plan).toBeUndefined();
    // Closed while it is worked out: the user's doing.
    expect(working.isRefused).toBe(false);
    const wizard = working.finish(plan(), own);
    expect(wizard.isRefused).toBe(false);
    expect(wizard.isLast).toBe(true);
    expect(wizard.screen.trail).toEqual([]);
    expect(wizard.screen.isReady).toBe(true);
    expect(wizard.plan).toBeDefined();
    expect(right(wizard)).toContain("The OEM settings will be kept.");
    expect(wizard.goOn().page).toBe("preparation");
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.testARefusalHasNoButtonButClose
  it("has no button but Close for a refusal", () => {
    const wizard = wizardOf({ refusal: { kind: "damagedEFS" } });
    expect(wizard.screen.action).toBeUndefined();
    expect(wizard.isRefused).toBe(true);
    expect(wizard.plan).toBeUndefined();
    expect(wizard.screen.title).toBe("The ME region was not changed");
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.testTheReaderChoosesWhatBecomesOfTheLostSettings
  it("lets the reader choose what becomes of the lost settings", () => {
    const first = wizardOf(plan(lost));
    expect(first.isLast).toBe(false);
    const asked = first.goOn();
    expect(asked.page).toBe("settings");
    expect(asked.screen.isReady, "nothing is chosen").toBe(false);
    expect(left(asked)).toEqual([
      "Encrypted in the MFS",
      "hdcp_ports",
      "segreto",
      "May differ from the original fitc.cfg",
      "cfg_rules",
      "mphytbl",
      "eom",
    ]);
    expect(right(asked)).toContain(
      "The encrypted settings and eom get Intel's defaults; cfg_rules, mphytbl get the values of the MFS working files."
    );
    expect(asked.goOn().page).toBe("settings");

    const last = asked.choose("asIs").goOn();
    expect(last.page).toBe("confirmation");
    expect(last.isLast).toBe(true);
    expect(last.plan?.outcome.configuration).toEqual(lost);
    expect(last.goBack().choice).toBe("asIs");
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.testAChosenFileIsTakenOrSaidToBeOfNoUse
  it("takes a chosen file, or says it is of no use", () => {
    const reading = wizardOf(plan(lost)).goOn().chooseFile(chosen("a.bin"));
    expect(reading.screen.isReady, "it is being read").toBe(false);

    const useless = reading.finishReading(
      chosen("a.bin", { version: own, result: { unfit: { kind: "noSettings", isStock: true } } })
    );
    expect(useless.screen.isReady).toBe(false);
    expect(right(useless)).toContain("No fitc.cfg: this is Intel's universal ME region");
    expect(left(useless)).toContain("Encrypted in the MFS");

    const joined: CleanedConfiguration = {
      ...lost,
      unread: ["home/x/segreto"],
      uncertain: [],
      source: given({
        settings: ["home/pavp/hdcp_ports", "home/mca/eom"],
        closesManufacturing: true,
      }),
    };
    const taken = useless.chooseFile(
      chosen("b.bin", { version: "12.0.32.1421", result: plan(joined) })
    );
    expect(taken.screen.isReady).toBe(true);
    expect(left(taken)).toEqual([
      "To be taken from b.bin:",
      "hdcp_ports",
      "eom",
      "Not in the chosen file",
      "segreto",
    ]);
    expect(right(taken)).toContain("ME version 12.0.32.1421, the dump has 12.0.39.1431");
    const last = taken.goOn();
    expect(left(last).some((text) => text.endsWith("the missing ones taken from b.bin."))).toBe(
      true
    );
    expect(right(last)).toContain(
      "The first boot closes End of Manufacturing. This cannot be undone."
    );
    expect(last.plan?.outcome.configuration).toEqual(joined);

    // The other way is still open, and the file is remembered.
    const back = last.goBack().choose("asIs");
    expect(back.plan?.outcome.configuration).toEqual(lost);
    expect(back.chosen?.name).toBe("b.bin");
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.testWithoutAnySettingsAFileIsNeeded
  it("needs a file where there are no settings at all", () => {
    const first = wizardOf({
      refusal: {
        kind: "noOEMConfiguration",
        isDamaged: true,
        cause: { kind: "missing", paths: ["home/icc/prof0", "home/gpio/csme_pins"] },
      },
    });
    expect(first.screen.isReady).toBe(true);
    const asked = first.goOn();
    expect(left(asked).slice(0, 2)).toEqual([
      "The file with the OEM settings in the MFS (fitc.cfg) is damaged.",
      "It cannot be restored from the MFS working files; missing: prof0, csme_pins.",
    ]);
    expect(right(asked)).not.toContain("Clear without them");
    const asIs = asked.choose("asIs");
    expect(asIs.screen.isReady).toBe(false);
    const whole = plan(configured({ source: given({ isOEMTaken: true }) }));
    const last = asIs.chooseFile(chosen("a.bin", { version: own, result: whole })).goOn();
    expect(left(last)).toContain("The OEM settings will be taken from a.bin.");
  });

  // Intel's file may be of any board, so the OEM's settings are asked for on a page of their own.
  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.testIntelsFileAndTheOEMsAreAskedForApart
  it("asks for Intel's file and the OEM's apart", () => {
    const asked = foreign();
    expect(asked.page).toBe("intel");
    expect(asked.screen.isReady).toBe(false);
    expect(left(asked)).toContain("ByteRipper does not have intel.cfg for version 12.0.39.1431.");
    const intel = (name: string, change: Partial<ChosenFile> = {}) =>
      chosen(name, { isIntel: true, ...change });
    const other = asked.chooseFile(
      intel("a.bin", { version: "12.0.32.1421", result: { unfit: { kind: "otherBuild" } } })
    );
    expect(other.screen.isReady).toBe(false);
    expect(right(other)).toContain(
      "ME version 12.0.32.1421: its intel.cfg does not suit version 12.0.39.1431"
    );

    const configuration: CleanedConfiguration = {
      ...lost,
      isIntelReplaced: true,
      source: given({ isIntelTaken: true }),
    };
    const ready = other.chooseFile(intel("b.bin", { version: own, result: plan(configuration) }));
    expect(ready.choice).toBeUndefined();
    expect(ready.screen.trail).toEqual([
      "1. Preparation",
      "2. Intel settings",
      "3. OEM settings",
      "4. Confirmation",
    ]);
    const settings = ready.goOn();
    expect(settings.page).toBe("settings");
    expect(left(settings)).toContain("hdcp_ports");
    expect(settings.screen.isReady).toBe(false);
    const last = settings.choose("asIs").goOn();
    expect(left(last)).toContain("Intel's default settings (intel.cfg) will be taken from b.bin.");
    const back = last.goBack().chooseFile(chosen("c.bin")).goBack();
    expect(back.page).toBe("intel");
    expect(back.chooseFile(intel("d.bin")).chosen, "its reading was stopped").toBeUndefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.testIntelsFileAloneIsEnoughWhereTheOEMsIsThere
  it("needs Intel's file alone where the OEM's is there", () => {
    const configuration = configured({
      isIntelReplaced: true,
      source: given({ isIntelTaken: true }),
    });
    const wizard = foreign()
      .chooseFile(chosen("a.bin", { isIntel: true, version: own, result: plan(configuration) }))
      .goOn();
    expect(wizard.page).toBe("confirmation");
    expect(wizard.plan).toBeDefined();
  });

  // @upstream Modules/MEATool/Tests/MEAToolTests/MEACleaningWizardTests.swift#MEACleaningWizardTests.testAfterIntelsFileTheWholeOfTheOEMsMayBeWanted
  it("may want the whole of the OEM's after Intel's file", () => {
    const wizard = foreign().chooseFile(
      chosen("a.bin", {
        isIntel: true,
        version: own,
        result: {
          refusal: {
            kind: "noOEMConfiguration",
            isDamaged: false,
            cause: { kind: "missing", paths: ["home/a/x"] },
          },
        },
      })
    );
    expect(right(wizard)).toContain("intel.cfg found");
    const next = wizard.goOn();
    expect(next.screen.title).toBe("Cleaning needs a file with the OEM settings");
    expect(next.screen.isReady).toBe(false);
  });
});
