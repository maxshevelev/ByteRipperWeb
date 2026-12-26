import { beforeEach, describe, expect, it } from "vitest";
import { CodeAddress, CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import { readJSON } from "@/core/codeAnalysis/json";
import { LibraryCode } from "@/core/codeAnalysis/libraryCode";
import { LibraryBody, LibraryIndex } from "@/core/codeAnalysis/libraryIndex";
import { LibraryView } from "@/core/codeAnalysis/libraryView";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { memoryStore, sortedJSON } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";

// A library function has one description: a reader gets it from the registry entry, whatever the
// module's own project still holds, and what is the module's stays the module's.
// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests
describe("LibraryView", () => {
  let store: ContentStore;
  const source = SHA256Digest.of(encodeUtf8("source"));
  const body = LibraryBody.make(0x15, "00112233445566aa", "0123456789abcdef");
  const key = LibraryBody.key(body);

  beforeEach(async () => {
    store = await memoryStore();
  });

  /** Where a token is in the C, in UTF-16 units: `NSString.range(of:)`. */
  const at = (text: string, token: string) => text.indexOf(token);

  // The entry's function: at 0x1000, it calls 0x2000, printed `Theirs`.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.entryObject
  const entryObject = (plate = "EDK2 CopyMem"): Uint8Array => {
    const c = "void CopyMem(void) {\n  Theirs(Count);\n}\n";
    return sortedJSON({
      schema: 1,
      name: "CopyMem",
      kind: "edk2",
      plate,
      signature: "void CopyMem(void)",
      function: {
        entry: "0x1000",
        name: "CopyMem",
        signature: "void CopyMem(void)",
        c,
        c_spans: [
          [at(c, "Theirs"), 6, "function", "0x2000"],
          [at(c, "Count"), 5, "local"],
        ],
        c_sites: [[at(c, "Theirs"), 6, "0x1004"]],
        instructions: [
          { address: "0x1000", bytes: "90", text: "NOP" },
          {
            address: "0x1004",
            bytes: "e8",
            text: "CALL 0x2000",
            references: [{ to: "0x2000", type: "UNCONDITIONAL_CALL" }],
          },
        ],
      },
    });
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.register
  // @upstream-differs the app never writes the registry: the entry's object and the index that
  // names it are written as a mirror copies them, where upstream offers the entry through
  // `putLibraryEntries`
  const register = async (object: Uint8Array): Promise<void> => {
    const digest = await store.putObject(object);
    await store.mirrorLibrary({
      ...LibraryIndex.make(),
      entries: {
        [key]: {
          version: 1,
          entry: digest,
          name: "CopyMem",
          kind: "edk2",
          source: { module: source, address: "0x1000", rev: 1, by: "agent" },
          variants: [{ body, module: source }],
        },
      },
      bodies: { [key]: key },
    });
  };

  // The module's own copy: another name, other C, other addresses.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.moduleArtifact
  const moduleArtifact = (pending = false, bodyKey?: string): CodeArtifact => {
    const link = bodyKey === undefined;
    const fn: Record<string, unknown> = {
      entry: "0x9000",
      name: "OwnName",
      signature: "int OwnName(int param_1)",
      review_level: "full",
      review_gaps: ["plate"],
      callers: ["0x9500"],
      body: bodyKey ?? key,
    };
    if (link) fn.registry = key;
    if (pending) {
      fn.fingerprint = "pending";
    } else {
      fn.c = "int OwnName(int param_1) { MyCallee(); uVar1 = 1; }";
      fn.instructions = [
        { address: "0x9000", bytes: "90", text: "NOP" },
        {
          address: "0x9004",
          bytes: "e8",
          text: "CALL 0xA000",
          references: [{ to: "0xA000", type: "UNCONDITIONAL_CALL" }],
        },
      ];
    }
    return CodeArtifact.fromData(
      sortedJSON({
        script_version: 10,
        ghidra: "12.2",
        functions: [fn, { entry: "0xA000", name: "MyCallee" }],
      })
    );
  };

  const read = async (artifact: CodeArtifact): Promise<CodeFunction> => {
    const fn = (await store.throughRegistry(artifact)).functions[0];
    if (fn === undefined) throw new Error("no function");
    return fn;
  };

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAFunctionReadsAsItsEntryAndWhatIsTheModulesStays
  it("reads a function as its entry, and what is the module's stays", async () => {
    await register(entryObject());
    const fn = await read(moduleArtifact());
    expect(fn.name).toBe("CopyMem");
    expect(fn.signature).toBe("void CopyMem(void)");
    expect(fn.reviewLevel).toBe("library");
    expect(fn.reviewGaps).toEqual([]);
    expect(fn.libraryKind).toBe("edk2");
    expect(fn.libraryEntry?.id).toBe(key);
    // Nothing of the module's copy shows.
    expect(fn.c?.includes("uVar1") ?? true).toBe(false);
    // Its place stays this module's.
    expect(fn.entry.value).toBe(0x9000n);
    expect(fn.callers.map((each) => each.value)).toEqual([0x9500n]);
    expect(fn.instructions[0]?.address.value).toBe(0x9000n);
  });

  // What the C names is this module's: the callee's name and address, by the reference of the
  // same instruction, and every position follows.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testTheEntrysCOfACalleeIsTheModules
  it("prints what the entry's C names by the module's own name and address", async () => {
    await register(entryObject());
    const fn = await read(moduleArtifact());
    const c = fn.c ?? "";
    expect(c).toContain("MyCallee(Count)");
    expect(c).not.toContain("Theirs");
    const span = fn.cSpans.find((each) => each.kind === "function");
    expect(span?.target?.value).toBe(0xa000n);
    const text = (start: number, length: number) => c.slice(start, start + length);
    expect(span === undefined ? "" : text(span.start, span.length)).toBe("MyCallee");
    const local = fn.cSpans.find((each) => each.kind === "local");
    // A span after the rename follows it.
    expect(local === undefined ? "" : text(local.start, local.length)).toBe("Count");
    expect(fn.cSites[0]?.address.value).toBe(0x9004n);
  });

  // A callee that is in the registry prints the registry's name.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testACallerPrintsTheEntrysNameOfItsCallee
  it("names a callee the registry holds by its entry", async () => {
    await register(entryObject());
    const artifact = CodeArtifact.fromData(
      sortedJSON({
        script_version: 10,
        ghidra: "12.2",
        functions: [{ entry: "0x9000", registry: key, body: key }],
      })
    );
    expect((await read(artifact)).name).toBe("CopyMem");
  });

  // A function shown from the index has no code yet: it still reads as the entry, and its code
  // stays to be read.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAFunctionWithItsCodePendingTakesTheNameOnly
  it("gives a function whose code is pending the entry's name only", async () => {
    await register(entryObject());
    const fn = await read(moduleArtifact(true));
    expect(fn.name).toBe("CopyMem");
    expect(fn.c).toBeUndefined();
    expect(CodeFunction.codeIsPending(fn)).toBe(true);
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAFunctionTheRegistryDoesNotHoldStaysAsPublished
  it("leaves a function the registry does not hold as published", async () => {
    await register(entryObject());
    const fn = await read(moduleArtifact(false, "15-ffffffffffffffff-0000000000000000"));
    expect(fn.name).toBe("OwnName");
    expect(fn.reviewLevel).toBe("full");
  });

  // An entry from before entries held the function: its name and signature are the registry's,
  // and the C stays until the entry is completed.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAnEntryWithoutItsFunctionGivesWhatItHas
  it("gives what an entry without its function has", async () => {
    await register(
      sortedJSON({ schema: 1, name: "CopyMem", kind: "edk2", signature: "void CopyMem(void)" })
    );
    const fn = await read(moduleArtifact());
    expect(fn.name).toBe("CopyMem");
    expect(fn.signature).toBe("void CopyMem(void)");
    // A link has no text of its own to fall back on.
    expect(fn.c).toBeUndefined();
  });

  // What is the publisher's, in a holder's reading.

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.function
  const fnOf = (
    entry: string,
    instructions: Record<string, unknown>[],
    c?: string,
    spans: unknown[][] = []
  ): CodeFunction =>
    CodeFunction.decode(
      readJSON(
        sortedJSON({
          entry,
          name: "F",
          instructions,
          c_spans: spans,
          ...(c === undefined ? {} : { c }),
        })
      ),
      "$"
    );

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.instruction
  const instruction = (address: string, references: [string, string][] = []) => ({
    address,
    bytes: "90",
    text: "NOP",
    references: references.map(([to, type]) => ({ to, type })),
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.span
  const span = (token: string, c: string, kind: string, target: string): unknown[] => [
    at(c, token),
    token.length,
    kind,
    target,
  ];

  const address = (hex: string): bigint => CodeAddress.fromHex(hex)?.value ?? -1n;

  // A stray reference on the publisher's side does not cost the call its target.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAStrayReferenceDoesNotLoseTheCallsTarget
  it("keeps a call's target past a stray reference", () => {
    const theirs = fnOf("0x1000", [
      instruction("0x1000", [
        ["0x2000", "UNCONDITIONAL_CALL"],
        ["0x0", "WRITE"],
      ]),
    ]);
    const ours = fnOf("0x9000", [instruction("0x9000", [["0xA000", "UNCONDITIONAL_CALL"]])]);
    const carried = LibraryView.carriedOver(theirs, ours);
    expect(carried.get(address("0x2000"))?.value).toBe(0xa000n);
    // No partner: not carried.
    expect(carried.get(address("0x0"))).toBeUndefined();
  });

  // Counts that differ within a type cannot be paired honestly: nothing of that type goes
  // anywhere, rather than to the wrong place.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testReferencesThatCannotBePairedAreNotCarried
  it("carries no references that cannot be paired", () => {
    const theirs = fnOf("0x1000", [
      instruction("0x1000", [
        ["0x5000", "READ"],
        ["0x5004", "READ"],
        ["0x2000", "UNCONDITIONAL_CALL"],
      ]),
      instruction("0x1004", [["0x6000", "READ"]]),
    ]);
    const ours = fnOf("0x9000", [
      instruction("0x9000", [
        ["0xD004", "READ"],
        ["0xA000", "UNCONDITIONAL_CALL"],
      ]),
      instruction("0x9004", [["0xE000", "DATA"]]),
    ]);
    const carried = LibraryView.carriedOver(theirs, ours);
    expect(carried.get(address("0x5000"))).toBeUndefined();
    expect(carried.get(address("0x5004"))).toBeUndefined();
    // Another type is no partner.
    expect(carried.get(address("0x6000"))).toBeUndefined();
    expect(carried.get(address("0x2000"))?.value).toBe(0xa000n);
  });

  // One address that would land in two places lands in neither.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAnAddressThatWouldLandInTwoPlacesLandsInNeither
  it("lands an address that would land in two places in neither", () => {
    const theirs = fnOf("0x1000", [
      instruction("0x1000", [["0x5000", "READ"]]),
      instruction("0x1004", [["0x5000", "READ"]]),
    ]);
    const ours = fnOf("0x9000", [
      instruction("0x9000", [["0xD000", "READ"]]),
      instruction("0x9004", [["0xD008", "READ"]]),
    ]);
    expect(LibraryView.carriedOver(theirs, ours).get(address("0x5000"))).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.tableC
  const tableC = "x = s_Success_09dffb80; y = s_Warning_Stale_Data_09dffbfd; z = DAT_09dffb74;";

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.tableSource
  const tableSource = () =>
    fnOf(
      "0x1000",
      [
        instruction("0x1000", [
          ["0x9DFFB80", "DATA"],
          ["0x9DFFB74", "READ"],
        ]),
      ],
      tableC,
      [
        span("s_Success_09dffb80", tableC, "global", "0x9DFFB80"),
        span("s_Warning_Stale_Data_09dffbfd", tableC, "global", "0x9DFFBFD"),
        span("DAT_09dffb74", tableC, "global", "0x9DFFB74"),
      ]
    );

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.tableHolder
  const tableHolder = () =>
    fnOf("0x9A1210F", [
      instruction("0x9A1210F", [
        ["0x9A12D18", "DATA"],
        ["0x9A12D10", "READ"],
      ]),
    ]);

  // `s_Warning_Stale_Data`: reached through a table, so no reference names it. The nearest data
  // before it, the same distance on, and a string there.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testADatumOnlyATableReachesReadsTheHoldersAddress
  it("reads a datum only a table reaches at the holder's address", () => {
    const source = tableSource();
    const carried = LibraryView.carriedOver(source, tableHolder());
    const rendered = LibraryView.render(
      source,
      carried,
      () => undefined,
      (place) => (place.value === 0x9a12d95n ? "Warning Stale Data" : undefined)
    );
    expect(rendered.c).toBe(
      "x = s_Success_09a12d18; y = s_Warning_Stale_Data_09a12d95; z = DAT_09a12d10;"
    );
    expect(rendered.publisherAddresses).toEqual([]);
    expect(rendered.spans.some((each) => each.target?.value === 0x9a12d95n)).toBe(true);
  });

  // A string there that does not read as the name, or none: the text stays, the link goes, and
  // the reading says so.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testANameTheHolderDoesNotBearOutKeepsItsTextAndLosesItsLink
  it("keeps the text of a name the holder does not bear out, and loses its link", () => {
    const source = tableSource();
    const carried = LibraryView.carriedOver(source, tableHolder());
    for (const held of ["Warning Bad Buffer Size", undefined]) {
      const rendered = LibraryView.render(
        source,
        carried,
        () => undefined,
        () => held
      );
      expect(rendered.c).toContain("s_Warning_Stale_Data_09dffbfd");
      expect(rendered.publisherAddresses).toEqual(["s_Warning_Stale_Data_09dffbfd"]);
      const start = at(rendered.c, "s_Warning");
      expect(rendered.spans.find((each) => each.start === start)?.target).toBeUndefined();
    }
  });

  // The holder's own symbol wins, as it always did.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAHoldersOwnNameIsPrintedForAddressName
  it("prints the holder's own name for an address name", () => {
    const source = tableSource();
    const carried = LibraryView.carriedOver(source, tableHolder());
    const rendered = LibraryView.render(source, carried, (place) =>
      place.value === 0x9a12d18n ? "gSuccessText" : undefined
    );
    expect(rendered.c).toContain("x = gSuccessText;");
  });

  // Labels and removed blocks: the holder's address, same length, so no span after them moves.
  // One with no place here is reported.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testLabelsAndRemovedBlocksReadTheHoldersAddress
  it("reads labels and removed blocks at the holder's address", () => {
    const c =
      "/* Removing unreachable block (ram,0x00001004) */\ngoto LAB_00001000;\nLAB_00001000:\ngoto LAB_00001008;\nCallee();";
    const source = fnOf(
      "0x1000",
      [instruction("0x1000", [["0x2000", "UNCONDITIONAL_CALL"]]), instruction("0x1004")],
      c,
      [span("Callee", c, "function", "0x2000")]
    );
    const ours = fnOf("0x9000", [
      instruction("0x9000", [["0xA000", "UNCONDITIONAL_CALL"]]),
      instruction("0x9004"),
    ]);
    const rendered = LibraryView.render(
      source,
      LibraryView.carriedOver(source, ours),
      () => undefined
    );
    expect(rendered.c.length).toBe(c.length);
    expect(rendered.c).toContain("(ram,0x00009004)");
    expect(rendered.c).toContain("goto LAB_00009000;\nLAB_00009000:");
    expect(rendered.publisherAddresses).toEqual(["LAB_00001008"]);
    expect(rendered.spans[0]?.start).toBe(at(rendered.c, "Callee"));
  });

  // A mark whose id the registry no longer holds: the module's function, its own text, no
  // `entry` on its row.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAGoneMarkReadsItsOwnTextWithNoEntry
  it("reads a gone mark's own text, with no entry", async () => {
    await register(entryObject());
    const c = "int OwnName(void) { return 0; }";
    const artifact = CodeArtifact.fromData(
      sortedJSON({
        script_version: 10,
        ghidra: "12.2",
        functions: [
          {
            entry: "0x9000",
            name: "OwnName",
            c,
            body: "99-gone-body",
            library_entry: { id: "99-gone-entry", version: 3, state: "entry" },
            instructions: [{ address: "0x9000", bytes: "90", text: "NOP" }],
          },
        ],
      })
    );
    const fn = await read(artifact);
    expect(fn.c).toBe(c);
    expect(fn.libraryEntry).toBeUndefined();
    expect(fn.textFromRegistry).toBe(false);
  });

  // An entry that cannot be read leaves the published text; the row stays marked and has no
  // `text`, which is how the failure shows.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAnEntryThatCannotBeReadShowsOnTheRow
  it("shows an entry that cannot be read on the row", async () => {
    // The index names an object the store does not hold.
    const missing = SHA256Digest.of(encodeUtf8("missing"));
    await store.mirrorLibrary({
      ...LibraryIndex.make(),
      entries: {
        [key]: {
          version: 1,
          entry: missing,
          name: "CopyMem",
          kind: "edk2",
          source: { module: source, address: "0x1000" },
          variants: [{ body, module: source }],
        },
      },
      bodies: { [key]: key },
    });
    const fn = await read(moduleArtifact());
    expect(fn.textFromRegistry).toBe(false);
    expect(fn.textUnavailable).toBe(true);
    // The index still names it.
    expect(fn.name).toBe("CopyMem");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.indexHolding
  const indexHolding = (held: string, bytes?: string): LibraryIndex => {
    const [size, full, specific] = held.split("-");
    const variant = LibraryBody.make(Number.parseInt(size ?? "0", 16), full ?? "", specific ?? "");
    const module = SHA256Digest.of(encodeUtf8("m"));
    return {
      ...LibraryIndex.make(),
      entries: {
        [held]: {
          version: 3,
          entry: SHA256Digest.of(encodeUtf8("entry")),
          name: "PeiServicesLocatePpi",
          kind: "edk2",
          source: { module, address: "0x1", rev: 1, by: "agent" },
          variants: [{ body: variant, module, referenceBytes: bytes }],
        },
      },
      bodies: { [held]: held },
    };
  };

  // `PeiServicesLocatePpi` of another GUID has the same key: it is another function.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testOtherBytesAreAnotherFunctionWithOrWithoutAMark
  // @upstream-differs the reader's half: what the publish stores of it is the server's
  it("takes other bytes for another function, with or without a mark", () => {
    const held = "13-f8dd4aec64a3065c-ead22510a48e4aa9";
    const index = indexHolding(held, "aaaa");
    const id = (bytes: string | undefined, mark: string | undefined, within: LibraryIndex) =>
      LibraryView.entryIDOf(
        { body: held, mark, external: false, thunk: false, referenceBytes: bytes },
        within
      );
    expect(id("aaaa", undefined, index)).toBe(held);
    // A body-only row of another GUID.
    expect(id("bbbb", undefined, index)).toBeUndefined();
    // Nor by a mark.
    expect(id("bbbb", held, index)).toBeUndefined();
    // A row that says no bytes is in doubt: the module's.
    expect(id(undefined, undefined, index)).toBeUndefined();
    // Nor an entry that has not learned them.
    expect(id("bbbb", undefined, indexHolding(held))).toBe(held);
  });

  // An equate the entry prints means what the entry says, at this module's addresses.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAnEquateInTheCIsAnsweredForAndMeansWhatTheEntrySays
  // @upstream-differs the reader's half: offering the entry and its check are the server's
  it("reads the entry's equates at the module's addresses", async () => {
    const c = "CopyMem(EFI_SUCCESS);";
    await register(
      sortedJSON({
        schema: 1,
        name: "CopyMem",
        kind: "edk2",
        equates: [{ name: "EFI_SUCCESS", value: "0x0", comment: "done", uses: [["0x4", 1]] }],
        function: {
          entry: "0x1000",
          name: "CopyMem",
          c,
          instructions: [
            { address: "0x1000", bytes: "90", text: "NOP" },
            { address: "0x1004", bytes: "90", text: "NOP" },
          ],
        },
      })
    );
    const fn = await read(moduleArtifact());
    expect(fn.entryEquates).toHaveLength(1);
    const equate = fn.entryEquates[0];
    expect(equate?.name).toBe("EFI_SUCCESS");
    expect(equate?.comment).toBe("done");
    expect(equate?.references.map((use) => [use.address.value, use.operand])).toEqual([
      [0x9004n, 1],
    ]);
  });
});

describe("LibraryCode", () => {
  // A link's instructions: the registry's code at the module's addresses, a callee's and a
  // datum's from the module's targets.
  // @web-only the reading half of `LibraryCode`; upstream's tests build the code object through
  // the publish (`ModuleFormat`), which is the server's
  it("places the registry's code at the module's addresses", () => {
    const code = sortedJSON({
      base: "0x1000",
      instructions: [
        {
          address: "0x1000",
          bytes: "EB 02",
          text: "JMP 0x1004",
          references: [{ to: "0x1004", type: "UNCONDITIONAL_JUMP" }],
        },
        {
          address: "0x1004",
          bytes: "E8 F7 0F 00 00",
          text: "CALL 0x2000",
          references: [{ to: "0x2000", type: "UNCONDITIONAL_CALL", entry: "13-aa-bb" }],
        },
        {
          address: "0x1009",
          bytes: "A1 00 30 00 00",
          text: "MOV EAX,dword ptr [0x00003000]",
          references: [{ to: "0x3000", type: "READ", label: "+0" }],
        },
      ],
    });
    expect(LibraryCode.callees(code)).toEqual(new Set(["13-aa-bb"]));
    const rows = LibraryCode.instructions(code, 0x9000n, { "13-aa-bb": "0xA000", "+0": "0xB000" });
    expect(rows?.map((row) => [row.address, row.text, row.bytes])).toEqual([
      ["0x9000", "JMP 0x9004", "EB 02"],
      ["0x9004", "CALL 0xa000", "E8 F7 0F 00 00"],
      ["0x9009", "MOV EAX,dword ptr [0x0000b000]", "A1 00 B0 00 00"],
    ]);
    // Without a target it needs, there is no reading.
    expect(LibraryCode.instructions(code, 0x9000n, {})).toBeUndefined();
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/LibraryViewTests.swift#LibraryViewTests.testAFunctionReadsAsItsEntryAndWhatIsTheModulesStays
  // @web-only a link with no instructions of its own reads them from the registry's code
  it("gives a link with no instructions the registry's", async () => {
    const store = await memoryStore();
    const body = LibraryBody.make(0x15, "00112233445566aa", "0123456789abcdef");
    const key = LibraryBody.key(body);
    const module = SHA256Digest.of(encodeUtf8("source"));
    const code = await store.putObject(
      sortedJSON({
        base: "0x1000",
        instructions: [{ address: "0x1000", bytes: "90", text: "NOP" }],
      })
    );
    const entry = await store.putObject(sortedJSON({ schema: 1, name: "CopyMem", kind: "edk2" }));
    await store.mirrorLibrary({
      ...LibraryIndex.make(),
      entries: {
        [key]: {
          version: 2,
          entry,
          name: "CopyMem",
          kind: "edk2",
          source: { module, address: "0x1000" },
          variants: [{ body, module, code, codes: ["A1"] }],
        },
      },
      bodies: { [key]: key },
    });
    const artifact = CodeArtifact.fromData(
      sortedJSON({
        script_version: 10,
        ghidra: "12.2",
        functions: [{ entry: "0x9000", registry: key, body: key }],
        post_codes: [],
      })
    );
    const fn = (await store.throughRegistry(artifact)).functions[0];
    expect(fn?.instructions.map((each) => [each.address.value, each.text])).toEqual([
      [0x9000n, "NOP"],
    ]);
    expect(fn?.libraryEntry).toEqual({ id: key, version: 2, codes: ["A1"] });
  });
});

describe("LibraryIndex, as a reader asks it", () => {
  const held = "13-f8dd4aec64a3065c-ead22510a48e4aa9";
  const module = SHA256Digest.of(encodeUtf8("m"));
  const indexReading = (
    globals: LibraryIndex["entries"][string]["variants"][number]["globals"]
  ) => {
    const [size, full, specific] = held.split("-");
    const body = LibraryBody.make(Number.parseInt(size ?? "0", 16), full ?? "", specific ?? "");
    return {
      ...LibraryIndex.make(),
      entries: {
        [held]: {
          version: 1,
          entry: SHA256Digest.of(encodeUtf8("entry")),
          name: "ReadTable",
          kind: "amd",
          source: { module, address: "0x1" },
          variants: [{ body, module, globals }],
        },
      },
      bodies: { [held]: held },
    } satisfies LibraryIndex;
  };

  // A global of the shared type the entry reads must be of that type here, and a string the same
  // bytes; otherwise the function is the module's.
  // @web-only the reading half of `LibraryIndex.globalsDiffer`; upstream's tests reach it through
  // a publish, the server's
  it("tells a function whose globals are not the entry's", () => {
    const index = indexReading([
      { offset: "0x4", type: "AMD_CPM_TABLE", name: "gCpm", shared: true },
      { offset: "0x8", text: "41004d004400" },
    ]);
    const same = [
      { offset: "0x4", type: "AMD_CPM_TABLE", name: "gTable", shared: true },
      { offset: "0x8", text: "41004d004400" },
    ];
    expect(LibraryIndex.globalsDiffer(index, held, held, same)).toBeUndefined();
    expect(LibraryIndex.globalsDiffer(index, held, held, undefined)).toContain(
      "this function's globals are not known"
    );
    expect(
      LibraryIndex.globalsDiffer(index, held, held, [
        { offset: "0x4", type: "UINT32", name: "gTable", shared: true },
        same[1] ?? { offset: "" },
      ])
    ).toBe(
      "the entry reads a global of type AMD_CPM_TABLE at +0x4 (gCpm where it was reviewed): gTable here is UINT32. Type gTable as AMD_CPM_TABLE first"
    );
    expect(
      LibraryIndex.globalsDiffer(index, held, held, [
        same[0] ?? { offset: "" },
        { offset: "0x8", text: "42004d004400" },
      ])
    ).toBe(
      `the entry reads the string "AMD" at +0x8: here it reads "BMD", other bytes. Only the same string, byte for byte, is the entry's`
    );
    expect(
      LibraryView.entryIDOf(
        { body: held, mark: held, external: false, thunk: false, globals: same },
        index
      )
    ).toBe(held);
    expect(
      LibraryView.entryIDOf({ body: held, mark: held, external: false, thunk: false }, index)
    ).toBeUndefined();
    expect(LibraryIndex.quoted("48656c6c6f00")).toBe(`"Hello"`);
  });
});
