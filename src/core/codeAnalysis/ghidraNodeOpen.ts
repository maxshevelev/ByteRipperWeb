import { AgentSchema } from "@/core/agent/agentArguments";
import { type AgentTool, AgentToolError, type CancelSignal } from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import {
  type CatalogComposition,
  type CatalogEntry,
  type CatalogOrigin,
  type CatalogProfile,
  CatalogComposition as Composition,
} from "@/core/codeAnalysis/catalog";
import { bareFileName, type GhidraBackend } from "@/core/codeAnalysis/ghidraBackend";
import { GhidraModuleImage } from "@/core/codeAnalysis/ghidraModuleImage";
import {
  type GhidraAnswer,
  type GhidraTool,
  GhidraTools,
  storeSignal,
} from "@/core/codeAnalysis/ghidraTools";
import { SHA256Digest } from "@/core/codeAnalysis/models";

/**
 * The name of the window's part of `ghidra_create` by a node: an internal call
 * (`RunnerCall.internal`), never a tool of the catalogue.
 *
 * @web-only upstream reads the node in the process the tool runs in
 */
export const GHIDRA_NODE_IMAGE = "ghidra_node_image";

/** The document a node's image was read from, as the main process is told it. */
export interface GhidraNodeDocument {
  /** The id an agent names it by: `d1`. */
  readonly id: string;
  /** The file's name, as the window shows it: never more than a name, and checked again here. */
  readonly fileName: string;
  /**
   * Whether the document is a part: its name is then the tree's (a node's, "PCH/CPU map"), never
   * a folder's.
   */
  readonly part?: boolean | undefined;
}

/**
 * What a document is named to the server by: a file by its name alone, never a folder's
 * (`bareFileName`); a part by its whole name, its separators replaced rather than cut, since they
 * are the tree's words and not a path. Nothing for an empty one.
 *
 * @web-only the server's catalogue is read by others, and a folder's name on this PC says nothing
 * about the dump
 */
export function documentName(document: GhidraNodeDocument): string | undefined {
  if (document.part !== true) return bareFileName(document.fileName);
  const name = document.fileName.replace(/[\\/]/gu, "-");
  return name === "" ? undefined : name;
}

/** What the window read: the node's image, its module's name, the document and the dump. */
export interface GhidraNodeFound {
  readonly image: Uint8Array;
  readonly name: string;
  readonly document: GhidraNodeDocument;
  /** The dump's SHA-256 and composition; nothing when not asked or not read whole. */
  readonly reading?:
    | { readonly dump: SHA256Digest; readonly composition: CatalogComposition }
    | undefined;
}

/**
 * The open documents as `ghidra_create` by a node reaches them: its node's image read in the
 * window holding `document` (or the one in front), with the dump's reading when `origin` asks.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentDocumentSet.swift#AgentDocumentSet
 * @upstream-differs one question to the window that holds the document, where upstream's tool
 * resolves the document and reads its tree in its own process
 */
export interface GhidraNodeDocuments {
  image(
    node: string,
    document: string | undefined,
    origin: boolean,
    signal: CancelSignal
  ): Promise<GhidraNodeFound>;
}

/**
 * How the main process asks a window an internal call: the window holding `values.document`, or
 * the one in front (`AgentRouter.internal`).
 *
 * @web-only
 */
export type GhidraWindowCall = (
  tool: string,
  values: { readonly [key: string]: Json },
  signal: CancelSignal
) => Promise<unknown>;

