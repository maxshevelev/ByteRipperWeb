import { describe, expect, it } from "vitest";
import { CodeAddress, CodeArtifact, type CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { CodeIndexQuery } from "@/core/codeAnalysis/codeIndexQuery";
import { type CodeNode, CodeNodes } from "@/core/codeAnalysis/codeNodes";
import {
  type CodeUsage,
  CodeUsageNames,
  CodeUsagePart,
  CodeUsages,
} from "@/core/codeAnalysis/codeUsages";
import { parseJSON, swiftJSONString } from "@/core/codeAnalysis/json";

/** Where each thing the C names is used, by what the place does with it. */

const address = (value: number) => new CodeAddress(BigInt(value));
const node = (kind: CodeNode["kind"], name: string, c: string): CodeNode => ({
  kind,
  name,
  c,
  level: "full",
  gaps: [],
  address: undefined,
});
const inLine = (usage: CodeUsage | undefined) =>
  usage?.lineText.slice(usage.rangeInLine.start, usage.rangeInLine.end);

describe("the usages in the C", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.c
  const c = [
    "void Fan(UINT8 Level)",
    "{",
    "  UINT8 Old;",
    "  Old = gFan;",
    "  gFan = Level;",
    "  gFlags.Busy = 1;",
    "  if (gFlags.Busy != 0) Old++;",
    "  Apply((FAN_STATE *)&gFan, FAN_MAX);",
    "}",
  ].join("\n");

  /** Every place `word` stands in the C. */
  const places = (word: string) => {
    const found: number[] = [];
    for (let at = c.indexOf(word); at >= 0; at = c.indexOf(word, at + word.length)) found.push(at);
    return found;
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.spans
  const spans = (): unknown[][] => {
    const found: unknown[][] = [];
    const all = (word: string, kind: string, target?: string) => {
      for (const at of places(word)) {
        found.push(
          target === undefined ? [at, word.length, kind] : [at, word.length, kind, target]
        );
      }
    };
    all("Fan(", "function", "0x100");
    const last = found.at(-1);
    if (last !== undefined) last[1] = 3;
    all("Level", "parameter");
    all("Old", "local");
    all("gFan", "global", "0x80000");
    all("gFlags", "global", "0x80004");
    all("Apply", "function", "0x200");
    all("FAN_STATE", "type");
    all("FAN_MAX", "constant");
    return found;
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.artifact
  const artifact = () =>
    CodeArtifact.fromData(
      JSON.stringify({
        script_version: 13,
        functions: [
          {
            entry: "0x100",
            name: "Fan",
            c,
            c_spans: spans(),
            c_fields: places("Busy").map((at) => [at, 4, "FLAGS", 0]),
            instructions: [{ address: "0x100", bytes: "C3", text: "RET" }],
          },
        ],
      })
    );
  const fan = () => artifact().functions[0] as CodeFunction;

  // A name as an agent writes it: a function, a global, a type, a constant, `Type.field`,
  // `Function:local`, an address.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.testAQueryTakesANameAsTheCWritesIt
  it("takes a name in a query as the C writes it", () => {
    const usages = new CodeUsages();
    usages.addFunction(fan());
    const names = CodeUsageNames.make({
      functions: new Map([
        ["Fan", address(0x100)],
        ["Apply", address(0x200)],
      ]),
      globals: new Map([
        ["gFan", address(0x80000)],
        ["gFlags", address(0x80004)],
      ]),
      types: new Set(["FAN_STATE", "FLAGS"]),
      constants: new Set(["FAN_MAX"]),
    });
    const query = new CodeIndexQuery(CodeNodes.make([], new Set()), usages, names);
    expect(query.subject("Apply")).toEqual({ kind: "function", address: address(0x200) });
    expect(query.subject(" gFan ")).toEqual({ kind: "global", address: address(0x80000) });
    expect(query.subject("FAN_STATE")).toEqual({ kind: "type", name: "FAN_STATE" });
    expect(query.subject("FAN_MAX")).toEqual({ kind: "constant", name: "FAN_MAX" });
    expect(query.subject("FLAGS.Busy")).toEqual({ kind: "field", type: "FLAGS", offset: 0 });
    expect(query.subject("FLAGS.Idle"), "a field no C writes").toBeUndefined();
    expect(query.subject("Fan:Old")).toEqual({
      kind: "local",
      function: address(0x100),
      name: "Old",
    });
    expect(query.subject("0x100:Level")).toEqual({
      kind: "local",
      function: address(0x100),
      name: "Level",
    });
    expect(query.subject("Fan:Nothing")).toBeUndefined();
    expect(query.subject("0x80004")).toEqual({ kind: "global", address: address(0x80004) });
    expect(query.subject("Missing")).toBeUndefined();
    expect(query.name({ kind: "local", function: address(0x100), name: "Old" })).toBe("Fan:Old");
    expect(query.name({ kind: "field", type: "FLAGS", offset: 0 })).toBe("FLAGS.Busy");
    expect(query.name({ kind: "field", type: "FLAGS", offset: 4 })).toBe("FLAGS+0x4");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.testEachPlaceIsAReadAWriteACallOrTheDefinition
  it("takes each place for a read, a write, a call or the definition", () => {
    const usages = new CodeUsages();
    usages.addFunction(fan());
    const kinds = (subject: Parameters<CodeUsages["usages"]>[0]) =>
      usages.usages(subject).map((usage) => usage.kind);

    expect(kinds({ kind: "global", address: address(0x80000) }), "gFan = …; = gFan; &gFan").toEqual(
      ["write", "read", "read"]
    );
    expect(kinds({ kind: "global", address: address(0x80004) }), "gFlags.Busy = 1 writes").toEqual([
      "write",
      "read",
    ]);
    expect(kinds({ kind: "field", type: "FLAGS", offset: 0 })).toEqual(["write", "read"]);
    expect(
      kinds({ kind: "local", function: address(0x100), name: "Old" }),
      "declared, assigned, stepped"
    ).toEqual(["definition", "write", "write"]);
    expect(kinds({ kind: "local", function: address(0x100), name: "Level" })).toEqual([
      "definition",
      "read",
    ]);
    expect(kinds({ kind: "function", address: address(0x100) })).toEqual(["definition"]);
    expect(kinds({ kind: "function", address: address(0x200) })).toEqual(["call"]);
    expect(kinds({ kind: "type", name: "FAN_STATE" })).toEqual(["use"]);
    expect(kinds({ kind: "constant", name: "FAN_MAX" })).toEqual(["use"]);

    const write = usages.usages({ kind: "global", address: address(0x80000) })[0];
    expect(write?.lineText).toBe("  gFan = Level;");
    expect(write?.rangeInLine).toEqual({ start: 2, end: 6 });
    expect(write?.place).toEqual({ kind: "function", entry: address(0x100) });

    // Taken in again, a function replaces what it held.
    usages.addFunction(fan());
    expect(kinds({ kind: "global", address: address(0x80000) }).length).toBe(3);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.testTheNodesHoldTheDefinitions
  it("finds the definitions in the nodes", () => {
    const nodes = CodeNodes.make(
      [
        node("type", "FLAGS", "typedef struct _FLAGS {\n    UINT8 Busy : 1;\n} FLAGS;"),
        node(
          "constant",
          "FAN_LEVEL",
          "typedef enum {\n    FAN_MAX = 7,\n    FAN_OFF = 0\n} FAN_LEVEL;"
        ),
        node(
          "variable",
          "Variables",
          "UINT8 gFan; /* at 0x80000 */\nFLAGS gFlags; /* at 0x80004 */"
        ),
        node(
          "constant",
          "Table",
          "const STEP Table[2] = { /* at 0x2149C */\n    { GpioEnable, 10 },\n    { gFanStep, 0 }\n};"
        ),
      ],
      new Set()
    );
    const usages = new CodeUsages();
    usages.addNodes(
      nodes,
      CodeUsageNames.make({
        functions: new Map([["GpioEnable", address(0x500)]]),
        globals: new Map([["gFanStep", address(0x80010)]]),
      })
    );
    const entry = usages.usages({ kind: "function", address: address(0x500) });
    expect(
      entry.map((usage) => usage.kind),
      "a table's entry points at the function"
    ).toEqual(["read"]);
    expect(entry[0]?.place).toEqual({ kind: "node", index: 3 });
    expect(entry[0]?.lineText).toBe("    { GpioEnable, 10 },");
    expect(
      usages.usages({ kind: "global", address: address(0x80010) }).map((usage) => usage.kind)
    ).toEqual(["read"]);
    const type = usages.usages({ kind: "type", name: "FLAGS" });
    expect(type.map((usage) => usage.kind)).toEqual(["definition"]);
    expect(type[0]?.lineText).toBe("} FLAGS;");
    expect(
      usages.usages({ kind: "constant", name: "FAN_MAX" }).map((usage) => usage.place)
    ).toEqual([{ kind: "node", index: 1 }]);
    expect(usages.usages({ kind: "constant", name: "FAN_OFF" })[0]?.lineText).toBe(
      "    FAN_OFF = 0"
    );
    const gFan = usages.usages({ kind: "global", address: address(0x80000) })[0];
    expect(gFan?.kind).toBe("definition");
    expect(gFan?.rangeInLine).toEqual({ start: 6, end: 10 });
    expect(usages.usages({ kind: "global", address: address(0x80004) })[0]?.place).toEqual({
      kind: "node",
      index: 2,
    });
    const table = usages.usages({ kind: "global", address: address(0x2149c) });
    expect(
      table.map((usage) => usage.kind),
      "a table is defined on its first line"
    ).toEqual(["definition"]);
    expect(inLine(table[0])).toBe("Table");
    expect(table[0]?.place).toEqual({ kind: "node", index: 3 });
  });

  // A datum is defined where its name stands, not where a value that is a name too does.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.testADatumWithANameForItsValueIsDefinedAtItsOwnName
  it("defines a datum whose value is a name at its own name", () => {
    const nodes = CodeNodes.make(
      [
        node(
          "constant",
          "gST",
          "/* The system table */\nconst EFI_SYSTEM_TABLE * gST = NULL; /* at 0x32BB0 */"
        ),
      ],
      new Set()
    );
    const usages = new CodeUsages();
    usages.addNodes(nodes, CodeUsageNames.make({ globals: new Map([["gST", address(0x32bb0)]]) }));
    const found = usages.usages({ kind: "global", address: address(0x32bb0) });
    expect(
      found.map((usage) => usage.kind),
      "and its name is no read of itself"
    ).toEqual(["definition"]);
    const range = found[0]?.range;
    expect(nodes.nodes[0]?.c.slice(range?.start, range?.end)).toBe("gST");
    expect(inLine(found[0])).toBe("gST");
  });

  // Two subjects read as one: one subject's order, a shared place once.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.testSeveralSubjectsAreOneList
  it("lists several subjects as one", () => {
    const nodes = CodeNodes.make(
      [
        node("variable", "Variables", "UINT8 gA; /* at 0x80000 */\nUINT8 gB; /* at 0x80001 */"),
        node("constant", "Table", "const STEP Table[2] = {\n    { gB, 1 },\n    { gA, 0 }\n};"),
      ],
      new Set()
    );
    const usages = new CodeUsages();
    usages.addNodes(
      nodes,
      CodeUsageNames.make({
        globals: new Map([
          ["gA", address(0x80000)],
          ["gB", address(0x80001)],
        ]),
      })
    );
    const a = { kind: "global", address: address(0x80000) } as const;
    const b = { kind: "global", address: address(0x80001) } as const;
    const both = usages.usagesOfAll([a, b]);
    expect(both.map((usage) => usage.kind)).toEqual(["definition", "definition", "read", "read"]);
    expect(
      both.filter((usage) => usage.kind === "read").map((usage) => usage.lineText),
      "in the order of the C, not one subject after the other"
    ).toEqual(["    { gB, 1 },", "    { gA, 0 }"]);
    expect(usages.usagesOfAll([a, a]).length, "a subject twice is listed once").toBe(2);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/CodeUsagesTests.swift#CodeUsagesTests.testAFieldIsDefinedOnItsTypesLine
  it("defines a field on its type's line", () => {
    const nodes = CodeNodes.make(
      [
        node(
          "type",
          "STEP",
          "typedef struct _STEP {\n    /* 0x00 */ STEP_Fn * Step; // step\n    /* 0x04 */ UINT8 Busy : 1;\n    /* 0x05 */ UINT8 Name[3];\n} STEP;"
        ),
      ],
      new Set()
    );
    const usages = new CodeUsages();
    usages.addNodes(nodes, CodeUsageNames.make());
    expect(
      usages.usages({ kind: "field", type: "STEP", offset: 0 })[0]?.lineText.includes("Step;")
    ).toBe(true);
    expect(inLine(usages.usages({ kind: "field", type: "STEP", offset: 4 })[0])).toBe("Busy");
    expect(inLine(usages.usages({ kind: "field", type: "STEP", offset: 5 })[0])).toBe("Name");
  });
});

describe("a part of the index", () => {
  // Two functions: `Fan` writes `gFan`, `Idle` reads it.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.artifact
  const artifact = () => {
    const spans = (c: string, marks: [string, string, string][]) =>
      marks.map(([word, kind, target]) => [c.indexOf(word), word.length, kind, target]);
    const fan = "void Fan(void)\n{\n  gFan = 1;\n}";
    const idle = "void Idle(void)\n{\n  if (gFan != 0) return;\n}";
    return CodeArtifact.fromData(
      JSON.stringify({
        script_version: 13,
        ghidra: "12.2",
        blocks: [
          { name: "ram", start: "0x80000", end: "0x80FFF", executable: false, initialized: false },
        ],
        symbols: [{ address: "0x80000", name: "gFan", type: "UINT8", source: "USER_DEFINED" }],
        functions: [
          {
            entry: "0x100",
            name: "Fan",
            c: fan,
            c_spans: spans(fan, [
              ["Fan", "function", "0x100"],
              ["gFan", "global", "0x80000"],
            ]),
          },
          {
            entry: "0x200",
            name: "Idle",
            c: idle,
            c_spans: spans(idle, [
              ["Idle", "function", "0x200"],
              ["gFan", "global", "0x80000"],
            ]),
          },
        ],
      })
    );
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ContentStoreCodeIndexTests.swift#ContentStoreCodeIndexTests.testAPartComesBackAsItWent
  // @upstream-differs no store is made: upstream's test makes one and never reads it
  it("comes back as it went", () => {
    const idle = artifact().functions[1] as CodeFunction;
    const part = CodeUsages.partOfFunction(idle);
    const encoded = swiftJSONString(CodeUsagePart.encode(part));
    expect(CodeUsagePart.decode(parseJSON(encoded), "$")).toEqual(part);
    const whole = new CodeUsages();
    whole.addFunction(idle);
    const read = new CodeUsages();
    read.addPart(part, idle.entry);
    const gFan = { kind: "global", address: address(0x80000) } as const;
    expect(read.usages(gFan)).toEqual(whole.usages(gFan));
    read.removeFunction(idle.entry);
    expect(read.usages(gFan).length).toBe(0);
  });
});
