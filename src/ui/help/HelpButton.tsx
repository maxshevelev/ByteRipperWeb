/**
 * The question mark in a circle that opens the help at the page about what it
 * stands beside.
 *
 * It looks the same wherever it stands: the grey outline of the other small
 * controls, in the accent under the pointer. Two shapes differ in the room
 * alone:
 *
 * - `standard` belongs at the foot of a form or a dialog, as high as the
 *   buttons beside it and pushed to the row's start.
 * - `inline` stands in a panel's own chrome and beside a word, and takes no
 *   more room than its circle.
 *
 * Both carry their destination, so a caller wires nothing: the button knows its
 * page and opens it.
 *
 * @upstream Packages/HelpUI/Sources/HelpUI/HelpButton.swift#HelpButton
 * @upstream-differs one look for all, where upstream has the system's round
 * button in a form, a link-coloured glyph in a panel and a solid grey circle in
 * a title bar (the owner's decision, 2026-12-27)
 */

import { helpTerm, helpTopic } from "@/core/help/helpBook";
import { helpTopicInEdition } from "@/core/help/helpContents";
import type { HelpLink } from "@/core/help/helpIds";
import { L } from "@/core/localization/localization";
import { appEdition } from "@/platform/edition";
import { helpStore, showHelp } from "@/state/helpStore";
import { useStore } from "@/state/useStore";
import { HelpGlyph } from "@/ui/help/HelpGlyph";
import { helpNameOf } from "@/ui/help/helpNames";

export interface HelpButtonProps {
  /** Where this `?` goes. */
  readonly link: HelpLink;
  /**
   * `standard` for a form, `inline` for a panel's chrome and its title bar.
   *
   * @upstream Packages/HelpUI/Sources/HelpUI/HelpButton.swift#HelpButton.standard
   * @upstream Packages/HelpUI/Sources/HelpUI/HelpButton.swift#HelpButton.inline
   * @upstream Packages/HelpUI/Sources/HelpUI/HelpButton.swift#HelpButton.greyCircle
   */
  readonly shape?: "standard" | "inline";
  /** A label of the caller's own, where the page's title is not what to say. */
  readonly label?: string;
  /**
   * What the click does, where it is not "open the book at that page" — the
   * one caller being a firmware panel's detail list, whose `?` answers in
   * place with a popover rather than sending the reader away from the tree
   * they are reading (`HelpTermPopover`).
   *
   * The button still knows its destination, so what it says it opens and what
   * the popover shows cannot drift apart.
   */
  readonly onOpen?: () => void;
}

/**
 * A `?` that opens `link`.
 *
 * It draws nothing while the book has no such page. A button that opens an
 * empty page is worse than no button — and since the book is not read until
 * somebody asks for help, a `?` whose page is only *probably* there would be a
 * button that disappears once the book arrives. So the rule is the other way
 * round: the button is drawn until the book says the page is missing, which it
 * can only do once it is here.
 */
export function HelpButton({ link, shape = "standard", label, onOpen }: HelpButtonProps) {
  const { book } = useStore(helpStore);
  // A page this edition does not read is known without the book: the contents
  // say so (`HELP_TOPIC_EDITIONS`).
  if (link.kind === "topic" && !helpTopicInEdition(link.id, appEdition())) return null;
  if (book !== undefined) {
    const exists =
      link.kind === "topic"
        ? helpTopic(book, link.id) !== undefined
        : helpTerm(book, link.id) !== undefined;
    if (!exists) return null;
  }

  // "Help: What the Colours Mean" — the destination's own title, so the
  // tooltip says where the button goes rather than "Help".
  //
  // @upstream Packages/HelpUI/Sources/HelpUI/HelpButton.swift#HelpButton.describe
  const says = label ?? L("Help: %1$@", helpNameOf(book, link));

  return (
    <button
      type="button"
      // help: panel.help-button
      className="help-button"
      data-shape={shape}
      onClick={() => (onOpen === undefined ? showHelp(link, "button") : onOpen())}
      title={says}
      aria-label={says}
    >
      <HelpGlyph />
    </button>
  );
}
