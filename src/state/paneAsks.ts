import type { PaneId } from "@/state/paneId";

/**
 * Why an ask of a pane's worker ends with no answer of the worker's.
 *
 * `superseded` by a newer ask of its kind, `replaced` with the tree it was asked of, `closed` with
 * the pane's workers, or `failed` in the worker with its reason.
 */
export type AskEnd =
  | { readonly kind: "superseded" | "replaced" | "closed" }
  | { readonly kind: "failed"; readonly problem: string };

/** Told once: the worker's answer, or nothing and why. */
type Told<Answer> = (answer: Answer | undefined, end?: AskEnd) => void;

interface AskKind {
  readonly name: string;
  readonly of: "tree" | "me";
  readonly outlivesTree: boolean;
  end(pane: PaneId, end: AskEnd): void;
  endOne(pane: PaneId, id: number, end: AskEnd): boolean;
}

/** Every kind of ask there is: one joins by being made. */
const kinds: AskKind[] = [];

/**
 * One kind of ask a pane's worker is sent, and who is waiting for the answers, by pane and then by
 * the ask's number.
 *
 * Making one is what puts it among those `endAsks` ends, so no kind can be left waiting when the
 * tree is replaced or the pane's workers are closed.
 *
 * @web-only upstream's tree and its readings are on the actor that asks; nothing there waits on a worker
 */
export class PaneAsks<Answer> implements AskKind {
  /** What it is called where every kind is gone through. */
  readonly name: string;
  /** Whose numbers its asks carry: the tree's worker and the ME one count each for itself. */
  readonly of: "tree" | "me";
  /** Answered over whatever tree the worker holds by then, so a replaced tree does not end it. */
  readonly outlivesTree: boolean;
  private readonly waiting = new Map<PaneId, Map<number, Told<Answer>>>();

  constructor(
    name: string,
    options: { readonly of?: "tree" | "me"; readonly outlivesTree?: boolean } = {}
  ) {
    this.name = name;
    this.of = options.of ?? "tree";
    this.outlivesTree = options.outlivesTree ?? false;
    kinds.push(this);
  }

  /** Waits for the answer to ask `id`, beside whatever else is waited for. */
  hold(pane: PaneId, id: number, told: Told<Answer>): void {
    const asks = this.waiting.get(pane) ?? new Map<number, Told<Answer>>();
    this.waiting.set(pane, asks);
    asks.set(id, told);
  }

  /** Waits for the answer to ask `id` alone: an earlier ask of the kind is superseded. */
  holdAlone(pane: PaneId, id: number, told: Told<Answer>): void {
    this.end(pane, { kind: "superseded" });
    this.hold(pane, id, told);
  }

  /** The pane's waits, taken out untold: for an ask that goes on for them. */
  take(pane: PaneId): readonly Told<Answer>[] {
    const asks = this.waiting.get(pane);
    this.waiting.delete(pane);
    return [...(asks?.values() ?? [])];
  }

  /** Gives ask `id` its answer; nothing for one that has already ended. */
  answer(pane: PaneId, id: number, answer: Answer): void {
    this.remove(pane, id)?.(answer);
  }

  /** Ends ask `id` alone; whether it still waited. */
  endOne(pane: PaneId, id: number, end: AskEnd): boolean {
    const told = this.remove(pane, id);
    told?.(undefined, end);
    return told !== undefined;
  }

  /** Ends every ask of the pane's. */
  end(pane: PaneId, end: AskEnd): void {
    for (const told of this.take(pane)) told(undefined, end);
  }

  private remove(pane: PaneId, id: number): Told<Answer> | undefined {
    const asks = this.waiting.get(pane);
    const told = asks?.get(id);
    asks?.delete(id);
    return told;
  }
}

/**
 * Ends what the pane still waits for, of every kind: all of it when its workers are closed, and
 * what was asked of the tree when that is replaced or could not be read.
 */
export function endAsks(pane: PaneId, end: AskEnd): void {
  for (const kind of kinds) {
    if (end.kind === "closed" || !kind.outlivesTree) kind.end(pane, end);
  }
}

/** Ends the one ask of a worker's — the tree's, or the ME one — that carries `id`, which failed there; whether one did. */
export function failAsk(
  pane: PaneId,
  id: number,
  problem: string,
  of: "tree" | "me" = "tree"
): boolean {
  return kinds.some((kind) => kind.of === of && kind.endOne(pane, id, { kind: "failed", problem }));
}

/** The names of every kind, for the test that asks each of them. */
export const askKindNames = (): readonly string[] => kinds.map((kind) => kind.name);
