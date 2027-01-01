import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sourceOver } from "@/firmware/byteSource";
import { ImageReader } from "@/firmware/imageReader";
import {
  type CleanedConfiguration,
  KEPT_CONFIGURATION,
} from "@/firmware/me/cleaning/meRegionCleaner";
import { descriptor as descriptorBytes } from "@/firmware/testing/testImage";
import { readDescriptorInfo } from "@/firmware/uefi/descriptorInfo";
import { type CleaningDialogState, MeaCleaningDialog } from "@/tools/me/MeaCleaningDialog";
import { MeaCleaningSheet } from "@/tools/me/MeaCleaningSheet";
import { MeaUnlockedDialog } from "@/tools/me/MeaUnlockedDialog";
import { MEACleaningWizard } from "@/tools/me/meaCleaningWizard";
import { untriedConfigurationMajor } from "@/tools/me/meaConfiguration";
import { ConfigurationView, configurationTopHidden } from "@/tools/me/meTool";
import { configurationUntried } from "@/tools/meaConfigurationText";

const NOTHING = () => {};
const BYTES = descriptorBytes({ regions: [], masters: [{ read: 0xfff, write: 0xfff }] });

describe("the dialog after Unlock FD", () => {
  const markup = (hasDescriptor: boolean) =>
    renderToStaticMarkup(
      <MeaUnlockedDialog
        outcome={{ eom: "cleared", isInitialized: true }}
        descriptor={
          hasDescriptor ? readDescriptorInfo(0, new ImageReader(sourceOver(BYTES))) : undefined
        }
        onAnswer={NOTHING}
      />
    );

  // @upstream ByteRipperTests/MEAToolFlowTests.swift#MEAToolFlowTests.testTheUnlockedDialogShowsTheChangeAndTheRights
  it("shows the change and the rights", () => {
    const html = markup(true);
    // Close is first, so it has the keyboard and Return presses it.
    const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((one) => one[1]);
    expect(buttons).toEqual(["Close", "Show Descriptor"]);
    for (const text of [
      "EOM on First Boot: Enabled → Disabled",
      "Region access settings",
      "BIOS access table",
      "The change can be undone.",
    ]) {
      expect(html).toContain(text);
    }
    expect(html.match(/<table/g)).toHaveLength(2);
  });

  it("shows the change alone where the rights cannot be read back", () => {
    const html = markup(false);
    expect(html).toContain("EOM on First Boot: Enabled → Disabled");
    expect(html).not.toContain("me-unlocked-tables");
  });
});

