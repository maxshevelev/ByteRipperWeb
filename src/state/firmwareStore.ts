import { currentCatalogue, L, LocalizedText } from "@/core/localization/localization";
import { type MaskedPattern, maskedToWire } from "@/core/search/maskedSearch";
import type { OperationSpan } from "@/core/session/sessionProtocol";
import type { SessionView } from "@/core/session/sessionView";
import { sourceOver } from "@/firmware/byteSource";
import type { FITReport } from "@/firmware/fit/fitTable";
import { ImageReader } from "@/firmware/imageReader";
import { DESCRIPTOR_LENGTH } from "@/firmware/me/cleaning/descriptorUnlocker";
import type { CleaningStage } from "@/firmware/me/cleaning/meRegionCleaner";
import type { EFSVolume, MFSVolume } from "@/firmware/me/models/fileSystemFacts";
import type { DellSetupCatalogue } from "@/firmware/uefi/dellSetupForms";
import { type DescriptorInfo, readDescriptorInfo } from "@/firmware/uefi/descriptorInfo";
import type { DMIStore } from "@/firmware/uefi/dmiStore";
import { IMAGE_LAYOUT, type UEFIRootLayout } from "@/firmware/uefi/rootLayout";
import type { RebuildCaution, RebuildTarget } from "@/firmware/uefi/uefiRebuild";
import { fileTableStore, loadFileTable } from "@/state/fileTableStore";
import { settled } from "@/state/meData";
import { type AskEnd, endAsks, failAsk, PaneAsks } from "@/state/paneAsks";
import { discardParkedStateFor } from "@/state/parkedToolState";
import { languageStore } from "@/state/settingsStore";
import { createStore } from "@/state/store";
import {
  applyTransaction,
  type ContentStamp,
  changedMeanwhile,
  contentIsStill,
  contentStamp,
} from "@/state/toolEdits";
import { type PaneId, paneState } from "@/state/workspaceStore";
import { ConfigRecordPaths } from "@/tools/configRecordPaths";
import { changeOfOperations, mergedWith, type ToolContentChange } from "@/tools/contentChange";
import type { DependencyOutline } from "@/tools/dependencyOutline";
import { EFSFileNames } from "@/tools/efsFileNames";
import { type CleaningStep, needsLayoutTable } from "@/tools/me/meaCleaning";
import { type MeData, type MeReading, readMe, textsFor } from "@/tools/meReads";
import { MFSFileNames } from "@/tools/mfsFileNames";
import type { ToolTransaction } from "@/tools/toolTransaction";
import type { ChecksumField } from "@/tools/uefi/uefiChecksumCheck";
import type { CodeImageModule } from "@/tools/uefi/uefiCodeOpening";
import { dvarSettingsFromWire } from "@/workers/dvarWire";
import type {
  AgentUefiRequest,
  AgentUefiResponse,
  FirmwareContentSearchResponse,
  FirmwareDetailResponse,
  FirmwareProtectedRangesResponse,
  FirmwareRebuildResponse,
  FirmwareWorkerRequest,
  FirmwareWorkerResponse,
  FitEditRequest,
  FitEditResponse,
  JobId,
  MeAnalyzeRequest,
  MeAnalyzeResponse,
  MeChecksumsRequest,
  MeChecksumsResponse,
  MeCleanRequest,
  MeCleanResponse,
  MeFileNamesRequest,
  MeFileNamesResponse,
  MeIsCleanRequest,
  MeIsCleanResponse,
  MeUnlockRequest,
  MeUnlockResponse,
  MeWorkerRequest,
  MeWorkerResponse,
  WireDiagnostic,
  WireNode,
} from "@/workers/protocol";

/**
 * The firmware tree for each pane, and the worker that builds it.
 *
 * The tree lives here rather than inside the tool that shows it, for the reason
 * the tool contract gives: a tool is bound to one pane, and parsing an image is
 * expensive enough that switching tools must not throw the answer away. The
 * shell never looks at a node — the panel does — but the *work* belongs to the
 * workspace.
 *
 * One worker per pane, as the minimap has: two images are two independent
 * questions, and sharing one worker would make the second parse cancel the
 * first.
 */

export type FirmwareStatus = "idle" | "parsing" | "ready" | "failed";

/** @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState */
export interface PaneFirmware {
  readonly status: FirmwareStatus;
  readonly size: number;
  readonly roots: readonly WireNode[];
  readonly diagnostics: readonly WireDiagnostic[];
  /**
   * Which nodes' checksums were found wrong, by `pathKey` of the node — what the
   * row's red flag and Fix Checksum key on. Never looked up by offset: a node of
   * a decompressed buffer and one of the file can share the number.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.checksumProblems
   */
  readonly checksumProblems: ReadonlyMap<string, readonly ChecksumField[]>;
  /**
   * The image nodes whose bytes are a module a stored code analysis was made from, by `pathKey`,
   * each with its module's digest (hex) — what the code badge keys on, looked up in the index the
   * tool holds. Gone with the tree an edit moves: a changed byte is another module.
   *
   * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.codeAnalysisNodes
   * @upstream-differs each node's digest rather than its manifest: the manifest is the index's, which
   * the page holds and the worker does not
   */
  readonly codeModules: ReadonlyMap<string, string>;
  /** `address = offset + addressDiff`, once something has asked for it. */
  readonly addressDiff: number | undefined;
  readonly fraction: number;
  readonly problem: string | undefined;
  /**
   * The paths currently being expanded, so a row can say it is working.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.isExpanding
   */
  readonly expanding: ReadonlySet<string>;
  /** What the detail panel shows about the node it was last asked about. */
  readonly detail: FirmwareDetailResponse | undefined;
  /**
   * The Boot Guard and vendor ranges, once the panel has asked for them.
   * Nothing means "not read yet", which is not the same as "none".
   */
  readonly protectedRanges: FirmwareProtectedRangesResponse | undefined;
  /**
   * What Dell's Setup forms say each DVAR variable is, once the worker has read them.
   * Nothing means not read yet, which an image with no forms is not: it reads as an
   * empty catalogue.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.dvarSettings
   */
  readonly dvarSettings: DellSetupCatalogue | undefined;
  /**
   * Where the image keeps the board's identity, once the worker has searched for it: the
   * stores the tree reads as a row of their own, in file order. Nothing means not searched
   * yet, which an image with none is not: it reads as an empty list.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.dmiStores
   */
  readonly dmiStores: readonly DMIStore[] | undefined;
  /**
   * Which drivers ask for which entries of Lenovo's DMI store, by key id, once searched.
   * Nothing until then, and for good on an image with no Lenovo store.
   *
   * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.lenovoDMIReaders
   */
  readonly lenovoDMIReaders: ReadonlyMap<string, readonly string[]> | undefined;
  /**
   * How many times the pane's content has been replaced outright — another file
   * opened into it, a revert. What a panel kept about the tree it read (the node in
   * focus, the rows open, where it was scrolled) described a file that is no longer
   * there, and it starts over when this moves.
   *
   * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.reset
   */
  readonly reloads: number;
}

export interface FirmwareState {
  readonly panes: Readonly<Record<PaneId, PaneFirmware | undefined>>;
}

const empty: PaneFirmware = {
  status: "idle",
  size: 0,
  roots: [],
  diagnostics: [],
  checksumProblems: new Map(),
  codeModules: new Map(),
  addressDiff: undefined,
  fraction: 0,
  problem: undefined,
  expanding: new Set(),
  detail: undefined,
  protectedRanges: undefined,
  dvarSettings: undefined,
  dmiStores: undefined,
  lenovoDMIReaders: undefined,
  reloads: 0,
};

export const firmwareStore = createStore<FirmwareState>({ panes: { a: undefined, b: undefined } });

export const pathKey = (path: readonly number[]): string => path.join(".");

function update(pane: PaneId, patch: Partial<PaneFirmware>): void {
  firmwareStore.update((state) => {
    const current = state.panes[pane] ?? empty;
    return { panes: { ...state.panes, [pane]: { ...current, ...patch } } };
  });
}

/** @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.uefiState */
export function firmwareFor(pane: PaneId): PaneFirmware | undefined {
  return firmwareStore.getSnapshot().panes[pane];
}

// MARK: - The workers

interface PaneWorker {
  readonly worker: Worker;
  job: number;
  /**
   * The job of the parse the pane's tree came from: what a question about the tree — a branch,
   * a node's detail, its addresses, a repair — is sent under and answered by. An ask of another
   * kind takes a job of its own and supersedes no question about the tree: an ME analysis
   * asked while a branch was being read used to make the branch's reply look stale, and the
   * row stayed on "Loading…" for good.
   */
  tree: number;
  /**
   * The job of this pane's most recent one-at-a-time ask, by the response kind
   * that answers it. What makes "superseded" mean *by another ask of the same
   * kind*, rather than by any ask at all.
   */
  readonly latest: Map<string, number>;
  /** The image the tree is being read from: what the ME worker is handed too. */
  content: Blob | undefined;
}

const workers: Partial<Record<PaneId, PaneWorker>> = {};

/**
 * A pane's ME worker (`me.worker.ts`): the region read, digested and its files named beside the
 * tree's worker, so a branch opened while an analysis runs is not kept waiting for it. Handed the
 * very blob the tree is read from, and nothing else — it builds no tree.
 *
 * @upstream Packages/MEReads/Sources/MEReads/MEReads.swift#MEReads.analyze
 * @upstream-differs a worker of its own where upstream runs a detached task
 */
interface PaneMeWorker {
  readonly worker: Worker;
  /** The job of each kind's latest ask, as the tree's worker keeps it (`latest`). */
  readonly latest: Map<string, number>;
  /** The blob it was last handed. */
  content: Blob | undefined;
}

const meWorkers: Partial<Record<PaneId, PaneMeWorker>> = {};

/** The ME asks' jobs: their own count, shared by every pane. */
let meJob = 0;

function ensureMeWorker(pane: PaneId): PaneMeWorker {
  const existing = meWorkers[pane];
  if (existing !== undefined) return existing;
  const worker = new Worker(new URL("../workers/me.worker.ts", import.meta.url), {
    type: "module",
  });
  const held: PaneMeWorker = { worker, latest: new Map(), content: undefined };
  worker.postMessage({ kind: "speakLanguage", catalogue: currentCatalogue() });
  worker.addEventListener("message", (event: MessageEvent<MeWorkerResponse>) =>
    meAnswered(pane, held, event.data)
  );
  meWorkers[pane] = held;
  return held;
}

/**
 * An ME ask, under a job of its own kind, with the pane's image first when the worker lacks it.
 * `hold` is given the job before it is sent.
 */
function askMeWorker(
  pane: PaneId,
  request:
    | Omit<MeAnalyzeRequest, "id">
    | Omit<MeChecksumsRequest, "id">
    | Omit<MeFileNamesRequest, "id">
    | Omit<MeCleanRequest, "id">
    | Omit<MeIsCleanRequest, "id">
    | Omit<MeUnlockRequest, "id">,
  hold: (job: number) => void
): void {
  const held = ensureMeWorker(pane);
  const content = workers[pane]?.content;
  if (content !== undefined && content !== held.content) {
    held.content = content;
    held.worker.postMessage({ kind: "meOpen", content });
  }
  meJob += 1;
  held.latest.set(request.kind, meJob);
  hold(meJob);
  held.worker.postMessage({ ...request, id: meJob as JobId } as MeWorkerRequest);
}

/** What the ME worker found, taken up when it answers the latest ask of its kind. */
function meAnswered(pane: PaneId, held: PaneMeWorker, response: MeWorkerResponse): void {
  if (meWorkers[pane] !== held) return;
  // Asked by the panel and by an agent at once: each is answered by its own job.
  if (response.kind === "meCleanStage") {
    cleaningStages.get(response.id)?.(response.stage);
    return;
  }
  if (
    response.kind === "meClean" ||
    response.kind === "meIsClean" ||
    response.kind === "meUnlock"
  ) {
    cleaningAsks.answer(pane, response.id, response);
    return;
  }
  if (response.kind === "meFailed") {
    failAsk(pane, response.id, response.problem, "me");
    return;
  }
  if (held.latest.get(response.kind) !== response.id) return;
  switch (response.kind) {
    case "meAnalyze":
      meAsks.answer(pane, response.id, response);
      return;
    case "meChecksums":
      checksumAsks.answer(pane, response.id, response);
      return;
    case "meFileNames": {
      // The three name tables are values with behaviour, and a structured
      // clone carries only their fields: what arrives has the right shape and
      // none of the methods the rows call. They are put back together here,
      // at the boundary, rather than by every panel that asks.
      meFileNamesAsks.answer(pane, response.id, {
        ...response,
        mfs: response.mfs === undefined ? undefined : MFSFileNames.received(response.mfs),
        efs: response.efs === undefined ? undefined : EFSFileNames.received(response.efs),
        config:
          response.config === undefined ? undefined : ConfigRecordPaths.received(response.config),
      });
      return;
    }
  }
}

