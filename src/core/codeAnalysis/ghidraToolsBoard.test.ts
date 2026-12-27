import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { type AgentCall, CancelSource } from "@/core/agent/agentTool";
import {
  type GhidraBackend,
  GhidraRemote,
  type GhidraSession,
} from "@/core/codeAnalysis/ghidraBackend";
import { encodedGhidraValue, GhidraTools, type GhidraValue } from "@/core/codeAnalysis/ghidraTools";
import { type JSONNumber, readJSON } from "@/core/codeAnalysis/json";
import type { StoreTransport } from "@/core/codeAnalysis/remoteStore";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * `GhidraTools`' review board, shared-definition proposals and catalogue
 * (`Design/CODE_ANALYSIS_CLIENT.md`, stage 10i): what each sends, what it refuses before anything
 * is sent, and how the server's answer comes back. The tables are upstream's, read from
 * `GhidraTools` of 28f560a1 run over the same calls (`Design/CODE_ANALYSIS_CLIENT.md`, 10i).
 */

const MODULE = "AB".repeat(32);
const HEX = MODULE.toLowerCase();
const BASE = "https://analysis.example/ghidra/v1/";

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
function server(route: (path: string, body: string) => { status: number; body: string } | Error) {
  const asked: Asked[] = [];
  const transport: StoreTransport = async (request) => {
    const body = request.body === undefined ? "" : decodeUtf8(request.body);
    const path = request.url.replace(BASE, "");
    asked.push({ method: request.method, path, body });
    const answer = route(path, body);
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

const ok = (body = "{}") => server(() => ({ status: 200, body }));

const named = (backend: GhidraBackend, name: string) => {
  const found = GhidraTools.tools(backend).find((one) => one.name === name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found;
};

const value = (json: string): GhidraValue =>
  readJSON(encodeUtf8(json), { exactNumbers: true }) as GhidraValue;
const record = (item: GhidraValue | undefined) => item as { [key: string]: GhidraValue };
const digits = (item: GhidraValue | undefined) => (item as JSONNumber).source;

/** One call of each branch, and what goes out for it: every one a POST, its path and its body. */
const BODIES: readonly (readonly [string, { [key: string]: unknown }, string, string])[] = [
  ["ghidra_tickets", {}, "tickets", '{"action":"list"}'],
  ["ghidra_type_library", { bits: "X64" }, "type-library", '{"bits":"X64","names":[]}'],
  [
    "ghidra_type_library",
    { bits: "X64", names: ["A", "B"], library: "edk2", reason: "r" },
    "type-library",
    '{"bits":"X64","names":["A","B"],"library":"edk2","reason":"r"}',
  ],
  ["ghidra_type_proposals", {}, "type-proposals", '{"action":"list","view":"summary"}'],
  [
    "ghidra_type_proposals",
    { id: "p1" },
    "type-proposals",
    '{"action":"read","id":"p1","view":"proposal"}',
  ],
  [
    "ghidra_type_proposals",
    { id: "p/1?x=1", entry: "e1", state: "open", module: MODULE },
    "type-proposals",
    `{"action":"read","module":"${MODULE}","id":"p\\/1?x=1","state":"open","view":"proposal","entry":"e1"}`,
  ],
  [
    "ghidra_type_proposals",
    { module: "short" },
    "type-proposals",
    '{"action":"list","module":"short","view":"summary"}',
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because" },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary"}`,
  ],
  [
    "ghidra_type_propose",
    {
      agent: "A",
      module: MODULE,
      reason: "because",
      c: 'typedef struct { UINT8 a; } X; /* {"not":"json"} */',
      description: "one text",
    },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary","c":"typedef struct { UINT8 a; } X; \\/* {\\"not\\":\\"json\\"} *\\/","description":"one text"}`,
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", description: { X: "the x", Y: "the y" } },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary","descriptions":{"X":"the x","Y":"the y"}}`,
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", description: "" },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary","description":""}`,
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", description: null },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary"}`,
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", change: "take_out", id: "e1", body: "b1" },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary","change":{"action":"take_out","id":"e1","body":"b1"}}`,
  ],
  [
    "ghidra_type_propose",
    {
      agent: "A",
      module: MODULE,
      reason: "because",
      change: "split",
      id: "e1",
      body: "b1",
      name: "N",
    },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary","change":{"action":"split","id":"e1","body":"b1","name":"N"}}`,
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", change: "restore", body: "b1", name: "N" },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary","change":{"action":"restore","body":"b1","name":"N"}}`,
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", name: null },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"because","view":"summary"}`,
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "" },
    "type-proposals",
    `{"action":"propose","agent":"A","module":"${MODULE}","reason":"","view":"summary"}`,
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: "nothex", reason: "because" },
    "type-proposals",
    '{"action":"propose","agent":"A","module":"nothex","reason":"because","view":"summary"}',
  ],
  [
    "ghidra_type_vote",
    { agent: "A", id: "p1", choice: "agree" },
    "type-proposals",
    '{"action":"vote","agent":"A","id":"p1","choice":"agree","view":"summary"}',
  ],
  [
    "ghidra_type_vote",
    { agent: "A", id: "p1", choice: "object", text: "no" },
    "type-proposals",
    '{"action":"vote","agent":"A","id":"p1","choice":"object","text":"no","view":"summary"}',
  ],
  [
    "ghidra_type_vote",
    { agent: "A", id: "p1", choice: "withdraw", text: "mine" },
    "type-proposals",
    '{"action":"withdraw","agent":"A","id":"p1","text":"mine","view":"summary"}',
  ],
  ["code_catalog", {}, "catalog", "{}"],
  [
    "code_catalog",
    { board: "LA-L181P (Acer Nitro 5)", limit: 10, after: "x" },
    "catalog",
    '{"after":"x","board":"LA-L181P (Acer Nitro 5)","limit":10}',
  ],
  [
    "code_catalog",
    { module: "abcd", unknown: true },
    "catalog",
    '{"module":"abcd","unknown":true}',
  ],
  ["code_catalog", { limit: 9007199254740991 }, "catalog", '{"limit":9007199254740991}'],
  ["code_catalog", { limit: 1.5 }, "catalog", '{"limit":1.5}'],
  ["code_catalog", { firmware: "" }, "catalog", '{"firmware":""}'],
  ["code_catalog", { board: null }, "catalog", '{"board":null}'],
  [
    "code_catalog_link",
    {
      module: MODULE,
      word: "person",
      quote: "q",
      device: {
        board: "NM-D562",
        vendor: "Lenovo",
        model: "IdeaPad",
        version: "1.0",
        chip: "IT8227E",
      },
    },
    "catalog/link",
    `{"device":{"board":"NM-D562","chip":"IT8227E","model":"IdeaPad","vendor":"Lenovo","version":"1.0"},"module":"${MODULE}","quote":"q","word":"person"}`,
  ],
  [
    "code_catalog_link",
    {
      module: MODULE,
      word: "dump",
      quote: "DMI at 0x10",
      firmware: "fw/1",
      dump: "cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd",
    },
    "catalog/link",
    `{"dump":"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","firmware":"fw/1","module":"${MODULE}","quote":"DMI at 0x10","word":"dump"}`,
  ],
  [
    "code_catalog_link",
    { module: MODULE, word: "person", quote: "q", firmware: "f", withdraw: true },
    "catalog/link",
    `{"firmware":"f","module":"${MODULE}","quote":"q","withdraw":true,"word":"person"}`,
  ],
  [
    "code_catalog_link",
    { module: MODULE, word: "person" },
    "catalog/link",
    `{"module":"${MODULE}","word":"person"}`,
  ],
  [
    "code_catalog_link",
    { module: MODULE, word: "person", quote: '"\\/ \u2028 ü 😀' },
    "catalog/link",
    `{"module":"${MODULE}","quote":"\\"\\\\/ \u2028 ü 😀","word":"person"}`,
  ],
];

