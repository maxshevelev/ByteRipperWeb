import { type AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import {
  AgentCancelled,
  type AgentTool,
  AgentToolError,
  agentTool,
  type CancelSignal,
  jsonAnswer,
  VIEW,
} from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { CodeAddress, type CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import {
  artifactFunctionNamed,
  CodeLocation,
  functionContaining,
} from "@/core/codeAnalysis/codeLocation";
import type { AnalysisManifest } from "@/core/codeAnalysis/models";
import { type AgentDesk, type AgentPlace, noSuchDocument } from "@/state/agent/agentDesk";
import { agentShell } from "@/state/agent/agentShell";
import {
  CodeReadings,
  type CodeReadingsSource,
  type CodeReadingsWording,
} from "@/state/agent/codeReadings";
import { codeScreenPane, showsCode, tabCodeScreen } from "@/state/codeScreen";
import { openCodePart } from "@/state/openLinkedPart";
import { isSlot, type PaneId, paneState, workspaceStore } from "@/state/workspaceStore";
import { codeAnalyses } from "@/tools/codeAnalysisSource";
import { agentCatalogue } from "@/tools/uefi/agent/uefiAgentModule";
import { codeOpeningCodec, failureText } from "@/tools/uefi/uefiCodeOpening";
import type { CodePaneController } from "@/ui/code/codePaneController";
import { paneFor } from "@/ui/code/codeScreenWiring";

/**
 * A module's stored code analysis, as an agent's questions (`Design/CODE_ANALYSIS_CLIENT.md`,
 * stage 10): what to read, which modules of a dump have one, and a Code panel opened where the
 * agent is pointing.
 *
 * The analysis is read from the store the desktop shell's client mirrors, keyed by the module's
 * bytes — a Code panel need not be open. The same typed artifact the panel reads: no second parse,
 * and no Ghidra on the agent's side.
 *
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.desk
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.readings
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.init
 */
export class AgentCodeTools {
  private readonly desk: AgentDesk;
  /** `code_query` and `code_modules`, with the app's words for them. */
  readonly readings: CodeReadings;

  constructor(desk: AgentDesk) {
    this.desk = desk;
    this.readings = new CodeReadings(this.desk, AGENT_CODE_WORDING, agentCatalogue);
    // `live` and `unpublished_writes`, from the Ghidra the setting names: the analysis server's,
    // asked by the main process, which holds the server and its token. Where the app has no
    // server to ask, the question throws, and `code_query` leaves both out.
    this.readings.liveState = (module, signal) => {
      const ask = codeAnalyses().ghidraLive;
      if (ask === undefined) return Promise.reject(new Error("No analysis server to ask."));
      return ask(module, signal);
    };
  }

  /**
   * The tools, in the order `tools/list` gives them: the readings', then `open_code`.
   *
   * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.tools
   */
  tools(): AgentTool[] {
    return [...this.readings.tools(), this.openTool()];
  }

  /** @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.openTool */
  private openTool(): AgentTool {
    return agentTool({
      name: "open_code",
      title: "Open a module's code",
      description:
        "Opens the Code panel of a module — its functions, ASM and C beside its bytes — over the " +
        "dump, at a `function` or an instruction `address` when given, and brings it forward: what " +
        "the person's Open with Code does. Give the dump `document` and the image `node` " +
        "(`code_modules`), or a Code panel as `document` to move it to another place. `view` " +
        "chooses the side the reader lands on: `c` for the decompiled listing, `asm` for the " +
        "assembly. A panel of the same module already open is raised rather than opened twice. " +
        "Answers the panel's `document` id, which `code_query` reads.",
      inputSchema: AgentSchema.object({
        document: AgentSchema.string("The dump, or a Code panel. Default: the focused one."),
        node: AgentSchema.string("The module's PE32/TE image node in the dump."),
        function: AgentSchema.string("A function name or Ghidra entry address to open at."),
        address: AgentSchema.string("Or an instruction's Ghidra address to open at."),
        view: AgentSchema.string(
          'Which side to show: "c" for the decompiled listing, ' +
            '"asm" for the assembly. Default: the panel keeps the side it has.'
        ),
      }),
      annotations: VIEW,
      run: async (call) => jsonAnswer(await this.open(call.arguments, call.signal)),
    });
  }

  /**
   * The analysis a call is about: `CodeReadings.source`, which `annotate` on code reads too.
   *
   * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.source
   */
  source(args: AgentArguments): Promise<CodeReadingsSource> {
    return this.readings.source(args);
  }

  /** @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.place */
  private place(args: AgentArguments): AgentPlace {
    return this.desk.placeNamed(args.optionalString("document"));
  }

  // MARK: - open_code

  /**
   * Opens the Code panel `args` names, or moves the one it is, and answers once the code is there.
   *
   * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.open
   * @upstream-differs a panel's code pane is made from the part's bytes where none draws it yet
   * (`codePaneOf`), as upstream's exists with the panel; the waits end when the panel closes or the
   * call is withdrawn (`whileOpen`); a panel moved by a second opening asked at once goes to this
   * call's place too
   */
  private async open(args: AgentArguments, signal: CancelSignal): Promise<Json> {
    const place = this.place(args);
    const pane = place.onScreen();
    const showingC = wantedC(args);
    // A Code panel already: move it. A slot's screen is one only while the tab shows it — not
    // while a comparison is open.
    const code = paneState(pane)?.code;
    const panes = workspaceStore.getSnapshot().panes;
    if (showsCode(code) && (!isSlot(pane) || tabCodeScreen(panes) === pane)) {
      const screen = code.screen;
      const view = await whileOpen(codePaneOf(pane), pane, place.id, signal);
      const location = this.location(args, screen.artifact);
      if (location !== undefined) {
        await whileOpen(view.readCode(location), pane, place.id, signal);
        confirm(location, view);
        view.goTo(location);
      }
      if (showingC !== undefined) view.showDecompiledC(showingC);
      agentShell.bringForward?.(pane);
      const answer = openAnswer(place.id, screen.manifest, view);
      answer.view = view.showsC ? "c" : "asm";
      return answer;
    }
    const node = args.optionalString("node");
    if (node === undefined) {
      throw new AgentToolError(
        `Give the module's image \`node\` in ${place.named} — \`code_modules\` lists them — ` +
          "or a Code panel as `document`."
      );
    }
    const opening = await this.readings.opening(node, place);
    const location = this.location(args, opening.artifact);
    agentShell.bringForward?.(pane);
    const part = await openCodePart({
      parent: pane,
      name: opening.partName,
      source: opening.source,
      manifest: opening.manifest,
      artifact: opening.artifact,
      codec: codeOpeningCodec(opening),
      dependencies: opening.dependencies,
      location,
    });
    const opened = part === undefined ? undefined : this.desk.placeOf(part);
    if (part === undefined || opened === undefined) {
      throw new AgentToolError(`The Code panel could not be opened over ${place.named}.`);
    }
    const openedView = await whileOpen(codePaneOf(part), part, opened.id, signal);
    if (location !== undefined) {
      await whileOpen(openedView.readCode(location), part, opened.id, signal);
      confirm(location, openedView);
      // Another opening of the same panel asked at once may have taken it elsewhere.
      if (!standsAt(openedView, location)) openedView.goTo(location);
    }
    if (showingC !== undefined) openedView.showDecompiledC(showingC);
    const answer = openAnswer(opened.id, opening.manifest, openedView);
    answer.node = node;
    answer.view = openedView.showsC ? "c" : "asm";
    return answer;
  }

  /**
   * The place `function` or `address` names in `artifact`; nothing when neither is given. An
   * unknown one is refused, not skipped.
   *
   * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.location
   */
  location(args: AgentArguments, artifact: CodeArtifact): CodeLocation | undefined {
    let fn: CodeAddress | undefined;
    let address: CodeAddress | undefined;
    const name = args.optionalString("function");
    if (name !== undefined) {
      const found = artifactFunctionNamed(artifact, name);
      if (found === undefined) {
        throw new AgentToolError(
          `No function "${name}" in this analysis. \`code_query\` lists them.`
        );
      }
      fn = found.entry;
    }
    const text = args.optionalString("address");
    if (text !== undefined) {
      const at = CodeAddress.fromHex(text);
      const holder = at === undefined ? undefined : functionContaining(artifact, at);
      if (at === undefined || holder === undefined) {
        throw new AgentToolError(
          `No instruction at ${text} in this analysis: give an address \`code_query\` ` +
            'lists under "instructions".'
        );
      }
      if (fn !== undefined && !fn.equals(holder.entry)) {
        throw new AgentToolError(`${text} is in ${holder.name}, not in the function given.`);
      }
      address = at;
    }
    const location: CodeLocation = { function: fn, address };
    return CodeLocation.isEmpty(location) ? undefined : location;
  }
}

/**
 * The code pane of the Code panel or the tab's code screen `pane` shows: the one drawing it, or one
 * made now from the part's bytes, which the view joins when it draws the panel. A read of the
 * bytes that fails is refused in the opening's words.
 *
 * @upstream ByteRipperApp/Window/MainViewController+CodeScreen.swift#MainViewController.codePaneView
 * @upstream-differs upstream's pane is made with the panel; here the view makes it as it draws
 * the panel, so one not drawn yet is made here (`paneFor`) and the view takes it up
 */
async function codePaneOf(pane: PaneId): Promise<CodePaneController> {
  const held = paneState(pane);
  const code = held?.code;
  if (held === undefined || !showsCode(code)) throw new AgentToolError("The document is not open.");
  const drawn = codeScreenPane(code.screen);
  if (drawn !== undefined) return drawn;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await held.document.read(0, held.document.size));
  } catch {
    throw new AgentToolError(failureText("unreadableBytes").textIn("en"));
  }
  // The screen as it is now: a new reading may have replaced it, or the view drawn it, meanwhile.
  const now = paneState(pane)?.code;
  if (!showsCode(now)) throw new AgentToolError("The document is not open.");
  // One the view drew while the bytes were read is the view's, tied to its seams: taking it through
  // `paneFor` would tie it to the agent's instead, and a move after would no longer scroll the dump.
  const drawnNow = codeScreenPane(now.screen);
  if (drawnNow !== undefined) return drawnNow;
  return paneFor(now.screen, bytes, {
    pane,
    origin: paneState(pane)?.origin,
    // Until the view joins it, a selection goes to the part's dump as the view's would.
    onSelectRange: (range) => void paneState(pane)?.typing.setSelection(range.start, range.end),
    onPointBytes: (range) => void paneState(pane)?.typing.setSelection(range.start, range.end),
    onRevealRange: () => undefined,
  });
}