export const GhidraNodeOpen = {
  /**
   * `GhidraTools`' list over `backend`, its `ghidra_create` this one: two tools of one name in one
   * list is a defect, so it replaces rather than adds.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraNodeOpen.swift#GhidraNodeOpen.tools
   */
  tools(
    backend: GhidraBackend,
    documents: GhidraNodeDocuments,
    description: string,
    document: string
  ): AgentTool[] {
    const built = (on: GhidraBackend): GhidraTool[] => [
      GhidraNodeOpen.tool(on, documents, description, document),
    ];
    return GhidraTools.tools(backend).map((tool) =>
      tool.name === "ghidra_create"
        ? GhidraTools.agentTool({
            ...GhidraNodeOpen.tool(backend, documents, description, document),
            run: GhidraTools.inOneSession(backend, built, 0),
          })
        : tool
    );
  },

  /**
   * `ghidra_create` by a node of an open dump, or by `module` for one with a project already: the
   * node's body is read from the document's tree and its bytes go to Ghidra.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraNodeOpen.swift#GhidraNodeOpen.tool
   * @upstream-differs the server is settled before the window is asked for the node (`ready`);
   * the document and the dump are named to the server by the file's name alone, never a folder's
   * (`bareFileName`): the server's catalogue is read by others, and a folder's name on this PC
   * says nothing about the dump
   */
  tool(
    backend: GhidraBackend,
    documents: GhidraNodeDocuments,
    description: string,
    document: string
  ): GhidraTool {
    return {
      name: "ghidra_create",
      title: "Create a module in Ghidra",
      description,
      inputSchema: AgentSchema.object({
        document: AgentSchema.string(document),
        node: AgentSchema.string(
          'The PE32 or TE image node, e.g. "0.6.4.0.0.199.3" — or a node holding an ITE or ENE EC firmware image, made a module of kind EC.'
        ),
        name: AgentSchema.string("What to call the module. Default: the file it is in."),
        module: AgentSchema.string("Or a module already opened, by its SHA-256."),
      }),
      annotations: { readOnly: false, destructive: false, idempotent: true },
      run: async (call): Promise<GhidraAnswer> => {
        const args = call.arguments;
        // One way to name the module, as the schema says "or": the other was read past without a
        // word.
        if (args.has("node") && args.has("module")) {
          throw new AgentToolError("Give `node` (with its `document`), or `module`, not both.");
        }
        if (args.has("module") && (args.has("document") || args.has("name"))) {
          throw new AgentToolError(
            "A module opened by `module` has its name and its document already: " +
              "give `module` alone."
          );
        }
        const signal = storeSignal(call.signal);
        const node = args.optionalString("node");
        if (node !== undefined) {
          const given = args.optionalString("document");
          const chosenName = args.optionalString("name");
          // No window is asked for a dump that cannot go anywhere.
          await GhidraTools.answer(async () => {
            await backend.ready?.(signal);
            return { kind: "text", text: "" };
          });
          const found = await documents.image(node, given, backend.keepsCatalog, call.signal);
          const chosen = chosenName ?? found.name;
          // Where the bytes came from, for the catalogue (§20.2): the dump's SHA-256 and, the
          // first time, its composition.
          const origin = backend.keepsCatalog
            ? GhidraNodeOpen.origin(found.document, found.image, found.reading)
            : undefined;
          const answer = await GhidraTools.answer(async () => {
            const hello = await backend.openImage(
              found.image,
              chosen,
              documentName(found.document) ?? found.document.id,
              node,
              origin,
              signal
            );
            return GhidraTools.opened(
              hello,
              GhidraModuleImage.moduleDigest(found.image),
              backend,
              signal
            );
          });
          // The answer says which document it read, as a query's does.
          return GhidraNodeOpen.stamped(answer, found.document);
        }
        const module = GhidraTools.module(args);
        return GhidraTools.answer(async () =>
          GhidraTools.opened(await backend.openModule(module, signal), module, backend, signal)
        );
      },
    };
  },

  /**
   * Where a module made by `ghidra_create` came from, for the catalogue (TOOL_CONTRACTS §20.2):
   * the SHA-256 of the whole document as read, its file's name as a note, whether the image is an
   * EC image cut from a BIOS dump (CATALOG C5), and the dump's composition. Nothing when the
   * document could not be read whole, and the create then records no source.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraCatalogOrigin.swift#GhidraCatalogOrigin.origin
   * @upstream-differs the file's name alone (`documentName`), never the label's folder; the
   * reading is the window's (`GhidraCatalogReading`)
   */
  origin(
    document: GhidraNodeDocument,
    image: Uint8Array,
    reading: GhidraNodeFound["reading"]
  ): CatalogOrigin | undefined {
    if (reading === undefined) return undefined;
    const cut =
      GhidraModuleImage.ecModuleName(image) !== undefined && reading.composition.profile === "uefi";
    // The backend sends the composition once per server (`GhidraRemote`).
    return {
      dump: reading.dump,
      file: documentName(document),
      cut,
      composition: reading.composition,
    };
  },

  /**
   * The answer with the document it read: an agent works in `uefi_tree`, `read` and
   * `ghidra_create` after one call of `documents`.
   *
   * @upstream Packages/AgentDocuments/Sources/AgentDocuments/ToolQueryTools.swift#ToolQueryTools.stamped
   * @upstream-differs no disk mark: the app's documents are its panes, which upstream marks none of
   */
  stamped(answer: GhidraAnswer, document: GhidraNodeDocument): GhidraAnswer {
    if (answer.kind !== "json") return answer;
    const value = answer.value;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return answer;
    if (!(Object.getPrototypeOf(value) === Object.prototype)) return answer;
    return { kind: "json", value: { ...value, document: document.id } };
  },

  /**
   * The open documents as the window holding one answers for them: `call` runs the internal
   * `ghidra_node_image` there (`AgentRouter.internal`), and what comes back is held to its form.
   *
   * @web-only the page's answer crosses from another process
   */
  windows(call: GhidraWindowCall): GhidraNodeDocuments {
    return {
      async image(node, document, origin, signal) {
        const values: { [key: string]: Json } = { node, origin };
        if (document !== undefined) values.document = document;
        return GhidraNodeOpen.found(await call(GHIDRA_NODE_IMAGE, values, signal));
      },
    };
  },

  /**
   * The window's answer as the tool takes it; refused when it is not of that form, when its bytes
   * are no module image (an empty one among them), or when its reading's dump is not the dump its
   * composition names — before anything is sent.
   *
   * @web-only
   */
  found(value: unknown): GhidraNodeFound {
    const malformed = (): never => {
      throw new Error("The window's answer to `ghidra_create` was not understood.");
    };
    if (typeof value !== "object" || value === null) return malformed();
    const answer = value as { [key: string]: unknown };
    const image = answer.image;
    const document = answer.document as { [key: string]: unknown } | undefined;
    if (!(image instanceof Uint8Array) || typeof answer.name !== "string") return malformed();
    if (!GhidraModuleImage.isModuleImage(image)) return malformed();
    if (typeof document !== "object" || document === null) return malformed();
    if (typeof document.id !== "string" || typeof document.fileName !== "string") {
      return malformed();
    }
    if (document.part !== undefined && typeof document.part !== "boolean") return malformed();
    const found = {
      image,
      name: answer.name,
      document: {
        id: document.id,
        fileName: document.fileName,
        ...(document.part === true ? { part: true } : {}),
      },
    };
    const reading = answer.reading as { [key: string]: unknown } | undefined;
    if (reading === undefined || reading === null) return found;
    const dump = typeof reading.dump === "string" ? SHA256Digest.fromHex(reading.dump) : undefined;
    const composition = compositionOf(reading.composition);
    if (dump === undefined || composition === undefined) return malformed();
    if (dump.hex !== composition.dump.hex) return malformed();
    return { ...found, reading: { dump, composition } };
  },
};

