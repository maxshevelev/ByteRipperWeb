import { afterEach, expect, it, vi } from "vitest";
import { publishTabColors, type TabStripColors } from "@/ui/shell/desktopMenu";

afterEach(() => vi.unstubAllGlobals());

// The shell turns every window to the theme one page says. The others hear that as the system's
// change before they have read the setting again, and must not answer with the one they had.
it("says the app's theme when its setting changes, never for the system's change", () => {
  const sent: TabStripColors[] = [];
  const dataset: { theme?: string } = { theme: "light" };
  let settingChanged = () => {};
  let systemChanged = () => {};
  vi.stubGlobal("byteripperDesktop", {
    setTabColors: (colors: TabStripColors) => sent.push(colors),
  });
  vi.stubGlobal("document", {
    documentElement: { dataset, hasAttribute: () => false },
    createElement: () => ({ getContext: () => null }),
  });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#000000" }));
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(callback: () => void) {
        settingChanged = callback;
      }
      observe() {}
    }
  );
  vi.stubGlobal("matchMedia", () => ({
    addEventListener: (_name: string, callback: () => void) => {
      systemChanged = callback;
    },
  }));

  publishTabColors();
  expect(sent.at(-1)?.scheme).toBe("light");

  systemChanged();
  expect(sent).toHaveLength(2);
  expect(sent.at(-1)).not.toHaveProperty("scheme");

  // An empty tab taking a file: the colours alone.
  settingChanged();
  expect(sent.at(-1)).not.toHaveProperty("scheme");

  dataset.theme = "dark";
  settingChanged();
  expect(sent.at(-1)?.scheme).toBe("dark");

  delete dataset.theme;
  settingChanged();
  expect(sent.at(-1)?.scheme).toBe("system");
});
