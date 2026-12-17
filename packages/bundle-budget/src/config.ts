/**
 * The `bundle-budget.json` schema and its validation at the boundary.
 */

import { parseSize, SizeError } from './size.js';

/** A route budget: a glob over chunk names or file names and its maximum. */
export interface RouteBudget {
  /** The glob as written, matched against each chunk's name and file name. */
  readonly glob: string;
  /** The maximum brotli bytes of a matching chunk's route closure. */
  readonly max: number;
}

/** Validated budgets, every size already in bytes. */
export interface BudgetConfig {
  /** Maximum brotli bytes of each entry chunk plus its static-import closure. */
  readonly initial: number;
  /** Maximum brotli bytes of any single chunk. */
  readonly perChunk: number;
  /** Maximum brotli bytes of every chunk together. */
  readonly total: number;
  /** Route budgets, in the order the file lists them. */
  readonly routes: readonly RouteBudget[];
}

/** Raised when `bundle-budget.json` does not match the schema. */
export class BudgetConfigError extends Error {
  /** Every problem found, not just the first. */
  readonly issues: string[];

  constructor(issues: string[]) {
    super(
      `Invalid bundle budget configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`
    );
    this.name = 'BudgetConfigError';
    this.issues = issues;
    Object.setPrototypeOf(this, BudgetConfigError.prototype);
  }
}

const REQUIRED_KEYS = ['initial', 'perChunk', 'total'] as const;
const KNOWN_KEYS = new Set<string>([...REQUIRED_KEYS, 'routes', '$schema']);

/**
 * Narrows an unknown value to a plain JSON object.
 *
 * @param value - The value to check.
 * @returns Whether the value is a non-null, non-array object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads one size field, recording an issue instead of throwing.
 *
 * @param path - The field's path, for the issue message.
 * @param value - The raw value.
 * @param issues - The list problems are appended to.
 * @returns The size in bytes, or undefined when it is invalid.
 * @throws Anything {@link parseSize} throws other than a {@link SizeError}.
 */
function readSize(
  path: string,
  value: unknown,
  issues: string[]
): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') {
    issues.push(
      `${path} must be a size string such as "180 kB" or a byte count`
    );
    return undefined;
  }
  try {
    return parseSize(value);
  } catch (error) {
    if (error instanceof SizeError) {
      issues.push(`${path}: ${error.message}`);
      return undefined;
    }
    throw error;
  }
}

/**
 * Validates parsed `bundle-budget.json` content.
 *
 * `initial`, `perChunk` and `total` are required; `routes` is an optional
 * object from glob to size. Unknown keys are rejected so a misspelt budget
 * fails loudly instead of guarding nothing. A `$schema` key is allowed.
 *
 * @param input - The parsed JSON.
 * @returns The budgets in bytes.
 * @throws {@link BudgetConfigError} Listing every problem found.
 */
export function parseConfig(input: unknown): BudgetConfig {
  if (!isRecord(input)) {
    throw new BudgetConfigError(['the configuration must be a JSON object']);
  }
  const issues: string[] = [];
  for (const key of Object.keys(input)) {
    if (!KNOWN_KEYS.has(key)) {
      issues.push(`unknown key "${key}"`);
    }
  }
  const sizes: Partial<Record<(typeof REQUIRED_KEYS)[number], number>> = {};
  for (const key of REQUIRED_KEYS) {
    if (input[key] === undefined) {
      issues.push(`${key} is required`);
      continue;
    }
    const size = readSize(key, input[key], issues);
    if (size !== undefined) {
      sizes[key] = size;
    }
  }
  const routes: RouteBudget[] = [];
  const rawRoutes = input['routes'];
  if (rawRoutes !== undefined) {
    if (isRecord(rawRoutes)) {
      for (const [glob, value] of Object.entries(rawRoutes)) {
        if (glob.trim() === '') {
          issues.push('routes keys must be non-empty globs');
          continue;
        }
        const max = readSize(`routes["${glob}"]`, value, issues);
        if (max !== undefined) {
          routes.push({ glob, max });
        }
      }
    } else {
      issues.push('routes must be an object mapping a glob to a size');
    }
  }
  const { initial, perChunk, total } = sizes;
  if (
    issues.length > 0 ||
    initial === undefined ||
    perChunk === undefined ||
    total === undefined
  ) {
    throw new BudgetConfigError(issues);
  }
  return { initial, perChunk, total, routes };
}
