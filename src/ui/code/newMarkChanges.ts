import {
  type CodeEquate,
  CodeFunction,
  type CodeInstruction,
  type CodeTypeDefinition,
  type ReviewLevel,
} from "@/core/codeAnalysis/codeArtifact";
import type { LibraryGlobal } from "@/core/codeAnalysis/libraryGlobal";
import { L } from "@/core/localization/localization";

/**
 * What changed in a function between two revisions that the comparison of its C cannot show —
 * what the plate over the code lists for a function marked **New**. A change the C text shows (a
 * rename, in the header; a changed type, in a declaration; a plate or pre comment the decompiler
 * prints) is the comparison's to show and is never listed here.
 *
 * The artifact keeps no step comment's text, nor a parameter's or a local's storage: what it does
 * keep is what is compared. An end-of-line or post comment is known only by the review gap it
 * closes or opens (`comments`), so it is said as "added" or "removed", not quoted.
 *
 * @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange
 */
export type NewMarkChange =
  /** Neither revision has C for the function: no comparison to draw. */
  | { readonly kind: "noCodeEither" }
  /** The prototype differs while the C reads the same — or there is no C to show it. */
  | { readonly kind: "signature"; readonly from: string; readonly to: string }
  /** Linked to a library registry entry it was not linked to before. */
  | { readonly kind: "bound"; readonly entry: string; readonly name: string }
  /** No longer a link to the registry entry it was. */
  | { readonly kind: "unbound"; readonly entry: string; readonly name: string }
  /** Linked to another registry entry than before. */
  | { readonly kind: "rebound"; readonly from: string; readonly to: string; readonly name: string }
  /** Linked to another version of the same entry. */
  | {
      readonly kind: "entryVersion";
      readonly entry: string;
      readonly name: string;
      readonly from: number;
      readonly to: number;
    }
  /**
   * The parameters' storage is set by hand now (`true`) or comes from the calling convention
   * again (`false`).
   */
  | { readonly kind: "customStorage"; readonly value: boolean }
  /** Where the name came from: the UEFI pass, the image, a person. */
  | { readonly kind: "nameSource"; readonly from: string; readonly to: string }
  /** Why the name was given, in the analysis's words. */
  | { readonly kind: "nameReason"; readonly reason: string | undefined }
  /** Why the signature is what it is. */
  | { readonly kind: "signatureReason"; readonly reason: string | undefined }
  /** How far the review has got. */
  | {
      readonly kind: "reviewLevel";
      readonly from: ReviewLevel | undefined;
      readonly to: ReviewLevel | undefined;
    }
  /**
   * A step comment (end-of-line or post) the C does not print was added (`true`) or the last one
   * removed (`false`).
   */
  | { readonly kind: "stepComments"; readonly added: boolean }
  /** A plate comment came or went while the C's comments read the same. */
  | { readonly kind: "plateComment"; readonly added: boolean }
  /** A constant of the function was given a name the C does not print. */
  | { readonly kind: "equateAdded"; readonly name: string }
  /** A constant's name the C did not print was taken off. */
  | { readonly kind: "equateRemoved"; readonly name: string }
  /** What a constant's name stands for — its enum or its comment — changed. */
  | { readonly kind: "equateDescribed"; readonly name: string }
  /** A global the body reads has another type. */
  | {
      readonly kind: "globalType";
      readonly name: string;
      readonly from: string;
      readonly to: string;
    }
  /** Instructions read differently while the C reads the same. */
  | { readonly kind: "listing"; readonly count: number }
  /**
   * A type the C names has another definition. Module-wide: it does not put a function up as New
   * by itself.
   */
  | { readonly kind: "typeDefinition"; readonly name: string };

