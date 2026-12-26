import { describe, expect, it } from "vitest";
import { CodeNavigationHistory, occurrenceStep } from "@/ui/code/codeNavigationRules";

/** Back and Forward, and the step through a name's occurrences, without a window. */
describe("the code pane's navigation rules", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigationRulesTests.swift#CodeNavigationRulesTests.testAMoveDropsWhatWasAheadAndBackAndForwardWalk
  it("drops what was ahead on a move, and walks back and forward", () => {
    const history = new CodeNavigationHistory(["a"]);
    expect(history.move("b")).toBe(true);
    expect(history.move("c")).toBe(true);
    expect(history.back()).toBe("b");
    expect(history.canGoForward).toBe(true);
    expect(history.move("d")).toBe(true);
    expect(history.places).toEqual(["a", "b", "d"]);
    expect(history.forward()).toBeUndefined();
    expect(history.back()).toBe("b");
    expect(history.back()).toBe("a");
    expect(history.back()).toBeUndefined();
    expect(history.move("a", (x, y) => x === y)).toBe(false);
  });

  // @upstream Packages/CodeView/Tests/CodeViewTests/CodeNavigationRulesTests.swift#CodeNavigationRulesTests.testAStepGoesRoundAndStartsFromTheReader
  it("goes round on a step and starts from the reader", () => {
    const positions = [10, 20, 30];
    expect(occurrenceStep(true, undefined, positions, 15)?.index).toBe(1);
    expect(occurrenceStep(false, undefined, positions, 15)?.index).toBe(0);
    const round = occurrenceStep(true, 2, positions, 0);
    expect(round?.index).toBe(0);
    expect(round?.wrapped).toBe(true);
    const back = occurrenceStep(false, undefined, positions, 5);
    expect(back?.index).toBe(2);
    expect(back?.wrapped).toBe(true);
    expect(occurrenceStep(true, undefined, [], 0)).toBeUndefined();
  });
});
