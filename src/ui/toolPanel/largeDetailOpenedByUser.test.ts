import { afterEach, describe, expect, it, vi } from "vitest";
import { closeLargeDetail, largeDetailStore } from "@/state/largeDetailStore";
import { toggleLargeDetailByUser } from "@/ui/toolPanel/ToolDetail";

/**
 * The large view opened by the reader, as a panel counts it in its usage statistics —
 * upstream's `ToolDetailPane.onQuickLookOpenedByUser`: called when the key or the click
 * opened the view, not when it closed it, nor when there was nothing to open.
 */
describe("the large view, opened by the reader", () => {
  afterEach(closeLargeDetail);

  it("tells the panel when the key or the click opened it", () => {
    const opened = vi.fn();
    expect(toggleLargeDetailByUser(true, undefined, opened)).toBe(true);
    expect(largeDetailStore.getSnapshot().open).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);

    // The same key again closes it: not an opening.
    expect(toggleLargeDetailByUser(true, undefined, opened)).toBe(true);
    expect(largeDetailStore.getSnapshot().open).toBe(false);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("says nothing when there is nothing to show", () => {
    const opened = vi.fn();
    expect(toggleLargeDetailByUser(false, undefined, opened)).toBe(false);
    expect(opened).not.toHaveBeenCalled();
  });
});
