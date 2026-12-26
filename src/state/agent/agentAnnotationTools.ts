import {
  type AgentAnnotation,
  AnnotationCode,
  type AnnotationDecoded,
  type AnnotationFile,
  type AnnotationSite,
  annotationFileName,
  annotationPath,
  type FileIdentity,
  sameFile,
} from "@/core/agent/agentAnnotation";
import { AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import { AgentPage } from "@/core/agent/agentPage";
import { baseName } from "@/core/agent/agentSurvey";
import {
  type AgentTool,
  AgentToolError,
  agentTool,
  jsonAnswer,
  READ_ONLY,
} from "@/core/agent/agentTool";
import { isObject, type Json } from "@/core/agent/json";
import { type CodeAddress, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import {
  artifactIndices,
  type CodeLocation,
  functionContaining,
} from "@/core/codeAnalysis/codeLocation";
import type { CodeModel } from "@/core/codeAnalysis/codeModel";
import { halfOpenHexText, hexNumber } from "@/core/hexText/hexText";
import { L } from "@/core/localization/localization";
import { LenovoDMIBlockCodec } from "@/firmware/lenovoDmi/lenovoDmiValue";
import {
  addAnnotation,
  allAnnotations,
  claimAnnotationId,
  fileIdentityOf,
  refreshCodeNames,
  removeAnnotations,
} from "@/state/agent/agentAnnotationStore";
import type { AgentCodeTools } from "@/state/agent/agentCodeTools";
import {
  type AgentDesk,
  type AgentPlace,
  type ElsewhereDocument,
  noSuchDocument,
} from "@/state/agent/agentDesk";
import type { AgentDumpTools } from "@/state/agent/agentDumpTools";
import { rangeJson } from "@/state/agent/agentHostTools";
import { agentShell } from "@/state/agent/agentShell";
import { pathOfText, siteFrom, withSitesNamed } from "@/state/agent/annotationSites";
import type { CodeReadingsSource } from "@/state/agent/codeReadings";
import { codeScreenPane, showsCode } from "@/state/codeScreen";
import { type Reopened, reopenFile } from "@/state/fileReopen";
import { readyFirmware } from "@/state/firmwareReady";
import {
  askUefiAgent,
  firmwareFor,
  firmwareNodeAt,
  reachFirmwarePaths,
  readCodeImageNode,
  readSpaceBytes,
} from "@/state/firmwareStore";
import { recordJump, recordStepFromNotes } from "@/state/navigationStore";
import { showNotice } from "@/state/noticeStore";
import { openCodePart } from "@/state/openLinkedPart";
import { surfaceOf } from "@/state/paneId";
import { activate, selectPane, sessionOn, toolController } from "@/state/toolController";
import { beginBlockingWork } from "@/state/toolWork";
import { uefiPanelLink } from "@/state/uefiPanelLinks";
import { UEFIPartCodec } from "@/state/uefiPartCodec";
import { notesPanelIsUp, type PaneId, paneState, workspaceStore } from "@/state/workspaceStore";
import { codeAnalyses } from "@/tools/codeAnalysisSource";
import { decodedFromWire, type WireDecoded } from "@/tools/uefi/agent/uefiAgentAnnotations";
import {
  codeImageModule,
  codeOpeningCodec,
  failureText,
  prepareCodeOpening,
  UEFICodeOpeningError,
} from "@/tools/uefi/uefiCodeOpening";
import type { WireContentMatch } from "@/workers/protocol";

/** The UEFI Structure tool's id, which an annotation's place is shown in. */
/** @upstream ByteRipperApp/Tools/ToolRegistry.swift#ToolRegistry.uefiStructure */
const UEFI_STRUCTURE = "dev.maxik.tool.uefi-structure";

export const MAX_TITLE = 80;
export const MAX_NOTE = 600;

/**
 * `annotate`, `annotations` and `remove_annotations`: an agent's statements about places in files
 * (`Design/AGENT_PLAN.md`, "Annotations"; issue #37), and the notes the person makes beside them.
 *
 * One kind where there were two: a mark, drawn but gone with its document, and a finding, kept
 * but drawn nowhere. An annotation is kept for the whole app and for as long as it runs
 * (`agentAnnotationStore`), and a pane draws the ones for its file whenever it shows it. The
 * Annotations panel lists them.
 *
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.desk
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.init
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.tools
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.maxTitle
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.maxNote
 */
export class AgentAnnotationTools {
  readonly desk: AgentDesk;
  private readonly dumpTools: AgentDumpTools;
  /**
   * A module's stored code, which `annotate`'s code form reads through; none in the browser, which
   * reads no code analyses.
   */
  private readonly codeTools: AgentCodeTools | undefined;

  constructor(desk: AgentDesk, dumpTools: AgentDumpTools, codeTools?: AgentCodeTools) {
    this.desk = desk;
    this.dumpTools = dumpTools;
    this.codeTools = codeTools;
  }

  tools(): AgentTool[] {
    return [this.annotateTool(), this.annotationsTool(), this.removeTool()];
  }

  // MARK: - The person's notes

  /**
   * A note the person makes on `[start, end)` of `pane` — the dump's right-click ▸ Add
   * Annotation…: placed the way an agent's on the same bytes is, in a part through to its file.
   * Answers whether it was made: a pane with no document to hold one makes none.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.addNote
   */
  // help: menu.offset.note
  async addNote(
    title: string,
    note: string,
    pane: PaneId,
    start: number,
    end: number
  ): Promise<boolean> {
    const place = this.desk.placeOf(pane);
    if (place === undefined) return false;
    await this.annotate(
      new AgentArguments({
        title,
        note,
        document: place.id,
        offset: hexNumber(start),
        length: hexNumber(end - start),
      }),
      "person"
    );
    return true;
  }

  /**
   * The person's note on node `id` of `pane`'s tree, placed as the agent's `node` form places one.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.addNote
   */
  async addNodeNote(title: string, note: string, pane: PaneId, id: string): Promise<boolean> {
    const place = this.desk.placeOf(pane);
    if (place === undefined) return false;
    await this.annotate(
      new AgentArguments({ title, note, document: place.id, node: id }),
      "person"
    );
    return true;
  }

  /**
   * The person's note on a place in the code of the Code panel `pane` — its right-click ▸ Add
   * Annotation… on a function, an instruction or a record: a function or an instruction placed as
   * the agent's `function`/`address` form places one, a record by its key and `name`, in the dump
   * the panel was opened over. The new annotation's id.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.addNote
   */
  // help: panel.code.annotate
  async addCodeNote(
    title: string,
    note: string,
    location: CodeLocation,
    pane: PaneId,
    name = ""
  ): Promise<string> {
    const place = this.desk.placeOf(pane);
    if (place === undefined) throw new AgentToolError("The document is not open.");
    const values: { [key: string]: Json } = { title, note, document: place.id };
    if (location.function !== undefined) values.function = location.function.description;
    if (location.address !== undefined) values.address = location.address.description;
    const record = location.record;
    const answer =
      record !== undefined
        ? await this.annotateCode(new AgentArguments(values), title, note, [], "person", {
            key: record,
            name,
          })
        : await this.annotate(new AgentArguments(values), "person");
    return isObject(answer) && typeof answer.id === "string" ? answer.id : "";
  }

  /**
   * `annotate` with `function` or `address`: a note on a place in a module's code. It belongs to
   * the dump the module is in — kept with it, drawn over the function's bytes when they are the
   * file's own — and is opened as the person reads code: in the Code panel, at the place.
   *
   * `record` is the person's note on a type, a table, a group of variables or a peripheral, by its
   * key and the name it is shown by.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.annotateCode
   * @upstream-differs an instruction's function's code is taken from the Code panel's pane when it
   * has read it (`withPaneCode`), else read for it alone (`CodeReadings.withCode`), and a function
   * is placed by the index, where upstream's source holds the whole artifact; the module's image is
   * looked for in the dump's tree in the worker that holds it
   */
  private async annotateCode(
    args: AgentArguments,
    title: string,
    note: string,
    related: readonly string[],
    author: "agent" | "person",
    record?: { readonly key: string; readonly name: string }
  ): Promise<Json> {
    const code = this.codeTools;
    // The browser reads no code analyses, and its `annotate` takes no place in code.
    if (code === undefined) throw new Error("annotate's code form needs the code tools");
    const named = this.desk.placeNamed(args.optionalString("document"));
    // The dump: the one named, or the one a Code panel was opened over.
    const namedPane = named.onScreenOrBackground();
    let dump = namedPane;
    for (let origin = paneState(dump)?.origin; origin?.parent !== undefined; ) {
      dump = origin.parent;
      origin = paneState(dump)?.origin;
    }
    const place = this.desk.placeOf(dump);
    const held = paneState(dump);
    if (place === undefined || held === undefined || held.origin !== undefined) {
      throw new AgentToolError(`The dump ${named.named} was opened from is no longer open.`);
    }
    let source = await code.source(args);
    let inFunction: { readonly function: number; readonly line: number | undefined } | undefined;
    let model: CodeModel | undefined;
    let noted: AnnotationCode;
    const { manifest } = source;
    if (record !== undefined) {
      noted = {
        module: manifest.module.sha256.hex,
        moduleName: manifest.module.name,
        function: "",
        functionName: record.name,
        record: record.key,
      };
    } else {
      const location = code.location(args, source.artifact);
      if (location === undefined) throw new AgentToolError("Give `function` or `address`.");
      // An instruction's line needs its function's code: an analysis read as its index holds the
      // functions' places and sizes, not their code, and the function is read from the store only
      // where the Code panel's pane has not read it. A function needs none — its entry, name and
      // size are in the index.
      const holder =
        location.address === undefined
          ? undefined
          : functionContaining(source.artifact, location.address)?.entry;
      if (holder !== undefined) {
        // The instruction's function as the pane drawing this reading has read it: its
        // instructions' addresses and sizes are the analysis's, whatever the registry names.
        source = withPaneCode(source, namedPane, holder);
        source = await code.readings.withCode(source, [holder]);
      }
      model = code.readings.model(source);
      const found = artifactIndices(model.artifact, location);
      const index = found.function;
      const fn = index === undefined ? undefined : model.functions[index];
      if (index === undefined || fn === undefined) {
        throw new AgentToolError("That place is in no function.");
      }
      inFunction = { function: index, line: found.line };
      noted = {
        module: manifest.module.sha256.hex,
        moduleName: manifest.module.name,
        function: fn.entry.description,
        functionName: fn.name,
        ...(location.address === undefined ? {} : { address: location.address.description }),
      };
    }

    // The module's node in the dump, and where its bytes are there.
    let nodeText: string;
    if (source.node !== undefined && dump === namedPane) {
      nodeText = source.node;
    } else {
      const found = await readCodeImageNode(dump, codeImageModule(manifest), held.file.name);
      if (found === undefined) {
        throw new AgentToolError(
          `The module of ${named.named} was not found in ${place.named}'s tree.`
        );
      }
      nodeText = found.join(".");
    }
    const nodeId = pathOfText(nodeText);
    let range: readonly [number, number] | undefined;
    if (inFunction !== undefined && model !== undefined && nodeId !== undefined) {
      await reachFirmwarePaths(dump, [nodeId]);
      const roots = firmwareFor(dump)?.roots;
      const node = roots === undefined ? undefined : firmwareNodeAt(roots, nodeId);
      if (node !== undefined && node.space.length === 0) {
        const inModule =
          (inFunction.line === undefined ? undefined : model.moduleRangeOfLine(inFunction.line)) ??
          model.moduleRangeOfFunction(inFunction.function);
        if (inModule !== undefined) {
          range = [node.body[0] + inModule.start, node.body[0] + inModule.end];
        }
      }
    }

    let file: AnnotationFile;
    if (held.untitled) {
      file = { kind: "document", document: new WeakRef(held.document), name: held.name };
    } else {
      const identity = fileIdentityOf(dump) as FileIdentity;
      const entry = this.desk.background.entryOf(dump);
      file = {
        kind: "disk",
        identity: entry === undefined ? identity : { ...identity, path: entry.path },
      };
    }
    const site =
      file.kind === "disk"
        ? await this.ask(place, { ask: "site", node: nodeText }).then(siteFrom, () => undefined)
        : undefined;
    const annotation: AgentAnnotation = {
      id: claimAnnotationId(),
      file,
      range,
      node: nodeText,
      title,
      note,
      decoded: undefined,
      relatedTo: related,
      site,
      author,
      code: noted,
    };
    addAnnotation(annotation, notesPanelIsUp(workspaceStore.getSnapshot()));
    refreshCodeNames();
    if (args.bool("reveal", false)) await this.show(annotation.id);
    return this.describe(annotation);
  }

  // MARK: - annotate

  private annotateTool(): AgentTool {
    return agentTool({
      name: "annotate",
      title: "Annotate a place",
      description:
        "Puts an annotation on a place in a file: a short `title` (what the bytes are), an optional " +
        "`note` (why they matter, or what you found there), and the place — a `document` or a file " +
        "`path`, with `offset` and `length`, or a UEFI `node` — whole, or with `offset` and `length` " +
        "counted from the node's first byte: a `find_bytes` match with `node` is `node` and " +
        "`node_offset`. It is listed in the Annotations panel and drawn over the bytes — a dashed " +
        "outline, the note when the person rests the pointer on them — whenever the file is on screen, " +
        "now or after it is opened later; it is kept when the file closes. Use it both to show what " +
        "bytes are while you explain them and to leave a result for the person to check — with " +
        "`survey`, one on each file that matches. Whenever it is about bytes you have already " +
        "annotated — a pointer and its target, a size and the stretch it names, a checksum and what it " +
        "covers — annotate the other end first and pass its id in `related_to`: the person sees the " +
        "relation and cannot otherwise. `reveal: true` also brings the place on screen, opening the " +
        "file in a pane if it is not. In a part — a fragment panel — it goes to the file the part came " +
        "out of, at the same bytes where the part keeps the file's addresses, otherwise at the bytes " +
        "the part was decoded from; `from_part` says where it was in the part. A place in bytes that " +
        "are not the file's own — what a compressed section decompresses to, a LENV block decoded, " +
        "given as a node there or as a part of them — is kept there: the annotation answers `decoded` " +
        "(the section or block, the range in its bytes, the `codecs`), the person's double-click opens " +
        "those bytes in a fragment panel at the place, and the card shows the codecs as badges, so the " +
        "title need not name them. " +
        (this.codeTools === undefined
          ? ""
          : "A place in a module's code — a `function`, or an instruction `address`, in a Code " +
            "panel given as `document` or in a module's image `node` of a dump with a stored " +
            "analysis — is a code annotation: the person's double-click opens the module's Code " +
            "panel at that function or instruction, the panel shows the note beside it, and the " +
            "answer has `code`. ") +
        "Annotations go with `remove_annotations` or when the person clears them.",
      inputSchema: AgentSchema.object(
        {
          title: AgentSchema.string(
            `A few words: what the bytes are. At most ${MAX_TITLE} characters.`
          ),
          note: AgentSchema.string(
            `A sentence or two: why they matter, or what was found. At most ${MAX_NOTE} characters.`
          ),
          document: AgentSchema.string("The document it is in. Default: the focused one."),
          path: AgentSchema.string("Or the file it is in, by path, open or not."),
          offset: AgentSchema.offset(
            "The first byte: in the document, or with `node` from the node's first byte."
          ),
          length: AgentSchema.offset("How many bytes. Default 1."),
          node: AgentSchema.string(
            'Or the UEFI node it is about, e.g. "0.2.5" — inside a compressed section too.'
          ),
          related_to: AgentSchema.strings(
            'Ids of annotations this one is about, e.g. ["a1"] for the target of a pointer. Give it ' +
              "whenever there is such an annotation."
          ),
          reveal: AgentSchema.boolean("Also bring the place on screen. Default false."),
          ...(this.codeTools === undefined
            ? {}
            : {
                function: AgentSchema.string(
                  "A function of a module's code, by name or Ghidra entry address: annotate it in the Code panel " +
                    "`document`, or in the module at image `node` of the dump `document`."
                ),
                address: AgentSchema.string(
                  "Or an instruction's Ghidra address in that code — the place is the instruction."
                ),
              }),
        },
        ["title"]
      ),
      annotations: { readOnly: false, destructive: false, idempotent: false },
      run: async (call) => jsonAnswer(await this.annotate(call.arguments, "agent")),
    });
  }

  /** @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.annotate */
  async annotate(args: AgentArguments, author: "agent" | "person"): Promise<Json> {
    const title = args.string("title").trim();
    const note = (args.optionalString("note") ?? "").trim();
    const related = args.strings("related_to");
    if (title === "") throw new AgentToolError("Argument `title` must say something.");
    if ([...title].length > MAX_TITLE) {
      throw new AgentToolError(
        `Argument \`title\`: at most ${MAX_TITLE} characters; put the rest in \`note\`.`
      );
    }
    if ([...note].length > MAX_NOTE) {
      throw new AgentToolError(`Argument \`note\`: at most ${MAX_NOTE} characters.`);
    }
    const known = new Set(allAnnotations().map((one) => one.id));
    const missing = related.find((id) => !known.has(id));
    if (missing !== undefined) {
      throw new AgentToolError(
        `No annotation ${missing}. Call \`annotations\` for the ones there are.`
      );
    }
    if (args.has("function") || args.has("address")) {
      return this.annotateCode(args, title, note, related, author);
    }
    const offset = args.optionalOffset("offset");
    const length = args.optionalOffset("length") ?? 1;
    if (length <= 0) throw new AgentToolError("Argument `length` must be at least 1.");
    const asked =
      offset === undefined
        ? undefined
        : AgentArguments.range(args.exactOffset("offset") ?? 0n, args.exactOffset("length") ?? 1n);
    let node = args.optionalString("node");
    // Without `node`, `offset` is in the document; with it, in the node.
    let range: readonly [number, number] | undefined = node === undefined ? asked : undefined;
    const within: readonly [number, number] | undefined = node === undefined ? undefined : asked;
    if (args.has("length") && offset === undefined) {
      throw new AgentToolError("Give `offset` with `length`.");
    }
    let decoded: AnnotationDecoded | undefined;
    let site: AnnotationSite | undefined;
    let file: AnnotationFile;
    let fromPart: Json | undefined;
    let size: number | undefined;
    /** The place on screen or in the background that holds the file whole, to read its tree. */
    let root: AgentPlace | undefined;
    /** The file's document in another window, when that is where it is open; asked there. */
    let rootElsewhere: string | undefined;
    /** That file, as that window describes it. */
    let fileThere: FileIdentity | undefined;

    const path = args.optionalString("path");
    if (path !== undefined) {
      if (args.has("document")) throw new AgentToolError("Give `document` or `path`, not both.");
      const wanted = this.dumpTools.filePath(path);
      const stat = await this.dumpTools.stat(wanted).catch(() => {
        throw new AgentToolError(`There is no file at ${wanted}.`);
      });
      size = stat.size;
      const identity: FileIdentity = {
        name: baseName(stat.path),
        size: stat.size,
        modified: stat.modified,
        path: stat.path,
      };
      file = { kind: "disk", identity };
      root = this.rootPlaceOf(identity);
      // A node of a file that is open somewhere is placed by its tree.
      if (node !== undefined && root !== undefined) {
        ({ range, decoded, site } = await this.nodePlace(root, node, within));
      } else if (node !== undefined && within !== undefined) {
        throw new AgentToolError(
          `A node's bytes are placed by the file's tree: open ${identity.name} first, or give the node alone.`
        );
      }
    } else {
      const place = this.desk.placeNamed(args.optionalString("document"));
      let pane = place.onScreenOrBackground();
      const isPart = paneState(pane)?.origin !== undefined;
      if (node !== undefined) {
        ({ range, decoded, site } = await this.nodePlace(place, node, within));
        if (isPart) {
          if (decoded !== undefined) {
            throw new AgentToolError(
              `Node ${node} is in a compressed section of ${place.named}. Annotate it on the ` +
                "document that part was opened from, or open that section as a part of its own."
            );
          }
          // A part's node is named by the part's own tree: it goes as its bytes, which mean
          // something in the file.
          node = undefined;
          site = undefined;
        }
      }
      size = place.document.size;
      if (range !== undefined && range[1] > size) {
        throw new AgentToolError(
          `The range ${halfOpenHexText(range[0], range[1])} runs past the end of ${place.named}, ` +
            `which is ${hexNumber(size)} bytes long.`
        );
      }
      if (isPart) {
        const answered: { [key: string]: Json } = { document: place.id };
        if (range !== undefined) answered.range = rangeJson(range[0], range[1]);
        // A part decoded from the file — a decompressed body, a LENV block decoded — keeps the
        // place in its own bytes, where the annotation is shown.
        if (range !== undefined) {
          const found = await this.partPlace(pane, range);
          if (found !== undefined) {
            decoded = found;
            answered.decoded = true;
          }
        }
        // Out through every part to the file: byte for byte where the codec keeps the addresses,
        // otherwise the bytes the part was decoded from.
        let exact = true;
        let mapped = range;
        let reachesFile = true;
        const follow = (source: readonly [number, number], keepsOffsets: boolean) => {
          if (mapped !== undefined && keepsOffsets && exact) {
            mapped = [source[0] + mapped[0], source[0] + mapped[1]];
          } else {
            mapped = source;
            exact = false;
          }
        };
        /** The file it reaches in another window, when the way out leaves this one. */
        let fileElsewhere: ElsewhereDocument | undefined;
        for (let origin = paneState(pane)?.origin; origin !== undefined; ) {
          const parent = origin.parent;
          if (parent === undefined) {
            // The rest of the way is another window's, followed by what it says of its documents.
            let step = this.desk.elsewhere(this.desk.parentIdOf(origin) ?? "");
            if (step !== undefined) follow(origin.sourceRange, origin.codec.keepsOffsets);
            for (let hops = 0; step?.part !== undefined && hops < 64; hops++) {
              follow(step.part.source, step.part.keepsOffsets);
              step = this.desk.elsewhere(step.part.parent);
            }
            if (step?.file !== undefined) fileElsewhere = step;
            else reachesFile = false;
            break;
          }
          if (paneState(parent) === undefined) {
            reachesFile = false;
            break;
          }
          follow(origin.sourceRange, origin.codec.keepsOffsets);
          pane = parent;
          origin = paneState(pane)?.origin;
        }
        const top = paneState(pane);
        if (reachesFile && fileElsewhere?.file !== undefined) {
          range = exact || decoded === undefined ? mapped : undefined;
          answered.exact = exact;
          fromPart = answered;
          fileThere = fileElsewhere.file;
          rootElsewhere = fileElsewhere.id;
          size = fileElsewhere.file.size;
        } else if (reachesFile && top !== undefined && !top.untitled) {
          // Bytes that are no bytes of the file are not drawn over the whole section they came
          // out of.
          range = exact || decoded === undefined ? mapped : undefined;
          answered.exact = exact;
          fromPart = answered;
        } else {
          // A part of something never saved stays on the part.
          pane = place.onScreenOrBackground();
          decoded = undefined;
        }
      }
      const held = paneState(pane);
      if (held === undefined) throw new AgentToolError(`${place.named} holds no bytes.`);
      if (fileThere !== undefined) {
        // The file and its size are the ones the window that has it open says.
        file = { kind: "disk", identity: fileThere };
      } else if (held.untitled || held.origin !== undefined) {
        file = { kind: "document", document: new WeakRef(held.document), name: held.name };
      } else {
        const identity = fileIdentityOf(pane) as FileIdentity;
        const entry = this.desk.background.entryOf(pane);
        file = {
          kind: "disk",
          identity: entry === undefined ? identity : { ...identity, path: entry.path },
        };
        root = this.desk.placeOf(pane);
      }
      if (rootElsewhere === undefined) size = held.document.size;
    }
    if (range !== undefined && size !== undefined && range[1] > size) {
      throw new AgentToolError(
        `The range ${halfOpenHexText(range[0], range[1])} runs past the end of the file, ` +
          `which is ${hexNumber(size)} bytes long.`
      );
    }
    if (
      range === undefined &&
      node === undefined &&
      decoded === undefined &&
      annotationPath(file) === undefined
    ) {
      throw new AgentToolError("Give the place: `offset`, or `node`.");
    }
    // Bytes of the file inside a LENV block stored encoded are read decoded, however the place was
    // given: by a node, or — as a survey's answers give it — by its addresses.
    const askRoot =
      rootElsewhere !== undefined
        ? (values: { [key: string]: Json }) => this.askElsewhere(rootElsewhere, values)
        : root === undefined
          ? undefined
          : (values: { [key: string]: Json }) => this.ask(root, values);
    if (
      decoded === undefined &&
      range !== undefined &&
      askRoot !== undefined &&
      file.kind === "disk"
    ) {
      decoded = await askRoot({ ask: "encodedPlace", range: [...range] }).then(
        (json) => toDecoded(decodedFromWire(json)),
        () => undefined
      );
    }
    if (site === undefined && askRoot !== undefined && file.kind === "disk") {
      site = await askRoot({
        ask: "site",
        ...(node === undefined ? {} : { node }),
        ...(range === undefined ? {} : { range: [...range] }),
        ...(decoded === undefined ? {} : { decoded: wireOf(decoded) }),
      }).then(siteFrom, () => undefined);
    }
    const annotation: AgentAnnotation = {
      id: claimAnnotationId(),
      file,
      range,
      node,
      title,
      note,
      decoded,
      relatedTo: related,
      site,
      author,
    };
    addAnnotation(annotation, notesPanelIsUp(workspaceStore.getSnapshot()));
    if (args.bool("reveal", false)) await this.show(annotation.id);
    const described = this.describe(annotation);
    if (fromPart === undefined || !isObject(described)) return described;
    return { ...described, from_part: fromPart };
  }

  /** The place that holds the file `identity` names whole: on screen first, else in the background. */
  private rootPlaceOf(identity: FileIdentity): AgentPlace | undefined {
    const places = this.desk.places().filter((place) => {
      const pane = place.pane;
      if (pane === undefined) return false;
      const own = fileIdentityOf(pane);
      if (own === undefined) return false;
      const entry = this.desk.background.entryOf(pane);
      return sameFile(entry === undefined ? own : { ...own, path: entry.path }, identity);
    });
    return places.find((place) => place.isOnScreen) ?? places[0];
  }

  /** A question of the annotations asked of the tree of `document`, in the window holding it. */
  private askElsewhere(document: string, values: { [key: string]: Json }): Promise<Json> {
    const others = this.desk.others;
    if (others === undefined) return Promise.reject(new AgentToolError(noSuchDocument(document)));
    return others.ask(document, "uefi_annotation", values);
  }

  /** A question of the annotations asked of `place`'s tree, where the tree is. */
  private async ask(place: AgentPlace, values: { [key: string]: Json }): Promise<Json> {
    const pane = place.onScreenOrBackground();
    await readyFirmware(pane);
    const response = await askUefiAgent(pane, {
      query: "uefi_annotation",
      values,
      answerBound: 1 << 20,
      contentVersion: place.document.contentGeneration,
    });
    if (response.error !== undefined) throw new AgentToolError(response.error);
    return withSitesNamed(pane, values, response.answer as Json);
  }

  /**
   * Where node `node` of `place` is — or the stretch `within` of its bytes: in the file, or in
   * what its compressed section decompresses to.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.nodePlace
   */
  private async nodePlace(
    place: AgentPlace,
    node: string,
    within: readonly [number, number] | undefined
  ): Promise<{
    range: readonly [number, number] | undefined;
    decoded: AnnotationDecoded | undefined;
    site: AnnotationSite | undefined;
  }> {
    const answer = (await this.ask(place, {
      ask: "nodePlace",
      node,
      ...(within === undefined ? {} : { within: [...within] }),
    })) as { range: [number, number] | null; decoded: Json; site: Json };
    return {
      range: answer.range === null ? undefined : [answer.range[0], answer.range[1]],
      decoded: toDecoded(decodedFromWire(answer.decoded)),
      site: siteFrom(answer.site),
    };
  }

  /**
   * The place `range` of part `pane` is in its own bytes, when the part is bytes of a file decoded
   * — a compressed section's body, a LENV block — opened from the file's own pane.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.partPlace
   */
  private async partPlace(
    pane: PaneId,
    range: readonly [number, number]
  ): Promise<AnnotationDecoded | undefined> {
    const origin = paneState(pane)?.origin;
    if (origin === undefined) return undefined;
    let ask: (values: { [key: string]: Json }) => Promise<Json>;
    if (origin.parent === undefined) {
      // A file another window holds is asked there.
      const parent = this.desk.elsewhere(this.desk.parentIdOf(origin) ?? "");
      if (parent === undefined || parent.part !== undefined || parent.file === undefined) {
        return undefined;
      }
      ask = (values) => this.askElsewhere(parent.id, values);
    } else {
      const parent = this.desk.placeOf(origin.parent);
      const parentState = paneState(origin.parent);
      if (
        parent === undefined ||
        parentState?.origin !== undefined ||
        parentState?.untitled !== false
      ) {
        return undefined;
      }
      ask = (values) => this.ask(parent, values);
    }
    const codec = origin.codec;
    try {
      if (codec instanceof UEFIPartCodec && codec.target.space.length > 0) {
        const answer = (await ask({
          ask: "spacePlace",
          space: [...codec.target.space],
        })) as { holder: string; codecs: (string | null)[] } | null;
        if (answer === null) return undefined;
        const start = codec.target.range?.start ?? 0;
        return {
          holder: answer.holder,
          source: origin.sourceRange,
          space: codec.target.space,
          range: [start + range[0], start + range[1]],
          codecs: answer.codecs.map((one) => one ?? L("Decompressed", { context: "part badge" })),
          xorKey: undefined,
        };
      }
      if (codec instanceof LenovoDMIBlockCodec && codec.encodes) {
        const holder = (await ask({
          ask: "blockAt",
          source: [...origin.sourceRange],
        })) as string | null;
        if (holder === null) return undefined;
        return {
          holder,
          source: origin.sourceRange,
          space: undefined,
          range,
          codecs: [codec.badge.text],
          xorKey: codec.key,
        };
      }
    } catch {
      // A file whose tree does not read: the place stays the part's bytes in the file.
    }
    return undefined;
  }

  // MARK: - remove_annotations

  private removeTool(): AgentTool {
    return agentTool({
      name: "remove_annotations",
      title: "Remove annotations",
      description:
        "Removes annotations: the ones named in `ids`, or every one on a `document` or a file `path`, " +
        "or — with `all` — every one. Relations to a removed annotation go with it.",
      inputSchema: AgentSchema.object({
        ids: AgentSchema.strings('The annotations to remove, e.g. ["a2", "a3"].'),
        document: AgentSchema.string("Remove every annotation on this document's file."),
        path: AgentSchema.string("Remove every annotation on this file."),
        all: AgentSchema.boolean("Remove every annotation."),
      }),
      annotations: { readOnly: false, destructive: false, idempotent: true },
      run: async (call) => jsonAnswer(this.removeNamed(call.arguments)),
    });
  }

  /** @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.removeTool */
  removeNamed(args: AgentArguments): Json {
    const ids = new Set(args.strings("ids"));
    const everything = args.bool("all", false);
    const file = this.fileFilter(args);
    if (ids.size === 0 && !everything && file === undefined) {
      throw new AgentToolError(
        "Name the annotations in `ids`, a `document` or a `path`, or pass `all: true`."
      );
    }
    const removed = removeAnnotations(
      (one) => everything || ids.has(one.id) || (file?.(one) ?? false)
    );
    if (ids.size > 0 && removed.length < ids.size) {
      const gone = new Set(removed);
      return { removed, not_found: [...ids].filter((id) => !gone.has(id)).sort() };
    }
    return { removed };
  }

  // MARK: - Going to an annotation

  /**
   * The place on screen that shows the annotation's file as a whole.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.place
   */
  /** The document of another window that is the annotation's file, if one is. */
  private documentElsewhere(annotation: AgentAnnotation): string | undefined {
    const file = annotation.file;
    if (file.kind !== "disk") return undefined;
    return this.desk.others
      ?.documents()
      .find(({ document }) => document.file !== undefined && sameFile(file.identity, document.file))
      ?.document.id;
  }

  placeOf(annotation: AgentAnnotation): AgentPlace | undefined {
    return this.desk.places().find((place) => {
      const pane = place.pane;
      if (!place.isOnScreen || pane === undefined) return false;
      const held = paneState(pane);
      if (held === undefined || held.origin !== undefined) return false;
      if (annotation.file.kind === "document") {
        return annotation.file.document.deref() === held.document;
      }
      // Another window's document is in no pane of this one.
      if (annotation.file.kind === "elsewhere") return false;
      const identity = fileIdentityOf(pane);
      return identity !== undefined && sameFile(annotation.file.identity, identity);
    });
  }

  /**
   * Brings the annotation's file forward — the pane that has it, or a free one — and goes to its
   * place: what a double-click on its card does, and `reveal`. A step of the navigation history.
   *
   * A place the UEFI tree knows is gone to the way the UEFI Structure panel's Contents search
   * results go to a match: in the file's own bytes as a click on a row does; in decompressed or
   * decoded bytes as a double-click does — a fragment panel of them, the place selected.
   *
   * A file no pane has is opened again the way File ▸ Open Recent opens one — by the handle it was
   * opened with, or in the desktop shell by its full path (`reopenFile`). A file no longer there is
   * said to be gone, as upstream's Notes window says it, and nothing else is: a file that is there
   * but could not be opened says why. It opens in a new window — a new tab in a browser — as
   * upstream opens it in a new tab, even where a pane of this window is free; that window goes to
   * the place.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.show
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.go
   * @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.show
   */
  async show(id: string, byPerson = false): Promise<void> {
    const annotation = allAnnotations().find((one) => one.id === id);
    if (annotation === undefined) return;
    // A card's double-click leaves the panel: Back in the tab goes to the panel again. An agent's
    // reveal leaves the place the person was on, whatever is up over it.
    const fromNotes = byPerson && notesPanelIsUp(workspaceStore.getSnapshot());
    const place = this.placeOf(annotation);
    if (place === undefined) {
      const name = annotationFileName(annotation.file);
      const reopened: Reopened =
        annotation.file.kind === "disk"
          ? await reopenFile(annotation.file.identity)
          : { kind: "unreachable" };
      switch (reopened.kind) {
        case "unreachable":
          showNotice("warning", [L("“%1$@” is not open.", name), L("Annotations")]);
          return;
        case "gone":
          showNotice("warning", [
            L("The file is not there"),
            L("“%1$@” has been moved or deleted since the annotation was made.", reopened.where),
          ]);
          return;
        case "failed":
          showNotice("warning", [L("Could not open file."), reopened.reason]);
          return;
        case "opened":
          break;
      }
      // A window of its own, which goes to the place: the window's second pane is for a
      // comparison, not for whatever file is asked for next.
      if (
        agentShell.openInNewWindow?.(reopened.file, { kind: "annotation", id: annotation.id }) !==
        true
      ) {
        showNotice("warning", [L("Could not open file."), L("A new window could not be opened.")]);
      }
      return;
    }
    const pane = place.onScreen();
    agentShell.bringForward?.(pane);
    if (annotation.range !== undefined && annotation.range[1] > place.document.size) return;
    if (fromNotes) recordStepFromNotes();
    else recordJump(pane);
    if (annotation.code !== undefined) {
      await this.openCode(annotation, pane);
      return;
    }
    const match = matchOf(annotation);
    // A file just opened has its tree still to read, and whether the place is a node — and how to
    // open it — is the tree's to say; the block or the section the place is in may sit in
    // branches nobody has opened, and a compressed one is decompressed to open it. Seconds on a
    // large image: the window says so, in a modal the person can cancel, and the place is gone to
    // once all of it is read. Without the wait the route was chosen before the tree was there,
    // and the file opened with no panel of the place.
    if (annotation.site !== undefined || annotation.decoded !== undefined) {
      const ids = [match?.node, match?.section].filter((one) => one !== undefined);
      const held = firmwareFor(pane);
      const roots = held?.status === "ready" ? held.roots : undefined;
      if (roots === undefined || ids.some((id) => firmwareNodeAt(roots, id) === undefined)) {
        let cancelled = false;
        const work = beginBlockingWork(L("Reading UEFI…"), () => {
          cancelled = true;
        });
        try {
          await readyFirmware(pane);
          if (!cancelled && ids.length > 0) await reachFirmwarePaths(pane, ids);
        } catch {
          // A tree that cannot be read leaves the bytes to go to, below.
        } finally {
          work.finish();
        }
        if (cancelled) return;
      }
    }
    // A file the tree reads as nothing but padding is no firmware: its place is shown in the dump
    // alone.
    const isFirmware =
      firmwareFor(pane)?.roots?.some((root) => root.kind !== "padding") === true ||
      annotation.decoded !== undefined;
    if (match !== undefined && isFirmware) {
      const surface = surfaceOf(pane);
      if (sessionOn(toolController.getSnapshot(), surface).activeIdentifier !== UEFI_STRUCTURE) {
        activate(UEFI_STRUCTURE, surface);
      }
      if (sessionOn(toolController.getSnapshot(), surface).boundPane !== pane) selectPane(pane);
      const link = await uefiPanelLink(pane);
      if (link !== undefined) {
        if (annotation.decoded !== undefined) await link.open(match);
        else await link.goTo(match);
        return;
      }
    }
    const range = annotation.range;
    if (range === undefined) return;
    await agentShell.reveal?.(pane, range[0], range[1], range[1] > range[0]);
  }

  /**
   * Opens a code annotation's place: the module's Code panel over its dump, at the function or
   * instruction — what a double-click on its card does. The tree is read first; a module in a
   * compressed volume may need its branch opened, and the window says so in a modal that can be
   * cancelled.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.openCode
   * @upstream-differs the module's bytes are read through the firmware worker and its analysis from
   * the app's index, as the UEFI panel's Open with Code reads them (`prepareCodeOpening`)
   */
  private async openCode(annotation: AgentAnnotation, pane: PaneId): Promise<void> {
    const code = annotation.code;
    const id = pathOfText(annotation.node);
    if (code === undefined || id === undefined) return;
    let cancelled = false;
    const work = beginBlockingWork(L("Opening the code…"), () => {
      cancelled = true;
    });
    try {
      try {
        await readyFirmware(pane);
        if (cancelled) return;
        await reachFirmwarePaths(pane, [id]);
      } catch {
        return;
      }
      const roots = firmwareFor(pane)?.roots;
      const node = roots === undefined ? undefined : firmwareNodeAt(roots, id);
      if (cancelled || roots === undefined || node === undefined) return;
      const analyses = codeAnalyses();
      let opening: Awaited<ReturnType<typeof prepareCodeOpening>>;
      try {
        opening = await prepareCodeOpening({
          node,
          roots,
          read: (space, range) => readSpaceBytes(pane, space, range),
          index: analyses.index,
          artifact: analyses.artifact,
        });
      } catch (error) {
        showNotice("warning", [
          error instanceof UEFICodeOpeningError
            ? failureText(error.failure).text
            : error instanceof Error
              ? error.message
              : String(error),
        ]);
        return;
      }
      if (cancelled) return;
      if (opening.manifest.module.sha256.hex !== code.module) {
        showNotice("warning", [
          failureText("changed").text,
          L("The note was made on other bytes of this module."),
        ]);
        return;
      }
      await openCodePart({
        parent: pane,
        name: opening.partName,
        source: opening.source,
        manifest: opening.manifest,
        artifact: opening.artifact,
        codec: codeOpeningCodec(opening),
        dependencies: opening.dependencies,
        location: AnnotationCode.location(code),
      });
    } finally {
      work.finish();
    }
  }

  // MARK: - annotations

  private annotationsTool(): AgentTool {
    return agentTool({
      name: "annotations",
      title: "List annotations",
      description:
        "The annotations made so far, oldest first — on every file, or on a `document` or a file " +
        "`path`: id, the file's `path` (and its `document` id while it is open), `range` and/or `node`, " +
        "`decoded` for a place in decompressed or decoded bytes, `title`, `note`, `related_to`, and " +
        '`author: "person"` for one the person made by hand. Pages: `limit` is a ceiling — a page also ' +
        'stops before the answer passes the size bound and then says `truncated: "size"`; pass `next` ' +
        "back as `after` until it is null. A page asked for after the list changed is refused.",
      inputSchema: AgentSchema.object({
        document: AgentSchema.string("Only the annotations on this document's file."),
        path: AgentSchema.string("Only the annotations on this file."),
        limit: AgentSchema.limit(50, 200),
        after: AgentSchema.after,
      }),
      annotations: READ_ONLY,
      run: async (call) => jsonAnswer(this.list(call.arguments)),
    });
  }

  /** @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.list */
  list(args: AgentArguments): Json {
    const filter = this.fileFilter(args);
    const chosen = allAnnotations().filter((one) => filter?.(one) ?? true);
    const limit = args.limit(50, 200);
    const described = chosen.map((one) => this.describe(one));
    const paging = new AgentPage(
      args,
      AgentPage.fingerprint([described]),
      "The annotations changed since that page; ask again without `after`."
    );
    return paging.answer(
      { total: chosen.length },
      "annotations",
      described.slice(paging.first, paging.first + limit),
      chosen.length,
      args.answerBound
    );
  }

  /**
   * The annotations on the file a `document` or a `path` names.
   *
   * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.fileFilter
   */
  private fileFilter(args: AgentArguments): ((annotation: AgentAnnotation) => boolean) | undefined {
    const path = args.optionalString("path");
    if (path !== undefined) {
      const wanted = this.dumpTools.filePath(path);
      return (one) => one.file.kind === "disk" && one.file.identity.path === wanted;
    }
    const id = args.optionalString("document");
    if (id === undefined) return undefined;
    const place = this.desk.placeNamed(id);
    const pane = place.onScreenOrBackground();
    const identity = fileIdentityOf(pane);
    return (one) =>
      one.file.kind === "document"
        ? one.file.document.deref() === place.document
        : one.file.kind === "disk" &&
          identity !== undefined &&
          sameFile(one.file.identity, identity);
  }

  // MARK: - Shapes

  /** @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.describe */
  describe(annotation: AgentAnnotation): Json {
    const entry: { [key: string]: Json } = { id: annotation.id, title: annotation.title };
    const path = annotationPath(annotation.file);
    if (path !== undefined) entry.path = path;
    else entry.file = annotationFileName(annotation.file);
    const place = this.placeOf(annotation);
    const document = place?.id ?? this.documentElsewhere(annotation);
    if (document !== undefined) entry.document = document;
    if (annotation.range !== undefined) {
      entry.range = rangeJson(annotation.range[0], annotation.range[1]);
    }
    if (annotation.node !== undefined) entry.node = annotation.node;
    if (annotation.decoded !== undefined) {
      entry.decoded = {
        node: annotation.decoded.holder,
        range: rangeJson(annotation.decoded.range[0], annotation.decoded.range[1]),
        codecs: [...annotation.decoded.codecs],
      };
    }
    if (annotation.site !== undefined) {
      entry.label = annotation.site.agentLabel ?? annotation.site.label;
    }
    const code = annotation.code;
    if (code !== undefined) {
      const described: { [key: string]: Json } = { module: code.moduleName, sha256: code.module };
      if (code.record !== undefined) {
        described.record = code.functionName;
      } else {
        described.function = code.functionName;
        described.entry = code.function;
      }
      if (code.address !== undefined) described.address = code.address;
      entry.code = described;
    }
    if (annotation.note !== "") entry.note = annotation.note;
    if (annotation.author === "person") entry.author = "person";
    if (annotation.relatedTo.length > 0) entry.related_to = [...annotation.relatedTo];
    return entry;
  }
}

/**
 * `source` with function `entry`'s code as the pane drawing the Code panel's screen has read it,
 * while that pane shows the same reading; `source` as it is otherwise. For the place of an
 * instruction only: its addresses and sizes do not change with the registry, its text may.
 */
function withPaneCode(
  source: CodeReadingsSource,
  panel: PaneId,
  entry: CodeAddress
): CodeReadingsSource {
  const code = paneState(panel)?.code;
  if (!showsCode(code)) return source;
  const drawn = codeScreenPane(code.screen);
  if (
    drawn === undefined ||
    drawn.isDisposed ||
    drawn.manifest.artifact.sha256.hex !== source.manifest.artifact.sha256.hex
  ) {
    return source;
  }
  const index = drawn.model.functionAt(entry);
  const read = index === undefined ? undefined : drawn.model.functions[index];
  if (read === undefined || CodeFunction.codeIsPending(read)) return source;
  return {
    ...source,
    artifact: {
      ...source.artifact,
      functions: source.artifact.functions.map((fn) => (fn.entry.equals(entry) ? read : fn)),
    },
  };
}

/** A decoded place from the worker, its codec words filled in where the tree had none. */
function toDecoded(wire: WireDecoded | undefined): AnnotationDecoded | undefined {
  if (wire === undefined) return undefined;
  return {
    ...wire,
    codecs: wire.codecs.map((one) => one ?? L("Decompressed", { context: "part badge" })),
  };
}

const wireOf = (decoded: AnnotationDecoded): Json => ({
  holder: decoded.holder,
  source: [...decoded.source],
  space: decoded.space === undefined ? null : [...decoded.space],
  range: [...decoded.range],
  codecs: [...decoded.codecs],
  xorKey: decoded.xorKey ?? null,
});

/**
 * The annotation's place as a Contents search match, for UEFI Structure to go to; nothing for a
 * place the tree does not name.
 *
 * @upstream ByteRipperApp/Agent/AgentAnnotationTools.swift#AgentAnnotationTools.match
 */
export function matchOf(annotation: AgentAnnotation): WireContentMatch | undefined {
  const node = pathOfText(annotation.node ?? annotation.site?.node);
  const decoded = annotation.decoded;
  const empty = new Uint8Array(0);
  if (decoded === undefined) {
    const range = annotation.range;
    if (node === undefined || range === undefined) return undefined;
    return { pattern: 0, space: [], range, node, excerpt: empty, excerptMatch: [0, 0] };
  }
  const holder = pathOfText(decoded.holder);
  if (decoded.space !== undefined) {
    return {
      pattern: 0,
      space: decoded.space,
      range: decoded.range,
      node,
      section: holder,
      excerpt: empty,
      excerptMatch: [0, 0],
    };
  }
  const range = annotation.range;
  if (range === undefined || decoded.xorKey === undefined) return undefined;
  return {
    pattern: 0,
    space: [],
    range,
    decodedXORKey: decoded.xorKey,
    node: holder,
    excerpt: empty,
    excerptMatch: [0, 0],
  };
}
