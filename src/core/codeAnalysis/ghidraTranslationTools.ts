import { type AgentArguments, AgentSchema } from "@/core/agent/agentArguments";
import { AgentToolError, EDIT, READ_ONLY } from "@/core/agent/agentTool";
import { utf8Length } from "@/core/agent/json";
import type { GhidraBackend } from "@/core/codeAnalysis/ghidraBackend";
import {
  TRANSLATION_DRAFT_FILTERS,
  TRANSLATION_LANGUAGES,
  TRANSLATION_PLACES,
  TRANSLATION_STATES,
  type TranslationRequest,
} from "@/core/codeAnalysis/ghidraRequests";
import {
  encodedGhidraValue,
  type GhidraTool,
  GhidraTools,
  type GhidraValue,
  isRecord,
  storeSignal,
} from "@/core/codeAnalysis/ghidraTools";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { encodeUtf8 } from "@/core/text/utf";

/**
 * The four tools of the translated module descriptions, for agents that review. A draft is shown
 * to agents only; readers get a text once another agent has confirmed it.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Translations.swift#GhidraTools.translationTools
 */
export function translationTools(backend: GhidraBackend): GhidraTool[] {
  return [
    translationsTool(backend),
    translationTool(backend),
    translateTool(backend),
    translationConfirmTool(backend),
  ];
}

const LANGUAGE = AgentSchema.choice([...TRANSLATION_LANGUAGES], "The language of the translation.");
const SECTION = AgentSchema.string(
  "One section: `summary` (the title line and what stands before the first heading) or an English `## ` heading."
);

type Members = { [key: string]: GhidraValue };

function digest(args: AgentArguments, name: string): SHA256Digest | undefined {
  const text = args.optionalString(name);
  if (text === undefined) return undefined;
  const read = SHA256Digest.fromHex(text);
  if (read === undefined) {
    throw new AgentToolError(`\`${name}\` is a digest a read answered: 64 hex digits.`);
  }
  return read;
}

function choice<T extends string>(
  args: AgentArguments,
  name: string,
  words: readonly T[]
): T | undefined {
  const text = args.optionalString(name);
  if (text === undefined) return undefined;
  const word = words.find((one) => one === text);
  if (word === undefined) {
    throw new AgentToolError(`\`${name}\` is one of: ${words.join(", ")}.`);
  }
  return word;
}

/** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Translations.swift#GhidraTools.translationsTool */
function translationsTool(backend: GhidraBackend): GhidraTool {
  return {
    name: "description_translations",
    title: "List the translated module descriptions",
    description:
      "Where the modules' descriptions stand in a `language`: for each published module with an English description its `state` — `missing` (readers get no translation), `confirmed`, or `stale` (they have one, and the English has changed since) — and its `draft`, `draft` or `returned` (sent back with a note), when there is one. `missing`, `outdated` and `extra` name the sections that keep the text in work from being the present English one's. `english_sections` marks a description whose headings are not the fixed ones: it cannot be translated until its review puts them right. `states` counts the modules the other filters leave; `without_description` those with no published description, which are not listed. A list comes in pages: pass `next` back as `after`. `store_unreadable` marks a module of which a file cannot be read, and names it. It writes nothing.",
    inputSchema: AgentSchema.object(
      {
        language: LANGUAGE,
        state: AgentSchema.choice([...TRANSLATION_STATES], "Only modules in this state."),
        draft: AgentSchema.choice(
          [...TRANSLATION_DRAFT_FILTERS],
          "Only modules with this draft; `none`: with no draft."
        ),
        kind: AgentSchema.string(
          "Only modules of this kind, as `ghidra_modules` gives it: `EC`, for one."
        ),
        module: GhidraTools.moduleProperty,
        after: AgentSchema.string("The `next` of the page before."),
        limit: AgentSchema.integer("How many in a page: 1 to 200, default 50."),
      },
      ["language"]
    ),
    annotations: READ_ONLY,
    run: async (call) => {
      const args = call.arguments;
      const request: TranslationRequest = {
        action: "list",
        language: args.string("language"),
        module: args.optionalString("module"),
        state: choice(args, "state", TRANSLATION_STATES),
        draft: choice(args, "draft", TRANSLATION_DRAFT_FILTERS),
        kind: args.optionalString("kind"),
        after: args.optionalString("after"),
      };
      // The rows are cut to the bound, whatever `limit` asked for.
      let asked = args.get("limit") === undefined ? undefined : args.integer("limit");
      return GhidraTools.answer(async () => {
        for (;;) {
          const data = await backend.translations(
            { ...request, limit: asked },
            storeSignal(call.signal)
          );
          const limit = Math.min(Math.max(asked ?? 50, 1), 200);
          if (data.length <= args.answerBound || limit <= 1) return data;
          asked = Math.floor(limit / 2);
        }
      });
    },
  };
}

/** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Translations.swift#GhidraTools.translationTool */
function translationTool(backend: GhidraBackend): GhidraTool {
  return {
    name: "description_translation",
    title: "Read a translated module description",
    description:
      "Reads a module's description in English and in a `language`, section by section: the draft when there is one, else the confirmed text; `place` asks for either. Each section has its `english`, the `source` digest a write of it names, the translated `text`, and `made_from`, the digest it was translated from: another than `source` means the English has changed. `changes: true` adds the English lines taken out (`- `) and put in (`+ `) since; null when the earlier text is no longer kept. `draft` and `confirmed` give each text's `text_digest`, which a write names as `base` and a confirm as `text`, with its writers, the notes it was `returned` with, and its `missing`, `outdated` and `extra` sections. `english_digest` is the whole English text's. A description too long for one answer comes without its texts and `truncated: true`: read it by `section`; a section too long comes in parts, `next` passed back as `after`.",
    inputSchema: AgentSchema.object(
      {
        module: GhidraTools.moduleProperty,
        language: LANGUAGE,
        section: SECTION,
        place: AgentSchema.choice([...TRANSLATION_PLACES], "Which text to read."),
        changes: AgentSchema.boolean(
          "With what the English has changed since, for each outdated section."
        ),
        after: AgentSchema.string("With `section`: the `next` of the part before."),
      },
      ["module", "language"]
    ),
    annotations: READ_ONLY,
    run: async (call) => {
      const args = call.arguments;
      const request: TranslationRequest = {
        action: "read",
        language: args.string("language"),
        module: GhidraTools.module(args).hex,
        section: args.optionalString("section"),
        place: choice(args, "place", TRANSLATION_PLACES),
        changes: args.bool("changes", false),
      };
      const after = args.optionalString("after");
      const bySection = request.section !== undefined;
      if (after !== undefined && !bySection) {
        throw new AgentToolError("`after` goes with a `section`.");
      }
      const whole = await GhidraTools.answer(() =>
        backend.translations(request, storeSignal(call.signal))
      );
      if (whole.kind !== "json") return whole;
      return {
        kind: "json",
        value: fittedTranslation(whole.value, bySection, after, args.answerBound),
      };
    },
  };
}

/** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Translations.swift#GhidraTools.translateTool */
function translateTool(backend: GhidraBackend): GhidraTool {
  return {
    name: "description_translate",
    title: "Write a translated module description",
    description:
      "Writes a `section` of a module's translated description, or with no `section` the whole text, its `## ` headings in English and in the English order. It goes into the draft, which no reader sees until another agent confirms it; the first write over a confirmed text starts a draft from it. `source` is the digest of the English it was made from: the section's `source`, or `english_digest` for the whole. `base` is the `text_digest` of the text you read — the draft's, or the confirmed one's when there is no draft — and is left out only when there is neither. Code spans, link targets, hexadecimal numbers, GUIDs, fenced blocks, tables' rows and columns and the `###` headings' number and level are the English ones, or the write is refused with each difference, as it is when only one of the two has a title line; `warnings` name a title in other words, decimal numbers, repeats and lengths that differ, and paragraphs left in English. When only the English moved and the translation holds, write the same text with the new `source`. `delete: true` takes the `section` out, or drops the whole draft with none named. No lease is needed, and no revision is made. A write already there answers `unchanged`.",
    inputSchema: AgentSchema.object(
      {
        module: GhidraTools.moduleProperty,
        language: LANGUAGE,
        agent: GhidraTools.agentProperty,
        section: SECTION,
        text: AgentSchema.string("The translated text; a section's without its heading."),
        source: AgentSchema.string("The digest of the English it was made from."),
        base: AgentSchema.string("The `text_digest` of the text you read."),
        delete: AgentSchema.boolean("Take the section out, or drop the draft."),
        dry_run: AgentSchema.boolean("Check only: nothing is written."),
      },
      ["module", "language", "agent"]
    ),
    annotations: EDIT,
    run: async (call) => {
      const args = call.arguments;
      const drops = args.bool("delete", false);
      const common: TranslationRequest = {
        action: drops ? "delete" : "write",
        language: args.string("language"),
        module: GhidraTools.module(args).hex,
        agent: args.string("agent"),
        section: args.optionalString("section"),
        base: digest(args, "base"),
        dryRun: args.bool("dry_run", false),
      };
      if (drops) {
        for (const name of ["text", "source"]) {
          if (args.get(name) !== undefined) {
            throw new AgentToolError(`\`delete\` takes no \`${name}\`.`);
          }
        }
      }
      const request: TranslationRequest = drops
        ? common
        : { ...common, body: args.string("text"), source: digest(args, "source") };
      return GhidraTools.answer(() => backend.translations(request, storeSignal(call.signal)));
    },
  };
}

