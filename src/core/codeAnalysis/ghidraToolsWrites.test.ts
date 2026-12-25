import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { type AgentAnswer, type AgentCall, CancelSource } from "@/core/agent/agentTool";
import {
  CurrentGhidraBackend,
  type GhidraBackend,
  GhidraRemote,
  type GhidraSession,
} from "@/core/codeAnalysis/ghidraBackend";
import { GhidraTools } from "@/core/codeAnalysis/ghidraTools";
import type { StoreRequest, StoreResponse, StoreTransport } from "@/core/codeAnalysis/remoteStore";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * `GhidraTools.writeTools` (`Design/CODE_ANALYSIS_CLIENT.md`, stage 10h): what each write sends,
 * what it refuses before anything is sent, and how the server's answer comes back.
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
  const backend = new GhidraRemote("https://analysis.example", "secret", transport);
  return { asked, backend };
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

/**
 * One call of each write, and what goes out for it: the path and the body, exactly as this
 * client writes it (members by their names' UTF-16 order, as `encodedGhidraValue` writes them).
 */
const BODIES: readonly (readonly [string, { [key: string]: unknown }, string, string])[] = [
  [
    "ghidra_rename",
    {
      address: "0x9A05373",
      name: 'Read"Q"\nСтрока\u2028',
      reason: "why \\ not",
      group: "Flash",
    },
    "write/rename/function",
    '{"address":"0x9A05373","by":"agent","group":"Flash","name":"Read\\"Q\\"\\nСтрока\u2028","reason":"why \\\\ not"}',
  ],
  [
    "ghidra_rename",
    { address: "0x10", stub: "stub" },
    "write/rename/function",
    '{"address":"0x10","by":"agent","stub":"stub"}',
  ],
  [
    "ghidra_label",
    { address: "0x9A05373", name: "", reason: "gone" },
    "write/rename/label",
    '{"address":"0x9A05373","by":"agent","name":"","reason":"gone"}',
  ],
  [
    "ghidra_function_create",
    { address: "0x10" },
    "write/create/function",
    '{"address":"0x10","by":"agent"}',
  ],
  ["ghidra_function_delete", { address: "0x10" }, "write/delete/function", '{"address":"0x10"}'],
  [
    "ghidra_flow_override",
    { address: "0x9A16DC1", override: "call_return" },
    "write/set/flow",
    '{"address":"0x9A16DC1","override":"call_return"}',
  ],
  [
    "ghidra_function_locals_reset",
    { address: "0x10", names: ["iVar1", "Счётчик"] },
    "write/clear/locals",
    '{"address":"0x10","names":["iVar1","Счётчик"]}',
  ],
  [
    "ghidra_function_merge",
    { into: "0x10", from: "0x40" },
    "write/merge/functions",
    '{"from":"0x40","into":"0x10"}',
  ],
  [
    "ghidra_rename_variable",
    {
      function: "0x9A19159",
      storage: "Stack[-0x18]:4",
      name: "Index",
      type: "UINT32",
      ordinal: 0,
      shared: true,
    },
    "write/rename/variable",
    '{"function":"0x9A19159","name":"Index","ordinal":0,"shared":true,"storage":"Stack[-0x18]:4","type":"UINT32"}',
  ],
  [
    "ghidra_rename_variable",
    {
      function: "0x9A19159",
      items: [
        { storage: "EAX:4", first_use: "0x9A1915F", name: "PcdPpi" },
        { ordinal: 1, type: "EFI_PEI_SERVICES **" },
      ],
    },
    "write/rename/variables",
    '{"items":[{"first_use":"0x9A1915F","function":"0x9A19159","name":"PcdPpi","storage":"EAX:4"},{"function":"0x9A19159","ordinal":1,"type":"EFI_PEI_SERVICES **"}]}',
  ],
  [
    "ghidra_signature",
    {
      address: "0x10",
      signature: "EFI_STATUS EFIAPI Foo (IN CONST EFI_PEI_SERVICES **PeiServices)",
      storage: ["ECX:4"],
      return_storage: "EAX:4",
      reason: "reads ECX",
      unaffected: [],
      no_return: false,
    },
    "write/set/signature",
    '{"address":"0x10","by":"agent","no_return":false,"reason":"reads ECX","return_storage":"EAX:4","signature":"EFI_STATUS EFIAPI Foo (IN CONST EFI_PEI_SERVICES **PeiServices)","storage":["ECX:4"],"unaffected":[]}',
  ],
  [
    "ghidra_comment",
    { address: "0x10", text: 'Шаг 1:\n\t«ё» "q"\u2028end', kind: "plate" },
    "write/set/comment",
    '{"address":"0x10","kind":"plate","text":"Шаг 1:\\n\\t«ё» \\"q\\"\u2028end"}',
  ],
  [
    "ghidra_comment",
    {
      items: [
        { address: "0x10", text: "first" },
        { address: "0x20", text: "", kind: "eol" },
      ],
    },
    "write/set/comments",
    '{"items":[{"address":"0x10","text":"first"},{"address":"0x20","kind":"eol","text":""}]}',
  ],
  [
    "ghidra_function_extend",
    { function: "0x10", end: "0x80" },
    "write/function/extend",
    '{"end":"0x80","function":"0x10"}',
  ],
  [
    "ghidra_redecode",
    { start: "0x10", end: "0x18", reason: "a jump lands at 0x11" },
    "write/redecode",
    '{"end":"0x18","reason":"a jump lands at 0x11","start":"0x10"}',
  ],
  [
    "ghidra_code_mode",
    { start: "0x9DFE6E0", end: "0x9DFE700", bits: 16 },
    "write/set/code-mode",
    '{"bits":16,"by":"agent","end":"0x9DFE700","start":"0x9DFE6E0"}',
  ],
  [
    "ghidra_equate",
    {
      address: "0x10",
      name: "PCI_CONFIG_ADDRESS",
      value: "0xCF8",
      operand: 1,
      enum: "FCH_IO",
      comment: "the port",
      enum_comment: "FCH legacy I/O ports",
      group: "Pci",
    },
    "write/set/equate",
    '{"address":"0x10","comment":"the port","enum":"FCH_IO","enum_comment":"FCH legacy I/O ports","group":"Pci","name":"PCI_CONFIG_ADDRESS","operand":1,"value":"0xCF8"}',
  ],
  [
    "ghidra_equate",
    {
      name: "MBOX_OFFSET",
      items: [
        { address: "0x2010", operand: 0 },
        { address: "0x2020", value: "0x4", name: "MBOX_STATUS" },
      ],
    },
    "write/set/equate",
    '{"items":[{"address":"0x2010","operand":0},{"address":"0x2020","name":"MBOX_STATUS","value":"0x4"}],"name":"MBOX_OFFSET"}',
  ],
  // A question about a write goes to the preview, without the group the write would join.
  [
    "ghidra_equate",
    { name: "X", value: "0x10", functions: ["0x100"], dry_run: true, group: "Pci" },
    "preview/preview/equate",
    '{"dry_run":true,"functions":["0x100"],"name":"X","value":"0x10"}',
  ],
  [
    "ghidra_set_data",
    { address: "0x10", name: "gEfiPeiStallPpiGuid", type: "EFI_GUID", clear_code: true },
    "write/set/data",
    '{"address":"0x10","clear_code":true,"name":"gEfiPeiStallPpiGuid","type":"EFI_GUID"}',
  ],
  [
    "ghidra_describe",
    { text: "Ждёт.\n", section: "Execution flow", before: "Interactions", origin: null },
    "write/set/description",
    '{"before":"Interactions","origin":null,"section":"Execution flow","text":"Ждёт.\\n"}',
  ],
  [
    "ghidra_describe",
    { old_text: "a", new_text: "", section: "Terms", origin: { category: "edk2" } },
    "write/set/description",
    '{"new_text":"","old_text":"a","origin":{"category":"edk2"},"section":"Terms"}',
  ],
  // An object sent as its JSON text is the object it spells; a text that spells none goes as it is.
  [
    "ghidra_sibling_transfer",
    {
      source: "CD".repeat(32),
      pairs: '{"functions":[{"source_entry":"0x10","target_entry":"0x12"}]}',
      dry_run: true,
      summary: true,
      similar: "name",
    },
    "write/sibling/transfer",
    `{"dry_run":true,"pairs":{"functions":[{"source_entry":"0x10","target_entry":"0x12"}]},"similar":"name","source":"${"CD".repeat(32)}","summary":true}`,
  ],
  [
    "ghidra_sibling_transfer",
    { source: "CD".repeat(32), pairs: "[1]", pairs_file: "pairs.json" },
    "write/sibling/transfer",
    `{"pairs":"[1]","pairs_file":"pairs.json","source":"${"CD".repeat(32)}"}`,
  ],
  ["ghidra_ec_reapply", {}, "write/ec/reapply", "{}"],
  [
    "ghidra_set_interfaces",
    {
      installs: [
        {
          guid: "0AE8CE5D-E448-4437-A8D7-EBF5F194F731",
          name: "gEfiPeiMemoryDiscoveredPpiGuid",
          kind: "ppi",
          address: "0x10",
          condition: "always",
          purpose: "Says that memory is there.",
        },
      ],
      locates: null,
      notifies: [],
    },
    "write/set/interfaces",
    '{"installs":[{"address":"0x10","condition":"always","guid":"0AE8CE5D-E448-4437-A8D7-EBF5F194F731","kind":"ppi","name":"gEfiPeiMemoryDiscoveredPpiGuid","purpose":"Says that memory is there."}],"locates":null,"notifies":[]}',
  ],
  [
    "ghidra_group",
    {
      name: "FlashDataArea",
      description: null,
      functions: ["0x1E596"],
      add: { types: ["FLASH_LOG"] },
    },
    "write/set/group",
    '{"add":{"types":["FLASH_LOG"]},"description":null,"functions":["0x1E596"],"name":"FlashDataArea"}',
  ],
  // Numbers as they were given; a status null takes the record back; rows sent as their text are
  // the rows.
  [
    "ghidra_set_record",
    {
      record: "ec_ram",
      status: null,
      upsert: [{ offset: 69, size: 4294967295, scale: 1.5, name: "Ж", confidence: "inferred" }],
      branch_notes: '{"62/66": "ACPI EC commands"}',
      patch: '"not a list"',
    },
    "write/set/record",
    '{"branch_notes":{"62/66":"ACPI EC commands"},"patch":"\\"not a list\\"","record":"ec_ram","status":null,"upsert":[{"confidence":"inferred","name":"Ж","offset":69,"scale":1.5,"size":4294967295}]}',
  ],
  [
    "ghidra_type",
    {
      c: "typedef enum { A = 1 } FAN;",
      library: "board:NM-D562",
      size: 3,
      comments: { A: "on" },
      display: { Speed: { kind: "number", unit: "rpm" } },
      group: "Fan",
    },
    "write/type",
    '{"c":"typedef enum { A = 1 } FAN;","comments":{"A":"on"},"display":{"Speed":{"kind":"number","unit":"rpm"}},"group":"Fan","library":"board:NM-D562","size":3}',
  ],
  [
    "ghidra_type",
    {
      names: ["PEI_X", "PEI_Y"],
      delete: true,
      shared: true,
      reason: "invented",
      is: "  PEI_CORE \n",
    },
    "write/type",
    '{"delete":true,"is":"PEI_CORE","name":"PEI_X","names":["PEI_X","PEI_Y"],"reason":"invented","shared":true}',
  ],
  [
    "ghidra_type",
    { name: "EFI_PEI_STALL_PPI", take_shared: true },
    "write/type",
    '{"name":"EFI_PEI_STALL_PPI","take_shared":true}',
  ],
];

