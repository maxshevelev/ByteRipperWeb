import { DescriptionSections } from "@/core/codeAnalysis/descriptionSections";
import { type NamedSection, ServedLanguage } from "@/core/codeAnalysis/servedTranslations";
import { compareStrings } from "@/core/codeAnalysis/swiftStrings";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.Translation */
export interface DescriptionTranslation {
  /**
   * Its headings are the English ones: the reader's side draws them in the language
   * (`DescriptionTexts.markdown`).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.Translation.sections
   */
  readonly sections: readonly NamedSection[];
  /**
   * The English has changed since it was made.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.Translation.isStale
   */
  readonly isStale: boolean;
}

/**
 * A module's description in every language a reader can have it in: the English original, and the
 * confirmed translations.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts
 * @upstream-differs plain data, which the shell's main process hands a page as it is
 */
export interface DescriptionTexts {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.english */
  readonly english: string | undefined;
  /**
   * By language code.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.translations
   */
  readonly translations: Readonly<Record<string, DescriptionTranslation>>;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts */
export const DescriptionTexts = {
  /**
   * The original's language code.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.original
   */
  original: "en",

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.init */
  make(
    english: string | undefined,
    translations: ReadonlyMap<string, ServedLanguage> = new Map()
  ): DescriptionTexts {
    // A translation of nothing has nothing to stand for.
    if (english === undefined || english === "") return { english, translations: {} };
    let sections: DescriptionSections | undefined;
    try {
      sections = new DescriptionSections(english);
    } catch {
      // Not cut as a description is: the translations stand in the fixed order, as older ones.
    }
    const held: [string, DescriptionTranslation][] = [];
    for (const [code, language] of translations) {
      // The original is the description itself, whatever a list says.
      if (code === DescriptionTexts.original) continue;
      const named = ServedLanguage.named(language, sections);
      if (named === undefined) continue;
      const isStale = sections === undefined || ServedLanguage.isStale(language, sections);
      held.push([code, { sections: named, isStale }]);
    }
    return { english, translations: Object.fromEntries(held) };
  },

  /** The translation into `language`, when there is one. */
  translation(texts: DescriptionTexts, language: string): DescriptionTranslation | undefined {
    return Object.hasOwn(texts.translations, language) ? texts.translations[language] : undefined;
  },

  /**
   * What there is to choose from, the original first.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.languages
   */
  languages(texts: DescriptionTexts): string[] {
    return (texts.english ?? "") === ""
      ? []
      : [DescriptionTexts.original, ...Object.keys(texts.translations).sort(compareStrings)];
  },

  /**
   * The language shown to someone who wants `wanted`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.language
   */
  language(texts: DescriptionTexts, wanted: string): string {
    return DescriptionTexts.translation(texts, wanted) === undefined
      ? DescriptionTexts.original
      : wanted;
  },

  /**
   * The text in `language`, each fixed heading as `heading` says it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionTexts.swift#DescriptionTexts.markdown
   */
  markdown(
    texts: DescriptionTexts,
    language: string,
    heading?: (name: string) => string
  ): string | undefined {
    const translation = DescriptionTexts.translation(texts, language);
    if (translation === undefined) return texts.english;
    return DescriptionSections.joined(translation.sections, heading);
  },

  /** Whether both are the same texts, in the same languages. */
  equal(a: DescriptionTexts, b: DescriptionTexts): boolean {
    const languages = Object.keys(a.translations);
    return (
      a.english === b.english &&
      languages.length === Object.keys(b.translations).length &&
      languages.every((code) => {
        const one = DescriptionTexts.translation(a, code);
        const other = DescriptionTexts.translation(b, code);
        return (
          one !== undefined &&
          other !== undefined &&
          one.isStale === other.isStale &&
          one.sections.length === other.sections.length &&
          one.sections.every(
            ({ name, text }, index) =>
              name === other.sections[index]?.name && text === other.sections[index]?.text
          )
        );
      })
    );
  },
};
