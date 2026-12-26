/**
 * Ported from `LocalizationTests.swift`: which language the app comes out
 * speaking, what a word comes out as, and what happens when nobody has
 * translated it.
 *
 * The catalogues are installed by the tests themselves — nothing here reads a
 * file or asks the browser what language it is in, so the suite says the same
 * thing in Frankfurt as in Moscow.
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  APP_LANGUAGES,
  type AppLanguage,
  type LanguageChoice,
  languageOwnName,
  resolveLanguage,
  storedLanguageChoice,
} from "@/core/localization/appLanguage";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import {
  appLanguage,
  catalogueKeys,
  catalogueString,
  currentLanguage,
  forgetCatalogues,
  formatMessage,
  installCatalogue,
  L,
  LIn,
  LocalizedText,
  withEnglish,
} from "@/core/localization/localization";
import { parseStringsFile } from "@/core/localization/stringsFile";

afterEach(forgetCatalogues);

describe("which language the app comes out speaking", () => {
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#LanguageChoiceTests.testAFixedChoiceIgnoresTheMac
  it("ignores the browser when the reader has chosen", () => {
    expect(resolveLanguage("de", ["ru", "en"])).toBe("de");
  });

  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#LanguageChoiceTests.testFollowingTheMacTakesItsFirstLanguageTheAppHas
  it("takes the browser's first language the app has", () => {
    expect(resolveLanguage("system", ["ru-RU", "en"])).toBe("ru");
    expect(resolveLanguage("system", ["fr", "de"])).toBe("de");
    expect(resolveLanguage("system", ["uk-UA", "ru"])).toBe("uk");
  });

  /** A region says nothing about which translation to show. */
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#LanguageChoiceTests.testARegionMatchesThePlainLanguage
  it("matches a regional name to the plain language behind it", () => {
    expect(resolveLanguage("system", ["de-AT"])).toBe("de");
    expect(resolveLanguage("system", ["ru_RU"])).toBe("ru");
  });

  /**
   * A browser reading a language the app does not have gets English, not the
   * app's guess at the nearest thing.
   */
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#LanguageChoiceTests.testAnUnknownLanguageFallsBackToEnglish
  it("falls back to English for a language it does not ship", () => {
    expect(resolveLanguage("system", ["ja", "ko"])).toBe("en");
    expect(resolveLanguage("system", [])).toBe("en");
  });

  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#LanguageChoiceTests.testTheChoiceSurvivesBeingWrittenDown
  it("reads back every choice that was written down", () => {
    const choices: LanguageChoice[] = ["system", ...APP_LANGUAGES];
    for (const choice of choices) expect(storedLanguageChoice(choice)).toBe(choice);
    // Anything else that turns up in the settings is "follow the browser",
    // which is the state a reader who has never chosen is in.
    expect(storedLanguageChoice(undefined)).toBe("system");
    expect(storedLanguageChoice("klingon")).toBe("system");
  });

  /**
   * A list of languages names each one in itself: a reader looking for their
   * own language must not have to read another one to find it.
   */
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#LanguageChoiceTests.testEachLanguageNamesItselfInItself
  it("names each language in itself", () => {
    expect(languageOwnName("ru")).toBe("Русский");
    expect(languageOwnName("de")).toBe("Deutsch");
    expect(languageOwnName("en")).toBe("English");
    expect(languageOwnName("uk")).toBe("Українська");
  });
});

describe("the catalogue", () => {
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testAKeyWithATranslationIsTranslated
  it("says the translation when there is one", () => {
    installCatalogue({ language: "ru", entries: { "Drop files here": "Перетащите файлы сюда" } });
    expect(L("Drop files here")).toBe("Перетащите файлы сюда");
    installCatalogue({ language: "de", entries: { "Drop files here": "Dateien hierher ziehen" } });
    expect(L("Drop files here")).toBe("Dateien hierher ziehen");
  });

  /**
   * The whole reason the key is the English text: an untranslated string reads
   * as correct English rather than as a key.
   */
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testAnUntranslatedKeyReadsAsItself
  it("says the key itself when nobody has translated it", () => {
    installCatalogue({ language: "ru", entries: {} });
    expect(L("A sentence nobody has translated")).toBe("A sentence nobody has translated");
  });

  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testEnglishIsTheKeysThemselves
  it("is the keys themselves in English", () => {
    expect(L("Drop files here")).toBe("Drop files here");
    expect(currentLanguage()).toBe("en");
  });

  /**
   * One English word is two words elsewhere, and without the context the two
   * uses fight over one entry.
   */
  // @upstream Packages/LocalizedText/Sources/LocalizedText/LocalizedText.swift#L
  it("takes the context's entry, and falls back to the plain key without one", () => {
    installCatalogue({
      language: "ru",
      entries: { "menu|Edit": "Правка", Edit: "Изменить", Save: "Сохранить" },
    });
    expect(L("Edit", { context: "menu" })).toBe("Правка");
    expect(L("Edit")).toBe("Изменить");
    // A language that does not need the distinction writes no such entry.
    expect(L("Save", { context: "menu" })).toBe("Сохранить");
    expect(L("Close", { context: "menu" })).toBe("Close");
  });

  it("fills a context's sentence from the arguments after it", () => {
    installCatalogue({ language: "ru", entries: { "menu|Merge %1$@": "Объединить %1$@" } });
    expect(L("Merge %1$@", { context: "menu" }, "chip.bin")).toBe("Объединить chip.bin");
  });
});

