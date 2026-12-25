/// <reference lib="webworker" />

import { AgentArguments } from "@/core/agent/agentArguments";
import { AgentToolError } from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";
import { bareHexNumber, hexNumber } from "@/core/hexText/hexText";
import { installCatalogue, L, withEnglish } from "@/core/localization/localization";
import { maskedFromWire } from "@/core/search/maskedSearch";
import { SearchCancelled } from "@/core/search/searchEngine";
import { sourceOver } from "@/firmware/byteSource";
import { type FITReport, readFitTable, targetOffset } from "@/firmware/fit/fitTable";
import type { ImageRange } from "@/firmware/imageReader";
import { ImageReader } from "@/firmware/imageReader";
import { APPLE_IDENTITY_NAMES, appleEntryText } from "@/firmware/uefi/appleDmiArea";
import type { ChecksumRepair } from "@/firmware/uefi/checksumRepair";
import { DecompressedBuffers } from "@/firmware/uefi/decompressedBuffers";
import { DellSetupCatalogue } from "@/firmware/uefi/dellSetupForms";
import { diagnosticMessage, severityOf, type UEFIDiagnostic } from "@/firmware/uefi/diagnostic";
import { dmiFieldTextOf } from "@/firmware/uefi/dmiField";
import { allDMIStores, type DMIStore } from "@/firmware/uefi/dmiStore";
import { guidText } from "@/firmware/uefi/efiGuid";
import { gpnvRowText } from "@/firmware/uefi/gpnvStore";
import { type HPDMIArea, readHPDMIArea } from "@/firmware/uefi/hpDmiArea";
import { LenovoDMIFirmwareReaders } from "@/firmware/uefi/lenovoDmiFirmwareReaders";
import { supersededCopies } from "@/firmware/uefi/nvramVariableHistory";
import { DEFAULT_LIMITS, Parser, ProgressSink } from "@/firmware/uefi/parserState";
import {
  isIbbKind,
  type ProtectedRange,
  type ProtectedRanges,
  protectedRangeKindName,
  readProtectedRanges,
} from "@/firmware/uefi/protectedRanges";
import {
  IMAGE_LAYOUT,
  layoutForFileRange,
  layoutOf,
  layoutOfBody,
  type UEFIRootLayout,
} from "@/firmware/uefi/rootLayout";
import {
  lastVolumeTopFile,
  markFixed,
  runSecondPass,
  type SecondPass,
  secondPassAnchoredOn,
  volumeTopFileInTail,
} from "@/firmware/uefi/secondPass";
import { SpaceReaders } from "@/firmware/uefi/spaceReaders";
import { tcgHashName } from "@/firmware/uefi/tcgHash";
import { invalidating } from "@/firmware/uefi/treeInvalidation";
import {
  childrenOf,
  dvarSettingsOfTree,
  materializeAll,
  rootsOf,
  stampIds,
} from "@/firmware/uefi/treeMaterialization";
import { UEFIImage } from "@/firmware/uefi/uefiImage";
import {
  displayName,
  isNodeCompressed,
  nodeFileRange,
  nodeIdText,
  nodeRange,
  type UEFINode,
} from "@/firmware/uefi/uefiNode";
import { planRebuild, targetForFileRange } from "@/firmware/uefi/uefiRebuild";
import { installBundledMapsInWorker } from "@/platform/mapData/bundledMaps";
import type { DependencyOutline } from "@/tools/dependencyOutline";
import { editReport } from "@/tools/fit/agent/fitAgentAnswers";
import {
  addOrReplaceMicrocode,
  type FITEditOutcome,
  type FITRemovalOutcome,
  fitEditProblemMessage,
  removeMicrocodeAt,
  replaceMicrocodeAt,
} from "@/tools/fit/fitEditor";
import type { NodeDetail } from "@/tools/toolDetail";
import { EMPTY_DETAIL } from "@/tools/toolDetail";
import type { RowRole } from "@/tools/toolRowMarks";
import { ghidraNodeImage } from "@/tools/uefi/agent/ghidraNodeImage";
import { annotationQuery } from "@/tools/uefi/agent/uefiAgentAnnotations";
import { fixChecksumAnswer, uefiChecksums } from "@/tools/uefi/agent/uefiAgentChecksums";
import { codeModuleNodes } from "@/tools/uefi/agent/uefiAgentCode";
import { uefiDMI } from "@/tools/uefi/agent/uefiAgentDMI";
import { type FindInNodeParams, findInNode } from "@/tools/uefi/agent/uefiAgentFind";
import { areasIn, locateIn, place, placesJson } from "@/tools/uefi/agent/uefiAgentLocator";
import { nodePattern, uefiNodeData } from "@/tools/uefi/agent/uefiAgentNodeData";
import { runUefiAgentQuery, uefiNodeReadsLenovoDMI } from "@/tools/uefi/agent/uefiAgentQueries";
import { refs } from "@/tools/uefi/agent/uefiAgentRefs";
import { regionScan } from "@/tools/uefi/agent/uefiAgentRegions";
import { type AgentTree, reachable } from "@/tools/uefi/agent/uefiAgentTree";
import { variableRows } from "@/tools/uefi/agent/uefiAgentVariables";
import { variableRowOf as valueRowOf } from "@/tools/uefi/nvramValueText";
import { acerDMIRowText } from "@/tools/uefi/uefiAcerDMIDetail";
import { appleDMIRowText } from "@/tools/uefi/uefiAppleDMIDetail";
import {
  type ChecksumField,
  carriesChecksum,
  fieldsInImage,
  repairsForNode,
  repairsInImage,
  volumeErasePolarityOf,
  volumeRevisionOf,
} from "@/tools/uefi/uefiChecksumCheck";
import { UEFICodeCandidates } from "@/tools/uefi/uefiCodeCandidates";
import { imageNode, treeDependencyOutline } from "@/tools/uefi/uefiCodeOpening";
import { type CodeScanIndex, UEFICodeScan } from "@/tools/uefi/uefiCodeScan";
import { type ContentSearchResult, runContentSearch } from "@/tools/uefi/uefiContentSearch";
import { hpDMIRowText } from "@/tools/uefi/uefiHPDMIDetail";
import {
  insydeDMIRecordRowText,
  insydeDMIRowText,
  insydeRecordIsReplaced,
} from "@/tools/uefi/uefiInsydeDMIDetail";
import {
  decodableBlockOf,
  encodingRole,
  lenovoDMIRowText,
  readsLenovoDMI,
} from "@/tools/uefi/uefiLenovoDMIDetail";
import { buildNodeDetail } from "@/tools/uefi/uefiNodeDetail";
import { panasonicDMIRowText } from "@/tools/uefi/uefiPanasonicDMIDetail";
import { isEmptySpace, subtypeText, typeText } from "@/tools/uefi/uefiTreeDisplay";
import { BlobByteSource } from "@/workers/blobByteSource";
import { dvarSettingsFromWire, dvarSettingsToWire } from "@/workers/dvarWire";
import type {
  FirmwareCodeScanRequest,
  FirmwareWorkerRequest,
  FirmwareWorkerResponse,
  WireDiagnostic,
  WireNode,
  WireProtectedRange,
} from "@/workers/protocol";

/**
 * Parsing a firmware image, off the main thread.
 *
 * The whole reason the parser is written against *synchronous* reads lives
 * here: a worker has `FileReaderSync`, so a `Blob` can be read a slice at a
 * time without a promise, and six thousand lines of parser port as they stand
 * rather than being turned inside out into continuations. On the main thread
 * the same code would need every field read to be awaited.
 *
 * The two expensive containers — a raw-area region and a volume's body — are
 * never opened until something asks, which is what keeps opening a 16 MB image
 * from reading every file body in it.
 */

const scope = self as unknown as DedicatedWorkerGlobalScope;

// The compiled map files the descriptor and ME readers look their layouts up in.
installBundledMapsInWorker();

/** A FIT edit that did not happen, which only the reason differs between. */
const NO_EDIT = {
  kind: "fitEdit",
  name: undefined,
  writes: [],
  summary: undefined,
  outcomeKind: undefined,
  landed: undefined,
} as const;

