import { describe, expect, it } from "vitest";
import { LibraryIndex } from "@/core/codeAnalysis/libraryIndex";

describe("the library registry's index", () => {
  // @web-only the server's file names its keys in snake case, as upstream's `CodingKeys` do: an
  // index read under any other name loses what the same body and the taken-out entries say
  it("reads and writes the keys the server writes", () => {
    const served = {
      schema: 1,
      entries: {},
      bodies: {},
      same_body: { abc: ["edk2/BaseMemoryLib/CopyMem"] },
      taken_out: {},
      source_changes: {},
    };
    const index = LibraryIndex.decode(served, "$");
    expect(index.sameBody).toEqual({ abc: ["edk2/BaseMemoryLib/CopyMem"] });
    expect(index.takenOut).toEqual({});
    expect(index.sourceChanges).toEqual({});
    const written = JSON.parse(JSON.stringify(LibraryIndex.encode(index)));
    expect(Object.keys(written)).toEqual(
      expect.arrayContaining(["same_body", "taken_out", "source_changes"])
    );
    expect(written).not.toHaveProperty("sameBody");
  });
});