/**
 * Hands the worker the words it names nodes with.
 *
 * A worker is a module graph of its own, so the catalogue the app installed is
 * not in it: without this every region, volume and section would be named in
 * English however the app is set. The names are written into the rows as the
 * parse builds them, so a language changed later is followed by reading the
 * tree again — which is why this is sent on the change as well as at the start.
 *
 * @web-only upstream parses on the main thread, where the catalogue already is
 */
function teachLanguage(held: PaneWorker): void {
  held.worker.postMessage({ kind: "speakLanguage", catalogue: currentCatalogue() });
}

languageStore.subscribe(() => {
  for (const held of Object.values(meWorkers)) {
    held?.worker.postMessage({ kind: "speakLanguage", catalogue: currentCatalogue() });
  }
  for (const [pane, held] of Object.entries(workers)) {
    if (held === undefined) continue;
    teachLanguage(held);
    // Only a pane that has a tree: one that has not been asked for an image has
    // nothing to say in the new language, and asking would parse it for nobody.
    if (firmwareFor(pane as PaneId) !== undefined) void parsePaneFirmware(pane as PaneId);
  }
});

function ensureWorker(pane: PaneId): PaneWorker {
  const existing = workers[pane];
  if (existing !== undefined) return existing;

  const worker = new Worker(new URL("../workers/firmware.worker.ts", import.meta.url), {
    type: "module",
  });
  const held: PaneWorker = { worker, job: 0, tree: 0, latest: new Map(), content: undefined };
  teachLanguage(held);
  worker.addEventListener("message", (event: MessageEvent<FirmwareWorkerResponse>) => {
    // What a closed worker still had to say: its numbers are not the next one's.
    if (workers[pane] !== held) return;
    const response = event.data;
    // A reply to a superseded job is an answer to an old question — and what
    // supersedes a one-at-a-time ask is *another ask of its own kind*, not any
    // ask at all. The pane's job counter is shared, so gating every reply on it
    // dropped the answer to a question nothing had replaced: an ME analysis
    // still running when the panel asked for the same image's file names had
    // its reply thrown away and its waiter left for ever, which is the "Reading
    // ME…" that never finished on a dump whose names are fetched.
    //
    // These are answered by their own number, whatever else was asked since.
    switch (response.kind) {
      case "agentUefi":
        agentAsks.answer(pane, response.id, response);
        return;
      case "firmwareCodeDependencies":
        dependencyAsks.answer(pane, response.id, response.dependencies);
        return;
      case "firmwareCodeImageNode":
        imageNodeAsks.answer(pane, response.id, response.node);
        return;
      case "firmwareSpaceBytes":
        spaceBytesAsks.answer(pane, response.id, response.bytes);
        return;
      case "firmwareRepair":
        repairAsks.answer(pane, response.id, response.writes);
        return;
      case "firmwareHeldBytes":
        heldBytesKnown[pane] = response.bytes;
        heldBytesAsks.answer(pane, response.id, response.bytes);
        return;
      case "firmwareFailed":
        // One ask that failed ends alone: the tree stands. The tree's own failure is below.
        if (failAsk(pane, response.id, response.problem)) return;
        break;
    }
    const latest = held.latest.get(response.kind);
    if (latest === undefined ? response.id !== held.tree : response.id !== latest) return;

    switch (response.kind) {
      case "firmwareProgress":
        update(pane, { fraction: response.fraction });
        return;
      case "firmwareRoots":
        treeEpochs.set(pane, (treeEpochs.get(pane) ?? 0) + 1);
        update(pane, {
          status: "ready",
          size: response.size,
          roots: response.roots,
          diagnostics: response.diagnostics,
          fraction: 1,
          problem: undefined,
        });
        return;
      case "firmwareInvalidated":
        treeEpochs.set(pane, (treeEpochs.get(pane) ?? 0) + 1);
        // Everything that was being read is being read against a tree that just
        // moved, so no row is working any more and no address or detail is
        // still about the node it was asked about. What was complained about
        // went with the subtrees it was found in, and is re-collected as those
        // are read again.
        update(pane, {
          status: "ready",
          size: response.size,
          roots: response.roots,
          diagnostics: [],
          checksumProblems: new Map(),
          codeModules: new Map(),
          addressDiff: undefined,
          expanding: new Set(),
          detail: undefined,
          fraction: 1,
          problem: undefined,
          // The forms may have been in the bytes the edit touched, and so may a store.
          dvarSettings: undefined,
          dmiStores: undefined,
          lenovoDMIReaders: undefined,
        });
        return;
      case "firmwareChildren": {
        const current = firmwareFor(pane) ?? empty;
        const expanding = new Set(current.expanding);
        expanding.delete(pathKey(response.node));
        update(pane, {
          roots: replaceChildren(
            current.roots,
            response.node,
            response.children,
            response.hiddenCopies
          ),
          diagnostics: [...current.diagnostics, ...response.diagnostics],
          expanding,
        });
        return;
      }
      case "firmwareNodeAtOffset": {
        const current = firmwareFor(pane) ?? empty;
        // The worker's tree is the truth, and it has just opened branches of
        // its own; taking it whole keeps the two from disagreeing.
        update(pane, {
          roots: response.roots,
          diagnostics: [...current.diagnostics, ...response.diagnostics],
        });
        offsetAsks.answer(pane, response.id, response.path);
        return;
      }
      case "fitEdit":
        fitEditAsks.answer(pane, response.id, response);
        return;
      case "fitReport":
        fitAsks.answer(pane, response.id, response.report);
        return;
      case "firmwareAddresses":
        update(pane, { addressDiff: response.addressDiff });
        return;
      case "firmwareDetail":
        update(pane, { detail: response });
        return;
      case "firmwareLayout":
        layoutAsks.answer(pane, response.id, {
          layout: response.layout,
          rebuild:
            response.rebuild === undefined
              ? undefined
              : {
                  space: response.rebuild.space,
                  ...(response.rebuild.range === undefined
                    ? {}
                    : {
                        range: { start: response.rebuild.range[0], end: response.rebuild.range[1] },
                      }),
                },
        });
        return;
      case "firmwareRebuildProgress":
        rebuildProgress.get(pane)?.(LocalizedText.from(response.phase), response.fraction);
        return;
      case "firmwareReach": {
        update(pane, { roots: response.roots });
        reachAsks.answer(pane, response.id, true);
        return;
      }
      case "firmwareContentSearchProgress":
        contentProgress.get(pane)?.(response.fraction);
        return;
      case "firmwareContentSearch": {
        // The worker's tree is the truth, and the search has opened every branch of it; taking it
        // whole lets the panel show any match's node.
        if (response.roots.length > 0) update(pane, { roots: response.roots });
        contentAsks.answer(pane, response.id, response);
        return;
      }
      case "firmwareRebuild":
        rebuildAsks.answer(pane, response.id, response);
        return;
      case "firmwareProtectedRanges":
        // The reading's own complaints join the panel's list: what the lists
        // say is as much a part of reading an image as what its headers say.
        update(pane, {
          protectedRanges: response,
          diagnostics: [...(firmwareFor(pane)?.diagnostics ?? []), ...response.diagnostics],
        });
        return;
      case "firmwareChecksums":
        update(pane, {
          checksumProblems: new Map([
            ...(firmwareFor(pane)?.checksumProblems ?? []),
            ...response.badChecksums,
          ]),
        });
        return;
      case "firmwareCodeScan": {
        if (response.found.length === 0 && !response.restart) return;
        const held = response.restart ? [] : [...(firmwareFor(pane)?.codeModules ?? [])];
        update(pane, { codeModules: new Map([...held, ...response.found]) });
        return;
      }
      case "firmwareFailed":
        // Whoever was waiting on this worker is told so rather than left
        // holding a promise that will never settle.
        dropAsks(pane, { kind: "failed", problem: response.problem });
        update(pane, { status: "failed", problem: response.problem });
        return;
    }
  });
  workers[pane] = held;
  return held;
}

function send(pane: PaneId, request: FirmwareWorkerRequest): void {
  ensureWorker(pane).worker.postMessage(request);
}

/**
 * A one-at-a-time ask — a part's reading, a rebuild plan, a
 * node's path, a FIT table or edit, an ME analysis or digests — supersedes the
 * pane's previous one, so it takes a job of its own: the reply to the one it
 * supersedes then carries a job that is no longer current and is dropped. An ask
 * answered by its number alone — a buffer's bytes, a repair, an agent's question
 * — takes one too (`nextJob`) and supersedes none. A node's children, the
 * addresses and a detail keep the tree's job: nobody waits on their replies, and
 * several run at once.
 */
/**
 * Ends every ask this pane made of the tree (`PaneAsks`).
 *
 * Called where the pane's job moves on without an answer: the image could not be read, or the tree
 * it was asked about has been replaced — a parse or an invalidation takes the job with it, so the
 * reply to a question asked of the old tree is dropped on arrival and the caller would wait for
 * ever. None of them can be answered now, and saying so is what lets the caller give up and say
 * why.
 */
function dropAsks(pane: PaneId, end: AskEnd): void {
  // The freshest job of every kind goes with them. Each of those asks was about
  // a tree that is being replaced, so its reply must be dropped on arrival —
  // which is the stale-session guard, and it only holds while nothing still
  // calls itself the freshest of its kind.
  workers[pane]?.latest.clear();
  meWorkers[pane]?.latest.clear();
  endAsks(pane, end);
}

/** A number of the pane's own for an ask, from the count its parses take theirs from. */
function nextJob(pane: PaneId): number {
  const held = ensureWorker(pane);
  held.job += 1;
  return held.job;
}

/**
 * A job of this ask's own, recorded under the response kind that will answer
 * it: `answeredBy` is that kind, which is the ask's own name except where the
 * worker answers under another (`fitRead` comes back as a `fitReport`).
 */
function nextAskJob(pane: PaneId, answeredBy: string): number {
  const job = nextJob(pane);
  ensureWorker(pane).latest.set(answeredBy, job);
  return job;
}

/**
 * Parses the pane's current content.
 *
 * The blob is the file itself while the document is clean, and a snapshot of
 * what the document holds once it is not — the tree has to be about the bytes
 * on screen, not the ones on disk.
 */
export function openFirmware(pane: PaneId, content: Blob, layout?: UEFIRootLayout): void {
  const held = ensureWorker(pane);
  held.job += 1;
  held.tree = held.job;
  held.content = content;
  // The job this bump supersedes may have been somebody's question; its reply
  // is dropped on arrival, so the asker is told now rather than left waiting.
  dropAsks(pane, { kind: "replaced" });
  update(pane, {
    status: "parsing",
    fraction: 0,
    roots: [],
    diagnostics: [],
    checksumProblems: new Map(),
    codeModules: new Map(),
    addressDiff: undefined,
    expanding: new Set(),
    detail: undefined,
    problem: undefined,
    dvarSettings: undefined,
    dmiStores: undefined,
    lenovoDMIReaders: undefined,
  });
  held.worker.postMessage({ kind: "openFirmware", id: held.tree, content, layout });
}

/**
 * The pane's content as it stands, as the blob the worker reads.
 *
 * A clean document is its file, byte for byte, so the file is handed over as it
 * is — structured clone shares a blob's bytes rather than copying them. A dirty
 * one needs its own bytes, which means materialising them. Every read of an
 * image goes through this, so a tree built now and a container read again after
 * an edit are about the same content.
 */
async function currentContent(pane: PaneId): Promise<Blob | undefined> {
  const slot = paneState(pane);
  if (slot === undefined) return undefined;
  if (!slot.document.isDirty && slot.file.source instanceof Blob) return slot.file.source;
  try {
    return new Blob([await slot.document.read(0, slot.document.size)]);
  } catch (error) {
    // The file was closed, or another opened, under the read: these bytes are nobody's now.
    if (paneState(pane)?.document !== slot.document) return undefined;
    throw error;
  }
}

/**
 * Opens the pane's document through whichever blob is current.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.tree
 */
