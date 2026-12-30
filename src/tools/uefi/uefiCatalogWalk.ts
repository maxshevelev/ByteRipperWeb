import { CatalogComposition, type CatalogEntry, CatalogFinds } from "@/core/codeAnalysis/catalog";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { ecModuleName } from "@/firmware/ecImage/ecFirmware";
import { guidText } from "@/firmware/uefi/efiGuid";
import { nodeFileTypeName } from "@/firmware/uefi/fileParser";
import type { UEFIImage } from "@/firmware/uefi/uefiImage";
import type { NodeID, UEFINode } from "@/firmware/uefi/uefiNode";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import { moduleFile } from "@/tools/uefi/uefiTreeMarks";

/**
 * What one walk of a dump found: its composition, and every module found, the EC images of a BIOS
 * flash included, which the composition leaves out (CATALOG C4, C5).
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICatalogWalk.swift#UEFICatalogWalk.Result
 */
export interface UEFICatalogWalkResult {
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFICatalogWalk.swift#UEFICatalogWalk.Result.composition */
  readonly composition: CatalogComposition;
  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFICatalogWalk.swift#UEFICatalogWalk.Result.finds */
  readonly finds: CatalogFinds;
}

/**
 * A dump's composition for the catalogue (`Design/CATALOG.md` "Composition", C3): every PE32 or
 * TE image of its tree, named by the identity `ghidra_create` gives a module made of those bytes
 * (`UEFICodeCandidates.module`). An EC image in a BIOS flash is not the BIOS's (C5) and is not in
 * its composition. A dump that is an EC image alone is an `ec` dump, its composition that image;
 * one with no image of either kind is `other`. Two dumps of one board with equal compositions at
 * one walk version are one firmware.
 *
 * The caller opens the tree first, as `code_modules` does, and gives the bytes of each node
 * through its space.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFICatalogWalk.swift#UEFICatalogWalk
 */
export const UEFICatalogWalk = {
  /**
   * Raised when what the walk finds changes: compositions are compared only at one walk version
   * (CATALOG "Composition"). 2: an ENE image is found (upstream's TOOL_CONTRACTS §18 W13).
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICatalogWalk.swift#UEFICatalogWalk.version
   */
  version: 2,

  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFICatalogWalk.swift#UEFICatalogWalk.walk */
  walk(
    dump: SHA256Digest,
    image: UEFIImage,
    bytesOf: (node: UEFINode) => Uint8Array | undefined
  ): UEFICatalogWalkResult {
    const version = UEFICatalogWalk.version;
    const images: CatalogEntry[] = [];
    const ecs: CatalogEntry[] = [];
    for (const node of image.allNodes) {
      if (!UEFICodeCandidates.isCandidate(node)) continue;
      const data = bytesOf(node);
      if (data === undefined || data.length !== node.body.end - node.body.start) continue;
      const module = UEFICodeCandidates.module(data);
      if (module === undefined) continue;
      const digest = SHA256Digest.fromHex(module.digest);
      if (digest === undefined) continue;
      const firmware = module.ec;
      if (firmware !== undefined) {
        ecs.push({
          module: digest,
          name: ecModuleName(firmware),
          kind: "EC",
          offset: node.body.start,
          extent: firmware.extent,
        });
        continue;
      }
      const fileID = moduleFile(node.id, image.roots);
      const file = fileID === undefined ? undefined : image.node(fileID);
      images.push({
        module: digest,
        name: file?.name,
        kind: (file === undefined ? undefined : nodeFileTypeName(file)) ?? "Image",
        path: UEFICatalogWalk.names(node.id, image),
        occurrence: UEFICatalogWalk.occurrence(node.id, image),
        guid: file?.guid === undefined ? undefined : guidText(file.guid),
      });
    }
    if (images.length > 0) {
      // An EC image in a BIOS flash is not the BIOS's (C5), but it is in the dump.
      return {
        composition: CatalogComposition.make(dump, "uefi", version, images),
        finds: CatalogFinds.make(dump, "uefi", version, [...images, ...ecs]),
      };
    }
    if (ecs.length > 0) {
      return {
        composition: CatalogComposition.make(dump, "ec", version, ecs),
        finds: CatalogFinds.make(dump, "ec", version, ecs),
      };
    }
    return {
      composition: CatalogComposition.make(dump, "other", version, []),
      finds: CatalogFinds.make(dump, "other", version, []),
    };
  },

  /**
   * At each level from the top down to the node: which of the siblings of that name it is, from 0.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICatalogWalk.swift#UEFICatalogWalk.occurrence
   */
  occurrence(id: NodeID, image: UEFIImage): number[] {
    const levels: number[] = [];
    for (let depth = 1; depth <= Math.max(id.length, 1); depth++) {
      const parent = id.slice(0, depth - 1);
      const siblings = parent.length === 0 ? image.roots : (image.node(parent)?.children ?? []);
      const index = id[depth - 1];
      if (index === undefined || index >= siblings.length) {
        levels.push(0);
        continue;
      }
      // Swift's `==` on strings is canonical equivalence: two spellings of one name are one name.
      const name = siblings[index]?.name.normalize("NFC");
      levels.push(
        siblings.slice(0, index).filter((one) => one.name.normalize("NFC") === name).length
      );
    }
    return levels;
  },

  /**
   * The names from the top of the tree down to the node.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFICatalogWalk.swift#UEFICatalogWalk.names
   */
  names(id: NodeID, image: UEFIImage): string[] {
    const names: string[] = [];
    for (let depth = 1; depth <= Math.max(id.length, 1); depth++) {
      const node = image.node(id.slice(0, depth));
      if (node !== undefined) names.push(node.name);
    }
    return names;
  },
};
