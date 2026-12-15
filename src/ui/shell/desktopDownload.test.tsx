import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopDownload } from "@/ui/shell/EmptyState";

describe("the landing screen's way to the installed program", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("leads from the browser to the project's site, in a tab of its own", () => {
    const html = renderToStaticMarkup(<DesktopDownload />);
    expect(html).toContain('href="https://maxshevelev.github.io/ByteRipper/"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain("Download for Windows and macOS");
  });

  it("is not in the installed program", () => {
    vi.stubGlobal("byteripperDesktop", {});
    expect(renderToStaticMarkup(<DesktopDownload />)).toBe("");
  });
});
