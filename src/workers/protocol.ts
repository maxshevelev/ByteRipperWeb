/**
 * What the main thread and the workers say to each other.
 *
 * Decision D5: the protocol is written by hand, with `ArrayBuffer` transfers
 * and no RPC library. It is about a hundred lines, and the shape of
 * cancellation and progress is exactly what this application needs — which is
 * the part worth controlling and the part a dependency would hide.
 *
 * Three rules hold for every worker here:
 *
 * - **Every request carries an id**, and every response quotes it. A reply to a
 *   job that has already been superseded is dropped rather than acted on.
 * - **Cancellation is a message, not a flag.** A worker's loop awaits its reads,
 *   so the message queue is serviced between chunks and the flag a `cancel`
 *   sets is seen within one chunk of being sent.
 * - **Results are transferred, not copied.** A block index over a 64 MB pair can
 *   be megabytes of typed array; sending it by structured clone would copy it.
 */

import type { Json } from "@/core/agent/json";
import type { SearchDirection } from "@/core/find/findContent";
import type { Catalogue, LocalizedTextData } from "@/core/localization/localization";
import type { ByteQuery } from "@/core/search/byteFindContent";
import type { FITReport } from "@/firmware/fit/fitTable";
import type { UnlockOutcome, UnlockRefusal } from "@/firmware/me/cleaning/descriptorUnlocker";
import type {
  CleaningOutcome,
  CleaningStage,
  CleaningWrite,
} from "@/firmware/me/cleaning/meRegionCleaner";
import type { OEMSettingsSource, Unfit } from "@/firmware/me/cleaning/oemSettingsSource";
import type { CleaningRefusal } from "@/firmware/me/cleaning/refusal";
import type { EFSVolume, MFSVolume } from "@/firmware/me/models/fileSystemFacts";
import type { FirmwareAnalysis } from "@/firmware/me/models/firmwareAnalysis";
import type { ProtectedRanges } from "@/firmware/uefi/protectedRanges";
import type { UEFIRootLayout } from "@/firmware/uefi/rootLayout";
import type { NameText } from "@/firmware/uefi/uefiNode";
import type { RebuildCaution } from "@/firmware/uefi/uefiRebuild";
import type { ConfigRecordPaths } from "@/tools/configRecordPaths";
import type { DependencyOutline } from "@/tools/dependencyOutline";
import type { EFSFileNames } from "@/tools/efsFileNames";
import type { MFSFileNames } from "@/tools/mfsFileNames";
import type { NodeDetail } from "@/tools/toolDetail";
import type { RowRole } from "@/tools/toolRowMarks";
import type { GhidraNodeImage } from "@/tools/uefi/agent/ghidraNodeImage";
import type { VariableRow } from "@/tools/uefi/agent/uefiAgentVariables";
import type { ChecksumField } from "@/tools/uefi/uefiChecksumCheck";
import type { CodeImageModule } from "@/tools/uefi/uefiCodeOpening";

/** A job number. Monotonic per worker client; never reused. */
export type JobId = number;

// MARK: - The diff worker

export interface DiffRequest {
  readonly kind: "diff";
  readonly id: JobId;
  /**
   * The two files, as `Blob`s. Structured clone shares a blob's bytes rather
   * than copying them, so this costs nothing however large the dump is — and
   * the worker builds its own storage and its own chunk cache over it, which is
   * what keeps a cache from ever serving two files.
   */
  readonly left: Blob;
  readonly right: Blob;
  readonly chunkSize?: number;
  /** The grouping distance for the navigation hunks. */
  readonly gap: number;
}

export interface CancelRequest {
  readonly kind: "cancel";
  readonly id: JobId;
}

export type DiffWorkerRequest = DiffRequest | CancelRequest;

export interface DiffProgress {
  readonly kind: "progress";
  readonly id: JobId;
  /** In `[0, 1]`. */
  readonly fraction: number;
}

/**
 * The finished comparison, as the columns {@link DiffBlockIndex} holds — so the
 * main thread rebuilds an index without walking a list of objects.
 */
export interface DiffDone {
  readonly kind: "done";
  readonly id: JobId;
  readonly leftSize: number;
  readonly rightSize: number;
  readonly starts: Float64Array;
  readonly ends: Float64Array;
  readonly kinds: Uint8Array;
  /** The merged navigation hunks, as `[start, end)` pairs, flattened. */
  readonly hunks: Float64Array;
  readonly gap: number;
  readonly differingBytes: number;
}

export interface DiffCancelledResponse {
  readonly kind: "cancelled";
  readonly id: JobId;
}

export interface DiffFailed {
  readonly kind: "error";
  readonly id: JobId;
  readonly message: string;
  /** The storage error's own case, where it had one, so the UI can act on it. */
  readonly code?: string;
}

export type DiffWorkerResponse = DiffProgress | DiffDone | DiffCancelledResponse | DiffFailed;

