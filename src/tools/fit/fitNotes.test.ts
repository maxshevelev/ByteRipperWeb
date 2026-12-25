import { afterEach, describe, expect, it } from "vitest";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import type { MicrocodeHeader } from "@/firmware/uefi/microcodeParser";
import type { FITEditOutcome, FITRemovalOutcome } from "@/tools/fit/fitEditor";
import { editNote, removalNote } from "@/tools/fit/fitNotes";

/** What an add or a replace came to, as the editor answers it. */
const outcome = (change: Partial<FITEditOutcome> = {}): FITEditOutcome => ({
  kind: "added",
  range: { start: 0x2100, end: 0x2200 },
  entryIndex: 3,
  replaced: undefined,
  moved: 0,
  protectionWarnings: [],
  ...change,
});

const header = { updateRevision: 0xb4 } as MicrocodeHeader;

const CHECKED = " Nothing was written inside a Boot Guard or vendor protected range.";

describe("what a FIT edit says it did", () => {
  afterEach(() => forgetCatalogues());

  /**
   * The microcode is named as the form named it — the catalogue entry's CPUID, or the file's name.
   *
   * @upstream ByteRipperTests/FITToolFlowTests.swift#FITToolFlowTests.testASuccessIsASheetAndTheProgressSheetIsGone
   */
  it("names what was added, and where", () => {
    expect(editNote(outcome(), "CPUID 906EA")).toBe(`Added CPUID 906EA at 0x2100.${CHECKED}`);
    expect(editNote(outcome(), "m_06_9e_0a.bin")).toBe(`Added m_06_9e_0a.bin at 0x2100.${CHECKED}`);
  });

  /** @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.note(for:describedAs:) */
  it("names what was replaced, the revision it replaced, and what moved", () => {
    const replaced = outcome({ kind: "replaced", replaced: header });
    expect(editNote(replaced, "CPUID 906EA")).toBe(
      `Replaced CPUID 906EA — revision B4 — at 0x2100.${CHECKED}`
    );
    expect(editNote({ ...replaced, moved: 1 }, "CPUID 906EA")).toBe(
      `Replaced CPUID 906EA — revision B4 — at 0x2100, and 1 microcode behind it moved to suit the new size.${CHECKED}`
    );
    expect(editNote({ ...replaced, moved: 3 }, "CPUID 906EA")).toBe(
      `Replaced CPUID 906EA — revision B4 — at 0x2100, and 3 microcodes behind it moved to suit the new size.${CHECKED}`
    );
  });

  it("says the Top Swap backup got it too, and when the ranges were not checked", () => {
    expect(
      editNote(
        outcome({
          topSwapBackup: { start: 0x1f_0000, end: 0x20_0000 },
          protectionWarnings: undefined,
        }),
        "x.bin"
      )
    ).toBe(
      "Added x.bin at 0x2100. The Top Swap backup at 0x1F0000 got the same change. Boot Guard and vendor protected ranges were not checked."
    );
  });

  it("names nothing for a change no note follows", () => {
    expect(editNote(outcome(), undefined)).toBeUndefined();
  });

  /** @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.note(for:) */
  it("says which entry went, what moved up, and what was erased", () => {
    const removal: FITRemovalOutcome = {
      entryIndex: 2,
      moved: 0,
      erased: undefined,
      protectionWarnings: [],
    };
    expect(removalNote(removal)).toBe(`Entry 2 and its component are gone.${CHECKED}`);
    expect(removalNote({ ...removal, moved: 1, erased: { start: 0x2200, end: 0x2300 } })).toBe(
      `Entry 2 and its component are gone; 1 microcode moved up and the rows now point there; 0x100 bytes erased at the end of the run.${CHECKED}`
    );
    expect(removalNote({ ...removal, moved: 2 })).toBe(
      `Entry 2 and its component are gone; 2 microcodes moved up and the rows now point there.${CHECKED}`
    );
  });

  it("is upstream's words in Russian", async () => {
    installCatalogue(await loadCatalogue("ru"));
    expect(editNote(outcome({ protectionWarnings: ["!"] }), "CPUID 906EA")).toBe(
      "Добавлено: CPUID 906EA по адресу 0x2100. !"
    );
  });
});
