import { describe, expect, it } from "vitest";
import { AgentSchema } from "@/core/agent/agentArguments";
import { AgentHost, APP_ANSWER_BOUND, describeTool, shellService } from "@/core/agent/agentHost";
import { AgentCancelled, type AgentTool, agentTool, jsonAnswer } from "@/core/agent/agentTool";
import { type Json, jsonText, parseJson } from "@/core/agent/json";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

const info = { name: "byteripper", version: "1.0" };

const echo: AgentTool = agentTool({
  name: "echo",
  description: "Says back what it is given.",
  inputSchema: AgentSchema.object({ text: AgentSchema.string("What to say.") }, ["text"]),
  run: async (call) => jsonAnswer({ said: call.arguments.string("text") }),
});

/** A host with one adopted connection, and what was written to it. */
function adopted(): { host: AgentHost; written: Json[]; say: (message: Json) => void } {
  const host = new AgentHost();
  const written: Json[] = [];
  host.adopt(1, (line) => written.push(parseJson(decodeUtf8(line).trimEnd())));
  const say = (message: Json) => host.receive(1, encodeUtf8(`${jsonText(message)}\n`));
  return { host, written, say };
}

const listTools = (id: number): Json => ({ jsonrpc: "2.0", id, method: "tools/list" });
const initialize: Json = {
  jsonrpc: "2.0",
  id: 0,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t" } },
};

const toolNames = (answer: Json | undefined): string[] =>
  ((answer as { result: { tools: { name: string }[] } }).result.tools ?? []).map((one) => one.name);

const listChanged = (written: readonly Json[]) =>
  written.filter(
    (one) => (one as { method?: string }).method === "notifications/tools/list_changed"
  );

