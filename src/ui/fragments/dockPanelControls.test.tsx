import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DockPanelControls } from "@/ui/fragments/DockPanelHeader";

/** The classes of the header's marks in `html`, in order. */
const marks = (html: string) =>
  [...html.matchAll(/<button[^>]*class="([^"]+)"/g)].map((match) => match[1]);

describe("a dock panel's header marks", () => {
  // @upstream ByteRipperTests/FragmentPanelTests.swift#FragmentPanelTests.testThePanelLeavesForATabFromItsHeaderButton
  it("offers the panel a tab of its own beside the fold and the close, where it can have one", () => {
    const html = renderToStaticMarkup(
      <DockPanelControls
        closeLabel="Close"
        onClose={() => {}}
        onCollapse={() => {}}
        onOpenInTab={() => {}}
      />
    );
    expect(marks(html)).toEqual(["pane-collapse pane-open-tab", "pane-collapse", "close-button"]);
  });

  // @web-only the button's absence where no tab can be made, which upstream's test leaves to the window
  it("has no such button where no tab can be made", () => {
    const html = renderToStaticMarkup(
      <DockPanelControls closeLabel="Close" onClose={() => {}} onCollapse={() => {}} />
    );
    expect(marks(html)).toEqual(["pane-collapse", "close-button"]);
  });
});