const DECISIONS = ["confirm", "return", "withdraw"] as const;

/** @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Translations.swift#GhidraTools.translationConfirmTool */
function translationConfirmTool(backend: GhidraBackend): GhidraTool {
  return {
    name: "description_translation_confirm",
    title: "Confirm, return or withdraw a translation",
    description:
      "Decides on a translated description. `confirm` gives the draft to the readers: name `text`, the draft's `text_digest`, and `english`, the `english_digest`, both as you read them. Every section has to be there and of the present English, and an agent that wrote any of it cannot confirm it. `return` sends the draft back with a `note` saying what is wrong. `withdraw` takes a confirmed text found wrong from the readers, who get the English at once: name its `text_digest` as `text`, and why in `note`; it becomes a returned draft, or its note joins the draft there is. Any agent may return or withdraw, its author too. Read both texts whole before you confirm: the mechanical check knows nothing of the language. The answer gives the state, the open `warnings` and the `notes` the draft had been returned with.",
    inputSchema: AgentSchema.object(
      {
        module: GhidraTools.moduleProperty,
        language: LANGUAGE,
        agent: GhidraTools.agentProperty,
        action: AgentSchema.choice([...DECISIONS], "What is decided."),
        text: AgentSchema.string("The `text_digest` of the text you read."),
        english: AgentSchema.string("For `confirm`: the `english_digest` you read."),
        note: AgentSchema.string(
          "For `return` and `withdraw`: what is wrong, 1 to 2,000 characters."
        ),
        dry_run: AgentSchema.boolean("Check only: nothing is written."),
      },
      ["module", "language", "agent", "action", "text"]
    ),
    annotations: EDIT,
    run: async (call) => {
      const args = call.arguments;
      const said = args.string("action");
      const action = DECISIONS.find((one) => one === said);
      if (action === undefined) {
        throw new AgentToolError("`action` is confirm, return or withdraw.");
      }
      const idle = action === "confirm" ? "note" : "english";
      if (args.get(idle) !== undefined) {
        throw new AgentToolError(`\`${action}\` takes no \`${idle}\`.`);
      }
      const request: TranslationRequest = {
        action,
        language: args.string("language"),
        module: GhidraTools.module(args).hex,
        agent: args.string("agent"),
        text: digest(args, "text"),
        english: digest(args, "english"),
        note: args.optionalString("note"),
        dryRun: args.bool("dry_run", false),
      };
      return GhidraTools.answer(() => backend.translations(request, storeSignal(call.signal)));
    },
  };
}

const TEXTS = ["english", "text"] as const;
const sizeOf = (value: GhidraValue): number => utf8Length(encodedGhidraValue(value));

/** The first of `items` while their sizes, `extra` added to each, sum to less than `room`. */
function heads(items: readonly GhidraValue[], room: number, extra: number): GhidraValue[] {
  const kept: GhidraValue[] = [];
  let size = 0;
  for (const item of items) {
    size += sizeOf(item) + extra;
    if (size >= room) break;
    kept.push(item);
  }
  return kept;
}

/** A line's number as a `next` holds it. */
const lineNumber = (text: string): number | undefined =>
  /^[+-]?[0-9]+$/u.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : undefined;

