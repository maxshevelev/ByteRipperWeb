import type { DescriptionTexts as Texts } from "@/core/codeAnalysis/descriptionTexts";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { L } from "@/core/localization/localization";
import { DescriptionLanguage } from "@/ui/toolPanel/descriptionLanguage";

/**
 * The choice of the language a description is read in: the languages the module has, each named
 * in itself. Nothing while there is no choice.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.takeLanguageButton
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.offeredLanguages
 * @upstream Packages/CodeView/Sources/CodeView/CodeDescriptionView.swift#CodeDescriptionView.languageHelp
 */
// help: panel.code.description-language
export function DescriptionLanguageButton({
  texts,
  shown,
  onChoose,
}: {
  readonly texts: Texts;
  /** The language on screen. */
  readonly shown: string;
  readonly onChoose: (language: string) => void;
}) {
  const languages = DescriptionTexts.languages(texts);
  if (languages.length < 2) return null;
  return (
    <select
      className="code-description-language"
      aria-label={L("Language of the description")}
      title={
        DescriptionTexts.translation(texts, shown)?.isStale === true
          ? L("The English description is newer than this translation")
          : L("Language of the description")
      }
      value={shown}
      onChange={(event) => onChoose(event.target.value)}
    >
      {languages.map((language) => (
        <option key={language} value={language}>
          {DescriptionLanguage.nameOf(language)}
        </option>
      ))}
    </select>
  );
}
