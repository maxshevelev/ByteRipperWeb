import { describe, expect, it } from "vitest";
import { serviceTools } from "@/core/agent/agentHost";
import { toolListing } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import type { GhidraBackend } from "@/core/codeAnalysis/ghidraBackend";
import { AgentGhidraTools, type GhidraNodeDocuments } from "@/core/codeAnalysis/ghidraNodeOpen";
import { ReviewKitCache, ReviewKitContent } from "@/core/codeAnalysis/reviewKit";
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
  // 10d–10k: the Ghidra tools.
  ...FIXTURE.fromSource,
  ...FIXTURE.notInGolden,
];

/**
 * The words the app says otherwise than upstream's golden, each where it says them and nowhere
 * else: "PC" for upstream's "Mac", the owner's decision of 2026-12-18 (`Design/CODE_ANALYSIS_CLIENT.md`,
 * "The owner's decisions") — the shell runs on Windows and Linux too.
 */
const PC_FOR_MAC: readonly (readonly [string, string, string])[] = [
  ["ghidra_issues", "every session of this Mac shares one", "every session of this PC shares one"],
  ["ghidra_type_vote", "through ByteRipper on any Mac;", "through ByteRipper on any PC;"],
];

/** `golden` as the app lists it: upstream's words, with `PC_FOR_MAC` in their places. */
function asTheAppSaysIt(golden: { readonly name: string; readonly [key: string]: Json }) {
  let text = JSON.stringify(golden);
  for (const [name, upstream, ours] of PC_FOR_MAC) {
    if (name !== golden.name) continue;
    expect(text.split(upstream), `${name}: ${upstream}`).toHaveLength(2);
    text = text.replace(upstream, ours);
  }
  return JSON.parse(text) as Json;
}

const everyName = [...FIXTURE.tools.map((tool) => tool.name), ...FIXTURE.notInGolden];

/** A backend no call reaches: the list is read, nothing is run. */
const NO_BACKEND = new Proxy({} as GhidraBackend, {
  get: () => {
    throw new Error("no call is made");
  },
});

/** No window is asked: the list is read, nothing is run. */
const NO_WINDOWS: GhidraNodeDocuments = {
  image: () => {
    throw new Error("no call is made");
  },
};

/** The review kit of no server: its tool is listed, not run. */
const NO_KIT = new ReviewKitContent(
  new ReviewKitCache({
    disk: { read: async () => undefined, replace: async () => undefined },
    source: async () => undefined,
  }),
  () => "Bench"
);

describe("the code-analysis tools against upstream's list", () => {
  const service = new AgentService(undefined, undefined, true);
  // The list the shell's agent service gives: the pages' tools, and its own (10f) — the Ghidra
  // tools the main process runs.
  const served = serviceTools(
    service.allTools(),
    [...AgentGhidraTools.tools(NO_BACKEND, NO_WINDOWS), NO_KIT.rulesTool()],
    () => {
      throw new Error("no call is made");
    }
  ).filter((tool) => everyName.includes(tool.name));

  it("serves each tool or names it as not served yet", () => {
    const names = served.map((tool) => tool.name);
    expect(names.filter((name) => NOT_YET.includes(name))).toEqual([]);
    expect([...names, ...NOT_YET].sort()).toEqual([...everyName].sort());
  });

  it("lists each tool it serves word for word as upstream does", () => {
    for (const tool of served) {
      expect(FIXTURE.fromSource, tool.name).not.toContain(tool.name);
      const golden = FIXTURE.tools.find((one) => one.name === tool.name);
      expect(golden, tool.name).toBeDefined();
      if (golden === undefined) continue;
      expect(toolListing(tool), tool.name).toEqual(asTheAppSaysIt(golden));
    }
  });

  it('says "PC" for upstream\'s "Mac" in the tools it serves, and nowhere else does it differ', () => {
    for (const [name] of PC_FOR_MAC) expect(served.map((tool) => tool.name)).toContain(name);
    for (const tool of served) {
      expect(JSON.stringify(toolListing(tool)), tool.name).not.toMatch(/\bMac\b/u);
    }
  });

  it("serves them in upstream's order", () => {
    const order = FIXTURE.tools.map((tool) => tool.name);
    const names = served.map((tool) => tool.name);
    expect(names).toEqual(order.filter((name) => names.includes(name)));
  });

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

const ANNOTATE = JSON.parse(
  decodeUtf8(fixtureBytes("src/state/agent/fixtures/upstreamAnnotate.json"))
) as { readonly tool: { readonly description: string; readonly [key: string]: Json } };

// `annotate` with its code form, `function` and `address`, as upstream's golden lists it.
// @upstream ByteRipperTests/AgentToolListTests.swift#AgentToolListTests.testTheAppServesTheToolListItsAgentsPlanAgainst
// @upstream-differs the description has the web's words for the Annotations panel and for the pane
// a file opens in, as it had before the code form
describe("annotate against upstream's list", () => {
  const listed = (service: AgentService) => {
    const tool = service.allTools().find((one) => one.name === "annotate");
    if (tool === undefined) throw new Error("no annotate");
    return toolListing(tool) as { readonly description: string; readonly [key: string]: Json };
  };

  it("lists the code form as upstream does", () => {
    const golden = ANNOTATE.tool;
    expect(listed(new AgentService(undefined, undefined, true))).toEqual({
      ...golden,
      description: golden.description
        .replace("the Annotations window", "the Annotations panel")
        .replace("opening the file in a tab", "opening the file in a pane"),
    });
  });

  it("takes no place in code in the browser, which reads no code analyses", () => {
    const browser = listed(new AgentService(undefined, undefined, false));
    expect(
      Object.keys(member(member(browser, "inputSchema"), "properties") as object)
    ).not.toContain("function");
    expect(browser.description).not.toContain("code annotation");
  });
});