/** What the edit came to, in the sentence the panel says afterwards. */
function summaryOf(outcome: FITEditOutcome | FITRemovalOutcome): string {
  const moved = outcome.moved;
  const protection = protectionNote(outcome.protectionWarnings);
  // That the Top Swap backup of the boot block got the same change is said,
  // because it is a second place in the file the edit wrote to.
  const backup = outcome.topSwapBackup;
  const topSwap =
    backup === undefined
      ? ""
      : ` ${L("The Top Swap backup at 0x%1$@ got the same change.", bareHexNumber(backup.start))}`;
  // Whole sentences per case, as upstream's notes are: a clause glued on in
  // English is not a clause any other language can be built from.
  let sentence: string;
  if (!("range" in outcome)) {
    sentence =
      moved === 0
        ? L("The microcode is out of the table.")
        : L("The microcode is out of the table, and %1$@ behind it moved up to suit.", moved);
  } else {
    const where = hexNumber(outcome.range.start);
    if (outcome.kind === "added") {
      sentence =
        moved === 0
          ? L("The microcode went in at %1$@.", where)
          : L("The microcode went in at %1$@, and %2$@ behind it moved up to suit.", where, moved);
    } else {
      sentence =
        moved === 0
          ? L("The microcode at %1$@ was replaced.", where)
          : L(
              "The microcode at %1$@ was replaced, and %2$@ behind it moved up to suit.",
              where,
              moved
            );
    }
  }
  return `${sentence}${topSwap}${protection}`;
}

/**
 * What the protected ranges said about the edit — and, where they were not read
 * at all, that they were not.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.protectionNote
 */
function protectionNote(warnings: readonly string[] | undefined): string {
  if (warnings === undefined)
    return ` ${L("Boot Guard and vendor protected ranges were not checked.")}`;
  if (warnings.length === 0) {
    return ` ${L("Nothing was written inside a Boot Guard or vendor protected range.")}`;
  }
  return ` ${warnings.join(" ")}`;
}

/**
 * The image currently open. One per worker, as one worker serves one pane.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.imageReader
 */
let reader: ImageReader | undefined;
/**
 * What the bytes at offset 0 are, as the pane that opened them said: a part
 * taken out of an image is read as what the parent's tree knew it to be, and a
 * re-read after an edit has to read it the same way.
 */
let layout: UEFIRootLayout = IMAGE_LAYOUT;
/**
 * The tree as the worker knows it, so a child request can find its node.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.rootNodes
 */
let roots: UEFINode[] = [];
/**
 * What the compressed sections opened so far decompress to, so a branch closed
 * and opened again is decoded once.
 */
let buffers = new DecompressedBuffers();
/**
 * The protected ranges, once something has asked for them: reading them opens
 * every volume's files and hashes megabytes, so it is done once and kept until
 * an edit makes it stale.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.protectedRanges
 */
let protectedRanges: ProtectedRanges | undefined;
/**
 * Where the image is mapped, once something has asked: the same reading the
 * ranges need, and an edit makes it stale the same way. Nothing here is the
 * mapping not worked out yet; an answer with no `addressDiff` is an image with no
 * Volume Top File to anchor one.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.addressDiff
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.resetVector
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.addressesResolved
 */
let addresses: SecondPass | undefined;
/**
 * Where the Volume Top File the mapping is anchored on starts, once the mapping
 * is known: its node says it cannot move, wherever the tree reaches it.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.fixedAnchor
 */
let fixedAnchor: number | undefined;
/**
 * What Dell's Setup forms say each DVAR variable is, once something has asked: the
 * reading decodes the compressed volumes, so it is done once and kept until an edit
 * makes it stale.
 */
let dvarSettings: DellSetupCatalogue | undefined;
/** The stores of the board's identity, once read; and which drivers name Lenovo's entries. */
let dmiStores: DMIStore[] | undefined;
let lenovoReaders: LenovoDMIFirmwareReaders | undefined;

const post = (message: FirmwareWorkerResponse) => scope.postMessage(message);

/**
 * The tree as an image, for the readings that need the whole of it — which
 * volume a node sits in, what a range of the file is. Nothing before an image
 * is open.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.image
 */
function imageOfTree(): UEFIImage | undefined {
  if (reader === undefined) return undefined;
  return new UEFIImage({ size: reader.count, roots, addressDiff: addressing().addressDiff });
}

/** A range of the file as the main thread sends it — a pair over the wire. */
const rangeOf = (range: readonly [number, number]): ImageRange => ({
  start: range[0],
  end: range[1],
});

const wireDiagnostics = (diagnostics: readonly UEFIDiagnostic[]): WireDiagnostic[] =>
  diagnostics.map((one) => ({
    message: diagnosticMessage(one),
    severity: severityOf(one.detail),
    offset: one.offset,
    ...(one.inside === undefined ? {} : { inside: one.inside }),
  }));

/**
 * A DVAR entry's value: its length and, when it is eight bytes or fewer, what it is
 * as a little-endian number — what the row says after its name.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.dvarValue
 */
function dvarValueOf(node: UEFINode): { length: number; number: string | undefined } {
  const length = node.body.end - node.body.start;
  const bytes = length > 0 && length <= 8 ? readerFor(node)?.bytes(node.body) : undefined;
  if (bytes === undefined) return { length, number: undefined };
  let number = 0n;
  for (let index = bytes.length - 1; index >= 0; index--) {
    number = (number << 8n) | BigInt(bytes[index] ?? 0);
  }
  return { length, number: number.toString() };
}

/**
 * The copies of a store's variables a later entry replaced, as child indices: each
 * hidden copy and the copy that stands for its variable.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/NvramVariableHistory.swift#NvramVariableHistory.supersededCopies
 */
function hiddenCopiesOf(node: UEFINode): [number, number][] | undefined {
  const first = node.children[0];
  if (
    first === undefined ||
    (first.kind !== "vssEntry" &&
      first.kind !== "nvarEntry" &&
      first.kind !== "dvarEntry" &&
      first.kind !== "gpnvRecord")
  ) {
    return undefined;
  }
  const spaceReader = readerFor(node);
  if (spaceReader === undefined) return undefined;
  const hidden = supersededCopies(node, spaceReader);
  if (hidden.size === 0) return undefined;
  const indexOf = new Map(node.children.map((child, index) => [child.id.join("."), index]));
  const pairs: [number, number][] = [];
  for (const [copy, standing] of hidden) {
    const from = indexOf.get(copy);
    const to = indexOf.get(standing.join("."));
    if (from !== undefined && to !== undefined) pairs.push([from, to]);
  }
  return pairs;
}

/**
 * What a row of Lenovo's DMI store says decoded — a block its generation, an entry its
 * value, a write of the log what it did — and the badge a LENV block wears for how it is
 * stored. Read here, where the bytes are: the entries are XORed in the file.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.lenovoDMIRow
 * @upstream-differs the panel holds no bytes, so the worker reads the text
 */
function lenovoWireFields(
  node: UEFINode,
  parent: UEFINode | undefined
): {
  valueRow?: string;
  encodingRole?: RowRole;
  decodableBlock?: {
    readonly range: readonly [number, number];
    readonly name: string;
    readonly encoded: boolean;
  };
} {
  if (!readsLenovoDMI(node.kind)) return {};
  const reader = readerFor(node);
  if (reader === undefined) return {};
  const text = lenovoDMIRowText(node, parent, reader);
  const role = encodingRole(node, reader);
  const decodable = decodableBlockOf(node, parent, reader);
  return {
    ...(text === undefined ? {} : { valueRow: text }),
    ...(role === undefined ? {} : { encodingRole: role }),
    ...(decodable === undefined ? {} : { decodableBlock: decodable }),
  };
}

/**
 * HP's `HP_MUD` entry says whose it is: the serial, the rest in the detail — on a copy the
 * store marks deleted as well, which is where most HP boards keep it. Read here, where the
 * bytes are, and marked so the panel's `?` opens HP's entry.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.baseName
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIHelpTerms.swift#UEFIHelpTerms.term
 * @upstream-differs the panel holds no bytes, so the worker reads the row and says the entry
 * is the area
 */
