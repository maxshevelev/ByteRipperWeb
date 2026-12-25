import { afterEach, describe, expect, it } from "vitest";
import { AgentToolError } from "@/core/agent/agentTool";
import { teModule } from "@/core/codeAnalysis/codeAnalysisTesting";
import { GhidraModuleImage, TEImageSignature } from "@/core/codeAnalysis/ghidraModuleImage";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { compress } from "@/firmware/compression/firmwareCompression";
import { namedImage, syntheticECImage } from "@/firmware/testing/ecImages";
import * as Test from "@/firmware/testing/testImage";
import { guid } from "@/firmware/uefi/efiGuid";
import { makeNode, nodeIdText } from "@/firmware/uefi/uefiNode";
import {
  GhidraCatalogReading,
  GhidraNodeName,
  ghidraNodeImage,
} from "@/tools/uefi/agent/ghidraNodeImage";
import { type AgentTree, agentTreeOver, openEverything } from "@/tools/uefi/agent/uefiAgentTree";

/**
 * The dump's half of `ghidra_create` by a node: the image, its module's name and the dump's
 * reading, read from the tree.
 *
 * @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentDocumentsTests
 */

afterEach(() => {
  GhidraCatalogReading.kept = undefined;
});

/** A dump with the TE module in a PEIM named `CpuPei`, and one more file that is no image. */
const dump = () =>
  Test.image({
    volume: Test.volume({
      files: [
        Test.sectionedFile({
          type: 0x06,
          sections: [Test.section({ type: 0x12, body: teModule() }), Test.nameSection("CpuPei")],
        }),
        Test.sectionedFile({
          guid: Test.DRIVER_GUID,
          sections: [Test.section({ type: 0x19, body: new Uint8Array(16).fill(0x5a) })],
        }),
      ],
    }),
  });

/** Three PEIMs, each with its image in an LZMA section: branches the opening has to read. */
const compressedDump = () =>
  Test.image({
    volume: Test.volume({
      files: ["PeiA", "PeiB", "PeiC"].map((name, index) => {
        const module = teModule();
        module[module.length - 1] = index;
        const inner = Test.section({ type: 0x12, body: module });
        return Test.sectionedFile({
          type: 0x06,
          guid: guid(`0000000${index}-2222-3333-4444-555555555555`),
          sections: [
            Test.compressionSection(0x02, compress(inner, { variant: "LZMA" }), inner.length),
            Test.nameSection(name),
          ],
        });
      }),
    }),
  });

/** The id of the first node named `name` (or of section type `name`), every branch opened. */
function idNamed(tree: AgentTree, name: string | number): string {
  openEverything(tree);
  const node = tree
    .image()
    .allNodes.find((one) =>
      typeof name === "number" ? one.kind === "section" && one.subtype === name : one.name === name
    );
  if (node === undefined) throw new Error(`no ${name}`);
  return nodeIdText(node.id);
}