/** @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange */
export const NewMarkChange = {
  /**
   * Whether this change makes the function New by itself. A type's definition belongs to the
   * module, as the description does: a change to it would put up every function that names the
   * type. No C on either side is a fact about both revisions, not a change.
   *
   * @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.marksNew
   */
  marksNew(change: NewMarkChange): boolean {
    return change.kind !== "typeDefinition" && change.kind !== "noCodeEither";
  },

  /**
   * What changed between `old` and `new` that their C does not show. `equates` and `types` are
   * each revision's module-wide tables, read for what concerns this function.
   *
   * @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.between
   */
  between(
    old: CodeFunction,
    now: CodeFunction,
    tables: {
      readonly oldEquates?: readonly CodeEquate[];
      readonly newEquates?: readonly CodeEquate[];
      readonly oldTypes?: readonly CodeTypeDefinition[];
      readonly newTypes?: readonly CodeTypeDefinition[];
    } = {}
  ): NewMarkChange[] {
    const changes: NewMarkChange[] = [];
    const sameC = old.c === now.c;

    // The registry link: never in the C, which reads the entry's text either way. A side read
    // through `LibraryView` names the entry; a raw one only its registry number. The two are
    // compared only like with like.
    const oldEntry = old.libraryEntry?.id ?? old.registryNumber;
    const newEntry = now.libraryEntry?.id ?? now.registryNumber;
    if (oldEntry === undefined && newEntry !== undefined) {
      changes.push({ kind: "bound", entry: newEntry, name: now.name });
    } else if (oldEntry !== undefined && newEntry === undefined) {
      changes.push({ kind: "unbound", entry: oldEntry, name: old.name });
    } else if (oldEntry !== undefined && newEntry !== undefined) {
      const before = old.libraryEntry;
      const after = now.libraryEntry;
      if (before !== undefined && after !== undefined) {
        if (before.id !== after.id) {
          changes.push({ kind: "rebound", from: before.id, to: after.id, name: now.name });
        } else if (before.version !== after.version) {
          changes.push({
            kind: "entryVersion",
            entry: newEntry,
            name: now.name,
            from: before.version,
            to: after.version,
          });
        }
      } else if (before === undefined && after === undefined && oldEntry !== newEntry) {
        changes.push({ kind: "rebound", from: oldEntry, to: newEntry, name: now.name });
      }
    }
    // A raw link holds no C of its own: the entry's is read for it.
    if (
      old.c === undefined &&
      now.c === undefined &&
      oldEntry === undefined &&
      newEntry === undefined
    ) {
      changes.unshift({ kind: "noCodeEither" });
    }

    // The header shows the prototype; with the same C, or none, it does not.
    if (sameC && old.signature !== now.signature) {
      changes.push({ kind: "signature", from: old.signature ?? "", to: now.signature ?? "" });
    }
    if ((old.customStorage ?? false) !== (now.customStorage ?? false)) {
      changes.push({ kind: "customStorage", value: now.customStorage ?? false });
    }

    // A link's name, reason and level are the entry's: the link says them.
    if (oldEntry === undefined && newEntry === undefined) {
      if (
        old.nameSource !== undefined &&
        now.nameSource !== undefined &&
        old.nameSource !== now.nameSource
      ) {
        changes.push({ kind: "nameSource", from: old.nameSource, to: now.nameSource });
      }
      if (old.nameReason !== now.nameReason) {
        changes.push({ kind: "nameReason", reason: now.nameReason });
      }
      if (old.signatureReason !== now.signatureReason) {
        changes.push({ kind: "signatureReason", reason: now.signatureReason });
      }
      if (old.reviewLevel !== now.reviewLevel) {
        changes.push({ kind: "reviewLevel", from: old.reviewLevel, to: now.reviewLevel });
      }
      // Comments: the decompiler prints plate and pre comments, not end-of-line or post ones. A
      // gap that closed or opened while the C's own comments read the same is a comment the C does
      // not show.
      const sameComments = sameList(comments(old.c), comments(now.c));
      const hadSteps = !old.reviewGaps.includes("comments");
      const hasSteps = !now.reviewGaps.includes("comments");
      if (hadSteps !== hasSteps && (sameComments || old.c === undefined || now.c === undefined)) {
        changes.push({ kind: "stepComments", added: hasSteps });
      }
      const hadPlate = !old.reviewGaps.includes("plate");
      const hasPlate = !now.reviewGaps.includes("plate");
      if (hadPlate !== hasPlate && sameComments) {
        changes.push({ kind: "plateComment", added: hasPlate });
      }
    }

    // Constants: a name the C prints is the comparison's; what it stands for never is.
    const before = equates(tables.oldEquates ?? [], old);
    const after = equates(tables.newEquates ?? [], now);
    for (const name of [...after.keys()].sort(swiftOrder)) {
      const equate = after.get(name);
      const previous = before.get(name);
      if (equate === undefined) continue;
      if (previous !== undefined) {
        if (previous.comment !== equate.comment || previous.enumName !== equate.enumName) {
          changes.push({ kind: "equateDescribed", name });
        }
      } else if (!(mentions(now.c, name) && !mentions(old.c, name))) {
        changes.push({ kind: "equateAdded", name });
      }
    }
    for (const name of [...before.keys()].sort(swiftOrder)) {
      if (after.has(name)) continue;
      if (!(mentions(old.c, name) && !mentions(now.c, name))) {
        changes.push({ kind: "equateRemoved", name });
      }
    }

    // The globals the body reads, by offset: their types are not in the C.
    if (old.globals !== undefined && now.globals !== undefined) {
      const byOffset = new Map<string, LibraryGlobal>();
      for (const global of old.globals) byOffset.set(global.offset, global);
      for (const global of now.globals) {
        const previous = byOffset.get(global.offset);
        if (previous === undefined || previous.type === global.type) continue;
        const from = previous.type;
        const to = global.type;
        if (from === undefined || to === undefined) continue;
        changes.push({ kind: "globalType", name: global.name ?? global.offset, from, to });
      }
    }

    // The listing, where the C does not move with it.
    if (sameC && !CodeFunction.codeIsPending(old) && !CodeFunction.codeIsPending(now)) {
      const count = differingInstructions(old.instructions, now.instructions);
      if (count > 0) changes.push({ kind: "listing", count });
    }

    // The types the C names, by their definitions.
    const c = now.c;
    if (c !== undefined) {
      const previous = new Map<string, CodeTypeDefinition>();
      for (const type of tables.oldTypes ?? []) previous.set(type.name, type);
      const said = new Set<string>();
      for (const type of tables.newTypes ?? []) {
        if (said.has(type.name) || !mentions(c, type.name)) continue;
        const earlier = previous.get(type.name);
        if (
          earlier === undefined ||
          !mentions(old.c, type.name) ||
          (earlier.c === type.c && earlier.path === type.path)
        ) {
          continue;
        }
        said.add(type.name);
        changes.push({ kind: "typeDefinition", name: type.name });
      }
    }
    return changes;
  },

  /**
   * The change in the plate's words.
   *
   * @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.bullet
   */
  // help: panel.code.new
  bullet(change: NewMarkChange): string {
    switch (change.kind) {
      case "noCodeEither":
        return L("Neither revision has decompiled code for this function.");
      case "signature":
        return L("Signature, which the C does not show: %1$@ → %2$@", change.from, change.to);
      case "bound":
        return L("Linked to the library registry entry %1$@ (%2$@).", change.name, change.entry);
      case "unbound":
        return L(
          "No longer linked to the library registry entry %1$@ (%2$@).",
          change.name,
          change.entry
        );
      case "rebound":
        return L(
          "Linked to another library registry entry, %1$@: %2$@ → %3$@.",
          change.name,
          change.from,
          change.to
        );
      case "entryVersion":
        return L(
          "Linked to another version of the registry entry %1$@ (%2$@): %3$@ → %4$@.",
          change.name,
          change.entry,
          String(change.from),
          String(change.to)
        );
      case "customStorage":
        return change.value
          ? L("Parameter storage is now set by hand, not by the calling convention.")
          : L("Parameter storage follows the calling convention again.");
      case "nameSource":
        return L(
          "Source of the name: %1$@ → %2$@",
          NewMarkChange.sourceName(change.from),
          NewMarkChange.sourceName(change.to)
        );
      case "nameReason":
        return change.reason === undefined
          ? L("The reason for the name was removed.")
          : L("Reason for the name: %1$@", change.reason);
      case "signatureReason":
        return change.reason === undefined
          ? L("The reason for the signature was removed.")
          : L("Reason for the signature: %1$@", change.reason);
      case "reviewLevel":
        return L(
          "Review: %1$@ → %2$@",
          NewMarkChange.levelName(change.from),
          NewMarkChange.levelName(change.to)
        );
      case "stepComments":
        return change.added
          ? L("Step comments added (end-of-line or post): the C does not print them.")
          : L("Step comments removed (end-of-line or post): the C does not print them.");
      case "plateComment":
        return change.added
          ? L("A plate comment was added that the C does not print.")
          : L("A plate comment was removed that the C did not print.");
      case "equateAdded":
        return L("Constant name %1$@ added where the C does not print it.", change.name);
      case "equateRemoved":
        return L("Constant name %1$@ removed where the C did not print it.", change.name);
      case "equateDescribed":
        return L("Constant %1$@: its description changed.", change.name);
      case "globalType":
        return L("Global %1$@: type %2$@ → %3$@", change.name, change.from, change.to);
      case "listing":
        return L(
          "The listing changed at %1$@ instructions; the C reads the same.",
          String(change.count)
        );
      case "typeDefinition":
        return L("Type %1$@: its definition changed.", change.name);
    }
  },

  /** @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.sourceName */
  sourceName(source: string): string {
    switch (source) {
      case "DEFAULT":
        return L("placeholder");
      case "ANALYSIS":
        return L("analysis");
      case "IMPORTED":
        return L("the image's symbols");
      case "USER_DEFINED":
        return L("the review");
      default:
        return source;
    }
  },

  /** @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.levelName */
  levelName(level: ReviewLevel | undefined): string {
    switch (level) {
      case "full":
        return L("fully reviewed");
      case "partial":
        return L("partly reviewed");
      case "decompiled":
        return L("decompiler only");
      case "library":
        return L("library function");
      case "no_body":
        return L("no body");
      case "stub":
        return L("stub");
      case undefined:
        return L("review level not recorded");
    }
  },

  comments,
  mentions,
};