function hpDMIWireFields(
  node: UEFINode,
  store: UEFINode | undefined
): { valueRow?: string; isHPDMIArea?: true } {
  if (node.kind !== "vssEntry") return {};
  const reader = readerFor(node);
  if (reader === undefined) return {};
  const text = hpDMIRowText(node, store, reader, hpDMIAreaOfStore);
  return text === undefined ? {} : { valueRow: text, isHPDMIArea: true };
}

/**
 * A field of an identity area, and one of Apple's identity variables, say what they hold beside
 * their name, as Lenovo's entries do.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.baseName
 * @upstream-differs the panel holds no bytes, so the worker reads the value
 */
function dmiValueWireFields(node: UEFINode): { valueRow?: string } {
  const isAppleIdentity = node.kind === "sysFEntry" && APPLE_IDENTITY_NAMES.has(node.name);
  if (node.kind !== "dmiField" && !isAppleIdentity) return {};
  const reader = readerFor(node);
  if (reader === undefined) return {};
  const text = isAppleIdentity ? appleEntryText(node, reader) : dmiFieldTextOf(node, reader);
  if (text === undefined) return {};
  return { valueRow: L("%1$@ = %2$@", displayName(node), text.length === 0 ? "—" : text) };
}

/**
 * Apple's SysF store says whose the Mac is: the serial, the rest in the detail. Read here, where
 * the bytes are, and marked so the panel's `?` opens Apple's entry.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.baseName
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIAppleDMIDetail.swift#UEFIAppleDMIDetail.row
 * @upstream-differs the panel holds no bytes, so the worker reads the row and says the store is
 * the area
 */
function appleDMIWireFields(node: UEFINode): { valueRow?: string; isAppleDMIArea?: true } {
  if (node.kind !== "sysFStore") return {};
  const reader = readerFor(node);
  if (reader === undefined) return {};
  const text = appleDMIRowText(node, reader);
  return text === undefined ? {} : { valueRow: text, isAppleDMIArea: true };
}

/**
 * Insyde's `$DMI` store says the product and the system serial it writes, a record of it the
 * field it writes and its value; a record a later one replaced is drawn grey.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFITreeDisplay.swift#UEFITreeDisplay.baseName
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.outlineView
 * @upstream-differs the panel holds no bytes, so the worker reads the rows and the flag
 */
function insydeDMIWireFields(node: UEFINode): { valueRow?: string; isReplaced?: true } {
  if (node.kind !== "insydeDMIStore" && node.kind !== "insydeDMIRecord") return {};
  const reader = readerFor(node);
  if (reader === undefined) return {};
  if (node.kind === "insydeDMIStore") return { valueRow: insydeDMIRowText(node, reader) };
  return {
    valueRow: insydeDMIRecordRowText(node, reader),
    ...(insydeRecordIsReplaced(node, reader) ? { isReplaced: true as const } : {}),
  };
}

/**
 * HP's area of each store, read once. Every entry under HP's GUID asks for its store's area,
 * and the whole tree crosses the wire on every reveal: read afresh each time, a store of eight
 * hundred entries was read eight hundred times over, seconds per reveal. Emptied with the
 * tree, when the image is opened or edited.
 *
 * @web-only upstream asks for the rows on screen, here the tree crosses the wire whole
 */
let hpDMIAreas = new WeakMap<UEFINode, HPDMIArea | null>();

function hpDMIAreaOfStore(store: UEFINode, reader: ImageReader): HPDMIArea | undefined {
  const held = hpDMIAreas.get(store);
  if (held !== undefined) return held ?? undefined;
  const area = readHPDMIArea(store, reader);
  hpDMIAreas.set(store, area ?? null);
  return area;
}

/**
 * A node as it crosses the wire: the ranges flattened to pairs and the GUID to
 * its text, because what the panel does with either is show it.
 */
const wireNode = (node: UEFINode, store?: UEFINode): WireNode => ({
  ...(node.kind === "dvarEntry" ? { dvarValue: dvarValueOf(node) } : {}),
  ...(node.kind === "vssEntry" || node.kind === "nvarEntry"
    ? { valueRow: valueRowOf(node, store, readerFor(node)) }
    : {}),
  ...hpDMIWireFields(node, store),
  ...appleDMIWireFields(node),
  ...dmiValueWireFields(node),
  ...(node.kind === "gpnvRecord"
    ? { valueRow: gpnvRowText(node.name, readerFor(node)?.bytes(node.body)) }
    : {}),
  ...(node.kind === "acerDMIStore" && readerFor(node) !== undefined
    ? { valueRow: acerDMIRowText(node, readerFor(node) as ImageReader) }
    : {}),
  ...(node.kind === "panasonicDMIStore" && readerFor(node) !== undefined
    ? { valueRow: panasonicDMIRowText(node, readerFor(node) as ImageReader) }
    : {}),
  ...insydeDMIWireFields(node),
  ...lenovoWireFields(node, store),
  hiddenCopies: hiddenCopiesOf(node),
  isEmptySpace: isEmptySpace(node),
  id: node.id,
  kind: node.kind,
  subtype: node.subtype,
  name: node.name,
  ...(node.nameText === undefined ? {} : { nameText: node.nameText }),
  guid: node.guid === undefined ? undefined : guidText(node.guid),
  header: [node.header.start, node.header.end],
  body: [node.body.start, node.body.end],
  tail: [node.tail.start, node.tail.end],
  isFixed: node.isFixed,
  space: node.space,
  compression: node.compression,
  isErased: node.isErased,
  isExpandable: node.isExpandable,
  childDepth: node.childDepth,
  namedImageLength: node.namedImageLength,
  typeText: typeText(node),
  subtypeText: subtypeText(node),
  children: node.children.map((child) => wireNode(child, node)),
});

/** The worker's tree as the agent's queries and the Contents search read it. */
function agentTreeHere(here: ImageReader, diagnostics: UEFIDiagnostic[]): AgentTree {
  return {
    get roots() {
      return roots;
    },
    size: here.count,
    reader: here,
    spaceReaders: new SpaceReaders(here, { limits: DEFAULT_LIMITS, buffers }),
    open: (node) => open(node, diagnostics),
    detail: (node, path) => detailOf(node, path),
    image: () => new UEFIImage({ size: here.count, roots, addressDiff: addressing().addressDiff }),
    repairs: (only, file) =>
      repairsInImage(
        new UEFIImage({ size: here.count, roots }),
        new SpaceReaders(file ?? here, {
          limits: DEFAULT_LIMITS,
          ...(file === undefined ? { buffers } : {}),
        }),
        only
      ),
  };
}

/**
 * Which tree the worker holds: moved on by every open and every edit, so a Contents search
 * remembered for one is not answered for another.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.generation
 */
let treeGeneration = 0;

/** The Contents searches running, by job, and whether each has been told to stop. */
const contentSearches = new Map<number, { stopped: boolean }>();

/** A turn of the worker's loop, so a stop sent while a search runs reaches it. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.node */
function nodeAt(path: readonly number[]): UEFINode | undefined {
  let nodes = roots;
  let found: UEFINode | undefined;
  for (const index of path) {
    const next = nodes[index];
    if (next === undefined) return undefined;
    found = next;
    nodes = next.children;
  }
  return found;
}

/**
 * The reader a node's own ranges are offsets into: the file, or the buffer the
 * compressed section holding it decompresses to. A section on the way in that no
 * longer decodes leaves nothing to read, and the fields that would have come
 * from it go with it rather than being read off the file at buffer offsets.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.show
 */
function readerFor(node: UEFINode): ImageReader | undefined {
  if (reader === undefined) return undefined;
  const read = buffers.readerFor(node.space, reader, DEFAULT_LIMITS.maxDecompressedSize);
  return read.ok ? read.reader : undefined;
}

/**
 * Where this image is mapped, worked out once.
 *
 * The anchor is the last Volume Top File, and finding it by walking means
 * opening every container down to the last node — which the lazily built tree
 * has not done, so a walk over `roots` as they stand answers "unknown" for an
 * image that plainly has one. Upstream looks in the tail first, where the
 * format says the file has to be: a couple of reads instead of a parse of the
 * whole BIOS region. Only when the tail says nothing does it descend.
 *
 * The descent here is a materialized **copy**, for the reason `readRanges` uses
 * one: a branch the reader opened meanwhile is not thrown away when this lands.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.resolveAddresses
 */
