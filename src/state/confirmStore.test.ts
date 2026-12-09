import { describe, expect, it } from "vitest";
import { askConfirm, confirmStore } from "@/state/confirmStore";

describe("askConfirm", () => {
  it("puts questions up one at a time and answers each with its own reply", async () => {
    const first = askConfirm({ title: "One?" });
    const second = askConfirm({ title: "Two?" });
    expect(confirmStore.getSnapshot().asked.map((one) => one.title)).toEqual(["One?", "Two?"]);
    confirmStore.getSnapshot().asked[0]?.answer(true);
    expect(confirmStore.getSnapshot().asked.map((one) => one.title)).toEqual(["Two?"]);
    confirmStore.getSnapshot().asked[0]?.answer(false);
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(confirmStore.getSnapshot().asked).toEqual([]);
  });
});