/** Swift's `String` order for the names it sorts: by UTF-16 code unit here, which is the same. */
function swiftOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((each, at) => each === b[at]);
}

/**
 * The comments the C holds, in order.
 *
 * @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.comments
 */
function comments(c: string | undefined): string[] {
  if (c === undefined) return [];
  const found: string[] = [];
  let rest = 0;
  for (;;) {
    const open = c.indexOf("/*", rest);
    if (open < 0) break;
    const close = c.indexOf("*/", open + 2);
    if (close < 0) break;
    found.push(c.slice(open, close + 2));
    rest = close + 2;
  }
  for (const line of c.split("\n")) {
    if (line === "") continue;
    const slash = line.indexOf("//");
    if (slash >= 0) found.push(line.slice(slash));
  }
  return found;
}

const WORD = /[\p{L}\p{N}_]/u;

/**
 * Whether `c` holds `name` as a whole word.
 *
 * @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.mentions
 */
function mentions(c: string | undefined, name: string): boolean {
  if (c === undefined || name === "") return false;
  let start = 0;
  for (;;) {
    const at = c.indexOf(name, start);
    if (at < 0) return false;
    const before = at === 0 ? undefined : c[at - 1];
    const after = at + name.length >= c.length ? undefined : c[at + name.length];
    const isWord = (character: string | undefined) =>
      character !== undefined && WORD.test(character);
    if (!isWord(before) && !isWord(after)) return true;
    start = at + name.length;
  }
}

