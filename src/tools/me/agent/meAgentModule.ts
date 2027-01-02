import type { AgentArguments } from "@/core/agent/agentArguments";
import { AgentPage } from "@/core/agent/agentPage";
import { AgentToolError, jsonAnswer } from "@/core/agent/agentTool";
import { LocalizedText, withEnglish } from "@/core/localization/localization";
import type { FirmwareAnalysis } from "@/firmware/me/models/firmwareAnalysis";
import { planPaneDescriptorUnlock, planPaneMeCleaning } from "@/state/firmwareStore";
import { type MeAgentReading, meAgentReading } from "@/state/meAgentReading";
import {
  ME_SUMMARY,
  ME_TREE,
  meSummaryAnswer,
  meTreeAnswer,
} from "@/tools/me/agent/meAgentAnswers";
import { filesAnswer, ME_FILES_COMPARE, volumeArgument } from "@/tools/me/agent/meAgentFiles";
import { areasIn, locateRanges, placeOf } from "@/tools/me/agent/meAgentLocator";
import { cleaningReason, cleaningReport } from "@/tools/me/meaCleaning";
import { unlockExplanation, unlockReport } from "@/tools/me/meaDescriptorUnlock";
import { type MEANode, presentMEA } from "@/tools/meaTree";
import { compareMEFiles, type MEFileReader } from "@/tools/meFileComparison";
import type {
  ToolAgentComparison,
  ToolAgentEdit,
  ToolAgentLocator,
  ToolAgentQuery,
  ToolReadHost,
} from "@/tools/toolAgent";

/**
 * What the ME Analyzer module says to an agent: the summary, the structure the engine decoded, and
 * two dumps' file systems compared file by file.
 *
 * The analysis is the pane's own: one the panel or the UEFI Structure already made is answered from
 * at once, and one made here is kept for them. Asked for with the panel open or not.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolModule.swift#MEAToolModule.agentQueries
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolModule.swift#MEAToolModule.agentComparisons
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentQueries.swift#MEAAgentQueries.all
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentFiles.swift#MEAAgentFiles.comparisons
 */

/** @upstream Modules/MEATool/Sources/MEATool/MEAAgentQueries.swift#MEAAgentQueries.all */
export const meAgentQueries: readonly ToolAgentQuery[] = [
  {
    name: ME_SUMMARY.name,
    title: ME_SUMMARY.title,
    description: ME_SUMMARY.description,
    properties: ME_SUMMARY.properties,
    run: async (host) => {
      const reading = await meAgentReading(host.pane);
      return jsonAnswer(withEnglish(() => meSummaryAnswer(reading.analysis)));
    },
  },
  {
    name: ME_TREE.name,
    title: ME_TREE.title,
    description: ME_TREE.description,
    properties: ME_TREE.properties,
    run: async (host, args) => {
      const reading = await meAgentReading(host.pane);
      return jsonAnswer(
        withEnglish(() =>
          meTreeAnswer(
            presentMEA(
              reading.analysis,
              undefined,
              reading.names,
              reading.efsNames,
              reading.configPaths
            ),
            args,
            host.contentVersion
          )
        )
      );
    },
  },
];

/** The dump's bytes where a file's content is read from, as the analysis addresses them. */
async function readerOf(host: ToolReadHost): Promise<MEFileReader | undefined> {
  // A dump is read whole for the comparison to count the bytes that differ; one too large to hold
  // is compared by its digests alone.
  if (host.contentSize > MAX_SNAPSHOT) return undefined;
  const bytes = await host.read(0, host.contentSize);
  return (start, end) =>
    start < 0 || end > bytes.length || end < start ? undefined : bytes.subarray(start, end);
}

const MAX_SNAPSHOT = 0x400_0000;

const isFileSystem = (analysis: FirmwareAnalysis): boolean =>
  analysis.mfsVolume !== undefined ||
  analysis.efsVolume !== undefined ||
  analysis.regions.some((region) => region.name === "MFS" || region.name === "EFS");

