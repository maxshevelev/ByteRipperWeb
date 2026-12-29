import { describe, expect, it } from "vitest";
import { CatalogComposition } from "@/core/codeAnalysis/catalog";
import { FormQuery } from "@/core/codeAnalysis/formQuery";
import {
  CallSignal,
  CurrentGhidraBackend,
  GHIDRA_ANSWER_BYTES,
  GHIDRA_READ_BYTES,
  GhidraCallCancelled,
  GhidraHostError,
  GhidraLive,
  GhidraRemote,
  NOT_SENT,
  OUTCOME_UNKNOWN,
  REDIRECTED,
  REFUSAL_BYTES,
} from "@/core/codeAnalysis/ghidraBackend";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import {
  ANSWER_TOO_LARGE,
  type StoreRequest,
  type StoreResponse,
  withoutCredentials,
  withoutSecret,
} from "@/core/codeAnalysis/remoteStore";
import { answer } from "@/core/codeAnalysis/storeTesting";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * The client of an analysis server's Ghidra role (`/ghidra/v1`) on a stand-in transport: each
 * call's method, path, query, body and timeout; the token in the header alone; the server's
 * refusals as it words them; nothing sent twice; and the calls the setting's change ends.
 *
 * @web-only the route contract upstream checks end to end against a running server
 * (`ByteRipperServerTests`)
 */

const TOKEN = "canary-7f3e-token";
const MODULE = SHA256Digest.of(encodeUtf8("a module"));
const GUID_ADD = {
  guid: "00000000-0000-0000-0000-000000000001",
  name: "gTestPpiGuid",
  kind: "ppi",
  module: MODULE,
  address: "0x100",
} as const;

function remote(
  respond: (request: StoreRequest) => StoreResponse | Promise<StoreResponse> = () =>
    answer(200, "{}"),
  token: string | null = TOKEN,
  base = "http://bench.invalid:8080"
): { remote: GhidraRemote; requests: StoreRequest[] } {
  const requests: StoreRequest[] = [];
  const client = new GhidraRemote(base, token ?? undefined, async (request) => {
    requests.push(request);
    return respond(request);
  });
  return { remote: client, requests };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("the call did not fail");
}

/** What a request is, in one line: method, path and query, timeout, body. */
const seen = (request: StoreRequest): string =>
  `${request.method} ${request.url.replace("http://bench.invalid:8080", "")} ${request.timeout}` +
  (request.body === undefined ? "" : ` [${decodeUtf8(request.body)}]`);

describe("FormQuery", () => {
  // @upstream Packages/GhidraHost/Sources/GhidraHost/FormQuery.swift#FormQuery.encode
  it("sorts the names and escapes all but the unreserved characters, `+` among them", () => {
    expect(FormQuery.encode({ section: "SMM + DXE", a: "x/y:z~_.-", n: null })).toBe(
      "a=x/y:z~_.-&n&section=SMM%20%2B%20DXE"
    );
    expect(FormQuery.encode({ name: "Ä&=?" })).toBe("name=%C3%84%26%3D%3F");
    expect(FormQuery.encode({})).toBe("");
  });
});

