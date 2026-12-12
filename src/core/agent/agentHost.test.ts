import { describe, expect, it } from "vitest";
import { AgentSchema } from "@/core/agent/agentArguments";
import { AgentHost } from "@/core/agent/agentHost";
import { type AgentTool, agentTool, jsonAnswer } from "@/core/agent/agentTool";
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