/**
 * A read of a description cut to what one answer may hold.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Translations.swift#TranslationParts
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraTools+Translations.swift#TranslationParts.fitted
 */
export function fittedTranslation(
  value: GhidraValue,
  bySection: boolean,
  after: string | undefined,
  bound: number
): GhidraValue {
  if (!isRecord(value) || !Array.isArray(value.sections)) return value;
  const rows = value.sections;
  const answer: Members = { ...value };
  const quarter = Math.floor(bound / 4);
  // The newest notes, a quarter of the answer at most.
  if (isRecord(answer.draft) && Array.isArray(answer.draft.returned)) {
    const notes = answer.draft.returned;
    const kept = heads([...notes].reverse(), quarter, 0).reverse();
    const shown = kept.length === 0 ? notes.slice(-1) : kept;
    if (shown.length < notes.length) {
      answer.draft = {
        ...answer.draft,
        returned: shown,
        returned_left_out: notes.length - shown.length,
      };
    }
  }
  const row = rows[0];
  if (!bySection || !isRecord(row)) {
    if (sizeOf(answer) <= bound) return answer;
    answer.sections = rows.map((each) => {
      if (!isRecord(each)) return each;
      const members: Members = { ...each };
      for (const name of [...TEXTS, "changes"]) {
        const held = members[name];
        if (typeof held === "string") members[`${name}_size`] = utf8Length(held);
        if (Array.isArray(held)) members[`${name}_lines`] = held.length;
        delete members[name];
      }
      return members;
    });
    answer.truncated = true;
    return answer;
  }
  const held = TEXTS.map((name) => {
    const text = row[name];
    return typeof text === "string" ? text : undefined;
  });
  const mark = SHA256Digest.of(encodeUtf8(held.map((text) => text ?? "").join("\u0000"))).hex.slice(
    0,
    12
  );
  const lines = held.map((text) => text?.split("\n") ?? []);
  // Where each text goes on, by its line, in the two texts as they were.
  let from = [0, 0];
  if (after !== undefined) {
    const parts = after.split(":").filter((part) => part !== "");
    const given = parts.slice(0, 2).map(lineNumber);
    const [first, second] = given;
    if (parts.length !== 3 || first === undefined || second === undefined) {
      throw new AgentToolError("`after` is not a `next` this tool gave.");
    }
    from = [first, second];
    if (
      parts[2] !== mark ||
      !from.every((line, index) => line >= 0 && line <= (lines[index]?.length ?? 0))
    ) {
      throw new AgentToolError(
        "The text has changed since that part: read the section from its start, without `after`."
      );
    }
    // The first part had them.
    if (isRecord(answer.draft)) {
      const { returned: _notes, returned_left_out: _left, ...draft } = answer.draft;
      answer.draft = draft;
    }
  }
  // The changed lines take a quarter at most: all of a section may be new.
  const whole: Members = { ...row };
  if (Array.isArray(row.changes)) {
    const kept = heads(row.changes, quarter, 1);
    if (kept.length < row.changes.length) {
      whole.changes = [...kept, `… and ${row.changes.length - kept.length} more lines`];
    }
  }
  let room = bound;
  for (;;) {
    const part: Members = { ...whole };
    const to = [...from];
    for (const [index, name] of TEXTS.entries()) {
      if (held[index] === undefined) continue;
      const text = lines[index] ?? [];
      const start = from[index] ?? 0;
      // One text may end parts before the other.
      if (start > 0 && start >= text.length) {
        delete part[name];
        continue;
      }
      let end = start;
      let size = 0;
      while (
        end < text.length &&
        (size === 0 || size + utf8Length(text[end] ?? "") < Math.floor(room / 2))
      ) {
        size += utf8Length(text[end] ?? "") + 1;
        end += 1;
      }
      to[index] = end;
      part[name] = text.slice(start, end).join("\n");
    }
    if (after !== undefined) delete part.changes;
    const ended = to.every((line, index) => line >= (lines[index]?.length ?? 0));
    answer.sections = [part];
    answer.next = ended ? null : `${to[0]}:${to[1]}:${mark}`;
    if (sizeOf(answer) <= bound || room < 64) return answer;
    room = Math.floor((room * 3) / 4);
  }
}
