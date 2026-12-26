import { afterEach, describe, expect, it } from "vitest";
import { clearZones, publishZones, zoneHooks, zonesFor } from "@/state/zoneStore";
import type { ZoneMap } from "@/tools/zone";

afterEach(() => {
  zoneHooks.onZoneFocused = undefined;
  clearZones("a");
});

describe("a zone put in focus", () => {
  // @web-only the panel Back opened comes up after the dump was put back
  it("takes the dump to it, unless it is to be drawn alone", () => {
    const seen: number[] = [];
    zoneHooks.onZoneFocused = (_, offset) => seen.push(offset);
    const zones = (id: string, start: number): ZoneMap => ({
      zones: [{ id, start, end: start + 0x10, name: id }],
      focus: id,
    });
    publishZones("a", zones("one", 0x20), true);
    expect(zonesFor("a").focus).toBe("one");
    expect(seen).toEqual([]);
    publishZones("a", zones("two", 0x40));
    expect(seen).toEqual([0x40]);
  });
});
