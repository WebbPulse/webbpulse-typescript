/**
 * Reads a value the compiler rejects.
 *
 * @returns The value.
 */
export function read(): number {
  // @ts-expect-error
  const value: number = 'one';
  return value;
}
