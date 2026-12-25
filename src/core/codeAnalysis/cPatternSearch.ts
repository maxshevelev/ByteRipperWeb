import type { Json } from "@/core/agent/json";
import { ICU_PATTERN_FLAGS } from "@/core/codeAnalysis/icuPattern";
import {
  prefixCharacters,
  splitKeepingEmpty,
  trimWhitespaces,
} from "@/core/codeAnalysis/swiftStrings";

/** One alternative of a pattern: as the agent wrote it, and as JavaScript reads it. */
export interface CPatternAlternative {
  readonly name: string;
  /** `translateICUPattern`'s source, compiled with `ICU_PATTERN_FLAGS`. */
  readonly source: string;
}

/** A function's C, as the search reads it. */
export interface CPatternFunction {
  readonly name: string;
  /** The entry, as an answer writes it. */
  readonly entry: string;
  readonly c: string;
}

/** What a search of every function's C found. */
export interface CPatternFound {
  readonly matches: Json[];
  /** How many functions hold a match. */
  readonly holding: number;
}

/**
 * The lines of every function's C that an alternative of the pattern matches; with `summary`, per
 * function how many each alternative matches and the first such line.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.answer
 * @upstream-differs out of `answer`, so that a worker runs it: a pattern can take as long as it
 * likes over a module's C, and here the window shares its one thread with it
 */
export function cPatternSearch(
  alternatives: readonly CPatternAlternative[],
  functions: readonly CPatternFunction[],
  summary: boolean
): CPatternFound {
  const expressions = alternatives.map((one) => ({
    name: one.name,
    regex: new RegExp(one.source, ICU_PATTERN_FLAGS),
  }));
  const matches: Json[] = [];
  let holding = 0;
  for (const fn of functions) {
    const counts = new Map<string, { count: number; line: number; text: string }>();
    let held = false;
    splitKeepingEmpty(fn.c, "\n").forEach((text, number) => {
      const hits = expressions.filter((one) => one.regex.test(text));
      if (hits.length === 0) return;
      held = true;
      const shown = prefixCharacters(trimWhitespaces(text), summary ? 160 : 300);
      if (summary) {
        for (const hit of hits) {
          const seen = counts.get(hit.name);
          if (seen !== undefined) seen.count += 1;
          else counts.set(hit.name, { count: 1, line: number + 1, text: shown });
        }
      } else {
        matches.push({ function: fn.name, entry: fn.entry, line: number + 1, text: shown });
      }
    });
    if (!held) continue;
    holding += 1;
    if (summary) {
      // Built from its entries, so a name `__proto__` is a key like any other.
      const patterns: { [key: string]: Json } = Object.fromEntries(
        [...counts].map(([name, found]) => [
          name,
          { count: found.count, line: found.line, text: found.text },
        ])
      );
      matches.push({ function: fn.name, entry: fn.entry, patterns });
    }
  }
  return { matches, holding };
}
