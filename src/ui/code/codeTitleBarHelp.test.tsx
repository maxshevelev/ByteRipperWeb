import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TOPIC, topicLink } from "@/core/help/helpIds";
import { codeTitleBarHelp } from "@/ui/code/CodePane";
import { DockPanelControls } from "@/ui/fragments/DockPanelHeader";
import type { HelpButtonProps } from "@/ui/help/HelpButton";

/** The Code panel's help, in the title bar of whoever holds the pane (desktop shell only). */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Code panel's help", () => {
  // @upstream Packages/CodeView/Tests/CodeViewTests/CodePaneViewTests.swift#CodePaneViewTests.testTheHeaderOpensTheHelpForTheCodePanel
  it("opens the page about the Code panel, as a grey circle", () => {
    vi.stubGlobal("byteripperDesktop", {});
    const help = codeTitleBarHelp() as ReactElement<HelpButtonProps>;
    expect(help.props.link).toEqual(topicLink(TOPIC.codePanel));
    expect(help.props.shape).toBe("greyCircle");
    const html = renderToStaticMarkup(help);
    expect(html).toContain('data-shape="greyCircle"');
    expect(html).toContain("<svg");
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testTheCodePanelsHelpStandsInItsTitleBar
  it("stands in the title bar, before the panel's own buttons", () => {
    vi.stubGlobal("byteripperDesktop", {});
    const html = renderToStaticMarkup(
      <header>
        <DockPanelControls
          closeLabel="Close"
          onClose={() => {}}
          onCollapse={() => {}}
          accessory={codeTitleBarHelp()}
        />
      </header>
    );
    const marks = [...html.matchAll(/<(?:span|button)[^>]*class="([^"]+)"/g)].map(
      (match) => match[1]
    );
    expect(marks).toEqual([
      "pane-header-gap",
      "pane-header-accessory",
      "help-button",
      "pane-collapse",
      "close-button",
    ]);
  });

  // @web-only a pane with nothing set there keeps only its own buttons
  it("is nowhere in a title bar nobody set it in", () => {
    const html = renderToStaticMarkup(
      <DockPanelControls closeLabel="Close" onClose={() => {}} onCollapse={() => {}} />
    );
    expect(html).not.toContain("pane-header-accessory");
  });
});
