import { type AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import { AgentPage } from "@/core/agent/agentPage";
import {
  type AgentAnswer,
  AgentCancelled,
  type AgentTool,
  AgentToolError,
  agentTool,
  type CancelSignal,
  jsonAnswer,
  throwIfCancelled,
} from "@/core/agent/agentTool";
import { isObject, type Json } from "@/core/agent/json";
import { agentIndexWords } from "@/core/codeAnalysis/agentIndexWords";
import type { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import {
  CodeAddress,
  type CodeArtifact,
  CodeFunction,
  ReviewLevel,
} from "@/core/codeAnalysis/codeArtifact";
import { memoryReferences } from "@/core/codeAnalysis/codeArtifactMemoryReferences";
import { CodeIndexQuery } from "@/core/codeAnalysis/codeIndexQuery";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeModel } from "@/core/codeAnalysis/codeModel";
import type { CodeNode, CodeNodeKind, CodeNodeLevel } from "@/core/codeAnalysis/codeNodes";
import {
  type CodeUsage,
  type CodeUsageKind,
  CodeUsageNames,
  type CodeUsagePart,
  type CodeUsagePlace,
  CodeUsages,
} from "@/core/codeAnalysis/codeUsages";
import type { CPatternAlternative, CPatternFunction } from "@/core/codeAnalysis/cPatternSearch";
import { CodeAnalysisError } from "@/core/codeAnalysis/errors";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { translateICUPattern } from "@/core/codeAnalysis/icuPattern";
import { swiftJSONString } from "@/core/codeAnalysis/json";
import { LibraryEntryReview } from "@/core/codeAnalysis/libraryEntryReview";
import { LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import {
  type AnalysisManifest,
  type AnalysisReading,
  type ModuleOrigin,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { ModuleInterfaces } from "@/core/codeAnalysis/moduleInterfaces";
import { analysisProfileNamed } from "@/core/codeAnalysis/moduleRecords";
import {
  prefixCharacters,
  splitKeepingEmpty,
  trimWhitespaces,
  trimWhitespacesAndNewlines,
} from "@/core/codeAnalysis/swiftStrings";
import { withEnglish } from "@/core/localization/localization";
import { guidFromText, guidKey } from "@/firmware/uefi/efiGuid";
import { GuidsCatalogue } from "@/firmware/uefi/guidsCatalogue";
import type { AgentDesk, AgentPlace } from "@/state/agent/agentDesk";
import { searchInWorker } from "@/state/agent/codePatternWorker";
import { guidTool, libraryTool, registerTool } from "@/state/agent/codeRegistries";
import { showsCode } from "@/state/codeScreen";
import { readyFirmware } from "@/state/firmwareReady";
import {
  askUefiAgent,
  firmwareFor,
  firmwareNodeAt,
  reachFirmwarePaths,
  readSpaceBytes,
} from "@/state/firmwareStore";
import { paneState } from "@/state/workspaceStore";
import { type CodeAnalyses, codeAnalyses, observeCodeAnalyses } from "@/tools/codeAnalysisSource";
import type { CodeModuleNode } from "@/tools/uefi/agent/uefiAgentCode";
import { namedDependencies } from "@/tools/uefi/agent/uefiAgentQueries";
import { parseNodeId } from "@/tools/uefi/agent/uefiAgentTree";
import {
  failureText,
  prepareCodeOpening,
  type UEFICodeOpening,
  UEFICodeOpeningError,
} from "@/tools/uefi/uefiCodeOpening";
import { topSwapCopyOf, wireNodeName } from "@/tools/uefi/uefiWireName";
import { nameAfterParent } from "@/tools/uefi/useContentSearch";

/**
 * What the tools say: the app's name its panels and `open_code`, the server's name none.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Wording
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Wording.init
 */
export interface CodeReadingsWording {
  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Wording.query */
  readonly query: string;
  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Wording.modules */
  readonly modules: string;
  /**
   * The `document` argument of `code_query`.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Wording.queryDocument
   */
  readonly queryDocument: string;
  /**
   * The `document` argument of `code_modules`.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Wording.modulesDocument
   */
  readonly modulesDocument: string;
  /**
   * The refusal of a document given without a `node`, by its name.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Wording.missingNode
   */
  readonly missingNode: (named: string) => string;
}

/**
 * The analysis a call is about, and where it was found.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Source
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Source.init
 * @upstream-differs no `disk`: the web's documents carry no such mark
 */
export interface CodeReadingsSource {
  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Source.manifest */
  readonly manifest: AnalysisManifest;
  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Source.artifact */
  readonly artifact: CodeArtifact;
  /**
   * The module's bytes, for module offsets; nothing when read by SHA alone.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Source.bytes
   */
  readonly bytes: Uint8Array | undefined;
  /**
   * The document the agent named; nothing for `module`.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Source.document
   */
  readonly document: string | undefined;
  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.Source.node */
  readonly node: string | undefined;
}

/**
 * The code indexes an agent read lately, by their record: at most `capacity`, the least lately
 * asked going first. The same revision's index is made again when the library registry changes
 * or the module's bytes arrive, and its record then differs: a question asks the store for the
 * record each time, and a kept index serves only the record it was read for.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeIndexCache
 */
export class CodeIndexCache {
  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeIndexCache.capacity */
  static readonly capacity = 4;
  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeIndexCache.kept */
  private kept: { record: CodeIndexRecord; text: string; query: CodeIndexQuery }[] = [];

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeIndexCache.query */
  query(record: CodeIndexRecord): CodeIndexQuery | undefined {
    const text = recordText(record);
    const at = this.kept.findIndex((entry) => entry.text === text);
    if (at < 0) return undefined;
    const [entry] = this.kept.splice(at, 1);
    if (entry === undefined) return undefined;
    this.kept.push(entry);
    return entry.query;
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeIndexCache.keep */
  keep(query: CodeIndexQuery, record: CodeIndexRecord): void {
    this.kept = this.kept.filter((entry) => !entry.record.artifact.equals(record.artifact));
    this.kept.push({ record, text: recordText(record), query });
    if (this.kept.length > CodeIndexCache.capacity) {
      this.kept.splice(0, this.kept.length - CodeIndexCache.capacity);
    }
  }
}

/** A record as text, which two records equal in every field write alike. */
const recordText = (record: CodeIndexRecord): string =>
  swiftJSONString(CodeIndexRecord.encode(record));

/** The kinds of a usage, in their order. */
const USAGE_KINDS: readonly CodeUsageKind[] = ["definition", "call", "write", "read", "use"];

/**
 * What `code_query` says of an index that could not be read: the store's side's words where it
 * said them (`agentIndexWords`), else the same words made here — for a store read here (a
 * test's), and for what the page could not decode, whose reason is the decoder's English.
 */
function indexProblem(error: unknown, module: SHA256Digest, record: boolean): string {
  if (error instanceof CodeAnalysisError) {
    return agentIndexWords(
      module,
      record && error.reason.kind === "objectMissing",
      () => error.message
    );
  }
  const text = error instanceof Error ? error.message : String(error);
  const worded =
    text.startsWith(agentIndexWords(module, true, () => "")) ||
    text.startsWith(agentIndexWords(module, false, () => ""));
  return worded ? text : agentIndexWords(module, false, () => text);
}

/** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.nodeItem */
function nodeItem(node: CodeNode): Json {
  const item: { [key: string]: Json } = {
    kind: CodeReadings.nodeKindName(node.kind),
    name: node.name,
    level: CodeReadings.levelName(node.level),
    gaps: node.gaps.map((gap) => gap),
  };
  if (node.address !== undefined) item.address = node.address.description;
  if (node.grouping !== undefined) item.grouping = node.grouping;
  // Whose a type is (TOOL_CONTRACTS §16.1 L4): a library's, listed under it — `written` when
  // this module wrote it and its level counts for this review; one the archive holds with no
  // library named; or an own type withdrawn as the library's type it is.
  if (node.library !== undefined) {
    item.library = node.library;
    if (node.level !== "library") item.written = true;
  }
  if (node.unnamedLibrary === true) item.library_unnamed = true;
  if (node.libraryType !== undefined) item.library_type = node.libraryType;
  return item;
}

/** A page of a list, the answer's key for it and the whole list's length. */
interface Listed {
  readonly key: string;
  readonly page: AgentPage;
  readonly total: number;
  readonly items: readonly Json[];
}

/**
 * A module's stored code analysis, as an agent's questions (`Design/CODE_ANALYSIS_CLIENT.md`,
 * stage 10): `code_query` reads one, and `code_modules` says which modules of a dump have one.
 *
 * The analysis is read from the store, keyed by the module's bytes — no panel need be open. The
 * same typed artifact the Code panel reads: no second parse, and no Ghidra on the agent's side.
 * What each host adds is its own: the app's Code panel as a document of its own (`screen`), and
 * the words of the tools, which name the app's panels.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.init
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.store
 * @upstream-differs the store is the one the app reads (`codeAnalyses`), which the desktop shell's
 * client mirrors, where upstream's is a folder it is given
 */
export class CodeReadings {
  private readonly desk: AgentDesk;
  private readonly wording: CodeReadingsWording;
  /** The GUID catalogue, for the names in a module's dependency expression. */
  private readonly catalogue: () => Promise<GuidsCatalogue>;
  /**
   * A document that is itself a module's code — the app's Code panel — read as it is; nothing
   * for a document that is a dump.
   */
  private readonly screen: (place: AgentPlace) => Promise<CodeReadingsSource | undefined>;
  /**
   * Whether the module has an owner open, and whether that program holds writes the store has
   * not got — what `code_query` answers as `live` and `unpublished_writes`: undefined when no
   * owner has it open, which answers `live: false`. No function, or one that throws, leaves both
   * out; a host with no Ghidra of its own has nothing to ask.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.liveState
   * @upstream-differs it takes the call's signal, which ends the question to the server
   */
  liveState:
    | ((module: SHA256Digest, signal: CancelSignal) => Promise<boolean | undefined>)
    | undefined;

  constructor(
    desk: AgentDesk,
    wording: CodeReadingsWording,
    catalogue: () => Promise<GuidsCatalogue>,
    screen: (place: AgentPlace) => Promise<CodeReadingsSource | undefined> = codePanelSource
  ) {
    this.desk = desk;
    this.wording = wording;
    this.catalogue = catalogue;
    this.screen = screen;
  }

  /**
   * `code_query`, `code_modules`, `library_registry`, `guid_registry`, then `register_registry`.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.tools
   */
  tools(): AgentTool[] {
    return [
      this.queryTool(),
      this.modulesTool(),
      this.libraryTool(),
      this.guidTool(),
      this.registerTool(),
    ];
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.libraryTool */
  libraryTool(): AgentTool {
    return libraryTool();
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Guids.swift#CodeReadings.guidTool */
  guidTool(): AgentTool {
    return guidTool();
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Registers.swift#CodeReadings.registerTool */
  registerTool(): AgentTool {
    return registerTool();
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.lists */
  static readonly lists = [
    "functions",
    "instructions",
    "c",
    "uses",
    "strings",
    "symbols",
    "references",
    "post_codes",
    "usages",
    "definition",
    "nodes",
  ] as const;

  /**
   * The lists read from the code index rather than the artifact.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.indexLists
   */
  static readonly indexLists: readonly string[] = ["usages", "definition", "nodes"];

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.whereProperties */
  static readonly whereProperties: { readonly [key: string]: Json } = {
    node: AgentSchema.string(
      'The module\'s PE32/TE image node in the dump, e.g. "0.6.4.0.0.205.2" — from `code_modules`.'
    ),
    module: AgentSchema.string(
      "Or the module by its bytes' SHA-256, read from the store without a dump."
    ),
    recipe: AgentSchema.string(
      "With `module` only: which analysis, when there are several. Default: the newest."
    ),
  };

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.queryTool */
  queryTool(): AgentTool {
    return agentTool({
      name: "code_query",
      title: "Read a module's code analysis",
      description: this.wording.query,
      inputSchema: AgentSchema.object({
        ...CodeReadings.whereProperties,
        document: AgentSchema.string(this.wording.queryDocument),
        what: AgentSchema.choice(CodeReadings.lists, 'The list to read. Default "functions".'),
        function: AgentSchema.string(
          'A function name or Ghidra entry address, for "instructions", "c" and "references".'
        ),
        address: AgentSchema.string(
          'A Ghidra address, for "uses". In an x86 module a use of 0x200 to 0x215 ' +
            "can be the processor's flags, not memory: read the instruction."
        ),
        name: AgentSchema.string(
          'For "usages" and "definition": what to look for — a function, a global, a type, a constant, ' +
            "`Type.field` or `Function:local` (a function's or a global's address too). For \"nodes\": a node's " +
            "name, for its C; without it, the list of nodes."
        ),
        level: AgentSchema.choice(
          ReviewLevel.allCases,
          'With `what: "functions"`: only functions at this review level.'
        ),
        search: AgentSchema.string(
          'A word to narrow functions, strings or symbols by; with `what: "c"` and no `function`, text to find in every function\'s stored C, any case, as written; with `what: "post_codes"`, the code\'s value in hex, such as "0xB2".'
        ),
        pattern: AgentSchema.string(
          'With `what: "c"` and no `function`: a regular expression to find in every function\'s stored C, any case, ' +
            "in place of `search` — `undefined|LAB_|[ui]Var\\d|param_|local_` finds all that is left to name in one call."
        ),
        summary: AgentSchema.boolean(
          "With `pattern`: per function, how many lines each alternative of the pattern matches, with the first such " +
            "line, in place of every line."
        ),
        limit: AgentSchema.limit(200, 500),
        after: AgentSchema.string(
          "The `next` of the page before; a list too long for one answer says one."
        ),
      }),
      run: (call) => this.answer(call.arguments, call.signal),
    });
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modulesTool */
  modulesTool(): AgentTool {
    return agentTool({
      name: "code_modules",
      title: "List a dump's analyzed modules",
      description: this.wording.modules,
      inputSchema: AgentSchema.object({
        document: AgentSchema.string(this.wording.modulesDocument),
        limit: AgentSchema.limit(CodeReadings.modulesPage, CodeReadings.modulesPageMaximum),
        after: AgentSchema.after,
      }),
      run: (call) => this.modules(call.arguments),
    });
  }

  // MARK: - Which analysis

  /**
   * A document that is a module's code; else an image node of a dump; else a module SHA read
   * from the store alone.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.source
   * @upstream-differs the artifact is read as a Code panel reads it — a cut artifact's skeleton —
   * and each question asks for the code it needs (`withCode`), where upstream reads the whole
   * artifact: the store is the shell's, the page asks it through the app's reader, and a module's
   * whole code read and decoded at once held the page's one thread for seconds
   */
  async source(args: AgentArguments): Promise<CodeReadingsSource> {
    const text = args.optionalString("module");
    const analyses = codeAnalyses();
    if (text !== undefined) {
      // One way to name the module: with `module` a `node` or a `document` would be read past
      // without a word.
      if (args.has("node") || args.has("document")) {
        throw new AgentToolError(
          "Give `module`, or `document` and `node`, not both: they name the module two ways."
        );
      }
      const digest = SHA256Digest.fromHex(trimWhitespacesAndNewlines(text));
      if (digest === undefined) {
        throw new AgentToolError("`module` is a SHA-256 of the module's bytes: 64 hex digits.");
      }
      const recipe = args.optionalString("recipe");
      const index = await storeIndex();
      const manifests = index.manifestsFor(digest);
      const manifest =
        (recipe === undefined ? undefined : manifests.find((one) => one.recipe.id === recipe)) ??
        index.newest(digest);
      let artifact: CodeArtifact | undefined;
      if (manifest !== undefined) {
        try {
          artifact = await analyses.artifact(manifest);
        } catch {
          artifact = undefined;
        }
      }
      if (manifest === undefined || artifact === undefined) {
        throw new AgentToolError(
          `The store has no readable analysis of module ${digest.hex}` +
            (recipe === undefined ? "" : ` with recipe ${recipe}`) +
            "."
        );
      }
      return { manifest, artifact, bytes: undefined, document: undefined, node: undefined };
    }
    if (args.has("recipe")) {
      throw new AgentToolError(
        "`recipe` picks an analysis of a `module`; a node or a Code panel reads the one it shows."
      );
    }
    const place = this.desk.placeNamed(args.optionalString("document"));
    const code = await this.screen(place);
    if (code !== undefined) return code;
    const node = args.optionalString("node");
    if (node === undefined) throw new AgentToolError(this.wording.missingNode(place.named));
    const opening = await this.opening(node, place);
    return {
      manifest: opening.manifest,
      artifact: opening.artifact,
      bytes: opening.bytes,
      document: place.id,
      node,
    };
  }

  /** How many functions one read of their code asks for: what one decoding holds the page for. */
  static readonly functionsPerRead = 32;

  /** How long the code held is kept with no question asked of it. */
  static readonly heldIdleMilliseconds = 5 * 60_000;
  /** How often whether the code held is still wanted is looked at. */
  static readonly heldSweepMilliseconds = 60_000;

  /**
   * The code of the functions the analysis read last has been asked for, by entry: a list read
   * page by page, or question after question of one module, reads each once. Kept for the
   * analyses and the registry it was read through, and let go when another module's is read, when
   * either changes, when every document it was asked through has closed, and after
   * `heldIdleMilliseconds` with no question (`sweepHeld`): a module's whole code is much of the
   * page's memory.
   */
  private held:
    | {
        readonly analyses: CodeAnalyses;
        readonly registry: number | undefined;
        readonly digest: string;
        readonly byEntry: Map<bigint, CodeFunction>;
        /** The artifact with every function's code, once a question needed it. */
        every?: CodeArtifact;
        /** The model over `every`, with the module's bytes or without. */
        models: Map<boolean, CodeModel>;
        /** The documents it was asked through; none for a module named by its SHA-256. */
        readonly documents: Set<string>;
        /** When a question last read it. */
        asked: number;
      }
    | undefined;
  /** What stops the looking at whether `held` is wanted: the timer and the analyses' observer. */
  private heldWatch: (() => void) | undefined;

  /** Lets the code held go, and stops looking after it. */
  private releaseHeld(): void {
    this.held = undefined;
    this.heldWatch?.();
    this.heldWatch = undefined;
  }

  /**
   * Lets the code held go if it is no longer wanted at `now`: no question for
   * `heldIdleMilliseconds`, every document it was asked through closed, or other analyses.
   */
  sweepHeld(now: number = Date.now()): void {
    const held = this.held;
    if (held === undefined) return;
    const open = new Set(this.desk.places().map((place) => place.id));
    if (
      now - held.asked >= CodeReadings.heldIdleMilliseconds ||
      (held.documents.size > 0 && ![...held.documents].some((one) => open.has(one))) ||
      held.analyses !== codeAnalyses()
    ) {
      this.releaseHeld();
    }
  }

  /** The code held for `source`'s artifact, made anew when it is another's or outlived. */
  private holderFor(source: CodeReadingsSource): NonNullable<CodeReadings["held"]> {
    const analyses = codeAnalyses();
    const registry = analyses.registryChanges?.();
    const digest = source.manifest.artifact.sha256.hex;
    const held = this.held;
    if (
      held === undefined ||
      held.analyses !== analyses ||
      held.registry !== registry ||
      held.digest !== digest
    ) {
      this.releaseHeld();
      const made = {
        analyses,
        registry,
        digest,
        byEntry: new Map<bigint, CodeFunction>(),
        models: new Map<boolean, CodeModel>(),
        documents: new Set<string>(),
        asked: Date.now(),
      };
      this.held = made;
      const timer = setInterval(() => this.sweepHeld(), CodeReadings.heldSweepMilliseconds);
      const stop = observeCodeAnalyses(() => this.sweepHeld());
      this.heldWatch = () => {
        clearInterval(timer);
        stop();
      };
    }
    const holder = this.held as NonNullable<CodeReadings["held"]>;
    holder.asked = Date.now();
    if (source.document !== undefined) holder.documents.add(source.document);
    return holder;
  }

  /**
   * The model a question reads `source` through: built again only for an artifact with other
   * code in it, since a module's whole code takes the page a while to lay out.
   */
  model(source: CodeReadingsSource): CodeModel {
    const held = this.held;
    if (held === undefined || held.every !== source.artifact) {
      return CodeModel.withModuleBytes(source.artifact, source.bytes);
    }
    held.asked = Date.now();
    const withBytes = source.bytes !== undefined;
    const kept = held.models.get(withBytes);
    if (kept !== undefined) return kept;
    const made = CodeModel.withModuleBytes(source.artifact, source.bytes);
    held.models.set(withBytes, made);
    return made;
  }

  /**
   * A source with the code of the functions `wanted` — their entries, or every one — filled in:
   * what a panel shows may be an artifact's index, and an agent's question can be about any
   * function. Asked a few functions at a time, so that no one decoding holds the page long.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.whole
   * @upstream-differs only the functions a question needs, read in batches and kept for the
   * module read last, where upstream reads the whole artifact again: here the page's one thread
   * decodes them. A cancelled call, or one whose document closed, stops between batches; what
   * was read stays held
   */
  async withCode(
    source: CodeReadingsSource,
    wanted: "every" | readonly CodeAddress[],
    signal: CancelSignal = { aborted: false }
  ): Promise<CodeReadingsSource> {
    const entries = wanted === "every" ? undefined : new Set(wanted.map((one) => one.value));
    const wants = (fn: CodeFunction) =>
      CodeFunction.codeIsPending(fn) && (entries === undefined || entries.has(fn.entry.value));
    if (!source.artifact.functions.some(wants)) return source;
    const analyses = codeAnalyses();
    const digest = source.manifest.artifact.sha256;
    // Held apart from `this.held`: another module's question may replace it meanwhile.
    const holder = this.holderFor(source);
    if (wanted === "every" && holder.every !== undefined) {
      return { ...source, artifact: holder.every };
    }
    const held = holder.byEntry;
    const lacking = [
      ...new Set(
        source.artifact.functions
          .filter((fn) => wants(fn) && !held.has(fn.entry.value))
          .map((fn) => fn.entry.value)
      ),
    ];
    const cannot = () =>
      new AgentToolError(
        `The store cannot give the code of module ${source.manifest.module.sha256.hex}.`
      );
    const document = source.document;
    for (let at = 0; at < lacking.length; at += CodeReadings.functionsPerRead) {
      throwIfCancelled(signal);
      if (document !== undefined && !this.desk.places().some((one) => one.id === document)) {
        throw new AgentToolError("The document was closed before its module's code was read.");
      }
      let read: CodeFunction[];
      try {
        read = await analyses.functions(
          new Set(lacking.slice(at, at + CodeReadings.functionsPerRead)),
          digest
        );
      } catch {
        throw cannot();
      }
      for (const fn of read) if (!held.has(fn.entry.value)) held.set(fn.entry.value, fn);
    }
    const functions = source.artifact.functions.map((fn) =>
      wants(fn) ? (held.get(fn.entry.value) ?? fn) : fn
    );
    if (functions.some(wants)) throw cannot();
    const artifact = { ...source.artifact, functions };
    if (wanted === "every") holder.every = artifact;
    return { ...source, artifact };
  }

  /**
   * Node `text` of `place`'s tree, read and matched with the store.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.opening
   * @upstream-differs the tree is the pane's in the firmware worker: the node's branch is read
   * into the page's copy, and the bytes through the worker (`prepareCodeOpening`)
   */
  async opening(text: string, place: AgentPlace): Promise<UEFICodeOpening> {
    const id = parseNodeId(text);
    const pane = place.onScreenOrBackground();
    await readyFirmware(pane);
    await reachFirmwarePaths(pane, [id]);
    const roots = firmwareFor(pane)?.roots;
    const node = roots === undefined || id.length === 0 ? undefined : firmwareNodeAt(roots, id);
    if (roots === undefined || node === undefined) {
      throw new AgentToolError(`${place.named} has no node ${text}.`);
    }
    const analyses = codeAnalyses();
    try {
      return await prepareCodeOpening({
        node,
        roots,
        read: (space, range) => readSpaceBytes(pane, space, range),
        index: await storeIndex(),
        artifact: analyses.artifact,
      });
    } catch (error) {
      if (!(error instanceof UEFICodeOpeningError)) throw error;
      if (error.failure === "noAnalysis") {
        throw new AgentToolError(
          `Node ${text} of ${place.named} is neither a PE32/TE image nor an EC firmware image ` +
            "with a stored code analysis. `code_modules` lists the ones that are; the ghidra-uefi skill makes one."
        );
      }
      throw new AgentToolError(failureText(error.failure).textIn("en"));
    }
  }

  // MARK: - code_query

  /**
   * A pattern's top-level alternatives: `undefined|LAB_|(a|b)` is `undefined`, `LAB_` and
   * `(a|b)`, each counted apart in a summary.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.alternatives
   */
  static alternatives(pattern: string): string[] {
    const parts: string[] = [];
    let current = "";
    let depth = 0;
    let escaped = false;
    let inClass = false;
    for (const character of pattern) {
      if (escaped) {
        current += character;
        escaped = false;
        continue;
      }
      if (character === "\\") {
        escaped = true;
        current += character;
      } else if (character === "[") {
        inClass = true;
        current += character;
      } else if (character === "]") {
        inClass = false;
        current += character;
      } else if (character === "(" && !inClass) {
        depth += 1;
        current += character;
      } else if (character === ")" && !inClass) {
        depth -= 1;
        current += character;
      } else if (character === "|" && depth === 0 && !inClass) {
        parts.push(current);
        current = "";
      } else {
        current += character;
      }
    }
    parts.push(current);
    const kept = parts.filter((part) => part.length > 0);
    return kept.length === 0 ? [pattern] : kept;
  }

  // MARK: - code_query's questions of the code index (CodeReadings+Index)

  /**
   * The code indexes read lately, by artifact: an agent asks one module many questions in a row.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.indexes
   */
  private readonly indexes = new CodeIndexCache();

  /**
   * The words for a usage's kind, as the Code tab's usages list groups them.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.kindName
   */
  static kindName(kind: CodeUsageKind): string {
    switch (kind) {
      case "definition":
        return "defined";
      case "call":
        return "called_by";
      case "write":
        return "written_by";
      case "read":
        return "read_by";
      case "use":
        return "used_by";
    }
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.nodeKindName */
  static nodeKindName(kind: CodeNodeKind): string {
    return kind;
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.levelName */
  static levelName(level: CodeNodeLevel): string {
    return level;
  }

  /**
   * The analysis a call names, without its code.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.indexManifest
   */
  private async indexManifest(
    args: AgentArguments
  ): Promise<{ manifest: AnalysisManifest; place: { [key: string]: Json } }> {
    const text = args.optionalString("module");
    if (text !== undefined) {
      if (args.has("node") || args.has("document")) {
        throw new AgentToolError(
          "Give `module`, or `document` and `node`, not both: they name the module two ways."
        );
      }
      const digest = SHA256Digest.fromHex(trimWhitespacesAndNewlines(text));
      if (digest === undefined) {
        throw new AgentToolError("`module` is a SHA-256 of the module's bytes: 64 hex digits.");
      }
      const recipe = args.optionalString("recipe");
      const index = await storeIndex();
      const manifest =
        recipe === undefined
          ? index.newest(digest)
          : index.manifestsFor(digest).find((one) => one.recipe.id === recipe);
      if (manifest === undefined) {
        throw new AgentToolError(
          `The store has no analysis of module ${digest.hex}` +
            (recipe === undefined ? "" : ` with recipe ${recipe}`) +
            "."
        );
      }
      return { manifest, place: {} };
    }
    if (args.has("recipe")) {
      throw new AgentToolError(
        "`recipe` picks an analysis of a `module`; a node or a Code panel reads the one it shows."
      );
    }
    // The manifest only: what `source` would add — the whole code — the index does not read.
    const place = this.documentNamed(args);
    const code = await this.codePanel(place);
    if (code !== undefined) return { manifest: code.manifest, place: {} };
    const node = args.optionalString("node");
    if (node === undefined) throw new AgentToolError(this.missingNode(place));
    const opening = await this.opening(node, place);
    return { manifest: opening.manifest, place: { document: place.id, node } };
  }

  /**
   * The document a call names, for the index's questions, which need the manifest only.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.documentNamed
   */
  documentNamed(args: AgentArguments): AgentPlace {
    return this.desk.placeNamed(args.optionalString("document"));
  }

  /**
   * The document's Code panel's source when it is one.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.codePanel
   */
  codePanel(place: AgentPlace): Promise<CodeReadingsSource | undefined> {
    return this.screen(place);
  }

  /**
   * The refusal of a document given without a node.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.missingNode
   */
  missingNode(place: AgentPlace): string {
    return this.wording.missingNode(place.named);
  }

  /**
   * The index of an analysis: its record asked of the store each time — a mirror asks its
   * server — and what the record names read, or kept from the last question about the same
   * record.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.indexQuery
   * @upstream-differs the store is the shell's: what the record names is asked of it a few parts
   * at a time, a cancelled call stopping between them, and a failure is told in the words the
   * store's side gives (`agentIndexWords`), which alone knows a missing record from another failure
   */
  private async indexQuery(
    manifest: AnalysisManifest,
    signal: CancelSignal
  ): Promise<CodeIndexQuery> {
    const artifact = manifest.artifact.sha256;
    const module = manifest.module.sha256;
    const analyses = codeAnalyses();
    const source = analyses.codeIndex;
    let record: CodeIndexRecord;
    try {
      record = await source.record(artifact, module, module);
    } catch (error) {
      throw new AgentToolError(indexProblem(error, module, true));
    }
    const kept = this.indexes.query(record);
    if (kept !== undefined) return kept;
    let query: CodeIndexQuery;
    try {
      const nodes = await source.nodes(record, module);
      const names = [...new Map(record.functions.map((fn) => [fn.usages.hex, fn.usages])).values()];
      const parts = new Map<string, CodeUsagePart>();
      for (let at = 0; at < names.length; at += CodeReadings.indexPartsPerRead) {
        throwIfCancelled(signal);
        const batch = names.slice(at, at + CodeReadings.indexPartsPerRead);
        for (const [name, part] of await source.parts(batch, module)) parts.set(name, part);
      }
      const usages = new CodeUsages();
      usages.addNodesPart(nodes.usages);
      for (const fn of record.functions) {
        const part = parts.get(fn.usages.hex);
        if (part !== undefined) usages.addPart(part, fn.entry);
      }
      // The names the index was made with: the functions as the registry names them.
      let shown: CodeArtifact;
      try {
        shown = await analyses.artifact(manifest, module);
      } catch (error) {
        // The reason alone: the store's side words it so for an agent.
        throw new AgentToolError(
          agentIndexWords(module, false, () =>
            error instanceof Error ? error.message : String(error)
          )
        );
      }
      query = new CodeIndexQuery(nodes.nodes, usages, CodeUsageNames.of(shown, nodes.nodes));
    } catch (error) {
      if (error instanceof AgentCancelled || error instanceof AgentToolError) throw error;
      throw new AgentToolError(indexProblem(error, module, false));
    }
    this.indexes.keep(query, record);
    return query;
  }

  /** How many functions' usages one read of the index asks for. */
  static readonly indexPartsPerRead = 64;

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Index.swift#CodeReadings.indexAnswer */
  async indexAnswer(
    args: AgentArguments,
    what: string,
    signal: CancelSignal = { aborted: false }
  ): Promise<AgentAnswer> {
    for (const unused of ["function", "address", "level", "search", "pattern", "summary"]) {
      if (args.has(unused)) {
        throw new AgentToolError(`\`${unused}\` is not a question of "${what}": give \`name\`.`);
      }
    }
    const name = args.optionalString("name");
    if (what !== "nodes" && name === undefined) {
      throw new AgentToolError(
        `Argument \`name\` is required for "${what}": a function, a global, a type, ` +
          "a constant, `Type.field` or `Function:local`."
      );
    }
    const { manifest, place } = await this.indexManifest(args);
    const query = await this.indexQuery(manifest, signal);
    const limit = args.limit(200, 500);
    const body: { [key: string]: Json } = { ...place };
    body.what = what;
    body.module = manifest.module.name;
    body.sha256 = manifest.module.sha256.hex;
    body.recipe = manifest.recipe.id;

    // A function's name by its entry, looked up once for the answer: as `functionName` names it,
    // the first name the registry's names give the entry, else its address.
    let names: Map<bigint, string> | undefined;
    const functionName = (entry: CodeAddress): string => {
      if (names === undefined) {
        names = new Map();
        for (const [named, address] of query.names.functions) {
          if (!names.has(address.value)) names.set(address.value, named);
        }
      }
      return names.get(entry.value) ?? entry.description;
    };
    const placeItem = (at: CodeUsagePlace): { [key: string]: Json } => {
      switch (at.kind) {
        case "function":
          return {
            function: { entry: at.entry.description, name: functionName(at.entry) },
          };
        case "node": {
          const node = query.nodes.nodes[at.index];
          return {
            node: {
              kind: node === undefined ? "unknown" : CodeReadings.nodeKindName(node.kind),
              name: node?.name ?? "",
            },
          };
        }
      }
    };
    const usageItem = (usage: CodeUsage): Json => {
      const item = placeItem(usage.place);
      item.kind = CodeReadings.kindName(usage.kind);
      item.line = usage.line + 1;
      item.text = trimWhitespaces(usage.lineText);
      return item;
    };
    // The page's items alone are built: a name's usages may be tens of thousands.
    const page = <Item>(
      key: string,
      list: readonly Item[],
      item: (one: Item) => Json
    ): AgentAnswer => {
      const paging = new AgentPage(
        args,
        AgentPage.fingerprint([manifest.artifact.sha256.hex, what, name]),
        "The analysis changed since that page, or the question did; ask again without `after`."
      );
      body.total = list.length;
      const slice = list.slice(paging.first, paging.first + limit).map(item);
      return jsonAnswer(paging.answer(body, key, slice, list.length, args.answerBound));
    };

    if (what === "nodes") {
      if (name !== undefined) {
        const index = query.node(name);
        const node = index === undefined ? undefined : query.nodes.nodes[index];
        if (node === undefined) {
          throw new AgentToolError(
            `No node "${name}" in this analysis; without \`name\`, "nodes" lists them.`
          );
        }
        body.node = nodeItem(node);
        body.c = node.c;
        return jsonAnswer(body);
      }
      return page("nodes", query.nodes.nodes, nodeItem);
    }

    const subject = name === undefined ? undefined : query.subject(name);
    if (subject === undefined) {
      throw new AgentToolError(
        `Nothing in this analysis is named "${name ?? ""}": give a function, a global, a type, ` +
          "a constant, `Type.field` or `Function:local` as the C writes it."
      );
    }
    body.name = query.name(subject);
    const usages = query.usages.usages(subject);
    if (what === "definition") {
      const defined = usages.filter((usage) => usage.kind === "definition");
      body.definitions = defined.map(usageItem);
      if (defined.length === 0) {
        body.note = "The module does not define it: it comes from outside, or is used only.";
      }
      return jsonAnswer(body);
    }
    const counted = new Map<CodeUsageKind, number>();
    for (const usage of usages) counted.set(usage.kind, (counted.get(usage.kind) ?? 0) + 1);
    const counts: { [key: string]: Json } = {};
    for (const kind of USAGE_KINDS) counts[CodeReadings.kindName(kind)] = counted.get(kind) ?? 0;
    body.counts = counts;
    return page("usages", usages, usageItem);
  }

  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.answer */
  async answer(
    args: AgentArguments,
    signal: CancelSignal = { aborted: false }
  ): Promise<AgentAnswer> {
    const what = args.choice("what", CodeReadings.lists, "functions");
    if (CodeReadings.indexLists.includes(what)) {
      return this.indexAnswer(args, what, signal);
    }
    if (args.has("name")) {
      throw new AgentToolError('`name` is for "usages", "definition" and "nodes".');
    }
    let source = await this.source(args);
    const search = args.optionalString("search")?.toLowerCase();
    if (args.has("pattern") && (what !== "c" || args.has("function"))) {
      throw new AgentToolError(
        '`pattern` searches every function\'s C: with `what: "c"` and no `function`.'
      );
    }
    if (args.has("summary") && !args.has("pattern")) {
      throw new AgentToolError("`summary` counts the matches of a `pattern`.");
    }
    const limit = args.limit(200, 500);
    // Laid out when a question reads through it: a module's whole code takes a while.
    let built: CodeModel | undefined;
    const model = (): CodeModel => {
      built ??= this.model(source);
      return built;
    };
    // The code a question needs, read in: the skeleton answers the rest.
    const withCode = async (wanted: "every" | readonly CodeAddress[]): Promise<void> => {
      const read = await this.withCode(source, wanted, signal);
      if (read === source) return;
      source = read;
      built = undefined;
    };

    const offsetText = (address: CodeAddress): Json => {
      const offset = model().moduleOffset(address);
      return offset === undefined ? null : `0x${offset.toString(16).toUpperCase()}`;
    };
    const reference = (address: CodeAddress): Json => {
      const members: { [key: string]: Json } = {
        entry: address.description,
        offset: offsetText(address),
      };
      const index = model().functionAt(address);
      const name = index === undefined ? undefined : model().functions[index]?.name;
      if (name !== undefined && name !== "") members.name = name;
      return members;
    };
    const namedFunction = async (): Promise<CodeFunction> => {
      const name = args.optionalString("function");
      if (name === undefined) {
        throw new AgentToolError("Argument `function` is required for this `what`.");
      }
      const index = model().functionNamed(name);
      const named = index === undefined ? undefined : model().functions[index];
      if (index !== undefined && named !== undefined) {
        await withCode([named.entry]);
        return source.artifact.functions[index] ?? named;
      }
      // An address inside a body means the function around it, as `ghidra_function` takes it.
      const address = CodeAddress.fromHex(trimWhitespacesAndNewlines(name));
      if (address !== undefined) {
        await withCode("every");
        const holder = source.artifact.functions.find((fn) =>
          fn.instructions.some((instruction) => instruction.address.equals(address))
        );
        if (holder !== undefined) return holder;
      }
      throw new AgentToolError(`No function "${name}" in this analysis.`);
    };

    // Every list goes by pages: one too long for an answer says `next` instead of being refused,
    // and a `limit` short of `total` too.
    const page = (
      key: string,
      items: readonly Json[],
      question: readonly (Json | undefined)[]
    ): Listed => {
      const paging = new AgentPage(
        args,
        AgentPage.fingerprint([source.manifest.artifact.sha256.hex, what, ...question]),
        "The analysis changed since that page, or the question did; ask again without `after`."
      );
      return {
        key,
        page: paging,
        total: items.length,
        items: items.slice(paging.first, paging.first + limit),
      };
    };
    // A page of a list whose items are built for the page alone: what they need is read for them.
    const pageOf = async <Item>(
      key: string,
      list: readonly Item[],
      question: readonly (Json | undefined)[],
      build: (shown: readonly Item[]) => Promise<Json[]>
    ): Promise<Listed> => {
      const paging = new AgentPage(
        args,
        AgentPage.fingerprint([source.manifest.artifact.sha256.hex, what, ...question]),
        "The analysis changed since that page, or the question did; ask again without `after`."
      );
      return {
        key,
        page: paging,
        total: list.length,
        items: await build(list.slice(paging.first, paging.first + limit)),
      };
    };
    let listed: Listed | undefined;
    const body: { [key: string]: Json } = {
      what,
      module: source.manifest.module.name,
      sha256: source.manifest.module.sha256.hex,
      recipe: source.manifest.recipe.id,
      origin: originItem(source.manifest.reading?.origin),
      interfaces: interfacesCount(source.manifest.reading?.interfaces),
      records: recordsItem(source.manifest.reading),
    };
    if (source.document !== undefined) body.document = source.document;
    if (source.node !== undefined) body.node = source.node;

    switch (what) {
      case "functions": {
        // A search reads every function's instructions; a page of the list, its own functions'
        // code, for their temporaries.
        if (search !== undefined && search !== "") await withCode("every");
        const matching = model()
          .functionsMatching(search ?? "")
          .map((index) => model().functions[index])
          .filter((fn): fn is CodeFunction => fn !== undefined);
        let functions = matching;
        const levelText = args.optionalString("level");
        if (levelText !== undefined) {
          if (!(ReviewLevel.allCases as readonly string[]).includes(levelText)) {
            throw new AgentToolError(`\`level\` is one of ${ReviewLevel.allCases.join(", ")}.`);
          }
          functions = matching.filter((fn) => fn.reviewLevel === levelText);
        }
        body.total = functions.length;
        // Over every match, not the page: the list itself can be too long to read.
        const levels: { [key: string]: number } = {};
        for (const level of ReviewLevel.allCases) levels[level] = 0;
        let unrecorded = 0;
        for (const fn of matching) {
          if (fn.reviewLevel !== undefined)
            levels[fn.reviewLevel] = (levels[fn.reviewLevel] ?? 0) + 1;
          else unrecorded += 1;
        }
        if (unrecorded > 0) levels.unrecorded = unrecorded;
        body.review_levels = levels;
        listed = await pageOf("functions", functions, [search, levelText], async (shown) => {
          await withCode(shown.map((fn) => fn.entry));
          const byEntry = new Map<bigint, CodeFunction>();
          for (const fn of source.artifact.functions) {
            if (!byEntry.has(fn.entry.value)) byEntry.set(fn.entry.value, fn);
          }
          return shown.map((fn) => functionItem(byEntry.get(fn.entry.value) ?? fn, offsetText));
        });
        break;
      }

      case "instructions": {
        const fn = await namedFunction();
        body.function = fn.name;
        body.entry = fn.entry.description;
        // `search`, as the other lists take it: the text of the instruction, any case.
        let held = fn.instructions;
        if (search !== undefined && search !== "") {
          held = held.filter((instruction) => instruction.text.toLowerCase().includes(search));
          body.search = search;
          body.instructions_in_function = fn.instructions.length;
        }
        const items: Json[] = held.map((instruction) => ({
          address: instruction.address.description,
          offset: offsetText(instruction.address),
          bytes: Array.from(instruction.bytes, (byte) =>
            byte.toString(16).toUpperCase().padStart(2, "0")
          ).join(" "),
          mnemonic: instruction.mnemonic ?? null,
          text: instruction.text,
          references: memoryReferences(model().artifact, instruction).map((one) => ({
            to: one.to.description,
            type: one.type,
          })),
        }));
        listed = page("instructions", items, [fn.entry.description, search]);
        break;
      }

      case "c": {
        // Across the module: the lines matching a pattern, or per function how many each
        // alternative matches.
        const pattern = args.optionalString("pattern");
        if (pattern !== undefined && args.optionalString("function") === undefined) {
          if (search !== undefined)
            throw new AgentToolError("Give `pattern` or `search`, not both.");
          const alternatives: CPatternAlternative[] = [];
          for (const name of CodeReadings.alternatives(pattern)) {
            const read = translateICUPattern(name);
            if (read.kind === "invalid") {
              throw new AgentToolError(`\`pattern\` is not a regular expression: ${pattern}`);
            }
            if (read.kind === "unsupported") {
              throw new AgentToolError(
                `\`pattern\` uses ${read.what}, which is not supported here: ${pattern}`
              );
            }
            alternatives.push({ name, source: read.source });
          }
          const summary = args.bool("summary", false);
          await withCode("every");
          const functions: CPatternFunction[] = [];
          for (const fn of source.artifact.functions) {
            if (fn.c !== undefined) {
              functions.push({ name: fn.name, entry: fn.entry.description, c: fn.c });
            }
          }
          const document = source.document;
          const { matches, holding } = await searchInWorker(
            { alternatives, functions, summary },
            pattern,
            {
              signal,
              wanted: () =>
                document === undefined || this.desk.places().some((one) => one.id === document),
            }
          );
          body.pattern = pattern;
          body.functions_matched = holding;
          listed = page(summary ? "functions" : "matches", matches, [
            pattern,
            summary ? "summary" : "lines",
          ]);
          break;
        }
        if (
          search !== undefined &&
          search !== "" &&
          args.optionalString("function") === undefined
        ) {
          await withCode("every");
          const matches: Json[] = [];
          let holding = 0;
          for (const fn of source.artifact.functions) {
            if (fn.c === undefined) continue;
            let held = false;
            splitKeepingEmpty(fn.c, "\n").forEach((line, number) => {
              if (!line.toLowerCase().includes(search)) return;
              held = true;
              matches.push({
                function: fn.name,
                entry: fn.entry.description,
                line: number + 1,
                text: prefixCharacters(trimWhitespaces(line), 300),
              });
            });
            if (held) holding += 1;
          }
          body.search = search;
          body.functions_matched = holding;
          // `search` is text as written. One that reads as a regular expression and finds
          // nothing would pass for a module with nothing of it left, so the answer says where
          // patterns go.
          if (matches.length === 0 && [...search].some((one) => "|\\[]()*+?^$".includes(one))) {
            body.note =
              "`search` is text as written, not a regular expression; " +
              "to find any of several things in one call, give it as `pattern`.";
          }
          listed = page("matches", matches, [search]);
          break;
        }
        const fn = await namedFunction();
        body.function = fn.name;
        body.entry = fn.entry.description;
        body.signature = fn.signature ?? null;
        body.c = fn.c ?? null;
        if (fn.textFromRegistry) body.text = "registry";
        if (fn.entryEquates.length > 0) {
          body.equates = fn.entryEquates.map((equate) => {
            const row: { [key: string]: Json } = {
              name: equate.name,
              value: new CodeAddress(equate.value).description,
            };
            if (equate.enumName !== undefined) row.enum = equate.enumName;
            if (equate.comment !== undefined) row.comment = equate.comment;
            return row;
          });
        }
        if (fn.textUnavailable) body.text_unavailable = "the registry entry could not be read";
        if (fn.publisherAddresses.length > 0) body.publisher_addresses = [...fn.publisherAddresses];
        if (fn.c === undefined) {
          body.note =
            "Ghidra left no C for this function: it is external, a thunk, or did not decompile.";
        }
        break;
      }

      case "uses": {
        const text = args.optionalString("address");
        const address = text === undefined ? undefined : CodeAddress.fromHex(text);
        if (address === undefined) {
          throw new AgentToolError(
            'Argument `address` is required for "uses": a Ghidra address such as 0x4BF.'
          );
        }
        await withCode("every");
        const uses = model().uses(address);
        body.address = address.description;
        body.offset = offsetText(address);
        listed = page(
          "uses",
          uses.map((use) => ({
            from: use.from.description,
            offset: offsetText(use.from),
            type: use.type,
            function: model().functions[use.function]?.name ?? "",
            text: model().lines[use.line]?.instruction.text ?? "",
          })),
          [address.description]
        );
        break;
      }

      case "symbols": {
        const symbols = source.artifact.symbols.filter((symbol) => {
          if (search === undefined || search === "") return true;
          return (
            symbol.name.toLowerCase().includes(search) ||
            (symbol.type?.toLowerCase().includes(search) ?? false)
          );
        });
        listed = page(
          "symbols",
          symbols.map((symbol) => ({
            address: symbol.address.description,
            offset: offsetText(symbol.address),
            name: symbol.name,
            type: symbol.type ?? null,
            source: symbol.source ?? null,
            reason: symbol.reason ?? null,
            comment: symbol.comment ?? null,
          })),
          [search]
        );
        break;
      }

      case "strings": {
        const strings = source.artifact.strings.filter((entry) => {
          if (search === undefined || search === "") return true;
          return (
            entry.value.toLowerCase().includes(search) ||
            entry.type.toLowerCase().includes(search) ||
            entry.address.description.toLowerCase().includes(search)
          );
        });
        listed = page(
          "strings",
          strings.map((entry) => ({
            address: entry.address.description,
            offset: offsetText(entry.address),
            type: entry.type,
            value: entry.value,
          })),
          [search]
        );
        break;
      }

      case "post_codes": {
        // By value, the places that send one together, what could not be told last — as the
        // panel's POST list shows them.
        let wanted: bigint | undefined;
        if (search !== undefined) {
          const digits = trimWhitespaces(search).toLowerCase();
          const hex = digits.startsWith("0x") ? digits.slice(2) : digits;
          const value = /^\+?[0-9a-f]+$/.test(hex)
            ? BigInt(`0x${hex.replace("+", "")}`)
            : undefined;
          if (value === undefined || value > 0xffff_ffff_ffff_ffffn) {
            throw new AgentToolError(
              'With `post_codes`, `search` is the code\'s value in hex, such as "0xB2".'
            );
          }
          wanted = value;
        }
        const max = 0xffff_ffff_ffff_ffffn;
        const codes = source.artifact.postCodes
          .filter((code) => wanted === undefined || code.value === wanted)
          .sort((a, b) => {
            const left = a.value ?? max;
            const right = b.value ?? max;
            if (left !== right) return left < right ? -1 : 1;
            return a.address.value < b.address.value
              ? -1
              : a.address.value > b.address.value
                ? 1
                : 0;
          });
        listed = page(
          "post_codes",
          codes.map((code) => {
            const at = code.function === undefined ? undefined : model().functionAt(code.function);
            const entry: { [key: string]: Json } = {
              address: code.address.description,
              offset: offsetText(code.address),
              function: at === undefined ? null : (model().functions[at]?.name ?? null),
              port: code.port,
              value: code.value === undefined ? null : `0x${code.value.toString(16).toUpperCase()}`,
              via: code.via.map((one) => one.name ?? one.function.description),
              text: code.text,
            };
            if (code.width !== undefined) entry.width = code.width;
            if (code.unresolved !== undefined) entry.unresolved = code.unresolved;
            if (code.branchUndecided) entry.branch_undecided = true;
            return entry;
          }),
          [search]
        );
        break;
      }

      default: {
        const fn = await namedFunction();
        body.function = fn.name;
        body.callers = fn.callers.map(reference);
        body.callees = fn.callees.map(reference);
      }
    }
    // The registry's numbers for this module, counted from the analysis and the store's index —
    // a Review status written from one call, rather than from the answer of a publish.
    if (what === "functions") body.library = await libraryBlock(source);
    // The stored analysis is not the live program: say when an owner has one open, and whether
    // it holds writes this answer has not got. A host that cannot be asked — an analysis server
    // out of reach, or one older than the question — leaves both out: unknown is not "not open".
    let state: { readonly unpublished: boolean | undefined } | undefined;
    if (this.liveState !== undefined) {
      try {
        state = { unpublished: await this.liveState(source.manifest.module.sha256, signal) };
      } catch {
        state = undefined;
      }
      throwIfCancelled(signal);
    }
    if (state !== undefined) {
      if (state.unpublished !== undefined) {
        body.live = true;
        body.unpublished_writes = state.unpublished;
        if (state.unpublished) {
          body.unpublished_note =
            "This answer is the last publish; the writes since are not in it. `ghidra_function` reads the live C.";
        }
      } else {
        body.live = false;
      }
    }
    if (listed !== undefined) {
      body.total = listed.total;
      return jsonAnswer(
        listed.page.answer(body, listed.key, listed.items, listed.total, args.answerBound)
      );
    }
    return jsonAnswer(body);
  }

  // MARK: - code_modules

  /**
   * How many modules one answer lists, and at most: a large dump's rows overran the answer's
   * bound in one (issue 5b7aac4f).
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modulesPage
   */
  static readonly modulesPage = 40;
  /** @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modulesPageMaximum */
  static readonly modulesPageMaximum = 150;

  /**
   * One page of the modules `ids` names, in that order: at most `limit` rows, cut sooner where
   * the answer would pass its bound, with `next` and `total`. Only the rows a page can hold are
   * built.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modulesPage
   */
  static modulesPageAnswer(
    envelope: { readonly [key: string]: Json },
    ids: readonly string[],
    args: AgentArguments,
    row: (id: string) => Json
  ): Json {
    const limit = args.limit(CodeReadings.modulesPage, CodeReadings.modulesPageMaximum);
    const paging = new AgentPage(
      args,
      AgentPage.fingerprint(ids),
      "The dump's analyzed modules changed since that page; ask again without `after`."
    );
    const first = Math.min(paging.first, ids.length);
    const rows = ids.slice(first, Math.min(ids.length, first + limit)).map(row);
    return paging.answer(
      { ...envelope, total: ids.length },
      "modules",
      rows,
      ids.length,
      args.answerBound
    );
  }

  /**
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modules
   * @upstream-differs the tree is the firmware worker's: it opens every branch and finds the
   * modules by their bytes (`codeModuleNodes`), and the page puts the store's analysis beside each
   */
  async modules(args: AgentArguments): Promise<AgentAnswer> {
    const place = this.desk.placeNamed(args.optionalString("document"));
    const pane = place.onScreenOrBackground();
    await readyFirmware(pane);
    const index = await storeIndex();
    const body: { [key: string]: Json } = { document: place.id };
    if (index.isEmpty) {
      body.modules = [];
      body.note = "The code store holds no analyses; the ghidra-uefi skill makes them.";
      return jsonAnswer(body);
    }
    // Once each, in one order, as the panel's scan names them.
    const sizes = new Map<string, number>();
    for (const manifest of index.manifests) {
      sizes.set(manifest.module.sha256.hex, manifest.module.size);
    }
    const response = await askUefiAgent(pane, {
      query: "code_modules",
      values: { modules: [...sizes].sort(([left], [right]) => (left < right ? -1 : 1)) },
      answerBound: args.answerBound,
      contentVersion: place.document.contentGeneration,
    });
    if (response.error !== undefined) throw new AgentToolError(response.error);
    const found = (response.answer ?? []) as unknown as readonly CodeModuleNode[];
    const guids = await guidRegistry();
    const catalogue = CodeReadings.catalogue(await this.catalogue(), guids);
    const rows = new Map<
      string,
      { node: CodeModuleNode; manifest: AnalysisManifest; label: string | undefined }
    >();
    for (const node of found) {
      const manifest = index.newest(node.digest);
      if (manifest !== undefined) rows.set(node.node, { node, manifest, label: undefined });
    }
    // Named as the panel names the node, in English, with the registry's names over the
    // catalogue's: the branches the worker opened are taken into the page first.
    await reachFirmwarePaths(
      pane,
      [...rows.keys()].map((text) => parseNodeId(text))
    );
    const firmware = firmwareFor(pane);
    if (firmware !== undefined) {
      const context = {
        topSwapCopy: topSwapCopyOf(firmware.protectedRanges),
        dvarSettings: firmware.dvarSettings,
      };
      withEnglish(() => {
        for (const [text, row] of rows) {
          row.label = nameAfterParent(parseNodeId(text), firmware.roots, (node, roots) =>
            wireNodeName(node, roots, catalogue, context)
          );
        }
      });
    }
    if (rows.size === 0) {
      body.modules = [];
      body.total = 0;
      body.next = null;
      body.note =
        "No PE32/TE module of this dump matches a stored analysis. " +
        "The ghidra-uefi skill makes one.";
      return jsonAnswer(body);
    }
    const answer = CodeReadings.modulesPageAnswer(body, [...rows.keys()], args, (text) => {
      const { node, manifest, label } = rows.get(text) as {
        node: CodeModuleNode;
        manifest: AnalysisManifest;
        label: string | undefined;
      };
      const recipes = [...index.manifestsFor(manifest.module.sha256)].sort((a, b) =>
        a.analyzedAt > b.analyzedAt ? -1 : a.analyzedAt < b.analyzedAt ? 1 : 0
      );
      const row: { [key: string]: Json } = {
        node: node.node,
        module: manifest.module.name,
        sha256: manifest.module.sha256.hex,
        recipes: recipes.map((one) => one.recipe.id),
        functions: manifest.stats.functions,
        origin: originItem(manifest.reading?.origin),
        interfaces: interfacesItem(manifest.reading?.interfaces, guids),
        records: recordsItem(manifest.reading),
      };
      // The dependency expression is the FFS file's, beside the image: read from the dump for
      // every module, reviewed or not.
      if (node.depex !== undefined) {
        row.depex = namedDependencies(node.depex, (guid) => catalogue.nameOf(guid));
      }
      if (label !== undefined) row.label = label;
      if (node.inCompressed) row.in_compressed = true;
      return row;
    });
    return jsonAnswer(isObject(answer) ? { ...answer, document: place.id } : answer);
  }

  // MARK: - GUIDs

  /**
   * The catalogue with the registry's names over its own: a GUID the registry holds reads as
   * every review names it.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Guids.swift#CodeReadings.catalogue
   */
  static catalogue(catalogue: GuidsCatalogue, registry: GuidRegistry): GuidsCatalogue {
    const entries = Object.entries(registry.entries);
    if (entries.length === 0) return catalogue;
    const names = new Map(catalogue.names);
    for (const [key, entry] of entries) {
      const guid = guidFromText(key);
      if (guid !== undefined) names.set(guidKey(guid), entry.name);
    }
    return new GuidsCatalogue(names);
  }
}

/** How long a call waits for the store's index to be read the first time. */
export const INDEX_WAIT_MILLISECONDS = 15_000;

/**
 * The store's index as a call reads it: once the app has read it, waiting for the first read
 * after the app starts — a bounded wait — and refusing a read that failed rather than taking it
 * for an empty store, which would have an agent analyse everything again.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.load
 * @upstream-differs the index is the page's, read over IPC after the page starts, where upstream
 * reads the store's folder in the call
 */
async function storeIndex(): Promise<CodeAnalysisIndex> {
  const analyses = codeAnalyses();
  if (analyses.readIndex === undefined) return analyses.index;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), INDEX_WAIT_MILLISECONDS);
  });
  const read = await Promise.race([analyses.readIndex(), late]);
  clearTimeout(timer);
  if (read === undefined) {
    throw new AgentToolError(
      "The analysis store's index has not been read yet: the app is still connecting to it. Ask again in a moment."
    );
  }
  // Without the reason: the bridge words it in the app's language, and the agent reads English.
  if ("failure" in read) throw new AgentToolError("The analysis store could not be opened.");
  return read.index;
}

/**
 * The registry of GUID names the store keeps; an empty one where the app reads no store.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+Guids.swift#CodeReadings.guidRegistry
 */
async function guidRegistry(): Promise<GuidRegistry> {
  try {
    return await codeAnalyses().guidRegistry();
  } catch {
    return GuidRegistry.make();
  }
}

/**
 * The Code panel a document is, read as it shows: its analysis and the module's bytes.
 *
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.init
 * @upstream-differs a Code panel is a part with a pane of its own, its bytes the module's, where
 * upstream's screen keeps the bytes beside the analysis
 */
async function codePanelSource(place: AgentPlace): Promise<CodeReadingsSource | undefined> {
  const code = place.pane === undefined ? undefined : paneState(place.pane)?.code;
  if (!showsCode(code)) return undefined;
  const bytes = await place.document.read(0, place.document.size);
  return {
    manifest: code.screen.manifest,
    artifact: code.screen.artifact,
    bytes: new Uint8Array(bytes),
    document: place.id,
    node: undefined,
  };
}

/**
 * What the module links to in the registry: how many links, of whose library, and how many
 * entries hold this module's body as their source.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.libraryBlock
 */
async function libraryBlock(source: CodeReadingsSource): Promise<Json> {
  let index: LibraryIndex;
  try {
    index = (await codeAnalyses().libraryIndex?.()) ?? LibraryIndex.make();
  } catch {
    index = LibraryIndex.make();
  }
  const module = source.manifest.module.sha256.hex;
  const kinds = new Map<string, number>();
  let links = 0;
  let withTemporaries = 0;
  for (const fn of source.artifact.functions) {
    if (fn.libraryEntry === undefined) continue;
    links += 1;
    if (fn.libraryKind !== undefined)
      kinds.set(fn.libraryKind, (kinds.get(fn.libraryKind) ?? 0) + 1);
    if (LibraryEntryReview.temporaries(fn).length > 0) withTemporaries += 1;
  }
  return {
    edk2: kinds.get("edk2") ?? 0,
    amd: kinds.get("amd") ?? 0,
    intel: kinds.get("intel") ?? 0,
    ite: kinds.get("ite") ?? 0,
    toolchain: kinds.get("toolchain") ?? 0,
    links,
    installed: Object.values(index.entries).filter((entry) => entry.source.module.hex === module)
      .length,
    with_temporaries: withTemporaries,
  };
}

/**
 * Whose code a module is, as its review set it: null while it has not.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#originItem
 */
function originItem(origin: ModuleOrigin | undefined): Json {
  if (origin === undefined) return null;
  const item: { [key: string]: Json } = { category: origin.category };
  if (origin.confidence !== undefined) item.confidence = origin.confidence;
  if (origin.vendor !== undefined) item.vendor = origin.vendor;
  return item;
}

/**
 * How many interfaces the module's review recorded, on every `code_query` answer: the lists
 * themselves were 75 KB on BdsDxe, past the bound of one answer (issue 7c838ee7), and
 * `code_modules` and `ghidra_interfaces` give them. Null as `interfacesItem` is.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#interfacesCount
 */
function interfacesCount(interfaces: ModuleInterfaces | undefined): Json {
  if (interfaces === undefined) return null;
  const count = (list: readonly unknown[] | undefined): Json =>
    list === undefined ? null : list.length;
  return {
    installs: count(interfaces.installs),
    locates: count(interfaces.locates),
    notifies: count(interfaces.notifies),
    unanswered: ModuleInterfaces.unanswered(interfaces),
  };
}

/**
 * What the module installs, locates and is notified of, as its review recorded it: null while it
 * has recorded none of it; a list null while the review has not answered it, `unanswered` naming
 * those. Each entry is named as the GUID registry names its GUID, `recorded_name` keeping what
 * the review wrote when that differs.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#interfacesItem
 */
function interfacesItem(interfaces: ModuleInterfaces | undefined, guids: GuidRegistry): Json {
  if (interfaces === undefined) return null;
  const entries = (list: ModuleInterfaces["installs"]): Json => {
    if (list === undefined) return null;
    return list.map((entry) => {
      const name = GuidRegistry.name(guids, entry.guid) ?? entry.name;
      const item: { [key: string]: Json } = {
        guid: entry.guid,
        name,
        kind: entry.kind,
        address: entry.address,
        condition: entry.condition,
        purpose: entry.purpose,
      };
      if (entry.method !== undefined) item.method = entry.method;
      if (entry.required !== undefined) item.required = entry.required;
      if (entry.callback !== undefined) item.callback = entry.callback;
      if (name !== entry.name) item.recorded_name = entry.name;
      return item;
    });
  };
  return {
    installs: entries(interfaces.installs),
    locates: entries(interfaces.locates),
    notifies: entries(interfaces.notifies),
    unanswered: ModuleInterfaces.unanswered(interfaces),
  };
}

/**
 * Each table record of the reading's profile and its status, `unanswered` for one the review has
 * not set: null for a module whose profile keeps no table records (a UEFI module: its interfaces
 * are `interfaces`), or with no review.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#recordsItem
 */
function recordsItem(reading: AnalysisReading | undefined): Json {
  const profile = reading === undefined ? undefined : analysisProfileNamed(reading);
  if (reading === undefined || profile === undefined) return null;
  const tables = profile.records.filter((record) => record.columns.length > 0);
  if (tables.length === 0) return null;
  const item: { [key: string]: Json } = {};
  for (const record of tables) item[record.id] = reading.records?.[record.id] ?? "unanswered";
  return item;
}

/**
 * A function's place in the library registry, as `code_query` answers it.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#libraryEntryItem
 */
function libraryEntryItem(entry: CodeFunction["libraryEntry"]): Json {
  if (entry === undefined) return null;
  const item: { [key: string]: Json } = { id: entry.id, version: entry.version };
  if (entry.codes.length > 0) item.codes = [...entry.codes];
  return item;
}

/**
 * One function of a `functions` list.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#functionItem
 */
function functionItem(fn: CodeFunction, offsetText: (address: CodeAddress) => Json): Json {
  const item: { [key: string]: Json } = {};
  item.name = fn.name;
  item.entry = fn.entry.description;
  item.offset = offsetText(fn.entry);
  item.size = fn.size ?? null;
  item.external = fn.external;
  item.thunk = fn.thunk;
  item.signature = fn.signature ?? null;
  item.name_source = fn.nameSource ?? null;
  item.name_reason = fn.nameReason ?? null;
  item.signature_reason = fn.signatureReason ?? null;
  if (fn.customStorage === true) item.custom_storage = true;
  item.review_level = fn.reviewLevel ?? null;
  item.review_gaps = [...fn.reviewGaps];
  // A stub nothing reaches: no call, table slot or datum points at it.
  if (fn.unused === true) item.unused = true;
  item.temporaries = LibraryEntryReview.temporaries(fn);
  item.body = fn.body ?? null;
  item.library_kind = fn.libraryKind ?? null;
  item.library_entry = libraryEntryItem(fn.libraryEntry);
  if (fn.textFromRegistry) item.text = "registry";
  if (fn.textUnavailable) item.text_unavailable = "the registry entry could not be read";
  if (fn.publisherAddresses.length > 0) item.publisher_addresses = [...fn.publisherAddresses];
  item.callers = fn.callers.map((one) => one.description);
  item.callees = fn.callees.map((one) => one.description);
  return item;
}