export async function parsePaneFirmware(pane: PaneId): Promise<void> {
  const closed = closings.get(pane);
  let document: SessionView | undefined;
  let content: Blob | undefined;
  do {
    document = paneState(pane)?.document;
    content = await currentContent(pane);
    // Closed while the bytes were read: nobody wants the tree, and one opened since reads its own.
    if (closings.get(pane) !== closed) return;
    // Another file was opened meanwhile: it is the one to read.
  } while (paneState(pane)?.document !== document);
  if (content === undefined) return;
  // A part is read as what the parent's tree knew it to be: a decompressed
  // body read as an image is a scan that finds nothing.
  openFirmware(pane, content, paneState(pane)?.origin?.layout);
}

/**
 * The tree a tool reads on opening: the one the pane already holds, or the pane's content
 * parsed when it holds none.
 *
 * A tool asks every time its panel is built, and switching from one tool to another on the
 * same file is no reason to read the image again — the tree is about the file, not the
 * panel, and outlives it. It is kept current by the edits delivered to it and read again
 * when the content is replaced, so a tree held here is the tree of the bytes on screen; one
 * that is still being read, or failed, is answered as it stands, since the same bytes read
 * again would come to the same end. What lets it go is a tool session ending with no tool
 * left on the pane (`closeFirmware`).
 *
 * Upstream's answer is synchronous; this one waits for the content before the parse can
 * begin, so a second ask in that wait — two panels on one file, an effect run twice — is
 * handed the parse already on its way rather than starting another.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.tree
 */
export function ensurePaneFirmware(pane: PaneId): Promise<void> {
  const held = firmwareFor(pane);
  if (held !== undefined && held.status !== "idle" && workers[pane] !== undefined) {
    return Promise.resolve();
  }
  const underWay = treesOnTheirWay[pane];
  if (underWay !== undefined) return underWay;
  const started: Promise<void> = parsePaneFirmware(pane).finally(() => {
    const now = treesOnTheirWay[pane];
    if (now === started) delete treesOnTheirWay[pane];
    // Closed and opened again meanwhile: the tree on its way is the other one.
    else return now;
  });
  treesOnTheirWay[pane] = started;
  return started;
}

/**
 * The pane's tree, parsed and ready to be asked — read first when nothing has read it. False when
 * the image does not parse, or the pane has no content.
 *
 * What a part decoded from a compressed section of this pane needs before its bytes can be read:
 * a workspace brought back at launch opens its parts before any panel has asked for the tree.
 *
 * @upstream Packages/UEFIContentSource/Sources/UEFIContentSource/UEFIPartCodec.swift#UEFIPartCodec.decode
 * @upstream-differs the tree is the worker's, which the page waits on; upstream reads it at once
 */
export async function firmwareReady(pane: PaneId): Promise<boolean> {
  await ensurePaneFirmware(pane);
  const settled = (): boolean | undefined => {
    const status = firmwareFor(pane)?.status;
    if (status === "ready") return true;
    if (status === "parsing") return undefined;
    return false;
  };
  const now = settled();
  if (now !== undefined) return now;
  return new Promise((resolve) => {
    const stop = firmwareStore.subscribe(() => {
      const answer = settled();
      if (answer === undefined) return;
      stop();
      resolve(answer);
    });
  });
}

/** The parse `ensurePaneFirmware` started for a pane, while it waits for the content. */
const treesOnTheirWay: Partial<Record<PaneId, Promise<void>>> = {};

/** Asks for one node's children, unless they are already on their way. */
export function expandFirmwareNode(pane: PaneId, path: readonly number[]): void {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return;
  const key = pathKey(path);
  if (current.expanding.has(key)) return;
  const expanding = new Set(current.expanding);
  expanding.add(key);
  update(pane, { expanding });
  send(pane, { kind: "firmwareChildren", id: workers[pane]?.tree ?? 0, node: path });
}

/**
 * Reads a branch and says when it is read: the search goes on from there. Resolves at
 * once for a branch that is read, one that is gone or an image that is not ready.
 *
 * @web-only the search waits for a branch the worker reads, where upstream passes a completion
 */
export function expandFirmwareNodeAndWait(pane: PaneId, path: readonly number[]): Promise<void> {
  const unread = (): boolean => {
    const current = firmwareFor(pane);
    if (current === undefined || current.status !== "ready") return false;
    const node = firmwareNodeAt(current.roots, path);
    return node?.isExpandable === true;
  };
  if (!unread()) return Promise.resolve();
  const key = pathKey(path);
  return new Promise((resolve) => {
    const stop = firmwareStore.subscribe(() => {
      // Still being read: wait. Read, or dropped by an edit that moved the tree
      // under it — the branch is closed again then, and nobody is reading it —
      // and the wait is over: a caller left waiting on work an edit threw away
      // would wait for the life of the session.
      // @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.invalidate
      if (unread() && firmwareFor(pane)?.expanding.has(key) === true) return;
      stop();
      resolve();
    });
    expandFirmwareNode(pane, path);
  });
}

/**
 * Where the image is mapped, worked out only when something asks.
 *
 * Finding the anchor means walking to the last Volume Top File, and every panel
 * that wants an address would otherwise wait for that on open.
 */
export function resolveFirmwareAddresses(pane: PaneId): void {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready" || current.addressDiff !== undefined) {
    return;
  }
  send(pane, { kind: "firmwareAddresses", id: workers[pane]?.tree ?? 0 });
}

/**
 * What a pane's reach is waiting for: everyone who asked since the last answer, and every path they
 * asked for. A request asks for them all, and its answer lets them all go together — one that
 * superseded another is answered for both, and no branch an earlier asker wanted stays shut.
 */
const reachAsks = new PaneAsks<true>("reach");
const reachPaths = new Map<PaneId, Map<string, readonly number[]>>();

/**
 * Opens the branches down to each of `paths` in the worker's tree and takes the tree back, so
 * the panel can show nodes nobody had opened: what an annotation's place needs.
 */
export function reachFirmwarePaths(
  pane: PaneId,
  paths: readonly (readonly number[])[]
): Promise<void> {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return Promise.resolve();
  return new Promise((resolve) => {
    const id = nextAskJob(pane, "firmwareReach");
    // This ask goes on for those before it: its answer, or its end, is theirs.
    const before = reachAsks.take(pane);
    const wanted = reachPaths.get(pane) ?? new Map<string, readonly number[]>();
    for (const path of paths) wanted.set(pathKey(path), path);
    reachPaths.set(pane, wanted);
    reachAsks.hold(pane, id, () => {
      reachPaths.delete(pane);
      for (const told of before) told(true);
      resolve();
    });
    send(pane, { kind: "firmwareReach", id, paths: [...wanted.values()] });
  });
}

const contentAsks = new PaneAsks<FirmwareContentSearchResponse>("contentSearch");
const contentProgress = new Map<PaneId, (fraction: number) => void>();

/**
 * The UEFI panel's Contents search, run where the tree is: each attempt in turn until one finds
 * something, with how far it has got, and a stop. A second search supersedes the first, which is
 * then told nothing was found.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.findAllContents
 */
export function searchFirmwareContents(
  pane: PaneId,
  attempts: readonly MaskedPattern[],
  start: readonly number[],
  onProgress: (fraction: number) => void
): {
  readonly answer: Promise<FirmwareContentSearchResponse | undefined>;
  readonly stop: () => void;
} {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") {
    return { answer: Promise.resolve(undefined), stop: () => undefined };
  }
  const id = nextAskJob(pane, "firmwareContentSearch");
  ensureWorker(pane).latest.set("firmwareContentSearchProgress", id);
  const answer = new Promise<FirmwareContentSearchResponse | undefined>((resolve) => {
    contentAsks.holdAlone(pane, id, (response) => {
      contentProgress.delete(pane);
      // It outlives a turn of the worker's loop: one nobody waits for is told to stop.
      if (response === undefined) workers[pane]?.worker.postMessage({ kind: "cancel", id });
      resolve(response);
    });
    contentProgress.set(pane, onProgress);
    send(pane, {
      kind: "firmwareContentSearch",
      id,
      attempts: attempts.map(maskedToWire),
      start,
    });
  });
  return {
    answer,
    stop: () => {
      contentAsks.endOne(pane, id, { kind: "superseded" });
    },
  };
}

/** Stops the pane's Contents search, if one runs; its waiter is told nothing was found. */
export function stopFirmwareContentSearch(pane: PaneId): void {
  contentAsks.end(pane, { kind: "superseded" });
}

const offsetAsks = new PaneAsks<readonly number[] | undefined>("nodeAtOffset");

/**
 * The path of the innermost node covering `offset`, once every branch on the
 * way to it is open — or nothing when no node covers it.
 */
export function findFirmwareNodeAt(
  pane: PaneId,
  offset: number
): Promise<readonly number[] | undefined> {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return Promise.resolve(undefined);
  return new Promise((resolve) => {
    // A second ask supersedes the first, which is then told nothing was found.
    const id = nextAskJob(pane, "firmwareNodeAtOffset");
    offsetAsks.holdAlone(pane, id, resolve);
    send(pane, { kind: "firmwareNodeAtOffset", id, offset });
  });
}

/** Asks for everything the detail panel shows about one node. */
/**
 * Reads the protected ranges, once. The worker hashes megabytes for them, so a
 * panel asks when it is opened and not before, and the answer is kept until an
 * edit makes it stale.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.show
 */
export function askFirmwareProtectedRanges(pane: PaneId): void {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return;
  if (current.protectedRanges !== undefined) return;
  void askHelper(pane, "firmwareProtectedRanges");
}

/**
 * A worker of the pane's own for the readings that take seconds — the protected
 * ranges hash megabytes, the Setup forms decode every compressed volume. The
 * worker that holds the tree is single-threaded, so a reading in it holds up every
 * branch the reader opens while it runs; here it reads the image afresh, beside it,
 * and hands the answer back.
 *
 * @web-only upstream's lazy tree reads both on a background actor
 */
interface Helper {
  readonly worker: Worker;
  /** The tree's job this helper was opened for. */
  readonly job: number;
}

const helpers: Partial<Record<PaneId, Helper>> = {};

/** The asks the helper has been sent for the tree it was opened for. */
const helperAsked = new Set<string>();

async function askHelper(
  pane: PaneId,
  kind:
    | "firmwareProtectedRanges"
    | "firmwareDvarSettings"
    | "firmwareDmiStores"
    | "firmwareLenovoReaders"
): Promise<void> {
  const held = workers[pane];
  if (held === undefined) return;
  const key = `${pane}:${held.tree}:${kind}`;
  if (helperAsked.has(key)) return;
  helperAsked.add(key);
  const content = await currentContent(pane);
  // The pane may have moved on while the bytes were being gathered.
  if (content === undefined || workers[pane] !== held) return;

  let helper = helpers[pane];
  if (helper === undefined || helper.job !== held.tree) {
    helper?.worker.terminate();
    const worker = new Worker(new URL("../workers/firmware.worker.ts", import.meta.url), {
      type: "module",
    });
    helper = { worker, job: held.tree };
    helpers[pane] = helper;
    teachLanguage({ worker, job: 0, tree: 0, latest: new Map(), content: undefined });
    worker.addEventListener("message", (event: MessageEvent<FirmwareWorkerResponse>) =>
      helperAnswered(pane, helper as Helper, event.data)
    );
    worker.postMessage({
      kind: "openFirmware",
      id: held.tree,
      content,
      layout: paneState(pane)?.origin?.layout,
    });
  }
  helper.worker.postMessage({ kind, id: held.tree });
}

/** What the helper found, taken up if the tree it read is still the pane's. */
function helperAnswered(pane: PaneId, helper: Helper, response: FirmwareWorkerResponse): void {
  const held = workers[pane];
  if (held === undefined || held.tree !== helper.job || response.id !== helper.job) return;
  if (response.kind === "firmwareProtectedRanges") {
    const { raw, ...shown } = response;
    update(pane, {
      protectedRanges: shown,
      diagnostics: [...(firmwareFor(pane)?.diagnostics ?? []), ...response.diagnostics],
    });
    held.worker.postMessage({ kind: "firmwareInstall", id: held.tree, protectedRanges: raw });
  } else if (response.kind === "firmwareDmiStores") {
    const stores = response.stores.map((store) => ({
      kind: store.kind as DMIStore["kind"],
      range: { start: store.range[0], end: store.range[1] },
    }));
    update(pane, { dmiStores: stores });
    // Lenovo's store names its entries by key; which drivers read each is a search of every
    // driver, decompressed — behind the store, which is worth reading before that is done.
    if (stores.some((store) => store.kind === "lenovoDMIStore")) {
      void askHelper(pane, "firmwareLenovoReaders");
    }
  } else if (response.kind === "firmwareLenovoReaders") {
    if (!response.found) return;
    update(pane, { lenovoDMIReaders: new Map(response.readers) });
    held.worker.postMessage({
      kind: "firmwareInstall",
      id: held.tree,
      lenovoDMIReaders: response.readers,
    });
  } else if (response.kind === "firmwareDvarSettings") {
    update(pane, { dvarSettings: dvarSettingsFromWire(response.settings) });
    held.worker.postMessage({
      kind: "firmwareInstall",
      id: held.tree,
      dvarSettings: response.settings,
    });
  }
}

