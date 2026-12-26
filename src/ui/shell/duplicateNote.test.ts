import { afterEach, describe, expect, it } from "vitest";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import { duplicateNote } from "@/ui/shell/duplicateNote";

describe("what a duplicate says", () => {
  afterEach(() => forgetCatalogues());

  // The line names both ends, so the pair can be told apart without reading the two headers,
  // and the size in macOS's units.
  // @upstream ByteRipperTests/DuplicateNameTests.swift#DuplicateNameTests.testTheDuplicateReportNamesTheCopy
  // @upstream ByteRipperTests/DuplicateTests.swift#DuplicateTests.testTheStatusLineNamesTheSource
  it("names the source and the copy, with the copy's size", async () => {
    expect(duplicateNote("bios.bin", "bios-2.bin", 32)).toBe(
      "Duplicated bios.bin as bios-2.bin. Size: 32 bytes."
    );
    expect(duplicateNote("bios.bin", "bios-2.bin", 0x80_1000)).toBe(
      "Duplicated bios.bin as bios-2.bin. Size: 8.4 MB."
    );
    installCatalogue(await loadCatalogue("ru"));
    expect(duplicateNote("bios.bin", "bios-2.bin", 0x80_1000)).toBe(
      "bios.bin дублирован как bios-2.bin. Размер: 8,4 МБ."
    );
  });
});
