/**
 * Starts work without waiting for it.
 *
 * @param work - The work to start.
 */
export function start(work: () => Promise<void>): void {
  // eslint-disable-next-line @typescript-eslint/no-floating-promises -- the caller owns the work's errors
  work();
}
