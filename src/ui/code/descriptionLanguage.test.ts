import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DescriptionSections } from "@/core/codeAnalysis/descriptionSections";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import type { ServedLanguage } from "@/core/codeAnalysis/servedTranslations";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { forgetCatalogues, keepCatalogue } from "@/core/localization/localization";
import { applyLanguage } from "@/state/settingsStore";
import { CodeDescription } from "@/ui/code/codeDescription";
import { DescriptionLanguage } from "@/ui/toolPanel/descriptionLanguage";

/**
 * The description in the languages it has: what is offered, what is shown, and what of a
 * translated text may be followed.
 *
 * @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests
 */

const ENGLISH =
  "# Fan\n\nRuns the fan.\n\n## What it does\n\nSee [the page](https://example.com/a).\n\n## Terms\n\nPWM.\n";

const russian = (does = "Смотрите [страницу](https://example.com/a).") => ({
  summary: "# Fan\n\nУправляет вентилятором.\n",
  "What it does": `${does}\n`,
  Terms: "ШИМ.\n",
});

function texts(languages: Record<string, Record<string, string>>, stale = false): DescriptionTexts {
  const english = new DescriptionSections(ENGLISH);
  const other = SHA256Digest.of("another");
  return DescriptionTexts.make(
    ENGLISH,
    new Map(
      Object.entries(languages).map(([code, sections]): [string, ServedLanguage] => [
        code,
        {
          textDigest: other,
          confirmedAt: "2026-12-30T12:00:00Z",
          sections: new Map(
            Object.entries(sections).map(([name, text]) => [
              name,
              { source: stale ? other : (english.section(name)?.digest ?? other), text },
            ])
          ),
        },
      ])
    )
  );
}

const links = (view: CodeDescription) =>
  view.document.paragraphs
    .flatMap((block) => block.runs)
    .flatMap((run) => (run.link === undefined ? [] : [run.link]));

/** A view that follows the choice, as a pane's does. */
function makeView(): CodeDescription {
  const view = new CodeDescription();
  stops.push(DescriptionLanguage.observe(() => view.showAgain()));
  return view;
}
const stops: (() => void)[] = [];

beforeEach(async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    removeItem: (key: string) => void kept.delete(key),
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
  keepCatalogue(await loadCatalogue("ru"));
  DescriptionLanguage.choose("en");
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  forgetCatalogues();
  vi.unstubAllGlobals();
});