/**
 * Reads what Dell's Setup forms say each DVAR variable is, once. The worker decodes
 * the compressed volumes for it, so a panel asks when a DVAR store has turned up and
 * not before; the names arrive a few seconds later and the rows take them up.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.resolveDvarSettings
 */
export function askFirmwareDvarSettings(pane: PaneId): void {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return;
  if (current.dvarSettings !== undefined) return;
  void askHelper(pane, "firmwareDvarSettings");
}

/**
 * Finds the stores of the board's identity once (`DMIStore`), off the main thread: the
 * panel's button appears when they land. It opens every container in the file and no
 * compressed section.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.resolveDMIStores
 */
export function askFirmwareDmiStores(pane: PaneId): void {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return;
  if (current.dmiStores !== undefined) return;
  void askHelper(pane, "firmwareDmiStores");
}

/**
 * The bytes of one buffer, or a range of one — what a compressed section
 * decompresses to, and what a node inside it holds.
 *
 * Nothing where the section does not decompress: a stream the decoder cannot
 * read, or one that failed. The caller is what knows how to say so.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.decompressedBytes
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.withDecompressedBytes
 */
export async function readSpaceBytes(
  pane: PaneId,
  space: readonly number[],
  range?: readonly [number, number] | undefined
): Promise<Uint8Array | undefined> {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return undefined;
  // A number of its own: an ask is answered by it, never superseded by another.
  const id = nextJob(pane);
  return new Promise<Uint8Array | undefined>((resolve) => {
    spaceBytesAsks.hold(pane, id, resolve);
    send(pane, { kind: "firmwareSpaceBytes", id, space, range });
  });
}

/**
 * What a part of this pane's image would be read as, opened on its own: a
 * node's own layout, its body's alone, or a range of the file's.
 *
 * An image nothing has parsed — or a pane that is not firmware at all — answers
 * with the image layout, which is the honest "whatever the bytes announce".
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/RootLayout.swift#UEFIRootLayout.of
 * @upstream Packages/UEFIImage/Sources/UEFIImage/RootLayout.swift#UEFIRootLayout.forFileRange
 */
export async function askFirmwareLayout(
  pane: PaneId,
  target:
    | { readonly node: readonly number[]; readonly body?: boolean }
    | { readonly range: readonly [number, number] }
): Promise<UEFIRootLayout> {
  return (await askFirmwarePart(pane, target)).layout;
}

/**
 * What the parent's tree knows about a part of it, both halves at once: what
 * the bytes are read as on their own, and where they go back to through the
 * rebuild planner.
 *
 * One question because it is one question of the tree, asked at the one moment
 * a part is opened — upstream reads both off the image on the spot, having the
 * image at hand.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/RootLayout.swift#UEFIRootLayout.of
 * @upstream Packages/UEFIImage/Sources/UEFIImage/RootLayout.swift#UEFIRootLayout.forFileRange
 * @upstream Packages/UEFIImage/Sources/UEFIImage/UEFIRebuild.swift#UEFIRebuild.target
 */
export async function askFirmwarePart(
  pane: PaneId,
  target:
    | { readonly node: readonly number[]; readonly body?: boolean }
    | { readonly range: readonly [number, number] }
): Promise<PartReading> {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") {
    return { layout: IMAGE_LAYOUT, rebuild: undefined };
  }
  return new Promise<PartReading>((resolve) => {
    // A second ask supersedes the first, which is then told the image as-is.
    const id = nextAskJob(pane, "firmwareLayout");
    layoutAsks.holdAlone(pane, id, (reading) =>
      resolve(reading ?? { layout: IMAGE_LAYOUT, rebuild: undefined })
    );
    send(pane, { kind: "firmwareLayout", id, ...target });
  });
}

/** What the tree says a part of the image is, and what putting it back means. */
export interface PartReading {
  readonly layout: UEFIRootLayout;
  readonly rebuild: RebuildTarget | undefined;
}

/**
 * What putting `bytes` back at `target` would take, worked out in the pane's
 * own worker — the image parsed twice and every compressed section on the way
 * compressed again, which is seconds of work and none of it the main thread's.
 *
 * Nothing is written: the plan comes back, and the caller decides.
 *
 * @upstream ByteRipperApp/Window/SurfaceHost+UpdateInParent.swift#SurfaceHost.performUpdateInParent
 */
export async function askFirmwareRebuild(
  pane: PaneId,
  bytes: Uint8Array,
  target: RebuildTarget,
  onProgress?: (phase: LocalizedText, fraction: number) => void,
  accepting: readonly RebuildCaution[] = []
): Promise<FirmwareRebuildResponse | undefined> {
  const content = await currentContent(pane);
  if (content === undefined) return undefined;
  return new Promise<FirmwareRebuildResponse | undefined>((resolve) => {
    // A second ask supersedes the first, which is then told nothing was planned.
    const id = nextAskJob(pane, "firmwareRebuild");
    rebuildAsks.holdAlone(pane, id, (response) => {
      rebuildProgress.delete(pane);
      resolve(response);
    });
    if (onProgress !== undefined) rebuildProgress.set(pane, onProgress);
    send(pane, {
      kind: "firmwareRebuild",
      id,
      content,
      bytes,
      target: {
        space: target.space,
        ...(target.range === undefined
          ? {}
          : { range: [target.range.start, target.range.end] as const }),
      },
      accepting,
    });
  });
}

export function askFirmwareDetail(pane: PaneId, path: readonly number[]): void {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return;
  send(pane, { kind: "firmwareDetail", id: workers[pane]?.tree ?? 0, node: path });
}

/**
 * Reads the checksums of every node that has appeared since the last time; what
 * is wrong joins `checksumProblems`. Asked by the panel whenever the tree grows.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.verifyNewChecksums
 */
export function verifyFirmwareChecksums(pane: PaneId): void {
  if (firmwareFor(pane)?.status !== "ready") return;
  send(pane, { kind: "firmwareChecksums", id: workers[pane]?.tree ?? 0 });
}

/** The modules the pane's last scan was asked to look for, so the next knows to start over. */
const codeScanModules = new Map<PaneId, string>();

/**
 * Which tree the pane's worker holds, as the page counts it: moved on by every parse and every
 * edit, not by a branch read. What an analysis names is reached again for each.
 */
const treeEpochs = new Map<PaneId, number>();

/** The tree and the paths the pane's last reach of code sources was for. */
const codeSourcesReached = new Map<PaneId, string>();

/**
 * Opens the branches down to the nodes the stored analyses name (`UEFICodeScan.sourceNodeIDs`), so
 * a module inside a compressed volume is in the tree, and scanned, without the reader opening its
 * containers. Again for every tree — another file opened in the pane, an edit that read the image
 * again and shut its branches — and for other paths; not again for the branches it has just read.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.refreshCodeAnalysis
 * @upstream-differs remembered per tree and paths, where upstream walks them on each refresh and
 * skips the nodes already there: here a reach that lands is a tree changed, which asks again
 */
export function reachCodeSources(pane: PaneId, sources: readonly (readonly number[])[]): void {
  if (sources.length === 0 || firmwareFor(pane)?.status !== "ready") return;
  const key = `${treeEpochs.get(pane) ?? 0}|${sources.map((one) => one.join(".")).join(",")}`;
  if (codeSourcesReached.get(pane) === key) return;
  codeSourcesReached.set(pane, key);
  void reachFirmwarePaths(pane, sources);
}

/**
 * Hashes the image's code-analysis candidates that have appeared since the last scan against
 * `modules` — each a digest's hex and its module's size; what matches joins `codeModules`. Other
 * modules than last time start the scan over. With none, nothing is asked and nothing is hashed:
 * whatever was found goes.
 *
 * Asked by the UEFI panel when the tree grows, after an edit, and when the analyses change.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.refreshCodeAnalysis
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.clearCodeAnalysis
 */
export function scanFirmwareCode(
  pane: PaneId,
  modules: readonly (readonly [digest: string, size: number])[]
): void {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return;
  const named = modules.map(([digest, size]) => `${digest}:${size}`).join(",");
  const restart = codeScanModules.get(pane) !== named;
  codeScanModules.set(pane, named);
  if (modules.length === 0) {
    if (current.codeModules.size > 0) update(pane, { codeModules: new Map() });
    return;
  }
  send(pane, {
    kind: "firmwareCodeScan",
    id: workers[pane]?.tree ?? 0,
    modules,
    restart,
  });
}

/** What putting a node's checksums back came to. */
export type ChecksumFix =
  | { readonly kind: "written" }
  /** The panel closed first: nothing was written. */
  | { readonly kind: "closed" }
  | { readonly kind: "problem"; readonly text: string };

/**
 * Puts one node's checksums back, as one undoable edit.
 *
 * The worker computes what to write because it has the image; the document
 * performs the writes because that is the only way an edit this application
 * makes can be taken back with the same key the user's own typing is. Then the
 * image is parsed again: the tree describes bytes, and these bytes changed.
 *
 * A panel closed meanwhile is told apart from the sums written: nothing was, and there is nobody
 * to tell.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.fixChecksum
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.onFixChecksum
 */
export async function fixFirmwareChecksum(
  pane: PaneId,
  path: readonly number[]
): Promise<ChecksumFix> {
  const slot = paneState(pane);
  const problem = (text: string): ChecksumFix => ({ kind: "problem", text });
  const nothing = () => problem(L("There was nothing to put back."));
  if (slot === undefined) return nothing();
  if (slot.readOnly === true) return problem(L("This file is open read-only."));

  // The worker sums the bytes it was last handed, and a change still waiting
  // out its delay has not been handed over: a checksum worked out now would be
  // of the body as it was. Upstream reads the pane's bytes where they are; here
  // the change goes through first, as it does before a change to the FIT.
  await settleFirmwareChanges(pane);
  const over = contentStamp(pane);
  if (over?.document !== slot.document) return nothing();

  // The panel may have closed while the change went through, and the tree with it.
  if (workers[pane] === undefined) return { kind: "closed" };
  if (isBehind(pane)) return problem(changedMeanwhile());

  const id = nextJob(pane);
  const answer = await new Promise<RepairWrites | AskEnd>((resolve) => {
    repairAsks.hold(pane, id, (writes, end) => resolve(writes ?? end ?? []));
    send(pane, { kind: "firmwareRepair", id, node: path });
  });
  if ("kind" in answer) {
    if (answer.kind === "closed") return { kind: "closed" };
    return problem(answer.kind === "failed" ? answer.problem : changedMeanwhile());
  }
  const writes = answer;
  if (writes.length === 0) return nothing();
  // An edit made while the sum was worked out leaves it a sum of other bytes.
  if (!contentIsStill(pane, over)) return nothing();

  const refused = await applyTransaction(pane, { name: L("Fix Checksum"), writes }, over);
  if (refused !== undefined) return problem(refused);
  await parsePaneFirmware(pane);
  return { kind: "written" };
}

/**
 * Reads the pane's FIT table, against the tree this worker already holds.
 *
 * One worker per pane serves both tools, because both want the same two things:
 * a synchronous reader over the bytes, and the tree — a FIT row is named by
 * whatever node covers the address it points at.
 *
 * Nothing when the image has not been parsed yet: the caller asks for the parse
 * first, and a report read against no tree would name nothing.
 *
 * Every table read is kept by the pane (`heldPaneFit`), against the content it
 * was read from: the generation is taken when the read is asked for, so a read
 * an edit overtook keeps nothing — and a read that lands after its panel has
 * gone keeps a table that is still true of those bytes.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.keepTable
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.lastReport
 * @upstream Modules/FITTool/Sources/FITTool/FITTableProviding.swift#FITTableProviding.setCachedFITTable
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.setCachedFITTable
 * @upstream-differs kept by the store as the read lands, where upstream's session hands each reading to the pane — so the guard is the content's generation, not the session's
 */
