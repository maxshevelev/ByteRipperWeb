import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { type AgentCall, AgentToolError, CancelSource } from "@/core/agent/agentTool";
import { type Json, member } from "@/core/agent/json";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CurrentGhidraBackend } from "@/core/codeAnalysis/ghidraBackend";
import { AgentGhidraTools, GhidraNodeOpen } from "@/core/codeAnalysis/ghidraNodeOpen";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import type { StoreRequest } from "@/core/codeAnalysis/remoteStore";
import { encodeUtf8 } from "@/core/text/utf";
import { compress } from "@/firmware/compression/firmwareCompression";
import * as Test from "@/firmware/testing/testImage";
import { ghidraNodeImageHere } from "@/state/agent/ghidraNodeImageHere";
import { closeFirmware } from "@/state/firmwareStore";
import { setUpFirmwareAgent } from "@/state/testing/firmwareAgent";
import { closePane, paneState } from "@/state/workspaceStore";

/**
 * `ghidra_create` by a node, end to end in one thread: the main process's half
 * (`AgentGhidraTools`) over this window's (`ghidraNodeImageHere`), the window's tree read by the
 * real firmware worker. What only the shell can add — the call crossing to the window and back —
 * is the desktop's test (`desktop/test/ghidraTools.test.cjs`).
 *
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests
 */

const agent = setUpFirmwareAgent();
const { call, open } = agent;

const MODULE = teModule();
const DIGEST = SHA256Digest.of(MODULE);

/** A volume holding `CpuPei`, a PEIM whose TE image is `MODULE`. */
// @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.image
const image = () =>
  Test.image({
    volume: Test.volume({
      files: [
        Test.sectionedFile({
          type: 0x06,
          sections: [Test.section({ type: 0x12, body: MODULE }), Test.nameSection("CpuPei")],
        }),
      ],
    }),
  });

/** The same PEIM with its sections in an LZMA section: a part of it holds the image. */
function compressedImage(): Uint8Array {
  const inner = Test.section({ type: 0x12, body: MODULE });
  const stream = compress(inner, { variant: "LZMA" });
  const compressed = Test.section({
    type: 0x01,
    body: stream,
    extra: Uint8Array.from([...u32(inner.length), 0x02]),
  });
  return Test.image({
    volume: Test.volume({
      files: [
        Test.sectionedFile({ type: 0x06, sections: [compressed, Test.nameSection("CpuPei")] }),
      ],
    }),
  });
}
const u32 = (value: number) => [0, 8, 16, 24].map((shift) => (value >>> shift) & 0xff);

/** The analysis server, every request recorded. */
function server() {
  const requests: StoreRequest[] = [];
  const backend = new CurrentGhidraBackend(
    async () => ({ url: "https://analysis.invalid", token: "t" }),
    async (request) => {
      requests.push(request);
      const body = request.url.includes("/ghidra/v1/modules?")
        ? `{"module":"${SHA256Digest.of(request.body ?? new Uint8Array()).hex}","functions":"2","catalog":null}`
        : '{"entries":0}';
      return {
        status: 200,
        bytes: async () => encodeUtf8(body),
        chunks: async function* () {
          yield encodeUtf8(body);
        },
      };
    }
  );
  return { backend, requests };
}

/** `ghidra_create` as the shell's service runs it, its window this one. */
function create(backend: CurrentGhidraBackend) {
  const tool = AgentGhidraTools.tools(
    backend,
    GhidraNodeOpen.windows((_tool, values, signal) =>
      ghidraNodeImageHere(agent.service.desk, new AgentArguments(values), signal)
    )
  ).find((one) => one.name === "ghidra_create");
  if (tool === undefined) throw new Error("no ghidra_create");
  return (values: { [key: string]: Json }, source = new CancelSource()) => {
    const run: AgentCall = {
      tool: "ghidra_create",
      arguments: new AgentArguments(values),
      progress: () => undefined,
      signal: source.signal,
    };
    return tool.run(run);
  };
}

/** The id of the first TE image `uefi_find` lists in `document`. */
async function teNode(document?: string): Promise<string> {
  const found = await call("uefi_find", {
    name: "TE image",
    ...(document === undefined ? {} : { document }),
  });
  const id = member((member(found.json, "matches") as Json[] | undefined)?.[0] ?? null, "id");
  if (typeof id !== "string") throw new Error(`no TE image: ${found.text}`);
  return id;
}

const created = (requests: readonly StoreRequest[]) =>
  requests.find((one) => one.url.includes("/ghidra/v1/modules?"));

/** The create's query, by name. */
function query(request: StoreRequest | undefined): Record<string, string> {
  const text = request?.url.split("?")[1] ?? "";
  return Object.fromEntries(
    text
      .split("&")
      .filter((pair) => pair !== "")
      .map((pair) => {
        const [name = "", value = ""] = pair.split("=");
        return [name, decodeURIComponent(value)];
      })
  );
}

