import { useLayoutEffect, useRef } from "react";
import type { BitPlace } from "@/core/codeAnalysis/codeArtifact";
import {
  CodeExplanation,
  type CodeFieldAccess,
  numberText,
} from "@/core/codeAnalysis/codeExplanation";
import type { CodeModel } from "@/core/codeAnalysis/codeModel";
import { type CodeToken, lexC } from "@/core/codeAnalysis/codeSyntax";
import { L } from "@/core/localization/localization";
import { Segments } from "@/ui/code/CodeSegments";
import type { CRange } from "@/ui/code/codePaneController";
import { lineSegments, lineStarts } from "@/ui/code/codeText";
import {
  ToolPanelPopover,
  ToolPanelPopoverProse,
  ToolPanelPopoverScrolling,
} from "@/ui/toolPanel/ToolPanelPopover";

/**
 * What a name in the code stands for, in a popover off the name: a constant a review named
 * (`PCI_CONFIG_ADDRESS`), a type the C names, a field of a structure — or the one line that
 * stands for the blocks the decompiler left out as unreachable.
 *
 * The reader clicked a name because the code does not say what it is. The answer is the review's
 * words for it and where they come from, the facts under the name — the number, the enum, the
 * type's C — and, for the removed blocks, the instructions that are them, each a way there.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.init
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.loadView
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.show
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.close
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.onUse
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.goToUse
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.scrolling
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.mostUses
 * @upstream-differs a React component over the shared `ToolPanelPopover`, rendered by the pane
 * while it is open
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.onPin
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.goToPin
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.onGoToDefinition
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.goToDefinition
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.onShowUsages
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.showUsages
 */
// help: panel.code.explain
export function CodeExplanationPopover({
  explanation,
  model,
  anchor,
  onUse,
  onShowUsages,
  onGoToDefinition,
  onPin,
  onClose,
  keepsOn,
}: {
  readonly explanation: CodeExplanation;
  /** The model the explanation was read from. */
  readonly model: CodeModel;
  /** The name it was opened on. */
  readonly anchor: HTMLElement | null;
  /** Goes to a use: the instruction's line in the listing. */
  readonly onUse: (line: number) => void;
  /** Lists the name's usages in the Search tab; none for what the usages do not know. */
  readonly onShowUsages?: (() => void) | undefined;
  /** Opens where the name is defined; none where the index does not say. */
  readonly onGoToDefinition?: (() => void) | undefined;
  /** Opens the GPIO record's row of the pin a bit field is; none where the review has no row. */
  readonly onPin?: ((pin: string) => void) | undefined;
  readonly onClose: () => void;
  /** A press outside that leaves it open: the double click's second. */
  readonly keepsOn?: ((event: Event) => boolean) | undefined;
}) {
  const words = explanationWords(explanation);
  const split = words === undefined ? undefined : CodeExplanation.splitSource(words);
  const said = split !== undefined && split.text !== "" ? split.text : undefined;
  const removed = explanation.subject.kind === "unreachable" && explanation.uses.length > 0;
  const uses = (
    <div className="code-explanation-uses">
      {explanation.uses.map((use) => (
        // The removed blocks are all the function's own: the address says it.
        <button
          key={use.line}
          type="button"
          className="code-explanation-use"
          onClick={() => {
            onClose();
            onUse(use.line);
          }}
        >
          {model.displayAddress(use.address)}
        </button>
      ))}
    </div>
  );
  return (
    <ToolPanelPopover
      anchor={anchor}
      title={explanationTitle(explanation)}
      onClose={onClose}
      keepsOn={keepsOn}
    >
      <div className="code-explanation-facts">{explanationFacts(explanation, model)}</div>
      <ToolPanelPopoverProse
        text={said ?? L("The review has not explained this name yet.")}
        said={said !== undefined}
      />
      {explanation.c === undefined ? null : (
        <CodeSnippetBox
          c={explanation.c}
          model={model}
          marked={explanationHighlight(explanation, explanation.c)}
        />
      )}
      {explanation.pin === undefined || onPin === undefined ? null : (
        <button
          type="button"
          className="code-popover-link code-popover-pin"
          onClick={() => {
            const pin = explanation.pin;
            if (pin === undefined) return;
            onClose();
            onPin(pin);
          }}
        >
          {L("Pin %1$@ in GPIO", explanation.pin)}
        </button>
      )}
      {/* The ways on from the name, side by side at the foot: its definition, and every place it is used. */}
      {onShowUsages === undefined && onGoToDefinition === undefined ? null : (
        <div className="code-popover-foot">
          {onGoToDefinition === undefined ? null : (
            // help: panel.code.highlight
            <button
              type="button"
              className="code-popover-link"
              title={L("Opens the place where this is defined")}
              onClick={() => {
                onClose();
                onGoToDefinition();
              }}
            >
              {L("Jump to Definition")}
            </button>
          )}
          {onShowUsages === undefined ? null : (
            // help: panel.code.usages
            <button
              type="button"
              className="code-popover-link"
              title={L("Lists where this is defined, read, written or used, in the Search tab")}
              onClick={() => {
                onClose();
                onShowUsages();
              }}
            >
              {L("Show Usages")}
            </button>
          )}
        </div>
      )}
      {removed ? (
        <>
          <h5 className="code-explanation-header">{L("Removed blocks")}</h5>
          {explanation.uses.length > MOST_USES ? (
            <ToolPanelPopoverScrolling>{uses}</ToolPanelPopoverScrolling>
          ) : (
            uses
          )}
        </>
      ) : null}
      {/* Where the words come from, last and smaller: the meaning is what the reader came
          for, the reference is for checking it. */}
      {split?.source === undefined ? null : (
        <p className="code-explanation-source">{split.source}</p>
      )}
    </ToolPanelPopover>
  );
}

