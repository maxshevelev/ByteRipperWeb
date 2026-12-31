import { type AgentAccess, offersKit } from "@/core/agent/agentAccess";
import type { AgentTool } from "@/core/agent/agentTool";
import { agentIndexWords, RefusalForms } from "@/core/codeAnalysis/agentIndexWords";
import {
  CatalogClient,
  type CatalogModule,
  CatalogOtherVersion,
  type CatalogOverview,
} from "@/core/codeAnalysis/catalogClient";
import {
  catalogModuleDescription,
  catalogModuleState,
  openCatalogModule,
} from "@/core/codeAnalysis/catalogModuleOpening";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import {
  type CodeAnalysisChoice,
  type CodeAnalysisClock,
  CodeAnalysisLocation,
  type CodeAnalysisNetwork,
  type CodeAnalysisSettings,
  type CodeAnalysisState,
  type CodeAnalysisTokenStore,
} from "@/core/codeAnalysis/codeAnalysisLocation";
import { CodeAddress, CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeUsagePart } from "@/core/codeAnalysis/codeUsages";
import { CodeIndexNodes, ContentStore } from "@/core/codeAnalysis/contentStore";
import { ECRegisterChip, ECRegisterFile } from "@/core/codeAnalysis/ecRegisterRegistry";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import {
  CallSignal,
  CurrentGhidraBackend,
  type GhidraBackend,
  GhidraCallCancelled,
  GhidraHostError,
} from "@/core/codeAnalysis/ghidraBackend";
import {
  AgentGhidraTools,
  GhidraNodeOpen,
  type GhidraWindowCall,
} from "@/core/codeAnalysis/ghidraNodeOpen";
import { GhidraTools } from "@/core/codeAnalysis/ghidraTools";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { DecodingError, type Encoded, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { LibraryHistory, LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import {
  AnalysisManifest,
  ReviewHistory,
  SafeName,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import {
  RemoteStoreFailure,
  type StoreTransport,
  withoutCredentials,
} from "@/core/codeAnalysis/remoteStore";
import {
  ReviewKitCache,
  ReviewKitContent,
  type ReviewKitDisk,
} from "@/core/codeAnalysis/reviewKit";
import { ServedModule } from "@/core/codeAnalysis/servedStoreProtocol";
import { installStoreCodec, type StoreCodec } from "@/core/codeAnalysis/storeCodec";
import { isPortableName, joinPath, type StoreFiles } from "@/core/codeAnalysis/storeFiles";
import { TokenTransport } from "@/core/codeAnalysis/tokenTransport";
import { isAppLanguage } from "@/core/localization/appLanguage";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { appLanguage, installCatalogue, L, withEnglish } from "@/core/localization/localization";
import { encodeUtf8 } from "@/core/text/utf";
import { ITE_NDS32 } from "@/firmware/ecImage/ecChipFamily";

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

export { withoutCredentials };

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

/**
 * A failure of the disk the token is kept on, told in words of its own: the error's own words name
 * the token's folder, which no page is told, and the words for the mirror would send the reader
 * to the wrong place.
 *
 * @web-only upstream shows the error's own description; here those name a path
 */
export class TokenFileFailure extends Error {
  readonly removing: boolean;
  constructor(removing: boolean, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "TokenFileFailure";
    this.removing = removing;
  }
}

/** The token store, its failures of the disk made `TokenFileFailure`s. */
function guardedToken(token: CodeAnalysisShellTokenStore): CodeAnalysisShellTokenStore {
  const guard = async <T>(removing: boolean, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof TokenNotKept) throw error;
      throw new TokenFileFailure(removing, error);
    }
  };
  return {
    canKeep: () => token.canKeep(),
    read: () => guard(false, () => token.read()),
    write: (kept) => guard(false, () => token.write(kept)),
    remove: () => guard(true, () => token.remove()),
  };
}

/** What the shell hands the client. @web-only */
export interface CodeAnalysisShellOptions {
  readonly settings: CodeAnalysisSettings;
  readonly token: CodeAnalysisShellTokenStore;
  /** The server ByteRipper comes with and where its token is kept; left out in a build with none. */
  readonly byteRipper?:
    | { readonly server: string; readonly token: CodeAnalysisShellTokenStore }
    | undefined;
  /** Opens an address in the system's browser. */
  readonly openSite?: ((address: string) => void) | undefined;
  readonly files: StoreFiles;
  /** `userData/Analysis Mirrors`, `/`-separated. */
  readonly mirrorsRoot: string;
  readonly transport: StoreTransport;
  /**
   * The way to the server's Ghidra role, which follows no redirect and waits as long as a call's
   * time-out; `transport` when left out.
   */
  readonly ghidraTransport?: StoreTransport | undefined;
  readonly clock: CodeAnalysisClock;
  readonly network?: CodeAnalysisNetwork | undefined;
  /** This build, for the mirror's tags (`CodeAnalysisLocationOptions.writer`). */
  readonly writer?: string | undefined;
  /**
   * Node's DEFLATE, CRC-32 and SHA-256, put in force for every store of the process; left out,
   * the pure TypeScript ones stay.
   */
  readonly codec?: Partial<StoreCodec> | undefined;
  /** The main process's log: the whole text of what a page is told only in general words. */
  readonly log?: ((text: string) => void) | undefined;
  /**
   * Where the review kit's copies are kept, one per server (`ReviewKitCache`); left out, none is
   * kept and nothing is offered.
   */
  readonly reviewKit?: ReviewKitDisk | undefined;
  /**
   * The restore running now, if any, and whether the server has failed to answer in it
   * (`ServerSilence`): asked once per restore, over every window.
   */
  readonly restoreSilence?: (() => ServerSilence | undefined) | undefined;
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
  /** Which of the tools of the code an agent is given (`CodeAnalysisLocation.agentAccess`). */
  readonly agentAccess: AgentAccess;
  /** There when the server gives no module's own bytes (`CodeAnalysisLocation.givesModules`). */
  readonly withholdsModules?: true;
  /** There while the server's list is being copied (`CodeAnalysisLocation.isCopyingList`). */
  readonly copyingList?: true;
}

/**
 * The settings as a page is shown them: the token never, only whether one is kept.
 *
 * @web-only the Settings ▸ Code Analysis tab's fields, as the main process lets a page see them
 */
export interface CodeAnalysisShownSettings {
  /** The person's own server, as typed. The ByteRipper server's address is never told. */
  readonly serverAddress: string;
  /** Which server is read. */
  readonly choice: CodeAnalysisChoice;
  /** Whether this build comes with a server, and the choice is offered. */
  readonly offersByteRipper: boolean;
  /** Whether a token is kept for the person's own server, of whichever address. */
  readonly tokenKept: boolean;
  /** The address that token is for, `scheme://host:port`; undefined when none is known. */
  readonly tokenAddress?: string | undefined;
  /** Whether a token is kept for the ByteRipper server. */
  readonly byteRipperTokenKept: boolean;
  /** False where the system cannot encrypt a token: none is kept, and none can be. */
  readonly tokenCanBeKept: boolean;
}

/** The questions a page may ask. @web-only */
export type CodeAnalysisRequest =
  | { readonly op: "status" }
  | { readonly op: "settings" }
  /** Connects to the server at the address, with a new token to keep or, left out, the one kept. */
  | {
      readonly op: "connect";
      readonly serverAddress: string;
      readonly token?: string;
    }
  /** Reads the other server, with the token kept for it. */
  | { readonly op: "choose"; readonly choice: CodeAnalysisChoice }
  /** Connects to the ByteRipper server, with a new token to keep or, left out, the one kept. */
  | { readonly op: "connectToByteRipper"; readonly token?: string }
  /** Opens the ByteRipper server's site in the browser, where a token is made. */
  | { readonly op: "getToken" }
  /** Deletes the token kept and disconnects; the address and the copy stay. */
  | { readonly op: "removeToken" }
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
   * Functions of a cut artifact, whole, by their entries (hex), or every one when left out: a JSON
   * array of the functions as published, fetched from the server where the mirror lacks them.
   */
  | { readonly op: "functions"; readonly digest: string; readonly entries?: readonly string[] }
  /**
   * The GUID registry the mirror holds, as the store writes it: the names every review gives a
   * GUID, for a Code panel's Interfaces tab. An empty registry while there is no mirror.
   */
  | { readonly op: "guidRegistry" }
  | { readonly op: "registerPins" }
  /**
   * The code index's record for an artifact of a module (hex digests), as the store writes it. A
   * failure is told in the words the Code panel's dump bar says it in (`indexProblemWords`).
   */
  | { readonly op: "codeIndex"; readonly artifact: string; readonly module: string }
  /** The nodes and their usages the record given names (JSON text, as `codeIndex` answered it). */
  | { readonly op: "codeIndexNodes"; readonly record: string }
  /** Functions' usages by the objects' names (hex): a JSON object of each name's part. */
  | { readonly op: "usageParts"; readonly names: readonly string[] }
  /**
   * A module's review history (hex digest), as the store writes it, or `null` where it has none:
   * the revisions a Code panel's dump bar offers to compare with (G141).
   */
  | { readonly op: "reviewHistory"; readonly module: string }
  /**
   * A revision's code (`digest`, hex) for one function (`entry`, hex), or whole when left out: the
   * text and whether it is the whole object, which the page cuts to the function. A failure is told
   * in the words the Code panel's dump bar says it in (`CodeAnalysisLocation.revisionProblem`),
   * or as `ANALYSIS_UNREACHABLE` for a server that could not be reached.
   */
  | {
      readonly op: "revisionCode";
      readonly digest: string;
      readonly revision: number;
      readonly entry?: string;
    }
  /**
   * What `revisionCode` would fetch first, asked apart so the page can say a download is under
   * way: with `check`, whether the mirror lacks the revision's code (`mustFetch`); without, the
   * fetch itself. A failure of the fetch is told as `revisionCode` tells one; with no copy there
   * is nothing to fetch, and `revisionCode` then says why.
   */
  | {
      readonly op: "revisionFetch";
      readonly digest: string;
      readonly revision: number;
      readonly entry?: string;
      readonly check: boolean;
    }
  /**
   * The language the page draws in (`AppLanguage`): the reasons the client gives are said in it
   * from now on, and the state is told again in it.
   */
  | { readonly op: "language"; readonly language: string }
  /**
   * Whether the analysis server's Ghidra has the module (hex) open, and whether its program holds
   * writes the store has not got: `true` or `false` while an owner has it open, `null` when none
   * has — what `code_query` answers as `live` and `unpublished_writes`. Refused when it cannot be
   * known: no server named, out of reach, older than the question. `call` names the question for
   * `cancel`.
   */
  | { readonly op: "ghidraLive"; readonly module: string; readonly call?: string }
  /**
   * Asks the server for its review kit again (`current(force: true)`) and says whether
   * Settings ▸ Code Analysis shows how to start the review agents (`showsReviewAgents`): `true`
   * or `false`, and nothing of the kit, the server's address or its token. `call` names the
   * question for `cancel`.
   */
  | { readonly op: "reviewAgents"; readonly call?: string }
  /**
   * The server's catalogue, for the Analysis Server tab: the boards with their firmware and
   * counts (`overview`), the published modules no board holds (`unknown`), the modules of the
   * firmware `id` names, or the ids of the firmware the module `id` (hex) is listed under
   * (`module`). Every page of it is read here; the page is told the rows, or why there
   * are none (`CatalogRead`), and never the server's token. `call` names the question for
   * `cancel`.
   */
  | {
      readonly op: "catalog";
      readonly ask: "overview" | "unknown" | "firmware" | "module";
      readonly id?: string;
      readonly call?: string;
    }
  /**
   * What the card of a module (hex) of the catalogue says beyond its row (`CatalogModuleState`):
   * whether it can be opened with its code, and its description. `call` names the question for
   * `cancel`.
   */
  | { readonly op: "catalogModule"; readonly module: string; readonly call?: string }
  /** The description of a module (hex) of the catalogue with every translation, asked for. */
  | { readonly op: "catalogDescription"; readonly module: string; readonly call?: string }
  /**
   * A module's description (both hex) with its translations (`DescriptionTexts`): what is here at
   * once, or with `asking` those the server has to be asked for too.
   */
  | {
      readonly op: "descriptionTexts";
      readonly module: string;
      readonly description: string;
      readonly asking: boolean;
    }
  /**
   * What a Code panel of a module (hex) of the catalogue opens on, no dump needed
   * (`CatalogModuleRead`). `call` names the question for `cancel`.
   */
  | { readonly op: "openCatalogModule"; readonly module: string; readonly call?: string }
  /**
   * A Code panel of the catalogue's the session kept, read again from the store as it is now
   * (`CatalogPanelAnswer`): its module (hex), and the manifest its screen was drawn from.
   */
  | {
      readonly op: "restoreCatalogPanel";
      readonly module: string;
      readonly manifest: string;
    }
  /** Ends the page's question named `call`, if it still waits. */
  | { readonly op: "cancel"; readonly call: string };

/**
 * Why the catalogue could not be read, for the page to word in its language.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.failure
 * @upstream-differs the error's kind crosses to the page, which holds the words
 */
export type CatalogFailure =
  /** The server's catalogue is of another version than this build reads. */
  | { readonly kind: "otherVersion"; readonly serverIsNewer: boolean }
  /** No route at all: a server from before the catalogue. */
  | { readonly kind: "noCatalogue" }
  /** The firmware asked about is no longer there. */
  | { readonly kind: "gone" }
  /** Any other reason; `refusesToken` where the server answered 401 or 403. */
  | { readonly kind: "other"; readonly message: string; readonly refusesToken?: true };

/** How a question about the catalogue was answered. @web-only */
export type CatalogRead<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: CatalogFailure };