/** How often a wait looks whether its call was withdrawn. */
const LOOK_EVERY_MILLISECONDS = 100;

/**
 * `work`, ended early when the panel `pane` closes — refused as a document no longer open — or the
 * call is withdrawn. Nothing it listened to is left behind.
 *
 * @web-only upstream's view outlives its panel's closing, and its task's cancellation ends a wait
 */
function whileOpen<T>(
  work: Promise<T>,
  pane: PaneId,
  id: string,
  signal: CancelSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const end = () => {
      done = true;
      stop();
      clearInterval(looking);
    };
    const check = () => {
      if (done) return;
      if (signal.aborted) {
        end();
        reject(new AgentCancelled());
      } else if (!showsCode(paneState(pane)?.code)) {
        end();
        reject(new AgentToolError(noSuchDocument(id)));
      }
    };
    const stop = workspaceStore.subscribe(check);
    const looking = setInterval(check, LOOK_EVERY_MILLISECONDS);
    check();
    work.then(
      (value) => {
        if (done) return;
        end();
        // Answered as it closed: the closing is what the caller is told.
        if (!showsCode(paneState(pane)?.code)) reject(new AgentToolError(noSuchDocument(id)));
        else resolve(value);
      },
      (error: unknown) => {
        if (done) return;
        end();
        reject(error);
      }
    );
  });
}