describe("AgentHost.serve", () => {
  it("hands new tools to a connection already open, and tells its client the list changed", async () => {
    const { host, written, say } = adopted();
    say(initialize);
    say(listTools(1));
    await Promise.resolve();
    expect(toolNames(written.find((one) => (one as { id?: number }).id === 1))).toEqual([]);

    host.serve({ info, instructions: "", tools: [echo] });
    expect(listChanged(written)).toHaveLength(1);

    say(listTools(2));
    await Promise.resolve();
    expect(toolNames(written.find((one) => (one as { id?: number }).id === 2))).toEqual(["echo"]);
  });

  // The account's level changes: the tools appear and go in the session that is open, the pages'
  // and the service's own alike, before any page has described its own too.
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheAgentsToolsFollowTheAccountsLevel
  it("lists the tools of the code by the account's level, as it changes", async () => {
    const named = (name: string): AgentTool => ({ ...echo, name });
    const core = shellService(
      { call: () => undefined, cancel: () => undefined },
      () => undefined,
      [named("ghidra_publish"), named("ghidra_issues")],
      info,
      undefined,
      { kind: "unknown" }
    );
    const written: Json[] = [];
    core.host.adopt(1, (line) => written.push(parseJson(decodeUtf8(line).trimEnd())));
    let id = 0;
    const ask = async (method: string, params?: Json): Promise<Json | undefined> => {
      id += 1;
      const message = { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
      core.host.receive(1, encodeUtf8(`${jsonText(message as Json)}\n`));
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
      return written.find((one) => (one as { id?: number }).id === id);
    };
    const list = async () => toolNames(await ask("tools/list"));
    await ask("initialize", (initialize as { params: Json }).params);
    expect(await list()).toEqual([]);
    core.offer({
      info,
      instructions: "",
      tools: [describeTool(named("documents")), describeTool(named("code_query"))],
    });
    expect(await list()).toEqual(["documents"]);
    core.setAccess({ kind: "told", tools: "reading" });
    expect(await list()).toEqual(["documents", "code_query", "ghidra_issues"]);
    const refused = await ask("tools/call", { name: "ghidra_publish", arguments: {} });
    expect(jsonText(refused as Json)).toContain("ghidra_publish is not available: the account");
    core.setAccess({ kind: "told", tools: "review" });
    expect(await list()).toEqual(["documents", "code_query", "ghidra_publish", "ghidra_issues"]);
    expect(listChanged(written)).toHaveLength(3);
    // The same level again is no change.
    core.setAccess({ kind: "told", tools: "review" });
    expect(listChanged(written)).toHaveLength(3);
  });

  it("does not tell a client again when the same tools are offered again", () => {
    const { host, written, say } = adopted();
    say(initialize);
    host.serve({ info, instructions: "", tools: [echo] });
    host.serve({ info, instructions: "", tools: [echo] });
    expect(listChanged(written)).toHaveLength(1);
  });

  it("tells a connection that has not spoken nothing, and answers it with the new tools", async () => {
    const { host, written, say } = adopted();
    host.serve({ info, instructions: "", tools: [echo] });
    expect(written).toEqual([]);
    say(initialize);
    say(listTools(1));
    await Promise.resolve();
    expect(toolNames(written.find((one) => (one as { id?: number }).id === 1))).toEqual(["echo"]);
  });
});

describe("AgentHost.usageCalls", () => {
  const call = (id: number, tool: string, client: string | undefined, running = false) => ({
    id,
    started: new Date(0),
    client,
    tool,
    arguments: {},
    durationMilliseconds: 1,
    finished: new Date(0),
    answerBytes: 0,
    outcome: running ? ({ kind: "running" } as const) : ({ kind: "answered" } as const),
  });

  // @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.record
  it("counts finished calls by tool and the client's kind, and starts again once taken", () => {
    const host = new AgentHost();
    host.record(call(1, "read", "claude-code", true));
    host.record(call(1, "read", "claude-code"));
    host.record(call(2, "read", "Claude Code"));
    host.record(call(3, "uefi_find", "my-own-client"));
    expect(host.usageCalls()).toEqual([
      { tool: "read", client: "claude-code", calls: 2 },
      { tool: "uefi_find", client: "other", calls: 1 },
    ]);
    expect(host.usageCalls()).toEqual([]);
  });
});

describe("shellService's own tools", () => {
  const routed: string[] = [];
  const transport = {
    call: (_runner: string, call: { tool: string }) => routed.push(call.tool),
    cancel: () => undefined,
  };
  const described = (name: string) => ({
    name,
    description: `The page's ${name}.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnly: true, destructive: false, idempotent: true },
  });
  const pages = (...names: string[]) => ({
    info,
    instructions: "The pages'.",
    tools: names.map(described),
  });
  const callTool = (id: number, name: string, args: Json = {}): Json => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  });

  /** The service with `own`, one connection adopted, and what was written to it. */
  function service(own: AgentTool[]) {
    routed.length = 0;
    const core = shellService(transport, () => undefined, own, info);
    const written: Json[] = [];
    core.host.adopt(1, (line) => written.push(parseJson(decodeUtf8(line).trimEnd())));
    const say = (message: Json) => core.host.receive(1, encodeUtf8(`${jsonText(message)}\n`));
    const answer = async (id: number) => {
      for (let turn = 0; turn < 200; turn++) {
        const found = written.find((one) => (one as { id?: number }).id === id);
        if (found !== undefined)
          return found as {
            result: { content: { text: string }[]; isError?: boolean; tools: { name: string }[] };
          };
        await Promise.resolve();
      }
      throw new Error(`no answer to ${id}`);
    };
    say(initialize);
    return { ...core, written, say, answer };
  }

  it("lists its own tools with no window open, and runs them here", async () => {
    const { say, answer } = service([echo]);
    say(listTools(1));
    expect(toolNames(await answer(1))).toEqual(["echo"]);
    say(callTool(2, "echo", { text: "here" }));
    expect(JSON.parse((await answer(2)).result.content[0]?.text ?? "")).toEqual({ said: "here" });
    expect(routed).toEqual([]);
  });

  it("gives one list: the pages' tools, then its own, no name twice", async () => {
    const { offer, say, answer, written } = service([echo]);
    offer(pages("documents", "echo", "documents", "read"));
    expect(listChanged(written)).toHaveLength(1);
    say(listTools(1));
    expect(toolNames(await answer(1))).toEqual(["documents", "echo", "read"]);
    // The service's own `echo` answers in the page's place, never sent to a window.
    say(callTool(2, "echo", { text: "own" }));
    expect(JSON.parse((await answer(2)).result.content[0]?.text ?? "")).toEqual({ said: "own" });
    expect(routed).toEqual([]);
  });

  it("keeps its own tools when the pages describe theirs again, or none", async () => {
    const { offer, say, answer } = service([echo]);
    offer(pages("documents"));
    offer(pages());
    say(listTools(1));
    expect(toolNames(await answer(1))).toEqual(["echo"]);
  });

  it("refuses an argument the schema does not name, and runs nothing", async () => {
    let ran = 0;
    const counted: AgentTool = {
      ...describeTool(echo),
      run: async () => {
        ran += 1;
        return jsonAnswer({});
      },
    };
    const { say, answer } = service([counted]);
    say(callTool(1, "echo", { text: "a", txet: "b" }));
    const refused = (await answer(1)).result;
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toBe("`echo` takes no argument `txet`. It takes: text.");
    expect(ran).toBe(0);
  });

  it("tells a refusal made by another file's AgentToolError as the tool's words", async () => {
    const foreign: AgentTool = {
      ...describeTool(echo),
      run: async () => {
        const error = new Error("Modules are reviewed on an analysis server.");
        error.name = "AgentToolError";
        throw error;
      },
    };
    const { say, answer, host } = service([foreign]);
    say(callTool(1, "echo", { text: "a" }));
    const refused = (await answer(1)).result;
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toBe("Modules are reviewed on an analysis server.");
    expect(host.logState().log.at(-1)?.outcome).toEqual({
      kind: "toolError",
      message: "Modules are reviewed on an analysis server.",
    });
  });

  it("ends a call its client cancels, and logs it cancelled, by the tool's name", async () => {
    let started = false;
    const waits: AgentTool = {
      ...describeTool(echo),
      run: async (call) => {
        started = true;
        while (!call.signal.aborted) await Promise.resolve();
        const error = new Error("The call was cancelled.");
        error.name = "AgentCancelled";
        throw error;
      },
    };
    const { say, host, written } = service([waits]);
    say(callTool(1, "echo", { text: "a" }));
    for (let turn = 0; turn < 50 && !started; turn++) await Promise.resolve();
    expect(started).toBe(true);
    say({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } });
    for (let turn = 0; turn < 200; turn++) {
      if (host.logState().log.at(-1)?.outcome.kind === "cancelled") break;
      await Promise.resolve();
    }
    expect(host.logState().log.at(-1)?.outcome).toEqual({ kind: "cancelled" });
    expect(Object.keys(host.logState().toolStats)).toEqual(["echo"]);
    expect(written.some((one) => (one as { id?: number }).id === 1)).toBe(false);
  });

  it("ends a call when its client goes", async () => {
    let ended = false;
    const waits: AgentTool = {
      ...describeTool(echo),
      run: async (call) => {
        while (!call.signal.aborted) await Promise.resolve();
        ended = true;
        throw new AgentCancelled();
      },
    };
    const { say, host } = service([waits]);
    say(callTool(1, "echo", { text: "a" }));
    await Promise.resolve();
    host.release(1);
    for (let turn = 0; turn < 50 && !ended; turn++) await Promise.resolve();
    expect(ended).toBe(true);
  });

  it("holds its answers to the service's bound", async () => {
    const big: AgentTool = {
      ...describeTool(echo),
      run: async () => jsonAnswer({ text: "x".repeat(APP_ANSWER_BOUND + 1) }),
    };
    const { say, answer, host } = service([big]);
    say(callTool(1, "echo", { text: "a" }));
    expect((await answer(1)).result.isError).toBe(true);
    expect(host.logState().log.at(-1)?.outcome).toEqual({ kind: "overBound" });
  });
  it("tells a cancel the client did not ask for as a refusal, in its whole words", async () => {
    const words = "The call was cancelled. Whether the server carried the call out is not known.";
    const foreign: AgentTool = {
      ...describeTool(echo),
      run: async () => {
        const error = new Error(words);
        error.name = "GhidraCallCancelled";
        throw error;
      },
    };
    const { say, answer, host } = service([foreign]);
    say(callTool(1, "echo", { text: "a" }));
    const refused = (await answer(1)).result;
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toBe(words);
    expect(host.logState().log.at(-1)?.outcome).toEqual({ kind: "toolError", message: words });
  });

  it("gives the analysis server's refusal as the tool's words, its code first", async () => {
    const foreign: AgentTool = {
      ...describeTool(echo),
      run: async () => {
        const error = Object.assign(new Error("A publish is running."), {
          code: "publish_running",
        });
        error.name = "GhidraHostError";
        throw error;
      },
    };
    const { say, answer } = service([foreign]);
    say(callTool(1, "echo", { text: "a" }));
    expect((await answer(1)).result.content[0]?.text).toBe(
      "`publish_running`: A publish is running."
    );
  });

  it("tells a tool waiting on something else that its call was withdrawn", async () => {
    let heard = 0;
    const waits: AgentTool = {
      ...describeTool(echo),
      run: (call) =>
        new Promise((_resolve, reject) => {
          call.signal.addEventListener?.("abort", () => {
            heard += 1;
            reject(call.signal.reason);
          });
        }),
    };
    const { say, host } = service([waits]);
    say(callTool(1, "echo", { text: "a" }));
    await Promise.resolve();
    say({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } });
    for (let turn = 0; turn < 200; turn++) {
      if (host.logState().log.at(-1)?.outcome.kind === "cancelled") break;
      await Promise.resolve();
    }
    expect(heard).toBe(1);
    expect(host.logState().log.at(-1)?.outcome).toEqual({ kind: "cancelled" });
  });

  it("gives no instructions before a page has any", async () => {
    const { written, offer } = service([echo]);
    const initialized = written.find((one) => (one as { id?: number }).id === 0) as {
      result: { instructions?: string };
    };
    expect(initialized.result).not.toHaveProperty("instructions");
    offer(pages("documents"));
  });
});
