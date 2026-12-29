import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sourceOver } from "@/firmware/byteSource";
import { ImageReader } from "@/firmware/imageReader";
import { descriptor as descriptorBytes } from "@/firmware/testing/testImage";
import { readDescriptorInfo } from "@/firmware/uefi/descriptorInfo";
import {
  type CleaningDialogState,
  cleaningStepMarks,
  cleanWords,
  MeaCleaningDialog,
  unlockWords,
} from "@/tools/me/MeaCleaningDialog";
import { MeaUnlockedDialog } from "@/tools/me/MeaUnlockedDialog";
import { cleaningSteps } from "@/tools/me/meaCleaning";
import { ConfigurationView, configurationTopHidden } from "@/tools/me/meTool";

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

// @web-only upstream's tests leave the steps without a case of their own
describe("the steps of Clear ME's dialog", () => {
  const steps = cleaningSteps(14);
  const marks = (state: CleaningDialogState) =>
    cleaningStepMarks(steps, state).map(({ mark }) => mark);

  it("stand as far as the work has come", () => {
    expect(marks({ kind: "working", step: "checking" })).toEqual([
      "done",
      "running",
      "later",
      "later",
      "later",
    ]);
    expect(marks({ kind: "asking", lines: [] })).toEqual(Array(5).fill("done"));
    expect(marks({ kind: "refused", reason: "", step: "checking" })).toEqual([
      "done",
      "failed",
      "later",
      "later",
      "later",
    ]);
    expect(marks({ kind: "refused", reason: "" })[0]).toBe("failed");
  });

  it("stay over the question and the refusal, a line between them", () => {
    const shown = (state: CleaningDialogState, unlocks = false) =>
      renderToStaticMarkup(
        <MeaCleaningDialog
          words={unlocks ? unlockWords() : cleanWords()}
          {...(unlocks ? {} : { steps })}
          state={state}
          onAnswer={NOTHING}
        />
      );
    const line = /data-mark.*<hr[^>]*>.*Why/s;
    expect(shown({ kind: "asking", lines: [{ text: "Why", isWarning: false }] })).toMatch(line);
    expect(shown({ kind: "refused", reason: "Why", step: "checking" })).toMatch(line);
    expect(shown({ kind: "working", step: "checking" })).not.toContain("<hr");
    // @web-only the default button is marked by its look; an `NSAlert` marks its first by itself
    for (const unlocks of [false, true]) {
      const asked = shown({ kind: "asking", lines: [] }, unlocks);
      expect(asked).toMatch(/is-default">(Clear ME|Unlock FD)</);
    }
    // Unlock FD has no steps, and nothing to part from them.
    expect(shown({ kind: "refused", reason: "Why" }, true)).not.toContain("<hr");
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

  // @upstream Modules/MEATool/Sources/MEAToolUI/MEAConfigurationFloatingTop.swift#MEAConfigurationFloatingTop.fitNames
  it("stay alone where the warnings would take half of a low panel", () => {
    expect(configurationTopHidden(150, 100, 300)).toBe(0);
    expect(configurationTopHidden(150, 100, 299)).toBe(100);
  });
});
