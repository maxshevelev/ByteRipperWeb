import { useLayoutEffect, useState } from "react";
import type { CodeFlash } from "@/ui/code/codePaneController";

/** How long a flash plays: the `code-flash` animation's length. */
const FLASH_MS = 900;

/**
 * The flash while it plays, and nothing after. A flash is the place arrived at shown once, as the
 * find indicator is; the controller keeps the last one, and a row or a line drawn anew as the code
 * scrolls — or another function's code under the same range — would play it again wherever it
 * comes back into view.
 *
 * @upstream-differs a page draws only the rows on screen, each one anew as it scrolls in: the
 * flash is a mark the rows carry for its length, where upstream's is a view laid over them once
 */
export function usePlayingFlash<F extends CodeFlash>(flash: F | undefined): F | undefined {
  const [playing, setPlaying] = useState<number | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new flash is a new serial
  useLayoutEffect(() => {
    if (flash === undefined) return;
    const serial = flash.serial;
    setPlaying(serial);
    const over = setTimeout(
      () => setPlaying((now) => (now === serial ? undefined : now)),
      FLASH_MS
    );
    return () => clearTimeout(over);
  }, [flash?.serial]);
  return flash !== undefined && playing === flash.serial ? flash : undefined;
}
