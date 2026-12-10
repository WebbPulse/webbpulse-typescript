/**
 * Adds two numbers.
 *
 * @param left - The first addend.
 * @param right - The second addend.
 * @returns The sum.
 * @throws {RangeError} When the sum is not finite.
 */
export function add(left: number, right: number): number {
  const sum = left + right;
  if (!Number.isFinite(sum)) {
    throw new RangeError('sum is not finite');
  }
  return sum;
}

/**
 * Doubles a number.
 *
 * @param value - The number to double.
 * @returns Twice the value.
 */
export const double = (value: number): number => value * 2;

/**
 * Counts calls.
 *
 * @remarks
 * TSDoc tags such as remarks are accepted.
 */
export class Counter {
  private count = 0;

  /**
   * Records one call.
   *
   * @returns The count after this call.
   */
  increment(): number {
    this.count += 1;
    return this.count;
  }
}
