import { bareHexNumber, hexNumber } from "@/core/hexText/hexText";
import { L } from "@/core/localization/localization";
import { type EFIGUID, guidEquals, guidFromBytes, guidText } from "@/firmware/uefi/efiGuid";

/**
 * A module's dependency expression — the bytecode a PEI, DXE or MM driver carries to say which
 * PPIs or protocols must exist before the dispatcher may call it
 * (`Design/UEFI/UEFI_IMAGE_FORMAT.md` §6.5 upstream).
 *
 * The section body is a postfix expression: `PUSH <GUID>` pushes whether that PPI is installed,
 * `AND`, `OR` and `NOT` combine the values, `TRUE` and `FALSE` are literals, and `END` finishes
 * it. A dependency expression is evaluated by the PEI core or the DXE dispatcher, not by this app
 * — what is read here is the expression as written, not a verdict about the running firmware.
 *
 * The parser keeps every token and every problem it found, because a dependency expression that
 * does not parse is exactly what a bench wants to see: an unknown opcode, an operand missing, or
 * bytes after `END` are all things a vendor's build can leave behind.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression
 */

/**
 * Which dispatcher reads it: the section type says.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Kind
 */
export type DependencyKind = "pei" | "dxe" | "mm";

/** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Kind.init */
export function dependencyKind(sectionType: number): DependencyKind | undefined {
  switch (sectionType) {
    case 0x1b:
      return "pei";
    case 0x13:
      return "dxe";
    case 0x1c:
      return "mm";
    default:
      return undefined;
  }
}

/**
 * The name the section type already uses, for a detail row or an agent that has the kind but not
 * the section.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Kind.title
 */
export function dependencyKindTitle(kind: DependencyKind): string {
  return kind.toUpperCase();
}

/**
 * One opcode, with the GUID a `PUSH` carries. An opcode nobody has defined is kept with its
 * number: it is the finding, not something to drop.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Operation
 */
export type DependencyOperation =
  | { readonly op: "push"; readonly guid: EFIGUID }
  | { readonly op: "and" | "or" | "not" | "always" | "never" | "end" | "before" | "after" | "sor" }
  | { readonly op: "unknown"; readonly code: number };

const OPERATION_NAMES = {
  push: "PUSH",
  and: "AND",
  or: "OR",
  not: "NOT",
  always: "TRUE",
  never: "FALSE",
  end: "END",
  before: "BEFORE",
  after: "AFTER",
  sor: "SOR",
} as const;

/**
 * The specification's spelling, which is what a table should show.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Operation.name
 */
export function operationName(operation: DependencyOperation): string {
  return operation.op === "unknown"
    ? `0x${bareHexNumber(operation.code, { digits: 2 })}`
    : OPERATION_NAMES[operation.op];
}

/**
 * The GUID of a `PUSH`, and nothing for every other opcode.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Operation.guid
 */
export function operationGuid(operation: DependencyOperation): EFIGUID | undefined {
  return operation.op === "push" ? operation.guid : undefined;
}

/**
 * One opcode and where it is, in the section body's space.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Token
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Token.offset
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Token.operation
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Token.init
 */
export interface DependencyToken {
  readonly offset: number;
  readonly operation: DependencyOperation;
}

/**
 * Something the expression does not obey. A `bytesAfterEnd` is a warning; the rest mean the
 * expression cannot be read as the format says it should be.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Problem
 */
export type DependencyProblem =
  | { readonly kind: "unknownOperation"; readonly code: number; readonly at: number }
  | { readonly kind: "truncatedGUID"; readonly at: number }
  | { readonly kind: "missingOperands"; readonly at: number }
  | { readonly kind: "leftoverValues"; readonly count: number }
  | { readonly kind: "missingEnd" }
  | { readonly kind: "bytesAfterEnd"; readonly count: number }
  | {
      readonly kind: "prefixNotAtStart" | "prefixNotAllowed";
      readonly operation: DependencyOperation;
      readonly at: number;
    };

/** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Problem.isStructural */
export function isStructuralProblem(problem: DependencyProblem): boolean {
  return problem.kind !== "bytesAfterEnd";
}

/**
 * One sentence, for the detail row or an agent, in the language in force (`withEnglish` for an
 * agent). The offsets and opcodes are the specification's own spellings.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Problem.text
 */
export function dependencyProblemText(problem: DependencyProblem): string {
  switch (problem.kind) {
    case "unknownOperation":
      return L(
        "Unknown dependency operation %1$@ at %2$@.",
        `0x${bareHexNumber(problem.code, { digits: 2 })}`,
        hexNumber(problem.at)
      );
    case "truncatedGUID":
      return L("The dependency expression ends inside a GUID at %1$@.", hexNumber(problem.at));
    case "missingOperands":
      return L("The dependency expression needs more operands at %1$@.", hexNumber(problem.at));
    case "leftoverValues":
      return L("The dependency expression leaves values on the stack (%1$@).", `${problem.count}`);
    case "missingEnd":
      return L("The dependency expression has no END.");
    case "bytesAfterEnd":
      return L("The dependency expression has bytes after END (%1$@).", `${problem.count}`);
    case "prefixNotAtStart":
      return L(
        "The dependency expression uses %1$@ at %2$@; it belongs only at its start.",
        operationName(problem.operation),
        hexNumber(problem.at)
      );
    case "prefixNotAllowed":
      return L(
        "A PEI dependency expression cannot use %1$@ (at %2$@).",
        operationName(problem.operation),
        hexNumber(problem.at)
      );
  }
}