/** Each refusal of a write's arguments, in upstream's words: nothing is sent for any. */
const REFUSALS: readonly (readonly [string, { [key: string]: unknown }, string])[] = [
  ["ghidra_rename", { address: "0x10" }, "`name` or `stub` is required."],
  ["ghidra_rename", { address: "0x10", name: 5 }, "Argument `name`: expected a string."],
  ["ghidra_rename", { module: "nope", address: "0x10", name: "A" }, "`module` is the SHA-256"],
  ["ghidra_rename_variable", { function: "0x10", items: "x" }, "`items` is a list of variables."],
  [
    "ghidra_rename_variable",
    { function: "0x10" },
    "Give `name`, `type`, or both — or `items` for several variables.",
  ],
  [
    "ghidra_rename_variable",
    {
      function: "0x10",
      items: [
        { name: "A", storage: "EAX:4" },
        { storage: "ECX:4", new_name: "B" },
      ],
    },
    "`ghidra_rename_variable`: Item 1 of `items` has `new_name`, which it does not take.",
  ],
  [
    "ghidra_signature",
    { address: "0x10", signature: "void f(void)", storage: "ECX:4" },
    "`storage` is a list of places, one string per parameter.",
  ],
  [
    "ghidra_signature",
    { address: "0x10", signature: "void f(void)", unaffected: "EDX" },
    '`unaffected` is a list of register names, e.g. ["EDX"].',
  ],
  [
    "ghidra_comment",
    { address: "0x10" },
    "Give `address` and `text` — or `items` for several comments.",
  ],
  ["ghidra_comment", { items: { address: "0x10" } }, "`items` is a list of comments."],
  [
    "ghidra_comment",
    {
      items: [
        { address: "0x10", text: "kept" },
        { address: "0x20", comment: "Step" },
      ],
    },
    "`ghidra_comment`: Item 1 of `items` has `comment`, which it does not take.",
  ],
  ["ghidra_code_mode", { start: "0x10", end: "0x20", bits: 8 }, "`bits` is 16, 32 or 64."],
  [
    "ghidra_equate",
    { name: "X", value: "0x10", functions: ["0x100"], items: [{ address: "0x2010" }] },
    "Give `functions` or `items`, not both: one call names by one of them.",
  ],
  [
    "ghidra_set_interfaces",
    {},
    "Give installs, locates or notifies; an empty list is an answer, null takes one back.",
  ],
  [
    "ghidra_set_record",
    { record: "ec_ram" },
    "Give status, note, not_checked, branch_notes, rows, or upsert/patch/delete.",
  ],
  [
    "ghidra_type",
    { c: "typedef int X;", take_shared: true },
    "`take_shared` takes `name` alone: no `c`, `delete` or `shared`.",
  ],
  [
    "ghidra_type",
    { names: ["A"], delete: true },
    "`names` goes with `delete` and `shared`, in place of `name`.",
  ],
  ["ghidra_type", { c: "typedef int X;", delete: true }, "`delete` takes `name` and no `c`."],
  ["ghidra_type", { name: "X", shared: true }, "`shared` goes with `delete`."],
  [
    "ghidra_type",
    { name: "X", delete: true, shared: true, reason: " \n\u2028" },
    "Taking a type out of the shared archive needs a `reason`.",
  ],
  [
    "ghidra_type",
    { name: "X", is: "Y" },
    "`is` goes with `delete` and `shared`: the library's type a withdrawn name is.",
  ],
  ["ghidra_type", {}, "Give the type's `c`, or the `name` of one the module holds."],
  [
    "ghidra_type",
    { c: "typedef enum { A } E;", size: 9 },
    "`size` goes with `c` defining an enum, and is 1 to 8 bytes.",
  ],
  [
    "ghidra_type",
    { name: "E", size: 2 },
    "`size` goes with `c` defining an enum, and is 1 to 8 bytes.",
  ],
  [
    "ghidra_type",
    { c: "struct S { int a; };", comments: { a: 1 } },
    "Argument `comments`: expected an object of strings.",
  ],
  [
    "ghidra_type",
    { c: "struct S { int a; };", display: "hex" },
    "Argument `display`: expected an object of field displays.",
  ],
];