export function readPaneFit(pane: PaneId): Promise<FITReport | undefined> {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return Promise.resolve(undefined);
  const generation = contentGenerationOf(pane);
  const over = contentStamp(pane);
  // A change still waiting out its delay, or on its way, has bumped the generation
  // and has not reached the worker: what it answers now is of the bytes before it, and is
  // not kept as a reading of these.
  const behind = isBehind(pane);
  return new Promise((resolve) => {
    // A second ask supersedes the first, which is then told no table was read.
    const id = nextAskJob(pane, "fitReport");
    fitAsks.holdAlone(pane, id, (report) => {
      if (report !== undefined && over !== undefined) {
        fitReportFile.set(report, { document: over.document });
      }
      if (report !== undefined && !behind && over !== undefined) fitReportContent.set(report, over);
      if (report !== undefined && !behind && generation === contentGenerationOf(pane)) {
        fitTableCache.set(pane, { report, generation });
      }
      resolve(report);
    });
    send(pane, { kind: "fitRead", id });
  });
}

/**
 * The last table a FIT panel read, with the content it was read from — kept by
 * the pane, so a panel built again finds it instead of reading it again.
 *
 * Dropped by its key, as the ME analysis is: an edit bumps the document's
 * content generation, which is upstream's "any edit drops it". A new file in the
 * pane is dropped outright (`forgetFitTable`), since a replaced document counts
 * from zero again.
 *
 * @upstream Modules/FITTool/Sources/FITTool/FITTableProviding.swift#CachedFITTable
 * @upstream Modules/FITTool/Sources/FITTool/FITTableProviding.swift#CachedFITTable.report
 * @upstream Modules/FITTool/Sources/FITTool/FITTableProviding.swift#CachedFITTable.init
 * @upstream-differs no `ranges`: the protected ranges are the pane's already (`protectedRanges`), read once and kept until an edit; and the generation the table was read from, where upstream drops it in `invalidate`
 */
interface CachedFitTable {
  readonly report: FITReport;
  readonly generation: number;
}

/** The last FIT table of each pane. */
const fitTableCache = new Map<PaneId, CachedFitTable>();

/** The content each table was read of; none for one read of bytes an edit had already left. */
const fitReportContent = new WeakMap<FITReport, ContentStamp>();

/** The file each table was read of, whichever of its bytes. */
const fitReportFile = new WeakMap<FITReport, ContentStamp>();

/** The file `report`'s rows are of: what a change to one of them is asked of (`editPaneFit`). */
export const paneFitFile = (report: FITReport): ContentStamp | undefined =>
  fitReportFile.get(report);

/**
 * Writes the checksum `report` found wrong — `fix`, worked out from it — as one step to undo, only
 * over the content that report was read of. Answers why nothing was written, or nothing.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.fixChecksum
 * @upstream-differs the reading comes from a worker, so another file or an edit can be in the pane
 *   by the time the row is asked to be put right; upstream reads the table where it stands
 */
export async function fixPaneFitChecksum(
  pane: PaneId,
  report: FITReport,
  fix: ToolTransaction
): Promise<string | undefined> {
  const over = fitReportContent.get(report);
  if (over === undefined) return changedMeanwhile();
  return applyTransaction(pane, fix, over);
}

/**
 * The table the pane holds of its bytes as they are, or nothing — asked when a
 * FIT panel opens, so a switch back onto the table costs no reading at all.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.cachedFITTable
 * @upstream Modules/FITTool/Sources/FITTool/FITTableProviding.swift#FITTableProviding
 * @upstream Modules/FITTool/Sources/FITTool/FITTableProviding.swift#FITTableProviding.cachedFITTable
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.cachedFITTable
 */
export function heldPaneFit(pane: PaneId): FITReport | undefined {
  const cached = fitTableCache.get(pane);
  return cached?.generation === contentGenerationOf(pane) ? cached.report : undefined;
}

/**
 * Lets go of the pane's FIT table: the file was replaced, or the tree closed.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.reset
 */
function forgetFitTable(pane: PaneId): void {
  fitTableCache.delete(pane);
}

/**
 * Changes the pane's FIT table, as one undoable step.
 *
 * The worker plans it because it has the image; the document performs the
 * writes because that is the only way an edit this application makes can be
 * taken back with the same key the user's own typing is. What comes back is
 * the sentence to say — which is the reason it could not be made, or what it
 * came to, and what kind of change it was, for the title of the sheet that says
 * so.
 *
 * `cancelled` is asked once the plan is in hand and before anything is written:
 * a plan that was abandoned is dropped, and nothing about it is said.
 *
 * `asked` is the document the change was chosen for: a row's number means nothing in another file,
 * and one can be opened while a microcode is downloaded or an edit goes through to the worker. An edit to the same file
 * does not stop it: the plan is made over the file as it is.
 */
export async function editPaneFit(
  pane: PaneId,
  edit: FitEditRequest["edit"],
  cancelled: () => boolean = () => false,
  asked?: ContentStamp
): Promise<FitEditResult> {
  if (asked !== undefined && !contentIsStill(pane, asked)) {
    return { problem: changedMeanwhile(), summary: undefined, kind: undefined };
  }
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") {
    return { problem: L("That image has not been read yet."), summary: undefined, kind: undefined };
  }
  const planned = await planPaneFit(pane, edit, false, asked);
  if (planned === undefined || cancelled()) {
    return { problem: undefined, summary: undefined, kind: undefined };
  }
  if (planned.problem !== undefined) {
    return { problem: planned.problem, summary: undefined, kind: undefined };
  }

  const transaction = { name: planned.name ?? L("Edit FIT Table"), writes: planned.writes };
  const problem = await applyTransaction(pane, transaction, planned.over);
  return problem === undefined
    ? { problem: undefined, summary: planned.summary, kind: planned.outcomeKind }
    : { problem, summary: undefined, kind: undefined };
}

/**
 * The worker's plan of a change to the pane's FIT table, with nothing written: what the edit would
 * write, or why it cannot be made. `undefined` when a newer plan superseded it, or the panel closed.
 *
 * What an agent's edit is made of: the module only works the change out, and the agent service
 * applies it through its one door.
 *
 * @upstream Modules/FITTool/Sources/FITTool/FITAgentMicrocode.swift#FITAgentMicrocode.add
 * @web-only upstream's module computes the change itself, on the actor that holds the tree
 */
export async function planPaneFit(
  pane: PaneId,
  edit: FitEditRequest["edit"],
  english = false,
  asked?: ContentStamp
): Promise<(FitEditResponse & { readonly over: ContentStamp }) | undefined> {
  // The worker plans against the bytes it was last handed, and a change still
  // waiting out its delay has not been handed over: a plan made now would be of
  // the file as it was — its writes cut to what differs from bytes that are no
  // longer there, its checksums of a table that has moved on. Upstream reads the
  // pane's bytes where they are; here the change goes through first.
  //
  // @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.prepareAdd
  // @upstream-differs the tree's reader is a worker's copy of the content, so what is waiting is delivered before the plan is asked for
  await settleFirmwareChanges(pane);
  const over = contentStamp(pane);
  if (over === undefined) return undefined;
  /** A plan that came to nothing, and why. */
  const refused = (id: number, problem: string) => ({
    over,
    kind: "fitEdit" as const,
    id,
    name: undefined,
    writes: [],
    problem,
    summary: undefined,
    outcomeKind: undefined,
    landed: undefined,
  });
  const changed = () =>
    english
      ? "The file changed while the change was being worked out. Nothing was written."
      : L("It changed while the update was being worked out. Nothing was written.");
  // A closed panel says nothing; an agent's call is told why it ends.
  const closed = (id: number) =>
    english
      ? refused(
          id,
          "The file was closed while the change was being worked out. Nothing was written."
        )
      : undefined;
  // The wait was long enough for another file, whose rows are others, or for the panel to close.
  if (asked !== undefined && !contentIsStill(pane, asked)) return refused(0, changed());
  if (workers[pane] === undefined) return closed(0);
  if (isBehind(pane)) return refused(0, changed());
  const id = nextAskJob(pane, "fitEdit");
  const planned = await new Promise<FitEditResponse | AskEnd>((resolve) => {
    // A second edit supersedes the first, which is then told it did not happen:
    // the newer one is the one that counts, and its plan is the one applied.
    fitEditAsks.holdAlone(pane, id, (plan, end) => resolve(plan ?? end ?? { kind: "superseded" }));
    send(pane, { kind: "fitEdit", id, edit, english });
  });
  switch (planned.kind) {
    case "superseded":
      return undefined;
    case "replaced":
      return refused(id, changed());
    case "closed":
      return closed(id);
    case "failed":
      return refused(id, planned.problem);
    case "fitEdit":
      break;
  }
  // And an edit made while the plan was being worked out leaves it a plan of
  // other bytes: it is refused whole rather than written over them.
  if (planned.problem === undefined && !contentIsStill(pane, over)) return refused(id, changed());
  return { ...planned, over };
}

/**
 * What `editPaneFit` came to: the reason nothing was written, or the sentence
 * and the kind of what was — and nothing at all for a change that was
 * superseded or abandoned.
 */
export interface FitEditResult {
  readonly problem: string | undefined;
  readonly summary: string | undefined;
  readonly kind: "added" | "replaced" | "removed" | undefined;
}

/**
 * An analysis as it was read, and what it was read against — the pane's own
 * cache, so the two panels that present the ME region share one reading of it
 * rather than each making the most expensive read the application makes.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.cachedAnalysis
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.cachedAnalysisRegion
 * @upstream-differs the file's content generation and the three data files in
 * place of the region's byte range: upstream drops the cache when an edit lands
 * inside the region and when the database source says it has a newer one, and
 * both of those are answered here by the key missing. The key must count
 * *every* input the worker's `meAnalyze` reads — the database, the Huffman
 * dictionaries and the FileTable — or a reading made before one of them loaded
 * stands as the answer to the question that now includes it: the dictionaries
 * change what the analysis says of a Huffman module, and the table changes which
 * files an FTBL volume reads.
 */
interface CachedMeAnalysis {
  readonly generation: number;
  readonly database: string | undefined;
  readonly huffman: string | undefined;
  readonly fileTable: string | undefined;
  readonly response: MeAnalyzeResponse;
}

/**
 * What the pane's analysis said its files are called, and what it was said against.
 *
 * The ask is a function of the analysis (the volumes and config record IDs it
 * carries) and the `FileTable.dat` it is looked up in, and the analysis is a
 * function of the four inputs it is itself keyed by — so the names are kept by
 * the pane the way the analysis and the digests are, and a re-ask is answered
 * from the pane rather than re-parsing the largest of the databases.
 *
 * The key is the four inputs *and the ask*, though, because a panel does not
 * hold the two in step: its names effect runs the moment a data file lands,
 * with the analysis that is still on screen, while the re-reading that file
 * asked for is still in the worker. Keyed by the four alone, the answer to the
 * *old* analysis' ask is filed under the new inputs, and the analysis that
 * arrives a moment later — the one those inputs belong to — is handed the names
 * of the volumes it replaced.
 */
interface CachedMeFileNames {
  readonly generation: number;
  readonly database: string | undefined;
  readonly huffman: string | undefined;
  readonly fileTable: string | undefined;
  readonly ask: MeFileNamesQuestion;
  readonly response: MeFileNamesResponse;
}

/**
 * The half of a names ask that is not a data file: what the worker's
 * `meFileNames` actually reads, all of it out of the analysis on screen.
 */
interface MeFileNamesQuestion {
  readonly mfs: MFSVolume | undefined;
  readonly efs: EFSVolume | undefined;
  readonly configIDs: readonly number[];
  readonly platform: number;
  readonly dictionary: number;
}

/**
 * Whether two asks are the same question.
 *
 * The volumes go by identity: both panels build their ask out of the same
 * analysis — the pane's own cached one — so one reading hands out one pair of
 * objects and a different reading a different pair. The IDs are gathered afresh
 * on every ask (`meConfigIDs`), so those go by their values.
 */
function sameQuestion(one: MeFileNamesQuestion, two: MeFileNamesQuestion): boolean {
  return (
    one.mfs === two.mfs &&
    one.efs === two.efs &&
    one.platform === two.platform &&
    one.dictionary === two.dictionary &&
    one.configIDs.length === two.configIDs.length &&
    one.configIDs.every((id, at) => id === two.configIDs[at])
  );
}