/**
 * The expression as a reader takes it in: what must all hold, a choice as a group of its own. A
 * chain of the same operator is one list — `A AND B AND C` is three conditions, not a nest of
 * pairs.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Condition
 */
export type DependencyCondition =
  | { readonly kind: "guid"; readonly guid: EFIGUID }
  | { readonly kind: "not"; readonly operand: DependencyCondition }
  /** Every one of these holds. */
  | { readonly kind: "allOf"; readonly list: readonly DependencyCondition[] }
  /** One of these, at least, holds. */
  | { readonly kind: "anyOf"; readonly list: readonly DependencyCondition[] }
  | { readonly kind: "always" }
  | { readonly kind: "never" };

/** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Expression */
type Expression =
  | { readonly kind: "guid"; readonly guid: EFIGUID }
  | { readonly kind: "constant"; readonly value: boolean }
  | { readonly kind: "not"; readonly operand: Expression }
  | { readonly kind: "and" | "or"; readonly left: Expression; readonly right: Expression };

/** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.Expression.precedence */
function precedence(expression: Expression): number {
  switch (expression.kind) {
    case "or":
      return 1;
    case "and":
      return 2;
    case "not":
      return 3;
    default:
      return 4;
  }
}

/** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression */
export class DependencyExpression {
  /** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.kind */
  readonly kind: DependencyKind;
  /**
   * Every opcode in the order it was read, including the one this parser stopped at.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.tokens
   */
  readonly tokens: readonly DependencyToken[];
  /** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.problems */
  readonly problems: readonly DependencyProblem[];
  /**
   * The expression as a tree, when it read to exactly one value.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.root
   */
  private readonly root: Expression | undefined;
  /**
   * The first `BEFORE`, `AFTER` or `SOR`, which is not part of the boolean expression but does
   * change when the module is dispatched.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.prefix
   */
  private readonly prefix: DependencyOperation | undefined;

  /** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.init */
  constructor(kind: DependencyKind, bytes: Uint8Array, offset = 0) {
    this.kind = kind;
    const tokens: DependencyToken[] = [];
    const problems: DependencyProblem[] = [];
    const stack: Expression[] = [];
    let prefix: DependencyOperation | undefined;
    let seenValue = false;
    let broken = false;
    let ended = false;
    let index = 0;

    // An empty body is the same statement as `TRUE`: no dependency.
    if (bytes.length === 0) {
      this.tokens = [];
      this.problems = [];
      this.root = { kind: "constant", value: true };
      this.prefix = undefined;
      return;
    }

    while (index < bytes.length) {
      const at = offset + index;
      const code = bytes[index] ?? 0;
      switch (code) {
        case 0x02: {
          if (index + 17 > bytes.length) {
            // No GUID to keep, and no opcode to pretend it was: the offset is the finding.
            problems.push({ kind: "truncatedGUID", at });
            broken = true;
            index = bytes.length;
            break;
          }
          const guid = guidFromBytes(bytes, index + 1);
          tokens.push({ offset: at, operation: { op: "push", guid } });
          if (!broken) stack.push({ kind: "guid", guid });
          seenValue = true;
          index += 17;
          break;
        }
        case 0x03:
        case 0x04: {
          const op = code === 0x03 ? "and" : "or";
          tokens.push({ offset: at, operation: { op } });
          if (!broken) {
            const right = stack.pop();
            const left = stack.pop();
            if (left === undefined || right === undefined) {
              problems.push({ kind: "missingOperands", at });
              broken = true;
              index += 1;
              break;
            }
            stack.push({ kind: op, left, right });
          }
          index += 1;
          break;
        }
        case 0x05: {
          tokens.push({ offset: at, operation: { op: "not" } });
          if (!broken) {
            const operand = stack.pop();
            if (operand === undefined) {
              problems.push({ kind: "missingOperands", at });
              broken = true;
              index += 1;
              break;
            }
            stack.push({ kind: "not", operand });
          }
          index += 1;
          break;
        }
        case 0x06:
        case 0x07:
          tokens.push({ offset: at, operation: { op: code === 0x06 ? "always" : "never" } });
          if (!broken) stack.push({ kind: "constant", value: code === 0x06 });
          seenValue = true;
          index += 1;
          break;
        case 0x08: {
          tokens.push({ offset: at, operation: { op: "end" } });
          ended = true;
          index += 1;
          let after = 0;
          for (let rest = index; rest < bytes.length; rest++) if (bytes[rest] !== 0) after += 1;
          if (after > 0) problems.push({ kind: "bytesAfterEnd", count: after });
          index = bytes.length;
          break;
        }
        case 0x00:
        case 0x01:
        case 0x09: {
          const operation: DependencyOperation = {
            op: code === 0x00 ? "before" : code === 0x01 ? "after" : "sor",
          };
          tokens.push({ offset: at, operation });
          if (kind === "pei") {
            problems.push({ kind: "prefixNotAllowed", operation, at });
          } else if (seenValue || prefix !== undefined) {
            problems.push({ kind: "prefixNotAtStart", operation, at });
          } else {
            prefix = operation;
          }
          index += 1;
          break;
        }
        default:
          tokens.push({ offset: at, operation: { op: "unknown", code } });
          problems.push({ kind: "unknownOperation", code, at });
          broken = true;
          index = bytes.length;
      }
    }

    // A read that stopped at a broken opcode already says why it stopped; a missing END on top
    // of that would be the consequence, not a second finding.
    if (!ended && !broken) problems.push({ kind: "missingEnd" });
    if (!broken && stack.length === 1) {
      this.root = stack[0];
    } else {
      this.root = undefined;
      if (!broken && ended && stack.length > 1) {
        problems.push({ kind: "leftoverValues", count: stack.length });
      } else if (!broken && ended && stack.length === 0) {
        problems.push({ kind: "missingOperands", at: offset + bytes.length });
      }
    }
    this.tokens = tokens;
    this.problems = problems;
    this.prefix = prefix;
  }

