import { DescriptionSections } from "@/core/codeAnalysis/descriptionSections";
import { type Encoded, Keyed, type Read, readArray, readString } from "@/core/codeAnalysis/json";
import { SHA256Digest } from "@/core/codeAnalysis/models";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Section */
export interface ServedTranslationSection {
  /**
   * The digest of the English section it was made from.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Section.source
   */
  readonly source: SHA256Digest;
  /**
   * Undefined in the list of all modules, which gives no texts.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Section.text
   */
  readonly text?: string | undefined;
}

/**
 * A section with its text, by its English heading.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Named
 */
export interface NamedSection {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Named.name */
  readonly name: string;
  readonly text: string;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Language */
export interface ServedLanguage {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Language.textDigest */
  readonly textDigest: SHA256Digest;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Language.confirmedAt */
  readonly confirmedAt: string;
  /**
   * By the English heading, `summary` for what stands before the first.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Language.sections
   */
  readonly sections: ReadonlyMap<string, ServedTranslationSection>;
}

/** An object read as a dictionary. */
const readMap =
  <T>(read: Read<T>): Read<ReadonlyMap<string, T>> =>
  (value, path) => {
    const { object } = Keyed.of(value, path);
    return new Map(
      Object.entries(object).map(([key, each]) => [key, read(each, `${path}.${key}`)])
    );
  };

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Language */
export const ServedLanguage = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      textDigest: c.decode("text_digest", SHA256Digest.decode),
      confirmedAt: c.decode("confirmed_at", readString),
      sections: c.decode(
        "sections",
        readMap((section, at) => {
          const s = Keyed.of(section, at);
          return {
            source: s.decode("source", SHA256Digest.decode),
            text: s.decodeIfPresent("text", readString),
          };
        })
      ),
    };
  }) as Read<ServedLanguage>,

  encode(language: ServedLanguage): Encoded {
    return {
      text_digest: language.textDigest.hex,
      confirmed_at: language.confirmedAt,
      sections: Object.fromEntries(
        [...language.sections].map(([name, { source, text }]) => [
          name,
          text === undefined ? { source: source.hex } : { source: source.hex, text },
        ])
      ),
    };
  },

  /**
   * Whether the English has moved since the text was made.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Language.isStale
   */
  isStale(language: ServedLanguage, english: DescriptionSections): boolean {
    return (
      english.sections.length !== language.sections.size ||
      english.sections.some(
        ({ name, digest }) => !digest.equals(language.sections.get(name)?.source)
      )
    );
  },

  /**
   * The sections in the English text's order, one that it no longer has last; undefined without
   * the texts.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Language.named
   */
  named(
    language: ServedLanguage,
    english: DescriptionSections | undefined
  ): NamedSection[] | undefined {
    const order = english?.sections.map((section) => section.name) ?? [];
    const parts: NamedSection[] = [];
    for (const name of [
      ...order,
      ...DescriptionSections.names.filter((each) => !order.includes(each)),
    ]) {
      const text = language.sections.get(name)?.text;
      if (text !== undefined) parts.push({ name, text });
    }
    return parts.length === 0 || parts.length !== language.sections.size ? undefined : parts;
  },

  /**
   * Whether the texts are those the digest names.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.Language.isWhole
   */
  isWhole(language: ServedLanguage): boolean {
    const digests = new Map<string, SHA256Digest>();
    for (const [name, { text }] of language.sections) {
      if (text === undefined) return false;
      digests.set(name, SHA256Digest.of(text));
    }
    return DescriptionSections.digestOf(digests).equals(language.textDigest);
  },
};

/**
 * A module's translated description as readers get it: the confirmed texts and nothing else.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations
 */
export interface ServedTranslations {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.module */
  readonly module: SHA256Digest;
  /**
   * By language code. A language with nothing confirmed is not there.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations.languages
   */
  readonly languages: ReadonlyMap<string, ServedLanguage>;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedTranslations.swift#ServedTranslations */
export const ServedTranslations = {
  decode: ((value, path) => {
    const c = Keyed.of(value, path);
    return {
      module: c.decode("module", SHA256Digest.decode),
      languages: c.decode("languages", readMap(ServedLanguage.decode)),
    };
  }) as Read<ServedTranslations>,

  encode({ module, languages }: ServedTranslations): Encoded {
    return {
      module: module.hex,
      languages: Object.fromEntries(
        [...languages].map(([code, language]) => [code, ServedLanguage.encode(language)])
      ),
    };
  },

  /** Whether both have the same languages, each with the same text by its digest. */
  sameTexts(
    a: ReadonlyMap<string, ServedLanguage> | undefined,
    b: ReadonlyMap<string, ServedLanguage> | undefined
  ): boolean {
    if (a === undefined || b === undefined) return a === b;
    return (
      a.size === b.size &&
      [...a].every(([code, { textDigest }]) => textDigest.equals(b.get(code)?.textDigest))
    );
  },
};

/**
 * The modules with a confirmed translation, without the texts.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Translations
 */
export interface TranslationList {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Translations.modules */
  readonly modules: readonly ServedTranslations[];
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.Translations */
export const TranslationList = {
  decode: ((value, path) => ({
    modules: Keyed.of(value, path).decode("modules", readArray(ServedTranslations.decode)),
  })) as Read<TranslationList>,

  encode({ modules }: TranslationList): Encoded {
    return { modules: modules.map(ServedTranslations.encode) };
  },
};
