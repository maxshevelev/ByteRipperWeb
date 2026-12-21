import { describe, expect, it } from "vitest";
import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { CodeArtifact } from "@/core/codeAnalysis/codeArtifact";
import {
  type AnalysisManifest,
  AnalysisStats,
  CodeAnalysisSchema,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { ReadOnlyPartCodec } from "@/core/parts/partCodec";
import { encodeUtf8 } from "@/core/text/utf";
import * as Test from "@/firmware/testing/testImage";
import { guid, guidBytes, guidText } from "@/firmware/uefi/efiGuid";
import { DependencyOutline } from "@/tools/dependencyOutline";
import { agentTreeOver } from "@/tools/uefi/agent/uefiAgentTree";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import {
  type CodeOpeningNode,
  codeOpeningCodec,
  dependencyOutline,
  ecPartName,
  imageNode,
  prepareCodeOpening,
  summaryCode,
  treeDependencyOutline,
  type UEFICodeOpening,
  UEFICodeOpeningError,
} from "@/tools/uefi/uefiCodeOpening";

/**
 * The one opening every route to a Code panel goes through: the node's bytes hashed, the analysis
 * the index has for them, its artifact, and the name and link of the part.
 *
 * @web-only upstream reaches `prepare` through the app's tests (`LinkedPartTests`); here it is pure
 */

const MODULE = teModule();
const ARTIFACT = CodeArtifact.fromData(
  encodeUtf8(
    '{"script_version":2,"ghidra":"12.1.2","functions":[{"entry":"0x0","name":"entry","instructions":[{"address":"0x0","bytes":"90","text":"NOP"}]}]}'
  )
);

const manifest = (recipe: string, analyzedAt = "2026-12-18T00:00:00Z"): AnalysisManifest => ({
  schema: CodeAnalysisSchema.current,
  module: { sha256: SHA256Digest.of(MODULE), size: MODULE.length, name: "CpuPei" },
  recipe: { id: recipe, exporter: 2, ghidra: "12.1.2", script: "ExportCode.java" },
  artifact: { sha256: SHA256Digest.of(encodeUtf8(recipe)), size: 1, mediaType: "application/json" },
  source: {},
  analyzedAt,
  stats: AnalysisStats.make(),
});

const node = (
  id: number[],
  kind: string,
  subtype: number,
  name: string,
  header: [number, number],
  body: [number, number],
  children: CodeOpeningNode[] = []
): CodeOpeningNode => ({
  id,
  kind,
  subtype,
  name,
  header,
  body,
  tail: [body[1], body[1]],
  space: [],
  children,
});

const te = node([0, 0, 0], "section", 0x12, "TE image", [0x118, 0x11c], [0x11c, 0x21c]);
const file = node([0, 0], "file", 0x06, "CpuPei", [0x100, 0x118], [0x118, 0x21c], [te]);
const volume = node([0], "volume", 0, "Volume", [0, 0x100], [0x100, 0x400], [file]);
const roots = [volume];
const read = async () => MODULE;

describe("opening a module with its code", () => {
  it("opens the newest analysis of the bytes, named after the module and its format", async () => {
    const older = manifest("code-v1", "2026-01-01T00:00:00Z");
    const newer = manifest("code-v2");
    const opening = await prepareCodeOpening({
      node: te,
      roots,
      read,
      index: new CodeAnalysisIndex([older, newer]),
      artifact: async () => ARTIFACT,
    });
    expect(opening.partName).toBe("CpuPei ▸ TE");
    expect(opening.source).toEqual([0x11c, 0x21c]);
    expect(opening.manifest.recipe.id).toBe("code-v2");
    expect(opening.artifact).toBe(ARTIFACT);
    expect(opening.bytes).toBe(MODULE);
    // The part is read-only: Update in Parent refuses the snapshot.
    const codec = codeOpeningCodec(opening);
    expect(codec).toBeInstanceOf(ReadOnlyPartCodec);
    await expect(codec.encode()).rejects.toThrow();
  });

  it("opens the analysis the badge was drawn from, at that recipe", async () => {
    const older = manifest("code-v1", "2026-01-01T00:00:00Z");
    const opening = await prepareCodeOpening({
      node: te,
      roots,
      read,
      index: new CodeAnalysisIndex([older, manifest("code-v2")]),
      artifact: async () => ARTIFACT,
      preferred: older,
    });
    expect(opening.manifest.recipe.id).toBe("code-v1");
  });

  it("says why it cannot open", async () => {
    const failure = async (options: Partial<Parameters<typeof prepareCodeOpening>[0]>) => {
      try {
        await prepareCodeOpening({
          node: te,
          roots,
          read,
          index: new CodeAnalysisIndex([manifest("code-v2")]),
          artifact: async () => ARTIFACT,
          ...options,
        });
      } catch (error) {
        return error instanceof UEFICodeOpeningError ? error.failure : String(error);
      }
      return "opened";
    };
    expect(await failure({ index: CodeAnalysisIndex.empty })).toBe("noAnalysis");
    // The badge's analysis is gone from the bytes: the module changed after it.
    expect(await failure({ index: CodeAnalysisIndex.empty, preferred: manifest("code-v2") })).toBe(
      "changed"
    );
    expect(await failure({ read: async () => undefined })).toBe("unreadableBytes");
    expect(await failure({ artifact: () => Promise.reject(new Error("no such object")) })).toBe(
      "unreadableAnalysis"
    );
    // A container is no module.
    expect(await failure({ node: volume })).toBe("noAnalysis");
  });
});

describe("what an EC image's Code panel is called", () => {
  // @upstream Modules/UEFITool/Tests/UEFIToolTests/CodePartNameTests.swift#CodePartNameTests.testAnECCodePanelIsNamedAfterItsModule
  it("names it after the module its review named", () => {
    expect(ecPartName("IT8227E EC (Legion 5 NM-D562)", "ITE8380-EC-V0.00", "EC firmware")).toBe(
      "IT8227E EC (Legion 5 NM-D562) ▸ EC"
    );
    // No name: the firmware's version, then the node.
    expect(ecPartName(" ", "ITE8380-EC-V0.00", "EC firmware")).toBe("ITE8380-EC-V0.00 ▸ EC");
    expect(ecPartName("", undefined, "EC firmware")).toBe("EC firmware ▸ EC");
  });
});

describe("the module summary's Open with Code", () => {
  // @upstream Packages/ToolModuleKit/Tests/ToolModuleKitTests/ToolRowMarksTests.swift#ToolRowMarksTests.testAFailedLoadSaysWhyAndCannotOpen
  // @upstream-differs the load's outcome as the popover is given it
  it("is ready once loaded, and says why otherwise — the image not in the tree among them", async () => {
    const opening = { partName: "CpuPei ▸ TE" } as UEFICodeOpening;
    const shown: UEFICodeOpening[] = [];
    const ready = await summaryCode(
      te,
      async () => opening,
      (one) => shown.push(one)
    );
    expect(ready.kind).toBe("ready");
    if (ready.kind === "ready") ready.open();
    expect(shown).toEqual([opening]);

    const missing = await summaryCode(
      undefined,
      async () => opening,
      () => undefined
    );
    expect(missing).toEqual({ kind: "failed", message: "There is no code analysis to open here." });
    const changed = await summaryCode(
      te,
      () => Promise.reject(new UEFICodeOpeningError("changed")),
      () => undefined
    );
    expect(changed).toEqual({ kind: "failed", message: "The module changed after this analysis." });
  });
});

// @upstream Modules/UEFITool/Tests/UEFIToolTests/DependencyAgentTests.swift#DependencyAgentTests.testTheCodePanelOutlineIsTheImagesFileExpression
describe("the Code panel's dependency expression", () => {
  const first = guid("11111111-1111-1111-1111-111111111111");
  const second = guid("22222222-2222-2222-2222-222222222222");
  const depex = Uint8Array.from([
    0x02,
    ...guidBytes(first),
    0x02,
    ...guidBytes(second),
    0x03,
    0x08,
  ]);
  // A PEIM with an expression and an image, and a driver with an image alone.
  const roots = [
    {
      kind: "volume",
      body: [0, 0x1000] as const,
      children: [
        {
          kind: "file",
          subtype: 0x06,
          body: [0x100, 0x200] as const,
          children: [
            { kind: "section", subtype: 0x1b, body: [0x100, 0x100 + depex.length] as const },
            { kind: "section", subtype: 0x10, body: [0x140, 0x148] as const },
          ],
        },
        {
          kind: "file",
          subtype: 0x07,
          body: [0x200, 0x300] as const,
          children: [{ kind: "section", subtype: 0x10, body: [0x200, 0x208] as const }],
        },
      ],
    },
  ];
  const read = async (_space: readonly number[], range: readonly [number, number]) =>
    range[0] === 0x100 ? depex : undefined;
  const names = (one: Parameters<typeof guidText>[0]) =>
    guidText(one) === guidText(first) ? "First PPI" : undefined;

  it("is the image's file's conditions, named where the catalogue can", async () => {
    const outline = await dependencyOutline([0, 0, 1], roots, read, names);
    expect(outline?.conditions).toEqual([
      { kind: "interface", guid: guidText(first), name: "First PPI" },
      { kind: "interface", guid: guidText(second), name: undefined },
    ]);
    expect(await dependencyOutline([0, 1, 0], roots, read, names)).toEqual(DependencyOutline.none);
    // An image in no file has no expression to show.
    expect(await dependencyOutline([0], roots, read, names)).toBeUndefined();
  });
});

describe("a Code panel that did not come from the tree", () => {
  const first = guid("11111111-1111-1111-1111-111111111111");
  /** A PEIM holding `module` as its TE image, after a dependency expression on `first`. */
  const image = (module: Uint8Array) => {
    const peim = Test.sectionedFile({
      type: 0x06,
      sections: [
        Test.section({ type: 0x1b, body: Uint8Array.from([0x02, ...guidBytes(first), 0x08]) }),
        Test.section({ type: 0x12, body: module }),
      ],
    });
    return Test.image({ volume: Test.volume({ files: [peim] }) });
  };
  const moduleOf = (bytes: Uint8Array, node?: string) => {
    const found = UEFICodeCandidates.module(bytes);
    if (found === undefined) throw new Error("not a module");
    return { digest: found.digest, size: bytes.length, source: { document: "dump.bin", node } };
  };

  // @upstream Modules/UEFITool/Sources/UEFITool/UEFICodeOpening.swift#UEFICodeOpening.imageNode
  it("finds its module's image in the parent's tree and reads the file's expression", async () => {
    const module = teModule();
    const tree = agentTreeOver(image(module));
    const node = imageNode(moduleOf(module), tree, "dump.bin");
    expect(node).toBeDefined();
    if (node === undefined) return;
    const outline = await treeDependencyOutline(node, tree);
    expect(outline?.conditions).toEqual([
      { kind: "interface", guid: guidText(first), name: undefined },
    ]);
  });

  it("finds nothing for a module the tree does not have", () => {
    const tree = agentTreeOver(image(teModule()));
    const other = Uint8Array.from(teModule());
    other[15] = 0x77;
    expect(imageNode(moduleOf(other), tree, "dump.bin")).toBeUndefined();
  });
});
