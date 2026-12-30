import {
  type AgentTool,
  refuseMalformedValues,
  refuseUnknownArguments,
} from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";

/**
 * The tools an account's level gives an agent that asks through the app, in the server's word:
 * `none`, no tool that gives an agent code; `reading`, published analyses, read, and the reports
 * about tools; `review`, every one.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.AgentTools
 */
export type AgentToolsLevel = "none" | "reading" | "review";

/**
 * Which of the tools that show code an agent is given through the app (upstream's
 * `Design/SERVER_ACCOUNTS.md` §8, "What an agent sees through the app"). The list is a
 * convenience: the server checks every call that reaches it.
 *
 * - `local`: no server named, the analyses copied to this machine;
 * - `unknown`: a server that has never said what the account may use;
 * - `told`: the server's word;
 * - `earlier`: a server from before it said so: everything, as then.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess
 * @upstream-differs plain data beside functions: the word is heard by the code-analysis client and
 * used by the agent service and the pages, each in a program of its own
 */
export type AgentAccess =
  | { readonly kind: "local" | "unknown" | "earlier" }
  | { readonly kind: "told"; readonly tools: AgentToolsLevel };

const LEVELS: ReadonlySet<string> = new Set(["none", "reading", "review"]);

/**
 * What a server's `hello` says; a word this build does not know gives nothing, and none at all
 * is an earlier server's.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.init
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/ServedStoreProtocol.swift#ServedStoreProtocol.AgentTools.init
 */
export function accessForWord(word: string | undefined): AgentAccess {
  if (word === undefined) return { kind: "earlier" };
  return { kind: "told", tools: LEVELS.has(word) ? (word as AgentToolsLevel) : "none" };
}

export const sameAccess = (one: AgentAccess, two: AgentAccess): boolean =>
  one.kind === two.kind &&
  (one.kind !== "told" || one.tools === (two as { readonly tools?: unknown }).tools);

/**
 * The tools of the code, by the form of the name, so that a new one is left out until `given`
 * holds it. Any other tool is the app's own and is always listed.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.isOfCode
 */
const isOfCode = (name: string): boolean =>
  name.startsWith("ghidra_") ||
  name.startsWith("code_") ||
  name.startsWith("description_") ||
  name.endsWith("_registry");

/** @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.registries */
const REGISTRIES = ["library_registry", "guid_registry", "register_registry"];

/**
 * The tools of the code that are given; undefined for all. Named one by one: a new tool is a
 * reader's only when it is put here.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.given
 */
function given(access: AgentAccess): ReadonlySet<string> | undefined {
  switch (access.kind) {
    case "earlier":
      return undefined;
    case "told":
      switch (access.tools) {
        case "review":
          return undefined;
        case "reading":
          return new Set([
            ...REGISTRIES,
            "code_query",
            "code_modules",
            "code_catalog",
            "ghidra_report_issue",
            "ghidra_issues",
            "ghidra_issue_confirm",
          ]);
        case "none":
          return new Set([...REGISTRIES, "code_modules", "code_catalog"]);
      }
      break;
    case "unknown":
      return new Set([...REGISTRIES, "code_modules"]);
    case "local":
      return new Set([...REGISTRIES, "code_query", "code_modules"]);
  }
}

/**
 * Whether the review kit is offered: it describes a review's tools.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.offersKit
 */
export const offersKit = (access: AgentAccess): boolean =>
  access.kind === "earlier" || (access.kind === "told" && access.tools === "review");

/** A schema's members, or none. */
const members = (value: Json | undefined): { readonly [key: string]: Json } =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as { readonly [key: string]: Json })
    : {};

/**
 * `tools` as this access lists them: those left out gone, and the words of the others without
 * their names.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.tools
 */
