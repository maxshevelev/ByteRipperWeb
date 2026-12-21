import { CodeAnalysisIndex } from "@/core/codeAnalysis/codeAnalysisIndex";
import { CodeAddress, CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { CodeIndexRecord } from "@/core/codeAnalysis/codeIndexRecord";
import { CodeUsagePart } from "@/core/codeAnalysis/codeUsages";
import { CodeIndexNodes } from "@/core/codeAnalysis/contentStore";
import type { ECRegisterPin } from "@/core/codeAnalysis/ecRegisterRegistry";
import { GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { readArray, readDictionary, readJSON, swiftJSONString } from "@/core/codeAnalysis/json";
import { AnalysisManifest, type SHA256Digest } from "@/core/codeAnalysis/models";
import { type CodeAnalysisBridge, codeAnalysisBridge } from "@/platform/desktop/codeAnalysisBridge";
import { type CodeAnalysisSnapshot, codeAnalysisStore } from "@/state/codeAnalysisStore";
import { type CodeIndexSource, installCodeAnalyses } from "@/tools/codeAnalysisSource";

/**
 * The index of the stored code analyses as the page holds it, handed to the tools
 * (`installCodeAnalyses`): loaded from the shell's client in one answer, and loaded again whenever
 * the mirror changes or a mirror comes or goes. Without a token the copy already made is read as
 * a mirror is; with none — no server read yet — it is empty, and nothing is hashed or badged; in a
 * browser nothing is installed at all.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.codeAnalysisIndex
 * @upstream-differs one index for the page, read over IPC from the main process's mirror, where
 * upstream's panel loads its own from the store's folder; the change feed is what reloads it, in
 * place of upstream's folder watch and its slow poll
 */

let stop: (() => void) | undefined;

/**
 * Starts following the shell's client for its index; nothing in a browser. Called again, it
 * replaces the following before it, which installs nothing from then on — not even a load it
 * still has under way.
 */
export function followCodeAnalysisIndex(bridge = codeAnalysisBridge()): void {
  if (bridge === undefined) return;
  stop?.();
  // This following's own life: one stopped, or replaced by another, installs nothing more.
  const life = { alive: true };
  let held = CodeAnalysisIndex.empty;
  let seen: { readonly hasMirror: boolean; readonly changes: number } | undefined;
  // One load at a time, and at most one more behind it: a burst of changes is read once.
  let running = false;
  let queued = false;
  let wanted = false;
  const object = async (digest: SHA256Digest): Promise<Uint8Array> =>
    bridge.request({ op: "object", digest: digest.hex });
  const artifact = async (manifest: AnalysisManifest): Promise<CodeArtifact> =>
    CodeArtifact.fromData(
      await bridge.request({ op: "artifact", digest: manifest.artifact.sha256.hex })
    );
  const functions = async (
    entries: ReadonlySet<bigint> | undefined,
    digest: SHA256Digest
  ): Promise<CodeFunction[]> => {
    const told = await bridge.request(
      entries === undefined
        ? { op: "functions", digest: digest.hex }
        : {
            op: "functions",
            digest: digest.hex,
            entries: [...entries].map((entry) => new CodeAddress(entry).encode()),
          }
    );
    return readArray(CodeFunction.decode)(readJSON(told), "$");
  };
  // Asked of the main process, which reads the store itself: a restore at launch has no index
  // answered yet to read it from.
  const restore = async (saved: AnalysisManifest) => {
    const told = await bridge.request({
      op: "restoreCode",
      manifest: swiftJSONString(AnalysisManifest.encode(saved)),
    });
    return {
      manifest: AnalysisManifest.decode(readJSON(told.manifest), "$"),
      artifact: CodeArtifact.fromData(told.artifact),
    };
  };
  const guidRegistry = async (): Promise<GuidRegistry> =>
    GuidRegistry.decode(readJSON(await bridge.request({ op: "guidRegistry" })), "$");
  // The register registry's pins of the ITE EC chip, for a Code panel's GPIO record (G141).
  const registerPins = async (): Promise<ReadonlyMap<string, ECRegisterPin>> => {
    const told = readJSON(await bridge.request({ op: "registerPins" }));
    const pins = new Map<string, ECRegisterPin>();
    if (typeof told !== "object" || told === null) return pins;
    for (const [bit, pin] of Object.entries(told as Record<string, unknown>)) {
      if (typeof pin !== "object" || pin === null) continue;
      const { pin: number, source } = pin as { pin?: unknown; source?: unknown };
      if (typeof number !== "string") continue;
      pins.set(bit, { pin: number, source: typeof source === "string" ? source : undefined });
    }
    return pins;
  };
  // A Code panel's index, read where the store is; the main process says a failure in the words
  // the dump bar shows.
  const codeIndex: CodeIndexSource = {
    record: async (artifact, module) =>
      CodeIndexRecord.decode(
        readJSON(
          await bridge.request({ op: "codeIndex", artifact: artifact.hex, module: module.hex })
        ),
        "$"
      ),
    nodes: async (record) =>
      CodeIndexNodes.decode(
        readJSON(
          await bridge.request({
            op: "codeIndexNodes",
            record: swiftJSONString(CodeIndexRecord.encode(record)),
          })
        ),
        "$"
      ),
    parts: async (names) => {
      const told = readJSON(
        await bridge.request({ op: "usageParts", names: names.map((name) => name.hex) })
      );
      return new Map(
        Object.entries(readDictionary(CodeUsagePart.decode)(told, "$")).map(
          ([name, part]) => [name, part] as const
        )
      );
    },
  };
  const install = (index: CodeAnalysisIndex): void => {
    if (!life.alive) return;
    held = index;
    installCodeAnalyses({
      available: true,
      index,
      object,
      artifact,
      functions,
      restore,
      guidRegistry,
      registerPins,
      codeIndex,
    });
  };
  install(CodeAnalysisIndex.empty);

  const load = async (): Promise<void> => {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      do {
        queued = false;
        const index = await loadIndex(bridge);
        // The mirror went while it was read, or another load is behind it: this answer is not the
        // one to show.
        if (!life.alive || !wanted || queued) continue;
        // The same analyses read again are not a change: the tools do not scan again for them.
        if (!index.sameAs(held)) install(index);
      } while (queued && life.alive && wanted);
    } finally {
      running = false;
    }
  };

  const follow = (snapshot: CodeAnalysisSnapshot): void => {
    const hasMirror = snapshot.status?.hasMirror === true;
    const now = { hasMirror, changes: snapshot.changes };
    if (seen !== undefined && seen.hasMirror === now.hasMirror && seen.changes === now.changes) {
      return;
    }
    seen = now;
    wanted = hasMirror;
    if (!hasMirror) {
      queued = false;
      if (!held.isEmpty) install(CodeAnalysisIndex.empty);
      return;
    }
    void load();
  };
  const unsubscribe = codeAnalysisStore.subscribe(() => follow(codeAnalysisStore.getSnapshot()));
  stop = () => {
    life.alive = false;
    unsubscribe();
    stop = undefined;
  };
  follow(codeAnalysisStore.getSnapshot());
}

/** Stops following, and puts back no analyses: a test's clean slate. */
export function stopFollowingCodeAnalysisIndex(): void {
  stop?.();
  installCodeAnalyses();
}

/** The mirror's index, in one answer; empty when the answer fails or does not read. */
async function loadIndex(bridge: CodeAnalysisBridge): Promise<CodeAnalysisIndex> {
  try {
    const answer = await bridge.request({ op: "index" });
    const listed = readJSON(answer);
    if (!Array.isArray(listed)) return CodeAnalysisIndex.empty;
    const manifests: AnalysisManifest[] = [];
    for (const [at, each] of listed.entries()) {
      // One manifest that does not read is left out, as the store leaves it out.
      try {
        manifests.push(AnalysisManifest.decode(each, `$[${at}]`));
      } catch {
        // skipped
      }
    }
    return new CodeAnalysisIndex(manifests);
  } catch {
    return CodeAnalysisIndex.empty;
  }
}
