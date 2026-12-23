import type { AgentTool } from "@/core/agent/agentTool";
import type { AgentDesk } from "@/state/agent/agentDesk";
import { CodeReadings, type CodeReadingsWording } from "@/state/agent/codeReadings";
import { agentCatalogue } from "@/tools/uefi/agent/uefiAgentModule";

/**
 * A module's stored code analysis, as an agent's questions (`Design/CODE_ANALYSIS_CLIENT.md`,
 * stage 10): what to read, which modules of a dump have one, and — as its step comes (10c) — a
 * Code panel opened where the agent is pointing.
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
    // `live` and `unpublished_writes` come from the analysis server's Ghidra, which the main
    // process reaches with stage 10e (`GhidraRemote`); until then `code_query` leaves both out.
  }

  /**
   * The tools, in the order `tools/list` gives them: the readings', then `open_code`, which comes
   * with its own step (10c).
   *
   * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.tools
   */
  tools(): AgentTool[] {
    return this.readings.tools();
  }
}

/**
 * What the app's code tools say: they name its Code panels and `open_code`.
 *
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.wording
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
