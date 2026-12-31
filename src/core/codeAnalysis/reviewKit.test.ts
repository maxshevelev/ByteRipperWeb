import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { AgentToolError, CancelSource } from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { CallSignal, GhidraHostError } from "@/core/codeAnalysis/ghidraBackend";
import type { StoreSignal } from "@/core/codeAnalysis/remoteStore";
import {
  ReviewKit,
  ReviewKitCache,
  ReviewKitContent,
  type ReviewKitDisk,
  type ReviewKitSource,
} from "@/core/codeAnalysis/reviewKit";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * The review kit: fetched and kept by the app, offered to agents as prompts and resources.
 *
 * Ported from upstream's `Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift`; the
 * two of its tests that read the checkout's skills folder test the server's half, which the web
 * does not run.
 */

const kitOf = (texts: Record<string, string>): ReviewKit =>
  new ReviewKit(new Map(Object.entries(texts)));

/** @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.kit */
const fixture = (
  review = "Review · {{mac}} reads byteripper://kit/ghidra-review/SKILL.md"
): ReviewKit =>
  kitOf({
    "review-roles/roles/review.md": review,
    "review-roles/roles/reviewer.md": "Reviewer · {{mac}}",
    "review-roles/roles/verifier.md": "Verifier · {{mac}}",
    "ghidra-review/SKILL.md": "# Common",
    "ghidra-uefi/SKILL.md": "# Rules",
  });

/** A manifest as the server's encoder writes it. */
const manifestBody = (kit: ReviewKit): Uint8Array =>
  encodeUtf8(JSON.stringify({ version: kit.manifest.version, files: kit.manifest.files }));

/**
 * The analysis server's kit routes, in memory.
 *
 * @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#FakeServer
 */
class FakeServer {
  kit: ReviewKit;
  reachable = true;
  tamper: string | undefined;
  filesRead: string[] = [];
  ended = 0;
  readonly name: string;

  constructor(kit: ReviewKit, name = "0123456789abcdef") {
    this.kit = kit;
    this.name = name;
  }

  get source(): ReviewKitSource {
    return {
      server: this.name,
      manifest: async () => {
        if (!this.reachable) throw new GhidraHostError("owner", "cannot connect to the host");
        return manifestBody(this.kit);
      },
      file: async (path) => {
        if (!this.reachable) throw new GhidraHostError("owner", "cannot connect to the host");
        this.filesRead.push(path);
        if (path === this.tamper) return encodeUtf8("changed on the way");
        return encodeUtf8(this.kit.texts.get(path) ?? "");
      },
      end: () => {
        this.ended += 1;
      },
    };
  }
}

/** The disk, in memory: a folder per server, each replaced whole. */
class MemoryDisk implements ReviewKitDisk {
  readonly folders = new Map<string, Map<string, Uint8Array>>();

  async read(server: string, path: string): Promise<Uint8Array | undefined> {
    return this.folders.get(server)?.get(path);
  }

  async replace(server: string, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
    this.folders.set(server, new Map(files));
  }
}

/** @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.cache */
const cacheOf = (
  disk: ReviewKitDisk,
  server: () => FakeServer | undefined,
  interval = 60
): ReviewKitCache => new ReviewKitCache({ disk, interval, source: async () => server()?.source });