describe("GhidraRemote", () => {
  it("asks each call at its route, with its query, body and time", async () => {
    const { remote: client, requests } = remote();
    const image = encodeUtf8("MZ");
    const body = encodeUtf8('{"name":"x"}');
    await client.listModules();
    await client.openImage(image, "PeiCore", "d1", "0.1");
    await client.openImage(image, "PeiCore", undefined, undefined);
    await client.openModule(MODULE);
    await client.readCall(MODULE, "functions", { limit: "5", search: "a+b" });
    await client.readCall(MODULE, "hello", {});
    await client.writeCall(MODULE, "rename", body);
    await client.previewCall(MODULE, "preview/equate", body);
    await client.forgetModule(MODULE);
    await client.typeUses("EFI_GUID", 20);
    await client.publishModule(MODULE, "agent", {});
    await client.publishModule(MODULE, "agent", { "edk2/b": "why b", "edk2/a": "why a" });
    await client.publishPreview(MODULE, {});
    await client.takeModule(MODULE);
    await client.releaseModule(MODULE, "agent", false);
    await client.releaseModule(MODULE, "agent", true);
    await client.library(MODULE, { action: "apply" });
    await client.tickets({ action: "reviewer", agent: "A/1", module: MODULE.hex });
    await client.myIssues(10);
    await client.confirmIssue("i1", true, undefined);
    await client.confirmIssue("i1", false, "still a/b");
    await client.catalog(body);
    await client.catalogLink(body);
    await client.kitManifest();
    await client.kitFile("ghidra-uefi/SKILL.md");
    const m = `modules/${MODULE.hex}`;
    expect(requests.map(seen)).toEqual([
      "GET /ghidra/v1/modules 600",
      "POST /ghidra/v1/modules?document=d1&name=PeiCore&node=0.1 1800 [MZ]",
      "POST /ghidra/v1/modules?name=PeiCore 1800 [MZ]",
      `GET /ghidra/v1/${m}/hello 600`,
      `GET /ghidra/v1/${m}/functions?limit=5&search=a%2Bb 600`,
      `GET /ghidra/v1/${m}/hello 600`,
      `POST /ghidra/v1/${m}/write/rename 600 [{"name":"x"}]`,
      `POST /ghidra/v1/${m}/preview/preview/equate 600 [{"name":"x"}]`,
      `DELETE /ghidra/v1/${m} 600`,
      "GET /ghidra/v1/type-uses?limit=20&name=EFI_GUID 600",
      `POST /ghidra/v1/${m}/publish?by=agent 3600 []`,
      `POST /ghidra/v1/${m}/publish?by=agent 3600 [{"entry_reasons":{"edk2\\/a":"why a","edk2\\/b":"why b"}}]`,
      `POST /ghidra/v1/${m}/publish?dry_run=1 3600 []`,
      `POST /ghidra/v1/${m}/lease 600 []`,
      `POST /ghidra/v1/${m}/release?by=agent 3600 []`,
      `POST /ghidra/v1/${m}/release?by=agent&discard=1 3600 []`,
      `POST /ghidra/v1/${m}/library 1800 [{"action":"apply"}]`,
      `POST /ghidra/v1/tickets 30 [{"action":"reviewer","agent":"A\\/1","module":"${MODULE.hex}"}]`,
      "GET /ghidra/v1/issues/mine?limit=10 20",
      'POST /ghidra/v1/issues/i1/confirm 20 [{"works":true}]',
      'POST /ghidra/v1/issues/i1/confirm 20 [{"works":false,"note":"still a\\/b"}]',
      'POST /ghidra/v1/catalog 600 [{"name":"x"}]',
      'POST /ghidra/v1/catalog/link 600 [{"name":"x"}]',
      "GET /ghidra/v1/kit 20",
      "GET /ghidra/v1/kit/ghidra-uefi/SKILL.md 20",
    ]);
    expect(client.keepsCatalog).toBe(true);
  });

  it("carries the token in the Authorization header and nowhere else", async () => {
    const { remote: client, requests } = remote();
    await client.readCall(MODULE, "functions", { search: "x" });
    const [request] = requests;
    expect(request?.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    expect(request?.url.includes(TOKEN)).toBe(false);
    expect(decodeUtf8(request?.body ?? new Uint8Array()).includes(TOKEN)).toBe(false);
    // No token, or an empty one: no header.
    for (const none of [null, ""]) {
      const without = remote(undefined, none);
      await without.remote.listModules();
      expect(without.requests[0]?.headers).toEqual({});
    }
  });

  it("keeps the base's own path, without its query", async () => {
    const { remote: client, requests } = remote(
      undefined,
      TOKEN,
      "http://bench.invalid:8080/br/?x=1"
    );
    await client.listModules();
    expect(requests[0]?.url).toBe("http://bench.invalid:8080/br/ghidra/v1/modules");
  });

  // A refusal keeps the server's words, the rights it names and its code: a token without a right
  // (`ByteRipperServerTests.testEachRouteAsksForItsRight`), a module being made
  // (`busy`, TOOL_CONTRACTS M13) and a publish that goes on (`publish_running`, P16).
  it("throws a refusal as the server words it", async () => {
    const lacking = remote(() =>
      answer(403, '{"error":"lacks cas.write, ghidra.use","rights":["cas.write","ghidra.use"]}')
    );
    const refused = await failure(lacking.remote.publishModule(MODULE, "test", {}));
    expect(refused).toBeInstanceOf(GhidraHostError);
    expect(refused).toMatchObject({
      kind: "refused",
      status: 403,
      message: "lacks cas.write, ghidra.use",
      rights: ["cas.write", "ghidra.use"],
      code: undefined,
    });

    const busyWords =
      "busy: CpuPei is still being analysed, 41 s so far; repeat the call: it joins the analysis";
    const busy = remote(() => answer(503, JSON.stringify({ error: busyWords })));
    expect(
      await failure(busy.remote.openImage(encodeUtf8("MZ"), "CpuPei", "d1", "0.1"))
    ).toMatchObject({
      kind: "refused",
      status: 503,
      message: busyWords,
    });

    const running =
      "busy: the publish by agent still runs, 40 s so far (exporting). It goes on, and nothing was refused.";
    const publishing = remote(() =>
      answer(503, JSON.stringify({ error: running, code: "publish_running" }))
    );
    expect(await failure(publishing.remote.publishModule(MODULE, "agent", {}))).toMatchObject({
      kind: "refused",
      status: 503,
      message: running,
      code: "publish_running",
    });

    // No body of its own: the status's words. A body that is not the form: the same.
    const bare = remote(() => answer(404));
    expect(await failure(bare.remote.kitFile("x"))).toMatchObject({
      status: 404,
      message: "not found",
    });
    const odd = remote(() => answer(409, '{"error": 7, "rights": "all", "code": ["x"]}'));
    expect(await failure(odd.remote.takeModule(MODULE))).toMatchObject({
      status: 409,
      message: "conflict",
      rights: [],
      code: undefined,
    });
    // Markup in the server's words is words: passed on as text, never read.
    const marked = remote(() => answer(400, '{"error":"<img src=x onerror=alert(1)>"}'));
    expect((await failure(marked.remote.listModules())) as Error).toHaveProperty(
      "message",
      "<img src=x onerror=alert(1)>"
    );
  });

  // A broken connection or a timeout: sent once, never again by itself; a call that changes
  // something says its outcome is not known.
  it("sends a call once, and says when its outcome is not known", async () => {
    const broken = remote(() => {
      throw Object.assign(new Error("The request timed out after 600 s without an answer."), {
        name: "TimeoutError",
      });
    });
    const write = (await failure(
      broken.remote.writeCall(MODULE, "rename", encodeUtf8("{}"))
    )) as GhidraHostError;
    expect(write).toBeInstanceOf(GhidraHostError);
    expect(write.kind).toBe("owner");
    expect(write.message).toBe(
      `the analysis server cannot be reached: The request timed out after 600 s without an answer. ${OUTCOME_UNKNOWN}`
    );
    expect(broken.requests).toHaveLength(1);
    const read = (await failure(broken.remote.readCall(MODULE, "functions", {}))) as Error;
    expect(read.message).toBe(
      "the analysis server cannot be reached: The request timed out after 600 s without an answer."
    );
    expect(broken.requests).toHaveLength(2);
    for (const call of [
      () => broken.remote.publishModule(MODULE, "agent", {}),
      () => broken.remote.takeModule(MODULE),
      () => broken.remote.releaseModule(MODULE, "agent", false),
      () => broken.remote.forgetModule(MODULE),
      () => broken.remote.openImage(encodeUtf8("MZ"), "m", undefined, undefined),
      () => broken.remote.catalogLink(encodeUtf8("{}")),
    ]) {
      expect(((await failure(call())) as Error).message.endsWith(OUTCOME_UNKNOWN)).toBe(true);
    }
    expect(broken.requests).toHaveLength(8);
  });

  // A read the server takes by POST — a list or read of the board and the proposals, the
  // catalogue, the types with no library, a library status or entry, a dry run of a publish, a
  // GUID's addition or a write — changes nothing: after a break it may simply be called
  // again, and says nothing of an unknown outcome; the same route's change says it.
  it("tells a read sent by POST from a change after a break", async () => {
    const timedOut = (): never => {
      throw Object.assign(new Error("The request timed out after 30 s without an answer."), {
        name: "TimeoutError",
      });
    };
    const refusedConnection = (): never => {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9"), {
          code: "ECONNREFUSED",
        }),
      });
    };
    const reads = (client: GhidraRemote) => [
      () => client.tickets({ action: "list" }),
      () => client.tickets({ action: "read", module: MODULE.hex }),
      () => client.typeProposals({ action: "list" }),
      () => client.typeProposals({ action: "read", id: "p1" }),
      () => client.catalog(encodeUtf8("{}")),
      () => client.typeLibrary({ bits: "X64", names: [] }),
      () => client.library(MODULE, { action: "status" }),
      () => client.library(MODULE, { action: "entry", id: "e1" }),
      () => client.library(MODULE, { action: "apply", dryRun: true }),
      () => client.library(MODULE, { action: "cite", dryRun: true }),
      () => client.previewCall(MODULE, "preview/equate", encodeUtf8("{}")),
      () => client.publishPreview(MODULE, {}),
      () => client.addGuid({ ...GUID_ADD, dryRun: true }),
      () =>
        client.writeCall(MODULE, "sibling/transfer", encodeUtf8('{"source":"s","dry_run":true}')),
    ];
    const changes = (client: GhidraRemote) => [
      () => client.tickets({ action: "add", module: MODULE.hex }),
      () => client.tickets({ action: "reply", id: "r1", text: "t" }),
      () => client.tickets({ action: "close", module: MODULE.hex }),
      () => client.tickets({ action: "reviewer", agent: "a", module: MODULE.hex }),
      () => client.typeProposals({ action: "propose", module: MODULE.hex }),
      () => client.typeProposals({ action: "vote", id: "p1", choice: "agree" }),
      () => client.typeProposals({ action: "withdraw", id: "p1" }),
      () => client.typeLibrary({ bits: "X64", names: ["T"], library: "edk2" }),
      () => client.catalogLink(encodeUtf8("{}")),
      () => client.library(MODULE, { action: "apply" }),
      () => client.library(MODULE, { action: "decline", id: "e1", dryRun: false }),
      () => client.library(MODULE, { action: "candidate" }),
      () => client.library(MODULE, { action: "cite" }),
      () => client.publishModule(MODULE, "agent", {}),
      () => client.addGuid(GUID_ADD),
      () =>
        client.writeCall(MODULE, "sibling/transfer", encodeUtf8('{"source":"s","dry_run":false}')),
      () => client.writeCall(MODULE, "rename", encodeUtf8("not json")),
    ];
    for (const fail of [timedOut, refusedConnection]) {
      const broken = remote(fail);
      for (const call of reads(broken.remote)) {
        const message = ((await failure(call())) as Error).message;
        expect(message).toMatch(/^the analysis server cannot be reached: /u);
        expect(message).not.toContain(OUTCOME_UNKNOWN);
        expect(message).not.toContain(NOT_SENT);
      }
      for (const call of changes(broken.remote)) {
        const message = ((await failure(call())) as Error).message;
        expect(message.endsWith(fail === timedOut ? OUTCOME_UNKNOWN : NOT_SENT)).toBe(true);
      }
      expect(broken.requests.every((request) => request.method === "POST")).toBe(true);
      expect(broken.requests).toHaveLength(31);
    }
  });

  it("names no user and password of an address in what it says", async () => {
    const quoted = remote(
      () => {
        throw new TypeError(
          "Request cannot be constructed from a URL that includes credentials: http://ann:secret@bench:8080/ghidra/v1/modules"
        );
      },
      TOKEN,
      "http://ann:secret@bench:8080"
    );
    const said = ((await failure(quoted.remote.listModules())) as Error).message;
    expect(said).not.toContain("ann:");
    expect(said).not.toContain("secret");
    expect(said).toContain("http://bench:8080/ghidra/v1/modules");
    expect(withoutCredentials("at https://a:b@c@host:1/x and http://host")).toBe(
      "at https://host:1/x and http://host"
    );
    // A password holding "/" or "#", which ends the authority early: nothing of it is left.
    expect(withoutCredentials("to http://ann:SECRETPW/w@127.0.0.1/x failed")).toBe(
      "to http://127.0.0.1/x failed"
    );
    expect(withoutCredentials("to http://ann:SEC#RET@127.0.0.1 failed")).toBe(
      "to http://127.0.0.1 failed"
    );
  });

  it("names no token in what it says, a token a header refused included", async () => {
    const odd = "CANARY-TOKEN\nX";
    const quoted = remote(() => {
      throw new TypeError(`Headers.append: "Bearer ${odd}" is an invalid header value.`);
    }, odd);
    for (const call of [
      () => quoted.remote.listModules(),
      () => quoted.remote.takeModule(MODULE),
    ]) {
      const said = ((await failure(call())) as Error).message;
      expect(said).not.toContain("CANARY-TOKEN");
      expect(said).toContain("[token]");
    }
  });

  it("takes the user and password out of a text of any length at once", () => {
    for (const text of [
      "x".repeat(1_000_000),
      "a.".repeat(500_000),
      `${"a.".repeat(500_000)}@`,
      `${"a.".repeat(250_000)}://${"a.".repeat(250_000)}@`,
      `${"x".repeat(500_000)}@${"y".repeat(499_999)}`,
      `http://${"@".repeat(1_000_000)}`,
      `${"a://".repeat(250_000)}@`,
      "@".repeat(1_000_000),
    ]) {
      const started = Date.now();
      withoutCredentials(text);
      withoutSecret(text, "x".repeat(40));
      expect(Date.now() - started).toBeLessThan(1000);
    }
    expect(withoutCredentials(`${"x".repeat(500_000)} http://ann:pw@host/`)).toBe(
      `${"x".repeat(500_000)} http://host/`
    );
  });

  it("cuts no token shorter than four characters out of ordinary words", () => {
    expect(withoutSecret("does not answer", "a")).toBe("does not answer");
    expect(withoutSecret("does not answer", "ans")).toBe("does not answer");
    expect(withoutSecret("does not answer", "answer")).toBe("does not [token]");
    expect(withoutSecret("a\nb and ab", "a\nb")).toBe("a\nb and ab");
  });

  it("words a refusal without the token, and keeps 64 KiB of the server's words", async () => {
    const echoing = remote(() => answer(400, `{"error":"bad Bearer ${TOKEN}"}`));
    expect(((await failure(echoing.remote.listModules())) as Error).message).toBe(
      "bad Bearer [token]"
    );
    const refused = async (words: string) =>
      (
        (await failure(
          remote(() => answer(400, JSON.stringify({ error: words }))).remote.listModules()
        )) as Error
      ).message;
    // Whole up to the bound.
    expect(await refused("w".repeat(REFUSAL_BYTES))).toBe("w".repeat(REFUSAL_BYTES));
    // Cyrillic, two bytes a letter: cut at a whole letter, the length said in bytes.
    expect(await refused("ж".repeat(40_000))).toBe(
      `${"ж".repeat(32_768)}… (The server's words were cut here: they ran to 80000 bytes.)`
    );
    // A surrogate pair across the bound is left out whole, never halved.
    const pair = await refused(`${"w".repeat(REFUSAL_BYTES - 2)}😀${"w".repeat(10)}`);
    expect(pair).toBe(
      `${"w".repeat(REFUSAL_BYTES - 2)}… (The server's words were cut here: they ran to ${REFUSAL_BYTES + 12} bytes.)`
    );
    // The token across the bound is taken out before the cut: no piece of it is left.
    const across = await refused(`${"w".repeat(REFUSAL_BYTES - 5)}${TOKEN}${"w".repeat(100)}`);
    expect(across).not.toContain(TOKEN.slice(0, 5));
    expect(across.startsWith(`${"w".repeat(REFUSAL_BYTES - 5)}[tok`)).toBe(true);
  });

  it("follows no redirect: a 3xx is refused, naming the server's address it points to", async () => {
    const moving = (status: number, redirect: string | undefined) =>
      remote(() => ({
        status,
        redirect,
        bytes: async () => new Uint8Array(),
        chunks: async function* () {},
      }));
    for (const status of [301, 302, 303, 307, 308]) {
      // The path asked, after another prefix: the address to enter is what comes before it.
      const moved = moving(
        status,
        `https://ann:pw@new.invalid/analysis/ghidra/v1/modules/${MODULE.hex}/lease?token=${TOKEN}`
      );
      for (const call of [() => moved.remote.takeModule(MODULE)]) {
        const refusal = (await failure(call())) as GhidraHostError;
        expect(refusal.kind).toBe("refused");
        expect(refusal.status).toBe(status);
        expect(refusal.message).toBe(`${REDIRECTED} It points to https://new.invalid/analysis.`);
      }
      // Another path: the target as it is, without credentials or token.
      const elsewhere = moving(status, `http://ann:pw@portal.invalid/login?next=${TOKEN}`);
      expect(((await failure(elsewhere.remote.listModules())) as Error).message).toBe(
        `${REDIRECTED} It points to http://portal.invalid/login?next=[token].`
      );
    }
    expect(REDIRECTED).toBe(
      "The analysis server redirects this call to another address: if that address is your server's, enter it in Settings ▸ Code Analysis."
    );
    const relative = moving(307, "/other/ghidra/v1/modules");
    expect(((await failure(relative.remote.listModules())) as Error).message).toBe(
      `${REDIRECTED} It points to http://bench.invalid:8080/other.`
    );
    const unnamed = remote(() => answer(302, ""));
    expect(((await failure(unnamed.remote.listModules())) as Error).message).toBe(REDIRECTED);
    // Another 3xx is an ordinary refusal.
    const proxied = moving(304, "http://portal.invalid/");
    const refusal = (await failure(proxied.remote.listModules())) as GhidraHostError;
    expect(refusal).toMatchObject({ kind: "refused", status: 304, message: "redirected" });
  });

  it("says a call that changes something was not sent when no connection was made", async () => {
    const refusedConnection = remote(() => {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9"), {
          code: "ECONNREFUSED",
        }),
      });
    });
    const write = (await failure(refusedConnection.remote.takeModule(MODULE))) as Error;
    expect(write.message).toBe(`the analysis server cannot be reached: fetch failed. ${NOT_SENT}`);
    expect(write.message).not.toContain(OUTCOME_UNKNOWN);
    const read = (await failure(refusedConnection.remote.listModules())) as Error;
    expect(read.message).toBe("the analysis server cannot be reached: fetch failed");
    const marked = remote(() => {
      throw Object.assign(new Error("Invalid character in header content"), { notSent: true });
    });
    expect(
      ((await failure(marked.remote.publishModule(MODULE, "agent", {}))) as Error).message
    ).toBe(
      `the analysis server cannot be reached: Invalid character in header content. ${NOT_SENT}`
    );
    const reset = remote(() => {
      throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    });
    expect(((await failure(reset.remote.takeModule(MODULE))) as Error).message).toBe(
      `the analysis server cannot be reached: socket hang up. ${OUTCOME_UNKNOWN}`
    );
  });

  it("tells a refusal whose words were cut off as a refusal", async () => {
    const cut = remote(() => ({
      status: 403,
      bytes: async () => {
        throw new Error("The connection ended before the answer did.");
      },
      chunks: async function* () {},
    }));
    for (const call of [() => cut.remote.listModules(), () => cut.remote.takeModule(MODULE)]) {
      const refusal = (await failure(call())) as GhidraHostError;
      expect(refusal.kind).toBe("refused");
      expect(refusal.status).toBe(403);
      expect(refusal.message).toBe("forbidden");
    }
  });

  it("asks for no answer larger than its own bound, and says a write's outcome is not known past it", async () => {
    const large = remote(() => ({
      status: 200,
      bytes: async () => {
        throw Object.assign(new Error("the answer is larger than 8 bytes"), {
          name: ANSWER_TOO_LARGE,
        });
      },
      chunks: async function* () {},
    }));
    expect(((await failure(large.remote.takeModule(MODULE))) as Error).message).toBe(
      `the analysis server answered unexpectedly: POST modules/${MODULE.hex}/lease: the answer is larger than 8 bytes. ${OUTCOME_UNKNOWN}`
    );
    expect(large.requests.map((request) => request.maxBytes)).toEqual([GHIDRA_ANSWER_BYTES]);
    expect(GHIDRA_ANSWER_BYTES).toBe(64 * 1024 * 1024);
    // A read of a module the tools ask for is bounded tighter: none rightly answers more.
    await failure(large.remote.readCall(MODULE, "functions", {}));
    await failure(large.remote.typeUses("EFI_GUID", 20));
    await failure(large.remote.publishModule(MODULE, "agent", {}));
    expect(large.requests.map((request) => request.maxBytes)).toEqual([
      GHIDRA_ANSWER_BYTES,
      GHIDRA_READ_BYTES,
      GHIDRA_READ_BYTES,
      GHIDRA_ANSWER_BYTES,
    ]);
    expect(GHIDRA_READ_BYTES).toBe(16 * 1024 * 1024);
  });

  it("sends no path with a segment that steps up or nowhere", async () => {
    const { remote: client, requests } = remote();
    for (const call of [
      () => client.readCall(MODULE, "..", {}),
      () => client.writeCall(MODULE, ".", encodeUtf8("{}")),
      () => client.kitFile("skill/%2E%2e/token"),
      () => client.kitFile("skill/.%2e"),
      () => client.confirmIssue("%2e", true, undefined),
    ]) {
      expect(await failure(call())).toMatchObject({ kind: "refused" });
    }
    expect(requests).toEqual([]);
    await client.kitFile("skill/..data/x.md");
    expect(requests).toHaveLength(1);
  });

  it("refuses an answer larger than the client takes as unexpected", async () => {
    const large = remote(() => ({
      status: 200,
      bytes: async () => {
        throw Object.assign(new Error("the answer is larger than 8 bytes"), {
          name: ANSWER_TOO_LARGE,
        });
      },
      chunks: async function* () {},
    }));
    expect(((await failure(large.remote.listModules())) as Error).message).toBe(
      "the analysis server answered unexpectedly: GET modules: the answer is larger than 8 bytes"
    );
  });

  // `live`: a module no owner has open is not live (`ByteRipperServerTests`
  // `testAReportAboutAToolIsKeptForAnAdministrator`); an older server's 404 is thrown: unknown.
  it("reads whether an owner has the module open, and what it holds", async () => {
    const live = (body: string, status = 200) =>
      remote(() => answer(status, body)).remote.ownerHasUnpublishedWrites(MODULE);
    expect(await live('{"live":false}')).toBeUndefined();
    expect(await live('{"live":true,"unpublished_writes":true}')).toBe(true);
    expect(await live('{"live":true,"unpublished_writes":false}')).toBe(false);
    expect(await live('{"live":true,"unpublished_writes":null}')).toBe(false);
    expect(await live('{"live":true}')).toBe(false);
    expect(await failure(live('{"live":"yes"}'))).toBeInstanceOf(Error);
    expect(await failure(live('{"live":true,"unpublished_writes":1}'))).toBeInstanceOf(Error);
    expect(await failure(live("[]"))).toBeInstanceOf(Error);
    expect(await failure(live("not json"))).toBeInstanceOf(Error);
    expect(await failure(live('{"error":"not found"}', 404))).toMatchObject({ status: 404 });
    const { remote: client, requests } = remote(() => answer(200, '{"live":false}'));
    await client.ownerHasUnpublishedWrites(MODULE);
    expect(requests.map(seen)).toEqual([`GET /ghidra/v1/live/${MODULE.hex} 20`]);
    expect(GhidraLive.decode({ live: false }, "$")).toEqual({
      live: false,
      unpublishedWrites: undefined,
    });
  });

  it("is ended by its caller's signal", async () => {
    const signal = new CallSignal();
    const { remote: client } = remote(
      (request) =>
        new Promise((_, reject) =>
          request.signal?.addEventListener("abort", () => reject(new Error("aborted")))
        )
    );
    const asked = failure(client.listModules(signal));
    const reason = new Error("withdrawn");
    signal.cancel(reason);
    expect(await asked).toBe(reason);
    // Withdrawn before it is sent: nothing goes out.
    const { remote: idle, requests } = remote();
    expect(await failure(idle.listModules(signal))).toBe(reason);
    expect(requests).toEqual([]);
    // A write withdrawn after it went out says that its outcome is not known.
    const writing = new CallSignal();
    const { remote: writer } = remote(
      (request) =>
        new Promise((_, reject) =>
          request.signal?.addEventListener("abort", () => reject(new Error("aborted")))
        )
    );
    const taken = failure(writer.takeModule(MODULE, writing));
    writing.cancel(reason);
    const withdrawn = (await taken) as GhidraCallCancelled;
    expect(withdrawn).toBeInstanceOf(GhidraCallCancelled);
    expect(withdrawn.reason).toBe(reason);
    expect(withdrawn.message).toBe(`The call was cancelled. ${OUTCOME_UNKNOWN}`);
  });
});