const PROFILES: readonly CatalogProfile[] = ["uefi", "ec", "other"];

/**
 * A composition as `CatalogComposition.encoded` writes it, read back; nothing when it is not one.
 *
 * @web-only the composition crosses from the window to the main process as its JSON
 */
function compositionOf(value: unknown): CatalogComposition | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const object = value as { [key: string]: unknown };
  const dump = typeof object.dump === "string" ? SHA256Digest.fromHex(object.dump) : undefined;
  const profile = PROFILES.find((one) => one === object.profile);
  const { schema, walk, entries } = object;
  if (dump === undefined || profile === undefined) return undefined;
  if (!Number.isInteger(schema) || !Number.isInteger(walk) || !Array.isArray(entries)) {
    return undefined;
  }
  const read: CatalogEntry[] = [];
  for (const entry of entries as unknown[]) {
    const one = entryOf(entry);
    if (one === undefined) return undefined;
    read.push(one);
  }
  const made = Composition.make(dump, profile, walk as number, read);
  return made.schema === schema ? made : undefined;
}

function entryOf(value: unknown): CatalogEntry | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entry = value as { [key: string]: unknown };
  const module = typeof entry.module === "string" ? SHA256Digest.fromHex(entry.module) : undefined;
  if (module === undefined || typeof entry.kind !== "string") return undefined;
  const optional = <T>(item: unknown, is: (one: unknown) => one is T): T | undefined | null =>
    item === undefined ? undefined : is(item) ? item : null;
  const isString = (one: unknown): one is string => typeof one === "string";
  const isInteger = (one: unknown): one is number => Number.isInteger(one);
  const isStrings = (one: unknown): one is string[] => Array.isArray(one) && one.every(isString);
  const isIntegers = (one: unknown): one is number[] => Array.isArray(one) && one.every(isInteger);
  const name = optional(entry.name, isString);
  const path = optional(entry.path, isStrings);
  const occurrence = optional(entry.occurrence, isIntegers);
  const guid = optional(entry.guid, isString);
  const offset = optional(entry.offset, isInteger);
  const extent = optional(entry.extent, isInteger);
  if ([name, path, occurrence, guid, offset, extent].includes(null)) return undefined;
  return {
    module,
    name: name ?? undefined,
    kind: entry.kind,
    ...(path === undefined || path === null ? {} : { path }),
    ...(occurrence === undefined || occurrence === null ? {} : { occurrence }),
    ...(guid === undefined || guid === null ? {} : { guid }),
    ...(offset === undefined || offset === null ? {} : { offset }),
    ...(extent === undefined || extent === null ? {} : { extent }),
  };
}

