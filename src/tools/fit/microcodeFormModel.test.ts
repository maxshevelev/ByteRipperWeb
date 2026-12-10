import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analytics } from "@/core/analytics/analytics";
import type { MicrocodeCatalogueEntry } from "@/tools/fit/microcodeCatalogue";
import {
  actionTitle,
  countText,
  formTitle,
  type MicrocodeFormMode,
  MicrocodeSearchCount,
  narrowingTitle,
  releaseText,
  searchIsHidden,
  searchOption,
  shownEntries,
  sizeText,
} from "@/tools/fit/microcodeFormModel";

/** What the microcode form decides — ported from `FITAddMicrocodeViewController`. */

const entry = (
  cpuid: number,
  revisionText: string,
  options: Partial<MicrocodeCatalogueEntry> = {}
): MicrocodeCatalogueEntry => ({
  vendor: "Intel",
  path: `Intel/cpu${cpuid.toString(16)}_ver${revisionText}.bin`,
  cpuid,
  cpuidText: cpuid.toString(16).toUpperCase(),
  platformID: 0x02,
  revisionText,
  date: "2019-10-03",
  isProduction: true,
  size: 0x19000,
  ...options,
});

const catalogue: MicrocodeCatalogueEntry[] = [
  entry(0x906ea, "CA"),
  entry(0x906eb, "B4"),
  entry(0x906ec, "AE", { isProduction: false }),
  entry(0xa0f11, "86", { vendor: "AMD" }),
];

const add: MicrocodeFormMode = { kind: "add", cpuidsInTheImage: new Set([0x906ea]) };
const replace: MicrocodeFormMode = {
  kind: "replace",
  index: 3,
  targetCpuids: new Set([0x906eb]),
  targetCpuidText: "906EB",
};

describe("the microcode form", () => {
  it("names itself after what it is for, and says Intel", () => {
    expect(formTitle(add)).toBe("Add Intel Microcode");
    expect(formTitle(replace)).toBe("Replace Intel Microcode");
  });

  it("narrows to the image's CPUIDs, or in replace mode to the row's own", () => {
    expect(narrowingTitle(add)).toBe("Only CPUIDs in this image");
    expect(narrowingTitle(replace)).toBe("Only CPUID 906EB");
    expect(shownEntries(catalogue, add, "", true).map((one) => one.cpuid)).toEqual([0x906ea]);
    expect(shownEntries(catalogue, replace, "", true).map((one) => one.cpuid)).toEqual([0x906eb]);
  });

  // A FIT names no other kind, so listing AMD would be listing what cannot be added.
  it("lists Intel and nothing else, and searches by CPUID", () => {
    expect(shownEntries(catalogue, add, "", false)).toHaveLength(3);
    expect(shownEntries(catalogue, add, "906EC", false).map((one) => one.revisionText)).toEqual([
      "AE",
    ]);
  });

  it("hides the search once a replace is narrowed, and stops filtering by it", () => {
    expect(searchIsHidden(replace, true)).toBe(true);
    expect(searchIsHidden(replace, false)).toBe(false);
    expect(searchIsHidden(add, true)).toBe(false);
    expect(shownEntries(catalogue, replace, "906EA", true)).toHaveLength(1);
  });

  it("counts what it shows against every Intel microcode", () => {
    expect(countText(3, catalogue)).toBe("3 Intel microcodes");
    expect(countText(1, catalogue)).toBe("1 of 3 Intel microcodes");
    expect(countText(0, [])).toBe("");
  });

  it("says Replace for a CPUID the image already names, and Add otherwise", () => {
    expect(actionTitle(add, entry(0x906ea, "D6"))).toBe("Replace");
    expect(actionTitle(add, entry(0x906eb, "B4"))).toBe("Add");
    expect(actionTitle(add, undefined)).toBe("Add");
  });

  it("says Update for the row's own processor, and Replace for any other", () => {
    expect(actionTitle(replace, entry(0x906eb, "F0"))).toBe("Update");
    expect(actionTitle(replace, entry(0x906ea, "CA"))).toBe("Replace");
  });

  it("tells a pre-release apart, and writes the size in hex", () => {
    expect(releaseText(entry(1, "1"))).toBe("PRD");
    expect(releaseText(entry(1, "1", { isProduction: false }))).toBe("pre-release");
    expect(sizeText(entry(1, "1"))).toBe("0x19000");
  });
});

/**
 * The form's search in the usage statistics — upstream's `searchChanged` and
 * `countSearch`: counted once the typing settles, by the field the rows matched.
 */
describe("the form's search, counted", () => {
  let sent: { name: string; properties: Record<string, unknown> }[] = [];
  let search = "";
  // A form of its own for each test: the last search counted is the form's.
  let count = new MicrocodeSearchCount(() => ({ search, shown: [] }));
  const type = (text: string) => {
    search = text;
    count.changed(text);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    search = "";
    count = new MicrocodeSearchCount(() => ({
      search,
      shown: shownEntries(catalogue, add, search, false),
    }));
    analytics.configure({
      sink: {
        start: () => {},
        stop: () => {},
        capture: (name, properties) => sent.push({ name, properties }),
      },
      enabled: true,
      superProperties: {},
    });
  });
  afterEach(() => {
    count.cancel();
    analytics.configure({ sink: undefined, enabled: true, superProperties: {} });
    vi.useRealTimers();
  });

  const options = () => sent.map((one) => one.properties.option);

  it("names the field the rows matched, never the text", () => {
    expect(searchOption(new Set())).toBe("no_match");
    expect(searchOption(new Set(["cpuid"]))).toBe("cpuid");
    expect(searchOption(new Set(["sspec"]))).toBe("sspec");
    expect(searchOption(new Set(["model", "sspec"]))).toBe("mixed");
  });

  it("counts once the typing settles, not on every key", () => {
    type("9");
    vi.advanceTimersByTime(1000);
    type("90");
    vi.advanceTimersByTime(1000);
    type("906E");
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(MicrocodeSearchCount.settleDelay);
    expect(sent).toEqual([
      { name: "tool_action", properties: expect.objectContaining({ action: "form_search" }) },
    ]);
    expect(sent[0]?.properties.tool).toBe("dev.maxik.tool.fit");
    expect(options()).toEqual(["cpuid"]);
    expect(JSON.stringify(sent)).not.toContain("906E");
  });

  it("does not count settling again on the same text, nor an emptied field", () => {
    type("906E");
    vi.advanceTimersByTime(MicrocodeSearchCount.settleDelay);
    type("906E ");
    vi.advanceTimersByTime(MicrocodeSearchCount.settleDelay);
    type("");
    vi.advanceTimersByTime(MicrocodeSearchCount.settleDelay);
    expect(options()).toEqual(["cpuid"]);
    type("ZZZ");
    vi.advanceTimersByTime(MicrocodeSearchCount.settleDelay);
    expect(options()).toEqual(["cpuid", "no_match"]);
  });

  it("counts a search still settling at once when the form is confirmed", () => {
    type("A0F");
    count.flush();
    expect(options()).toEqual(["no_match"]);
    vi.advanceTimersByTime(MicrocodeSearchCount.settleDelay);
    expect(options()).toEqual(["no_match"]);
    // Nothing settling, nothing counted.
    count.flush();
    expect(options()).toEqual(["no_match"]);
  });

  it("does not count a search the form closed on", () => {
    type("906E");
    count.cancel();
    vi.advanceTimersByTime(MicrocodeSearchCount.settleDelay);
    expect(sent).toEqual([]);
  });
});
