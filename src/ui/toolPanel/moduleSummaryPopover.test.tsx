import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type ModuleSummaryCode,
  ToolPanelModuleSummaryPopover,
} from "@/ui/toolPanel/ToolPanelModuleSummary";
import { ToolPanelPopoverAction } from "@/ui/toolPanel/ToolPanelPopover";

/**
 * A module's (i): its summary and **Open with Code**, read off the markup the popover renders.
 *
 * @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests
 */

const popover = (summary: string | undefined, code: ModuleSummaryCode) =>
  renderToStaticMarkup(
    <ToolPanelModuleSummaryPopover
      name="PeiVariable"
      summary={summary}
      code={code}
      anchor={null}
      onClose={() => undefined}
    />
  );

/** The Open with Code button of `html`, or undefined. */
const openButton = (html: string) =>
  /<button[^>]*class="tool-panel-popover-action"[^>]*>Open with Code<\/button>/.exec(html)?.[0];

describe("the module summary popover", () => {
  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testTheSummaryPopoverShowsProgressUntilItsPartsAreLoaded
  // @upstream-differs read off the markup of each state, where upstream clicks one popover in turn
  it("shows progress until its summary and its code are loaded", () => {
    const loading = popover(undefined, { kind: "loading" });
    expect(loading).toContain("PeiVariable");
    expect(loading).toContain("Reading the module&#x27;s description");
    expect(loading).toContain("Loading the module&#x27;s code");
    expect(openButton(loading)).toContain("disabled");

    const ready = popover("Reads variables.", { kind: "ready", open: () => undefined });
    expect(ready).toContain("Reads variables.");
    expect(ready).not.toContain("Loading the module&#x27;s code");
    expect(openButton(ready)).not.toContain("disabled");
    expect(openButton(ready)).toContain('title="Opens the module&#x27;s bytes and its code"');
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testAFailedLoadSaysWhyAndCannotOpen
  it("says why a failed load cannot open", () => {
    const failed = popover("Reads variables.", {
      kind: "failed",
      message: "The code analysis could not be read.",
    });
    expect(failed).toContain("The code analysis could not be read.");
    expect(failed).not.toContain("Loading the module&#x27;s code");
    expect(openButton(failed)).toContain("disabled");
  });

  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testThePopoversActionIsTheDefaultButton
  // @upstream-differs the default is marked for the popover's Return, where AppKit's button
  // carries the key equivalent
  it("makes its action the default button", () => {
    expect(
      renderToStaticMarkup(<ToolPanelPopoverAction title="Go" onClick={() => undefined} />)
    ).toContain('data-default=""');
    expect(openButton(popover("Reads variables.", { kind: "loading" }))).toContain(
      'data-default=""'
    );
  });

  // @web-only the browser opens no code: the popover offers nothing to open
  it("offers no Open with Code where the app opens no code", () => {
    expect(openButton(popover("Reads variables.", { kind: "none" }))).toBeUndefined();
  });
});