/**
 * What a page is told of a module it asked to open from the catalogue: the manifest (JSON text, as
 * the server writes it), the artifact's text and the module's bytes, or why it does not open.
 *
 * @web-only
 */
export type CatalogModuleRead =
  | {
      readonly ok: true;
      readonly manifest: Uint8Array;
      readonly artifact: Uint8Array;
      readonly bytes: Uint8Array;
    }
  | { readonly ok: false; readonly failure: CatalogModuleFailure };

/**
 * What a page is told of a kept panel of the catalogue: its module's bytes are not at hand, or they
 * are — `wasHere`, on this PC already — with its analysis as the server writes it, or without one:
 * gone, unless it `mayComeBack`, the server having given no answer.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.PanelRead
 */
export type CatalogPanelAnswer =
  | { readonly atHand: false }
  | {
      readonly atHand: true;
      readonly bytes: Uint8Array;
      readonly wasHere: boolean;
      readonly analysis?:
        | { readonly manifest: Uint8Array; readonly artifact: Uint8Array }
        | undefined;
      readonly mayComeBack: boolean;
    };

/** Why a module of the catalogue does not open; the page words it. */
export type CatalogModuleFailure =
  | { readonly kind: "noAnalysis" | "noBytes" }
  /** Its code did not read, for this reason. */
  | { readonly kind: "unreadable"; readonly message: string };

