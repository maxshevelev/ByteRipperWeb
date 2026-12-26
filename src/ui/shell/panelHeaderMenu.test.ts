import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_DOCK } from "@/state/fragmentDock";
import type { PaneId } from "@/state/paneId";
import {
  closePart,
  openEmptyInPane,
  openPart,
  type PartId,
  workspaceStore,
} from "@/state/workspaceStore";
import { type PaneMenuActions, paneFileMenu } from "@/ui/shell/paneMenus";

/**
 * A panel's header menu is the pane menu a pane of the tab has: what acts on the pane alone acts
 * on the part, and the commands about the tab's own two panes are there and refused.
 *
 * @upstream ByteRipperTests/FragmentPanelTests.swift#FragmentPanelTests
 */

afterEach(() => {
  for (const panel of workspaceStore.getSnapshot().dock.panels) closePart(`part:${panel}`);
  workspaceStore.update((state) => ({
    ...state,
    panes: { a: undefined, b: undefined },
    parts: {},
    dock: EMPTY_DOCK,
    activePane: "a",
  }));
});

interface Item {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

/** Every command the menu sends, by name and the pane it names. */
function recording(): { readonly sent: string[]; readonly actions: PaneMenuActions } {
  const sent: string[] = [];
  const actions = new Proxy(
    {},
    {
      get:
        (_, key) =>
        (...args: unknown[]) =>
          void sent.push([String(key), ...args.map(String)].join(" ")),
    }
  ) as PaneMenuActions;
  return { sent, actions };
}

const items = (pane: PaneId, actions: PaneMenuActions): Item[] =>
  paneFileMenu(workspaceStore.getSnapshot(), pane, actions).filter(
    (entry): entry is Item => entry !== undefined && "onSelect" in entry
  );

const item = (pane: PaneId, actions: PaneMenuActions, label: string): Item => {
  const found = items(pane, actions).find((one) => one.label === label);
  if (found === undefined) throw new Error(`no ${label} in the menu`);
  return found;
};

/** A file in pane A and a part over it, raised. */
function fileAndPart(): PartId {
  openEmptyInPane("a", "dump.bin");
  return openPart(new Uint8Array(0x80), "part");
}

describe("a panel's header menu", () => {
  // @upstream ByteRipperTests/FragmentPanelTests.swift#FragmentPanelTests.testTheCommandsThatActOnTheTabsPanesAreNotOfferedInAPanel
  it("refuses the commands that act on the tab's panes, and they refuse themselves", () => {
    const part = fileAndPart();
    const { sent, actions } = recording();

    for (const label of ["Duplicate", "New File", "Open…"]) {
      const refused = item(part, actions, label);
      expect(refused.disabled, label).toBe(true);
      // Sent all the same, they touch neither pane of the tab.
      refused.onSelect();
    }
    expect(sent).toEqual([]);
    // And the tab's own pane still offers them.
    expect(item("a", actions, "Duplicate").disabled).not.toBe(true);
  });

  // @upstream ByteRipperTests/FragmentPanelTests.swift#FragmentPanelTests.testAppendInAPanelLeavesTheTabsActivePane
  it("offers Append File and Insert File at Start, which join into the part", () => {
    const part = fileAndPart();
    const { sent, actions } = recording();

    item(part, actions, "Append File…").onSelect();
    item(part, actions, "Insert File at Start…").onSelect();

    expect(sent).toEqual([`onJoin ${part} end`, `onJoin ${part} start`]);
  });

  // A panel always can leave for a tab of its own, where one can be made beside this one.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.canMoveToNewTab
  it("offers Open in New Tab for the part", () => {
    const part = fileAndPart();
    const { sent, actions } = recording();

    const open = item(part, actions, "Open in New Tab");
    expect(open.disabled).toBe(false);
    open.onSelect();

    expect(sent).toEqual([`onOpenInNewWindow ${part}`]);
  });
});