/** The buffers a `done` response transfers rather than copies. */
export function transferablesOf(done: DiffDone): Transferable[] {
  return [done.starts.buffer, done.ends.buffer, done.kinds.buffer, done.hunks.buffer].filter(
    (buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer
  );
}

// MARK: - The search worker

/**
 * One scan of one file for the first match of a pattern from a place, not wrapping — the
 * content's `firstMatch` (`Packages/Find`): the pass that goes round the end, and tries one
 * encoding after another, is the page's (`FindIndexer`).
 *
 * The worker answers each request on its own, and runs several at once: every pane has a search
 * of its own, and a search in one never stops the search in another.
 */
export interface SearchFirstMatchRequest {
  readonly kind: "firstMatch";
  readonly id: JobId;
  readonly file: Blob;
  /**
   * What to find: the bytes with their holes, the encoding they were written in (which question
   * of a pass this is), and how letters compare.
   */
  readonly query: ByteQuery;
  /** Where the scan starts. */
  readonly from: number;
  readonly direction: SearchDirection;
}

/**
 * Every match of a pattern in one file, in batches as the scan goes — the content's
 * `matchStarts`, which the page's indexer builds its set from.
 */
export interface SearchMatchStartsRequest {
  readonly kind: "matchStarts";
  readonly id: JobId;
  readonly file: Blob;
  readonly query: ByteQuery;
}

export type SearchWorkerRequest =
  | SearchFirstMatchRequest
  | SearchMatchStartsRequest
  | CancelRequest;

export interface SearchFirst {
  readonly kind: "first";
  readonly id: JobId;
  /** Absent when the pattern is nowhere that way. */
  readonly match?: { readonly start: number; readonly end: number };
}

/**
 * The starts a scan found since the last batch, and how far it has covered. Sent on a cadence,
 * not per window: a common byte yields a window's worth of starts a millisecond.
 */
export interface SearchBatch {
  readonly kind: "batch";
  readonly id: JobId;
  readonly starts: Float64Array;
  /** Half-open: matches at or above this offset are not known yet. */
  readonly scannedUpTo: number;
}

/** The scan reached the end of the file; every batch has been sent. */
export interface SearchScanned {
  readonly kind: "scanned";
  readonly id: JobId;
}

export interface SearchProgress {
  readonly kind: "searchProgress";
  readonly id: JobId;
  readonly fraction: number;
}

export type SearchWorkerResponse =
  | SearchFirst
  | SearchBatch
  | SearchScanned
  | SearchProgress
  | DiffCancelledResponse
  | DiffFailed;

/**
 * The minimap's overview build.
 *
 * Only the density picture crosses: it is the part that reads the whole file,
 * and the part worth caching per file version. The modified and difference
 * masks are arithmetic over ranges the main thread already holds — the piece
 * table's and the comparison index's — so shipping those in would cost more
 * than computing them where they are.
 */
export interface OverviewRequest {
  readonly kind: "overview";
  readonly id: JobId;
  readonly file: Blob;
  /** The longest open file: both maps bin over it so heights line up. */
  readonly extent: number;
  readonly rowCount: number;
  /**
   * One byte per row, 1 for a row the other file of a comparison reads for both (§19.9): its
   * density is left empty here and copied in on the main thread.
   */
  readonly skip?: Uint8Array | undefined;
}

export type MinimapWorkerRequest = OverviewRequest | CancelRequest;

export interface OverviewProgress {
  readonly kind: "overviewProgress";
  readonly id: JobId;
  readonly fraction: number;
}

export interface OverviewDone {
  readonly kind: "overviewDone";
  readonly id: JobId;
  readonly extent: number;
  readonly rowCount: number;
  /** `rowCount × 16`, row-major: how much of each cell is real content. */
  readonly density: Uint8Array;
}

export type MinimapWorkerResponse =
  | OverviewProgress
  | OverviewDone
  | DiffCancelledResponse
  | DiffFailed;

// MARK: - The firmware worker

/**
 * Opening an image. The `Blob` carries the pane's current content — the file
 * itself while it is clean, a snapshot of the document once it is not.
 *
 * Structured clone shares a blob's bytes rather than copying them, so this
 * costs nothing however large the dump is.
 */
export interface FirmwareOpenRequest {
  readonly kind: "openFirmware";
  readonly id: JobId;
  readonly content: Blob;
  /**
   * What the bytes at offset 0 are, where the pane knows from outside them: a
   * part taken out of an image is read as what the parent's tree said it was,
   * because a decompressed body read as an image is a scan that finds nothing
   * (`Design/UEFI/UPDATE_IN_PARENT.md` §2.1).
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.layout
   */
  readonly layout?: UEFIRootLayout | undefined;
}

/** One collapsed node's children, computed when something asks to see them. */
export interface FirmwareChildrenRequest {
  readonly kind: "firmwareChildren";
  readonly id: JobId;
  readonly node: readonly number[];
}

/**
 * An edit, told to the tree the worker already holds rather than to a fresh
 * parse of it.
 *
 * The tree is the expensive part of opening a firmware image and almost none of
 * it is about the byte that changed: a re-parse would throw away every branch
 * the user has opened. So what crosses is the damage — the range the edit
 * covered, and whether the file's length moved — and the worker drops only the
 * containers that damage made stale. The fresh `Blob` comes with it, because
 * the containers dropped are read again later and have to read current bytes.
 */
export interface FirmwareInvalidateRequest {
  readonly kind: "firmwareInvalidate";
  readonly id: JobId;
  readonly content: Blob;
  /** Half-open `[start, end)`, as the file stands after the edit. */
  readonly range: readonly [number, number];
  readonly sizeDelta: number;
}

/**
 * Where the image lands in memory, which needs the Volume Top File and so runs
 * only when something asks for an address.
 */
export interface FirmwareAddressesRequest {
  readonly kind: "firmwareAddresses";
  readonly id: JobId;
}

/**
 * What has to be written to put one node's checksums back in order.
 *
 * The worker computes them because it has the image; nothing here writes
 * anything. The main thread turns them into one undoable edit, which is what
 * makes the repair a single step.
 */
export interface FirmwareRepairRequest {
  readonly kind: "firmwareRepair";
  readonly id: JobId;
  readonly node: readonly number[];
}

/**
 * Reads the checksums of every node that has appeared in the tree since the last
 * time, and of no others: a pass reads whole file bodies, so each branch is read
 * once, when it appears.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.verifyNewChecksums
 */
export interface FirmwareChecksumsRequest {
  readonly kind: "firmwareChecksums";
  readonly id: JobId;
}

/**
 * Which image nodes are modules a stored code analysis was made from: the candidates that have
 * appeared since the last ask hashed against the modules named — each a digest's hex and the
 * module's size, which is the prefilter: a body of another length is neither read nor hashed.
 * `restart` says the modules are not the ones last named, so every candidate is examined again.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.refreshCodeAnalysis
 * @upstream-differs the hashing runs where the bytes are, the worker's tree, handed the index's
 * digests and sizes rather than the index
 */
export interface FirmwareCodeScanRequest {
  readonly kind: "firmwareCodeScan";
  readonly id: JobId;
  readonly modules: readonly (readonly [digest: string, size: number])[];
  readonly restart: boolean;
}

/**
 * The Boot Guard and vendor protected ranges, read over a copy of the tree
 * opened as far as the lists need — every volume's files, and the compressed
 * sections only when a range cannot be placed without them.
 *
 * Its own request rather than part of the roots, because reading them hashes
 * megabytes and a panel nobody has opened should pay for none of it.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.resolveProtectedRanges
 */
export interface FirmwareProtectedRangesRequest {
  readonly kind: "firmwareProtectedRanges";
  readonly id: JobId;
}

/**
 * What Dell's Setup forms say each DVAR variable is: the reading of the driver's
 * HII, over a copy of the tree with the compressed volumes decoded — the one thing
 * about opening a Dell image that takes seconds. Asked for once a DVAR store has
 * turned up, and answered with the empty list where there are no forms.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.resolveDvarSettings
 */
/**
 * What the helper worker found, handed to the worker that holds the tree: the
 * detail it builds says what protects a node and what Setup calls a variable, and
 * neither is read again there.
 *
 * @web-only upstream reads both on a background actor beside the tree; here the
 * reading is in a worker of its own, so the tree's worker stays free to answer
 */
export interface FirmwareInstallRequest {
  readonly kind: "firmwareInstall";
  readonly id: JobId;
  readonly protectedRanges?: ProtectedRanges | undefined;
  readonly dvarSettings?: readonly WireDvarSetting[] | undefined;
  /** Which drivers name each entry of Lenovo's DMI store, by key id. */
  readonly lenovoDMIReaders?: readonly (readonly [string, readonly string[]])[] | undefined;
}

/**
 * Where the image keeps the board's identity: the stores the tree reads as a row of their
 * own, in file order.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.resolveDMIStores
 */
export interface FirmwareDmiStoresRequest {
  readonly kind: "firmwareDmiStores";
  readonly id: JobId;
}

/**
 * Which drivers ask for which entries of Lenovo's DMI store, searched in every driver of
 * the image, compressed sections included.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.resolveLenovoDMIReaders
 */
export interface FirmwareLenovoReadersRequest {
  readonly kind: "firmwareLenovoReaders";
  readonly id: JobId;
}

export interface FirmwareDvarSettingsRequest {
  readonly kind: "firmwareDvarSettings";
  readonly id: JobId;
}

/**
 * The bytes of one buffer, or a range of one: what a compressed section
 * decompresses to, and a node inside it.
 *
 * Asked of the worker because the buffer is the worker's — decoding a section
 * is megabytes of work and the decoded copy is kept there — and because a
 * section still closed decodes on the way out, which is the whole point of
 * offering the export before the row is opened.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.decompressedBytes
 * @upstream Packages/UEFIImage/Sources/UEFIImage/SpaceReaders.swift#SpaceReaders.reader
 */
export interface FirmwareSpaceBytesRequest {
  readonly kind: "firmwareSpaceBytes";
  readonly id: JobId;
  /** The chain of compressed sections the bytes are in; empty is the file. */
  readonly space: readonly number[];
  /** The bytes in that space, or nothing for the whole of it. */
  readonly range?: readonly [number, number] | undefined;
}

/**
 * What a part of this image would be read as, when it is opened on its own: the
 * node's own layout, the layout of its body alone, or the layout of a range of
 * the file (a zone).
 *
 * Asked of the worker because the answer comes from the *tree* — which volume a
 * file sits in, what file system that volume declares — and the tree is here.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/RootLayout.swift#UEFIRootLayout.of
 * @upstream Packages/UEFIImage/Sources/UEFIImage/RootLayout.swift#UEFIRootLayout.forFileRange
 */
export interface FirmwareLayoutRequest {
  readonly kind: "firmwareLayout";
  readonly id: JobId;
  /** The node it is about, with `body` for its body alone. */
  readonly node?: readonly number[] | undefined;
  readonly body?: boolean | undefined;
  /** Or a range of the file, which is what a zone is. */
  readonly range?: readonly [number, number] | undefined;
}

export interface FirmwareLayoutResponse {
  readonly kind: "firmwareLayout";
  readonly id: JobId;
  readonly layout: UEFIRootLayout;
  /**
   * Where those same bytes go back to through the rebuild planner, when the
   * range is a structure the image can be laid out again around — a volume, a
   * file, a section (`Design/UEFI/UPDATE_IN_PARENT.md` §6). One question of the
   * tree answers both: what the part is, and what putting it back means.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFIRebuild.swift#UEFIRebuild.target
   */
  readonly rebuild?: WireRebuildTarget | undefined;
}

/**
 * A rebuild target on the wire: `RebuildTarget` with its range as the pair
 * every range crosses as.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFIRebuild.swift#UEFIRebuild.Target
 */
export interface WireRebuildTarget {
  readonly space: readonly number[];
  readonly range?: readonly [number, number] | undefined;
}

/**
 * Putting an edited part back: the planner run where the bytes are, over the
 * parent's whole file (`Design/UEFI/UPDATE_IN_PARENT.md` §6).
 *
 * In the worker because it is seconds of work — the image parsed twice and
 * every compressed section on the way compressed again — and because the
 * protected ranges it checks against come from the tree this worker holds.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFIRebuild.swift#UEFIRebuild.plan
 * @upstream ByteRipperApp/Window/SurfaceHost+UpdateInParent.swift#SurfaceHost.performUpdateInParent
 */
export interface FirmwareRebuildRequest {
  readonly kind: "firmwareRebuild";
  readonly id: JobId;
  /** The parent's content as it stands, which the plan is worked out over. */
  readonly content: Blob;
  /** The part's bytes, going back. */
  readonly bytes: Uint8Array;
  readonly target: WireRebuildTarget;
  /** The cautions the reader has weighed and goes on past (`planRebuild`'s `accepting`). */
  readonly accepting?: readonly RebuildCaution[];
}

/** How far the plan has got, and what it is doing — phases, not a bar alone. */
export interface FirmwareRebuildProgress {
  readonly kind: "firmwareRebuildProgress";
  readonly id: JobId;
  /** The phase as a sentence the page puts into its reader's language (`LocalizedText.from`). */
  readonly phase: LocalizedTextData;
  /** In `[0, 1]`. */
  readonly fraction: number;
}

/**
 * The plan, or the sentence saying why there is none.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFIRebuild.swift#UEFIRebuild.Plan
 */
export interface FirmwareRebuildResponse {
  readonly kind: "firmwareRebuild";
  readonly id: JobId;
  readonly plan:
    | {
        readonly offset: number;
        readonly bytes: Uint8Array;
        /** Sentences the page puts into its reader's language (`LocalizedText.from`). */
        readonly warnings: readonly LocalizedTextData[];
        /** Where the part is held in the file once the plan is written. */
        readonly source: readonly [number, number];
      }
    | undefined;
  /** The refusal's sentence, when there is no plan — put into words by the page, as a warning is. */
  readonly refusal: LocalizedTextData | undefined;
  /** Set when the refusal is the planner's caution, which the reader may go on past. */
  readonly caution?: RebuildCaution | undefined;
}

/** Everything the detail panel shows about one node, read once. */
export interface FirmwareDetailRequest {
  readonly kind: "firmwareDetail";
  readonly id: JobId;
  readonly node: readonly number[];
}

/** The node the caret stands in, opening whatever branches lie on the way. */
export interface FirmwareNodeAtOffsetRequest {
  readonly kind: "firmwareNodeAtOffset";
  readonly id: JobId;
  readonly offset: number;
}

/**
 * The FIT table, read against the image the worker already has open.
 *
 * It is one request rather than a second worker because both halves want the
 * same two things: a synchronous reader over the pane's bytes, and the tree —
 * a FIT row is named by whatever node covers the address it points at, and that
 * is something only the side holding the tree can say.
 */
export interface FitReadRequest {
  readonly kind: "fitRead";
  readonly id: JobId;
}

/**
 * A change to the FIT table, planned in the worker and written on the main
 * thread.
 *
 * Planned there because it needs the whole image — the run's own bytes, what is
 * free behind it, and the checksums of whatever file it sits in — and written
 * here because the document is the only way an edit can be taken back with the
 * same key the user's own typing is.
 */
export interface FitEditRequest {
  readonly kind: "fitEdit";
  readonly id: JobId;
  /**
   * `addOrReplace` decides by the component's CPUID, `replaceAt` by the row the
   * user pointed at, and `remove` takes one out. The first two carry the bytes
   * of the file that was picked, and what the panel's note calls it — the file's
   * name, or the catalogue entry's CPUID; an agent's change, which no note
   * follows, names none.
   */
  readonly edit:
    | {
        readonly kind: "addOrReplace";
        readonly component: Uint8Array;
        readonly describedAs?: string | undefined;
      }
    | {
        readonly kind: "replaceAt";
        readonly index: number;
        readonly component: Uint8Array;
        readonly describedAs?: string | undefined;
      }
    | { readonly kind: "remove"; readonly index: number };
  /**
   * Answered in English whatever the page speaks: an agent asked, and reads the refusal and the
   * report.
   *
   * @web-only the panel says it in the page's language
   */
  readonly english?: boolean | undefined;
}

/**
 * Analysing the image's ME region.
 *
 * The database's *text* crosses rather than a parsed database: parsing it is
 * the domain half's job and the worker is where the domain half runs, and the
 * main thread has no business holding a few thousand lines it never reads.
 * Absent is allowed — an analysis without one reports every structural fact and
 * identifies nothing, which is exactly what an offline bench gets.
 *
 * @upstream Packages/MEReads/Sources/MEReads/MEReads.swift#MEReads.analyze
 */
export interface MeAnalyzeRequest {
  readonly kind: "meAnalyze";
  readonly id: JobId;
  readonly databaseText: string | undefined;
  /**
   * `Huffman.dat`, likewise as text, for the checks that decompress a module: only for an
   * analysis that says it wants one (`textsFor`).
   */
  readonly huffmanText: string | undefined;
  /**
   * `FileTable.dat`, likewise as text, for the two splits that wait on it: an
   * FTBL volume's files from the Integrity table they end with, and an EFS
   * volume's out of its data area: only for a volume that cannot name its own
   * files (`textsFor`) — the same table names its rows, and the store holds the
   * parsed half for that.
   */
  readonly fileTableText: string | undefined;
}

/**
 * The names an analysis cannot give itself, looked up in `FileTable.dat`.
 *
 * The *volumes* and the config record IDs cross, not the analysis: this is the
 * follow-up ask that names the files of the analysis the previous ask returned.
 * The table's *text* crosses with them, the way `meAnalyze`'s does — the worker
 * is where the table is parsed, and the panel never holds it.
 *
 * @upstream Packages/MEReads/Sources/MEReads/MEReads.swift#MEReads.fileNames
 */
export interface MeFileNamesRequest {
  readonly kind: "meFileNames";
  readonly id: JobId;
  readonly mfs: MFSVolume | undefined;
  readonly efs: EFSVolume | undefined;
  readonly configIDs: readonly number[];
  readonly platform: number;
  readonly dictionary: number;
  readonly fileTableText: string | undefined;
}

/** The ME region's digests — three passes over it, so only when somebody asks. */
export interface MeChecksumsRequest {
  readonly kind: "meChecksums";
  readonly id: JobId;
}

/**
 * The region's factory state worked out, nothing written: `FileTable.dat` crosses as text for the
 * two generations whose EFS volume is laid out by it, and for no other.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.plan
 */
export interface MeCleanRequest {
  readonly kind: "meClean";
  readonly id: JobId;
  readonly fileTableText: string | undefined;
  /**
   * A file the reader chose for the OEM settings the region has lost, or for Intel's alone: read
   * here, off the page. It goes no further than this worker.
   */
  readonly file?: { readonly bytes: Uint8Array; readonly isIntel: boolean } | undefined;
  /** What a file chosen for Intel's settings before gave. */
  readonly intelSource?: OEMSettingsSource | undefined;
}

/**
 * Whether the region holds nothing of a board.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.isClean
 */
export interface MeIsCleanRequest {
  readonly kind: "meIsClean";
  readonly id: JobId;
}

/**
 * The flash descriptor's rights opened and the order for End of Manufacturing taken out.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.plan
 */
export interface MeUnlockRequest {
  readonly kind: "meUnlock";
  readonly id: JobId;
}

/**
 * The image the ME worker reads its region from: the blob the pane's tree is read from, handed
 * over again whenever that one is replaced.
 *
 * @web-only the ME reading has a worker of its own (`me.worker.ts`)
 */
export interface MeOpenRequest {
  readonly kind: "meOpen";
  readonly content: Blob;
}

/** What the ME worker is asked. @web-only see {@link MeOpenRequest} */
export type MeWorkerRequest =
  | SpeakLanguageRequest
  | MeOpenRequest
  | MeAnalyzeRequest
  | MeChecksumsRequest
  | MeFileNamesRequest
  | MeCleanRequest
  | MeIsCleanRequest
  | MeUnlockRequest;

/** What the ME worker answers. @web-only see {@link MeOpenRequest} */
export type MeWorkerResponse =
  | MeAnalyzeResponse
  | MeChecksumsResponse
  | MeFileNamesResponse
  | MeCleanStageResponse
  | MeCleanResponse
  | MeIsCleanResponse
  | MeUnlockResponse
  | MeFailedResponse;

/**
 * The words the worker is to speak.
 *
 * A worker is a module graph of its own, and the catalogue the app installed is
 * not in it: without this every node a parse names would be named in English.
 * Sent when the worker starts and again when the reader changes the language.
 *
 * @web-only upstream parses on the main thread, where the catalogue already is
 */
export interface SpeakLanguageRequest {
  readonly kind: "speakLanguage";
  readonly catalogue: Catalogue;
}

/**
 * A question an agent asked of the tree, answered where the tree is — in English, whatever the
 * window speaks. `answer` is a tool's whole answer; `rows` is the NVRAM variables the page filters
 * and compares itself.
 *
 * @web-only upstream's tree is on the main actor, where a query reads it
 */
export interface AgentUefiRequest {
  readonly kind: "agentUefi";
  readonly id: JobId;
  readonly query:
    | "uefi_annotation"
    | "uefi_tree"
    | "uefi_node"
    | "uefi_find"
    | "uefi_at"
    | "uefi_node_data"
    | "region_scan"
    | "uefi_dmi"
    | "uefi_checksums"
    | "uefi_refs"
    | "variable_rows"
    | "uefi_fix_checksum"
    | "uefi_areas"
    | "uefi_locate"
    | "uefi_find_bytes"
    | "uefi_find_pattern"
    | "code_modules"
    | "ghidra_node_image";
  readonly values: { readonly [key: string]: Json };
  readonly answerBound: number;
  readonly contentVersion: number;
}

export interface AgentUefiResponse {
  readonly kind: "agentUefi";
  readonly id: JobId;
  readonly answer?: Json | undefined;
  readonly rows?: readonly VariableRow[] | undefined;
  /**
   * The answer is without something the page has to fetch first: the drivers that read Lenovo's
   * DMI store. The page waits for them, and asks again.
   */
  readonly needs?: "lenovoReaders" | undefined;
  /** `ghidra_node_image`'s answer: bytes, which no `Json` carries. */
  readonly image?: GhidraNodeImage | undefined;
  readonly error?: string | undefined;
}

/**
 * How many bytes the worker's tree holds beyond its nodes: what the compressed sections opened so
 * far decompressed to. What the agent's background files are weighed by.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.decompressedByteCount
 * @upstream-differs a question to the worker that holds the tree, upstream's tree being in-process
 */
export interface FirmwareHeldBytesRequest {
  readonly kind: "firmwareHeldBytes";
  readonly id: JobId;
}

export interface FirmwareHeldBytesResponse {
  readonly kind: "firmwareHeldBytes";
  readonly id: JobId;
  readonly bytes: number;
}

/**
 * The dependency expression of the module an analysis was made from, looked for in the tree: what
 * a Code panel that did not come by way of the UEFI tree — one brought back with the workspace —
 * shows in its Interfaces tab. The analysis's module and source as plain data.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Dependencies.swift#CodePaneView.readDependencies
 * @upstream-differs a question to the worker that holds the tree, upstream's tree being in-process
 */
export interface FirmwareCodeDependenciesRequest {
  readonly kind: "firmwareCodeDependencies";
  readonly id: JobId;
  readonly module: CodeImageModule;
  /** The name of the file the tree is of: a source node is a hint only for its own document. */
  readonly fileName: string;
}

export interface FirmwareCodeDependenciesResponse {
  readonly kind: "firmwareCodeDependencies";
  readonly id: JobId;
  /** Nothing where the tree has no such module, or it sits in no file. */
  readonly dependencies?: DependencyOutline | undefined;
}

/**
 * The image node of the module an analysis was made from, looked for in the tree: where an
 * annotation the person makes on a Code panel's code is kept in the dump the panel was opened
 * over.
 *
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.imageNode
 * @upstream-differs a question to the worker that holds the tree, upstream's tree being in-process
 */
export interface FirmwareCodeImageNodeRequest {
  readonly kind: "firmwareCodeImageNode";
  readonly id: JobId;
  readonly module: CodeImageModule;
  /** The name of the file the tree is of: a source node is a hint only for its own document. */
  readonly fileName: string;
}

export interface FirmwareCodeImageNodeResponse {
  readonly kind: "firmwareCodeImageNode";
  readonly id: JobId;
  /** Nothing where the tree has no such module. */
  readonly node?: readonly number[] | undefined;
}

export type FirmwareWorkerRequest =
  | AgentUefiRequest
  | FirmwareHeldBytesRequest
  | FirmwareCodeDependenciesRequest
  | FirmwareCodeImageNodeRequest
  | FirmwareOpenRequest
  | SpeakLanguageRequest
  | FirmwareDetailRequest
  | FirmwareLayoutRequest
  | FirmwareSpaceBytesRequest
  | FirmwareProtectedRangesRequest
  | FirmwareDvarSettingsRequest
  | FirmwareInstallRequest
  | FirmwareDmiStoresRequest
  | FirmwareLenovoReadersRequest
  | FirmwareNodeAtOffsetRequest
  | FirmwareContentSearchRequest
  | FirmwareReachRequest
  | FirmwareChildrenRequest
  | FirmwareInvalidateRequest
  | FirmwareAddressesRequest
  | FirmwareRepairRequest
  | FirmwareChecksumsRequest
  | FirmwareCodeScanRequest
  | FirmwareRebuildRequest
  | FitReadRequest
  | FitEditRequest
  | CancelRequest;

/**
 * A node as it crosses the wire.
 *
 * The tree is thousands of these, so they are the node's own fields with the
 * children nested — structured clone handles that, and a flat table keyed by
 * path would be the same bytes with an index to rebuild.
 */
export interface WireNode {
  readonly id: readonly number[];
  readonly kind: string;
  readonly subtype?: number | undefined;
  readonly name: string;
  /** A name the parser made up, as words the page puts into its own language (`displayName`). */
  readonly nameText?: NameText | undefined;
  readonly guid?: string | undefined;
  readonly header: readonly [number, number];
  readonly body: readonly [number, number];
  readonly tail: readonly [number, number];
  readonly isFixed: boolean;
  /**
   * Which bytes this node's ranges are in: the empty chain for the file, and
   * otherwise the compressed sections on the way in, each by its header offset
   * in the space before it.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFINode.swift#UEFINode.space
   */
  readonly space: readonly number[];
  /**
   * The algorithm this node's body is compressed with, and whether the port
   * opens it — what a panel's compressed badge is read from. Absent for a body
   * that is not compressed.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFINode.swift#UEFINode.compression
   */
  readonly compression?: { readonly algorithm: string; readonly decodes: boolean } | undefined;
  readonly isErased: boolean;
  readonly isExpandable: boolean;
  readonly childDepth: number;
  /**
   * For a block named after the one EC image at its start: how long that image is,
   * which the panel writes in the reader's language beside the name.
   */
  readonly namedImageLength?: number | undefined;
  /**
   * For a DVAR entry: how long its value is and, up to eight bytes, what it is as a
   * little-endian number (decimal text) — what its row says after its name.
   *
   * @web-only the panel holds no bytes, so the worker reads the value
   */
  readonly dvarValue?: { readonly length: number; readonly number: string | undefined } | undefined;
  /**
   * For a live VSS or NVAR variable: its row as it reads with the value after the name,
   * read as its type — `BootOrder = 0003, 2001`, `Lang = "eng"`.
   *
   * @upstream-differs the panel holds no bytes, so the worker reads the value and the
   * store's format that says where it lies
   */
  readonly valueRow?: string | undefined;
  /**
   * For HP's `HP_MUD` entry the DMI area is read from: set, and `valueRow` is
   * `HP_MUD · <serial>` — on a copy the store marks deleted too.
   *
   * @upstream-differs the panel holds no bytes, so the worker reads the store
   */
  readonly isHPDMIArea?: boolean | undefined;
  /**
   * For Apple's SysF store that holds the Mac's identity: set, and `valueRow` is the store's name
   * and the serial.
   *
   * @upstream-differs the panel holds no bytes, so the worker reads the store
   */
  readonly isAppleDMIArea?: boolean | undefined;
  /**
   * For a LENV block of Lenovo's DMI store: the badge it wears for how it is stored.
   *
   * @upstream-differs the panel holds no bytes, so the worker reads the block
   */
  readonly encodingRole?: RowRole | undefined;
  /**
   * For a LENV block, or an entry in one, that can be opened decoded: the block's range in
   * the file and its row's name.
   *
   * @upstream-differs the panel holds no bytes, so the worker decides (`decodableBlock`)
   */
  readonly decodableBlock?:
    | {
        readonly range: readonly [number, number];
        readonly name: string;
        /** Whether the file holds the block XOR-encoded, rather than in the clear. */
        readonly encoded: boolean;
      }
    | undefined;
  /**
   * Whether the row stands for room rather than content, which the tree draws grey
   * (`isEmptySpace`).
   *
   * @upstream-differs the panel holds the node's text, not the classification the
   * Subtype column is made from, so the worker asks
   */
  readonly isEmptySpace?: boolean | undefined;
  /**
   * For a record of Insyde's `$DMI` store that a later one replaced: set, and the tree draws it
   * grey as well — it is history, not the value in force.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIInsydeDMIDetail.swift#UEFIInsydeDMIDetail.isReplaced
   * @upstream-differs the panel holds no bytes, so the worker reads the record's flag
   */
  readonly isReplaced?: boolean | undefined;
  /**
   * For a store of variable entries: the copies a later one replaced, as child indices
   * — each hidden copy and the copy that stands for its variable instead. What the
   * tree leaves out unless superseded entries are asked for.
   *
   * @web-only the panel holds no bytes, so the worker reads the variables
   */
  readonly hiddenCopies?: readonly (readonly [number, number])[] | undefined;
  /**
   * The Type and Subtype columns, in UEFITool's words. Worked out where the
   * parsed node is: a volume's subtype is its file system and a capsule's is
   * its GUID, and neither survives the trip as a byte.
   */
  readonly typeText: string;
  readonly subtypeText: string;
  readonly children: readonly WireNode[];
}

export interface WireDiagnostic {
  readonly message: string;
  readonly severity: "warning" | "error";
  readonly offset: number;
  /**
   * Where inside, when the trouble is in what a compressed section decompresses
   * to: the space, and the offset in its buffer. The `offset` above is then the
   * outermost section's header — bytes of the file, which is all the dump can
   * show.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFIDiagnostic.swift#UEFIDiagnostic.inside
   */
  readonly inside?: { readonly space: readonly number[]; readonly offset: number } | undefined;
}

export interface FirmwareRootsResponse {
  readonly kind: "firmwareRoots";
  readonly id: JobId;
  readonly size: number;
  readonly roots: readonly WireNode[];
  readonly diagnostics: readonly WireDiagnostic[];
}

export interface FirmwareChildrenResponse {
  readonly kind: "firmwareChildren";
  readonly id: JobId;
  readonly node: readonly number[];
  readonly children: readonly WireNode[];
  /** The node's own `hiddenCopies`, which the node already held when it was asked. */
  readonly hiddenCopies?: readonly (readonly [number, number])[] | undefined;
  readonly diagnostics: readonly WireDiagnostic[];
}

/**
 * The tree as it stands after an invalidation: the same nodes, with the
 * containers the edit made stale back to closed. It is sent as the whole top
 * level rather than as a list of what went, because the main thread holds the
 * tree it drew and a path-addressed patch of it would be a second way to say
 * the same thing.
 */
export interface FirmwareInvalidatedResponse {
  readonly kind: "firmwareInvalidated";
  readonly id: JobId;
  readonly size: number;
  readonly roots: readonly WireNode[];
}

export interface FirmwareAddressesResponse {
  readonly kind: "firmwareAddresses";
  readonly id: JobId;
  readonly addressDiff: number | undefined;
}

/** A protected range as it crosses the wire: the ranges flattened to pairs. */
export interface WireProtectedRange {
  readonly kind: string;
  readonly range?: readonly [number, number] | undefined;
  readonly source: readonly [number, number];
  /** The algorithms the digests are stored by, in their display names. */
  readonly algorithms: readonly string[];
  readonly verdict: "matches" | "mismatch" | "unsupported" | "unchecked";
  /** The algorithm an `unsupported` verdict names, by its display name. */
  readonly unsupported?: string | undefined;
  /** What a panel calls the range. */
  readonly name: string;
  /** The one kind the ACM checks before the firmware runs. */
  readonly isIbb: boolean;
}

export interface FirmwareProtectedRangesResponse {
  readonly kind: "firmwareProtectedRanges";
  readonly id: JobId;
  readonly ranges: readonly WireProtectedRange[];
  /** OBB digests the manifest names and does not place, by their algorithms. */
  readonly obbDigests: readonly string[];
  readonly diagnostics: readonly WireDiagnostic[];
  /**
   * The Top Swap copy of the block the FIT is in, when the image keeps one, and
   * whether the two blocks were the same bytes when it was read. What the tree
   * names its rows from.
   */
  readonly topSwap?: {
    readonly top: readonly [number, number];
    readonly backup: readonly [number, number];
  };
  readonly topSwapCopiesMatch?: boolean;
  /** The reading itself, for the worker that holds the tree (`FirmwareInstallRequest`). */
  readonly raw?: ProtectedRanges | undefined;
}

/** One Setup question as it crosses the wire; the option values are decimal text, being 64-bit. */
export interface WireDvarSetting {
  readonly namespace: string;
  readonly nameId: number;
  readonly prompt: string;
  readonly keyword: string | undefined;
  readonly help: string | undefined;
  readonly form: string | undefined;
  readonly kind: "checkbox" | "oneOf" | "numeric" | "string" | "other";
  readonly options: readonly { readonly value: string; readonly text: string }[];
}

export interface FirmwareDmiStoresResponse {
  readonly kind: "firmwareDmiStores";
  readonly id: JobId;
  readonly stores: readonly {
    readonly kind: string;
    readonly range: readonly [number, number];
  }[];
}

/** `readers` is empty on an image with no Lenovo store, which `found` says. */
export interface FirmwareLenovoReadersResponse {
  readonly kind: "firmwareLenovoReaders";
  readonly id: JobId;
  readonly found: boolean;
  readonly readers: readonly (readonly [string, readonly string[]])[];
}

export interface FirmwareDvarSettingsResponse {
  readonly kind: "firmwareDvarSettings";
  readonly id: JobId;
  readonly settings: readonly WireDvarSetting[];
}

export interface FirmwareProgress {
  readonly kind: "firmwareProgress";
  readonly id: JobId;
  /** In `[0, 1]`. */
  readonly fraction: number;
}

export interface FirmwareFailed {
  readonly kind: "firmwareFailed";
  readonly id: JobId;
  readonly problem: string;
}

/**
 * What one pass found wrong: which checksums, by the node's path joined with
 * dots. Of the nodes that pass covered only, so it adds to what is known.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#ChecksumPass.badChecksums
 */
export interface FirmwareChecksumsResponse {
  readonly kind: "firmwareChecksums";
  readonly id: JobId;
  readonly badChecksums: ReadonlyMap<string, readonly ChecksumField[]>;
}

/**
 * A turn of a code scan: the nodes found in it, by id text, each with its module's digest; how many
 * bodies it read and hashed; whether it is the first turn of a scan that started over, whose
 * findings replace the ones held, and whether it is the last.
 */
export interface FirmwareCodeScanResponse {
  readonly kind: "firmwareCodeScan";
  readonly id: JobId;
  readonly restart: boolean;
  readonly found: readonly (readonly [node: string, digest: string])[];
  readonly hashed: number;
  readonly done: boolean;
}

export interface FirmwareRepairResponse {
  readonly kind: "firmwareRepair";
  readonly id: JobId;
  readonly node: readonly number[];
  readonly writes: readonly { readonly offset: number; readonly bytes: Uint8Array }[];
}

/**
 * What the detail panel says about one node, built where the bytes are. The
 * rows are already text: every field is read off the node's header, and the
 * reader is in the worker.
 */
export interface FirmwareDetailResponse {
  readonly kind: "firmwareDetail";
  readonly id: JobId;
  readonly node: readonly number[];
  readonly detail: NodeDetail;
}

/**
 * The bytes asked for, or nothing at all where the section does not decompress
 * — a stream the decoder cannot read, or one that failed. The caller says so;
 * the worker does not guess at a message.
 */
export interface FirmwareSpaceBytesResponse {
  readonly kind: "firmwareSpaceBytes";
  readonly id: JobId;
  readonly bytes?: Uint8Array | undefined;
}

/**
 * The innermost node covering an offset, with every branch on the way to it
 * opened — so the whole tree comes back, not only the path.
 */
/**
 * The UEFI tree's Contents search, asked by the panel: the patterns in the order to try them, the
 * first that finds anything being the answer, from `start` (the root for the whole tree).
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.findAllContents
 */
export interface FirmwareContentSearchRequest {
  readonly kind: "firmwareContentSearch";
  readonly id: JobId;
  readonly attempts: readonly WireMaskedPattern[];
  readonly start: readonly number[];
}

/** A masked pattern as it crosses the wire. */
export interface WireMaskedPattern {
  readonly bytes: readonly number[];
  readonly wild: readonly boolean[];
  readonly folding: "exact" | "asciiBytes" | "utf16le";
}

/** How far the Contents search has got, from 0 to 1, over every attempt. */
export interface FirmwareContentSearchProgress {
  readonly kind: "firmwareContentSearchProgress";
  readonly id: JobId;
  readonly fraction: number;
}

/** One match of the Contents search, as it crosses the wire. */
export interface WireContentMatch {
  readonly pattern: number;
  readonly space: readonly number[];
  readonly range: readonly [number, number];
  readonly decodedXORKey?: number | undefined;
  readonly node?: readonly number[] | undefined;
  readonly section?: readonly number[] | undefined;
  readonly excerpt: Uint8Array;
  readonly excerptMatch: readonly [number, number];
}

/**
 * The Contents search's answer: the matches, every one counted, which attempt found them — and
 * the tree as the search left it, every branch opened, so the panel can show any match's node.
 * Nothing but the roots for a search that was stopped.
 */
export interface FirmwareContentSearchResponse {
  readonly kind: "firmwareContentSearch";
  readonly id: JobId;
  readonly result:
    | {
        readonly matches: readonly WireContentMatch[];
        readonly total: number;
        readonly attempt: number;
      }
    | undefined;
  readonly roots: readonly WireNode[];
  readonly problem?: string | undefined;
}

/**
 * Opens the branches down to each of `paths`, so the panel's tree holds the nodes an annotation
 * names; the whole tree comes back, as for a node at an offset.
 */
export interface FirmwareReachRequest {
  readonly kind: "firmwareReach";
  readonly id: JobId;
  readonly paths: readonly (readonly number[])[];
}

export interface FirmwareReachResponse {
  readonly kind: "firmwareReach";
  readonly id: JobId;
  readonly roots: readonly WireNode[];
}

export interface FirmwareNodeAtOffsetResponse {
  readonly kind: "firmwareNodeAtOffset";
  readonly id: JobId;
  readonly roots: readonly WireNode[];
  readonly path: readonly number[] | undefined;
  readonly diagnostics: readonly WireDiagnostic[];
}

/**
 * What one look at the image found, as the reader built it.
 *
 * The report crosses whole rather than pre-formatted: every field of it is a
 * number or a string, so structured clone carries it as it stands, and the
 * panel's own presentation stays on the main thread where it can be tested
 * without a worker.
 */
export interface FitReportResponse {
  readonly kind: "fitReport";
  readonly id: JobId;
  readonly report: FITReport;
}

/**
 * What the edit came to: the writes to make, or the reason none can be.
 *
 * The writes cross as offsets and bytes rather than as a transaction, because
 * the transaction is the main thread's to name, validate and apply — the worker
 * has no document to write to.
 */
export interface FitEditResponse {
  readonly kind: "fitEdit";
  readonly id: JobId;
  readonly name: string | undefined;
  readonly writes: readonly { readonly offset: number; readonly bytes: Uint8Array }[];
  /** A sentence the panel can show, when the edit was refused. */
  readonly problem: string | undefined;
  /** What happened, for the sentence said afterwards. */
  readonly summary: string | undefined;
  /**
   * What the edit came to — a microcode put in, one put in the place of another,
   * one taken out — for the title of the sheet that tells of it.
   */
  readonly outcomeKind: "added" | "replaced" | "removed" | undefined;
  /** Where the component ended up, so the dump can be sent there. */
  readonly landed: readonly [number, number] | undefined;
  /**
   * What the change says beside its writes, for an agent: where the component went, what it
   * replaced, what moved, what the protected ranges said (`editReport`).
   *
   * @web-only the panel says it in `summary`
   */
  readonly report?: { readonly [key: string]: Json } | undefined;
  /** For a refusal about a row, the row — which `fit_table` numbers from the header. */
  readonly problemEntry?: number | undefined;
}

export interface MeAnalyzeResponse {
  readonly kind: "meAnalyze";
  readonly id: JobId;
  /** Where in the image the region analysed begins. */
  readonly regionOffset: number;
  readonly analysis: FirmwareAnalysis | undefined;
  readonly problem: string | undefined;
}

/**
 * The names the table gave the volumes it was asked about. `undefined` for a
 * volume the table does not describe — the panel reads that as its `.none`, a
 * volume whose rows keep the numbers their own bytes carry.
 *
 * @upstream Packages/MEReads/Sources/MEReads/MEReads.swift#MEReads.fileNames
 */
export interface MeFileNamesResponse {
  readonly kind: "meFileNames";
  readonly id: JobId;
  readonly mfs: MFSFileNames | undefined;
  readonly efs: EFSFileNames | undefined;
  readonly config: ConfigRecordPaths | undefined;
}

/**
 * The digests of the same bytes the analysis read, uppercase hex; nothing where
 * none could be read.
 *
 * @upstream Packages/MEReads/Sources/MEReads/MEReads.swift#MEReads.checksums
 */
export interface MeChecksumsResponse {
  readonly kind: "meChecksums";
  readonly id: JobId;
  readonly sha256: string | undefined;
  readonly sha384: string | undefined;
  readonly crc32: number | undefined;
}

/**
 * A stage of a cleaning begun, told before its answer.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Step.init
 */
export interface MeCleanStageResponse {
  readonly kind: "meCleanStage";
  readonly id: JobId;
  readonly stage: CleaningStage;
}

/**
 * The changes, at offsets of the file; or why the region is left as it is; or what went wrong
 * reading it.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Plan
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Plan.outcome
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.Plan.writes
 */
export interface MeCleanResponse {
  readonly kind: "meClean";
  readonly id: JobId;
  readonly outcome?: CleaningOutcome;
  readonly refusal?: CleaningRefusal;
  /** Why nothing can be taken from the file given. */
  readonly unfit?: Unfit;
  /** What the file given holds, where it reads. */
  readonly source?: OEMSettingsSource;
  /**
   * The version of the region's own firmware, four numbers; not told where a file was given.
   *
   * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.version
   */
  readonly version?: string | undefined;
  readonly problem?: string;
}

/** An ask the ME worker could not answer, whichever it was. @web-only see {@link MeOpenRequest} */
export interface MeFailedResponse {
  readonly kind: "meFailed";
  readonly id: JobId;
  readonly problem: string;
}

/**
 * The changes, at offsets of the file; or why nothing is changed; or what went wrong reading it.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.Plan
 */
export interface MeUnlockResponse {
  readonly kind: "meUnlock";
  readonly id: JobId;
  /** @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.Plan.outcome */
  readonly outcome?: Pick<UnlockOutcome, "opensRights" | "eom" | "isInitialized"> & {
    /** @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.Plan.writes */
    readonly writes: readonly CleaningWrite[];
  };
  readonly refusal?: UnlockRefusal;
  readonly problem?: string;
}

/** False as well when the region cannot be read, so that the button is there to say why. */
export interface MeIsCleanResponse {
  readonly kind: "meIsClean";
  readonly id: JobId;
  readonly isClean: boolean;
}

export type FirmwareWorkerResponse =
  | AgentUefiResponse
  | FirmwareHeldBytesResponse
  | FirmwareCodeDependenciesResponse
  | FirmwareCodeImageNodeResponse
  | FitEditResponse
  | FitReportResponse
  | FirmwareRootsResponse
  | FirmwareChildrenResponse
  | FirmwareInvalidatedResponse
  | FirmwareAddressesResponse
  | FirmwareDetailResponse
  | FirmwareLayoutResponse
  | FirmwareSpaceBytesResponse
  | FirmwareProtectedRangesResponse
  | FirmwareDvarSettingsResponse
  | FirmwareDmiStoresResponse
  | FirmwareLenovoReadersResponse
  | FirmwareNodeAtOffsetResponse
  | FirmwareContentSearchProgress
  | FirmwareReachResponse
  | FirmwareContentSearchResponse
  | FirmwareRepairResponse
  | FirmwareChecksumsResponse
  | FirmwareCodeScanResponse
  | FirmwareRebuildProgress
  | FirmwareRebuildResponse
  | FirmwareProgress
  | FirmwareFailed;

// MARK: - The undo journals' files

/** A run written to, or read from, a journal's file; a journal let go. */
export type JournalWorkerRequest =
  | {
      readonly kind: "write";
      readonly id: number;
      readonly name: string;
      readonly at: number;
      readonly bytes: Uint8Array;
    }
  | {
      readonly kind: "read";
      readonly id: number;
      readonly name: string;
      readonly at: number;
      readonly count: number;
    }
  | { readonly kind: "close"; readonly name: string }
  /** The file's handle let go; the file stays: a kept log or base. */
  | { readonly kind: "release"; readonly id: number; readonly name: string }
  | { readonly kind: "truncate"; readonly id: number; readonly name: string; readonly at: number }
  | { readonly kind: "size"; readonly id: number; readonly name: string }
  /** Every file in `folder` that `keep` does not name removed; with no `keep`, the folder. */
  | {
      readonly kind: "sweep";
      readonly id: number;
      readonly folder: string;
      readonly keep?: readonly string[] | undefined;
    };

export type JournalWorkerResponse =
  | { readonly kind: "done"; readonly id: number }
  | { readonly kind: "read"; readonly id: number; readonly bytes: Uint8Array }
  | { readonly kind: "size"; readonly id: number; readonly size: number | undefined }
  | { readonly kind: "failed"; readonly id: number; readonly message: string };