describe("the review kit", () => {
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testTheVersionFollowsTheContentNotTheOrder
  it("is versioned by its content, not its order", () => {
    const one = kitOf({ "a.md": "one", "b.md": "two" });
    const same = kitOf({ "b.md": "two", "a.md": "one" });
    const changed = kitOf({ "a.md": "one", "b.md": "three" });
    expect(one.manifest).toEqual(same.manifest);
    expect(one.manifest.version).not.toBe(changed.manifest.version);
    expect(one.manifest.files.map((file) => file.path)).toEqual(["a.md", "b.md"]);
  });

  // The version is upstream's own digest: the first 16 hex digits of the SHA-256 of a line per
  // file, its path and its digest — the string the server sends, which a copy is compared by.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.Manifest.init
  it("is versioned as the server versions it", () => {
    const kit = kitOf({ "a.md": "one" });
    // SHA-256 of "one" and of "a.md 7692c3ad…\n", as `shasum -a 256` gives them.
    expect(kit.manifest.files).toEqual([
      {
        path: "a.md",
        sha256: "7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed",
        size: 3,
      },
    ]);
    expect(kit.manifest.version).toBe("df188e82f17aa32c");
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testTheLeadIsAPromptAndEveryFileAResource
  it("gives the lead as a prompt and every file as a resource", async () => {
    const kit = fixture();
    expect(kit.resource("file:///etc/passwd", "Bench")).toBeUndefined();
    expect(kit.resource("byteripper://kit/../secret.md", "Bench")).toBeUndefined();

    const server = new FakeServer(kit);
    const content = new ReviewKitContent(
      cacheOf(new MemoryDisk(), () => server),
      () => "Bench"
    );
    expect((await content.prompts()).map((prompt) => prompt.name)).toEqual(["review"]);
    const lead = await content.prompt("review", {});
    expect(
      lead.text.startsWith("Review · Bench reads byteripper://kit/ghidra-review/SKILL.md")
    ).toBe(true);
    const resources = await content.resources();
    expect(resources.length).toBe(5);
    const reviewer = await content.resource("byteripper://kit/review-roles/roles/reviewer.md");
    expect(reviewer.text, "a subagent's role names this computer").toBe("Reviewer · Bench");
    expect(resources.find((resource) => resource.uri === reviewer.uri)?.size).toBe(
      encodeUtf8(reviewer.text).length
    );
    const refused = await content.prompt("reviewer", {}).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AgentToolError);
    expect((refused as Error).message).toContain("has: review.");
  });

  // The listing, field by field, as upstream's `resources(mac:)` gives it.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.resources
  it("describes each file it offers", () => {
    const kit = kitOf({
      "ghidra-review/SKILL.md": "# Common",
      "ghidra-review/reference/description.md": "{{mac}}",
      "review-roles/roles/review.md": "ghidra_review_rules",
    });
    expect(kit.resources("Bench-7")).toEqual([
      {
        uri: "byteripper://kit/ghidra-review/SKILL.md",
        name: "SKILL.md",
        title: "ghidra-review/SKILL.md",
        description: "The rules every review follows, whatever the module. Read first.",
        size: 8,
      },
      {
        uri: "byteripper://kit/ghidra-review/reference/description.md",
        name: "description.md",
        title: "ghidra-review/reference/description.md",
        description: "Reference of the review rules: description.md.",
        size: 7,
      },
      {
        uri: "byteripper://kit/review-roles/roles/review.md",
        name: "review.md",
        title: "review-roles/roles/review.md",
        description: "The lead session's role.",
        size: 19,
      },
    ]);
    expect(kit.prompts).toEqual([
      {
        name: "review",
        title: "Review",
        description:
          "Start this session as the lead of this PC's firmware reviews: it gives each module to a reviewer subagent, checks the result and reports to the person. Choose the module afterwards.",
      },
    ]);
  });

  // A server from before the lead's role gives a kit with the roles of two sessions: no prompt of
  // it is offered, its rules still are.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testAnOlderServersKitOffersNoPrompt
  it("of an older server offers no prompt", async () => {
    const older = kitOf({
      "review-roles/roles/reviewer.md": "Reviewer · {{mac}}",
      "review-roles/roles/verifier.md": "Verifier · {{mac}}",
      "ghidra-uefi/SKILL.md": "# Rules",
    });
    const server = new FakeServer(older);
    const content = new ReviewKitContent(
      cacheOf(new MemoryDisk(), () => server),
      () => "Bench"
    );
    expect(await content.prompts()).toEqual([]);
    expect((await content.resources()).length).toBe(3);
    const refused = await content.prompt("review", {}).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AgentToolError);
    expect((refused as Error).message).toContain("update the server");
  });
});

