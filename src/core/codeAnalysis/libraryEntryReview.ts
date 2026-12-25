import { type CodeFunction, hasPlaceholderReturn } from "@/core/codeAnalysis/codeArtifact";
import { readJSON } from "@/core/codeAnalysis/json";

type JSONObject = Record<string, unknown>;

const isObject = (value: unknown): value is JSONObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A string member, as Swift's `as? String` reads it: anything else is none. */
const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/**
 * An array of objects, as Swift's `as? [[String: Any]]` reads it: an array holding anything but
 * objects is none at all.
 */
const objectsOf = (value: unknown): JSONObject[] | undefined =>
  Array.isArray(value) && value.every(isObject) ? value : undefined;

/**
 * Ghidra's placeholders, `param_1`, `local_8`, `local_res10`, `uStack_c4`, `uVar3`, `FUN_00001000`,
 * `extraout_EAX`, `in_EAX`, `unaff_EBP`.
 *
 * ICU's reading of upstream's pattern, spelled for JavaScript: `\d` is any Unicode decimal digit
 * (`\p{Nd}`), `.` stops at any of ICU's line terminators, and `$` also matches before a line
 * terminator that ends the name — LF, VT, FF, CR, CR LF, NEL, LS or PS.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryReview.swift#LibraryEntryReview.placeholder
 */
const placeholder =
  /^(param_\p{Nd}+|(local_(res)?[0-9a-fA-F]+|[pa]*[A-Za-z_]?Stack([XY]?_[0-9a-fA-F]+|[0-9a-fA-F]{8,16}))(_x?[0-9]{2,5})?|FUN_[0-9a-fA-F]+|[A-Za-z_][A-Za-z0-9_]*Var\p{Nd}+|extraout_[A-Z0-9]+|in_[A-Z0-9]+|in_stack_[0-9a-fA-F]+|unaff_[A-Z0-9]+|undefined[^\n\v\f\r\u0085\u2028\u2029]*)(?:\r\n|[\n\v\f\r\u0085\u2028\u2029])?$/u;

/**
 * The characters Foundation's `.whitespacesAndNewlines` holds: Unicode's White_Space, which
 * U+FEFF is not, though JavaScript's `trim()` takes it.
 */
const whitespacesAndNewlines =
  /^[\t\n\v\f\r \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+|[\t\n\v\f\r \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+$/gu;

/** `text` with Foundation's `.whitespacesAndNewlines` trimmed from both ends. */
function trimmed(text: string): string {
  return text.replace(whitespacesAndNewlines, "");
}

/**
 * What a registry entry's review lacks, read from its object alone: the same words a function's
 * gaps use (`name`, `plate`, `comments`, `params`, `locals`, `return`), so a function and the
 * entry it matches can be put side by side in one line. Computed rather than stored: an entry
 * written before this rule reads by it like a new one, and the index needs no field.
 *
 * The rules are the analysis's own, without the decompiler: a name Ghidra invented, a type it
 * could not infer, a missing plate or step comments, a placeholder return type. What names
 * cannot say — a 64-bit value split into two variables — is a reading of the C, and stays one.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryReview.swift#LibraryEntryReview
 */
export const LibraryEntryReview = {
  /**
   * The words a gap may be, in the order the panel and the tools list them.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryReview.swift#LibraryEntryReview.gapWords
   */
  gapWords: ["name", "plate", "comments", "params", "locals", "return", "c"] as const,

  /**
   * The gaps of one entry object, as `put-object` stored it; none for bytes that are not a JSON
   * object.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryReview.swift#LibraryEntryReview.gaps
   */
  gaps(entry: Uint8Array | string): string[] {
    let object: unknown;
    try {
      object = readJSON(entry);
    } catch {
      return [];
    }
    if (!isObject(object)) return [];
    const gaps: string[] = [];
    if (LibraryEntryReview.isPlaceholder(stringOf(object.name))) gaps.push("name");
    const plate = stringOf(object.plate) ?? "";
    if (trimmed(plate).length === 0) gaps.push("plate");
    const comments = Array.isArray(object.comments) ? object.comments : [];
    if (comments.length === 0) gaps.push("comments");
    const params = objectsOf(object.params) ?? [];
    if (
      params.some(
        (param) =>
          LibraryEntryReview.isPlaceholder(stringOf(param.name)) ||
          LibraryEntryReview.isUndefined(stringOf(param.type))
      )
    ) {
      gaps.push("params");
    }
    const locals = objectsOf(object.locals) ?? [];
    if (
      locals.some((local) => {
        // A register or a value split over registers is the decompiler's piece, as `assess`
        // reads it; a stack slot is the review's.
        if (!(stringOf(local.storage) ?? "").startsWith("Stack")) return false;
        return (
          LibraryEntryReview.isPlaceholder(stringOf(local.name)) ||
          LibraryEntryReview.isUndefined(stringOf(local.type))
        );
      })
    ) {
      gaps.push("locals");
    }
    if (LibraryEntryReview.isUndefined(stringOf(object.return_type))) gaps.push("return");
    return gaps;
  },

  /**
   * The placeholder names the decompiled C prints for parameters and locals, each once, in the
   * order the C first prints them. This says what the C reads like. It is not a review gap: a
   * library function can hold them and still be its entry, and some cannot be named at all, such
   * as a value folded into an expression. Empty for a function with no token spans.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryReview.swift#LibraryEntryReview.temporaries
   */
  temporaries(fn: Pick<CodeFunction, "c" | "cSpans">): string[] {
    const c = fn.c;
    if (c === undefined || fn.cSpans.length === 0) return [];
    // A span counts UTF-16 units, which a JavaScript string is made of.
    const seen = new Set<string>();
    const names: string[] = [];
    for (const span of fn.cSpans) {
      if (span.kind !== "local" && span.kind !== "parameter") continue;
      if (span.start < 0 || span.length <= 0 || span.start + span.length > c.length) continue;
      const name = c.slice(span.start, span.start + span.length);
      if (LibraryEntryReview.isPlaceholder(name) && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  },

  /**
   * Whether a name is one of Ghidra's placeholders — the names that say a review has not passed.
   * None at all is one. The function's own name is judged by its symbol source in the analysis;
   * an entry object keeps only the text.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryReview.swift#LibraryEntryReview.isPlaceholder
   */
  isPlaceholder(name: string | undefined): boolean {
    if (name === undefined || name.length === 0) return true;
    return placeholder.test(name);
  },

  /**
   * A type the decompiler could not infer: `undefined`, `undefined4`, `undefined8`, or none at
   * all.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LibraryEntryReview.swift#LibraryEntryReview.isUndefined
   */
  isUndefined(type: string | undefined): boolean {
    if (type === undefined) return true;
    return type.startsWith("undefined");
  },

  hasPlaceholderReturn,
};
