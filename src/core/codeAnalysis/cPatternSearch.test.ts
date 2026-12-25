import { describe, expect, it } from "vitest";
import { cPatternSearch } from "@/core/codeAnalysis/cPatternSearch";

/**
 * The C pattern search the worker runs: an alternative's name is the agent's text, a key like any
 * other in a summary.
 *
 * @web-only the search moved out of upstream's `CodeReadings.answer` into a worker
 */
describe("cPatternSearch", () => {
  it("counts an alternative named __proto__ as any other", () => {
    const found = cPatternSearch(
      [
        { name: "__proto__", source: "__proto__" },
        { name: "x", source: "x" },
      ],
      [{ name: "f", entry: "0x10", c: "x = __proto__;\ny();" }],
      true
    );
    expect(found.holding).toBe(1);
    expect(JSON.stringify(found.matches)).toBe(
      '[{"function":"f","entry":"0x10","patterns":{"__proto__":{"count":1,"line":1,"text":"x = __proto__;"},"x":{"count":1,"line":1,"text":"x = __proto__;"}}}]'
    );
  });
});
