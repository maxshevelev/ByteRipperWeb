import { describe, expect, it } from "vitest";
import { filePaneReveals, jumpInFilePanes, jumpInPanel } from "@/ui/shell/goToJump";

describe("Go To past the end", () => {
  // §10.1: an offset past the end of the file(s) warns and lands at the end rather than refusing
  // to move.
  // @upstream ByteRipperTests/GoToBookmarksTests.swift#GoToBookmarksTests.testAnOffsetPastTheEndAlertsAndLandsAtTheEnd
  it("alerts and lands at the end", () => {
    const jump = jumpInFilePanes(0x5000, [0x100, 0]);
    expect(jump.alert?.title).toBe("Offset beyond end of file");
    expect(jump.landing).toBe(0x100);
    expect(jumpInFilePanes(0x40, [0x100, 0])).toEqual({ landing: 0x40, alert: undefined });
    expect(jumpInFilePanes(0x100, [0x100, 0]).alert, "the end itself is no offset past it").toBe(
      undefined
    );
  });

  // The alert quotes an offset past 4 GB whole, not cut to 32 bits, and the file's size as the
  // count of bytes it says it is.
  // @upstream ByteRipperTests/GoToBookmarksTests.swift#GoToBookmarksTests.testThePastTheEndAlertQuotesALargeOffsetWhole
  it("quotes a large offset whole", () => {
    expect(jumpInFilePanes(0x1_2345_6780, [0x100, 0]).alert?.message).toBe(
      "Offset 0x123456780 is beyond the end of the file(s), whose size is 0x100 (256 bytes). Moved to the end."
    );
  });

  // In a comparison the larger file is the end: both panes move there, each stopping at its own.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.goToInFilePanes
  it("measures a comparison by its larger file", () => {
    const jump = jumpInFilePanes(0x5000, [0x100, 0x200]);
    expect(jump.landing).toBe(0x200);
    expect(jump.alert?.message).toBe(
      "Offset 0x5000 is beyond the end of the file(s), whose size is 0x200 (512 bytes). Moved to the end."
    );
    expect(jumpInFilePanes(0x180, [0x100, 0x200]).alert).toBe(undefined);
  });

  // Both carets move and the pane asked in alone scrolls: a shorter file beside it stops at its own
  // end, and would draw the longer one away from the address.
  // @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.goToInFilePanes
  it("scrolls the pane it was asked in, and moves both carets", () => {
    expect(filePaneReveals(0xf000, "a", 7)).toEqual({
      a: { offset: 0xf000, token: 7, scrolls: true },
      b: { offset: 0xf000, token: 7, scrolls: false },
    });
    expect(filePaneReveals(0xf000, "b", 8).a.scrolls).toBe(false);
  });

  // With a part's panel in front the jump is the panel's, and its alert quotes the offset whole
  // and the part's size in the same form.
  // @upstream ByteRipperTests/GoToBookmarksTests.swift#GoToBookmarksTests.testThePanelsPastTheEndAlertQuotesALargeOffsetWhole
  it("quotes a panel's part and its size", () => {
    const jump = jumpInPanel(0x1_2345_6780, 32, "part");
    const message = jump.alert?.message ?? "";
    expect(message.startsWith("Offset 0x123456780 is beyond the end of ")).toBe(true);
    expect(message.endsWith(", whose size is 0x20 (32 bytes). Moved to the end.")).toBe(true);
    expect(message).toBe(
      "Offset 0x123456780 is beyond the end of part, whose size is 0x20 (32 bytes). Moved to the end."
    );
    expect(jump.landing).toBe(0x20);
  });
});
