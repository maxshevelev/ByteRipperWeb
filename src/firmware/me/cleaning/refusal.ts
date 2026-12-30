/**
 * Why a region cannot be cleaned.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Refusal
 */
export type CleaningRefusal =
  | {
      readonly kind:
        | /** No partition table with a readable MFS volume. */ "noFileSystem"
        /**
         * The table contradicts the region: an area to be written lies outside the ME region or over
         * another one, is missing, or the MFS volume declares another size.
         */
        | "damagedPartitionTable"
        /** The bytes hold a BIOS and no descriptor that says where the ME region ends. */
        | "unknownBounds"
        /**
         * `UEP` of CSME 14.5 is not as the factory left it, and what a platform writes there is not
         * known (§3).
         */
        | "changedUEP"
        | /** The region holds no state of a platform: nothing to clean. */ "alreadyClean"
        | /** A file to be carried over cannot be read whole. */ "damagedFileSystem"
        /**
         * File 6 is not the one the signed manifest names, and the catalogue does not have that one
         * (§6).
         */
        | "foreignIntelConfiguration"
        /**
         * `FileTable.dat` is needed for the EFS volume and is not in hand, or has no table for it.
         */
        | "noFileTable"
        | /** The EFS volume does not read. */ "damagedEFS";
    }
  /**
   * A generation whose data areas are not worked out (§8). No `major` when the firmware's version
   * could not be read.
   */
  | { readonly kind: "unsupported"; readonly major: number | undefined }
  /**
   * The OEM settings, file 7, are gone from the volume or damaged, and cannot be made from the
   * running ones (§6).
   */
  | {
      readonly kind: "noOEMConfiguration";
      readonly isDamaged: boolean;
      readonly cause: RefusalCause;
    }
  /** A generation that is worked out, in a variant that is not. */
  | { readonly kind: "unknownVariant"; readonly major: number };

/**
 * Why the running files do not give the OEM settings.
 *
 * @upstream Packages/MEFirmware/Sources/MEFirmware/Cleaning/MERegionCleaner.swift#MERegionCleaner.Refusal.Cause
 */
export type RefusalCause =
  | /** It is worked out for CSME 11 and 12 alone. */ {
      readonly kind: "generation";
      readonly major: number;
    }
  | { readonly kind: "unreadable" }
  | /** These are gone, by path. */ { readonly kind: "missing"; readonly paths: readonly string[] };

/** A refusal thrown: plain data inside, as it crosses from a worker. */
export class CleaningRefused extends Error {
  readonly refusal: CleaningRefusal;

  constructor(refusal: CleaningRefusal) {
    super(refusal.kind);
    this.refusal = refusal;
    this.name = "CleaningRefused";
  }
}

export const refused = (
  kind: Exclude<CleaningRefusal["kind"], "unsupported" | "unknownVariant" | "noOEMConfiguration">
) => new CleaningRefused({ kind });