/** @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolModule.swift#MEAToolModule.agentComparisons */
export const meAgentComparisons: readonly ToolAgentComparison[] = [
  {
    name: ME_FILES_COMPARE.name,
    title: ME_FILES_COMPARE.title,
    description: ME_FILES_COMPARE.description,
    properties: ME_FILES_COMPARE.properties,
    run: async (host, against, args: AgentArguments) => {
      const given = args.optionalString("volume");
      const volume = volumeArgument(args);
      if (given !== undefined && volume === undefined) {
        throw new AgentToolError('`volume` is "mfs" or "efs".');
      }
      const name = args.optionalString("name");
      const withExtents = args.bool("extents", false);
      const limit = args.limit(40, 200);
      const paging = new AgentPage(
        args,
        AgentPage.fingerprint([
          host.contentVersion,
          against.contentVersion,
          volume ?? null,
          name?.toLowerCase() ?? null,
          withExtents,
        ])
      );
      const mine: MeAgentReading = await meAgentReading(host.pane);
      const theirs: MeAgentReading = await meAgentReading(against.pane);
      if (!isFileSystem(mine.analysis) && !isFileSystem(theirs.analysis)) {
        throw new AgentToolError(
          "Neither document has an MFS or EFS file system the ME engine could find."
        );
      }
      const comparison = compareMEFiles(
        mine.analysis,
        theirs.analysis,
        {
          a: { mfs: mine.names, efs: mine.efsNames },
          b: { mfs: theirs.names, efs: theirs.efsNames },
        },
        await readerOf(host),
        await readerOf(against)
      );
      return jsonAnswer(
        withEnglish(() =>
          filesAnswer(comparison, volume, name, withExtents, limit, paging, args.answerBound)
        )
      );
    },
  },
];

/**
 * The changes the ME Analyzer works out for an agent: the panel's Clear ME and Unlock FD, by the
 * same code. The module only computes the writes; the app applies them, if the person's edit switch allows it.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolModule.swift#MEAToolModule.agentEdits
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentEdits.swift#MEAAgentEdits
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentEdits.swift#MEAAgentEdits.all
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentEdits.swift#MEAAgentEdits.clear
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentEdits.swift#MEAAgentEdits.unlock
 */