/** The last analysis of each pane's ME region. */
const meAnalysisCache = new Map<PaneId, CachedMeAnalysis>();

/**
 * The analysis being read right now, and what it is being read against.
 *
 * Two panels on one file ask for the same region in the same moment — the UEFI
 * Structure opening it, the ME Analyzer re-reading on the switch to it — and
 * both would otherwise find the cache empty and read the whole region. The
 * second ask awaits this instead.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.analysisInFlight
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.analysisInFlightRegion
 */
const meAnalysisInFlight = new Map<
  PaneId,
  {
    readonly generation: number;
    readonly database: string | undefined;
    readonly huffman: string | undefined;
    readonly fileTable: string | undefined;
    readonly promise: Promise<MeAnalyzeResponse | undefined>;
  }
>();

/**
 * Which content of the pane a reading was made of — what the readings the pane keeps (the ME
 * analysis, the FIT table) are keyed on, so an edit, which bumps it, is what drops them.
 */
const contentGenerationOf = (pane: PaneId): number =>
  paneState(pane)?.document.contentGeneration ?? 0;

/**
 * The analysis the pane already holds of these bytes against these data files, or
 * nothing — asked before anything is read, so a switch onto an analysis another panel
 * made costs no reading at all.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.cachedMEAnalysis
 */
export function heldPaneMe(
  pane: PaneId,
  databaseText: string | undefined,
  huffmanText: string | undefined,
  fileTableText: string | undefined
): MeAnalyzeResponse | undefined {
  const cached = meAnalysisCache.get(pane);
  if (cached?.generation !== contentGenerationOf(pane)) return undefined;
  // Told apart by what the analysis reads with: a file it has no use for, landed since or held by
  // the asker, does not make it another question (`textsFor`).
  const analysis = cached.response.analysis;
  const asked = textsFor(analysis, {
    database: databaseText,
    huffman: huffmanText,
    fileTable: fileTableText,
  });
  const had = textsFor(analysis, cached);
  return asked.database === had.database &&
    asked.huffman === had.huffman &&
    asked.fileTable === had.fileTable
    ? cached.response
    : undefined;
}

/**
 * Analyses the pane's ME region, against the database and the Huffman
 * dictionaries when there are some — or hands back the analysis already made of
 * these bytes against this database.
 *
 * Both files cross to the worker as text rather than parsed: parsing belongs
 * with the parser, and this side has no business holding a few thousand lines it
 * never reads.
 *
 * The cache is the pane's rather than a panel's, which is upstream's own
 * arrangement and the whole reason the UEFI Structure can open the ME region
 * without reading it again: a panel switch, a second panel, and a session put
 * away and brought back all find the same answer. It is dropped by its key
 * rather than by an event — an edit bumps the file's content generation, and a
 * newer database is a different text — so nothing has to remember to clear it.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.meAnalysis
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.cachedMEAnalysis
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.setCachedMEAnalysis
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.meAnalysis
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.cachedMEAnalysis
 * @upstream ByteRipperApp/Tools/PaneToolHost.swift#PaneToolHost.setCachedMEAnalysis
 */
export function analyzePaneMe(
  pane: PaneId,
  databaseText: string | undefined,
  huffmanText: string | undefined,
  fileTableText: string | undefined
): Promise<MeAnalyzeResponse | undefined> {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return Promise.resolve(undefined);
  const generation = contentGenerationOf(pane);
  const cached = heldPaneMe(pane, databaseText, huffmanText, fileTableText);
  if (cached !== undefined) return Promise.resolve(cached);
  const flight = meAnalysisInFlight.get(pane);
  if (
    flight?.generation === generation &&
    flight.database === databaseText &&
    flight.huffman === huffmanText &&
    flight.fileTable === fileTableText
  ) {
    return flight.promise;
  }
  const promise = new Promise<MeAnalyzeResponse | undefined>((resolve) => {
    // A second ask supersedes the first, which is then told nothing was analysed.
    askMeWorker(pane, { kind: "meAnalyze", databaseText, huffmanText, fileTableText }, (job) =>
      meAsks.holdAlone(pane, job, (response, end) =>
        resolve(
          response ??
            (end?.kind === "failed"
              ? {
                  kind: "meAnalyze",
                  id: job as JobId,
                  regionOffset: 0,
                  analysis: undefined,
                  problem: end.problem,
                }
              : undefined)
        )
      )
    );
  }).then((response) => {
    // Only the ask that started it clears it: an edit may have dropped this
    // marker and a later ask put its own in its place.
    if (meAnalysisInFlight.get(pane)?.promise === promise) meAnalysisInFlight.delete(pane);
    // An answer about bytes that have since moved is not this file's answer.
    if (response !== undefined && contentGenerationOf(pane) === generation) {
      meAnalysisCache.set(pane, {
        generation,
        database: databaseText,
        huffman: huffmanText,
        fileTable: fileTableText,
        response,
      });
    }
    return response;
  });
  meAnalysisInFlight.set(pane, {
    generation,
    database: databaseText,
    huffman: huffmanText,
    fileTable: fileTableText,
    promise,
  });
  return promise;
}

/**
 * The pane's ME region read the way every panel reads it: see {@link readMe}.
 *
 * @upstream Packages/MEReads/Sources/MEReads/MEReads.swift#MEReads.read
 */
export function readPaneMe(
  pane: PaneId,
  data: MeData,
  quick: boolean,
  shown: (first: MeReading) => void
): Promise<MeReading | undefined> {
  return readMe(
    {
      ask: (one) => analyzePaneMe(pane, one.database, one.huffman, one.fileTable),
      held: (one) => heldPaneMe(pane, one.database, one.huffman, one.fileTable),
    },
    data,
    quick,
    shown
  );
}

/** Who is waiting for an ME analysis, by pane. */
const meAsks = new PaneAsks<MeAnalyzeResponse>("meAnalyze", { of: "me" });

/**
 * The ME region's digests — asked for only when somebody looks at them, since
 * they are three passes over the region — and kept with the analysis they
 * belong to, so the second panel to look at the Checksums row is answered
 * rather than reading the region three more times.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.loadChecksums
 * @upstream-differs upstream puts the digests into the cached analysis itself
 * (`FirmwareAnalysis.checksums`); here they are an input to the presentation, so
 * the pane caches them beside the analysis rather than inside it
 */
export function checksumPaneMe(pane: PaneId): Promise<MeChecksumsResponse | undefined> {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return Promise.resolve(undefined);
  const generation = contentGenerationOf(pane);
  const cached = meChecksumsCache.get(pane);
  if (cached?.generation === generation) return Promise.resolve(cached.response);
  const flight = meChecksumsInFlight.get(pane);
  if (flight?.generation === generation) return flight.promise;
  const promise = new Promise<MeChecksumsResponse | undefined>((resolve) => {
    askMeWorker(pane, { kind: "meChecksums" }, (job) => checksumAsks.holdAlone(pane, job, resolve));
  }).then((response) => {
    if (meChecksumsInFlight.get(pane)?.promise === promise) meChecksumsInFlight.delete(pane);
    if (response !== undefined && contentGenerationOf(pane) === generation) {
      meChecksumsCache.set(pane, { generation, response });
    }
    return response;
  });
  meChecksumsInFlight.set(pane, { generation, promise });
  return promise;
}

/** The region's digests as last computed, by pane. */
const meChecksumsCache = new Map<PaneId, { generation: number; response: MeChecksumsResponse }>();
const meChecksumsInFlight = new Map<
  PaneId,
  { readonly generation: number; readonly promise: Promise<MeChecksumsResponse | undefined> }
>();

/** The names an analysis' files were last looked up as, by pane. */
const meFileNamesCache = new Map<PaneId, CachedMeFileNames>();
const meFileNamesInFlight = new Map<
  PaneId,
  {
    readonly generation: number;
    readonly database: string | undefined;
    readonly huffman: string | undefined;
    readonly fileTable: string | undefined;
    readonly ask: MeFileNamesQuestion;
    readonly promise: Promise<MeFileNamesResponse | undefined>;
  }
>();

/**
 * Everything the pane's ME region was read as, dropped: the pane is gone, or
 * what it holds is no longer what was read.
 *
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.reset
 */
function forgetMeAnalysis(pane: PaneId): void {
  meAnalysisCache.delete(pane);
  meAnalysisInFlight.delete(pane);
  meChecksumsCache.delete(pane);
  meChecksumsInFlight.delete(pane);
  meFileNamesCache.delete(pane);
  meFileNamesInFlight.delete(pane);
}

/** Who is waiting for the ME region's digests, by pane. */
const checksumAsks = new PaneAsks<MeChecksumsResponse>("meChecksums", { of: "me" });

/**
 * The names an analysis cannot give itself, looked up in `FileTable.dat` off
 * the main thread — the follow-up ask that names the files of an analysis.
 *
 * The volumes and the config record IDs cross, not the analysis: the worker is
 * where the table is parsed, and the panel never holds it. A second ask
 * supersedes the first, the way the analysis's does.
 *
 * The names are kept by the pane the way the analysis is, and keyed the same
 * way (G58) — on the document's generation and the three data files, and on the
 * ask itself, which is the analysis' half of the question and is not always in
 * step with the other four (see `CachedMeFileNames`). So a re-ask is answered
 * from the pane rather than re-sending — and re-parsing — the largest of the
 * databases. Upstream never re-parses: it reads the table from the data
 * source's in-memory cache, and keeps the looked-up names on the session.
 *
 * @upstream Packages/MEReads/Sources/MEReads/MEReads.swift#MEReads.fileNames
 * @upstream-differs the web's store bridge for the ask upstream's session makes inline,
 * kept by the pane the way the analysis is rather than on the session
 */
export function fileNamesPaneMe(
  pane: PaneId,
  options: {
    readonly mfs: MFSVolume | undefined;
    readonly efs: EFSVolume | undefined;
    readonly configIDs: readonly number[];
    readonly platform: number;
    readonly dictionary: number;
    readonly databaseText: string | undefined;
    readonly huffmanText: string | undefined;
    readonly fileTableText: string | undefined;
  }
): Promise<MeFileNamesResponse | undefined> {
  const current = firmwareFor(pane);
  if (current === undefined || current.status !== "ready") return Promise.resolve(undefined);
  const generation = contentGenerationOf(pane);
  const ask: MeFileNamesQuestion = {
    mfs: options.mfs,
    efs: options.efs,
    configIDs: options.configIDs,
    platform: options.platform,
    dictionary: options.dictionary,
  };
  const cached = meFileNamesCache.get(pane);
  if (
    cached?.generation === generation &&
    cached.database === options.databaseText &&
    cached.huffman === options.huffmanText &&
    cached.fileTable === options.fileTableText &&
    sameQuestion(cached.ask, ask)
  ) {
    return Promise.resolve(cached.response);
  }
  const flight = meFileNamesInFlight.get(pane);
  if (
    flight?.generation === generation &&
    flight.database === options.databaseText &&
    flight.huffman === options.huffmanText &&
    flight.fileTable === options.fileTableText &&
    sameQuestion(flight.ask, ask)
  ) {
    return flight.promise;
  }
  const promise = new Promise<MeFileNamesResponse | undefined>((resolve) => {
    // A second ask supersedes the first, which is then told nothing was named.
    askMeWorker(
      pane,
      {
        kind: "meFileNames",
        mfs: options.mfs,
        efs: options.efs,
        configIDs: options.configIDs,
        platform: options.platform,
        dictionary: options.dictionary,
        fileTableText: options.fileTableText,
      },
      (job) => meFileNamesAsks.holdAlone(pane, job, resolve)
    );
  }).then((response) => {
    // Only the ask that started it clears it: an edit may have dropped this
    // marker and a later ask put its own in its place.
    if (meFileNamesInFlight.get(pane)?.promise === promise) meFileNamesInFlight.delete(pane);
    // An answer about bytes that have since moved is not this file's answer.
    if (response !== undefined && contentGenerationOf(pane) === generation) {
      meFileNamesCache.set(pane, {
        generation,
        database: options.databaseText,
        huffman: options.huffmanText,
        fileTable: options.fileTableText,
        ask,
        response,
      });
    }
    return response;
  });
  meFileNamesInFlight.set(pane, {
    generation,
    database: options.databaseText,
    huffman: options.huffmanText,
    fileTable: options.fileTableText,
    ask,
    promise,
  });
  return promise;
}

