import { describe, expect, it } from "vitest";
import {
  DependencyExpression,
  dependencyKind,
  operationName,
} from "@/firmware/uefi/dependencyExpression";
import { type EFIGUID, guid, guidBytes, guidText } from "@/firmware/uefi/efiGuid";

/**
 * The dependency-expression bytecode: what it reads as, and what it says when it does not read.
 *
 * @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests
 */

const a = guid("11111111-1111-1111-1111-111111111111");
const b = guid("22222222-2222-2222-2222-222222222222");
const c = guid("33333333-3333-3333-3333-333333333333");

const PUSH = 0x02;
const AND = 0x03;
const OR = 0x04;
const NOT = 0x05;
const ALWAYS = 0x06;
const NEVER = 0x07;
const END = 0x08;

const bytes = (values: readonly (readonly number[])[]): Uint8Array =>
  Uint8Array.from(values.flat());
const pushed = (one: EFIGUID): number[] => [PUSH, ...guidBytes(one)];
const pei = (body: Uint8Array | readonly number[]) =>
  new DependencyExpression("pei", Uint8Array.from(body));

describe("DependencyExpression — reading", () => {
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testAnAndChainReadsAsAnd
  it("reads an AND chain as AND", () => {
    const expression = pei(bytes([pushed(a), pushed(b), [AND], [END]]));
    expect(expression.text()).toBe(`${guidText(a)} AND ${guidText(b)}`);
    expect(expression.problems).toEqual([]);
    expect(expression.isMalformed).toBe(false);
    expect(expression.isAlways).toBe(false);
    expect(expression.isNever).toBe(false);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testTheConditionsAreAListWithAChoiceAsAGroup
  it("gives the conditions as a list, with a choice as a group of its own", () => {
    const d = guid("44444444-4444-4444-4444-444444444444");
    const expression = pei(
      bytes([
        pushed(a),
        pushed(b),
        [AND],
        pushed(c),
        pushed(d),
        [OR],
        pushed(a),
        [OR],
        [AND],
        [END],
      ])
    );
    expect(expression.conditions).toEqual([
      { kind: "guid", guid: a },
      { kind: "guid", guid: b },
      {
        kind: "anyOf",
        list: [
          { kind: "guid", guid: c },
          { kind: "guid", guid: d },
          { kind: "guid", guid: a },
        ],
      },
    ]);
    expect(pei([ALWAYS, END]).conditions).toEqual([{ kind: "always" }]);
    expect(pei(bytes([pushed(a), [NOT], [END]])).conditions).toEqual([
      { kind: "not", operand: { kind: "guid", guid: a } },
    ]);
    // One that does not read has none.
    expect(pei(bytes([pushed(a), [AND], [END]])).conditions).toBeUndefined();
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testOrNeedsParenthesesUnderAnd
  it("puts an OR under an AND in parentheses", () => {
    const expression = pei(bytes([pushed(a), pushed(b), [OR], pushed(c), [AND], [END]]));
    expect(expression.text()).toBe(`(${guidText(a)} OR ${guidText(b)}) AND ${guidText(c)}`);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testNotBindsTighterThanAnd
  it("binds NOT tighter than AND", () => {
    const expression = pei(bytes([pushed(a), [NOT], pushed(b), [AND], [END]]));
    expect(expression.text()).toBe(`NOT ${guidText(a)} AND ${guidText(b)}`);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testTrueAndFalseAreStatements
  it("reads TRUE and FALSE as statements", () => {
    expect(pei([ALWAYS, END]).text()).toBe("TRUE");
    expect(pei([ALWAYS, END]).isAlways).toBe(true);
    expect(pei([NEVER, END]).text()).toBe("FALSE");
    expect(pei([NEVER, END]).isNever).toBe(true);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testAnEmptyBodyIsAlways
  it("reads an empty body as always", () => {
    const expression = pei([]);
    expect(expression.text()).toBe("TRUE");
    expect(expression.isAlways).toBe(true);
    expect(expression.problems).toEqual([]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testNamesStandInForGUIDs
  it("lets names stand in for GUIDs", () => {
    const expression = pei(bytes([pushed(a), pushed(b), [AND], [END]]));
    const text = expression.text((one) =>
      guidText(one) === guidText(a) ? "Memory discovered" : undefined
    );
    expect(text).toBe(`Memory discovered AND ${guidText(b)}`);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testPushedGUIDsKeepFirstSightOrder
  it("keeps the pushed GUIDs in the order first seen", () => {
    const expression = pei(bytes([pushed(b), pushed(a), [AND], pushed(b), [OR], [END]]));
    expect(expression.pushedGUIDs).toEqual([b, a]);
  });
});

describe("DependencyExpression — problems", () => {
  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testAnUnknownOpcodeIsKeptAndStopsTheRead
  it("keeps an unknown opcode and stops the read", () => {
    const expression = pei([0x0a]);
    expect(expression.tokens.map((token) => operationName(token.operation))).toEqual(["0x0A"]);
    expect(expression.problems).toEqual([{ kind: "unknownOperation", code: 0x0a, at: 0 }]);
    expect(expression.isMalformed).toBe(true);
    expect(expression.text()).toBeUndefined();
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testATruncatedGUIDIsReported
  it("reports a truncated GUID", () => {
    const expression = pei([PUSH, 0x01, 0x02, 0x03]);
    expect(expression.problems).toEqual([{ kind: "truncatedGUID", at: 0 }]);
    expect(expression.tokens).toEqual([]);
    expect(expression.isMalformed).toBe(true);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testAnOperatorWithTooFewOperandsIsReported
  it("reports an operator with too few operands", () => {
    const expression = pei([AND, END]);
    expect(expression.problems).toEqual([{ kind: "missingOperands", at: 0 }]);
    expect(expression.isMalformed).toBe(true);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testTwoValuesAtEndAreLeftOver
  it("reports two values left at END", () => {
    const expression = pei(bytes([pushed(a), pushed(b), [END]]));
    expect(expression.problems).toEqual([{ kind: "leftoverValues", count: 2 }]);
    expect(expression.text()).toBeUndefined();
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testAMissingEndIsReported
  it("reports a missing END", () => {
    const expression = pei(pushed(a));
    expect(expression.problems).toEqual([{ kind: "missingEnd" }]);
    expect(expression.text()).toBe(guidText(a));
    expect(expression.isMalformed).toBe(true);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testZeroPaddingAfterEndIsNotAProblem
  it("takes zero padding after END as no problem", () => {
    expect(pei(bytes([pushed(a), [END], [0, 0, 0]])).problems).toEqual([]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testBytesAfterEndAreAWarning
  it("warns of bytes after END", () => {
    const expression = pei(bytes([pushed(a), [END], [0xaa, 0x00]]));
    expect(expression.problems).toEqual([{ kind: "bytesAfterEnd", count: 1 }]);
    expect(expression.isMalformed).toBe(false);
    expect(expression.text()).toBe(guidText(a));
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testAPrefixIsPartOfTheTextInDXE
  it("writes a prefix into the text in DXE", () => {
    const expression = new DependencyExpression("dxe", bytes([[0x00], pushed(a), [END]]));
    expect(expression.text()).toBe(`BEFORE ${guidText(a)}`);
    expect(expression.problems).toEqual([]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testAPrefixIsNotAllowedInPEI
  it("does not allow a prefix in PEI", () => {
    const expression = pei(bytes([[0x00], pushed(a), [END]]));
    expect(expression.problems).toEqual([
      { kind: "prefixNotAllowed", operation: { op: "before" }, at: 0 },
    ]);
    expect(expression.isMalformed).toBe(true);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testAPrefixAfterAValueIsMisplaced
  it("calls a prefix after a value misplaced", () => {
    const expression = new DependencyExpression("dxe", bytes([pushed(a), [0x01], [END]]));
    expect(expression.problems).toEqual([
      { kind: "prefixNotAtStart", operation: { op: "after" }, at: 17 },
    ]);
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testSectionTypesChooseTheKind
  it("takes the kind from the section type", () => {
    expect(dependencyKind(0x1b)).toBe("pei");
    expect(dependencyKind(0x13)).toBe("dxe");
    expect(dependencyKind(0x1c)).toBe("mm");
    expect(dependencyKind(0x10)).toBeUndefined();
  });

  // @upstream Packages/UEFIImage/Tests/UEFIImageTests/DependencyExpressionTests.swift#DependencyExpressionTests.testTheCpuPeiExpression
  it("reads the six-PPI expression CpuPei carries in CSME 15.bin", () => {
    const body = Uint8Array.from([
      0x02, 0x3d, 0x64, 0x94, 0xf8, 0x49, 0xc4, 0xd1, 0x42, 0x8e, 0xa8, 0x85, 0xbd, 0xd8, 0xc6,
      0x5b, 0xde, 0x02, 0x48, 0xd7, 0x08, 0x74, 0x8c, 0xfc, 0xe6, 0x4e, 0x92, 0x88, 0xc4, 0xbe,
      0xc0, 0x92, 0xa4, 0x10, 0x02, 0x7b, 0x1f, 0xaf, 0xe6, 0x3f, 0xfc, 0xda, 0x46, 0xa8, 0x28,
      0xa3, 0xb4, 0x57, 0xa4, 0x42, 0x82, 0x02, 0x9a, 0x44, 0x7a, 0x05, 0xdc, 0x1f, 0x06, 0x4c,
      0xbf, 0xc9, 0xf5, 0x3f, 0x6a, 0x99, 0xbb, 0x92, 0x02, 0xf5, 0x6e, 0xb8, 0x2a, 0xb5, 0xec,
      0x34, 0x41, 0xb5, 0x56, 0x38, 0x54, 0xca, 0x1f, 0xe1, 0xb4, 0x02, 0x25, 0x4d, 0xf3, 0x01,
      0xe2, 0x4d, 0xad, 0x23, 0x3f, 0xf3, 0x36, 0x35, 0x3f, 0xf3, 0x23, 0xf1, 0x03, 0x03, 0x03,
      0x03, 0x03, 0x08,
    ]);
    const expression = pei(body);
    expect(expression.problems).toEqual([]);
    expect(expression.tokens.length).toBe(12);
    expect(expression.pushedGUIDs.length).toBe(6);
    expect(guidText(expression.pushedGUIDs[0] as EFIGUID)).toBe(
      "F894643D-C449-42D1-8EA8-85BDD8C65BDE"
    );
    expect(guidText(expression.pushedGUIDs[5] as EFIGUID)).toBe(
      "01F34D25-4DE2-23AD-3FF3-36353FF323F1"
    );
    expect(expression.tokens.filter((token) => token.operation.op === "and").length).toBe(5);
    expect(expression.text()?.split(" AND ").length).toBe(6);
  });
});
