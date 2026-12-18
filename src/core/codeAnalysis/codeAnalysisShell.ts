import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import {
  type CodeAnalysisClock,
  CodeAnalysisLocation,
  type CodeAnalysisMode,
  type CodeAnalysisNetwork,
  type CodeAnalysisSettings,
  type CodeAnalysisState,
  type CodeAnalysisTokenStore,
} from "@/core/codeAnalysis/codeAnalysisLocation";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { ContentStore } from "@/core/codeAnalysis/contentStore";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { AnalysisManifest, SHA256Digest } from "@/core/codeAnalysis/models";
import { RemoteStoreFailure, type StoreTransport } from "@/core/codeAnalysis/remoteStore";
import { ServedModule } from "@/core/codeAnalysis/servedStoreProtocol";
import { installStoreCodec, type StoreCodec } from "@/core/codeAnalysis/storeCodec";
import { joinPath, type StoreFiles } from "@/core/codeAnalysis/storeFiles";
import { isAppLanguage } from "@/core/localization/appLanguage";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { appLanguage, installCatalogue, L } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The code-analysis client as the desktop shell's main process runs it: the app's one
 * `CodeAnalysisLocation`, and the few questions a page may ask of it over IPC
 * (`desktop/codeAnalysis.cjs`, built into `desktop/agent/code-analysis-host.cjs` by
 * `vite.codeAnalysis.config.ts`). Pure of Electron: the shell hands it the disk, the network, the
 * token's keeping and the settings.
 *
 * A page never holds the token or a path (Design/CODE_ANALYSIS_CLIENT.md, "What the client is"):
 * what it is told says whether a token is kept, never the token, and the mirror is reached by the
 * questions below, never by its folder.
 */

/**
 * Where the token is kept, as the shell keeps it: through the system's encryption, or not at all
 * when the system has none to offer.
 *
 * @web-only upstream keeps the token in a file of mode 0600; the shell encrypts it with
 * `safeStorage`, and refuses to keep it in clear
 */
export interface CodeAnalysisShellTokenStore extends CodeAnalysisTokenStore {
  /** Whether the system can keep a token encrypted on this machine. */
  canKeep(): boolean;
}

/**
 * Thrown by a token store asked to keep a token the system cannot encrypt.
 *
 * @web-only the shell's refusal to write the token in clear
 */
export class TokenNotKept extends Error {
  constructor() {
    super("The system offers no encryption to keep the token with.");
    this.name = "TokenNotKept";
  }
}

/** What the shell hands the client. @web-only */
export interface CodeAnalysisShellOptions {
  readonly settings: CodeAnalysisSettings;
  readonly token: CodeAnalysisShellTokenStore;
  readonly files: StoreFiles;
  /** `userData/Analysis Mirrors`, `/`-separated. */
  readonly mirrorsRoot: string;
  readonly transport: StoreTransport;
  readonly clock: CodeAnalysisClock;
  readonly network?: CodeAnalysisNetwork | undefined;
  /**
   * Node's DEFLATE, CRC-32 and SHA-256, put in force for every store of the process; left out,
   * the pure TypeScript ones stay.
   */
  readonly codec?: Partial<StoreCodec> | undefined;
  /** The main process's log: the whole text of what a page is told only in general words. */
  readonly log?: ((text: string) => void) | undefined;
}

/**
 * The connection as a page is told it.
 *
 * @web-only what crosses to a page of the location's state (`CodeAnalysisLocation.state`,
 * `isServerDoubtful`, `serverHasNoHeartbeat`), the mirror's root withheld
 */
export interface CodeAnalysisStatus {
  readonly state: CodeAnalysisState;
  readonly doubtful: boolean;
  readonly serverHasNoHeartbeat: boolean;
  /** Whether a mirror is there to read — the root, never its path. */
  readonly hasMirror: boolean;
}

/**
 * The settings as a page is shown them: the token never, only whether one is kept.
 *
 * @web-only the Settings ▸ Code Analysis tab's fields, as the main process lets a page see them
 */
export interface CodeAnalysisShownSettings {
  readonly mode: CodeAnalysisMode;
  readonly serverAddress: string;
  readonly tokenKept: boolean;
  /** False where the system cannot encrypt a token: none is kept, and none can be. */
  readonly tokenCanBeKept: boolean;
}

