import {
  type MFSState,
  type MFSStateBasis,
  mfsStateBasisIsIncomplete,
} from "@/firmware/me/models/firmwareFacts";
import { fileSystemStateEvidence } from "@/tools/meaStateBasisText";
import type { ToolValueTone } from "@/tools/toolValueTone";

/**
 * What the File System State row says, decided once.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/FileSystemStateReading.swift#FileSystemStateReading.Verdict
 */
export type FileSystemStateVerdict =
  | "unconfigured"
  | "configured"
  | "initialized"
  | "error"
  | "undetermined";

/**
 * The File System State row, read once: its word, its colour and its evidence come from here and
 * nowhere else, so the Summary tab, the Full Info tab and the agent can never say one state in
 * another state's colour.
 *
 * The colour belongs to the word: **Unconfigured** and **Configured** are green, **Initialized**
 * brown, **Error** red. Where a step that could have raised the state could not be taken — an EFS
 * volume that could not be read, or whose files no table names — the state is not known, and the
 * row says **Undetermined** in the ordinary colour rather than a state it cannot stand behind.
 *
 * @upstream Packages/MEPresentation/Sources/MEPresentation/FileSystemStateReading.swift#FileSystemStateReading
 */
export interface FileSystemStateReading {
  /** @upstream Packages/MEPresentation/Sources/MEPresentation/FileSystemStateReading.swift#FileSystemStateReading.verdict */
  readonly verdict: FileSystemStateVerdict;
  /** @upstream Packages/MEPresentation/Sources/MEPresentation/FileSystemStateReading.swift#FileSystemStateReading.evidence */
  readonly evidence: string;
  /**
   * The word on the row. English in every language, as upstream's states are.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/FileSystemStateReading.swift#FileSystemStateReading.name
   */
  readonly name: string;
  /** @upstream Packages/MEPresentation/Sources/MEPresentation/FileSystemStateReading.swift#FileSystemStateReading.tone */
  readonly tone: ToolValueTone;
  /**
   * The row as one line: the word, then its evidence in brackets.
   *
   * @upstream Packages/MEPresentation/Sources/MEPresentation/FileSystemStateReading.swift#FileSystemStateReading.line
   */
  readonly line: string;
}

const NAMES: Record<FileSystemStateVerdict, string> = {
  unconfigured: "Unconfigured",
  configured: "Configured",
  initialized: "Initialized",
  error: "Error",
  undetermined: "Undetermined",
};

const TONES: Record<FileSystemStateVerdict, ToolValueTone> = {
  unconfigured: "good",
  configured: "good",
  initialized: "caution",
  error: "bad",
  undetermined: "standard",
};

/** @upstream Packages/MEPresentation/Sources/MEPresentation/FileSystemStateReading.swift#FileSystemStateReading.init */
export function fileSystemStateReading(
  state: MFSState,
  basis: MFSStateBasis | undefined
): FileSystemStateReading {
  const verdict: FileSystemStateVerdict =
    state !== "error" && basis !== undefined && mfsStateBasisIsIncomplete(basis)
      ? "undetermined"
      : state;
  const evidence = basis === undefined ? "" : fileSystemStateEvidence(state, basis);
  const name = NAMES[verdict];
  return {
    verdict,
    evidence,
    name,
    tone: TONES[verdict],
    line: evidence.length === 0 ? name : `${name} (${evidence})`,
  };
}
