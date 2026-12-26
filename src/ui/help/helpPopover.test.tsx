import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import stylesheet from "@/app/app.css?raw";
import { followScroll, followSize, holdHelpPopover, placeBeside } from "@/ui/help/HelpPopover";
import {
  HELP_POPOVER_MAX_BODY_HEIGHT,
  HELP_POPOVER_WIDTH,
  HelpPopoverLayout,
  HelpPopoverProse,
  helpPopoverLength,
} from "@/ui/help/HelpPopoverLayout";

/** The declarations of the stylesheet's rule for exactly `selector`. */
function rule(selector: string): string {
  const css = stylesheet.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] ?? "").split(",").map((one: string) => one.trim());
    if (selectors.includes(selector)) return match[2] ?? "";
  }
  throw new Error(`no rule for ${selector}`);
}

// A module's summary comes after its popover has opened: it is placed again as it grows, and a
// text taller than the window scrolls.
// @web-only `NSPopover` does both itself
describe("a popover whose words come later", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is placed again when its size changes, until it closes", () => {
    let resized: (() => void) | undefined;
    const seen: unknown[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe(element: unknown) {
          seen.push(element);
        }
        disconnect() {
          resized = undefined;
        }
      }
    );
    const element = {} as Element;
    const follow = vi.fn();
    const settle = followSize(element, follow);
    expect(seen).toEqual([element]);
    resized?.();
    expect(follow).toHaveBeenCalledTimes(1);
    settle();
    expect(resized).toBeUndefined();
  });

  it("scrolls what the window has no room for", () => {
    expect(rule(".tool-panel-popover")).toMatch(/overflow-y:\s*auto/);
  });
});

