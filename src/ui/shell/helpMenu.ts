/**
 * The doors into the help book, in the order a bench walks through them.
 *
 * **One builder, two places.** The toolbar's `?` and the command menu's Help
 * block are the same list, so the toolbar can never offer a shorter one — which
 * is upstream's reason for building its Help menu once and hanging a fresh
 * instance wherever it is needed.
 *
 * Five destinations and no more: the book itself, the two pages a bench walks
 * in through, the two glossaries, and where the knowledge comes from. The one
 * thing a help menu can do better than a window is start the reader somewhere
 * useful.
 *
 * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeHelpMenu
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showHelpBook
 * @upstream-differs the first item's key is ⌘/, not upstream's ⌘?: ⌘? is ⌘⇧/ in a
 * browser, which several engines have spent; F1 opens the book as well
 * (`shortcutDispatcher`'s aliases)
 */

import { TOPIC, termId, termLink, topicLink } from "@/core/help/helpIds";
import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { L } from "@/core/localization/localization";
import { showHelp } from "@/state/helpStore";
import type { MenuEntry } from "@/ui/shell/menuModel";

export function helpMenuEntries(): MenuEntry[] {
  return [
    // help: menu.help.book
    {
      label: L("ByteRipper Help"),
      command: MenuCommandID.helpBook,
      onSelect: () => showHelp(topicLink(TOPIC.overview), "menu"),
    },
    {
      label: L("Getting Started"),
      command: MenuCommandID.gettingStarted,
      onSelect: () => showHelp(topicLink(TOPIC.firstComparison), "menu"),
    },
    {
      label: L("Editing Constraints"),
      command: MenuCommandID.editingConstraints,
      onSelect: () => showHelp(topicLink(TOPIC.benchSafety), "menu"),
    },
    {
      label: L("Glossary: UEFI Images"),
      command: MenuCommandID.glossaryUEFI,
      onSelect: () => showHelp(termLink(termId("flash-descriptor")), "menu"),
    },
    {
      label: L("Glossary: Intel ME"),
      command: MenuCommandID.glossaryME,
      onSelect: () => showHelp(termLink(termId("fpt")), "menu"),
    },
    {
      label: L("Where This Knowledge Comes From"),
      command: MenuCommandID.provenance,
      onSelect: () => showHelp(topicLink(TOPIC.provenance), "menu"),
    },
  ];
}