/**
 * The equates whose operands lie in the function's instructions, by name.
 *
 * @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.equates
 */
function equates(all: readonly CodeEquate[], fn: CodeFunction): Map<string, CodeEquate> {
  const addresses = new Set(fn.instructions.map((each) => each.address.value));
  const found = new Map<string, CodeEquate>();
  if (addresses.size === 0) return found;
  for (const equate of all) {
    if (equate.references.some((use) => addresses.has(use.address.value))) {
      found.set(equate.name, equate);
    }
  }
  return found;
}

/** Whether two instructions read the same, as Swift's synthesised `Equatable` compares them. */
function sameInstruction(a: CodeInstruction, b: CodeInstruction): boolean {
  return (
    a.address.value === b.address.value &&
    a.mnemonic === b.mnemonic &&
    a.text === b.text &&
    a.flow === b.flow &&
    a.bytes.length === b.bytes.length &&
    a.bytes.every((byte, at) => byte === b.bytes[at]) &&
    a.references.length === b.references.length &&
    a.references.every(
      (reference, at) =>
        reference.to.value === b.references[at]?.to.value &&
        reference.type === b.references[at]?.type
    )
  );
}

/**
 * How many instructions one listing has that the other does not have as they are.
 *
 * @upstream Packages/CodeView/Sources/CodeView/NewMarkChanges.swift#NewMarkChange.differingInstructions
 */
function differingInstructions(
  old: readonly CodeInstruction[],
  now: readonly CodeInstruction[]
): number {
  const before = new Map<bigint, CodeInstruction>();
  for (const instruction of old) before.set(instruction.address.value, instruction);
  let count = 0;
  const seen = new Set<bigint>();
  for (const instruction of now) {
    seen.add(instruction.address.value);
    const previous = before.get(instruction.address.value);
    if (previous === undefined || !sameInstruction(previous, instruction)) count += 1;
  }
  count += old.filter((each) => !seen.has(each.address.value)).length;
  return count;
}
