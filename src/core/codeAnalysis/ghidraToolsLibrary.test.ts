import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { type AgentAnswer, type AgentCall, CancelSource } from "@/core/agent/agentTool";
import {
  type GhidraBackend,
  GhidraRemote,
  type GhidraSession,
} from "@/core/codeAnalysis/ghidraBackend";
import { GhidraTools, type GhidraValue } from "@/core/codeAnalysis/ghidraTools";
import { type JSONNumber, readJSON } from "@/core/codeAnalysis/json";
import type { StoreTransport } from "@/core/codeAnalysis/remoteStore";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * `GhidraTools`' library, issue and GUID tools (`Design/CODE_ANALYSIS_CLIENT.md`, stage 10i): what
 * each sends, what it refuses before anything is sent, and how the server's answer comes back.
 * The tables are upstream's, read from `GhidraTools` of 28f560a1 run over the same calls
 * (`Design/CODE_ANALYSIS_CLIENT.md`, 10i).
 */

const MODULE = "AB".repeat(32);
const HEX = MODULE.toLowerCase();
const BASE = "https://analysis.example/ghidra/v1/";
const GUID = "9C98130A-8921-45EB-86F3-16041C6BB7AD";

const call = (name: string, values: { [key: string]: unknown } = {}): AgentCall => ({
  tool: name,
  arguments: new AgentArguments(values as never),
  progress: () => undefined,
  signal: new CancelSource().signal,
});