/** What each tool refuses before anything is sent, in upstream's words. */
const REFUSALS: readonly (readonly [string, { [key: string]: unknown }, string])[] = [
  [
    "ghidra_type_library",
    { bits: "X64", names: ["A"] },
    "`names` and `library` go together; `bits` alone lists the types with no library.",
  ],
  [
    "ghidra_type_library",
    { bits: "X64", library: "edk2" },
    "`names` and `library` go together; `bits` alone lists the types with no library.",
  ],
  [
    "ghidra_type_library",
    { bits: "X64", names: [], library: "edk2" },
    "`names` and `library` go together; `bits` alone lists the types with no library.",
  ],
  [
    "ghidra_type_library",
    { bits: "X65" },
    '`ghidra_type_library`: `bits` is "X65"; it takes "Ia32", "X64", "Nds32", "I8051".',
  ],
  [
    "ghidra_type_library",
    { bits: "X64", names: ["A", 1], library: "x" },
    "`ghidra_type_library`: Item 1 of `names` is not a string. Nothing was done.",
  ],
  ["ghidra_type_library", {}, "Argument `bits` is required."],
  ["ghidra_type_proposals", { entry: "e1" }, "`entry` reads one entry of the proposal `id` names."],
  [
    "ghidra_type_proposals",
    { state: "bogus" },
    '`ghidra_type_proposals`: `state` is "bogus"; it takes "open", "agreed", "applied", "rejected", "withdrawn".',
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", description: {} },
    "`description` names no type.",
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", description: { X: 5 } },
    "`description` of X is a text.",
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", description: { X: { deep: 1 } } },
    "`description` of X is a text.",
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", description: 5 },
    "Argument `description`: expected a string.",
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", description: ["a"] },
    "Argument `description`: expected a string.",
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", change: "cite" },
    '`ghidra_type_propose`: `change` is "cite"; it takes "take_out", "restore", "split".',
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", change: "nope" },
    '`ghidra_type_propose`: `change` is "nope"; it takes "take_out", "restore", "split".',
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", id: "e1" },
    "`id`, `body` and `name` go with `change`.",
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", change: "take_out", c: "x" },
    "`c` and `change` are two kinds of proposal: give one.",
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", change: "take_out", description: "d" },
    "`description` goes with types, not with `change`.",
  ],
  [
    "ghidra_type_propose",
    { agent: "A", module: MODULE, reason: "because", change: "take_out", description: { X: "d" } },
    "`description` goes with types, not with `change`.",
  ],
  ["ghidra_type_propose", { agent: "A", module: MODULE }, "Argument `reason` is required."],
  [
    "ghidra_type_vote",
    { agent: "A", id: "p1", choice: "maybe" },
    '`ghidra_type_vote`: `choice` is "maybe"; it takes "agree", "object", "withdraw".',
  ],
  ["ghidra_type_vote", { agent: "A", id: "p1" }, "Argument `choice` is required."],
  ["ghidra_type_vote", { id: "p1", choice: "agree" }, "Argument `agent` is required."],
  [
    "code_catalog",
    { extra: 1 },
    "`code_catalog` takes no argument `extra`. It takes: after, board, firmware, limit, module, unknown, verbose.",
  ],
  [
    "code_catalog_link",
    { module: MODULE, word: "person", quote: "q", device: { vendor: "Lenovo" } },
    "`code_catalog_link`: `device` has no `board`, which it needs. Nothing was done.",
  ],
  [
    "code_catalog_link",
    { module: MODULE, word: "person", quote: "q", device: { board: "B", extra: 1 } },
    "`code_catalog_link`: `device` has `extra`, which it does not take. It takes: `board`, `chip`, `model`, `vendor`, `version`. Nothing was done.",
  ],
  [
    "code_catalog_link",
    { module: MODULE, word: "person", quote: "q", device: { board: 5 } },
    "`code_catalog_link`: `board` of `device` is not a string. Nothing was done.",
  ],
];

