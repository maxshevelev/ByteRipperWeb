import { afterEach, describe, expect, it } from "vitest";
import {
  type AgentAccess,
  accessForWord,
  accessRefusal,
  accessTools,
  offersKit,
} from "@/core/agent/agentAccess";
import { AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import { serviceTools } from "@/core/agent/agentHost";
import { type AgentTool, agentTool, jsonAnswer } from "@/core/agent/agentTool";
import { member } from "@/core/agent/json";
import type { GhidraBackend } from "@/core/codeAnalysis/ghidraBackend";
import { AgentGhidraTools } from "@/core/codeAnalysis/ghidraNodeOpen";
import { AgentService } from "@/state/agent/agentService";
import { codeAnalysisStore } from "@/state/codeAnalysisStore";

/**
 * Which tools an agent is given through the app (upstream's `Design/SERVER_ACCOUNTS.md` §8), over
 * the list the shell's service gives: every tool of the app's pages and the Ghidra tools.
 *
 * @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentAccessTests
 * @upstream-differs over the app's own tools too, where upstream's app has a test of its own
 */

const TOLD = (tools: "none" | "reading" | "review"): AgentAccess => ({ kind: "told", tools });
const EARLIER: AgentAccess = { kind: "earlier" };
const UNKNOWN: AgentAccess = { kind: "unknown" };
const LOCAL: AgentAccess = { kind: "local" };
const BELOW_REVIEW = [TOLD("reading"), TOLD("none"), UNKNOWN, LOCAL];

const REGISTRIES = ["library_registry", "guid_registry", "register_registry"];
const READING = [
  ...REGISTRIES,
  "code_query",
  "code_modules",
  "code_catalog",
  "ghidra_report_issue",
  "ghidra_issues",
  "ghidra_issue_confirm",
];

const NO_BACKEND = new Proxy({} as GhidraBackend, {
  get: () => {
    throw new Error("no call is made");
  },
});
const service = new AgentService(undefined, undefined, true);
const all = serviceTools(
  service.allTools(),
  AgentGhidraTools.tools(NO_BACKEND, {
    image: () => {
      throw new Error("no call is made");
    },
  }),
  async () => jsonAnswer({ reached: true })
);
const known = new Set(all.map((tool) => tool.name));
/** The tools of the code: the rest are the app's own, listed always. */
const ofCode = [...known].filter((name) => /^(ghidra_|code_|description_)|_registry$/u.test(name));

const codeNames = (access: AgentAccess) =>
  accessTools(access, all)
    .map((tool) => tool.name)
    .filter((name) => ofCode.includes(name))
    .sort();

describe("what an agent is given", () => {
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentAccessTests.testEachLevelListsItsTools
  it("lists each level's tools, and the app's own always", () => {
    expect(ofCode.length).toBeGreaterThan(60);
    expect(accessTools(TOLD("review"), all)).toEqual(all);
    expect(accessTools(EARLIER, all)).toEqual(all);
    expect(codeNames(TOLD("reading"))).toEqual([...READING].sort());
    expect(codeNames(TOLD("none"))).toEqual([...REGISTRIES, "code_modules", "code_catalog"].sort());
    expect(codeNames(UNKNOWN)).toEqual([...REGISTRIES, "code_modules"].sort());
    expect(codeNames(LOCAL)).toEqual([...REGISTRIES, "code_modules", "code_query"].sort());
    const own = all.map((tool) => tool.name).filter((name) => !ofCode.includes(name));
    for (const access of BELOW_REVIEW) {
      const names = accessTools(access, all).map((tool) => tool.name);
      expect(names.filter((name) => !ofCode.includes(name))).toEqual(own);
    }
    expect(accessForWord("review")).toEqual(TOLD("review"));
    expect(accessForWord("a later word")).toEqual(TOLD("none"));
    expect(accessForWord(undefined)).toEqual(EARLIER);
    expect(
      [EARLIER, TOLD("review"), TOLD("reading"), TOLD("none"), UNKNOWN, LOCAL].map(offersKit)
    ).toEqual([true, true, false, false, false, false]);
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentAccessTests.testANewToolOfTheCodeIsLeftOutUntilItIsNamed
  it("leaves out a new tool of the code until it is named", () => {
    const made = ["ghidra_new", "code_new", "description_new", "new_registry", "open_code"].map(
      (name) =>
        agentTool({
          name,
          description: "New.",
          inputSchema: AgentSchema.object({}),
          run: async () => jsonAnswer({}),
        })
    );
    for (const access of BELOW_REVIEW) {
      expect(accessTools(access, made).map((tool) => tool.name)).toEqual(["open_code"]);
    }
    expect(accessTools(TOLD("review"), made)).toHaveLength(5);
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentAccessTests.testNoListedToolNamesOneLeftOut
  it("names no tool left out in the text of one listed, nor in the instructions", () => {
    const words = (text: string) => new Set(text.split(/[^\p{L}_]+/u));
    for (const access of BELOW_REVIEW) {
      const listed = accessTools(access, all);
      const names = new Set(listed.map((tool) => tool.name));
      const gone = [...known].filter((name) => !names.has(name));
      expect(gone.length).toBeGreaterThan(0);
      const texts: [string, string][] = listed.map((tool) => [
        tool.name,
        `${tool.description} ${JSON.stringify(tool.inputSchema)}`,
      ]);
      texts.push(["instructions", service.catalogueOffer().instructions]);
      for (const [name, text] of texts) {
        const said = words(text);
        expect(
          [...gone, "ghidra_"].filter((one) => said.has(one)),
          `${JSON.stringify(access)}: ${name}`
        ).toEqual([]);
      }
    }
  });

  // Without the right to read code the registry gives an entry's header: neither listed nor taken
  // is what gives the rest.
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentAccessTests.testTheRegistryWithoutCodeHasTheSmallerSchema
  it("gives the registry the smaller schema without the right to code", async () => {
    const registry = (access: AgentAccess): AgentTool => {
      const tool = accessTools(access, all).find((one) => one.name === "library_registry");
      if (tool === undefined) throw new Error("no registry");
      return tool;
    };
    const ask = (tool: AgentTool, args: { [key: string]: string }) =>
      tool.run({
        tool: tool.name,
        arguments: new AgentArguments(args, 1 << 20),
        progress: () => undefined,
        signal: { aborted: false },
      });
    const whole = registry(TOLD("reading"));
    expect(member(member(whole.inputSchema, "properties"), "part")).toBeDefined();
    expect(await ask(whole, { id: "x", part: "c" })).toEqual(jsonAnswer({ reached: true }));
    for (const access of [TOLD("none"), UNKNOWN]) {
      const tool = registry(access);
      for (const left of ["part", "verbose", "body"]) {
        expect(member(member(tool.inputSchema, "properties"), left)).toBeUndefined();
        expect(tool.description).not.toContain(`\`${left}`);
        await expect(ask(tool, { id: "x", [left]: "c" })).rejects.toThrow(
          `takes no argument \`${left}\``
        );
      }
    }
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentAccessTests.testAToolLeftOutIsRefusedWithTheLevelsWords
  it("refuses a tool left out in the level's words", () => {
    expect(accessRefusal(TOLD("reading"), "ghidra_publish", known)).toContain("`analyse`");
    expect(accessRefusal(TOLD("none"), "code_query", known)).toContain("`read`");
    expect(accessRefusal(UNKNOWN, "code_catalog", known)).toContain("not been reached yet");
    expect(accessRefusal(LOCAL, "code_catalog", known)).toContain("no analysis server is named");
    expect(accessRefusal(TOLD("reading"), "code_query", known)).toBeUndefined();
    expect(accessRefusal(TOLD("none"), "nonsense", known)).toBeUndefined();
    expect(accessRefusal(TOLD("none"), "documents", known)).toBeUndefined();
    expect(accessRefusal(EARLIER, "ghidra_publish", known)).toBeUndefined();
  });
});

// The Agent tab's Tools page lists what an agent is given, and a survey runs nothing else.
describe("the page's list", () => {
  const before = codeAnalysisStore.getSnapshot();
  afterEach(() => codeAnalysisStore.update(() => before));
  const names = () => service.listed().map((entry) => entry.tool.name);
  const says = (agentAccess: AgentAccess | undefined) =>
    codeAnalysisStore.update((now) => ({
      ...now,
      available: true,
      status:
        agentAccess === undefined
          ? undefined
          : {
              state: { kind: "connected", store: "s" },
              doubtful: false,
              serverHasNoHeartbeat: false,
              hasMirror: true,
              agentAccess,
            },
    }));

  it("follows the account's level, and is short until it is known", () => {
    expect(names()).toContain("code_query");
    says(undefined);
    expect(names()).not.toContain("code_query");
    expect(names()).toContain("code_modules");
    expect(service.dumpTools.toolNamed("code_query")).toBeUndefined();
    says(TOLD("reading"));
    expect(names()).toContain("code_query");
    expect(service.dumpTools.toolNamed("code_query")).toBeDefined();
    // What the page describes to the service stays whole: the service lists by the level itself.
    says(TOLD("none"));
    expect(service.catalogueOffer().tools.map((tool) => tool.name)).toContain("code_query");
  });
});