describe("the description's language", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testTheFeedsTextTakesThePlaceOfTheShownOne
  it("puts a translation that comes in the place of the English", () => {
    DescriptionLanguage.choose("ru");
    const view = makeView();
    view.show(DescriptionTexts.make(ENGLISH));
    expect(view.document.text).toContain("Runs the fan.");
    view.refresh(texts({ ru: russian() }));
    expect(view.document.text).toContain("Управляет вентилятором.");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testOnlyWhatTheModuleHasIsOffered
  it("offers only what the module has, each named in itself", () => {
    expect(DescriptionTexts.languages(DescriptionTexts.make(ENGLISH))).toEqual(["en"]);
    const given = texts({ ru: russian(), fr: russian() });
    expect(DescriptionTexts.languages(given).map(DescriptionLanguage.nameOf)).toEqual([
      "English",
      "Français",
      "Русский",
    ]);
    const view = makeView();
    view.show(given);
    expect(view.document.text).toContain("Runs the fan.");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testAChoiceHoldsForEveryDescriptionAndDrawsTheHeadings
  it("holds a choice for every description and draws the headings in it", () => {
    const view = makeView();
    const other = makeView();
    view.show(texts({ ru: russian() }));
    other.show(texts({ ru: russian() }));
    const told = vi.fn();
    other.onTextChanged = told;
    view.chooseLanguage("ru");
    for (const shown of [view, other]) {
      expect(shown.document.text).toContain("Управляет вентилятором.");
      expect(shown.sections.map((section) => section.title)).toEqual(["Что делает", "Термины"]);
    }
    expect(told).toHaveBeenCalledTimes(1);
    // A module without it is in English, and the choice stays.
    other.show(ENGLISH);
    expect(other.document.text).toContain("Runs the fan.");
    expect(DescriptionLanguage.wanted).toBe("ru");
  });

  // @web-only upstream's app takes another language when it is started again
  it("follows the app's language until a choice is made", async () => {
    localStorage.removeItem(DescriptionLanguage.key);
    const view = makeView();
    view.show(texts({ ru: russian(), en: russian() }));
    // Told of as a language of its own, the original is still the description itself.
    expect(DescriptionTexts.languages(view.texts)).toEqual(["en", "ru"]);
    expect(view.document.text).toContain("Runs the fan.");
    await applyLanguage("ru");
    expect(view.document.text).toContain("Управляет вентилятором.");
  });

  // @web-only upstream's catalogues are at hand in every language
  it("draws the headings again once the words of a language the app does not speak come", async () => {
    forgetCatalogues();
    const view = makeView();
    view.show(texts({ ru: russian() }));
    view.chooseLanguage("ru");
    await vi.waitFor(() =>
      expect(view.sections.map((section) => section.title)).toEqual(["Что делает", "Термины"])
    );
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testNothingMovesWhileTheWordsStay
  it("moves nothing while the words stay", () => {
    const view = makeView();
    view.show(ENGLISH);
    const told = vi.fn();
    view.onTextChanged = told;
    view.onLanguageShown = told;
    view.comparesOnRequest = true;
    view.comparesOnRequest = false;
    DescriptionLanguage.choose("ru");
    expect(told).not.toHaveBeenCalled();
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testATranslationThatComesKeepsTheSection
  it("shows a translation that comes at the section being read", () => {
    DescriptionLanguage.choose("ru");
    const view = makeView();
    view.show(ENGLISH);
    view.readingSection = 1;
    const shown = vi.fn();
    view.onLanguageShown = shown;
    view.refresh(texts({ ru: russian() }));
    expect(shown).toHaveBeenCalledWith(1);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testAnOlderTranslationSaysSoOnTheSwitchAlone
  it("leaves an older translation's text as it is", () => {
    DescriptionLanguage.choose("ru");
    const view = makeView();
    view.show(texts({ ru: russian() }));
    const { text } = view.document;
    view.show(texts({ ru: russian() }, true));
    expect(DescriptionTexts.translation(view.texts, "ru")?.isStale).toBe(true);
    expect(view.document.text).toBe(text);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testATranslationsLinksAreThoseItsCheckCompares
  it("follows of a translation only the links its check compares", () => {
    const view = makeView();
    view.show(
      texts({
        ru: russian("Смотрите [страницу](https://example.com/a), [функцию][f].\n\n   [f]: 0x300"),
      })
    );
    view.chooseLanguage("ru");
    expect(links(view)).toHaveLength(1);
    expect(JSON.stringify(links(view)[0])).toContain("https://example.com/a");
    expect(view.document.text).toContain("функцию");
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testHTMLAndPicturesAreNeitherLinksNorAttachments
  it("makes no link of HTML or a picture in a translation", () => {
    const view = makeView();
    view.show(
      texts({
        ru: russian(
          'Вот <a href="https://x.invalid">y</a>, <img src="https://x.invalid/a.png"> и ![a](https://x.invalid/a.png).\n\n<a href="https://x.invalid">z</a>'
        ),
      })
    );
    view.chooseLanguage("ru");
    expect(view.document.text).toContain("Вот");
    expect(links(view)).toEqual([]);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/DescriptionLanguageTests.swift#DescriptionLanguageTests.testAComparisonIsOfTheEnglish
  it("compares the English, and a language chosen ends the comparison", () => {
    const view = makeView();
    view.show(texts({ ru: russian() }));
    view.chooseLanguage("ru");
    view.compare("# Fan\n\nRan the fan.\n");
    // A mark's comparison leaves the translation as it is.
    expect(view.tints).toEqual([]);
    const ended = vi.fn();
    view.onComparisonEnded = ended;
    view.comparesOnRequest = true;
    expect(view.tints.length).toBeGreaterThan(0);
    expect(view.document.text).toContain("Runs the fan.");
    view.chooseLanguage("ru");
    expect(view.tints).toEqual([]);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(view.document.text).toContain("Управляет вентилятором.");
  });
});
