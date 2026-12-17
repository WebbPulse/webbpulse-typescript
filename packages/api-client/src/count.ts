/**
 * The "N+" count display for a paged list: the exact total when the server
 * knows it, a floor while it does not.
 */

/** What {@link formatCount} needs to know about a list. */
export interface CountState {
  /** The total the server reported on page one, or null when it did not. */
  total: number | null;
  /** True when `total` is a floor rather than the exact count. */
  totalIsLowerBound: boolean;
  /** How many rows have been read so far. */
  loadedCount: number;
  /** True while another page can still be read. */
  hasMore: boolean;
}

/**
 * Formats a list's count for display.
 *
 * | State                         | Shows               |
 * | ----------------------------- | ------------------- |
 * | `total` is a lower bound      | `total` and "+"     |
 * | `total` is exact              | `total`             |
 * | no `total`, more pages remain | `loadedCount` + "+" |
 * | no `total`, fully loaded      | `loadedCount`       |
 *
 * @param state - The list's total, its lower-bound flag, the rows read and
 *   whether more remain.
 * @param locale - A BCP 47 locale for `Intl.NumberFormat`; the runtime's
 *   default when omitted.
 * @example
 * ```ts
 * formatCount({ total: 1000, totalIsLowerBound: true, loadedCount: 50, hasMore: true });
 * // "1,000+"
 * ```
 * @returns The formatted count.
 */
export function formatCount(state: CountState, locale?: string): string {
  const { total, totalIsLowerBound, loadedCount, hasMore } = state;
  const format = new Intl.NumberFormat(locale);
  if (total !== null) {
    return totalIsLowerBound
      ? `${format.format(total)}+`
      : format.format(total);
  }
  return hasMore
    ? `${format.format(loadedCount)}+`
    : format.format(loadedCount);
}
