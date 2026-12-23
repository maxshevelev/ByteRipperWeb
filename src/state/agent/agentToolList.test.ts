import { describe, expect, it } from "vitest";
import { toolListing } from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { fixtureBytes } from "@/core/testing/fixtureFile";
import { decodeUtf8 } from "@/core/text/utf";
import { AgentService } from "@/state/agent/agentService";

/**
 * The code-analysis tools (`Design/CODE_ANALYSIS_CLIENT.md`, stage 10; G143) against upstream's
 * golden tool list: every one the app serves is listed as upstream lists it, word for word, and
 * every one it does not serve yet is named here — so that nothing goes missing without a word.
 * Each substep of stage 10 takes its tools out of `NOT_YET`.
 *
 * @upstream ByteRipperTests/AgentToolListTests.swift#AgentToolListTests.testTheAppServesTheToolListItsAgentsPlanAgainst
 * @upstream-differs the stage-10 tools only, from a copy of the golden file (`fixtures/upstreamCodeTools.json`):
 * the rest of the web's list is the browser's and the shell's own
 */

interface Fixture {
  readonly upstream: string;
  readonly goldenWrittenAt: string;
  readonly notInGolden: readonly string[];
  readonly fromSource: readonly string[];
  readonly tools: readonly { readonly name: string; readonly [key: string]: Json }[];
}

const FIXTURE = JSON.parse(
  decodeUtf8(fixtureBytes("src/state/agent/fixtures/upstreamCodeTools.json"))
) as Fixture;

/** The stage-10 tools the app does not serve yet, by the substep that brings each. */
const NOT_YET: readonly string[] = [
  // 10a-2: with the code index's questions.
  "code_query",
  // 10b
  "library_registry",
  "guid_registry",
  "register_registry",
  // 10c
  "open_code",
  // 10d–10k: the Ghidra tools.
  ...FIXTURE.fromSource,
  ...FIXTURE.notInGolden,
];

const everyName = [...FIXTURE.tools.map((tool) => tool.name), ...FIXTURE.notInGolden];

describe("the code-analysis tools against upstream's list", () => {
  const service = new AgentService(undefined, undefined, true);
  const served = service.allTools().filter((tool) => everyName.includes(tool.name));

  it("serves each tool or names it as not served yet", () => {
    const names = served.map((tool) => tool.name);
    expect(names.filter((name) => NOT_YET.includes(name))).toEqual([]);
    expect([...names, ...NOT_YET].sort()).toEqual([...everyName].sort());
  });

  it("lists each tool it serves word for word as upstream does", () => {
    for (const tool of served) {
      expect(FIXTURE.fromSource, tool.name).not.toContain(tool.name);
      const golden = FIXTURE.tools.find((one) => one.name === tool.name);
      expect(toolListing(tool), tool.name).toEqual(golden);
    }
  });

  it("serves them in upstream's order", () => {
    const order = FIXTURE.tools.map((tool) => tool.name);
    const names = served.map((tool) => tool.name);
    expect(names).toEqual(order.filter((name) => names.includes(name)));
  });

  // Built and tested ahead of its questions of the code index (10a-2).
  it("builds `code_query` as upstream lists it", () => {
    const query = service.codeTools?.readings.queryTool();
    expect(query === undefined ? undefined : toolListing(query)).toEqual(
      FIXTURE.tools.find((one) => one.name === "code_query")
    );
  });

  it("serves none of them in the browser, which reads no code analyses", () => {
    const browser = new AgentService(undefined, undefined, false);
    expect(browser.allTools().filter((tool) => everyName.includes(tool.name))).toEqual([]);
  });
});
