/**
 * Byte sizes as budgets write them: plain byte counts or strings such as
 * `"180 kB"`, plus the inverse formatting the report uses.
 */

const UNIT_BYTES: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1000,
  kib: 1024,
  mb: 1000 * 1000,
  mib: 1024 * 1024,
};

const SIZE_PATTERN = /^(\d+(?:\.\d+)?)\s*([a-z]+)?$/i;

/** A budget size as written in configuration. */
export type SizeInput = string | number;

/** Raised when a size string or number cannot be read as a byte count. */
export class SizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SizeError';
    Object.setPrototypeOf(this, SizeError.prototype);
  }
}

/**
 * Reads a budget size as a whole number of bytes.
 *
 * Numbers are bytes. Strings are a non-negative decimal followed by an optional
 * unit: `B`, `kB` and `MB` are powers of 1000, matching what Vite prints, while
 * `KiB` and `MiB` are powers of 1024. Units are case-insensitive and fractional
 * results round to the nearest byte.
 *
 * @param input - The size as written.
 * @returns The size in bytes.
 * @throws {@link SizeError} When the input is negative, not finite or has an
 *   unknown unit.
 */
export function parseSize(input: SizeInput): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) {
      throw new SizeError(
        `size must be a non-negative finite number, got ${String(input)}`
      );
    }
    return Math.round(input);
  }
  const match = SIZE_PATTERN.exec(input.trim());
  if (match === null) {
    throw new SizeError(`size "${input}" is not a number with a unit`);
  }
  const [, amount = '', unit = 'b'] = match;
  const multiplier = UNIT_BYTES[unit.toLowerCase()];
  if (multiplier === undefined) {
    throw new SizeError(
      `size "${input}" has unknown unit "${unit}", use B, kB, KiB, MB or MiB`
    );
  }
  return Math.round(Number(amount) * multiplier);
}

/**
 * Formats a byte count the way Vite reports sizes, in decimal kilobytes.
 *
 * @param bytes - The size in bytes.
 * @returns For example `"512 B"` or `"180.25 kB"`.
 */
export function formatSize(bytes: number): string {
  if (bytes < 1000) {
    return `${String(bytes)} B`;
  }
  return `${(bytes / 1000).toFixed(2)} kB`;
}
