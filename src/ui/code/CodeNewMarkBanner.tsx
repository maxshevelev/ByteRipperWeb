import { L } from "@/core/localization/localization";
import type { NewMarkBannerWords } from "@/ui/code/codePaneController";

/**
 * The plate over the code that says why the function on screen wears **New** when the comparison
 * cannot say it: a change the C does not show, or a function this revision added. A yellow plate
 * with the **New** badge at its left, a title and one line a change; the words are selectable, so
 * a constant or a type's name can be copied from it. Nothing while there is nothing to say.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNewMarkBanner.swift#CodeNewMarkBanner
 * @upstream Packages/CodeView/Sources/CodeView/CodeNewMarkBanner.swift#CodeNewMarkBanner.show
 * @upstream Packages/CodeView/Sources/CodeView/CodeNewMarkBanner.swift#CodeNewMarkBanner.hide
 * @upstream Packages/CodeView/Sources/CodeView/CodeNewMarkBanner.swift#CodeNewMarkBanner.inset
 * @upstream Packages/CodeView/Sources/CodeView/CodeNewMarkBanner.swift#CodeNewMarkBanner.init
 * @upstream-differs drawn from the words the pane works out (`newBanner`), where upstream's view is
 * filled and emptied by the pane
 */
// help: panel.code.new
export function CodeNewMarkBanner({ words }: { readonly words: NewMarkBannerWords | undefined }) {
  if (words === undefined) return null;
  return (
    <div className="code-new-mark-banner" role="note">
      <span className="code-nav-badge code-new-mark-badge">{L("New")}</span>
      <div className="code-new-mark-words">
        <div className="code-new-mark-title">{words.title}</div>
        <ul className="code-new-mark-bullets">
          {words.bullets.map((line, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two changes may say the same words
            <li key={at} className="code-new-mark-bullet">
              {line}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