/** The questions a page may ask. @web-only */
export type CodeAnalysisRequest =
  | { readonly op: "status" }
  | { readonly op: "settings" }
  | {
      readonly op: "choose";
      readonly mode: CodeAnalysisMode;
      readonly serverAddress: string;
      /** A new token to keep; left out, the one kept stays. */
      readonly token?: string;
    }
  /** The modules the mirror holds analyses or a history of, as hex digests. */
  | { readonly op: "modules" }
  /** A module as the mirror holds it: `ServedModule`'s JSON, as the server writes it. */
  | { readonly op: "module"; readonly module: string }
  /**
   * The mirror's usable analyses (`CodeAnalysisIndex`) in one answer: their manifests, as a JSON
   * array in the form the store keeps them, for the page to build its index from. A manifest names
   * digests, sizes and a module's place in the dump it was made from — nothing on this machine.
   */
  | { readonly op: "index" }
  /** An object's bytes by its digest, fetched from the server when the mirror lacks it. */
  | { readonly op: "object"; readonly digest: string }
  /**
   * The language the page draws in (`AppLanguage`): the reasons the client gives are said in it
   * from now on, and the state is told again in it.
   */
  | { readonly op: "language"; readonly language: string };

/** Why a choice was not taken. @web-only */
export type CodeAnalysisChoiceRefusal =
  /** The address is not of the form `http://host:port`. */
  | "address"
  /** The system cannot encrypt the token, so it is not kept. */
  | "tokenNotKept"
  | "other";

export type CodeAnalysisChoiceAnswer =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly refusal: CodeAnalysisChoiceRefusal;
      readonly message: string;
    };

/** What the client tells the shell to tell every page. @web-only */
export interface CodeAnalysisShellListener {
  readonly status?: (status: CodeAnalysisStatus) => void;
  readonly settings?: (settings: CodeAnalysisShownSettings) => void;
  /** The mirror changed: these modules (hex), or anything when undefined. */
  readonly changed?: (modules: readonly string[] | undefined) => void;
}

/** The client as the shell holds it. @web-only */
export interface CodeAnalysisShell {
  readonly location: CodeAnalysisLocation;
  /** Applies the stored choice: at launch. */
  start(): Promise<void>;
  status(): CodeAnalysisStatus;
  settings(): Promise<CodeAnalysisShownSettings>;
  /** Answers a page's question; anything else is refused with an error. */
  request(request: unknown): Promise<unknown>;
  subscribe(listener: CodeAnalysisShellListener): () => void;
  close(): void;
}

/**
 * Where the shell keeps the client's files, under its `userData` (`/`-separated): the mirrors, one
 * folder per served store, as upstream's `CodeAnalysisPaths.mirrorsRoot` names them; the token,
 * encrypted; the choice.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.defaultTokenFile
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisPaths.mirrorsRoot
 * @upstream-differs the mirrors are under the shell's `userData`, not beside a local store the
 * shell does not keep; the token's file holds it encrypted by the system and is the shell's alone,
 * where upstream's is in clear, mode 0600, beside the store, and read by the command-line tools too
 */
export function codeAnalysisPaths(userData: string): {
  readonly mirrorsRoot: string;
  readonly tokenFile: string;
  readonly settingsFile: string;
} {
  return {
    mirrorsRoot: joinPath(userData, "Analysis Mirrors"),
    tokenFile: joinPath(userData, "Analysis Server", "token.sealed"),
    settingsFile: joinPath(userData, "code-analysis.json"),
  };
}