/**
 * What the app sends a server for the catalogue (TOOL_CONTRACTS §20.2): the create's body is the
 * module's bytes whatever the server is, so a server that does not know the catalogue makes the
 * module it always made; the dump's composition goes in a request of its own, once per server, and
 * such a server's 404 changes nothing.
 *
 * @upstream Packages/GhidraHost/Tests/GhidraHostTests/CatalogRemoteTests.swift#CatalogRemoteTests
 */
describe("GhidraRemote's catalogue origin", () => {
  /** A request's path, without its server and its query. */
  const pathOf = (url: string): string =>
    (url.split("?")[0] ?? "").replace(/^[a-z]+:\/\/[^/]+/u, "");
  /** A server before the catalogue: `catalog/composition` is not a route; a create answers. */
  const older = (request: StoreRequest): StoreResponse =>
    pathOf(request.url).endsWith("/modules")
      ? answer(200, "{}")
      : answer(404, '{"error":"no such route"}');
  const paths = (requests: readonly StoreRequest[], suffix: string) =>
    requests.filter((request) => pathOf(request.url).endsWith(suffix));

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/CatalogRemoteTests.swift#CatalogRemoteTests.testAnOlderServerGetsTheModulesBytesAsTheBodyAndTheCompositionOnce
  it("gives an older server the module's bytes as the body, and the composition once", async () => {
    const image = encodeUtf8("MZ the module's bytes");
    const dump = SHA256Digest.of(encodeUtf8("dump of an older server"));
    const composition = CatalogComposition.make(dump, "uefi", 1, [
      { module: SHA256Digest.of(image), name: "PeiCore", kind: "PE32" },
    ]);
    const origin = { dump, file: "board.bin", composition };
    const { remote: client, requests } = remote(older, "t", "http://older.test");
    await client.openImage(image, "PeiCore", "d1", "0.1", origin);
    await client.openImage(image, "PeiCore", "d1", "0.1", origin);
    const creates = paths(requests, "/modules");
    expect(creates).toHaveLength(2);
    for (const create of creates) {
      expect(create.body, "the create's body is the module, nothing else").toEqual(image);
    }
    expect(creates[0]?.url.split("?")[1]?.split("&")).toContain(`dump_sha256=${dump.hex}`);
    const sent = paths(requests, "/catalog/composition");
    expect(sent, "a server that answered 404 is not asked again").toHaveLength(1);
    expect(decodeUtf8(sent[0]?.body ?? new Uint8Array())).toBe(
      decodeUtf8(CatalogComposition.encoded(composition))
    );
    // Another server is sent the composition again.
    const another = remote(older, "t", "http://another.test");
    await another.remote.openImage(image, "PeiCore", "d1", "0.1", origin);
    expect(paths(another.requests, "/catalog/composition")).toHaveLength(1);
  });

  // @web-only the query, field by field, and a composition a failure did not deliver
  it("sends the origin's fields in the query, and a composition again after a failure", async () => {
    const image = encodeUtf8("MZ bytes");
    const dump = SHA256Digest.of(encodeUtf8("dump of a failing server"));
    const composition = CatalogComposition.make(dump, "uefi", 1, []);
    let failing = true;
    const { remote: client, requests } = remote(
      (request) => {
        if (pathOf(request.url).endsWith("/catalog/composition")) {
          if (failing) throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
          return answer(200, "{}");
        }
        return answer(200, "{}");
      },
      "t",
      "http://failing.test"
    );
    await client.openImage(image, "CpuPei", "d2", "0.4", {
      dump,
      file: "a.bin",
      cut: true,
      composition,
    });
    failing = false;
    await client.openImage(image, "CpuPei", "d2", "0.4", { dump, composition });
    await client.openImage(image, "CpuPei", "d2", "0.4", { dump, composition });
    // A walk of another version is another composition.
    await client.openImage(image, "CpuPei", "d2", "0.4", {
      dump,
      composition: CatalogComposition.make(dump, "uefi", 2, []),
    });
    await client.openImage(image, "CpuPei", undefined, undefined, { dump });
    await client.openImage(image, "CpuPei", undefined, undefined);
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      "POST http://failing.test/ghidra/v1/catalog/composition",
      `POST http://failing.test/ghidra/v1/modules?document=d2&dump_cut=1&dump_file=a.bin&dump_sha256=${dump.hex}&name=CpuPei&node=0.4`,
      "POST http://failing.test/ghidra/v1/catalog/composition",
      `POST http://failing.test/ghidra/v1/modules?document=d2&dump_sha256=${dump.hex}&name=CpuPei&node=0.4`,
      `POST http://failing.test/ghidra/v1/modules?document=d2&dump_sha256=${dump.hex}&name=CpuPei&node=0.4`,
      "POST http://failing.test/ghidra/v1/catalog/composition",
      `POST http://failing.test/ghidra/v1/modules?document=d2&dump_sha256=${dump.hex}&name=CpuPei&node=0.4`,
      `POST http://failing.test/ghidra/v1/modules?dump_sha256=${dump.hex}&name=CpuPei`,
      "POST http://failing.test/ghidra/v1/modules?name=CpuPei",
    ]);
    expect(requests.map((request) => request.timeout)).toEqual([
      120, 1800, 120, 1800, 1800, 120, 1800, 1800, 1800,
    ]);
  });

  // @web-only a create stopped while its composition is under way goes no further
  it("sends no create once the call ends during its composition", async () => {
    const dump = SHA256Digest.of(encodeUtf8("dump of a stopped create"));
    const signal = new CallSignal();
    const { remote: client, requests } = remote(
      (request) => {
        signal.cancel(new Error("cancelled"));
        return Promise.reject(Object.assign(new Error("aborted"), { request }));
      },
      "t",
      "http://stopped.test"
    );
    const refused = await failure(
      client.openImage(
        encodeUtf8("MZ"),
        "CpuPei",
        undefined,
        undefined,
        { dump, composition: CatalogComposition.make(dump, "uefi", 1, []) },
        signal
      )
    );
    expect(refused).toBeInstanceOf(Error);
    expect(requests.map((request) => pathOf(request.url))).toEqual([
      "/ghidra/v1/catalog/composition",
    ]);
  });
});