describe("ghidra_create by a node of an open dump", () => {
  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testGhidraOpenSendsTheNodesImageToTheAnalysisServer
  // @upstream-differs the node is found by `uefi_find`, not by `code_modules` over a stored
  // analysis; the server is a recorded transport, not an HTTP server
  it("sends the node's image to the analysis server Settings name", async () => {
    const bytes = image();
    open(bytes, "a", "front.bin");
    const node = await teNode();
    const { backend, requests } = server();
    const answer = await create(backend)({ node });
    const opened = JSON.parse(answer.kind === "text" ? answer.text : "{}") as {
      [key: string]: Json;
    };
    const sent = created(requests);
    expect([...(sent?.body ?? [])], "the node's image is what went to the server").toEqual([
      ...MODULE,
    ]);
    expect(opened.module).toBe(DIGEST.hex);
    expect(opened.document, "the answer names the document it read").toBe("d1");
    const fields = query(sent);
    expect(fields.node).toBe(node);
    expect(fields.name).toBe("CpuPei");
    // Field by field: the document and the dump by the file's name, the dump's SHA-256 of the
    // whole document, and its composition first.
    expect(fields).toEqual({
      name: "CpuPei",
      document: "front.bin",
      node,
      dump_sha256: SHA256Digest.of(bytes).hex,
      dump_file: "front.bin",
    });
    expect(requests[0]?.url).toBe("https://analysis.invalid/ghidra/v1/catalog/composition");
  });

  it("sends the bytes as they are when it is called, unsaved edits included", async () => {
    const bytes = image();
    open(bytes, "a", "front.bin");
    const node = await teNode();
    agent.service.setEditsAllowed(true);
    // A byte of the image's code, past its header.
    const at = bytes.findIndex((_, index) => bytes[index] === 0x56 && bytes[index + 1] === 0x5a);
    const written = await call("write", {
      offset: `0x${(at + 0x80).toString(16)}`,
      bytes: "C3",
      label: "Patch",
    });
    expect(written.isError, written.text).toBe(false);
    const { backend, requests } = server();
    await create(backend)({ node });
    const expected = MODULE.slice();
    expected[0x80] = 0xc3;
    expect([...(created(requests)?.body ?? [])]).toEqual([...expected]);
    const document = paneState("a")?.document;
    expect(query(created(requests)).dump_sha256).toBe(
      SHA256Digest.of(await (document ?? { read: async () => bytes }).read(0, bytes.length)).hex
    );
  });

  it("never sends a folder's name: two files of one name, and a part", async () => {
    open(image(), "a", "same.bin");
    open(compressedImage(), "b", "same.bin");
    const { backend, requests } = server();
    await create(backend)({ node: await teNode("d1"), document: "d1" });
    expect(query(created(requests)).document).toBe("same.bin");
    expect(query(created(requests)).dump_file).toBe("same.bin");

    // A part never saved: a section's decompressed bytes, named by the window.
    const found = await call("uefi_find", { document: "d2", name: "LZMA compressed section" });
    const section = member((member(found.json, "matches") as Json[])[0] ?? null, "id") as string;
    const part = await call("open_part", { document: "d2", node: section, part: "decompressed" });
    expect(part.isError, part.text).toBe(false);
    const id = member(part.json, "document") as string;
    const inPart = server();
    await create(inPart.backend)({ node: await teNode(id), document: id });
    const fields = query(created(inPart.requests));
    expect([...(created(inPart.requests)?.body ?? [])]).toEqual([...MODULE]);
    for (const value of Object.values(fields)) expect(value).not.toMatch(/[\\/]/u);
    expect(fields.document).toBe(fields.dump_file);
    // The window says which documents are parts, whose names are the tree's; a file is not one.
    const told = async (document: string) =>
      (
        (await ghidraNodeImageHere(
          agent.service.desk,
          new AgentArguments({ node: await teNode(document), document }),
          new CancelSource().signal
        )) as { document: unknown }
      ).document;
    expect(await told(id)).toEqual({ id, fileName: expect.any(String), part: true });
    expect(await told("d1")).toEqual({ id: "d1", fileName: "same.bin" });
  });

  it("refuses a node that is not an image, and a document of no window here", async () => {
    open(image(), "a", "front.bin");
    const { backend, requests } = server();
    await expect(create(backend)({ node: "0" })).rejects.toThrow(
      'Node 0 is not a PE32 or TE image, nor an EC firmware image: `uefi_find` with name "PE32 image" or "TE image" lists those.'
    );
    await expect(create(backend)({ node: "0", document: "d9" })).rejects.toThrow(AgentToolError);
    expect(created(requests)).toBeUndefined();
  });

  it("refuses when the document is closed while its tree is read", async () => {
    open(image(), "a", "front.bin");
    const node = await teNode();
    // The worker is asked and never answers; the document closes meanwhile.
    let asked = false;
    agent.answerInstead((request) => {
      if (request.kind !== "agentUefi" || request.query !== "ghidra_node_image") return undefined;
      asked = true;
      return { kind: "unheard" };
    });
    const { backend, requests } = server();
    const run = create(backend)({ node });
    for (let tries = 0; tries < 200 && !asked; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(asked).toBe(true);
    // The pane's tree goes with its document, and what was asked of it is answered.
    closeFirmware("a");
    closePane("a");
    await expect(run).rejects.toThrow("The document was closed before the tree answered.");
    expect(created(requests)).toBeUndefined();
  });
});