interface Asked {
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

/** The tools over a server whose answers `route` gives, every request kept. */
function server(
  route: (method: string, path: string, body: string) => { status: number; body: string } | Error
) {
  const asked: Asked[] = [];
  const transport: StoreTransport = async (request) => {
    const body = request.body === undefined ? "" : decodeUtf8(request.body);
    const path = request.url.replace(BASE, "");
    asked.push({ method: request.method, path, body });
    const answer = route(request.method, path, body);
    if (answer instanceof Error) throw answer;
    return {
      status: answer.status,
      bytes: async () => encodeUtf8(answer.body),
      chunks: async function* () {},
      redirect: undefined,
    };
  };
  return { asked, backend: new GhidraRemote("https://analysis.example", "secret", transport) };
}

const named = (backend: GhidraBackend, name: string) => {
  const found = GhidraTools.tools(backend).find((one) => one.name === name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found;
};

const text = async (answer: Promise<AgentAnswer>): Promise<string> => {
  const given = await answer;
  if (given.kind !== "text") throw new Error("not text");
  return given.text;
};

const value = (json: string): GhidraValue =>
  readJSON(encodeUtf8(json), { exactNumbers: true }) as GhidraValue;

/** One call of each branch of each tool, and what goes out for it: method, path and body. */
const BODIES: readonly (readonly [string, { [key: string]: unknown }, string, string, string])[] = [
  [
    "ghidra_report_issue",
    { tool: "ghidra_equate", expected: "the name" },
    "POST",
    "issues",
    '{"tool":"ghidra_equate","expected":"the name"}',
  ],
  [
    "ghidra_report_issue",
    {
      tool: "ghidra_equate",
      expected: "x",
      arguments: '{"a":1}',
      answer: "no",
      module: "a4cc4a55",
      note: "n",
    },
    "POST",
    "issues",
    '{"tool":"ghidra_equate","arguments":"{\\"a\\":1}","answer":"no","expected":"x","module":"a4cc4a55","note":"n"}',
  ],
  [
    "ghidra_report_issue",
    { tool: "t", expected: "e", module: null },
    "POST",
    "issues",
    '{"tool":"t","expected":"e"}',
  ],
  ["ghidra_issues", {}, "GET", "issues/mine?limit=50", ""],
  ["ghidra_issues", { limit: 0 }, "GET", "issues/mine?limit=1", ""],
  ["ghidra_issues", { limit: 1000 }, "GET", "issues/mine?limit=200", ""],
  ["ghidra_issues", { limit: -5 }, "GET", "issues/mine?limit=1", ""],
  ["ghidra_issues", { limit: null }, "GET", "issues/mine?limit=50", ""],
  [
    "ghidra_issues",
    {
      status: ["new", "awaiting_confirmation"],
      id: "id-775940E3",
      after: "b",
      limit: 7,
      brief: true,
    },
    "GET",
    "issues/mine?after=b&brief=1&id=775940e3&limit=7&status=new%2Cawaiting_confirmation",
    "",
  ],
  [
    "ghidra_issue_confirm",
    { id: "abc", works: true },
    "POST",
    "issues/abc/confirm",
    '{"works":true}',
  ],
  [
    "ghidra_issue_confirm",
    { id: "abc", works: false, note: "still" },
    "POST",
    "issues/abc/confirm",
    '{"works":false,"note":"still"}',
  ],
  [
    "ghidra_issue_confirm",
    { id: "abc", works: "false" },
    "POST",
    "issues/abc/confirm",
    '{"works":false}',
  ],
  ["ghidra_library", { module: MODULE }, "POST", `modules/${HEX}/library`, '{"action":"status"}'],
  [
    "ghidra_library",
    { module: MODULE, id: "e1" },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"entry","id":"e1"}',
  ],
  [
    "ghidra_library",
    { module: MODULE, id: null },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"status"}',
  ],
  [
    "ghidra_library_cite",
    { module: MODULE, file: "MdePkg/x.c", line: 12 },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"cite","change":{"action":"cite","file":"MdePkg\\/x.c","line":12},"dryRun":false}',
  ],
  [
    "ghidra_library_cite",
    {
      module: MODULE,
      file: "f",
      line: 12,
      id: "e",
      body: "b",
      note: "n",
      remove: true,
      dry_run: true,
    },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"cite","change":{"action":"cite","id":"e","body":"b","reason":"n","file":"f","line":12,"remove":true},"dryRun":true}',
  ],
  [
    "ghidra_library_cite",
    { module: MODULE, file: "f", line: 12, remove: false, dry_run: false },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"cite","change":{"action":"cite","file":"f","line":12},"dryRun":false}',
  ],
  [
    "ghidra_library_cite",
    { module: MODULE, file: "f", line: -1 },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"cite","change":{"action":"cite","file":"f","line":-1},"dryRun":false}',
  ],
  [
    "ghidra_library_apply",
    { module: MODULE, address: "0x10", id: "e", reason: "r", dry_run: true, take_text: true },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"apply","address":"0x10","id":"e","reason":"r","takeText":true,"dryRun":true}',
  ],
  [
    "ghidra_library_apply",
    { module: MODULE, decline: true, address: "0x10", reason: "no" },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"decline","address":"0x10","reason":"no","takeText":false,"dryRun":false}',
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"candidate","candidates":[],"remove":[]}',
  ],
  [
    "ghidra_library_candidate",
    {
      module: MODULE,
      functions: [
        { address: "0x1", kind: "edk2" },
        { address: "0x2", kind: "amd", assert_routine: true },
      ],
      remove: ["0x3"],
    },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"candidate","candidates":[{"address":"0x1","kind":"edk2"},{"address":"0x2","kind":"amd","assert_routine":true}],"remove":["0x3"]}',
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, functions: [] },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"candidate","candidates":[],"remove":[]}',
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, remove: [] },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"candidate","candidates":[],"remove":[]}',
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, functions: null, remove: null },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"candidate","candidates":[],"remove":[]}',
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, functions: "x" },
    "POST",
    `modules/${HEX}/library`,
    '{"action":"candidate","candidates":[],"remove":[]}',
  ],
  [
    "ghidra_guid_add",
    { guid: GUID, name: "gX", kind: "ppi", module: MODULE, address: "0x10" },
    "POST",
    "guids",
    `{"guid":"${GUID}","name":"gX","kind":"ppi","module":"${HEX}","address":"0x10"}`,
  ],
  [
    "ghidra_guid_add",
    {
      guid: GUID,
      name: "gX",
      kind: "protocol",
      module: MODULE,
      address: "0x10",
      note: "n",
      dry_run: true,
    },
    "POST",
    "guids",
    `{"guid":"${GUID}","name":"gX","kind":"protocol","module":"${HEX}","address":"0x10","note":"n","dry_run":true}`,
  ],
  [
    "ghidra_guid_add",
    { guid: GUID, name: "gX", kind: "guid", module: MODULE, address: "0x10", dry_run: false },
    "POST",
    "guids",
    `{"guid":"${GUID}","name":"gX","kind":"guid","module":"${HEX}","address":"0x10"}`,
  ],
  [
    "ghidra_guid_add",
    {
      guid: GUID,
      name: "gX",
      kind: "ppi",
      module: "ABABABABABABABABABABABABABABABABABABABABABABABABABABABABABABABAB",
      address: "0x10",
    },
    "POST",
    "guids",
    `{"guid":"${GUID}","name":"gX","kind":"ppi","module":"${HEX}","address":"0x10"}`,
  ],
];