/** The longest id of a firmware a page may ask about: far past what a server gives one. */
const LONGEST_CATALOG_ID = 1024;

/** Why a change of the settings was not taken. @web-only */
export type CodeAnalysisSettingsRefusal =
  /** The address is not of the form `http://host:port`. */
  | "address"
  /** No token was entered, and none is kept. */
  | "token"
  /** The system cannot encrypt the token, so it is not kept. */
  | "tokenNotKept"
  | "other";

/** How `connect` and `removeToken` were answered. @web-only */
export type CodeAnalysisSettingsAnswer =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly refusal: CodeAnalysisSettingsRefusal;
      readonly message: string;
    };

export { BUILT_IN_SERVER } from "@/core/codeAnalysis/codeAnalysisLocation";

/** What the client tells the shell to tell every page. @web-only */
export interface CodeAnalysisShellListener {
  readonly status?: (status: CodeAnalysisStatus) => void;
  readonly settings?: (settings: CodeAnalysisShownSettings) => void;
  /** The mirror changed: these modules (hex), or anything when undefined. */
  readonly changed?: (modules: readonly string[] | undefined) => void;
  /** The server's catalogue may have changed: the Analysis Server tab reads it again. */
  readonly catalogue?: () => void;
  /** The descriptions' translations may have changed: one on screen is read again. */
  readonly translations?: () => void;
  /** What an agent is given of the tools of the code changed: the agent service lists by it. */
  readonly access?: (access: AgentAccess) => void;
}

/** The client as the shell holds it. @web-only */
export interface CodeAnalysisShell {
  readonly location: CodeAnalysisLocation;
  /** Connects, or reads the copy: at launch. */
  start(): Promise<void>;
  /**
   * Whether there is a server to show: a token is kept for the one chosen. Undefined until the
   * launch has read it.
   *
   * @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.offersAnalysisServer
   * @upstream-differs not known at once: the token is read here without holding up the launch
   */
  offersAnalysisServer(): boolean | undefined;
  status(): CodeAnalysisStatus;
  settings(): Promise<CodeAnalysisShownSettings>;
  /**
   * Answers a page's question; anything else is refused with an error. `caller` names the page,
   * whose questions `callerGone` ends.
   */
  request(request: unknown, caller?: string): Promise<unknown>;
  /** Ends every question of a page that has gone — its window closed — that still waits. */
  callerGone(caller: string): void;
  /**
   * The analysis server's Ghidra, as Settings ▸ Code Analysis names it at each call: for the main
   * process alone, never a page.
   */
  readonly ghidra: GhidraBackend;
  /** `text` without the user and password of an address, nor any token held: for the log. */
  redact(text: string): string;
  /**
   * The agent's tools the service runs here, in the main process, over `ghidra`: `GhidraTools`,
   * its `ghidra_create` the app's by a node of a dump (`AgentGhidraTools`) when `windows` says
   * how a window is asked for one (`AgentRouter.internal`) (`Design/CODE_ANALYSIS_CLIENT.md`, 10g–10j).
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.ghidraTools
   * @upstream-differs the seam the service is handed them by: upstream's tools and service are one
   * program, where the pages here run the other tools
   */
  agentTools(windows?: GhidraWindowCall): readonly AgentTool[];
  /**
   * The review kit of the server Settings ▸ Code Analysis names, as the agent service's prompts
   * and resources, `mac` the name its roles sign with, and as a tool (`rulesTool`); undefined when
   * no copy can be kept.
   *
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.reviewKit
   * @upstream ByteRipperApp/Agent/AgentService.swift#AgentService.kitContent
   * @web-only the seam the service is handed it by
   */
  agentContent(mac: () => string): ReviewKitContent | undefined;
  /** Which of the tools of the code an agent is given now. */
  agentAccess(): AgentAccess;
  subscribe(listener: CodeAnalysisShellListener): () => void;
  close(): void;
}

/**
 * Whether a review can be started: the server is connected, and the last fetch of its kit took
 * it — a token without `ghidra.use` is refused it — with the role in it, which an older server's
 * kit has not got.
 *
 * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.showsReviewAgents
 * @upstream-differs here rather than in the Settings page: the main process, which holds the kit,
 * answers the question (`reviewAgents`)
 */
export function showsReviewAgents(
  state: CodeAnalysisState,
  kitFetched: boolean | undefined,
  hasRole: boolean
): boolean {
  if (state.kind !== "connected") return false;
  return kitFetched === true && hasRole;
}

/**
 * Where the shell keeps the client's files, under its `userData` (`/`-separated): the mirrors, one
 * folder per served store, as upstream's `CodeAnalysisPaths.mirrorsRoot` names them; the token,
 * encrypted; the server's address and the store last copied; the review kit's copies.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.defaultTokenFile
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisPaths.mirrorsRoot
 * @upstream-differs the mirrors are under the shell's `userData`, not beside a local store the
 * shell does not keep, and so is the review kit, a folder per server under it (`ReviewKitCache`,
 * `AgentService.reviewKit`); the token's file holds it encrypted by the system and is the shell's alone,
 * where upstream's is in clear, mode 0600, beside the store, and read by the command-line tools too
 */
