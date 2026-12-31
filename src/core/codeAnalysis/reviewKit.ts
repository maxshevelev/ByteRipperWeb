import { AgentSchema } from "@/core/agent/agentArguments";
import type {
  AgentContent,
  AgentPrompt,
  AgentPromptText,
  AgentResource,
  AgentResourceText,
} from "@/core/agent/agentContent";
import {
  AgentCancelled,
  type AgentTool,
  AgentToolError,
  type CancelSignal,
  jsonAnswer,
  READ_ONLY,
} from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import {
  GhidraHostError,
  KIT_FILE_BYTES,
  KIT_MANIFEST_BYTES,
} from "@/core/codeAnalysis/ghidraBackend";
import { storeSignal } from "@/core/codeAnalysis/ghidraTools";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import type { StoreSignal } from "@/core/codeAnalysis/remoteStore";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/** One file of the kit, as its manifest names it. @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.File */
export interface ReviewKitFile {
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.File.path */
  readonly path: string;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.File.sha256 */
  readonly sha256: string;
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.File.size */
  readonly size: number;
}

/**
 * The kit's manifest: its files by path, and a version that is a digest of every path and its
 * content.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.Manifest
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.Manifest.version
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.Manifest.files
 */
export interface ReviewKitManifest {
  readonly version: string;
  readonly files: readonly ReviewKitFile[];
}