/** What the ME worker answers about the changes it works out to the region and the descriptor. */
type MeChangeResponse = MeCleanResponse | MeIsCleanResponse | MeUnlockResponse;

/**
 * The asks about the region's factory state and the descriptor's rights: the panel and an agent can
 * ask at once, and each is answered.
 */
const cleaningAsks = new PaneAsks<MeChangeResponse>("meClean", { of: "me" });

/** Who hears how far a cleaning has got, by its job. */
const cleaningStages = new Map<number, (stage: CleaningStage) => void>();

/**
 * One ask about the region's factory state or the descriptor's rights, over the pane's bytes as they
 * are now: an edit still waiting out its delay is handed over first.
 */
async function askAboutCleaning(
  pane: PaneId,
  request: Omit<MeCleanRequest, "id"> | Omit<MeIsCleanRequest, "id"> | Omit<MeUnlockRequest, "id">,
  stage: (stage: CleaningStage) => void = () => {}
): Promise<MeChangeResponse | AskEnd> {
  await settleFirmwareChanges(pane);
  if (workers[pane]?.content === undefined) return { kind: "closed" };
  if (isBehind(pane)) return { kind: "replaced" };
  return new Promise((resolve) => {
    askMeWorker(pane, request, (job) => {
      cleaningStages.set(job, stage);
      cleaningAsks.hold(pane, job, (response, end) => {
        cleaningStages.delete(job);
        resolve(response ?? end ?? { kind: "replaced" });
      });
    });
  });
}

/**
 * The pane's ME region in its factory state, as the writes that bring it there: nothing is written.
 * `major` is the analysis's version of the firmware; `file` gives the OEM settings the region has
 * lost, or Intel's, and `intelSource` what an earlier file gave of Intel's. Nothing when the file
 * changed meanwhile — the writes would be of other bytes — or the panel closed; `english` is an
 * agent's call, which is told of the close. `from` is the content a dialog was opened over: a plan
 * of any other is not what its reader was told of.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.plan
 * @upstream-differs worked out in the ME worker, which reads the region as it begins: the table is
 *   loaded before that rather than after it, and the steps are told in upstream's order
 */
export async function planPaneMeCleaning(
  pane: PaneId,
  major: number,
  progress: (step: CleaningStep) => void,
  options: Pick<MeCleanRequest, "file" | "intelSource"> & {
    readonly english?: boolean;
    readonly from?: ContentStamp | undefined;
  } = {}
): Promise<(MeCleanResponse & { readonly over: ContentStamp }) | undefined> {
  const { english = false, file, intelSource, from } = options;
  const over = from ?? contentStamp(pane);
  if (over === undefined || !contentIsStill(pane, over)) return undefined;
  progress("reading");
  let fileTableText: string | undefined;
  if (needsLayoutTable(major)) {
    progress("layoutTable");
    fileTableText = (await settled(fileTableStore, () => loadFileTable())).body?.text;
  }
  const request = { kind: "meClean", fileTableText, file, intelSource } as const;
  const response = await askAboutCleaning(pane, request, progress);
  const problem = problemOfEnd(response, english);
  if (problem !== undefined) return { kind: "meClean", id: 0 as JobId, problem, over };
  if (response.kind !== "meClean" || !contentIsStill(pane, over)) return undefined;
  return { ...response, over };
}

/** What a change that was not worked out is told as, where it is not told as a changed file. */
function problemOfEnd(answer: MeChangeResponse | AskEnd, english: boolean): string | undefined {
  if (answer.kind === "failed") return answer.problem;
  return answer.kind === "closed" && english
    ? "The file was closed while the change was being worked out. Nothing was written."
    : undefined;
}

/** The writes of a cleaning or an unlocking, and the content they were worked out for. */
export interface MeCleaningPlan {
  readonly writes: ToolTransaction["writes"];
  readonly over: ContentStamp;
}

/**
 * Writes a planned cleaning as one step to undo. Answers why nothing was written, or nothing.
 *
 * The bytes were worked out for the content as it was: over anything else they would be a mixture
 * of two files.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolModule.swift#MEAToolSession.finishCleaning
 */
export async function applyPaneMeCleaning(
  pane: PaneId,
  plan: MeCleaningPlan
): Promise<string | undefined> {
  return applyPaneMeWrites(pane, L("Clear ME"), plan);
}

async function applyPaneMeWrites(
  pane: PaneId,
  name: string,
  plan: MeCleaningPlan
): Promise<string | undefined> {
  if (!contentIsStill(pane, plan.over)) return changedMeanwhile();
  const problem = await applyTransaction(pane, { name, writes: plan.writes }, plan.over);
  // The count can change on the way to the host: the plain sentence then too.
  if (problem === undefined || problem === changedMeanwhile()) return problem;
  return L("Could not write: %1$@", problem);
}

/**
 * Whether the pane's ME region holds nothing of a board. Nothing when the image was replaced
 * before the answer.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEACleaning.swift#MEACleaning.isClean
 */
export async function isPaneMeClean(pane: PaneId): Promise<boolean | undefined> {
  const response = await askAboutCleaning(pane, { kind: "meIsClean" });
  return response.kind === "meIsClean" ? response.isClean : undefined;
}

/**
 * The pane's flash descriptor with every right open and the ME configuration without the order for
 * End of Manufacturing, as the writes that bring them there: nothing is written. Nothing when the
 * file changed meanwhile or the panel closed; `english` is an agent's call, which is told of the
 * close.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.plan
 */
export async function planPaneDescriptorUnlock(
  pane: PaneId,
  english = false
): Promise<(MeUnlockResponse & { readonly over: ContentStamp }) | undefined> {
  const over = contentStamp(pane);
  if (over === undefined) return undefined;
  const response = await askAboutCleaning(pane, { kind: "meUnlock" });
  const problem = problemOfEnd(response, english);
  if (problem !== undefined) return { kind: "meUnlock", id: 0 as JobId, problem, over };
  if (response.kind !== "meUnlock" || !contentIsStill(pane, over)) return undefined;
  return { ...response, over };
}

/**
 * Writes a planned unlocking as one step to undo. Answers why nothing was written, or nothing.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolModule.swift#MEAToolSession.finishUnlocking
 */
export function applyPaneDescriptorUnlock(
  pane: PaneId,
  plan: MeCleaningPlan
): Promise<string | undefined> {
  return applyPaneMeWrites(pane, L("Unlock FD"), plan);
}

/**
 * What the flash descriptor of the file `plan` was written to says as the file stands. Nothing where
 * it cannot be read, or the pane holds another file by now.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolModule.swift#MEAToolSession.showUnlocked
 */
export async function readPaneDescriptor(
  pane: PaneId,
  plan: MeCleaningPlan
): Promise<DescriptorInfo | undefined> {
  const document = paneState(pane)?.document;
  if (document === undefined || document !== plan.over.document) return undefined;
  try {
    const bytes = await document.read(0, Math.min(DESCRIPTOR_LENGTH, document.size));
    return readDescriptorInfo(0, new ImageReader(sourceOver(bytes)));
  } catch {
    return undefined;
  }
}

/**
 * What the button is to look like for the file; `none` for no descriptor in it, or a generation it
 * is not for.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.Availability
 */
export type UnlockAvailability = "available" | "alreadyUnlocked" | "none";

/**
 * Whether the pane's descriptor can be unlocked. Nothing when the image was replaced before the
 * answer.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEADescriptorUnlock.swift#MEADescriptorUnlock.availability
 */
export async function paneUnlockAvailability(
  pane: PaneId
): Promise<UnlockAvailability | undefined> {
  const response = await askAboutCleaning(pane, { kind: "meUnlock" });
  if (response.kind === "failed") return "none";
  if (response.kind !== "meUnlock") return undefined;
  if (response.outcome !== undefined) return "available";
  return response.refusal?.kind === "alreadyUnlocked" ? "alreadyUnlocked" : "none";
}

/** Who is waiting for an analysis's names. */
const meFileNamesAsks = new PaneAsks<MeFileNamesResponse>("meFileNames", { of: "me" });

/** Who is waiting for a planned FIT edit. */
const fitEditAsks = new PaneAsks<FitEditResponse>("fitEdit");

/** Who is waiting for a FIT report. One panel asks at a time. */
const fitAsks = new PaneAsks<FITReport>("fitRead");

/**
 * The asks for a buffer's bytes: several at once — an agent's two calls, a panel's command beside
 * them — each answered with its own bytes.
 */
const spaceBytesAsks = new PaneAsks<Uint8Array | undefined>("spaceBytes");

/** Who is waiting to be told what a part of this image would be read as. */
const layoutAsks = new PaneAsks<PartReading>("layout");

/** Who is waiting for a rebuild plan. One update runs at a time. */
const rebuildAsks = new PaneAsks<FirmwareRebuildResponse>("rebuild");

/** Where a running rebuild's progress goes, by pane. */
const rebuildProgress = new Map<PaneId, (phase: LocalizedText, fraction: number) => void>();

type RepairWrites = readonly { offset: number; bytes: Uint8Array }[];

/** Who is waiting for the writes that put a node's checksums right. */
const repairAsks = new PaneAsks<RepairWrites>("repair");

/**
 * How long after the last keystroke a session is told what changed.
 *
 * An edit lands one change per keystroke and a parse per keystroke is not work,
 * it is heat — but the wait has to stay below the point where the panel looks
 * stale. Long enough that a burst is one delivery, short enough that a panel is
 * never quietly stale.
 *
 * @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.changeDelay
 * @upstream-differs 300 ms against 150 ms, measured over a worker round trip rather than an in-process write
 */
const CHANGE_DELAY = 300;

