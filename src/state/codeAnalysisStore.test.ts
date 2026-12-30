import { afterEach, describe, expect, it } from "vitest";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import type { CodeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import { followCodeAnalysis, stopFollowingCodeAnalysis } from "@/state/codeAnalysisStore";
import { languageStore } from "@/state/settingsStore";

/**
 * The page's view of the shell's code-analysis client, on a stand-in bridge.
 *
 * @web-only the shell's IPC bridge has no upstream counterpart
 */

function standInBridge(): { bridge: CodeAnalysisBridge; asked: unknown[] } {
  const asked: unknown[] = [];
  const bridge = {
    request: async (request: unknown) => {
      asked.push(request);
      return undefined;
    },
    onStatus: () => () => undefined,
    onSettings: () => () => undefined,
    onChanged: () => () => undefined,
    onCatalogue: () => () => undefined,
    onTranslations: () => () => undefined,
  } as unknown as CodeAnalysisBridge;
  return { bridge, asked };
}

describe("codeAnalysisStore", () => {
  afterEach(() => {
    stopFollowingCodeAnalysis();
    forgetCatalogues();
  });

  // @web-only the shell is told the page's language before anything is asked, and again on a change
  it("tells the shell the page's language first, and whenever it changes", () => {
    const { bridge, asked } = standInBridge();
    followCodeAnalysis(bridge);
    expect(asked[0]).toEqual({ op: "language", language: "en" });
    expect(asked).toContainEqual({ op: "status" });

    installCatalogue({ language: "de", entries: {} });
    languageStore.update((version) => version + 1);
    expect(asked.at(-1)).toEqual({ op: "language", language: "de" });

    // Stopped, it tells nothing more.
    stopFollowingCodeAnalysis();
    const count = asked.length;
    languageStore.update((version) => version + 1);
    expect(asked.length).toBe(count);
  });
});
