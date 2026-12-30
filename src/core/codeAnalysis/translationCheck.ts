import { DescriptionSections } from "@/core/codeAnalysis/descriptionSections";

/**
 * What a reader's side needs of the check a translation has passed: the addresses the check
 * compared with the English.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TranslationCheck.swift#TranslationCheck
 * @upstream-differs the comparing itself is the server's, which confirms a translation
 */
export const TranslationCheck = {
  /**
   * The addresses in a text that the check compares, as they stand in it: a reader's side makes a
   * link of these and of no other.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TranslationCheck.swift#TranslationCheck.linkTargets
   */
  linkTargets(text: string): ReadonlySet<string> {
    const prose = proseOf(text);
    const outside = Scan.links(Scan.code(prose).rest).rest;
    const links = [
      ...Scan.links(prose).found,
      ...[...outside.matchAll(REFERENCE)].map((match) => match[1] ?? ""),
      // The sentence's own marks after an address are others in each language.
      ...[...outside.matchAll(ADDRESS)].map((match) => match[0].replace(SENTENCE_MARKS, "")),
    ];
    const targets = new Set<string>();
    for (const link of links) {
      // Without a title after it, or the angle brackets round it.
      const first = link.split(/\s+/u).find((part) => part !== "");
      if (first !== undefined) targets.add(first.replace(/^[<>]+|[<>]+$/gu, ""));
    }
    return targets;
  },
};

/** An address written out, and one a reference link names. */
const ADDRESS = /(?:(?:https?|ftp|file):\/\/|mailto:|javascript:)[^\s<>)]*/giu;
const REFERENCE = /^\[[^\]\n]+\]:[ \t]*(\S+)(?:[ \t]+["'(].*)?$/gmu;
const SENTENCE_MARKS = /[.,;:!?'"`*\]»“”’…]+$/u;

/** The lines outside the fenced blocks. */
function proseOf(text: string): string {
  const prose: string[] = [];
  let fenced = false;
  for (const line of DescriptionSections.lines(text)) {
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced) prose.push(line);
  }
  return prose.join("\n");
}

interface Cut {
  readonly found: readonly string[];
  readonly rest: string;
}

/**
 * The two things a text may hold unclosed any number of times. Read character by character, each
 * once: a pattern would go back over the rest of the text from every opening.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TranslationCheck.swift#TranslationCheck.Scan
 */
export const Scan = {
  /**
   * The spans of code; one may be wrapped over lines, not over a paragraph's end.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TranslationCheck.swift#TranslationCheck.Scan.code
   */
  code(text: string): Cut {
    return cut(text, "`", (start) => {
      let at = start;
      while (at < text.length && text[at] !== "`") {
        if (text[at] === "\n" && text[at + 1] === "\n") return { at, closed: false };
        at++;
      }
      return { at, closed: at < text.length && at > start };
    });
  },

  /**
   * The targets of the links, `](target)` on one line.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TranslationCheck.swift#TranslationCheck.Scan.links
   */
  links(text: string): Cut {
    return cut(text, "](", (start) => {
      let at = start;
      while (at < text.length && text[at] !== ")" && text[at] !== "\n") at++;
      return { at, closed: at < text.length && text[at] !== "\n" };
    });
  },
};

/**
 * `end` gives where a thing opened at `start` ends, and whether it is closed there. Where it is
 * not, nothing opened before is either.
 */
function cut(
  text: string,
  opens: string,
  end: (start: number) => { readonly at: number; readonly closed: boolean }
): Cut {
  const found: string[] = [];
  let rest = "";
  let at = 0;
  for (;;) {
    const open = text.indexOf(opens, at);
    if (open < 0) return { found, rest: rest + text.slice(at) };
    rest += text.slice(at, open);
    const start = open + opens.length;
    const stop = end(start);
    if (stop.closed) {
      found.push(text.slice(start, stop.at));
      rest += "\u0001";
      at = stop.at + 1;
    } else {
      at = Math.max(stop.at, start);
      rest += text.slice(start, at);
    }
  }
}