  /**
   * The PPIs the expression asks for, in the order first seen; duplicates say nothing more than
   * the first.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.pushedGUIDs
   */
  get pushedGUIDs(): EFIGUID[] {
    const guids: EFIGUID[] = [];
    for (const token of this.tokens) {
      const guid = operationGuid(token.operation);
      if (guid !== undefined && !guids.some((seen) => guidEquals(seen, guid))) guids.push(guid);
    }
    return guids;
  }

  /**
   * A statement that always holds: `TRUE`, or a section with no bytes.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.isAlways
   */
  get isAlways(): boolean {
    return this.root?.kind === "constant" && this.root.value;
  }

  /**
   * A statement that never holds: `FALSE`.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.isNever
   */
  get isNever(): boolean {
    return this.root?.kind === "constant" && !this.root.value;
  }

  /**
   * Whether the expression has a problem that stops it being read as the format says. Bytes
   * after `END` do not: they are padding by another name.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.isMalformed
   */
  get isMalformed(): boolean {
    return this.problems.some(isStructuralProblem);
  }

  /**
   * The expression in infix form, with a name for a GUID where one is known. Nothing when the
   * operator stack did not come down to one value.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.text
   */
  text(name: (guid: EFIGUID) => string | undefined = () => undefined): string | undefined {
    if (this.root === undefined) return undefined;
    const body = render(this.root, 0, name);
    return this.prefix === undefined ? body : `${operationName(this.prefix)} ${body}`;
  }

  /**
   * The conditions that must all hold, in the order the expression gives them; nothing when it
   * does not read to one value. `TRUE` is `[always]`.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.conditions
   */
  get conditions(): DependencyCondition[] | undefined {
    if (this.root === undefined) return undefined;
    const made = condition(this.root);
    return made.kind === "allOf" ? [...made.list] : [made];
  }

  /**
   * `BEFORE`, `AFTER` or `SOR` ahead of the expression, in a DXE or MM module; nothing when there
   * is none.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.dispatchPrefix
   */
  get dispatchPrefix(): DependencyOperation | undefined {
    return this.prefix;
  }
}

/** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.condition */
function condition(expression: Expression): DependencyCondition {
  switch (expression.kind) {
    case "guid":
      return { kind: "guid", guid: expression.guid };
    case "constant":
      return { kind: expression.value ? "always" : "never" };
    case "not":
      return { kind: "not", operand: condition(expression.operand) };
    case "and":
    case "or": {
      const group = expression.kind === "and" ? "allOf" : "anyOf";
      return { kind: group, list: flattened(expression.left, expression.right, group) };
    }
  }
}

/** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.flattened */
function flattened(
  left: Expression,
  right: Expression,
  same: "allOf" | "anyOf"
): DependencyCondition[] {
  return [left, right].flatMap((part) => {
    const made = condition(part);
    return made.kind === same ? [...made.list] : [made];
  });
}

/** @upstream Packages/UEFIImage/Sources/UEFIImage/DependencyExpression.swift#DependencyExpression.render */
function render(
  expression: Expression,
  parent: number,
  name: (guid: EFIGUID) => string | undefined
): string {
  const own = precedence(expression);
  let text: string;
  switch (expression.kind) {
    case "guid":
      text = name(expression.guid) ?? guidText(expression.guid);
      break;
    case "constant":
      text = expression.value ? "TRUE" : "FALSE";
      break;
    case "not":
      text = `NOT ${render(expression.operand, own, name)}`;
      break;
    case "and":
    case "or":
      text = `${render(expression.left, own, name)} ${expression.kind.toUpperCase()} ${render(expression.right, own, name)}`;
      break;
  }
  return own < parent ? `(${text})` : text;
}