/** More uses than this scroll inside the popover. */
const MOST_USES = 12;

/**
 * The name as the code writes it; the removed blocks' line has a title, and a p-code operation is
 * titled with the instruction it stands for.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.title
 */
export function explanationTitle(explanation: CodeExplanation): string {
  const subject = explanation.subject;
  if (subject.kind === "unreachable") return L("Unreachable blocks");
  if (subject.kind === "pcodeOperation") {
    return PCODE_INSTRUCTIONS[subject.name] ?? subject.name;
  }
  return explanation.name;
}

/**
 * The review's words; for the removed blocks, what the decompiler did; for a p-code operation,
 * what the instruction does and that it returns nothing.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.wordsText
 */
export function explanationWords(explanation: CodeExplanation): string | undefined {
  const subject = explanation.subject;
  if (subject.kind === "unreachable") {
    return L(
      "Ghidra's decompiler found that, with the values it knows, no path runs these blocks, and left them out of the C. Their instructions are still in the listing. A block that depends on what the hardware answers, such as a check Ghidra's model cannot fail, may still run on the board."
    );
  }
  if (subject.kind === "pcodeOperation") {
    // The processor model's names and what an instruction does are technical, like a mnemonic:
    // they stay in English and are not translated.
    const operation = subject.name;
    const general = `Ghidra gives the store and the load of a descriptor-table register one p-code operation, and writes both instructions as a call to it. The form says which: \`x = ${operation}()\` is the store — the operation returns the register's contents and the assignment puts them where the operand points; \`${operation}(x)\` is the load — the operand is the only argument and nothing is returned. A call with neither a result nor an argument is the store form too: the operand is an address the decompiler held in a register and did not name, so the write it makes does not appear in the C — the instruction itself is the record of it, \`SIDT [reg]\`.`;
    const words = PCODE_SENTENCES[operation];
    return words === undefined ? general : `${general}\n\n${words}`;
  }
  return explanation.text;
}

/**
 * The x86 operations Ghidra names as calls, with the two instructions each stands for: the store
 * and the load of the same register. A name not here is shown as the model writes it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.pcodeInstructions
 */