/** What each tool refuses before anything is sent, in upstream's words. */
const REFUSALS: readonly (readonly [string, { [key: string]: unknown }, string])[] = [
  ["ghidra_report_issue", { tool: "ghidra_equate" }, "Argument `expected` is required."],
  [
    "ghidra_report_issue",
    { tool: "t", expected: "e", extra: 1 },
    "`ghidra_report_issue` takes no argument `extra`. It takes: answer, arguments, expected, module, note, tool, verbose.",
  ],
  ["ghidra_report_issue", { tool: 5, expected: "e" }, "Argument `tool`: expected a string."],
  ["ghidra_issues", { limit: "7" }, "Argument `limit`: expected an integer."],
  [
    "ghidra_issues",
    { status: ["done"] },
    "`status` is one of new, investigating, waiting_for_data, fixing, testing, awaiting_go, awaiting_window, deployed, awaiting_confirmation, resolved, no_change: done",
  ],
  ["ghidra_issues", { limit: 3.5 }, "Argument `limit`: expected an integer."],
  [
    "ghidra_issue_confirm",
    { id: "abc" },
    "say `works`: true when what failed now works, false when it does not",
  ],
  [
    "ghidra_issue_confirm",
    { id: "abc", works: null },
    "say `works`: true when what failed now works, false when it does not",
  ],
  ["ghidra_issue_confirm", { works: true }, "Argument `id` is required."],
  [
    "ghidra_library",
    { module: "zz" },
    "`module` is the SHA-256 of the module's bytes: 64 hex digits.",
  ],
  ["ghidra_library", {}, "Argument `module` is required."],
  [
    "ghidra_library_cite",
    { module: MODULE, file: "f", line: "0x10" },
    "Argument `line`: expected an integer.",
  ],
  ["ghidra_library_cite", { module: MODULE, file: "f" }, "Argument `line` is required."],
  [
    "ghidra_library_cite",
    { module: MODULE, file: "f", line: 1.5 },
    "Argument `line`: expected an integer.",
  ],
  [
    "ghidra_library_apply",
    { module: MODULE, take_text: true },
    "`take_text` names the function by `address`.",
  ],
  [
    "ghidra_library_apply",
    { module: MODULE, decline: true },
    "`decline` names the function by `address`.",
  ],
  [
    "ghidra_library_apply",
    { module: MODULE, decline: true, take_text: true },
    "`decline` names the function by `address`.",
  ],
  [
    "ghidra_library_apply",
    { module: MODULE, id: "e" },
    "`id` and `reason` are for one function: name it by `address`. Without `address` every match in `to_apply` is linked.",
  ],
  [
    "ghidra_library_apply",
    { module: MODULE, reason: "r" },
    "`id` and `reason` are for one function: name it by `address`. Without `address` every match in `to_apply` is linked.",
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, functions: [{ address: "0x1" }] },
    "`ghidra_library_candidate`: Item 0 of `functions` has no `kind`, which it needs. Nothing was done.",
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, functions: [{ address: "0x1", kind: "edk2", x: 1 }] },
    "`ghidra_library_candidate`: Item 0 of `functions` has `x`, which it does not take. It takes: `address`, `assert_routine`, `kind`. Nothing was done.",
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, functions: [{ address: "0x1", kind: "edk2", assert_routine: "true" }] },
    "`ghidra_library_candidate`: `assert_routine` of Item 0 of `functions` is not a boolean. Nothing was done.",
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, functions: ["0x1"] },
    "`ghidra_library_candidate`: Item 0 of `functions` is not a object. Nothing was done.",
  ],
  [
    "ghidra_library_candidate",
    { module: MODULE, remove: ["0x1", 5] },
    "`ghidra_library_candidate`: Item 1 of `remove` is not a string. Nothing was done.",
  ],
  [
    "ghidra_guid_add",
    { guid: GUID, name: "gX", kind: "thing", module: MODULE, address: "0x10" },
    '`ghidra_guid_add`: `kind` is "thing"; it takes "ppi", "protocol", "hob", "variable", "event", "table", "guid".',
  ],
  [
    "ghidra_guid_add",
    { guid: GUID, name: "gX", kind: "ppi", module: "nope", address: "0x10" },
    "`module` is the SHA-256 of the module's bytes: 64 hex digits.",
  ],
  [
    "ghidra_guid_add",
    { guid: GUID, name: "gX", kind: "ppi", module: MODULE },
    "Argument `address` is required.",
  ],
];