function addressing(): SecondPass {
  if (addresses !== undefined) return addresses;
  if (reader === undefined) return { addressDiff: undefined, resetVector: undefined };
  const parser = new Parser(reader, DEFAULT_LIMITS);
  const tail = volumeTopFileInTail(parser);
  if (tail !== undefined) {
    const second = secondPassAnchoredOn(parser, tail);
    if (second.addressDiff !== undefined) {
      addresses = second;
      markTheAnchor(nodeRange(tail).start);
      return second;
    }
  }
  const copy = structuredClone(roots) as UEFINode[];
  const discarded: UEFIDiagnostic[] = [];
  materializeAll(copy, reader, DEFAULT_LIMITS, buffers, discarded, { opensCompressed: false });
  addresses = runSecondPass(parser, copy);
  const anchor = addresses.addressDiff === undefined ? undefined : lastVolumeTopFile(copy);
  if (anchor !== undefined) markTheAnchor(nodeRange(anchor).start);
  return addresses;
}

/**
 * The VTF is the anchor for every address in the image, so moving it moves
 * everything — and its node says so. It is marked wherever the tree already
 * reaches it, and again each time a branch is opened (\`open\`), because the
 * mapping is usually known long before the volume holding the VTF is walked.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.markTheAnchor
 */
function markTheAnchor(at: number): void {
  fixedAnchor = at;
  markFixed(roots, at);
}

/**
 * The protected ranges, read over a **copy** of the tree opened as far as the
 * lists need: every volume's files, and the compressed sections only when a
 * range that starts at the DXE root volume could not be placed without them,
 * since decoding one is megabytes of work.
 *
 * The copy is dropped rather than written back, so a branch the reader opened
 * meanwhile survives; what it decoded stays in the buffers.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/TreeMaterialization.swift#TreeMaterialization.protectedRanges
 */
function readRanges(): ProtectedRanges {
  if (protectedRanges !== undefined) return protectedRanges;
  if (reader === undefined) return { ranges: [], obbDigests: [], diagnostics: [] };
  const copy = structuredClone(roots) as UEFINode[];
  const discarded: UEFIDiagnostic[] = [];
  materializeAll(copy, reader, DEFAULT_LIMITS, buffers, discarded, { opensCompressed: false });
  const parser = new Parser(reader, DEFAULT_LIMITS);
  const second = runSecondPass(parser, copy);
  const imageOf = () =>
    new UEFIImage({
      size: reader?.count ?? 0,
      roots: copy,
      addressDiff: second.addressDiff,
      resetVector: second.resetVector,
    });
  let found = readProtectedRanges(imageOf(), reader);
  const needsTheDxeCore = found.ranges.some(
    (one) => (one.kind === "postIbb" || one.kind === "amiV1") && one.range === undefined
  );
  if (needsTheDxeCore) {
    materializeAll(copy, reader, DEFAULT_LIMITS, buffers, discarded);
    found = readProtectedRanges(imageOf(), reader);
  }
  protectedRanges = found;
  return found;
}

/**
 * What Dell's Setup forms say each DVAR variable is, read over a copy of the tree.
 * Every volume's files first, which is where a DVAR store turns up; only when there
 * is one, everything else — the forms' driver sits in a compressed section.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/TreeMaterialization.swift#TreeMaterialization.dvarSettings
 */
function readDvarSettings(): DellSetupCatalogue {
  if (dvarSettings !== undefined) return dvarSettings;
  if (reader === undefined) return new DellSetupCatalogue();
  dvarSettings = dvarSettingsOfTree(roots, reader.count, reader, DEFAULT_LIMITS, buffers);
  return dvarSettings;
}

/**
 * The stores of the board's identity in the image, over a copy of the tree with every
 * container in the file opened and no compressed section: no store is ever inside one.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/TreeMaterialization.swift#TreeMaterialization.dmiStores
 */
function readDMIStores(): DMIStore[] {
  if (dmiStores !== undefined) return dmiStores;
  if (reader === undefined) return [];
  const copy = structuredClone(roots) as UEFINode[];
  materializeAll(copy, reader, DEFAULT_LIMITS, buffers, [], { opensCompressed: false });
  dmiStores = allDMIStores(copy, reader);
  return dmiStores;
}

/**
 * Which drivers ask for which entries of the Lenovo stores, over a copy of the tree opened
 * all the way down: the drivers that read the store sit in compressed sections. Seconds on an
 * image with compressed volumes. Nothing when the image has no Lenovo store — a block on its
 * own has no drivers around it, and "no driver names it" would be a claim about firmware
 * that is not there.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/TreeMaterialization.swift#TreeMaterialization.lenovoDMIReaders
 */
function readLenovoReaders(): LenovoDMIFirmwareReaders | undefined {
  if (reader === undefined) return undefined;
  const copy = structuredClone(roots) as UEFINode[];
  const discarded: UEFIDiagnostic[] = [];
  materializeAll(copy, reader, DEFAULT_LIMITS, buffers, discarded, { opensCompressed: false });
  const namespaces = LenovoDMIFirmwareReaders.namespaces(copy, reader);
  if (namespaces.length === 0) return undefined;
  materializeAll(copy, reader, DEFAULT_LIMITS, buffers, discarded);
  const spaces = new SpaceReaders(reader, { limits: DEFAULT_LIMITS, buffers });
  return LenovoDMIFirmwareReaders.find(copy, spaces, namespaces);
}

/** @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.show */
const wireProtectedRange = (range: ProtectedRange): WireProtectedRange => ({
  kind: range.kind,
  range: range.range === undefined ? undefined : [range.range.start, range.range.end],
  source: [range.source.start, range.source.end],
  algorithms: range.digests.map((one) => tcgHashName(one.algorithm)),
  verdict: range.verdict.kind,
  unsupported:
    range.verdict.kind === "unsupported" ? tcgHashName(range.verdict.algorithm) : undefined,
  name: protectedRangeKindName(range.kind),
  isIbb: isIbbKind(range.kind),
});

/**
 * Opens one collapsed node where it stands, keeping its children for later asks.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.expand
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.children
 * @upstream-differs synchronous, inside the request that asked: the worker is the background, and the store says which rows are being read
 */
function open(node: UEFINode, into: UEFIDiagnostic[]): void {
  if (reader === undefined || !node.isExpandable) return;
  const result = childrenOf(node, reader, DEFAULT_LIMITS, buffers);
  node.children = stampIds(result.nodes, node.id);
  node.isExpandable = false;
  if (fixedAnchor !== undefined) markFixed(node.children, fixedAnchor);
  into.push(...result.diagnostics);
}

/**
 * Opens the chain of nodes covering a file offset, each branch on the way, and
 * answers the path to the innermost of them — nothing when no root covers it.
 *
 * @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.materialize
 * @upstream-differs synchronous, inside the request that asked, as `open` is
 */
function materializeContaining(offset: number, into: UEFIDiagnostic[]): number[] | undefined {
  let nodes = roots;
  let path: number[] | undefined;
  for (;;) {
    // A file offset: never a reason to go inside a compressed section, whose
    // children's ranges are in a space of their own.
    const index = nodes.findIndex((one) => {
      const range = nodeFileRange(one);
      return range !== undefined && offset >= range.start && offset < range.end;
    });
    const node = nodes[index];
    if (node === undefined) break;
    path = [...(path ?? []), index];
    // A byte of the file inside a compressed stream is no one byte of what it
    // decompresses to, so the chain ends at the section — and a reveal never
    // pays for decoding it.
    // @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.step
    if (node.kind === "section" && node.isExpandable) break;
    open(node, into);
    nodes = node.children;
  }
  return path;
}

/**
 * The offsets an edit of the table wants opened: the editor reasons about what
 * holds each component and what sits behind it, so it wants the table's own
 * surroundings and every row's target, microcode included.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.offsetsWorthOpening
 */
function offsetsWorthOpening(report: FITReport): number[] {
  const table = report.table;
  if (table === undefined) return [];
  const offsets = new Set([table.range.start]);
  for (const row of table.rows) {
    const offset = targetOffset(row.target);
    if (offset !== undefined) offsets.add(offset);
  }
  return [...offsets].sort((left, right) => left - right);
}