describe("the kit's copy", () => {
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testTheAppKeepsTheLastKitWhenTheServerCannotBeReached
  it("is kept when the server cannot be reached", async () => {
    const disk = new MemoryDisk();
    const server = new FakeServer(fixture());
    const fetched = await cacheOf(disk, () => server).current();
    expect(fetched?.manifest).toEqual(fixture().manifest);

    server.reachable = false;
    const later = cacheOf(disk, () => server); // the app started again
    expect((await later.current())?.manifest, "the copy on disk").toEqual(fixture().manifest);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testAChangedKitIsFetchedAgainAndOnlyTheChangedFiles
  it("is fetched again when it changed, and only the files that changed", async () => {
    const server = new FakeServer(fixture());
    const cache = cacheOf(new MemoryDisk(), () => server, 0);
    await cache.current();
    expect(server.filesRead.length).toBe(5);
    server.kit = fixture("Review · {{mac}}, again");
    server.filesRead = [];
    const changed = await cache.current();
    expect(changed?.prompt("review", "M")?.text).toMatch(/^Review · M, again/u);
    expect(server.filesRead).toEqual(["review-roles/roles/review.md"]);
    server.filesRead = [];
    await cache.current();
    expect(server.filesRead, "the same version reads no file").toEqual([]);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testTheCacheSaysWhetherItsLastFetchTookTheKit
  it("says whether its last fetch took the kit", async () => {
    const server = new FakeServer(fixture());
    const cache = cacheOf(new MemoryDisk(), () => server);
    expect(cache.fetched).toBeUndefined();
    await cache.current();
    expect(cache.fetched).toBe(true);
    server.reachable = false;
    const kept = await cache.current({ force: true });
    expect(cache.fetched).toBe(false);
    expect(kept, "the copy is still served").toBeDefined();
  });

  // Fetched at most once a minute: within it, the copy is served and nothing is asked.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.current
  it("is fetched at most once an interval", async () => {
    const server = new FakeServer(fixture());
    const cache = cacheOf(new MemoryDisk(), () => server, 60);
    const start = new Date(1_000_000);
    await cache.current({ now: start });
    server.kit = fixture("Review · {{mac}}, again");
    const within = await cache.current({ now: new Date(start.getTime() + 59_000) });
    expect(within?.prompt("review", "M")?.text).toContain("reads");
    const after = await cache.current({ now: new Date(start.getTime() + 60_000) });
    expect(after?.prompt("review", "M")?.text).toMatch(/^Review · M, again/u);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testAFileThatDoesNotMatchItsManifestIsNotTaken
  it("does not take a file that does not match its manifest", async () => {
    const disk = new MemoryDisk();
    const server = new FakeServer(fixture());
    server.tamper = "ghidra-uefi/SKILL.md";
    expect(await cacheOf(disk, () => server).current()).toBeUndefined();
    expect(disk.folders.size).toBe(0);
  });

  // What is not UTF-8, a file larger than a kit's can be, a manifest that cannot be read or does
  // not match what its files make: none of it is taken, nor kept.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.fetch
  it("takes nothing of a kit that does not hold together", async () => {
    const tries: ((server: FakeServer) => ReviewKitSource)[] = [
      (server) => ({ ...server.source, file: async () => new Uint8Array([0xff, 0xfe]) }),
      (server) => ({ ...server.source, manifest: async () => encodeUtf8("not json") }),
      (server) => ({
        ...server.source,
        manifest: async () =>
          encodeUtf8(JSON.stringify({ version: "0000000000000000", files: [] })),
      }),
      (server) => ({
        ...server.source,
        manifest: async () =>
          encodeUtf8(
            JSON.stringify({
              version: server.kit.manifest.version,
              files: server.kit.manifest.files.map((file) => ({ ...file, size: file.size + 1 })),
            })
          ),
      }),
      (server) => ({
        ...server.source,
        manifest: async () => new Uint8Array(1024 * 1024 + 1),
      }),
    ];
    for (const [index, make] of tries.entries()) {
      const disk = new MemoryDisk();
      const server = new FakeServer(fixture());
      const cache = new ReviewKitCache({ disk, source: async () => make(server) });
      expect(await cache.current(), `try ${index}`).toBeUndefined();
      expect(cache.fetched, `try ${index}`).toBe(false);
      expect(disk.folders.size, `try ${index}`).toBe(0);
    }
  });

  // A copy on disk is read only when whole: a file missing, changed or not UTF-8, or a manifest
  // not its files', and there is no copy — the next fetch makes one.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.load
  it("is read only when whole", async () => {
    const server = new FakeServer(fixture());
    const breaks: ((files: Map<string, Uint8Array>) => void)[] = [
      (files) => files.delete("ghidra-uefi/SKILL.md"),
      (files) => files.set("ghidra-uefi/SKILL.md", encodeUtf8("# Other")),
      (files) => files.set("ghidra-uefi/SKILL.md", new Uint8Array([0xc3])),
      (files) => files.set("manifest.json", encodeUtf8("{")),
      (files) => files.delete("manifest.json"),
    ];
    for (const [index, breakIt] of breaks.entries()) {
      const disk = new MemoryDisk();
      await cacheOf(disk, () => server).current();
      const files = disk.folders.get(server.name);
      if (files === undefined) throw new Error("no copy kept");
      breakIt(files);
      server.reachable = false;
      expect(await cacheOf(disk, () => server).current(), `break ${index}`).toBeUndefined();
      server.reachable = true;
    }
  });

  // The kept copy holds the kit's files and its manifest, nothing else: no token, no address.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.save
  it("holds the kit's files and its manifest alone", async () => {
    const disk = new MemoryDisk();
    const server = new FakeServer(fixture());
    await cacheOf(disk, () => server).current();
    const files = disk.folders.get(server.name);
    expect([...(files?.keys() ?? [])].sort()).toEqual(
      [...fixture().manifest.files.map((file) => file.path), "manifest.json"].sort()
    );
    const manifest = JSON.parse(decodeUtf8(files?.get("manifest.json") ?? new Uint8Array()));
    expect(Object.keys(manifest)).toEqual(["files", "version"]);
    expect(manifest.version).toBe(fixture().manifest.version);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testAManifestNamingAPathOutOfTheFolderIsRefused
  it("refuses a manifest naming a path out of the folder", () => {
    expect(ReviewKitCache.safe("../secret.md")).toBe(false);
    expect(ReviewKitCache.safe("/etc/x.md")).toBe(false);
    expect(ReviewKitCache.safe("a//b.md")).toBe(false);
    expect(ReviewKitCache.safe("ghidra-uefi/scripts/cas.py")).toBe(false);
    expect(ReviewKitCache.safe("ghidra-review/reference/cas.md")).toBe(true);
  });

  // A copy is kept on a Windows disk too, where a backslash, a drive, a device's name or a name
  // the system cuts short leaves the folder or names something else.
  // @upstream-differs Windows paths, which upstream's macOS folder never meets
  it("refuses a path that leaves the folder on Windows", () => {
    for (const path of [
      "..\\secret.md",
      "a\\..\\..\\b.md",
      "C:/x.md",
      "C:x.md",
      "\\\\server\\share\\x.md",
      "CON.md",
      "ghidra-review/nul.md",
      "aux/x.md",
      "COM1.md",
      "lpt9.txt.md",
      "a./b.md",
      "a /b.md",
      "a/b.md ",
      "a\u0000.md",
      "",
      ".md/..",
      "./a.md",
    ]) {
      expect(ReviewKitCache.safe(path), JSON.stringify(path)).toBe(false);
    }
    for (const path of ["console.md", "ghidra-review/reference/com.md", "a.b/c.md", "COM10.md"]) {
      expect(ReviewKitCache.safe(path), path).toBe(true);
    }
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testAManifestNamingAPathOutOfTheFolderIsRefused
  it("is not taken when its manifest names a path out of the folder", async () => {
    const disk = new MemoryDisk();
    const server = new FakeServer(kitOf({ "..\\x.md": "x" }));
    const cache = cacheOf(disk, () => server);
    expect(await cache.current()).toBeUndefined();
    expect(server.filesRead).toEqual([]);
    expect(disk.folders.size).toBe(0);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testNoServerNamedOffersNothingEvenWithACopyOnDisk
  it("offers nothing while no server is named, even with a copy on disk", async () => {
    const disk = new MemoryDisk();
    const server = new FakeServer(fixture());
    await cacheOf(disk, () => server).current();
    const none = cacheOf(disk, () => undefined);
    expect(await none.current()).toBeUndefined();
    const content = new ReviewKitContent(none, () => "M");
    expect(await content.prompts()).toEqual([]);
    expect(await content.resources()).toEqual([]);
    const refused = await content
      .resource("byteripper://kit/ghidra-uefi/SKILL.md")
      .catch((error: unknown) => error);
    expect((refused as Error).message).toBe(ReviewKitContent.noKit);
  });

  // Each server has its own copy: one server's kit is never served for another, nor its files
  // taken into the other's.
  // @upstream-differs one copy per server, where upstream keeps one
  it("is one per server, never mixed", async () => {
    const disk = new MemoryDisk();
    const first = new FakeServer(fixture(), "aaaaaaaaaaaaaaaa");
    const second = new FakeServer(kitOf({ "ghidra-uefi/SKILL.md": "# Rules" }), "bbbbbbbbbbbbbbbb");
    let named: FakeServer | undefined = first;
    const cache = cacheOf(disk, () => named, 0);
    expect((await cache.current())?.manifest).toEqual(fixture().manifest);
    named = second;
    second.reachable = false;
    expect(await cache.current(), "the second server's kit is not the first's").toBeUndefined();
    second.reachable = true;
    expect((await cache.current())?.manifest.files.map((file) => file.path)).toEqual([
      "ghidra-uefi/SKILL.md",
    ]);
    expect(second.filesRead, "none of the first server's files is taken").toEqual([
      "ghidra-uefi/SKILL.md",
    ]);
    named = first;
    first.reachable = false;
    expect((await cache.current())?.manifest, "the first server's copy").toEqual(
      fixture().manifest
    );
    expect([...disk.folders.keys()].sort()).toEqual(["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"]);
  });

  // A read withdrawn ends the fetch under way: the copy held stays, and the next question asks
  // the server again; the source is let go whatever the end.
  // @web-only upstream's kit is read to its end
  it("ends a fetch its caller withdrew", async () => {
    const server = new FakeServer(fixture());
    let release: (() => void) | undefined;
    let signalSeen: StoreSignal | undefined;
    const source: ReviewKitSource = {
      ...server.source,
      manifest: (signal) =>
        new Promise((resolve, reject) => {
          signalSeen = signal;
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
          release = () => resolve(manifestBody(server.kit));
        }),
    };
    const cache = new ReviewKitCache({ disk: new MemoryDisk(), source: async () => source });
    const listeners = new Set<() => void>();
    const signal: StoreSignal & { cancel(): void } = {
      aborted: false,
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
      cancel() {
        (this as { aborted: boolean }).aborted = true;
        for (const listener of listeners) listener();
      },
    };
    const asked = cache.current({ signal });
    for (let turn = 0; turn < 10 && signalSeen === undefined; turn++) await Promise.resolve();
    expect(signalSeen).toBe(signal);
    signal.cancel();
    release = undefined as (() => void) | undefined;
    await expect(asked).rejects.toThrow();
    expect(cache.fetched).toBeUndefined();
    expect(server.ended).toBe(1);
    const again = cache.current();
    for (let turn = 0; turn < 10 && release === undefined; turn++) await Promise.resolve();
    (release as (() => void) | undefined)?.();
    expect((await again)?.manifest).toEqual(fixture().manifest);
  });
});

describe("the kit's questions", () => {
  /** A source whose manifest waits until it is let go, or broken off as `stopCalls` breaks it. */
  const held = (server: FakeServer) => {
    const waiting: { release(): void; stop(): void }[] = [];
    const source: ReviewKitSource = {
      ...server.source,
      manifest: () =>
        new Promise((resolve, reject) => {
          waiting.push({
            release: () => resolve(manifestBody(server.kit)),
            stop: () =>
              reject(new GhidraHostError("owner", "The call was stopped.", { stopped: true })),
          });
        }),
    };
    return { source, waiting };
  };
  const turns = async (until: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 50 && !until(); turn++) await Promise.resolve();
  };

  // A server changed while its kit is read: the answer is the copy of the server named when it
  // is given, the read broken off or not.
  // @upstream-differs upstream's fetch is not ended by a change of the setting
  it("answers with the copy of the server named when the answer is given", async () => {
    for (const ending of ["stopped", "answered"] as const) {
      const first = new FakeServer(fixture(), "aaaaaaaaaaaaaaaa");
      const second = new FakeServer(kitOf({ "ghidra-uefi/SKILL.md": "# B" }), "bbbbbbbbbbbbbbbb");
      const slow = held(first);
      let named: ReviewKitSource = slow.source;
      const cache = new ReviewKitCache({ disk: new MemoryDisk(), source: async () => named });
      const asked = cache.current();
      await turns(() => slow.waiting.length > 0);
      named = second.source;
      if (ending === "stopped") slow.waiting[0]?.stop();
      else slow.waiting[0]?.release();
      const kit = await asked;
      expect(kit?.texts.get("ghidra-uefi/SKILL.md"), ending).toBe("# B");
      expect(kit?.texts.has("review-roles/roles/review.md"), ending).toBe(false);
    }
  });

  // A read broken off by a change of the server or its token is no try; nor is one refused
  // before the token changed, once the cache is told (`forget`): the next question fetches.
  // @upstream-differs upstream's Settings page alone fetches again, by current(force: true), as
  // this one's does too (`reviewAgents`); an agent may ask before the tab is shown
  it("fetches at once after a read broken off, or once told the token changed", async () => {
    const server = new FakeServer(fixture());
    const slow = held(server);
    const cache = new ReviewKitCache({ disk: new MemoryDisk(), source: async () => slow.source });
    const asked = cache.current();
    await turns(() => slow.waiting.length > 0);
    slow.waiting[0]?.stop();
    const again = cache.current();
    await turns(() => slow.waiting.length > 1);
    expect(slow.waiting.length, "the broken read is asked again at once").toBe(2);
    slow.waiting[1]?.release();
    expect((await asked)?.manifest).toEqual(fixture().manifest);
    expect((await again)?.manifest).toEqual(fixture().manifest);

    // A wrong token: refused, and within the minute nothing is asked again...
    const refusing = new FakeServer(fixture());
    let refused = true;
    const source: ReviewKitSource = {
      ...refusing.source,
      manifest: async (signal) => {
        if (refused) throw new GhidraHostError("refused", "forbidden");
        return refusing.source.manifest(signal);
      },
    };
    const wrong = new ReviewKitCache({ disk: new MemoryDisk(), source: async () => source });
    expect(await wrong.current()).toBeUndefined();
    expect(wrong.fetched).toBe(false);
    refused = false;
    expect(await wrong.current(), "within the minute").toBeUndefined();
    // ...until the right one is entered.
    wrong.forget();
    expect((await wrong.current())?.manifest).toEqual(fixture().manifest);
  });

  // As upstream's reentrant actor: a question asked while a fetch waits is given the copy there
  // is at once, and waits only when there is none.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.current
  it("gives the copy there is while a fetch waits, and waits only when there is none", async () => {
    const server = new FakeServer(fixture());
    const slow = held(server);
    const cache = new ReviewKitCache({
      disk: new MemoryDisk(),
      interval: 0,
      source: async () => slow.source,
    });
    // None yet: the second question waits for the fetch.
    const first = cache.current();
    await turns(() => slow.waiting.length > 0);
    let waitedDone = false;
    const second = cache.current().then((kit) => {
      waitedDone = true;
      return kit;
    });
    await turns(() => false);
    expect(waitedDone, "no copy: it waits").toBe(false);
    slow.waiting[0]?.release();
    expect((await first)?.manifest).toEqual(fixture().manifest);
    expect((await second)?.manifest).toEqual(fixture().manifest);
    expect(slow.waiting.length, "one fetch for both").toBe(1);

    // A copy there: a question while the next fetch waits is answered with it at once.
    server.kit = fixture("Review · {{mac}}, again");
    const third = cache.current();
    await turns(() => slow.waiting.length > 1);
    const fourth = await cache.current();
    expect(fourth?.prompt("review", "M")?.text).toContain("reads");
    slow.waiting[1]?.release();
    expect((await third)?.prompt("review", "M")?.text).toMatch(/^Review · M, again/u);
  });

  // The Settings page's question (`force`) reads `fetched` by its answer: with a copy there and the
  // cache told the token changed (`forget`), it waits for a fetch under way rather than answering
  // at once with `fetched` still unknown, and begins its own when that one ended "again".
  // @upstream-differs upstream has no fetch to share: each question fetches by itself
  const setUp = async () => {
    const server = new FakeServer(fixture());
    const slow = held(server);
    const cache = new ReviewKitCache({ disk: new MemoryDisk(), source: async () => slow.source });
    const kept = cache.current();
    await turns(() => slow.waiting.length > 0);
    slow.waiting[0]?.release();
    await kept;
    cache.forget();
    return { cache, slow };
  };
  const settled = (promise: Promise<unknown>) => {
    const state = { done: false };
    promise.then(
      () => {
        state.done = true;
      },
      () => {
        state.done = true;
      }
    );
    return state;
  };

  it("waits for a fetch under way when forced: an agent reads the kit as Settings asks", async () => {
    const { cache, slow } = await setUp();
    const agent = cache.current();
    await turns(() => slow.waiting.length > 1);
    const settings = cache.current({ force: true });
    const told = settled(settings);
    await turns(() => false);
    expect(told.done, "Settings waits for the agent's fetch").toBe(false);
    slow.waiting[1]?.release();
    expect((await settings)?.manifest).toEqual(fixture().manifest);
    expect(cache.fetched).toBe(true);
    await agent;
    expect(slow.waiting.length, "one fetch for both").toBe(2);
  });

  it("waits for a fetch under way when forced: two Settings pages ask at once", async () => {
    const { cache, slow } = await setUp();
    const one = cache.current({ force: true });
    await turns(() => slow.waiting.length > 1);
    const other = cache.current({ force: true });
    const told = settled(other);
    await turns(() => false);
    expect(told.done, "the second page waits too").toBe(false);
    slow.waiting[1]?.release();
    await one;
    expect(cache.fetched).toBe(true);
    expect((await other)?.manifest).toEqual(fixture().manifest);
    expect(cache.fetched).toBe(true);
  });

  it("waits for a fetch under way when forced: a new question comes right after the former was cancelled", async () => {
    const { cache, slow } = await setUp();
    const withdrawn = new CallSignal();
    const former = cache.current({ force: true, signal: withdrawn });
    await turns(() => slow.waiting.length > 1);
    withdrawn.cancel();
    const next = cache.current({ force: true });
    slow.waiting[1]?.stop();
    await expect(former).rejects.toThrow();
    await turns(() => slow.waiting.length > 2);
    expect(slow.waiting.length, "the new question fetches for itself").toBe(3);
    slow.waiting[2]?.release();
    expect((await next)?.manifest).toEqual(fixture().manifest);
    expect(cache.fetched).toBe(true);
  });

  // The name is put in as it is: a `$&` in it is no pattern.
  // @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.given
  it("puts the computer's name in as it is", () => {
    const kit = fixture();
    expect(kit.prompt("review", "A$&B$1$$")?.text.split("\n")[0]).toBe(
      "Review · A$&B$1$$ reads byteripper://kit/ghidra-review/SKILL.md"
    );
    expect(kit.resource("byteripper://kit/review-roles/roles/reviewer.md", "$'x")?.text).toBe(
      "Reviewer · $'x"
    );
  });
});

// Upstream's `Design/TOOL_CONTRACTS.md` §9.7.
describe("the rules through a tool", () => {
  type Page = {
    readonly path: string;
    readonly kit: string;
    readonly text: string;
    readonly next: string | null;
  };
  type Files = {
    readonly kit: string;
    readonly files: readonly { path: string; description: string; size: number }[];
  };
  const contentOf = (server: FakeServer | undefined, mac = "M"): ReviewKitContent =>
    new ReviewKitContent(
      cacheOf(new MemoryDisk(), () => server, 0),
      () => mac
    );

  /** @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.rules */
  const rules = async (content: ReviewKitContent, args: Record<string, Json>): Promise<unknown> => {
    const tool = content.rulesTool();
    const answer = await tool.run({
      tool: tool.name,
      arguments: new AgentArguments(args),
      progress: () => undefined,
      signal: new CancelSource().signal,
    });
    if (answer.kind !== "json") throw new Error("no JSON");
    return answer.value;
  };

  /** @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.pages */
  const pages = async (content: ReviewKitContent, path: string): Promise<string[]> => {
    const texts: string[] = [];
    let after: string | null = null;
    do {
      const page = (await rules(content, after === null ? { path } : { path, after })) as Page;
      expect(page.path).toBe(path);
      texts.push(page.text);
      after = page.next;
    } while (after !== null && texts.length < 50);
    return texts;
  };

  /** @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.refusal */
  const refusal = async (
    content: ReviewKitContent,
    args: Record<string, Json>
  ): Promise<string> => {
    const error = await rules(content, args).then(
      (value) => new Error(`no refusal: ${JSON.stringify(value)}`),
      (thrown: unknown) => thrown
    );
    expect(error).toBeInstanceOf(AgentToolError);
    return (error as Error).message;
  };

  const LONG = "a rule\n".repeat(5_000);
  const size = (text: string): number => encodeUtf8(text).length;

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testTheToolGivesEveryFileAsItsResourceDoes
  // @upstream-differs a kit made here: upstream's test reads its checkout's skills folder
  it("gives every file as its resource does", async () => {
    const kit = kitOf({
      ...Object.fromEntries(fixture().texts),
      "ghidra-review/SKILL.md": `{{mac}}\n${"Правило — первое.\n".repeat(3_000)}`,
    });
    const content = contentOf(new FakeServer(kit), "Bench");
    let most = 0;
    for (const file of kit.manifest.files) {
      const resource = await content.resource(`${ReviewKit.resourceScheme}${file.path}`);
      const read = await pages(content, file.path);
      expect(read.join(""), file.path).toBe(resource.text);
      expect(
        read.every((text) => size(text) <= ReviewKitContent.pageBytes),
        file.path
      ).toBe(true);
      most = Math.max(most, read.length);
    }
    expect(most, "a file of several pages is among them").toBeGreaterThan(1);

    const listed = (await rules(content, {})) as Files;
    expect(listed.kit).toBe(kit.manifest.version);
    expect(listed.files).toEqual(
      kit.resources("Bench").map((file) => ({
        path: file.title,
        description: file.description,
        size: file.size,
      }))
    );
    const byAddress = (await rules(content, {
      path: "byteripper://kit/review-roles/roles/reviewer.md",
    })) as Page;
    expect(byAddress.path).toBe("review-roles/roles/reviewer.md");
    expect(byAddress.text).toBe("Reviewer · Bench");
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testPagesAreWholeLinesWhateverTheText
  it("gives pages of whole lines, whatever the text", async () => {
    const long = "ж".repeat(ReviewKitContent.pageBytes);
    const exact = `${"a".repeat(ReviewKitContent.pageBytes - 1)}\n`;
    for (const text of [
      "",
      "\n",
      "one",
      "one\n",
      "\n\none\n\n",
      `a\n${long}\nb`,
      long,
      "a\r\nb\r\n",
      "line of text\n".repeat(5_000),
      exact,
      `${exact}b`,
    ]) {
      const kit = kitOf({ ...Object.fromEntries(fixture().texts), "ghidra-uefi/SKILL.md": text });
      const read = await pages(contentOf(new FakeServer(kit)), "ghidra-uefi/SKILL.md");
      expect(read.join("") === text, text.slice(0, 20)).toBe(true);
      expect(read.slice(0, -1).every((page) => page.endsWith("\n"))).toBe(true);
    }
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testTheToolRefusesWhatIsNotThere
  it("refuses what is not there", async () => {
    const texts = {
      ...Object.fromEntries(fixture().texts),
      "ghidra-review/SKILL.md": LONG,
      "ghidra-uefi/SKILL.md": LONG,
    };
    const server = new FakeServer(kitOf(texts));
    const content = contentOf(server);
    expect(await refusal(content, { path: "../secret.md" })).toContain("has no ../secret.md");
    const path = "ghidra-review/SKILL.md";
    const next = ((await rules(content, { path })) as Page).next as string;
    expect(next).toMatch(/^\d+:[0-9a-f]{16}$/u);
    const bound = next.slice(next.indexOf(":"));
    for (const [args, what] of [
      [{ path: "ghidra-uefi/SKILL.md", after: next }, "another file"],
      [{ path, after: "x" }, "no cursor"],
      [{ path, after: bound }, "no place"],
      [{ path, after: `0${bound}` }, "the start"],
      [{ path, after: `3${bound}` }, "within a line"],
      [{ path, after: `${size(LONG)}${bound}` }, "the end"],
    ] as const) {
      expect(await refusal(content, args), what).toContain("from the start");
    }
    expect(await refusal(content, { after: next })).toContain("goes with the `path`");
    server.kit = kitOf({ ...texts, "ghidra-ec/SKILL.md": "# New" });
    expect(await refusal(content, { path, after: next }), "a changed kit").toContain(
      "from the start"
    );
    expect(await refusal(contentOf(undefined), {})).toBe(ReviewKitContent.noKit);
  });

  // The lead learns of the tool from the server's text, or from the app where that text is older;
  // never twice.
  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/ReviewKitTests.swift#ReviewKitTests.testTheLeadIsToldOfTheToolOnce
  // @upstream-differs the checkout's own roles, which name the tool, are the server's
  it("is told to the lead once", () => {
    const older = fixture();
    const lead = older.prompt("review", "M")?.text ?? "";
    expect(lead).toContain("\n\n## Subagents and the rules\n\n");
    expect(lead).toContain("The tool\n`ghidra_review_rules` of `byteripper` gives");
    expect(lead.endsWith("has read them.\n")).toBe(true);
    const path = "review-roles/roles/review.md";
    expect(older.resource(`${ReviewKit.resourceScheme}${path}`, "M")?.text).toBe(lead);
    expect(older.resources("M").find((file) => file.title === path)?.size).toBe(size(lead));
    expect(
      older.resource(`${ReviewKit.resourceScheme}review-roles/roles/verifier.md`, "M")?.text
    ).toBe("Verifier · M");
    const own = fixture("Brief with ghidra_review_rules.");
    expect(own.prompt("review", "M")?.text).toBe("Brief with ghidra_review_rules.");
  });
});