/**
 * The review tools of Ghidra on the app's own agent service, relayed to the server Settings ▸
 * Code Analysis names, so an agent goes from a UEFI node to a rename on one connection:
 * `ghidra_create` takes a node of an open dump and sends its bytes (`GhidraNodeOpen`).
 *
 * @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#AgentGhidraTools
 */
export const AgentGhidraTools = {
  /** @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#AgentGhidraTools.tools */
  tools(backend: GhidraBackend, documents: GhidraNodeDocuments): AgentTool[] {
    return GhidraNodeOpen.tools(
      backend,
      documents,
      AgentGhidraTools.openDescription,
      "The dump the node is in. Default: the focused one."
    );
  },

  /**
   * `ghidra_create` by a node, in the app's words.
   *
   * @upstream ByteRipperApp/Agent/AgentGhidraTools.swift#AgentGhidraTools.openDescription
   */
  openDescription:
    "Opens a module for a review in Ghidra and answers its owner's `hello`: program, functions, " +
    "unpublished changes. Give the PE32/TE image `node` of a dump (`uefi_find` with " +
    '`name: "PE32 image"` or `"TE image"` lists them) and its `document`: its bytes go to ' +
    "Ghidra, whose project is made the first time — seconds for a PEIM, a minute for a large " +
    "DXE driver. A module seen before opens by `module`, the SHA-256 the answer gives. Ghidra is " +
    "the analysis server's, which Settings ▸ Code Analysis names; without one the tool " +
    "refuses. Then read, rename, type and comment with the other `ghidra_` tools and " +
    "`ghidra_publish`: every ByteRipper reading shows the result. A review aims at C that reads " +
    "like source — enums for constants, structures for pointer walks, comments a source would " +
    "have; the rules are the review kit's, offered as resources when an analysis server is " +
    "named: `byteripper://kit/ghidra-review/SKILL.md`, then the module's kind's " +
    "(`ghidra-uefi/SKILL.md` or `ghidra-ec/SKILL.md`).",
};