/** Whether `view` stands at `location`: its instruction, or else its function. */
function standsAt(view: CodePaneController, location: CodeLocation): boolean {
  if (location.address !== undefined) {
    return view.selectedInstruction?.address.equals(location.address) === true;
  }
  return (
    location.function === undefined ||
    view.selectedFunction?.entry.equals(location.function) === true
  );
}

/**
 * An address the index could only place in a function, checked once that function's code is here.
 *
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.confirm
 */
function confirm(location: CodeLocation, view: CodePaneController): void {
  const address = location.address;
  if (address === undefined || !view.holdsNoInstruction(address)) return;
  throw new AgentToolError(
    view.isWaitingForCode(address)
      ? `The code at ${address.description} cannot be read now: the analysis store does not give it.`
      : `No instruction at ${address.description} in this analysis: give an address \`code_query\` lists under "instructions".`
  );
}

/**
 * `view` as `true` for the decompiled C side, `false` for the assembly; nothing when the call
 * does not name one and the panel keeps its own.
 *
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.wantedC
 */
function wantedC(args: AgentArguments): boolean | undefined {
  const text = args.optionalString("view");
  if (text === undefined) return undefined;
  switch (text.toLowerCase()) {
    case "c":
      return true;
    case "asm":
      return false;
    default:
      throw new AgentToolError(`\`view\` is "c" or "asm", not "${text}".`);
  }
}

