/**
 * Refuses every call.
 */
export function refuse(): never {
  throw new Error('refused');
}
