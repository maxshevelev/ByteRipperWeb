import { describe, expect, it } from "vitest";
import { rowsToDraw } from "@/ui/code/scrollWindow";

describe("the rows drawn while on screen", () => {
  it("covers the screen and a screenful on each side", () => {
    expect(rowsToDraw(1700, 850, 17, 1000)).toEqual({ first: 50, last: 200 });
  });

  it("stops at the first row and the last", () => {
    expect(rowsToDraw(0, 850, 17, 1000)).toEqual({ first: 0, last: 100 });
    expect(rowsToDraw(16150, 850, 17, 1000)).toEqual({ first: 900, last: 1000 });
    expect(rowsToDraw(0, 850, 17, 3)).toEqual({ first: 0, last: 3 });
  });

  it("keeps a few rows around a low box, and draws none past a list grown shorter", () => {
    expect(rowsToDraw(170, 34, 17, 100)).toEqual({ first: 0, last: 24 });
    expect(rowsToDraw(17000, 850, 17, 10)).toEqual({ first: 10, last: 10 });
  });
});
