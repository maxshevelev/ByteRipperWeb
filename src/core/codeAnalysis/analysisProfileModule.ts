import { AnalysisProfile } from "@/core/codeAnalysis/analysisProfile";
import { LibraryKind } from "@/core/codeAnalysis/codeArtifact";
import type { ModuleIdentity } from "@/core/codeAnalysis/models";

/**
 * The store's part of the analysis profiles: mapping a module's facts to one.
 */

/**
 * The profile of the module `identity` names.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/AnalysisProfile+Module.swift#AnalysisProfile.derive
 */
export function deriveProfile(identity: ModuleIdentity): AnalysisProfile | undefined {
  return AnalysisProfile.derive(identity.kind, identity.ec?.family);
}

/**
 * `libraryKinds` as the store's kinds; a raw value the store does not know is left out.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/AnalysisProfile+Module.swift#AnalysisProfile.libraryKindValues
 */
export function libraryKindValues(profile: AnalysisProfile): LibraryKind[] {
  return profile.libraryKinds.flatMap((raw) => {
    const kind = LibraryKind.of(raw);
    return kind === undefined ? [] : [kind];
  });
}
