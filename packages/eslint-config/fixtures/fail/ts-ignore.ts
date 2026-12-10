/**
 * Reads a value the compiler rejects.
 *
 * @returns The value.
 */
export function read(): number {
  // @ts-ignore
  const value: number = 'one';
  return value;
}