describe("HelpPopoverLayout", () => {
  // A note sits under the title, in the quiet colour and the popover's own
  // size, and the words stay under it.
  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpUITests.swift#HelpTermPopoverTests.testANoteSitsUnderTheTitle
  it("puts a note between the title and the words", () => {
    const html = renderToStaticMarkup(
      <HelpPopoverLayout title="MELanPowerWell" note="eSpiEnabled = No, assumed">
        <HelpPopoverProse text="The tool's words." />
      </HelpPopoverLayout>
    );
    const title = html.indexOf("MELanPowerWell");
    const note = html.indexOf('class="help-popover-note">eSpiEnabled = No, assumed');
    const words = html.indexOf("The tool&#x27;s words.");
    expect(title).toBeGreaterThan(-1);
    expect(note).toBeGreaterThan(title);
    expect(words).toBeGreaterThan(note);

    const quiet = rule(".help-popover-note");
    expect(quiet).toMatch(/color:\s*var\(--text-muted\)/);
    expect(quiet, "the note is the words' size").not.toMatch(/font-size/);
    expect(rule(".help-popover-layout"), "the panel's line is copied like the rest").toMatch(
      /(?<!-)user-select:\s*text/
    );
  });

  it("draws no note where there is none", () => {
    const html = renderToStaticMarkup(
      <HelpPopoverLayout title="MFS">
        <HelpPopoverProse text="Words." />
      </HelpPopoverLayout>
    );
    expect(html).not.toContain("help-popover-note");
  });

  // A note longer than a line wraps, rather than being cut to the one line a
  // label is measured at before it is told its width.
  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpUITests.swift#HelpTermPopoverTests.testALongNoteIsNotCutToOneLine
  it("lets a long note wrap", () => {
    const note = rule(".help-popover-note");
    expect(note).not.toMatch(/white-space:\s*nowrap/);
    expect(note).not.toMatch(/text-overflow/);
    expect(note).toMatch(/overflow-wrap:\s*anywhere/);
  });

  // Words that fit do not scroll; words that do not are held to the cap, about
  // twenty lines, and scroll inside it.
  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpUITests.swift#HelpBodyViewTests.testAPopoverScrollsOnlyWhatDoesNotFit
  it("scrolls only words that do not fit", () => {
    const html = renderToStaticMarkup(
      <HelpPopoverLayout title="Long">
        <HelpPopoverProse text={"A line of the tool's words.\n".repeat(80)} />
      </HelpPopoverLayout>
    );
    expect(html).toContain(
      `--help-popover-body-max:${helpPopoverLength(HELP_POPOVER_MAX_BODY_HEIGHT)}`
    );
    const body = rule(".help-popover-body");
    expect(body).toMatch(/max-height:\s*var\(--help-popover-body-max\)/);
    // `auto`, not `scroll`: a scroller only where there is something to scroll.
    expect(body).toMatch(/overflow-y:\s*auto/);
    expect(body, "no bounce that would say there was more").toMatch(
      /overscroll-behavior:\s*contain/
    );
    expect(body, "a short body is as tall as its words").not.toMatch(/(?<!max-|min-)height:/);
  });

  // The popover's type is the panels': their body size for the words, a point
  // over it for the title, and it moves with them — the box growing with the
  // type, since its width is a length of that type.
  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpUITests.swift#HelpTermPopoverTests.testItFollowsTheZoom
  it("is set in the panels' type and grows with it", () => {
    expect(rule(".help-popover-layout")).toMatch(/font-size:\s*var\(--hex-font-size/);
    expect(rule(".help-popover-name")).toMatch(/font-size:\s*calc\(1em \+ 1px\)/);
    expect(helpPopoverLength(HELP_POPOVER_WIDTH)).toBe("26.1538em");
    expect(helpPopoverLength(13)).toBe("1em");
    expect(rule(".help-popover-layout")).toMatch(/width:\s*var\(--help-popover-width\)/);
  });
});

describe("holdHelpPopover", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Closed, a popover lets go of what it held: left listening, every popover
  // ever opened would still be answering presses after it had gone.
  // @upstream Packages/HelpUI/Tests/HelpUITests/HelpUITests.swift#HelpTermPopoverTests.testAClosedPopoverGoes
  it("stops listening once the popover has closed", () => {
    vi.useFakeTimers();
    const events = new EventTarget();
    const onClose = vi.fn();
    const release = holdHelpPopover(events, () => false, onClose);

    // The press that opened it is still on its way up: it does not close it.
    events.dispatchEvent(new Event("pointerdown"));
    expect(onClose).not.toHaveBeenCalled();

    vi.runAllTimers();
    events.dispatchEvent(new Event("pointerdown"));
    expect(onClose).toHaveBeenCalledTimes(1);

    release();
    events.dispatchEvent(new Event("pointerdown"));
    expect(onClose, "the closed popover answers nothing").toHaveBeenCalledTimes(1);
  });

  // Modal: outside it nothing scrolls and nothing is pressed; a press there only closes it, and
  // the click that ends that press reaches nothing behind it.
  it("holds the window outside it, and answers a press there only by closing", () => {
    vi.useFakeTimers();
    const events = new EventTarget();
    const onClose = vi.fn();
    const release = holdHelpPopover(events, () => false, onClose);
    vi.runAllTimers();
    const wheel = new Event("wheel", { cancelable: true });
    events.dispatchEvent(wheel);
    expect(wheel.defaultPrevented, "the table behind does not scroll").toBe(true);
    events.dispatchEvent(new Event("pointerdown", { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    release();
    const click = new Event("click", { cancelable: true });
    events.dispatchEvent(click);
    expect(click.defaultPrevented, "the press's click is the popover's").toBe(true);
    const next = new Event("click", { cancelable: true });
    events.dispatchEvent(next);
    expect(next.defaultPrevented, "the next click is the window's again").toBe(false);
  });

  it("stays open for a press inside it", () => {
    vi.useFakeTimers();
    const events = new EventTarget();
    const onClose = vi.fn();
    const release = holdHelpPopover(events, () => true, onClose);
    vi.runAllTimers();
    events.dispatchEvent(new Event("pointerdown"));
    expect(onClose).not.toHaveBeenCalled();
    release();
  });

  it("lets go even before it has started listening", () => {
    vi.useFakeTimers();
    const events = new EventTarget();
    const onClose = vi.fn();
    holdHelpPopover(events, () => false, onClose)();
    vi.runAllTimers();
    events.dispatchEvent(new Event("pointerdown"));
    expect(onClose).not.toHaveBeenCalled();
  });

  // A mouse's pointerdown carries no click count: the mousedown after it is asked whether the
  // press is one the owner keeps the popover open on — the second click of a double click.
  // @web-only AppKit hands the popover's owner the click with its count; a browser's pointerdown
  // has none
  it("asks the mousedown whether a press keeps it open", () => {
    vi.useFakeTimers();
    const events = new EventTarget();
    const onClose = vi.fn();
    const press = (count: number) => {
      const down = Object.assign(new Event("pointerdown", { cancelable: true }), {
        pointerType: "mouse",
      });
      events.dispatchEvent(down);
      // The pointerdown keeps its default, or the browser would send no mousedown.
      expect(down.defaultPrevented).toBe(false);
      events.dispatchEvent(Object.assign(new Event("mousedown"), { detail: count }));
    };
    const release = holdHelpPopover(
      events,
      () => false,
      onClose,
      (event) => (event as MouseEvent).detail >= 2
    );
    vi.runAllTimers();
    press(2);
    expect(onClose).not.toHaveBeenCalled();
    press(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    release();
  });
});

describe("a popover following its button", () => {
  /** @web-only */
  it("is placed again when what is outside it scrolls, not when its own words do", () => {
    const events = new EventTarget();
    const follow = vi.fn();
    let inside = true;
    const release = followScroll(events, () => inside, follow);
    events.dispatchEvent(new Event("scroll"));
    expect(follow).not.toHaveBeenCalled();
    inside = false;
    events.dispatchEvent(new Event("scroll"));
    expect(follow).toHaveBeenCalledTimes(1);
    release();
    events.dispatchEvent(new Event("scroll"));
    expect(follow).toHaveBeenCalledTimes(1);
  });
});

describe("a popover beside its button", () => {
  const button = (left: number, top: number) => ({ left, right: left + 16, top });

  // @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolPanelPopover.swift#ToolPanelPopover.show
  it("stands on the right, its top level with the button's", () => {
    expect(placeBeside(button(100, 200), 1200, 800, 300, 200)).toEqual({ left: 120, top: 194 });
  });

  /** @web-only worked out against the window, where AppKit places the popover itself */
  it("goes left only where it does not fit on the right and the left has more room", () => {
    // No room on the right, more on the left: on the left, its right edge 4 px off the button.
    expect(placeBeside(button(1000, 200), 1200, 800, 300, 200).left).toBe(1000 - 4 - 300);
    // No room on the right, and less on the left: on the right still, pulled back inside.
    expect(placeBeside(button(150, 200), 400, 800, 300, 200).left).toBe(400 - 300 - 8);
  });

  /** @web-only */
  it("is held 8 px inside the window's edges, and pulled up from its bottom", () => {
    expect(placeBeside(button(100, 700), 1200, 800, 300, 200).top).toBe(800 - 200 - 8);
    expect(placeBeside(button(100, 2), 1200, 800, 300, 200).top).toBe(8);
    // Wider than the window: its left edge at 8.
    expect(placeBeside(button(10, 100), 200, 800, 300, 200).left).toBe(8);
  });
});