/** @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.openAnswer */
function openAnswer(
  document: string,
  manifest: AnalysisManifest,
  view: CodePaneController | undefined
): { [key: string]: Json } {
  const answer: { [key: string]: Json } = {
    document,
    module: manifest.module.name,
    recipe: manifest.recipe.id,
  };
  const fn = view?.selectedFunction;
  if (fn !== undefined) {
    answer.function = fn.name;
    answer.entry = fn.entry.description;
  }
  const instruction = view?.selectedInstruction;
  if (instruction !== undefined) answer.address = instruction.address.description;
  return answer;
}

/**
 * What the app's code tools say: they name its Code panels and `open_code`.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings+AppWording.swift#CodeReadings.Wording.app
 */
export const AGENT_CODE_WORDING: CodeReadingsWording = {
  query:
    "Read a module's stored code analysis. The module is the Code panel or tab given as " +
    "`document`; or a PE32/TE image `node` of a dump (`code_modules` lists the ones with an " +
    "analysis), its bytes hashed to find the analysis; or a `module` SHA-256, read from the " +
    'store alone. No panel needs to be open. `what` picks the list (default "functions"): ' +
    '"functions"; one function\'s "instructions" (paged: `limit`, then `next` as `after`, ' +
    'until it is null) or decompiled "c"; a function\'s callers and callees ' +
    '("references"); the instructions that "uses" an address — who calls a function, ' +
    'jumps to a label, or reads a global or a string; "strings"; "symbols", the named ' +
    'data — GUIDs, service tables, interfaces; or "post_codes", the values written to port ' +
    "0x80 (what a POST card shows), each at the call that supplies it, with the functions it " +
    "passes through (`via`) — `search` narrows by value — and, last, the writes whose value " +
    "or port the code does not say (`unresolved`). From the code index the store keeps with " +
    'the analysis — no function\'s code is read: "usages" of a `name` (a function, a global, ' +
    "a type, a constant, `Type.field` or `Function:local`), each place a function or a node " +
    "with its line and text, by kind — defined, called_by, written_by, read_by, used_by — " +
    'with `counts`; its "definition"; and "nodes", the module\'s types, tables, groups of ' +
    "variables and peripherals as C, listed, or one node's C by `name`. A function's " +
    "`name_source` says where its name came from: DEFAULT is Ghidra's FUN_ placeholder, " +
    "ANALYSIS a name the UEFI pass read from the module (`name_reason` says from what), " +
    "IMPORTED the image's own. `review_level` is how far the review has got — full, partial, " +
    "decompiled, library or no_body; null in an analysis made before it was recorded — and " +
    "`review_gaps` what keeps it from full: name, plate, comments, params, locals, c (a body " +
    "that did not decompile), as the last publish recorded them, so a write shows in them " +
    'only at the next publish; `text: "registry"` on a row or a C says it reads as its ' +
    "registry entry (`text_unavailable` when its entry could not be read), and " +
    "`publisher_addresses` lists names there that still carry the address of the module the " +
    "entry came from; `full` is a mechanical bar on those fields, not a judgement of the " +
    "function: it does not look at a comment on data, at a placeholder on a register or " +
    "`HASH` (that is `temporaries`), or at whether a type is right; `temporaries` the " +
    "placeholder names its C still prints (uVar1, in_ECX), reported only: not a gap, and a " +
    "library function can hold them, so a clean row does not mean the locals are named; a " +
    "library function's `library_kind` whose library it is — edk2, amd (AGESA) or intel " +
    "(FSP/RC) — and `library_entry`, the registry entry a link reads from: `id` and " +
    '`version`; null for a function of the module. `text: "registry"` says the name, ' +
    'signature and C are the entry\'s. The answer to `what: "functions"` also carries ' +
    "`library`: how many `links` the module holds, of each kind (`edk2`, `amd`, `intel`), how " +
    "many entries hold this module's body as their source (`installed`), and how many still " +
    "print a placeholder name (`with_temporaries`). `live` says whether an owner has this " +
    "module's program open — the `ghidra_*` tools read that program, `code_query` reads the " +
    "stored analysis — and, while it does, `unpublished_writes` whether the program holds " +
    "writes the store has not got: publish to bring them across. Addresses come twice: " +
    "`entry`/`address` is Ghidra's virtual address, `offset` the same byte's offset in the " +
    "module, the number the hex view shows (none when read by `module` alone). To show the " +
    "person a function, `open_code`; to leave a note on it, `annotate` with `function`. These " +
    "are stored observations, not a live disassembly; the C is Ghidra's reading of the " +
    "instructions, not the source. `interfaces` is what it installs, locates and is notified " +
    "of, as `code_modules` gives it. `origin` is whose code the module is, as its review set " +
    "it (`ghidra_describe`'s `origin`).",
  modules:
    "The PE32/TE modules of a dump that have a stored code analysis: their image `node`, " +
    "name, the analyses (`recipes`, newest first), how many functions the newest found, and " +
    "`origin`, whose code the module is as its review set it (`category`, `confidence`, " +
    "`vendor`; null while unset); `interfaces`, what the module installs, locates and is " +
    "notified of as its review recorded it (`ghidra_set_interfaces`: `installs`, `locates`, " +
    "`notifies`, each null while unanswered, and `unanswered`; null while it has recorded " +
    "none); and `depex`, the dependency expression of the FFS file that holds the image, read " +
    "from the dump (`expression`, `guids`; null where the file has none). The modules are " +
    "found by their bytes — the same module in another dump has the same analysis — including " +
    "those inside compressed sections, which are opened for it: seconds on a large image the " +
    "first time. Read one with `code_query`, show it with `open_code`. The list comes in " +
    "pages, in tree order, `total` modules in all: at most `limit` on a page, fewer when the " +
    "answer would pass its size bound; pass `next` back as `after` until it is null.",
  queryDocument: "A Code panel or tab, or the dump the module is in. Default: the focused one.",
  modulesDocument: "The dump. Default: the focused one.",
  missingNode: (named) =>
    `${named} is not a Code panel. Give the module's image \`node\` in it — ` +
    "`code_modules` lists the ones with an analysis — or a `module` SHA-256.",
};
