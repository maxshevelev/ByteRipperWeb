import { describe, expect, it } from "vitest";
import { rowsToDraw, topRowKept } from "@/ui/code/scrollWindow";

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

describe("the row at the top when the rows change height", () => {
  // @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.zoomChanged
  it("stays at the top, as far into it as it was", () => {
    // Row 10 at the top, a quarter into it, at 16 then at 20 points a row.
    expect(topRowKept(164, 16, 20)).toBe(205);
    expect(Math.floor(topRowKept(164, 16, 20) / 20)).toBe(10);
    // Smaller again: the same row.
    expect(topRowKept(205, 20, 16)).toBe(164);
    expect(topRowKept(0, 16, 20)).toBe(0);
    // A text set in from the top: the inset stays as it is, and only the rows grow.
    expect(topRowKept(12 + 164, 16, 20, 12)).toBe(12 + 205);
    expect(topRowKept(7, 16, 20, 12)).toBe(7);
  });
});
