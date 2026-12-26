import { changedEntries } from "@/core/codeAnalysis/contentStore";
import type {
  AnalysisManifest,
  ReviewHistory,
  ReviewRevision,
  SHA256Digest,
} from "@/core/codeAnalysis/models";
import { currentLanguage, L } from "@/core/localization/localization";
import type { CodeAnalyses } from "@/tools/codeAnalysisSource";
import type { RevisionChoice } from "@/ui/code/codePaneController";

/**
 * A revision of a module, as the code panel's picker offers it: the row to show, and the code to
 * load when it is chosen.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.RevisionOption
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.RevisionOption.choice
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.RevisionOption.artifact
 */
export interface RevisionOption {
  readonly choice: RevisionChoice;
  readonly artifact: SHA256Digest;
}

/**
 * A module's history as the code panel reads it: the revisions the store holds the code of,
 * newest first and without the one on screen; whether the module has any history at all — so the
 * bar can stand where the reader expects it while nothing is comparable yet; the functions the
 * revision on screen changed; each revision's description, undefined where it had none; and
 * whether the revision on screen changed the description.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.Revisions
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.Revisions.options
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.Revisions.hasHistory
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.Revisions.currentChanged
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.Revisions.descriptions
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.Revisions.currentChangedDescription
 */
export interface Revisions {
  readonly options: readonly RevisionOption[];
  readonly hasHistory: boolean;
  readonly currentChanged: ReadonlySet<bigint> | undefined;
  readonly descriptions: ReadonlyMap<number, SHA256Digest | undefined>;
  readonly currentChangedDescription: boolean | undefined;
}

const NO_REVISIONS: Revisions = {
  options: [],
  hasHistory: false,
  currentChanged: undefined,
  descriptions: new Map(),
  currentChangedDescription: undefined,
};

/**
 * The module's revisions, as the dump bar's picker offers them. A revision recorded before
 * revisions kept their code names none and is left out, not listed greyed. A store that cannot
 * give the history has none.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.revisions
 * @upstream-differs read through the shell, whose store is a mirror: its changed functions are
 * the server's, so none are worked out here (`backfillChangedFunctions`)
 */
export async function revisions(
  manifest: AnalysisManifest,
  source: Pick<CodeAnalyses, "reviewHistory">
): Promise<Revisions> {
  const current = manifest.reading?.rev;
  let history: ReviewHistory | undefined;
  try {
    history = await source.reviewHistory(manifest.module.sha256);
  } catch {
    return NO_REVISIONS;
  }
  if (history === undefined) return NO_REVISIONS;
  const changedDescription = descriptionChanges(history);
  const options = revisionOptions(history, current).map(
    (option): RevisionOption => ({
      choice: {
        ...option.choice,
        changedDescription: changedDescription.get(option.choice.revision),
      },
      artifact: option.artifact,
    })
  );
  const shown = history.revisions.findLast((revision) => revision.rev === current);
  const descriptions = new Map<number, SHA256Digest | undefined>();
  for (const revision of history.revisions) descriptions.set(revision.rev, revision.description);
  return {
    options,
    hasHistory: history.revisions.length > 0,
    currentChanged: shown === undefined ? undefined : changedEntries(shown),
    descriptions,
    currentChangedDescription: current === undefined ? undefined : changedDescription.get(current),
  };
}

/**
 * Whether each revision changed the description: it holds another one than the revision before
 * it.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.descriptionChanges
 */
export function descriptionChanges(history: ReviewHistory): Map<number, boolean> {
  const changed = new Map<number, boolean>();
  let before: string | undefined;
  const ordered = [...history.revisions].sort((left, right) =>
    left.rev === right.rev ? compareText(left.recordedAt, right.recordedAt) : left.rev - right.rev
  );
  for (const revision of ordered) {
    const description = revision.description?.hex;
    changed.set(revision.rev, description !== before);
    before = description;
  }
  return changed;
}

/**
 * The description a revision names, as Markdown; undefined when the store cannot give it as text.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.description
 */
export async function revisionDescription(
  digest: SHA256Digest,
  source: Pick<CodeAnalyses, "object">
): Promise<string | undefined> {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await source.object(digest));
  } catch {
    return undefined;
  }
}

/**
 * Who published a revision, as the picker says it; `by` alone for one the server took no publisher
 * for (`Design/TOOL_CONTRACTS.md` P17).
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.publisher
 */
export function publisher(revision: ReviewRevision): string | undefined {
  const login = revision.publisher?.account;
  if (login !== undefined) return revision.by === "agent" ? L("agent of %1$@", login) : login;
  const token = revision.publisher?.token;
  if (token !== undefined) return L("token %1$@", token);
  if (revision.publisher?.job !== undefined) return L("the server");
  const by = revision.by;
  return by === undefined || by === "" ? undefined : by;
}

/**
 * The revisions the store holds the code of, newest first, without the one on screen: each
 * titled by its number, the day it was recorded and who recorded it.
 *
 * @upstream ByteRipperApp/Pane/CodeAnalysisStore.swift#CodeAnalysisStore.revisionOptions
 */
function revisionOptions(history: ReviewHistory, current: number | undefined): RevisionOption[] {
  const formatter = new Intl.DateTimeFormat(currentLanguage(), { dateStyle: "short" });
  const ordered = [...history.revisions].sort((left, right) =>
    left.rev === right.rev ? compareText(right.recordedAt, left.recordedAt) : right.rev - left.rev
  );
  const options: RevisionOption[] = [];
  for (const revision of ordered) {
    const artifact = revision.artifact;
    if (revision.rev === current || artifact === undefined) continue;
    let title = `r${revision.rev}`;
    const date = isoDate(revision.recordedAt);
    if (date !== undefined) title += ` — ${formatter.format(date)}`;
    const by = publisher(revision);
    if (by !== undefined) title += `, ${by}`;
    options.push({
      choice: {
        revision: revision.rev,
        title,
        hasCode: true,
        changed: changedEntries(revision),
      },
      artifact,
    });
  }
  return options;
}

/** Text in code-unit order, as Swift compares two strings of ASCII. */
const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/**
 * An ISO 8601 date and time with its zone, as `ISO8601DateFormatter` reads one; undefined for
 * anything else.
 */
function isoDate(text: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:?\d{2})$/.test(text)) {
    return undefined;
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