export const meAgentEdits: readonly ToolAgentEdit[] = [
  {
    name: "me_clear",
    title: "Clear the ME region",
    description:
      "Returns an initialized ME region to its factory state from the dump alone, as the ME " +
      "Analyzer's Clear ME does, as one undo step: the data the engine wrote for one PCH is " +
      "removed, the firmware and the OEM settings are kept, and the engine creates its data " +
      "again on the first boot. For CSME 11 to 16 and 18 to 20. Use it only when the person asked " +
      "for a clean ME region, for a board whose PCH was replaced for example. The answer names " +
      "the `areas` that changed and `warnings`: tell the person every one of them before the " +
      "chip is programmed, and that the original dump has to be kept. On CSME 11 to 14 files 6 " +
      "and 7 of the MFS stay, as in a factory image: `intel_cfg` says whether another version's " +
      "file 6 was `replaced`, `oem_settings` whether a lost or damaged file 7 was " +
      "`rebuilt` from the running files, `unread` lists what then holds Intel's default, `uncertain` what is known " +
      "to differ on some boards, and `dropped` what the OEM had changed and this version of the " +
      "ME no longer has. The person can take `unread` and `uncertain` settings from another file " +
      "instead, a vendor's BIOS for example, with Clear ME in the ME Analyzer: say so before you " +
      "clean without them. Refused, with the reason and nothing written, when the region is " +
      "already clean, when the OEM settings are gone and cannot be rebuilt, when the right " +
      "`intel.cfg` is not at hand, for other generations, and without the person's permission " +
      "to edit.",
    undoName: LocalizedText.of("Clear ME"),
    run: async (host) => {
      const { analysis } = await meAgentReading(host.pane);
      if (analysis.family !== "csme") {
        throw new AgentToolError(
          "The firmware here is not a CSME; Clear ME is for CSME 11 to 16 and 18 to 20."
        );
      }
      const plan = await planPaneMeCleaning(host.pane, analysis.version.major, () => {}, {
        english: true,
      });
      if (plan === undefined) {
        throw new AgentToolError(
          "The file changed while the change was being worked out. Nothing was written."
        );
      }
      const { refusal, outcome } = plan;
      if (refusal !== undefined) {
        const reason = withEnglish(() => cleaningReason(refusal));
        throw new AgentToolError(`${reason} Nothing was written.`);
      }
      if (outcome === undefined) {
        throw new AgentToolError(plan.problem ?? "This document has no ME region to read.");
      }
      return {
        transaction: { name: "Clear ME", writes: outcome.writes },
        report: withEnglish(() => cleaningReport(outcome, analysis.manufacturingState)),
      };
    },
  },
  {
    name: "me_unlock_descriptor",
    title: "Unlock the flash descriptor",
    description:
      "Opens the region access rights in the flash descriptor for every master it has, as Flash " +
      "Image Tool's unlocked images have them, and turns EOM on first boot off in the ME " +
      "configuration, as one undo step: the ME Analyzer's Unlock FD. For a whole image of CSME 11 " +
      "to 16 and 18 to 20. Use it only when the person asked for it: before the first boot on a new " +
      "PCH, for example, so that End of Manufacturing stays open. The answer says whether the " +
      "`rights` changed, what became of the setting (`eom`: `cleared`, `already_off`, " +
      "`not_found`) and `warnings`: tell the person every one of them before the chip is " +
      "programmed. Refused, with the reason and nothing written, when the file does not begin with " +
      "a descriptor, when both are done already, for other generations, and without the person's " +
      "permission to edit.",
    undoName: LocalizedText.of("Unlock FD"),
    run: async (host) => {
      const { analysis } = await meAgentReading(host.pane);
      const plan = await planPaneDescriptorUnlock(host.pane, true);
      if (plan === undefined) {
        throw new AgentToolError(
          "The file changed while the change was being worked out. Nothing was written."
        );
      }
      const { refusal, outcome } = plan;
      if (refusal !== undefined) {
        const reason = withEnglish(() => unlockExplanation(refusal));
        throw new AgentToolError(`${reason} Nothing was written.`);
      }
      if (outcome === undefined) {
        throw new AgentToolError(plan.problem ?? "This document has no ME region to read.");
      }
      return {
        transaction: { name: "Unlock FD", writes: outcome.writes },
        report: withEnglish(() => unlockReport(outcome, analysis)),
      };
    },
  },
];

/**
 * Where ranges of the ME region are in the structure the engine decoded: finer than the UEFI tree
 * inside the region, so it wins there.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolModule.swift#MEAToolModule.agentLocator
 * @upstream-differs the region is the one the analysis read, which for a bare ME image is the whole file, where upstream asks the descriptor
 */
export const meAgentLocator: ToolAgentLocator = {
  precedence: 1,
  areas: async (host) => {
    const roots = await rootsOf(host);
    return roots === undefined ? [] : areasIn(roots.roots).map(placeOf);
  },
  locate: async (host, ranges) => {
    const none = ranges.map(() => []);
    const roots = await rootsOf(host);
    if (roots === undefined) return none;
    if (!ranges.some((one) => one.start < roots.region.end && roots.region.start < one.end)) {
      return none;
    }
    return locateRanges(roots.roots, roots.region, ranges);
  },
};

/**
 * The decoded tree and where the ME region is; nothing for a file the engine could not read.
 *
 * @upstream Modules/MEATool/Sources/MEATool/MEAAgentQueries.swift#MEAAgentQueries.region
 */
async function rootsOf(
  host: ToolReadHost
): Promise<{ roots: MEANode[]; region: { start: number; end: number } } | undefined> {
  try {
    const reading = await meAgentReading(host.pane);
    return {
      roots: presentMEA(
        reading.analysis,
        undefined,
        reading.names,
        reading.efsNames,
        reading.configPaths
      ),
      region: {
        start: reading.regionOffset,
        end: reading.regionOffset + reading.analysis.sizeBytes,
      },
    };
  } catch {
    return undefined;
  }
}
