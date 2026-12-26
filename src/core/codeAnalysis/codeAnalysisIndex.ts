import { ContentStore } from "@/core/codeAnalysis/contentStore";
import type { AnalysisManifest, SHA256Digest } from "@/core/codeAnalysis/models";

/**
 * The usable analyses in a store, arranged by module, for a panel that asks "does this node's body
 * have one?" without reading the artifact.
 *
 * A value, not a live view: load it, compare it with the one already in hand, and replace it when
 * it changed. `analyzedSizes` is the prefilter: a module whose body length is not one of these
 * cannot match, so the caller does not read or hash it.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex
 */
export class CodeAnalysisIndex {
  /**
   * Every usable manifest, module by module, recipe by recipe.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.manifests
   */
  readonly manifests: readonly AnalysisManifest[];
  /**
   * The body lengths some analysis was made from.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.analyzedSizes
   */
  readonly analyzedSizes: ReadonlySet<number>;

  /** The manifests by their module's digest, in hex. */
  private readonly byModule: ReadonlyMap<string, readonly AnalysisManifest[]>;

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.init */
  constructor(manifests: readonly AnalysisManifest[]) {
    this.manifests = manifests;
    const byModule = new Map<string, AnalysisManifest[]>();
    for (const manifest of manifests) {
      const key = manifest.module.sha256.hex;
      const group = byModule.get(key);
      if (group === undefined) byModule.set(key, [manifest]);
      else group.push(manifest);
    }
    this.byModule = byModule;
    this.analyzedSizes = new Set(manifests.map((manifest) => manifest.module.size));
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.empty */
  static readonly empty = new CodeAnalysisIndex([]);

  /**
   * Reads the store's manifests and keeps the usable ones. A missing store is not an error: it is
   * an image nobody has analysed yet. With `module`, that module's part of the index alone, read
   * from its own folder: the same `newest` as the whole index gives for it.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.load
   * @upstream-differs handed the store, opened by whoever has the disk (the shell's main process),
   * where upstream opens the folder it is given; undefined stands for a store that is not there
   */
  static async load(
    store: ContentStore | undefined,
    module?: SHA256Digest
  ): Promise<CodeAnalysisIndex> {
    if (store === undefined) return CodeAnalysisIndex.empty;
    try {
      return new CodeAnalysisIndex(
        module === undefined ? await store.usableAnalyses() : await store.usableAnalysesOf(module)
      );
    } catch {
      return CodeAnalysisIndex.empty;
    }
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.isEmpty */
  get isEmpty(): boolean {
    return this.manifests.length === 0;
  }

  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.hasUsableAnalysis */
  hasUsableAnalysis(module: SHA256Digest | string): boolean {
    return this.manifestsFor(module).length > 0;
  }

  /**
   * A module's analyses a reader may be shown: every one the store holds.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.manifests(for:)
   * @upstream-differs named apart from the `manifests` property, which TypeScript cannot overload;
   * a digest may be given as its hex, as it crosses from a worker
   */
  manifestsFor(module: SHA256Digest | string): readonly AnalysisManifest[] {
    return this.byModule.get(typeof module === "string" ? module : module.hex) ?? [];
  }

  /**
   * The newest readable analysis of a module: what `Open with Code` will take before the panel
   * offers the others.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.newest
   */
  newest(module: SHA256Digest | string): AnalysisManifest | undefined {
    let newest: AnalysisManifest | undefined;
    for (const manifest of this.manifestsFor(module)) {
      // `max(by:)` keeps the last of equals.
      if (newest === undefined || !ContentStore.olderThan(manifest, newest)) newest = manifest;
    }
    return newest;
  }

  /**
   * The analysis that carries a manifest's reading now: itself, or the module's later revision
   * under another recipe. A publish through a newer exporter stores the next revision beside the
   * old recipe, which keeps the revision it had; a screen that followed only its recipe would stay
   * there.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex.latestReading
   */
  latestReading(manifest: AnalysisManifest): AnalysisManifest {
    const reading = manifest.reading;
    if (reading === undefined) return manifest;
    let latest: AnalysisManifest | undefined;
    for (const other of this.manifestsFor(manifest.module.sha256)) {
      const rev = other.reading?.rev;
      if (rev === undefined || rev <= reading.rev) continue;
      const best = latest?.reading?.rev;
      if (
        latest === undefined ||
        best === undefined ||
        rev > best ||
        (rev === best && !ContentStore.olderThan(other, latest))
      ) {
        latest = other;
      }
    }
    return latest ?? manifest;
  }

  /**
   * Whether two indexes hold the same analyses — what decides whether a panel scans again from the
   * top or only what is new.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeAnalysisIndex.swift#CodeAnalysisIndex
   * @upstream-differs the struct's synthesised `Equatable`, by the analyses' keys and times: a
   * manifest of one module and recipe written again is a new analysis only if it was made again
   */
  sameAs(other: CodeAnalysisIndex): boolean {
    if (other === this) return true;
    if (other.manifests.length !== this.manifests.length) return false;
    const key = (manifest: AnalysisManifest): string =>
      `${manifest.module.sha256.hex}/${manifest.recipe.id}/${manifest.analyzedAt}/${manifest.reading?.rev ?? ""}/${manifest.artifact.sha256.hex}`;
    const mine = new Set(this.manifests.map(key));
    return other.manifests.every((manifest) => mine.has(key(manifest)));
  }
}
