import { hexNumber } from "@/core/hexText/hexText";
import { L } from "@/core/localization/localization";
import { exactSizeText } from "@/core/text/statusLine";
import type { SlotId } from "@/state/paneId";

/**
 * Where a Go To lands, and what it says when the offset lies past the end: the jump lands at the
 * end rather than refusing to move, and an alert tells the person so (§10.1).
 */
export interface GoToJump {
  /** The offset the caret moves to; each pane of a comparison then stops at its own end. */
  readonly landing: number;
  /** "Offset beyond end of file", with what was asked for and the size it ran past. */
  readonly alert?: { readonly title: string; readonly message: string } | undefined;
}

/**
 * The jump in the tab's own panes: past the larger of the two files it says so and lands at that
 * end — both panes move in a comparison, so the offset is the same row of both files.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.goToInFilePanes
 */
export function jumpInFilePanes(offset: number, sizes: readonly number[]): GoToJump {
  const largerSize = Math.max(0, ...sizes);
  return {
    landing: Math.min(offset, largerSize),
    alert:
      offset > largerSize
        ? {
            title: L("Offset beyond end of file"),
            message: L(
              "Offset %1$@ is beyond the end of the file(s), whose size is %2$@. Moved to the end.",
              hexNumber(offset),
              exactSizeText(largerSize)
            ),
          }
        : undefined,
  };
}

/**
 * What each of the tab's panes is asked for by that jump: both carets move, and the pane asked in
 * alone scrolls, the other following by the link. Were the other to scroll too, a shorter file
 * would stop at its own end and draw the longer one back from the address with it.
 *
 * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.goToInFilePanes
 */
export function filePaneReveals(landing: number, asked: SlotId, token: number) {
  return {
    a: { offset: landing, token, scrolls: asked === "a" },
    b: { offset: landing, token, scrolls: asked === "b" },
  };
}

/**
 * The jump in a panel's pane: the part's offsets are its own, and the alert names the part.
 *
 * @upstream ByteRipperApp/Window/SurfaceHost+GoTo.swift#SurfaceHost.goTo
 */
export function jumpInPanel(offset: number, size: number, name: string): GoToJump {
  return {
    landing: Math.min(offset, size),
    alert:
      offset > size
        ? {
            title: L("Offset beyond end of file"),
            message: L(
              "Offset %1$@ is beyond the end of %2$@, whose size is %3$@. Moved to the end.",
              hexNumber(offset),
              name,
              exactSizeText(size)
            ),
          }
        : undefined,
  };
}