/** A change waiting out its delay, or one that has just gone through. */
interface PendingChange {
  change: ToolContentChange;
  /** Whether it failed to go through once already, and this is its one more try. */
  readonly retried: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const pendingChanges = new Map<PaneId, PendingChange>();

/**
 * The change on its way to each pane's worker: the content is read before it is handed over, and
 * until it is, the worker's bytes are older than the document's count says.
 */
const deliveries = new Map<PaneId, Promise<void>>();

/** How many times each pane's tree was closed: a change for one that has closed is not the next's. */
const closings = new Map<PaneId, number>();

/** Whether the pane's document has changes its worker has not been handed. */
const isBehind = (pane: PaneId): boolean => pendingChanges.has(pane) || deliveries.has(pane);

/**
 * Whether a change could not be handed over, nor the second time, its bytes not being readable: it
 * waits, with no timer of its own, for the next edit or the next question to take it along.
 */
export const firmwareDeliveryFailed = (pane: PaneId): boolean => {
  const held = pendingChanges.get(pane);
  return held !== undefined && held.timer === undefined;
};

/**
 * Hands a change over, after the one already on its way or the parse still reading the content.
 * One that fails is held again with whatever came since, so the pane stays behind, and is tried once
 * more after the delay: with nobody asking, the old tree would stand on screen.
 */
function deliver(pane: PaneId, change: ToolContentChange, retried = false): Promise<void> {
  const closed = closings.get(pane);
  const attempt = async (): Promise<void> => {
    if (closings.get(pane) !== closed) return;
    const worker = workers[pane];
    try {
      await deliverContentChange(pane, change);
    } catch {
      if (workers[pane] !== worker) return;
      const since = pendingChanges.get(pane);
      if (since === undefined) {
        if (retried) pendingChanges.set(pane, { change, retried, timer: undefined });
        else holdChange(pane, change, true);
      } else since.change = mergedWith(change, since.change);
    }
  };
  const before = deliveries.get(pane) ?? treesOnTheirWay[pane];
  const run = before === undefined ? attempt() : before.catch(() => undefined).then(attempt);
  const under = run.finally(() => {
    if (deliveries.get(pane) === under) deliveries.delete(pane);
  });
  deliveries.set(pane, under);
  return under;
}

/** Holds a change until its delay is out, and sends it on its way then. */
function holdChange(pane: PaneId, change: ToolContentChange, retried = false): void {
  const waiting: PendingChange = { change, retried, timer: undefined };
  waiting.timer = setTimeout(() => {
    pendingChanges.delete(pane);
    void deliver(pane, waiting.change, retried);
  }, CHANGE_DELAY);
  pendingChanges.set(pane, waiting);
}

/**
 * Told that the bytes of `pane` changed, and holds the news briefly.
 *
 * The hold is why this is one place rather than each tool's own: a burst of
 * typing is one change to a reader and would be thirty parses to the worker,
 * and every tool would have to say so for itself.
 *
 * @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.schedule
 */
export function noteFirmwareContentChange(pane: PaneId, change: ToolContentChange): void {
  // Whatever any tool-module parked against this pane described the file as it
  // was. The running one is told and re-reads; the parked ones have no way to
  // hear it, so they go — and before the guard below, because a parked state
  // outlives the session that left it and there may be nobody reading at all.
  //
  // @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.paneReloaded
  // @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.discardParkedState
  if (change.kind === "reloaded") {
    discardParkedStateFor(pane);
    // And the readings it keeps — of its ME region, of its FIT table — for the
    // same reason and one more: both are keyed by the document's content
    // generation, and a document that has just been replaced starts counting
    // again from zero — so a key that still matched would answer about the file
    // that was here before.
    //
    // @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.reset
    forgetMeAnalysis(pane);
    forgetFitTable(pane);
    const state = firmwareFor(pane);
    if (state !== undefined) update(pane, { reloads: state.reloads + 1 });
  }
  // Nothing is reading this pane's tree, so there is nothing to tell — and a
  // tree opened later is read from the content as it is then. Without this the
  // map below would hold a change for every pane anyone has ever edited. A first
  // parse still gathering the content is a reader too: it may have read past here.
  if (workers[pane] === undefined && treesOnTheirWay[pane] === undefined) return;
  const held = pendingChanges.get(pane);
  const merged = held === undefined ? change : mergedWith(held.change, change);
  if (held?.timer !== undefined) clearTimeout(held.timer);
  // A reload is not a keystroke: the content has just been replaced under the
  // session, there is nothing coming behind it to coalesce with, and holding it
  // back is the panel sitting on a tree of a file that is no longer there. It
  // goes straight through.
  if (merged.kind === "reloaded") {
    pendingChanges.delete(pane);
    void deliver(pane, merged);
    return;
  }
  holdChange(pane, merged);
}

/**
 * Hands over a change that is still waiting out its delay, now, and waits until it — and any other
 * already on its way — has gone through, and once more for what landed meanwhile. No longer: under
 * a stream of edits there would be no end to it, and the asker looks whether the pane is behind.
 *
 * What an agent's question is asked after: its edit and its next question can be a moment apart, and
 * the tree it asks must be about the bytes it just wrote. The worker answers in the order it was
 * asked, so a change delivered first is the change the question sees.
 *
 * @web-only upstream's tree reads the pane's bytes where they are, so there is no change to wait for
 */
export async function settleFirmwareChanges(pane: PaneId): Promise<void> {
  for (let pass = 0; pass < 2; pass++) {
    const held = pendingChanges.get(pane);
    if (held !== undefined) {
      if (held.timer !== undefined) clearTimeout(held.timer);
      pendingChanges.delete(pane);
      void deliver(pane, held.change, held.retried);
    }
    const under = deliveries.get(pane);
    if (under === undefined) return;
    await under;
  }
}

/**
 * A transaction's operations, as the change the pane's tree is told.
 *
 * An edit and an undo are the same news — the offsets are no longer what the
 * tree read, and how much of it that is depends only on the operations. A
 * transaction with no operations is the content being replaced outright, which
 * is a reload: there is nothing about it to be precise about.
 *
 * @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.paneEdited
 * @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.paneReloaded
 */
export function noteFirmwareOperations(pane: PaneId, operations: readonly OperationSpan[]): void {
  noteFirmwareContentChange(pane, changeOfOperations(operations) ?? { kind: "reloaded" });
}

/**
 * Hands one change to the pane's tree.
 *
 * An edit does not re-read the image: it says what the edit covered and whether
 * the length moved, and the worker drops only what that made stale, which is
 * what keeps every branch the user had opened. A reload has nothing to be
 * precise about — the content was replaced — so the image is read again from
 * the top.
 *
 * @upstream ByteRipperApp/Tools/ToolController.swift#ToolController.deliverPendingChange
 * @upstream-differs the tree is the worker's, not the session's: what a session
 * reads is the tree this holds, so telling it *is* replacing the tree
 */
async function deliverContentChange(pane: PaneId, change: ToolContentChange): Promise<void> {
  const held = workers[pane];
  if (held === undefined) return;
  if (change.kind === "reloaded") {
    const content = await currentContent(pane);
    if (content === undefined || workers[pane] !== held) return;
    openFirmware(pane, content, paneState(pane)?.origin?.layout);
    return;
  }
  // The worker reads its own `Blob`, so the content as it now stands has to
  // cross — the containers the collapse drops are read again from it later.
  const content = await currentContent(pane);
  // The pane may have closed while the bytes were being gathered.
  if (content === undefined || workers[pane] !== held) return;
  // The job number is bumped before anything is sent, so a reply to the parse
  // this supersedes is dropped rather than applied to a tree it knows nothing
  // about — the stale-session guard.
  held.job += 1;
  held.tree = held.job;
  held.content = content;
  // Nothing that was being read is being read against this tree any more —
  // including the one-at-a-time asks, whose replies this bump drops.
  dropAsks(pane, { kind: "replaced" });
  update(pane, { expanding: new Set() });
  held.worker.postMessage({
    kind: "firmwareInvalidate",
    id: held.tree,
    content,
    range: [change.start, change.end],
    sizeDelta: change.sizeDelta,
  });
}

/**
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.reset
 * @upstream ByteRipperApp/Pane/PaneUEFIState.swift#PaneUEFIState.invalidate
 */
export function closeFirmware(pane: PaneId): void {
  delete heldBytesKnown[pane];
  workers[pane]?.worker.terminate();
  helpers[pane]?.worker.terminate();
  meWorkers[pane]?.worker.terminate();
  delete helpers[pane];
  delete workers[pane];
  delete meWorkers[pane];
  forgetMeAnalysis(pane);
  forgetFitTable(pane);
  codeScanModules.delete(pane);
  codeSourcesReached.delete(pane);
  // The next worker's trees are numbered from one again: what the helper was asked for this one's
  // is not asked for theirs.
  for (const key of helperAsked) if (key.startsWith(`${pane}:`)) helperAsked.delete(key);
  // Neither the parse still reading for this tree nor the changes on their way to it are the next
  // one's, which reads the content as it is then.
  closings.set(pane, (closings.get(pane) ?? 0) + 1);
  delete treesOnTheirWay[pane];
  clearTimeout(pendingChanges.get(pane)?.timer);
  pendingChanges.delete(pane);
  deliveries.delete(pane);
  // The worker is gone: whatever was asked of it is answered now, or never.
  endAsks(pane, { kind: "closed" });
  firmwareStore.update((state) => ({ panes: { ...state.panes, [pane]: undefined } }));
}

/** The node at `path`, or nothing. */
export function firmwareNodeAt(
  roots: readonly WireNode[],
  path: readonly number[]
): WireNode | undefined {
  let nodes = roots;
  let found: WireNode | undefined;
  for (const index of path) {
    const next = nodes[index];
    if (next === undefined) return undefined;
    found = next;
    nodes = next.children;
  }
  return found;
}

/**
 * A copy of the tree with one node's children filled in.
 *
 * Copied rather than mutated because the store compares by identity: a mutated
 * tree is a render that never happens.
 */
function replaceChildren(
  roots: readonly WireNode[],
  path: readonly number[],
  children: readonly WireNode[],
  hiddenCopies?: WireNode["hiddenCopies"]
): WireNode[] {
  if (path.length === 0) return [...children];
  const [index, ...rest] = path;
  return roots.map((node, at) => {
    if (at !== index) return node;
    if (rest.length === 0) return { ...node, children, hiddenCopies, isExpandable: false };
    return { ...node, children: replaceChildren(node.children, rest, children, hiddenCopies) };
  });
}

/** What each pane's worker last said its tree holds beyond its nodes. */
const heldBytesKnown: Partial<Record<PaneId, number>> = {};
const heldBytesAsks = new PaneAsks<number>("heldBytes", { outlivesTree: true });
/** How long a busy worker is waited for before its last answer stands in for this one. */
const HELD_BYTES_WAIT = 250;

/**
 * How many bytes the pane's tree holds beyond its nodes: what the compressed sections opened so
 * far decompressed to, and are still held. Nothing for a pane no tree has been read for — no
 * worker is started to say so.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.decompressedByteCount
 * @upstream-differs asked of the worker that holds the tree; a worker busy past a quarter of a
 * second is answered for by what it said last, so weighing a file never waits on a parse
 */
export function heldFirmwareBytes(pane: PaneId): Promise<number> {
  const held = workers[pane];
  if (held === undefined) return Promise.resolve(0);
  const id = nextJob(pane);
  return new Promise((resolve) => {
    const timer = setTimeout(
      () => heldBytesAsks.endOne(pane, id, { kind: "superseded" }),
      HELD_BYTES_WAIT
    );
    heldBytesAsks.hold(pane, id, (bytes) => {
      clearTimeout(timer);
      resolve(bytes ?? heldBytesKnown[pane] ?? 0);
    });
    held.worker.postMessage({ kind: "firmwareHeldBytes", id });
  });
}

/** Who is waiting for a module's dependency expression, and for its image's node. */
const dependencyAsks = new PaneAsks<DependencyOutline | undefined>("codeDependencies");
const imageNodeAsks = new PaneAsks<readonly number[] | undefined>("codeImageNode");

/**
 * The image node in the pane's tree whose bytes are the module `module` was made from, once the
 * tree is ready; nothing where the pane's bytes are no UEFI image or the tree has no such module.
 *
 * @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.imageNode
 * @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.imageNode
 * @upstream-differs asked of the worker that holds the tree
 */
export async function readCodeImageNode(
  pane: PaneId,
  module: CodeImageModule,
  fileName: string
): Promise<readonly number[] | undefined> {
  if (!(await firmwareReady(pane))) return undefined;
  const held = workers[pane];
  if (held === undefined) return undefined;
  const id = nextJob(pane);
  return new Promise<readonly number[] | undefined>((resolve) => {
    imageNodeAsks.hold(pane, id, resolve);
    held.worker.postMessage({ kind: "firmwareCodeImageNode", id, module, fileName });
  });
}

/**
 * The dependency expression of `module`'s image in the pane's tree, once the tree is ready —
 * read first when nothing has read it: the module found in it as a Code panel that did not come
 * from the tree finds it (`imageNode`). Nothing where the pane's bytes are no UEFI image, or the
 * tree has no such module, nothing once `wanted` says it is no longer wanted — asked when the tree
 * is ready, before the module is looked for, and again on the answer — and nothing when the pane's
 * tree is closed or replaced meanwhile.
 *
 * @upstream ByteRipperApp/Fragments/FragmentPanels+Dependencies.swift#CodePaneView.readDependencies
 * @upstream-differs asked of the worker that holds the tree
 */
export async function readCodeDependencies(
  pane: PaneId,
  module: CodeImageModule,
  fileName: string,
  wanted: () => boolean = () => true
): Promise<DependencyOutline | undefined> {
  if (!(await firmwareReady(pane))) return undefined;
  // The panel may have been given the expression, or gone, while the tree was read.
  if (!wanted()) return undefined;
  const held = workers[pane];
  if (held === undefined) return undefined;
  const id = nextJob(pane);
  const outline = await new Promise<DependencyOutline | undefined>((resolve) => {
    dependencyAsks.hold(pane, id, resolve);
    held.worker.postMessage({ kind: "firmwareCodeDependencies", id, module, fileName });
  });
  return wanted() ? outline : undefined;
}

/** The agent's asks: answered over the tree as it is by then, so an edit ends none of them. */
const agentAsks = new PaneAsks<AgentUefiResponse>("agentUefi", { outlivesTree: true });

/**
 * A question an agent asks of the pane's tree, answered where the tree is. Refused in words when
 * the pane has no worker (no tree has been read for it); never superseded by the pane's own jobs.
 *
 * @web-only upstream's tree is on the main actor, where a query reads it
 */
export function askUefiAgent(
  pane: PaneId,
  request: Omit<AgentUefiRequest, "kind" | "id">
): Promise<AgentUefiResponse> {
  const held = ensureWorker(pane);
  const id = nextJob(pane);
  return new Promise((resolve) => {
    agentAsks.hold(pane, id, (response, end) =>
      resolve(
        response ?? {
          kind: "agentUefi",
          id,
          error:
            end?.kind === "failed"
              ? end.problem
              : "The document was closed before the tree answered.",
        }
      )
    );
    held.worker.postMessage({ kind: "agentUefi", id, ...request });
  });
}
