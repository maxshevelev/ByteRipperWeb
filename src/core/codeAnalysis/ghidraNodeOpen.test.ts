import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import {
  type AgentCall,
  AgentCancelled,
  type AgentTool,
  CancelSource,
} from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { CatalogComposition } from "@/core/codeAnalysis/catalog";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { bareFileName, CurrentGhidraBackend } from "@/core/codeAnalysis/ghidraBackend";
import {
  AgentGhidraTools,
  documentName,
  GHIDRA_NODE_IMAGE,
  type GhidraNodeDocuments,
  type GhidraNodeFound,
  GhidraNodeOpen,
} from "@/core/codeAnalysis/ghidraNodeOpen";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import type { StoreRequest, StoreResponse } from "@/core/codeAnalysis/remoteStore";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";
import { syntheticECImage } from "@/firmware/testing/ecImages";

/**
 * `ghidra_create` by a node, the main process's half: what goes to the analysis server for a
 * node of an open dump, field by field, and the refusals, the window asked for nothing before
 * there is a server to send to.
 *
 * @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentDocumentsTests
 */

const call = (values: { [key: string]: Json } = {}, source = new CancelSource()): AgentCall => ({
  tool: "ghidra_create",
  arguments: new AgentArguments(values),
  progress: () => undefined,
  signal: source.signal,
});

const MODULE = teModule();
const DIGEST = SHA256Digest.of(MODULE);
const DUMP = SHA256Digest.of(encodeUtf8("the dump"));
const COMPOSITION = CatalogComposition.make(DUMP, "uefi", 1, [
  {
    module: DIGEST,
    name: "CpuPei",
    kind: "PEIM",
    path: ["Volume", "CpuPei", "TE image"],
    occurrence: [0, 0, 0],
    guid: "03020100-0504-0706-0809-0A0B0C0D0E0F",
  },
]);

/** What the window answers, as it crosses: the composition as its JSON. */
const answered = (fileName: string, image = MODULE) => ({
  image,
  name: "CpuPei",
  document: { id: "d3", fileName },
  reading: {
    dump: DUMP.hex,
    composition: JSON.parse(decodeUtf8(CatalogComposition.encoded(COMPOSITION))) as Json,
  },
});

const answering = (body: string, status = 200): StoreResponse => ({
  status,
  bytes: async () => encodeUtf8(body),
  chunks: async function* () {
    yield encodeUtf8(body);
  },
});

