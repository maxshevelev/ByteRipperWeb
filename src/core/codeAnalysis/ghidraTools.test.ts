import { describe, expect, it } from "vitest";
import { AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import { type AgentCall, AgentToolError, CancelSource, READ_ONLY } from "@/core/agent/agentTool";
import type { GhidraBackend } from "@/core/codeAnalysis/ghidraBackend";
import { GhidraHostError } from "@/core/codeAnalysis/ghidraBackend";
import {
  encodedGhidraValue,
  type GhidraAnswer,
  type GhidraTool,
  GhidraTools,
  type GhidraValue,
} from "@/core/codeAnalysis/ghidraTools";
import { readJSON } from "@/core/codeAnalysis/json";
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

  it("serves the reads in upstream's order, each compact by default", () => {
    const tools = GhidraTools.tools(recording(() => encodeUtf8("{}")).backend);
    expect(tools.map((one) => one.name)).toEqual([
      "ghidra_modules",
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
