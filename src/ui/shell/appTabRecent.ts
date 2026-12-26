import { clearRecentFiles, type RecentFileEntry, recentFilesStore } from "@/state/recentFilesStore";
import { openDroppedFiles } from "@/ui/drag/appTabDrop";
import type { NativeOpenRecent } from "@/ui/shell/desktopMenu";

/**
 * File ▸ Open Recent from a tab that holds no dump — Agent, Annotations, Intel CPUID Lookup,
 * Analysis Server: a row opens its file as one dropped on that tab does, in a new tab beside it
 * (`openDroppedFiles`), and **Clear Menu** clears the list.
 *
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.openRecentFile
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.clearRecentFiles
 * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.validateMenuItem
 * @upstream-differs a row is greyed when the shell gave it no path, which is what another tab opens
 *   it by; one whose file has gone since is not looked for at display, and the new tab says it is
 *   gone and goes again (`newTabLeftEmpty`)
 */
export function appTabOpenRecent(
  rows: readonly RecentFileEntry[] = recentFilesStore.getSnapshot().rows,
  open: (paths: readonly string[]) => void = openDroppedFiles,
  clear: () => void = clearRecentFiles
): NativeOpenRecent {
  return {
    rows: rows.map((row) => {
      const path = row.path;
      return {
        name: row.name,
        enabled: path !== undefined,
        open: () => {
          if (path !== undefined) open([path]);
        },
      };
    }),
    clear,
  };
}