/** A server named in the settings, every request recorded; `respond` answers it. */
function server(
  respond: (path: string, request: StoreRequest) => StoreResponse | Promise<StoreResponse> = (
    path
  ) =>
    path.startsWith("modules?")
      ? answering(`{"module":"${DIGEST.hex}","functions":2,"catalog":null}`)
      : answering('{"entries":0}')
) {
  const requests: StoreRequest[] = [];
  const named: { server: { url: string; token: string } | undefined } = {
    server: { url: "https://analysis.invalid", token: "t" },
  };
  const backend = new CurrentGhidraBackend(
    async () => named.server,
    async (request) => {
      requests.push(request);
      return respond(request.url.replace(/^https:\/\/[^/]+\/ghidra\/v1\//u, ""), request);
    }
  );
  return { backend, requests, named };
}

/** The window: what it is asked, and its answer. */
function windows(answer: (values: { readonly [key: string]: Json }) => Promise<unknown>) {
  const asked: { tool: string; values: { readonly [key: string]: Json } }[] = [];
  const documents = GhidraNodeOpen.windows(async (tool, values) => {
    asked.push({ tool, values });
    return answer(values);
  });
  return { asked, documents };
}

const create = (backend: CurrentGhidraBackend, documents: GhidraNodeDocuments): AgentTool => {
  const tool = AgentGhidraTools.tools(backend, documents).find(
    (one) => one.name === "ghidra_create"
  );
  if (tool === undefined) throw new Error("no ghidra_create");
  return tool;
};

/** A request's query, by name, as the server reads it. */
function query(request: StoreRequest | undefined): Record<string, string> {
  const text = request?.url.split("?")[1] ?? "";
  const pairs = text === "" ? [] : text.split("&").map((pair) => pair.split("="));
  return Object.fromEntries(
    pairs.map(([name = "", value = ""]) => [name, decodeURIComponent(value)])
  );
}

const text = (answer: { kind: string; text?: string }): string => answer.text ?? "";

describe("ghidra_create by a node", () => {
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentDocumentsTests.testGhidraOpenIsReplacedNotAdded
  it("is in the list once, and it is the one by a node", () => {
    const { backend } = server();
    const { documents } = windows(async () => undefined);
    const tools = GhidraNodeOpen.tools(backend, documents, "Opens by node.", "The dump.");
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size, "two tools of one name").toBe(names.length);
    const open = tools.find((tool) => tool.name === "ghidra_create");
    if (open === undefined) throw new Error("no ghidra_create");
    expect(open.description).toBe("Opens by node.");
    const properties = (open.inputSchema as { properties: { [key: string]: Json } }).properties;
    expect(properties.node).toBeDefined();
    expect(properties.image).toBeUndefined();
    expect(Object.keys(properties).sort()).toEqual(["document", "module", "name", "node"]);
  });

  it("refuses two ways of naming the module, in upstream's words, asking nothing", async () => {
    const { backend, requests } = server();
    const { asked, documents } = windows(async () => answered("board.bin"));
    const tool = create(backend, documents);
    await expect(tool.run(call({ node: "0.1", module: DIGEST.hex }))).rejects.toThrow(
      "Give `node` (with its `document`), or `module`, not both."
    );
    for (const extra of [{ document: "d1" }, { name: "X" }]) {
      await expect(tool.run(call({ module: DIGEST.hex, ...extra }))).rejects.toThrow(
        "A module opened by `module` has its name and its document already: give `module` alone."
      );
    }
    expect(asked).toEqual([]);
    expect(requests).toEqual([]);
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testGhidraOpenSendsTheNodesImageToTheAnalysisServer
  it("with no server named, refuses as every ghidra_ tool does, before the window is asked", async () => {
    const { backend, named, requests } = server();
    named.server = undefined;
    const { asked, documents } = windows(async () => answered("board.bin"));
    const tools = AgentGhidraTools.tools(backend, documents);
    const refusal = async (name: string, values: { [key: string]: Json }) => {
      const tool = tools.find((one) => one.name === name);
      try {
        await tool?.run({ ...call(values), tool: name });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      throw new Error(`${name} answered`);
    };
    const modules = await refusal("ghidra_modules", {});
    expect(modules).toContain("Settings ▸ Code Analysis");
    expect(await refusal("ghidra_create", { node: "0.1" })).toBe(modules);
    expect(await refusal("ghidra_create", { module: DIGEST.hex })).toBe(modules);
    expect(asked, "the window was asked nothing").toEqual([]);
    expect(requests).toEqual([]);
  });

  // @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testGhidraOpenSendsTheNodesImageToTheAnalysisServer
  it("sends the node's image, its name, the document and the dump, field by field", async () => {
    const { backend, requests } = server();
    const { asked, documents } = windows(async () => answered("board.bin"));
    const answer = await create(backend, documents).run(
      call({ node: "0.6.1", document: "d3", name: "Pei" })
    );
    expect(asked).toEqual([
      { tool: GHIDRA_NODE_IMAGE, values: { node: "0.6.1", origin: true, document: "d3" } },
    ]);
    const [composition, created] = requests;
    expect(composition?.url).toBe("https://analysis.invalid/ghidra/v1/catalog/composition");
    expect(decodeUtf8(composition?.body ?? new Uint8Array())).toBe(
      decodeUtf8(CatalogComposition.encoded(COMPOSITION))
    );
    expect(created?.url.split("?")[0]).toBe("https://analysis.invalid/ghidra/v1/modules");
    expect([...(created?.body ?? [])], "the node's image is what went").toEqual([...MODULE]);
    expect(query(created)).toEqual({
      name: "Pei",
      document: "board.bin",
      node: "0.6.1",
      dump_sha256: DUMP.hex,
      dump_file: "board.bin",
    });
    const value = JSON.parse(text(answer)) as { [key: string]: Json };
    expect(value.module).toBe(DIGEST.hex);
    expect(value.document, "the answer names the document it read").toBe("d3");
    // The registry's apply is asked by the module's identity.
    expect(requests[2]?.url).toBe(
      `https://analysis.invalid/ghidra/v1/modules/${DIGEST.hex}/library`
    );
  });

  it("names the module after its file when no name is given", async () => {
    const { backend, requests } = server();
    const { documents } = windows(async () => answered("board.bin"));
    await create(backend, documents).run(call({ node: "0.6.1" }));
    expect(query(requests.find((one) => one.url.includes("/modules?"))).name).toBe("CpuPei");
  });

  it("names the document and the dump by the file's name alone, never a folder", async () => {
    for (const [given, sent] of [
      ["board.bin", "board.bin"],
      ["dumps/board.bin", "board.bin"],
      ["/home/bench/dumps/board.bin", "board.bin"],
      ["C:\\Users\\bench\\Dumps\\board.bin", "board.bin"],
      ["\\\\server\\share\\board.bin", "board.bin"],
      ["Project/Dumps\\board.bin", "board.bin"],
    ] as const) {
      const { backend, requests } = server();
      const { documents } = windows(async () => answered(given));
      await create(backend, documents).run(call({ node: "0.6.1" }));
      const created = query(requests.find((one) => one.url.includes("/modules?")));
      expect(created.document, given).toBe(sent);
      expect(created.dump_file, given).toBe(sent);
      for (const request of requests) {
        expect(request.url, given).not.toMatch(/bench|Users|Dumps|share|Project|%2F|%5C/u);
      }
    }
  });

  // @web-only a part's name is the tree's, so its "/" is a word of it, not a folder
  it("names a part by its whole name, its separators replaced, and a file by its name alone", async () => {
    for (const [given, part, sent] of [
      ["PCH/CPU map", true, "PCH-CPU map"],
      ["Volume\\Free space", true, "Volume-Free space"],
      ["PCH/CPU map", false, "CPU map"],
    ] as const) {
      const { backend, requests } = server();
      const found = answered(given);
      const { documents } = windows(async () => ({
        ...found,
        document: { ...found.document, part },
      }));
      await create(backend, documents).run(call({ node: "0.6.1" }));
      const created = query(requests.find((one) => one.url.includes("/modules?")));
      expect(created.document, given).toBe(sent);
      expect(created.dump_file, given).toBe(sent);
    }
    expect(documentName({ id: "d3", fileName: "/", part: true })).toBe("-");
    expect(documentName({ id: "d3", fileName: "", part: true })).toBeUndefined();
    expect(() =>
      GhidraNodeOpen.found({ ...answered("x"), document: { id: "d3", fileName: "x", part: 1 } })
    ).toThrow("The window's answer to `ghidra_create` was not understood.");
  });

  it("leaves an empty name out, naming the document by its id", async () => {
    const { backend, requests } = server();
    const { documents } = windows(async () => answered(""));
    await create(backend, documents).run(call({ node: "0.6.1" }));
    const created = query(requests.find((one) => one.url.includes("/modules?")));
    expect(created.document).toBe("d3");
    expect("dump_file" in created).toBe(false);
    expect(bareFileName("folder/")).toBeUndefined();
    expect(bareFileName(undefined)).toBeUndefined();
  });

  it("marks an EC image of a BIOS dump as cut from it", async () => {
    const { backend, requests } = server();
    const { documents } = windows(async () => answered("board.bin", syntheticECImage()));
    await create(backend, documents).run(call({ node: "0.2" }));
    const created = query(requests.find((one) => one.url.includes("/modules?")));
    expect(created.dump_cut).toBe("1");
    expect(created.name).toBe("CpuPei");
  });

  it("sends no source when the window could not read the dump whole", async () => {
    const { backend, requests } = server();
    const { documents } = windows(async () => ({ ...answered("board.bin"), reading: undefined }));
    await create(backend, documents).run(call({ node: "0.6.1" }));
    expect(requests.map((one) => one.url.split("?")[0]?.split("/ghidra/v1/")[1])).toEqual([
      "modules",
      `modules/${DIGEST.hex}/library`,
      "tickets",
    ]);
    const created = query(requests[0]);
    expect(Object.keys(created).sort()).toEqual(["document", "name", "node"]);
  });

  const BUSY =
    "busy: CpuPei is still being analysed, 41 s so far; repeat the call: it joins the analysis";
  // The busy logic is the server's (3e1f2d89): its refusal is passed through, and the create is
  // sent once.
  it("passes the server's busy refusal through, sending the create once", async () => {
    const { backend, requests } = server((path) =>
      path.startsWith("modules?")
        ? answering(JSON.stringify({ error: BUSY }), 503)
        : answering("{}")
    );
    const { documents } = windows(async () => ({ ...answered("board.bin"), reading: undefined }));
    await expect(create(backend, documents).run(call({ node: "0.6.1" }))).rejects.toThrow(BUSY);
    expect(requests.filter((one) => one.url.includes("/modules?"))).toHaveLength(1);
  });

  it("sends the whole run to the server it began with, the window's part included", async () => {
    const { backend, requests, named } = server();
    let release: () => void = () => undefined;
    let reading: () => void = () => undefined;
    const read = new Promise<void>((resolve) => {
      reading = resolve;
    });
    const { documents } = windows(
      () =>
        new Promise((resolve) => {
          release = () => resolve(answered("board.bin"));
          reading();
        })
    );
    const run = create(backend, documents).run(call({ node: "0.6.1" }));
    await read;
    // The settings name another server while the window reads: the run goes on where it began.
    named.server = { url: "https://other.invalid", token: "u" };
    release();
    await run;
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) expect(request.url).toMatch(/^https:\/\/analysis\.invalid\//u);
  });

  it("sends nothing when the call is withdrawn while the window reads", async () => {
    const { backend, requests } = server();
    const source = new CancelSource();
    const { documents } = windows(async () => {
      source.cancel();
      throw new AgentCancelled();
    });
    await expect(create(backend, documents).run(call({ node: "0.6.1" }, source))).rejects.toThrow(
      AgentCancelled
    );
    expect(requests).toEqual([]);
  });

  it("takes the window's answer only in its form", () => {
    const good = answered("board.bin");
    const found: GhidraNodeFound = GhidraNodeOpen.found(good);
    expect(found.reading?.dump.hex).toBe(DUMP.hex);
    expect(decodeUtf8(CatalogComposition.encoded(found.reading?.composition ?? COMPOSITION))).toBe(
      decodeUtf8(CatalogComposition.encoded(COMPOSITION))
    );
    for (const bad of [
      null,
      { ...good, image: [1, 2] },
      { ...good, name: 3 },
      { ...good, document: { id: "d3" } },
      { ...good, reading: { dump: "zz", composition: good.reading.composition } },
      { ...good, reading: { dump: DUMP.hex, composition: { ...COMPOSITION, profile: "x" } } },
      // No module image, an empty one among them.
      { ...good, image: new Uint8Array() },
      { ...good, image: new Uint8Array(64).fill(0xff) },
      // A reading whose dump is not the one its composition names.
      { ...good, reading: { dump: "ab".repeat(32), composition: good.reading.composition } },
    ]) {
      expect(() => GhidraNodeOpen.found(bad)).toThrow(
        "The window's answer to `ghidra_create` was not understood."
      );
    }
  });
});
