/**
 * Reads a value the compiler rejects.
 *
 * @returns The value.
 */
export function read(): number {
  // @ts-expect-error: the fixture deliberately assigns a string to a number.
  const value: number = 'one';
  return value;
}
