import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolNoticeBanner } from "@/ui/toolPanel/ToolNoticeBanner";

// @web-only upstream's test lays the plate out, which a browser does itself
describe("the notice banner", () => {
  const html = (...notices: string[]) =>
    renderToStaticMarkup(<ToolNoticeBanner notices={notices} />);

  it("lists several warnings on one plate, and is not there without one", () => {
    expect(html()).toBe("");
    expect(html("One.")).toContain("<p>One.</p>");
    expect(html("One.", "Two.")).toContain("<ul><li>One.</li><li>Two.</li></ul>");
    expect(html("One.")).toContain('aria-label="Warning"');
  });
});