export const PCODE_INSTRUCTIONS: Readonly<Record<string, string>> = {
  InterruptDescriptorTableRegister: "SIDT / LIDT",
  GlobalDescriptorTableRegister: "SGDT / LGDT",
  LocalDescriptorTableRegister: "SLDT / LLDT",
};

/**
 * What the store form of each operation yields, in the words of the popover. English, not
 * translated: the operation names are the model's.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.pcodeSentences
 */
const PCODE_SENTENCES: Readonly<Record<string, string>> = {
  InterruptDescriptorTableRegister:
    "SIDT, the store form, returns the IDTR: in 32-bit mode a 2-byte limit, then the 4-byte base of the interrupt descriptor table, so that whoever reads that memory afterwards finds the table without being handed it.",
  GlobalDescriptorTableRegister:
    "SGDT, the store form, returns the GDTR: a 2-byte limit, then the 4-byte base of the global descriptor table.",
  LocalDescriptorTableRegister:
    "SLDT, the store form, returns the selector of the current local descriptor table.",
};

/**
 * The number and its enum; a type's kind and size; a field's declaration and offset; how many
 * blocks were removed.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.factsText
 */
export function explanationFacts(explanation: CodeExplanation, model: CodeModel): string {
  const subject = explanation.subject;
  switch (subject.kind) {
    case "unreachable":
      return L("%1$@ blocks removed from the C", String(subject.blocks));
    case "pcodeOperation":
      return `${subject.name} · p-code operation`;
    case "global": {
      const place = L(
        "%1$@ at address %2$@",
        explanation.kind ?? L("Data"),
        model.displayAddress(subject.address)
      );
      const value = explanation.value;
      return value === undefined ? place : `${place}\n${L("In the image: %1$@", value)}`;
    }
    case "constant": {
      const number = numberText(subject.value);
      const owner = explanation.enumName;
      return owner === undefined ? number : `${number} · enum ${owner}`;
    }
    case "type": {
      const kind = explanation.kind ?? "";
      if (explanation.size <= 0) return kind;
      return L("%1$@ · %2$@ bytes", kind, `0x${explanation.size.toString(16).toUpperCase()}`);
    }
    case "field": {
      const place = L(
        "at +0x%1$@ in %2$@",
        subject.offset.toString(16).toUpperCase(),
        subject.type
      );
      const declaration = explanation.declaration;
      const lines = [declaration === undefined ? place : `${declaration} · ${place}`];
      if (explanation.bits !== undefined) lines.push(bitsText(explanation.bits));
      const register = explanation.register;
      if (register !== undefined) {
        lines.push(
          explanation.registerIsCopy === true
            ? L(
                "Copy of register %1$@ at %2$@",
                register.name,
                model.displayAddress(register.address)
              )
            : L("Register %1$@ at %2$@", register.name, model.displayAddress(register.address))
        );
      }
      const access = explanation.access === undefined ? undefined : accessText(explanation.access);
      if (access !== undefined) lines.push(access);
      return lines.join("\n");
    }
  }
}

/**
 * Where a bit field's bits are, counted from the least significant bit of the byte the type
 * starts at: `Bit 4, 1 bit`, `Bits 2–4, 3 bits`.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.bitsText
 */
export function bitsText(bits: BitPlace): string {
  const first = bits.storage * 8 + bits.first;
  if (bits.count <= 1) return L("Bit %1$@, 1 bit", String(first));
  return L(
    "Bits %1$@–%2$@, %3$@ bits",
    String(first),
    String(first + bits.count - 1),
    String(bits.count)
  );
}

/**
 * What this place of the C does with the field: `Writes 0x0 — +3VALW rail off`,
 * `Compares with 0x0`; undefined when the value is not a number.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.accessText
 */
export function accessText(access: CodeFieldAccess): string | undefined {
  if (access.value === undefined) return undefined;
  const number = numberText(access.value);
  const text = access.kind === "write" ? L("Writes %1$@", number) : L("Compares with %1$@", number);
  return access.meaning === undefined ? text : `${text} — ${access.meaning}`;
}

