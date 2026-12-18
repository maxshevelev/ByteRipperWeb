/**
 * Back and Forward over the places the reader moved through, apart from how a place is shown: a
 * move keeps the place left, drops what was ahead of it and makes the new place current; Back and
 * Forward walk the list.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory
 */
export class CodeNavigationHistory<Place> {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.places */
  places: Place[];
  /**
   * The current place in `places`; -1 while there is none.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.index
   */
  index: number;

  /**
   * A history of these places, `index` the current one.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.init
   */
  constructor(places: Place[] = [], index?: number) {
    this.places = [...places];
    this.index = index ?? places.length - 1;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.current */
  get current(): Place | undefined {
    return this.index >= 0 && this.index < this.places.length ? this.places[this.index] : undefined;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.canGoBack */
  get canGoBack(): boolean {
    return this.index > 0;
  }

  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.canGoForward */
  get canGoForward(): boolean {
    return this.index + 1 < this.places.length;
  }

  /**
   * The current place as the reader has it now, before they leave it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.update
   */
  update(place: Place): void {
    if (this.index < 0 || this.index >= this.places.length) return;
    this.places[this.index] = place;
  }

  /**
   * A move to `place`; nothing when `same` says it is where the reader is.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.move
   */
  move(place: Place, same: (a: Place, b: Place) => boolean = () => false): boolean {
    const current = this.current;
    if (current !== undefined && same(current, place)) return false;
    this.places = [...this.places.slice(0, this.index + 1), place];
    this.index = this.places.length - 1;
    return true;
  }

  /**
   * The place before the current one, now current; undefined at the first.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.back
   */
  back(): Place | undefined {
    if (!this.canGoBack) return undefined;
    this.index -= 1;
    return this.places[this.index];
  }

  /**
   * The place after the current one, now current; undefined at the last.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.forward
   */
  forward(): Place | undefined {
    if (!this.canGoForward) return undefined;
    this.index += 1;
    return this.places[this.index];
  }

  /**
   * Every place made over by `change`: what a place names by a number another numbering has
   * replaced is named by the new one.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeNavigationHistory.renumber
   */
  renumber(change: (place: Place) => Place): void {
    this.places = this.places.map(change);
  }
}

/**
 * The occurrence a step goes to, of `positions.length`, and whether it went round. From the
 * current one it moves by one; with none current it starts from the reader's place: `positions`
 * are where each occurrence stands in reading order and `anchor` where the reader is.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigationRules.swift#CodeSymbolMatch.step
 */
export function occurrenceStep(
  forward: boolean,
  current: number | undefined,
  positions: readonly number[],
  anchor: number
): { readonly index: number; readonly wrapped: boolean } | undefined {
  const count = positions.length;
  if (count === 0) return undefined;
  let target: number;
  if (current !== undefined && current >= 0 && current < count) {
    target = current + (forward ? 1 : -1);
  } else if (forward) {
    const found = positions.findIndex((position) => position > anchor);
    target = found < 0 ? count : found;
  } else {
    target = positions.findLastIndex((position) => position < anchor);
  }
  if (target >= count) return { index: 0, wrapped: true };
  if (target < 0) return { index: count - 1, wrapped: true };
  return { index: target, wrapped: false };
}