/**
 * Reads the table from the file as it is now, and opens the branches the editor
 * is going to reason about: what element each component lives in, and what free
 * space sits behind it. Without them the lazily built tree ends at a volume
 * nobody has opened, the file holding the run is not there to be grown, and a
 * component added behind it lands loose in the volume's free space with the
 * file's size and checksum left as they were.
 *
 * @upstream Modules/FITTool/Sources/FITToolUI/FITToolModule.swift#FITToolSession.placementTable
 * @upstream-differs answers the report and the image with it, which upstream's callers read from the tree again
 */
function placementTable(here: ImageReader): { report: FITReport; image: UEFIImage } {
  const imageNow = () =>
    new UEFIImage({ size: here.count, roots, addressDiff: addressing().addressDiff });
  const first = readFitTable(here, imageNow());
  if (first.table === undefined) return { report: first, image: imageNow() };
  const discarded: UEFIDiagnostic[] = [];
  for (const offset of offsetsWorthOpening(first)) materializeContaining(offset, discarded);
  const image = imageNow();
  return { report: readFitTable(here, image), image };
}

/**
 * What the panel says about a node: the mapping is worked out here rather than asked for
 * separately, since the Address row wants it and `addressing` keeps it once it is found.
 */
function detailOf(node: UEFINode, path: readonly number[]): NodeDetail {
  const here = reader;
  if (here === undefined) return EMPTY_DETAIL;
  const image = new UEFIImage({
    size: here.count,
    roots,
    addressDiff: addressing().addressDiff,
    // Whatever has been read so far: the detail says what protects a node once something has
    // asked for the ranges, and reads nothing itself.
    protectedRanges,
    dvarSettings,
  });
  return buildNodeDetail(
    node,
    image,
    readerFor(node) ?? new ImageReader(sourceOver(new Uint8Array(0))),
    repairsFor(path, here),
    lenovoReaders
  );
}

/** The nodes whose checksums have been read, by id, so each branch is read once as it appears. */
let checkedIds = new Set<string>();

/**
 * Reads the checksums of every node that has appeared since the last time, and of
 * no others, and posts what is wrong by node id.
 *
 * In turns of the worker's loop, so that a branch with megabytes of files in it
 * holds up no other question; a tree replaced meanwhile drops the pass.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.verifyNewChecksums
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.checksums
 */
async function verifyNewChecksums(job: number): Promise<void> {
  if (reader === undefined) return;
  const image = new UEFIImage({ size: reader.count, roots });
  const fresh = image.allNodes
    .filter(carriesChecksum)
    .map((node) => nodeIdText(node.id))
    .filter((id) => !checkedIds.has(id));
  if (fresh.length === 0) return;
  for (const id of fresh) checkedIds.add(id);

  const readers = new SpaceReaders(reader, { limits: DEFAULT_LIMITS, buffers });
  const generation = treeGeneration;
  const badChecksums = new Map<string, readonly ChecksumField[]>();
  for (let index = 0; index < fresh.length; index += CHECKSUMS_A_TURN) {
    if (index > 0) await pause();
    if (treeGeneration !== generation) return;
    const only = new Set(fresh.slice(index, index + CHECKSUMS_A_TURN));
    const repairs = repairsInImage(image, readers, only);
    for (const [id, fields] of fieldsInImage(repairs, image)) badChecksums.set(id, fields);
  }
  post({ kind: "firmwareChecksums", id: job, badChecksums });
}

/** How many nodes one turn of a pass reads. */
const CHECKSUMS_A_TURN = 64;

/**
 * The candidates a code scan has examined, by id, so each branch is hashed once as it appears; a
 * new tree or other modules to look for start it over.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.codeAnalysisChecked
 */
let codeChecked = new Set<string>();
/** Which scan is current: one asked again stops the one before between its turns. */
let codeScanGeneration = 0;

/**
 * Hashes the code-analysis candidates that have appeared since the last scan against the modules
 * the page named, and posts what matched, a turn at a time.
 *
 * Only a body whose length a module was made from is read and hashed — an EC image excepted, whose
 * module is shorter than its node and is read off the bytes — so an empty index reads nothing. In
 * turns of the worker's loop, so a branch of many files holds up no other question; a tree
 * replaced meanwhile, or a scan asked again, drops the rest.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.refreshCodeAnalysis
 * @upstream-differs the index's digests and sizes come with the ask; what matched goes back as each
 * node's module digest, which the page looks up in the index it holds
 */
async function scanCode(job: number, request: FirmwareCodeScanRequest): Promise<void> {
  codeScanGeneration += 1;
  const generation = codeScanGeneration;
  const tree = treeGeneration;
  if (request.restart) codeChecked = new Set();
  const answer = (
    found: readonly (readonly [string, string])[],
    hashed: number,
    first: boolean,
    done: boolean
  ) =>
    post({
      kind: "firmwareCodeScan",
      id: job,
      restart: request.restart && first,
      found,
      hashed,
      done,
    });
  if (reader === undefined || request.modules.length === 0) {
    answer([], 0, true, true);
    return;
  }
  const digests = new Set(request.modules.map(([digest]) => digest));
  const index: CodeScanIndex<string> = {
    isEmpty: false,
    analyzedSizes: new Set(request.modules.map(([, size]) => size)),
    newest: (digest) => (digests.has(digest) ? digest : undefined),
  };
  const image = new UEFIImage({ size: reader.count, roots });
  const fresh = image.allNodes
    .filter((node) => UEFICodeCandidates.isCandidate(node))
    .map((node) => nodeIdText(node.id))
    .filter((id) => !codeChecked.has(id));
  if (fresh.length === 0) {
    answer([], 0, true, true);
    return;
  }
  const readers = new SpaceReaders(reader, { limits: DEFAULT_LIMITS, buffers });
  for (let at = 0; at < fresh.length; at += CODE_CANDIDATES_A_TURN) {
    if (at > 0) await pause();
    if (codeScanGeneration !== generation || treeGeneration !== tree) return;
    const only = new Set(fresh.slice(at, at + CODE_CANDIDATES_A_TURN));
    let hashed = 0;
    const found = UEFICodeScan.scan(image, index, {
      only,
      bytesOf: (node) => readers.readerFor(node.space)?.bytes(node.body),
      hashed: () => {
        hashed += 1;
      },
    });
    for (const id of only) codeChecked.add(id);
    const last = at + CODE_CANDIDATES_A_TURN >= fresh.length;
    answer([...found], hashed, at === 0, last);
  }
}

/** How many candidates one turn of a code scan examines. */
const CODE_CANDIDATES_A_TURN = 32;

/**
 * The writes that would put a node's checksums right, which is what lets the
 * detail say a checksum is wrong and what it should read.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.nodeRepairs
 * @upstream-differs worked out when a detail is asked for, by the same check the pass runs, rather
 * than kept from the pass: the detail is built here and may be asked for before the pass gets there
 */
function repairsFor(path: readonly number[], here: ImageReader): readonly ChecksumRepair[] {
  const id = nodeIdText(path);
  const image = new UEFIImage({ size: here.count, roots });
  const readers = new SpaceReaders(here, { limits: DEFAULT_LIMITS, buffers });
  return repairsInImage(image, readers, new Set([id])).get(id) ?? [];
}