export function accessTools(access: AgentAccess, tools: readonly AgentTool[]): AgentTool[] {
  const named = given(access);
  if (named === undefined) return [...tools];
  return tools
    .filter((tool) => !isOfCode(tool.name) || named.has(tool.name))
    .map((tool) => {
      const schema = members(tool.inputSchema);
      let properties = { ...members(schema.properties) };
      let description = tool.description;
      if (tool.name === "library_registry" && !named.has("code_query")) {
        // An entry's code and comments are what the level does not give.
        const { part: _part, verbose: _verbose, body: _body, ...rest } = properties;
        properties = rest;
        description = replacing(LIBRARY_PARTS, description);
      }
      description = replacing(WORDS_OF_REVIEW, description);
      if (!named.has("code_query")) description = replacing(WORDS_OF_READING, description);
      properties = Object.fromEntries(
        Object.entries(properties).map(([name, property]) => {
          const text = members(property).description;
          return typeof text === "string"
            ? [name, { ...members(property), description: replacing(WORDS_OF_REVIEW, text) }]
            : [name, property];
        })
      );
      const inputSchema: Json = { ...schema, properties };
      return {
        ...tool,
        description,
        inputSchema,
        // A call is held to the schema: what is gone from it is refused. Checked here, the tool
        // itself holding a call to the schema it was made with.
        run: async (call) => {
          refuseUnknownArguments(call.arguments, tool.name, inputSchema);
          refuseMalformedValues(call.arguments, tool.name, inputSchema);
          return tool.run(call);
        },
      };
    });
}

/**
 * Why the tool is not listed, in the same words whether it ever was; undefined for a tool that is
 * given and for a name no tool has.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.refusal
 */
export function accessRefusal(
  access: AgentAccess,
  name: string,
  among: ReadonlySet<string>
): string | undefined {
  const named = given(access);
  if (named === undefined || !among.has(name) || !isOfCode(name) || named.has(name)) {
    return undefined;
  }
  switch (access.kind) {
    case "told":
      return access.tools === "reading"
        ? `${name} is not available: the account on the analysis server lets an agent read published analyses ` +
            "and change none (level `analyse`). The server's administrator gives the level `review`."
        : `${name} is not available: the account on the analysis server gives an agent no code (level \`read\`). ` +
            "The server's administrator gives another level.";
    case "unknown":
      return `${name} is not available: the analysis server has not been reached yet, so what the account may use is not known.`;
    case "local":
      return `${name} is not available: no analysis server is named in Settings ▸ Code Analysis.`;
    case "earlier":
      return undefined;
  }
}

// MARK: - Words

type Words = readonly (readonly [string, string])[];

/** @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.replacing */
const replacing = (words: Words, text: string): string =>
  words.reduce((now, [from, to]) => now.replaceAll(from, () => to), text);

/**
 * Phrases that name a review's tools, and what stands there without them.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.wordsOfReview
 */
const WORDS_OF_REVIEW: Words = [
  [
    " — the `ghidra_*` tools read that program, `code_query` reads the stored analysis — and,",
    ", whose writes are not in this answer — and,",
  ],
  [": publish to bring them across", ""],
  [" (`ghidra_describe`'s `origin`)", ""],
  [" (`ghidra_set_interfaces`: `installs`", " (`installs`"],
  [
    " a GUID it does not hold is added with `ghidra_guid_add` where the server offers it.",
    " a GUID it does not hold has no agreed name yet.",
  ],
  [
    " A publish takes a review's `ghidra_library_candidate` functions here, and a module then holds a link.",
    "",
  ],
  ['e.g. "ghidra_rename_variable"', 'e.g. "code_query"'],
  [", as `ghidra_modules` lists it", ", as `code_modules` lists it"],
];

/**
 * And those that name `code_query`.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.wordsOfReading
 */
const WORDS_OF_READING: Words = [
  [" Read one with `code_query`, show it with `open_code`.", " Show one with `open_code`."],
  [", which `code_query` reads", ""],
];

/** @upstream Packages/AgentDocuments/Sources/AgentDocuments/AgentAccess.swift#AgentAccess.libraryParts */
const LIBRARY_PARTS: Words = [
  [
    "The rest of the review is read apart: `function_parts` says how large each part is, and `part` reads one — " +
      "`c`, the recorded function's C, whole; `comments` (step comments by offset from the entry), `locals` (by storage), " +
      "`constants`, `c_sites`, `instructions`, `c_spans` and `c_fields` paged. `verbose: true` answers the review with " +
      "everything but `instructions`, `c_spans` and `c_fields`. ",
    "`function_parts` says how large the rest of the review is. ",
  ],
];
