import { describe, expect, it } from "vitest";
import type { RecentFileEntry } from "@/state/recentFilesStore";
import { appTabOpenRecent } from "@/ui/shell/appTabRecent";

/**
 * Open Recent from a tab that holds no dump: a row opens its file in a new tab, as a dropped file
 * does; one the shell gave no path is greyed.
 *
 * @upstream ByteRipperTests/AppTabDropZoneTests.swift#AppTabDropZoneTests.testARecentFileOpensInANewTabFromATabWithNoDump
 */
describe("Open Recent from a tab with no dump", () => {
  const row = (name: string, path?: string): RecentFileEntry =>
    ({ handle: {} as FileSystemFileHandle, name, path }) as RecentFileEntry;

  it("opens a row's file by its path in a new tab, and greys one with none", () => {
    const opened: (readonly string[])[] = [];
    let cleared = 0;
    const menu = appTabOpenRecent(
      [row("a.bin", "/bench/a.bin"), row("b.bin")],
      (paths) => opened.push(paths),
      () => cleared++
    );
    expect(menu.rows.map((one) => [one.name, one.enabled])).toEqual([
      ["a.bin", true],
      ["b.bin", false],
    ]);
    for (const one of menu.rows) one.open();
    expect(opened).toEqual([["/bench/a.bin"]]);
    menu.clear();
    expect(cleared).toBe(1);
  });
});