describe("the dialog of Unlock FD", () => {
  const shown = (state: CleaningDialogState) =>
    renderToStaticMarkup(<MeaCleaningDialog state={state} onAnswer={NOTHING} />);

  // @web-only the default button is marked by its look; an `NSAlert` marks its first by itself
  it("asks with its action as the default button, and only closes on a refusal", () => {
    const asked = shown({ kind: "asking", lines: [{ text: "Why", isWarning: true }] });
    expect(asked).toMatch(/is-default">Unlock FD</);
    expect(asked).toContain("Why");
    const refused = shown({ kind: "refused", reason: "Why" });
    expect(refused).toContain("The flash descriptor was not changed");
    expect(refused).not.toContain("is-default");
  });
});

describe("the dialog of Clear ME", () => {
  const plan = (configuration: Partial<CleanedConfiguration>) => ({
    plan: {
      writes: [],
      over: {} as never,
      outcome: {
        major: 12,
        areas: ["MFS"],
        configuration: { ...KEPT_CONFIGURATION, ...configuration },
      },
    },
  });
  const shown = (wizard: MEACleaningWizard) =>
    renderToStaticMarkup(
      <MeaCleaningSheet wizard={wizard} onChange={NOTHING} onChooseFile={NOTHING} onEnd={NOTHING} />
    );
  const buttons = (html: string) =>
    [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((one) => one[1]);
  const begun = new MEACleaningWizard(12, "unknown");

  // @upstream ByteRipperTests/MEAToolFlowTests.swift#MEAToolFlowTests.testTheCleaningSheetStaysOnTheScreen
  // @upstream-differs staying on the screen is the stylesheet's; here, what each page shows
  it("shows the steps, then the pages, each with its buttons", () => {
    const working = shown(begun.show("checking"));
    expect([...working.matchAll(/data-mark="(\w+)"/g)].map((one) => one[1])).toEqual([
      "done",
      "running",
      "waiting",
      "waiting",
      "waiting",
    ]);
    expect(working).toMatch(/is-default" disabled="">Clear ME</);

    const ready = begun.finish(plan({ isOEMRebuilt: true, unread: ["home/a/x"] }), "12.0.39.1431");
    expect(buttons(shown(ready))).toEqual(["Cancel", "Next"]);
    const settings = ready.goOn();
    const html = shown(settings);
    expect(buttons(html)).toEqual(["Choose File…", "Cancel", "Back", "Next"]);
    expect(html).toMatch(/disabled="">Next</);
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-current="step">2\. OEM settings</);
    const last = shown(settings.choose("asIs").goOn());
    expect(buttons(last)).toEqual(["Cancel", "Back", "Clear ME"]);
    expect(last).toMatch(/is-default">Clear ME</);
  });

  it("has nothing to press but Close on a refusal", () => {
    expect(buttons(shown(begun.finish({ refusal: { kind: "damagedEFS" } }, "")))).toEqual([
      "Close",
    ]);
  });
});

describe("the Configuration tab's column names", () => {
  const names = (row: { fitc?: string; mfs?: string }, isOEMMissing = false) => {
    const html = renderToStaticMarkup(
      <ConfigurationView
        isOEMMissing={isOEMMissing}
        blocks={[
          {
            alias: "A",
            detail: "/a, 1 byte",
            rows: [{ name: "Setting", identifier: "s", disabled: false, ...row }],
          } as never,
        ]}
      />
    );
    const heading = html.slice(html.indexOf("me-configuration-heading"), html.indexOf("<h3"));
    return [...heading.matchAll(/<d[td]>(.*?)<\/d[td]>/g)].map((one) => one[1]);
  };

  // @upstream ByteRipperTests/MEAToolFlowTests.swift#MEAToolFlowTests.testTheConfigurationTopStaysInSight
  // @upstream-differs staying in sight is the stylesheet's (`position: sticky`); here, what is said
  it("say what each column holds", () => {
    expect(names({ fitc: "No", mfs: "Yes" })).toEqual([
      "Parameter",
      "FITC<span>OEM settings</span>",
      "MFS<span>working settings</span>",
    ]);
    expect(names({ fitc: "No", mfs: "Yes" }, true)[1]).toBe("Intel<span>defaults</span>");
    expect(names({ mfs: "Yes" })).toEqual(["Parameter", "MFS<span>working settings</span>"]);
  });

  // A generation whose map no dump has confirmed says so over its rows.
  // @upstream ByteRipperTests/MEAToolFlowTests.swift#MEAToolFlowTests.testAnUntriedMapIsNamedOverTheConfiguration
  it("stand under a warning where the map has met no dump", () => {
    const block = {
      alias: "A",
      detail: "/a, 1 byte",
      rows: [{ name: "Setting", identifier: "s", disabled: false, fitc: "No", mfs: "Yes" }],
    } as never;
    const warning = configurationUntried(21);
    expect(warning).toContain("CSME 21");
    expect(
      renderToStaticMarkup(<ConfigurationView blocks={[block]} untriedMajor={21} />)
    ).toContain(warning);
    expect(renderToStaticMarkup(<ConfigurationView blocks={[block]} />)).not.toContain(warning);

    const analysis = (major: number, configuration: unknown[]) =>
      ({ version: { major }, configuration }) as never;
    expect(untriedConfigurationMajor(analysis(21, [{}]))).toBe(21);
    expect(untriedConfigurationMajor(analysis(21, []))).toBeUndefined();
    expect(untriedConfigurationMajor(analysis(20, [{}]))).toBeUndefined();
  });

  // @upstream Modules/MEATool/Sources/MEAToolUI/MEAConfigurationFloatingTop.swift#MEAConfigurationFloatingTop.fitNames
  it("stay alone where the warnings would take half of a low panel", () => {
    expect(configurationTopHidden(150, 100, 300)).toBe(0);
    expect(configurationTopHidden(150, 100, 299)).toBe(100);
  });
});
