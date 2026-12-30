import { useSyncExternalStore } from "react";
import { isAppLanguage, languageOwnName } from "@/core/localization/appLanguage";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { appLanguage, hasCatalogue, keepCatalogue } from "@/core/localization/localization";
import { languageStore } from "@/state/settingsStore";

const listeners = new Set<() => void>();
/** The choice of a page without storage, which then holds for that page alone. */
let unkept: string | undefined;

/** The languages whose words are on their way, and how many have come. */
const fetching = new Set<string>();
let words = 0;

const tell = (): void => {
  for (const listener of [...listeners]) listener();
};

/**
 * The language a reader wants module descriptions in: one choice for every module and every place
 * that shows one — the Code panel, the catalogue's card, the summary beside a module's file. Until
 * they choose, it is the app's. A module without a text in it is shown in English
 * (`DescriptionTexts.language`).
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DescriptionLanguage.swift#DescriptionLanguage
 * @upstream-differs kept in the page's storage, which tells the app's other windows
 */
export const DescriptionLanguage = {
  /** @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DescriptionLanguage.swift#DescriptionLanguage.key */
  key: "DescriptionLanguage",

  /**
   * The language code wanted.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DescriptionLanguage.swift#DescriptionLanguage.wanted
   */
  get wanted(): string {
    try {
      return localStorage.getItem(DescriptionLanguage.key) ?? unkept ?? appLanguage();
    } catch {
      return unkept ?? appLanguage();
    }
  },

  /** @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DescriptionLanguage.swift#DescriptionLanguage.choose */
  choose(language: string): void {
    try {
      localStorage.setItem(DescriptionLanguage.key, language);
    } catch {
      unkept = language;
    }
    tell();
  },

  /**
   * Calls `listener` after a choice, in this window or another; what it returns stops it.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DescriptionLanguage.swift#DescriptionLanguage.didChange
   */
  observe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /**
   * Fetches the app's words in `language` where they are not here yet, for the fixed headings of a
   * description in it; those who observe are told once they are.
   *
   * @web-only upstream's catalogues are at hand in every language
   */
  needWords(language: string): void {
    if (!isAppLanguage(language) || hasCatalogue(language) || fetching.has(language)) return;
    fetching.add(language);
    void loadCatalogue(language).then((catalogue) => {
      fetching.delete(language);
      if (!hasCatalogue(language)) keepCatalogue(catalogue);
      words += 1;
      tell();
    });
  },

  /**
   * What a language is called in itself; one the app does not speak, as the browser names it.
   *
   * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/DescriptionLanguage.swift#DescriptionLanguage.name
   */
  nameOf(language: string): string {
    if (isAppLanguage(language)) return languageOwnName(language);
    try {
      const name = new Intl.DisplayNames([language], { type: "language" }).of(language);
      if (name === undefined || name === language) return language;
      const [first = "", ...rest] = name;
      return first.toLocaleUpperCase(language) + rest.join("");
    } catch {
      return language;
    }
  },
};

// Until a choice is made the language wanted is the app's, which changes without a restart here.
// @web-only upstream's app takes another language when it is started again
languageStore.subscribe(tell);

if (typeof window !== "undefined") {
  window.addEventListener?.("storage", (event) => {
    if (event.key === DescriptionLanguage.key || event.key === null) tell();
  });
}

/** The language code wanted, followed by a component. */
export const useDescriptionLanguage = (): string =>
  useSyncExternalStore(
    DescriptionLanguage.observe,
    () => DescriptionLanguage.wanted,
    () => DescriptionLanguage.wanted
  );

/** Changes when the words of another language have come: what was drawn without them is drawn again. */
export const useDescriptionWords = (): number =>
  useSyncExternalStore(
    DescriptionLanguage.observe,
    () => words,
    () => words
  );