export function codeAnalysisPaths(userData: string): {
  readonly mirrorsRoot: string;
  readonly tokenFile: string;
  readonly byteRipperTokenFile: string;
  readonly settingsFile: string;
  /** The review kit's copies, one folder per server (`ReviewKitCache`). */
  readonly reviewKitRoot: string;
} {
  return {
    mirrorsRoot: joinPath(userData, "Analysis Mirrors"),
    tokenFile: joinPath(userData, "Analysis Server", "token.sealed"),
    byteRipperTokenFile: joinPath(userData, "Analysis Server", "token-byteripper.sealed"),
    settingsFile: joinPath(userData, "code-analysis.json"),
    reviewKitRoot: joinPath(userData, "Review Kit"),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A digest a page named, checked. */
function digestOf(given: unknown): SHA256Digest {
  const digest = typeof given === "string" ? SHA256Digest.fromHex(given) : undefined;
  if (digest === undefined) throw new RequestRefused("Not a SHA-256 digest.");
  return digest;
}

/**
 * Whether the analysis server has failed to answer during one restore. Each panel would otherwise
 * wait for it anew, with the app held meanwhile. The shell keeps one for each restore, whatever
 * the windows it runs in (`windows.cjs`, `restoreEpisode`).
 *
 * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#ServerSilence
 * @upstream-differs handed in by the restore's request rather than a task-local value: the restore
 *   is spread over the pages, which ask the main process one panel at a time
 */
export class ServerSilence {
  private why: string | undefined;

  /**
   * Why it did not answer, in the words of the first failure.
   *
   * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#ServerSilence.words
   */
  get words(): string | undefined {
    return this.why;
  }

  set words(value: string | undefined) {
    this.why ??= value;
  }
}

/**
 * `store` reads what it holds, and says of the rest what the server's silence said, at once.
 *
 * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#ContentStore.askNoServer
 */
function askNoServer(store: ContentStore, words: string): void {
  const failure = (): never => {
    throw new RemoteStoreFailure({ kind: "unreachable", text: words });
  };
  if (store.objectSource !== undefined) store.objectSource = async () => failure();
  if (store.partSource !== undefined) {
    store.partSource = {
      root: async () => failure(),
      files: async () => failure(),
      index: async () => failure(),
      translations: async () => failure(),
    };
  }
}

/**
 * What a saved Code panel comes back with, read from `store` as it is now: the analysis under the
 * saved one's module and recipe, then the saved one itself, the first whose artifact reads; then,
 * when a later revision went out under another recipe, that one. The artifact is the text a page
 * reads (`artifactDataToShow`). Throws when neither analysis reads, with the reason of the last.
 *
 * During a restore, a server that did not answer once is not waited for again (`silence`): what
 * this machine holds still opens.
 *
 * @upstream ByteRipperApp/Workspace/MainViewController+Workspace.swift#MainViewController.restoredCodeScreen
 * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#CodeScreenState.screen
 * @upstream-differs the store's half, run where the store is — the shell's main process — so that
 * a page restoring at launch does not hang on an index it has not been answered yet
 */
export async function restoredAnalysis(
  store: ContentStore,
  saved: AnalysisManifest,
  silence?: ServerSilence | undefined
): Promise<{ readonly manifest: AnalysisManifest; readonly artifact: Uint8Array }> {
  const said = silence?.words;
  if (said !== undefined) askNoServer(store, said);
  const key = AnalysisManifest.key(saved);
  const current =
    key === undefined
      ? undefined
      : await store.analysis(key.module, key.recipe).catch(() => undefined);
  const read = async (manifest: AnalysisManifest) => {
    try {
      return await store.artifactDataToShow(manifest.artifact.sha256);
    } catch (error) {
      if (
        silence !== undefined &&
        error instanceof RemoteStoreFailure &&
        error.reason.kind === "unreachable"
      ) {
        silence.words = error.reason.text;
        askNoServer(store, error.reason.text);
      }
      throw error;
    }
  };
  const shown = async (manifest: AnalysisManifest) => {
    const artifact = await read(manifest);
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

/**
 * A kept panel of the catalogue: the module's bytes, which are its own or none, and the analysis
 * its screen comes back on (`restoredAnalysis`). An analysis that does not read is gone, unless the
 * server gave no answer about it.
 *
 * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController+Session.swift#AnalysisServerViewController.read
 * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#CodeScreenState.screen
 * @upstream ByteRipperApp/Workspace/CodeScreenState+Screen.swift#CodeScreenState.isNoAnswer
 */
export async function keptPanel(
  store: ContentStore,
  module: SHA256Digest,
  manifest: unknown
): Promise<CatalogPanelAnswer> {
  const wasHere = await store.hasObject(module);
  const bytes = await store.object(module).catch(() => undefined);
  if (bytes === undefined || SHA256Digest.of(bytes).hex !== module.hex) return { atHand: false };
  let saved: AnalysisManifest;
  try {
    if (typeof manifest !== "string") throw new Error("Not a manifest.");
    saved = AnalysisManifest.decode(readJSON(encodeUtf8(manifest)), "$");
  } catch {
    return { atHand: true, bytes, wasHere, mayComeBack: false };
  }
  try {
    const found = await restoredAnalysis(store, saved);
    const analysis = {
      manifest: encodeUtf8(swiftJSONString(AnalysisManifest.encode(found.manifest))),
      artifact: found.artifact,
    };
    return { atHand: true, bytes, wasHere, analysis, mayComeBack: false };
  } catch (error) {
    const mayComeBack = error instanceof RemoteStoreFailure && error.reason.kind === "unreachable";
    return { atHand: true, bytes, wasHere, mayComeBack };
  }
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

/**
 * What the `artifact` request is refused with when the server could not be reached: no words of
 * its own, the cloud says it (`CodeAnalysisLocation.analysisProblem` answers nil).
 *
 * @web-only upstream's nil crossing the bridge
 */
export const ANALYSIS_UNREACHABLE = "analysis-server-unreachable";

/**
 * The problem a Code panel's dump bar shows for an analysis the `artifact` request could not
 * give: the words the shell answered, or none for a server that could not be reached.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisLocation.swift#CodeAnalysisLocation.analysisProblem
 * @upstream-differs said in the shell, where the store is: the page is told the words
 */
export function analysisLoadProblem(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : undefined;
  return message === ANALYSIS_UNREACHABLE ? undefined : message;
}

/**
 * The refusal of a read while there is no copy of the analyses on this machine: no server has been
 * read yet. A page shows it — a Code panel restored at launch says it in its warning.
 */
const noCopy = (): RequestRefused =>
  new RequestRefused(L("No analyses have been copied to this PC yet."));

/**
 * The store's refusals whose words name a digest, a version or what its text did not decode as,
 * never a file.
 */
const PLAIN_KINDS: ReadonlySet<string> = new Set([
  "invalidDigest",
  "objectMissing",
  "objectCorrupt",
  "objectUnreadable",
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
  if (error instanceof TokenFileFailure) {
    return error.removing
      ? L("The token could not be removed from this PC.")
      : L("The token could not be kept on this PC.");
  }
  if (
    error instanceof RemoteStoreFailure ||
    error instanceof RequestRefused ||
    error instanceof GhidraHostError ||
    error instanceof GhidraCallCancelled
  ) {
    return error.message;
  }
  if (error instanceof CodeAnalysisError && PLAIN_KINDS.has(error.reason.kind)) {
    return error.message;
  }
  return CodeAnalysisLocation.describe(error);
}

/**
 * The words for an index that could not be read, as the Code panel's dump bar says them.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView+Index.swift#CodePaneView.indexProblemWords
 * @upstream-differs said where the store is, which alone knows the reason: the page is told the
 * words
 */
export function indexProblemWords(error: unknown): string {
  if (error instanceof CodeAnalysisError && error.reason.kind === "objectMissing") {
    return L("No code index: the analysis server is older than this app.");
  }
  if (error instanceof CodeAnalysisError && error.reason.kind === "indexVersion") {
    return L(
      "No code index: the analysis server and this app are of different versions. Update the older of the two."
    );
  }
  return L("The code index could not be read: %1$@", codeAnalysisPublicError(error));
}

/** The answer to a question about a Code panel's index, asked of `mirror`. */
async function indexAnswer(
  mirror: ContentStore,
  given: Record<string, unknown>
): Promise<Uint8Array> {
  switch (given.op) {
    case "codeIndex": {
      const record = await mirror.codeIndex(digestOf(given.artifact), digestOf(given.module));
      return encodeUtf8(swiftJSONString(CodeIndexRecord.encode(record)));
    }
    case "codeIndexNodes": {
      let record: CodeIndexRecord;
      try {
        if (typeof given.record !== "string") throw new Error();
        record = CodeIndexRecord.decode(readJSON(encodeUtf8(given.record)), "$");
      } catch {
        throw new RequestRefused("Not an index record.");
      }
      return encodeUtf8(
        swiftJSONString(CodeIndexNodes.encode(await mirror.codeIndexNodes(record)))
      );
    }
    default: {
      if (!Array.isArray(given.names)) throw new RequestRefused("Not a list of names.");
      const parts = await mirror.functionUsageParts(given.names.map(digestOf));
      const encoded: Record<string, Encoded> = {};
      for (const [name, part] of parts) encoded[name] = CodeUsagePart.encode(part);
      return encodeUtf8(swiftJSONString(encoded));
    }
  }
}

/**
 * What an agent's registry tool asks of `mirror`, as JSON text: `null` for a history the store
 * keeps none of — a mirror copies the index alone.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.library
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Guids.swift#CodeReadings.guids
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Registers.swift#CodeReadings.registers
 * @upstream-differs read where the store is, for a page's tool, where upstream's tools open the
 * store's folder in the call
 */
async function registryAnswer(
  mirror: ContentStore,
  given: Record<string, unknown>
): Promise<string> {
  switch (given.op) {
    case "registryGuids":
      return swiftJSONString(GuidRegistry.encode(await mirror.guidRegistry()));
    case "registryLibrary":
      return swiftJSONString(LibraryIndex.encode(await mirror.libraryIndex()));
    case "registryLibraryHistory": {
      if (typeof given.id !== "string") throw new RequestRefused("Not an entry's id.");
      // A name no store holds is a refusal of the argument, in the tool's words, not a failure
      // of the copy.
      if (!SafeName.isSafe(given.id) || !isPortableName(given.id)) {
        throw new RequestRefused(
          `The registry has no entry ${given.id}: \`library_registry\` without \`id\` lists them.`
        );
      }
      const history = await mirror.libraryHistory(given.id);
      return history === undefined ? "null" : swiftJSONString(LibraryHistory.encode(history));
    }
    default: {
      if (typeof given.chip !== "string") throw new RequestRefused("Not a chip.");
      if (ECRegisterChip.named(given.chip) === undefined) {
        throw new RequestRefused(
          `No register registry for chip ${given.chip}: known are ` +
            `${ECRegisterChip.all.map((each) => each.id).join(", ")}.`
        );
      }
      return swiftJSONString(ECRegisterFile.encode(await mirror.registerFile(given.chip)));
    }
  }
}

/** A state whose reason is said without an address's credentials or a token. */
function redactedState(
  state: CodeAnalysisState,
  redact: (text: string) => string
): CodeAnalysisState {
  return state.kind === "refused" || state.kind === "unreachable"
    ? { kind: state.kind, reason: redact(state.reason) }
    : state;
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
  // No address in the log carries its user and password, and no line the token.
  const log = (text: string): void =>
    options.log?.(redacting === undefined ? withoutCredentials(text) : redacting.redact(text));
  let redacting: CodeAnalysisLocation | undefined;
  const location = new CodeAnalysisLocation({
    ...options,
    log: options.log === undefined ? undefined : log,
    token: guardedToken(options.token),
    byteRipper: options.byteRipper && {
      server: options.byteRipper.server,
      token: guardedToken(options.byteRipper.token),
    },
  });
  redacting = location;
  const listeners = new Set<CodeAnalysisShellListener>();
  const tell = (call: (listener: CodeAnalysisShellListener) => void): void => {
    for (const listener of [...listeners]) call(listener);
  };

  /** Whether the launch has looked for a token (`offersAnalysisServer`). */
  let tokenRead = false;
  const status = (): CodeAnalysisStatus => ({
    state: redactedState(location.state, (text) => location.redact(text)),
    doubtful: location.isServerDoubtful,
    serverHasNoHeartbeat: location.serverHasNoHeartbeat,
    hasMirror: location.root !== undefined,
    agentAccess: location.agentAccess,
    ...(location.givesModules ? {} : { withholdsModules: true }),
    ...(location.isCopyingList ? { copyingList: true } : {}),
  });

  const settings = async (): Promise<CodeAnalysisShownSettings> => ({
    serverAddress: location.serverAddress,
    choice: location.choice,
    offersByteRipper: location.offersByteRipper,
    tokenKept: await location.hasToken("own"),
    tokenAddress: await location.tokenAddress(),
    byteRipperTokenKept: await location.hasByteRipperToken(),
    tokenCanBeKept: options.token.canKeep(),
  });

  // The Ghidra calls go to the server the setting names at each call; a change of the server or
  // its token — told before it is made — a token the server does not take at all (401), and the
  // client's end stop the calls waiting.
  const ghidra = new CurrentGhidraBackend(
    () => location.server(),
    options.ghidraTransport ?? options.transport
  );
  /** The review kit's copies, made when the service or the Settings page first asks for them. */
  // help: agent.review-kit
  let reviewKit: ReviewKitCache | undefined;
  const kitCache = (): ReviewKitCache | undefined => {
    const disk = options.reviewKit;
    if (disk === undefined) return undefined;
    reviewKit ??= new ReviewKitCache({
      disk,
      // The kit describes a review's tools: an account given none of them is given none of it.
      source: async () => (offersKit(location.agentAccess) ? ghidra.kitSource() : undefined),
      now: () => options.clock.now(),
    });
    return reviewKit;
  };
  /** A page's questions that wait, by the page and the question's name. */
  const waiting = new Map<string, CallSignal>();
  const waitingKey = (caller: string, call: string): string => `${caller}\u0000${call}`;

  /**
   * `work` under a signal that `cancel` with the question's name `call` sets, as does the page
   * going; asked again under one name, the question before is ended.
   */
  const whileWaiting = async <T>(
    caller: string | undefined,
    call: unknown,
    work: (signal: CallSignal) => Promise<T>
  ): Promise<T> => {
    if (call !== undefined && typeof call !== "string") throw new RequestRefused("Not a call.");
    const signal = new CallSignal();
    const key = caller === undefined || call === undefined ? undefined : waitingKey(caller, call);
    if (key !== undefined) {
      waiting.get(key)?.cancel();
      waiting.set(key, signal);
    }
    try {
      return await work(signal);
    } finally {
      if (key !== undefined && waiting.get(key) === signal) waiting.delete(key);
    }
  };

  /**
   * One read of the server's catalogue, its failure told by kind. A question ended by its page
   * says nothing: it is refused, as any other is.
   *
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.client
   * @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#AnalysisServerViewController.failure
   * @upstream-differs the server is asked by the main process, which alone holds the token
   */
  const readCatalogue = async <T>(
    read: (client: CatalogClient) => Promise<T>,
    signal: CallSignal
  ): Promise<CatalogRead<T>> => {
    const client = new CatalogClient(
      (arguments_) => ghidra.catalog(arguments_, signal),
      (error) => error instanceof GhidraHostError && error.code === "stale_page"
    );
    try {
      return { ok: true, value: await read(client) };
    } catch (error) {
      if (error instanceof GhidraCallCancelled || signal.aborted) throw error;
      return { ok: false, failure: catalogFailure(error) };
    }
  };

  const catalogFailure = (error: unknown): CatalogFailure => {
    if (error instanceof CatalogOtherVersion) {
      return { kind: "otherVersion", serverIsNewer: error.serverIsNewer };
    }
    if (error instanceof GhidraHostError && error.status === 404) {
      if (error.code === undefined) return { kind: "noCatalogue" };
      if (error.code === "no_firmware" || error.code === "no_board_node") return { kind: "gone" };
    }
    // An answer that is no catalogue is told as the reader found it: a place in the JSON.
    // What is not JSON at all is told in fixed words, and not logged: the engine's words quote a
    // piece of the answer, and a piece of the token would not be cut from it.
    if (error instanceof SyntaxError) return { kind: "other", message: "the answer is not JSON" };
    const told = error instanceof DecodingError ? error.message : codeAnalysisPublicError(error);
    if (told !== errorText(error)) log(`the catalogue could not be read: ${errorText(error)}`);
    const message = location.redact(told);
    return error instanceof GhidraHostError && (error.status === 401 || error.status === 403)
      ? { kind: "other", message, refusesToken: true }
      : { kind: "other", message };
  };

  location.subscribe({
    // The review kit is fetched afresh at the next question: what the server said before was
    // said to the address or the token of before.
    serverChanging: () => {
      reviewKit?.forget();
      ghidra.stopCalls(
        "The call was stopped: the analysis server or its token changed in Settings ▸ Code Analysis."
      );
    },
    tokenRefused: () => {
      reviewKit?.forget();
      ghidra.stopCalls(
        "The call was stopped: the analysis server no longer takes this PC's token."
      );
    },
    stateChanged: () => tell((listener) => listener.status?.(status())),
    agentAccessChanged: () => {
      tell((listener) => listener.access?.(location.agentAccess));
      tell((listener) => listener.status?.(status()));
    },
    rootChanged: () => {
      // What was parsed at the store before is another store's.
      ContentStore.releaseParsedRoots();
      const now = status();
      tell((listener) => listener.status?.(now));
      tell((listener) => listener.changed?.(undefined));
    },
    storeChanged: (modules) => {
      const named = modules?.map((module) => module.hex);
      tell((listener) => listener.changed?.(named));
    },
    catalogueMayHaveChanged: () => tell((listener) => listener.catalogue?.()),
    translationsMayHaveChanged: () => tell((listener) => listener.translations?.()),
  });

  /** The mirror's store, opened without making its folders; undefined while there is none. */
  const store = async (): Promise<ContentStore | undefined> => {
    const root = location.root;
    if (root === undefined) return undefined;
    return ContentStore.open(options.files, root, { create: false });
  };

  /** The settings as they are now, told to every page. */
  const settingsChanged = async (): Promise<void> => {
    const shown = await settings();
    tell((listener) => listener.settings?.(shown));
  };

  /** A change refused, in words a page may see: one of the location's own, or the shell's. */
  const refused = (
    error: unknown,
    serverAddress: string | undefined
  ): CodeAnalysisSettingsAnswer => {
    if (error instanceof TokenNotKept) {
      return { ok: false, refusal: "tokenNotKept", message: codeAnalysisPublicError(error) };
    }
    if (error instanceof RemoteStoreFailure && error.reason.kind === "unexpected") {
      // Refused here, never sent to a server: the location's words, as upstream's tab says them.
      const refusal =
        serverAddress !== undefined &&
        (CodeAnalysisLocation.serverURL(serverAddress) === undefined ||
          !CodeAnalysisLocation.isSendableAddress(serverAddress) ||
          !TokenTransport.allows(serverAddress))
          ? "address"
          : "token";
      return { ok: false, refusal, message: error.reason.text };
    }
    log(`the settings were not changed: ${errorText(error)}`);
    return { ok: false, refusal: "other", message: codeAnalysisPublicError(error) };
  };

  const connect = async (given: Record<string, unknown>): Promise<CodeAnalysisSettingsAnswer> => {
    const serverAddress = given.serverAddress;
    const token = given.token;
    if (typeof serverAddress !== "string") {
      return { ok: false, refusal: "other", message: "Not an address." };
    }
    if (token !== undefined && typeof token !== "string") {
      return { ok: false, refusal: "other", message: "Not a token." };
    }
    try {
      await location.connect(serverAddress, token);
    } catch (error) {
      return refused(error, serverAddress);
    }
    await settingsChanged();
    return { ok: true };
  };

  const connectToByteRipper = async (token: unknown): Promise<CodeAnalysisSettingsAnswer> => {
    if (token !== undefined && typeof token !== "string") {
      return { ok: false, refusal: "other", message: "Not a token." };
    }
    try {
      await location.connectToByteRipper(token);
    } catch (error) {
      return refused(error, undefined);
    }
    await settingsChanged();
    return { ok: true };
  };

  const choose = async (choice: unknown): Promise<CodeAnalysisSettingsAnswer> => {
    if (choice !== "byteripper" && choice !== "own") {
      return { ok: false, refusal: "other", message: "Not a server." };
    }
    await location.choose(choice);
    await settingsChanged();
    return { ok: true };
  };

  const removeToken = async (): Promise<CodeAnalysisSettingsAnswer> => {
    try {
      await location.removeToken();
    } catch (error) {
      return refused(error, location.serverAddress);
    }
    await settingsChanged();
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

  /**
   * Asks the server for its kit again and says whether the commands show: not asked while the
   * server is not connected, and told by the state when the answer comes.
   *
   * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.checkReviewAgents
   * @upstream ByteRipperApp/Settings/CodeAnalysisSettings.swift#CodeAnalysisSettingsViewController.reviewKit
   * @upstream-differs the shell's half: the kit is the main process's, so the page asks for the
   * answer alone (`CodeAnalysisTab`'s `checkReviewAgents` is the page's half)
   */
  const reviewAgentsShown = async (signal: CallSignal): Promise<boolean> => {
    if (location.state.kind !== "connected") return false;
    const kit = kitCache();
    if (kit === undefined) return false;
    const current = await kit.current({ force: true, signal });
    return showsReviewAgents(location.state, kit.fetched, (current?.prompts.length ?? 0) > 0);
  };

  const answer = async (given: unknown, caller: string | undefined): Promise<unknown> => {
    if (!isRecord(given)) throw new RequestRefused("Not a request.");
    switch (given.op) {
      case "status":
        return status();
      case "settings":
        return settings();
      case "connect":
        return connect(given);
      case "connectToByteRipper":
        return connectToByteRipper(given.token);
      case "choose":
        return choose(given.choice);
      case "getToken":
        if (options.byteRipper !== undefined) options.openSite?.(options.byteRipper.server);
        return { ok: true };
      case "removeToken":
        return removeToken();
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
        if (mirror === undefined) throw noCopy();
        return mirror.object(digest);
      }
      case "artifact": {
        // What a Code panel opens on: the skeleton of a cut artifact, or the whole; the page reads
        // it as the store would. A refusal is told in both its forms (`RefusalForms`): the words
        // the panel shows, and the reason alone in English for an agent's words to go around, so
        // that an agent's question is not asked again to have it.
        const digest = digestOf(given.digest);
        const mirror = await store();
        if (mirror === undefined) {
          throw new RequestRefused(
            RefusalForms.join(
              noCopy().message,
              withEnglish(() => L("No analyses have been copied to this PC yet."))
            )
          );
        }
        try {
          return await mirror.artifactDataToShow(digest);
        } catch (error) {
          // Said in the words the Code panel's dump bar shows; a connection that failed is told
          // as such, which the panel leaves to the cloud.
          throw new RequestRefused(
            RefusalForms.join(
              CodeAnalysisLocation.analysisProblem(error, location.remote !== undefined) ??
                ANALYSIS_UNREACHABLE,
              withEnglish(() => codeAnalysisPublicError(error))
            )
          );
        }
      }
      case "functions": {
        // A Code panel reads a function's code when it is first shown (G140).
        const digest = digestOf(given.digest);
        let entries: Set<bigint> | undefined;
        if (given.entries !== undefined) {
          if (!Array.isArray(given.entries)) throw new RequestRefused("Not a list of entries.");
          entries = new Set();
          for (const each of given.entries) {
            const address = typeof each === "string" ? CodeAddress.fromHex(each) : undefined;
            if (address === undefined) throw new RequestRefused("Not an address.");
            entries.add(address.value);
          }
        }
        const mirror = await store();
        if (mirror === undefined) throw noCopy();
        return mirror.functionsData(entries, digest);
      }
      case "guidRegistry": {
        // The names every review gives a GUID, for the Interfaces tab (G141).
        const mirror = await store();
        const registry = mirror === undefined ? GuidRegistry.make() : await mirror.guidRegistry();
        return encodeUtf8(swiftJSONString(GuidRegistry.encode(registry)));
      }
      case "libraryIndex": {
        // The library registry's index, for a page reading a module's library functions through
        // the registry (G141): an empty one where there is no copy.
        const mirror = await store();
        const index = mirror === undefined ? LibraryIndex.make() : await mirror.libraryIndex();
        return encodeUtf8(swiftJSONString(LibraryIndex.encode(index)));
      }
      case "registryGuids":
      case "registryLibrary":
      case "registryLibraryHistory":
      case "registryRegisters": {
        // The registries as an agent's tools read them (G143): `null` where no copy is held, and
        // every refusal in English, which an agent reads whatever the interface's language.
        const mirror = await store();
        if (mirror === undefined) return encodeUtf8("null");
        try {
          return encodeUtf8(await registryAnswer(mirror, given));
        } catch (error) {
          if (error instanceof RequestRefused) throw error;
          const told = withEnglish(() => codeAnalysisPublicError(error));
          // Told in the words a page may see; the whole text goes to the log.
          if (told !== errorText(error))
            log(`an agent's registry question failed: ${errorText(error)}`);
          throw new RequestRefused(told);
        }
      }
      case "registryObject": {
        // An object an agent's registry tool reads — an entry's review, its code — refused in
        // English, as every registry read is.
        const digest = digestOf(given.digest);
        const mirror = await store();
        if (mirror === undefined) {
          throw new RequestRefused(
            withEnglish(() => L("No analyses have been copied to this PC yet."))
          );
        }
        try {
          return await mirror.object(digest);
        } catch (error) {
          const told = withEnglish(() => codeAnalysisPublicError(error));
          // Told in the words a page may see; the whole text goes to the log.
          if (told !== errorText(error))
            log(`an agent's registry question failed: ${errorText(error)}`);
          throw new RequestRefused(told);
        }
      }
      case "registerPins": {
        // The package pins of the ITE EC chip's bits, for a Code panel's GPIO record (G141): an EC
        // module is told by its gpio record, so the chip is the registry's ITE one. None where
        // the store holds no registry, or it cannot be read — upstream's `try?`.
        try {
          const mirror = await store();
          const chip = ECRegisterChip.all.find((each) => each.family === ITE_NDS32);
          if (mirror === undefined || chip === undefined) return encodeUtf8("{}");
          const file = await mirror.registerFile(chip.id);
          return encodeUtf8(JSON.stringify(ECRegisterFile.pins(file, chip.package)));
        } catch {
          return encodeUtf8("{}");
        }
      }
      case "codeIndex":
      case "codeIndexNodes":
      case "usageParts": {
        // A Code panel's index, read where the store is (G141), or an agent's. What went wrong is
        // said here, in the panel's words or the agent's (`asked`): the page is told words, not
        // the store's reasons — and only here is a missing record told from any other failure.
        const asked = given.asked === undefined ? undefined : digestOf(given.asked);
        let mirror: ContentStore | undefined;
        try {
          mirror = await store();
          if (mirror === undefined) throw noCopy();
          return await indexAnswer(mirror, given);
        } catch (error) {
          if (asked !== undefined) {
            const missing =
              given.op === "codeIndex" &&
              error instanceof CodeAnalysisError &&
              error.reason.kind === "objectMissing";
            throw new RequestRefused(
              agentIndexWords(asked, missing, () =>
                withEnglish(() =>
                  mirror === undefined
                    ? L("No analyses have been copied to this PC yet.")
                    : codeAnalysisPublicError(error)
                )
              )
            );
          }
          if (error instanceof RequestRefused) throw error;
          throw new RequestRefused(indexProblemWords(error));
        }
      }
      case "reviewHistory": {
        // The revisions a Code panel's dump bar offers (G141). Upstream works out a local store's
        // changed functions first (`backfillChangedFunctions`); a mirror's are the server's.
        const module = digestOf(given.module);
        const mirror = await store();
        if (mirror === undefined) return encodeUtf8("null");
        const history = await mirror.reviewHistory(module);
        return encodeUtf8(
          history === undefined ? "null" : swiftJSONString(ReviewHistory.encode(history))
        );
      }
      case "revisionFetch":
      case "revisionCode": {
        // A revision's code, for the comparison a Code panel draws (G141); `revisionFetch` is its
        // fetch on its own, so the page can tell a download from a read (`noteRevisionDownload`).
        const digest = digestOf(given.digest);
        const revision = given.revision;
        if (typeof revision !== "number" || !Number.isInteger(revision)) {
          throw new RequestRefused("Not a revision.");
        }
        let entry: CodeAddress | undefined;
        if (given.entry !== undefined) {
          entry = typeof given.entry === "string" ? CodeAddress.fromHex(given.entry) : undefined;
          if (entry === undefined) throw new RequestRefused("Not an address.");
        }
        // The two refusals above are the request's own, which a page never sends malformed:
        // upstream's revision and function are typed. Everything after is said in the words the
        // Code panel's dump bar shows (`revisionProblem`); a connection that failed is told as
        // such, which the panel leaves to the cloud.
        const onServer = location.remote !== undefined;
        const problem = (error: unknown): RequestRefused =>
          new RequestRefused(
            CodeAnalysisLocation.revisionProblem(revision, error, onServer) ?? ANALYSIS_UNREACHABLE
          );
        // What the page says when the text it is given does not decode: the object is damaged, as
        // upstream's store says of an artifact it cannot decode.
        const damaged = problem(new Error("damaged")).message;
        const mirror = await store();
        if (given.op === "revisionFetch") {
          // Asked whether to fetch, or to fetch: nothing else is a request.
          if (typeof given.check !== "boolean") throw new RequestRefused("Not a request.");
          if (mirror === undefined) return false;
          try {
            if (given.check === true) return await mirror.mustFetch(digest, entry);
            await mirror.fetch(digest, entry);
            return true;
          } catch (error) {
            throw problem(error);
          }
        }
        // No copy read yet: upstream's store, opened without creating it, holds no such object.
        if (mirror === undefined) {
          throw problem(new CodeAnalysisError({ kind: "objectMissing", text: digest.hex }));
        }
        try {
          if (await mirror.mustFetch(digest, entry)) await mirror.fetch(digest, entry);
          if (entry === undefined) {
            return { data: await mirror.object(digest), whole: true, damaged };
          }
          return { ...(await mirror.artifactFunctionData(digest, entry)), damaged };
        } catch (error) {
          throw problem(error);
        }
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
        if (mirror === undefined) throw noCopy();
        const { manifest, artifact } = await restoredAnalysis(
          mirror,
          saved,
          options.restoreSilence?.()
        );
        return {
          manifest: encodeUtf8(swiftJSONString(AnalysisManifest.encode(manifest))),
          artifact,
        };
      }
      case "language":
        return language(given.language);
      case "ghidraLive": {
        // `code_query`'s `live` (G143, 10e): asked of the server's Ghidra, the page told only the
        // answer — never the server's address or its token.
        const module = digestOf(given.module);
        return whileWaiting(caller, given.call, async (signal) => {
          const live = await ghidra.ownerHasUnpublishedWrites(module, signal);
          return live === undefined ? null : live;
        });
      }
      case "reviewAgents":
        return whileWaiting(caller, given.call, reviewAgentsShown);
      case "catalog": {
        const { ask, id } = given;
        if (ask !== "overview" && ask !== "unknown" && ask !== "firmware" && ask !== "module") {
          throw new RequestRefused("Not a question about the catalogue.");
        }
        if (ask === "firmware" && (typeof id !== "string" || id.length > LONGEST_CATALOG_ID)) {
          throw new RequestRefused("Not a firmware of the catalogue.");
        }
        if (ask === "module") {
          const module = digestOf(id);
          return whileWaiting(caller, given.call, (signal) =>
            readCatalogue(async (client) => [...(await client.firmwareIDs(module))], signal)
          );
        }
        return whileWaiting(caller, given.call, (signal) =>
          readCatalogue<CatalogOverview | readonly CatalogModule[]>((client) => {
            if (ask === "overview") return client.overview();
            return ask === "unknown" ? client.unknownModules() : client.modules(id as string);
          }, signal)
        );
      }
      case "catalogModule": {
        const module = digestOf(given.module);
        return whileWaiting(caller, given.call, async (signal) => {
          // A module of a list still being copied is not in the mirror yet.
          await location.listCopied(signal);
          return catalogModuleState(await store(), module, location.remote, signal);
        });
      }
      case "catalogDescription": {
        const module = digestOf(given.module);
        return whileWaiting(caller, given.call, async () =>
          catalogModuleDescription(await store(), module)
        );
      }
      case "descriptionTexts": {
        const module = digestOf(given.module);
        const description = digestOf(given.description);
        const mirror = await store();
        if (mirror === undefined) throw noCopy();
        return mirror.descriptionTexts(module, description, given.asking === true);
      }
      case "openCatalogModule": {
        const module = digestOf(given.module);
        return whileWaiting(caller, given.call, async (signal): Promise<CatalogModuleRead> => {
          await location.listCopied(signal);
          const read = await openCatalogModule(await store(), module);
          if (read.ok) {
            const manifest = encodeUtf8(swiftJSONString(AnalysisManifest.encode(read.manifest)));
            return { ok: true, manifest, artifact: read.artifact, bytes: read.bytes };
          }
          if (read.failure !== "unreadable") return { ok: false, failure: { kind: read.failure } };
          const message = codeAnalysisPublicError(read.error);
          if (message !== errorText(read.error)) {
            log(`a module's code could not be read: ${errorText(read.error)}`);
          }
          return { ok: false, failure: { kind: "unreadable", message } };
        });
      }
      case "restoreCatalogPanel": {
        const module = digestOf(given.module);
        const mirror = await store();
        if (mirror === undefined) return { atHand: false } satisfies CatalogPanelAnswer;
        return keptPanel(mirror, module, given.manifest);
      }
      case "cancel": {
        if (typeof given.call !== "string") throw new RequestRefused("Not a call.");
        if (caller !== undefined) waiting.get(waitingKey(caller, given.call))?.cancel();
        return undefined;
      }
      default:
        throw new RequestRefused("Not a request.");
    }
  };

  // What a page is answered names no path: a failure is told in the words a page may see, and
  // its whole text goes to the log.
  const request = async (given: unknown, caller?: string): Promise<unknown> => {
    try {
      return await answer(given, caller);
    } catch (error) {
      const told = codeAnalysisPublicError(error);
      if (told !== errorText(error)) log(`a page's question failed: ${errorText(error)}`);
      throw new RequestRefused(told);
    }
  };

  return {
    location,
    start: async () => {
      try {
        await location.apply();
      } finally {
        // Said again: with no token the state is what it was before the token was looked for.
        tokenRead = true;
        tell((listener) => listener.status?.(status()));
      }
    },
    offersAnalysisServer: () =>
      location.state.kind !== "local" ? true : tokenRead ? false : undefined,
    status,
    settings,
    request,
    callerGone(caller) {
      const prefix = waitingKey(caller, "");
      for (const [key, signal] of [...waiting]) {
        if (key.startsWith(prefix)) signal.cancel();
      }
    },
    ghidra,
    redact: (text) => location.redact(text),
    agentTools: (windows) =>
      windows === undefined
        ? GhidraTools.tools(ghidra)
        : AgentGhidraTools.tools(ghidra, GhidraNodeOpen.windows(windows)),
    agentContent: (mac) => {
      const cache = kitCache();
      return cache === undefined ? undefined : new ReviewKitContent(cache, mac);
    },
    agentAccess: () => location.agentAccess,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      ghidra.stopCalls("The call was stopped: the app is closing.");
      location.close();
    },
  };
}