describe("CurrentGhidraBackend", () => {
  /** A backend over `server`, its requests answered by `respond`. */
  function current(
    respond: (request: StoreRequest) => StoreResponse | Promise<StoreResponse>,
    server: { url: string; token: string } | null = {
      url: "http://bench.invalid:8080",
      token: TOKEN,
    }
  ) {
    const requests: StoreRequest[] = [];
    const named: { server: { url: string; token: string } | undefined } = {
      server: server ?? undefined,
    };
    const backend = new CurrentGhidraBackend(
      async () => named.server,
      async (request) => {
        requests.push(request);
        return respond(request);
      }
    );
    return { backend, requests, named };
  }

  /** A request that waits until its signal ends it. */
  const waits = (request: StoreRequest): Promise<StoreResponse> =>
    new Promise((_, reject) =>
      request.signal?.addEventListener("abort", () => reject(new Error("aborted")))
    );

  // @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#CurrentGhidraBackend.resolve
  it("refuses every call while no server is named, and asks the one named at each call", async () => {
    const { backend, requests, named } = current(() => answer(200, '{"live":false}'), null);
    const refused = (await failure(backend.listModules())) as GhidraHostError;
    expect(refused.kind).toBe("install");
    expect(refused.message).toBe(
      "Modules are reviewed on an analysis server, and this PC is connected to none: " +
        "enter the server's address and token in Settings ▸ Code Analysis."
    );
    expect(requests).toEqual([]);
    named.server = { url: "http://one.invalid", token: "t1" };
    await backend.ownerHasUnpublishedWrites(MODULE);
    named.server = { url: "http://two.invalid", token: "t2" };
    await backend.ownerHasUnpublishedWrites(MODULE);
    expect(requests.map((one) => [one.url.split("/ghidra")[0], one.headers.Authorization])).toEqual(
      [
        ["http://one.invalid", "Bearer t1"],
        ["http://two.invalid", "Bearer t2"],
      ]
    );
  });

  // @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/RemoteStore.swift#ServerPatience.data
  it("makes a call again when the server says when to come back, and says it was not begun", async () => {
    let asked = 0;
    const busy = current(() =>
      asked++ === 0 ? { ...answer(503), retryAfter: "0" } : answer(200, "{}")
    );
    await busy.backend.publishPreview(MODULE, {});
    expect(busy.requests).toHaveLength(2);

    const { backend, requests } = current(() => ({ ...answer(429), retryAfter: "60" }));
    const call = failure(backend.tickets({ action: "add", module: MODULE.hex }));
    for (let turn = 0; turn < 100; turn++) await Promise.resolve();
    backend.stopCalls("The call was stopped: the test.");
    const stopped = (await call) as GhidraHostError;
    expect(requests).toHaveLength(1);
    expect(stopped.notSent).toBe(true);
  });

  it("ends a read sent by POST as a read, and a change as a change", async () => {
    const { backend, requests } = current(waits);
    const calls = [
      backend.tickets({ action: "list" }),
      backend.typeProposals({ action: "read", id: "p1" }),
      backend.catalog(encodeUtf8("{}")),
      backend.typeLibrary({ bits: "X64", names: [] }),
      backend.publishPreview(MODULE, {}),
      backend.addGuid({ ...GUID_ADD, dryRun: true }),
      backend.tickets({ action: "add", module: MODULE.hex }),
      backend.typeProposals({ action: "vote", id: "p1", choice: "agree" }),
      backend.typeLibrary({ bits: "X64", names: ["T"], library: "edk2" }),
    ].map(failure);
    for (let turn = 0; turn < 100 && requests.length < 9; turn++) await Promise.resolve();
    expect(requests).toHaveLength(9);
    backend.stopCalls("The call was stopped: the server changed.");
    const messages = ((await Promise.all(calls)) as Error[]).map((error) => error.message);
    expect(messages).toEqual([
      ...Array(6).fill("The call was stopped: the server changed."),
      ...Array(3).fill(`The call was stopped: the server changed. ${OUTCOME_UNKNOWN}`),
    ]);
    // Stopped before it is sent: a read says only why, a change that nothing was sent.
    const slow = new CurrentGhidraBackend(
      () => new Promise(() => undefined),
      async () => answer(200, "{}")
    );
    const read = failure(slow.tickets({ action: "list" }));
    const change = failure(slow.tickets({ action: "close", module: MODULE.hex }));
    slow.stopCalls("The call was stopped: the server changed.");
    expect(((await read) as Error).message).toBe("The call was stopped: the server changed.");
    expect(((await change) as Error).message).toBe(
      `The call was stopped: the server changed. ${NOT_SENT}`
    );
  });

  it("ends the calls that wait when the setting changes, a change saying its outcome is unknown", async () => {
    const { backend, requests } = current(waits);
    const read = failure(backend.readCall(MODULE, "functions", {}));
    const write = failure(backend.writeCall(MODULE, "rename", encodeUtf8("{}")));
    for (let turn = 0; turn < 100 && requests.length < 2; turn++) await Promise.resolve();
    expect(requests).toHaveLength(2);
    backend.stopCalls("The call was stopped: the server changed.");
    const [readError, writeError] = (await Promise.all([read, write])) as GhidraHostError[];
    expect(readError).toBeInstanceOf(GhidraHostError);
    expect(readError?.message).toBe("The call was stopped: the server changed.");
    expect(writeError?.message).toBe(
      `The call was stopped: the server changed. ${OUTCOME_UNKNOWN}`
    );
    // A call made after goes out as any other.
    const { backend: after, requests: sent } = current(() => answer(200, "[]"));
    after.stopCalls("nothing waits");
    await after.listModules();
    expect(sent).toHaveLength(1);
  });

  // The kit's source is the server named when it is asked for: nothing while none is; a name of
  // its own that is no token and no password; its reads ended by a change of the setting.
  // @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.reviewKit
  it("gives the review kit's source of the server named, ended as a call is", async () => {
    const { backend, requests, named } = current(waits, null);
    expect(await backend.kitSource()).toBeUndefined();
    named.server = { url: "http://user:secret@bench.invalid:8080", token: TOKEN };
    const source = await backend.kitSource();
    if (source === undefined) throw new Error("no source");
    expect(source.server).toBe(
      SHA256Digest.of(encodeUtf8("http://bench.invalid:8080")).hex.slice(0, 16)
    );
    expect(source.server).not.toContain(TOKEN);
    const other = await current(waits, {
      url: "http://bench.invalid:8080",
      token: "t2",
    }).backend.kitSource();
    expect(other?.server, "the same server, whatever the token").toBe(source.server);
    const read = failure(source.manifest());
    for (let turn = 0; turn < 100 && requests.length < 1; turn++) await Promise.resolve();
    expect(requests.map((one) => [one.method, one.url, one.timeout, one.maxBytes])).toEqual([
      ["GET", "http://user:secret@bench.invalid:8080/ghidra/v1/kit", 20, 1 << 20],
    ]);
    backend.stopCalls("The call was stopped: the app is closing.");
    expect(((await read) as Error).message).toBe("The call was stopped: the app is closing.");
    // Stopped, the source sends nothing more: the next fetch asks for the server named then.
    expect(((await failure(source.file("a.md"))) as Error).message).toBe(
      "The call was stopped: the app is closing."
    );
    expect(requests).toHaveLength(1);
    source.end?.();
    const fresh = await backend.kitSource();
    const withdrawn = new CallSignal();
    const file = failure(fresh?.file("b.md", withdrawn) ?? Promise.resolve());
    for (let turn = 0; turn < 100 && requests.length < 2; turn++) await Promise.resolve();
    expect(requests[1]?.url).toBe("http://user:secret@bench.invalid:8080/ghidra/v1/kit/b.md");
    expect(requests[1]?.maxBytes).toBe(4 << 20);
    const reason = new Error("withdrawn");
    withdrawn.cancel(reason);
    expect(await file).toBe(reason);
    fresh?.end?.();
  });

  it("does not hold up one call for another that waits, and ends one its caller withdraws", async () => {
    const { backend } = current((request) =>
      request.url.endsWith("/modules") ? waits(request) : answer(200, '{"live":true}')
    );
    const signal = new CallSignal();
    const slow = failure(backend.listModules(signal));
    expect(await backend.ownerHasUnpublishedWrites(MODULE)).toBe(false);
    const reason = new Error("withdrawn");
    signal.cancel(reason);
    expect(await slow).toBe(reason);
  });
});
