import { describe, expect, it } from "vitest";
import { AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import {
  type AgentAnswer,
  type AgentCall,
  AgentToolError,
  CancelSource,
  READ_ONLY,
} from "@/core/agent/agentTool";
import type { GhidraBackend } from "@/core/codeAnalysis/ghidraBackend";
import {
  CurrentGhidraBackend,
  GhidraHostError,
  GhidraRemote,
} from "@/core/codeAnalysis/ghidraBackend";
import {
  encodedGhidraValue,
  type GhidraAnswer,
  type GhidraTool,
  GhidraTools,
  type GhidraValue,
} from "@/core/codeAnalysis/ghidraTools";
import { readJSON } from "@/core/codeAnalysis/json";
import type { StoreRequest, StoreResponse, StoreTransport } from "@/core/codeAnalysis/remoteStore";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

const value = (text: string): GhidraValue => readJSON(text, { exactNumbers: true }) as GhidraValue;
/** Two values the same as upstream's `JSONValue` compares them: by what they encode. */
const same = (a: GhidraValue | undefined, b: GhidraValue | undefined) =>
  expect(a === undefined ? undefined : encodedGhidraValue(a)).toBe(
    b === undefined ? undefined : encodedGhidraValue(b)
  );
const json = (answer: GhidraAnswer | Uint8Array): GhidraValue => {
  if (answer instanceof Uint8Array) throw new Error("not read");
  if (answer.kind !== "json") throw new Error("not JSON");
  return answer.value;
};
const field = (item: GhidraValue | undefined, key: string): GhidraValue | undefined =>
  typeof item === "object" && item !== null && !Array.isArray(item) && key in item
    ? (item as { [key: string]: GhidraValue })[key]
    : undefined;
const list = (item: GhidraValue | undefined): GhidraValue[] => (Array.isArray(item) ? item : []);

const call = (name: string, values: { [key: string]: unknown } = {}): AgentCall => ({
  tool: name,
  arguments: new AgentArguments(values as never),
  progress: () => undefined,
  signal: new CancelSource().signal,
});

const identity =
  '"module":"aa","project":"p","program":"M.efi","language":"x86:LE:64:default","image_base":"0x0"';

// The tools' compact answers: what an agent has not already got, and `verbose` for the answer as
// the owner gives it. No Ghidra.
/** The question a take and a done ask after their own: how many reports wait to be confirmed. */
const COUNT = "issues/mine?brief=1&limit=1&status=awaiting_confirmation";
const COUNTED = ["GET", `https://analysis.example/ghidra/v1/${COUNT}`, ""];

describe("GhidraTools' compact answers", () => {
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testTheIdentityGoesExceptWhereTheLanguageIsLearned
  it("takes the identity off, except where the language is learned", () => {
    const answer = value(`{${identity},"name":"X"}`);
    same(GhidraTools.compact(answer, "ghidra_rename", {}), value('{"name":"X"}'));
    same(
      GhidraTools.compact(answer, "ghidra_open", {}),
      value('{"name":"X","language":"x86:LE:64:default"}')
    );
    // A `module` that is not the owner's identity stays.
    const proposal = value('{"module":"bb","state":"open"}');
    same(GhidraTools.compact(proposal, "ghidra_rename", {}), proposal);
  });

  // A record's write answers the rows it wrote, not the table (issue cb9dd8dd).
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testARecordWriteAnswersTheRowsItWrote
  it("answers a record's write with the rows it wrote", () => {
    const answer =
      value(`{${identity},"unanswered":["gpio"],"warnings":[],"records":[{"id":"host_commands","status":"partial",
      "key":["ports","cmd"],"columns":[{"id":"cmd"}],"note":"a long note","row_count":3,"next":null,
      "rows":[{"ports":"62/66","cmd":"0x80","effect":"a"},{"ports":"68/6C","cmd":"0x45","effect":"b"},
              {"ports":"68/6C","cmd":"0x46","effect":"c"}]}]}`);
    const expected =
      value(`{"unanswered":["gpio"],"warnings":[],"records":[{"id":"host_commands","status":"partial","row_count":3,
      "next":null,"rows":[{"ports":"68/6C","cmd":"0x45","effect":"b"}],"rows_left_out":2}]}`);
    for (const cmd of ["0x45", 0x45]) {
      const patch = [{ ports: "68/6C", cmd, effect: "b" }];
      same(GhidraTools.compact(answer, "ghidra_set_record", { patch }), expected);
    }
  });

  // A batch of renames, comments or equates repeats the call's identity in every item; compact,
  // it is in none, and what each item did stays.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testBatchItemsLoseTheIdentityTheyRepeat
  it("takes from a batch's items the identity they repeat", () => {
    const answer = value(`{${identity},"items":[{${identity},"address":"0x10","ok":true},
      {${identity},"address":"0x20","ok":true,"variable":{${identity},"name":"v"}},
      {"ok":false,"error":"no"}]}`);
    const rows =
      '[{"address":"0x10","ok":true},{"address":"0x20","ok":true,"variable":{"name":"v"}},{"ok":false,"error":"no"}]';
    for (const tool of ["ghidra_rename_variable", "ghidra_comment", "ghidra_equate"]) {
      same(GhidraTools.compact(answer, tool, {}), value(`{"items":${rows}}`));
      const single = value(`{${identity},"address":"0x10","equate":{${identity},"name":"N"}}`);
      same(
        GhidraTools.compact(single, tool, {}),
        value('{"address":"0x10","equate":{"name":"N"}}')
      );
    }
    // Other tools' rows are left as they are: there a row's identity can be its content.
    const rowsKept = GhidraTools.compact(answer, "ghidra_rename", {});
    expect(field(list(field(rowsKept, "items"))[0], "project")).toBe("p");
  });

  // `verbose: true` answers as the owner did: every item keeps its identity.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testVerboseBatchKeepsEveryIdentity
  it("keeps every identity of a batch with `verbose`", async () => {
    const owner = value(`{${identity},"items":[{${identity},"ok":true}]}`);
    const tool = GhidraTools.compacted({
      name: "ghidra_comment",
      title: "t",
      description: "d",
      inputSchema: AgentSchema.object({}),
      annotations: { readOnly: false, destructive: false, idempotent: false },
      run: async () => ({ kind: "json", value: owner }),
    });
    same(json(await tool.run(call("ghidra_comment", { verbose: true }))), owner);
    same(json(await tool.run(call("ghidra_comment"))), value('{"items":[{"ok":true}]}'));
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testSettledProposalsAreLeftOutOrShort
  it("leaves settled proposals out, or gives them short", () => {
    const proposals = value(`[{"id":"1","state":"open","names":["A"],"reason":"long","votes":[]},
      {"id":"2","state":"applied","names":["B"],"reason":"long","votes":[],"decided":"t","author":"x","origins":[]},
      {"id":"3","state":"agreed","names":["C"],"reason":"long"}]`);
    const live = list(GhidraTools.compact(proposals, "ghidra_type_proposals", {}));
    expect(live.map((one) => field(one, "id"))).toEqual(["1", "3"]);
    expect(field(live[0], "reason")).toBe("long");
    const all = list(GhidraTools.compact(proposals, "ghidra_type_proposals", { state: "applied" }));
    same(all[1], value('{"id":"2","state":"applied","names":["B"],"decided":"t","author":"x"}'));
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testAFunctionsCommentsAreOnlyThoseItsCDoesNotPrint
  it("keeps of a function's comments only those its C does not print", () => {
    const answer =
      value(`{"c":"/* The plate.\\n   Second line. */\\nvoid F(void)\\n{\\n  /* Read the header, wrapped by the\\n     decompiler. */\\n  x = 1;\\n}\\n",
      "plate":"The plate.\\nSecond line.",
      "comments":[{"address":"0x10","kind":"plate","text":"The plate.\\nSecond line."},
                  {"address":"0x12","kind":"pre","text":"Read the header, wrapped by the decompiler."},
                  {"address":"0x20","kind":"eol","text":"Not printed anywhere."}]}`);
    const compact = GhidraTools.compact(answer, "ghidra_function", {});
    expect(field(compact, "plate")).toBe("The plate.\nSecond line.");
    expect(list(field(compact, "comments")).map((one) => field(one, "address"))).toEqual(["0x20"]);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testAnInstructionKeepsOnlyWhatItsRowDoesNotSay
  it("keeps of an instruction only what its row does not say", () => {
    const answer = value(`{"entry":"0x2508","instructions":[
      {"address":"0x2508","bytes":"4C 89","text":"MOV","references":[]},
      {"address":"0x2530","bytes":"4C 8B","text":"MOV R9",
       "references":[{"from":"0x2530","function":"0x2508","to":"0x11820","type":"READ"},
                     {"from":"0x2530","function":"0x3000","to":"0x3000","type":"CALL"}]}]}`);
    const rows = list(field(GhidraTools.compact(answer, "ghidra_disassembly", {}), "instructions"));
    expect(field(rows[0], "references")).toBeUndefined();
    expect(field(rows[0], "bytes")).toBe("4C 89");
    same(
      field(rows[1], "references"),
      value('[{"to":"0x11820","type":"READ"},{"function":"0x3000","to":"0x3000","type":"CALL"}]')
    );
  });

  // The tool takes `verbose`, passes it on to nobody, and answers in full with it.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testVerboseAnswersAsTheOwnerDoes
  it("answers in full with `verbose`, and passes it on to nobody", async () => {
    const full = value(
      `{${identity},"instructions":[{"address":"0x1","references":[]}],"entry":"0x1"}`
    );
    const tool: GhidraTool = {
      name: "ghidra_disassembly",
      title: "t",
      description: "Reads.",
      inputSchema: AgentSchema.object({ address: AgentSchema.string("At.") }),
      annotations: READ_ONLY,
      run: async (given) => {
        expect(given.arguments.values.verbose).toBeUndefined();
        return { kind: "json", value: full };
      },
    };
    const compacted = GhidraTools.compacted(tool);
    same(json(await compacted.run(call(tool.name, { verbose: true }))), full);
    same(
      json(await compacted.run(call(tool.name))),
      value('{"instructions":[{"address":"0x1"}],"entry":"0x1"}')
    );
  });

  // `ghidra_modules` with `busy`: only the modules leased or running, and one line when none is.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testBusyModulesAnswerOnlyThoseInWork
  it("answers `busy` with only the modules in work", () => {
    const rows = encodeUtf8(
      '[{"module":"a","leased":true,"running":true},{"module":"b","leased":false,"running":false},{"module":"c","running":true}]'
    );
    const busy = json(GhidraTools.busyModules(rows));
    expect(field(busy, "all_free")).toBe(false);
    expect(field(busy, "modules")).toBe(3);
    expect(list(field(busy, "busy")).map((one) => field(one, "module"))).toEqual(["a", "c"]);
    const free = json(
      GhidraTools.busyModules(encodeUtf8('[{"module":"b","leased":false,"running":false}]'))
    );
    same(free, value('{"all_free":true,"modules":1}'));
  });

  // `ghidra_modules` in pages: every row of 245 modules was past the answer's bound, and the tool
  // answered nothing.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraToolsCompactTests.swift#GhidraToolsCompactTests.testModulesComeInPagesUnderTheBound
  it("gives the modules in pages under the bound", () => {
    const id = (index: number) => index.toString(16).padStart(64, "0");
    const rows = Array.from({ length: 300 }, (_, index) => ({
      module: id(index),
      name: index === 7 ? "IT5507E EC (Legion 7 NM-E681)" : `Module${index}`,
      padding: "x".repeat(500),
    }));
    const data = encodeUtf8(JSON.stringify(rows));
    const paged = (
      search: string | undefined,
      limit: number,
      after: string | undefined,
      module?: string
    ) => json(GhidraTools.pagedModules(data, module, search, limit, after));
    const first = paged(undefined, 500, undefined);
    const page = list(field(first, "modules"));
    expect(field(first, "total")).toBe(300);
    expect(field(first, "truncated")).toBe("size");
    expect(encodedGhidraValue(first).length).toBeLessThan(98_304);
    const next = field(first, "next");
    expect(next).toBe(String(page.length));
    // The pages together are every row, once.
    let seen = page.length;
    let after = next as string | null;
    while (typeof after === "string") {
      const more = paged(undefined, 500, after);
      seen += list(field(more, "modules")).length;
      after = field(more, "next") as string | null;
    }
    expect(seen).toBe(300);
    // A limit, a name, a module.
    const two = paged(undefined, 2, "4");
    expect(list(field(two, "modules")).map((one) => field(one, "name"))).toEqual([
      "Module4",
      "Module5",
    ]);
    expect(field(two, "next")).toBe("6");
    expect(field(two, "truncated")).toBeUndefined();
    const named = paged("nm-e681", 100, undefined);
    expect(list(field(named, "modules"))).toHaveLength(1);
    expect(field(named, "next")).toBeNull();
    const one = paged(undefined, 100, undefined, id(7));
    expect(field(list(field(one, "modules"))[0], "name")).toBe("IT5507E EC (Legion 7 NM-E681)");
    expect(() => GhidraTools.pagedModules(data, undefined, undefined, 100, "x")).toThrow(
      GhidraHostError
    );
  });
});

// Issue e52b0972: a large function reads within the answer bound in parts.
describe("GhidraTools.functionPart", () => {
  const lines = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join("\n");
  const fn: GhidraValue = { name: "Big", c: lines, locals: ["uVar1"], leftovers: ["uVar1"] };

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraFunctionPartTests.swift#GhidraFunctionPartTests.testLinesOfTheCComeWithWhereTheNextPageStarts
  it("gives lines of the C with where the next page starts", () => {
    const body = GhidraTools.functionPart(fn, 4, 3, new Set());
    expect(field(body, "c")).toBe("line 4\nline 5\nline 6");
    expect(field(body, "c_lines")).toEqual({ from: 4, count: 3, total: 10, next: 7 });
    const last = GhidraTools.functionPart(fn, 9, 5, new Set());
    expect(field(last, "c")).toBe("line 9\nline 10");
    expect(field(field(last, "c_lines"), "next")).toBeNull();
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraFunctionPartTests.swift#GhidraFunctionPartTests.testOmittedListsAreLeftOutAndTheRestStays
  it("leaves the omitted lists out and the rest as it is", () => {
    const body = GhidraTools.functionPart(
      fn,
      undefined,
      undefined,
      new Set(["locals", "leftovers"])
    );
    expect(field(body, "locals")).toBeUndefined();
    expect(field(body, "leftovers")).toBeUndefined();
    expect(field(body, "name")).toBe("Big");
    expect(field(body, "c_lines")).toBeUndefined();
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraFunctionPartTests.swift#GhidraFunctionPartTests.testTheToolTakesTheNewArguments
  it("takes the new arguments", () => {
    expect(GhidraTools.functionOmittable.has("locals")).toBe(true);
  });
});

// `ghidra_type_definition` without `verbose` carries the program's definition with its fields: the
// owner's answer names the type `program`, the same key as the identity the compact answer drops.
// @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraOwnerRecordsTests.swift#GhidraOwnerRecordsTests.testTheCompactTypeDefinitionKeepsTheProgramsFields
// @upstream-differs the owner's answer written out, as an owner of a Ghidra gives it for the type
// upstream writes: no Ghidra here
it("keeps the program's fields in the compact type definition", () => {
  const definition = `{"name":"EC_RAM_PROBE","kind":"struct","size":4,
    "c":"typedef struct _EC_RAM_PROBE {...} EC_RAM_PROBE;","path":"/EC_RAM_PROBE","packing":"default",
    "fields":[{"name":"State","offset":"0x0","type":"UINT8","size":1,"comment":"power state"},
              {"name":"Pad","offset":"0x1","type":"UINT8","size":1},
              {"name":"Fan","offset":"0x2","type":"UINT16","size":2}]}`;
  const owner = value(
    `{${identity.replace('"program":"M.efi"', `"program":${definition}`)},"found":true,"shared":null,"edk2":null}`
  );
  const compact = GhidraTools.compact(owner, "ghidra_type_definition", {});
  expect(field(compact, "project")).toBeUndefined();
  expect(field(compact, "module")).toBeUndefined();
  expect(field(compact, "found")).toBe(true);
  const program = field(compact, "program");
  same(field(program, "size"), 4);
  expect(field(program, "c")).toBeUndefined();
  const fields = list(field(program, "fields"));
  expect(fields.map((one) => field(one, "name"))).toEqual(["State", "Pad", "Fan"]);
  expect(fields.map((one) => field(one, "offset"))).toEqual(["0x0", "0x1", "0x2"]);
  expect(field(fields[2], "type")).toBe("UINT16");
  expect(field(fields[0], "comment")).toBeUndefined();
  // The owner's own answer, which verbose passes through, keeps the C and the comment.
  const full = field(owner, "program");
  expect(field(full, "c")).toBeDefined();
  expect(field(list(field(full, "fields"))[0], "comment")).toBe("power state");
});

/** A backend that records the reads it is asked and answers each with `answer`. */
function recording(answer: (path: string) => Uint8Array | Error) {
  const asked: { path: string; query: Readonly<Record<string, string>> }[] = [];
  const backend = new Proxy({} as GhidraBackend, {
    get: (_target, name) => {
      if (name === "readCall") {
        return async (_module: unknown, path: string, query: Readonly<Record<string, string>>) => {
          asked.push({ path, query });
          const given = answer(path);
          if (given instanceof Error) throw given;
          return given;
        };
      }
      if (name === "typeUses") {
        return async (name_: string, limit: number) => {
          asked.push({ path: "type-uses", query: { name: name_, limit: String(limit) } });
          return encodeUtf8("{}");
        };
      }
      if (name === "session") return undefined;
      throw new Error(`no ${String(name)} here`);
    },
  });
  return { asked, backend };
}

const MODULE = "AB".repeat(32);

describe("GhidraTools' reads", () => {
  const tool = (backend: GhidraBackend, name: string) => {
    const found = GhidraTools.tools(backend).find((one) => one.name === name);
    if (found === undefined) throw new Error(`no ${name}`);
    return found;
  };

  it("asks the server as upstream's tools do, and answers it compact, in text", async () => {
    const { asked, backend } = recording(() =>
      encodeUtf8(`{${identity},"functions":[{"entry":"0x10","size":18446744073709551615}]}`)
    );
    const answer = await tool(backend, "ghidra_functions").run(
      call("ghidra_functions", {
        module: ` ${MODULE.toLowerCase()} `,
        address_from: "0xfffffffffffffff0",
        address_to: 4096,
        filter: "unfinished",
        offset: 5,
      })
    );
    expect(asked).toEqual([
      {
        path: "functions",
        query: {
          limit: "200",
          offset: "5",
          filter: "unfinished",
          address_from: "0xFFFFFFFFFFFFFFF0",
          address_to: "0x1000",
        },
      },
    ]);
    // A number past an `Int64` is a double, as upstream's `JSONValue` reads it.
    expect(answer).toEqual({
      kind: "text",
      text: '{"functions":[{"entry":"0x10","size":18446744073709552000}]}',
    });
  });

  it("refuses a module that is no SHA-256, and asks nothing", async () => {
    const { asked, backend } = recording(() => encodeUtf8("{}"));
    await expect(
      tool(backend, "ghidra_groups").run(call("ghidra_groups", { module: "ab" }))
    ).rejects.toThrow(
      new AgentToolError("`module` is the SHA-256 of the module's bytes: 64 hex digits.")
    );
    expect(asked).toEqual([]);
  });

  it("refuses `xrefs` without exactly one of its questions", async () => {
    const { asked, backend } = recording(() => encodeUtf8("{}"));
    for (const values of [{}, { to: "0x1", from: "0x2" }]) {
      await expect(
        tool(backend, "ghidra_xrefs").run(call("ghidra_xrefs", { module: MODULE, ...values }))
      ).rejects.toThrow("Give `to`, `from` or `function`, one of them.");
    }
    expect(asked).toEqual([]);
  });

  it("refuses an `omit` it does not know, and cuts the C it is asked for", async () => {
    const { asked, backend } = recording(() =>
      encodeUtf8('{"c":"a\\nb\\nc","locals":[],"comments":[]}')
    );
    const read = tool(backend, "ghidra_function");
    await expect(
      read.run(call("ghidra_function", { module: MODULE, address: "0x10", omit: ["c", "locals"] }))
    ).rejects.toThrow(
      "`omit` takes comments, data_comments, equates, leftovers, locals, parameters; not c."
    );
    expect(asked).toEqual([]);
    const answer = await read.run(
      call("ghidra_function", {
        module: MODULE,
        address: "0x10",
        c_from: 2,
        c_limit: 1,
        omit: ["locals"],
        summary: true,
      })
    );
    expect(asked).toEqual([{ path: "function/0x10", query: { summary: "1" } }]);
    expect(answer).toEqual({
      kind: "text",
      text: '{"c":"b","c_lines":{"count":1,"from":2,"next":3,"total":3}}',
    });
  });

  it("gives the server's refusal as the tool's words, its code first", async () => {
    const { backend } = recording(
      () =>
        new GhidraHostError("refused", "A publish is running.", {
          status: 409,
          code: "publish_running",
        })
    );
    await expect(
      tool(backend, "ghidra_profile").run(call("ghidra_profile", { module: MODULE }))
    ).rejects.toThrow(new AgentToolError("`publish_running`: A publish is running."));
  });

  it("answers what is not JSON as the text it is", async () => {
    const { backend } = recording(() => encodeUtf8("not json"));
    expect(
      await tool(backend, "ghidra_interfaces").run(call("ghidra_interfaces", { module: MODULE }))
    ).toEqual({ kind: "text", text: "not json" });
  });

  it("serves the reads, the writes, the library, the lease, the publish, the reports, the board, the translations, the proposals, the GUIDs and the catalogue in upstream's order, each compact by default", () => {
    const tools = GhidraTools.tools(recording(() => encodeUtf8("{}")).backend);
    expect(tools.map((one) => one.name)).toEqual([
      "ghidra_modules",
      "ghidra_create",
      "ghidra_sibling_match",
      "ghidra_similar_match",
      "ghidra_sibling_hint",
      "ghidra_type_uses",
      "ghidra_functions",
      "ghidra_gaps",
      "ghidra_function",
      "ghidra_disassembly",
      "ghidra_xrefs",
      "ghidra_bytes",
      "ghidra_data",
      "ghidra_strings",
      "ghidra_description",
      "ghidra_interfaces",
      "ghidra_groups",
      "ghidra_records",
      "ghidra_unpublished",
      "ghidra_profile",
      "ghidra_type_definition",
      "ghidra_types",
      "ghidra_rename",
      "ghidra_label",
      "ghidra_function_create",
      "ghidra_function_delete",
      "ghidra_flow_override",
      "ghidra_function_locals_reset",
      "ghidra_function_merge",
      "ghidra_rename_variable",
      "ghidra_signature",
      "ghidra_comment",
      "ghidra_function_extend",
      "ghidra_redecode",
      "ghidra_code_mode",
      "ghidra_equate",
      "ghidra_set_data",
      "ghidra_describe",
      "ghidra_sibling_transfer",
      "ghidra_ec_reapply",
      "ghidra_set_interfaces",
      "ghidra_group",
      "ghidra_set_record",
      "ghidra_type",
      "ghidra_library",
      "ghidra_library_cite",
      "ghidra_library_apply",
      "ghidra_library_candidate",
      "ghidra_publish",
      "ghidra_take",
      "ghidra_done",
      "ghidra_forget",
      "ghidra_report_issue",
      "ghidra_issues",
      "ghidra_issue_confirm",
      "ghidra_tickets",
      "ghidra_ticket_remark",
      "ghidra_ticket_reply",
      "ghidra_ticket_close",
      "description_translations",
      "description_translation",
      "description_translate",
      "description_translation_confirm",
      "ghidra_type_proposals",
      "ghidra_type_propose",
      "ghidra_type_vote",
      "ghidra_type_library",
      "ghidra_guid_add",
      "code_catalog",
      "code_catalog_link",
    ]);
    for (const one of tools) {
      expect(JSON.stringify(one.inputSchema), one.name).toContain('"verbose"');
    }
  });
});

describe("encodedGhidraValue", () => {
  it("writes an integer whole and keys sorted, as upstream's `JSONValue.encoded`", () => {
    expect(
      encodedGhidraValue(
        value('{"b":9007199254740993,"a":[1.5,-0,4.0,"/"],"c":-9223372036854775808}')
      )
    ).toBe('{"a":[1.5,0,4,"/"],"b":9007199254740993,"c":-9223372036854775808}');
    expect(decodeUtf8(encodeUtf8(encodedGhidraValue("ü")))).toBe('"ü"');
  });
});

/** A server of the Ghidra role in a test: each request recorded, answered by `route`. */
function server(
  route: (method: string, path: string, body: string) => { status: number; body: string } | Error
) {
  const asked: { method: string; url: string; body: string; headers: Record<string, string> }[] =
    [];
  const transport: StoreTransport = async (request) => {
    const body = request.body === undefined ? "" : decodeUtf8(request.body);
    asked.push({
      method: request.method,
      url: request.url,
      body,
      headers: { ...request.headers },
    });
    const path = request.url.replace("https://analysis.example/ghidra/v1/", "");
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

const ok = (body: string) => ({ status: 200, body });
const named = (backend: GhidraBackend, name: string) => {
  const found = GhidraTools.tools(backend).find((one) => one.name === name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found;
};
const text = async (answer: Promise<AgentAnswer>) => {
  const given = await answer;
  if (given.kind !== "text") throw new Error("not text");
  return given.text;
};
const hexModule = MODULE.toLowerCase();

describe("GhidraTools' lease and publish", () => {
  // What a review may say to a publish about the registry is why it adds to an entry. Replacing
  // one is no argument of the tool's.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraHostTests.swift#GhidraHostLibraryPlanTests.testAReviewGivesReasonsAndNoDecisionToReplace
  it("takes reasons from a review, and no decision to replace", () => {
    expect(GhidraTools.entryReasons(new AgentArguments({ entry_reasons: { a: "first" } }))).toEqual(
      { a: "first" }
    );
    expect(GhidraTools.entryReasons(new AgentArguments({}))).toEqual({});
    expect(() =>
      GhidraTools.entryReasons(new AgentArguments({ entry_reasons: "not an object" }))
    ).toThrow(AgentToolError);
    expect(() => GhidraTools.entryReasons(new AgentArguments({ entry_reasons: { a: 1 } }))).toThrow(
      AgentToolError
    );
  });

  // A publish answers what it changed: the entries it left as they were are a count, not a list
  // of sixty-five.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/GhidraHostTests.swift#GhidraHostLibraryPlanTests.testAPublishAnswerLeavesOutTheEntriesItDidNotChange
  it("leaves out of a publish's answer the entries it did not change", () => {
    const answer = GhidraTools.compactPublish({
      kind: "json",
      value:
        value(`{"library":{"added":[],"updated":[{"id":"a"}],"unchanged":[{"id":"b"},{"id":"c"}],
        "conflicts":[{"id":"d"}]},"type_conflicts":[]}`),
    });
    const compact = json(answer);
    const library = field(compact, "library");
    expect(field(library, "unchanged")).toBeUndefined();
    expect(field(library, "unchanged_count")).toBe(2);
    expect(list(field(library, "updated"))).toHaveLength(1);
    expect(list(field(library, "conflicts"))).toHaveLength(1);
    expect(list(field(compact, "type_conflicts"))).toHaveLength(0);
    // But one whose reason was not stored is told (upstream's TOOL_CONTRACTS §7.5).
    const told = GhidraTools.compactPublish({
      kind: "json",
      value: value(`{"library":{"unchanged":[{"id":"b"},{"id":"c","dropped":["name_reason"]}]}}`),
    });
    expect(field(json(told), "library")).toEqual({
      unchanged_count: 2,
      unchanged: [{ id: "c", dropped: ["name_reason"] }],
    });
  });

  it("creates by `module`: the hello, what the registry applied, the review and the catalogue", async () => {
    const { asked, backend } = server((method, path) => {
      if (path === `modules/${hexModule}/hello`) {
        return ok(
          `{${identity.replace('"aa"', `"${hexModule}"`)},"functions":12,"unpublished":false,"writes_lost":{"count":2,"next":"ghidra_take"}}`
        );
      }
      if (path === `modules/${hexModule}/library`) {
        return ok(
          '{"entries":3,"applied":[{"address":"0x1"},{"address":"0x2"}],"results":[{"address":"0x3","ok":true}],"edited":[],"declined":[{"id":"e"}]}'
        );
      }
      if (path === "tickets") {
        return ok(
          `{"state":"open","open_remarks":1,"remarks":[{"id":"r1","severity":"major","status":"open","author":"V","function":"F","address":null,"text":"${"ä".repeat(241)}"},{"id":"r2","status":"closed","text":"x"}]}`
        );
      }
      if (method === "POST" && path === "catalog") {
        return ok(
          '{"links":[],"sources":[{"firmware":{"board":"NM-E681"},"by":["walk"]}],"source":{"firmware":null},"next":"1.2","catalogue_version":7}'
        );
      }
      return { status: 404, body: '{"error":"no"}' };
    });
    const answer = await text(
      named(backend, "ghidra_create").run(call("ghidra_create", { module: MODULE }))
    );
    expect(asked.map((one) => [one.method, one.url, one.body])).toEqual([
      ["GET", `https://analysis.example/ghidra/v1/modules/${hexModule}/hello`, ""],
      [
        "POST",
        `https://analysis.example/ghidra/v1/modules/${hexModule}/library`,
        '{"action":"apply"}',
      ],
      [
        "POST",
        "https://analysis.example/ghidra/v1/tickets",
        `{"action":"read","module":"${hexModule}"}`,
      ],
      ["POST", "https://analysis.example/ghidra/v1/catalog", `{"module":"${hexModule}"}`],
    ]);
    expect(asked.every((one) => one.headers.Authorization === "Bearer secret")).toBe(true);
    expect(answer).toBe(
      `{"catalog":{"firmware":{"board":"NM-E681"},"links":[],"source":null,"sources":[{"by":["walk"],"firmware":{"board":"NM-E681"}}]},` +
        '"functions":12,"language":"x86:LE:64:default",' +
        '"library":{"already_applied":2,"declined":1,"entries":3,"results":[{"address":"0x3","ok":true}]},' +
        `"review":{"open_remarks":1,"read":"ghidra_tickets with this module and verbose: true reads the threads","remarks":[{"address":null,"author":"V","function":"F","id":"r1","severity":"major","status":"open","text":"${"ä".repeat(239)}…"}],"state":"open"},` +
        '"unpublished":false,"writes_lost":{"count":2,"next":"ghidra_take"}}'
    );
  });

  it("creates with a warning when the registry cannot apply, beside the server's own, and without what is not there", async () => {
    const { backend } = server((method, path) => {
      if (path.endsWith("/hello")) {
        return ok(
          '{"functions":1,"catalog":null,"ram":{"start":"0x80000","end":"0x83000","from":"family"},' +
            '"warnings":[{"code":"ec_ram_assumed","text":"Compare it."}]}'
        );
      }
      if (path.endsWith("/library")) {
        return { status: 409, body: '{"error":"The registry is busy.","code":"busy"}' };
      }
      if (path === "tickets") return ok('{"state":"none"}');
      throw new Error(`asked ${method} ${path}`);
    });
    expect(
      await text(named(backend, "ghidra_create").run(call("ghidra_create", { module: MODULE })))
    ).toBe(
      '{"catalog":null,"functions":1,"ram":{"end":"0x83000","from":"family","start":"0x80000"},' +
        '"warnings":[{"code":"ec_ram_assumed","text":"Compare it."},' +
        '{"code":"library_settle","text":"The registry is busy."}]}'
    );
  });

  it("takes into work, naming the agent to the board; the lease's answer stands without the board", async () => {
    let board = true;
    const { asked, backend } = server((_method, path) => {
      if (path.startsWith("issues/mine")) return ok("[]");
      if (path.endsWith("/lease")) {
        return ok(
          `{"module":"${hexModule}","holder":"token bench","since":"2026-12-25T08:00:00Z","writes_lost":[{"place":"0x10","kind":"rename","holder":"token bench"}]}`
        );
      }
      if (path === "tickets") {
        return board
          ? ok('{"state":"in_review","open_remarks":0,"remarks":[]}')
          : { status: 500, body: "{}" };
      }
      throw new Error(path);
    });
    const take = named(backend, "ghidra_take");
    expect(
      await text(take.run(call("ghidra_take", { module: MODULE, agent: "Reviewer · bench/1" })))
    ).toBe(
      `{"holder":"token bench","module":"${hexModule}","review":{"open_remarks":0,"state":"in_review"},"since":"2026-12-25T08:00:00Z","writes_lost":[{"holder":"token bench","kind":"rename","place":"0x10"}]}`
    );
    expect(asked.map((one) => [one.method, one.url, one.body])).toEqual([
      ["POST", `https://analysis.example/ghidra/v1/modules/${hexModule}/lease`, ""],
      COUNTED,
      [
        "POST",
        "https://analysis.example/ghidra/v1/tickets",
        `{"action":"reviewer","agent":"Reviewer · bench\\/1","module":"${hexModule}"}`,
      ],
    ]);
    board = false;
    expect(await text(take.run(call("ghidra_take", { module: MODULE })))).toBe(
      `{"holder":"token bench","module":"${hexModule}","since":"2026-12-25T08:00:00Z","writes_lost":[{"holder":"token bench","kind":"rename","place":"0x10"}]}`
    );
    expect(asked[5]?.body).toBe(`{"action":"reviewer","module":"${hexModule}"}`);
  });

  // A take and a done count the reports to confirm, and go through where there are none, or where
  // the count cannot be read.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ToolArgumentChecksTests.swift#ToolArgumentChecksTests.testATakeAndADoneCountTheReportsToConfirm
  it("counts the reports to confirm in a take and a done", async () => {
    for (const [reports, counted] of [
      ['{"awaiting_confirmation":3}', ',"reports_to_confirm":3'],
      ['{"awaiting_confirmation":0}', ""],
      ["[]", ""],
      [undefined, ""],
    ] as const) {
      const { backend } = server((_method, path) => {
        if (path.startsWith("issues/mine")) {
          return reports === undefined ? { status: 500, body: "{}" } : ok(reports);
        }
        return path === "tickets" ? ok('{"state":"none"}') : ok('{"holder":"h"}');
      });
      for (const name of ["ghidra_take", "ghidra_done"]) {
        expect(await text(named(backend, name).run(call(name, { module: MODULE })))).toBe(
          `{"holder":"h"${counted}}`
        );
      }
    }
  });

  it("publishes as `agent`, with the review's reasons, and gives the server's answer and refusal whole", async () => {
    const { asked, backend } = server((_method, path, body) => {
      if (path.includes("dry_run=1")) {
        return {
          status: 503,
          body: '{"error":"busy: the publish by token bench still runs, 41 s so far (exporting). It goes on, and nothing was refused.","code":"publish_running"}',
        };
      }
      return ok(
        `{"revision":5,"unpublished_writes":2,"types_came_along":["EC_RAM"],"kept":{"planned":"t1","ended":"t2","note":"n"},"library":{"unchanged":[{"id":"a"}],"updated":[]},"reasons":${body === "" ? "null" : body}}`
      );
    });
    const publish = named(backend, "ghidra_publish");
    expect(
      await text(
        publish.run(
          call("ghidra_publish", { module: MODULE, entry_reasons: { "edk2-1": "adds the plate" } })
        )
      )
    ).toBe(
      '{"kept":{"ended":"t2","note":"n","planned":"t1"},"library":{"unchanged_count":1,"updated":[]},"reasons":{"entry_reasons":{"edk2-1":"adds the plate"}},"revision":5,"types_came_along":["EC_RAM"],"unpublished_writes":2}'
    );
    expect(
      await text(publish.run(call("ghidra_publish", { module: MODULE, full: true })))
    ).toContain('"library":{"unchanged":[{"id":"a"}],"updated":[]},"reasons":null');
    await expect(
      publish.run(call("ghidra_publish", { module: MODULE, dry_run: true }))
    ).rejects.toThrow(
      new AgentToolError(
        "`publish_running`: busy: the publish by token bench still runs, 41 s so far (exporting). It goes on, and nothing was refused."
      )
    );
    expect(asked.map((one) => [one.method, one.url])).toEqual([
      ["POST", `https://analysis.example/ghidra/v1/modules/${hexModule}/publish?by=agent`],
      ["POST", `https://analysis.example/ghidra/v1/modules/${hexModule}/publish?by=agent`],
      ["POST", `https://analysis.example/ghidra/v1/modules/${hexModule}/publish?dry_run=1`],
    ]);
    expect(asked.map((one) => one.body)).toEqual([
      '{"entry_reasons":{"edk2-1":"adds the plate"}}',
      "",
      "",
    ]);
  });

  it("gives back as `agent`, or discards, and lets a kept project go", async () => {
    const { asked, backend } = server((method) => {
      if (method === "DELETE")
        return ok('{"trashed":"/srv/Trash/M","store_copy_trashed":"/srv/Trash/M.store"}');
      return ok('{"released":true,"kept_in_work":true,"revision":6}');
    });
    const done = named(backend, "ghidra_done");
    expect(await text(done.run(call("ghidra_done", { module: MODULE })))).toBe(
      '{"kept_in_work":true,"released":true,"revision":6}'
    );
    await done.run(call("ghidra_done", { module: MODULE, discard: true }));
    expect(
      await text(named(backend, "ghidra_forget").run(call("ghidra_forget", { module: MODULE })))
    ).toBe('{"store_copy_trashed":"/srv/Trash/M.store","trashed":"/srv/Trash/M"}');
    expect(asked.map((one) => [one.method, one.url, one.body])).toEqual([
      ["POST", `https://analysis.example/ghidra/v1/modules/${hexModule}/release?by=agent`, ""],
      COUNTED,
      [
        "POST",
        `https://analysis.example/ghidra/v1/modules/${hexModule}/release?by=agent&discard=1`,
        "",
      ],
      COUNTED,
      ["DELETE", `https://analysis.example/ghidra/v1/modules/${hexModule}`, ""],
    ]);
  });

  it("sends a publish once: one that times out is not sent again, and says its outcome is not known", async () => {
    const { asked, backend } = server(() => new Error("The request timed out."));
    await expect(
      named(backend, "ghidra_publish").run(call("ghidra_publish", { module: MODULE }))
    ).rejects.toThrow(
      "the analysis server cannot be reached: The request timed out. Whether the server carried the call out is not known: read what it holds before calling it again."
    );
    expect(asked).toHaveLength(1);
  });

  it("refuses a module that is no SHA-256 and asks the server nothing", async () => {
    const { asked, backend } = server(() => ok("{}"));
    for (const name of [
      "ghidra_create",
      "ghidra_publish",
      "ghidra_take",
      "ghidra_done",
      "ghidra_forget",
    ]) {
      await expect(named(backend, name).run(call(name, { module: "ab" }))).rejects.toThrow(
        "`module` is the SHA-256 of the module's bytes: 64 hex digits."
      );
    }
    expect(asked).toEqual([]);
  });
});

describe("GhidraTools.reviewSummary and openedCatalog", () => {
  it("summarises no ticket as nothing, and keeps twenty remarks still to deal with", () => {
    expect(GhidraTools.reviewSummary(encodeUtf8('{"state":"none"}'))).toBeUndefined();
    expect(GhidraTools.reviewSummary(encodeUtf8("not json"))).toBeUndefined();
    const remarks = Array.from({ length: 25 }, (_, index) => ({
      id: `r${index}`,
      status: index % 2 === 0 ? "answered" : "wont_fix",
      text: "t",
    }));
    const summary = GhidraTools.reviewSummary(
      encodeUtf8(JSON.stringify({ state: "open", open_remarks: null, remarks }))
    );
    expect(summary?.open_remarks).toBeNull();
    expect(list(summary?.remarks)).toHaveLength(13);
  });

  it("gives no catalogue with no source and no link, and the first firmware of a source", () => {
    expect(GhidraTools.openedCatalog(encodeUtf8('{"links":[],"sources":[]}'))).toBeUndefined();
    same(
      GhidraTools.openedCatalog(
        encodeUtf8(
          '{"links":[{"id":1}],"sources":[{"firmware":null},{"firmware":"F2"}],"next":"x"}'
        )
      ),
      value(
        '{"links":[{"id":1}],"sources":[{"firmware":null},{"firmware":"F2"}],"firmware":"F2","source":null}'
      )
    );
  });
});

// One tool's run keeps to the server it began with: a change of the server in Settings ▸ Code
// Analysis stops it whole, and the server named after it is asked nothing of it.
describe("GhidraTools' run on one server", () => {
  const CHANGED =
    "The call was stopped: the analysis server or its token changed in Settings ▸ Code Analysis.";

  /** A backend over two servers, A named first; `route` answers A, B records only. */
  function twoServers(
    route: (path: string, request: StoreRequest, change: () => void) => Promise<StoreResponse>
  ) {
    const asked: string[] = [];
    const named = { server: { url: "https://a.example", token: "ta" } };
    let backend: CurrentGhidraBackend;
    const change = () => {
      backend.stopCalls(CHANGED);
      named.server = { url: "https://b.example", token: "tb" };
    };
    backend = new CurrentGhidraBackend(
      async () => named.server,
      async (request) => {
        asked.push(`${request.method} ${request.url}`);
        if (request.url.startsWith("https://b.example")) {
          return {
            status: 200,
            bytes: async () => encodeUtf8("{}"),
            chunks: async function* () {},
          };
        }
        return route(request.url.replace("https://a.example/ghidra/v1/", ""), request, change);
      }
    );
    return { asked, backend };
  }
  const answering = (body: string): StoreResponse => ({
    status: 200,
    bytes: async () => encodeUtf8(body),
    chunks: async function* () {},
  });
  const hanging = (request: StoreRequest): Promise<StoreResponse> =>
    new Promise((_, reject) =>
      request.signal?.addEventListener("abort", () => reject(new Error("aborted")))
    );

  it("ends a create whose server changes during the registry's apply", async () => {
    const { asked, backend } = twoServers(async (path, request, change) => {
      if (path.endsWith("/hello")) return answering('{"functions":1}');
      void Promise.resolve().then(change);
      return hanging(request);
    });
    await expect(
      named(backend, "ghidra_create").run(call("ghidra_create", { module: MODULE }))
    ).rejects.toThrow(
      new AgentToolError(
        `${CHANGED} Whether the server carried the call out is not known: read what it holds before calling it again.`
      )
    );
    expect(asked.filter((one) => one.includes("b.example"))).toEqual([]);
    expect(asked).toHaveLength(2);
  });

  // What comes after the apply reads the board and the catalogue: a read, which says nothing of
  // an outcome.
  it("ends a create whose server changes between two of its requests, saying what was done", async () => {
    const { asked, backend } = twoServers(async (path, _request, change) => {
      if (path.endsWith("/hello")) return answering('{"functions":1}');
      change();
      return answering('{"entries":0}');
    });
    await expect(
      named(backend, "ghidra_create").run(call("ghidra_create", { module: MODULE }))
    ).rejects.toThrow(
      new AgentToolError(
        `The module was opened and the library registry's matches were applied to it before the call ended; what came after was not done: ${CHANGED}`
      )
    );
    expect(asked).toEqual([
      `GET https://a.example/ghidra/v1/modules/${hexModule}/hello`,
      `POST https://a.example/ghidra/v1/modules/${hexModule}/library`,
    ]);
  });

  it("ends a take whose server changes between the lease and the board, saying it was taken", async () => {
    const { asked, backend } = twoServers(async (_path, _request, change) => {
      change();
      return answering('{"holder":"h"}');
    });
    await expect(
      named(backend, "ghidra_take").run(call("ghidra_take", { module: MODULE, agent: "A" }))
    ).rejects.toThrow(
      new AgentToolError(
        `The module was taken into work before the call ended, and its reviewer was not named on the review board: ${CHANGED} The call was not sent: nothing on the server changed.`
      )
    );
    expect(asked).toEqual([`POST https://a.example/ghidra/v1/modules/${hexModule}/lease`]);
  });

  it("says what came after the apply may not have been done when its request may have gone", async () => {
    const { asked, backend } = twoServers(async (path, request, change) => {
      if (path.endsWith("/hello")) return answering('{"functions":1}');
      if (path.endsWith("/library")) return answering('{"entries":0}');
      void Promise.resolve().then(change);
      return hanging(request);
    });
    await expect(
      named(backend, "ghidra_create").run(call("ghidra_create", { module: MODULE }))
    ).rejects.toThrow(
      new AgentToolError(
        `The module was opened and the library registry's matches were applied to it before the call ended; what came after may not have been done: ${CHANGED}`
      )
    );
    expect(asked.filter((one) => one.includes("b.example"))).toEqual([]);
  });

  it("says the reviewer may not have been named when the board's request may have gone", async () => {
    const { asked, backend } = twoServers(async (path, request, change) => {
      if (path.endsWith("/lease")) return answering('{"holder":"h"}');
      if (path.includes("issues/mine")) return answering("[]");
      void Promise.resolve().then(change);
      return hanging(request);
    });
    await expect(
      named(backend, "ghidra_take").run(call("ghidra_take", { module: MODULE, agent: "A" }))
    ).rejects.toThrow(
      new AgentToolError(
        `The module was taken into work before the call ended, and its reviewer may not have been named on the review board: ${CHANGED} Whether the server carried the call out is not known: read what it holds before calling it again.`
      )
    );
    expect(asked).toEqual([
      `POST https://a.example/ghidra/v1/modules/${hexModule}/lease`,
      `GET https://a.example/ghidra/v1/${COUNT}`,
      "POST https://a.example/ghidra/v1/tickets",
    ]);
  });

  it("sends the next run to the server named then", async () => {
    const { asked, backend } = twoServers(async (_path, _request, change) => {
      change();
      return answering('{"holder":"h"}');
    });
    await named(backend, "ghidra_take")
      .run(call("ghidra_take", { module: MODULE }))
      .catch(() => undefined);
    await named(backend, "ghidra_forget").run(call("ghidra_forget", { module: MODULE }));
    expect(asked.at(-1)).toBe(`DELETE https://b.example/ghidra/v1/modules/${hexModule}`);
  });
});
