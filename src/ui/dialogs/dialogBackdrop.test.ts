import { describe, expect, it } from "vitest";
import { isOnBackdrop } from "@/ui/dialogs/Dialog";

describe("a dialog's backdrop", () => {
  const dialog = {
    getBoundingClientRect: () => ({ left: 100, top: 50, right: 500, bottom: 350 }) as DOMRect,
  };
  const at = (clientX: number, clientY: number, target: unknown = dialog) =>
    isOnBackdrop({ target, currentTarget: dialog, clientX, clientY });

  // @web-only the backdrop belongs to the `<dialog>`; a sheet upstream has none
  it("is the dialog's own event outside its box", () => {
    expect(at(99, 200)).toBe(true);
    expect(at(300, 351)).toBe(true);
    expect(at(300, 200), "the gap a child's margin leaves").toBe(false);
    expect(at(100, 50), "the edge").toBe(false);
    expect(at(99, 200, {}), "a dialog opened from this one").toBe(false);
  });
});
