import { describe, expect, it } from "vitest";
import { spelledKey } from "@/ui/code/navigatorKey";

describe("a key's text", () => {
  it("is never read as two, and two texts are never one", () => {
    const texts = ["a/b", "a%2F;b", "a#1", "a 1", "a\u20281", "a\u20021", "a", "board:b", "\ud800"];
    const spelled = texts.map(spelledKey);
    expect(spelled.every((one) => !/[/#\s]/.test(one))).toBe(true);
    expect(new Set(spelled).size).toBe(texts.length);
    expect(spelledKey("board:b")).toBe("board:b");
  });

  it("may be half a surrogate pair", () => {
    expect(spelledKey("b\ud800")).toBe("b\ud800");
  });
});