describe("GhidraTools' writes", () => {
  it("sends each write's body as upstream builds it, to its route", async () => {
    for (const [name, args, path, body] of BODIES) {
      const { asked, backend } = server(() => ({ status: 200, body: "{}" }));
      await named(backend, name).run(call(name, { module: MODULE, ...args }));
      expect(asked, `${name} ${JSON.stringify(args)}`).toEqual([
        { method: "POST", path: `modules/${HEX}/${path}`, body },
      ]);
    }
  });

  it("refuses what upstream refuses, in its words, and sends nothing", async () => {
    for (const [name, args, words] of REFUSALS) {
      const { asked, backend } = server(() => ({ status: 200, body: "{}" }));
      await expect(
        (async () => named(backend, name).run(call(name, { module: MODULE, ...args })))(),
        `${name} ${JSON.stringify(args)}`
      ).rejects.toThrow(words);
      expect(asked, name).toEqual([]);
    }
  });

  it("covers every write it serves", () => {
    const writes = GhidraTools.writeTools(server(() => new Error("none")).backend).map(
      (tool) => tool.name
    );
    expect(new Set(BODIES.map(([name]) => name))).toEqual(new Set(writes));
    expect(writes).toHaveLength(22);
  });

  it("makes every request of a write through one session of the backend", async () => {
    const through: string[] = [];
    let sessions = 0;
    const session = {
      writeCall: async (_module: unknown, path: string) => {
        through.push(`write/${path}`);
        return encodeUtf8("{}");
      },
      previewCall: async (_module: unknown, path: string) => {
        through.push(`preview/${path}`);
        return encodeUtf8("{}");
      },
      end: () => undefined,
    } as unknown as GhidraSession;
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
    for (const [name, args, path] of BODIES) {
      await named(backend, name).run(call(name, { module: MODULE, ...args }));
      expect(through.at(-1), name).toBe(path);
    }
    expect(sessions).toBe(BODIES.length);
    expect(through).toHaveLength(BODIES.length);
  });

  it("ends a write whose server changes while it waits, and asks the next server nothing", async () => {
    const asked: string[] = [];
    const named_ = { server: { url: "https://a.example", token: "ta" } };
    let backend: CurrentGhidraBackend;
    const hanging = (request: StoreRequest): Promise<StoreResponse> =>
      new Promise((_, reject) =>
        request.signal?.addEventListener("abort", () => reject(new Error("aborted")))
      );
    backend = new CurrentGhidraBackend(
      async () => named_.server,
      async (request) => {
        asked.push(request.url);
        void Promise.resolve().then(() => {
          backend.stopCalls("The call was stopped: the analysis server changed.");
          named_.server = { url: "https://b.example", token: "tb" };
        });
        return hanging(request);
      }
    );
    await expect(
      named(backend, "ghidra_rename").run(
        call("ghidra_rename", { module: MODULE, address: "0x10", name: "A" })
      )
    ).rejects.toThrow(
      "The call was stopped: the analysis server changed. Whether the server carried the call out is not known: read what it holds before calling it again."
    );
    expect(asked).toEqual([`https://a.example/ghidra/v1/modules/${HEX}/write/rename/function`]);
  });

  it("says a write whose answer never came may have been carried out, and sends it once", async () => {
    const { asked, backend } = server(() => new Error("The request timed out."));
    await expect(
      named(backend, "ghidra_comment").run(
        call("ghidra_comment", { module: MODULE, address: "0x10", text: "x" })
      )
    ).rejects.toThrow(
      "the analysis server cannot be reached: The request timed out. Whether the server carried the call out is not known: read what it holds before calling it again."
    );
    expect(asked).toHaveLength(1);
  });

  it("passes the server's refusal on in its words: writes_lost with its places, a lease", async () => {
    const lost =
      "The last writes were lost with a Ghidra that ended without a save: rename/function 0x10 (FUN_00000010, token bench), set/comment 0x20 (token bench). Take the module again, read what is there and write them again.";
    const refusing = server(() => ({
      status: 409,
      body: JSON.stringify({ error: lost, code: "writes_lost" }),
    }));
    await expect(
      named(refusing.backend, "ghidra_rename").run(
        call("ghidra_rename", { module: MODULE, address: "0x10", name: "A" })
      )
    ).rejects.toThrow(`\`writes_lost\`: ${lost}`);
    const leased = server(() => ({
      status: 409,
      body: '{"error":"Take the module into work first: ghidra_take.","code":"not_leased"}',
    }));
    await expect(
      named(leased.backend, "ghidra_set_data").run(
        call("ghidra_set_data", { module: MODULE, address: "0x10", name: "A" })
      )
    ).rejects.toThrow("`not_leased`: Take the module into work first: ghidra_take.");
    expect(refusing.asked).toHaveLength(1);
    expect(leased.asked).toHaveLength(1);
  });

  it("answers a write done in part whole: what was refused, and what was done", async () => {
    const identity =
      '"module":"ab","project":"p","program":"M.efi","language":"x86:LE:64:default","image_base":"0x0"';
    const { backend } = server(() => ({
      status: 200,
      body:
        `{${identity},"applied":1,"results":[` +
        `{${identity},"storage":"EAX:4","name":"PcdPpi","applied":true},` +
        '{"storage":"ECX:4","applied":false,"error":"the name is taken","holder":{"kind":"local","address":"0x9A19160","storage":"EDX:4","first_use":"0x9A19163","module":"cd"}}]}',
    }));
    const tool = named(backend, "ghidra_rename_variable");
    const items = [
      { storage: "EAX:4", name: "PcdPpi" },
      { storage: "ECX:4", name: "Taken" },
    ];
    expect(await text(tool.run(call(tool.name, { module: MODULE, function: "0x10", items })))).toBe(
      '{"applied":1,"results":[{"applied":true,"name":"PcdPpi","storage":"EAX:4"},' +
        '{"applied":false,"error":"the name is taken","holder":{"address":"0x9A19160","first_use":"0x9A19163","kind":"local","module":"cd","storage":"EDX:4"},"storage":"ECX:4"}]}'
    );
  });

  // 69dc0ad3 (TOOL_CONTRACTS §18 W8, §16 T7): `switches` and `switches_not_recovered`, and a
  // definition's `inline`, come through whole in the compact answer; the identity alone goes.
  it("answers a switch's cases and a type written inside another whole, compact too", async () => {
    const identity =
      '"module":"ab","project":"p","program":"M.efi","language":"nds32:LE:32:default","image_base":"0x0"';
    const switches =
      '"switches":[{"at":"0x1A2C","function":"0x1A00","targets":7,"instructions_before":12,"instructions_now":40,"reviewed":true,"linked":false}],' +
      '"switches_not_recovered":[{"at":"0x2B10","function":"0x2B00","reason":"a case in another function","place":"0x2C00"}]';
    const compactSwitches =
      '"switches":[{"at":"0x1A2C","function":"0x1A00","instructions_before":12,"instructions_now":40,"linked":false,"reviewed":true,"targets":7}],' +
      '"switches_not_recovered":[{"at":"0x2B10","function":"0x2B00","place":"0x2C00","reason":"a case in another function"}]';
    for (const [name, args] of [
      ["ghidra_function_create", { address: "0x1A00" }],
      ["ghidra_ec_reapply", {}],
      ["ghidra_redecode", { start: "0x1A00", end: "0x1A40" }],
    ] as const) {
      const { backend } = server(() => ({ status: 200, body: `{${identity},${switches}}` }));
      const tool = named(backend, name);
      expect(await text(tool.run(call(name, { module: MODULE, ...args }))), name).toBe(
        `{${compactSwitches}}`
      );
    }
    const { backend } = server(() => ({
      status: 200,
      body: `{${identity},"definitions":[{"name":"INNER","state":"new","inline":true,"path":"/INNER","size":4},{"name":"OUTER","state":"changed","path":"/OUTER","size":8}],"unchanged":false}`,
    }));
    const tool = named(backend, "ghidra_type");
    expect(
      await text(
        tool.run(
          call(tool.name, {
            module: MODULE,
            c: "struct OUTER { struct INNER { int a; } i; int b; };",
          })
        )
      )
    ).toBe(
      '{"definitions":[{"inline":true,"name":"INNER","path":"/INNER","size":4,"state":"new"},{"name":"OUTER","path":"/OUTER","size":8,"state":"changed"}],"unchanged":false}'
    );
  });

  it("answers came_along and other_board of a type as the server gives them", async () => {
    const answer =
      '{"defined":["FAN_TABLE"],"came_along":["FAN_ENTRY"],"refused":[{"name":"EC_RAM_NM","code":"other_board","board":"NM-D562","way_out":"give it this board\'s suffix"}]}';
    const { backend } = server(() => ({ status: 200, body: answer }));
    const tool = named(backend, "ghidra_type");
    expect(
      await text(tool.run(call(tool.name, { module: MODULE, c: "typedef struct {} FAN_TABLE;" })))
    ).toBe(
      '{"came_along":["FAN_ENTRY"],"defined":["FAN_TABLE"],"refused":[{"board":"NM-D562","code":"other_board","name":"EC_RAM_NM","way_out":"give it this board\'s suffix"}]}'
    );
  });
});