/** Two strings in the order of their Unicode scalars, as Swift's `<` puts plain paths. */
const byScalars = (one: string, other: string): number => {
  const a = [...one];
  const b = [...other];
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const difference = (a[index]?.codePointAt(0) ?? 0) - (b[index]?.codePointAt(0) ?? 0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
};

/**
 * The manifest of `files`: sorted by path, and versioned by the first 16 hex digits of the SHA-256
 * of one line per file, its path and its digest.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.Manifest.init
 */
export function reviewKitManifest(files: readonly ReviewKitFile[]): ReviewKitManifest {
  const sorted = [...files].sort((one, other) => byScalars(one.path, other.path));
  const lines = sorted.map((file) => `${file.path} ${file.sha256}\n`).join("");
  return { version: SHA256Digest.of(encodeUtf8(lines)).hex.slice(0, 16), files: sorted };
}

/** Whether two manifests are one: the version, and every file with its digest and size, in order. */
function sameManifest(one: ReviewKitManifest, other: ReviewKitManifest): boolean {
  return (
    one.version === other.version &&
    one.files.length === other.files.length &&
    one.files.every((file, index) => {
      const twin = other.files[index];
      return (
        twin !== undefined &&
        twin.path === file.path &&
        twin.sha256 === file.sha256 &&
        twin.size === file.size
      );
    })
  );
}

/**
 * A manifest read from JSON, as `JSONDecoder` reads `ReviewKit.Manifest`: `version` a string,
 * `files` a list of `path` and `sha256` strings and a whole `size`; nothing for anything else.
 */
function decodedManifest(bytes: Uint8Array): ReviewKitManifest | undefined {
  let value: unknown;
  try {
    value = JSON.parse(decodeUtf8(bytes));
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { version, files } = value as { version?: unknown; files?: unknown };
  if (typeof version !== "string" || !Array.isArray(files)) return undefined;
  const read: ReviewKitFile[] = [];
  for (const file of files as unknown[]) {
    if (typeof file !== "object" || file === null || Array.isArray(file)) return undefined;
    const { path, sha256, size } = file as { path?: unknown; sha256?: unknown; size?: unknown };
    if (typeof path !== "string" || typeof sha256 !== "string") return undefined;
    if (typeof size !== "number" || !Number.isSafeInteger(size)) return undefined;
    read.push({ path, sha256, size });
  }
  return { version, files: read };
}

/** The text of `bytes` when they are well-formed UTF-8, as `String(data:encoding: .utf8)` takes them. */
function strictText(bytes: Uint8Array): string | undefined {
  const text = decodeUtf8(bytes);
  const again = encodeUtf8(text);
  if (again.length !== bytes.length) return undefined;
  for (let index = 0; index < bytes.length; index++) {
    if (again[index] !== bytes[index]) return undefined;
  }
  return text;
}

/** The last part of a `/`-separated path. */
const lastComponent = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * The review kit: what an agent on another PC needs to review on this server — the roles
 * (`Skills/review-roles`) and the review rules (`Skills/ghidra-review`, `ghidra-uefi`,
 * `ghidra-ec`) — served by the server that runs the tools the rules describe, so the two never
 * drift apart. A file is named by its path under the skills folder
 * (`ghidra-review/reference/description.md`), and the kit's version is a digest of every path and
 * its content, so a client knows by one string whether its copy is current.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.init
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.manifest
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.texts
 */
export class ReviewKit {
  /**
   * The prompts: the file under `review-roles/roles/` by the prompt's name. One, the session a
   * person starts; it starts the others as subagents.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.roles
   * @upstream-differs "this PC's" for upstream's "this Mac's" (the owner's decisions of
   * 2026-12-18); what the server's files say is served as it is
   */
  static readonly roles: readonly {
    readonly name: string;
    readonly title: string;
    readonly description: string;
  }[] = [
    {
      name: "review",
      title: "Review",
      description:
        "Start this session as the lead of this PC's firmware reviews: it gives each module to a reviewer subagent, checks the result and reports to the person. Choose the module afterwards.",
    },
  ];
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.roleFolder */
  static readonly roleFolder = "review-roles/roles";
  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.commonRules */
  static readonly commonRules = "ghidra-review";
  /**
   * The URI a file is offered at as an MCP resource.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.resourceScheme
   */
  static readonly resourceScheme = "byteripper://kit/";

  readonly manifest: ReviewKitManifest;
  /** Each file's text, by its path. */
  readonly texts: ReadonlyMap<string, string>;

  constructor(texts: ReadonlyMap<string, string>) {
    this.texts = texts;
    this.manifest = reviewKitManifest(
      [...texts].map(([path, text]) => {
        const data = encodeUtf8(text);
        return { path, sha256: SHA256Digest.of(data).hex, size: data.length };
      })
    );
  }

  /**
   * The prompts this kit can give: none from a server older than the role, whose kit has the
   * roles of two sessions.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.prompts
   */
  get prompts(): AgentPrompt[] {
    return ReviewKit.roles
      .filter((role) => this.texts.has(`${ReviewKit.roleFolder}/${role.name}.md`))
      .map((role) => ({ name: role.name, title: role.title, description: role.description }));
  }

  /**
   * A role's text for this PC: `{{mac}}` is the machine's name, so the agents of different
   * machines are told apart on the server's console.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.prompt
   */
  prompt(name: string, mac: string): AgentPromptText | undefined {
    const role = ReviewKit.roles.find((one) => one.name === name);
    const path = `${ReviewKit.roleFolder}/${name}.md`;
    const text = this.texts.get(path);
    if (role === undefined || text === undefined) return undefined;
    return { description: role.description, text: ReviewKit.given(text, path, mac) };
  }

  /**
   * A file's text as an agent on this PC is given it: with the machine's name, and the lead's role
   * with the rules' tool, which a server from before the tool does not name.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.given
   */
  private static given(text: string, path: string, mac: string): string {
    const named = text.replaceAll("{{mac}}", () => mac);
    return path === `${ReviewKit.roleFolder}/review.md` && !named.includes(ReviewKit.rulesTool)
      ? named + ReviewKit.toolNote
      : named;
  }

  /**
   * The tool that reads the kit (`ReviewKitContent.rulesTool`).
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.rulesTool
   */
  static readonly rulesTool = "ghidra_review_rules";

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.toolNote */
  private static readonly toolNote = `

## Subagents and the rules

A subagent may have no tool that reads MCP resources. The tool
\`${ReviewKit.rulesTool}\` of \`byteripper\` gives the same texts: \`path\` is the
address after \`byteripper://kit/\`, and \`next\` goes back as \`after\` until it
is null. Name it in every brief, a reviewer's and a checker's, beside the
full addresses. A subagent that reads the rules with it has read them.
`;

  /**
   * Every file of the kit, as an MCP resource: the rules, and the roles — a subagent reads its
   * own, and the lead its own again after its context was compacted.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.resources
   */
  resources(mac: string): AgentResource[] {
    return this.manifest.files.map((file) => {
      const text = this.texts.get(file.path);
      return {
        uri: ReviewKit.resourceScheme + file.path,
        name: lastComponent(file.path),
        title: file.path,
        description: ReviewKit.describe(file.path),
        size:
          text === undefined ? file.size : encodeUtf8(ReviewKit.given(text, file.path, mac)).length,
      };
    });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.resource */
  resource(uri: string, mac: string): AgentResourceText | undefined {
    if (!uri.startsWith(ReviewKit.resourceScheme)) return undefined;
    const path = uri.slice(ReviewKit.resourceScheme.length);
    const text = this.texts.get(path);
    if (text === undefined) return undefined;
    return { uri, text: ReviewKit.given(text, path, mac) };
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKit.describe */
  private static describe(path: string): string {
    switch (path) {
      case `${ReviewKit.commonRules}/SKILL.md`:
        return "The rules every review follows, whatever the module. Read first.";
      case "ghidra-uefi/SKILL.md":
        return "The rules of a UEFI module (a PE32 or TE image). Read once such a module is chosen, after the common rules.";
      case "ghidra-ec/SKILL.md":
        return "The rules of an embedded controller's firmware (kind EC). Read once such a module is chosen, after the common rules.";
      case `${ReviewKit.roleFolder}/review.md`:
        return "The lead session's role.";
      case `${ReviewKit.roleFolder}/reviewer.md`:
        return "What a reviewer subagent is held to.";
      case `${ReviewKit.roleFolder}/verifier.md`:
        return "How a review is checked and closed.";
      default:
        return `Reference of the review rules: ${lastComponent(path)}.`;
    }
  }
}

/**
 * Where the kit comes from: the manifest and a file, of one analysis server.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.Source
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.Source.init
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.Source.manifest
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.Source.file
 * @upstream-differs named by its server (`server`), whose copy alone it is read with and kept as;
 * every read takes the caller's signal; `end` lets the server go once the fetch is over
 */
export interface ReviewKitSource {
  /** The server's own name for its copy: what tells two servers' copies apart, never its token. */
  readonly server: string;
  manifest(signal?: StoreSignal): Promise<Uint8Array>;
  file(path: string, signal?: StoreSignal): Promise<Uint8Array>;
  /** Called once the fetch is over, whatever its end. */
  end?(): void;
}

/**
 * Where the kept copies are: one folder per server (`ReviewKitSource.server`), holding the
 * manifest as `manifest.json` and each file under its path.
 *
 * @web-only the main process's disk, which `src/core` does not reach
 */
export interface ReviewKitDisk {
  /** The kept file `path` of `server`'s copy; nothing when there is none. */
  read(server: string, path: string): Promise<Uint8Array | undefined>;
  /**
   * Replaces `server`'s copy whole with `files`, `manifest.json` among them: written aside, then
   * put in its place, so a copy cut short is never read as one.
   */
  replace(server: string, files: ReadonlyMap<string, Uint8Array>): Promise<void>;
}

/** The kept manifest's name in a copy's folder. */
const MANIFEST_FILE = "manifest.json";

/**
 * The bounds on what the kit may hold, read from a server: its manifest, the number of its files
 * and each file — a source other than the server's may give more than the transport's bound lets
 * through. The checkout's kit is 14 files, the largest 48 KB.
 *
 * @web-only upstream's `URLSession` takes any body
 */
export const REVIEW_KIT_LIMITS = {
  manifestBytes: KIT_MANIFEST_BYTES,
  files: 1000,
  fileBytes: KIT_FILE_BYTES,
} as const;

/** A server's copy as the cache holds it. */
interface KitCopy {
  kit: ReviewKit | undefined;
  /** When its fetch was last tried; undefined when the next question is to fetch. */
  lastTry: number | undefined;
  /** Its reading from disk, the first time it was asked for. */
  loaded: Promise<void>;
  /** The fetch under way; undefined when there is none. */
  fetching: Promise<FetchEnd> | undefined;
}

/** How a fetch ended: taken or failed (`done`), or withdrawn or broken off (`again`). */
type FetchEnd = "done" | "again";

/** Whether the caller withdrew its question: read afresh, after an await. */
const withdrawn = (signal: StoreSignal | undefined): boolean => signal?.aborted === true;

/** A name Windows keeps for a device, whatever follows its dot: no file may have it. */
const RESERVED_WINDOWS_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/iu;

/**
 * The kit as the app keeps it: fetched from the analysis server, checked file by file against the
 * manifest, and kept on disk so a session started while the server cannot be reached still has
 * the last copy.
 *
 * A fetch is tried at most once a minute; a failure leaves the copy as it was. Nothing is fetched
 * while no server is named.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.init
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.folder
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.source
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.interval
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.kit
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.lastTry
 * @upstream-differs one copy per server, on disk and in memory, read and fetched by the server
 * named now: upstream keeps one, so a kit of the server of before is served, and its files taken
 * into the next server's, until that one is reached. A question asked while a fetch is under
 * way is answered with the copy there is, as upstream's reentrant actor answers it (`current`)
 */
export class ReviewKitCache {
  private readonly disk: ReviewKitDisk;
  private readonly source: () => Promise<ReviewKitSource | undefined>;
  private readonly interval: number;
  private readonly now: () => Date;
  /** Each server's copy, by its name: read from disk once, then fetched into. */
  private readonly copies = new Map<string, KitCopy>();
  /** The server the last question was answered for: another one starts `fetched` afresh. */
  private lastServer: string | undefined;

  /**
   * Whether the last fetch reached the server and took its kit: false when it could not be
   * reached or refused — a token without `ghidra.use` — and the copy served is the last one
   * kept; undefined before any fetch.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.fetched
   */
  fetched: boolean | undefined;

  constructor(options: {
    readonly disk: ReviewKitDisk;
    readonly source: () => Promise<ReviewKitSource | undefined>;
    /** Seconds between two fetches; a minute by default. */
    readonly interval?: number | undefined;
    readonly now?: (() => Date) | undefined;
  }) {
    this.disk = options.disk;
    this.source = options.source;
    this.interval = options.interval ?? 60;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * The kit to serve now: fetched again when it is time, otherwise the copy in memory or on disk.
   * Undefined when no server is named — a kit kept from an earlier server would describe tools
   * that are not there.
   *
   * As upstream's actor, which lets a second question in while a fetch waits on the server: a
   * question asked while this server's fetch is under way is given the copy there is at once, and
   * waits for the fetch only when there is none. The copy given is always that of the server
   * named when the answer is given: after a fetch, the server is asked for again, and the
   * question begins again for another one. A fetch the caller withdrew, or one a change of the
   * server or the token broke off (`stopCalls`), counts as no try: the next question fetches.
   * A forced question (`force`, the Settings page's) waits for a fetch under way even with a copy
   * there, since it reads `fetched` by the answer, and when that fetch ends "again" it begins one
   * of its own.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.current
   * @upstream-differs the server named is asked for again after a fetch, and a fetch broken off
   * is no try: upstream's fetch is not ended by a change of the setting
   */
  async current(
    options: {
      readonly now?: Date | undefined;
      readonly force?: boolean | undefined;
      readonly signal?: StoreSignal | undefined;
    } = {}
  ): Promise<ReviewKit | undefined> {
    const signal = options.signal;
    const force = options.force ?? false;
    // A few rounds at most: each is a fetch broken off or a server changed under it.
    for (let round = 0; ; round++) {
      if (withdrawn(signal)) throw new AgentCancelled();
      const source = await this.source();
      if (source === undefined) {
        this.fetched = undefined;
        return undefined;
      }
      let waited: FetchEnd | undefined;
      let copy: KitCopy;
      try {
        if (this.lastServer !== source.server) {
          this.lastServer = source.server;
          this.fetched = undefined;
        }
        copy = this.copyOf(source.server);
        await copy.loaded;
        const now = (options.now ?? this.now()).getTime();
        const due =
          force || copy.lastTry === undefined || now - copy.lastTry >= this.interval * 1000;
        let started = false;
        if (due && copy.fetching === undefined) {
          copy.lastTry = now;
          copy.fetching = this.fetchInto(copy, source, signal);
          started = true;
        }
        // Forced, the question is the Settings page's, which reads `fetched` by the answer: a
        // fetch under way is waited for, a copy there or not.
        if (copy.fetching !== undefined && (started || force || copy.kit === undefined)) {
          waited = await copy.fetching;
        }
      } finally {
        source.end?.();
      }
      if (withdrawn(signal)) throw new AgentCancelled();
      if (waited === undefined) return copy.kit;
      const after = await this.source();
      after?.end?.();
      if (after === undefined) {
        this.fetched = undefined;
        return undefined;
      }
      const again = after.server !== source.server || waited === "again";
      // Again, and forced still: a fetch that ended "again" is no answer to a forced question,
      // which begins one of its own.
      if (!again || round >= 3) return after.server === source.server ? copy.kit : undefined;
    }
  }

  /**
   * Lets the next question fetch at once, whatever was tried within the interval: the server's
   * address or its token changed, and what the server said before may not be what it says now.
   *
   * @upstream-differs upstream's Settings page alone fetches again, by `current(force: true)` on
   * each change of the connection while its view is loaded, and so does this one's
   * (`reviewAgents`); the page's tab is made afresh each time Settings is shown, and an agent may
   * ask before it is, so a change the page did not see does not leave an answer of before
   */
  forget(): void {
    for (const copy of this.copies.values()) copy.lastTry = undefined;
    this.fetched = undefined;
  }

  /** `server`'s copy, read from disk the first time it is asked for. */
  private copyOf(server: string): KitCopy {
    const known = this.copies.get(server);
    if (known !== undefined) return known;
    const copy: KitCopy = {
      kit: undefined,
      lastTry: undefined,
      loaded: Promise.resolve(),
      fetching: undefined,
    };
    copy.loaded = this.load(server).then((kit) => {
      copy.kit ??= kit;
    });
    this.copies.set(server, copy);
    return copy;
  }

  /**
   * A fetch into `copy`: the kit taken, or the copy left as it was. A fetch withdrawn or broken
   * off by the client ends "again", and is no try.
   */
  private async fetchInto(
    copy: KitCopy,
    source: ReviewKitSource,
    signal: StoreSignal | undefined
  ): Promise<FetchEnd> {
    try {
      copy.kit = await this.fetch(source, copy.kit, signal);
      this.fetched = true;
      return "done";
    } catch (error) {
      if (withdrawn(signal) || (error instanceof GhidraHostError && error.stopped)) {
        copy.lastTry = undefined;
        return "again";
      }
      this.fetched = false;
      return "done";
    } finally {
      copy.fetching = undefined;
    }
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.fetch */
  private async fetch(
    source: ReviewKitSource,
    kit: ReviewKit | undefined,
    signal: StoreSignal | undefined
  ): Promise<ReviewKit> {
    const body = await source.manifest(signal);
    if (body.length > REVIEW_KIT_LIMITS.manifestBytes) {
      throw new GhidraHostError("refused", "the kit's manifest is larger than a kit's can be");
    }
    const manifest = decodedManifest(body);
    if (manifest === undefined) {
      throw new GhidraHostError("refused", "the kit's manifest cannot be read");
    }
    if (kit !== undefined && kit.manifest.version === manifest.version) return kit;
    if (manifest.files.length > REVIEW_KIT_LIMITS.files) {
      throw new GhidraHostError("refused", "the kit's manifest names more files than a kit has");
    }
    const texts = new Map<string, string>();
    for (const file of manifest.files) {
      if (!ReviewKitCache.safe(file.path)) {
        throw new GhidraHostError("refused", `${file.path}: not a path of the kit`);
      }
      const reused = kit?.manifest.files.some(
        (one) => one.path === file.path && one.sha256 === file.sha256
      )
        ? kit.texts.get(file.path)
        : undefined;
      const data = reused === undefined ? await source.file(file.path, signal) : encodeUtf8(reused);
      const text = data.length > REVIEW_KIT_LIMITS.fileBytes ? undefined : strictText(data);
      if (SHA256Digest.of(data).hex !== file.sha256 || text === undefined) {
        throw new GhidraHostError(
          "refused",
          `${file.path}: the kit's file does not match its manifest`
        );
      }
      texts.set(file.path, text);
    }
    const fetched = new ReviewKit(texts);
    if (!sameManifest(fetched.manifest, manifest)) {
      throw new GhidraHostError("refused", "the kit does not match its manifest");
    }
    await this.save(source.server, fetched);
    return fetched;
  }

  /**
   * A relative path of Markdown, with no way out of the folder.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.safe
   * @upstream-differs also no backslash, colon or NUL, no part a Windows name of a device (`CON`,
   * `NUL.md`, `COM1`) or ending in a dot or a space, which Windows drops: the copy is kept on a
   * Windows disk too, where each of them leaves the folder or names something else
   */
  static safe(path: string): boolean {
    if (path === "" || path.startsWith("/") || !path.endsWith(".md")) return false;
    if (/[\\:\0]/u.test(path)) return false;
    return !path
      .split("/")
      .some(
        (part) =>
          part === ".." ||
          part === "." ||
          part === "" ||
          part.endsWith(".") ||
          part.endsWith(" ") ||
          RESERVED_WINDOWS_NAME.test(part)
      );
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.save */
  private async save(server: string, kit: ReviewKit): Promise<void> {
    const files = new Map<string, Uint8Array>();
    for (const [path, text] of kit.texts) files.set(path, encodeUtf8(text));
    files.set(MANIFEST_FILE, encodeUtf8(encodedManifest(kit.manifest)));
    await this.disk.replace(server, files);
  }

  /**
   * The copy kept for `server`, when it is whole: its manifest, every file it names, and the
   * manifest they make.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.load
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitCache.manifestFile
   */
  private async load(server: string): Promise<ReviewKit | undefined> {
    try {
      const data = await this.disk.read(server, MANIFEST_FILE);
      const manifest = data === undefined ? undefined : decodedManifest(data);
      if (manifest === undefined) return undefined;
      const texts = new Map<string, string>();
      for (const file of manifest.files) {
        if (!ReviewKitCache.safe(file.path)) continue;
        const bytes = await this.disk.read(server, file.path);
        const text = bytes === undefined ? undefined : strictText(bytes);
        if (text === undefined) return undefined;
        texts.set(file.path, text);
      }
      const kit = new ReviewKit(texts);
      return sameManifest(kit.manifest, manifest) ? kit : undefined;
    } catch {
      return undefined;
    }
  }
}

/** A manifest as the copy keeps it: sorted keys, indented, as upstream's encoder writes it. */
function encodedManifest(manifest: ReviewKitManifest): string {
  return JSON.stringify(
    {
      files: manifest.files.map((file) => ({
        path: file.path,
        sha256: file.sha256,
        size: file.size,
      })),
      version: manifest.version,
    },
    null,
    2
  );
}

/**
 * The kit as an MCP server's prompts and resources: the lead's role for this PC as a prompt, the
 * subagents' roles and the rules as resources, of the server the app is connected to.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.init
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.cache
 * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.mac
 */
export class ReviewKitContent implements AgentContent {
  private readonly cache: ReviewKitCache;
  private readonly mac: () => string;

  constructor(cache: ReviewKitCache, mac: () => string) {
    this.cache = cache;
    this.mac = mac;
  }

  private kit(signal: CancelSignal | undefined): Promise<ReviewKit | undefined> {
    return this.cache.current({ signal: signal === undefined ? undefined : storeSignal(signal) });
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.prompts */
  async prompts(signal?: CancelSignal): Promise<readonly AgentPrompt[]> {
    return (await this.kit(signal))?.prompts ?? [];
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.prompt */
  async prompt(
    name: string,
    _args: Readonly<Record<string, string>>,
    signal?: CancelSignal
  ): Promise<AgentPromptText> {
    const kit = await this.kit(signal);
    if (kit === undefined) throw new AgentToolError(ReviewKitContent.noKit);
    const text = kit.prompt(name, this.mac());
    if (text === undefined) {
      const names = kit.prompts.map((one) => one.name);
      throw new AgentToolError(
        `No prompt named ${name}. ` +
          (names.length === 0
            ? "The analysis server is older than this ByteRipper and offers none it can use: update the server."
            : `The analysis server's kit has: ${names.join(", ")}.`)
      );
    }
    return text;
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.resources */
  async resources(signal?: CancelSignal): Promise<readonly AgentResource[]> {
    const kit = await this.kit(signal);
    return kit === undefined ? [] : kit.resources(this.mac());
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.resource */
  async resource(uri: string, signal?: CancelSignal): Promise<AgentResourceText> {
    const kit = await this.kit(signal);
    if (kit === undefined) throw new AgentToolError(ReviewKitContent.noKit);
    const text = kit.resource(uri, this.mac());
    if (text === undefined) {
      throw new AgentToolError(`No resource ${uri}. resources/list names the review kit's files.`);
    }
    return text;
  }

  // MARK: - Through a tool

  /**
   * The kit for an agent that cannot read resources, as a subagent of Claude Code cannot
   * (upstream's `Design/TOOL_CONTRACTS.md` §9.7).
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.rulesTool
   */
  // help: agent.review-kit
  rulesTool(): AgentTool {
    return {
      name: ReviewKit.rulesTool,
      title: "Read the review rules",
      description:
        `Reads the rules and roles of a review in Ghidra: the same texts as the resources at \`${ReviewKit.resourceScheme}…\`, ` +
        "for an agent that has no tool to read MCP resources, as a subagent often has not. A reviewer reads its role " +
        "and the rules before its first call on the module: `review-roles/roles/reviewer.md`, `ghidra-review/SKILL.md`, " +
        "`ghidra-review/reference/description.md`, then the rules of the module's kind, `ghidra-uefi/SKILL.md` or " +
        "`ghidra-ec/SKILL.md`. Without `path` it lists every file. A long file comes in pages: pass `next` back as " +
        "`after`, with the same `path`, until it is null; a file read in part is not read. Changes nothing and needs no module.",
      inputSchema: AgentSchema.object({
        path: AgentSchema.string(
          'A file of the list, e.g. "ghidra-review/SKILL.md", or its whole address.'
        ),
        after: AgentSchema.string("The `next` of the page before."),
      }),
      annotations: READ_ONLY,
      run: async (call) => {
        const path = call.arguments.optionalString("path");
        const after = call.arguments.optionalString("after");
        const kit = await this.kit(call.signal);
        if (kit === undefined) throw new AgentToolError(ReviewKitContent.noKit);
        const mac = this.mac();
        const scheme = ReviewKit.resourceScheme;
        if (path === undefined) {
          if (after !== undefined) {
            throw new AgentToolError("`after` goes with the `path` it was given for.");
          }
          return jsonAnswer({
            kit: kit.manifest.version,
            files: kit.resources(mac).map((file) => ({
              path: file.uri.slice(scheme.length),
              description: file.description ?? "",
              size: file.size ?? 0,
            })),
          });
        }
        const name = path.startsWith(scheme) ? path.slice(scheme.length) : path;
        const text = kit.resource(scheme + name, mac)?.text;
        if (text === undefined) {
          throw new AgentToolError(
            `The review kit has no ${name}. Without \`path\` this tool lists its files.`
          );
        }
        return jsonAnswer(ReviewKitContent.page(text, name, kit.manifest.version, after));
      },
    };
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.pageBytes */
  static readonly pageBytes = 24_000;

  /**
   * Whole lines from where `after` says, up to `pageBytes`.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.page
   */
  private static page(
    text: string,
    name: string,
    version: string,
    after: string | undefined
  ): Json {
    // The cursor holds for this file of this kit alone.
    const bound = `:${SHA256Digest.of(encodeUtf8(`${version} ${name}`)).hex.slice(0, 16)}`;
    const bytes = encodeUtf8(text);
    const newline = 0x0a;
    let first = 0;
    if (after !== undefined) {
      // A page starts where a line does.
      const digits = after.endsWith(bound) ? after.slice(0, -bound.length) : "";
      const place = /^\d+$/u.test(digits) ? Number(digits) : 0;
      if (place <= 0 || place >= bytes.length || bytes[place - 1] !== newline) {
        throw new AgentToolError(
          "`after` is no `next` of this text: it is another file's, or the rules have changed " +
            `since. Read ${name} again from the start, without \`after\`.`
        );
      }
      first = place;
    }
    let end = bytes.length;
    if (end - first > ReviewKitContent.pageBytes) {
      const within = bytes.lastIndexOf(newline, first + ReviewKitContent.pageBytes - 1);
      const line = within >= first ? within : bytes.indexOf(newline, first);
      if (line >= 0) end = line + 1;
    }
    return {
      path: name,
      kit: version,
      text: decodeUtf8(bytes.subarray(first, end)),
      next: end < bytes.length ? `${end}${bound}` : null,
    };
  }

  /** @upstream Packages/GhidraHost/Sources/GhidraHost/ReviewKit.swift#ReviewKitContent.noKit */
  static readonly noKit =
    "The review kit comes from the analysis server, and Settings ▸ Code Analysis names none, " +
    "or it has not been reached yet, or the account's level there gives no review.";
}
