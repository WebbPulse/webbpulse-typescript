/**
 * Claims a value is a string.
 *
 * @param value - Anything.
 * @returns The value, unchecked.
 */
export function claim(value: unknown): string {
  return value as string;
}
