import { describe, expect, it } from "vitest";
import { offsetInWindow } from "@/ui/dialogs/movedDialog";

const window = { width: 1000, height: 800 };

describe("a dialog moved by its title", () => {
  const home = { left: 300, top: 200, width: 400, height: 300 };

  // @web-only upstream's sheets do not move
  it("goes where it is taken, and stops at the window's edges", () => {
    expect(offsetInWindow({ x: 50, y: -60 }, home, window)).toEqual({ x: 50, y: -60 });
    expect(offsetInWindow({ x: -999, y: -999 }, home, window)).toEqual({ x: -300, y: -200 });
    expect(offsetInWindow({ x: 999, y: 999 }, home, window)).toEqual({ x: 300, y: 300 });
  });

  // @web-only as above
  it("keeps its title in a window smaller than itself", () => {
    const large = { left: 10, top: 20, width: 1200, height: 900 };
    expect(offsetInWindow({ x: 0, y: 40 }, large, window)).toEqual({ x: -10, y: -20 });
  });
});
