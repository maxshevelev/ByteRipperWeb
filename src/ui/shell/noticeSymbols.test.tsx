import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SystemSymbol } from "@/ui/shell/SystemSymbol";
import { NOTICE_SYMBOLS } from "@/ui/shell/TransientNotice";

describe("the notice plate's symbols", () => {
  // @web-only upstream passes the names straight to the system
  it("are the ones upstream names", () => {
    expect(NOTICE_SYMBOLS).toEqual({
      wrapForward: "arrow.trianglehead.topright.capsulepath.clockwise",
      wrapBackward: "arrow.trianglehead.bottomleft.capsulepath.clockwise",
      smartSearch: "wand.and.sparkles",
      addedToFavorites: "star.fill",
      copySummary: "doc.on.doc",
      copyScreenshot: "camera",
      cleaned: "eraser",
      unlocked: "lock.open",
      linkCopied: "link",
      warning: "exclamationmark.triangle",
    });
  });

  // @web-only the system sizes a symbol by its point size, so a wide one is wider, not smaller
  it("keep each symbol's own proportions", () => {
    const camera = renderToStaticMarkup(<SystemSymbol name="camera" pointSize={72} />);
    expect(camera).toContain("width:104.4px;height:77.1px");
  });
});