describe("ghidra_create's image of a node", () => {
  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentDocumentsTests.testAModuleIsNamedAfterItsFileThroughACompressedSection
  it("names a module after its file, even through a compressed section", () => {
    const image = makeNode({
      kind: "section",
      subtype: 0x10,
      name: "PE32 image",
      header: { start: 0, end: 4 },
      body: { start: 4, end: 64 },
    });
    const lzma = makeNode({
      kind: "section",
      subtype: 0x02,
      name: "LZMA section",
      header: { start: 0, end: 24 },
      body: { start: 24, end: 200 },
    });
    const ui = makeNode({
      kind: "section",
      subtype: 0x15,
      name: "FatPei",
      header: { start: 0, end: 4 },
      body: { start: 4, end: 20 },
    });
    const file = makeNode({
      kind: "file",
      name: "961578FE-B6B7-44C3-AF35-6BC705CD2B1F",
      header: { start: 0, end: 24 },
      body: { start: 24, end: 300 },
      children: [lzma, ui],
    });
    expect(GhidraNodeName.moduleName(image, [lzma, file])).toBe("FatPei");
    const bare = { ...file, children: [lzma] };
    // No UI section: the file's own name.
    expect(GhidraNodeName.moduleName(image, [lzma, bare])).toBe(
      "961578FE-B6B7-44C3-AF35-6BC705CD2B1F"
    );
  });

  it("reads the node's body, names it after its file, and refuses a node that is no image", async () => {
    const tree = agentTreeOver(dump());
    const te = idNamed(tree, "TE image");
    const found = await ghidraNodeImage(tree, te, false, 1);
    expect([...found.image]).toEqual([...teModule()]);
    expect(found.name).toBe("CpuPei");
    expect(found.reading).toBeUndefined();

    const raw = idNamed(tree, 0x19);
    await expect(ghidraNodeImage(tree, raw, false, 1)).rejects.toThrow(
      new AgentToolError(
        `Node ${raw} is not a PE32 or TE image, nor an EC firmware image: \`uefi_find\` with name "PE32 image" or "TE image" lists those.`
      )
    );
  });

  it("reads the dump whole for the catalogue, once while its content stays the same", async () => {
    const bytes = dump();
    const tree = agentTreeOver(bytes);
    const te = idNamed(tree, "TE image");
    const found = await ghidraNodeImage(tree, te, true, 7);
    const dumpHex = SHA256Digest.of(bytes).hex;
    expect(found.reading?.dump).toBe(dumpHex);
    expect(found.reading?.composition).toEqual({
      schema: 1,
      dump: dumpHex,
      profile: "uefi",
      walk: 1,
      entries: [
        {
          module: SHA256Digest.of(teModule()).hex,
          name: "CpuPei",
          kind: "PEIM",
          path: [expect.any(String), "CpuPei", "TE image"],
          occurrence: [0, 0, 0],
          guid: expect.any(String),
        },
      ],
    });
    // The same version is the same reading; another one is read again.
    expect((await ghidraNodeImage(tree, te, true, 7)).reading).toBe(found.reading);
    expect((await ghidraNodeImage(tree, te, true, 8)).reading).not.toBe(found.reading);
  });

  // @web-only the web's opening can fail where upstream's cannot: a tree half opened is never
  // walked, so a composition short of entries never reaches the shared catalogue
  it("reads no composition of a tree whose opening failed, and keeps none", async () => {
    const tree = agentTreeOver(compressedDump());
    let opened = 0;
    const failing: AgentTree = {
      ...tree,
      open(node) {
        opened += 1;
        if (opened === 2) throw new Error("a branch that does not read");
        tree.open(node);
      },
    };
    expect(await GhidraCatalogReading.reading(failing, 7)).toBeUndefined();
    expect(opened).toBe(2);
    expect(GhidraCatalogReading.kept).toBeUndefined();
    // The same version read again over a sound tree is read whole.
    const whole = await GhidraCatalogReading.reading(agentTreeOver(compressedDump()), 7);
    expect((whole?.composition as { entries?: unknown[] } | undefined)?.entries).toHaveLength(3);
  });

  // @web-only the version the worker counts: an edit while the tree opens is another tree
  it("reads no composition of a tree changed while it opened, and still answers the image", async () => {
    const tree = agentTreeOver(dump());
    const te = idNamed(tree, "TE image");
    let version = 7;
    const changing: AgentTree = {
      ...tree,
      open(node) {
        version = 8;
        tree.open(node);
      },
      image: () => {
        version = 8;
        return tree.image();
      },
    };
    const found = await ghidraNodeImage(changing, te, true, 7, () => version);
    expect([...found.image]).toEqual([...teModule()]);
    expect(found.reading).toBeUndefined();
    expect(GhidraCatalogReading.kept).toBeUndefined();
    // Unchanged, the same call reads it.
    version = 7;
    expect((await ghidraNodeImage(tree, te, true, 7, () => version)).reading).toBeDefined();
  });

  it("names an EC image by its version string", async () => {
    const ec = syntheticECImage();
    const tree = agentTreeOver(Test.image({ before: 0, volume: ec }));
    const found = await ghidraNodeImage(tree, "0", false, 1);
    expect(found.name).toBe("ITE8380-EC-V9.99");
  });

  // @upstream Packages/AgentDocuments/Tests/AgentDocumentsTests/AgentDocumentsTests.swift#AgentDocumentsTests.testAnECImageIsAModuleImage
  // @upstream-differs the image's own part: `ghidra_create` by image is the server's, not the
  // app's
  it.skipIf(namedImage("GHIDRA_EC_MODULE") === undefined)(
    "takes an EC image as a module image",
    () => {
      const image = namedImage("GHIDRA_EC_MODULE") ?? new Uint8Array();
      expect(TEImageSignature.isImage(image)).toBe(true);
      expect(TEImageSignature.isImage(new Uint8Array(0x200).fill(0xff))).toBe(false);
      expect(GhidraModuleImage.ecModuleName(image)).toBe("ITE8380-EC-V0.00");
      expect(GhidraModuleImage.moduleDigest(image).hex).toBe(
        "889159a794a3015e5547312b224db1f43c76daeddb90069ee856e32b6eac2b39"
      );
    }
  );

  it("takes a PE, a TE and an EC image as module images, and nothing else", () => {
    expect(TEImageSignature.isImage(new Uint8Array([0x4d, 0x5a, 0]))).toBe(true);
    expect(TEImageSignature.isImage(new Uint8Array([0x56, 0x5a, 0]))).toBe(true);
    expect(TEImageSignature.isImage(new Uint8Array([0x4d, 0x5a]))).toBe(false);
    expect(TEImageSignature.isImage(syntheticECImage())).toBe(true);
    expect(TEImageSignature.isImage(new Uint8Array(0x200).fill(0xff))).toBe(false);
    expect(GhidraModuleImage.ecModuleName(teModule())).toBeUndefined();
  });
});
