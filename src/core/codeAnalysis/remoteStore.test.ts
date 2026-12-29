import { describe, expect, it } from "vitest";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { Gzip, PART_INFLATED_LIMIT } from "@/core/codeAnalysis/partedObject";
import {
  ANSWER_TOO_LARGE,
  HEARTBEAT_LINE_LIMIT,
  RemoteStore,
  RemoteStoreFailure,
  type StoreRequest,
  type StoreResponse,
  type StoreSignal,
} from "@/core/codeAnalysis/remoteStore";
import { installStoreCodec, PURE_STORE_CODEC } from "@/core/codeAnalysis/storeCodec";
import { answer } from "@/core/codeAnalysis/storeTesting";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/** The client of a served store, on a stand-in transport. */

const payload = encodeUtf8("an object");

function store(
  respond: (request: StoreRequest) => StoreResponse | Promise<StoreResponse>,
  token?: string
): { remote: RemoteStore; requests: StoreRequest[] } {
  const requests: StoreRequest[] = [];
  const remote = new RemoteStore("http://stub.invalid", token, async (request) => {
    requests.push(request);
    return respond(request);
  });
  return { remote, requests };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("the call did not fail");
}

function frame(name: SHA256Digest, file: Uint8Array): Uint8Array {
  const whole = new Uint8Array(72 + file.length);
  whole.set(encodeUtf8(name.hex), 0);
  new DataView(whole.buffer).setBigUint64(64, BigInt(file.length));
  whole.set(file, 72);
  return whole;
}

function joined(...chunks: Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.length;
  }
  return whole;
}

