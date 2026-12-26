import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeRevisionSeen } from "@/ui/code/codeRevisionSeen";
import { settingsStateNow } from "./usageReports";

describe("the settings state the usage statistics send", () => {
  let held: Map<string, string>;
  beforeEach(() => {
    held = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
      removeItem: (key: string) => void held.delete(key),
      key: (index: number) => [...held.keys()][index] ?? null,
      get length() {
        return held.size;
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  // @upstream ByteRipperApp/App/UsageStatistics.swift#UsageStatistics.sendSettingsState
  // @upstream-differs only the shell has a Code panel, so only the shell says whether its New
  // marks are on; the browser leaves the setting out rather than send it made up
  it("says whether the Code panel's New marks are on, in the shell only", () => {
    expect(settingsStateNow(true, false).newMarks).toBe(true);
    CodeRevisionSeen.set(false);
    expect(settingsStateNow(true, false).newMarks).toBe(false);
    expect(settingsStateNow(false, false).newMarks).toBeUndefined();
  });
});
