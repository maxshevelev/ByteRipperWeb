import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { hideAbout, showAbout } from "@/state/aboutStore";
import { AboutDialog, licenceTexts } from "@/ui/shell/AboutDialog";
import { licence, notices } from "@/ui/shell/licenceTexts";

/** The dialog as it is drawn, open. */
function drawn(): string {
  showAbout();
  return renderToStaticMarkup(<AboutDialog />);
}

/** The text a reader sees, tags taken out and entities read. */
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&");

/** Every link the dialog draws. */
const links = (html: string): string[] =>
  [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1] ?? "");

describe("the About dialog", () => {
  afterEach(hideAbout);

  // @upstream ByteRipperTests/AboutCreditsTests.swift#AboutCreditsTests.testTheCreditsNameEveryProjectAndItsAuthor
  it("names every project and its author", () => {
    const shown = text(drawn());
    for (const name of [
      "UEFITool",
      "LongSoft",
      "MEAnalyzer",
      "CPUMicrocodes",
      "platomav",
      "LenovoDMIDecryptor",
      "Shmurkio",
    ]) {
      expect(shown).toContain(name);
    }
  });

  // @upstream ByteRipperTests/AboutCreditsTests.swift#AboutCreditsTests.testEachProjectSaysWhatWasTakenFromIt
  it("says what was taken from each project", () => {
    const shown = text(drawn());
    for (const taken of [
      "GUID-name catalogue",
      "MEA.dat",
      "Huffman.dat",
      "CPU microcodes",
      "LENV blocks",
    ]) {
      expect(shown).toContain(taken);
    }
  });

  // @upstream ByteRipperTests/AboutCreditsTests.swift#AboutCreditsTests.testEachProjectAndAuthorCarriesItsLink
  it("links each project and each author", () => {
    const drawnLinks = links(drawn());
    for (const url of [
      "https://github.com/LongSoft/UEFITool",
      "https://github.com/LongSoft",
      "https://github.com/platomav/MEAnalyzer",
      "https://github.com/platomav/CPUMicrocodes",
      "https://github.com/platomav",
      "https://github.com/Shmurkio/LenovoDMIDecryptor",
      "https://github.com/Shmurkio",
    ]) {
      expect(drawnLinks).toContain(url);
    }
  });

  /**
   * The licence and the notices are part of the app and the dialog offers both, each under its
   * own title: nothing to download, and the texts are the repository's `LICENSE` and
   * `THIRD_PARTY_NOTICES.md`.
   *
   * @upstream ByteRipperTests/AboutCreditsTests.swift#AboutCreditsTests.testTheLicenceTextsAreInTheAppAndLinked
   */
  it("offers the licence and the third-party notices, which the app carries", () => {
    const titles = [...drawn().matchAll(/<summary>([^<]*)<\/summary>/g)].map((match) => match[1]);
    expect(titles).toEqual(["License", "Third-party components"]);
    expect(licenceTexts()).toEqual([
      { title: "License", of: "licence" },
      { title: "Third-party components", of: "notices" },
    ]);
    expect(licence.startsWith("MIT License\n")).toBe(true);
    expect(notices.startsWith("# Third-party notices\n")).toBe(true);
  });
});
