import { SHA256Digest } from "@/core/codeAnalysis/models";

/**
 * Why a description cannot be cut into its sections.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.Problem
 */
export class DescriptionSectionsProblem extends Error {
  /** `secondTitle`: a second `# ` line — what follows it belongs to no section. */
  readonly kind: "unknownHeading" | "repeatedHeading" | "secondTitle";
  readonly text: string;

  constructor(kind: DescriptionSectionsProblem["kind"], text: string) {
    super(`${kind}: ${text}`);
    this.name = "DescriptionSectionsProblem";
    this.kind = kind;
    this.text = text;
  }
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.Section */
export interface DescriptionSection {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.Section.name */
  readonly name: string;
  /**
   * Without its heading, normalised; `summary` with the title line.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.Section.text
   */
  readonly text: string;
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.Section.digest */
  readonly digest: SHA256Digest;
}

/**
 * A module description cut into its sections: `summary`, the part before the first `## ` heading
 * with the title line, then each section under its fixed English name. It cuts where the Ghidra
 * owner does: a fenced block is passed over, and a `# ` line ends a section too.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections
 */
export class DescriptionSections {
  /**
   * The part before the first `## ` heading.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.summary
   */
  static readonly summary = "summary";

  /**
   * The section names, in the one order digests are worked out in.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.names
   */
  static readonly names: readonly string[] = [
    "summary",
    "What it is",
    "What it does",
    "Execution flow",
    "Interactions",
    "Inside the module",
    "Failures",
    "Known problems",
    "Terms",
  ];

  /**
   * In the text's own order; a heading with nothing under it is left out.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.sections
   */
  readonly sections: readonly DescriptionSection[];

  /**
   * Throws `DescriptionSectionsProblem` for a text that is not cut as a description is.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.init
   */
  constructor(text: string) {
    const parts: { name: string; lines: string[] }[] = [
      { name: DescriptionSections.summary, lines: [] },
    ];
    let fenced = false;
    let titled = false;
    for (const line of DescriptionSections.lines(text)) {
      const fence = line.startsWith("```");
      if (fence) fenced = !fenced;
      if (!fenced && !fence) {
        if (line.startsWith("## ")) {
          const name = trimmed(line.slice(3));
          if (name === DescriptionSections.summary || !DescriptionSections.names.includes(name)) {
            throw new DescriptionSectionsProblem("unknownHeading", name);
          }
          if (parts.some((part) => part.name === name)) {
            throw new DescriptionSectionsProblem("repeatedHeading", name);
          }
          parts.push({ name, lines: [] });
          continue;
        }
        if (line.startsWith("# ")) {
          if (titled || parts.length !== 1) {
            throw new DescriptionSectionsProblem("secondTitle", line);
          }
          titled = true;
        }
      }
      parts.at(-1)?.lines.push(line);
    }
    const sections: DescriptionSection[] = [];
    for (const part of parts) {
      const held = DescriptionSections.normalized(part.lines.join("\n"));
      if (held !== undefined) {
        sections.push({ name: part.name, text: held, digest: SHA256Digest.of(held) });
      }
    }
    this.sections = sections;
  }

  /**
   * The section of this name.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.subscript
   */
  section(name: string): DescriptionSection | undefined {
    return this.sections.find((each) => each.name === name);
  }

  /**
   * The digest of the whole text: over its sections in the fixed order.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.digest
   */
  get digest(): SHA256Digest {
    return DescriptionSections.digestOf(
      new Map(this.sections.map((each) => [each.name, each.digest]))
    );
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.digest */
  static digestOf(sections: ReadonlyMap<string, SHA256Digest>): SHA256Digest {
    let lines = "";
    for (const name of DescriptionSections.names) {
      const digest = sections.get(name);
      if (digest !== undefined) lines += `${name}\n${digest.hex}\n`;
    }
    return SHA256Digest.of(lines);
  }

  /**
   * The whole text again from sections by name, in the order given.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.joined
   */
  static joined(
    sections: readonly { readonly name: string; readonly text: string }[],
    heading: (name: string) => string = (name) => name
  ): string {
    return sections
      .map(({ name, text }) =>
        name === DescriptionSections.summary ? text : `## ${heading(name)}\n\n${text}`
      )
      .join("\n");
  }

  /**
   * The text as the owner stores one: line ends as LF, no blanks at a line's end, no blank lines
   * at either end, one LF last. Undefined for a text with nothing in it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.normalized
   */
  static normalized(text: string): string | undefined {
    const lines = DescriptionSections.lines(text).map((line) => line.replace(/[ \t]+$/u, ""));
    while (lines.at(-1) === "") lines.pop();
    const first = lines.findIndex((line) => line !== "");
    return first < 0 ? undefined : `${lines.slice(first).join("\n")}\n`;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/DescriptionSections.swift#DescriptionSections.lines */
  static lines(text: string): string[] {
    return text.split(/\r\n|\n|\r/u);
  }
}

/** Java's `trim`: everything up to the space goes, a no-break space stays. */
function trimmed(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 32) start++;
  while (end > start && text.charCodeAt(end - 1) <= 32) end--;
  return text.slice(start, end);
}
