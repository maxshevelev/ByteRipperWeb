/**
 * One line of the diff. The numbers are 1-based, as an editor numbers them; a removed line has no
 * number in the new text and the other way round.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.Row
 */
export type LineDiffRow =
  | { readonly kind: "same"; readonly old: number; readonly new: number; readonly text: string }
  | { readonly kind: "removed"; readonly old: number; readonly text: string }
  | { readonly kind: "added"; readonly new: number; readonly text: string };

/**
 * A line-by-line diff of two texts as an editor shows it: the lines both texts share, the ones
 * only the old text has and the ones only the new one has, in the order a reader follows them. A
 * change reads the way GitHub shows one — the removed lines first, then the added ones.
 *
 * The algorithm is Myers': the shortest edit script, found in O(ND) over the lines, so a function
 * of a few thousand lines costs no table of their product. Past a budget of the search's memory
 * the diff is the coarse one instead (`matches`), so two long texts that share little do not cost
 * that product after all.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.init
 */
export interface LineDiff {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.rows */
  readonly rows: readonly LineDiffRow[];
  /**
   * How many lines the new text adds and the old one loses.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.added
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.removed
   */
  readonly added: number;
  readonly removed: number;
}

export const LineDiff = {
  /**
   * The diff from `old` to `new`, line by line; `budget` bounds the search's memory (`matches`).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.between
   */
  between(old: string, now: string, budget = 4_000_000): LineDiff {
    const a = LineDiff.lines(old);
    const b = LineDiff.lines(now);
    const rows: LineDiffRow[] = [];
    let added = 0;
    let removed = 0;
    let i = 0;
    let j = 0;
    const removeTo = (end: number) => {
      while (i < end) {
        rows.push({ kind: "removed", old: i + 1, text: a[i] ?? "" });
        removed += 1;
        i += 1;
      }
    };
    const addTo = (end: number) => {
      while (j < end) {
        rows.push({ kind: "added", new: j + 1, text: b[j] ?? "" });
        added += 1;
        j += 1;
      }
    };
    for (const [x, y] of LineDiff.matches(a, b, budget)) {
      removeTo(x);
      addTo(y);
      rows.push({ kind: "same", old: x + 1, new: y + 1, text: a[x] ?? "" });
      i = x + 1;
      j = y + 1;
    }
    removeTo(a.length);
    addTo(b.length);
    return { rows, added, removed };
  },

  /**
   * The text's lines. A closing newline ends the last line rather than starting an empty one — the
   * way a file's line count is read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.lines
   */
  lines(text: string): string[] {
    if (text === "") return [];
    const result = text.replaceAll("\r\n", "\n").split("\n");
    if (text.endsWith("\n")) result.pop();
    return result;
  },

  /**
   * The lines `a` and `b` begin with and end with alike, paired.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.coarse
   */
  coarse(a: readonly string[], b: readonly string[]): [number, number][] {
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
    let tail = 0;
    while (
      tail < a.length - head &&
      tail < b.length - head &&
      a[a.length - 1 - tail] === b[b.length - 1 - tail]
    ) {
      tail += 1;
    }
    const pairs: [number, number][] = [];
    for (let line = 0; line < head; line++) pairs.push([line, line]);
    for (let back = tail - 1; back >= 0; back--) {
      pairs.push([a.length - 1 - back, b.length - 1 - back]);
    }
    return pairs;
  },

  /**
   * The pairs of lines, in order, the two texts share: Myers' shortest edit script, kept only
   * along its diagonals.
   *
   * The search keeps one state per round, `2 (n + m) + 1` integers each, and runs one round per
   * line changed, so a long function rewritten almost whole would cost hundreds of megabytes. Past
   * `budget` integers the search stops, and the diff is the coarse one: the lines both texts begin
   * and end with, and everything between them removed and added.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/LineDiff.swift#LineDiff.matches
   */
  matches(a: readonly string[], b: readonly string[], budget = 4_000_000): [number, number][] {
    const n = a.length;
    const m = b.length;
    if (n === 0 || m === 0) return [];
    const max = n + m;
    const rounds = Math.max(1, Math.floor(budget / (2 * max + 1)));
    const v = new Array<number>(2 * max + 1).fill(0);
    const trace: number[][] = [];
    let d = 0;
    let done = false;
    while (!done && d <= max) {
      if (d >= rounds) return LineDiff.coarse(a, b);
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        const index = k + max;
        let x =
          k === -d || (k !== d && (v[index - 1] ?? 0) < (v[index + 1] ?? 0))
            ? (v[index + 1] ?? 0)
            : (v[index - 1] ?? 0) + 1;
        let y = x - k;
        while (x < n && y < m && a[x] === b[y]) {
          x += 1;
          y += 1;
        }
        v[index] = x;
        if (x >= n && y >= m) {
          done = true;
          break;
        }
      }
      d += 1;
    }

    // Backtrack from the end over the states kept before each round: the diagonals walked are the
    // matching lines, collected backwards.
    const pairs: [number, number][] = [];
    let x = n;
    let y = m;
    for (let depth = trace.length - 1; depth > 0; depth--) {
      const state = trace[depth] ?? [];
      const k = x - y;
      const index = k + max;
      const previousK =
        k === -depth || (k !== depth && (state[index - 1] ?? 0) < (state[index + 1] ?? 0))
          ? k + 1
          : k - 1;
      const previousX = state[previousK + max] ?? 0;
      const previousY = previousX - previousK;
      while (x > previousX && y > previousY) {
        x -= 1;
        y -= 1;
        pairs.push([x, y]);
      }
      x = previousX;
      y = previousY;
    }
    while (x > 0 && y > 0) {
      x -= 1;
      y -= 1;
      pairs.push([x, y]);
    }
    return pairs.reverse();
  },
};