// Ported from upstream: what the tools refuse before anything reaches a backend, found by the
// audit of their descriptions.
describe("ToolArgumentChecksTests", () => {
  const recorded = () => server(() => ({ status: 200, body: "{}" }));
  const refusal = async (
    backend: GhidraBackend,
    name: string,
    args: { [key: string]: unknown }
  ) => {
    try {
      await named(backend, name).run(call(name, { module: MODULE, ...args }));
      return undefined;
    } catch (error) {
      return String(error instanceof Error ? error.message : error);
    }
  };

  // A client holding the schema from before `branch_notes` sends the object as its JSON text: it
  // reaches the owner as the object (9b5f357e).
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ToolArgumentChecksTests.swift#ToolArgumentChecksTests.testAnObjectSentAsItsJSONTextIsTakenAsTheObject
  it("takes an object sent as its JSON text as the object", async () => {
    const { asked, backend } = recorded();
    expect(
      await refusal(backend, "ghidra_set_record", {
        record: "host_commands",
        branch_notes: '{"62/66": "ACPI EC commands"}',
      })
    ).toBeUndefined();
    const sent = JSON.parse(asked[0]?.body ?? "{}") as { branch_notes?: unknown };
    expect(sent.branch_notes).toEqual({ "62/66": "ACPI EC commands" });
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ToolArgumentChecksTests.swift#ToolArgumentChecksTests.testClearCodeIsTakenAsTheBooleanTheSchemaSays
  it("takes clear_code as the boolean the schema says", async () => {
    const { asked, backend } = recorded();
    expect(
      await refusal(backend, "ghidra_set_data", {
        address: "0x10",
        type: "UINT32",
        clear_code: true,
      })
    ).toBeUndefined();
    const sent = JSON.parse(asked[0]?.body ?? "{}") as { clear_code?: unknown };
    expect(sent.clear_code).toBe(true);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ToolArgumentChecksTests.swift#ToolArgumentChecksTests.testAnEquateItemIsHeldToItsKeysAndItemsGoWithoutFunctions
  it("holds an equate item to its keys, and items go without functions", async () => {
    const { asked, backend } = recorded();
    const slip = await refusal(backend, "ghidra_equate", {
      name: "MBOX_OFFSET",
      items: [{ address: "0x2010", op: 0 }],
    });
    expect(slip).toContain("`op`");
    expect(slip).toContain("`operand`");
    const both = await refusal(backend, "ghidra_equate", {
      name: "X",
      value: "0x10",
      functions: ["0x100"],
      items: [{ address: "0x2010" }],
    });
    expect(both).toContain("not both");
    expect(asked).toEqual([]);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ToolArgumentChecksTests.swift#ToolArgumentChecksTests.testACommentItemWithoutTextIsRefusedNotAnErasure
  it("refuses a comment item without text, not an erasure", async () => {
    const { asked, backend } = recorded();
    expect(
      await refusal(backend, "ghidra_comment", { items: [{ address: "0x10", comment: "Step" }] })
    ).toBeDefined();
    expect(asked).toEqual([]);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ToolArgumentChecksTests.swift#ToolArgumentChecksTests.testAnIdOrAReasonWithoutAnAddressIsRefusedAndNothingIsLinked
  it("refuses an id or a reason without an address, and links nothing", async () => {
    const { asked, backend } = recorded();
    const refused = await refusal(backend, "ghidra_library_apply", { id: "e1" });
    expect(refused).toContain("name it by `address`");
    expect(await refusal(backend, "ghidra_library_apply", { reason: "why" })).toBeDefined();
    expect(asked).toEqual([]);
  });
});

// `ghidra_rename_variable` with `items`: an item carrying a key the tool does not take is refused
// before anything is written, naming the key and the keys an item takes — a `new_name` dropped
// without a word left the name unwritten under an ok answer (issue 21ad3546).
describe("RenameVariableItemsTests", () => {
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/RenameVariableItemsTests.swift#RenameVariableItemsTests.testAnItemWithAKeyTheToolDoesNotTakeIsRefusedAndNothingIsWritten
  it("refuses an item with a key the tool does not take, and writes nothing", async () => {
    const { asked, backend } = server(() => ({ status: 200, body: "{}" }));
    const tool = named(backend, "ghidra_rename_variable");
    const run = (items: unknown[]) =>
      tool.run(call(tool.name, { module: "ab".repeat(32), function: "0x9A19159", items }));
    let said = "";
    try {
      await run([
        { storage: "Stack[-0x10]:8", name: "Idtr", type: "IA32_DESCRIPTOR" },
        { storage: "EAX:4", first_use: "0x9A1915F", new_name: "PcdPpi" },
      ]);
    } catch (error) {
      said = error instanceof Error ? error.message : String(error);
    }
    expect(said).toContain("Item 1");
    expect(said).toContain("`new_name`");
    expect(said).toContain("`name`");
    expect(asked).toEqual([]);
    await run([{ storage: "EAX:4", first_use: "0x9A1915F", name: "PcdPpi" }]);
    expect(asked.map((one) => one.path)).toEqual([`modules/${HEX}/write/rename/variables`]);
  });
});

// An integer the service's `JSON.parse` cannot keep exactly is refused before anything is sent;
// the same number in a field the tool takes as JSON text goes whole.
describe("GhidraTools' integers past 2^53", () => {
  const given = (text: string) => JSON.parse(text) as { [key: string]: unknown };
  const run = (name: string, args: { [key: string]: unknown }) => {
    const { asked, backend } = server(() => ({ status: 200, body: "{}" }));
    const result = (async () =>
      named(backend, name).run(call(name, { module: MODULE, ...args })))();
    return { asked, result };
  };

  it("refuses one anywhere in the arguments, naming where, and sends nothing", async () => {
    const cases: readonly (readonly [string, string, string])[] = [
      [
        "ghidra_type",
        '{"c":"struct S { int a; };","display":{"a":{"kind":"number","none":[9007199254740993]}}}',
        '`ghidra_type`: `display.a.none[0]` is an integer past ±9007199254740991, which this app cannot carry exactly. Nothing was sent. Give the raw value as hex text ("0x…", up to 0xFFFFFFFFFFFFFFFF).',
      ],
      [
        "ghidra_type",
        '{"c":"struct S { int a; };","display":{"a":{"kind":"number","scale":9007199254740993}}}',
        "`ghidra_type`: `display.a.scale` is an integer past ±9007199254740991, which this app cannot carry exactly. Nothing was sent.",
      ],
      [
        "ghidra_set_record",
        '{"record":"ec_ram","rows":[{"offset":1,"confidence":"inferred"},{"mask":9223372036854775807}]}',
        '`ghidra_set_record`: `rows[1].mask` is an integer past ±9007199254740991, which this app cannot carry exactly. Nothing was sent. Give the column as hex text ("0x…", up to 0x7FFFFFFFFFFFFFFF), or send `rows` as its JSON text.',
      ],
      [
        "ghidra_set_record",
        '{"record":"ec_ram","delete":[{"value":-9007199254740993}]}',
        '`ghidra_set_record`: `delete[0].value` is an integer past ±9007199254740991, which this app cannot carry exactly. Nothing was sent. Give the column as hex text ("0x…", up to 0x7FFFFFFFFFFFFFFF), or send `delete` as its JSON text.',
      ],
      [
        "ghidra_sibling_transfer",
        `{"source":"${"CD".repeat(32)}","pairs":{"data":[[9007199254740993,1]]}}`,
        "`ghidra_sibling_transfer`: `pairs.data[0][0]` is an integer past ±9007199254740991, which this app cannot carry exactly. Nothing was sent. Send `pairs` as its JSON text.",
      ],
    ];
    for (const [name, args, words] of cases) {
      const { asked, result } = run(name, given(args));
      // The whole message: a word of advice where none belongs is a wrong one.
      await expect(result, name).rejects.toHaveProperty("message", words);
      expect(asked, name).toEqual([]);
    }
  });

  // 69dc0ad3: a raw value of `none` past the signed range goes as hex text, which the schema
  // lets through as upstream's does; the owner reads it (§16 T8).
  it("sends a raw value of display's none given as hex text as it is", async () => {
    const { asked, result } = run("ghidra_type", {
      c: "struct S { unsigned long long a; };",
      display: { a: { kind: "hex", none: ["0xFFFFFFFFFFFFFFFF", 9007199254740991] } },
    });
    await result;
    expect(asked[0]?.body).toBe(
      '{"c":"struct S { unsigned long long a; };","display":{"a":{"kind":"hex","none":["0xFFFFFFFFFFFFFFFF",9007199254740991]}}}'
    );
  });

  it("lets 2^53 − 1 through, and the same numbers sent as JSON text go whole", async () => {
    const safe = run(
      "ghidra_set_record",
      given('{"record":"ec_ram","rows":[{"mask":9007199254740991,"low":-9007199254740991}]}')
    );
    await safe.result;
    expect(safe.asked[0]?.body).toBe(
      '{"record":"ec_ram","rows":[{"low":-9007199254740991,"mask":9007199254740991}]}'
    );
    const spelled = run("ghidra_set_record", {
      record: "ec_ram",
      rows: '[{"mask":9223372036854775807,"value":-9007199254740993,"a":9007199254740993}]',
    });
    await spelled.result;
    expect(spelled.asked[0]?.body).toBe(
      '{"record":"ec_ram","rows":[{"a":9007199254740993,"mask":9223372036854775807,"value":-9007199254740993}]}'
    );
    const pairs = run("ghidra_sibling_transfer", {
      source: "CD".repeat(32),
      pairs: '{"data":[[9007199254740993,1]]}',
    });
    await pairs.result;
    expect(pairs.asked[0]?.body).toBe(
      `{"pairs":{"data":[[9007199254740993,1]]},"source":"${"CD".repeat(32)}"}`
    );
  });
});