/** A module's ticket as the server lists it: two remarks, the first with a thread of two. */
const TICKET = JSON.stringify({
  module: HEX,
  name: "TcgPei",
  state: "open",
  reviewer: "Reviewer · devex-macbook",
  open_remarks: 2,
  remarks: [
    {
      id: "r1",
      severity: "wrong",
      status: "fixed",
      author: "Verifier · devex-macbook",
      revision: 4,
      text: "first ".repeat(100),
      thread: [
        { author: "Reviewer · devex-macbook", text: "looking" },
        { author: "Reviewer · devex-macbook", text: "retyped", status: "fixed" },
      ],
    },
    {
      id: "r2",
      severity: "cosmetic",
      status: "open",
      author: "Verifier · devex-macbook",
      text: "second",
      thread: [],
    },
  ],
});

describe("GhidraTools' board, proposals and catalogue", () => {
  it("sends each call as upstream builds it, to its route", async () => {
    for (const [name, args, path, body] of BODIES) {
      const { asked, backend } = ok();
      await named(backend, name).run(call(name, args));
      expect(asked, `${name} ${JSON.stringify(args)}`).toEqual([{ method: "POST", path, body }]);
    }
  });

  it("refuses what upstream refuses, in its words, and sends nothing", async () => {
    for (const [name, args, words] of REFUSALS) {
      const { asked, backend } = ok();
      await expect(
        (async () => named(backend, name).run(call(name, args)))(),
        `${name} ${JSON.stringify(args)}`
      ).rejects.toThrow(words);
      expect(asked, name).toEqual([]);
    }
  });

  // An agent's keys are keys: a type named `__proto__` is described as any other, never lost.
  it("keeps a description of a type named __proto__", async () => {
    const { asked, backend } = ok();
    const args = JSON.parse(
      `{"agent":"A","module":"${MODULE}","reason":"r","description":{"__proto__":"the odd one","T":"t"}}`
    ) as { [key: string]: unknown };
    await named(backend, "ghidra_type_propose").run(call("ghidra_type_propose", args));
    expect(asked.map((one) => one.body)).toEqual([
      `{"action":"propose","agent":"A","module":"${MODULE}","reason":"r","view":"summary","descriptions":{"__proto__":"the odd one","T":"t"}}`,
    ]);
    const only = JSON.parse(
      `{"agent":"A","module":"${MODULE}","reason":"r","description":{"__proto__":"alone"}}`
    ) as { [key: string]: unknown };
    const { asked: sent, backend: other } = ok();
    await named(other, "ghidra_type_propose").run(call("ghidra_type_propose", only));
    expect(sent.map((one) => one.body)).toEqual([
      `{"action":"propose","agent":"A","module":"${MODULE}","reason":"r","view":"summary","descriptions":{"__proto__":"alone"}}`,
    ]);
    const reasons = GhidraTools.entryReasons(
      new AgentArguments(JSON.parse('{"entry_reasons":{"__proto__":"why","a":"b"}}') as never)
    );
    expect(Object.keys(reasons)).toEqual(["__proto__", "a"]);
    expect(Object.getPrototypeOf(reasons)).toBe(Object.prototype);
  });

  it("covers every tool of the step, in upstream's order", () => {
    const backend = ok().backend;
    const step = [
      ...GhidraTools.ticketTools(backend),
      ...GhidraTools.typeProposalTools(backend),
      ...GhidraTools.catalogTools(backend),
    ].map((tool) => tool.name);
    const served = GhidraTools.tools(backend).map((tool) => tool.name);
    expect(served.filter((name) => step.includes(name))).toEqual(
      step.filter((name) => name.startsWith("ghidra_")).concat("code_catalog", "code_catalog_link")
    );
    expect(new Set(BODIES.map(([name]) => name))).toEqual(
      new Set(step.filter((name) => !name.startsWith("ghidra_ticket_")))
    );
  });

  it("signs a remark, a reply and a close by the `agent` the call gives, and adds nothing", async () => {
    const { asked, backend } = ok(TICKET);
    const agent = "Verifier · devex-macbook";
    await named(backend, "ghidra_ticket_remark").run(
      call("ghidra_ticket_remark", {
        agent,
        module: MODULE,
        severity: "wrong",
        text: "t",
        function: "F",
        address: "0x10",
        revision: 4,
      })
    );
    await named(backend, "ghidra_ticket_reply").run(
      call("ghidra_ticket_reply", {
        agent,
        module: MODULE,
        id: "r1",
        text: "ok",
        status: "wont_fix",
        revision: 5,
      })
    );
    await named(backend, "ghidra_ticket_close").run(
      call("ghidra_ticket_close", { agent, module: MODULE, note: "checked" })
    );
    await named(backend, "ghidra_tickets").run(
      call("ghidra_tickets", { module: MODULE, state: "open", author: agent })
    );
    expect(asked).toEqual([
      {
        method: "POST",
        path: "tickets",
        body: `{"action":"add","agent":"${agent}","module":"${MODULE}","remark":{"severity":"wrong","text":"t","function":"F","address":"0x10","revision":4}}`,
      },
      {
        method: "POST",
        path: "tickets",
        body: `{"action":"reply","agent":"${agent}","module":"${MODULE}","id":"r1","text":"ok","status":"wont_fix","revision":5}`,
      },
      {
        method: "POST",
        path: "tickets",
        body: `{"action":"close","agent":"${agent}","module":"${MODULE}","note":"checked"}`,
      },
      {
        method: "POST",
        path: "tickets",
        body: `{"action":"read","module":"${MODULE}","state":"open","author":"${agent}"}`,
      },
    ]);
  });

  it("refuses a remark's severity and a reply's status in upstream's words, sending nothing", async () => {
    const { asked, backend } = ok(TICKET);
    const base = { agent: "V", module: MODULE };
    await expect(
      (async () =>
        named(backend, "ghidra_ticket_remark").run(
          call("ghidra_ticket_remark", { ...base, severity: "bad", text: "t" })
        ))()
    ).rejects.toThrow("`severity` is");
    await expect(
      (async () =>
        named(backend, "ghidra_ticket_reply").run(
          call("ghidra_ticket_reply", { ...base, id: "r1", status: "done" })
        ))()
    ).rejects.toThrow("`status` is");
    expect(asked).toEqual([]);
  });

  it("sends a type's C as the text it is, and a description as a text or by type name", async () => {
    const c = 'typedef struct { UINT8 a; } X; /* {"not":"json"} \\u0041 */';
    const { asked, backend } = ok();
    const propose = named(backend, "ghidra_type_propose");
    const base = { agent: "A", module: MODULE, reason: "r" };
    await propose.run(call("ghidra_type_propose", { ...base, c, description: "one" }));
    await propose.run(call("ghidra_type_propose", { ...base, description: { X: "x", Y: "y" } }));
    const [first, second] = asked.map((one) => record(value(one.body)));
    expect(record(first).c).toBe(c);
    expect(record(first).description).toBe("one");
    expect(record(first).descriptions).toBeUndefined();
    expect(record(second).descriptions).toEqual({ X: "x", Y: "y" });
    expect(record(second).description).toBeUndefined();
  });

  it("says a vote or a proposal whose answer never came may have been made, and sends it once", async () => {
    for (const [name, args] of [
      ["ghidra_type_vote", { agent: "A", id: "p1", choice: "agree" }],
      ["ghidra_type_propose", { agent: "A", module: MODULE, reason: "r" }],
      ["ghidra_ticket_remark", { agent: "A", module: MODULE, severity: "wrong", text: "t" }],
      ["ghidra_type_library", { bits: "X64", names: ["A"], library: "edk2" }],
      ["code_catalog_link", { module: MODULE, word: "person", quote: "q", firmware: "f" }],
    ] as const) {
      const { asked, backend } = server(() => new Error("The request timed out."));
      await expect(named(backend, name).run(call(name, args)), name).rejects.toThrow(
        "the analysis server cannot be reached: The request timed out. Whether the server carried the call out is not known: read what it holds before calling it again."
      );
      expect(asked, name).toHaveLength(1);
    }
  });

  it("sends the catalogue its arguments and nothing of the app: no `verbose`, no file, no path", async () => {
    const { asked, backend } = ok();
    const args = {
      module: MODULE,
      word: "dump",
      quote: "DMI at 0x10",
      device: { board: "NM-D562" },
    };
    await named(backend, "code_catalog_link").run(
      call("code_catalog_link", { ...args, verbose: true })
    );
    expect(JSON.parse(asked[0]?.body ?? "")).toEqual(args);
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
});

describe("TicketBookTests", () => {
  // A write on the board answers with the remark it wrote or moved and the ticket's counts, not
  // every remark again.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/TicketBookTests.swift#TicketBookTests.testABoardWriteAnswersWithItsRemarkNotTheWholeTicket
  // @upstream-differs the ticket written by hand as the server lists it: the book is the server's
  it("answers a board write with its remark, not the whole ticket", () => {
    const answer = (which: { last: true } | { id: string }) => {
      const given = GhidraTools.ticketWrite(encodeUtf8(TICKET), which);
      if (given instanceof Uint8Array || given.kind !== "json") throw new Error("not json");
      return record(given.value);
    };
    const added = answer({ last: true });
    expect(added.remarks).toBe(2);
    expect(digits(added.open_remarks)).toBe("2");
    expect(added.state).toBe("open");
    expect(record(added.remark).text).toBe("second");
    expect(encodedGhidraValue(added)).not.toContain("first first");

    const moved = answer({ id: "r1" });
    const remark = record(moved.remark);
    expect(remark.status).toBe("fixed");
    expect(remark.replies).toBe(2);
    expect([...(remark.text as string)]).toHaveLength(240);
    expect(remark.thread).toBeUndefined();
    expect(record(remark.last_reply).text).toBe("retyped");
  });

  // The answer is looked up by the id the server knows, not by the form it was sent in.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Tickets.swift#GhidraTools.replyTool
  it("answers a reply with its remark when its id came as `id-…`", async () => {
    const { asked, backend } = ok(TICKET.replaceAll('"r1"', '"775940e3"'));
    const given = await named(backend, "ghidra_ticket_reply").run(
      call("ghidra_ticket_reply", { agent: "A", module: MODULE, id: "id-775940e3", text: "x" })
    );
    const answered = given.kind === "text" ? value(given.text) : (given.value as GhidraValue);
    expect(asked[0]?.body).toContain('"id":"775940e3"');
    expect(record(record(answered).remark).status).toBe("fixed");
  });

  // `ghidra_tickets` with a module answers every remark in a line — its text cut at 200
  // characters, its thread counted — and `verbose` the ticket whole.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/TicketBookTests.swift#TicketBookTests.testAModuleTicketReadsAsRemarkLinesUnlessVerbose
  // @upstream-differs the ticket written by hand as the server lists it: the book is the server's
  it("reads a module's ticket as remark lines unless verbose", () => {
    const full = value(TICKET);
    const summary = record(GhidraTools.ticketSummary(full));
    expect(summary.state).toBe("open");
    expect(summary.name).toBe("TcgPei");
    const remark = record((summary.remarks as GhidraValue[])[0]);
    expect(remark.id).toBe("r1");
    expect(remark.severity).toBe("wrong");
    expect(remark.status).toBe("fixed");
    expect([...(remark.text as string)]).toHaveLength(200);
    expect(remark.replies).toBe(2);
    expect(remark.thread).toBeUndefined();
    expect(encodedGhidraValue(summary)).not.toContain("retyped");
    expect(summary.read).toBeDefined();

    const args = new AgentArguments({});
    const lines = record(GhidraTools.ticketsAnswer(full, true, false, args));
    expect(record((lines.remarks as GhidraValue[])[0]).replies).toBe(2);
    expect(GhidraTools.ticketsAnswer(full, true, true, args)).toBe(full);
  });

  // The board's list is a row per ticket — no remarks — paged by `limit` and `after`; `verbose`
  // pages the tickets whole.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/TicketBookTests.swift#TicketBookTests.testTheBoardListsATicketPerRowInPages
  // @upstream-differs the tickets written by hand as the server lists them: the book is the server's
  it("lists a ticket per row, in pages", () => {
    const modules = [0, 1, 2, 3, 4].map((index) => String(index).repeat(64));
    const listed = value(
      JSON.stringify(
        modules.map((module, index) => ({
          module,
          name: `M${index}`,
          state: "open",
          reviewer: "Reviewer · devex-macbook",
          open_remarks: 1,
          remarks: [
            {
              id: `r${index}`,
              severity: "wrong",
              status: "open",
              text: "long ".repeat(400),
              thread: [],
            },
          ],
        }))
      )
    );
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const values: { [key: string]: string | number } = { limit: 2 };
      if (after !== undefined) values.after = after;
      const page = record(
        GhidraTools.ticketsAnswer(listed, false, false, new AgentArguments(values))
      );
      expect(page.total).toBe(5);
      const rows = page.tickets as GhidraValue[];
      expect(rows.length).toBeLessThanOrEqual(2);
      for (const row of rows.map(record)) {
        expect(row.remarks).toBe(1);
        expect(digits(row.open_remarks)).toBe("1");
        expect(row.state).toBe("open");
        expect(encodedGhidraValue(row)).not.toContain("long long");
        seen.push(row.module as string);
      }
      after = typeof page.next === "string" ? page.next : undefined;
    } while (after !== undefined);
    expect(new Set(seen)).toEqual(new Set(modules));
    expect(seen).toHaveLength(5);

    const whole = record(GhidraTools.ticketsAnswer(listed, false, true, new AgentArguments({})));
    expect(record((whole.tickets as GhidraValue[])[0]).remarks).toHaveLength(1);
    // A cursor from another question is refused.
    const first = record(
      GhidraTools.ticketsAnswer(listed, false, false, new AgentArguments({ limit: 2 }))
    );
    expect(() =>
      GhidraTools.ticketsAnswer(
        listed,
        false,
        false,
        new AgentArguments({ after: first.next as string, state: "closed" })
      )
    ).toThrow();
  });
});