describe("GhidraTools' library, issues and GUIDs", () => {
  it("sends each call as upstream builds it, to its route", async () => {
    for (const [name, args, method, path, body] of BODIES) {
      const { asked, backend } = server(() => ({ status: 200, body: "{}" }));
      await named(backend, name).run(call(name, args));
      expect(asked, `${name} ${JSON.stringify(args)}`).toEqual([{ method, path, body }]);
    }
  });

  it("refuses what upstream refuses, in its words, and sends nothing", async () => {
    for (const [name, args, words] of REFUSALS) {
      const { asked, backend } = server(() => ({ status: 200, body: "{}" }));
      await expect(
        (async () => named(backend, name).run(call(name, args)))(),
        `${name} ${JSON.stringify(args)}`
      ).rejects.toThrow(words);
      expect(asked, name).toEqual([]);
    }
  });

  it("covers every tool of the step", () => {
    const tools = GhidraTools.tools(server(() => new Error("none")).backend).map(
      (tool) => tool.name
    );
    const step = [
      ...GhidraTools.libraryTools(server(() => new Error("none")).backend).map((tool) => tool.name),
      "ghidra_report_issue",
      "ghidra_issues",
      "ghidra_issue_confirm",
      "ghidra_guid_add",
    ];
    expect(step.filter((name) => tools.includes(name))).toEqual(step);
    expect(new Set(BODIES.map(([name]) => name))).toEqual(new Set(step));
  });

  it("makes every request of a call through one session of the backend", async () => {
    let sessions = 0;
    const through: string[] = [];
    const session = new Proxy({} as GhidraSession, {
      get: (_target, key) => {
        if (key === "end") return () => undefined;
        if (key === "then") return undefined;
        return async () => {
          through.push(String(key));
          return encodeUtf8("{}");
        };
      },
    });
    const backend = new Proxy({} as GhidraBackend, {
      get: (_target, key) => {
        if (key === "session") {
          return () => {
            sessions += 1;
            return session;
          };
        }
        if (key === "then") return undefined;
        throw new Error(`${String(key)} asked outside a session`);
      },
    });
    for (const [name, args] of BODIES) await named(backend, name).run(call(name, args));
    expect(sessions).toBe(BODIES.length);
    expect(through).toHaveLength(BODIES.length);
  });

  it("says a shared write whose answer never came may have been carried out, and sends it once", async () => {
    for (const [name, args] of [
      ["ghidra_guid_add", { guid: GUID, name: "gX", kind: "ppi", module: MODULE, address: "0x10" }],
      [
        "ghidra_library_candidate",
        { module: MODULE, functions: [{ address: "0x1", kind: "edk2" }] },
      ],
      ["ghidra_library_cite", { module: MODULE, file: "f", line: 1 }],
      ["ghidra_report_issue", { tool: "t", expected: "e" }],
    ] as const) {
      const { asked, backend } = server(() => new Error("The request timed out."));
      await expect(named(backend, name).run(call(name, args)), name).rejects.toThrow(
        "the analysis server cannot be reached: The request timed out. Whether the server carried the call out is not known: read what it holds before calling it again."
      );
      expect(asked, name).toHaveLength(1);
    }
  });

  it("passes a GUID's conflict and the server's refusal on as the server gives them", async () => {
    const conflict = '{"offered":"gAmdPspFtpmPpiGuid","outcome":"conflict"}';
    const { backend } = server(() => ({ status: 200, body: conflict }));
    const args = {
      guid: GUID,
      name: "gAmdPspFtpmPpiGuid",
      kind: "ppi",
      module: MODULE,
      address: "0x10",
    };
    expect(await text(named(backend, "ghidra_guid_add").run(call("ghidra_guid_add", args)))).toBe(
      conflict
    );
    const refusing = server(() => ({
      status: 400,
      body: '{"error":"`address` is where the code shows what the GUID is","code":"refused"}',
    }));
    await expect(
      named(refusing.backend, "ghidra_guid_add").run(
        call("ghidra_guid_add", { ...args, address: " " })
      )
    ).rejects.toThrow("`refused`: `address` is where the code shows what the GUID is");
  });

  it("answers an apply compact, and whole with `full`", async () => {
    const plan =
      '{"applied":[{"address":"0x1"},{"address":"0x2","own_text":true}],"entries":3,"results":[{"address":"0x4","ok":true}],"to_apply":[]}';
    const { backend } = server(() => ({ status: 200, body: plan }));
    const apply = named(backend, "ghidra_library_apply");
    expect(
      await text(apply.run(call("ghidra_library_apply", { module: MODULE, verbose: true })))
    ).toBe(
      '{"already_applied":2,"entries":3,"linked_over_text":[{"address":"0x2","own_text":true}],"results":[{"address":"0x4","ok":true}],"to_apply":[]}'
    );
    expect(
      await text(
        apply.run(call("ghidra_library_apply", { module: MODULE, full: true, verbose: true }))
      )
    ).toBe(plan);
  });
});

