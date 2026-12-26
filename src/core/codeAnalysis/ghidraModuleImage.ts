import { SHA256Digest } from "@/core/codeAnalysis/models";
import { ecFirmwareOf, ecModuleName, isECImage } from "@/firmware/ecImage/ecFirmware";

/**
 * What a module is made of, as the host that makes it reads its bytes: its identity, whether they
 * are an image a module can be, and an EC image's name. The client asks them of the image it sends,
 * so the answer of a create names the module the server made.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Create.swift#GhidraHost
 */
export const GhidraModuleImage = {
  /**
   * The module's identity: an EC image's normalised SHA-256 (`ECFirmware.sha256`), any other
   * image's plain one.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Create.swift#GhidraHost.moduleDigest
   */
  moduleDigest(blob: Uint8Array): SHA256Digest {
    if (isECImage(blob)) {
      const firmware = ecFirmwareOf(blob);
      const digest = firmware === undefined ? undefined : SHA256Digest.fromHex(firmware.sha256);
      if (digest !== undefined) return digest;
    }
    return SHA256Digest.of(blob);
  },

  /**
   * Whether the bytes are an image a module is made of: a PE (MZ), a TE (VZ), or an EC firmware
   * image of a known family.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Create.swift#GhidraHost.isModuleImage
   */
  isModuleImage(blob: Uint8Array): boolean {
    if (blob.length <= 2) return false;
    const [first, second] = blob;
    return (first === 0x4d || first === 0x56) && second === 0x5a ? true : isECImage(blob);
  },

  /**
   * The name an EC image's module gets (its version string); nothing for anything else.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/GhidraHost+Create.swift#GhidraHost.ecModuleName
   */
  ecModuleName(blob: Uint8Array): string | undefined {
    if (!isECImage(blob)) return undefined;
    const firmware = ecFirmwareOf(blob);
    return firmware === undefined ? undefined : ecModuleName(firmware);
  },
};

/**
 * Whether bytes start as an image Ghidra can be given: a PE (MZ), a TE (VZ), or an EC firmware
 * image of a family the host knows.
 *
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraNodeOpen.swift#TEImageSignature
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/GhidraNodeOpen.swift#TEImageSignature.isImage
 */
export const TEImageSignature = {
  isImage: (data: Uint8Array): boolean => GhidraModuleImage.isModuleImage(data),
};