describe("words asked for in a language", () => {
  /**
   * A sentence asked for in a language comes in that language, whatever the app
   * or the scope speaks; one made without a language waits as its key and is put
   * into words by whoever shows it.
   */
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testWordsCanBeAskedForInALanguage
  it("comes in the language asked for, whatever the app speaks", () => {
    // German was spoken first, and the reader has since switched to Russian.
    installCatalogue({ language: "de", entries: { "Drop files here": "Dateien hierher ziehen" } });
    installCatalogue({ language: "ru", entries: { "Drop files here": "Перетащите файлы сюда" } });
    expect(LIn("Drop files here", "en")).toBe("Drop files here");
    expect(LIn("Drop files here", "de")).toBe("Dateien hierher ziehen");
    expect(withEnglish(() => LIn("Drop files here", appLanguage()))).toBe("Перетащите файлы сюда");

    const made = LocalizedText.of("Drop files here");
    expect(made.textIn("en")).toBe("Drop files here");
    expect(made.text).toBe("Перетащите файлы сюда");
    expect(LocalizedText.verbatim("as is").textIn("de")).toBe("as is");
    expect(L("Drop files here")).toBe("Перетащите файлы сюда");
  });

  /**
   * A sentence inside a sentence, and sentences joined, are put into words in the language the
   * whole is — and stay so after a worker's message has carried them as plain data.
   */
  it("puts a sentence within one, and a join, into the same language, across a message", () => {
    installCatalogue({
      language: "ru",
      entries: {
        "before %1$@": "до %1$@",
        "the end of the file": "конца файла",
        Done: "Готово",
      },
    });
    const nested = LocalizedText.of("before %1$@", LocalizedText.of("the end of the file"));
    const joined = LocalizedText.joined([nested, LocalizedText.of("Done")], " ");
    const carried = LocalizedText.from(JSON.parse(JSON.stringify(joined)));

    expect(carried.textIn("en")).toBe("before the end of the file Done");
    expect(carried.textIn("ru")).toBe("до конца файла Готово");
    expect(nested.args).toEqual(["the end of the file"]);
  });
});

/**
 * A sentence with no catalogue installed, and with somebody's words.
 *
 * @upstream Packages/LocalizedText/Tests/LocalizedTextTests/LocalizedTextTests.swift#LocalizedTextTests
 */
describe("a sentence, with nobody's words and with somebody's", () => {
  // @upstream Packages/LocalizedText/Tests/LocalizedTextTests/LocalizedTextTests.swift#LocalizedTextTests.testWithNobodysWordsASentenceIsItsEnglishKey
  it("is its English key with nobody's words", () => {
    expect(appLanguage()).toBe("en");
    expect(L("Edit")).toBe("Edit");
    expect(LIn("Edit", "de", { context: "menu" })).toBe("Edit");
    expect(LIn("%1$@ in %2$@", "ru", "a", 2)).toBe("a in 2");
  });

  // @upstream Packages/LocalizedText/Tests/LocalizedTextTests/LocalizedTextTests.swift#LocalizedTextTests.testTheWordsOfASourceAreSaidInTheLanguageAskedFor
  it("is said in the language asked for with somebody's", () => {
    installCatalogue({
      language: "de",
      entries: { Edit: "BEARBEITEN", "menu|Edit": "MENÜ", "%1$@ in %2$@": "%2$@: %1$@" },
    });
    const sentence = LocalizedText.of("%1$@ in %2$@", LocalizedText.of("Edit"), "x");
    expect(sentence.text, "the app's language").toBe("x: BEARBEITEN");
    expect(sentence.textIn("en")).toBe("Edit in x");
    expect(LIn("Edit", "de", { context: "menu" })).toBe("MENÜ");
    expect(LIn("Edit", "de", { context: "button" }), "no such context: the plain word").toBe(
      "BEARBEITEN"
    );
    expect(LIn("Nobody's", "de")).toBe("Nobody's");
  });
});