const MODES: ReadonlySet<string> = new Set(["off", "server"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A digest a page named, checked. */
function digestOf(given: unknown): SHA256Digest {
  const digest = typeof given === "string" ? SHA256Digest.fromHex(given) : undefined;
  if (digest === undefined) throw new RequestRefused("Not a SHA-256 digest.");
  return digest;
}

/**
 * What a saved Code panel comes back with, read from `store` as it is now: the analysis under the
 * saved one's module and recipe, then the saved one itself, the first whose artifact reads; then,
 * when a later revision went out under another recipe, that one. The artifact is the text a page
 * reads (`artifactDataToShow`). Throws when neither analysis reads, with the reason of the last.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.restoredCodeScreen
 * @upstream-differs the store's half, run where the store is — the shell's main process — so that
 * a page restoring at launch does not hang on an index it has not been answered yet
 */
export async function restoredAnalysis(
  store: ContentStore,
  saved: AnalysisManifest
): Promise<{ readonly manifest: AnalysisManifest; readonly artifact: Uint8Array }> {
  const key = AnalysisManifest.key(saved);
  const current =
    key === undefined
      ? undefined
      : await store.analysis(key.module, key.recipe).catch(() => undefined);
  const shown = async (manifest: AnalysisManifest) => {
    const artifact = await store.artifactDataToShow(manifest.artifact.sha256);
    // Read as the page will: an unknown script version is refused here, not there.
    CodeArtifact.fromData(artifact);
    return { manifest, artifact };
  };
  let found: { manifest: AnalysisManifest; artifact: Uint8Array } | undefined;
  let failure: unknown;
  for (const manifest of current === undefined ? [saved] : [current, saved]) {
    try {
      found = await shown(manifest);
      break;
    } catch (error) {
      failure = error;
    }
  }
  if (found === undefined) throw failure ?? new Error("The analysis could not be read.");
  // A later revision published through a newer exporter sits under another recipe; the screen
  // follows its reading there.
  const latest = (await CodeAnalysisIndex.load(store)).latestReading(found.manifest);
  if (latest !== found.manifest) {
    try {
      found = await shown(latest);
    } catch {
      // The reading it had is kept.
    }
  }
  return found;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * A question refused, or failed, in words a page may be told: the shell's own, naming nothing on
 * the disk.
 */
class RequestRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestRefused";
  }
}

/** The store's refusals whose words name a digest or a version, never a file. */
const PLAIN_KINDS: ReadonlySet<string> = new Set([
  "invalidDigest",
  "objectMissing",
  "objectCorrupt",
  "analysisMissing",
  "indexVersion",
]);

/**
 * What a page may be told of a failure: the server's words, the store's refusals that name a
 * digest, the shell's own refusals — and anything else, the disk's failures among them, in general
 * words, since those name the mirror's folder.
 *
 * @web-only a page is never told a path (Design/CODE_ANALYSIS_CLIENT.md)
 */
export function codeAnalysisPublicError(error: unknown): string {
  if (error instanceof TokenNotKept) {
    return L("The system offers no encryption to keep the token with.");
  }
  if (error instanceof RemoteStoreFailure || error instanceof RequestRefused) return error.message;
  if (error instanceof CodeAnalysisError && PLAIN_KINDS.has(error.reason.kind)) {
    return error.message;
  }
  return CodeAnalysisLocation.describe(error);
}

/**
 * Makes the app's one location over the shell's platform.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.shared
 * @upstream-differs made once by the shell's main process and handed what it runs on, where
 * upstream's is a static the app reaches from anywhere; pages ask it over IPC
 */
export function codeAnalysisShell(options: CodeAnalysisShellOptions): CodeAnalysisShell {
  if (options.codec !== undefined) installStoreCodec(options.codec);
  const location = new CodeAnalysisLocation(options);
  const log = (text: string): void => options.log?.(text);
  const listeners = new Set<CodeAnalysisShellListener>();
  const tell = (call: (listener: CodeAnalysisShellListener) => void): void => {
    for (const listener of [...listeners]) call(listener);
  };

  const status = (): CodeAnalysisStatus => ({
    state: location.state,
    doubtful: location.isServerDoubtful,
    serverHasNoHeartbeat: location.serverHasNoHeartbeat,
    hasMirror: location.root !== undefined,
  });

  const settings = async (): Promise<CodeAnalysisShownSettings> => {
    const token = await location.readToken().catch(() => undefined);
    return {
      mode: location.mode,
      serverAddress: location.serverAddress,
      tokenKept: token !== undefined && token !== "",
      tokenCanBeKept: options.token.canKeep(),
    };
  };

  location.subscribe({
    stateChanged: () => tell((listener) => listener.status?.(status())),
    rootChanged: () => {
      const now = status();
      tell((listener) => listener.status?.(now));
      tell((listener) => listener.changed?.(undefined));
    },
    storeChanged: (modules) => {
      const named = modules?.map((module) => module.hex);
      tell((listener) => listener.changed?.(named));
    },
  });

  /** The mirror's store, opened without making its folders; undefined while there is none. */
  const store = async (): Promise<ContentStore | undefined> => {
    const root = location.root;
    if (root === undefined) return undefined;
    return ContentStore.open(options.files, root, { create: false });
  };

  const choose = async (given: Record<string, unknown>): Promise<CodeAnalysisChoiceAnswer> => {
    const mode = given.mode;
    const serverAddress = given.serverAddress;
    const token = given.token;
    if (typeof mode !== "string" || !MODES.has(mode) || typeof serverAddress !== "string") {
      return { ok: false, refusal: "other", message: "Not a choice." };
    }
    if (token !== undefined && typeof token !== "string") {
      return { ok: false, refusal: "other", message: "Not a token." };
    }
    try {
      await location.choose(mode as CodeAnalysisMode, serverAddress, token);
    } catch (error) {
      const refusal: CodeAnalysisChoiceRefusal =
        error instanceof TokenNotKept
          ? "tokenNotKept"
          : error instanceof RemoteStoreFailure
            ? "address"
            : "other";
      if (refusal === "other") log(`a choice was not kept: ${errorText(error)}`);
      // An address refused here was never sent to a server: said in words of its own.
      const message =
        refusal === "address"
          ? L("The server's address is not of the form http://host:port.")
          : codeAnalysisPublicError(error);
      return { ok: false, refusal, message };
    }
    const shown = await settings();
    tell((listener) => listener.settings?.(shown));
    return { ok: true };
  };

  /** Puts the page's language in force here, and tells the state again in it. */
  const language = async (given: unknown): Promise<void> => {
    if (typeof given !== "string" || !isAppLanguage(given)) {
      throw new RequestRefused("Not a language.");
    }
    if (given !== appLanguage()) installCatalogue(await loadCatalogue(given));
    location.relocalize();
  };

  const answer = async (given: unknown): Promise<unknown> => {
    if (!isRecord(given)) throw new RequestRefused("Not a request.");
    switch (given.op) {
      case "status":
        return status();
      case "settings":
        return settings();
      case "choose":
        return choose(given);
      case "modules": {
        const mirror = await store();
        if (mirror === undefined) return [];
        return (await mirror.modules()).map((module) => module.hex);
      }
      case "index": {
        // Upstream's panel loads the index off the main actor from the store's folder; here the
        // folder is the main process's alone, so the manifests cross and the page indexes them.
        const index = await CodeAnalysisIndex.load(await store());
        return encodeUtf8(
          swiftJSONString(index.manifests.map((manifest) => AnalysisManifest.encode(manifest)))
        );
      }
      case "module": {
        const module = digestOf(given.module);
        const mirror = await store();
        if (mirror === undefined) return undefined;
        const served = await mirror.served(module);
        return encodeUtf8(swiftJSONString(ServedModule.encode(served)));
      }
      case "object": {
        const digest = digestOf(given.digest);
        const mirror = await store();
        if (mirror === undefined) throw new RequestRefused("No mirror to read.");
        return mirror.object(digest);
      }
      case "artifact": {
        // What a Code panel opens on: the skeleton of a cut artifact, or the whole; the page reads
        // it as the store would.
        const digest = digestOf(given.digest);
        const mirror = await store();
        if (mirror === undefined) throw new RequestRefused("No mirror to read.");
        return mirror.artifactDataToShow(digest);
      }
      case "restoreCode": {
        // A saved Code panel read again from the store as it is now (G139).
        let saved: AnalysisManifest;
        try {
          if (typeof given.manifest !== "string") throw new Error();
          saved = AnalysisManifest.decode(readJSON(encodeUtf8(given.manifest)), "$");
        } catch {
          throw new RequestRefused("Not a manifest.");
        }
        const mirror = await store();
        if (mirror === undefined) throw new RequestRefused("No mirror to read.");
        const { manifest, artifact } = await restoredAnalysis(mirror, saved);
        return {
          manifest: encodeUtf8(swiftJSONString(AnalysisManifest.encode(manifest))),
          artifact,
        };
      }
      case "language":
        return language(given.language);
      default:
        throw new RequestRefused("Not a request.");
    }
  };

  // What a page is answered names no path: a failure is told in the words a page may see, and
  // its whole text goes to the log.
  const request = async (given: unknown): Promise<unknown> => {
    try {
      return await answer(given);
    } catch (error) {
      const told = codeAnalysisPublicError(error);
      if (told !== errorText(error)) log(`a page's question failed: ${errorText(error)}`);
      throw new RequestRefused(told);
    }
  };

  return {
    location,
    start: () => location.apply(),
    status,
    settings,
    request,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => location.close(),
  };
}
