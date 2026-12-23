import type { CodeLocation } from "@/core/codeAnalysis/codeLocation";
import type { CodeTokenKind } from "@/core/codeAnalysis/codeSyntax";

/**
 * An annotation on a place in the code, as the Code panel shows it: beside the function in the
 * list, at the end of the instruction's row, and as a comment over the function's C. The app hands
 * the pane the annotations on its module; the pane does not read the annotation store.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote
 * @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote.init
 */
export interface CodeNote {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote.id */
  readonly id: string;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote.title */
  readonly title: string;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote.note */
  readonly note: string;
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote.location */
  readonly location: CodeLocation;
  /**
   * The person's note rather than an agent's: drawn in the person's hue.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote.byPerson
   */
  readonly byPerson: boolean;
}

/** @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote */
export const CodeNote = {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote.kind */
  kind(note: CodeNote): CodeTokenKind {
    return note.byPerson ? "personNote" : "note";
  },

  /**
   * "a3 Reads the boot mode": the line a row or the C carries.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNote.swift#CodeNote.heading
   */
  heading(note: CodeNote): string {
    return `${note.id} ${note.title}`;
  },
};
