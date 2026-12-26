import { MenuCommandID } from "@/core/keyBindings/shortcutCatalog";
import { L } from "@/core/localization/localization";
import { showAbout } from "@/state/aboutStore";
import { shortcutLabel } from "@/state/keyboardShortcuts";
import { checkForUpdate, updatesOffered } from "@/state/updateStore";
import {
  clearRecentProjects,
  type ProjectsState,
  projectsStore,
} from "@/state/workspace/projectRecords";
import {
  canKeepProjects,
  closeProject,
  openProjectFromPicker,
  openRecentProject,
  saveAsProject,
} from "@/state/workspace/projects";
import type { MenuEntry } from "@/ui/shell/menuModel";

/**
 * The menus' commands that belong to the app and not to a dump, which every tab offers alike: a
 * dump's, whose page builds the menus, and the app's own — the Annotations, the Agent, Intel CPUID
 * Lookup, the Analysis Server — which says how they stand there. One list for all of them, as
 * upstream's responder chain ends in the one app delegate whatever window is in front.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.validateMenuItem
 * @upstream-differs AppKit walks the responder chain; here each page hands these rows over
 */

const bound = (command: string) => ({ command, shortcut: shortcutLabel(command) });

/**
 * File's commands of the projects (`Design/WORKSPACE.md`, "Projects"), where the app keeps them:
 * in the desktop shell. They act on every window at once.
 *
 * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.makeFileMenu
 * @upstream ByteRipperApp/Workspace/RecentProjectsStore.swift#OpenRecentProjectMenuController.menuNeedsUpdate
 * @upstream-differs Open Project… is a command of its own, the recent projects are a group of rows
 *   under their heading, a menu here having no submenus, and Close Project is greyed with no
 *   project open, where upstream's can be chosen and does nothing
 */
export function projectMenuEntries(
  projects: ProjectsState = projectsStore.getSnapshot()
): MenuEntry[] {
  if (!canKeepProjects()) return [];
  return [
    // help: menu.file.open-project
    { label: L("Open Project…"), group: "projects", onSelect: () => void openProjectFromPicker() },
    ...(projects.recent.length === 0
      ? []
      : ([
          // help: menu.file.open-recent-project
          { kind: "heading", label: L("Open Recent Project") },
          ...projects.recent.map((one) => ({
            label: one.name,
            checked: one.id === projects.current?.id,
            onSelect: () => void openRecentProject(one.id),
          })),
          { label: L("Clear Menu"), onSelect: () => void clearRecentProjects() },
          { kind: "separator" },
        ] satisfies MenuEntry[])),
    // help: menu.file.save-as-project
    {
      label: L("Save as Project…"),
      ...bound(MenuCommandID.saveAsProject),
      onSelect: () => void saveAsProject(),
    },
    // help: menu.file.close-project
    {
      label: L("Close Project"),
      ...bound(MenuCommandID.closeProject),
      group: "projects",
      disabled: projects.current === undefined,
      onSelect: () => void closeProject(),
    },
  ];
}

/**
 * The foot of Help: About ByteRipper, and Check for Update… where an update is offered at all —
 * the desktop build and a page kept on disk. A hosted page is always the newest release: loading
 * it again is the update.
 *
 * @upstream ByteRipperApp/App/MainMenu.swift#MainMenu.build
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.showAbout
 * @upstream-differs at the foot of Help, where a Windows application keeps them; upstream's are the
 *   application menu's first items
 */
export function aboutMenuEntries(): MenuEntry[] {
  return [
    { label: L("About ByteRipper"), ...bound(MenuCommandID.about), onSelect: showAbout },
    ...(updatesOffered()
      ? ([
          { kind: "separator" },
          // help: menu.help.check-for-update
          {
            label: L("Check for Update…"),
            ...bound(MenuCommandID.checkForUpdate),
            onSelect: () => void checkForUpdate(),
          },
        ] satisfies MenuEntry[])
      : []),
  ];
}

/**
 * All of them, as a tab of the app's own hands them over: under File, whose words the projects'
 * rows are known by in the shell's menus (`nativeMenus`), and Help's, known by their commands.
 *
 * @web-only a tab here hands the menu its rows, where upstream's validates the menu's own
 */
export const appMenuEntries = (projects?: ProjectsState): MenuEntry[] => [
  ...aboutMenuEntries(),
  { kind: "heading", label: L("File", { context: "menu" }), opensMenu: true },
  ...projectMenuEntries(projects),
];