scope.onmessage = (event: MessageEvent<FirmwareWorkerRequest>) => {
  const request = event.data;
  try {
    switch (request.kind) {
      // The words this worker names nodes with: the app hands its catalogue
      // over when the worker starts and again when the language changes.
      case "speakLanguage":
        installCatalogue(request.catalogue);
        return;
      // @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.init
      case "openFirmware": {
        reader = new ImageReader(new BlobByteSource(request.content));
        treeGeneration += 1;
        checkedIds = new Set();
        codeChecked = new Set();
        buffers = new DecompressedBuffers();
        protectedRanges = undefined;
        dvarSettings = undefined;
        dmiStores = undefined;
        hpDMIAreas = new WeakMap();
        lenovoReaders = undefined;
        addresses = undefined;
        fixedAnchor = undefined;
        const sink = new ProgressSink(reader.count, (fraction) =>
          post({ kind: "firmwareProgress", id: request.id, fraction })
        );
        // What the bytes are, where the pane that opened them knows: a part
        // taken out of an image is read as what the parent's tree said it was.
        layout = request.layout ?? IMAGE_LAYOUT;
        const built = rootsOf(reader, DEFAULT_LIMITS, layout, sink);
        roots = stampIds(built.nodes, []);
        post({
          kind: "firmwareRoots",
          id: request.id,
          size: reader.count,
          roots: roots.map((root) => wireNode(root)),
          diagnostics: wireDiagnostics(built.diagnostics),
        });
        return;
      }

      case "firmwareInvalidate": {
        // The reader is swapped for one over the content as it now stands
        // before the collapse, so whichever container the collapse dropped is
        // read again — by a later `firmwareChildren` — from current bytes. This
        // is the whole of what a live byte source buys upstream.
        reader = new ImageReader(new BlobByteSource(request.content));
        treeGeneration += 1;
        checkedIds = new Set();
        // Every module is hashed again: an edit may have changed one's bytes, and a changed byte
        // is another module.
        codeChecked = new Set();
        // A buffer whose section the edit touched is stale with the nodes that
        // came out of it: an overwrite drops what it overlaps, and an insert or
        // a delete drops everything at or past it, the offsets behind it having
        // moved.
        const edited = rangeOf(request.range);
        if (request.sizeDelta === 0) buffers.dropOverlapping(edited);
        else buffers.dropFrom(edited.start);
        // The ranges were read off bytes that may have just been typed over,
        // and their digests over bytes that certainly were.
        protectedRanges = undefined;
        // The forms too: an edit may have landed in the driver.
        dvarSettings = undefined;
        dmiStores = undefined;
        hpDMIAreas = new WeakMap();
        lenovoReaders = undefined;
        addresses = undefined;
        fixedAnchor = undefined;
        roots = invalidating(roots, edited, request.sizeDelta);
        // No diagnostics come back with this: what was found in the subtrees
        // just dropped went with them, as it does upstream, and what is left is
        // re-collected as those subtrees are read again. The panel's own list
        // is replaced rather than added to, so a file that is no longer there
        // stops being complained about.
        post({
          kind: "firmwareInvalidated",
          id: request.id,
          size: reader.count,
          roots: roots.map((root) => wireNode(root)),
        });
        return;
      }

      case "firmwareChildren": {
        const node = nodeAt(request.node);
        if (reader === undefined || node === undefined) {
          post({
            kind: "firmwareChildren",
            id: request.id,
            node: request.node,
            children: [],
            diagnostics: [],
          });
          return;
        }
        // Kept, so a later request for a grandchild finds its parent here.
        const diagnostics: UEFIDiagnostic[] = [];
        open(node, diagnostics);
        post({
          kind: "firmwareChildren",
          id: request.id,
          node: request.node,
          children: node.children.map((child) => wireNode(child, node)),
          hiddenCopies: hiddenCopiesOf(node),
          diagnostics: wireDiagnostics(diagnostics),
        });
        return;
      }

      case "firmwareNodeAtOffset": {
        // Down through whatever covers the offset, opening each branch on the
        // way: the node under the caret may sit in a volume nobody has read,
        // and a tree that has not read it has nothing to show.
        const diagnostics: UEFIDiagnostic[] = [];
        const path = materializeContaining(request.offset, diagnostics);
        post({
          kind: "firmwareNodeAtOffset",
          id: request.id,
          roots: roots.map((root) => wireNode(root)),
          path,
          diagnostics: wireDiagnostics(diagnostics),
        });
        return;
      }

      // The branches down to the nodes an annotation names, opened for the panel's tree.
      case "firmwareReach": {
        if (reader !== undefined) {
          const tree = agentTreeHere(reader, []);
          for (const path of request.paths) reachable(tree, path);
        }
        post({ kind: "firmwareReach", id: request.id, roots: roots.map((root) => wireNode(root)) });
        return;
      }

      case "firmwareAddresses": {
        if (reader === undefined) {
          post({ kind: "firmwareAddresses", id: request.id, addressDiff: undefined });
          return;
        }
        post({ kind: "firmwareAddresses", id: request.id, addressDiff: addressing().addressDiff });
        return;
      }

      case "firmwareInstall":
        // What the helper worker read, for this tree to answer details with.
        if (request.protectedRanges !== undefined) protectedRanges = request.protectedRanges;
        if (request.dvarSettings !== undefined) {
          dvarSettings = dvarSettingsFromWire(request.dvarSettings);
        }
        if (request.lenovoDMIReaders !== undefined) {
          lenovoReaders = new LenovoDMIFirmwareReaders(new Map(request.lenovoDMIReaders));
        }
        return;

      case "firmwareDmiStores":
        post({
          kind: "firmwareDmiStores",
          id: request.id,
          stores: readDMIStores().map((store) => ({
            kind: store.kind,
            range: [store.range.start, store.range.end] as const,
          })),
        });
        return;

      case "firmwareLenovoReaders": {
        const found = readLenovoReaders();
        post({
          kind: "firmwareLenovoReaders",
          id: request.id,
          found: found !== undefined,
          readers: found === undefined ? [] : [...found.drivers],
        });
        return;
      }

      case "firmwareDvarSettings":
        post({
          kind: "firmwareDvarSettings",
          id: request.id,
          settings: dvarSettingsToWire(readDvarSettings()),
        });
        return;

      case "firmwareProtectedRanges": {
        const ranges = readRanges();
        post({
          kind: "firmwareProtectedRanges",
          id: request.id,
          ranges: ranges.ranges.map(wireProtectedRange),
          obbDigests: ranges.obbDigests.map((one) => tcgHashName(one.algorithm)),
          diagnostics: wireDiagnostics(ranges.diagnostics),
          raw: ranges,
          ...(ranges.topSwap === undefined
            ? {}
            : {
                topSwap: {
                  top: [ranges.topSwap.top.start, ranges.topSwap.top.end] as const,
                  backup: [ranges.topSwap.backup.start, ranges.topSwap.backup.end] as const,
                },
                topSwapCopiesMatch: ranges.topSwapCopiesMatch === true,
              }),
        });
        return;
      }

      case "firmwareChecksums":
        void verifyNewChecksums(request.id);
        return;

      case "firmwareCodeScan":
        void scanCode(request.id, request);
        return;

      case "firmwareRepair": {
        const node = nodeAt(request.node);
        if (reader === undefined || node === undefined) {
          post({ kind: "firmwareRepair", id: request.id, node: request.node, writes: [] });
          return;
        }
        // The file holds a compressed node's bytes compressed: its repair is an
        // offset into a buffer, and there is nothing to write it to.
        const image = new UEFIImage({ size: reader.count, roots });
        const repairs = isNodeCompressed(node)
          ? []
          : repairsForNode(
              node,
              {
                revision: volumeRevisionOf(node, image),
                erasePolarity: volumeErasePolarityOf(node, image, reader),
              },
              reader
            );
        post({
          kind: "firmwareRepair",
          id: request.id,
          node: request.node,
          writes: repairs.map((one) => ({ offset: one.offset, bytes: one.bytes })),
        });
        return;
      }

      // @upstream Packages/UEFIImage/Sources/UEFIImage/LazyUEFITree.swift#LazyUEFITree.decompressedByteCount
      case "firmwareHeldBytes":
        post({ kind: "firmwareHeldBytes", id: request.id, bytes: buffers.byteCount });
        return;

      // The dependency expression of an analysed module, for a Code panel that did not come by
      // way of the tree: the module's image found in it, then its file's expression.
      // @upstream ByteRipperApp/Fragments/FragmentPanels+Dependencies.swift#CodePaneView.readDependencies
      case "firmwareCodeDependencies": {
        const answer = (dependencies?: DependencyOutline) =>
          post({ kind: "firmwareCodeDependencies", id: request.id, dependencies });
        if (reader === undefined) {
          answer();
          return;
        }
        const tree = agentTreeHere(reader, []);
        const node = imageNode(request.module, tree, request.fileName);
        if (node === undefined) {
          answer();
          return;
        }
        void treeDependencyOutline(node, tree).then(answer, () => answer());
        return;
      }

      // The module's image in the tree: where an annotation on the code of a Code panel opened
      // over this dump is kept.
      // @upstream ByteRipperApp/Agent/AgentCodeTools.swift#AgentCodeTools.imageNode
      case "firmwareCodeImageNode": {
        const node =
          reader === undefined
            ? undefined
            : imageNode(request.module, agentTreeHere(reader, []), request.fileName);
        post({ kind: "firmwareCodeImageNode", id: request.id, node });
        return;
      }

      // A question an agent asked of the tree, answered here where the tree is and in English
      // (`Design/PORT_AGENT.md`).
      case "agentUefi": {
        const diagnostics: UEFIDiagnostic[] = [];
        if (reader === undefined) {
          post({
            kind: "agentUefi",
            id: request.id,
            error: "This document has no UEFI structure to read.",
          });
          return;
        }
        const tree = agentTreeHere(reader, diagnostics);
        // The questions that are asked of bytes, not of the tree alone: the search reads in chunks.
        // `ghidra_create` by a node: its image, its module's name and, asked for, the dump's
        // reading for the catalogue, which waits for the tree's opening; a tree changed meanwhile
        // gives no reading.
        if (request.query === "ghidra_node_image") {
          const args = new AgentArguments(request.values, request.answerBound);
          void withEnglish(() =>
            ghidraNodeImage(
              tree,
              args.string("node"),
              request.values.origin === true,
              treeGeneration,
              () => treeGeneration
            )
          ).then(
            (image) => post({ kind: "agentUefi", id: request.id, answer: null, image }),
            (error: unknown) =>
              post({
                kind: "agentUefi",
                id: request.id,
                error:
                  error instanceof AgentToolError
                    ? error.message
                    : `The tool failed: ${String(error)}`,
              })
          );
          return;
        }
        if (request.query === "uefi_find_bytes" || request.query === "uefi_refs") {
          void (
            request.query === "uefi_refs"
              ? refs(tree, new AgentArguments(request.values, request.answerBound), {
                  contentVersion: request.contentVersion,
                })
              : findInNode(tree, request.values as unknown as FindInNodeParams, treeGeneration)
          ).then(
            (answer) => post({ kind: "agentUefi", id: request.id, answer }),
            (error: unknown) =>
              post({
                kind: "agentUefi",
                id: request.id,
                error:
                  error instanceof AgentToolError
                    ? error.message
                    : `The tool failed: ${String(error)}`,
              })
          );
          return;
        }
        try {
          const outcome = withEnglish(() => {
            const args = new AgentArguments(request.values, request.answerBound);
            const context = { contentVersion: request.contentVersion };
            switch (request.query) {
              case "uefi_node_data":
                return { answer: uefiNodeData(tree, args) };
              // The pattern `find_bytes` takes from a node's bytes: the bytes and which of them may
              // be anything, for the page to search the document or the tree with.
              //
              // @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentNodeData.swift#UEFIAgentNodeData.pattern
              case "uefi_find_pattern": {
                const found = nodePattern(tree, args);
                return {
                  answer:
                    found === undefined ? null : { bytes: [...found.bytes], wild: found.isWild },
                };
              }
              case "variable_rows":
                return { rows: variableRows(tree) };
              // Where the parts of the image are, and where ranges of the file fall in them: what
              // the byte comparison places its runs by.
              //
              // @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentLocator.swift#UEFIAgentLocator.locator
              case "uefi_areas":
                return { answer: placesJson(areasIn(tree).map(place)) };
              case "uefi_locate": {
                const wanted = (args.get("ranges") ?? []) as readonly (readonly number[])[];
                const areas = new Set(areasIn(tree).map((one) => nodeIdText(one.id)));
                return {
                  answer: wanted.map((one) =>
                    placesJson(locateIn({ start: one[0] ?? 0, end: one[1] ?? 0 }, tree, areas))
                  ),
                };
              }
              case "uefi_fix_checksum":
                // What the panel's Fix Checksum would write, computed by the same code: the
                // module only works the change out, and the app decides whether it is made.
                //
                // @upstream Modules/UEFITool/Sources/UEFITool/UEFIAgentEdits.swift#UEFIAgentEdits.fixChecksum
                return { answer: fixChecksumAnswer(tree, args) };
              case "uefi_checksums":
                return { answer: uefiChecksums(tree, args, context) };
              // Where an annotation's place is, and what it is called.
              case "uefi_annotation":
                return { answer: annotationQuery(tree, request.values) };
              case "region_scan":
                return { answer: regionScan(tree, args, context) };
              // The stores the DMI button finds, each as the panel's detail tells it — a Lenovo
              // store's with the drivers that read it, once the page has had them searched for.
              case "uefi_dmi": {
                const stores = readDMIStores();
                const answer = uefiDMI(tree, stores);
                return lenovoReaders === undefined &&
                  stores.some((store) => store.kind === "lenovoDMIStore")
                  ? { answer, needs: "lenovoReaders" as const }
                  : { answer };
              }
              // The image nodes whose bytes are a module of the store, with what the tree says of
              // each: what `code_modules` lists.
              // @upstream Packages/AgentDocuments/Sources/AgentDocuments/CodeReadings.swift#CodeReadings.modules
              case "code_modules": {
                const modules = (request.values.modules ?? []) as unknown as readonly (readonly [
                  string,
                  number,
                ])[];
                return { answer: codeModuleNodes(tree, modules) as unknown as Json };
              }
              case "uefi_find_bytes":
              case "uefi_refs":
              case "ghidra_node_image":
                return { answer: null };
              default: {
                const answer = runUefiAgentQuery(request.query, tree, args, context);
                // A Lenovo DMI node is answered without its drivers until the page has had them
                // searched for.
                return request.query === "uefi_node" &&
                  lenovoReaders === undefined &&
                  uefiNodeReadsLenovoDMI(tree, args)
                  ? { answer, needs: "lenovoReaders" as const }
                  : { answer };
              }
            }
          });
          post({ kind: "agentUefi", id: request.id, ...outcome });
        } catch (error) {
          post({
            kind: "agentUefi",
            id: request.id,
            error:
              error instanceof AgentToolError ? error.message : `The tool failed: ${String(error)}`,
          });
        }
        return;
      }

      case "firmwareDetail": {
        const node = nodeAt(request.node);
        if (reader === undefined || node === undefined) {
          post({
            kind: "firmwareDetail",
            id: request.id,
            node: request.node,
            detail: EMPTY_DETAIL,
          });
          return;
        }
        post({
          kind: "firmwareDetail",
          id: request.id,
          node: request.node,
          detail: detailOf(node, request.node),
        });
        return;
      }

      // What a part of this image is read as when it is opened on its own. The
      // answer is the tree's — which volume a file sits in, what file system
      // that volume declares — so it is answered where the tree is.
      //
      // @upstream Packages/UEFIImage/Sources/UEFIImage/RootLayout.swift#UEFIRootLayout.of
      case "firmwareLayout": {
        const image = imageOfTree();
        const node = request.node === undefined ? undefined : nodeAt(request.node);
        let answer: UEFIRootLayout = IMAGE_LAYOUT;
        if (image !== undefined && node !== undefined) {
          answer = request.body === true ? layoutOfBody(node, image) : layoutOf(node, image);
        } else if (image !== undefined && request.range !== undefined) {
          answer = layoutForFileRange(request.range, image);
        }
        // And, for a range of the file, whether it is a structure the image can
        // be laid out again around — the same question of the same tree, and
        // the other half of what opening a part records.
        //
        // @upstream Packages/UEFIImage/Sources/UEFIImage/UEFIRebuild.swift#UEFIRebuild.target
        const target =
          image === undefined || request.range === undefined
            ? undefined
            : targetForFileRange(rangeOf(request.range), image);
        post({
          kind: "firmwareLayout",
          id: request.id,
          layout: answer,
          ...(target === undefined
            ? {}
            : { rebuild: { space: target.space, range: request.range } }),
        });
        return;
      }

      // Putting an edited part back: the planner, over the parent's whole file
      // as it is now, reading the protected ranges in the parse it makes anyway
      // (`Design/UEFI/UPDATE_IN_PARENT.md` §6, §6.4).
      //
      // @upstream ByteRipperApp/Window/SurfaceHost+UpdateInParent.swift#SurfaceHost.performUpdateInParent
      // @upstream Packages/UEFIContentSource/Sources/UEFIContentSource/UEFIPartCodec.swift#UEFIPartCodec.encode
      case "firmwareRebuild": {
        const file = new BlobByteSource(request.content);
        const bytes = file.bytes(0, file.byteCount);
        const result = planRebuild(
          request.bytes,
          {
            space: request.target.space,
            ...(request.target.range === undefined ? {} : { range: rangeOf(request.target.range) }),
          },
          bytes,
          {
            readsProtectedRanges: true,
            accepting: request.accepting ?? [],
            onProgress: (progress) =>
              post({
                kind: "firmwareRebuildProgress",
                id: request.id,
                phase: progress.phase,
                fraction: progress.fraction,
              }),
          }
        );
        if (!result.ok) {
          post({
            kind: "firmwareRebuild",
            id: request.id,
            plan: undefined,
            refusal: result.refusal.messageText,
            caution: result.refusal.caution,
          });
          return;
        }
        const { start, end } = result.plan.source;
        post({
          kind: "firmwareRebuild",
          id: request.id,
          plan: {
            offset: result.plan.offset,
            bytes: result.plan.bytes,
            warnings: result.plan.warnings,
            source: [start, end],
          },
          refusal: undefined,
        });
        return;
      }

      // The bytes of a buffer, or a range of one: what Export Decompressed and
      // Open Decompressed hand over. A section still closed decodes here, which
      // is why the commands can be offered before the row is opened.
      //
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.decompressedBytes
      case "firmwareSpaceBytes": {
        const space = request.space;
        const read =
          reader === undefined
            ? undefined
            : buffers.readerFor(space, reader, DEFAULT_LIMITS.maxDecompressedSize);
        if (read === undefined || !read.ok) {
          post({ kind: "firmwareSpaceBytes", id: request.id });
          return;
        }
        const asked = request.range;
        const range =
          asked === undefined
            ? read.reader.all
            : { start: asked[0], end: Math.min(asked[1], read.reader.count) };
        post({ kind: "firmwareSpaceBytes", id: request.id, bytes: read.reader.bytes(range) });
        return;
      }

      case "fitRead": {
        if (reader === undefined) {
          post({ kind: "firmwareFailed", id: request.id, problem: L("No image is open.") });
          return;
        }
        // The tree as it stands, which is what names what a row points at. A
        // branch nobody has opened names nothing, and the reader says so rather
        // than guessing — see `targetOf` in fitTable.
        const image = new UEFIImage({
          size: reader.count,
          roots,
          addressDiff: addressing().addressDiff,
          // Whatever has been read so far: the detail says what protects a node
          // once something has asked for the ranges, and reads nothing itself.
          protectedRanges,
        });
        post({ kind: "fitReport", id: request.id, report: readFitTable(reader, image) });
        return;
      }

      case "fitEdit": {
        const said = <T>(work: () => T): T =>
          request.english === true ? withEnglish(work) : work();
        if (reader === undefined) {
          post({ ...NO_EDIT, id: request.id, problem: said(() => L("No image is open.")) });
          return;
        }
        // With the branches the editor reasons about opened first: the tree as
        // it stands may end at a volume nobody has read.
        const { report, image } = placementTable(reader);
        if (report.table === undefined) {
          post({
            ...NO_EDIT,
            id: request.id,
            problem: said(() => fitEditProblemMessage({ kind: "noTable" })),
          });
          return;
        }
        // The addresses the rows are rewritten with come from the same mapping
        // the table was read against, so a repointed row lands where the reader
        // will look for it.
        const addressDiff = report.addressDiff;
        const edit = request.edit;
        // The ranges, if the panel has read them: a write inside the IBB is
        // refused, one inside a range the firmware checks is made and said.
        const ranges = readRanges();
        const result =
          edit.kind === "remove"
            ? removeMicrocodeAt(edit.index, report.table, image, reader, addressDiff, ranges)
            : edit.kind === "replaceAt"
              ? replaceMicrocodeAt(
                  edit.index,
                  edit.component,
                  report.table,
                  image,
                  reader,
                  addressDiff,
                  ranges
                )
              : addOrReplaceMicrocode(
                  edit.component,
                  report.table,
                  image,
                  reader,
                  addressDiff,
                  ranges
                );
        if (!result.ok) {
          const problem = result.problem;
          post({
            ...NO_EDIT,
            id: request.id,
            problem: said(() => fitEditProblemMessage(problem)),
            ...(problem.kind === "alreadyInTheTable" || problem.kind === "servedByAnotherRow"
              ? { problemEntry: problem.entry }
              : {}),
          });
          return;
        }
        post({
          kind: "fitEdit",
          id: request.id,
          name: result.transaction.name,
          writes: result.transaction.writes.map((one) => ({
            offset: one.offset,
            bytes: one.bytes,
          })),
          problem: undefined,
          summary: summaryOf(result.outcome),
          outcomeKind: "range" in result.outcome ? result.outcome.kind : "removed",
          landed:
            "range" in result.outcome
              ? [result.outcome.range.start, result.outcome.range.end]
              : undefined,
          report: withEnglish(() => editReport(result.outcome)),
        });
        return;
      }

      case "cancel": {
        // Only the Contents search outlives a turn of the worker's loop; every other request
        // answers in one, and the main thread drops a reply to a job it has already superseded.
        const running = contentSearches.get(request.id);
        if (running !== undefined) running.stopped = true;
        return;
      }

      // The UEFI panel's Contents search: every attempt in turn until one finds something, with
      // its progress and a stop, and the tree it opened handed back with the answer.
      // @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolViewController.swift#UEFIToolViewController.findAllContents
      case "firmwareContentSearch": {
        if (reader === undefined) {
          post({ kind: "firmwareContentSearch", id: request.id, result: undefined, roots: [] });
          return;
        }
        const diagnostics: UEFIDiagnostic[] = [];
        const tree = agentTreeHere(reader, diagnostics);
        const job = { stopped: false };
        contentSearches.set(request.id, job);
        const count = Math.max(1, request.attempts.length);
        void (async () => {
          let found: ContentSearchResult | undefined;
          let attempt = 0;
          try {
            for (const [index, wire] of request.attempts.entries()) {
              attempt = index;
              found = await runContentSearch([maskedFromWire(wire)], request.start, tree, {
                generation: treeGeneration,
                progress: (fraction) =>
                  post({
                    kind: "firmwareContentSearchProgress",
                    id: request.id,
                    fraction: (index + fraction) / count,
                  }),
                shouldCancel: () => job.stopped,
                pause,
              });
              if (found.total > 0) break;
            }
            post({
              kind: "firmwareContentSearch",
              id: request.id,
              result:
                found === undefined
                  ? undefined
                  : {
                      matches: found.matches.map((match) => ({
                        pattern: attempt,
                        space: match.space,
                        range: [match.range.start, match.range.end] as const,
                        decodedXORKey: match.decodedXORKey,
                        node: match.node,
                        section: match.section,
                        excerpt: match.excerpt,
                        excerptMatch: [match.excerptMatch.start, match.excerptMatch.end] as const,
                      })),
                      total: found.total,
                      attempt,
                    },
              roots: roots.map((root) => wireNode(root)),
            });
          } catch (error) {
            post({
              kind: "firmwareContentSearch",
              id: request.id,
              result: undefined,
              roots: roots.map((root) => wireNode(root)),
              ...(error instanceof SearchCancelled
                ? {}
                : { problem: error instanceof Error ? error.message : String(error) }),
            });
          } finally {
            contentSearches.delete(request.id);
          }
        })();
        return;
      }
    }
  } catch (error) {
    // The language, alone among the requests, carries no job to fail.
    if (!("id" in request)) return;
    post({
      kind: "firmwareFailed",
      id: request.id,
      problem: error instanceof Error ? error.message : L("That image could not be parsed."),
    });
  }
};
