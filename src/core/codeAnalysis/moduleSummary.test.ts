import { describe, expect, it } from "vitest";
import { FieldDisplay } from "@/core/codeAnalysis/fieldDisplay";
import { ModuleSummary } from "@/core/codeAnalysis/moduleSummary";

/** The summary the UEFI tree shows beside a module's file: the paragraph under the title. */
describe("a module's summary", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleSummaryTests.swift#ModuleSummaryTests.testTheSummaryIsTheTextBetweenTheTitleAndTheFirstSection
  it("is the text between the title and the first section", () => {
    const description = [
      "# PeiVariable",
      "",
      "The PEI phase's read-only access to UEFI variables. It installs the",
      "Read Only Variable 2 PPI, which other PEIMs use to read settings.",
      "",
      "## What it is",
      "",
      "- Origin: EDK2",
    ].join("\n");
    expect(ModuleSummary.of(description)).toBe(
      "The PEI phase's read-only access to UEFI variables. It installs the " +
        "Read Only Variable 2 PPI, which other PEIMs use to read settings."
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleSummaryTests.swift#ModuleSummaryTests.testParagraphsStayApartAndInlineMarkdownGoes
  it("keeps paragraphs apart and takes the inline Markdown off", () => {
    const description = [
      "# Module",
      "It calls [ProcessFv](0x9DFD3F8) and `InstallPpi`, **twice**, *always*.",
      "",
      "A second ~~sentence~~ paragraph with Name_With_Underscores and a * b.",
      "## Execution flow",
    ].join("\n");
    expect(ModuleSummary.of(description)).toBe(
      "It calls ProcessFv and InstallPpi, twice, always.\n\n" +
        "A second sentence paragraph with Name_With_Underscores and a * b."
    );
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleSummaryTests.swift#ModuleSummaryTests.testADescriptionWithoutASummaryHasNone
  it("is none for a description without one", () => {
    expect(ModuleSummary.of("# Module\n\n## What it is\n\n- Origin: EDK2\n")).toBeUndefined();
    expect(ModuleSummary.of("")).toBeUndefined();
  });
});

describe("a field's display", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ECFlashDataDecoderTests.swift#ECFlashDataDecoderTests.testADisplayShowsTheValueAsTheReviewSays
  it("shows the value as the review says", () => {
    const temperature = FieldDisplay.make("number", { unit: "°C", none: [0n] });
    expect(FieldDisplay.text(temperature, 0x41n, 1)).toBe("65 °C");
    expect(FieldDisplay.text(temperature, 0n, 1), "0 is no reading").toBeUndefined();
    expect(FieldDisplay.text(FieldDisplay.make("number", { signed: true }), 0xfen, 1)).toBe("-2");
    expect(
      FieldDisplay.text(FieldDisplay.make("number", { unit: "mV", scale: 2, offset: 100 }), 10n, 2)
    ).toBe("120 mV");
    expect(FieldDisplay.text(FieldDisplay.make("hex"), 0x0an, 1)).toBe("0x0A");
    expect(FieldDisplay.fromJSON({ kind: "colour" })).toBeUndefined();
  });
});