describe("GhidraHostLibraryPlanTests", () => {
  // An apply answers what it did: the functions already carrying their entry are a count named as
  // such, apart from the one `results` item an apply at one address made, and the rest of the plan
  // is kept.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraHostTests.swift#GhidraHostLibraryPlanTests.testAnApplyAnswerCountsWhatWasAlreadyApplied
  it("counts what was already applied in an apply's answer", () => {
    const answer = GhidraTools.compactPlan({
      kind: "json",
      value: value(
        '{"entries":69,"hashed":88,"applied":[{"address":"0x1"},{"address":"0x2"},{"address":"0x3"}],"to_apply":[{"address":"0x4"}],"results":[{"address":"0x4","ok":true}]}'
      ),
    });
    if (answer.kind !== "json") throw new Error("not json");
    const compact = answer.value as { [key: string]: GhidraValue };
    expect(compact.applied).toBeUndefined();
    expect(compact.applied_count).toBeUndefined();
    expect(compact.already_applied).toBe(3);
    expect(compact.to_apply).toHaveLength(1);
    expect(compact.results).toHaveLength(1);
    expect((compact.entries as JSONNumber).source).toBe("69");
  });
});

describe("IssueBookTests", () => {
  // The tool reports through its backend, the reporter being whoever the server knows the token
  // as.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/IssueBookTests.swift#IssueBookTests.testTheToolReportsThroughItsBackendAndSaysWhenThereIsNoServer
  // @upstream-differs the client's half: the report goes to the server as the call gives it, and
  // its answer comes back; the book and its reporter are the server's, and the words with no
  // server come with the app's own backend (10j)
  it("reports through its backend", async () => {
    const { asked, backend } = server(() => ({
      status: 200,
      body: '{"id":"r1","reporter":"local MCP","tool":"ghidra_equate"}',
    }));
    const answer = await text(
      named(backend, "ghidra_report_issue").run(
        call("ghidra_report_issue", {
          tool: "ghidra_equate",
          expected: "the name in the C",
          module: "a4cc4a55",
        })
      )
    );
    expect(answer).toContain('"reporter":"local MCP"');
    expect(asked).toEqual([
      {
        method: "POST",
        path: "issues",
        body: '{"tool":"ghidra_equate","expected":"the name in the C","module":"a4cc4a55"}',
      },
    ]);
  });

  // The reporter confirms through the tool, as the host's own holder.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/IssueBookTests.swift#IssueBookTests.testTheConfirmToolConfirmsAsItsHolder
  // @upstream-differs the client's half: the server's book, its holder and the report's status
  // are the server's
  it("confirms through the tool, and refuses without `works`", async () => {
    const { asked, backend } = server(() => ({ status: 200, body: '{"status":"resolved"}' }));
    const tool = named(backend, "ghidra_issue_confirm");
    await expect(
      (async () => tool.run(call("ghidra_issue_confirm", { id: "r1" })))()
    ).rejects.toThrow("works");
    expect(asked).toEqual([]);
    expect(await text(tool.run(call("ghidra_issue_confirm", { id: "r1", works: true })))).toBe(
      '{"status":"resolved"}'
    );
    expect(asked).toEqual([{ method: "POST", path: "issues/r1/confirm", body: '{"works":true}' }]);
  });
});

