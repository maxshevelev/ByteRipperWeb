import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UefiUpdateDialog } from "@/tools/uefi/UefiUpdateDialog";
import type { UEFIUpdateComparison } from "@/tools/uefi/uefiUpdateComparison";

/** Two parts of an update: one that differs, ticked by default, and one that is the same. */
const comparison = {
  platform: "RAPTORLAKE",
  region: { start: 0, end: 0x2000 },
  rows: [
    { name: "FV_BB", key: "/B", range: { start: 0, end: 0x1000 }, differingBytes: 1 },
    { name: "FV_MAIN", key: "/P", range: { start: 0x1000, end: 0x2000 }, differingBytes: 0 },
  ],
} as unknown as UEFIUpdateComparison;

const drawn = (canWrite: boolean) =>
  renderToStaticMarkup(
    <UefiUpdateDialog
      comparison={comparison}
      fileName="update.bin"
      blockCount={2}
      canWrite={canWrite}
      onWrite={() => {}}
      onCancel={() => {}}
      onSelectRow={() => {}}
    />
  );
const ticks = (html: string) => html.match(/<input[^>]*>/g) ?? [];
const write = (html: string) => html.match(/<button[^>]*>Write<\/button>/)?.[0] ?? "no button";

/** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIUpdateViewController.swift#UEFIUpdateViewController.update */
describe("the dialog over a dump and its update file", () => {
  it("ticks what differs and offers to write it", () => {
    const html = drawn(true);
    expect(ticks(html)).toHaveLength(1);
    expect(ticks(html)[0]).toContain("checked");
    expect(ticks(html)[0]).not.toContain("disabled");
    expect(write(html)).not.toContain("disabled");
    expect(html).not.toContain("read-only");
  });

  it("ticks nothing in a file open read-only, and says why", () => {
    const html = drawn(false);
    expect(ticks(html)[0]).toContain("disabled");
    expect(ticks(html)[0]).not.toContain("checked");
    expect(write(html)).toContain("disabled");
    expect(html).toContain("This file is open read-only.");
  });
});