/**
 * The line to set apart in the declaration: the field's, or the enum member's.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.highlightRange
 */
function explanationHighlight(explanation: CodeExplanation, c: string): CRange | undefined {
  const subject = explanation.subject;
  if (subject.kind === "field") {
    return fieldLineRange(c, subject.offset, explanation.name.split(".").pop() ?? "");
  }
  if (subject.kind === "constant") return memberRange(c, explanation.name);
  return undefined;
}

/** Each line of `text` with the range it covers, its line break left out. */
function lines(text: string): { readonly line: string; readonly range: CRange }[] {
  return lineStarts(text).map((start, at, starts) => {
    const next = starts[at + 1];
    const end = next === undefined ? text.length : next - 1;
    return { line: text.slice(start, end), range: { start, length: end - start } };
  });
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The line an enum gives its member — `    EFI_LOAD_ERROR = 0x80000001,` — as a range over the
 * whole line, comment and all. The name has to be the whole name, so `EFI_LOAD_ERROR` does not
 * find `EFI_LOAD_ERROR_2`.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.memberRange
 */
export function memberRange(c: string, name: string): CRange | undefined {
  const pattern = new RegExp(`^\\s*${escaped(name)}\\s*=`);
  return lines(c).find(({ line }) => pattern.test(line))?.range;
}

/**
 * The characters of a field's line in the type's C, `/* 0x04 *\/ … Name;`.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.lineRange
 */
export function fieldLineRange(c: string, offset: number, name: string): CRange | undefined {
  const mark = `/* 0x${offset.toString(16).toUpperCase().padStart(2, "0")} */`;
  const word = new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped(name)}($|[^\\p{L}\\p{N}_])`, "u");
  return lines(c).find(
    ({ line }) =>
      // A one-byte type's lines carry no offset mark: its fields are at 0.
      (line.includes(mark) || (offset === 0 && !line.includes("/* 0x") && line.includes(";"))) &&
      word.test(line)
  )?.range;
}

/**
 * The type's C on the page's own light ground in a rounded box, as Xcode sets a declaration:
 * coloured as the code is, the line asked about marked, a long line scrolling inside. A long enum
 * or structure opens at the member or field asked about, not at its first line.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeExplanationPopover.codeBox
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeSnippetBox
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeSnippetBox.init
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeSnippetBox.wantsUpdateLayer
 * @upstream Packages/CodeView/Sources/CodeView/CodeExplanationPopover.swift#CodeSnippetBox.updateLayer
 * @upstream-differs a box of the stylesheet, its ground and border the theme's
 */
function CodeSnippetBox({
  c,
  model,
  marked,
}: {
  readonly c: string;
  readonly model: CodeModel;
  readonly marked: CRange | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  // The box colours the C as the code is, and follows no link: it says what the type is.
  const tokens: CodeToken[] = lexC(model, c).map(({ start, length, kind }) => ({
    start,
    length,
    kind,
  }));
  const marks = marked === undefined ? [] : [{ name: "highlight", ...marked }];
  const markedLine =
    marked === undefined ? undefined : lineStarts(c.slice(0, marked.start)).length - 1;
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || markedLine === undefined) return;
    const line = element.querySelectorAll<HTMLElement>(".code-snippet-line")[markedLine];
    if (line === undefined) return;
    element.scrollTop = Math.max(
      0,
      line.offsetTop - (element.clientHeight - line.offsetHeight) / 2
    );
  }, [markedLine]);
  return (
    <div ref={box} className="code-snippet-box">
      {lines(c).map(({ range }) => (
        <div key={range.start} className="code-snippet-line">
          <Segments
            segments={lineSegments(c, range.start, range.start + range.length, tokens, marks, true)}
            onPress={() => {}}
          />
          {range.length === 0 ? "​" : null}
        </div>
      ))}
    </div>
  );
}