class Controller implements StoreSignal {
  aborted = false;
  reason: unknown;
  private readonly listeners = new Set<() => void>();
  addEventListener(_type: "abort", listener: () => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "abort", listener: () => void): void {
    this.listeners.delete(listener);
  }
  abort(reason: unknown): void {
    this.aborted = true;
    this.reason = reason;
    for (const listener of this.listeners) listener();
  }
}

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RemoteStoreBlockingTests.swift#RemoteStoreBlockingTests
describe("RemoteStoreBlockingTests", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RemoteStoreBlockingTests.swift#RemoteStoreBlockingTests.testFetchesTheObject
  it("fetches the object", async () => {
    const { remote } = store(() => answer(200, payload));
    expect(await remote.object(SHA256Digest.of(payload))).toEqual(payload);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RemoteStoreBlockingTests.swift#RemoteStoreBlockingTests.testAnObjectThatIsNotItsDigestIsCorrupt
  it("takes an object that is not its digest for corrupt", async () => {
    const { remote } = store(() => answer(200, "another"));
    const digest = SHA256Digest.of(payload);
    const error = await failure(remote.object(digest));
    expect(error).toBeInstanceOf(CodeAnalysisError);
    expect((error as CodeAnalysisError).reason).toEqual({
      kind: "objectCorrupt",
      text: digest.hex,
    });
  });

  // A server that says when to come back is asked again, three times at most; one that names no
  // time, or a long one, has answered.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RemoteStoreBlockingTests.swift#RemoteStoreBlockingTests.testABusyServerIsAskedAgain
  // @upstream-differs one call for upstream's two, which waits as long as the asynchronous one
  it("asks a busy server again", async () => {
    const serve = (refusing: number, status: number, retryAfter: string | undefined) => {
      let asked = 0;
      return store(() => {
        asked += 1;
        return asked <= refusing
          ? { ...answer(status, '{"error":"busy"}'), retryAfter }
          : answer(200, payload);
      });
    };
    const digest = SHA256Digest.of(payload);
    for (const [refusing, status] of [
      [1, 503],
      [2, 429],
    ] as const) {
      const { remote, requests } = serve(refusing, status, "0");
      expect(await remote.object(digest)).toEqual(payload);
      expect(requests).toHaveLength(refusing + 1);
    }
    for (const [wait, asked] of [
      ["0", 3],
      [undefined, 1],
      ["61", 1],
      ["Wed, 21 Oct 2026 07:28:00 GMT", 1],
    ] as const) {
      const { remote, requests } = serve(9, 429, wait);
      const error = (await failure(remote.object(digest))) as RemoteStoreFailure;
      expect(error.reason).toEqual({ kind: "refused", status: 429, message: "busy", rights: [] });
      expect(requests).toHaveLength(asked);
    }
    const { remote, requests } = serve(1, 500, "0");
    expect(RemoteStoreFailure.isRefused(await failure(remote.object(digest)), 500)).toBe(true);
    expect(requests).toHaveLength(1);
  });

  // @web-only a call withdrawn during the wait ends at once, and is not sent again
  it("does not wait on for a call withdrawn", async () => {
    const { remote, requests } = store(() => ({ ...answer(503), retryAfter: "60" }));
    const controller = new Controller();
    const call = failure(remote.hello(controller));
    for (let turn = 0; turn < 50; turn++) await Promise.resolve();
    const reason = new Error("withdrawn");
    controller.abort(reason);
    expect(await call).toBe(reason);
    expect(requests).toHaveLength(1);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/RemoteStoreBlockingTests.swift#RemoteStoreBlockingTests.testARefusalKeepsTheServersWords
  it("keeps the server's words in a refusal", async () => {
    const { remote } = store(() => answer(404, '{"error":"no such object"}'));
    const error = await failure(remote.object(SHA256Digest.of(payload)));
    expect((error as RemoteStoreFailure).reason).toEqual({
      kind: "refused",
      status: 404,
      message: "no such object",
      rights: [],
    });
  });
});

describe("RemoteStore", () => {
  // @web-only the request the transport is handed: the store's prefix, the query sorted, the token
  it("addresses the store under its prefix and sends its token", async () => {
    const { remote, requests } = store(
      () =>
        answer(
          200,
          '{"store":"s","epoch":"e","seq":3,"modules":[],"resync":false,"registers":["it5570"]}'
        ),
      "secret"
    );
    const changes = await remote.changes(2, "e", 25);
    expect(changes.registers).toEqual(["it5570"]);
    expect(requests[0]?.url).toBe("http://stub.invalid/cas/v1/changes?epoch=e&since=2&wait=25");
    expect(requests[0]?.headers).toEqual({ Authorization: "Bearer secret" });
    expect(requests[0]?.timeout).toBe(55);
    const empty = store(() => answer(200, "{}"), "");
    await failure(empty.remote.hello());
    expect(empty.requests[0]?.headers).toEqual({});
    expect(empty.requests[0]?.url).toBe("http://stub.invalid/cas/v1/hello");
  });

  // @web-only a server of another protocol version is refused, not guessed at
  it("refuses a server of another protocol", async () => {
    const { remote } = store(() => answer(200, '{"protocol":2,"store":"s","epoch":"e","seq":0}'));
    const error = await failure(remote.hello());
    expect((error as RemoteStoreFailure).reason).toEqual({
      kind: "unexpected",
      text: "protocol 2, not 1",
    });
    expect((error as Error).message).toBe(
      "the analysis server answered unexpectedly: protocol 2, not 1"
    );
  });

  // @web-only a 403 names the rights the token lacks; a refusal with no body of its own says its status
  it("names the rights a 403 says the token lacks", async () => {
    const { remote } = store(() =>
      answer(403, '{"error":"this token has no cas.read right","rights":["cas.read"]}')
    );
    const error = (await failure(remote.modules())) as RemoteStoreFailure;
    expect(error.reason).toEqual({
      kind: "refused",
      status: 403,
      message: "this token has no cas.read right",
      rights: ["cas.read"],
    });
    expect(error.message).toBe("this token has no cas.read right");
    const bare = store(() => answer(403, "<html>"));
    expect(((await failure(bare.remote.modules())) as RemoteStoreFailure).reason).toEqual({
      kind: "refused",
      status: 403,
      message: "forbidden",
      rights: [],
    });
  });

  // @web-only nothing answers: the address and the system's words
  it("says a server that does not answer is out of reach", async () => {
    const { remote } = store(() => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:1");
    });
    const error = (await failure(remote.hello())) as RemoteStoreFailure;
    expect(error.reason).toEqual({
      kind: "unreachable",
      text: "http://stub.invalid: connect ECONNREFUSED 127.0.0.1:1",
    });
    expect(error.message).toBe(
      "no byteripper-server answers at http://stub.invalid: connect ECONNREFUSED 127.0.0.1:1 — is it running, and listening on that address?"
    );
  });

  // @web-only a withdrawn call is cancelled, not a server out of reach
  it("throws the signal's reason when the call is withdrawn", async () => {
    const controller = new Controller();
    const reason = new Error("withdrawn");
    const { remote, requests } = store(
      (request) =>
        new Promise((_, reject) => {
          request.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    const pending = failure(remote.hello(controller));
    await Promise.resolve();
    controller.abort(reason);
    expect(await pending).toBe(reason);
    expect(requests[0]?.signal).toBe(controller);
    expect(await failure(remote.hello(controller))).toBe(reason);
    expect(requests).toHaveLength(1);
  });

  // @web-only an answer of the wrong shape is unexpected, and names the call
  it("takes an answer of the wrong shape for unexpected", async () => {
    const { remote } = store(() => answer(200, '{"modules":7}'));
    const error = (await failure(remote.modules())) as RemoteStoreFailure;
    expect(error.reason.kind).toBe("unexpected");
    expect((error.reason as { text: string }).text).toMatch(/^GET analyses: /u);
  });

  // @web-only what a server from before a call answers: nothing, not a failure
  it("reads a 404 as nothing where upstream does", async () => {
    const { remote } = store(() => answer(404, '{"error":"no route"}'));
    const digest = SHA256Digest.of(payload);
    expect(await remote.objectRoot(digest)).toBeUndefined();
    expect(await remote.codeIndexData(digest, digest)).toBeUndefined();
    expect(await remote.reviewHistory(digest)).toBeUndefined();
    expect(await remote.libraryHistory("id")).toBeUndefined();
    expect(await remote.hasObject(digest)).toBe(false);
  });

  // @web-only `objects/parts`: frames in the order asked, empty for what the server lacks
  it("reads the frames of objects/parts", async () => {
    const one = encodeUtf8("one");
    const two = encodeUtf8("two");
    const first = SHA256Digest.of(one);
    const second = SHA256Digest.of(two);
    const file = Gzip.compress(one);
    const { remote, requests } = store(() =>
      answer(200, joined(frame(first, file), frame(second, new Uint8Array())))
    );
    const files = await remote.gzippedObjects([first, second]);
    expect([...files.keys()]).toEqual([first.hex]);
    expect(files.get(first.hex)).toEqual(file);
    expect(requests[0]?.method).toBe("POST");
    expect(decodeUtf8(requests[0]?.body ?? new Uint8Array())).toBe(
      `{"sha256":["${first.hex}","${second.hex}"]}`
    );

    const corrupt = store(() => answer(200, frame(first, Gzip.compress(two))));
    const error = await failure(corrupt.remote.gzippedObjects([first]));
    expect((error as CodeAnalysisError).reason).toEqual({ kind: "objectCorrupt", text: first.hex });

    const more = store(() => answer(200, joined(frame(first, file), encodeUtf8("x"))));
    expect(
      ((await failure(more.remote.gzippedObjects([first]))) as RemoteStoreFailure).reason
    ).toEqual({ kind: "unexpected", text: "the answer holds more than was asked" });

    const misnamed = store(() => answer(200, frame(second, file)));
    expect(
      ((await failure(misnamed.remote.gzippedObjects([first]))) as RemoteStoreFailure).reason
    ).toEqual({
      kind: "unexpected",
      text: `the answer does not name ${first.hex} where it should`,
    });
  });

  // @web-only the heartbeat: a beat for each `data:` line, however the lines are cut into chunks
  it("calls beat at each data line of the heartbeat", async () => {
    const { remote } = store(() =>
      answer(200, "", async function* () {
        yield encodeUtf8(': hello\n\ndata: {"beat"');
        yield encodeUtf8(':1}\r\n\ndata: {"beat":2}\n');
        yield encodeUtf8('\ndata: {"beat":3}');
      })
    );
    let beats = 0;
    await remote.listenToHeartbeat(() => {
      beats += 1;
    });
    expect(beats).toBe(3);
  });

  // @web-only a server from before the heartbeat refuses it; a stream that breaks is the network lost
  it("refuses with the server's 404 and loses a broken stream", async () => {
    const { remote } = store(() => answer(404, '{"error":"no route"}'));
    expect(
      ((await failure(remote.listenToHeartbeat(() => {}))) as RemoteStoreFailure).reason
    ).toEqual({ kind: "refused", status: 404, message: "no route", rights: [] });
    const broken = store(() =>
      answer(200, "", async function* () {
        yield encodeUtf8('data: {"beat":1}\n');
        throw new Error("socket hang up");
      })
    );
    let beats = 0;
    const error = (await failure(
      broken.remote.listenToHeartbeat(() => {
        beats += 1;
      })
    )) as RemoteStoreFailure;
    expect(beats).toBe(1);
    expect(error.reason).toEqual({
      kind: "unreachable",
      text: "http://stub.invalid: socket hang up",
    });
  });

  // @web-only a heartbeat line that never ends is refused before it grows without bound
  it("refuses a heartbeat line longer than any beat", async () => {
    let sent = 0;
    const { remote } = store(() =>
      answer(200, "", async function* () {
        yield encodeUtf8('data: {"beat":1}\n');
        for (;;) {
          sent += 4096;
          yield new Uint8Array(4096).fill(0x61);
        }
      })
    );
    let beats = 0;
    const error = (await failure(
      remote.listenToHeartbeat(() => {
        beats += 1;
      })
    )) as RemoteStoreFailure;
    expect(beats).toBe(1);
    expect(error.reason).toEqual({
      kind: "unexpected",
      text: `a heartbeat line longer than ${HEARTBEAT_LINE_LIMIT} bytes`,
    });
    expect(sent).toBeLessThan(HEARTBEAT_LINE_LIMIT + 8192);
  });

  // @web-only a frame of objects/parts inflates to a part's size at most
  it("inflates a frame no further than a part may be", async () => {
    const one = encodeUtf8("one");
    const limits: number[] = [];
    installStoreCodec({
      inflateRaw: (data, limit) => {
        limits.push(limit);
        return PURE_STORE_CODEC.inflateRaw(data, limit);
      },
    });
    try {
      const { remote } = store(() => answer(200, frame(SHA256Digest.of(one), Gzip.compress(one))));
      await remote.gzippedObjects([SHA256Digest.of(one)]);
    } finally {
      installStoreCodec();
    }
    expect(limits).toEqual([PART_INFLATED_LIMIT]);
    expect(PART_INFLATED_LIMIT).toBeLessThan(1 << 30);
    // Past the limit, a file is no gzip file this store reads.
    expect(Gzip.decompress(Gzip.compress(new Uint8Array(64)), 63)).toBeUndefined();
    expect(Gzip.decompress(Gzip.compress(new Uint8Array(64)), 64)).toEqual(new Uint8Array(64));
  });

  // @web-only an answer larger than the transport takes is the server's answer, not silence
  it("takes an answer too large for unexpected, not for a server out of reach", async () => {
    const { remote } = store(() => ({
      status: 200,
      bytes: async () => {
        throw Object.assign(new Error("the answer is larger than 8 bytes"), {
          name: ANSWER_TOO_LARGE,
        });
      },
      chunks: async function* () {},
    }));
    const error = (await failure(remote.hello())) as RemoteStoreFailure;
    expect(error.reason).toEqual({
      kind: "unexpected",
      text: "GET hello: the answer is larger than 8 bytes",
    });
  });
});