describe("the placeholders a sentence is poured into", () => {
  /**
   * A translation must be free to reorder what is put into it, which is what
   * the positional placeholders are for.
   */
  // @upstream Packages/LocalizedText/Tests/LocalizedTextTests/LocalizedTextTests.swift#LocalizedTextTests.testArgumentsCanBeReorderedByATranslation
  it("lets a translation reorder them", () => {
    expect(formatMessage("%1$@ into %2$@", ["S1", "S0"])).toBe("S1 into S0");
    expect(formatMessage("%2$@ enthält %1$@", ["S1", "S0"])).toBe("S0 enthält S1");
  });

  /**
   * Whatever a call site used to interpolate, it can still pass: a count, an
   * offset, a name. Interpolation is what this replaces, so it behaves the way
   * interpolation did.
   */
  // @upstream Packages/LocalizedText/Tests/LocalizedTextTests/LocalizedTextTests.swift#LocalizedTextTests.testAnyArgumentIsPutInTheWayInterpolationWouldHave
  it("puts an argument in the way interpolation would have", () => {
    expect(formatMessage("%1$@ bytes", [4096])).toBe("4096 bytes");
    expect(formatMessage("at %1$@", ["0x1000"])).toBe("at 0x1000");
  });

  /** A language may need to say the same thing twice, and may need none of it. */
  // @upstream Packages/LocalizedText/Tests/LocalizedTextTests/LocalizedTextTests.swift#LocalizedTextTests.testAPlaceholderMayRepeatOrBeLeftOut
  it("repeats one, and leaves out what the sentence does not want", () => {
    expect(formatMessage("%1$@ and %1$@", ["it"])).toBe("it and it");
    expect(formatMessage("nothing here", ["unused"])).toBe("nothing here");
  });

  /**
   * A placeholder with no argument behind it stays visible. A translator's
   * mistake that can be seen is one that gets fixed; a silently swallowed one
   * is a sentence missing a word in one language only.
   */
  // @upstream Packages/LocalizedText/Tests/LocalizedTextTests/LocalizedTextTests.swift#LocalizedTextTests.testAPlaceholderWithNoArgumentIsLeftAsWritten
  it("leaves a placeholder with no argument as written", () => {
    expect(formatMessage("%1$@ then %3$@", ["a", "b"])).toBe("a then %3$@");
  });

  // @upstream Packages/LocalizedText/Tests/LocalizedTextTests/LocalizedTextTests.swift#LocalizedTextTests.testADoubledPercentIsALiteralOne
  it("reads a doubled percent as a literal one", () => {
    expect(formatMessage("100%% of %1$@", ["it"])).toBe("100% of it");
  });
});

describe("the .strings file", () => {
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testTheStringsFormatIsRead
  it("is read, comments and escapes and all", () => {
    const parsed = parseStringsFile(`
      /* a comment */
      "one" = "eins";
      // and the other kind
      "two \\"quoted\\"" = "zwei";
      "three" = "drei\\nmit einer Zeile";
    `);
    expect(parsed.one).toBe("eins");
    expect(parsed['two "quoted"']).toBe("zwei");
    expect(parsed.three).toBe("drei\nmit einer Zeile");
  });

  /**
   * A file that will not parse is reported as empty rather than as half a
   * language.
   */
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testABrokenFileIsEmpty
  it("is empty when it will not parse", () => {
    expect(parseStringsFile('"one" = ')).toEqual({});
    expect(parseStringsFile('"one" = "eins"')).toEqual({});
    expect(parseStringsFile('"one" = "eins"; "two" = "zwei')).toEqual({});
    expect(parseStringsFile('/* nobody closed this "one" = "eins";')).toEqual({});
  });

  it("is empty when there is nothing in it", () => {
    expect(parseStringsFile("")).toEqual({});
    expect(parseStringsFile("/* only a comment */")).toEqual({});
  });
});

/** The catalogues the build ships, and a language it ships none for. */
describe("the bundled catalogues", () => {
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testTheResourcesAreFoundWithoutBundleModule
  it("are found, so the words below them are really read", async () => {
    const russian = await loadCatalogue("ru");
    expect(catalogueKeys(russian).size).toBeGreaterThan(0);
  });

  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testNoResourcesMeansTheEnglishKeys
  it("without a file for the language give the English keys, not a failure", async () => {
    const none = await loadCatalogue("xx" as AppLanguage);
    expect(catalogueString(none, "Some sentence")).toBe("Some sentence");
  });

  // `L` fills `%1$@` alone: a `%1$d` stays on screen as it is written (the catalogue card's counts
  // did). No key or translation may hold one.
  // @upstream Packages/Localization/Tests/LocalizationTests/LocalizationTests.swift#CatalogueTests.testEveryPlaceholderIsTheOneLFills
  it("hold only the placeholder L fills", async () => {
    const printf = /%[0-9]+\$[^@]/;
    for (const language of ["ru", "de", "uk"] as const) {
      const catalogue = await loadCatalogue(language);
      for (const key of catalogueKeys(catalogue)) {
        for (const text of [key, catalogueString(catalogue, key)]) {
          expect(printf.test(text), `${language}: ${text}`).toBe(false);
        }
      }
    }
  });
});
