import { afterEach, describe, expect, it } from "vitest";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import { joinEmptyAlert, joinNote } from "@/ui/shell/joinNote";

describe("what a join says", () => {
  afterEach(() => forgetCatalogues());

  // §22.2: the line names both sources and the total, at either end, in macOS's size.
  // @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
  it("names both sources and the total", async () => {
    expect(joinNote("end", "tail.bin", "bios.bin", 0x80_1000)).toBe(
      "Appended tail.bin after bios.bin. Total: 8.4 MB."
    );
    expect(joinNote("start", "head.bin", "bios.bin", 4096)).toBe(
      "Inserted head.bin before bios.bin. Total: 4 KB."
    );
    installCatalogue(await loadCatalogue("ru"));
    expect(joinNote("end", "tail.bin", "bios.bin", 0x80_1000)).toBe(
      "tail.bin дописан в конец, после bios.bin. Итоговый размер: 8,4 МБ."
    );
  });

  // A join of nothing is refused with the source named: a file's or a pane's.
  // @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
  it("names an empty file or an empty pane", () => {
    expect(joinEmptyAlert(true, "empty.bin")).toEqual({
      title: "File is empty",
      message: "“empty.bin” has no bytes to join.",
    });
    expect(joinEmptyAlert(false, "Untitled")).toEqual({
      title: "Pane is empty",
      message: "“Untitled” has no bytes to join.",
    });
  });
});