describe("GhidraHostGuidTests", () => {
  // A review's name for a GUID reaches the registry, a dry run as one, a conflict as an answer.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraHostGuidTests.swift#GhidraHostGuidTests.testAReviewsNameReachesTheRegistryAsTheHostsHolder
  // @upstream-differs the client's half: the module the server knows, the registry, its holder and
  // the name's form are the server's; here each call reaches it as the tool builds it, once, and
  // its answer or refusal comes back as given
  it("offers a review's name to the registry, a dry run as one", async () => {
    const answers = [
      { status: 404, body: '{"error":"module is not one this server knows","code":"project"}' },
      { status: 200, body: '{"dry_run":true,"outcome":"added"}' },
      { status: 200, body: '{"outcome":"added"}' },
    ];
    const { asked, backend } = server(() => answers.shift() ?? { status: 500, body: "{}" });
    const tool = named(backend, "ghidra_guid_add");
    const args = {
      guid: GUID,
      name: "gAmdFactoryResetPpiGuid",
      kind: "ppi",
      module: MODULE,
      address: "0x9A0F1C0",
    };
    await expect(tool.run(call("ghidra_guid_add", args))).rejects.toThrow(
      "not one this server knows"
    );
    expect(await text(tool.run(call("ghidra_guid_add", { ...args, dry_run: true })))).toContain(
      '"outcome":"added"'
    );
    expect(await text(tool.run(call("ghidra_guid_add", args)))).toBe('{"outcome":"added"}');
    const sent = `{"guid":"${GUID}","name":"gAmdFactoryResetPpiGuid","kind":"ppi","module":"${HEX}","address":"0x9A0F1C0"`;
    expect(asked.map((one) => one.body)).toEqual([
      `${sent}}`,
      `${sent},"dry_run":true}`,
      `${sent}}`,
    ]);
  });
});
